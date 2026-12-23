// The file editors read asynchronously but write synchronously. Only send
// the standalone rewriter work it can reconstruct from the file and plan.
// In particular, a matching digest alone says nothing about a caller's read.
import { fileOutsideText } from "../src/dimensions.ts";
import { editableDXF } from "../src/edit/dxf.ts";
import { checkEdit } from "../src/edit/model.ts";
import { additionIds } from "../src/edit/replaced.ts";
import { isPlainRecord, isString } from "../src/guards.ts";
import { layerKey } from "../src/layers.ts";
import { textFontOf } from "../src/text-font.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { originalFaces } from "./paragraph-faces.mjs";
import { rewriteBytes, rewriteFallback } from "./rewrite.mjs";

const mb = 1024 * 1024;
const limit = (dwg) => (dwg ? 64 : 16) * mb;
const primitives = new Set(["line", "circle", "arc", "polyline", "point", "ellipse"]);

const viewFields = [
  "buffer",
  "byteLength",
  "byteOffset",
  "length",
  "slice",
  "subarray",
  "set",
  "constructor",
  Symbol.iterator,
];

function ordinaryFile(file, dwg) {
  if (isProxy?.(file) || !ArrayBuffer.isView(file)) return false;
  const proto = Object.getPrototypeOf(file);

  if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) return false;

  if (viewFields.some((key) => Object.hasOwn(file, key))) return false;

  return (
    file.length > 0 &&
    file.length <= limit(dwg) &&
    Object.getPrototypeOf(file.buffer) === ArrayBuffer.prototype &&
    !file.buffer.resizable
  );
}

// Mixed DXF line endings are legal. The two writers can choose different
// ends for inserted records in that case, so retain the record editor.
function uniformLines(file) {
  let crlf;

  for (let i = 0; i < file.length; i++) {
    if (file[i] !== 10) continue;
    const next = file[i - 1] === 13;

    if (crlf === undefined) crlf = next;
    else if (crlf !== next) return false;
  }

  return true;
}

function unchanged(read, original) {
  const stats = {};
  const data = readBytes(read, true, stats, original.bytes.length);

  if (!data || data.length !== original.bytes.length || stats.omitted !== original.omitted)
    return false;

  for (let i = 0; i < data.length; i++) if (data[i] !== original.bytes[i]) return false;

  return true;
}

const maxTargets = 4096;
const grouped = new Set(["move", "copy", "erase", "stretch"]);
const single = new Set(["vertices", "change", "viewport"]);

// Never infer a block by the state of a dynamic reference, a path or a
// partial read. The writers also check the physical block ownership lists.
function simpleBlock(blocks, name) {
  const block = blocks.get(name);

  return block && !block.anonymous && !block.stateOf && !block.other?.["past the limit"];
}

function targetAllowed(s, e, blocks, dwg) {
  if (e.mark) return false;

  if (!e.kind) {
    if (e.turnedView || e.clipBy) return false;

    return (
      s.kind === "viewport" ||
      (s.kind === "move" && Array.isArray(s.transform?.by) && Object.keys(s.transform).length === 1)
    );
  }

  if (s.kind === "viewport") return false;

  if (s.kind === "vertices") return e.kind === "polyline";

  if (s.kind === "stretch") return e.kind === "line" || e.kind === "polyline";

  if (s.kind === "change" && (s.changes?.move || s.changes?.boxHeight !== undefined)) return false;

  if (s.transform?.mirror) {
    if (primitives.has(e.kind)) return dwg || e.kind !== "ellipse";
  } else {
    if (e.kind === "hatch") return !e.associative;

    if (e.kind === "spline") return !e.periodic && !e.weights;
  }

  const mirrorText = dwg && Array.isArray(s.transform?.mirror);

  if (e.kind === "text") return e.startFrom === "file" && (mirrorText || (!e.align && !e.valign));

  if (e.kind === "mtext") return !e.fieldText && !(s.transform?.mirror && e.columns);

  if (e.kind === "insert")
    return (
      simpleBlock(blocks, e.block) &&
      !e.array &&
      !e.clip &&
      !e.attributes?.some((a) => a.paragraph || (!mirrorText && (a.align || a.valign)))
    );

  return primitives.has(e.kind);
}

