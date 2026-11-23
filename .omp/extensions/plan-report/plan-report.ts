import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

/** Marker this extension embeds in every follow-up prompt and continuation
 *  context it emits. Used to recognize "turns we caused" when deciding whether
 *  another request is warranted, so a report loop cannot spiral. */
const REPORT_MARKER = "[SYSTEM - plan-report extension]";
/** Custom message type for system-generated report requests.
 *  Mirrors the builtin `session-stop-continuation` / `ttsr-injection` types:
 *  the transcript records it as a hidden custom message rather than a user turn. */
const REPORT_REQUEST_TYPE = "plan-report-request";
const MAX_REQUESTS = 3;
/** Report paths already delivered by this process. Deliberately not persisted:
 *  it exists only to collapse the `agent_end` + `session_stop` double-fire that
 *  happens inside a single settle, where the transcript counter cannot yet see
 *  the entry being written. */
const deliveredReports = new Set<string>();

/** Resolve a 'local://…' URL to a filesystem path using the session's artifacts dir.
 *  local:// files live in the `local/` subdirectory of the artifacts root. */
function resolveLocalPath(localUrl: string, artifactsDir: string): string {
	const relativePath = localUrl.replace(/^local:\/+/, "");
	return path.resolve(artifactsDir, "local", relativePath);
}

/** Extract full text from a message content (handles both string and array content). */
function getMessageText(content: unknown): string {
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content
			.filter((c): c is { type: "text"; text: string } => typeof c === "object" && c !== null && c.type === "text" && typeof c.text === "string")
			.map((c) => c.text)
			.join("\n");
	}
	return "";
}

/** The two shapes this extension inspects: ordinary transcript messages, and the
 *  `custom_message` entries the runtime persists for `pi.sendMessage` deliveries
 *  (content at the entry level, no `role`). */
type SessionEntry = {
	type: string;
	message?: { role: string; content?: unknown };
	content?: unknown;
};

/** Search session entries for the plan approval message and return plan metadata. */
function detectPlanCompletion(entries: SessionEntry[]) {
	for (const entry of entries) {
		if (entry.type !== "message") continue;
		const msg = entry.message;
		if (!msg) continue;
		if (msg.role !== "user" && msg.role !== "developer") continue;
		const text = getMessageText(msg.content);

		if (!text.includes("Plan approved.")) continue;

		// The approved-plan prompt has been rewritten twice in this fork. Anchors, most
		// stable first: the <plan path="…"> attribute (machine-readable, present since the
		// plan-inlining commit), the "durable copy at" prose marker from the same
		// template, then the pre-inline "MUST read … before execution" wording so older
		// transcripts still resolve.
		const pathMatch =
			/<plan path="(.+?)">/.exec(text) ??
			/durable copy at `(.+?)`/.exec(text) ??
			/(?:You )?MUST read `(.+?)` before execut/.exec(text);
		if (!pathMatch) continue;

		const planPath = pathMatch[1];
		const fileName = planPath.split("/").pop() || "plan.md";
		const title = fileName.replace(/\.md$/, "").replace(/-/g, " ");

		return { planPath, title, fileName };
	}

	return null;
}

/** Check if the todo tool has signaled all tasks complete.
 *  The todo tool outputs "Remaining items: none." when every task is done (todo.ts:744).
 *  Returns false for plans that don't use the todo tool — no false positives. */
function isPlanExecutionComplete(entries: SessionEntry[]): boolean {
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i];
		if (entry.type !== "message") continue;
		const msg = entry.message;
		if (!msg || msg.role !== "toolResult") continue;
		const text = getMessageText(msg.content);
		if (text.includes("Remaining items: none.")) return true;
		if (/Overall: (\d+)\/\1 done, 0 open/.test(text)) return true;
	}
	return false;
}

