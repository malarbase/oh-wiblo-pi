import * as childProcess from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { getAgentDir, getConfigRootDir } from "@oh-my-pi/pi-utils";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@oh-my-pi/pi-coding-agent";

/** Sentinel file `/restore-sessions` touches after a run; mtime newer than
 *  RESTORE_HINT_SNOOZE_MS silences this extension's startup hint. Resolved
 *  inline (not via a pi-utils helper): extensions import the *installed*
 *  binary's bundled pi-utils, which may predate any new export. */
function restoreHintSnoozeFile(): string {
	try {
		return path.join(getConfigRootDir(), "state", "restore-hint-snooze");
	} catch {
		const home = os.homedir();
		return path.join(home, ".omp", "state", "restore-hint-snooze");
	}
}

/** Extension-owned custom entry types.
 *
 *  `CustomEntry` does NOT participate in LLM context (ignored by
 *  buildSessionContext), so neither record ever reaches the model or the API
 *  bill. `appendEntry` is called once per bind (session_start, or session_switch
 *  in) and once per release (session_shutdown, or session_switch out) — never
 *  from the interval; the interval rewrites the pointer file only, which keeps
 *  the transcript free of heartbeat records. The close record's `reason`
 *  separates a user-driven release ("switch") from a normal exit ("shutdown"):
 *  a transcript whose last ordinary record has no close after it was killed
 *  while still holding the session.
 */
const BIND_TYPE = "session-presence-bind";
const CLOSE_TYPE = "session-presence-close";

const DEFAULT_INTERVAL_MS = 30_000;
const INTERVAL_ENV = "SESSION_PRESENCE_INTERVAL_MS";

/** A tab with no turn_start in this window reports state "idle" at the next
 *  beat; a running turn keeps it "active". */
const DEFAULT_IDLE_AFTER_MS = 120_000;
const IDLE_AFTER_ENV = "SESSION_PRESENCE_IDLE_AFTER_MS";

/** Pointers whose owner has been dead this long are pruned at sweep time. */
const DEFAULT_RETAIN_MS = 7 * 24 * 60 * 60_000;
const RETAIN_ENV = "SESSION_PRESENCE_RETAIN_MS";

/** Tab-title sync: maximum characters of the session title pushed to yakuake. */
const TITLE_MAX_CHARS = 30;
/** Startup restore hint: how recent a `/restore-sessions` snooze suppresses re-hinting. */
const RESTORE_HINT_SNOOZE_MS = 10 * 60_000;
/** Startup restore hint: dead-session count at which the hint fires. */
const RESTORE_HINT_MIN_DEAD = 2;
/** Kill-victim rule (shared semantics with /restore-sessions): the pointer's
 *  heartbeat (`lastSeen`) must be within this window of `diedAt` — the process
 *  was alive when a sweep discovered it dead. `diedAt` alone is the *discovery*
 *  time, not the death time, and ages into noise. */
const RESTORE_HINT_DEATH_GAP_MS = 15 * 60_000;

type PresenceState = "active" | "idle" | "closed";

/** Handle returned by `ctx.setInterval` and accepted by `ctx.clearTimer`. */
type PresenceTimer = Parameters<ExtensionContext["clearTimer"]>[0];

/** Per-pid liveness pointer, rewritten atomically every beat. One file per
 *  process (`<pid>.json`): two processes holding the same session (two tabs
 *  opened on one transcript) each keep their own binding instead of clobbering
 *  a single session-keyed file, and a session_switch naturally re-points the
 *  file at the new session without orphaning the old one under a stale name.
 *  `intervalMs` tells readers how stale a beat may get before the owner must
 *  be considered dead (~2x); `state` reflects real turn activity, not the
 *  heartbeat, so an idle tab never masquerades as a running one. */
type Pointer = {
	schema: 2;
	sessionId: string;
	pid: number;
	/** Absolute path to the transcript; null for in-memory / `--print` sessions. */
	sessionFile: string | null;
	cwd: string;
	/** Terminal id owning the session; null when unresolvable. */
	pts: string | null;
	state: PresenceState;
	sessionStart: string;
	firstSeen: string;
	/** Last heartbeat (any beat, active or idle). */
	lastSeen: string;
	/** Last turn_start; null when the process never ran a turn. */
	lastActivity: string | null;
	intervalMs: number;
	/** Set once a sweep finds the pid gone; best-effort (pid reuse), cleared if
	 *  the same pid is later seen alive. A crash leaves this unset — the next
	 *  sweep stamps it. */
	diedAt: string | null;
};

