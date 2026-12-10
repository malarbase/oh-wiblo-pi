import { afterEach, describe, expect, it } from "bun:test";
import { rawBackspaceIsCtrl } from "../src/driver/caps/env";
import { isWindowsTerminal } from "../src/driver/caps/identity";
import { decodeKey, type KeyDecodeContext } from "../src/driver/input/keys";

let kitty = false;
afterEach(() => {
	kitty = false;
});

function context(kittyActive: boolean, backspaceIsCtrl = false): KeyDecodeContext {
	return { kitty: kittyActive, backspaceIsCtrl };
}

function idOf(data: string, backspaceIsCtrl = false): string | undefined {
	return decodeKey(data, context(kitty, backspaceIsCtrl))?.id;
}

function matches(data: string, id: string): boolean {
	return idOf(data) === id;
}

function textOf(data: string): string | undefined {
	return decodeKey(data, context(true))?.text;
}

function rawBackspaceId(data: string): string | undefined {
	return decodeKey(data, context(false, rawBackspaceIsCtrl(process.env)))?.id;
}

function rawBackspaceMatches(data: string, mask: number): boolean {
	return rawBackspaceId(data) === (mask === 4 ? "ctrl+backspace" : "backspace");
}

describe("key decoding", () => {
	it("matches ctrl+letter sequences", () => {
		const ctrlC = String.fromCharCode(3);
		expect(matches(ctrlC, "ctrl+c")).toBe(true);
	});

	it("matches shifted tab", () => {
		expect(matches("\x1b[Z", "shift+tab")).toBe(true);
	});

	it("matches pageUp legacy sequence with mixed case keyId", () => {
		expect(matches("\x1b[5~", "pageUp")).toBe(true);
	});

	it("should prefer codepoint for Latin letters even when base layout differs", () => {
		kitty = true;
		// Dvorak Ctrl+K reports codepoint 'k' (107) and base layout 'v' (118)
		const dvorakCtrlK = "\x1b[107::118;5u";
		expect(matches(dvorakCtrlK, "ctrl+k")).toBe(true);
		expect(matches(dvorakCtrlK, "ctrl+v")).toBe(false);
	});

	it("should prefer codepoint for symbol keys even when base layout differs", () => {
		kitty = true;
		// Dvorak Ctrl+/ reports codepoint '/' (47) and base layout '[' (91)
		const dvorakCtrlSlash = "\x1b[47::91;5u";
		expect(matches(dvorakCtrlSlash, "ctrl+/")).toBe(true);
		expect(matches(dvorakCtrlSlash, "ctrl+[")).toBe(false);
	});

	it("matches non-Latin shortcuts by their base-layout key", () => {
		kitty = true;
		expect(matches("\x1b[1089::99;5u", "ctrl+c")).toBe(true);
		expect(matches("\x1b[1079::112;5u", "ctrl+p")).toBe(true);
		expect(matches("\x1b[1057::99;6u", "ctrl+shift+c")).toBe(true);
	});

	it("keeps Kitty release events out of presses while still decoding repeats", () => {
		kitty = true;
		expect(matches("\x1b[127u", "backspace")).toBe(true);
		expect(decodeKey("\x1b[127;1:2u", context(true))?.kind).toBe("repeat");
		expect(decodeKey("\x1b[127;1:3u", context(true))?.kind).toBe("release");
	});

	it("keeps keypad digits as text with or without NumLock modifier", () => {
		kitty = true;
		for (const data of ["\x1b[57400u", "\x1b[57400;129u"]) {
			expect(matches(data, "1")).toBe(true);
			expect(matches(data, "end")).toBe(false);
		}
		expect(matches("\x1b[57404u", "5")).toBe(true);
		expect(matches("\x1b[57404u", "clear")).toBe(false);
	});

	it("defers CSI-u/modifyOtherKeys named keys to native normalization", () => {
		// The keypad text fast path must not short-circuit canonical named keys
		// that decode to a printable codepoint (space, shifted letters).
		kitty = true;
		expect(matches("\x1b[32u", "space")).toBe(true);
		expect(matches("\x1b[97:65;2u", "shift+a")).toBe(true);
	});

	it("matches keypad operators as their printable symbols", () => {
		kitty = true;
		expect(matches("\x1b[57410u", "/")).toBe(true);
		expect(matches("\x1b[57413;5u", "ctrl++")).toBe(true);
	});

	it("preserves keypad navigation matches when NumLock is on but modifiers are held", () => {
		kitty = true;
		expect(matches("\x1b[57400;133u", "ctrl+end")).toBe(true);
		expect(matches("\x1b[57400;133u", "1")).toBe(false);
	});

	it("recognises super+alt+backspace from Ghostty's default Option+Backspace wire (#2064)", () => {
		kitty = true;
		// Modifier 11 (wire) = 10 (mask) = super(8)|alt(2). Ghostty's keyboard
		// inspector on macOS reports `ESC [127;11u` for Option+Backspace without
		// any user-defined keybind.
		expect(matches("\x1b[127;11u", "alt+super+backspace")).toBe(true);
		// Plain alt+backspace must NOT consume this — the modifier truly is super|alt.
		expect(matches("\x1b[127;11u", "alt+backspace")).toBe(false);
		expect(matches("\x1b[127;11u", "backspace")).toBe(false);
	});
});

