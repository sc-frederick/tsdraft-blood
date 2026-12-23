// Only the command knows where the installed references and report live.
// Keep the engine usable without a filesystem or imports of the CLI.
import { isString } from "../src/guards.ts";
import { requestBytes } from "./response.mjs";

const limit = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const declined = Symbol("docs fallback");

function bytes(value) {
  if (isString(value) && value.length <= limit) return encoder.encode(value);

  if (value instanceof Uint8Array && value.byteLength <= limit) return value;
}

function answer(call, input) {
  const reply = requestBytes(
    call,
    "tsdraft_cli_docs",
    input,
    Math.min(input.length + 1024, 65536),
    limit,
  );

  if (reply?.length === 1 && reply[0] === 0) return;

  if (!reply || reply.length < 5 || reply[0] !== 1) return declined;
  const size = new DataView(reply.buffer, reply.byteOffset, reply.length).getUint32(1, true);

  if (size !== reply.length - 5) return declined;

  return decoder.decode(reply.subarray(5));
}

export function cliDocsAPI(call) {
  function docs(topic, readText, fallback) {
    if (topic !== undefined && (!isString(topic) || topic.length > limit)) return fallback(topic);

    // Read only what this query needs. A topic never becomes a file name.
    const key = topic?.toLowerCase();
    const books = key !== "command" && key !== "text-sizes";

    const parts = [
      bytes(topic ?? ""),
      bytes(books ? readText("guide") : ""),
      bytes(books && key !== "guide" ? readText("builder") : ""),
      bytes(key === "command" ? readText("command") : ""),
    ];

    let size = 13;

    for (const part of parts) {
      if (!part || (size += part.length) > limit) return fallback(topic);
    }

    const input = new Uint8Array(size);
    const header = new DataView(input.buffer);
    input[0] = topic === undefined ? 0 : 1;
    let offset = 13;

    for (const [i, part] of parts.entries()) {
      if (i < 3) header.setUint32(1 + i * 4, part.length, true);
      input.set(part, offset);
      offset += part.length;
    }

    const result = answer(call, input);

    return result === declined ? fallback(topic) : result;
  }

  function sizesFromReport(file, readReport, fallback) {
    let report;

    try {
      report = readReport(file);
    } catch {
      return;
    }

    if (report === undefined) return;
    const data = bytes(report);

    if (!data || data.length >= limit) return fallback(file);
    const input = new Uint8Array(data.length + 1);
    input[0] = 2;
    input.set(data, 1);
    const result = answer(call, input);

    return result === declined ? fallback(file) : result;
  }

  return { docs, sizesFromReport };
}
