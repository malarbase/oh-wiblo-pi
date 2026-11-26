/** Staged-action commands, as bash commands (`resolve "<reason>"`) or tools: `resolve`/`reject` apply/discard the pending
 *  preview, `propose` submits the plan; the preview reminder and plan-mode prompt teach the call shape, not the system prompt. */
import { type } from "@oh-my-pi/omptype";
import type { AgentTool, AgentToolContext, AgentToolResult, CustomMessage } from "@oh-my-pi/pi-agent-core";
import { errorMessage, isRecord, prompt } from "@oh-my-pi/pi-utils";
import resolveReminderPrompt from "../prompts/system/resolve-reminder.md" with { type: "text" };
import resolveUnsatisfiedPrompt from "../prompts/system/resolve-unsatisfied.md" with { type: "text" };
import type { Tool, ToolSession } from ".";
import { earlierCalls, everyCall } from "./earlier-calls";
import {
	PROPOSE_COMMAND_NAME,
	REJECT_COMMAND_NAME,
	RESOLVE_COMMAND_NAME,
	type ResolutionCommandName,
	type ResolveAction,
	type ResolveDetails,
	type ResolveInvocation,
} from "./details/resolve";
import { createReportIssueTool, isAutoQaEnabled } from "./report-tool-issue";
import { ToolError } from "./tool-errors";
import { toolCommandCallName, toolCommandDispatches } from "./tool-commands";
import type { XdevDispatch } from "./xdev";
export { type ResolveDetails };

/** The fork's xd:// devices use the same words as the command transport commands. */
export const RESOLVE_DEVICE_NAME = RESOLVE_COMMAND_NAME;
export const REJECT_DEVICE_NAME = REJECT_COMMAND_NAME;
export const PROPOSE_DEVICE_NAME = PROPOSE_COMMAND_NAME;
export type ResolutionDeviceName = ResolutionCommandName;

const XD_URL_PREFIX = "xd://";

/** The plain-text resolution device URLs (`xd://resolve`, …). */
export const RESOLVE_DEVICE_PATH = `${XD_URL_PREFIX}${RESOLVE_DEVICE_NAME}`;
export const REJECT_DEVICE_PATH = `${XD_URL_PREFIX}${REJECT_DEVICE_NAME}`;
export const PROPOSE_DEVICE_PATH = `${XD_URL_PREFIX}${PROPOSE_DEVICE_NAME}`;

/** Model-visible banner on a staged preview: the diff matches applied-edit output, so without it the model reads the change as applied. */
export const PREVIEW_PENDING_NOTICE = `Staged as a proposal — files NOT modified yet. To apply: write a one-sentence reason to ${RESOLVE_DEVICE_PATH}. To discard: write to ${REJECT_DEVICE_PATH}.`;

/** One-line usage string returned by `read xd://<device>` — the only "docs" these devices carry. */
export function resolutionDeviceUsage(device: ResolutionDeviceName): string {
	switch (device) {
		case RESOLVE_DEVICE_NAME:
			return `Write a one-sentence reason as plain text to ${RESOLVE_DEVICE_PATH} to APPLY the pending staged action (e.g. a tool preview).`;
		case REJECT_DEVICE_NAME:
			return `Write a one-sentence reason as plain text to ${REJECT_DEVICE_PATH} to DISCARD the pending staged action (e.g. a tool preview).`;
		case PROPOSE_DEVICE_NAME:
			return `Write your plan's <slug> (matching local://<slug>-plan.md) as plain text to ${PROPOSE_DEVICE_PATH} to submit the plan for approval. Valid only while plan mode is active.`;
	}
}