describe("parseKey", () => {
	it("should prefer codepoint for Latin letters when base layout differs", () => {
		kitty = true;
		expect(idOf("\x1b[107::118;5u")).toBe("ctrl+k");
	});

	it("marks Kitty repeats and releases as non-press events", () => {
		kitty = true;
		expect(idOf("\x1b[127u")).toBe("backspace");
		expect(decodeKey("\x1b[127;1:2u", context(true))?.kind).toBe("repeat");
		expect(decodeKey("\x1b[127;1:3u", context(true))?.kind).toBe("release");
	});

	it("should prefer codepoint for symbol keys when base layout differs", () => {
		kitty = true;
		expect(idOf("\x1b[47::91;5u")).toBe("ctrl+/");
	});

	it("parses keypad digits as digits with or without NumLock modifier", () => {
		kitty = true;
		expect(idOf("\x1b[57400u")).toBe("1");
		expect(idOf("\x1b[57400;129u")).toBe("1");
		expect(idOf("\x1b[57404u")).toBe("5");
	});

	it("normalizes CSI-u/modifyOtherKeys named keys instead of returning raw printables", () => {
		kitty = true;
		expect(idOf("\x1b[32u")).toBe("space");
		expect(idOf("\x1b[27;1;32~")).toBe("space");
		expect(idOf("\x1b[27;1;127~")).toBe("backspace");
	});

	it("parses keypad operators as printable keys", () => {
		kitty = true;
		expect(idOf("\x1b[57410u")).toBe("/");
		expect(idOf("\x1b[57413;5u")).toBe("ctrl++");
	});

	it("parses modified NumLock keypad navigation keys consistently", () => {
		kitty = true;
		expect(idOf("\x1b[57400;133u")).toBe("ctrl+end");
	});

	it("ignores Kitty sequences with unsupported modifiers", () => {
		kitty = true;
		// Hyper (16) and meta (32) bits aren't surfaced because nothing binds them.
		expect(idOf("\x1b[99;17u")).toBeUndefined();
		expect(idOf("\x1b[99;33u")).toBeUndefined();
	});
});

