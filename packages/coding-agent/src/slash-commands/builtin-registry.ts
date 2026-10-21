import { clearSubmittedText, restoreDetachedDraft } from "./helpers/draft";
import type { AutocompleteItem } from "../autocomplete/autocomplete";
import { COLLAB_GUEST_ALLOWED_COMMANDS } from "../collab/guest";
import { reportTextView } from "../modes/controllers/command-views";
import type { InteractiveModeContext } from "../modes/types";
import { isLocalAgentSession } from "../session/agent-session-handle";
import { BUILTIN_COMMIT_SLASH_COMMANDS } from "./builtin-commit";
import {
	buildArgumentCompletions,
	buildCompactArgumentCompletions,
	buildCompactInlineHint,
	buildDirectoryArgumentCompletions,
	buildEffortArgumentCompletions,
	buildEffortInlineHint,
	buildLocalFileArgumentCompletions,
	buildMcpArgumentCompletions,
	buildModelRoleCompletions,
	buildStaticInlineHint,
	buildSubcommandInlineHint,
} from "./builtin-completions";
import { BUILTIN_SKILLS_SLASH_COMMANDS } from "./builtin-skills";
import { listSavedPlans } from "../plan-mode/storage";
import { handleAddProviderCommand } from "./commands/add-provider";
import { commandConsumed, parseSlashCommand } from "./helpers/parse";
import type {
	BuiltinSlashCommand,
	ParsedSlashCommand,
	SlashCommandResult,
	SlashCommandRuntime,
	SlashCommandSpec,
	SubcommandDef,
	TuiSlashCommandRuntime,
} from "./types";

import { BUILTIN_COLLABORATION_SLASH_COMMANDS } from "./builtin-collaboration";
import { BUILTIN_CONTROL_SLASH_COMMANDS } from "./builtin-control";
import { BUILTIN_LIFECYCLE_SLASH_COMMANDS } from "./builtin-lifecycle";
import { BUILTIN_MARKETPLACE_SLASH_COMMANDS, reloadTuiPluginState } from "./builtin-marketplace";
import { BUILTIN_MODE_SLASH_COMMANDS } from "./builtin-modes";
import { BUILTIN_SESSION_SLASH_COMMANDS } from "./builtin-session";
export type { BuiltinSlashCommand, SubcommandDef } from "./types";

/** TUI-specific runtime accepted by `executeBuiltinSlashCommand`. */
export type BuiltinSlashCommandRuntime = TuiSlashCommandRuntime;

export interface TuiBuiltinSlashCommand extends BuiltinSlashCommand {
	getArgumentCompletions?: (prefix: string) => AutocompleteItem[] | null | Promise<AutocompleteItem[] | null>;
	getInlineHint?: (argumentText: string) => string | null;
	getAutocompleteDescription?: () => string | undefined;
}

