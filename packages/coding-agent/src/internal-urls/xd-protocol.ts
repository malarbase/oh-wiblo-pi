import type { AgentToolResult, ToolApprovalDecision } from "@oh-my-pi/pi-agent-core";
import { isRecord } from "@oh-my-pi/pi-utils";
import type { ToolSession } from "../tools";
import { resolveToolTier } from "../tools/approval";
import { REPORT_ISSUE_COMMAND_NAME as REPORT_ISSUE_DEVICE_NAME } from "../tools/report-issue-command";
import { createReportIssueTool } from "../tools/report-tool-issue";
import {
	dispatchResolutionDevice,
	PROPOSE_DEVICE_NAME,
	REJECT_DEVICE_NAME,
	RESOLVE_DEVICE_NAME,
	resolutionDeviceUsage,
	type ResolutionDeviceName,
} from "../tools/resolve";
import { ToolError } from "../tools/tool-errors";
import { getEvalDocTopics } from "../tools/eval-doc-topics";
import { getEnabledEvalPreludes } from "../eval/preludes";
import {
	dispatchXdevTool,
	parseXdTopicUrl,
	parseXdUrl,
	resolveXdevTool,
	type XdevDispatch,
	xdevDocs,
	xdevListing,
} from "../tools/xdev";
import type {
	InternalResource,
	InternalUrl,
	InternalWriteResult,
	ProtocolHandler,
	ResolveContext,
	SchemeSpec,
	WriteContext,
} from "./types";

const NOT_MOUNTED = "xd:// is not mounted in this session.";

declare module "./types" {
	interface InternalWriteDetails {
		/** Dispatch record of the `xd://` device that performed the write. */
		xdev?: XdevDispatch;
	}
}

const REPORT_ISSUE_DEVICE_USAGE =
	`Write "<tool-name>: <concise description>" to xd://${REPORT_ISSUE_DEVICE_NAME} to file an automated QA report.`;

/** Route an `xd://report_issue` write through the current `report_issue` tool. */
async function dispatchReportIssueDevice(
	session: ToolSession,
	content: string,
): Promise<{ result: AgentToolResult<unknown>; xdev: XdevDispatch }> {
	const report = content.trim();
	const tool = createReportIssueTool(session);
	const result = await tool.execute(`xd-${REPORT_ISSUE_DEVICE_NAME}`, { report });
	return {
		result,
		xdev: { tool: REPORT_ISSUE_DEVICE_NAME, mode: "execute", args: { report }, inner: result.details },
	};
}

/** Whether an `xd://` device name is one of the plain-text resolution devices. */
function isResolutionDeviceName(name: string): name is ResolutionDeviceName {
	return name === RESOLVE_DEVICE_NAME || name === REJECT_DEVICE_NAME || name === PROPOSE_DEVICE_NAME;
}

/**
 * Approval tier for `write xd://<device>`: the mounted tool's own
 * (argument-dependent) approval for the decoded JSON payload. The resolution
 * devices finalize a staged, already-previewed action, so they stay at read
 * tier. Unresolved devices, malformed or non-object payloads, and approval
 * functions that throw fail closed to `exec`.
 */
function deviceWriteTier(
	url: InternalUrl,
	content: string | undefined,
	session: ToolSession | undefined,
): ToolApprovalDecision {
	try {
		const target = parseXdUrl(url.rawHref ?? url.href);
		const name = target?.name;
		if (name === REPORT_ISSUE_DEVICE_NAME) return "write";
		if (name && isResolutionDeviceName(name)) return "read";
		const inst = name && session?.xdev ? resolveXdevTool(session.xdev, name) : undefined;
		if (!name || !inst) return "exec";
		if (typeof content !== "string") return "exec";
		const parsed: unknown = JSON.parse(content);
		if (!isRecord(parsed)) return "exec";
		// The write dispatch passes the device's canonical tool name as
		// `xdevPolicyKey`, so the wrapped tool does not prompt a second time for
		// the policy key the outer gate already resolved (issue #7923).
		return resolveToolTier(inst, parsed);
	} catch {
		return "exec";
	}
}

/** Routes session-bound virtual tool devices through `xd://` URLs. */
export class XdProtocolHandler implements ProtocolHandler {
	readonly scheme = "xd";
	readonly spec: SchemeSpec = {
		backing: "device",
		selectors: "none",
		immutable: true,
		compactTranscript: true,
		write: { via: "handler", payload: "text", scope: "workspace", tier: deviceWriteTier },
	};