describe("Raw 0x08 backspace disambiguation", () => {
	const envKeys = [
		"WT_SESSION",
		"SSH_CONNECTION",
		"SSH_CLIENT",
		"SSH_TTY",
		"TERM",
		"TERM_PROGRAM",
		"PI_TUI_RAW_BACKSPACE_IS_CTRL",
		"TMUX",
		"STY",
		"ZELLIJ",
		"HERDR_ENV",
		"HERDR_PANE_ID",
		"HERDR_TAB_ID",
		"HERDR_WORKSPACE_ID",
		"CMUX_WORKSPACE_ID",
		"CMUX_SURFACE_ID",
		"CMUX_REMOTE_TRANSPORT",
		"WMUX",
		"WMUX_SURFACE_ID",
		"ORCA_PANE_KEY",
		"ORCA_WORKTREE_ID",
	];
	function withEnv(overrides: Record<string, string>, run: () => void): void {
		const saved: Record<string, string | undefined> = {};
		for (const key of envKeys) {
			saved[key] = process.env[key];
			delete process.env[key];
		}
		Object.assign(process.env, overrides);
		try {
			run();
		} finally {
			for (const key of envKeys) {
				const value = saved[key];
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	}

	it("maps raw 0x08 to ctrl+backspace only in a genuine Windows Terminal session", () => {
		withEnv({ WT_SESSION: "1" }, () => {
			expect(isWindowsTerminal(process.env)).toBe(true);
			expect(rawBackspaceMatches("\x08", 4)).toBe(true);
			expect(rawBackspaceMatches("\x08", 0)).toBe(false);
			expect(idOf("\x08", rawBackspaceIsCtrl(process.env))).toBe("ctrl+backspace");
		});
		// Outside Windows Terminal 0x08 stays plain backspace.
		withEnv({}, () => {
			expect(isWindowsTerminal(process.env)).toBe(false);
			expect(rawBackspaceMatches("\x08", 0)).toBe(true);
			expect(rawBackspaceMatches("\x08", 4)).toBe(false);
			expect(idOf("\x08", rawBackspaceIsCtrl(process.env))).toBe("backspace");
		});
	});

	it("does not apply the heuristic when WT_SESSION is forwarded over SSH", () => {
		withEnv({ WT_SESSION: "1", SSH_CONNECTION: "1.2.3.4 5 6.7.8.9 22" }, () => {
			expect(isWindowsTerminal(process.env)).toBe(false);
			expect(idOf("\x08", rawBackspaceIsCtrl(process.env))).toBe("backspace");
		});
	});

	it("does not apply the heuristic inside a multiplexer that inherited WT_SESSION", () => {
		// tmux/screen/Zellij inherit WT_SESSION from the launching shell but emit
		// raw 0x08 for plain Backspace themselves, so the automatic heuristic
		// must stay off there (#6784 review).
		const multiplexers: Array<Record<string, string>> = [
			{ WT_SESSION: "1", TMUX: "/tmp/tmux-1000/default,1,0" },
			{ WT_SESSION: "1", STY: "1234.pts-0" },
			{ WT_SESSION: "1", ZELLIJ: "0" },
			{ WT_SESSION: "1", TERM: "tmux-256color" },
			{ WT_SESSION: "1", TERM: "screen-256color" },
		];
		for (const env of multiplexers) {
			withEnv(env, () => {
				expect(rawBackspaceMatches("\x08", 0)).toBe(true);
				expect(rawBackspaceMatches("\x08", 4)).toBe(false);
				expect(idOf("\x08", rawBackspaceIsCtrl(process.env))).toBe("backspace");
			});
		}
		// The explicit opt-in still wins inside a multiplexer.
		withEnv({ WT_SESSION: "1", TMUX: "/tmp/tmux-1000/default,1,0", PI_TUI_RAW_BACKSPACE_IS_CTRL: "1" }, () => {
			expect(rawBackspaceMatches("\x08", 4)).toBe(true);
			expect(rawBackspaceMatches("\x08", 0)).toBe(false);
			expect(idOf("\x08", rawBackspaceIsCtrl(process.env))).toBe("ctrl+backspace");
		});
	});

	it("supports an explicit opt-in when remote/container sessions lose terminal identity", () => {
		withEnv(
			{
				PI_TUI_RAW_BACKSPACE_IS_CTRL: "1",
				SSH_CONNECTION: "1.2.3.4 5 6.7.8.9 22",
			},
			() => {
				expect(isWindowsTerminal(process.env)).toBe(false);
				expect(rawBackspaceMatches("\x08", 4)).toBe(true);
				expect(rawBackspaceMatches("\x08", 0)).toBe(false);
				expect(idOf("\x08", rawBackspaceIsCtrl(process.env))).toBe("ctrl+backspace");
			},
		);
	});

	it("leaves 0x7f as plain backspace regardless of Windows Terminal or opt-in", () => {
		withEnv({ WT_SESSION: "1", PI_TUI_RAW_BACKSPACE_IS_CTRL: "1" }, () => {
			expect(rawBackspaceMatches("\x7f", 0)).toBe(true);
			expect(rawBackspaceMatches("\x7f", 4)).toBe(false);
			expect(idOf("\x7f", rawBackspaceIsCtrl(process.env))).toBe("backspace");
		});
	});
});

describe("extractPrintableText", () => {
	it("extracts keypad digits from Kitty CSI-u sequences", () => {
		expect(textOf("\x1b[57407u")).toBe("8");
		expect(textOf("\x1b[57407;129u")).toBe("8");
		expect(textOf("\x1b[57404u")).toBe("5");
	});

	it("extracts keypad operators from Kitty CSI-u sequences", () => {
		expect(textOf("\x1b[57410u")).toBe("/");
		expect(textOf("\x1b[57413u")).toBe("+");
	});

	it("does not treat modified NumLock keypad navigation keys as text", () => {
		expect(textOf("\x1b[57400;133u")).toBeUndefined();
	});

	it("does not extract DEL from modifyOtherKeys sequences as text", () => {
		expect(textOf("\x1b[27;1;127~")).toBeUndefined();
	});

	it("ignores unsupported modifiers on Kitty CSI-u text", () => {
		expect(textOf("\x1b[99;9u")).toBeUndefined();
		expect(textOf("\x1b[97;9;229u")).toBeUndefined();
	});

	it("preserves Kitty CSI-u text-field decoding for supported modifiers", () => {
		expect(textOf("\x1b[97;1;229u")).toBe("å");
	});
});
