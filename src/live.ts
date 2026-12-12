import { fetch as streamFetch } from "expo/fetch";
import type { Config } from "./types";
import { readDatabase } from "./data";
import { applyUpdate, eventDecoder } from "./stream";
function retryDelay(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, 1000);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
}
/** One read-only connection: Firebase pushes latest readings as they change. */
export async function watchLatest(
  config: Config,
  onValue: (value: unknown) => void,
  onError: (error: Error) => void,
  signal: AbortSignal,
) {
  const url = `${config.databaseUrl.replace(/\/$/, "")}/devices/${config.deviceId}/latest.json`;
  while (!signal.aborted) {
    const attempt = new AbortController();
    const stop = () => attempt.abort();
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    let lastByte = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastByte > 45000) stop();
    }, 10000);
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await streamFetch(url, {
        headers: { Accept: "text/event-stream" },
        signal: attempt.signal,
      });
      if (!response.ok || !response.body)
        throw new Error(
          response.status === 401 || response.status === 403
            ? "Firebase live access denied. Check database permissions."
            : "Live connection interrupted. Reconnecting.",
        );
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let state: unknown = null;
      const feed = eventDecoder((event) => {
        if (signal.aborted) return;
        state = applyUpdate(state, event.type, event.data);
        if (event.type === "put" || event.type === "patch") onValue(state);
      });
      while (!attempt.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) throw new Error("Live connection interrupted. Reconnecting.");
        lastByte = Date.now();
        feed(decoder.decode(value, { stream: true }));
      }
    } catch (e) {
      if (signal.aborted) return;
      onError(
        e instanceof Error
          ? e
          : new Error("Live connection unavailable. Retrying."),
      );
      if (signal.aborted) return;
      // Keep a current reading when streaming temporarily fails; no writes or permission bypass.
      try {
        onValue(await readDatabase(config, "latest", {}, signal));
      } catch {}
    } finally {
      clearInterval(watchdog);
      signal.removeEventListener("abort", stop);
      attempt.abort();
      if (reader) await reader.cancel().catch(() => {});
    }
    if (!signal.aborted) await retryDelay(signal);
  }
}
