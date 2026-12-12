import { describe, it, expect } from "vitest";
import { eventDecoder, applyUpdate } from "../src/stream";
describe("Firebase live updates", () => {
  it("handles arbitrary network chunks and CRLF boundaries", () => {
    const events: unknown[] = [];
    const feed = eventDecoder((event) => events.push(event));
    feed("event: pu");
    feed("t\r");
    feed('\ndata: {"path":"/","data":{"pulseOx":{"heartRateBpm":72}}}\r\n\r');
    feed("\n");
    expect(events).toEqual([
      {
        type: "put",
        data: { path: "/", data: { pulseOx: { heartRateBpm: 72 } } },
      },
    ]);
  });
  it("processes multiple events and ignores keep-alive comments", () => {
    const events: { type: string; data: unknown }[] = [];
    const feed = eventDecoder((event) => events.push(event));
    feed(
      ': ping\n\nevent: keep-alive\ndata: null\n\nevent: patch\ndata: {"path":"/","data":{"a":1}}\n\n',
    );
    expect(events).toHaveLength(2);
    expect(events[1].type).toBe("patch");
  });
  it("applies full snapshots, nested replacements, slash-key patches and deletion", () => {
    const initial = applyUpdate(null, "put", {
      path: "/",
      data: {
        pulseOx: { heartRateBpm: 72, spo2Percent: 98 },
        temperature: { celsius: 37 },
      },
    });
    const next = applyUpdate(initial, "patch", {
      path: "/",
      data: { "pulseOx/heartRateBpm": 75, temperature: null },
    });
    expect(next).toEqual({ pulseOx: { heartRateBpm: 75, spo2Percent: 98 } });
    expect(initial).toEqual({
      pulseOx: { heartRateBpm: 72, spo2Percent: 98 },
      temperature: { celsius: 37 },
    });
    expect(
      applyUpdate(next, "put", {
        path: "/pulseOx",
        data: { heartRateBpm: 80 },
      }),
    ).toEqual({ pulseOx: { heartRateBpm: 80 } });
  });
  it("does not turn heartbeats into fresh sensor records", () => {
    const current = { measuredAtEpochMs: 123 };
    expect(applyUpdate(current, "keep-alive", null)).toBe(current);
  });
  it("surfaces revoked access rather than bypassing it", () => {
    expect(() => applyUpdate({}, "cancel", null)).toThrow("denied");
    expect(() => applyUpdate({}, "auth_revoked", "expired")).toThrow("denied");
  });
  it("rejects malformed updates and prototype pollution", () => {
    expect(() =>
      applyUpdate({}, "patch", {
        path: "/",
        data: { "__proto__/polluted": true },
      }),
    ).toThrow("Invalid update path");
    expect(() => applyUpdate({}, "put", { data: {} })).toThrow(
      "Invalid live update",
    );
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("bounds partial frames so interrupted streams cannot grow memory indefinitely", () => {
    const feed = eventDecoder(() => {});
    expect(() => feed("a".repeat(131073))).toThrow("too large");
  });
});
