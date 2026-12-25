// Compare parts of the standalone command with the TypeScript they follow, on more inputs than its
// whole reports reach. blood/command-parts-check.blood answers every question in one process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import permit, { xrefs as permitRefs } from "../examples/plan-set/set.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import * as shower from "../examples/shower/shower.ts";
import site from "../examples/site-plan.ts";
import { brief, BRIEF_DIAGNOSTICS } from "../cli/src/brief.ts";
import { checkOutput } from "../cli/src/brief-check.ts";
import { PNG_SKIPPED } from "../cli/src/brief-constants.ts";
import { LOG_LIMIT, programResult, renderResult } from "../cli/src/brief-mcp.ts";
import { cliOptions, parseCli } from "../cli/src/cli-options.ts";
import { docs, sizesFromReport } from "../cli/src/docs.ts";
import { capHeight } from "../cli/src/font-metadata.ts";
import { fitted, framed } from "../cli/src/framed.ts";
import { renderInput, routeMcp } from "../cli/src/mcp-protocol.ts";
import { without } from "../cli/src/omit.ts";
import { pngInput } from "../cli/src/png-input.ts";
import { layoutFile, pictureTwin, sheetStem } from "../cli/src/sheet-names.ts";
import { sheetCoverage } from "../cli/src/sheet-coverage.ts";
import { workbookCrop } from "../cli/src/workbooks.ts";
import { aboutEntity, farFromOrigin } from "../cli/src/worker/diagnostics.ts";
import { drawnOf, givenDrawings } from "../cli/src/worker/exports.ts";
import { collect } from "../cli/src/worker/imports.ts";
import { pageFiles, rasterFiles } from "../cli/src/worker/picture-files.ts";
import { layoutSummaries, textSizes, xrefSummaries } from "../cli/src/worker/summaries.ts";
import { grayPng, pdfPage } from "../cli/test/pixels.ts";
import { isObjectOrArray } from "../src/guards.ts";
import * as library from "../src/index.ts";
import { rasterSamples } from "./check-raster-samples.mjs";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/command-parts-check"));

const face = new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url);
const questions = [];

/** A value without its undefined fields. A zero keeps its sign. */
function plain(value) {
  if (Array.isArray(value)) return value.map(plain);

  if (!isObjectOrArray(value)) return value ?? null;
  const fields = Object.entries(value).filter(([, field]) => field !== undefined);

  return Object.fromEntries(fields.map(([key, field]) => [key, plain(field)]));
}

/** What Blood has to answer. `read` turns its JSON into what TypeScript gives. */
function ask(part, input, expected, label = "", read = (answer) => answer) {
  const line = JSON.stringify({ ...input, part });
  questions.push({ line, expected, label: part + " " + (label || line.slice(0, 240)), read });
}

function compareAll() {
  const input = questions.map(({ line }) => line).join("\n");
  const run = spawnSync(binary, { input, encoding: "utf8", maxBuffer: 256 << 20 });

  if (run.error) throw run.error;
  assert.equal(run.status, 0, run.stderr);
  const answers = run.stdout.split("\n");
  assert.equal(answers.pop(), "");
  assert.equal(answers.length, questions.length);

  for (const [i, { expected, label, read }] of questions.entries())
    assert.deepEqual(read(JSON.parse(answers[i])), expected, label);
}

const word = new DataView(new ArrayBuffer(8));

function number(bits) {
  word.setBigUint64(0, BigInt(bits));

  return word.getFloat64(0);
}

/** A drawing's fields as JSON text keeps them, with their order. */
const ordered = (value) => JSON.stringify(value);

function options() {
  const stages = ["command", "timeout", "drawing", "xrefs", "near", "within"];

  function compare(args) {
    let parsed;

    try {
      parsed = parseCli(args);
    } catch (error) {
      assert.ok(error instanceof TypeError);
      ask("parse", { args }, null);

      return;
    }

    // The first of an option's repeats decides its place.
    ask("parse", { args }, ordered(parsed), "", ordered);

    for (const stage of stages)
      ask("stage", { stage, ...parsed }, plain(cliOptions(stage, parsed)), stage + " " + args);
  }

  for (const args of [
    [],
    ["--help"],
    ["-h"],
    ["-hh"],
    ["render", "--help", "--pdf", "--view", "0,1,2,3"],
    ["dev", "sheet.ts", "--port", "5000", "--timeout", "10000", "--draw-no-plot"],
    [
      "render",
      "sheet.ts",
      "--out=out",
      "--drawing-json",
      "--dxf",
      "plan.dxf",
      "--brief",
      "--check",
      "--width=901",
      "--view",
      "-1,-2,1,2",
      "--layout=Main",
    ],
    [
      "render",
      "sheet.ts",
      "--ratio",
      "240",
      "--over",
      "A.DXF",
      "--over-skip",
      " foo, ,β, \u00a0,foo",
      "--leader-layers= L1,L2 ",
    ],
    [
      "shows",
      "plan.dwg",
      "--near",
      "-.5,+4",
      "--within",
      "-",
      "--sheet",
      "North",
      "--xref",
      "a=ref.dwg",
      "--xref=b=c=d.dxf",
    ],
    ["shows", "a", "--xref=a=a", "--xref=bad", "--xref=c=d", "--near=oops"],
    ["shows", "a", "--xref==file"],
    ["shows", "a", "--xref=name="],
    ["write", "a.ts", "b.ts", "--in-place", "--root=.", "--reader", "a"],
    ["docs", "TeXt-SiZeS", "a.json"],
    ["docs", "topic", "extra"],
    ["docs", "topic", "--brief"],
    ["feedback", "mode", "on"],
    ["feedback", "list", "--json"],
    ["feedback", "--kind=bug", "--subject=plan", "--actual=", "--workaround=x", "--expected", "α"],
    ["feedback", "list", "--expected=x", "--kind", "bug"],
    ["feedback", "--json"],
    ["feedback", "--pdf", "--in-place", "--out=x"],
    ["mcp"],
    ["mcp", "extra"],
    ["mcp", "--kind=a"],
    ["render", "--", "-acme", "--view", "-1,2,3,4", "--", "-h"],
    ["--view", "-1,1,4,5", "render", "sheet.ts", "--view=1,2,3,4"],
    ["--", "--near", "3,2", "--view", "--near", "0,4"],
    ["--near", "-.", "--", "--near"],
    ["-", "--out", "-", "--width=3", "--out=", "--width", "4", "--out=last"],
    ["--no-help"],
    ["--h"],
    ["--unknown"],
    ["-v"],
    ["-hV"],
    ["--help=true"],
    ["--brief="],
    ["--width"],
    ["--near", "--view", "1,2,3,4"],
    ["--width", "-1"],
    ["--layout", "--"],
    ["--view", "-.5,1"],
    ["render", "sheet.ts", "--pdf", "--draw-no-plot", "--view=bad"],
    ["render", "sheet.ts", "--over-skip=all", "--width=0"],
    ["render", "p", "--over=a.dxf."],
    ["render", "sheet.ts", "--port=4", "--width=bad"],
    ["render", "sheet.ts", "--layout=paper"],
    ["shows", "a", "b", "--port=1"],
    ["shows", "a", "--sheet=s", "--layout=p", "--within=0"],
    ["dev", "a", "b", "--timeout=bad", "--width=0"],
    ["dev", "a", "--width=0", "--out=o"],
    ["write", "--width=0"],
    ["write", "a", "--layout=a", "--width=2"],
    ["render", "a", "--in-place", "--root=."],
    ["--xref=base=a", "--xref=ref=b", "--xref=base=c", "--", "--xref=other"],
    ["--out", "--view", "-1,2,3,4"],
    ["--", "-2", "--help"],
    ["--out=-h"],
    ["--pdf", "--pdf"],
  ])
    compare(args);

  for (const n of [
    "",
    " ",
    "\u00a0+1.5\ufeff",
    "1.",
    "+.2",
    "-0",
    "-.25",
    "1e2",
    "1e-7",
    "1e999",
    "1e-999",
    "NaN",
    "Infinity",
    "-Infinity",
    "0x10",
    "0b11",
    "0o10",
    "-0x8",
    "1_000",
    "1,2",
    "١",
    "1e+",
    "65535",
    "65536",
    "2147483647",
    "2147483648",
    "1000000",
    "0.01",
    "0.0099",
    "9007199254740993",
    "5e-324",
  ]) {
    compare(["dev", "a", "--port=" + n, "--timeout=" + n, "--within=" + n]);
    compare(["render", "b", "--width=" + n, "--near=" + n + ",0"]);
    compare(["render", "c", "--view=" + n + ",0,1,10"]);
    compare(["render", "d", "--ratio=" + n]);
  }

  compare(["shows", "x".repeat(70000)]);

  let seed = 4581;

  function pick(values) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return values[seed % values.length];
  }

  const commands = ["dev", "render", "shows", "write", "feedback", "mcp", "docs"];

  const tokens = [
    "",
    "a",
    "-",
    "--",
    "-h",
    "-hh",
    "--help",
    "--no-help",
    "--near",
    "-2,3",
    "--view",
    "0,1,2,3",
    "--width=7",
    "--new",
    "--out",
    "--pdf",
    "--port",
    "--xref=x=y",
    "--xref=a=b",
    "--layout=xx",
    "--sheet",
    "--draw-no-plot",
    "--over=plan.dxf",
    "--kind=a",
    "--brief",
    "--check",
    "--root",
    "--json",
    "--timeout=0",
    "--dxf",
    "--within=1",
  ];

  for (let i = 0; i < 360; i++) {
    const args = [pick(commands)];
    const count = pick([1, 2, 3, 4, 5, 6, 7]);

    for (let j = 0; j < count; j++) args.push(pick(tokens));
    compare(args);
  }
}

