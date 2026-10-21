import { afterEach, beforeEach, describe, expect, it, spyOn, vi } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { type } from "@oh-my-pi/omptype";
import { Agent, type AgentTool } from "@oh-my-pi/pi-agent-core";
import { resolveLocalUrlToPath } from "@oh-my-pi/pi-coding-agent/internal-urls";
import {
	humanizePlanTitle,
	normalizePlanTitle,
	planFileUrlForSlug,
	renameApprovedPlanFile,
	resolveApprovedPlan,
	resolvePlanTitle,
} from "@oh-my-pi/pi-coding-agent/plan-mode/approved-plan";
import { InternalUrlRouter } from "@oh-my-pi/pi-coding-agent/internal-urls/router";
import { createModeHarness, type ModeHarness } from "../helpers/tcodingagen19";

const auth = "local://auth-plan.md";
const canonical = "local://PLAN.md";
const old = "local://completed-plan.md";
const draft = "local://new-draft-plan.md";
const external = "docs/CURRENT.md";
const files: Record<string, string> = {
	[auth]: "# Auth",
	[old]: "# Completed",
	[draft]: "# New",
	[external]: "# Current",
};
const readPlan = async (url: string) => files[InternalUrlRouter.instance().normalize(url)] ?? files[url] ?? null;

it("maps a slug to its local plan URL", () => {
	expect(planFileUrlForSlug("auth")).toBe(auth);
});

describe("resolveApprovedPlan", () => {
	it.each([
		["supplied title wins", "auth", old, [draft, old], auth],
		["strips trailing -plan", "auth-plan", canonical, [], auth],
		["falls back to state", "mismatch", old, [], old],
		["newer draft wins", "mismatch", old, [draft, old], draft],
		["normalizes single-slash state URLs", undefined, "local:/completed-plan.md", [draft, old], draft],
		["state outside scan wins", undefined, external, [old], external],
		["scans with no title or existing state", undefined, canonical, [draft], draft],
	] as const)("%s", async (_name, suppliedTitle, statePlanFilePath, listed, expected) => {
		const result = await resolveApprovedPlan({
			suppliedTitle,
			statePlanFilePath,
			readPlan,
			listPlanFiles: async () => [...listed],
		});
		expect(result).toMatchObject({ planFilePath: expected, planContent: files[expected] });
		if (suppliedTitle === "auth") expect(result.title).toBe("auth");
	});

	it("shows the attempted plan path when no plan exists", async () => {
		await expect(
			resolveApprovedPlan({ suppliedTitle: "ghost", statePlanFilePath: canonical, readPlan }),
		).rejects.toThrow("Plan file not found at local://ghost-plan.md");
	});
});

it.each([
	["foo--bar__baz", "Foo bar baz"],
	["---", ""],
])("humanizes %p", (input, title) => expect(humanizePlanTitle(input)).toBe(title));

describe("normalizePlanTitle", () => {
	it.each([
		["feature_branch.md", "feature_branch"],
		["!! My  Improvement: v1.0 !!", "My-Improvement-v10"],
	])("normalizes %p", (input, title) => {
		expect(normalizePlanTitle(input)).toEqual({ title, fileName: `${title}.md` });
	});

	it.each([
		["   ", "Plan title is required"],
		["../etc/passwd", "path separators"],
		["!!!", "at least one letter"],
	])("rejects %p", (input, error) => expect(() => normalizePlanTitle(input)).toThrow(error));
});

describe("resolvePlanTitle", () => {
	const heading = "## Subheading first\n\n# Code Review: nettools — Updated Issues\n";
	const fromHeading = "Code-Review-nettools-Updated-Issues";
	it.each([
		["supplied takes precedence", "my-plan", heading, canonical, "my-plan", "supplied"],
		["non-string title (#1179)", {}, heading, canonical, fromHeading, "heading"],
		["blank title", "   ", heading, canonical, fromHeading, "heading"],
		["path separator", "../etc/passwd", heading, canonical, fromHeading, "heading"],
		["no H1", undefined, "## Subheading", canonical, "PLAN", "filename"],
		["no usable candidate", "!!!", "# !!!", "local://!!!.md", "plan", "default"],
	] as const)("%s", (_name, suppliedTitle, planContent, planFilePath, title, source) => {
		expect(resolvePlanTitle({ suppliedTitle, planContent, planFilePath })).toEqual({
			title,
			fileName: `${title}.md`,
			source,
		});
	});
});