/** Device name of a (possibly partial) `xd://` write, or undefined for any other path. */
function xdDeviceName(path: string | undefined): string | undefined {
	if (path === undefined || !path.startsWith(XD_URL_PREFIX)) return undefined;
	return path.slice(XD_URL_PREFIX.length).split(/[/?#]/, 1)[0] || undefined;
}

/** Path of a (possibly partial) write tool call, or undefined. */
function toolCallWritePath(toolCall: { name: string; arguments?: Record<string, unknown> }): string | undefined {
	if (toolCall.name !== "write") return undefined;
	const args = toolCall.arguments;
	return typeof args?.path === "string" ? args.path : typeof args?.file_path === "string" ? args.file_path : undefined;
}

/**
 * The XdevDispatch metadata carried on a completed `write` execution result, or
 * `undefined` when the execution was not a device dispatch. Consumers check
 * `.tool` (e.g. `PROPOSE_DEVICE_NAME` for plan-mode decision tracking and the
 * event-controller's plan-approval hook).
 */
export function writeDeviceDispatch(toolName: string, result: unknown): XdevDispatch | undefined {
	if (toolName !== "write") return undefined;
	if (!result || typeof result !== "object" || !("details" in result)) return undefined;
	const details = result.details;
	if (!details || typeof details !== "object" || !("xdev" in details)) return undefined;
	const xdev = details.xdev;
	if (!xdev || typeof xdev !== "object" || !("tool" in xdev) || !("mode" in xdev)) return undefined;
	// Envelope verified above; the write tool stored a real XdevDispatch here.
	return xdev as XdevDispatch;
}

/** Handler installed by plan mode; `propose` and `xd://propose` hand the plan title to it. */
export type PlanProposalHandler = (title: string) => Promise<AgentToolResult<unknown>>;

type ToolCallLike = { name: string; arguments?: Record<string, unknown> };

interface StagedAction {
	label: string;
	sourceToolName: string;
	apply(reason: string): Promise<AgentToolResult<unknown>>;
	reject?(reason: string): Promise<AgentToolResult<unknown> | undefined>;
}

function isResolutionCommand(name: string | undefined): boolean {
	return name === RESOLVE_COMMAND_NAME || name === REJECT_COMMAND_NAME;
}

/**
 * Whether a tool call finalizes a pending preview: a `resolve`/`reject` command
 * (directly or via `bash`), or a `write` to the matching `xd://` device. Used as
 * the SoftToolRequirement compliance check while a preview is pending.
 */
export function isPreviewResolutionToolCall(toolCall: ToolCallLike): boolean {
	if (isResolutionCommand(toolCommandCallName(toolCall) ?? toolCall.name)) return true;
	const device = xdDeviceName(toolCallWritePath(toolCall));
	return device === RESOLVE_DEVICE_NAME || device === REJECT_DEVICE_NAME;
}

/** Whether an assistant tool call submits a plan, directly, via `bash`, or by writing `xd://propose`. */
export function isProposeToolCall(toolCall: ToolCallLike): boolean {
	if ((toolCommandCallName(toolCall) ?? toolCall.name) === PROPOSE_COMMAND_NAME) return true;
	return xdDeviceName(toolCallWritePath(toolCall)) === PROPOSE_DEVICE_NAME;
}

function parseResolveInvocation(value: Record<string, unknown>): ResolveInvocation | undefined {
	const { action, reason } = value;
	return (action === "apply" || action === "discard") && typeof reason === "string" ? { action, reason } : undefined;
}

function parseResolveDetails(value: unknown): ResolveDetails | undefined {
	if (!isRecord(value)) return undefined;
	const invocation = parseResolveInvocation(value);
	if (!invocation) return undefined;
	const { sourceToolName, label } = value;
	return {
		...invocation,
		...(typeof sourceToolName === "string" ? { sourceToolName } : {}),
		...(typeof label === "string" ? { label } : {}),
		...("sourceResultDetails" in value ? { sourceResultDetails: value.sourceResultDetails } : {}),
	};
}

/** Resolution details of a completed `resolve`/`reject`, direct, via `bash`, or from a device write. */
export function resolveDispatchDetails(toolName: string, result: unknown): ResolveDetails | undefined {
	if (isResolutionCommand(toolName)) return isRecord(result) ? parseResolveDetails(result.details) : undefined;
	for (const dispatch of toolCommandDispatches(toolName, result).toReversed()) {
		if (dispatch.mode !== "execute" || !isResolutionCommand(dispatch.tool)) continue;
		const details = parseResolveDetails(dispatch.inner);
		if (details) return details;
	}
	const device = writeDeviceDispatch(toolName, result);
	if (device?.mode !== "execute" || !isResolutionCommand(device.tool)) return undefined;
	return parseResolveDetails(device.inner);
}

/** Details of a successful `propose`, direct, via `bash`, or from a device write; `undefined` when no plan was submitted. */
export function proposeDispatchDetails(toolName: string, result: unknown): unknown {
	if (toolName === PROPOSE_COMMAND_NAME) {
		return isRecord(result) && result.isError !== true ? result.details : undefined;
	}
	const dispatched = toolCommandDispatches(toolName, result).findLast(
		dispatch => dispatch.tool === PROPOSE_COMMAND_NAME && dispatch.mode === "execute" && dispatch.exitCode === 0,
	)?.inner;
	if (dispatched !== undefined) return dispatched;
	const device = writeDeviceDispatch(toolName, result);
	return device?.mode === "execute" && device.tool === PROPOSE_DEVICE_NAME ? device.inner : undefined;
}

/** Monotonic suffix making each staged preview's pending-invoker id unique, so stacked previews never clobber one another. */
let pendingPreviewSeq = 0;

/**
 * Register a staged preview's handler as a pending invoker that `resolve`/`reject` dispatch to. Non-forcing:
 * the agent-loop forces a call only if the model declines, so a compliant turn keeps tool_choice and the prompt cache.
 */
export function queueResolveHandler(session: ToolSession, options: StagedAction): void {
	const queue = session.getToolChoiceQueue?.();
	if (!queue) return;
	const { sourceToolName, label } = options;
	const id = `pending-action:${sourceToolName}:${pendingPreviewSeq++}`;
	const onInvoked = async (input: unknown): Promise<AgentToolResult<ResolveDetails>> => {
		const invocation = isRecord(input) ? parseResolveInvocation(input) : undefined;
		if (!invocation) throw new ToolError("Invalid resolution: expected an action and a reason.");
		const result = await runResolveInvocation(invocation, {
			sourceToolName,
			label,
			apply: options.apply,
			reject: options.reject,
			onApplyError: () => {
				// Keep the preview pending under the SAME id so the model can reject or fix-and-retry
				// (e.g. overlapping ast_edit replacements); the rethrow skips the removal below.
				try {
					queue.registerPendingInvoker(id, sourceToolName, onInvoked);
				} catch {
					// Requeue failure must not mask the original apply failure.
				}
			},
		});
		// Resolved (apply succeeded, or discard): consume the staged action exactly once.
		queue.removePendingInvoker(id);
		return result;
	};
	queue.registerPendingInvoker(id, sourceToolName, onInvoked);
}

/** The preview reminder, delivered via `SoftToolRequirement.reminder` as a mid-history append that keeps the cached prefix. */
export function buildResolveReminderMessage(
	session: Pick<ToolSession, "toolCommands">,
	sourceToolName: string,
): CustomMessage {
	const isCommand = session.toolCommands !== undefined;
	const content = prompt.render(resolveReminderPrompt, { toolName: sourceToolName, isCommand, bashToolName: "bash" });
	// The xd:// devices are the fork's default entry point; keep the device
	// spelling beside the command spelling so either transport can finalize.
	const devices = `With the xd:// transport, write a one-sentence reason to ${RESOLVE_DEVICE_PATH} to APPLY or ${REJECT_DEVICE_PATH} to DISCARD.`;
	return {
		role: "custom",
		customType: "resolve-reminder",
		content: `${content.trim()}\n${devices}`,
		display: false,
		details: { toolName: sourceToolName },
		attribution: "agent",
		timestamp: Date.now(),
	};
}

/** Skipped-result notice for a call made while a preview is pending that does not finalize it. */
export function buildResolveUnsatisfiedNotice(toolCall: ToolCallLike, sourceToolName: string): string {
	const invokedCommand = toolCommandCallName(toolCall);
	const vars = { toolName: sourceToolName, transportToolName: toolCall.name, invokedCommand };
	return `${prompt.render(resolveUnsatisfiedPrompt, vars).trim()} Write the reason to ${RESOLVE_DEVICE_PATH} to APPLY or ${REJECT_DEVICE_PATH} to DISCARD.`;
}

/**
 * Invocation runner for queued pending-preview handlers. Discriminates on
 * action, routes through the caller's apply/reject, and wraps the resulting
 * tool payload with `ResolveDetails` so the renderer and event-controller see
 * a consistent shape.
 */
export async function runResolveInvocation(
	params: ResolveInvocation,
	options: {
		sourceToolName: string;
		label: string;
		apply(reason: string): Promise<AgentToolResult<unknown>>;
		reject?(reason: string): Promise<AgentToolResult<unknown> | undefined>;
		/** Invoked synchronously when `apply()` throws, before the error is rethrown. */
		onApplyError?(error: unknown): void;
	},
): Promise<AgentToolResult<ResolveDetails>> {
	const baseDetails: ResolveDetails = {
		action: params.action,
		reason: params.reason,
		sourceToolName: options.sourceToolName,
		label: options.label,
	};
	if (params.action === "apply") {
		let result: AgentToolResult<unknown>;
		try {
			result = await options.apply(params.reason);
		} catch (error) {
			try {
				options.onApplyError?.(error);
			} catch {
				// Requeue hook must not mask the original apply failure.
			}
			if (error instanceof ToolError) throw error;
			throw new ToolError(`Apply failed: ${errorMessage(error)}`);
		}
		return {
			...result,
			details: {
				...baseDetails,
				...(result.details != null ? { sourceResultDetails: result.details } : {}),
			},
		};
	}
	if (options.reject != null) {
		const result = await options.reject(params.reason);
		if (result != null) {
			return {
				...result,
				details: {
					...baseDetails,
					...(result.details != null ? { sourceResultDetails: result.details } : {}),
				},
			};
		}
	}
	return {
		content: [{ type: "text" as const, text: `Discarded: ${options.label}. Reason: ${params.reason}` }],
		details: baseDetails,
	};
}

function isAgentToolResult(value: unknown): value is AgentToolResult<unknown> {
	return isRecord(value) && Array.isArray(value.content);
}

/** Apply or discard the pending staged action; with nothing pending, discarding succeeds (the end-state holds) and applying fails. */
async function resolvePendingAction(
	session: ToolSession,
	action: ResolveAction,
	rawReason: string,
	devicePath?: string,
): Promise<AgentToolResult<unknown>> {
	const reason = rawReason.trim();
	const invoker = session.peekQueueInvoker?.() ?? session.peekPendingInvoker?.();
	if (invoker) {
		const result = await invoker({ action, reason } satisfies ResolveInvocation);
		if (!isAgentToolResult(result)) throw new ToolError("The pending action returned no result.");
		return result;
	}
	session.clearPendingInvokers?.();
	const proposeHint = session.peekPlanProposalHandler?.()
		? devicePath === undefined
			? ` To submit the plan for approval, use \`${PROPOSE_COMMAND_NAME}\` with its title instead.`
			: ` To submit the plan for approval, write its title to ${PROPOSE_DEVICE_PATH} instead.`
		: "";
	if (action === "apply") {
		const deviceHint = devicePath === undefined ? "" : ` Write to ${devicePath} to apply through xd://.`;
		throw new ToolError(
			`No pending action to apply — \`${RESOLVE_COMMAND_NAME}\` is only valid while a staged preview is pending.${deviceHint}${proposeHint}`,
		);
	}
	const text = `Nothing to reject; no pending action remains.${proposeHint}`;
	return { content: [{ type: "text", text }], details: { action, reason } satisfies ResolveDetails };
}

/** Submit a plan through the handler installed by plan mode, shared by the command and the `xd://propose` device. */
async function submitPlanProposal(
	session: ToolSession,
	title: string,
	options: { signal?: AbortSignal; context?: AgentToolContext } = {},
): Promise<AgentToolResult<unknown>> {
	// The plan is what this turn produced: everything the model sent before it,
	// its plan write included, lands first (#22180).
	if (options.context !== undefined && options.signal !== undefined) {
		const earlier = earlierCalls(options.context, options.signal, everyCall);
		if (earlier) await earlier;
	}
	const handler = session.peekPlanProposalHandler?.();
	if (!handler) {
		throw new ToolError(
			`No plan is awaiting approval — \`${PROPOSE_COMMAND_NAME}\` only accepts a plan title while plan mode is active. Write your plan title to ${PROPOSE_DEVICE_PATH} to use the device instead.`,
		);
	}
	// Plan mode needs the verdict as the calling run's own result: a run
	// backgrounded while the user decides ends the turn undecided (#21296).
	const release = options.context?.awaitingVerdict?.();
	try {
		return await handler(title.trim());
	} finally {
		release?.();
	}
}

/**
 * Execute a resolution-device write. `text` is the raw plain-text body:
 * - `xd://resolve` / `xd://reject` → the reason; dispatches to the pending preview invoker.
 * - `xd://propose` → the plan title; dispatches to the plan-proposal handler.
 * The command transport calls the same helpers, so both spellings share one implementation.
 */
export async function dispatchResolutionDevice(
	session: ToolSession,
	device: ResolutionDeviceName,
	text: string,
): Promise<{ result: AgentToolResult<unknown>; xdev: XdevDispatch }> {
	const body = text.trim();
	if (device === PROPOSE_DEVICE_NAME) {
		const result = await submitPlanProposal(session, body);
		return { result, xdev: { tool: device, mode: "execute", args: { title: body }, inner: result.details } };
	}
	const action: ResolveAction = device === RESOLVE_DEVICE_NAME ? "apply" : "discard";
	const xdevBase: XdevDispatch = { tool: device, mode: "execute", args: { reason: body } };
	const path = device === RESOLVE_DEVICE_NAME ? RESOLVE_DEVICE_PATH : REJECT_DEVICE_PATH;
	const result = await resolvePendingAction(session, action, body, path);
	return { result, xdev: { ...xdevBase, inner: result.details } };
}

const reasonSchema = (gerund: string) =>
	type({
		reason: type("string").describe(`One-sentence reason for ${gerund} the pending staged action.`),
		"+": "reject",
	});
const resolveSchema = reasonSchema("applying");
const rejectSchema = reasonSchema("discarding");

const proposeSchema = type({
	title: type("string").describe("Plan slug matching local://<slug>-plan.md."),
	"+": "reject",
});

const COMMAND_TOOL_FLAGS = { strict: true, intent: "omit", approval: "read" } as const;
const STAGED_ACTION_TOOLS = [
	{ action: "apply", name: RESOLVE_COMMAND_NAME, label: "Resolve", verb: "Apply", parameters: resolveSchema },
	{ action: "discard", name: REJECT_COMMAND_NAME, label: "Reject", verb: "Discard", parameters: rejectSchema },
] as const;

/** Tools behind the session's single-string special commands: `resolve`, `reject`, `propose`, and `report_issue` under Auto-QA. */
export function specialToolCommands(session: ToolSession): Tool[] {
	const tools: Tool[] = STAGED_ACTION_TOOLS.map(
		({ action, name, label, verb, parameters }): AgentTool<typeof resolveSchema> => ({
			...COMMAND_TOOL_FLAGS,
			name,
			label,
			summary: `${verb} the pending staged action`,
			description: `${verb} the pending staged action (e.g. a tool preview), giving a one-sentence reason.`,
			parameters,
			// The command and the xd:// device run the same pending-action rules.
			async execute(_toolCallId, params) {
				const device = action === "apply" ? RESOLVE_DEVICE_NAME : REJECT_DEVICE_NAME;
				const { result } = await dispatchResolutionDevice(session, device, params.reason);
				return result;
			},
		}),
	);
	const propose: AgentTool<typeof proposeSchema> = {
		...COMMAND_TOOL_FLAGS,
		name: PROPOSE_COMMAND_NAME,
		label: "Propose",
		summary: "Submit the plan for approval",
		description:
			"Submit the plan for approval by its <slug> (matching local://<slug>-plan.md). Valid only while plan mode is active.",
		parameters: proposeSchema,
		async execute(_toolCallId, params, signal, _onUpdate, context) {
			return submitPlanProposal(session, params.title, { signal, context });
		},
	};
	tools.push(propose);
	if (isAutoQaEnabled(session.settings)) tools.push(createReportIssueTool(session));
	return tools;
}
