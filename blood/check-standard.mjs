// Compare the complete resolved JSON, including default fields, order,
// spelling, hash and provenance. Invalid documents must fail without output.
import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BUILT_IN_STANDARD, createDrawing, defineStandard, DrawingError } from "../src/index.ts";
import { isString } from "../src/guards.ts";
import { BUILT_IN_DOCUMENT } from "../src/standard/default.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-standard-"));
const path = join(temp, "standard.json");
const external = join(temp, "files.json");
let valid = 0;
let invalid = 0;

function compare(label, doc, files, reject = false) {
  const text = isString(doc) ? doc : JSON.stringify(doc);
  const options = files && JSON.stringify(files);
  let expected;

  try {
    expected = defineStandard(JSON.parse(text), { files: options && JSON.parse(options) });
  } catch (e) {
    if (!(e instanceof DrawingError) || !reject) throw Error(label, { cause: e });
  }

  equal(expected === undefined, reject, label + " reference outcome");
  const args = ["standard"];

  if (options) {
    writeFileSync(external, options);
    args.push("--files", external);
  }

  const stdin = (valid + invalid) % 2 === 1;

  if (!stdin) writeFileSync(path, text);
  args.push(stdin ? "-" : path);

  const result = spawnSync(binary, args, {
    encoding: "utf8",
    input: stdin ? text : undefined,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (result.error) throw result.error;
  equal(result.status, reject ? 1 : 0, label + " " + result.stderr);

  if (reject) {
    equal(result.stdout, "", label);
    ok(result.stderr.trim(), label);
    invalid++;

    return undefined;
  }

  const actual = result.stdout.trimEnd();
  const json = JSON.stringify(expected);
  deepStrictEqual(JSON.parse(actual), JSON.parse(json), label);

  if (actual !== json) {
    let at = 0;

    while (actual[at] === json[at]) at++;
    equal(
      actual.slice(at, at + 100),
      json.slice(at, at + 100),
      label + " serialized JSON at " + at,
    );
  }

  valid++;

  return JSON.parse(json);
}

const root = { id: "t", version: "1", paperUnits: "in", minTextHeight: 1 / 16 };
const base = { id: "acme", version: "2026.1", extends: "tsdraft/standard.json" };
const role = { font: "Arial", height: 0.1 };
const scale = { label: "1", ratio: 1 };

const style = {
  role: "note",
  arrowSize: 0.1,
  extensionOffset: 0.1,
  extensionBeyond: 0.1,
  textGap: 0.1,
};

const area = { paper: "ARCH D", layer: "G-ANNO-TTLB", drawingArea: [0.5, 0.5, 35.5, 23.5] };
const xref = { name: "BORDER", path: "xref/border.dwg" };
const title = { ...area, xref };
const bad = (label, doc, files) => compare(label, doc, files, true);

const fragment = (layer = "0", units = "in") => {
  const d = createDrawing({ units });

  d.block("B", {}, () => d.layer(layer, { color: 1 }, () => d.line([0, 0], [1, 1])));

  return d.build();
};

try {
  compare("shipped standard", readFileSync(new URL("../standard.json", import.meta.url), "utf8"));
  compare("built-in document", BUILT_IN_DOCUMENT);
  compare("defaults", root);
  compare("built-in parent by name", base);
  compare("built-in parent as data", { ...base, extends: BUILT_IN_STANDARD });

  const parent = compare("inheritance, replacement and names", {
    ...base,
    issueSize: "half",
    fontFiles: ["Type/Clear Notes.ttf", "type/archive/Étage.TTF"],
    disciplines: { A: { title: "Architectural" } },
    layers: {
      "A-WALL": { color: 2, pen: "BOLD", discipline: "a" },
      "C-ROAD-CNTR": null,
      "c-prop": { color: 3 },
    },
    textRoles: { revision: { ...role, height: 1 / 16, minTextHeight: 1 / 16 } },
  });

  const child = { id: "job", version: "1", extends: "./acme.json" };
  const next = compare("parent file and chain", child, { "./acme.json": parent });
  compare("inherited array replaced", { ...child, id: "job2", extends: next, fontFiles: [] });
  compare("provenance excluded", {
    ...root,
    $comment: "discard",
    $schema: "local",
    title: "Example",
    layers: {
      10: { color: 2 },
      2: { color: 1, description: "For people" },
      ["__proto__"]: { color: 7 },
    },
  });

  const greek = compare("CAD case", {
    ...root,
    layers: { ΟΣ: { color: 1 }, ΟΣΑ: { color: 2 }, Ÿ: { color: 3 } },
  });

  compare("CAD keys retained", {
    ...child,
    extends: greek,
    layers: { οσ: null, Ÿ: null, ÿ: { color: 5 } },
  });
  compare("Unicode spelling of an ASCII id", {
    ...root,
    pens: { K: { lineweight: 0 } },
    layers: { A: { color: 7, pen: "K" } },
  });
  compare("metric", {
    ...root,
    minTextHeight: 2,
    paperUnits: "mm",
    layers: { A: { color: 1 } },
    titleBlocks: { P: { ...title, paper: "A3", layer: "a" } },
  });
  compare("discipline fields, scales and styles", {
    ...base,
    sheetFiles: "sheet-per-file",
    defaultDimensionStyle: "MINE",
    defaultLeaderStyle: "NOTES",
    layers: { TEXT: { color: 7, byDiscipline: { c: { color: 3, pen: "FINE" } } } },
    scales: { "A-100": { label: "A100", ratio: 1234, discipline: "v" } },
    textRoles: { body: { ...role, byDiscipline: { c: { minTextHeight: 0.08, height: 0.08 } } } },
    dimensionStyles: {
      mine: {
        ...style,
        role: "BODY",
        scaleNames: { "a-100": "Company" },
        writing: {
          ft: { precision: 2, units: "architectural", fraction: "stacked", fractionScale: 0.8 },
        },
        byDiscipline: { g: { role: "NOTE", writing: { in: { precision: 4 } } } },
      },
    },
    titleBlocks: {
      firm: {
        ...title,
        fields: {
          NUMBER: { fills: "number", source: "fileName" },
          TITLE: { source: "layoutName" },
        },
      },
    },
  });
  bad("same media with different rotations", {
    ...base,
    titleBlocks: { large: { ...title, paper: "ARCH E1" } },
    sheetFormats: { large: { paper: "ARCH E1 portrait", titleBlock: "large" } },
  });
  compare("paper aliases", {
    ...base,
    titleBlocks: { small: { ...title, paper: "ANSI B", drawingArea: [0.5, 0.5, 16.5, 10.5] } },
    sheetFormats: { small: { paper: "Tabloid", titleBlock: "SMALL" } },
  });
  const own = { ...area, block: "./b.json", blockName: "B" };
  compare("drawing file", { ...base, titleBlocks: { t: own } }, { "./b.json": fragment() });
  compare(
    "string drawing",
    { ...base, titleBlocks: { t: own } },
    { "./b.json": JSON.stringify(fragment()) },
  );
  compare("block draws on a standard layer", {
    ...base,
    titleBlocks: { t: { ...own, block: fragment("G-ANNO-TTLB") } },
  });
  const styled = createDrawing({ units: "in" });
  styled.textStyle({ name: "Title", font: "Arial" });
  styled.block("CHILD", {}, () => styled.text([1, 1], "NOTE", { height: 0.1, style: "Title" }));
  styled.block("B", {}, () => styled.insert("CHILD", [0, 0]));
  const clash = { ...base, titleBlocks: { t: { ...own, block: styled.build() } } };
  bad("inserted text style collides with role", clash);
  compare("text style renamed in role", {
    ...clash,
    textRoles: { title: { ...role, styleName: "FIRM" } },
  });
  bad("different definitions", {
    ...base,
    titleBlocks: {
      a: { ...own, block: fragment() },
      b: { ...own, block: fragment("G-ANNO-TTLB") },
    },
  });
  bad("conflicting xrefs", {
    ...base,
    titleBlocks: { a: title, b: { ...title, xref: { ...xref, path: "other.dwg" } } },
  });
  compare("plain title", {
    ...base,
    titleBlocks: {
      p: {
        ...area,
        block: "tsdraft/title-blocks/plain-arch-d.json",
        blockName: "title block",
        fields: { SHEET: {} },
      },
    },
  });

  const twins = {
    ...root,
    textRoles: { note: role },
    scales: { "b-c": scale, c: scale },
    dimensionStyles: { a: style, "a-b": style },
  };

  bad("generated names", twins);
  const leader = { role: "note", arrowSize: 0.1, landing: 0.2, gap: 0 };

  const leaders = {
    ...root,
    textRoles: { note: role },
    scales: { c: scale },
    leaderStyles: { a: leader },
  };

  compare("leader defaults", leaders);
  bad("leader names", { ...leaders, leaderStyles: { a: leader, "a-c": leader } });

  for (const problem of [
    { precision: 9 },
    { precision: -1 },
    { units: "architectural", suppressZeros: "both" },
    { fraction: "stacked" },
    { units: "architectural", fractionScale: 0.5 },
    { prefix: "<>" },
    { suffix: "{X}" },
  ])
    bad("writing " + JSON.stringify(problem), {
      ...base,
      dimensionStyles: { own: { ...style, writing: { in: { precision: 2, ...problem } } } },
    });
  compare(
    "negative zero and canonical key ordering",
    '{"id":"s","version":"1","paperUnits":"in","minTextHeight":0.1,"linetypes":{"C":{"pattern":[-0,1]}}}',
  );
  compare(
    "duplicate object keys",
    '{"id":"x","id":"s","version":"1","paperUnits":"mm","minTextHeight":1,"layers":{"Z":{"color":1},"Z":{"color":4}}}',
  );
  compare("large layer set", {
    ...root,
    layers: Object.fromEntries(
      Array.from({ length: 2048 }, (_, i) => ["L-" + i, { color: (i % 255) + 1 }]),
    ),
  });
  compare("renamed scale", {
    ...twins,
    dimensionStyles: { a: style, "a-b": { ...style, scaleNames: { C: "ACME" } } },
  });
  bad("explicit name", { ...twins, dimensionStyles: { a: { ...style, layoutName: "A-C" } } });
  bad("cycle through ancestor", { ...base, extends: next });
  bad("changed parent", child, { "./acme.json": { ...parent, minTextHeight: 0.07 } });
  bad("unresolved parent", child, { "./acme.json": root });
  bad("missing parent", child);
  bad("bad parent links", child, { "./acme.json": { ...parent, chain: [null] } });

  for (const value of [null, [], {}, { id: "t", version: "1" }, { ...root, $comment: 3 }])
    bad("shape", value);

  for (const file of [
    "/absolute.ttf",
    "../outside.ttf",
    "a/.. /b.ttf",
    "a//b.ttf",
    "c:/path.ttf",
    "type\\notes.ttf",
    "a\nb.ttf",
    "type.otf",
    "a".repeat(513) + ".ttf",
  ])
    bad("font file", { ...root, fontFiles: [file] });

  for (const [i, fields] of [
    { id: "invalid name" },
    { version: "" },
    { minTextHeight: 1e-20 },
    { fontFiles: Array(65).fill("a.ttf") },
    { layers: { A: { color: 1, colour: 2 } } },
    { layers: { A: { color: 1 }, a: { color: 1 } } },
    { layers: { COOP: { color: 2 }, "co\u00adop": { color: 1 } } },
    { layers: { é: { color: 2 }, "e\u0301": { color: 3 } } },
    { layers: { straße: { color: 1 }, strasse: { color: 2 } } },
    { layers: { 0: { color: 1 } } },
    { layers: { "A,B": { color: 1 } } },
    { layers: { A: { color: 1.5 } } },
    { pens: { p: { lineweight: 0.33 } } },
    { textRoles: { r: { ...role, font: "Ariel" } } },
    { textRoles: { standard: role } },
    { defaultSheetFormat: "missing" },
    { layers: { A: { color: 1, pen: "thin" } } },
    { layers: { A: { color: 1, linetype: "ByLayer" } } },
    { linetypes: { L: { pattern: [1] } } },
    { textRoles: { A: { ...role, byDiscipline: {} } } },
    { titleBlocks: { none: null } },
  ].entries())
    bad("field " + i, { ...root, ...fields });

  for (const [i, fields] of [
    { paperUnits: "mm" },
    { minTextHeight: 0.1 },
    { pens: { fine: null } },
    { dimensionStyles: { dims: null } },
    { dimensionStyles: { mine: { ...style, scaleNames: { unknown: "X" } } } },
    {
      sheetFiles: "sheet-per-file",
      textRoles: { r: { ...role, byDiscipline: { C: { minTextHeight: 0.2 } } } },
    },
    { sheetFormats: { s: { paper: "ARCH C", titleBlock: "plain" } } },
    { sheetFormats: { s: { paper: "ARCH D", titleBlock: "plain", zones: { z: [0, 0, 1, 1] } } } },
  ].entries())
    bad("inherited field " + i, { ...base, ...fields });

  for (const [i, entry] of [
    area,
    own,
    { ...title, layer: "missing" },
    { ...title, drawingArea: [0, 0, 40, 24] },
    { ...title, box: [1, 1, 0, 0] },
    { ...title, fields: { N: {} } },
    { ...title, fields: { DATE: { source: "fileName" } } },
    { ...title, xref: { ...xref, path: "/border.dwg" } },
    { ...title, xref: { ...xref, name: "_ArchTick" } },
    { ...title, xref: { ...xref, path: "test\\M+1F00F" } },
    { ...own, block: fragment("0", "ft") },
    { ...own, block: fragment("X-RED") },
    { ...own, block: fragment(), blockName: "Z" },
    { ...own, block: fragment(), fields: { N: {} } },
    { ...own, block: fragment(), preview: fragment() },
  ].entries())
    bad("title " + i, { ...base, titleBlocks: { t: entry } });
  console.log("standard matched " + valid + " resolved documents and " + invalid + " refusals");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
