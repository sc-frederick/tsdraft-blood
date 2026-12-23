import { isObjectOrArray, isPlainRecord, isString } from "../src/guards.ts";
import { BUILT_IN_SPECIFIER } from "../src/standard/default.ts";
import { SECTIONS } from "../src/standard/document.ts";
import { MADE } from "../src/standard/made.ts";
import { DOCUMENT } from "../src/standard/shape.ts";
import { PLAIN_TITLE_BLOCK_SPECIFIER } from "../src/standard/title-block.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { BUILT_IN_STANDARD, defineStandard } from "../src/standard/define.ts";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 32 * 1024 * 1024;

function freeze(value) {
  if (!isObjectOrArray(value) || Object.isFrozen(value)) return;

  for (const item of Object.values(value)) freeze(item);
  Object.freeze(value);
}

// Resolution, spelling, ordering and the hash all come from Blood. Preserve
// the identity of untouched entries when the parent came from this library.
// Replacements always get their own object, even when their values match.
function restore(standard, document, files) {
  const key = document.extends;
  const parent = key === BUILT_IN_SPECIFIER ? BUILT_IN_STANDARD : isString(key) ? files[key] : key;

  const inherited = MADE.has(parent);

  for (const section of SECTIONS) {
    if (!inherited && section !== "titleBlocks") continue;
    const entries = standard[section];
    const fold = DOCUMENT.fields[section].node.fold.key;

    const own = new Map(
      Object.entries(document[section] ?? {}).map(([name, item]) => [fold(name), item]),
    );

    for (const [name, entry] of Object.entries(entries)) {
      const replacement = own.get(fold(name));

      if (!replacement && inherited && Object.hasOwn(parent[section], name)) {
        entries[name] = parent[section][name];
      } else if (section === "titleBlocks" && replacement) {
        for (const field of ["block", "preview"]) {
          if (replacement[field] === PLAIN_TITLE_BLOCK_SPECIFIER)
            entry[field] = BUILT_IN_STANDARD.titleBlocks.plain.block;
        }
      }
    }
  }

  freeze(standard);
  MADE.add(standard);

  return standard;
}

export function standardAPI(call) {
  function native(source, library, mode = 0) {
    if (source.length > limit / 2 || library.length > limit) return;
    const input = new Uint8Array(8 + source.length + library.length);
    const view = new DataView(input.buffer);
    view.setUint32(0, mode, true);
    view.setUint32(4, source.length, true);
    input.set(source, 8);
    input.set(library, 8 + source.length);

    const data = requestBytes(
      call,
      "tsdraft_standard",
      input,
      Math.min(limit, input.length * 2 + 8192),
      limit,
    );

    if (data) return decoder.decode(data);
  }

  return {
    defineStandard(document, options) {
      if (options !== undefined && (isProxy?.(options) || !isPlainRecord(options)))
        return defineStandard(document, options);
      const files = options?.files ?? {};
      const source = plainBytes(document, limit / 2);
      const library = source && plainBytes(files, limit);

      if (source && library) {
        const output = native(source, library, 2);

        if (output) return restore(JSON.parse(output), document, files);
      }

      return defineStandard(document, options);
    },

    standardJSON(document, { files = "{}" } = {}) {
      if (!isString(document) || !isString(files))
        throw new TypeError("Expected JSON text for the standard and its files");

      if (
        document.length <= limit / 2 &&
        document.isWellFormed() &&
        files.length > 0 &&
        files.length <= limit &&
        files.isWellFormed()
      ) {
        const output = native(encoder.encode(document), encoder.encode(files));

        if (output) return output;
      }

      return JSON.stringify(
        defineStandard(JSON.parse(document), {
          files: JSON.parse(files),
        }),
      );
    },
  };
}
