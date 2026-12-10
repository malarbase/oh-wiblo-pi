export * from "./registry";
export * from "./special-tools";
import type { AgentOptions, AgentTelemetryConfig, AgentTool, AgentToolContext } from "@oh-my-pi/pi-agent-core";
import type { EditStore } from "@oh-my-pi/pi-natives";
import type { FetchImpl, ImageContent, Model, ServiceTierByFamily, ToolChoice } from "@oh-my-pi/pi-ai";
import { logger } from "@oh-my-pi/pi-utils";
import type { AsyncJobManager } from "../async/job-manager";
import type { Rule } from "../capability/rule";
import type { EffectiveExtensionRoots } from "../capability/types";
import type { EvalPreludeDefinition } from "../eval/preludes";
import type { PromptTemplate } from "../config/prompt-templates";
import type { Settings } from "../config/settings";
import { EditTool } from "../edit";
import { checkPythonKernelAvailability } from "../eval/py/kernel";
import type { ToolPathWithSource } from "../extensibility/custom-tools";
import type {
	BeforeSubagentSpawnEvent,
	BeforeSubagentSpawnEventResult,
	PreparedExtension,
} from "../extensibility/extensions/types";
import type { Skill } from "../extensibility/skills";
import type { GoalModeState, GoalRuntime } from "../goals";
import { GoalTool } from "../goals/tools/goal-tool";
import type { HindsightSessionState } from "../hindsight/state";
import type { LocalProtocolOptions } from "../internal-urls";
import type { ToolSession as RegistryToolSession } from "./registry";
import { LspTool } from "../lsp";
import type { MCPManager } from "../mcp";
import { ASK_MODE_VALIDATORS } from "../modes/ask-mode/ask-mode-guard";
import { wrapToolWithAskModeGuard } from "../modes/ask-mode/tool-guard";
import { MEMORY_BACKEND_TOOL_NAMES } from "../memory-backend/tool-names";
import type { MnemopiSessionState } from "../mnemopi/state";
import type { PlanModeState } from "../plan-mode/state";
import type { AgentLifecycleManager } from "../registry/agent-lifecycle";
import type { AgentRegistry } from "../registry/agent-registry";
import type { ArtifactManager } from "../session/artifacts";
import type { ClientBridge } from "../session/client-bridge";
import type { CustomMessage } from "../session/messages";
import type { UsageStatistics } from "../session/session-entries";
import type { SessionManager } from "../session/session-manager";
import type { ToolChoiceQueue } from "../session/tool-choice-queue";
import { TaskTool } from "../task";
import type { AgentOutputManager } from "../task/output-manager";
import { type AgentDefinition, canSpawnAtDepth } from "../task/types";
import type { StructuredSubagentSchemaMode } from "../task/task-details";
import type { WorkPoolYieldItem } from "../task/workpool-yield";
import type { EventBus } from "../utils/event-bus";
import { WebSearchTool } from "../web/search";
import type { WorkspaceTree } from "../workspace-tree";
import { AskTool } from "./ask";
import { AstEditTool } from "./ast-edit";
import { AskFollowupQuestionTool } from "./ask-followup-question";
import { AstGrepTool } from "./ast-grep";
import { BashTool } from "./bash";
import { SwitchModeTool } from "./switch-mode";
import { type BuiltinToolName, type HiddenToolName, normalizeToolNames } from "./builtin-names";
import { type CheckpointState, CheckpointTool, type CompletedRewindState, RewindTool } from "./checkpoint";
import { ContextNotesTool, NewContextTool } from "./context-notes";
import { DebugTool } from "./debug";
import { cfgIdaAvailable } from "../ida/install";
import { EvalTool } from "./eval";
import { resolveEvalBackends } from "./eval-backends";
import { GithubTool } from "./gh";
import { GitlabTool } from "./gl";
import { GlobTool } from "./glob";
import { GrepTool } from "./grep";
import { IdaTool } from "./ida";
import { isIrcEnabled } from "../irc/messaging";
import { FindTool, isFindEnabled } from "./jfind";
import { LearnTool } from "./learn";
import { ManageSkillTool } from "./manage-skill";
import { MemoryEditTool } from "./memory-edit";
import { MemoryRecallTool } from "./memory-recall";
import { MemoryReflectTool } from "./memory-reflect";
import { MemoryRetainTool } from "./memory-retain";
import { wrapToolWithMetaNotice } from "./output-meta";
import { ReadTool } from "./read";
import type { PlanProposalHandler } from "./resolve";
import { SecurityScanTool } from "./security-scan";
import { supportsExternalThinking, ThinkTool } from "./think";
import type { TodoPhase } from "./details/todo";
import { TodoTool } from "./todo";
import { WriteTool } from "./write";
import { WaitTool } from "./wait";
import { isMountableUnderXdev, resolveXdevTool, type XdevState } from "./xdev";
import { cfgToolsCommands } from "./settings";
import { isMountableAsToolCommand, resolveToolCommand, type ToolCommandState } from "./tool-commands";
import { YieldTool } from "./yield";