/** Read a positive integer from the environment, else fall back to the default.
 *  The env vars are the test seam used during verification, not a user-facing key. */
function readPositiveInt(raw: string | undefined, fallback: number): number {
	if (raw === undefined) return fallback;
	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
	return parsed;
}

function getSessionStartTimestamp(entries: readonly SessionEntry[]): string {
	for (const entry of entries) {
		if (typeof entry.timestamp === "string") {
			return entry.timestamp;
		}
	}
	return new Date().toISOString();
}

// ===========================================================================
// Terminal tab-title helpers (all best-effort: cosmetics must never break
// liveness). Identity comes from the environment, never from guessing:
// konsole-family terminals (Konsole and yakuake both embed konsole parts)
// inject KONSOLE_DBUS_SERVICE (the app's bus name) and KONSOLE_DBUS_SESSION
// (/Sessions/N — THIS terminal's session object) into every child. Pushing
// the title to that exact object is tab-scoped by construction; running omp
// from another terminal cannot touch unrelated tabs. Terminals that export
// no markers (xterm, alacritty, gnome-terminal, ssh) are skipped — no safe
// target exists.
// ===========================================================================

/** Run `busctl --user call <service> <path> <iface> <method> [args...]`,
 *  returning stdout or null on any failure. Never throws. */
function dbusCall(service: string, args: string[]): string | null {
	try {
		const result = Bun.spawnSync(["busctl", "--user", "call", service, ...args], {
			stdout: "pipe",
			stderr: "pipe",
			timeout: 3000,
		});
		if (result.exitCode !== 0) return null;
		return new TextDecoder().decode(result.stdout);
	} catch {
		return null;
	}
}

/** busctl replies carry a D-Bus type prefix (`i 8`, `s "0,2"`): the value is
 *  the trailing integer. */
function parseTrailingInt(out: string | null): number | undefined {
	if (!out) return undefined;
	const match = out.trimEnd().match(/(\d+)\s*$/);
	if (!match) return undefined;
	const n = Number(match[1]);
	return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** The quoted string value of a busctl reply (`s "text"`), handling embedded
 *  quotes and escapes via JSON. */
function parseQuotedString(out: string | null): string | undefined {
	if (!out) return undefined;
	const match = out.match(/"((?:[^"\\]|\\.)*)"/s);
	if (!match) return undefined;
	try {
		return JSON.parse(`"${match[1]}"`) as string;
	} catch {
		return match[1];
	}
}

/** This process's konsole identity: undefined outside konsole-family
 *  terminals. Resolved once. */
function konsoleIdentity(): { service: string; sessionPath: string } | undefined {
	const service = process.env.KONSOLE_DBUS_SERVICE;
	const sessionPath = process.env.KONSOLE_DBUS_SESSION;
	if (!service || !sessionPath || !sessionPath.startsWith("/Sessions/")) return undefined;
	return { service, sessionPath };
}

/** Konsole tab-title role 1 = the user-visible tab text (verified live). */
const KONSOLE_TITLE_ROLE = 1;

/** Read the tab title before omp overwrites it, so release can restore it. */
function readTabTitle(identity: { service: string; sessionPath: string }): string | undefined {
	return parseQuotedString(
		dbusCall(identity.service, [identity.sessionPath, "org.kde.konsole.Session", "title", "i", String(KONSOLE_TITLE_ROLE)]),
	);
}

/** Push the tab title to THIS terminal's session object. Fire-and-forget;
 *  failures are logged at debug level. */
function setTabTitle(
	identity: { service: string; sessionPath: string },
	title: string,
	logger: { debug(message: string, data?: unknown): void },
): void {
	const out = dbusCall(identity.service, [
		identity.sessionPath,
		"org.kde.konsole.Session",
		"setTitle",
		"i",
		String(KONSOLE_TITLE_ROLE),
		title,
	]);
	if (out === null) {
		logger.debug("session-presence: setTitle failed", { sessionPath: identity.sessionPath, title });
	}
}

/** The session's own name: `getSessionName()` returns the header title, which
 *  the loader fills from the consumed title-slot line (last write wins). The
 *  transcript scan is the fallback for runtimes where the header title is
 *  absent: "title_change" records (the persisted rename events). */
