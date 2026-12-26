// Compare the complete public read. These fixtures use the repository's
// record writer with older layouts and containers built entirely in memory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, readDWG, toDWG } from "../src/index.ts";
import {
  addStyleData,
  addParagraphs,
  addColumns,
  addText,
  addLeader,
  addClip,
} from "./legacy-dwg-roundtrip.mjs";
import {
  extraFile,
  heavy,
  multiline,
  edits,
  edges,
  overrides,
  civil,
} from "./legacy-dwg-extra.mjs";
import { legacyDrawing } from "./legacy-dwg-fixtures.mjs";

import { readSnapshot, readOptionsSnapshot } from "./read-model.mjs";
import { wasmEngine } from "./wasm.mjs";

const call = await wasmEngine(
  readFileSync(process.argv[3] ?? join(import.meta.dirname, "dist/tsdraft.wasm")),
  (raw) => raw,
);

const symbol = "tsdraft_import_dwg";
const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-legacy-dwg-"));
let checked = 0;
let declined = 0;

function run(input, options = {}) {
  const args = ["read-dwg"];

  if (options.only) {
    const path = join(temp, "options.json");
    writeFileSync(path, JSON.stringify(options));
    args.push("--options", path);
  } else if (options.geometry) args.push("--geometry");

  return spawnSync(binary, [...args, "-"], {
    input,
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 64 * 1024 * 1024,
  });
}

async function compare(label, input, options, objects = {}) {
  const expected = JSON.parse(JSON.stringify(await readDWG(input, options)));

  if (!label.includes("code page"))
    assert.deepEqual(expected.unread, { entities: {}, objects, malformed: {} }, label);
  const result = run(input, options);
  assert.equal(result.status, 0, label + " " + (result.error?.message ?? result.stderr));
  assert.deepEqual(JSON.parse(result.stdout), expected, label);

  const snapshot = options.only
    ? readOptionsSnapshot(call, symbol, input, options)
    : readSnapshot(call, symbol, input, options.geometry);

  assert.ok(snapshot, label + " refused by Wasm");
  assert.deepEqual(JSON.parse(snapshot), expected, label + " Wasm");
  checked++;

  return expected;
}

function decline(label, input) {
  const result = run(input, { geometry: true });
  assert.equal(result.error, undefined, label);
  assert.equal(result.signal, null, label);
  assert.notEqual(result.status, 0, label);
  assert.equal(result.stdout, "", label);
  assert.equal(readSnapshot(call, symbol, input, true), undefined, label + " Wasm");
  declined++;
}

const notes = createDrawing();

notes.line([1, 3], [4, 5]);

notes.circle([6, 9], 2);

notes.text([0, 0], "Café € Σ", { height: 1 });

notes.text([0, 1], "Escapes \\M+182A0 \\m+2a4a4 \\M+3B0A1 \\M+5D6D0 \\M+4ffff", { height: 1 });

const simple = notes.build();
const story = createDrawing();

story.line([0, 1], [1, 1]);

story.paragraph("Start ", { at: [0, 0], height: 1, width: 12 });

story.paragraph("finish", { at: [2, 0], height: 1, width: 12 });

const paragraphs = story.build();
const mixed = createDrawing();

mixed.block("Étage", {}, () => {
  mixed.text([0, 0], "Café € Σ", { height: 1 });
  mixed.attribute("TAG", [0, 1], { height: 1, value: "Télé" });
});

mixed.insert("Étage", [1, 3], { attributes: { TAG: "École" } });

mixed.layout("Élévation", { paper: "ARCH D" }, () =>
  mixed.paragraph("Après", { at: [0, 0], height: 1, width: 30 }),
);

const accents = mixed.build();

const plan = createDrawing();

plan.block("NOTE", {}, () => {
  plan.line([0, 0], [1, 2]);
  plan.attribute("TAG", [0, 0], { height: 1, value: "A" });
});

plan.layer("NOTES", { color: 3 }, () => {
  plan.insert("NOTE", [0, 1], { rotation: 40, scale: [2, 3], attributes: { TAG: "001" } });
  plan.insert("NOTE", [4, 5], { rotation: 22, attributes: { TAG: "002" } });
  plan.paragraph("Saved text", { height: 1, width: 20, at: [5, 6] });
});

plan.layout("A-101", { paper: "ARCH D" }, () => plan.line([0, 0], [3, 4]));

const sheet = plan.build();

const mask = createDrawing();

mask.wipeout([
  [2, 2],
  [5, 2],
  [5, 3],
  [2, 3],
]);

const wipe = mask.build();

const detail = createDrawing();

detail.dimensionStyle({
  name: "DIMS",
  textHeight: 1,
  arrowSize: 1,
  extensionOffset: 0.5,
  extensionBeyond: 1,
  textGap: 0.5,
  precision: 2,
});

