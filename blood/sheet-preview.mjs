// The CLI owns the read graph and picture cache. Only indexes, identities
// and placement metadata cross the ABI, never geometry or rendered SVG.
import { isObjectOrArray, isString } from "../src/guards.ts";
import { FIELD_SPENT } from "../src/read/fields.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const limit = 64 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

function fields(read, ids) {
  const occurrences = [];

  function collect(space) {
    for (const entity of space.entities ?? []) {
      if (entity.kind !== "mtext") continue;
      const field = entity.fieldText;

      if (!isObjectOrArray(field)) continue;

      if (!ids.has(field)) ids.set(field, ids.size);
      occurrences.push(ids.get(field));
    }
  }

  collect(read.model);

  for (const layout of read.layouts) collect(layout);

  for (const block of read.blocks) collect(block);

  return occurrences;
}

function planInput(library, read, options, names, given) {
  const plan = {
    count: names.length,
    given: Boolean(given),
    name: names[0] ?? "",
    key: "",
    direct: [],
    nested: [],
    spaces: [],
  };

  if (!given) return plan;
  const key = (name) => library.layerKey(name);
  plan.key = key(plan.name);

  for (const x of read.xrefs) plan.direct.push(key(x.name));

  for (const ref of Object.values(options.xrefs)) {
    const other = "read" in ref ? ref.read : ref;

    for (const x of other.xrefs) plan.nested.push(key(x.name));
  }

  for (const block of read.blocks) {
    for (const e of block.entities ?? []) if (e.kind === "insert") plan.nested.push(key(e.block));
  }

  function space({ entities = [], viewports = [] }) {
    const clips = viewports.map((v) => v.clipBy).filter(Boolean);
    const items = [];

    for (let index = 0; index < entities.length; index++) {
      const e = entities[index];
      const insert = e.kind === "insert";

      if (!insert && (!clips.length || !e.handle)) continue;
      items.push({
        index,
        handle: e.handle ?? "",
        block: insert ? e.block : null,
        key: insert ? key(e.block) : null,
        array: insert && Boolean(e.array),
      });
    }

    return { items, clips };
  }

  plan.spaces = [space(read.model), ...read.layouts.map(space)];

  return plan;
}

function reduced(read, keep) {
  const select = (space, indices) => ({
    ...space,
    entities: indices.map((i) => space.entities[i]),
  });

  return {
    ...read,
    blocks: [],
    model: select(read.model, keep[0]),
    layouts: read.layouts.map((space, i) => select(space, keep[i + 1])),
  };
}

function runs(picture, name) {
  const entries = [];

  for (const piece of picture?.pieces ?? []) {
    if (isString(piece) || piece.kind !== "fragments") continue;

    for (const { handle, run } of piece.fragments) {
      if (run?.xref !== name) continue;
      entries.push({
        space: piece.space,
        viewport: piece.viewport ?? null,
        handle: handle ?? "",
        xref: run.xref,
        fragments: run.fragments.map((f) => f.handle ?? ""),
      });
    }
  }

  return entries;
}

// A custom membership test cannot be replaced by a list of handles.
function ordinary(set) {
  return (
    !isProxy?.(set) && Object.getPrototypeOf(set) === Set.prototype && !Reflect.ownKeys(set).length
  );
}

export function sheetPreviewAPI(call) {
  function decide(request) {
    const input = plainBytes(request, limit);

    if (!input) return;
    const result = requestBytes(call, "tsdraft_sheet_preview", input, 4096, limit);

    if (result) return JSON.parse(decoder.decode(result));
  }

  function fieldsMove(before, read, after, reference) {
    const spent = Object.hasOwn(before.notes.approximate, FIELD_SPENT);
    const same = read === after;
    const ids = new Map();

    const result = decide({
      Fields: {
        spent,
        same,
        before: spent || same ? [] : fields(read, ids),
        after: spent || same ? [] : fields(after, ids),
      },
    });

    return result === undefined ? reference(before, read, after) : result === "whole";
  }

  function sheetPreview(library, read, options, names, reference) {
    const name = names[0];
    const given = names.length === 1 && name !== undefined && options.xrefs?.[name];
    const plan = decide({ Plan: planInput(library, read, options, names, given) });

    if (plan === undefined) return reference(library, read, options, names);

    if (plan === "whole") return;
    const host = reduced(read, plan.keep);
    const kept = new Map();

    function redraw(layout, change) {
      let before = kept.get(layout);

      if (!before) {
        before = library.readPicture(read, { ...options, layout });
        kept.set(layout, before);
      }

      const spent = Boolean(change) && Object.hasOwn(before.notes.approximate, FIELD_SPENT);
      const edit = !spent && change;
      const { drawn, moved, erased, added } = edit || {};

      const next = decide({
        Start: {
          change: Boolean(change),
          spent,
          moved: moved?.size ?? 0,
          erased: erased?.size ?? 0,
          added: added?.size ?? 0,
          drawn: drawn?.model.entities?.length ?? 0,
        },
      });

      if (next === "original") return before.svg;

      if (next === "whole") return;

      // If a request exceeds the wire limit, replay the decision with
      // the pictures already returned, without repeating either render.
      function fallback(part) {
        const tools = {
          layerKey: (key) => library.layerKey(key),
          readPicture: (sheet, config) =>
            sheet === read ? before : (part ?? library.readPicture(sheet, config)),
          editedPicture: (picture, updates) => library.editedPicture(picture, updates),
        };

        return reference(tools, read, options, names)?.(layout, change);
      }

      if (!next || !ordinary(moved) || !ordinary(erased)) return fallback();

      const part =
        next === "render"
          ? library.readPicture(host, {
              ...options,
              layout,
              xrefs: { [name]: "read" in given ? { ...given, read: drawn } : drawn },
            })
          : undefined;

      const result = decide({
        Compare: {
          name,
          moved: [...moved],
          erased: [...erased],
          before: runs(before, name),
          after: runs(part, name),
        },
      });

      if (!result) return fallback(part);

      if (result === "edit")
        return library.editedPicture(before, {
          xref: name,
          erased,
          changed: moved,
          ...(part && { drawn: part }),
        });
    }

    return (layout, change) => {
      try {
        return redraw(layout, change);
      } catch (error) {
        if (error instanceof RangeError) return;
        throw error;
      }
    };
  }

  return { fieldsMove, sheetPreview };
}
