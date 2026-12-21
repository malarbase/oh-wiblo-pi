import { quotePosixArgv } from "../../utils/shell-quote";
import { launchError, runStep } from "./shared";
import type {
	SupportedMultiplexerCapabilities,
	TerminalLaunchBackend,
	TerminalLaunchCliRunner,
	TerminalLaunchProvider,
	TerminalLaunchRequest,
} from "./types";

const capabilities = {
	displayName: "Yakuake",
	supported: true,
	pane: {
		displayName: "split",
		execution: ["shell"],
		direction: ["right", "down"],
		shellGrammar: "posix",
		cwdShellInput: true,
	},
	window: {
		displayName: "tab",
		execution: ["shell"],
		shellGrammar: "posix",
		cwdShellInput: true,
	},
} as const satisfies SupportedMultiplexerCapabilities;

const YAKUAKE_SERVICE = "org.kde.yakuake";
export { YAKUAKE_SERVICE as YAKUAKE_DBUS_SERVICE };
const YAKUAKE_SESSIONS_PATH = "/yakuake/sessions";
const YAKUAKE_INTERFACE = "org.kde.yakuake";
/** A new Yakuake tab/split starts its shell asynchronously and drops input sent before it is ready. */
const YAKUAKE_TERMINAL_READY_MS = 1000;

/** busctl prints typed replies (`i 46`, `s "…"`): the value is the trailing integer. */
function parseTrailingInt(stdout: string): number | undefined {
	const match = /(-?\d+)\s*$/u.exec(stdout);
	return match ? Number(match[1]) : undefined;
}

/** Run one method on Yakuake's session interface through the user bus. */
function yakuakeCall(
	request: TerminalLaunchRequest,
	method: string,
	signatureArgs: readonly string[],
	runCli: TerminalLaunchCliRunner,
): Promise<string> {
	return runStep(
		request,
		method,
		["busctl", "--user", "call", YAKUAKE_SERVICE, YAKUAKE_SESSIONS_PATH, YAKUAKE_INTERFACE, method, ...signatureArgs],
		request.cwd,
		runCli,
	);
}

/** Yakuake runs commands in the tab's shell: enter the fork's cwd, then hand the tab to it. */
function shellCommand(request: TerminalLaunchRequest): string {
	return `cd ${quotePosixArgv([request.cwd])} && exec ${quotePosixArgv(request.command)}`;
}

const launchYakuake: TerminalLaunchBackend<"yakuake", typeof capabilities> = async (
	request,
	{ environment, runCli, delay },
) => {
	if (!environment.KONSOLE_DBUS_SERVICE || !environment.KONSOLE_DBUS_SESSION) {
		throw launchError(request, "detect", "yakuake launch requires a Yakuake terminal.");
	}

	if (request.placement === "window") {
		const sessionId = parseTrailingInt(await yakuakeCall(request, "addSession", [], runCli));
		if (sessionId === undefined || sessionId < 0) {
			throw launchError(request, "addSession", "yakuake addSession did not return a session ID.");
		}
		await yakuakeCall(request, "raiseSession", ["i", String(sessionId)], runCli);
		await delay(YAKUAKE_TERMINAL_READY_MS);
		await yakuakeCall(request, "runCommand", ["s", shellCommand(request)], runCli);
		return { multiplexer: "yakuake", placement: "window", id: String(sessionId) };
	}

	const activeTerminalId = parseTrailingInt(await yakuakeCall(request, "activeTerminalId", [], runCli));
	if (activeTerminalId === undefined || activeTerminalId < 0) {
		throw launchError(request, "activeTerminalId", "yakuake did not report an active terminal.");
	}
	const operation = request.direction === "down" ? "splitTerminalTopBottom" : "splitTerminalLeftRight";
	const terminalId = parseTrailingInt(await yakuakeCall(request, operation, ["i", String(activeTerminalId)], runCli));
	if (terminalId === undefined || terminalId < 0) {
		throw launchError(request, operation, `yakuake ${operation} did not return a terminal ID.`);
	}
	await delay(YAKUAKE_TERMINAL_READY_MS);
	await yakuakeCall(request, "runCommandInTerminal", ["is", String(terminalId), shellCommand(request)], runCli);
	return { multiplexer: "yakuake", placement: "pane", id: String(terminalId) };
};

export const yakuakeLaunchProvider: TerminalLaunchProvider<"yakuake", typeof capabilities> = {
	capabilities,
	launch: launchYakuake,
};
