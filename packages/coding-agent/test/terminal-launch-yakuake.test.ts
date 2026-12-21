import { describe, expect, it } from "bun:test";
import {
	createTerminalLauncher,
	resolveTerminalLaunchMultiplexer,
	type TerminalLaunchCliRunner,
	type TerminalLaunchRequest,
} from "../src/subprocess/terminal-launch";
import { quotePosixArgv } from "../src/utils/shell-quote";

const YAKUAKE = {
	KONSOLE_DBUS_SERVICE: ":1.66",
	KONSOLE_DBUS_SESSION: "/Sessions/42",
	KONSOLE_DBUS_WINDOW: "/Windows/42",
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

describe("resolveTerminalLaunchMultiplexer", () => {
	const nameOwnerCall = [
		"busctl",
		"--user",
		"call",
		"org.freedesktop.DBus",
		"/org/freedesktop/DBus",
		"org.freedesktop.DBus",
		"GetNameOwner",
		"s",
		"org.kde.yakuake",
	];
	const runCliFor = (stdout: string, exitCode = 0) => {
		const calls: CliCall[] = [];
		const runCli: TerminalLaunchCliRunner = async (argv, cwd) => {
			calls.push({ argv, cwd });
			return { stdout, exitCode };
		};
		return { calls, runCli };
	};

	it("resolves Flatpak Yakuake by the bus name owning org.kde.yakuake", async () => {
		const { calls, runCli } = runCliFor('s ":1.66"\n');
		const env = { ...YAKUAKE, TERM: "xterm-256color", PWD: "/tmp/work dir" };
		await expect(resolveTerminalLaunchMultiplexer(env, null, runCli)).resolves.toBe("yakuake");
		expect(calls).toEqual([{ argv: nameOwnerCall, cwd: "/tmp/work dir" }]);
	});

	it("does not classify a different Konsole-family bus name as Yakuake", async () => {
		const { runCli } = runCliFor('s ":1.99"\n');
		await expect(resolveTerminalLaunchMultiplexer({ ...YAKUAKE }, null, runCli)).resolves.toBeNull();
	});

	it("does not classify when the bus probe fails", async () => {
		const { runCli } = runCliFor("", 1);
		await expect(resolveTerminalLaunchMultiplexer({ ...YAKUAKE }, null, runCli)).resolves.toBeNull();
	});

	it("uses a native Yakuake marker without probing the bus", async () => {
		const { calls, runCli } = runCliFor('s ":1.66"\n');
		const env = { KONSOLE_DBUS_SERVICE: "org.kde.yakuake", KONSOLE_DBUS_SESSION: "/Sessions/7" };
		await expect(resolveTerminalLaunchMultiplexer(env, undefined, runCli)).resolves.toBe("yakuake");
		expect(calls).toHaveLength(0);
	});

	it("keeps a detected multiplexer ahead of the Yakuake probe", async () => {
		const { calls, runCli } = runCliFor('s ":1.66"\n');
		await expect(
			resolveTerminalLaunchMultiplexer({ ...YAKUAKE, TMUX: "server,1,0" }, undefined, runCli),
		).resolves.toBe("tmux");
		expect(calls).toHaveLength(0);
	});

	it("does not probe outside a Konsole-family terminal", async () => {
		const { calls, runCli } = runCliFor('s ":1.66"\n');
		await expect(resolveTerminalLaunchMultiplexer({}, null, runCli)).resolves.toBeNull();
		expect(calls).toHaveLength(0);
	});
});
