import { describe, expect, it, vi } from "bun:test";
import { tuiSlash } from "../helpers/codingagen-29";

describe("/debug slash command", () => {
	it("toggles debug mode bare, keeps the selector reachable as a subcommand", async () => {
		const h = tuiSlash({ handleDebugModeCommand: vi.fn(), showDebugSelector: vi.fn() });

		expect(await h.run("/debug")).toBe(true);
		expect(h.handleDebugModeCommand).toHaveBeenCalledTimes(1);
		expect(h.showDebugSelector).not.toHaveBeenCalled();
		expect(h.composer.clearDraft).toHaveBeenCalledWith({ recall: false });

		expect(await h.run("/debug tools")).toBe(true);
		expect(h.showDebugSelector).toHaveBeenCalledTimes(1);
		expect(h.handleDebugModeCommand).toHaveBeenCalledTimes(1);
		expect(h.composer.clearDraft).toHaveBeenLastCalledWith({ recall: false });
	});

	it("rejects unknown arguments with a usage hint", async () => {
		const h = tuiSlash({ handleDebugModeCommand: vi.fn(), showDebugSelector: vi.fn() });

		expect(await h.run("/debug bogus")).toBe(true);
		expect(h.handleDebugModeCommand).not.toHaveBeenCalled();
		expect(h.showDebugSelector).not.toHaveBeenCalled();
		expect(h.showWarning).toHaveBeenCalledWith("Usage: /debug [tools]");
		expect(h.composer.clearDraft).toHaveBeenCalledWith({ recall: false });
	});
});