const BUILTIN_SLASH_COMMAND_REGISTRY: ReadonlyArray<SlashCommandSpec> = [
	// Upstream composition: satellite arrays first; inline defs below carry
	// fork-only commands and intentional fork deltas (last-wins lookup).
	...BUILTIN_MODE_SLASH_COMMANDS,
	...BUILTIN_COLLABORATION_SLASH_COMMANDS,
	...BUILTIN_SESSION_SLASH_COMMANDS,
	...BUILTIN_COMMIT_SLASH_COMMANDS,
	// Fork delta: the `debug` name belongs to the debug-mode toggle below, so
	// upstream's selector spec is filtered out here — its capability stays
	// reachable as `/debug tools` (and via the global debug keybinding).
	...BUILTIN_LIFECYCLE_SLASH_COMMANDS.filter(command => command.name !== "debug"),
	...BUILTIN_MARKETPLACE_SLASH_COMMANDS,
	...BUILTIN_SKILLS_SLASH_COMMANDS,
	...BUILTIN_CONTROL_SLASH_COMMANDS,
	{
		name: "ask",
		description: "Toggle ask mode (read-only, no write tools)",
		handleTui: async (_command, runtime) => {
			runtime.ctx.editor.setText("");
			await runtime.ctx.handleAskModeCommand();
		},
	},
	{
		name: "agent",
		description: "Switch to standard agent mode",
		handleTui: async (_command, runtime) => {
			runtime.ctx.editor.setText("");
			if (runtime.ctx.planModeEnabled) {
				await runtime.ctx.handlePlanModeCommand();
			} else if (runtime.ctx.askModeEnabled) {
				await runtime.ctx.handleAskModeCommand();
			} else if (runtime.ctx.debugModeEnabled) {
				await runtime.ctx.handleDebugModeCommand();
			} else {
				runtime.ctx.showStatus("Agent mode is active.");
			}
		},
	},
	{
		name: "debug",
		description: "Toggle debug mode (debug with runtime evidence)",
		allowArgs: true,
		subcommands: [{ name: "tools", description: "Open debug tools selector" }],
		handleTui: async (command, runtime) => {
			const args = command.args.trim().toLowerCase();
			runtime.ctx.editor.setText("");
			if (args === "") {
				await runtime.ctx.handleDebugModeCommand();
			} else if (args === "tools") {
				await runtime.ctx.showDebugSelector();
			} else {
				runtime.ctx.showWarning(`Usage: /${command.name} [tools]`);
			}
		},
	},
	// [stale duplicate removed: satellite version governs]
	// [stale duplicate removed: satellite version governs]
	{
		name: "drop",
		description: "Delete the current session and start a new one",
		handleTui: async (_command, runtime) => {
			runtime.ctx.editor.setText("");
			await runtime.ctx.handleDeleteCommand();
		},
	},
	// [stale duplicate removed: satellite version governs]
	// [stale duplicate removed: satellite version governs]
	// [stale duplicate removed: satellite version governs]
	// [stale duplicate removed: satellite version governs]
	{
		name: "refresh-models",
		description: "Force re-fetch model discovery for all or a specific provider",
		inlineHint: "[provider]",
		allowArgs: true,
		handle: async (command, runtime) => {
			const registry = runtime.session.modelRegistry;
			const provider = command.args.trim();
			if (provider) {
				const discoverable = registry.getDiscoverableProviders();
				if (!discoverable.includes(provider)) {
					await runtime.output(
						`Unknown discoverable provider: ${provider}. Available: ${discoverable.join(", ") || "(none)"}`,
					);
					return commandConsumed();
				}
				await runtime.output(`Refreshing models for ${provider}...`);
				await registry.refreshProvider(provider, "online");
				const state = registry.getProviderDiscoveryState(provider);
				const count = state?.models.length ?? 0;
				await runtime.output(
					`Refreshed ${provider}: ${count} model${count === 1 ? "" : "s"} (${state?.status ?? "unknown"}).`,
				);
			} else {
				await runtime.output("Refreshing all model providers...");
				await registry.refresh("online");
				const providers = registry.getDiscoverableProviders();
				const summary = providers
					.map(p => {
						const s = registry.getProviderDiscoveryState(p);
						return `${p}: ${s?.models.length ?? 0} (${s?.status ?? "?"})`;
					})
					.join(", ");
				await runtime.output(`Models refreshed. ${summary}`);
			}
			return commandConsumed();
		},
	},
	{
		name: "add-provider",
		description: "Add a custom model provider",
		allowArgs: true,
		inlineHint: "<name> <baseUrl> <apiKey>",
		...handleAddProviderCommand,
	},
];

const BUILTIN_SLASH_COMMAND_LOOKUP = new Map<string, SlashCommandSpec>();
for (const command of BUILTIN_SLASH_COMMAND_REGISTRY) {
	BUILTIN_SLASH_COMMAND_LOOKUP.set(command.name, command);
	for (const alias of command.aliases ?? []) {
		BUILTIN_SLASH_COMMAND_LOOKUP.set(alias, command);
	}
}

export const BUILTIN_SLASH_COMMAND_RESERVED_NAMES: ReadonlySet<string> = new Set(BUILTIN_SLASH_COMMAND_LOOKUP.keys());

function buildPlanArgumentCompletions(
	subcommands: SubcommandDef[],
	runtime: TuiSlashCommandRuntime,
): (argumentPrefix: string) => Promise<AutocompleteItem[] | null> {
	const genericCompletions = buildArgumentCompletions(subcommands);
	return async (argumentPrefix: string) => {
		const spaceIndex = argumentPrefix.indexOf(" ");
		if (spaceIndex === -1) return genericCompletions(argumentPrefix);

		const rawSubcommand = argumentPrefix.slice(0, spaceIndex).toLowerCase();
		if (rawSubcommand !== "run" && rawSubcommand !== "load") return null;
		const namePrefix = argumentPrefix.slice(spaceIndex + 1).toLowerCase();

		try {
			const plans = await listSavedPlans({
				cwd: runtime.ctx.sessionManager.getCwd(),
				getArtifactsDir: () => runtime.ctx.sessionManager.getArtifactsDir(),
				getSessionId: () => runtime.ctx.sessionManager.getSessionId(),
			});
			const matches: AutocompleteItem[] = plans
				.filter(p => p.name.toLowerCase().startsWith(namePrefix))
				.map(p => ({
					value: `${rawSubcommand} ${p.name} `,
					label: p.name,
					description: `${p.location} plan (${p.url})`,
				}));
			return matches.length > 0 ? matches : null;
		} catch {
			return null;
		}
	};
}

