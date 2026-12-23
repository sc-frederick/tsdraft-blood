import {
  changedEntity,
  changedLayer,
  changedViewport,
  layerNamed,
  linetypeNamed,
} from "../src/edit/changed.ts";
import { attributeNamed } from "../src/edit/lint-change.ts";
import {
  changedParagraph,
  placedText,
  paragraphReads,
  storedLength,
  storedStartProblem,
} from "../src/edit/text-change.ts";
import { notePlacement } from "../src/edit/note-change.ts";
import { fileFonts } from "../src/edit/file-fonts.ts";
import { textFontOf } from "../src/text-font.ts";
import { isBoolean, isObjectOrArray, isString, isPlainRecord } from "../src/guards.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { editInk } from "./edit-ink.mjs";
import { originalFaces } from "./paragraph-faces.mjs";
import { requestBytes } from "./response.mjs";

const reference = {
  changedEntity,
  changedLayer,
  changedViewport,
  layerNamed,
  linetypeNamed,
  attributeNamed,
  changedParagraph,
  placedText,
  paragraphReads,
  storedLength,
  storedStartProblem,
  notePlacement,
};

const decline = Symbol("unsupported edit");
const limit = 8 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

function requireData(test) {
  if (!test) throw decline;
}

function field(o, key) {
  requireData(isObjectOrArray(o) && !isProxy?.(o));
  const proto = Object.getPrototypeOf(o);
  requireData(proto === Object.prototype || proto === null || proto === Array.prototype);
  const descriptor = Object.getOwnPropertyDescriptor(o, key);

  if (!descriptor) {
    requireData(!(key in o));

    return;
  }

  requireData("value" in descriptor);

  return descriptor.value;
}

function pick(o, keys) {
  const data = {};

  for (const key of keys.split(" ")) {
    const value = field(o, key);

    if (value !== undefined) data[key] = value;
  }

  return data;
}

function record(o) {
  requireData(!isProxy?.(o) && isPlainRecord(o));
}

function array(values) {
  requireData(
    !isProxy?.(values) &&
      Array.isArray(values) &&
      Object.getPrototypeOf(values) === Array.prototype &&
      values.length <= 100000,
  );

  for (const key of ["map", "find", "findIndex", "filter", Symbol.iterator])
    requireData(!Object.hasOwn(values, key));

  return values;
}

function project(values, select) {
  const out = [];
  array(values);

  for (let i = 0; i < values.length; i++) out.push(select(field(values, i)));

  return out;
}

function pair(p) {
  requireData(
    array(p).length === 2 && Number.isFinite(field(p, 0)) && Number.isFinite(field(p, 1)),
  );
}

function strings(list) {
  return project(list, (value) => {
    requireData(isString(value));

    return value;
  });
}

// A lookup never serializes an entity, geometry, or any other table of
// the read. Blood returns the original index so a layer stays the same object.
function names(read, key) {
  return project(field(read, key), (row) => {
    const name = field(row, "name");
    requireData(isString(name));

    return { name };
  });
}

function styles(rows, request) {
  requireData(originalFaces());

  let attached = false;

  const data = project(rows, (s) => {
    const style = pick(s, "name family font widthFactor oblique");
    requireData(isString(style.name));

    if (textFontOf(s)) {
      requireData(request);
      attached = true;
    }

    for (const key of ["family", "font"])
      requireData(style[key] === undefined || isString(style[key]));

    for (const key of ["widthFactor", "oblique"])
      requireData(style[key] === undefined || Number.isFinite(style[key]));

    return style;
  });

  // Keep style identity for supplied metrics, after checking every row.
  if (attached) {
    request.faces = editInk(rows);
    requireData(request.faces);
  }

  return data;
}

function justified(text) {
  return (text.align ?? "left") !== "left" || (text.valign ?? "baseline") !== "baseline";
}

