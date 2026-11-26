//! The tool-command transport refuses to mount a tool whose name the shell
//! resolves itself, so the reserved-name list is the contract between the shell
//! engine and the TS transport. It is derived from the engine's own tables
//! (brush-core keywords, the builtin registries, the self-run shells), which is
//! what these tests defend: a regression to a transcribed or hard-coded list
//! would silently let a tool claim a name the engine already owns.

use omp_shell::reserved_command_names;

#[test]
fn bash_reserved_words_are_reserved() {
	let names = reserved_command_names();
	for keyword in [
		"if", "then", "else", "elif", "fi", "case", "esac", "for", "select", "while", "until", "do",
		"done", "in", "function", "time", "coproc", "{", "}", "!", "[[", "]]",
	] {
		assert!(
			names.iter().any(|name| name == keyword),
			"bash reserved word {keyword:?} is missing; a tool command could shadow it and never run"
		);
	}
}

#[test]
fn engine_builtins_are_reserved() {
	let names = reserved_command_names();
	// One special, one regular, and one bash-mode-only builtin: they come from
	// different branches of default_builtins, so all three must resolve.
	for builtin in ["cd", "echo", "eval", "export", "read", "set", "trap", "builtin", "declare"] {
		assert!(
			names.iter().any(|name| name == builtin),
			"builtin {builtin:?} is missing from the reserved names"
		);
	}
}

#[test]
fn pi_inprocess_builtins_are_reserved() {
	let names = reserved_command_names();
	// pi-builtins' utility (uutils) and process sets are registered ahead of any
	// PATH lookup, so a tool named after one of them could never run.
	for builtin in ["kill", "jobs", "wait", "true", "false", "basename"] {
		assert!(
			names.iter().any(|name| name == builtin),
			"in-process builtin {builtin:?} is missing from the reserved names"
		);
	}
}

#[test]
fn self_run_shells_are_reserved() {
	let names = reserved_command_names();
	for shell in ["sh", "bash", "zsh"] {
		assert!(
			names.iter().any(|name| name == shell),
			"shell {shell:?} runs in-engine and must stay reserved"
		);
	}
}

#[test]
fn tool_names_the_engine_does_not_resolve_are_not_reserved() {
	let names = reserved_command_names();
	// Mountable tools, none of which the engine resolves as a builtin, keyword
	// or self-run shell. A regression that folded these into the list would
	// silently unmount them from the command transport.
	for tool in [
		"write",
		"edit",
		"todo",
		"ask",
		"web_search",
		"lsp",
		"task",
		"search",
		"notebook",
		"checkpoint",
	] {
		assert!(
			!names.iter().any(|name| name == tool),
			"tool name {tool:?} must not be reserved"
		);
	}
}

#[test]
fn names_the_engine_owns_stay_reserved_even_when_a_tool_shares_them() {
	let names = reserved_command_names();
	// pi's in-process uutils builtins win over any tool of the same name, so a
	// `grep` or `read` tool command would never reach the tool: the engine runs
	// its own. These must stay reserved; the transport's job is to keep such
	// tools top-level instead of mounting them.
	for name in ["grep", "read", "diff", "cd", "bash"] {
		assert!(
			names.iter().any(|n| n == name),
			"{name:?} is resolved by the engine and must stay reserved"
		);
	}
}

#[test]
fn names_are_sorted_and_deduplicated() {
	let names = reserved_command_names();
	let mut sorted = names.clone();
	sorted.sort();
	sorted.dedup();
	assert_eq!(names, sorted, "reserved names must be sorted and deduplicated");
}