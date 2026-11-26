//! Host commands on the fork's shell: a tool command registered under its tool
//! name so the engine resolves it before any `PATH` lookup and runs it
//! in-process against the shell's host handler.
//!
//! This is the seam the bash command transport needs: a tool command such as
//! `grep -n foo src/` reaches the shell, the shell finds `grep` configured as a
//! host command, and the configured handler — owned by the host — receives the
//! command's name, argv, working directory and stdin, writing its output to the
//! command's stdout and stderr. No child process is spawned; the tool runs
//! inside the shell's own run, so its outputs and side effects are the run's.
//!
//! The registered command is a single static type shared by every host name:
//! the name identifies the handler in the shell's table, so one builtin serves
//! all tools instead of a monomorphized type per name.

use std::io::{BufReader, Write};

use brush_core::{
	ExecutionResult, ShellExtensions, builtins,
	host_commands::{HostCommandInvocation, STDIN_LIMIT_BYTES},
};
use clap::Parser;

/// Reads the command's stdin to EOF, but only when argv asks for it with a bare
/// `-`.
///
/// A tool command that never reads stdin would otherwise block on a pipe whose
/// writer is the shell itself, so the read is gated on the argument. The read
/// runs on a blocking worker because the shell's stdin is a blocking `Read`,
/// mirroring how `pi_builtins`' process matchers read theirs.
///
/// The cap bounds one command: a tool's input arrives through a pipe, so an
/// unbounded read would let a single command consume the session.
async fn read_stdin<R: std::io::Read + Send + 'static>(stdin: R, args: &[String]) -> String {
	if !args.iter().any(|arg| arg == "-") {
		return String::new();
	}
	let stdin = BufReader::new(stdin);
	tokio::task::spawn_blocking(move || read_to_cap(stdin))
		.await
		.unwrap_or_default()
}

/// Reads to EOF, stopping at the cap rather than consuming further.
fn read_to_cap<R: std::io::Read>(mut stdin: R) -> String {
	let mut body = Vec::new();
	// One byte past the cap is enough to detect that it was exceeded.
	let mut buffer = [0u8; 8192];
	while body.len() <= STDIN_LIMIT_BYTES {
		let read = match stdin.read(&mut buffer) {
			Ok(0) => break,
			Ok(read) => read,
			Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
			Err(_) => break,
		};
		body.extend_from_slice(&buffer[..read]);
	}
	body.truncate(STDIN_LIMIT_BYTES);
	String::from_utf8_lossy(&body).into_owned()
}

/// One host command's invocation: the name and argv, plus the shell state the
/// handler needs.
///
/// Also the builtin every host command registers as, per brush-core's pattern:
/// the command type is both the parsed args and the execution, so clap's parse
/// and `execute` share one type.
#[derive(Parser)]
#[clap(disable_help_flag = true, disable_version_flag = true)]
pub struct HostCommand {
	#[clap(allow_hyphen_values = true)]
	/// Arguments after the command name.
	pub args: Vec<String>,
}

impl builtins::Command for HostCommand {
	type Error = brush_core::Error;

	async fn execute<SE: ShellExtensions>(
		&self,
		context: brush_core::commands::ExecutionContext<'_, SE>,
	) -> Result<ExecutionResult, Self::Error> {
		let name = context.command_name.clone();
		let Some(handler) = context.shell.host_commands().handler(&name) else {
			// Configured in appearance only: the table lost its entry between
			// registration and execution. Report failure rather than pretending.
			return Ok(ExecutionResult::general_error());
		};

		let invocation = HostCommandInvocation {
			name:  name.clone(),
			args:  self.args.clone(),
			cwd:   context.shell.working_dir().to_string_lossy().into_owned(),
			stdin: read_stdin(context.stdin(), &self.args).await,
		};
		let result = handler(invocation).await;

		if !result.stdout.is_empty() {
			let mut stdout = context.stdout();
			stdout.write_all(result.stdout.as_bytes())?;
			stdout.flush()?;
		}
		if !result.stderr.is_empty() {
			let mut stderr = context.stderr();
			stderr.write_all(result.stderr.as_bytes())?;
			stderr.flush()?;
		}

		Ok(ExecutionResult::new(result.exit_code))
	}
}

/// Registration for a host command, resolving to the shell's handler at run
/// time.
pub fn registration<SE: ShellExtensions>() -> builtins::Registration<SE> {
	builtins::builtin::<HostCommand, SE>()
}
