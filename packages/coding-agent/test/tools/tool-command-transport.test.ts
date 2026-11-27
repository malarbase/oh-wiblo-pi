import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { toolCommandNames } from "@oh-my-pi/pi-coding-agent/exec/tool-command-host";
import { createTools } from "@oh-my-pi/pi-coding-agent/tools";
import { BashTool } from "@oh-my-pi/pi-coding-agent/tools/bash";
import type { ToolSession } from "@oh-my-pi/pi-coding-agent/tools";

let tempDir: string;
let session: ToolSession;

beforeEach(async () => {
	tempDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "tool-cmd-xport-")));
	session = {
		cwd: tempDir,
		hasUI: false,
		getSessionFile: () => null,
		getSessionSpawns: () => "*",
		settings: Settings.isolated({
			"async.enabled": false,
			"bash.autoBackground.enabled": false,
			"bashInterceptor.enabled": false,
			// The xd:// transport would mount the same tools as devices; turn it off so
			// anything asserted here can only have gone through the command transport.
			"tools.xdev": false,
			"tools.commands": true,
		}),
	} as unknown as ToolSession;
});

afterEach(async () => {
	await fs.rm(tempDir, { recursive: true, force: true });
});

describe("bash tool command transport", () => {
	it("mounts a discoverable tool as a command the shell resolves by leading word", async () => {
		await createTools(session);

		// `ast_edit` is discoverable and not an engine builtin, so it mounts.
		const names = toolCommandNames(session);
		expect(names).toContain("ast_edit");

		// `read` can never mount: `read` is a fork builtin in the engine, so a
		// same-named tool would only ever dispatch to the builtin.
		expect(names).not.toContain("read");
	});

	it("mounts commands by default and disables them on request", async () => {
		const defaultSession: ToolSession = {
			...session,
			settings: Settings.isolated({
				"async.enabled": false,
				"bash.autoBackground.enabled": false,
				"bashInterceptor.enabled": false,
				"tools.xdev": false,
			}),
		};
		await createTools(defaultSession);

		// The transport is default-on, so a session mounts discoverable tools as
		// commands with no settings change at all.
		const names = toolCommandNames(defaultSession);
		expect(names).toContain("ast_edit");
		// `read` can never mount: it is a fork builtin in the engine, so a
		// same-named tool would only ever dispatch to the builtin.
		expect(names).not.toContain("read");

		// Disabling it mounts nothing: only the explicit opt-out reverts to
		// top-level presentation.
		const offSession: ToolSession = {
			...session,
			settings: Settings.isolated({
				"async.enabled": false,
				"bash.autoBackground.enabled": false,
				"bashInterceptor.enabled": false,
				"tools.xdev": false,
				"tools.commands": false,
			}),
		};
		await createTools(offSession);
		expect(toolCommandNames(offSession)).toEqual([]);
	});

	it("runs a mounted command's help, proving dispatch reached the tool", async () => {
		await createTools(session);
		const bashTool = new BashTool(session);

		// `ast_edit --help` prints the schema-derived help of THAT tool, which the
		// shell could not synthesize: only the tool-command handler produces it.
		const result = await bashTool.execute("call", { command: "ast_edit --help" });
		expect(result.isError).toBeUndefined();
		const text = result.content.find(c => c.type === "text")?.text ?? "";
		expect(text).toContain("ast_edit");

		// The same dispatch is recorded on the run's details, in invocation order.
		const details = result.details as { toolCommands?: { tool: string; mode: string }[] } | undefined;
		expect(details?.toolCommands?.some(d => d.tool === "ast_edit" && d.mode === "help")).toBe(true);
	});

	it("rejects a mounted command whose leading word the shell owns", async () => {
		await createTools(session);
		const bashTool = new BashTool(session);
		// `cat` is a fork builtin, so this runs the builtin, never the tool: the
		// tool is never reachable under that name.
		const result = await bashTool.execute("call", { command: "cat /definitely/not/here" });
		expect(result.isError).toBe(true);
	});
});
