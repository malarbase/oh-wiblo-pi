import { TouchOwner } from "@oh-my-pi/pi-natives";
import { errorMessage, logger, postmortem, withTimeout } from "@oh-my-pi/pi-utils";
import { daemonClient } from "./client";
import { daemonTokenPath, daemonTouchEndpoint } from "./paths";
import type { DaemonClient } from "./protocol";

/** The writer capability for one tool step; close it when the step ends. */
export interface DaemonTouchRoute {
	sock: string;
	id: string;
	close(): void;
}

interface OwnerLink {
	sock: string;
	pending: Promise<TouchOwner>;
	owner?: TouchOwner;
	startup?: DaemonClient;
}

let shared: OwnerLink | undefined;
let exitCleanup = false;

function releaseStartup(link: OwnerLink): void {
	link.startup?.close();
	link.startup = undefined;
}

function disconnect(): void {
	if (!shared) return;
	shared.owner?.close();
	releaseStartup(shared);
	shared = undefined;
}

function getLink(sock: string): OwnerLink {
	if (shared?.sock === sock && !shared.owner?.closed) return shared;
	disconnect();
	const tokenPath = daemonTokenPath();
	const link: OwnerLink = { sock, pending: connect() };
	shared = link;
	// A call may stop waiting for this link before the daemon answers. If the
	// link was replaced meanwhile, its late owner and startup client must still
	// be released rather than left holding the daemon open.
	void link.pending.then(
		owner => {
			if (shared !== link) {
				owner.close();
				releaseStartup(link);
			}
		},
		() => {},
	);
	if (!exitCleanup) {
		postmortem.register("daemon-touch-owner", disconnect);
		exitCleanup = true;
	}
	return link;

	async function connect(): Promise<TouchOwner> {
		const startup = await daemonClient("startup-only");
		try {
			if (shared !== link) throw new Error("Touch endpoint changed during startup");
			link.startup = startup;
			const token = (await Bun.file(tokenPath).text()).trim();
			const owner = await TouchOwner.connect(sock, token);
			if (shared !== link) {
				owner.close();
				throw new Error("Touch endpoint changed during authentication");
			}
			link.owner = owner;
			return owner;
		} catch (error) {
			startup.close();
			link.startup = undefined;
			throw error;
		}
	}
}

/** Upper bound on how long an optional touch route may hold up a tool call. */
const TOUCH_ROUTE_WAIT_MS = 3_000;

/** Open a route for one tool step; missing touch tracking must not fail or stall the tool. */
export async function openDaemonTouch(step: string): Promise<DaemonTouchRoute | undefined> {
	let link: OwnerLink | undefined;
	let abandoned = false;
	try {
		// Touch tracking is optional: a daemon that is starting or unavailable must
		// not hold a shell call for the client's whole 10s startup timeout. A late
		// route is simply not used for this run; the pending connection still
		// settles and is shared with any later step that needs it.
		link = getLink(daemonTouchEndpoint());
		const owner = await withTimeout(link.pending, TOUCH_ROUTE_WAIT_MS, "Daemon touch owner unavailable");
		const opening = owner.open(step);
		void opening.then(
			id => {
				if (abandoned) owner.revoke(id);
			},
			() => {},
		);
		const id = await withTimeout(opening, TOUCH_ROUTE_WAIT_MS, "Daemon touch route unavailable");
		return { sock: link.sock, id, close: () => owner.revoke(id) };
	} catch (error) {
		abandoned = true;
		if (link && shared === link && (!link.owner || link.owner.closed)) disconnect();
		logger.debug("Daemon touch route unavailable", { error: errorMessage(error) });
		return undefined;
	} finally {
		// Once open has returned, the route itself keeps the daemon alive.
		if (link) releaseStartup(link);
	}
}
