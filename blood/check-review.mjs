import assert from "node:assert/strict";
import * as ts from "../src/index.ts";
import { reviewAPI } from "./review.mjs";
import { createAdapters } from "./engine.mjs";
import { dwgCases } from "./dwg-cases.mjs";
import site, { intent } from "../examples/site-plan.ts";

export async function checkReview(call) {
  const hits = [];

  const engine = createAdapters((name, ...args) => {
    const data = call(name, ...args);

    if (data?.length && data.length !== 4) hits.push(name);

    return data;
  });

  function check(name, symbol, run, expected) {
    hits.length = 0;
    const result = run();
    assert.deepEqual(result, expected, name);
    assert.ok(hits.includes("tsdraft_" + symbol), name + " must run in Blood");
  }

  const d = ts.createDrawing({ units: "in", recordCalls: true });
  d.text([1, 1], "SHOP", { height: 0.2 });
  d.text([1, 1], "OFFICE", { height: 0.2 });
  d.line([0, 2], [2, 3]);
  d.layout("P-1", { paper: "ANSI A" }, () => {
    d.text([1, 1], "AREA", { height: 0.25 });
    d.text([1, 1], "ROOM", { height: 0.25 });
  });
  const drawing = d.build();
  const warnings = ts.inspectText(drawing);
  assert.ok(
    warnings.some(({ call }) => call),
    "inspection should record the builder call",
  );
  check("live inspect", "output", () => engine.inspectText(drawing), warnings);
  check(
    "live dimensions",
    "output",
    () => engine.inspectDimensions(drawing),
    ts.inspectDimensions(drawing),
  );
  check(
    "live intent",
    "output",
    () => engine.checkIntent(site, intent),
    ts.checkIntent(site, intent),
  );
  check("live lint", "lint_input", () => engine.lint(drawing), ts.lint(drawing));
  check(
    "R12",
    "output",
    () => engine.lint(drawing, { version: "R12" }),
    ts.lint(drawing, { version: "R12" }),
  );
  check("plain object", "lint", () => engine.fromJSON(drawing), drawing);
  assert.equal(engine.fromJSON(drawing), drawing);
  const read = await ts.readDXF(ts.toDXF(drawing), { geometry: true });
  const clean = JSON.parse(JSON.stringify(read));
  check("live read guard", "check_read", () => engine.checkDrawingRead(clean), []);

  const edit = ts
    .editDrawing({ file: "notes.dxf", name: "revision", sha256: read.sha256 })
    .build(read);

  check("live edit guard", "check_edit", () => engine.checkEdit(edit), []);
  const decline = () => assert.fail("a supported live check fell back to the host");
  const live = reviewAPI(call, { checkEdit: decline, checkIntent: decline });
  const circular = {};
  circular.self = circular;
  const sheets = Object.defineProperty(["a"], "every", { get: decline });
  const workbooks = Object.defineProperty(new Array(1001), 0, { get: decline });

  for (const extra of [
    { ratio: 1n },
    { ratio: circular },
    { sheets },
    { workbooks },
    ...[NaN, Infinity, -Infinity].map((n) => ({
      statements: [
        {
          kind: "move",
          handles: ["1"],
          transform: {
            mirror: [
              [0, 1],
              [n, 2],
            ],
          },
        },
      ],
    })),
  ]) {
    const input = { ...edit, ...extra };
    assert.deepEqual(live.checkEdit(input), ts.checkEdit(input));
  }

  const distance = [15, 15, 15, 15];
  delete distance[1];
  const sparse = { setbacks: [{ ...intent.setbacks[0], distance }] };
  assert.deepEqual(live.checkIntent(site, sparse), ts.checkIntent(site, sparse));
  const unsafe = new Proxy([], { ownKeys: decline, get: decline });

  const guarded = reviewAPI(decline, {
    checkIntent: (_, settings) => settings,
    checkEdit: (e) => e,
  });

  const trapped = { setbacks: [{ ...intent.setbacks[0], distance: unsafe }] };
  assert.equal(guarded.checkIntent(site, trapped), trapped);
  const indexed = { ...edit, sheets: Object.defineProperty(["a"], 0, { get: decline }) };
  assert.equal(guarded.checkEdit(indexed), indexed);
  check("lint edit", "output", () => engine.lintEdit(edit, read), ts.lintEdit(edit, read));
  const missing = { ...edit, statements: [{ kind: "erase", handles: ["FFFF"] }] };
  const savedLint = (e, r) => engine.lintEditJSON(JSON.stringify(e), JSON.stringify(r));
  assert.deepEqual(savedLint(missing, read), ts.lintEdit(missing, read), "missing handle");
  assert.throws(() => engine.lintEditJSON(edit, "{}"), TypeError);
  assert.throws(() => engine.lintEditJSON("{}", read), TypeError);
  assert.throws(() => engine.lintEditJSON("{", JSON.stringify(read)), SyntaxError);
  assert.throws(() => engine.lintEditJSON(JSON.stringify(edit), "{"), SyntaxError);
  const saved = await ts.readDWG(ts.toDWG(drawing), { geometry: true });

  // A DWG can't hold these, so each addition is an error and not only a warning.
  for (const [value, align] of [
    ["ДX", "center"],
    ["%%X", "right"],
  ]) {
    const added = ts
      .editDrawing({ file: "notes.dwg", name: "revision", sha256: saved.sha256 }, (e) =>
        e.model((m) => m.text([1, 1], value, { height: 0.2, align })),
      )
      .build(saved);

    const report = savedLint(added, saved);
    assert.deepEqual(report, ts.lintEdit(added, saved), "DWG addition " + value);
    assert.ok(report.some((d) => d.rule === "edit-addition" && d.severity === "error"));
  }

  const notes = [
    { id: "A", kind: "label", text: "STAIR", near: [5, 5], textHeight: 0.1, within: 0.25 },
  ];

  const config = { ratio: 1 };
  const placement = ts.placeCallouts(read, notes, config);
  assert.equal(placement[0].placed, true);
  check("live callouts", "output", () => engine.placeCallouts(read, notes, config), placement);
  check(
    "saved callouts",
    "output",
    () =>
      engine.placeCalloutsJSON(JSON.stringify(read), JSON.stringify(notes), JSON.stringify(config)),
    placement,
  );
  const broken = { ...edit, statements: [{}] };
  check("malformed edit", "check_edit", () => engine.checkEdit(broken), ts.checkEdit(broken));

  const { empty, blocks, layouts, texts } = dwgCases();

  const label = {
    kind: "text",
    layer: "A",
    value: "PRINT",
    height: 0.5,
    rotation: 0,
    at: [0, 0],
    align: "center",
  };

  const sample = (changes) => ({ ...empty, entities: [{ ...label, ...changes }] });

  for (const model of [
    empty,
    blocks,
    layouts,
    texts,
    drawing,
    sample({ layer: "absent" }),
    sample({ value: "To ∅" }),
    sample({ value: "Δ" }),
    sample({ value: "%%d" }),
    sample({ value: " TRAILING " }),
    sample({ value: "END\u00a0" }),
    sample({ value: "A".repeat(65534) }),
    sample({ value: "A".repeat(65535) }),
    sample({ value: "\\M+1BEEF".repeat(4400) }),
    sample({ value: "😊".repeat(32768), align: "left" }),
    {
      ...empty,
      entities: [],
      blocks: [{ name: "B", base: [0, 0], entities: [{ ...label, value: "こんにちは" }] }],
    },
    {
      ...empty,
      entities: [],
      layouts: [
        { name: "P-2", paper: "ANSI A", viewports: [], entities: [{ ...label, value: "%%d" }] },
      ],
    },
  ]) {
    const json = JSON.stringify(model);
    const expected = ts.lintDWG(model);
    check("DWG-only diagnostics", "lint_dwg", () => engine.lintDWG(model), expected);
    check(
      "saved DWG checks",
      "lint_dwg",
      () => engine.lintDWGJSON(json),
      ts.lintDWG(JSON.parse(json)),
    );
  }

  const changed = ts.createDrawing({ units: "in", recordCalls: true }).line([0, 0], [1, 1]).build();
  changed.entities[0].layer = "missing";
  assert.ok(ts.lint(changed)[0].call);
  check("lint source locations", "lint_input", () => engine.lint(changed), ts.lint(changed));
  check("DWG source locations", "lint_dwg", () => engine.lintDWG(changed), ts.lintDWG(changed));
  assert.throws(() => engine.lintDWGJSON(3), TypeError);
  assert.throws(() => engine.lintDWGJSON("{"), SyntaxError);
  const fallback = createAdapters(() => undefined);
  assert.deepEqual(fallback.inspectText(drawing), warnings);
  assert.deepEqual(fallback.lintDWG(changed), ts.lintDWG(changed));
}
