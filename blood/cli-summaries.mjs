// The worker checks the identity of the library used to make the drawing.
// Accessors, attached fonts and non-JSON input stay with that library.
import { drawingBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const limit = 64 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

export function cliSummariesAPI(call) {
  function drawingSummaries(library, drawn, fallback) {
    const input = drawingBytes(drawn, { omitUndefined: true });

    if (input) {
      const capacity = Math.min(limit, Math.max(65536, 2 * input.length));
      const output = requestBytes(call, "tsdraft_cli_summaries", input, capacity, limit);

      if (output) return JSON.parse(decoder.decode(output));
    }

    return fallback(library, drawn);
  }

  return { drawingSummaries };
}
