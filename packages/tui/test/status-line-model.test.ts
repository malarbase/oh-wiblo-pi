import { describe, expect, it } from "bun:test";
import type { StatusFacts } from "@oh-my-pi/pi-coding-agent/ui/status/facts";
import { effectiveStatusSettings, segmentView } from "@oh-my-pi/pi-coding-agent/ui/status/segments";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";

const settings = effectiveStatusSettings({ preset: "custom", sessionAccent: false });

function createFacts(overrides: Partial<StatusFacts> = {}): StatusFacts {
	return {
		model: { id: "test-model", name: "Test Model", thinking: true },
		thinkingLevel: "high",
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
		now: 0,
		subagents: 0,
		jobs: 0,
		activeMs: 0,
		hooks: [],
		...overrides,
	};
}

function modelView(facts: StatusFacts) {
	const view = segmentView("model", facts, settings);
	if (!view) throw new Error("expected a visible model segment");
	return view;
}

describe("status line stream segment", () => {
	it("renders the live viewer badge only while attached", () => {
		const attached = segmentView("stream", createFacts({ stream: { viewers: 7 } }), settings);
		expect(attached?.spans).toEqual([{ t: "LIVE 7", s: "thinkingHigh" }]);
		expect(attached?.icon).toBe("live");
		expect(attached?.look.pieces).toEqual([{ t: "● LIVE 7", s: "thinkingHigh" }]);
		expect(segmentView("stream", createFacts(), settings)).toBeNull();
	});
});

describe("status line model segment advisor badge", () => {
	const glyph = currentTheme().symbols.symbol("icon.advisor");
	const closedGlyph = currentTheme().symbols.symbol("icon.advisorClosed");

	it("appends a success-colored advisor symbol when all advisors run", () => {
		const view = modelView(createFacts({ advisor: { status: "running", yielded: false } }));
		expect(view.spans.some(part => part.t === "Test Model")).toBe(true);
		expect(view.spans).toContainEqual({ t: ` ${glyph}`, s: "success" });
	});

	it("colors the badge by the worst roster status", () => {
		const worst = (status: "quota_exhausted" | "error") =>
			modelView(createFacts({ advisor: { status, yielded: false } })).spans;
		expect(worst("quota_exhausted")).toContainEqual({ t: ` ${glyph}`, s: "warning" });
		expect(worst("error")).toContainEqual({ t: ` ${glyph}`, s: "error" });
	});

	it("closes the eye once every advisor has yielded its review", () => {
		const view = modelView(createFacts({ advisor: { status: "running", yielded: true } }));
		expect(view.spans).toContainEqual({ t: ` ${closedGlyph}`, s: "success" });
		if (closedGlyph !== glyph) expect(view.spans.some(part => part.t.includes(glyph))).toBe(false);
	});

	it("keeps the eye open while any advisor may still comment", () => {
		const view = modelView(createFacts({ advisor: { status: "running", yielded: false } }));
		expect(view.spans).toContainEqual({ t: ` ${glyph}`, s: "success" });
		if (closedGlyph !== glyph) expect(view.spans.some(part => part.t.includes(closedGlyph))).toBe(false);
	});

	it("omits the badge when the advisor is inactive", () => {
		const view = modelView(createFacts());
		expect(view.spans.some(part => part.t === "Test Model")).toBe(true);
		expect(view.spans.some(part => part.t.includes(glyph))).toBe(false);
	});
});

describe("status line model segment compact thinking level", () => {
	const pieces = (compactThinkingLevel: boolean) => {
		const compactSettings = effectiveStatusSettings({ preset: "custom", sessionAccent: false, compactThinkingLevel });
		const view = segmentView("model", createFacts(), compactSettings);
		if (!view) throw new Error("expected a visible model segment");
		return view.look.pieces;
	};

	it("trails the level as a ` · <level>` suffix when compact mode is off", () => {
		const view = modelView(createFacts());
		expect(view.spans.map(part => part.t).join("")).toBe("Test Model · high");
		expect(pieces(false).some(piece => "icon" in piece && piece.icon === "sep.dot")).toBe(true);
	});

	it("swaps the model icon for the level glyph and drops the suffix when compact", () => {
		const compact = pieces(true);
		expect(compact[0]).toMatchObject({ icon: "thinking.high", lead: true });
		expect(compact.some(piece => "icon" in piece && piece.icon === "sep.dot")).toBe(false);
	});
});
