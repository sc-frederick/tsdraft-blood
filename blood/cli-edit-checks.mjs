// The worker guards library identity before entering these adapters.
// The Blood checks compare the documents. Sets, tuple identities and
// targets attached to live preview leaders stay at this boundary.
import { isPlainRecord, isString } from "../src/guards.ts";
import { READ_FORMAT } from "../src/read/model.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { inspectionSettings, readSource } from "./imported.mjs";
import { originalFaces } from "./paragraph-faces.mjs";
import { requestBytes } from "./response.mjs";

const empty = new TextEncoder().encode("{}");
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 << 20;

function plain(value) {
  return !isProxy?.(value) && isPlainRecord(value);
}

// The worker compares Object.entries of each entity. An own undefined
// field survives there as [key, null], even though JSON drops it from
// an object. Check only after the snapshot has excluded accessors.
function comparable(read, library) {
  const stats = {};
  const bytes = readBytes(read, true, stats);

  if (!bytes || (library && read?.format !== READ_FORMAT)) return;

  if (!stats.omitted) return bytes;

  if (library && library.checkDrawingRead(read).length) return;

  function complete(space) {
    return (
      space?.entities === undefined ||
      (Array.isArray(space.entities) &&
        space.entities.every((e) => e && !Object.values(e).includes(undefined)))
    );
  }

  if (
    complete(read.model) &&
    [read.blocks, read.layouts].every(
      (list) => list === undefined || (Array.isArray(list) && list.every(complete)),
    )
  )
    return bytes;
}

function selection(handles) {
  if (
    isProxy?.(handles) ||
    !(handles instanceof Set) ||
    Object.getPrototypeOf(handles) !== Set.prototype ||
    Reflect.ownKeys(handles).length ||
    handles.size > 100000
  )
    return;
  const names = [...Set.prototype.values.call(handles)];

  if (names.every(isString)) return names;
}

function fields(library, read, options, dimensions, extra) {
  if (!plain(options)) return;
  const { drawNoPlot, xrefs, pageSizes } = options;

  try {
    return inspectionSettings(
      { drawNoPlot, xrefs, pageSizes, ...extra },
      read,
      library,
      dimensions,
    );
  } catch {
    // Shared, recursive or non-data attachments need the live worker.
  }
}

function previewFields(library, read, edit, shown, options) {
  if (!plain(edit) || !plain(options)) return;
  const added = selection(shown.added);
  const moved = selection(shown.moved);

  if (!added || !moved) return;

  const data = fields(library, shown.edited, options, false, { checkLeaderTips: true });

  if (!data) return;

  // Dimension checks can consult attachments the text walk never sees.
  if (options.xrefs && !fields(library, shown.edited, options, true, {})) return;
  const before = fields(library, read, {}, false, { checkLeaderTips: true });

  if (!before) return;

  const {
    xrefs,
    pageSizes,
    drawNoPlot,
    _previewTargets: afterTargets,
  } = JSON.parse(decoder.decode(data));

  const { _previewTargets: beforeTargets } = JSON.parse(decoder.decode(before));

  return readBytes(
    {
      edit: { ratio: edit.ratio, units: edit.units },
      added,
      moved,
      xrefs,
      pageSizes,
      drawNoPlot,
      beforeTargets,
      afterTargets,
    },
    true,
  );
}

export function cliEditChecksAPI(call) {
  function ask(op, original, edited, settings) {
    if (!original || !edited || !settings) return;
    const input = new Uint8Array(12 + original.length + edited.length + settings.length);
    const header = new DataView(input.buffer);
    header.setUint32(0, op, true);
    header.setUint32(4, original.length, true);
    header.setUint32(8, edited.length, true);
    input.set(original, 12);
    input.set(edited, 12 + original.length);
    input.set(settings, 12 + original.length + edited.length);
    const bytes = requestBytes(call, "tsdraft_cli_edit_checks", input, 8192, limit);

    if (bytes) return JSON.parse(decoder.decode(bytes)).value;
  }

  function subset(op, read, after, handles, fallback) {
    const names = selection(handles);

    const result =
      names && ask(op, comparable(read), comparable(after), readBytes({ handles: names }));

    return result ? new Set(result) : fallback(read, after, handles);
  }

  return {
    ofChangedBlocks(library, read, after, fallback) {
      return ask(1, comparable(read), comparable(after), empty) ?? fallback(library, read, after);
    },
    changedInPlace(read, after, fallback) {
      return ask(2, readBytes(read, true), readBytes(after, true), empty) ?? fallback(read, after);
    },
    placedOnly(read, after, handles, fallback) {
      return subset(3, read, after, handles, fallback);
    },
    attributesOnly(read, after, handles, fallback) {
      return subset(4, read, after, handles, fallback);
    },
    dimensionsByHandle(read, fallback) {
      const entries = ask(5, readBytes(read, true), empty, empty);

      if (!entries) return fallback(read);

      return new Map(
        entries.map(([h, s, i]) => [h, (s === 0 ? read.model : read.layouts[s - 1]).entities[i]]),
      );
    },
    measuredOf(entity, fallback) {
      if (!plain(entity)) return fallback(entity);
      const keys = ask(6, empty, empty, readBytes({ kind: entity.kind }));

      return keys ? keys.map((key) => entity[key]) : fallback(entity);
    },
    scaleOf(edit, read, fallback) {
      if (!plain(edit) || !plain(read) || !plain(read.header)) return fallback(edit, read);

      const args = {
        edit: { ratio: edit.ratio, units: edit.units },
        header: { insunits: read.header.insunits },
      };

      const result = ask(8, empty, empty, readBytes(args, true));

      if (result === undefined) return fallback(edit, read);

      return result ?? undefined;
    },
    editDimensionWarnings(library, after, handles, options, fallback) {
      const source = readSource(after, library);
      const settings = source && fields(library, after, options, true, { handles });

      return ask(7, source, empty, settings) ?? fallback(library, after, handles, options);
    },
    editTextWarnings(library, after, handles, drawn, options, fallback) {
      const source = originalFaces() && readSource(after, library);

      const settings =
        source &&
        plain(options) &&
        fields(library, after, options, false, {
          handles,
          drawn,
          checkLeaderTips: true,
          added: options.added,
          units: options.units,
          scale: options.scale,
        });

      return ask(9, source, empty, settings) ?? fallback(library, after, handles, drawn, options);
    },
    previewChecks(library, read, edit, shown, options, fallback) {
      if (plain(shown) && originalFaces()) {
        if (shown.edited === read) return [];
        const a = comparable(read, library);
        const b = a && comparable(shown.edited, library);
        const settings = b && previewFields(library, read, edit, shown, options);
        const result = ask(0, a, b, settings);

        if (result) return result;
      }

      return fallback(library, read, edit, shown, options);
    },
  };
}
