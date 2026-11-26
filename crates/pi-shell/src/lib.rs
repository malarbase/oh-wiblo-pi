pub mod cancel;
mod git;
pub mod host;
pub mod minimizer;
pub mod output_decode;
pub mod process;
pub mod shell;
pub mod taps;

#[cfg(windows)]
pub mod windows;

pub use brush_core::commands::{ChildSessionAction, child_session_action};

/// Shells the engine runs itself rather than handing to a child process. A tool
/// command word colliding with one of these can never mount, because the
/// engine resolves the name first.
const SELF_SHELLS: [&str; 3] = ["sh", "bash", "zsh"];

/// Every name the engine resolves before a session command: bash's reserved
/// words, the registered builtins, and the shells the engine runs itself.
///
/// The engine is the single source of truth — brush-core's keyword table and
/// the builtins' own registry keys — so enabling a builtin or changing the
/// shell mode is reflected here without a second edit. Built in bash mode with
/// pi's utility and process builtins included, matching what a session
/// actually resolves.
pub fn reserved_command_names() -> Vec<String> {
	let mut names: Vec<String> = brush_core::keywords::KEYWORDS
		.iter()
		.map(|word| (*word).to_owned())
		.collect();
	// `default_builtins` keys its map by builtin name, so the names come from
	// the engine's own registry rather than a transcribed table.
	names.extend(
		pi_builtins::default_builtins::<brush_core::extensions::DefaultShellExtensions>(
			pi_builtins::BuiltinSet::BashMode,
		)
		.into_keys(),
	);
	names.extend(
		pi_builtins::utility_builtins::<brush_core::extensions::DefaultShellExtensions>()
			.into_iter()
			.map(|(name, _)| name.to_owned()),
	);
	names.extend(
		pi_builtins::process_builtins::<brush_core::extensions::DefaultShellExtensions>()
			.into_iter()
			.map(|(name, _)| name.to_owned()),
	);
	names.extend(SELF_SHELLS.iter().map(|shell| (*shell).to_owned()));
	names.sort_unstable();
	names.dedup();
	names
}

// Reuse brush's Windows path spellings for host paths presented by the CLI.
// Re-exported for `pi-natives`: the seam's types live in brush-core, but the
// native layer only ever depends on the shell.
pub use brush_core::host_commands::{
	HostCommandHandler, HostCommandInvocation, HostCommandResult, HostCommands,
};
pub use brush_core::sys::fs::{expand_to_long_path, get_short_path};
// Re-exported for `pi-natives`: the builtins live in `pi-builtins`,
// but the native layer only ever depends on the shell.
pub use pi_builtins::{
	panic_scope_active, rayon_global_pool_available, set_rayon_global_pool_available,
};
pub use shell::{
	MinimizerResult, Shell, ShellExecuteOptions, ShellExecuteResult, ShellOptions, ShellRunOptions,
	ShellRunResult, StreamSinks, execute_shell, execute_shell_streams,
};
pub use taps::{PipeStreamInfo, PipeStreamRead, PipeTaps};