/** Builtin command metadata used for slash-command autocomplete and help text. */
export const BUILTIN_SLASH_COMMAND_DEFS: ReadonlyArray<BuiltinSlashCommand> = BUILTIN_SLASH_COMMAND_REGISTRY.map(
	command => ({
		name: command.name,
		aliases: command.aliases,
		allowArgs: command.allowArgs === true,
		modelArgument: command.modelArgument,
		// Getter: some descriptions name keys, formatted at read time (theme/preset may change).
		get description() {
			return command.description;
		},
		icon: command.icon,
		subcommands: command.subcommands,
		subcommandOptional: command.subcommandOptional,
		inlineHint: command.inlineHint,
		getTuiAutocompleteDescription: command.getTuiAutocompleteDescription,
	}),
);

function materializeTuiBuiltinSlashCommand(
	cmd: BuiltinSlashCommand,
	runtime?: TuiSlashCommandRuntime,
): TuiBuiltinSlashCommand {
	const materialized: TuiBuiltinSlashCommand = { ...cmd };
	const { subcommands, inlineHint } = cmd;
	// `/mcp`, `/effort`, and `/compact` narrow their declarative lists to live
	// session state so the dropdown never offers a value the session cannot use.
	if (subcommands && runtime && cmd.name === "mcp") {
		materialized.getArgumentCompletions = buildMcpArgumentCompletions(subcommands, runtime);
		materialized.getInlineHint = buildSubcommandInlineHint(subcommands);
	} else if (subcommands && runtime && cmd.name === "effort") {
		materialized.getArgumentCompletions = buildEffortArgumentCompletions(runtime);
		materialized.getInlineHint = buildEffortInlineHint(runtime);
	} else if (subcommands && runtime && cmd.name === "compact") {
		materialized.getArgumentCompletions = buildCompactArgumentCompletions(subcommands, runtime);
		materialized.getInlineHint = buildCompactInlineHint(subcommands, runtime);
	} else if (subcommands && runtime && cmd.name === "plan") {
		materialized.getArgumentCompletions = buildPlanArgumentCompletions(subcommands, runtime);
		materialized.getInlineHint = buildSubcommandInlineHint(subcommands);
	} else if (subcommands) {
		const options = { optional: cmd.subcommandOptional };
		materialized.getArgumentCompletions = buildArgumentCompletions(subcommands, options);
		materialized.getInlineHint = buildSubcommandInlineHint(subcommands, options);
	} else {
		const complete =
			cmd.name === "move"
				? buildDirectoryArgumentCompletions()
				: runtime && cmd.name === "local"
					? buildLocalFileArgumentCompletions(runtime)
					: runtime && cmd.modelArgument
						? buildModelRoleCompletions(runtime)
						: undefined;
		if (complete) materialized.getArgumentCompletions = complete;
		if (inlineHint) materialized.getInlineHint = buildStaticInlineHint(inlineHint);
	}
	if (runtime && cmd.getTuiAutocompleteDescription) {
		materialized.getAutocompleteDescription = () => cmd.getTuiAutocompleteDescription?.(runtime);
	}
	return materialized;
}

/** Builtin slash commands with completion functions derived from their declarative definitions. */
export const BUILTIN_SLASH_COMMANDS: ReadonlyArray<TuiBuiltinSlashCommand> = BUILTIN_SLASH_COMMAND_DEFS.map(cmd =>
	materializeTuiBuiltinSlashCommand(cmd),
);

export function buildTuiBuiltinSlashCommands(runtime: TuiSlashCommandRuntime): ReadonlyArray<TuiBuiltinSlashCommand> {
	return BUILTIN_SLASH_COMMAND_DEFS.map(cmd => materializeTuiBuiltinSlashCommand(cmd, runtime));
}

/**
 * Unified registry exposed for cross-mode tooling. Each spec carries at least
 * one of `handle` / `handleTui`. The TUI dispatcher prefers `handleTui`; the
 * ACP dispatcher requires `handle` and skips TUI-only entries.
 */
export const BUILTIN_SLASH_COMMANDS_INTERNAL: ReadonlyArray<SlashCommandSpec> = BUILTIN_SLASH_COMMAND_REGISTRY;

/**
 * Execute a builtin slash command in the interactive TUI.
 *
 * Returns `false` when no builtin matched. Returns `true` when a command
 * consumed the input entirely. Returns a `string` when the command was handled
 * but remaining text should be sent as a prompt.
 */
