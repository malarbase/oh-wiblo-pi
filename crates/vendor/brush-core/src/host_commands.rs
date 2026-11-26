//! Host commands: command names a shell resolves in-process to a callback the
//! embedder supplied, instead of spawning an external process.
//!
//! The handler table lives on the `Shell` (not on a builtin registration,
//! which carries only `fn` pointers) because each name's handler is per-shell
//! data: two shells on one runtime may expose different tools. Resolution is
//! ordinary builtin resolution — a host command is registered as a disabled
//! builtin under its name while it is configured, and its handler is invoked
//! from the shell's state when the engine reaches it.

use std::{
	future::Future,
	pin::Pin,
	sync::Arc,
};

/// Result a host command's handler produced.
pub struct HostCommandResult {
	/// Exit status to report to the shell, as the shell sees it (0-255).
	pub exit_code: u8,
	/// Text for the command's stdout.
	pub stdout:    String,
	/// Text for the command's stderr.
	pub stderr:    String,
}

/// What the engine handed a host command: its name and argv, plus the shell
/// state the handler needs to resolve the tool.
pub struct HostCommandInvocation {
	/// The command name as invoked (`argv[0]`), which identifies the handler.
	pub name:  String,
	/// Arguments after the command name.
	pub args:  Vec<String>,
	/// Shell working directory at invocation time.
	pub cwd:   String,
	/// UTF-8 stdin read to EOF when the command asked for it.
	pub stdin: String,
}

/// Largest stdin passed to a handler, in bytes.
///
/// A tool command's input arrives through a pipe, so an unbounded read would
/// let one command consume the session.
pub const STDIN_LIMIT_BYTES: usize = 16 * 1024 * 1024;

/// Handler signature for one host command.
///
/// Async because the embedder's work may await; `Send` because the shell runs
/// on a multi-threaded runtime.
pub type HostCommandHandler = Arc<
	dyn Fn(HostCommandInvocation) -> Pin<Box<dyn Future<Output = HostCommandResult> + Send>>
		+ Send
		+ Sync,
>;

/// The host commands configured for one shell.
///
/// Cheap to clone (each shell owns an `Arc`) and default-empty, so a shell
/// without host commands behaves exactly as before.
#[derive(Clone)]
pub struct HostCommands {
	enabled: bool,
	handlers: Vec<(String, HostCommandHandler)>,
}

impl HostCommands {
	/// No host commands: the default every unconfigured shell carries.
	pub fn none() -> Self {
		Self {
			enabled:  false,
			handlers: Vec::new(),
		}
	}

	/// Handler table for a shell that has none; shared with `Shell::default`.
	pub fn default_host() -> Arc<Self> {
		Arc::new(Self::none())
	}

	/// Add (or replace) the handler for `name`.
	pub fn insert(&mut self, name: impl Into<String>, handler: HostCommandHandler) {
		let name = name.into();
		self.handlers.retain(|(existing, _)| *existing != name);
		self.handlers.push((name, handler));
	}

	/// Remove `name`'s handler.
	pub fn remove(&mut self, name: &str) {
		self.handlers.retain(|(existing, _)| existing != name);
	}

	/// Mark the table active; configures is accepted by the shell.
	pub fn enable(&mut self) {
		self.enabled = true;
	}

	/// Whether any host command is configured.
	pub fn is_enabled(&self) -> bool {
		self.enabled
	}

	/// Names currently configured.
	pub fn names(&self) -> Vec<String> {
		self.handlers
			.iter()
			.map(|(name, _)| name.clone())
			.collect()
	}

	/// The handler for `name`, if configured.
	pub fn handler(&self, name: &str) -> Option<HostCommandHandler> {
		self.handlers
			.iter()
			.find(|(existing, _)| existing == name)
			.map(|(_, handler)| Arc::clone(handler))
	}
}

impl Default for HostCommands {
	fn default() -> Self {
		Self::none()
	}
}

impl std::fmt::Debug for HostCommands {
	/// Names only: a handler is a closure, so printing it says nothing.
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("HostCommands")
			.field("enabled", &self.enabled)
			.field("names", &self.names())
			.finish()
	}
}