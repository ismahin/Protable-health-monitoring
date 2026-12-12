export type StreamEvent = { type: string; data: unknown };
export function eventDecoder(onEvent: (event: StreamEvent) => void) {
  let buffer = "";
  return (chunk: string) => {
    buffer = (buffer + chunk).replace(/\r\n/g, "\n");
    if (buffer.length > 131072) throw new Error("Live update is too large.");
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let type = "message";
      const data: string[] = [];
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) type = line.slice(6).trim();
        if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (data.length) onEvent({ type, data: JSON.parse(data.join("\n")) });
    }
  };
}
const forbidden = new Set(["__proto__", "constructor", "prototype"]);
function setPath(value: unknown, path: string[], next: unknown): unknown {
  if (!path.length) return next;
  const [key, ...rest] = path;
  if (path.some((p) => forbidden.has(p)))
    throw new Error("Invalid update path.");
  const copy: Record<string, unknown> =
    value && typeof value === "object" && !Array.isArray(value)
      ? { ...value }
      : {};
  if (!rest.length && next === null) delete copy[key];
  else copy[key] = setPath(copy[key], rest, next);
  return copy;
}
export function applyUpdate(
  current: unknown,
  type: string,
  payload: unknown,
): unknown {
  if (type === "keep-alive") return current;
  if (type === "cancel" || type === "auth_revoked")
    throw new Error("Firebase live access denied. Check database permissions.");
  if (type !== "put" && type !== "patch") return current;
  if (
    !payload ||
    typeof payload !== "object" ||
    !("path" in payload) ||
    typeof payload.path !== "string" ||
    !("data" in payload)
  )
    throw new Error("Invalid live update.");
  const path = payload.path.split("/").filter(Boolean);
  if (type === "put") return setPath(current, path, payload.data);
  if (
    !payload.data ||
    typeof payload.data !== "object" ||
    Array.isArray(payload.data)
  )
    throw new Error("Invalid live patch.");
  let next = current;
  for (const [key, value] of Object.entries(payload.data))
    next = setPath(next, [...path, ...key.split("/").filter(Boolean)], value);
  return next;
}