import {
	cfgAskEnabled,
	cfgAstEditEnabled,
	cfgAstGrepEnabled,
	cfgCheckpointEnabled,
	cfgDebugEnabled,
	cfgGithubEnabled,
	cfgGlobEnabled,
	cfgGrepEnabled,
	cfgLaunchEnabled,
	cfgSecurityEnabled,
	cfgTodoEnabled,
	cfgToolsXdev,
	cfgWebSearchEnabled,
} from "./settings";
import { cfgAutolearnEnabled } from "../autolearn/settings";
import { cfgBashEnabled } from "../exec/settings";
import { cfgCompactionExperimentalContextManagement } from "../session/context-settings";
import { cfgPythonInterpreter } from "../eval/settings";
import { cfgExternalThinking } from "../session/settings";
import { cfgGoalEnabled } from "../goals/settings";
import { cfgLspEnabled } from "../lsp/settings";
import { cfgMemoryBackend } from "../memory-backend/settings";
import { cfgTaskMaxRecursionDepth } from "../task/settings";

export * from "../edit";
export * from "../goals";
export * from "../lsp";
export * from "./streaming-output";
export * from "../task";
export * from "../web/search";
export * from "./ask";
export * from "./ast-edit";
export * from "./ast-grep";
export * from "./bash";
export type { BashRenderContext } from "../ui/tools/bash";
export type { BashToolDetails, BashRenderArgs, ShellRendererConfig } from "./details/bash";
export * from "./browser";
export * from "./checkpoint";
export * from "./computer";
export * from "./computer/supervisor";
export * from "./context-notes";
export * from "./debug";
export * from "./essential-tools";
export * from "./eval";
export * from "./eval-backends";
export * from "./file-mutation-queue";
export * from "./file-write-fallback";
export * from "./gh";
export * from "./gl";
export * from "./glob";
export * from "./grep";
export * from "./jfind";
export type { AgentActivitySnapshot, CoordinationDetails, JobSnapshot } from "./details/wait";
export * from "./image-gen";
export * from "./learn";
export * from "./manage-skill";
export * from "./memory-edit";
export * from "./memory-recall";
export * from "./memory-reflect";
export * from "./memory-retain";
export * from "./read";
export * from "./report-tool-issue";
export * from "./resolve";
export type { FindingPriority, FindingDetails, SubmitReviewDetails } from "../task/task-details";
export * from "./security-scan";
export * from "./think";
export * from "./todo";
export * from "./tool-interceptor";
export * from "./tool-state";
export * from "./tts";
export * from "./vibe";
export * from "./wait";
export type { VibeToolDetails } from "./details/vibe";
export * from "./write";
export * from "./tool-commands";
export * from "./yield";
// Upstream re-exports `askPresenter` (its src/ui/tools/ask.tsx presenter); the fork
// renders through @oh-my-pi/pi-tui/tools/ask and has no such presenter, so that
// re-export is not graftable without porting the presenter system.

/** Tool type (AgentTool from pi-ai) */
export type Tool = AgentTool<any, any, any>;

export type ContextFileEntry = {
	path: string;
	content: string;
	depth?: number;
};

/** Image attachment handle exposed to tools for user-facing labels such as `Image #1`. */
export type ImageAttachmentEntry = {
	label: string;
	uri: string;
	image: ImageContent;
	/** Existing content-addressed file path containing the original image bytes. */
	sourcePath: string;
};

/**
 * A late LSP diagnostics result that arrived after the edit/write tool already
 * returned. Surfaced to the model and the transcript via
 * {@link ToolSession.queueDeferredDiagnostics}, batched through the session
 * yield queue like background-job results.
 */