function books() {
  const guide = readFileSync(new URL("../docs/guide.md", import.meta.url), "utf8");
  const builder = readFileSync(new URL("../dist/builder.md", import.meta.url), "utf8");
  const command = readFileSync(new URL("../docs/command.md", import.meta.url), "utf8");

  const topics = new Set([
    undefined,
    "guide",
    "Command",
    "TEXT-SIZES",
    "line",
    "sheet.titleBlock",
    "createDrawing",
    "",
    "???",
    "###",
    "../package.json",
    "text sizes",
    "d.line(from)",
    "the-builder's-calls",
    "   D...LINE!",
    "SETUP",
    "the builder’s calls",
    "Guİde",
  ]);

  for (const match of guide.matchAll(/^## (.*)$/gm)) topics.add(match[1]);

  for (const match of builder.matchAll(/^## ([^(]+)/gm)) {
    topics.add(match[1]);
    topics.add(match[1].replace(/^(?:d|sheet)\./, ""));
  }

  for (const line of docs().split("\n")) {
    if (line.startsWith("  ")) topics.add(line.slice(2));
  }

  for (const topic of topics)
    ask("docs", { topic, guide, builder, command }, docs(topic) ?? null, String(topic));

  // Preserve whole-file bytes, heading precedence, prefix matching and
  // end-of-section whitespace. A heading with no LF uses slice(3,-1).
  const custom = {
    guide:
      "\uFEFFignored ## not a heading\r\n## Line\r\nfirst\r\n### a note\t\u00a0\n## Line\nsecond\u2028## Kit\u2029## İD\nend  \n",
    builder: "## d.line(x)\nthird\n## sheet.titleBlock(t)\nlast\n## EndX",
  };

  for (const [topic, answer] of [
    ["guide", custom.guide],
    ["line", "## Line\r\nfirst\r\n### a note\n"],
    ["d.line", "## d.line(x)\nthird\n"],
    ["titleblock", "## sheet.titleBlock(t)\nlast\n"],
    ["not-a-heading", null],
    ["kit", "## \u212Ait\n"],
    ["i-d", "## İD\nend\n"],
    ["id", null],
    ["end", "## EndX\n"],
  ])
    ask("docs", { topic, ...custom }, answer, topic);

  for (const body of ["", "abc", "four", "\uFEFF# topic\n", "x".repeat(70000)])
    ask("docs", { topic: "guide", guide: body }, body);
}

function reports(dir) {
  const file = join(dir, "report.json");

  const base = {
    minimum: 2.5,
    paperUnits: "mm",
    model: [
      { ratio: 80, height: 0.2 },
      { ratio: 40, height: 0.1 },
      { ratio: 40, height: 0.1 },
    ],
  };

  const drawing = { units: "m", standard: { id: "office", checked: true }, textSizes: base };

  function raw(report) {
    writeFileSync(file, report);
    ask("sizes", { report }, sizesFromReport(file) ?? null);
  }

  function report(change = {}, sizes = {}) {
    raw(JSON.stringify({ drawing: { ...drawing, textSizes: { ...base, ...sizes }, ...change } }));
  }

  for (const units of ["in", "ft", "mm", "cm", "m"]) {
    report({ units });
    report({ units, standard: null }, { model: [], paperUnits: "in", minimum: 3 / 32 });
    report({ units }, { issueSize: "half", issuedMinimum: 1.25 });
    report({ units }, { issueSize: "full", issuedMinimum: 2.5 });
  }

  for (const minimum of [
    Number.MIN_VALUE,
    1e-7,
    1e-6,
    1.25e-5,
    0.12345678901234566,
    1e20,
    1e21,
    1.2345e24,
    Number.MAX_VALUE,
  ]) {
    report(
      { standard: null },
      {
        minimum,
        issueSize: "half",
        issuedMinimum: minimum / 2,
        model: [{ ratio: minimum, height: minimum }],
      },
    );
  }

  for (const standard of [
    undefined,
    false,
    0,
    [],
    {},
    { checked: 1 },
    { checked: false },
    { checked: "true" },
  ])
    report({ standard });

  for (const units of [undefined, "IN", "", false, {}, null]) report({ units });

  for (const textSizes of [[], undefined, null, "wrong"]) report({ textSizes });

  for (const paperUnits of [undefined, "ft", "cm", false, null]) report({}, { paperUnits });

  for (const missing of [0, -1, undefined, null, "2", false, [], {}]) {
    report({}, { minimum: missing });
    report({}, { model: [{ ratio: missing, height: 2 }] });
    report({}, { model: [...base.model, { ratio: 2, height: missing }] });
  }

  for (const model of [null, undefined, {}, false, [null], [1], [[]], ["oops"]])
    report({}, { model });

  for (const pair of [
    { issueSize: "half" },
    { issuedMinimum: 1.25 },
    { issueSize: null, issuedMinimum: null },
    { issueSize: "quarter", issuedMinimum: 0.625 },
    { issueSize: "full", issuedMinimum: 1.25 },
    { issueSize: "half", issuedMinimum: 1.2500000000000002 },
    { issueSize: "half", issuedMinimum: "1.25" },
  ])
    report({}, pair);

  for (const bad of [
    "",
    "null",
    "[]",
    "{}",
    "1",
    "export default {}",
    "{",
    '{"drawing":null}',
    "\uFEFF" + JSON.stringify({ drawing }),
  ])
    raw(bad);
  const valid = JSON.stringify({ drawing });
  raw(valid.replace('"minimum":2.5', '"minimum":1e400'));
  raw(valid.replace('"minimum":2.5', '"minimum":1e-400'));
  raw(valid.replace('"minimum":2.5', '"minimum":false,"minim\\u0075m":2.5'));
  raw(valid.replace('"minimum":2.5', '"minimum":2.5,"minimum":null'));
  raw(valid.replace('"drawing":', '"ignored":"\\ud800","drawing":'));
  raw(valid.replace('"drawing":', '"ignored":1e400,"drawing":'));
  report(
    {},
    { model: Array.from({ length: 5000 }, (_, i) => ({ ratio: i + 1, height: (i + 1) / 32 })) },
  );
}

function frames() {
  const corner = (at) => at.map(number);
  const sizes = ({ width, across, down }) => [width, across, down];

  function far(min, max, svg, width, older) {
    const [warning] = farFromOrigin(min, max, svg, width, older);
    ask("far", { min, max, svg, width: width ?? 1600, older }, warning?.message ?? null);
  }

  function compare(svg, width = 1600) {
    const { min, max, svg: shown } = framed(svg);
    ask("frame", { svg }, [shown, min, max], "", ([text, low, high]) => [
      text,
      corner(low),
      corner(high),
    ]);
    ask("fit", { svg, width }, sizes(fitted(svg, width)), "", corner);

    for (const older of [false, true]) far(min, max, shown, width, older);
  }

  const drawing = library.createDrawing().line([-0.25, 1], [6.5, 100]).build();
  compare(library.toSVG(drawing, { margin: 0 }));
  compare(library.toSVG(drawing, { margin: 0, background: [255, 255, 255] }));

  for (const box of [
    "0 0 0.1 0.05",
    "-0 -0 1 1",
    "-0.0000004 0.0000005 1.0000005 1.0000015",
    "37496366 -4 10 4",
    "900000 0 100 400",
    "-1e20 1e21 10 20",
    "1.2345678912345678e30 -123 1e-7 2e-8",
    "0 0 1 16000000",
    "0 0 1 16000001",
    "0 0 2 1000",
  ]) {
    compare('<svg viewBox="' + box + '"></svg>');
  }

  const rect = '<rect data-background="" x="0" y="0" width="1" height="2" fill="#fff"/>';
  const svg = '<svg viewBox="0 0 1 2">';
  compare(svg + rect + rect + "<text>π &amp; 🌏</text></svg>", 12.75);
  compare(svg + "a".repeat(1 << 20) + "</svg>", 0);

  for (const [reach, across, width, older] of [
    [4294967295.999999, 819200, undefined, undefined],
    [4294967296, 819200, 1600, false],
    [900000.5, 116, 1600, false],
    [37496366.4, 10.4, 1600, true],
    [1e22, 1e-8, 200, true],
    [1e90, 1e40, 1600, false],
  ])
    far([-reach, -0], [0, 1], '<svg viewBox="0 0 ' + across + ' 1"/>', width, older);

  // TypeScript leaves these as they are or gives a picture no size.
  for (const source of ["<svg/>", '<svg viewBox="1 2"/>', '<svg viewBox="0 0 bad 2"/>']) {
    ask("frame", { svg: source }, null);
    ask("fit", { svg: source, width: 40 }, null);
  }
}

function base(fields = {}) {
  return {
    format: 0,
    dxf: "R2018",
    units: "in",
    layers: [{ name: "0", color: 7 }],
    entities: [],
    ...fields,
  };
}

function insert(block) {
  return { kind: "insert", layer: "0", at: [0, 0], block };
}

function ref(name, attach = false, path = name + ".dwg") {
  return { name, attach, path };
}

function scales() {
  const sheets = [
    { viewports: [{ ratio: 240 }, { ratio: 0.75 }, { ratio: 240 }] },
    { viewports: [{ ratio: 12.125 }, { ratio: 10 }] },
  ];

  function check(...args) {
    const [units, layouts, ratio, paperUnits, minimum, issueSize] = args;

    ask(
      "scales",
      { units, layouts, ratio, paperUnits, minimum, issueSize },
      plain(textSizes(library, ...args)),
    );
  }

  for (const units of ["in", "ft", "mm", "cm", "m"]) {
    for (const paper of ["in", "mm"]) {
      for (const issue of [undefined, "full", "half", "preview"]) {
        for (const ratio of [undefined, 240, 12, 1 / 3, 0, -2, 1e105, 1e-12]) {
          check(units, sheets, ratio, paper, paper === "mm" ? 2.75 : 3 / 32, issue);
        }
      }
    }
  }

  for (const minimum of [undefined, 0, -1, 1e-12, 1e99])
    check("m", sheets, 40, "mm", minimum, "half");
  check("unknown", [], undefined, "in", 1, undefined);
  check("unknown", sheets, undefined, "in", 1, undefined);
  check("in", [], undefined, "in", 0.1, undefined);
  check("in", sheets, 1, "cm", 1, undefined);
  check("in", [{ viewports: [{ ratio: 0 }] }], 1, "mm", 1, undefined);
}

function references() {
  function check(name, model, refs, stored = refs, options = {}) {
    const given = givenDrawings(library, model, refs, []);
    const expected = xrefSummaries(library, model, given);
    const layouts = layoutSummaries(library, model);
    const standard = options.standard;

    const sizes =
      options.textSizes === false
        ? undefined
        : textSizes(
            library,
            model.units,
            layouts,
            options.ratio,
            standard?.paperUnits ?? options.paperUnits ?? "in",
            standard?.minTextHeight ?? options.minimum ?? 3 / 32,
            standard?.issueSize ?? options.issueSize,
          );

    ask(
      "listed",
      { model, refs: stored, summaries: { layouts }, options },
      plain({ xrefs: expected, textSizes: sizes }),
      name,
    );

    return expected;
  }

  check("permit", permit, permitRefs);

  for (const [name, drawing] of Object.entries({
    site,
    kitchen,
    shower: shower.default,
    surface: shower.makeShower(true),
  })) {
    check(
      name,
      drawing,
      {},
      {},
      { ratio: 48, standard: { paperUnits: "mm", minTextHeight: 2.75, issueSize: "half" } },
    );
  }

  const extra = base({ units: "cm" });
  const sheet = { name: "Sheet", paper: "ANSI A", viewports: [], entities: [insert("NOTE")] };

  const detail = base({
    units: "ft",
    xrefs: [ref("NOTE", true), ref("OVERLAY")],
    blocks: [
      { name: "Unused", entities: [insert("NOTE")] },
      { name: "Sub", entities: [insert("NOTE"), insert("note")] },
      { name: "Top", entities: [insert("SUB")] },
    ],
    entities: [insert("Top"), insert("top"), insert("Sub"), insert("NOTE"), insert("OVERLAY")],
    layouts: [sheet],
  });

  const host = base({
    xrefs: [ref("Main"), ref("Alias"), ref("Bad"), ref("Missing")],
    blocks: [{ name: "Never", entities: [insert("main")] }],
    entities: [insert("Main"), insert("MAIN")],
    layouts: [{ ...sheet, entities: [insert("Main")] }],
  });

  const file = { drawing: detail, xrefs: { note: extra, OVERLAY: extra } };
  const bad = base({ units: "mm", entities: [insert("UNDEFINED")] });
  const files = { main: file, Alias: detail, Bad: bad };
  const rows = check("nested and refused", host, files, files, { textSizes: false });
  assert.equal(rows[0].inserts, 4);
  assert.equal(rows[0].xrefs[0].inserts, 3);
  assert.equal(rows[0].xrefs[0].shown, true);
  assert.equal(rows[0].xrefs[1].shown, false);
  assert.equal(rows[1].xrefs[0].shown, false);
  assert.equal(rows[2].shown, false);
  assert.equal(rows[2].units, "mm");
  assert.equal(rows[3].units, null);

  check("path aliases", host, { Main: file, Alias: file }, { "Main.dwg": file, "Alias.dwg": file });
  check("name wins", host, { Main: extra }, { "Main.dwg": detail, main: extra });
  check(
    "shadowed name",
    base({
      blocks: [{ name: "Main", entities: [] }],
      xrefs: [ref("main")],
      entities: [insert("MAIN")],
    }),
    { MAIN: file },
  );
  check("name with no prototype", base({ xrefs: [ref("__proto__")] }), { ["__proto__"]: extra });

  let linked = extra;

  for (let i = 0; i < 18; i++) {
    linked = { drawing: base({ xrefs: [ref("NEXT", true)] }), xrefs: { NEXT: linked } };
  }

  check("attachment depth", host, { Main: linked });

  const many = {
    ...file,
    xrefs: {
      ...file.xrefs,
      ...Object.fromEntries(Array.from({ length: 4096 }, (_, i) => ["unset" + i, null])),
    },
  };

  check("lookup limit", host, { Main: many, Alias: file });
}

function pictured(entities, fields = {}) {
  return {
    format: 0,
    dxf: "R2018",
    units: "in",
    layers: [{ name: "0", color: 7 }],
    entities,
    ...fields,
  };
}

function image(path, pixels = [2, 2]) {
  return { kind: "image", path, pixels, layer: "0", at: [0, 0], width: 1, height: 1 };
}

function page(path, pageSize = [11, 8.5], number) {
  return { kind: "underlay", path, pageSize, layer: "0", at: [0, 0], page: number };
}

// Only the reference worker reads these temporary files. Blood receives the
// same bytes and measurements in the explicit maps used by render --assets.
function fixtures(dir) {
  const files = { images: {}, underlays: {}, pageSizes: {} };

  function save(path, data) {
    writeFileSync(join(dir, path), data);

    return Buffer.from(data).toString("base64");
  }

  function pdf(path, data, picture) {
    save(path, data);
    const size = library.pdfPageSize(Buffer.from(data), 1);
    files.pageSizes[path] = size ? { 1: size } : {};

    if (picture) files.underlays[path] = { 1: save(path + ".page1.png", picture) };
  }

  files.images["aerial.png"] = save("aerial.png", grayPng(2, 2));
  files.images["broken.png"] = save("broken.png", "broken");
  const arch = pdfPage(792, 612);
  pdf("arch.pdf", arch, grayPng(110, 85));
  files.underlays["arch.pdf"][9] = save("arch.pdf.page9.png", grayPng(110, 85));
  pdf("unreadable.pdf", "bad PDF", grayPng(32, 32));
  pdf("blank.pdf", arch);
  pdf("broken.pdf", arch, "bad PNG");
  pdf("shape.pdf", arch, grayPng(85, 110));

  return files;
}

function mediaNotes(d, refs, file) {
  const budget = { total: 0 };
  const notes = [];

  function check(model, path, name) {
    notes.push(...rasterFiles(library, model, path, budget, name).diagnostics);
    notes.push(...pageFiles(library, model, path, budget).diagnostics);

    return {};
  }

  check(d, file);
  drawnOf(givenDrawings(library, d, refs, []), dirname(file), check);

  return notes;
}

function media(root) {
  const dir = join(root, "media");
  const file = join(dir, "plan.ts");
  mkdirSync(dir);
  collect([]);

  try {
    const files = fixtures(dir);

    function compare(drawing, refs = {}) {
      const notes = mediaNotes(drawing, refs, file);
      ask("media", { drawing, refs, assets: files, file }, plain(notes));

      return notes;
    }

    compare(pictured([image("aerial.png"), page("arch.pdf")]));

    const notes = compare(
      pictured([
        page("arch.pdf"),
        page("arch.pdf", [8.5, 11]),
        page("arch.pdf", [8.5, 11]),
        page("arch.pdf", [11, 8.5], "9"),
      ]),
    );

    assert.deepEqual(
      notes.map((d) => d.severity),
      ["error", "warning"],
    );
    compare(
      pictured(
        [
          page("unreadable.pdf"),
          image("broken.png"),
          page("broken.pdf"),
          page("shape.pdf"),
          image("aerial.png", [3, 2]),
          page("blank.pdf"),
          page("gone.pdf"),
          page("gone.pdf", [1, 1], "2"),
          image("/skip.png"),
          page("D:/skip.pdf"),
        ],
        {
          layouts: [{ entities: [image("sheets\\missing.png"), page("blank.pdf")] }],
          blocks: [{ entities: [image("broken.png"), page("broken.pdf"), image("block.png")] }],
        },
      ),
    );

    const sub = join(dir, "civil");
    mkdirSync(sub);
    const baseFiles = fixtures(sub);

    const base = pictured([image("aerial.png", [3, 3]), page("arch.pdf", [9, 6])], {
      xrefs: [
        { name: "DETAIL", path: "../detail.dwg", attach: true },
        { name: "OVERLAY", path: "overlay.dwg" },
      ],
    });

    const host = pictured([image("aerial.png")], {
      xrefs: [
        { name: "OTHER", path: "other.dwg" },
        { name: "BASE", path: "civil/base.dwg" },
      ],
    });

    const nested = compare(host, {
      base: {
        drawing: base,
        ...baseFiles,
        xrefs: {
          detail: pictured([image("marker.png")]),
          OVERLAY: pictured([image("hidden.png")]),
        },
      },
      OTHER: pictured([image("other.png")]),
      unused: pictured([image("unused.png")]),
    });

    assert.equal(nested.length, 4);
    assert.match(nested[0].message, /of the xref "BASE"/);
    assert.match(nested[2].message, /of the xref "DETAIL"/);
    assert.match(nested[3].message, /of the xref "OTHER"/);

    // Exercise the bounded retry with a report larger than the first buffer.
    const many = pictured(Array.from({ length: 450 }, (_, i) => image("missing-" + i + ".png")));
    assert.equal(compare(many).length, 450);
  } finally {
    collect(undefined);
  }
}

const sample = { kind: "line", layer: "0", from: [-3.25, 0], to: [5, 2.5] };
const circle = { kind: "circle", layer: "Hidden", center: [3, 4], radius: 1 };

const recovered = {
  format: 0,
  units: "in",
  dxf: "R2018",
  layers: [
    { name: "0", color: 7 },
    { name: "Hidden", color: 2, off: true, frozen: true, plot: false },
  ],
  entities: [sample, circle],
};

const block = { name: "B", base: [0, 0], entities: [sample, circle] };

const viewport = {
  corner: [1.2345678, 1],
  width: 5,
  height: 4,
  layer: "Hidden",
  center: [0, 0],
  ratio: 7.5,
};

const layout = {
  name: "A",
  paper: "ANSI A",
  entities: [sample, circle],
  viewports: [viewport, { ...viewport, ratio: 0 }],
};

const found = (details, severity = "error") => ({
  severity,
  rule: "format",
  message: "test",
  ...details,
});

function omitted() {
  function recover(drawing, paths) {
    const kept = without(drawing, new Set(paths));
    ask("without", { drawing, items: paths }, ordered(kept), "", ordered);

    return kept;
  }

  function annotate(drawing, diagnostics, refs = {}) {
    const expected = [...diagnostics]
      .sort((a, b) => Number(a.severity === "warning") - Number(b.severity === "warning"))
      .map((d) => aboutEntity(library, drawing, refs, d));

    ask("linted", { drawing, diagnostics, refs }, plain(expected));
  }

  const invalid = {
    ...recovered,
    entities: [null, sample, circle],
    linetypes: [{}, {}],
    patterns: [1],
    linetypeScale: 2,
    textStyles: [null, {}],
    dimensionStyles: [1, 2],
    leaderStyles: {},
    tableStyles: [1],
    xrefs: [1, 2],
    blocks: [null, { ...block, attributes: [{ tag: "A" }, null] }, block],
    layouts: [{ ...layout, links: [null, {}] }, layout],
    extra: { name: "retained" },
  };

  recover(invalid, [
    "entities[0]",
    "layers[1]",
    "blocks[0]",
    "blocks[1].entities[0]",
    "blocks[1].attributes[1]",
    "blocks[2].attributes",
    "layouts[0].links[0]",
    "layouts[0].viewports[1]",
    "layouts[0].entities[1]",
    "layouts[1].entities",
    "layouts[1].links",
    "linetypes[1]",
    "linetypeScale",
    "patterns",
    "textStyles[0]",
    "dimensionStyles",
    "tableStyles",
    "xrefs[1]",
  ]);

  recover(invalid, [
    "entities",
    "layers",
    "blocks",
    "layouts",
    "linetypes",
    "patterns",
    "xrefs",
    "textStyles",
    "leaderStyles",
  ]);
  recover(
    { layers: null, entities: {}, blocks: [{ attributes: null }], layouts: [{ links: false }] },
    [],
  );
  recover({ ...recovered, entities: [sample, sample], layouts: [layout] }, [
    "entities[01]",
    "layouts[1]",
    "layers[-1]",
  ]);
  const partial = { ...recovered, entities: [{ kind: "circle", layer: "0", radius: 1 }, sample] };
  const issues = library.lint(partial);
  const paths = issues.flatMap((d) => (d.severity === "error" && d.item ? [d.item] : []));
  assert.deepEqual(paths, ["entities[0]"]);
  const shown = recover(partial, paths);
  const at = { file: "/tmp/my plan.ts", line: 4, column: 3 };
  const warning = found({ entity: 1, call: at, layer: "stale" }, "warning");
  annotate(shown, [warning, ...issues]);

  const insert = {
    kind: "insert",
    layer: "0",
    block: "B",
    at: [10, 12],
    scale: [2, 1],
    rotation: 30,
  };

  const complete = {
    ...recovered,
    entities: [sample, circle, insert],
    blocks: [block],
    layouts: [layout],
  };

  const unmatched = found({ entity: 0, block: "b" });

  annotate(complete, [
    found({ entity: 1 }, "warning"),
    found({ viewport: 0, layout: "A" }),
    found({ viewport: 1, layout: "A" }),
    found({ entity: 1, layout: "A" }),
    found({ entity: 0, block: "B" }),
    found({ entity: 2 }),
    found({ entity: 2 }, "warning"),
    found({ entity: 0 }),
    unmatched,
    found({ entity: 10 }),
    found({}),
  ]);

  const { layer: _layer, ...bareViewport } = viewport;
  annotate({ ...recovered, layouts: [{ ...layout, viewports: [bareViewport] }] }, [
    found({ viewport: 0, layout: "A" }),
  ]);
  const nested = recover(complete, ["blocks[0].entities[0]", "layouts[0].entities[1]"]);
  annotate(nested, [
    found({ entity: 0, block: "B" }),
    found({ entity: 1, block: "B" }),
    found({ entity: 1, layout: "A" }),
    found({ entity: 0, layout: "A" }),
    found({ entity: 1 }),
  ]);
  const xref = { ...recovered, xrefs: [{ name: "B", path: "site.dwg" }], entities: [insert] };
  annotate(xref, [found({ entity: 0 })], { B: recovered });
  annotate(xref, [found({ entity: 0 })]);
  const builder = library.createDrawing();
  builder.text([2.25, 1], "SEE DETAIL", { height: 0.25, rotation: 15 });
  builder.polyline(
    [
      [0, 0],
      [4, 1],
      [5, 8],
    ],
    false,
  );
  builder.arc([1, 3], 5, 30, 125);
  builder.dimensionStyle({
    name: "D",
    textHeight: 0.125,
    arrowSize: 0.1,
    extensionOffset: 0.04,
    extensionBeyond: 0.08,
    textGap: 0.04,
    precision: 3,
  });
  builder.linearDimension([0, 0], [12, 0], [0, -1], { style: "D" });
  const model = builder.build();
  annotate(
    model,
    model.entities.map((_, entity) => found({ entity })),
  );
}

function names() {
  for (const folder of [undefined, "", "/Drawings/北", "İ/Σ"]) {
    const taken = new Set();

    for (const name of ["Plan", "plan", "AΣ"]) {
      for (const layout of [
        "Sheet",
        "sheet",
        "SHEET-2",
        "sheet",
        "A.B",
        "A B",
        "😀",
        "__",
        "a/b",
        "a*b",
        "",
        "😀",
        "A&B-02",
        "X".repeat(5000),
      ]) {
        const at = folder === undefined ? "" : folder + "/";
        const prefix = (at + name + ".layout-").toLowerCase();
        const before = [...taken];

        const stem =
          folder === undefined
            ? layoutFile(name, layout, taken)
            : sheetStem(folder, name, layout, taken);

        ask("stem", { name, layout, prefix, taken: before }, stem);
      }
    }
  }

  for (const other of [
    "PLAN.DXF",
    "plan.js",
    "pLan.ctsx",
    "plan.jsx",
    "plan.mjs",
    "plan.mTsX",
    "plan.dwg",
    "plan.ts.bak",
    "plan.DwG2",
    "plan.png",
    "plan",
    "plan.txt",
    ".ts",
  ]) {
    const others = ["plan.dxf", "sheet.ts", other];

    for (const stem of ["Plan", ".ts"]) {
      ask(
        "twin",
        {
          own: "plan.dxf",
          stem: stem.toLowerCase(),
          others: others.map((name) => name.toLowerCase()),
        },
        pictureTwin("plan.dxf", stem, others),
      );
    }
  }
}

function workbooks() {
  const crop = (svg, frame) =>
    ask("crop", { svg, ...frame }, "crop:" + workbookCrop(svg, frame), svg.slice(0, 80));

  function refuse(svg, frame) {
    let problem;
    assert.throws(
      () => workbookCrop(svg, frame),
      (error) => {
        problem = error.message;

        return /has no usable frame on the sheet/.test(problem);
      },
    );
    ask("crop", { svg, ...frame }, { problem }, "", JSON.parse);
  }

  const svg = '<svg viewBox="old"><image href="data:image/png;base64,AAAA"/></svg>';

  for (const box of [
    [0, -12, 1, 0],
    [3, 5, 3, 105],
    [-191, -2, 1000, -2],
    [4.3, 2.4, 3, 3.6],
    [-0, -0, 20.1, 1.03],
    [1e-12, -1e-8, 5e-7, 1e-6],
    [-1e21, 0, 1e22, 1e21],
    [0, 0, 1.5e308, 1],
    [0, 0, Number.MIN_VALUE, 0],
  ]) {
    const frame = { box, handle: "aF0c" };

    for (const text of [
      svg,
      "",
      "<svg/>",
      "\ufeff🖋" + svg + svg,
      'viewBox=""' + svg,
      "<svg viewBox='a'></svg>",
      'viewBox="unclosed',
    ])
      crop(text, frame);
  }

  const frame = { handle: "00af", box: [3, 5, 9, 12] };
  const big = svg.replace("AAAA", "A".repeat(180000));
  crop(big, frame);

  // A box is in layout coordinates, and the picture in those of the page.
  const scaled = svg.replace("<svg ", '<svg data-layout="A" data-plot-scale="25.4" ');

  for (const text of [scaled, scaled.replace("25.4", "0.0393700787402"), "<svg/>" + scaled])
    crop(text, frame);

  const wide = { ...frame, box: [0, 0, 1.5e308, 1] };

  refuse(scaled, wide);

  for (const invalid of [
    { handle: "F</text>" },
    { handle: "" },
    { handle: "A".repeat(17) },
    { box: [0, 0, 0, 0] },
    { box: [-1e308, 0, 1e308, 2] },
  ]) {
    refuse(svg, { ...frame, ...invalid });
  }
}

const uri = "skill://draft/Über.md";
const file = { uri, size: 9012, digest: "example", text: "Я 🏠\n".repeat(1600) };
const skill = { uri, frontmatter: { name: "draft" }, resources: [{ uri, size: file.size }] };

const host = {
  serverInfo: { name: "tsdraft", version: "0.9.3-blood" },
  feedback: false,
  instructions: "Make drawings\n" + "a".repeat(9300),
  tools: () => [{ name: "render" }, { name: "execute" }],
  files: () => [file],
  skills: () => [skill],
  skill: (key) => (key === uri ? skill : undefined),
};

const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };

// The command answers "need" where it wants one of these, and asks again with it.
function metadata(line, { files, instructions, skill, skills, tools }) {
  let wanted;

  try {
    wanted = JSON.parse(line)?.params?.uri;
  } catch {
    // The line is one of the faults to report.
  }

  try {
    return {
      instructions,
      tools: tools(),
      skills: skills(),
      files: files().map(({ uri, size }) => ({ uri, size })),
      resource: files().find((file) => file.uri === wanted) ?? null,
      skill: skill(wanted) ?? null,
    };
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}

function protocol() {
  function compare(line, given = host) {
    const expected = routeMcp(line, given);

    if (expected.kind === "call" && expected.tool.name === "feedback")
      expected.tool.args = Object.fromEntries(expected.tool.args);

    const { serverInfo, feedback } = given;

    ask(
      "route",
      { line, host: { empty: {}, serverInfo, feedback, ...metadata(line, given) } },
      plain(expected),
      line.slice(0, 185),
      ({ shown, ...answer }) => {
        if (shown !== undefined) answer.reply.error.message += JSON.stringify(shown);

        return answer;
      },
    );
  }

  function request(method, params, id = 17, given = host) {
    compare(JSON.stringify({ jsonrpc: "2.0", method, params, id }), given);
  }

  for (const line of [
    "",
    " ",
    "\uFEFF",
    "\r\t\u00a0",
    "{",
    "{}",
    "null",
    "[1,2]",
    "1",
    "false",
    '"hello"',
    '{"jsonrpc":"2.0","method":"ping","id":null}',
    '{"jsonrpc":"2.0","method":"ping"}',
    '{"jsonrpc":"2.0","method":"tools/list","method":"ping","id":1,"id":0}',
    '{"method":"ping","id":"a"}',
    '{"result":2}',
    '{"error":null}',
    '{"id":0,"method":null,"result":1}',
    '{"jsonrpc":"2.0","method":"ping","id":2.3e+4}',
    '{"jsonrpc":"2.0","method":"ping","id":-0}',
    '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"xy"}}',
    '{"jsonrpc":"2.0","method":"tools/call","params":{"name":"render","arguments":{"file":"p","view":[2,1,1e309,3]}},"id":3}',
  ])
    compare(line);

  for (const id of [1, "id", "", false, {}, null, [1]]) {
    for (const input of [{}, [], false, null, { requestId: id }]) {
      request("notifications/cancelled", input, id);
      request("ping", input, id);
    }
  }

  for (const method of [
    "initialize",
    "server/discover",
    "ping",
    "tools/list",
    "tools/call",
    "resources/list",
    "resources/templates/list",
    "resources/read",
    "skills/list",
    "skills/get",
    "notifications/initialized",
    "unknown",
    "",
  ]) {
    for (const _meta of [
      undefined,
      meta,
      true,
      { "io.modelcontextprotocol/protocolVersion": "bad" },
    ]) {
      request(method, { _meta, uri }, "case");
    }
  }

  for (const version of [
    "2024-11-05",
    "2025-06-18",
    "2025-11-25",
    "2026-07-28",
    "",
    null,
    0,
    true,
    ["old"],
    { z: 1, 3: "a" },
  ]) {
    request("initialize", { protocolVersion: version });
    request("ping", { _meta: { "io.modelcontextprotocol/protocolVersion": version } });
    request("resources/read", { uri: version });
    request("skills/get", { uri: version });
    request("tools/call", { name: version });
  }

  request("tools/list", {}, 4, {
    ...host,
    tools() {
      throw new Error("tool metadata failed");
    },
  });
  request("resources/read", { uri }, 8, {
    ...host,
    files() {
      throw "unavailable";
    },
  });
  request("tools/call", { name: "feedback" });
  request("tools/call", { name: "feedback", arguments: { type: "problem", body: "👍" } }, 3, {
    ...host,
    feedback: true,
  });
  request("tools/call", { name: "feedback", arguments: false }, 1, { ...host, feedback: true });

  for (const key of [
    "file",
    "images",
    "timeout",
    "width",
    "view",
    "check",
    "drawNoPlot",
    "pdf",
    "drawingJson",
    "layout",
    "dxf",
    "reader",
    "pngs",
    "code",
  ]) {
    for (const value of [
      undefined,
      null,
      true,
      false,
      0,
      -1,
      1,
      8,
      9,
      1.1,
      600000,
      600001,
      {},
      [],
      [1, 2, 3, 4],
      "",
      "a",
      "\t\u2029",
    ]) {
      const options = { file: "test.ts", code: "return 42", [key]: value };
      const name = key === "code" ? "execute" : "render";
      request("tools/call", { name, arguments: options, _meta: meta });

      if (key === "timeout") request("tools/call", { name: "execute", arguments: options });
    }
  }

  for (const fields of [
    {},
    { view: [0, 1, 1, 3], layout: "P-1" },
    { view: [1, 2, 1, 2] },
    { view: [1, "2", 3, 4] },
    { pdf: true, view: [1, 2, 3, 4] },
    { drawNoPlot: true, pdf: true },
    { timeout: null, width: 32 },
    { layout: "" },
    { pngs: null },
    { pngs: 1, drawingJson: true, reader: "local", dxf: "out.dxf" },
  ]) {
    request("tools/call", { name: "render", arguments: { ...fields, file: "d.ts" } });
    const options = new Map(Object.entries(fields));
    let expected;

    try {
      expected = { input: renderInput(options) };
    } catch (error) {
      expected = { error: error.message };
    }

    ask("input", { options: Object.fromEntries(options) }, plain(expected), "", (answer) =>
      answer.error ? answer : { input: answer },
    );
  }
}

function pngSources() {
  const file = "JetBrainsMono-Regular.ttf";

  const font = library.readTextFont(file, readFileSync(face));

  const faces = [
    {
      family: "Arial, Helvetica, sans-serif",
      face: "Alternate",
      file,
      capHeight: 0.703125,
      bold: { file, capHeight: 0.728 },
    },
    { family: 'A<&"', face: 'B<&"', file, capHeight: 0.625 },
    { family: 'B<&"', face: 'C<&"', file, capHeight: 0.63 },
  ];

  function compare(svg, width, used = faces) {
    const { capHeight } = font;
    const { w, h, source } = pngInput(svg, width, used, capHeight);
    ask(
      "png",
      { svg, width, faces: used, capHeight },
      [w, h, source],
      svg.slice(0, 80),
      ([across, down, text]) => [number(across), number(down), text],
    );
  }

  const plan = library.toSVG(site);
  const page = library.toSVG(site, { layout: "C-101" });

  for (const width of [397, 1200, 3072]) {
    compare(plan, width);
    compare(page, width);
  }

  const drawing = library.createDrawing();
  drawing.text([1, 1], "Åβ 北");
  drawing.line([1, 0], [23, 45]);
  drawing.image("photo.png", [5, 1], { pixels: [17, 11], width: 3, transparent: true });
  compare(library.toSVG(drawing.build(), { images: { "photo.png": rasterSamples().at(-1) } }), 512);
  compare(library.toSVG(drawing.build(), { strokeWidth: 1.25 }), 907, []);

  const sample =
    '<svg viewBox="-2 -5 35.5 18"><g stroke-width=".2" stroke-width="0.1">' +
    '<text font-weight="bold" font-size="4" font-family="Arial, Helvetica, sans-serif" data-height="2">B</text>' +
    '<text font-size="7" font-family="A&lt;&amp;&quot;" data-height=".25">A</text>' +
    '<text font-size="9" font-family="A&lt;&amp;&quot;">Legacy</text>' +
    '<text font-weight="bold" font-size="1" font-family="Other" data-height="1e-5">Fallback</text>' +
    '<path stroke-width="2.75"/></g></svg>';

  compare(sample, 601);
  compare(sample.replace("<svg ", '<svg data-layout="A" '), 601);

  for (const scale of ["25.4", "0.03937007874", "1"])
    compare(sample.replace("<svg ", `<svg data-layout="A" data-plot-scale="${scale}" `), 601);
  compare(sample, 601, [...faces, { ...faces[1], face: "Final" }]);
  compare('\ufeff<svg ><g ><path stroke-width="-0"/></g></svg>', 700);
  compare('<svg viewBox="0 0 8 10"><g stroke-width="0"><path stroke-width=".25"/></g></svg>', 200);
  compare(
    '<svg ><g stroke-width="1">' + '<path stroke-width="1"/>'.repeat(1000) + "</g></svg>",
    1301,
  );
}

function pixels() {
  function mask(width, height, across, down, ink) {
    const pixels = Buffer.alloc(width * height * 4 + 20, 255).subarray(9, -11);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x);
        pixels[i + ((x + y) % 3)] = ink(x, y) ? 244 : 245;
        pixels[i + 3] = x % 2 ? 255 : 0;
      }
    }

    const expected = sheetCoverage(pixels, width, height, across, down);
    const label = [width, height, across, down].join(" ");
    ask("coverage", { pixels: [...pixels], width, height, across, down }, expected, label);

    return expected;
  }

  mask(1, 1, 1, 1, () => true);
  mask(19, 2, 23.1234565, 0.01, () => false);
  mask(3, 4, 11, 17, (x, y) => x === 2 && y === 3);
  mask(257, 119, 36, 24, (x, y) => x === 50 || y === 31 || (x >= 140 && y < 62));
  mask(97, 203, 8.5, 11, (x, y) => (x * 23 + y * 11) % 101 === 0);
  const three = mask(48, 48, 8, 8, (x) => x % 12 === 11);
  assert.equal(three.empty.length, 3);
  mask(48, 48, 0.0000015, 0.0000005, () => false);
  mask(123, 81, 5.5, 48, (x, y) => y === 0 || x === 122);
}