describe("approved plan directive", () => {
	let harness: ModeHarness | undefined;

	afterEach(async () => {
		await harness?.dispose();
		harness = undefined;
	});

	/** Approves a plan with keep-context in a session whose enabled tools are `enabled`; returns the directive sent. */
	async function approvedDirective(enabled: readonly string[]): Promise<string> {
		const tools: AgentTool[] = enabled.map(name => ({
			name,
			label: name,
			description: `Fake ${name}`,
			parameters: type({}),
			execute: async () => ({ content: [{ type: "text" as const, text: "ok" }] }),
		}));
		harness = await createModeHarness({
			session: ({ modelRegistry }) => ({
				agent: new Agent({
					initialState: {
						model: modelRegistry.find("anthropic", "claude-sonnet-4-5"),
						systemPrompt: ["Test"],
						tools,
						messages: [],
					},
				}),
				toolRegistry: new Map(tools.map(tool => [tool.name, tool])),
				builtInToolNames: enabled,
				rebuildSystemPrompt: async () => ({ systemPrompt: ["Test"] }),
			}),
		});
		const { mode, session } = harness;
		const planFilePath = "local://PLAN.md";
		const localPath = resolveLocalUrlToPath(planFilePath, {
			getArtifactsDir: () => session.sessionManager.getArtifactsDir(),
			getSessionId: () => session.sessionManager.getSessionId(),
		});
		await Bun.write(localPath, "# Plan\n\nShip it.");
		mode.planModeEnabled = true;
		mode.planModePlanFilePath = planFilePath;
		vi.spyOn(session, "getContextUsage").mockReturnValue(undefined);
		vi.spyOn(mode, "showPlanReview").mockResolvedValue("keep");
		const prompt = vi.spyOn(session, "prompt").mockResolvedValue(true);

		await mode.handlePlanApproval({ planFilePath, planExists: true, title: "PLAN" });

		expect(prompt).toHaveBeenCalledTimes(1);
		return prompt.mock.calls[0]![0];
	}

	it("tells the agent to track the plan with todo when todo is enabled", async () => {
		expect(await approvedDirective(["read", "todo"])).toContain("`todo`");
	});

	it("leaves todo tracking out when todo is disabled", async () => {
		expect(await approvedDirective(["read"])).not.toContain("`todo`");
	});
});

describe("renameApprovedPlanFile", () => {
	let tmpDir: string;
	let artifactsLocalDir: string;

	beforeEach(async () => {
		tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "approved-plan-"));
		artifactsLocalDir = path.join(tmpDir, "artifacts", "local");
		await fs.mkdir(artifactsLocalDir, { recursive: true });
	});

	afterEach(async () => {
		await fs.rm(tmpDir, { recursive: true, force: true });
	});

	function makeOptions(extra?: object) {
		return {
			getArtifactsDir: () => path.join(tmpDir, "artifacts"),
			getSessionId: () => "test-session",
			...extra,
		};
	}

	it("destination-exists guard: throws without overwrite flag", async () => {
		const srcPath = path.join(artifactsLocalDir, "PLAN.md");
		const dstPath = path.join(tmpDir, ".omp", "plans", "MY_PLAN.md");
		await fs.mkdir(path.dirname(dstPath), { recursive: true });
		await Bun.write(srcPath, "# Source plan");
		await Bun.write(dstPath, "# Existing plan");

		await expect(
			renameApprovedPlanFile({
				planFilePath: "local://PLAN.md",
				finalPlanFilePath: dstPath,
				...makeOptions(),
			}),
		).rejects.toThrow("Plan destination already exists");

		await expect(Bun.file(srcPath).text()).resolves.toBe("# Source plan");
		await expect(Bun.file(dstPath).text()).resolves.toBe("# Existing plan");
	});

	it("overwrite: true skips the guard and overwrites destination", async () => {
		const srcPath = path.join(artifactsLocalDir, "PLAN.md");
		const dstPath = path.join(tmpDir, ".omp", "plans", "MY_PLAN.md");
		await fs.mkdir(path.dirname(dstPath), { recursive: true });
		await Bun.write(srcPath, "# Updated plan");
		await Bun.write(dstPath, "# Old plan");

		await renameApprovedPlanFile({
			planFilePath: "local://PLAN.md",
			finalPlanFilePath: dstPath,
			...makeOptions(),
			overwrite: true,
		});

		await expect(Bun.file(dstPath).text()).resolves.toBe("# Updated plan");
		await expect(Bun.file(srcPath).exists()).resolves.toBe(false);
	});

	it("no-op when source === destination (resolved paths are equal)", async () => {
		const planPath = path.join(artifactsLocalDir, "PLAN.md");
		await Bun.write(planPath, "# content");

		await expect(
			renameApprovedPlanFile({
				planFilePath: "local://PLAN.md",
				finalPlanFilePath: "local://PLAN.md",
				...makeOptions(),
			}),
		).resolves.toBeUndefined();

		await expect(Bun.file(planPath).text()).resolves.toBe("# content");
	});

	it("EXDEV cross-device fallback: copyFile+unlink used when rename throws EXDEV", async () => {
		const srcPath = path.join(artifactsLocalDir, "PLAN.md");
		const dstPath = path.join(tmpDir, ".omp", "plans", "MY_PLAN.md");
		await fs.mkdir(path.dirname(dstPath), { recursive: true });
		await Bun.write(srcPath, "# Cross-device plan");

		const exdevError = Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
		const renameSpy = spyOn(fs, "rename").mockRejectedValueOnce(exdevError);

		await renameApprovedPlanFile({
			planFilePath: "local://PLAN.md",
			finalPlanFilePath: dstPath,
			...makeOptions(),
		});

		renameSpy.mockRestore();

		await expect(Bun.file(dstPath).text()).resolves.toBe("# Cross-device plan");
		await expect(Bun.file(srcPath).exists()).resolves.toBe(false);
	});
});
