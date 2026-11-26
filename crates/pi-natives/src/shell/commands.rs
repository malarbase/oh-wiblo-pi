//! The napi surface of the shell host-command seam: a JS callback installed as
//! the handler for a run's tool commands.
//!
//! The engine side lives in `brush_core::host_commands` and `pi_shell::host`;
//! this module only crosses the boundary. It is deliberately thin — the request
//! and result shapes mirror the engine's, so the transport adds no protocol of
//! its own.
//!
//! The handler is awaited with `call_async_catch`, the same pattern the chunk
//! bridge uses: at most one invocation sits in the napi queue at a time, and
//! the JS event loop's actual consumption rate backpressures the shell run. A
//! rejected promise or a thrown error becomes that command's failure — exit 1
//! with the message on stderr — so the run continues rather than dying.

use std::{future::Future, pin::Pin, sync::Arc};

use napi::{Status, bindgen_prelude::Promise, threadsafe_function::ThreadsafeFunction};
use napi_derive::napi;
use pi_shell::{HostCommandInvocation, HostCommandResult as BrushResult, HostCommands};

/// One invocation of a host command in the embedded shell.
#[napi(object, object_from_js = false)]
pub struct ShellCommandRequest {
	/// Command name as resolved by the shell.
	pub name:  String,
	/// Arguments after the command name.
	pub argv:  Vec<String>,
	/// Shell working directory when the command ran.
	pub cwd:   String,
	/// UTF-8 stdin, present only when argv asked for it with a bare `-`.
	pub stdin: String,
}

/// The host's answer for one invocation.
#[napi(object, object_to_js = false)]
pub struct ShellCommandResult {
	/// Text for the command's stdout.
	pub stdout:    String,
	/// Text for the command's stderr.
	pub stderr:    String,
	/// Exit status the shell reports, 0..=255.
	pub exit_code: u8,
}

/// JS handler: weak so the callee cannot keep the session alive through it.
type JsCommandHandler = ThreadsafeFunction<
	ShellCommandRequest,
	Promise<ShellCommandResult>,
	ShellCommandRequest,
	Status,
	false,
	true,
>;

/// Host commands installed for a shell: the names, and the handler for them
/// all.
#[napi(object, object_to_js = false)]
pub struct ShellCommands {
	/// Names resolvable as commands.
	pub names:   Vec<String>,
	#[napi(ts_type = "(request: ShellCommandRequest) => Promise<ShellCommandResult>")]
	pub handler: JsCommandHandler,
}

impl From<&HostCommandInvocation> for ShellCommandRequest {
	fn from(value: &HostCommandInvocation) -> Self {
		Self {
			name:  value.name.clone(),
			argv:  value.args.clone(),
			cwd:   value.cwd.clone(),
			stdin: value.stdin.clone(),
		}
	}
}

impl ShellCommands {
	/// The engine table these names and this handler provide.
	///
	/// Every name resolves to the same JS callback; the request carries the
	/// name, so one handler serves all tools.
	pub fn into_commands(self) -> HostCommands {
		let handler = Arc::new(self.handler);
		let mut commands = HostCommands::none();
		commands.enable();
		for name in self.names {
			let handler = Arc::clone(&handler);
			commands.insert(
				name,
				Arc::new(move |invocation: HostCommandInvocation| {
					let handler = Arc::clone(&handler);
					Box::pin(async move {
						let request = ShellCommandRequest::from(&invocation);
						match handler.call_async_catch(request).await {
							Ok(promise) => match promise.await {
								Ok(result) => BrushResult {
									exit_code: result.exit_code,
									stdout:    result.stdout,
									stderr:    result.stderr,
								},
								Err(err) => failed(&format!("{err}\n")),
							},
							Err(err) => failed(&format!("{err}\n")),
						}
					}) as Pin<Box<dyn Future<Output = BrushResult> + Send>>
				}),
			);
		}
		commands
	}
}

/// A command that failed in the JS handler: exit 1, message on stderr.
fn failed(message: &str) -> BrushResult {
	BrushResult { exit_code: 1, stdout: String::new(), stderr: message.to_owned() }
}