function caps(height = 731, em = 1000, version = 2) {
  const data = Buffer.alloc(180);
  data.writeUInt16BE(2, 4);
  data.write("head", 12);
  data.writeUInt32BE(64, 20);
  data.write("OS/2", 28);
  data.writeUInt32BE(90, 36);
  data.writeUInt16BE(em, 82);
  data.writeUInt16BE(version, 90);
  data.writeInt16BE(height, 178);

  return data;
}

function capHeights() {
  const shipped = readFileSync(face);
  const duplicate = caps();
  duplicate.writeUInt16BE(3, 4);
  duplicate.write("head", 44);
  duplicate.writeUInt32BE(66, 52);
  duplicate.writeUInt16BE(2048, 84);

  const samples = [
    shipped,
    Buffer.alloc(0),
    Buffer.alloc(5),
    Buffer.alloc(40, 255),
    caps(),
    caps(1200),
    caps(0),
    caps(-200),
    caps(400, 0),
    caps(600, 1024, 1),
    duplicate,
  ];

  for (let i = 0; i <= duplicate.length; i++) samples.push(duplicate.subarray(0, i));

  for (const sample of samples)
    ask("cap", { bytes: [...sample] }, capHeight(sample) ?? null, String(sample.length), (bits) =>
      bits === null ? null : number(bits),
    );
}