function readSessionTitle(
	entries: readonly { type?: unknown; title?: unknown }[],
	sessionName: string | undefined,
): string | undefined {
	if (sessionName && sessionName.trim() !== "") return sessionName;
	for (let i = entries.length - 1; i >= 0; i--) {
		const entry = entries[i] as { type?: unknown; title?: unknown };
		if (
			(entry.type === "title_change" || entry.type === "title") &&
			typeof entry.title === "string" &&
			entry.title.trim() !== ""
		) {
			return entry.title;
		}
	}
	return undefined;
}

/** The tab title omp installs: session title truncated, else id8 · cwd-basename. */
function computeTitle(
	sessionId: string,
	entries: readonly { type?: unknown; title?: unknown }[],
	sessionName: string | undefined,
	sessionCwd: string,
): string {
	const title = readSessionTitle(entries, sessionName);
	if (title) {
		const chars = [...title];
		return (chars.length > TITLE_MAX_CHARS ? chars.slice(0, TITLE_MAX_CHARS).join("") : title).trim();
	}
	return `${sessionId.slice(0, 8)} · ${path.basename(sessionCwd) || sessionCwd}`;
}

export default function (pi: ExtensionAPI) {
	/** Per-process identity. Assigned on the first `session_start` and reused
	 *  after a `session_switch` so the bind/close pair names the same pid. */
	const pid: number = process.pid;
	let currentSessionId: string | undefined;
	let currentSessionFile: string | undefined;
	let cwd: string = process.cwd();
	let pts: string | undefined;
	/** Resolved once per bind; later beats never rescan. */
	let ptsResolved = false;
	let state: PresenceState = "idle";
	/** Epoch ms of the last turn_start; 0 = never ran a turn. */
	let lastActivityMs = 0;
	/** When this process first observed the session (usually a few ms later). */
	let firstSeen: string = new Date().toISOString();
	/** ISO timestamp of the session file's first record (its real start). */
	let sessionStart: string = firstSeen;
	let lastBeat: string = firstSeen;
	const intervalMs = readPositiveInt(process.env[INTERVAL_ENV], DEFAULT_INTERVAL_MS);
	const idleAfterMs = readPositiveInt(process.env[IDLE_AFTER_ENV], DEFAULT_IDLE_AFTER_MS);
	let timer: PresenceTimer | undefined;
	let pointerDir: string;
	let pointerWritesEnabled = true;
	let warmed = false;
	/** Konsole identity for this process's terminal (env-derived, undefined
	 *  outside konsole-family terminals). */
	let terminalIdentity: { service: string; sessionPath: string } | undefined;
	/** Tab title captured before omp's first title push (restored on release). */
	let preOmpTitle: string | undefined;
	/** Startup restore hint has fired in this process (never re-fires). */
	let restoreHintShown = false;

	pointerDir = resolvePointerDir();
	sweepPointers();

	/** Pointers live directly under the config root (`~/.omp/session-presence`),
	 *  which is NOT `getAgentDir()` — that returns `~/.omp/agent`. */
	function resolvePointerDir(): string {
		if (pointerWritesEnabled) {
			try {
				return path.join(getConfigRootDir(), "session-presence");
			} catch {
				// Config root unavailable in this invocation mode: fall back to the
				// env override, then the conventional agent dir under the home.
			}
		}
		const envDir = process.env.PI_CONFIG_DIR;
		if (envDir) return path.join(path.resolve(envDir), "session-presence");
		try {
			const home = os.homedir();
			if (home) return path.join(home, ".omp", "session-presence");
		} catch {
			// homedir() unavailable: disable pointer writes, keep the bind record.
		}
		pointerWritesEnabled = false;
		return "";
	}

	function pointerFile(ownerPid: number): string {
		return path.join(pointerDir, `${ownerPid}.json`);
	}

	/** Best-effort terminal id: scan `<agentDir>/agent/terminal-sessions` for the
	 *  two-line pointer file whose second line equals the resolved session file,
	 *  and use that entry's file name verbatim. Cached per bind. */
	function resolvePts(sessionFile: string | undefined): string | undefined {
		if (ptsResolved) return pts;
		ptsResolved = true;
		if (!sessionFile) return undefined;
		try {
			const base = path.join(getAgentDir(), "terminal-sessions");
			const names = fs.readdirSync(base);
			for (const name of names) {
				try {
					const lines = fs.readFileSync(path.join(base, name), "utf8").split("\n");
					if (lines.length >= 2 && lines[1].trim() === sessionFile) {
						return name;
					}
				} catch {
					// Entry unreadable or vanished mid-scan: skip it.
				}
			}
		} catch {
			// Directory unreadable or absent: pts stays undefined.
		}
		return undefined;
	}

	/** Idle vs active from real turn activity, not the heartbeat: the heartbeat
	 *  proves the process lives, `lastActivityMs` says whether the user's turn
	 *  is still running. A tab untouched for days reports "idle". */
	function computeState(): PresenceState {
		return lastActivityMs > 0 && Date.now() - lastActivityMs < idleAfterMs ? "active" : "idle";
	}

	/** Rewrite the pointer atomically so a concurrent reader never observes a
	 *  partial object: write a unique temp file, then rename over the target. */
	function writeJsonAtomic(file: string, payload: Pointer): void {
		const tmp = path.join(pointerDir, `.${path.basename(file)}.${pid}.tmp`);
		fs.writeFileSync(tmp, `${JSON.stringify(payload)}\n`);
		fs.renameSync(tmp, file);
	}

	function writePointer(): void {
		if (!pointerWritesEnabled || !pointerDir || currentSessionId === undefined) return;
		const file = pointerFile(pid);
		const payload: Pointer = {
			schema: 2,
			sessionId: currentSessionId,
			pid,
			sessionFile: currentSessionFile ?? null,
			cwd,
			pts: pts ?? null,
			state,
			sessionStart,
			firstSeen,
			lastSeen: lastBeat,
			lastActivity: lastActivityMs > 0 ? new Date(lastActivityMs).toISOString() : null,
			intervalMs,
			diedAt: null,
		};
		try {
			if (!warmed) {
				try {
					fs.mkdirSync(pointerDir, { recursive: true });
				} catch (err) {
					if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
				}
				warmed = true;
			}
			writeJsonAtomic(file, payload);
		} catch (err) {
			pi.logger.warn("session-presence: pointer write failed", {
				sessionId: currentSessionId,
				file,
				err,
			});
		}
	}

	/** Mark pointers whose owning pid is gone with `diedAt`, prune the ones dead
	 *  for longer than the retention window. Runs once per process load: a crash
	 *  leaves pointer files behind, and without a sweep the next post-mortem
	 *  could not tell "dead since the crash" from "still running". Liveness is
	 *  best-effort — `kill(pid, 0)` cannot distinguish a dead pid from a reused
	 *  one — so `diedAt` is a claim, corrected whenever the same pid is seen
	 *  alive again. */
	function sweepPointers(): void {
		if (!pointerWritesEnabled || !pointerDir) return;
		let names: string[];
		try {
			names = fs.readdirSync(pointerDir);
		} catch {
			return;
		}
		const now = new Date().toISOString();
		const retainMs = readPositiveInt(process.env[RETAIN_ENV], DEFAULT_RETAIN_MS);
		for (const name of names) {
			if (name.startsWith(".") || !name.endsWith(".json")) continue;
			const file = path.join(pointerDir, name);
			let data: unknown;
			try {
				data = JSON.parse(fs.readFileSync(file, "utf8"));
			} catch {
				continue; // Unparsable pointer: leave it for a human.
			}
			if (!data || typeof data !== "object") continue;
			const rec = data as Partial<Pointer>;
			if (typeof rec.pid !== "number" || rec.pid <= 0 || rec.pid === pid) continue;
			let alive: boolean;
			try {
				process.kill(rec.pid, 0);
				alive = true;
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code === "EPERM") continue; // Alive, owned by someone else.
				alive = false;
			}
			if (alive) {
				if (rec.diedAt) {
					// Pid reuse: the recorded death cannot belong to this pid anymore.
					// Drop the stale claim; firstSeen dates the binding for readers.
					try {
						writeJsonAtomic(file, { ...(rec as Pointer), diedAt: null });
					} catch {
						// Best-effort: the next sweep retries.
					}
				}
				continue;
			}
			if (rec.diedAt) {
				if (Date.now() - Date.parse(rec.diedAt) > retainMs) {
					try {
						fs.unlinkSync(file);
					} catch {
						// Lost the race against another sweep: fine.
					}
				}
				continue;
			}
			try {
				writeJsonAtomic(file, { ...(rec as Pointer), diedAt: now });
			} catch {
				// Best-effort: the next sweep retries.
			}
		}
	}

	/** Resolve the identity + pointer for the session bound to `ctx`, then start
	 *  the heartbeat. Shared by `session_start` and `session_switch`. */
	function bindAndStart(ctx: ExtensionContext): void {
		currentSessionId = ctx.sessionManager.getSessionId();
		const resolvedFile = ctx.sessionManager.getSessionFile();
		currentSessionFile = resolvedFile;
		cwd = ctx.sessionManager.getCwd();
		ptsResolved = false;
		pts = resolvePts(currentSessionFile);
		sessionStart = getSessionStartTimestamp(ctx.sessionManager.getEntries());
		firstSeen = new Date().toISOString();
		const recordedAt = firstSeen;
		pi.appendEntry(BIND_TYPE, {
			pid,
			sessionId: currentSessionId,
			sessionFile: currentSessionFile,
			cwd,
			pts,
			sessionStart,
			recordedAt,
		});
		state = "idle";
		lastActivityMs = 0;
		lastBeat = recordedAt;
		writePointer();
		startTimer(ctx);
		if (ctx.mode === "tui") {
			syncTabTitle(ctx);
			maybeShowRestoreHint(ctx);
		}
	}

	/** Push this session's identity into the terminal tab title: capture the
	 *  pre-omp title once per bind (restored on release), then install the
	 *  session title (id8 · cwd fallback). Best-effort; skipped outside
	 *  konsole-family terminals. */
	function syncTabTitle(ctx: ExtensionContext): void {
		if (currentSessionId === undefined) return;
		const identity = konsoleIdentity();
		if (!identity) return; // Not a konsole-family terminal: no safe target.
		terminalIdentity = identity;
		if (preOmpTitle === undefined) {
			preOmpTitle = readTabTitle(identity);
		}
		setTabTitle(
			identity,
			computeTitle(currentSessionId, ctx.sessionManager.getEntries(), ctx.sessionManager.getSessionName(), cwd),
			pi.logger,
		);
	}

	/** Startup hint: when ≥2 sessions died unrestored, point at the command.
	 *  Once per process; silenced by a fresh `/restore-sessions` snooze. */
	function maybeShowRestoreHint(ctx: ExtensionContext): void {
		if (restoreHintShown || !pointerDir || pointerWritesEnabled === false) return;
		restoreHintShown = true;
		try {
			const snoozeFile = restoreHintSnoozeFile();
			const snoozeAgeMs = Date.now() - fs.statSync(snoozeFile).mtimeMs;
			if (snoozeAgeMs < RESTORE_HINT_SNOOZE_MS) return;
		} catch {
			// No snooze file: the hint may fire.
		}
		let deadCount = 0;
		// Mirror /restore-sessions candidate rules: kill victims only (heartbeat
		// current when the sweep stamped death), and skip sessions already
		// rebound by a live process (its own pointer has a live pid, diedAt null).
		try {
			const records: Array<{ rec: Partial<Pointer>; alive: boolean }> = [];
			for (const name of fs.readdirSync(pointerDir)) {
				if (name.startsWith(".") || !name.endsWith(".json")) continue;
				try {
					const rec = JSON.parse(fs.readFileSync(path.join(pointerDir, name), "utf8")) as Partial<Pointer>;
					if (typeof rec.pid !== "number" || rec.pid <= 0 || rec.sessionId === currentSessionId) continue;
					let alive = false;
					try {
						process.kill(rec.pid, 0);
						alive = true;
					} catch (err) {
						alive = (err as NodeJS.ErrnoException).code === "EPERM"; // Alive, owned by someone else.
					}
					records.push({ rec, alive });
				} catch {
					// Unparsable pointer: not a death signal, skip.
				}
			}
			const liveSessions = new Set(records.filter(r => r.alive && !r.rec.diedAt).map(r => r.rec.sessionId));
			for (const { rec } of records) {
				if (!rec.diedAt || !rec.sessionFile) continue;
				if (liveSessions.has(rec.sessionId)) continue;
				const lastSeenMs = rec.lastSeen ? Date.parse(rec.lastSeen) : Number.NEGATIVE_INFINITY;
				if (Date.parse(rec.diedAt) - lastSeenMs > RESTORE_HINT_DEATH_GAP_MS) continue;
				deadCount++;
			}
		} catch (err) {
			pi.logger.debug("session-presence: restore-hint pointer read failed", { err });
			return;
		}
		if (deadCount < RESTORE_HINT_MIN_DEAD) return;
		try {
			ctx.ui.setStatus("restore", `${deadCount} dead sessions › /restore-sessions`);
			ctx.ui.notify(`${deadCount} omp sessions died earlier — /restore-sessions to bring them back`, "info");
		} catch (err) {
			pi.logger.debug("session-presence: restore-hint UI failed", { err });
		}
	}

	function startTimer(ctx: ExtensionContext): void {
		stopTimer(ctx);
		try {
			if (typeof ctx.setInterval !== "function") return;
			timer = ctx.setInterval(() => {
				state = computeState();
				lastBeat = new Date().toISOString();
				writePointer();
			}, intervalMs);
		} catch (err) {
			pi.logger.warn("session-presence: could not start heartbeat", { err });
		}
	}

	/** Release a heartbeat. `ctx.setInterval` handles are auto-cleared on
	 *  `session_shutdown`, so this only matters on `session_switch`. */
	function stopTimer(ctx?: ExtensionContext): void {
		if (timer === undefined) return;
		if (ctx === undefined || typeof ctx.clearTimer !== "function") {
			timer = undefined;
			return;
		}
		try {
			ctx.clearTimer(timer);
		} catch {
			// Timer already cleared/closed: nothing to release.
		}
		timer = undefined;
	}

	/** Normal end of the process: record the release in the transcript, leave a
	 *  "closed" pointer behind in case the unlink fails, then remove the pointer
	 *  — a graceful shutdown must not read as a stale live binding afterwards.
	 *  A crash runs none of this: the pointer survives with its last beat, which
	 *  is exactly the evidence a post-mortem needs. */
	function release(): void {
		stopTimer();
		state = "closed";
		lastBeat = new Date().toISOString();
		if (currentSessionId !== undefined) {
			pi.appendEntry(CLOSE_TYPE, {
				pid,
				sessionId: currentSessionId,
				reason: "shutdown",
				recordedAt: lastBeat,
			});
			writePointer();
		}
		if (pointerWritesEnabled && pointerDir) {
			try {
				fs.unlinkSync(pointerFile(pid));
			} catch {
				// Already gone or unremovable: the "closed" pointer above is the fallback.
			}
		}
		if (preOmpTitle !== undefined && terminalIdentity !== undefined) {
			setTabTitle(terminalIdentity, preOmpTitle, pi.logger);
		}
		preOmpTitle = undefined;
		terminalIdentity = undefined;
		currentSessionId = undefined;
		currentSessionFile = undefined;
		pts = undefined;
		ptsResolved = false;
	}

	pi.on("session_start", (_e, ctx) => {
		bindAndStart(ctx);
	});

	pi.on("session_switch", (_e, ctx) => {
		stopTimer(ctx);
		// Record the hand-off in the old transcript before rebinding: without it
		// a switch-away looks identical to a crash kill (last ordinary record,
		// no close after it). The per-pid pointer file is simply rewritten by
		// the bind below, so no pointer bookkeeping is needed here.
		if (currentSessionId !== undefined) {
			pi.appendEntry(CLOSE_TYPE, {
				pid,
				sessionId: currentSessionId,
				reason: "switch",
				recordedAt: new Date().toISOString(),
			});
		}
		bindAndStart(ctx);
	});

	// turn_start must write unconditionally: the heartbeat cannot know when the
	// user's turn began, and lastActivity is what keeps "active" honest.
	pi.on("turn_start", (_e, ctx) => {
		lastActivityMs = Date.now();
		state = "active";
		lastBeat = new Date().toISOString();
		writePointer();
	});

	// turn_end / agent_end re-derive instead of forcing "idle": chained turns
	// keep the tab active, and the next beat would fix it anyway.
	pi.on("turn_end", (_e, ctx) => {
		state = computeState();
		lastBeat = new Date().toISOString();
		writePointer();
	});

	pi.on("agent_end", (_e, ctx) => {
		state = computeState();
		lastBeat = new Date().toISOString();
		writePointer();
	});

	pi.on("session_shutdown", () => {
		release();
	});
}
