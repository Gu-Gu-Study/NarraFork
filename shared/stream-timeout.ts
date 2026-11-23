/**
 * Stream stale-read timeout utility.
 *
 * Wraps a ReadableStreamDefaultReader so that each `read()` call is guarded
 * by a configurable inactivity timeout. If no data arrives within the window
 * the reader is cancelled and a `StreamStaleError` is thrown, which bubbles
 * up through the async-generator chain and ultimately triggers the existing
 * retry / error-handling logic in the agent loop.
 */

/** Default timeout: 5 minutes of silence before we consider the stream dead. */
const DEFAULT_STALE_TIMEOUT_MS = 5 * 60 * 1000;

/** A tool call whose arguments stream punctuation/whitespace this long is degenerate. */
const DEFAULT_TOOL_ARG_STALE_MS = 20 * 1000;

/** Deltas made of nothing but JSON punctuation or whitespace are not progress. */
const SUBSTANTIVE_ARGUMENT_CHAR = /[^\s{}[\],"':]/u;

export class StreamStaleError extends Error {
	constructor(timeoutMs: number) {
		super(`Stream stale: no data received for ${Math.round(timeoutMs / 1000)}s`);
		this.name = "StreamStaleError";
	}
}

/**
 * A tool call's argument stream kept arriving but never progressed past JSON
 * punctuation (a model stuck repeating `} } }`). Distinct from silence: bytes keep
 * flowing, so the stale-read timeout cannot catch it.
 */
export class ToolArgumentRunawayError extends Error {
	constructor(toolName: string | undefined, staleMs: number) {
		super(
			`Tool call arguments made no progress for ${Math.round(staleMs / 1000)}s` +
				(toolName ? ` (${toolName})` : ""),
		);
		this.name = "ToolArgumentRunawayError";
	}
}

/** Per-tool-call progress clock; stored on the stream accumulator. */
export interface ToolArgumentProgress {
	argFirstAt?: number;
	argProgressAt?: number;
}

/**
 * Track one tool call's streamed arguments and reject a degenerate stream that keeps
 * producing deltas without ever adding a substantive character.
 */
export function noteToolArgumentDelta(
	progress: ToolArgumentProgress,
	delta: string,
	now: number,
	toolName?: string,
	staleMs = DEFAULT_TOOL_ARG_STALE_MS,
): void {
	progress.argFirstAt ??= now;
	if (SUBSTANTIVE_ARGUMENT_CHAR.test(delta)) progress.argProgressAt = now;
	const idleSince = progress.argProgressAt ?? progress.argFirstAt;
	if (now - idleSince >= staleMs)
		throw new ToolArgumentRunawayError(toolName, now - idleSince);
}

/** Error thrown when a streamed response exceeds a caller-defined hard byte cap. */
export class StreamSizeLimitError extends Error {
	readonly maxBytes: number;
	readonly receivedBytes: number;

	constructor(label: string, maxBytes: number, receivedBytes: number) {
		super(`${label} exceeded hard limit (${receivedBytes} > ${maxBytes} bytes)`);
		this.name = "StreamSizeLimitError";
		this.maxBytes = maxBytes;
		this.receivedBytes = receivedBytes;
	}
}

/** Incremental byte budget for streams, SSE events, text, or tool arguments. */
export class StreamByteBudget {
	private receivedBytes = 0;

	constructor(
		readonly maxBytes: number,
		readonly label: string,
	) {}

	add(bytes: number): number {
		this.receivedBytes += bytes;
		if (this.maxBytes >= 0 && this.receivedBytes > this.maxBytes) {
			throw new StreamSizeLimitError(this.label, this.maxBytes, this.receivedBytes);
		}
		return this.receivedBytes;
	}

	get total(): number {
		return this.receivedBytes;
	}
}

/**
 * Read from a stream reader with a per-read inactivity timeout.
 * Each successful read resets the timer. If the timer fires before
 * `reader.read()` resolves, the reader is cancelled and a
 * `StreamStaleError` is thrown.
 */
export async function readWithTimeout<T>(
	reader: ReadableStreamDefaultReader<T>,
	timeoutMs = DEFAULT_STALE_TIMEOUT_MS,
): Promise<ReadableStreamDefaultReadValueResult<T> | ReadableStreamDefaultReadDoneResult> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let timedOut = false;

	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			timedOut = true;
			// Reject BEFORE cancelling. `reader.cancel()` settles the pending `read()`
			// with `{ done: true }`, so cancelling first lets that resolution win the
			// race and a stalled stream is misreported as a clean end-of-stream —
			// silently truncating the turn instead of raising a retryable error.
			reject(new StreamStaleError(timeoutMs));
			reader.cancel("Stream stale timeout").catch(() => {});
		}, timeoutMs);
	});

	try {
		const result = await Promise.race([reader.read(), timeout]);
		// Defence in depth: if the cancelled `read()` still resolved first, do not
		// let a timeout masquerade as a normal stream end.
		if (timedOut) throw new StreamStaleError(timeoutMs);
		return result;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}
