import { describe, expect, test } from "bun:test";
import {
	noteToolArgumentDelta,
	type ToolArgumentProgress,
	ToolArgumentRunawayError,
} from "@shared/stream-timeout";
import { isRetryableError } from "../error-handling";

describe("tool argument progress guard", () => {
	test("punctuation-only deltas trip the 20s stale window", () => {
		const progress: ToolArgumentProgress = {};
		noteToolArgumentDelta(progress, '{"', 0, "Skill");
		expect(() => noteToolArgumentDelta(progress, " }", 10_000, "Skill")).not.toThrow();
		expect(() => noteToolArgumentDelta(progress, " }", 19_999, "Skill")).not.toThrow();
		expect(() => noteToolArgumentDelta(progress, " }", 20_000, "Skill")).toThrow(
			ToolArgumentRunawayError,
		);
	});

	test("a substantive delta resets the window", () => {
		const progress: ToolArgumentProgress = {};
		noteToolArgumentDelta(progress, '{"file_path":"a', 0);
		expect(() => noteToolArgumentDelta(progress, " }", 15_000)).not.toThrow();
		noteToolArgumentDelta(progress, "bc", 15_001);
		expect(() => noteToolArgumentDelta(progress, " }", 30_000)).not.toThrow();
		expect(() => noteToolArgumentDelta(progress, " }", 35_002)).toThrow(
			ToolArgumentRunawayError,
		);
	});

	test("the error names the tool and is retried like a stalled stream", () => {
		const progress: ToolArgumentProgress = {};
		noteToolArgumentDelta(progress, "{", 0, "GenUI");
		let error: unknown;
		try {
			noteToolArgumentDelta(progress, "}", 21_000, "GenUI");
		} catch (err) {
			error = err;
		}
		expect(error).toBeInstanceOf(ToolArgumentRunawayError);
		expect((error as Error).message).toContain("GenUI");
		expect(isRetryableError(error)).toBe(true);
	});
});
