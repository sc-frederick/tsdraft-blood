// Receives only the JSON-ready maps supplied by the caller. Tracking and
// loading files, if any, belong to the worker. Never resolve a drawing path.
import { readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });

export function cliMediaAPI(call) {
  function cliMedia(drawing, refs = {}, assets = {}, file = "") {
    const input = readBytes({ drawing, refs, assets, file }, true);

    if (!input) return;
    const output = requestBytes(call, "tsdraft_cli_media", input, 65536, 32 * 1024 * 1024);

    if (output) return JSON.parse(decoder.decode(output));
  }

  return { cliMedia };
}