detail.linearDimension([0, 0], [20, 0], [0, -4], {
  style: "DIMS",
  textPlacement: "centered",
  scale: 1.25,
  textMove: "leader",
  text: "<> Ø",
});

detail.polyline(
  [
    [0, 1],
    [2, 3],
    [4, 5],
    [4, 6],
  ],
  true,
);

detail.text([2, 3], "Wide ".repeat(500), { height: 1 });

const annotated = detail.build();

const parts = createDrawing();

parts.block("TAG", {}, () => parts.circle([0, 0], 1));

parts.tableStyle({ name: "Schedule", textHeight: 1 });

parts.table({
  style: "Schedule",
  at: [0, 0],
  columns: [10, 10],
  title: "List",
  header: ["Part", "Qty"],
  rows: [
    [{ text: "Étage", fill: 3, color: 1 }, "12"],
    [{ block: "TAG", blockScale: 1 }, "24"],
  ],
});

const schedule = parts.build();

const leads = createDrawing();

leads.leaderStyle({ name: "Notes", textHeight: 0.15, landing: 0.15, gap: 0.06, arrowSize: 0.12 });

leads.leader("MIRROR EDGE", { style: "Notes", at: [3.9, 2], to: [2.4, 1.5] });

const callout = leads.build();
const hatches = createDrawing();

hatches.hatch([
  [0, 0],
  [1, 0],
  [0, 1],
]);

const area = hatches.build();
const pdf = createDrawing();

pdf.underlay("example.pdf", [0, 0], { pageSize: [100, 200] });

const pages = pdf.build();

async function more(v) {
  const label = "AC10" + v + " ";
  const from = (drawing, decorate) => legacyDrawing(drawing, v, { maintenance: 4, decorate });

  const cases = [
    ["2D polyline", from(simple, heavy(false))],
    ["level 3D polyline", from(simple, heavy(true))],
    ["sloped 3D polyline", from(simple, heavy(true, true))],
    ["multiline", from(simple, multiline(false))],
    ["broken multiline", from(simple, multiline(true))],
    ["implicit group", extraFile(simple, v, "groups")],
    ["color book", extraFile(simple, v, "color")],
    ["spatial clip", extraFile(sheet, v, "clip")],
    ["PDF alias", legacyDrawing(pages, v, { maintenance: 4, pdfAlias: true })],
    ["XRECORD edits", from(sheet, edits)],
    [
      "class XRECORD edits",
      legacyDrawing(sheet, v, {
        maintenance: 4,
        extraClasses: ["XRECORD"],
        decorate(records, version) {
          const type = Math.max(499, ...records.map((r) => r.type)) + 1;
          edits(records, version);
          records.at(-1).type = type;
        },
      }),
    ],
    ["dimension overrides", from(annotated, overrides)],
    [
      "split dimension overrides",
      from(annotated, (records, version) => {
        overrides(records, version);
        const rec = records.find((r) => r.type === 21).rec;
        const [app] = rec.eed;
        const end = version < 21 ? 15 : 20;
        rec.eed = [
          { ...app, data: app.data.slice(0, end) },
          { ...app, data: app.data.slice(end) },
        ];
      }),
    ],
    ["edge hatch", from(area, edges)],
    [
      "reversed plane",
      from(annotated, (records) => {
        const path = records.find((r) => r.type === 77);
        path.rec.flag |= 1;
        path.rec.extrusion = [0, 0, -1];
      }),
    ],
    [
      "lower circle",
      from(simple, (records) => {
        records.find((r) => r.type === 18).rec.extrusion = [0, 0, -1];
      }),
    ],
    [
      "tilted circle",
      from(simple, (records) => {
        records.find((r) => r.type === 18).rec.extrusion = [0, 1, 0];
      }),
    ],
    [
      "lower paragraph",
      from(paragraphs, (records) => {
        records.find((r) => r.type === 44).rec.extrusion = [0, 0, -1];
      }),
    ],
    [
      "lower dimension",
      from(annotated, (records) => {
        records.find((r) => r.type === 21).rec.extrusion = [0, 0, -1];
      }),
    ],
    [
      "tilted underlay",
      from(pages, (records) => {
        records.find((r) => r.rec.definition && r.rec.scaleX !== undefined).rec.extrusion = [
          1, 0, 0,
        ];
      }),
    ],
    [
      "tilted wipeout",
      from(wipe, (records) => {
        records.find((r) => r.rec.u && r.rec.pixels).rec.u = [1, 0, 1];
      }),
    ],
    [
      "tilted multileader",
      from(callout, (records) => {
        const r = records.find((r) => r.rec.context?.hasText === 1);
        r.rec.context = { ...r.rec.context, normal: [1, 0, 0] };
      }),
    ],
    ["custom point", civil(simple, v, false)],
    ["proxy point", civil(simple, v, true)],
  ];

  if (v === 15) {
    cases.push(["R2000 multileader", from(callout)]);
    cases.push(["R2000 unclaimed XRECORD", from(paragraphs, addText)]);
  }

  for (const [name, bytes] of cases) {
    for (const geometry of [false, true]) {
      const objects =
        name === "implicit group"
          ? { GROUP: 1 }
          : name === "color book" && (!geometry || v === 15)
            ? { DBCOLOR: 1 }
            : {};

      const result = await compare(label + name + " " + geometry, bytes, { geometry }, objects);

      if (!geometry) continue;
      const first = result.model.entities[0];

      if (name === "2D polyline") assert.deepEqual(first.bulges, [-0.25, 0, 0]);

      if (name === "edge hatch") assert.equal(first.loops[3].edges[0].kind, "spline");

      if (name === "spatial clip")
        assert.deepEqual(first.clip.outline, [
          [9, 2],
          [15, 2],
          [15, 0],
          [9, 0],
        ]);

      if (name.endsWith("XRECORD edits"))
        assert.deepEqual(result.edits[0].additions, [{ id: "New", handle: "BC" }]);

      if (name.endsWith("dimension overrides")) assert.equal(first.overrides.arrowSize, 2);

      if (name === "custom point") assert.deepEqual(first.at, [13.25, 44.5]);

      if (name === "proxy point") assert.deepEqual(first.at, [4, 4]);

      if (name === "color book" && v > 15)
        assert.deepEqual(first.colorBook, { name: "Sea", book: "Palette" });
    }
  }

  const clipped = extraFile(sheet, v, "clip");
  const handle = (await readDWG(clipped)).blocks.find((b) => b.name === "NOTE").handle;

  const options = {
    geometry: true,
    only: {
      areas: [
        [
          [-10, -10],
          [20, 20],
        ],
      ],
    },
    blocks: [handle],
    fieldText: true,
    oleObjects: true,
    olePictures: true,
  };

  await compare(label + "selected extensions", clipped, options);
  await compare(label + "selected edges", from(area, edges), options);
  await compare(label + "selected polyline", from(simple, heavy(false)), options);

  if (v === 32)
    await compare(
      label + "missing template",
      legacyDrawing(simple, v, { maintenance: 4, template: false }),
      { geometry: true },
    );
  decline(label + "ambiguous civil point", civil(simple, v, false, true));
  decline(label + "unequal proxy marker", civil(simple, v, true, true));
}

