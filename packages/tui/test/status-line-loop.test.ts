import { describe, expect, it } from "bun:test";
import type { StatusFacts } from "@oh-my-pi/pi-coding-agent/ui/status/facts";
import { effectiveStatusSettings, segmentView } from "@oh-my-pi/pi-coding-agent/ui/status/segments";

const NOW = Date.parse("2026-07-17T12:00:00Z");
const settings = effectiveStatusSettings({ preset: "custom", sessionAccent: false });

function createFacts(loop: StatusFacts["loop"]): StatusFacts {
	return {
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			premiumRequests: 0,
			cost: 0,
		},
		usingSubscription: false,
		context: { tokens: 0, window: 0, percent: null },
		autoCompact: false,
		cwd: "/repo",
		now: NOW,
		subagents: 0,
		jobs: 0,
		activeMs: 0,
		hooks: [],
		loop,
	};
}

function modeView(loop: StatusFacts["loop"]) {
	const view = segmentView("mode", createFacts(loop), settings);
	if (!view) throw new Error("expected a visible mode segment");
	return view;
}

function label(loop: StatusFacts["loop"]): string {
	return modeView(loop)
		.spans.map(part => part.t)
		.join("");
}

describe("status line loop mode segment", () => {
	it("warns that the next prompt becomes the repeated loop body", () => {
		expect(label({ state: "waiting", limit: { kind: "iterations", initial: 10, remaining: 10 } })).toBe(
			"Loop: next prompt repeats 10/10",
		);
		expect(modeView({ state: "waiting" }).icon).toBe("loop");
	});

	it("shows the live remaining duration while a loop is running", () => {
		expect(
			label({ state: "running", limit: { kind: "duration", durationMs: 90_000, deadlineMs: NOW + 90_000 } }),
		).toBe("Loop running 1m30s left");
	});

	it("distinguishes a paused loop from an active loop", () => {
		const paused = modeView({ state: "paused" });
		expect(paused.spans.map(part => part.t).join("")).toBe("Loop paused");
		expect(paused.icon).toBe("pause");
		expect(paused.tone).toBe("warning");
		expect(label({ state: "running" })).toBe("Loop running");
		expect(modeView({ state: "running" }).icon).toBe("loop");
	});

	it("shows the gating condition alongside the remaining iterations", () => {
		expect(
			label({
				state: "running",
				limit: { kind: "iterations", initial: 3, remaining: 3 },
				condition: { command: "bun test", until: true },
			}),
		).toBe("Loop running 3/3 until: bun test");
	});

	// The command is arbitrary user input; an unbounded one would push every
	// other segment off the status line.
	it("bounds a long condition command", () => {
		const text = label({ state: "running", condition: { command: `bun test ${"x".repeat(200)}`, until: false } });
		expect(text.startsWith("Loop running while: bun test x")).toBe(true);
		expect(text.length).toBeLessThan(60);
	});
});