export interface DeferredDiagnosticsEntry {
	/** Absolute path the diagnostics belong to (the renderer shortens it). */
	path: string;
	/** One-line severity summary, e.g. "2 errors". */
	summary: string;
	/** Formatted, ready-to-display diagnostic lines. */
	messages: string[];
	/** True when any message is error severity. */
	errored: boolean;
	/**
	 * Evaluated at injection time (in the dispatcher's stale check): drop the entry
	 * when a newer mutation to the same file has superseded it, so the model never
	 * sees diagnostics for stale content.
	 */
	isStale(): boolean;
}

/** Session context for tool factories */
/** Session context for tool factories. The canonical shape lives in {@link RegistryToolSession};
 *  fork-only additions stay optional so either side remains assignable to the other. */
export interface ToolSession extends RegistryToolSession {
	/** Seance forks: the consulted session's artifacts dir, read in place by history://, artifact://, agent://. */
	readonly seanceSourceArtifactsDir?: string;
	/**
	 * Set when this session's `write` tool was granted only as the `xd://`
	 * transport: `write xd://<tool>` dispatches mounted devices and `local://`
	 * scratch stays writable, but other filesystem writes are rejected. Granted
	 * by {@link createTools} to sessions whose explicit tool list includes `read`
	 * but omits `write`, so xd:// mounting can engage without granting
	 * working-tree writes.
	 */
	deviceOnlyWrite?: boolean;
	/**
	 * Prompt-only preview used while a full-write activation rebuilds. It changes
	 * the advertised schema without relaxing {@link deviceOnlyWrite}; execution
	 * remains restricted until the activation commits.
	 */
	pendingFullWriteDescription?: boolean;
	/** `xd://` presentation state backed by {@link toolRegistry}. */
	xdev?: XdevState;
	/** Session starts with a prewalk hand-off armed. Keeps `todo` in yield-gated
	 *  (subagent) registries: the prewalk plan nudge + todo gate need it. */
	prewalkArmed?: boolean;
	/** Look up an enabled tool through the eval bridge's normal permission pipeline. */
	getEvalBridgeToolNames?: () => readonly string[];
	/** Ask mode state (if active). Read by in-tool ask-mode guards (mirrors plan-mode-guard). */
	getAskModeState?: () => import("../modes/ask-mode/state").AskModeState | undefined;
	/** Replace cached todo phases for this session. */
	persistTodoPhases?: (phases: TodoPhase[]) => void;
	/** Trimmed text of the most recent assistant message, or `undefined` when the
	 *  turn carries no text (e.g. thinking-only). The yield tool uses it to reject
	 *  a data-less `useLastTurn` finalize that would assemble to an empty result.
	 */
	getLastAssistantText?: () => string | undefined;
	/** Resolve a terminal yield's current or immediately preceding report, bound to its call ID. */
	getYieldReportText?: (toolCallId: string) => string | undefined;
	/** Native snapshots, clipboard registers, and no-op guard shared by edit calls. */
	editStore?: EditStore;

	/** Per-session log of unresolved git merge conflict regions surfaced by
	 *  `read`. Each entry gets a stable id N referenced by `write conflict://N`
	 *  to splice the recorded region with replacement content. Lazily initialized
	 *  by `getConflictHistory`. */
	conflictHistory?: import("./conflict-detect").ConflictHistory;

	/** Per-session ledger of post-edit LSP diagnostics already surfaced to the
	 *  model for each file. Lazily initialized by `getDiagnosticsLedger`. */
	diagnosticsLedger?: import("../lsp/diagnostics-ledger").DiagnosticsLedger;
}

export type ToolFactory = (session: ToolSession) => Tool | null | Promise<Tool | null>;

/**
 * Public callable factory map. External callers may invoke `BUILTIN_TOOLS.read(session)` or
 * `BUILTIN_TOOLS[name](session)` to construct a tool directly.
 */