function line(text) {
  const e = pick(
    text,
    "stored alignAt style rotation widthFactor backward upsideDown align valign",
  );

  if (e.stored !== undefined) pair(e.stored);

  if (e.alignAt !== undefined) pair(e.alignAt);

  if (e.widthFactor !== undefined) requireData(Number.isFinite(e.widthFactor));

  if (e.align !== undefined)
    requireData(["left", "right", "center", "middle", "fit", "aligned"].includes(e.align));

  if (e.valign !== undefined)
    requireData(["baseline", "top", "middle", "bottom"].includes(e.valign));

  if (justified(e)) {
    requireData(
      Number.isFinite(e.rotation) && isString(e.style) && Math.abs(e.rotation) < 45000000,
    );

    if (e.align === "fit" || e.align === "aligned") pair(e.stored);
  }

  return e;
}

function note(e) {
  const n = pick(e, "text textHeight width textStyle");
  requireData(
    isString(n.text) &&
      Number.isFinite(n.textHeight) &&
      Number.isFinite(n.width) &&
      isString(n.textStyle),
  );

  return n;
}

function beforeNote(e) {
  const data = { ...note(e), ...pick(e, "vertical direction textAttachment") };
  pair(data.direction);
  requireData(Number.isFinite(data.textAttachment));
  const roots = array(field(e, "roots"));
  data.roots = Array(Math.min(2, roots.length)).fill(0);
  data.attachments = pick(field(e, "attachments"), "left right");
  requireData(Number.isFinite(data.attachments.left) && Number.isFinite(data.attachments.right));

  return data;
}

function tableChanges(r, read) {
  const { c } = r;

  if (c.layer !== undefined || c.freeze !== undefined) r.layers = names(read, "layers");

  if (c.linetype !== undefined && !/^by(?:block|layer)$/i.test(c.linetype))
    r.linetypes = names(read, "linetypes");
}

function state(op, entity, changes, read) {
  record(entity);
  record(changes);
  const layer = op === "changedLayer";

  const c = pick(
    changes,
    layer
      ? "on frozen locked plot color trueColor linetype lineweight"
      : "layer color trueColor linetype lineweight linetypeScale text height width boxHeight attributes",
  );

  const e = pick(
    entity,
    layer ? "trueColor" : "kind color trueColor linetype lineweight linetypeScale",
  );

  for (const k of ["layer", "linetype"]) requireData(c[k] === undefined || isString(c[k]));

  for (const k of ["color", "trueColor", "linetypeScale", "width", "height"])
    requireData(c[k] === undefined || Number.isFinite(c[k]));

  if (c.lineweight !== undefined)
    requireData(isString(c.lineweight) || Number.isFinite(c.lineweight));
  const r = { op, e, c };
  tableChanges(r, read);

  for (const key of ["on", "frozen", "locked", "plot"])
    requireData(c[key] === undefined || isBoolean(c[key]));

  for (const key of ["trueColor", "color", "linetypeScale", "lineweight"])
    requireData(e[key] === undefined || Number.isFinite(e[key]));
  requireData(e.linetype === undefined || isString(e.linetype));

  if (layer) return r;
  requireData(isString(e.kind));

  if (entity.colorBook !== undefined) e.colorBook = true;
  const edit = c.text !== undefined || c.height !== undefined;

  if (edit && (e.kind === "text" || e.kind === "mtext")) {
    Object.assign(e, pick(entity, "value height"));
    requireData(isString(e.value) && Number.isFinite(e.height));

    if (e.kind === "text") {
      Object.assign(e, line(entity));

      if (justified(e)) r.textStyles = styles(field(read, "textStyles"));
    }
  }

  if (e.kind === "multileader" && (edit || c.width !== undefined || c.boxHeight !== undefined)) {
    e.text = entity.text;

    if (entity.block !== undefined) e.block = true;

    if ((edit || c.width !== undefined) && e.block === undefined && e.text !== "") {
      Object.assign(e, beforeNote(entity));
      pair(entity.textAt);
      e.textAt = entity.textAt;
      r.textStyles = styles(field(read, "textStyles"));
    }
  }

  if (e.kind === "insert" && c.attributes !== undefined) {
    record(c.attributes);

    if (entity.tags !== undefined) record(entity.tags);
    e.attributes = project(entity.attributes ?? [], (a) => {
      record(a);
      requireData(!("problem" in a));
      const item = pick(a, "tag value");
      requireData(isString(item.tag) && isString(item.value) && item.tag !== "__proto__");

      if (a.paragraph !== undefined) item.paragraph = true;
      else {
        requireData(Number.isFinite(a.height));
        Object.assign(item, line(a), { height: a.height });
      }

      return item;
    });

    if (e.attributes.some(justified)) r.textStyles = styles(field(read, "textStyles"));
  }

  return r;
}

