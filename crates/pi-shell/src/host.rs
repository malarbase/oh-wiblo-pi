//! Host commands on the fork's shell: a tool command registered under its tool
//! name so the engine resolves it before any `PATH` lookup and runs it
//! in-process against the shell's host handler.
//!
//! This is the seam the bash command transport needs: a tool command such as
//! `grep -n foo src/` reaches the shell, the shell finds `grep` configured as a
//! host command, and the configured handler — owned by the host — receives the
//! parsed argv plus a handle to the command's stdout and stderr, writing the
//! tool's output there. No child process is spawned; the tool runs inside the
//! shell's own run, so its outputs and side effects are the run's.
//!
//! The registered command is a single static type shared by every host name:
//! the name identifies the handler in the shell's table, so one builtin serves
//! all tools instead of a monomorphized type per name.

use std::io::Write;

use brush_core::{ExecutionResult, ShellExtensions, builtins};
use clap::Parser;

/// One host command's invocation: argv without `argv[0]`.
///
/// Also the builtin every host command registers as, per brush-core's pattern:
/// the command type is both the parsed args and the execution, so clap's parse
/// and `execute` share one type.
#[derive(Parser)]
#[clap(disable_help_flag = true, disable_version_flag = true)]
pub struct HostCommand {
	#[clap(allow_hyphen_values = true)]
	/// Arguments the shell parsed for the command, `argv[0]` stripped.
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

		let invocation = brush_core::host_commands::HostCommandInvocation { args: self.args.clone() };
		let result = handler(invocation).await;

		if !result.stdout.is_empty() {
			context.stdout().write_all(result.stdout.as_bytes())?;
		}
		if !result.stderr.is_empty() {
			context.stderr().write_all(result.stderr.as_bytes())?;
		}

		Ok(ExecutionResult::new(result.exit_code))
	}
}

/// Registration for a host command, resolving to the shell's handler at run
/// time.
pub fn registration<SE: ShellExtensions>() -> builtins::Registration<SE> {
	builtins::builtin::<HostCommand, SE>()
}