// Require exactly one match per target, across both model and paper space.
// A repeated handle in the read is ambiguous even if its first use fits.
function matchTargets(read, targets, allowed) {
  if (!targets.size) return true;
  const seen = new Set();

  function match(entities, space) {
    for (const e of entities) {
      const target = targets.get(e.handle);

      if (!target) continue;

      if (seen.has(e.handle) || !allowed(target, e, space)) return false;
      seen.add(e.handle);
    }

    return true;
  }

  if (!match(read.model.entities, "")) return false;

  for (const layout of read.layouts) {
    if (!match(layout.entities, layout.name) || !match(layout.viewports, layout.name)) return false;
  }

  return seen.size === targets.size;
}

// Collect only the handles the plan actually needs. A file can have many
// more entities than an edit, and block contents are never direct targets.
function statementsSupported(statements, read, blocks, dwg, remaining) {
  const targets = new Map();
  const layers = new Set();

  for (const s of statements) {
    if (s?.kind === "layer") {
      if (layers.has(s.name)) return false;
      layers.add(s.name);
      remaining--;
      continue;
    }

    if (!single.has(s?.kind) && !grouped.has(s?.kind)) return false;

    if (s.transform?.mirror && !originalFaces()) return false;
    const handles = single.has(s.kind) ? [s.handle] : s.handles;

    if (!Array.isArray(handles) || !handles.length || handles.length > remaining) return false;
    remaining -= handles.length;

    for (const h of handles) {
      if (!h || targets.has(h)) return false;
      targets.set(h, s);
    }
  }

  if (remaining < 0 || read.fields.some((f) => targets.has(f.text.handle))) return false;

  for (const layer of read.layers) {
    if (!layer.xref) layers.delete(layer.name);
  }

  return !layers.size && matchTargets(read, targets, (s, e) => targetAllowed(s, e, blocks, dwg));
}

// Only replace an exact, one-for-one set of additions in their original
// spaces. Lint and the writer independently check the saved marks and hashes.
function sameAdditions(edit, read, count) {
  const [record] = read.edits;

  if (
    read.edits.length !== 1 ||
    record.name !== edit.name ||
    record.additions.length !== count ||
    edit.statements.length ||
    !count
  )
    return false;
  const wanted = additionIds(edit);
  const handles = new Map();

  for (const { id, handle } of record.additions) {
    const next = wanted.get(id);

    if (!next || !handle || handles.has(handle)) return false;
    wanted.delete(id);
    handles.set(handle, { id, ...next });
  }

  return matchTargets(
    read,
    handles,
    (next, e, space) =>
      next.space === space &&
      next.entity.kind === e.kind &&
      e.mark &&
      e.mark.name === edit.name &&
      e.mark.id === next.id &&
      e.mark.handle === e.handle,
  );
}

// A path-only edit with no change returns the host's slice of the source.
// In particular a DXF Buffer still aliases the caller's file in that case.
function changedPaths(statements, read) {
  const paths = new Map();

  for (const x of read.xrefs) {
    const key = layerKey(x.name);
    paths.set(key, paths.has(key) ? undefined : x);
  }

  let changed = false;

  for (const s of statements) {
    if (s?.kind !== "xref" || !isString(s.name) || !isString(s.changes?.path)) return false;
    const key = layerKey(s.name);
    const x = paths.get(key);

    if (!x?.handle || !x.path || x.paths > 1 || x.name.includes("|")) return false;
    paths.delete(key);

    if (x.path !== s.changes.path) changed = true;
  }

  return changed;
}

const styleLists = new Set(["textStyles", "dimensionStyles", "leaderStyles", "tableStyles"]);

const composite = new Set([
  "image",
  "underlay",
  "hatch",
  "spline",
  "linear-dimension",
  "leader",
  "table",
]);

