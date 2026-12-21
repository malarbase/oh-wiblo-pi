import {
	classifyMultiplexer,
	type Env,
	isHerdrDesktopTerminal,
	type MultiplexerId,
} from "@oh-my-pi/pi-tui/driver/mux/detect";
import { terminalLaunchCapabilities } from "./providers";
import { processCli } from "./shared";
import type {
	TerminalLaunchCliResult,
	TerminalLaunchCliRunner,
	TerminalLaunchMultiplexer,
	TerminalLaunchPlacement,
	TerminalLaunchPlacementInfo,
	TerminalLaunchRequest,
} from "./types";
import { validateRequest } from "./validate";
import { YAKUAKE_DBUS_SERVICE } from "./yakuake";

function isSupportedMultiplexer(multiplexer: MultiplexerId): multiplexer is TerminalLaunchMultiplexer {
	return terminalLaunchCapabilities[multiplexer].supported;
}

function supportedProvidersMessage(placement: TerminalLaunchPlacement): string {
	const providers = Object.values(terminalLaunchCapabilities)
		.filter(provider => provider.supported && provider[placement] !== undefined)
		.map(provider => provider.displayName);
	return providers.length > 0
		? `Supported ${placement} launch providers: ${providers.join(", ")}.`
		: `No supported ${placement} launch providers are configured.`;
}

/**
 * The multiplexer that places terminal launches from `env`: the classified one (pass it when
 * already known), else Herdr in a Herdr desktop (herdr-core) terminal, which renders as a direct
 * terminal but launches through `hc`.
 */
export function detectTerminalLaunchMultiplexer(
	env: Env,
	classified: MultiplexerId | null = classifyMultiplexer(env),
): MultiplexerId | null {
	return classified ?? (isHerdrDesktopTerminal(env) ? "herdr" : null);
}

/** The quoted string value of a busctl reply (`s ":1.66"`). */
function parseBusctlString(stdout: string): string | undefined {
	const match = /^s "(.*)"\s*$/u.exec(stdout.trim());
	return match?.[1];
}

/** Whether `service` is the bus name that currently owns Yakuake's D-Bus interface. */
async function isYakuakeBusService(service: string, cwd: string, runCli: TerminalLaunchCliRunner): Promise<boolean> {
	let result: TerminalLaunchCliResult;
	try {
		result = await runCli(
			[
				"busctl",
				"--user",
				"call",
				"org.freedesktop.DBus",
				"/org/freedesktop/DBus",
				"org.freedesktop.DBus",
				"GetNameOwner",
				"s",
				YAKUAKE_DBUS_SERVICE,
			],
			cwd,
		);
	} catch {
		return false;
	}
	if (result.exitCode !== 0) return false;
	return parseBusctlString(result.stdout) === service;
}

/**
 * The multiplexer (or terminal host) that places terminal launches from `env`: the classified one
 * (pass it when already known), else Herdr in a Herdr desktop terminal, else Yakuake when the bus
 * name owning this terminal's Konsole session is the one Yakuake owns. Flatpak Yakuake runs behind
 * xdg-dbus-proxy, so its KONSOLE_DBUS_SERVICE is a per-boot unique name that env alone cannot name.
 */
export async function resolveTerminalLaunchMultiplexer(
	env: Env,
	classified: MultiplexerId | null = classifyMultiplexer(env),
	runCli: TerminalLaunchCliRunner = processCli,
): Promise<MultiplexerId | null> {
	const detected = detectTerminalLaunchMultiplexer(env, classified);
	if (detected !== null) return detected;
	if (!env.KONSOLE_DBUS_SERVICE || !env.KONSOLE_DBUS_SESSION) return null;
	return (await isYakuakeBusService(env.KONSOLE_DBUS_SERVICE, env.PWD ?? process.cwd(), runCli)) ? "yakuake" : null;
}

/** Resolve the provider's support and user-facing placement metadata. */
export function getTerminalLaunchPlacement(
	multiplexer: MultiplexerId | null,
	placement: TerminalLaunchPlacement,
): { error: string } | TerminalLaunchPlacementInfo {
	if (multiplexer === null) {
		return { error: `No terminal multiplexer was detected. ${supportedProvidersMessage(placement)}` };
	}

	if (!isSupportedMultiplexer(multiplexer)) {
		const unsupported = terminalLaunchCapabilities[multiplexer];
		return {
			error: `${unsupported.displayName} does not support terminal launches: ${unsupported.reason} ${supportedProvidersMessage(placement)}`,
		};
	}

	const provider = terminalLaunchCapabilities[multiplexer];
	const placementCapabilities = provider[placement];
	if (!placementCapabilities) {
		return {
			error: `${provider.displayName} does not support ${placement} launches. ${supportedProvidersMessage(placement)}`,
		};
	}

	const shellGrammar = "shellGrammar" in placementCapabilities ? placementCapabilities.shellGrammar : undefined;
	return {
		multiplexer,
		displayName: provider.displayName,
		placementLabel: placementCapabilities.displayName,
		...(shellGrammar === "posix" ? { shellGrammar } : {}),
	};
}

/** Build a provider-default request after checking the canonical provider and placement capabilities. */
export function createDefaultTerminalLaunchRequest(
	multiplexer: MultiplexerId | null,
	placement: TerminalLaunchPlacement,
	command: readonly string[],
	cwd: string,
	shellGrammar?: "posix",
): { error: string } | { request: TerminalLaunchRequest } {
	const placementInfo = getTerminalLaunchPlacement(multiplexer, placement);
	if ("error" in placementInfo) return placementInfo;

	const request = {
		multiplexer: placementInfo.multiplexer,
		placement,
		command,
		cwd,
		...(shellGrammar === undefined ? {} : { shellGrammar }),
	} as TerminalLaunchRequest;

	try {
		validateRequest(request);
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
	return { request };
}
