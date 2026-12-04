import { afterAll, expect, mock, test } from "bun:test";
import type { ToolContext, ToolResult } from "../../types";

const calls: Array<Record<string, unknown>> = [];
const realWatchService = { ...(await import("@server/services/watch-service")) };
mock.module("@server/services/watch-service", () => ({
	...realWatchService,
	watchTask: async (input: Record<string, unknown>): Promise<ToolResult> => {
		calls.push({ ...input });
		return { output: "observing" };
	},
}));
const { watchTool } = await import("../watch");

afterAll(() => {
	mock.module("@server/services/watch-service", () => realWatchService);
	mock.restore();
});

const ctx = {
	narratorId: "parent-narrator",
	signal: new AbortController().signal,
} as unknown as ToolContext;

test("bash watches ignore start_at instead of rejecting the call", async () => {
	const result = await watchTool.execute(
		{ type: "bash", id: "bash_1", pattern: '"failed":', start_at: "now", timeout: 600_000 },
		ctx,
	);
	expect(result.isError).toBeFalsy();
	expect(calls.at(-1)).toMatchObject({ type: "bash", id: "bash_1", pattern: '"failed":' });
	expect(calls.at(-1)).not.toHaveProperty("start_at");
});

test("agent watches ignore a pattern instead of rejecting the call", async () => {
	const result = await watchTool.execute({ type: "agent", id: "worker", pattern: "done" }, ctx);
	expect(result.isError).toBeFalsy();
	expect(calls.at(-1)).toMatchObject({ type: "agent", id: "worker" });
	expect(calls.at(-1)).not.toHaveProperty("pattern");
});

test("bash watches drop empty patterns and invalid start_at before validation", async () => {
	const result = await watchTool.execute(
		{ type: "bash", id: "bash_1", pattern: "", start_at: "invalid" },
		ctx,
	);
	expect(result.isError).toBeFalsy();
	expect(calls.at(-1)).toMatchObject({ type: "bash", id: "bash_1" });
	expect(calls.at(-1)).not.toHaveProperty("pattern");
	expect(calls.at(-1)).not.toHaveProperty("start_at");
});

test("agent watches drop an empty pattern before validation", async () => {
	const result = await watchTool.execute({ type: "agent", id: "worker", pattern: "" }, ctx);
	expect(result.isError).toBeFalsy();
	expect(calls.at(-1)).not.toHaveProperty("pattern");
});

test("terminal watches omit only an exact empty pattern", () => {
	expect(
		watchTool.parameters.parse({ type: "terminal", id: "term_1", pattern: "" }),
	).not.toHaveProperty("pattern");
	expect(watchTool.parameters.parse({ type: "terminal", id: "term_1", pattern: " " })).toMatchObject({
		pattern: " ",
	});
});

test("empty target ids still fail validation", () => {
	expect(watchTool.parameters.safeParse({ type: "bash", id: "", pattern: "" }).success).toBe(false);
});