// `ida` is a fork-only built-in; keep it in the callable factory map even though
// the shared built-in-name union does not list it.
export const BUILTIN_TOOLS: Record<BuiltinToolName | "ida", ToolFactory> = {
	read: s => new ReadTool(s),
	security_scan: s => new SecurityScanTool(s),
	bash: s => new BashTool(s),
	edit: s => new EditTool(s),
	ast_grep: s => new AstGrepTool(s),
	ast_edit: s => new AstEditTool(s),
	ask: AskTool.createIf,
	debug: DebugTool.createIf,
	ida: IdaTool.createIf,
	eval: s => new EvalTool(s),
	github: GithubTool.createIf,
	gitlab: GitlabTool.createIf,
	glob: s => new GlobTool(s, { rootPathAlias: true }),
	grep: s => new GrepTool(s),
	find: s => new FindTool(s),
	lsp: LspTool.createIf,
	checkpoint: CheckpointTool.createIf,
	rewind: RewindTool.createIf,
	context_notes: ContextNotesTool.createIf,
	new_context: NewContextTool.createIf,
	task: s => TaskTool.create(s),
	wait: s => new WaitTool(s),
	todo: s => new TodoTool(s),
	web_search: s => new WebSearchTool(s),
	write: s => new WriteTool(s),
	memory_edit: MemoryEditTool.createIf,
	retain: MemoryRetainTool.createIf,
	recall: MemoryRecallTool.createIf,
	reflect: MemoryReflectTool.createIf,
	learn: LearnTool.createIf,
	manage_skill: ManageSkillTool.createIf,
};

export const HIDDEN_TOOLS: Record<HiddenToolName, ToolFactory> = {
	think: () => new ThinkTool(),
	yield: s => new YieldTool(s),
	goal: s => new GoalTool(s),
	switch_mode: s => new SwitchModeTool(s),
	ask_followup_question: s => new AskFollowupQuestionTool(s),
};

export type ToolName = BuiltinToolName;

/**
 * Built-ins whose registration follows live settings through the session's built-in
 * reconcile. Memory-backend tools other than `learn` follow `memory.backend` through
 * the memory backend's own tool replacement instead.
 */
export const SETTINGS_GATED_BUILTIN_TOOL_NAMES: readonly BuiltinToolName[] = (
	Object.keys(BUILTIN_TOOLS) as BuiltinToolName[]
).filter(name => name === "learn" || !(MEMORY_BACKEND_TOOL_NAMES as readonly string[]).includes(name));

/** Built-in tool selection {@link createTools} constructs for a session under its current settings. */
export interface BuiltinToolPlan {
	/** Explicit request after auto-includes; undefined selects every allowed built-in. */
	readonly requestedTools: string[] | undefined;
	/** Built-in and hidden tool names to construct, in construction order. */
	readonly names: string[];
	/** Session restriction plus settings gate shared by construction and live reconcile. */
	isAllowed(name: string): boolean;
}

/**
 * Resolve which built-in tools `session` gets for `toolNames` under the current
 * settings. Shared by {@link createTools} and the live settings reconcile so both
 * honor explicit lists, `restrictToolNames`, and task depth identically.
 */