/** Count the report prompts this extension has already emitted for `fileName`.
 *
 *  Must accept every role this extension is persisted under:
 *  - `role: "user"` — the legacy `sendUserMessage` route (attributed to the user)
 *  - `role: "custom"` — the current `sendMessage` route (attributed to the agent)
 *  - `role: "developer"` — session_stop `additionalContext` continuations
 *
 *  Missing any of these resurrects the runaway loop: the guard reads zero
 *  requests, so it never reaches its budget and re-sends forever. */
function countPriorReportRequests(entries: SessionEntry[], reportPath: string): number {
	let count = 0;
	for (const entry of entries) {
		// This extension delivers via `pi.sendMessage(...)`, which the runtime persists
		// as a `custom_message` entry: content sits at the entry level (no `.message`
		// wrapper, no `role`). Missing this shape made the counter read zero forever, so
		// the retry budget never decremented and the prompt re-fired on every settle.
		if (entry.type === "custom_message") {
			const text = getMessageText(entry.content);
			if (text.startsWith(REPORT_MARKER) && text.includes(reportPath)) count++;
			continue;
		}
		// Legacy persistence shape: the request text nested under `.message`.
		// Retained so transcripts written by older versions still count.
		if (entry.type !== "message") continue;
		const msg = entry.message;
		if (!msg) continue;
		if (msg.role !== "user" && msg.role !== "developer" && msg.role !== "custom") continue;
		const text = getMessageText(msg.content);
		if (!text.startsWith(REPORT_MARKER)) continue;
		if (text.includes(reportPath)) count++;
	}
	return count;
}

/** Build the report-prompt body. Shared by both delivery paths so the marker,
 *  path bookkeeping, and wording stay in sync.
 *
 *  Envelope mirrors the built-in `<system-reminder reason="…">` blocks that
 *  non-interrupting TTSR rules and session-stop continuations emit, so the
 *  model sees an explicit system-authored directive rather than loose text. */
function buildReportPromptBody(title: string, donePath: string, reportPath: string): string {
	return `${REPORT_MARKER}: <system-reminder reason="plan_execution_completed" plan="${title}" report="${reportPath}">
Implementation of plan "${title}" has completed. Plan renamed to \`${donePath}\`.

Write a comprehensive implementation report to \`${reportPath}\`.

The report MUST cover:
1. What was implemented (2-4 sentences).
2. Key changes — files created/modified, commands executed.
3. Notable decisions, trade-offs, and anything left undone.
</system-reminder>`;
}

/** Report paths plausibly in play for this session, derived only from plan file
 *  names already present in the transcript or delivered this session.
 *
 *  Used as a cheap terminal pre-check: if any of these report files already
 *  exists, the work is complete and no handler path may re-trigger. Scanning
 *  for the plan-approval marker alone is not sufficient, because the model's
 *  own reporting turns quote that marker back into the transcript and would
 *  re-arm detection on every subsequent settle. */
function reportsForDetectedPlans(entries: SessionEntry[], cwd: string): string[] {
	const plansDir = path.resolve(cwd, ".omp", "plans");
	const fileNames = new Set<string>([...deliveredReports].map(p => path.basename(p).replace(/\.report\.md$/, ".md")));
	for (const entry of entries) {
		if (entry.type !== "message") continue;
		const msg = entry.message;
		if (!msg) continue;
		if (msg.role !== "user" && msg.role !== "developer") continue;
		const text = getMessageText(msg.content);
		const pathMatch =
			/<plan path="(.+?)">/.exec(text) ??
			/durable copy at `(.+?)`/.exec(text) ??
			/(?:You )?MUST read `(.+?)` before execut/.exec(text);
		if (!pathMatch) continue;
		fileNames.add(pathMatch[1].split("/").pop() || "");
	}
	const out: string[] = [];
	for (const fileName of fileNames) {
		if (!fileName) continue;
		out.push(path.resolve(plansDir, "reports", fileName.replace(/\.md$/, ".report.md")));
	}
	return out;
}

/** Shared plan-detection, idempotency check, rename, and report-trigger logic.
 *  Used by both agent_end (fast path) and session_stop (fallback).
 *  Returns true if a report was triggered. */