function viewport(v, changes, read) {
  record(v);
  record(changes);
  const c = pick(changes, "center ratio corner width height twist on freeze thaw");
  const e = {};

  if (c.on !== undefined) requireData(isBoolean(c.on));

  if (c.center !== undefined) pair(c.center);

  if (c.corner !== undefined) pair(c.corner);

  for (const key of ["ratio", "width", "height", "twist"])
    requireData(c[key] === undefined || Number.isFinite(c[key]));

  if (
    c.corner !== undefined ||
    c.width !== undefined ||
    c.height !== undefined ||
    c.ratio !== undefined
  ) {
    // The preview writer canonicalizes negative zero. Keep the original
    // arithmetic for invalid or underflowing viewport sizes.
    for (const size of [v.width, v.height, v.viewHeight, c.width, c.height, c.ratio]) {
      if (size !== undefined) requireData(Number.isFinite(size) && size >= 1e-80 && size <= 1e80);
    }

    requireData(
      Number.isFinite(v.width) && Number.isFinite(v.height) && Number.isFinite(v.viewHeight),
    );
    pair(v.center);
    Object.assign(e, pick(v, "width height viewHeight"));

    if (c.corner !== undefined || c.width !== undefined || c.height !== undefined)
      e.center = v.center;
  }

  if (c.thaw !== undefined || c.freeze !== undefined) {
    e.frozenLayers = strings(v.frozenLayers);

    if (c.freeze !== undefined) c.freeze = strings(c.freeze);

    if (c.thaw !== undefined) c.thaw = strings(c.thaw);
  }

  const r = { op: "changedViewport", e, c };
  tableChanges(r, read);

  return r;
}

// JSON strings cannot carry an isolated UTF-16 surrogate into a Blood
// str. Send short ill-formed edits as code units for the split-pair and
// invalid-character diagnostics. Ordinary text stays on the fast path.
function paragraphRequest(op, value, c) {
  requireData(isString(value) && value.length <= limit);

  function units(text) {
    requireData(text.length <= 4096);
    const out = [];

    for (let i = 0; i < text.length; i++) out.push(text.charCodeAt(i));

    return out;
  }

  if (isString(c)) {
    requireData(c.length <= limit);

    if (!c.isWellFormed()) return { op, value, wholeUnits: units(c) };
  } else {
    if (!isProxy) return { op, value, c };
    record(c);
    const pair = array(field(c, "replace"));
    requireData(pair.length === 2 && Reflect.ownKeys(pair).length === 3);
    const from = field(pair, 0);
    const to = field(pair, 1);
    requireData(isString(from) && isString(to) && from.length + to.length <= limit);

    if (!to.isWellFormed()) return { op, value, replacementUnits: units(to) };

    if (!from.isWellFormed()) return { op, value, searchUnits: units(from), to };
  }

  return { op, value, c };
}

function request(op, [a, b, c, d, f]) {
  switch (op) {
    case "layerNamed":
    case "linetypeNamed": {
      requireData(isString(b));
      const key = op === "layerNamed" ? "layers" : "linetypes";

      if (key === "linetypes" && /^by(?:block|layer)$/i.test(b)) return { op, name: b };

      return { op, name: b, [key]: names(a, key) };
    }

    case "attributeNamed":
      requireData(isString(a) && isString(b));

      return { op, tag: a, handle: b };
    case "paragraphReads":
    case "storedLength":
      requireData(isString(a));

      return { op, value: a };
    case "changedParagraph":
      return paragraphRequest(op, a, b);
    case "changedViewport":
      return viewport(a, b, c);
    case "changedEntity":
    case "changedLayer":
      return state(op, a, b, c);
    case "placedText": {
      requireData(isString(b) && Number.isFinite(c));
      const e = line(a);

      return { op, e, value: b, height: c, textStyles: justified(e) ? styles(d) : [] };
    }

    case "storedStartProblem": {
      const e = { ...line(c), ...pick(c, "value height") };
      const next = pick(d, "value height");
      requireData(
        isString(a) &&
          isString(e.value) &&
          isString(next.value) &&
          Number.isFinite(e.height) &&
          Number.isFinite(next.height),
      );
      requireData(isBoolean(b));

      if (justified(e)) {
        for (const n of [next.height, e.widthFactor ?? 1]) requireData(n > 0 && n <= 1e100);
        requireData(
          e.alignAt === undefined ||
            (Math.abs(e.alignAt[0]) <= 1e100 && Math.abs(e.alignAt[1]) <= 1e100),
        );
      }

      return { op, what: a, attribute: b, e, c: next, textStyles: justified(e) ? styles(f) : [] };
    }

    case "notePlacement": {
      const data = { op, e: beforeNote(a), c: note(b) };
      data.textStyles = styles(field(c, "textStyles"), data);

      return data;
    }

    default:
      throw decline;
  }
}