	async resolve(url: InternalUrl, context?: ResolveContext): Promise<InternalResource> {
		const session = context?.session;
		if (!session) throw new ToolError(NOT_MOUNTED);
		const topic = parseXdTopicUrl(url.href);
		const device = topic ? null : parseXdUrl(url.href);
		let content: string;
		if (topic) content = this.#topic(session, topic.name, topic.topic);
		else if (device) content = this.#usage(session, device.name);
		else throw new ToolError(`Invalid xd:// URL: ${url.href}. Use xd://, xd://<tool>, or xd://<tool>/<topic>.`);
		return { url: url.href, content, contentType: "text/plain", size: Buffer.byteLength(content) };
	}

	async write(url: InternalUrl, content: string, context?: WriteContext): Promise<InternalWriteResult> {
		const target = parseXdUrl(url.href);
		if (!target) throw new ToolError(`Invalid xd:// URL: ${url.href}. Use xd://<tool>.`);
		const session = context?.session;
		if (!session) throw new ToolError(NOT_MOUNTED);
		const { name } = target;
		if (name === REPORT_ISSUE_DEVICE_NAME) {
			const { result, xdev } = await dispatchReportIssueDevice(session, content);
			return { content: result.content, details: { xdev }, isError: result.isError, useless: result.useless };
		}
		if (name && isResolutionDeviceName(name)) {
			const { result, xdev } = await dispatchResolutionDevice(session, name, content);
			return { content: result.content, details: { xdev }, isError: result.isError, useless: result.useless };
		}
		const xdev = session.xdev;
		if (!xdev) throw new ToolError(NOT_MOUNTED);
		if (!name) throw new ToolError(`Cannot write to xd:// itself — pick a device:\n${xdevListing(xdev)}`);
		const toolCall = context.toolCall;
		if (!toolCall) throw new ToolError(`xd://${name} dispatches only from a tool call (write, or a bash redirect).`);
		// The write tool's gate already resolved approval at this device's tier and
		// under its canonical tool's `tools.approval` key (see `deviceWriteTier`) —
		// record that key so a wrapped inner tool does not ask the same question
		// again, whichever spelling the URL used.
		const xdevPolicyKey = resolveXdevTool(xdev, name)?.name ?? name;
		const { result, xdev: dispatch } = await dispatchXdevTool(
			xdev,
			name,
			content,
			toolCall.id,
			context.signal,
			toolCall.onUpdate,
			toolCall.context ? { ...toolCall.context, xdevPolicyKey } : undefined,
		);
		return {
			content: result.content,
			details: { xdev: dispatch },
			isError: result.isError,
			useless: result.useless,
		};
	}

	/** `read xd://` listing, or one device's usage/docs. */
	#usage(session: ToolSession, name: string | null): string {
		if (name === REPORT_ISSUE_DEVICE_NAME) return REPORT_ISSUE_DEVICE_USAGE;
		if (name && isResolutionDeviceName(name)) return resolutionDeviceUsage(name);
		const xdev = session.xdev;
		if (!xdev) throw new ToolError(NOT_MOUNTED);
		return name === null ? xdevListing(xdev) : xdevDocs(xdev, name);
	}

	/** `read xd://<tool>/<topic>`: one named doc topic of a tool. */
	#topic(session: ToolSession, name: string, topic: string): string {
		const tool = session.getToolByName?.(name);
		// A session without eval (a reviewer subagent, a cell's nested read) still reads the eval docs its
		// assignment links: they describe the kernel, not this session's tool.
		const topics =
			tool?.docTopics?.() ??
			(name === "eval" && !tool
				? getEvalDocTopics({ preludes: getEnabledEvalPreludes(session.getEvalPreludes?.() ?? []) })
				: undefined);
		if (!topics) {
			throw new ToolError(tool ? `Tool '${name}' has no doc topics.` : `No tool '${name}' in this session.`);
		}
		const doc = topics[topic];
		if (doc === undefined) {
			throw new ToolError(`Unknown topic '${topic}' for ${name}. Available: ${Object.keys(topics).join(", ")}.`);
		}
		return doc;
	}
}