async function processPlanCompletion(
	pi: ExtensionAPI,
	cwd: string,
	artifactsDir: string | null | undefined,
	entries: SessionEntry[],
): Promise<boolean> {
	// Terminal check first, before anything else. Once the report file exists the
	// work is done, and this MUST NOT be re-armed by anything the model later
	// writes: reporting on a plan quotes the approval marker (`Plan approved.`
	// plus the plan path) back into the transcript, which makes
	// detectPlanCompletion succeed again on every subsequent settle. Doing the
	// cheap, decisive filesystem check up front avoids that whole class of
	// re-fire. Both handler paths (agent_end, session_stop) funnel through here.
	for (const candidate of reportsForDetectedPlans(entries, cwd)) {
		if (await Bun.file(candidate).exists().catch(() => false)) return false;
	}

	const planInfo = detectPlanCompletion(entries);
	if (!planInfo) return false;

	const fileName = planInfo.fileName;

	// Project storage: .omp/plans/<fileName> — always use this for done/report
	const plansDir = path.resolve(cwd, ".omp", "plans");
	const projectPlanPath = path.resolve(plansDir, fileName);
	const projectDonePath = path.resolve(plansDir, "done", fileName.replace(/\.md$/, ".done.md"));
	const projectReportPath = path.resolve(plansDir, "reports", fileName.replace(/\.md$/, ".report.md"));

	await fs.mkdir(path.resolve(plansDir, "done"), { recursive: true });
	await fs.mkdir(path.resolve(plansDir, "reports"), { recursive: true });

	// ── Loop guard ────────────────────────────────────────────────────────
	// A report is delivered when the model writes projectReportPath. Until that
	// happens the prompt may need to be re-sent (a queued follow-up can be
	// lost across mode switches, re-injections or a failed turn), but each
	// retry must consume the guard budget. Without this, a model that never
	// writes the file (429 exhaustion, free-tier limits, a mode that blocks
	// writes) left both agent_end and session_stop re-firing every turn
	// forever — burning tokens and spamming the transcript.
	//
	// Terminate on either signal: the file exists, or the retry budget is spent.
	if (await Bun.file(projectReportPath).exists().catch(() => false)) return false;
	if (countPriorReportRequests(entries, projectReportPath) >= MAX_REQUESTS) {
		console.error(
			`[plan-report] Report for "${fileName}" not written after ${MAX_REQUESTS} requests; giving up. ` +
			`Re-run this extension manually to retry.`,
		);
		return false;
	}

	// Find the actual plan file. `local://` names a file in the session's
	// artifacts dir; anything else is a filesystem path. Resolving the path the
	// prompt actually carried — rather than re-deriving a basename and guessing
	// a directory — is what keeps a similarly named sibling in `.omp/plans/`
	// from being picked in its place. The project copy is the fallback.
	const sourcePath = planInfo.planPath.startsWith("local://")
		? artifactsDir
			? resolveLocalPath(planInfo.planPath, artifactsDir)
			: null
		: path.isAbsolute(planInfo.planPath)
			? planInfo.planPath
			: path.resolve(cwd, planInfo.planPath);
	let resolvedPlanPath: string | null = null;

	if (sourcePath) {
		try {
			await Bun.file(sourcePath).text();
			resolvedPlanPath = sourcePath;
		} catch {
			// Referenced copy is gone (renamed session, cleaned artifacts).
		}
	}
	if (!resolvedPlanPath) {
		try {
			await Bun.file(projectPlanPath).text();
			resolvedPlanPath = projectPlanPath;
		} catch {
			// Plan file not found anywhere — pull the tracked done copy; it still needs
			// the report. If that is gone too, there is nothing to report on.
			try {
				await Bun.file(projectDonePath).text();
				resolvedPlanPath = projectDonePath;
			} catch {
				return false;
			}
		}
	}

	// Rename plan file to .done.md to mark as completed (always in project dir).
	// Only on the first pass — the report-request loop below may re-enter this
	// function after the source plan was already consumed.
	if (!(await Bun.file(projectDonePath).exists().catch(() => false))) {
		try {
			await Bun.write(projectDonePath, await Bun.file(resolvedPlanPath).text());
			await fs.unlink(resolvedPlanPath);
		} catch (err) {
			if (!(err instanceof Error && err.message.includes("ENOENT"))) {
				console.error("[plan-report] Failed to rename plan:", err);
			}
		}
	}

	// Deliver as a system-generated reminder, not a user prompt.
	//
	// The previous `sendUserMessage` route recorded the request with
	// `attribution: "user"` and it rendered in the transcript as if the operator
	// had typed it. Built-in runtime reminders (ttsr-injection,
	// session-stop-continuation) instead post a hidden `role: "custom"` message
	// with `attribution: "agent"`, so the model consumes it as a system-authored
	// directive without it appearing in the conversation as user input.
	//
	// `sendMessage` with `deliverAs: "nextTurn"` + `triggerTurn` is the public
	// equivalent: hidden from the editable pending-message UI, consumed on the
	// next turn. `display: false` keeps it out of the transcript bubble list.
	// `details` carries the plan identity so transcript readers and compaction
	// can attribute the request.
	const body = buildReportPromptBody(planInfo.title, projectDonePath, projectReportPath);
	// Both `agent_end` (fast path) and `session_stop` (fallback) can observe the
	// same settle, and each additionally re-fires when the report turn itself
	// ends. The transcript counter above only sees entries already persisted, so
	// a delivery in this same settle is invisible to it. This latch collapses
	// back-to-back deliveries within one settle into a single send.
	if (deliveredReports.has(projectReportPath)) return false;
	deliveredReports.add(projectReportPath);
	pi.sendMessage(
		{
			customType: REPORT_REQUEST_TYPE,
			content: body,
			display: false,
			attribution: "agent",
			details: {
				plan: fileName,
				reportPath: projectReportPath,
				donePath: projectDonePath,
			},
		},
		{ deliverAs: "nextTurn", triggerTurn: true },
	);
	return true;
}

