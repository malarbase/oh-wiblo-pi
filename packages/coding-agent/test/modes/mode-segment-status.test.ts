import { describe, expect, test } from "bun:test";
import type { StatusFacts } from "../../src/ui/status/facts";
import { effectiveStatusSettings, segmentView } from "../../src/ui/status/segments";

/**
 * The rebuilt status model has no facts for the legacy Ask/Debug mode badges:
 * those modes live in the mode controller, not in `StatusFacts`, so their
 * segment assertions cannot be expressed against the upstream segment view.
 */
describe("modeSegment rendering", () => {
	const settings = effectiveStatusSettings({ preset: "custom" });
	const facts = (patch: Partial<StatusFacts> = {}): StatusFacts => ({
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, premiumRequests: 0, cost: 0 },
		usingSubscription: false,
		context: { tokens: 0, window: 0, percent: null },
		autoCompact: false,
		cwd: "/repo",
		now: 0,
		subagents: 0,
		jobs: 0,
		activeMs: 0,
		hooks: [],
		...patch,
	});

	test("renders Plan mode when enabled", () => {
		const view = segmentView("mode", facts({ plan: true }), settings);
		expect(view?.spans.map(part => part.t).join("")).toBe("Plan");
		expect(view?.icon).toBe("plan");
	});

	test("hides mode segment when no active mode", () => {
		expect(segmentView("mode", facts(), settings)).toBeNull();
	});
});