function output(name, extra = {}) {
  return {
    name,
    svg: "/root/" + name + ".svg",
    png: "/root/" + name + ".png",
    pngError: null,
    ...extra,
  };
}

// The command gives each path beside its name from the folder it runs in.
function briefed(state, code, cwd) {
  const file = (path) => (path == null ? path : [path, relative(cwd, path)]);
  const at = (site) => site && { ...site, file: file(site.file) };

  const picture = (made) =>
    made && {
      ...made,
      svg: file(made.svg),
      png: file(made.png),
      ...(made.layouts && { layouts: made.layouts.map(picture) }),
    };

  const { diagnostics, outputs, drawing, typescript, error } = state;

  return {
    ...state,
    code,
    file: file(state.file),
    error: error ? at(error) : undefined,
    diagnostics: diagnostics.map((d) => ({ ...d, call: at(d.call), caller: at(d.caller) })),
    outputs: {
      ...picture(outputs),
      view: picture(outputs.view),
      changes: picture(outputs.changes),
      pdf: file(outputs.pdf),
      dxf: file(outputs.dxf),
      drawingJson: file(outputs.drawingJson),
    },
    drawing: drawing && {
      ...drawing,
      layouts: drawing.layouts.map((l) => ({ ...l, viewports: l.viewports.length })),
    },
    typescript: typescript?.diagnostics
      ? { ...typescript, diagnostics: typescript.diagnostics.map(at) }
      : typescript,
  };
}