export async function executeBuiltinSlashCommand(
	text: string,
	runtime: BuiltinSlashCommandRuntime,
): Promise<string | boolean> {
	const parsed = parseSlashCommand(text);
	if (!parsed) return false;

	const command = BUILTIN_SLASH_COMMAND_LOOKUP.get(parsed.name);
	if (!command) return false;
	if (parsed.args.length > 0 && !command.allowArgs) return false;
	// Collab guests run a read-mostly replica: session-mutating builtins are
	// host-only; the allowlist covers purely local/read-only commands.
	if (runtime.ctx.collabGuest && !COLLAB_GUEST_ALLOWED_COMMANDS[command.name]) {
		runtime.ctx.showStatus(`/${command.name} is host-only during a collab session`);
		// A detached draft already left the editor: give it back, images included.
		if (runtime.draftDetached) {
			restoreDetachedDraft(
				runtime.ctx.composer,
				runtime.input?.richText ?? parsed.text,
				runtime.input?.images,
				runtime.input?.imageLinks,
			);
		} else {
			clearSubmittedText(runtime);
		}
		return true;
	}
	if (command.handleTui) return promptOrConsumed(await command.handleTui(parsed, runtime));
	if (command.handle) {
		// No TUI-specific override: adapt the text-mode `handle`, routing output
		// through `ctx.showStatus` and clearing the editor after the call.
		const ctx = runtime.ctx;
		const result = await command.handle(
			parsed,
			buildTuiSlashCommandRuntime(
				ctx,
				{
					session: ctx.session,
					sessionManager: ctx.sessionManager,
					settings: ctx.settings,
					cwd: ctx.sessionManager.getCwd(),
				},
				command,
			),
		);
		clearSubmittedText(runtime);
		return promptOrConsumed(result);
	}
	return false;
}

/**
 * Execute a builtin slash command from a focused subagent view through its
 * text-mode `handle`, bound to the viewed session. Reports such as `/tools`,
 * `/dump` and `/context` then answer for the focused subagent instead of the
 * main session.
 *
 * Returns `false` when the input is not a text-mode builtin, the command
 * rejects the given arguments, or the view session is not a local session (a
 * worker-thread subagent cannot run commands in this process).
 */
export async function executeViewedBuiltinSlashCommand(
	text: string,
	runtime: BuiltinSlashCommandRuntime,
): Promise<string | boolean> {
	const parsed = parseSlashCommand(text);
	if (!parsed) return false;
	const command = BUILTIN_SLASH_COMMAND_LOOKUP.get(parsed.name);
	if (!command?.handle) return false;
	if (parsed.args.length > 0 && !command.allowArgs) return false;
	const viewed = runtime.ctx.viewSession;
	if (!isLocalAgentSession(viewed)) return false;
	const ctx = runtime.ctx;
	const result = await command.handle(
		parsed,
		buildTuiSlashCommandRuntime(
			ctx,
			{
				session: viewed,
				sessionManager: viewed.sessionManager,
				settings: viewed.settings,
				cwd: viewed.sessionManager.getCwd(),
			},
			command,
			true,
		),
	);
	return promptOrConsumed(result);
}

/**
 * Adapt a builtin's text-mode `handle` to the interactive TUI: output goes to a
 * status line (a titled report panel for multi-line text when `multilineReport`
 * is set, or via `runtime.report`) and the runtime resolves the session facts
 * from `facts`. `command` titles the report panel.
 */
function buildTuiSlashCommandRuntime(
	ctx: InteractiveModeContext,
	facts: Pick<SlashCommandRuntime, "session" | "sessionManager" | "settings" | "cwd">,
	command: SlashCommandSpec,
	multilineReport = false,
): SlashCommandRuntime {
	const showReport = (title: string, text: string) => {
		ctx.showCommandReport({ title, body: () => reportTextView(text.trim()) });
	};
	return {
		...facts,
		output: (text: string) => {
			if (multilineReport && text.includes("\n")) showReport(command.description, text);
			else ctx.showStatus(text);
		},
		report: (title: string, text: string) => showReport(title, text),
		refreshCommands: () => ctx.refreshSlashCommandState(),
		reloadPlugins: () => reloadTuiPluginState(ctx),
		notifySessionPinChanged: (sessionId: string, pinned: boolean) => ctx.applySessionPin(sessionId, pinned),
	};
}

function promptOrConsumed(result: SlashCommandResult | void): string | true {
	return result && "prompt" in result ? result.prompt : true;
}

/** Look up a unified spec by name or alias. Used by the ACP dispatcher. */
export function lookupBuiltinSlashCommand(name: string): SlashCommandSpec | undefined {
	return BUILTIN_SLASH_COMMAND_LOOKUP.get(name);
}

export type { ParsedSlashCommand, SlashCommandResult, SlashCommandRuntime, SlashCommandSpec, TuiSlashCommandRuntime };
