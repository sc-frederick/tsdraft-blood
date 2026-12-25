// The packaged worker dispatches here only for its exact installed module.
// Use the same snapshot, reference graph and file encodings as readPicture.
import { isBoolean } from "../src/guards.ts";
import { isProxy } from "./dwg-snapshot.mjs";
import { presentation, readSource } from "./imported.mjs";
import { outputBytes } from "./export-model.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function unpack(bytes, read) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;

  function length() {
    const n = view.getUint32(offset, true);
    offset += 4;

    return n;
  }

  function string() {
    const n = length();

    if (n > bytes.length - offset) throw new RangeError("Incomplete read picture set");
    const text = decoder.decode(bytes.subarray(offset, offset + n));
    offset += n;

    return text;
  }

  const listing = JSON.parse(string());
  const count = length();
  const model = string();
  const layouts = [];
  const seen = new Set();

  // A partial response must never replace just some of the live calls.
  const counts = listing?.counts;

  if (
    !counts ||
    counts.layouts !== read.layouts.length ||
    counts.layers !== read.layers.length ||
    counts.entities !== (read.model.entities?.length ?? 0) ||
    counts.xrefs !== read.xrefs.length ||
    counts.blocks !== read.blocks.length ||
    counts.errors !== 0 ||
    counts.warnings !== 0 ||
    !Array.isArray(listing.layers) ||
    !Array.isArray(listing.layouts) ||
    !model.startsWith("<svg") ||
    count > read.layouts.length
  )
    return;

  for (const sheet of read.layouts) {
    if (sheet.entities === undefined || seen.has(sheet.name)) continue;
    seen.add(sheet.name);
    const name = string();
    const svg = string();

    if (name !== sheet.name || !svg.startsWith("<svg")) return;
    layouts.push({ name, svg });
  }

  if (count !== layouts.length || offset !== bytes.length) return;

  // In the order of readSummary, which is the order they print in.
  const { layers, entities, blocks, xrefs, ...others } = counts;
  listing.counts = { layers, entities, blocks, xrefs, ...others };

  return { listing, model, layouts };
}

export function cliReadSetAPI(call) {
  function prepare(library, read, options) {
    if (
      !isProxy ||
      isProxy(options) ||
      Object.values(Object.getOwnPropertyDescriptors(options)).some(
        (d) => !Object.hasOwn(d, "value"),
      )
    )
      return;
    const source = readSource(read, library);

    if (!source) return;
    const request = presentation(options, "svg-read", read, library);

    if (!request) return;
    const [refs, config, files, flags] = request;

    if (
      Object.keys(config).some((key) => key !== "format" && key !== "file" && key !== "drawNoPlot")
    )
      return;

    if (config.drawNoPlot !== undefined && !isBoolean(config.drawNoPlot)) return;

    // Reserve room for repeated geometry, with a cap on speculation. The
    // output protocol retries once with the exact byte count if necessary.
    const sheets = Math.min(32, read.layouts.length + 1);

    const expanded = Math.min(
      32 * 1024 * 1024,
      12 * source.length + 3 * sheets * (refs?.length ?? 0),
    );

    const data = outputBytes(
      (_, ...args) => call("tsdraft_cli_read_set", ...args),
      source,
      refs,
      config,
      files,
      flags,
      expanded,
    );

    if (data) return unpack(data, read);
  }

  function readSet(library, read, options, fontsOf, width, reference) {
    let prepared;

    try {
      prepared = prepare(library, read, options);
    } catch {
      // The live reader owns malformed input, detached media and getters.
    }

    // The worker runs callbacks once, outside the retry and fallback paths.
    return reference(library, read, options, fontsOf, width, prepared);
  }

  /** Every layout of a read is drawn at the first one asked for. `reference` draws what Blood refuses. */
  function layoutPictures(library, read, options, reference) {
    const alone = reference(library, read, options);
    let drawn;

    return (layout) => {
      if (!drawn) {
        let prepared;

        try {
          prepared = prepare(library, read, options);
        } catch {
          // As in readSet.
        }

        drawn = new Map(prepared?.layouts.map(({ name, svg }) => [name, svg]));
      }

      return drawn.get(layout) ?? alone(layout);
    };
  }

  return { readSet, layoutPictures };
}
