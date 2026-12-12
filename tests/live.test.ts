import { afterEach, describe, it, expect, vi } from "vitest";
vi.mock("expo/fetch", () => ({
  fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
}));
import { watchLatest } from "../src/live";
import { DEFAULT_CONFIG } from "../src/types";
afterEach(() => vi.unstubAllGlobals());
describe("live connection lifecycle", () => {
  it("delivers a streamed value and cancels without later callbacks or polling", async () => {
    const abort = new AbortController();
    let cancelled = false;
    const values: unknown[] = [];
    const errors = vi.fn();
    const wire =
      'event: put\ndata: {"path":"/","data":{"reading":72}}\n\nevent: patch\ndata: {"path":"/","data":{"reading":99}}\n\n';
    const mock = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(wire));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    vi.stubGlobal("fetch", mock);
    await watchLatest(
      DEFAULT_CONFIG,
      (value) => {
        values.push(value);
        abort.abort();
      },
      errors,
      abort.signal,
    );
    expect(values).toEqual([{ reading: 72 }]);
    expect(errors).not.toHaveBeenCalled();
    expect(cancelled).toBe(true);
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("uses a REST reading if the stream ends and stops cleanly on abort", async () => {
    const abort = new AbortController();
    const values: unknown[] = [];
    const errors = vi.fn();
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(c) {
              c.close();
            },
          }),
        ),
      )
      .mockResolvedValueOnce(Response.json({ reading: 75 }));
    vi.stubGlobal("fetch", mock);
    await watchLatest(
      DEFAULT_CONFIG,
      (value) => {
        values.push(value);
        abort.abort();
      },
      errors,
      abort.signal,
    );
    expect(values).toEqual([{ reading: 75 }]);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it("does not start a fallback request after cancellation", async () => {
    const abort = new AbortController();
    const mock = vi.fn(async () => new Response("", { status: 403 }));
    vi.stubGlobal("fetch", mock);
    await watchLatest(
      DEFAULT_CONFIG,
      () => {},
      () => abort.abort(),
      abort.signal,
    );
    expect(mock).toHaveBeenCalledTimes(1);
  });
});
