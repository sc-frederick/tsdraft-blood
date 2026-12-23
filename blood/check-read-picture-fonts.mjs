// blood build tsdraft.read_fonts_check.main --release --opt 3 -o dist/read-fonts-check
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDrawing,
  readDXF,
  readDWG,
  readPicture,
  readTextFont,
  toDXF,
  toDWG,
  withTextFonts,
} from "../src/index.ts";

const file = "JetBrainsMono-Regular.ttf";
const bytes = readFileSync(new URL("../cli/assets/fonts/" + file, import.meta.url));
const face = readTextFont(file, bytes);
const dir = mkdtempSync(join(tmpdir(), "read-fonts-"));
const binary = join(import.meta.dirname, "dist/read-fonts-check");
let checks = 0;

function equal(name, actual, expected) {
  if (actual === expected) return;
  let i = 0;

  while (i < actual.length && i < expected.length && actual[i] === expected[i]) i++;
  const near = (s) => s.slice(Math.max(i - 45, 0), i + 130);
  assert.fail(name + " at " + i + "\nnative " + near(actual) + "\nsource " + near(expected));
}

function check(name, read, xrefs = {}, use = true) {
  const fonts = use ? [face] : [];
  const measured = withTextFonts(read, fonts);

  const refs = Object.fromEntries(
    Object.entries(xrefs).map(([k, v]) => [k, withTextFonts(v, fonts)]),
  );

  const options = { xrefs: refs, margin: 0 };
  const expected = readPicture(measured, options);
  const request = { read, xrefs, standard: { fontFiles: ["office/" + file, "office/Z.ttf"] } };

  const run = spawnSync(binary, [use ? dir : ""], {
    input: JSON.stringify(request),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 30000,
  });

  assert.equal(run.status, 0, name + " " + run.stderr);
  const result = JSON.parse(run.stdout);
  equal(name, result.model, expected.svg);
  equal(name + " single", result.picture.svg, expected.svg);
  assert.deepEqual(result.picture, JSON.parse(JSON.stringify(expected)), name + " pieces");
  assert.equal(
    result.warnings.filter((x) => x.startsWith("The text style ")).length,
    expected.notes.fonts.length,
    name + " substitutions",
  );

  for (const [key, n] of Object.entries(expected.notes.approximate)) {
    assert.ok(
      result.warnings.some((w) => w.includes("draw " + n + " of " + JSON.stringify(key))),
      name + " " + key,
    );
  }

  for (const sheet of read.layouts) {
    if (!sheet.entities) continue;
    equal(
      name + " " + sheet.name,
      result.layouts[sheet.name],
      readPicture(measured, { ...options, layout: sheet.name }).svg,
    );
  }

  checks++;

  return result.model;
}

function custom(read, changes) {
  return {
    ...read,
    textStyles: read.textStyles.map((s) => (s.name === "LABEL" ? { ...s, ...changes } : s)),
  };
}

async function imported(d) {
  const data = toDXF(d.build()).replace("arial.ttf", file).replace("Arial", face.family);

  return readDXF(data, { geometry: true });
}

try {
  mkdirSync(join(dir, "office"));
  writeFileSync(join(dir, "office", file), bytes);
  writeFileSync(join(dir, "office", "Z.ttf"), bytes);
  const d = createDrawing({ units: "in" });
  d.textStyle({ name: "LABEL", font: "Arial" });
  d.layer("NOTES", { color: 7 }, () => {
    d.text([3, 3], "Dog", { height: 0.73, align: "middle", style: "LABEL" });
    d.text([4, 4], "No. 5", { height: 0.73, align: "right", valign: "bottom", style: "LABEL" });
    d.paragraph("Dog II", { at: [0, 1], height: 0.73, width: 3, style: "LABEL" });
    d.paragraph("A{\\fArial|b1;X}B", { at: [3, 2], height: 0.73, style: "LABEL" });
  });
  d.layout("Sheet", { paper: "ANSI A" }, (s) =>
    s.viewport([0, 0], 10, 8, { center: [3, 2], ratio: 1 }),
  );
  const read = await imported(d);
  assert.match(check("DXF", read), /data-font="JetBrains Mono"/);
  assert.doesNotMatch(check("absent", read, {}, false), /data-font="JetBrains Mono"/);
  const fitted = structuredClone(read);
  const first = fitted.model.entities.find((e) => e.kind === "text");
  Object.assign(first, {
    align: "fit",
    startFrom: "file",
    stored: [0, 2],
    at: [0, 2],
    alignAt: [6, 2],
    widthFactor: 0.9,
    oblique: 8,
  });
  check("fit", fitted);
  Object.assign(first, { align: "aligned", backward: true });
  check("aligned", fitted);
  const small = structuredClone(read);
  const label = small.model.entities.find((e) => e.kind === "text");

  for (const mark of ["¨", "go", "_", "%%d", " end", "∅"]) {
    label.value = mark;
    check("middle " + mark, small);
  }

  const dwg = await readDWG(toDWG(d.build()), { geometry: true });
  check("DWG", custom(dwg, { font: file, family: face.family }));

  for (const [label, fields] of Object.entries({
    family: { font: undefined, family: "jetbrains mono" },
    file: { font: "X:\\fonts\\" + file.toUpperCase(), family: undefined },
    posix: { font: "/files/" + file },
    builtin: { font: "arial.ttf", family: "Arial" },
    mismatch: { font: "other-bold.ttf" },
    duplicate: { font: "Z.ttf" },
    other: { family: "Other Family" },
    big: { bigFont: "extra.shx" },
    glyph: { glyphFile: true },
    shx: { font: "other.shx" },
  }))
    check(label, custom(read, fields));
  const h = createDrawing({ units: "in" });
  h.xref("BASE", "sheet.dwg");
  h.insert("BASE", [1, 1]);
  h.layout("Host", { paper: "ANSI A" }, (s) =>
    s.viewport([0, 0], 10, 8, { center: [3, 2], ratio: 1 }),
  );
  check("xref", await readDXF(toDXF(h.build()), { geometry: true }), { BASE: read });
  const block = createDrawing({ units: "in" });
  block.textStyle({ name: "LABEL", font: "Arial", widthFactor: 0.85, obliqueAngle: 8 });
  block.block("OFFICE", {}, () => {
    block.text([0, 0], "Room", { height: 0.73, style: "LABEL" });
    block.attribute("N", [0, 1], { value: "0", height: 0.73, style: "LABEL" });
  });
  block.insert("OFFICE", [1, 1], { attributes: { N: "9" }, rotation: 25 });
  block.layout("A", { paper: "ANSI A" }, (s) => {
    s.viewport([0, 0], 10, 6, { center: [3, 2], ratio: 1 });
    block.text([0, 7], "SHEET", { height: 0.73, style: "LABEL" });
  });
  check("block, attribute and paper label", await imported(block));
  const tag = createDrawing({ units: "in" });
  tag.textStyle({ name: "LABEL", font: "Arial" });
  tag.leaderStyle({
    name: "TAG",
    textStyle: "LABEL",
    textHeight: 0.73,
    arrowSize: 0.1,
    gap: 0.2,
    landing: 0.4,
  });
  tag.leader("Dog II", { style: "TAG", at: [5, 5], to: [0, 0], side: "above", width: 3 });
  const leader = await imported(tag);
  check("multileader", leader);
  const entity = leader.model.entities.find((e) => e.kind === "multileader");
  entity.roots = [];
  entity.frame = true;
  check("detached multileader", leader);
  console.log(
    checks + " project-font reads matched SVG, fragments, sheets and substitution warnings.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
