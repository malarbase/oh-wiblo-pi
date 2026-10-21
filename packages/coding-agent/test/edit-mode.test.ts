import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { resetSettingsForTest, Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { EditTool } from "@oh-my-pi/pi-coding-agent/edit";
import { cfgEditFuzzyMatch, cfgEditMode, cfgEditModelVariants } from "@oh-my-pi/pi-coding-agent/edit/settings";
import type { ToolSession } from "@oh-my-pi/pi-coding-agent/tools";
import { type EditMode } from "@oh-my-pi/pi-coding-agent/tools/details/edit";
import { resolveEditMode } from "@oh-my-pi/pi-coding-agent/utils/edit-mode";
import { removeWithRetries } from "@oh-my-pi/pi-utils";

const ENV_KEYS = ["PI_EDIT_VARIANT", "PI_STRICT_EDIT_MODE", "PI_EDIT_FUZZY"] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map(key => [key, Bun.env[key]]));

beforeEach(() => {
	for (const key of ENV_KEYS) delete Bun.env[key];
});
afterEach(() => {
	for (const key of ENV_KEYS) {
		if (originalEnv[key] === undefined) delete Bun.env[key];
		else Bun.env[key] = originalEnv[key];
	}
});

function resolve(activeModel: string, options: { modelVariant?: EditMode; settingsMode?: EditMode } = {}) {
	// Persisted (global-layer) values: a runtime override would outrank `PI_EDIT_VARIANT`.
	const settings = Settings.isolated();
	cfgEditMode.set(settings, options.settingsMode ?? "hashline");
	if (options.modelVariant) cfgEditModelVariants.set(settings, { [activeModel]: options.modelVariant });
	return resolveEditMode({ getActiveModelString: () => activeModel, settings });
}

describe("resolveEditMode", () => {
	test.each([
		"openrouter/moonshotai/Kimi-K2-Instruct",
		"k3",
		"kimi-code/k3",
		"kimi-coding/K3",
		"k3-256k",
		"K3-256K",
		"kimi-code/k3-256k",
		"kimi-coding/K3-256K",
		"tensormesh/deepseek-ai/DeepSeek-V4-Flash",
		"deepseek/deepseek-chat",
		"deepseek/deepseek-reasoner",
		"kilo/stepfun/step-3.7-flash:free",
		"openai-codex/gpt-5.3-codex-spark",
		"openrouter/minimax/minimax-m1",
		"minimax/MiniMax-M2.5",
		"minimax/MiniMax-M3",
		"zai/glm-5.3-flash",
		"omlx/Qwen3.8-Flash-Next-oQ6e-mtp",
		"lm-studio/qwen3.8-27b",
	])("falls back from hashline to replace for %s", model => {
		expect(resolve(model)).toBe("replace");
	});

	test.each([
		"openai/gpt-5.5",
		"k30",
		"k3-custom",
		"k3-256kb",
		"kimi-code/k3-256k-custom",
		"openai-codex/gpt-5.3-codex",
		"zai/glm-5.3",
		"zai/glm-4.7-flash",
		"openrouter/qwen/qwen3-coder",
		"openrouter/qwen/qwen3.5-35b-a3b",
		"moonshot/moonshot-v1-128k",
	])("keeps hashline for near-miss or unrelated model %s", model => {
		expect(resolve(model)).toBe("hashline");
	});

	test.each(["openrouter/moonshotai/Kimi-K2-Instruct", "kimi-coding/K3-256K"])(
		"keeps explicit edit-mode choices ahead of the fallback for %s",
		model => {
			expect(resolve(model, { modelVariant: "hashline" })).toBe("hashline");
			// Only a resolved hashline mode falls back.
			expect(resolve(model, { settingsMode: "apply_patch" })).toBe("apply_patch");
			Bun.env.PI_EDIT_VARIANT = "hashline";
			expect(resolve(model)).toBe("hashline");
			delete Bun.env.PI_EDIT_VARIANT;
			Bun.env.PI_STRICT_EDIT_MODE = "1";
			expect(resolve(model)).toBe("hashline");
		},
	);

	test("selects the fork's mimo mode for MiMo models", () => {
		delete Bun.env.PI_EDIT_VARIANT;

		expect(resolve("xiaomi/MiMo-V2.5-Pro")).toBe("mimo");
	});
});

describe("EditTool mimo mode", () => {
	let tempDir: string;

	beforeEach(async () => {
		resetSettingsForTest();
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-edit-mimo-"));
	});

	afterEach(async () => {
		resetSettingsForTest();
		await removeWithRetries(tempDir);
	});

	function makeToolSession(): ToolSession {
		return {
			cwd: tempDir,
			hasUI: false,
			enableLsp: false,
			getSessionFile: () => null,
			getSessionSpawns: () => "*",
			getArtifactsDir: () => null,
			getSessionId: () => null,
			getPlanModeState: () => undefined,
			settings: Settings.isolated({ "edit.mode": "mimo" }),
		} as unknown as ToolSession;
	}

	test("customFormat reports no lark grammar instead of asking the native binding", () => {
		const tool = new EditTool(makeToolSession());
		expect(tool.mode).toBe("mimo");
		// `editGrammar("mimo")` throws `Unknown edit mode: mimo`; the guard keeps
		// every reader of tool.customFormat (append-only-context fingerprinting
		// reads it on the first model call) safe for the default Xiaomi setup.
		expect(tool.customFormat).toBeUndefined();
	});

	test("openArgStream streams no native preview for mimo", () => {
		const tool = new EditTool(makeToolSession());
		const updates: unknown[] = [];
		// Without the guard, constructing the native EditSession with
		// mode mimo throws `Unknown edit mode: mimo`.
		const stream = tool.openArgStream({
			toolCallId: "mimo-stream",
			toolName: "edit",
			emit: update => updates.push(update),
		});
		stream.push('{"file_path":"sample.txt","old_');
		stream.end({ file_path: "sample.txt", old_string: "a", new_string: "b" });
		stream.cancel();
		expect(updates).toEqual([]);
	});

	test("execute applies a mimo edit through executeMimoSingle", async () => {
		const filePath = path.join(tempDir, "sample.txt");
		await Bun.write(filePath, "hello world\n");

		const tool = new EditTool(makeToolSession());
		const result = await tool.execute("mimo-edit", {
			file_path: filePath,
			old_string: "world",
			new_string: "there",
		});

		expect(result.isError).not.toBe(true);
		const text = result.content.map(part => (part.type === "text" ? part.text : "")).join("\n");
		// Only executeMimoSingle produces this success text — the native engines
		// (and their fallback in execute) cannot run mode mimo at all.
		expect(text).toBe("Edit applied successfully.");
		expect(await Bun.file(filePath).text()).toBe("hello there\n");
		expect(result.details).toMatchObject({
			path: filePath,
			oldText: "hello world\n",
			newText: "hello there\n",
		});
	});
});

test("PI_EDIT_FUZZY forces fuzzy matching with 1/true and 0/false, deferring to edit.fuzzyMatch otherwise", () => {
	const fuzzyWith = (raw: string, configured: boolean) => {
		Bun.env.PI_EDIT_FUZZY = raw;
		const settings = Settings.isolated();
		cfgEditFuzzyMatch.set(settings, configured);
		return cfgEditFuzzyMatch.get(settings);
	};
	expect(
		[
			["1", false],
			["true", false],
			["0", true],
			["false", true],
			["auto", true],
			["auto", false],
			["bogus", true],
		].map(([raw, configured]) => fuzzyWith(raw as string, configured as boolean)),
	).toEqual([true, true, false, false, true, false, true]);
});