export default function (pi: ExtensionAPI) {
	// Fast path: agent_end with no pending messages (single-turn plan executions).
	pi.on("agent_end", async (_event, ctx) => {
		if (ctx.hasPendingMessages()) return;

		const entries = ctx.sessionManager.getEntries();

		// Guard against firing on the *approval* turn: agent_end fires whenever a turn
		// ends, including the one that submitted the plan for review. Only proceed when
		// the deterministic todo check says the plan actually finished executing.
		if (!isPlanExecutionComplete(entries)) return;

		const artifactsDir = ctx.sessionManager.getArtifactsDir();
		const cwd = ctx.sessionManager.getCwd?.() ?? process.cwd();

		await processPlanCompletion(pi, cwd, artifactsDir, entries);
	});

	// Fallback: session_stop fires when the session settles after multi-turn
	// plan executions (user interruptions, mode switches, approvals).
	// Uses deterministic todo-state check instead of hasPendingMessages().
	pi.on("session_stop", async (_event, ctx) => {
		const entries = ctx.sessionManager.getEntries();

		// Only fire if plan execution is actually complete (deterministic todo check)
		if (!isPlanExecutionComplete(entries)) return;

		const artifactsDir = ctx.sessionManager.getArtifactsDir();
		const cwd = ctx.sessionManager.getCwd?.() ?? process.cwd();

		// Only hand back a continuation turn when a fresh prompt was actually sent.
		// Re-entering with the guard exhausted (report already delivered, or the
		// retry budget spent) must NOT keep the session alive.
		const triggered = await processPlanCompletion(pi, cwd, artifactsDir, entries);
		if (!triggered) return;

		// Request one continuation turn to generate the report. The payload is a
		// hidden custom message (like the builtin session-stop-continuation), so it
		// is consumed as a system-authored directive rather than a user prompt.
		return {
			continue: true,
			additionalContext: `${REPORT_MARKER}: A plan just completed. Generate the implementation report as instructed in the next-turn message.`,
		};
	});
}