function setLine(original, patch, attribute) {
  const { placed, value, height } = patch;
  const out = { ...original, value };

  if (!attribute) delete out.widthFactor;

  if (!placed) {
    if (!attribute) {
      out.height = height;

      if (original.widthFactor !== undefined) out.widthFactor = original.widthFactor;
    }

    if (original.startFrom !== "file" && original.alignAt !== undefined) {
      out.at = original.alignAt;
      out.startFrom = "alignment";
    }

    return out;
  }

  out.stored = placed.stored ?? original.stored;
  out.at = out.stored;
  out.startFrom = "file";
  out.height = placed.height;

  if (placed.widthFactor !== 1) out.widthFactor = placed.widthFactor;

  return out;
}

function changed(original, patch) {
  if (patch.problem !== undefined) return patch;
  let out = { ...original };

  for (const key of ["color", "trueColor", "colorBook", "linetype", "lineweight", "linetypeScale"])
    delete out[key];

  if (patch.pen.colorBook !== undefined) patch.pen.colorBook = original.colorBook;
  Object.assign(out, patch.pen);

  if (patch.line) out = setLine(out, patch.line, false);

  if (patch.value !== undefined) {
    delete out.fieldText;
    out.value = patch.value;
  }

  if (patch.height !== undefined) out.height = patch.height;

  if (patch.width !== undefined) out.width = patch.width;

  if (patch.note) Object.assign(out, patch.note);

  if (patch.clearBox || patch.note) delete out.boxHeight;

  if (patch.updates) {
    const attributes = [...(original.attributes ?? [])];

    for (const [i, edit] of patch.updates) {
      const a = original.attributes[i];
      attributes[i] =
        edit.placed === undefined ? { ...a, value: edit.value } : setLine(a, edit, true);
    }

    const tags = { ...original.tags };

    for (const a of attributes) tags[a.tag] = a.value !== "";
    out.attributes = attributes;
    out.tags = tags;
  }

  return out;
}

function assemble(op, [a], value) {
  if (value === null) return undefined;

  switch (op) {
    case "layerNamed":
      return a.layers[value];
    case "linetypeNamed":
      return isString(value) ? value : a.linetypes[value].name;
    case "changedViewport":
      return { ...a, ...value };
    case "changedLayer": {
      const { trueColor: _, ...rest } = a;

      return { ...rest, ...value };
    }

    case "changedEntity":
      return changed(a, value);
    case "placedText":
      return {
        stored: value.stored ?? a.stored,
        height: value.height,
        widthFactor: value.widthFactor,
      };
    default:
      return value;
  }
}

export function changesAPI(call) {
  function invoke(op, args) {
    let data;

    try {
      data = request(op, args);
    } catch (error) {
      if (error !== decline) throw error;
    }

    const bytes = data && plainBytes(data, limit);

    if (bytes) {
      const answer = requestBytes(
        call,
        "tsdraft_changes",
        bytes,
        Math.min(65536, Math.max(1024, bytes.length)),
        limit,
      );

      if (answer) {
        const { value, fileFonts: cache } = JSON.parse(decoder.decode(answer));

        // Keep the file's cache of allowed font codes at the first edit of
        // its text. The same read may later need an unmeasured font code.
        if (cache) fileFonts(args[2]);

        return assemble(op, args, value);
      }
    }

    return reference[op](...args);
  }

  return Object.fromEntries(
    Object.keys(reference).map((op) => [op, (...args) => invoke(op, args)]),
  );
}
