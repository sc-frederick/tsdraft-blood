import { blocksByKey } from "../src/blocks.ts";
import { boxer } from "../src/extents.ts";
import { layerKey } from "../src/layers.ts";
import { checksLimit } from "../src/lint.ts";
import { OlePictures as StandardPictures, OLE_PIXELS } from "../src/read/ole-picture.ts";
import { drawingTables as standardTables } from "../src/table-pictures.ts";
import { isObjectOrArray, isString } from "../src/guards.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";
import { tableAPI } from "./table-api.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const maxBytes = 96 << 20;
const decline = Symbol("not a plain list of tables");

function request(call, input, capacity) {
  const output = requestBytes(call, "tsdraft_auxiliary", input, capacity, 68 << 20);

  if (!output?.length) return;

  try {
    const value = JSON.parse(decoder.decode(output));

    if (isObjectOrArray(value) && !Array.isArray(value)) return value;
  } catch {
    return;
  }
}

// Probe only data properties. A getter, inherited field or custom list
// has to be consumed by the original traversal, exactly once.
function field(o, key) {
  if (!isObjectOrArray(o) || isProxy?.(o)) throw decline;
  const d = Object.getOwnPropertyDescriptor(o, key);

  if (!d) {
    if (key in o) throw decline;

    return;
  }

  if (!("value" in d)) throw decline;

  return d.value;
}

function nameOf(o, key = "name") {
  const value = field(o, key);

  if (!isString(value)) throw decline;

  return value;
}

function tablePlan(call, drawing) {
  let remaining = 1000000;

  function each(list, visit) {
    if (
      isProxy?.(list) ||
      !Array.isArray(list) ||
      Object.getPrototypeOf(list) !== Array.prototype ||
      Object.hasOwn(list, "map") ||
      Object.hasOwn(list, "forEach") ||
      Object.hasOwn(list, Symbol.iterator)
    )
      throw decline;
    remaining -= list.length;

    if (remaining < 0) throw decline;

    for (let i = 0; i < list.length; i++) {
      if (!(i in list)) throw decline;
      visit(field(list, i), i);
    }
  }

  const styles = [],
    names = [],
    spaces = [],
    lists = [];

  each(field(drawing, "tableStyles") ?? [], (style) => {
    styles.push(style);
    names.push(nameOf(style));
  });

  function space(owner, layout) {
    const list = field(owner, "entities");
    const tables = [];
    each(list, (entity, index) => {
      if (field(entity, "kind") !== "table") return;
      const id = field(entity, "id");

      if (id !== undefined && !isString(id)) throw decline;
      tables.push({ index, style: nameOf(entity, "style"), id });
    });
    lists.push(list);
    spaces.push({ tables, name: layout });
  }

  const layouts = styles.length ? (field(drawing, "layouts") ?? []) : [];

  if (styles.length) {
    space(drawing);
    each(layouts, (layout) => space(layout, nameOf(layout)));
  }

  const bytes = readBytes({ styles: names, spaces }, true);

  if (!bytes || bytes.length > 32 << 20) throw decline;
  const input = new Uint8Array(bytes.length + 1);
  input[0] = 1;
  input.set(bytes, 1);
  const plan = request(call, input, Math.max(256, Math.min(65536, input.length)));

  if (!Array.isArray(plan?.items)) throw decline;

  return { styles, names, lists, layouts, items: plan.items };
}