export async function resolveBuiltinToolPlan(session: ToolSession, toolNames?: string[]): Promise<BuiltinToolPlan> {
	const restrictToolNames = session.restrictToolNames === true;
	const includeYield = session.requireYieldTool === true;
	const enableLsp = session.enableLsp ?? true;
	const requestedTools = restrictToolNames
		? normalizeToolNames(toolNames ?? [])
		: toolNames
			? normalizeToolNames(toolNames)
			: undefined;
	const goalEnabled = cfgGoalEnabled.get(session.settings);
	const goalModeActive = !restrictToolNames && goalEnabled && session.getGoalModeState?.()?.enabled === true;
	const externalThinkingActive =
		cfgExternalThinking.get(session.settings) && supportsExternalThinking(session.getActiveModel?.());
	if (goalModeActive && requestedTools && !requestedTools.includes("goal")) {
		requestedTools.push("goal");
	}
	const backends = resolveEvalBackends(session);
	const allowPython = backends.python;
	const allowJs = backends.js;
	const skipEvalPreflight = session.skipPythonPreflight === true;
	// Eval tool is enabled if ANY backend is reachable. JS needs no preflight, so
	// we only probe Python when JS is disabled — otherwise allowEval is
	// already true and per-backend availability is checked at first invocation.
	let pythonAvailable = true;
	const evalRequested = requestedTools === undefined || requestedTools.includes("eval");
	if (!skipEvalPreflight && !allowJs && evalRequested) {
		if (allowPython) {
			const availability = await logger.time(
				"createTools:pythonCheck",
				checkPythonKernelAvailability,
				session.cwd,
				cfgPythonInterpreter.get(session.settings)?.trim() || undefined,
			);
			pythonAvailable = availability.ok;
			if (!availability.ok) {
				logger.warn("Python kernel unavailable and JS backend disabled", { reason: availability.reason });
			}
		}
	}

	const effectivePythonAllowed = allowPython && pythonAvailable;
	// Eval is exposed whenever any backend is reachable. A backend may be
	// unreachable, in which case eval dispatches exclusively to the others.
	const allowEval = effectivePythonAllowed || allowJs;

	// Checkpoint and rewind are a pair: listing one without the other strands
	// the agent (it can checkpoint but not rewind, or vice versa). Auto-include
	// the sister tool so a one-sided frontmatter `tools:` entry still works.
	// Unlike the AST/auto-learn convenience auto-includes below, this is a
	// safety pairing — it applies to restricted sessions too.
	if (requestedTools && cfgCheckpointEnabled.get(session.settings)) {
		if (requestedTools.includes("checkpoint") && !requestedTools.includes("rewind")) {
			requestedTools.push("rewind");
		} else if (requestedTools.includes("rewind") && !requestedTools.includes("checkpoint")) {
			requestedTools.push("checkpoint");
		}
	}
	// Auto-include AST counterparts when their text-based sibling is present.
	// Restricted callers own the active list and must not have it widened.
	if (requestedTools && !restrictToolNames) {
		if (
			cfgCompactionExperimentalContextManagement.get(session.settings) &&
			requestedTools.includes("read") &&
			requestedTools.includes("grep")
		) {
			if (!requestedTools.includes("context_notes")) requestedTools.push("context_notes");
			if (!requestedTools.includes("new_context")) requestedTools.push("new_context");
		}
		if (goalModeActive && !requestedTools.includes("goal")) {
			requestedTools.push("goal");
		}
		// The mode directives injected into the prompt (ask mode's escape hatch,
		// plan mode's exit) instruct the model to CALL `switch_mode`. An explicit
		// tool list that omits it would advertise a tool the session cannot
		// dispatch, so force-include it the same way `goal` is paired above.
		if (!requestedTools.includes("switch_mode")) {
			requestedTools.push("switch_mode");
		}
		if (
			requestedTools.includes("grep") &&
			!requestedTools.includes("ast_grep") &&
			cfgAstGrepEnabled.get(session.settings)
		) {
			requestedTools.push("ast_grep");
		}
		if (
			requestedTools.includes("edit") &&
			!requestedTools.includes("ast_edit") &&
			cfgAstEditEnabled.get(session.settings)
		) {
			requestedTools.push("ast_edit");
		}
		if (["hindsight", "mnemopi"].includes(cfgMemoryBackend.get(session.settings))) {
			for (const name of ["recall", "retain", "reflect"]) {
				if (!requestedTools.includes(name)) requestedTools.push(name);
			}
		}
		if (cfgMemoryBackend.get(session.settings) === "mnemopi" && !requestedTools.includes("memory_edit")) {
			requestedTools.push("memory_edit");
		}
		if (externalThinkingActive && !requestedTools.includes("think")) {
			requestedTools.push("think");
		}
		// Auto-learn tools are gated by `autolearn.enabled` but, like the memory
		// tools above, must also be force-included into an explicit requestedTools
		// list so a restricted top-level session whose controller/guidance is
		// active still exposes the tools the nudge points at. Gated to top-level
		// (taskDepth 0): the controller only runs there, so a subagent's explicit
		// tool whitelist must never be silently widened with write-capable tools.
		if (cfgAutolearnEnabled.get(session.settings) && (session.taskDepth ?? 0) === 0) {
			if (!requestedTools.includes("manage_skill")) requestedTools.push("manage_skill");
			if (
				["hindsight", "mnemopi", "local"].includes(cfgMemoryBackend.get(session.settings)) &&
				!requestedTools.includes("learn")
			) {
				requestedTools.push("learn");
			}
		}
	}
	const isToolAllowed = (name: string) => {
		// Always callable at top level: the agent must be able to suggest a mode
		// transition from ANY mode, not only from the ones it is currently stuck
		// in. Gated to top-level sessions — a restricted tool list is the host's
		// contract and is never widened here.
		if (name === "switch_mode") return !restrictToolNames;
		// Never in the default set. Explicitly activatable while goal.enabled and
		// no goal record exists yet — /guided-goal enables it so the agent can
		// finish the interview with `goal create`, which turns goal mode on. Once
		// a goal record exists, only an enabled goal keeps the tool: a completed
		// (exiting) or paused goal must stop advertising it on the next rebuild.
		if (name === "goal") {
			if (!goalEnabled || restrictToolNames) return false;
			const goalState = session.getGoalModeState?.();
			return goalState === undefined || goalState.enabled === true || goalState.goal.status === "dropped";
		}
		if (name === "lsp") return enableLsp && cfgLspEnabled.get(session.settings);
		if (name === "bash") return cfgBashEnabled.get(session.settings);
		if (name === "eval") return allowEval;
		if (name === "debug") return cfgDebugEnabled.get(session.settings);
		if (name === "ida") return cfgIdaAvailable.get(session.settings);
		if (name === "todo")
			return (!includeYield || session.prewalkArmed === true) && cfgTodoEnabled.get(session.settings);
		if (name === "glob") return cfgGlobEnabled.get(session.settings);
		if (name === "grep") return cfgGrepEnabled.get(session.settings);
		if (name === "find") return isFindEnabled(session);
		if (name === "github") return cfgGithubEnabled.get(session.settings);
		if (name === "ast_grep") return cfgAstGrepEnabled.get(session.settings);
		if (name === "ast_edit") return cfgAstEditEnabled.get(session.settings);
		if (name === "web_search") return cfgWebSearchEnabled.get(session.settings);
		if (name === "security_scan") return cfgSecurityEnabled.get(session.settings);
		if (name === "think") return externalThinkingActive;
		if (name === "ask") return cfgAskEnabled.get(session.settings);
		if (name === "context_notes" || name === "new_context")
			return cfgCompactionExperimentalContextManagement.get(session.settings);
		if (name === "checkpoint" || name === "rewind")
			return (
				cfgCheckpointEnabled.get(session.settings) &&
				((session.taskDepth ?? 0) === 0 || requestedTools !== undefined)
			);
		if (name === "wait") {
			return (
				(session.enableIrc !== false && isIrcEnabled(session.settings, session.taskDepth ?? 0)) ||
				cfgLaunchEnabled.get(session.settings)
			);
		}
		if (name === "retain" || name === "recall" || name === "reflect") {
			return ["hindsight", "mnemopi"].includes(cfgMemoryBackend.get(session.settings));
		}
		if (name === "memory_edit") return cfgMemoryBackend.get(session.settings) === "mnemopi";
		if (name === "manage_skill")
			return (
				cfgAutolearnEnabled.get(session.settings) &&
				((session.taskDepth ?? 0) === 0 || requestedTools !== undefined)
			);
		if (name === "learn") {
			return (
				cfgAutolearnEnabled.get(session.settings) &&
				((session.taskDepth ?? 0) === 0 || requestedTools !== undefined) &&
				["hindsight", "mnemopi", "local"].includes(cfgMemoryBackend.get(session.settings))
			);
		}
		if (name === "task") {
			return canSpawnAtDepth(cfgTaskMaxRecursionDepth.get(session.settings), session.taskDepth ?? 0);
		}
		return true;
	};
	if (includeYield && requestedTools && !requestedTools.includes("yield")) {
		requestedTools.push("yield");
	}

	const names = requestedTools?.filter(
		name => (name in BUILTIN_TOOLS || name in HIDDEN_TOOLS) && isToolAllowed(name),
	) ?? [
		...Object.keys(BUILTIN_TOOLS).filter(isToolAllowed),
		...(externalThinkingActive ? ["think"] : []),
		...(includeYield ? ["yield"] : []),
		...(goalModeActive ? ["goal"] : []),
		// Fork: switch_mode lives in HIDDEN_TOOLS, so the BUILTIN_TOOLS scan
		// above misses it; still advertise it to non-restricted sessions.
		...(restrictToolNames ? [] : ["switch_mode"]),
	];
	return { requestedTools, names, isAllowed: isToolAllowed };
}