function briefs() {
  function compare(state, code = 0, cwd = "/root") {
    const expected = brief(state, code, cwd);
    ask("brief", briefed(state, code, cwd), ordered(expected), "", ordered);

    return expected;
  }

  const empty = {
    svg: null,
    png: null,
    pngError: null,
    pdf: null,
    pdfError: null,
    layouts: [],
    view: null,
    changes: null,
    pngFonts: [],
  };

  const base = {
    ok: true,
    file: "/root/plan.ts",
    ms: 0.125,
    log: "",
    outputs: empty,
    diagnostics: [],
    error: null,
    drawing: null,
  };

  const minimal = compare(base);
  assert.equal(minimal.success, true);

  for (const key of ["layouts", "xrefs", "omitted", "log", "error", "typescript", "pdf"])
    assert(!Object.hasOwn(minimal, key));

  for (const file of ["/root", "/root/..sibling/file", "/outside/other.ts", "./input.ts"]) {
    compare(
      {
        ...base,
        file,
        ok: false,
        error: { name: "Exit", message: "failed", file: null, line: null, column: null },
      },
      1,
    );
  }

  const callSite = { file: "/root/main.ts", line: 8, column: 2 };

  const error = {
    name: "Output",
    message: "could not write",
    file: "/root/io.ts",
    line: null,
    column: null,
  };

  const diagnostic = {
    severity: "warning",
    rule: "image",
    message: "a warning",
    call: callSite,
    caller: { ...callSite, file: "/other/a.ts" },
    xref: "frame",
    layout: "A",
    viewport: 0,
    block: "note",
    entity: 0,
    kind: "text",
    id: "a",
    layer: "0",
    item: "entities[0]",
    bounds: { min: [-1.000001, 0.000001], max: [-0.000001, 1.999999] },
  };

  compare({
    ...base,
    diagnostics: [
      { ...diagnostic, viewport: -0, entity: -0, id: "-0", call: { ...callSite, line: -0 } },
    ],
  });

  const diagnostics = Array.from({ length: BRIEF_DIAGNOSTICS + 2 }, (_, i) => ({
    ...diagnostic,
    message: "warning " + i,
  }));

  diagnostics.push(
    { rule: "line", severity: "error", message: "first" },
    { rule: "image", severity: "error", message: "second" },
  );

  const drawing = {
    units: "ft",
    extents: { min: [1, 2], max: [10, 20] },
    counts: { entities: 100, layers: 2 },
    omitted: [],
    blocks: ["unrelated geometry"],
    layouts: [
      { name: "A", paper: "ARCH D", viewports: [{ data: "unrelated geometry" }] },
      { name: "B", paper: "ANSI A", viewports: [] },
    ],
    xrefs: [
      { name: "PLAN", shown: true, xrefs: [{ name: "AREA", shown: false, xrefs: [] }] },
      { name: "KEY", shown: true, xrefs: [] },
    ],
  };

  const outputs = {
    ...empty,
    ...output("model", { png: null, pngError: PNG_SKIPPED }),
    layouts: [
      output("blank", { blank: true }),
      output("missing", { png: null, pngError: "out of memory" }),
      output("one", { pngSize: { width: 800, height: 600 } }),
    ],
    view: output("detail"),
    changes: { ...output("edits"), layouts: [output("E1"), output("E2")] },
    pdf: "/etc/file.pdf",
    dxfError: "",
    drawingJson: "/root/sheet.json",
    drawingJsonError: null,
  };

  const typescript = {
    ok: false,
    diagnostics: [
      ...diagnostics.map((d) => ({
        severity: "message",
        message: d.message,
        code: "TS001",
        ...callSite,
      })),
      { severity: "error", code: "TS2345", file: "/root/a.ts", message: "bad call" },
      { severity: "error", code: "TS9999", message: "bad config" },
    ],
  };

  const full = {
    ...base,
    diagnostics,
    drawing,
    outputs,
    typescript,
    error,
    log: "  \uFEFFlog 📐\t ",
  };

  const made = compare(full, 2);
  assert.equal(made.diagnostics[0].message, "first");
  assert.equal(made.typescript.diagnostics[0].message, "bad call");
  assert.equal(made.more, 4);
  assert.equal(made.pictures[0].shows, "view");
  assert.equal(made.pictures.at(-1).shows, "layout blank");
  assert.equal(made.log, "log 📐");

  compare({ ...base, typescript: { ok: false, error: "missing compiler" } });
  compare({ ...base, drawing: { ...drawing, layouts: [], xrefs: [], omitted: undefined } });
  compare({ ...base, diagnostics: [{ ...diagnostic, bounds: { min: [-0, 0], max: [-0, 0] } }] });

  for (const log of [" \t\n", "a".repeat(1500), "𝄞" + "b".repeat(1499), "多".repeat(1501)])
    compare({ ...base, log });

  for (const extra of [
    output("skipped", { pngError: PNG_SKIPPED, png: null }),
    { pdfError: "PDF" },
    { drawingJsonError: "json" },
    { dxfError: "DXF" },
    { dxf: "/root/out.dxf" },
    { svg: null, pngError: "invisible" },
    { layouts: [output("no", { png: null, pngError: "broken" })] },
  ])
    compare({ ...base, outputs: { ...empty, ...extra } });

  const logs = [
    "",
    "help with no diagnostics",
    "ignored\r\n  note before\n",
    "error TS12: \n  indented\n    detail  \n \t\nno match\n\u00a0continued\n",
    "a(b)/x.ts(0003,0004): warning TS014: first\r\n  chain\r\nmessage TS2: global\n",
    "error TS90: this (1,2): error TS5: is a file\nerror TS1: ok\r\n",
    "(1,1): error TS1: no file\nfile(,1): error TS1: missing\nfoo(1,1): note TS1: unknown",
    "d.ts(1,2): error TS3: broken\rmessage\nmessage TS4: x\u2028y\nwarning TS2: continued\r",
    "x(12345678901234567890,001): error TS3345: 🔧\n   also: a \uFEFF",
    "📐" + "z".repeat(1999),
    "x".repeat(9999),
    "  warning TS9: indent\nerror TS1: m\n\uFEFFline\n\u2000\u202fnext\u2009\n",
    "file(" + "(".repeat(3000) + "2,3): warning TS99: many brackets\n",
    "file(" + "9".repeat(320) + ",4): error TS5: huge",
    "t.ts(1,1): message TS777: note\n".repeat(220),
  ];

  for (const output of logs) {
    for (const code of [0, 1, 2]) {
      const expected = checkOutput(output, code, "7.0");
      ask("check", { output, code, version: "7.0" }, ordered(expected), "", ordered);
    }
  }

  for (const log of [
    "",
    " \n\t ",
    "👓" + "x".repeat(LOG_LIMIT - 1),
    "\x7f\u000e\b\f" + "😀".repeat(LOG_LIMIT),
  ]) {
    for (const value of [
      { json: '{ "score": 1.00, "text":"😺" }' },
      { error: { kind: "Error", message: "not found", line: 0, column: 2 } },
      { json: "null" },
    ]) {
      const { content, ...status } = programResult({ ...value, images: [] }, log);
      const error = value.error && JSON.stringify(value.error);
      ask("program", { ...value, error, log }, { text: content[0].text, ...status });
    }
  }

  for (const code of [0, 1, 2]) {
    for (const images of [0, 1, 2, 8]) {
      const seen = [];

      const { content, ...status } = renderResult(made, code, images, (path) => {
        seen.push(path);

        return seen.length % 2 ? null : { type: "image", data: "", mimeType: "image/png" };
      });

      const { pictures } = JSON.parse(content[0].text);
      const attached = pictures.flatMap((p, i) => (p.attached ? [i] : []));
      const request = { pictures: made.pictures, code, attached };
      ask("render", request, { pictures, ...status }, code + " " + images);
    }
  }
}

const dir = mkdtempSync(join(tmpdir(), "command parts "));

try {
  options();
  books();
  reports(dir);
  frames();
  scales();
  references();
  media(dir);
  omitted();
  names();
  workbooks();
  protocol();
  pngSources();
  pixels();
  capHeights();
  briefs();
  compareAll();
  console.log("Matched", questions.length, "answers of the command's parts with TypeScript");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
