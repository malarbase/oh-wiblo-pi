import { describe, expect, it } from "bun:test";
import {
	createTerminalLauncher,
	type TerminalLaunchCliRunner,
	type TerminalLaunchRequest,
} from "../src/subprocess/terminal-launch";
import { quotePosixArgv } from "../src/utils/shell-quote";

const YAKUAKE = {
	KONSOLE_DBUS_SERVICE: "org.kde.yakuake",
	KONSOLE_DBUS_SESSION: "/Sessions/7",
	KONSOLE_DBUS_WINDOW: "/Windows/7",
};
const COMMAND = ["env", "A=1", "omp", "--fork", "/tmp/s.json"] as const;
const CWD = "/tmp/work dir";
const WINDOW = {
	multiplexer: "yakuake",
	placement: "window",
	command: COMMAND,
	cwd: CWD,
	shellGrammar: "posix",
} as const satisfies TerminalLaunchRequest;
const PANE = { ...WINDOW, placement: "pane" } as const satisfies TerminalLaunchRequest;
const SHELL_COMMAND = `cd ${quotePosixArgv([CWD])} && exec ${quotePosixArgv(COMMAND)}`;

interface CliCall {
	argv: readonly string[];
	cwd: string;
}
type CliResponse = { stdout?: string; exitCode?: number | null };

/** Launcher whose CLI calls are recorded and answered in order. */
function harness(env: NodeJS.ProcessEnv, responses: CliResponse[] = []) {
	const calls: CliCall[] = [];
	const queue = [...responses];
	const runCli: TerminalLaunchCliRunner = async (argv, cwd) => {
		calls.push({ argv, cwd });
		const response = queue.shift();
		return { stdout: response?.stdout ?? "", exitCode: response?.exitCode ?? 0 };
	};
	return {
		calls,
		launch: createTerminalLauncher({ runCli, environment: () => env, delay: async () => {} }),
	};
}

/** busctl argv for one Yakuake session-interface method. */
function bus(method: string, ...args: string[]): string[] {
	return ["busctl", "--user", "call", "org.kde.yakuake", "/yakuake/sessions", "org.kde.yakuake", method, ...args];
}

describe("Yakuake launch provider", () => {
	it("opens a tab, raises it, and runs the fork in its shell", async () => {
		const { calls, launch } = harness(YAKUAKE, [{ stdout: "i 46" }, {}, {}]);
		const result = await launch(WINDOW);
		expect(calls.map(call => call.argv)).toEqual([
			bus("addSession"),
			bus("raiseSession", "i", "46"),
			bus("runCommand", "s", SHELL_COMMAND),
		]);
		expect(calls.every(call => call.cwd === CWD)).toBe(true);
		expect(result).toEqual({ multiplexer: "yakuake", placement: "window", id: "46" });
	});

	it("splits to the right of the active terminal and runs the fork in the new one", async () => {
		const { calls, launch } = harness(YAKUAKE, [{ stdout: "i 7" }, { stdout: "i 70" }, {}]);
		const result = await launch(PANE);
		expect(calls.map(call => call.argv)).toEqual([
			bus("activeTerminalId"),
			bus("splitTerminalLeftRight", "i", "7"),
			bus("runCommandInTerminal", "is", "70", SHELL_COMMAND),
		]);
		expect(result).toEqual({ multiplexer: "yakuake", placement: "pane", id: "70" });
	});

	it("splits below the active terminal when the direction is down", async () => {
		const { calls, launch } = harness(YAKUAKE, [{ stdout: "i 7" }, { stdout: "i 70" }, {}]);
		await launch({ ...PANE, direction: "down" });
		expect(calls.map(call => call.argv)).toEqual([
			bus("activeTerminalId"),
			bus("splitTerminalTopBottom", "i", "7"),
			bus("runCommandInTerminal", "is", "70", SHELL_COMMAND),
		]);
	});

	it("refuses to launch outside a Yakuake terminal", async () => {
		const { calls, launch } = harness({});
		await expect(launch(WINDOW)).rejects.toThrow("yakuake launch requires a Yakuake terminal.");
		expect(calls).toHaveLength(0);
	});

	it("stops when addSession reports no session", async () => {
		const { calls, launch } = harness(YAKUAKE, [{ stdout: "not-an-int" }]);
		await expect(launch(WINDOW)).rejects.toThrow("yakuake addSession did not return a session ID.");
		expect(calls).toHaveLength(1);
	});

	it("surfaces a failed split without running the command", async () => {
		const { calls, launch } = harness(YAKUAKE, [{ stdout: "i 7" }, { exitCode: 1 }]);
		await expect(launch(PANE)).rejects.toThrow("yakuake splitTerminalLeftRight failed (exit 1).");
		expect(calls).toHaveLength(2);
	});
});
