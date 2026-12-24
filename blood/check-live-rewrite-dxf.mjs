// Exercise the file writer through the live editor. The caller checks
// the complete result, its prototype, the source view and the native hit.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ref from "../src/index.ts";
import { READ_LIMITS, readDXFWithin } from "../src/read/dxf.ts";
import { attachTextFont } from "../src/text-font.ts";
import { createAdapters } from "./engine.mjs";

const bytes = (s) => new TextEncoder().encode(s);

const plan = (read, fn, name = "notes") =>
  ref.editDrawing({ file: "test.dxf", name, sha256: read.sha256 }, fn).build(read);

async function lineEndings(live, compare) {
  const d = ref.createDrawing();
  d.block("INNER", {}, () => d.circle([1, 2], 1));
  d.block("OUTER", {}, () => {
    d.attribute("NO", [0, 0], { height: 0.25, value: "1" });
    d.insert("INNER", [2, 3]);
  });

  for (const x of [0, 15, 30]) d.insert("OUTER", [x, 3], { attributes: { NO: "7" } });
  d.paragraph("Original", { at: [2, 3], width: 10, height: 1 });
  const source = ref.toDXF(d.build());

  for (const crlf of [true, false]) {
    const eol = crlf ? "\r\n" : "\n";
    const other = crlf ? "\n" : "\r\n";

    const names = new Map([
      ["OUTER", "*U21"],
      ["INNER", "*U22"],
    ]);

    // The renamed groups, and the first code line of MTEXT, use a
    // different delimiter from the document's leading 64 bytes.
    const lines = source.split(/\r?\n/);

    const file = bytes(
      lines
        .map((v, i) => {
          const renamed = names.get(v.trim());

          return (
            (renamed ?? v) +
            (i + 1 === lines.length ? "" : renamed || lines[i + 1] === "MTEXT" ? other : eol)
          );
        })
        .join(""),
    );

    const read = await live.read(file);
    const [a, b, , text] = read.model.entities;
    compare(
      live.edit,
      file,
      plan(read, (q) => q.copy([a.handle, b.handle], { by: [1, -4] })),
      read,
      true,
      "mixed anonymous copies",
    );
    compare(
      live.edit,
      file,
      plan(read, (q) => q.change(text.handle, { text: "New ".repeat(100), color: 3 })),
      read,
      true,
      "mixed text chunks and layer properties",
    );
    compare(
      live.edit,
      file,
      plan(read, (q) => q.model((m) => m.circle([5, 2], 1))),
      read,
      true,
      "mixed new entity and dictionary",
    );
  }
}

async function supplied(engine, live, compare) {
  const name = "JetBrainsMono-Regular.ttf";
  const data = readFileSync(new URL("../cli/assets/fonts/" + name, import.meta.url));
  const face = ref.readTextFont(name, data);
  const drawing = ref.createDrawing({ units: "in" });
  drawing.textStyle({ name: "LABEL", font: "Arial" });
  drawing.layer("INK", { color: 7 }, () => drawing.line([1, 2], [5, 3]));

  const encode = () =>
    bytes(ref.toDXF(drawing.build()).replace("arial.ttf", name).replace("Arial", face.family));

  const file = encode();
  const plain = await live.read(file);
  const read = engine.withTextFonts(plain, [face]);

  const label = (value, align) =>
    plan(read, (q) =>
      q.model((m) =>
        m.layer("INK", () => {
          const options = { height: 1, align, style: "LABEL" };

          if (align !== "middle") options.valign = "bottom";
          m.text([12, 7], value, options);
        }),
      ),
    );

  const centered = label("Dog", "center");
  compare(live.edit, file, centered, read);
  compare(live.edit, file, label("go", "middle"), read);
  compare(live.edit, file, label("Ж", "center"), read, false);
  compare(live.edit, file, centered, plain, false);
  compare(live.edit, file, centered, { ...read }, false);
  const another = engine.withTextFonts(await ref.dxfEditor.read(file), [face]);
  compare(live.edit, file, centered, another, false);

  const style = {
    name: "LEAD",
    textStyle: "LABEL",
    textHeight: 0.73,
    arrowSize: 0.1,
    gap: 0.2,
    landing: 0.4,
  };

  const place = (m) =>
    m.leader("Ivy", { style: "LEAD", at: [8, 2], to: [1, 0], side: "above", width: 6 });

  const add = plan(read, (q) =>
    q.model((m) => {
      m.leaderStyle(style);
      m.layer("INK", () => {
        place(m);
        m.paragraph("Ivy\\NII", {
          at: [10, 2],
          height: 0.73,
          width: 6,
          columns: { height: 2, count: 2 },
          style: "LABEL",
        });
      });
    }),
  );

  const copy = compare(live.edit, file, add, read);

  async function change(input) {
    const held = engine.withTextFonts(await live.read(input), [face]);
    const leader = held.model.entities.find((e) => e.kind === "multileader");
    const edit = plan(held, (q) => q.change(leader.handle, { text: "longer" }), "update");
    compare(live.edit, input, edit, held);
    leader.textAt[0] += 1;
    compare(live.edit, input, edit, held, false);
  }

  await change(copy);
  drawing.leaderStyle(style);
  place(drawing);
  await change(encode());

  const grid = ref.createDrawing({ units: "in" });
  grid.textStyle({ name: "LABEL", font: "Arial" });

  for (const x of [0, 10]) grid.line([x, 0], [x, 20]);

  for (const y of [0, 10, 20]) grid.line([0, y], [10, y]);

  for (const y of [5, 15]) grid.text([5, y], "Lot", { height: 1, align: "middle", style: "LABEL" });

  const table = bytes(
    ref.toDXF(grid.build()).replace("arial.ttf", name).replace("Arial", face.family),
  );

  const rows = engine.withTextFonts(await live.read(table), [face]);

  const row = plan(rows, (q) =>
    q.row(
      {
        window: [
          [-1, -1],
          [11, 21],
        ],
      },
      { after: 0, cells: ["go"] },
    ),
  );

  compare(live.edit, table, row, rows);

  const original = read.textStyles.find((s) => s.name === "LABEL");
  const at = read.textStyles.indexOf(original);
  const clone = { ...original };
  attachTextFont(clone, face);
  read.textStyles[at] = clone;
  compare(live.edit, file, centered, read, false);
  read.textStyles[at] = original;
  const other = ref.readTextFont(name, data);
  attachTextFont(original, other);
  assert.equal(ref.textFontOf(original), other);
  compare(live.edit, file, centered, read, false);
  assert.equal(ref.textFontOf(plain.textStyles.find((s) => s.name === "LABEL")), undefined);
}