try {
  for (const v of [15, 18, 21, 24, 27, 32]) {
    await more(v);
    const file = v === 32 ? toDWG(simple) : legacyDrawing(simple, v);

    for (const geometry of [false, true])
      await compare("AC10" + v + " notes " + geometry, file, { geometry });
    const layout = v === 32 ? toDWG(sheet) : legacyDrawing(sheet, v, { maintenance: 4 });
    await compare("AC10" + v + " blocks", layout, { geometry: true });
    await compare("AC10" + v + " selection", layout, {
      geometry: true,
      only: { layouts: ["a-101"] },
    });

    if (v === 32) continue;

    // The writer protects literal \M sequences. Inject the on-disk form
    // here to ensure the reader also sees actual multibyte characters.
    const escaped = legacyDrawing(simple, v, {
      decorate(records) {
        const text = records.find((r) => r.type === 1);
        text.rec.text = "\\M+182A0\\m+2a4a4\\M+3B0A1\\M+40041\\M+5D6D0\\M+1ffff";
      },
    });

    const decoded = await compare("AC10" + v + " stored escapes", escaped, { geometry: true });
    assert.ok(decoded.model.entities.some((e) => e.value === "あ中가A中\\M+1ffff"));

    await compare("AC10" + v + " dimensions", legacyDrawing(annotated, v, { maintenance: 4 }), {
      geometry: true,
    });

    const styles = await compare(
      "AC10" + v + " style extensions",
      legacyDrawing(annotated, v, { decorate: addStyleData }),
      { geometry: true },
    );

    assert.ok(styles.textStyles.some((x) => x.annotative && x.family === "Font family"));
    assert.ok(
      styles.dimensionStyles.some(
        (x) => x.annotative && (v >= 21 || x.lineLinetype?.toUpperCase() === "CONTINUOUS"),
      ),
    );

    for (const fixed of [true, false]) {
      const columns = legacyDrawing(paragraphs, v, {
        decorate: (records, version) => addColumns(records, version, fixed),
      });

      const joined = await compare("AC10" + v + " columns " + fixed, columns, { geometry: true });
      assert.equal(joined.model.entities.length, 2);
      assert.equal(joined.model.entities[1].value, "Start finish");
      assert.deepEqual(
        joined.model.entities[1].columns,
        fixed ? { height: 12, count: 2, gutter: 1.25 } : { heights: [7.5, 6], gutter: 1.25 },
      );
      await compare("AC10" + v + " columns census " + fixed, columns, { geometry: false });
    }

    if (v >= 18) {
      for (const [label, source, decorate] of [
        ["formatted text", paragraphs, addText],
        ["inverted clip", wipe, addClip],
        ["leader", callout, addLeader],
        ["attributes", sheet, addParagraphs],
      ]) {
        const extra = legacyDrawing(source, v, { decorate });
        const result = await compare("AC10" + v + " restored " + label, extra, { geometry: true });
        const entities = result.model.entities;

        if (decorate === addClip) assert.equal(entities[0].points.length, 3);

        if (decorate === addLeader) {
          assert.equal(entities[0].landing, 1.75);

          if (v < 24) assert.deepEqual(entities[0].roots[0].shaftColors, [{ color: 1 }]);
        }

        if (decorate === addText) {
          assert.equal(
            entities.find((e) => e.kind === "mtext").value,
            v >= 21 ? "Σ format" : "older format",
          );
          assert.equal(
            entities.some((e) => e.kind === "line"),
            v < 21,
          );
        }

        if (decorate === addParagraphs) {
          assert.equal(entities[0].attributes[0].tag, "REPLACED");
          assert.deepEqual(entities[0].attributes[0].paragraph.at, [7, 8]);
        }

        await compare("AC10" + v + " restored census " + label, extra, { geometry: false });
      }

      decline(
        "truncated extension",
        legacyDrawing(paragraphs, v, {
          decorate: (records, version) => addText(records, version, true),
        }),
      );
      await compare("AC10" + v + " table", legacyDrawing(schedule, v), { geometry: true });
      await compare("AC10" + v + " multileader", legacyDrawing(callout, v), { geometry: true });
    }

    await compare("AC10" + v + " classes", legacyDrawing(wipe, v), { geometry: true });
    await compare("AC10" + v + " no template", legacyDrawing(simple, v, { template: false }), {
      geometry: true,
    });

    for (const corrupt of ["header", "object"]) {
      decline("AC10" + v + " invalid " + corrupt, legacyDrawing(simple, v, { corrupt }));
    }

    decline("AC10" + v + " truncated map", file.subarray(0, Math.floor(file.length / 2)));
  }

  decline(
    "cyclic column",
    legacyDrawing(paragraphs, 21, {
      decorate: (records, version) => addColumns(records, version, false, true),
    }),
  );

  decline(
    "wrong extension owner",
    legacyDrawing(paragraphs, 24, {
      decorate(records, version) {
        addText(records, version);
        records.find((r) => r.type === 79).rec.owner = { code: 4, value: 0 };
      },
    }),
  );
  await compare(
    "unclaimed extension",
    legacyDrawing(paragraphs, 24, {
      decorate(records, version) {
        addText(records, version);
        records.find(
          (r) => r.type === 42 && r.rec.names.includes("ACAD_MTEXT_2013_RT"),
        ).rec.names[0] = "OTHER";
      },
    }),
    { geometry: true },
  );

  const accentedExtension = legacyDrawing(paragraphs, 18, {
    decorate: (records, version) => addText(records, version, false, "Café "),
  });

  accentedExtension[19] = 31;

  const recovered = await compare("AC1018 code page in XRECORD", accentedExtension, {
    geometry: true,
  });

  assert.equal(recovered.unread.malformed["text in code page 31, read as ANSI_1252"], 1);
  assert.ok(recovered.model.entities.some((e) => e.value === "Café format"));

  decline("cyclic ownership", legacyDrawing(simple, 15, { corrupt: "chain" }));

  for (const corrupt of ["match", "size", "factor", "overlap"]) {
    decline("bad 2007 " + corrupt, legacyDrawing(simple, 21, { corrupt }));
  }

  const duplicate = legacyDrawing(simple, 15);
  duplicate[34] = duplicate[25];
  decline("duplicate 2000 locator", duplicate);

  for (const v of [15, 18]) {
    const accented = legacyDrawing(accents, v);
    accented[19] = 31;

    for (const options of [
      { geometry: false },
      { geometry: true },
      { geometry: true, only: { layouts: ["Élévation"] } },
    ]) {
      const result = await compare("AC10" + v + " mixed code page", accented, options);
      assert.ok(result.unread.malformed["text in code page 31, read as ANSI_1252"] > 1);
    }

    const ascii = legacyDrawing(sheet, v);
    ascii[19] = 31;
    await compare("AC10" + v + " ASCII with another code page", ascii, { geometry: true });
  }

  const codepage = legacyDrawing(simple, 18);
  codepage[19] = 31;
  await compare("other code page", codepage, { geometry: true });
  console.log(
    checked +
      " legacy DWG reads matched in native and Wasm, " +
      declined +
      " invalid or unsupported files declined",
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
