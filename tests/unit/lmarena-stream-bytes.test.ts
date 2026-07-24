/**
 * LMArena stream must emit Uint8Array, not string — Regression (bug B).
 *
 * `createOpenAIArenaStream` enqueued raw strings into its ReadableStream. Any
 * consumer that reads the body as bytes — `Response.text()` in
 * `src/lib/api/modelTestRunner.ts` (the dashboard "Play" button) — threw
 * `TypeError [ERR_INVALID_ARG_TYPE] ... Received type string`. Every other web
 * executor (claude-web, adapta-web, chatgptWebTools) encodes via `TextEncoder`.
 * This test locks the byte contract so the regression cannot return.
 *
 * Run:
 *   node --import tsx/esm --test tests/unit/lmarena-stream-bytes.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createOpenAIArenaStream } from "../../open-sse/executors/lmarena/response.ts";

/** Fake upstream Arena reader that yields the given SSE lines as UTF-8 bytes. */
function arenaByteReader(lines: string[]): ReadableStreamDefaultReader<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(enc.encode(line));
      controller.close();
    },
  }).getReader();
}

const ARENA_LINES = ['a0:"pong"\n', 'ad:{"finishReason":"stop"}\n'];

describe("createOpenAIArenaStream byte contract (bug B)", () => {
  it("enqueues Uint8Array chunks only — never string", async () => {
    const out = createOpenAIArenaStream({ reader: arenaByteReader(ARENA_LINES), model: "lmarena-test" });
    const reader = out.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      assert.ok(value instanceof Uint8Array, "cada chunk deve ser Uint8Array, nunca string");
    }
  });

  it("Response.text() over the stream does not throw ERR_INVALID_ARG_TYPE", async () => {
    const out = createOpenAIArenaStream({ reader: arenaByteReader(ARENA_LINES), model: "lmarena-test" });
    // On the buggy code (string chunks) undici's TextDecoder throws here.
    const text = await new Response(out).text();
    assert.match(text, /pong/, "o texto do modelo deve sobreviver ao round-trip por bytes");
    assert.match(text, /\[DONE\]/, "o encerramento [DONE] deve ser emitido como bytes");
  });
});