async function budget(live, compare) {
  const d = ref.createDrawing();
  d.paragraph("Old", { at: [0, 0], height: 1, width: 10 });

  for (let y = 5; y < 35; y++) d.line([0, y], [10, y]);
  const file = bytes(ref.toDXF(d.build()));

  for (const only of [
    undefined,
    {
      areas: [
        [
          [-1, -5],
          [11, 2],
        ],
      ],
    },
  ]) {
    // A read obtained from the internal reader supplies no original
    // snapshot or budget to the adapter, even when its area fits.
    const r = await readDXFWithin(
      file,
      { geometry: true, only },
      { ...READ_LIMITS, geometryItems: 30 },
    );

    const note = r.model.entities[0];
    assert.equal(note.kind, "mtext");

    if (!only) assert.ok(r.model.other["past the limit"]);

    const edit = {
      ...plan(r, (q) => q.change(note.handle, { text: "New" })),
      ...(only && { only }),
    };

    compare(live.edit, file, edit, r, false);

    if (only) compare(live.edit, file, edit, await live.read(file, only));
  }
}

export async function checkLiveDXF(engine, live, compare) {
  await lineEndings(live, compare);
  await supplied(engine, live, compare);
  await budget(live, compare);
}

// The host-only editor checks above cannot exercise the immutable Blood
// import. Observe both the policy and writer for the actual engine here.
export async function checkImportedEdits(call, drawing, outcome) {
  let imports = 0;
  let policies = 0;
  let rewrites = 0;

  const engine = createAdapters((name, ...args) => {
    const result = call(name, ...args);

    if (name.startsWith("tsdraft_import_dxf") && result?.length > 4) imports++;

    if (name === "tsdraft_rewrite_supported") policies++;

    if (name === "tsdraft_rewrite_dxf" && result?.length > 4) rewrites++;

    return result;
  });

  const file = bytes(ref.toDXF(drawing));
  const changed = await engine.readDXF(file, { geometry: true });
  const twin = await ref.dxfEditor.read(file);
  const handle = changed.model.entities[0].handle;
  const edit = plan(changed, (q) => q.model((m) => m.line([2, 3], [4, 8])));
  const seen = [];

  function compare(doc, fast, reference = doc, input = file, change = edit) {
    const before = [policies, rewrites];
    const expected = outcome(() => ref.editDXF(input, change, reference));
    const events = seen.splice(0);

    assert.deepEqual(
      outcome(() => engine.editDXF(input, change, doc)),
      expected,
    );
    assert.deepEqual(seen.splice(0), events);
    assert.deepEqual(
      [policies, rewrites],
      before.map((n) => n + Number(fast)),
    );
  }

  // The first edit cannot establish a baseline from the changed read.
  changed.model.entities[0].handle = twin.model.entities[0].handle = "BEEF";
  compare(changed, false, twin);
  changed.model.entities[0].handle = twin.model.entities[0].handle = handle;
  // The host still has the original BEEF index for this identity.
  compare(changed, false, twin);

  const read = await engine.readDXF(file, { geometry: true });
  compare(read, true);
  compare(read, true);
  compare({ ...read }, false);

  const guarded = await engine.readDXF(file, { geometry: true });
  const baseline = await ref.dxfEditor.read(file);

  const traps = {
    getOwnPropertyDescriptor(target, key) {
      seen.push(["descriptor", key]);

      return Reflect.getOwnPropertyDescriptor(target, key);
    },
    get(target, key) {
      seen.push(["get", key]);

      return target[key];
    },
  };

  for (const doc of [guarded, baseline])
    doc.model.entities[0] = new Proxy(doc.model.entities[0], traps);
  compare(guarded, false, baseline);

  const late = await engine.dxfEditor.read(file);
  const expected = await ref.dxfEditor.read(file);

  const accessor = {
    get() {
      seen.push("handle");

      return handle;
    },
  };

  Object.defineProperty(late.model.entities[0], "handle", accessor);
  Object.defineProperty(expected.model.entities[0], "handle", accessor);
  compare(late, false, expected);

  // Bytes arriving after EOF still count in the SHA and file length.
  const suffix = bytes("\r\n");
  const joined = new Uint8Array([...file, ...suffix]);

  async function* parts() {
    yield file;
    yield suffix;
  }

  const stream = await engine.readDXF(parts(), { geometry: true });
  assert.equal(stream.bytes, joined.length);
  assert.notEqual(stream.sha256, read.sha256);
  compare(stream, true, stream, joined, { ...edit, sha256: stream.sha256 });
  assert.equal(imports, 5);
}