/**
 * Allocates `xd://` presentation state over the session's canonical tool map.
 *
 * Identical to {@link createToolCommandState} — both transports mount tools over
 * one canonical map and one resolved name set — so this delegates rather than
 * building a second state object that could drift from the one commands use.
 */
export function createXdevState(
	session: ToolSession,
	tools: Map<string, Tool>,
	builtInNames: Set<string>,
	mountedNames: Set<string> = new Set(),
): XdevState {
	return createToolCommandState(session, tools, builtInNames, mountedNames);
}

/** Allocates tool command presentation state over the session's canonical tool map. */
export function createToolCommandState(
	session: ToolSession,
	tools: Map<string, Tool>,
	builtInNames: Set<string>,
	mountedNames: Set<string> = new Set(),
): ToolCommandState {
	const state: ToolCommandState = {
		tools,
		mountedNames,
		builtInNames,
		isActive: name => session.isToolActive?.(name) === true,
		// Card rendering reads the same predicate as execution: mounted commands
		// plus active top-level tools.
		resolve: name => resolveToolCommand(state, name),
	};
	return state;
}

export async function createTools(session: ToolSession, toolNames?: string[]): Promise<Tool[]> {
	const restrictToolNames = session.restrictToolNames === true;
	const { requestedTools, names } = await resolveBuiltinToolPlan(session, toolNames);
	// createTools may be called more than once for the same ToolSession. A later
	// explicit (or full-set) write request is a real grant and must upgrade any
	// device-only transport left by an earlier read-only call.
	if (requestedTools === undefined || requestedTools.includes("write")) {
		session.deviceOnlyWrite = undefined;
		session.pendingFullWriteDescription = undefined;
	}
	const allTools: Record<string, ToolFactory> = { ...BUILTIN_TOOLS, ...HIDDEN_TOOLS };
	const baseEntries = names.map(name => [name, allTools[name]] as const);

	const activeToolNames = new Set(names);
	if (session.setActiveToolNames) {
		session.setActiveToolNames(activeToolNames);
	} else {
		session.isToolActive = name => activeToolNames.has(name);
	}

	// Ask-mode enforcement rides the tool factory: every tool createTools
	// materializes — base entries, hidden tools, and the late write/read
	// transports below — passes through `wrapToolWithAskModeGuard` exactly
	// once, so the static read-only set plus ASK_MODE_VALIDATORS decide each
	// call against live session state. A future built-in needs no per-tool
	// guard call site (the pattern that died in the Sep 2026 sync).
	const wrapProduced = <T extends Tool>(tool: T): T =>
		wrapToolWithAskModeGuard(wrapToolWithMetaNotice(tool), () => session.getAskModeState?.(), ASK_MODE_VALIDATORS);

	const baseResults = await Promise.all(
		baseEntries.map(async ([name, factory]) => {
			const tool = await logger.time(`createTools:${name}`, factory as ToolFactory, session);
			return tool ? wrapProduced(tool) : null;
		}),
	);
	let tools = baseResults.filter((r): r is Tool => r !== null);
	const toolRegistry = session.toolRegistry ?? new Map<string, Tool>();
	session.toolRegistry = toolRegistry;
	const builtInNames = new Set(tools.map(tool => tool.name));
	for (const tool of tools) toolRegistry.set(tool.name, tool);

	const xdevRequested = !restrictToolNames && cfgToolsXdev.get(session.settings);
	// xd:// mounting rides the write tool as its execution transport, so a
	// session whose explicit tool list grants `read` but omits `write` would
	// allocate no xd:// state and expose every later-registered MCP/extension
	// tool top-level with its full schema on every request — the opposite of
	// the intended restriction, and enough to overflow narrow provider context
	// windows on MCP-heavy sessions. Grant a device-only `write` instead:
	// `write xd://<tool>` dispatches mounted devices while filesystem writes
	// outside the local:// session scratch stay rejected (enforced by WriteTool
	// via `session.deviceOnlyWrite`). Mounted tools gain no capability: without
	// mounting, they were already presented — and callable — top-level.
	if (
		xdevRequested &&
		requestedTools !== undefined &&
		!tools.some(tool => tool.name === "write") &&
		tools.some(tool => tool.name === "read")
	) {
		session.deviceOnlyWrite = true;
		const writeTool = await logger.time("createTools:write:xdev-transport", BUILTIN_TOOLS.write, session);
		if (writeTool) {
			const wrapped = wrapProduced(writeTool);
			tools.push(wrapped);
			toolRegistry.set(wrapped.name, wrapped);
			builtInNames.add(wrapped.name);
		} else {
			session.deviceOnlyWrite = undefined;
		}
	}

	// Tool commands mount only when the session opted in AND the shell can run
	// them: the command transport lives inside `bash`, so a session without it
	// keeps every enabled tool top-level.
	const toolCommandsEnabled =
		!restrictToolNames && cfgToolsCommands.get(session.settings) && tools.some(tool => tool.name === "bash");
	if (toolCommandsEnabled) {
		const mountBuiltinTools = requestedTools === undefined;
		const mountedNames = new Set<string>();
		const kept: Tool[] = [];
		for (const tool of tools) {
			// `isMountableAsToolCommand` already refuses a name the shell
			// resolves itself (a reserved word, a fork builtin such as `grep`),
			// so a tool that could never dispatch is never hidden by mounting.
			const mountable = mountBuiltinTools && isMountableAsToolCommand(tool) && tool.name in BUILTIN_TOOLS;
			if (mountable) mountedNames.add(tool.name);
			else kept.push(tool);
		}
		session.toolCommands = createToolCommandState(session, toolRegistry, builtInNames, mountedNames);
		tools = kept;
		// Mounted commands are not top-level tools, so the active set must lose
		// them: leaving them in would report a mountable tool as active when it
		// is no longer exposable, and consumers key off that to decide whether to
		// inline docs or present a schema.
		const finalActiveNames = new Set(tools.map(tool => tool.name));
		if (session.setActiveToolNames) session.setActiveToolNames(finalActiveNames);
		else session.isToolActive = name => finalActiveNames.has(name);
	}
	// Ordinary sessions use xd:// for discoverable built-ins, custom tools, and
	// MCP tools. Structured children must expose only their host-provided names,
	// so never allocate a registry that later SDK assembly could populate.
	// Explicitly requested built-ins retain their top-level presentation.
	const xdevEnabled = xdevRequested && tools.some(tool => tool.name === "write");
	const mountBuiltinTools = requestedTools === undefined;
	if (xdevEnabled) {
		const mountedNames = new Set<string>();
		const kept: Tool[] = [];
		for (const tool of tools) {
			const mountable = mountBuiltinTools && isMountableUnderXdev(tool) && tool.name in BUILTIN_TOOLS;
			if (mountable) mountedNames.add(tool.name);
			else kept.push(tool);
		}
		session.xdev = createXdevState(session, toolRegistry, builtInNames, mountedNames);
		tools = kept;
	}
	// Staged previews from deferrable tools (e.g. ast_edit) resolve through a
	// `write` to xd://resolve/reject, so retain write whenever one can stage.
	const xdevMounted = (session.xdev?.mountedNames.size ?? 0) > 0;
	if (
		!restrictToolNames &&
		tools.some(tool => tool.deferrable === true) &&
		!tools.some(tool => tool.name === "write")
	) {
		const writeTool = await logger.time("createTools:write", BUILTIN_TOOLS.write, session);
		if (writeTool) {
			const wrapped = wrapProduced(writeTool);
			tools.push(wrapped);
			toolRegistry.set(wrapped.name, wrapped);
			builtInNames.add(wrapped.name);
		}
	}
	if (!restrictToolNames && xdevMounted && !tools.some(tool => tool.name === "read")) {
		const readTool = await logger.time("createTools:read", BUILTIN_TOOLS.read, session);
		if (readTool) {
			const wrapped = wrapProduced(readTool);
			tools.push(wrapped);
			toolRegistry.set(wrapped.name, wrapped);
			builtInNames.add(wrapped.name);
		}
	}
	if (xdevEnabled) {
		const finalActiveNames = new Set(tools.map(tool => tool.name));
		if (session.setActiveToolNames) session.setActiveToolNames(finalActiveNames);
		else session.isToolActive = name => finalActiveNames.has(name);
	}

	return tools;
}

/** Result for a single question in a legacy multi-question ask call. */
export interface QuestionResult {
	id: string;
	question: string;
	options: string[];
	multi: boolean;
	selectedOptions: string[];
	customInput?: string;
	/** Optional note attached to the selected answer in the rich ask dialog. */
	note?: string;
	/** True when the answer was auto-selected because the dialog timed out. */
	timedOut?: boolean;
}

export type { AskToolDetails } from "./details/ask";
export type {
	TodoStatus,
	TodoOperation,
	TodoItem,
	TodoPhase,
	TodoCompletionTransition,
	TodoToolDetails,
	CollapsedTodoSelection,
} from "./details/todo";
export type { ThinkRenderArgs } from "./details/think";
export type { ResolutionDeviceName, ResolveDetails } from "./resolve";
export type {
	GhToolDetails,
	GhPrCheckoutSummary,
	GhRunWatchJobDetails,
	GhRunWatchRunDetails,
	GhRunWatchFailedLogDetails,
	GhRunWatchViewDetails,
} from "./details/github";