function draw(call, tables, drawing, boxOf) {
  let plan;

  try {
    plan = tablePlan(call, drawing);
  } catch (error) {
    if (error !== decline) throw error;

    return standardTables(drawing, boxOf);
  }

  // The plan is complete before the first callback. Picture generation
  // owns any replay of measured values. Never retry a drawing here.
  if (!plan.styles.length) return [];
  const fonts = new Map((drawing.textStyles ?? []).map((s) => [layerKey(s.name), s]));
  const blocks = blocksByKey(drawing.blocks);

  const box =
    boxOf ??
    boxer(
      drawing.textStyles,
      drawing.blocks,
      undefined,
      undefined,
      undefined,
      drawing.dimensionStyles,
      drawing.leaderStyles,
      checksLimit(drawing),
    );

  let live;

  const measures = tables.tableMeasures(
    (name) => (name === undefined ? undefined : fonts.get(layerKey(name))),
    (name) => {
      const block = blocks.get(layerKey(name));

      if (!block) return;

      // After the first user call, later entity slots can have changed.
      // Keep the original name lookup even if a style itself is renamed.
      if (boxOf != null)
        live ??= new Map(plan.names.map((name, i) => [layerKey(name), plan.styles[i]]));

      return box([{ kind: "insert", layer: "0", block: block.name, at: [0, 0] }]);
    },
  );

  const out = [];
  let next = 0;
  plan.lists.forEach((list, space) => {
    // forEach fixes each space's length only on entry, but reads the
    // entities as it reaches them, including moves and deletions.
    list.forEach((table, index) => {
      let style, place, name;

      if (live) {
        if (table.kind !== "table") return;
        style = live.get(layerKey(table.style));

        if (style === undefined) return;
        const layout = space === 0 ? undefined : plan.layouts[space - 1].name;
        const id = table.id;
        place = { index, ...(id !== undefined && { id }), ...(layout !== undefined && { layout }) };
        name = "*T" + (out.length + 1);
      } else {
        const row = plan.items[next];

        if (row?.space !== space || row.index !== index) return;
        next++;
        style = plan.styles[row.style];
        place = row.place;
        name = row.name;
      }

      out.push({
        table,
        space,
        index,
        name,
        place,
        style,
        picture: tables.tablePicture(table, style, measures),
      });
    });
  });

  return out;
}

// Both requests carry the two option bits and the current pixel balance.
// Reservation also carries the remaining bytes and the requested length.
// Attach receives the frame's bytes verbatim after the six-byte header.
function packet(op, flags, pixels, size) {
  const bytes = new Uint8Array(size);
  bytes[0] = op;
  bytes[1] = flags;
  new DataView(bytes.buffer).setUint32(2, pixels, true);

  return bytes;
}

function ordinaryBytes(bytes) {
  if (isProxy?.(bytes) || !(bytes instanceof Uint8Array)) return false;
  const proto = Object.getPrototypeOf(bytes);

  return (
    (proto === Uint8Array.prototype || proto === globalThis.Buffer?.prototype) &&
    !["length", "byteOffset", "byteLength", "buffer", "subarray", "constructor"].some((key) =>
      Object.hasOwn(bytes, key),
    )
  );
}

export function auxiliaryAPI(call) {
  const tables = tableAPI(call);

  class OlePictures extends StandardPictures {
    #left = maxBytes;
    #pixels = OLE_PIXELS;
    #flags;
    constructor(options) {
      // Take each option exactly once, including when supplied by getters.
      const olePictures = options === undefined || options.olePictures === true;
      const oleObjects = options?.oleObjects === true;
      super({ olePictures, oleObjects });
      this.#flags = (olePictures ? 2 : 0) | (oleObjects ? 1 : 0);
    }
    allocate(length) {
      const input = packet(2, this.#flags, this.#pixels, 14);
      const view = new DataView(input.buffer);
      view.setUint32(6, this.#left, true);

      if (Number.isInteger(length) && length >= 0 && length <= 0xffffffff)
        view.setUint32(10, length, true);
      const result = request(call, input, 64);

      if (!result) {
        // Only declined calls use the base allocator, whose own byte
        // balance is therefore at least as large as the live balance.
        if (
          !Number.isInteger(length) ||
          length > this.#left ||
          (!(this.#flags & 1) && !this.#pixels)
        )
          return;
        const bytes = super.allocate(length);

        if (bytes) this.#left -= length;

        return bytes;
      }

      if (result.left === undefined) return;
      this.#left = result.left;

      return new Uint8Array(length);
    }
    attach(frame, object) {
      const left = this.#pixels;
      let fields;

      if (ordinaryBytes(object) && object.length <= maxBytes) {
        const input = packet(3, this.#flags, left, 6 + object.length);

        if (object.length) input.set(object, 6);
        fields = request(call, input, Math.min(65536, Math.max(512, object.length)));
      }

      if (!fields) {
        fields = {};
        new StandardPictures({
          olePictures: !!(this.#flags & 2) && left > 0,
          oleObjects: !!(this.#flags & 1),
        }).attach(fields, object);
      }

      // Assign in the reader's order. An object setter can throw before
      // any pixels are spent, whereas a bitmap setter runs after charging.
      if (fields.object) Object.assign(frame, { object: fields.object });
      const { bitmap } = fields;

      // The object setter may itself have attached another picture.
      if (bitmap && bitmap.width * bitmap.height <= this.#pixels) {
        this.#pixels -= bitmap.width * bitmap.height;
        Object.assign(frame, { bitmap });
      }
    }
  }

  return { drawingTables: (drawing, boxOf) => draw(call, tables, drawing, boxOf), OlePictures };
}