// New definitions are local to one fresh set of additions. Keep nested
// inserts, replacements and references to dynamic states on the host.
function definitionsSupported(definitions, blocks, fresh) {
  let remaining = maxTargets;

  for (const [field, list] of Object.entries(definitions)) {
    if (!Array.isArray(list) || list.length > remaining) return false;
    remaining -= list.length;

    if (field === "layers") continue;

    if (!fresh) return false;

    // Style measurements attached by identity disappear from the plan's JSON.
    if (field === "textStyles" && list.some(textFontOf)) return false;

    if (field === "dimensionStyles" && list.some((s) => fileOutsideText.has(s))) return false;

    if (styleLists.has(field)) continue;

    if (field !== "blocks") return false;

    for (const block of list) {
      if (!isString(block?.name) || blocks.has(block.name) || !Array.isArray(block.entities))
        return false;
      const attributes = block.attributes === undefined ? [] : block.attributes;

      if (!Array.isArray(attributes)) return false;
      remaining -= block.entities.length + attributes.length;

      if (
        remaining < 0 ||
        !block.entities.every((e) => primitives.has(e?.kind) || e?.kind === "text")
      )
        return false;
      blocks.set(block.name, { attributeDefinitions: attributes });
    }
  }

  return true;
}

function supported(edit, read, dwg) {
  if (
    !edit ||
    edit.sha256 !== read.sha256 ||
    edit.only !== undefined ||
    edit.revision !== undefined ||
    edit.units !== undefined ||
    edit.sheets !== undefined ||
    edit.workbooks !== undefined ||
    edit.ratio !== undefined ||
    !Array.isArray(edit.statements) ||
    edit.statements.length > maxTargets
  )
    return false;

  const a = edit.additions;

  if (edit.statements[0]?.kind === "xref")
    return !read.edits?.length && a === undefined && changedPaths(edit.statements, read);

  const blocks = new Map();

  for (const block of read.blocks) {
    blocks.set(block.name, blocks.has(block.name) ? undefined : block);
  }

  let count = 0;

  if (a !== undefined) {
    const fresh = !read.edits?.length && !edit.statements.length;
    let attributes = maxTargets;

    if (
      !isPlainRecord(a?.layouts) ||
      !isPlainRecord(a.definitions) ||
      !originalFaces() ||
      !definitionsSupported(a.definitions, blocks, fresh)
    )
      return false;

    const layouts = new Set(read.layouts.map((l) => l.name));

    const names = Object.keys(a.layouts);

    if (
      names.length &&
      (layouts.size !== read.layouts.length || names.some((name) => !layouts.has(name)))
    )
      return false;

    for (const list of [a.model, ...Object.values(a.layouts)]) {
      if (!Array.isArray(list) || list.length > maxTargets - count) return false;
      count += list.length;

      for (const e of list) {
        if (primitives.has(e?.kind) || e?.kind === "text") continue;

        if (fresh) {
          if (composite.has(e?.kind)) continue;

          if (e?.kind === "paragraph" && !e.columns && (!e.style || e.style === "Standard"))
            continue;
        }

        if (e?.kind !== "insert" || !simpleBlock(blocks, e.block)) return false;
        const defs = blocks.get(e.block).attributeDefinitions;

        if (!defs.length && e.attributes === undefined) continue;

        if (!fresh || (e.attributes !== undefined && !isPlainRecord(e.attributes))) return false;
        attributes -= defs.length;

        if (
          attributes < 0 ||
          defs.some(
            (d) => !d || d.kind === "paragraph" || d.paragraph || d.align || d.valign || d.constant,
          )
        )
          return false;
      }
    }

    if (!count) return false;
  }

  if (read.edits?.length) return sameAdditions(edit, read, count);

  return (
    (count > 0 || edit.statements.length > 0) &&
    statementsSupported(edit.statements, read, blocks, dwg, maxTargets - count)
  );
}

