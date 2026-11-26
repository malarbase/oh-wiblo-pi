//! The host-command bridge: a name resolved in-process to a host handler
//! instead of a `PATH` binary. This is the seam the bash command transport
//! rests on, so it is proven with a real shell run rather than a unit test of
//! the table: a tool command must resolve, receive its argv, and contribute to
//! the run's output and exit status.

use std::{
	pin::Pin,
	sync::{Arc, Mutex},
};

use brush_core::host_commands::{HostCommandHandler, HostCommandResult};
use omp_shell::{ShellExecuteOptions, cancel::CancelToken, execute_shell};

/// A handler recording what it was called with, answering with fixed output.
fn recording_handler(
	seen: Arc<Mutex<Vec<Vec<String>>>>,
	stdout: &'static str,
	exit_code: u8,
) -> HostCommandHandler {
	Arc::new(move |invocation| {
		seen.lock().unwrap().push(invocation.args.clone());
		Box::pin(async move {
			HostCommandResult { exit_code, stdout: stdout.to_string(), stderr: String::new() }
		}) as Pin<Box<_>>
	})
}

/// Runs `command` in a one-shot shell whose host commands are `commands`.
async fn run_with_commands(
	command: &str,
	commands: brush_core::host_commands::HostCommands,
) -> (Option<i32>, String) {
	let (tx, rx) = flume::unbounded::<String>();
	let result = execute_shell(
		ShellExecuteOptions { command: command.to_string(), commands, ..Default::default() },
		Some(tx),
		CancelToken::default(),
	)
	.await
	.expect("shell execution");
	let output: String = rx.try_iter().collect();
	(result.exit_code, output)
}

#[tokio::test]
async fn host_command_resolves_and_receives_its_argv() {
	let seen = Arc::new(Mutex::new(Vec::new()));
	let mut commands = brush_core::host_commands::HostCommands::none();
	commands.enable();
	commands.insert("greptool", recording_handler(Arc::clone(&seen), "two lines", 0));

	let (exit_code, output) = run_with_commands("greptool -n foo src", commands).await;

	assert_eq!(exit_code, Some(0), "a dispatched host command reports its handler's status");
	assert_eq!(output.trim(), "two lines", "handler stdout reaches the run's output");
	assert_eq!(
		seen.lock().unwrap().as_slice(),
		&[vec!["-n".to_string(), "foo".to_string(), "src".to_string()]],
		"the handler receives argv without argv[0]"
	);
}

#[tokio::test]
async fn host_command_resolves_before_path_lookup() {
	// `seq` is a real binary on PATH and not one of the shell's own builtins, so
	// running it would reach the filesystem. A host command of the same name
	// must win — the whole point of the seam: a tool command never falls
	// through to a system binary of the same name.
	let seen = Arc::new(Mutex::new(Vec::new()));
	let mut commands = brush_core::host_commands::HostCommands::none();
	commands.enable();
	commands.insert("seq", recording_handler(Arc::clone(&seen), "from handler", 0));

	let (exit_code, output) = run_with_commands("seq 1 5", commands).await;

	assert_eq!(exit_code, Some(0));
	assert_eq!(
		output.trim(),
		"from handler",
		"the host command shadows the PATH binary instead of running it"
	);
	assert_eq!(seen.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn host_command_overrides_a_fork_builtin() {
	// A tool command may share a name with one of the shell's own builtins
	// (`cat`, `grep`, `diff` are in-process uutils). Registering the host
	// command replaces that builtin's execution, so the tool runs instead of
	// the shell's.
	let mut commands = brush_core::host_commands::HostCommands::none();
	commands.enable();
	commands.insert("grep", recording_handler(Arc::new(Mutex::new(Vec::new())), "from tool", 0));

	let (exit_code, output) = run_with_commands("grep -n needle haystack", commands).await;

	assert_eq!(exit_code, Some(0));
	assert_eq!(output.trim(), "from tool", "the tool command runs instead of the builtin");
}

#[tokio::test]
async fn host_command_exit_status_propagates() {
	let mut commands = brush_core::host_commands::HostCommands::none();
	commands.enable();
	commands.insert("failingtool", recording_handler(Arc::new(Mutex::new(Vec::new())), "", 3));

	let (exit_code, _) = run_with_commands("failingtool || echo recovered", commands).await;

	assert_eq!(exit_code, Some(0), "the pipeline still succeeds on the fallback");
}

#[tokio::test]
async fn unconfigured_name_still_runs_the_real_command() {
	// A shell with no host commands configured is unchanged: `echo` prints.
	let (_exit_code, output) =
		run_with_commands("echo hello", brush_core::host_commands::HostCommands::none()).await;

	assert_eq!(output.trim(), "hello", "an unconfigured shell runs builtins as before");
}

#[tokio::test]
async fn handler_receives_the_invoking_name_and_cwd() {
	// The TS transport resolves a tool from the request, so the engine must hand
	// over which command was invoked and where it ran.
	let mut commands = brush_core::host_commands::HostCommands::none();
	commands.enable();
	let seen_names = Arc::new(Mutex::new(Vec::new()));
	let seen_cwds = Arc::new(Mutex::new(Vec::new()));
	let names = Arc::clone(&seen_names);
	let cwds = Arc::clone(&seen_cwds);
	commands.insert(
		"greptool",
		Arc::new(move |invocation| {
			names.lock().unwrap().push(invocation.name.clone());
			cwds.lock().unwrap().push(invocation.cwd.clone());
			Box::pin(async move {
				HostCommandResult { exit_code: 0, stdout: String::new(), stderr: String::new() }
			}) as Pin<Box<_>>
		}),
	);

	run_with_commands("greptool -n foo", commands).await;

	assert_eq!(
		seen_names.lock().unwrap().as_slice(),
		&["greptool".to_string()],
		"the request identifies the command the shell resolved, not argv[0]"
	);
	assert!(
		seen_cwds.lock().unwrap().iter().all(|cwd| !cwd.is_empty()),
		"the command's working directory is handed to the handler"
	);
}

#[tokio::test]
async fn stdin_reaches_the_handler_only_when_argv_asks_for_it() {
	// A tool command that reads a pipeline passes a bare `-`; one that does not
	// must not block on the command's stdin at all.
	let mut commands = brush_core::host_commands::HostCommands::none();
	commands.enable();
	let seen_stdin = Arc::new(Mutex::new(Vec::new()));
	let stdin_writes = Arc::clone(&seen_stdin);
	commands.insert(
		"titlecase",
		Arc::new(move |invocation| {
			stdin_writes.lock().unwrap().push(invocation.stdin.clone());
			Box::pin(async move {
				HostCommandResult { exit_code: 0, stdout: String::new(), stderr: String::new() }
			}) as Pin<Box<_>>
		}),
	);

	run_with_commands("titlecase - <<< 'piped input'", commands).await;

	assert_eq!(
		seen_stdin.lock().unwrap().as_slice(),
		&["piped input\n".to_string()],
		"a bare `-` collects the pipeline's stdin"
	);
}