function liveFormat(call, readFile, editFile, editor, dwg, lintEdit) {
  const originals = new WeakMap();
  const exposed = new WeakSet();

  function remember(read) {
    // DWG's document cache can hand out the same read again. Never bless
    // a mutation as a fresh snapshot on the second call.
    if (originals.has(read)) return read;
    originals.set(read, undefined);

    if (
      read.fileFormat !== (dwg ? "dwg" : "dxf") ||
      read.version !== "AC1032" ||
      read.bytes > limit(dwg) ||
      read.only !== undefined ||
      read.blocksAsked !== undefined ||
      !read.model.entities ||
      read.layouts.some((l) => !l.entities || l.other?.["past the limit"]) ||
      !read.header.handseed ||
      Object.keys(read.unread.malformed).length ||
      read.model.other?.["past the limit"]
    )
      return read;

    const stats = {};
    const bytes = readBytes(read, true, stats, 4096);

    if (bytes) originals.set(read, { bytes, omitted: stats.omitted });

    return read;
  }

  function direct(file, edit, read) {
    const original = originals.get(read);

    if (rewriteFallback(file) || !ordinaryFile(file, dwg)) return;

    // A no-op needs only the read's digest and edit history. Buffer.slice()
    // aliases its input, so only independent Uint8Array copies qualify.
    const copy = !dwg && Object.getPrototypeOf(file) === Uint8Array.prototype;

    if (!original && !copy) return;

    const plan = plainBytes(edit, 16 * mb);

    if (!plan) return;

    if (
      copy &&
      Array.isArray(edit?.statements) &&
      !edit.statements.length &&
      edit.additions === undefined &&
      edit.revision === undefined &&
      read &&
      readBytes(read, true) &&
      read.sha256 === edit.sha256 &&
      (read.edits === undefined || (Array.isArray(read.edits) && !read.edits.length)) &&
      !checkEdit(edit).length
    ) {
      // The host editor has its own record cap and header rules. The
      // standalone reader may also see history absent from a partial read.
      try {
        editableDXF(file);
      } catch {
        return;
      }

      const result = rewriteBytes(call, file, plan, false);

      if (result?.length === file.length && result.every((b, i) => b === file[i])) return result;

      return;
    }

    if (
      !original ||
      !unchanged(read, original) ||
      file.length !== read.bytes ||
      !supported(edit, read, dwg)
    )
      return;

    if (!dwg && !uniformLines(file)) return;

    // The standalone writer checks physical dependencies and hashes the
    // actual view, even when another alias changed it since read(). Keep
    // the host's refusals for invalid additions and locked or missing layers.
    if (lintEdit(edit, read).some((d) => d.severity === "error")) return;

    return rewriteBytes(call, file, plan, dwg);
  }

  function edit(file, plan, read) {
    return direct(file, plan, read) ?? editFile(file, plan, read);
  }

  function editDocument(bytes, plan, read) {
    const out = exposed.has(bytes) ? undefined : direct(bytes, plan, read);

    return out ?? editor.edit(bytes, plan, read);
  }

  const live = {
    ...editor,
    read(bytes, only, blocks, fieldText) {
      const pending = editor.read(bytes, only, blocks, fieldText);

      return only === undefined && blocks === undefined && !rewriteFallback(bytes)
        ? pending.then(remember)
        : pending;
    },
    edit: editFile === editor.edit && !dwg ? edit : editDocument,
  };

  if (dwg) {
    // These views alias the cached document. After returning them the
    // editor must keep using its own document, including any caller edits.
    live.records = (bytes) => {
      const records = editor.records(bytes);
      exposed.add(bytes);

      return records;
    };
  }

  function reader(file, options) {
    const complete =
      !isProxy?.(options) &&
      isPlainRecord(options) &&
      Object.hasOwn(options, "geometry") &&
      options.geometry === true &&
      Object.keys(options).every((k) => k === "geometry" || k === "fieldText");

    const pending = readFile(file, options);

    return complete ? pending.then(remember) : pending;
  }

  return { reader, edit, editor: live };
}

export function liveRewriteAPI(call, engine) {
  const dxf = liveFormat(
    call,
    engine.readDXF,
    engine.editDXF,
    engine.dxfEditor,
    false,
    engine.lintEdit,
  );

  const dwg = liveFormat(
    call,
    engine.readDWG,
    engine.editDWG,
    engine.dwgEditor,
    true,
    engine.lintEdit,
  );

  return {
    readDXF: dxf.reader,
    editDXF: dxf.edit,
    dxfEditor: dxf.editor,
    readDWG: dwg.reader,
    editDWG: dwg.edit,
    dwgEditor: dwg.editor,
  };
}
