// A live drawing keeps its own names and call locations. Check each completed
// record separately so a silent reference retry cannot make this pass.
import assert from "node:assert/strict";
import * as reference from "../src/index.ts";
import { authorAPI } from "./author-api.mjs";

export function checkAuthorSettings(call) {
  const replies = [];

  const api = authorAPI((...args) => {
    const result = call(...args);

    if (
      args[0] === "tsdraft_author" &&
      args[1][0] === 123 &&
      result?.length &&
      result.length !== 4
    ) {
      replies.push(JSON.parse(new TextDecoder().decode(args[1])).op);
    }

    return result;
  });

  function start(options) {
    const a = reference.createDrawing(options);
    const b = api.createDrawing(options);
    assert.equal(replies.pop(), options?.standard ? "adopt" : "begin");
    assert.deepEqual(b.build(), a.build());
    assert.equal(JSON.stringify(b.build()), JSON.stringify(a.build()));

    return [a, b];
  }

  function layer([a, b], name, options, expected = ["layer"]) {
    const before = b.build();
    const old = JSON.stringify(before);
    a.layer(name, options);
    assert.equal(b.layer(name, options), b);
    assert.deepEqual(replies.splice(0), expected, name + JSON.stringify(options));
    assert.deepEqual(b.build(), a.build());
    assert.equal(JSON.stringify(b.build()), JSON.stringify(a.build()));
    assert.equal(JSON.stringify(before), old, "earlier snapshot changed");
  }

  start();

  for (const units of ["in", "ft", "mm", "cm", "m"]) {
    for (const dxf of ["R12", "R2018"]) {
      const pair = start({ units, dxf, recordCalls: false, linetypeScale: 1 });
      layer(pair, "A-WALL", { color: 5 });
      layer(pair, "a-wall", {
        lineweight: "Default",
        linetype: "cOnTinuous",
        off: false,
        plot: true,
      });
      layer(pair, "0", { color: 255 });
    }
  }

  for (const size of [undefined, 0.000001, 0.01234567891234567, { percent: 7.5 }]) {
    const pointStyle = { square: true, circle: false, figure: "cross", ...(size && { size }) };

    const pair = start({
      dxf: "R2018",
      linetypeScale: 1.2345678912345,
      recordCalls: true,
      pointStyle,
    });

    pointStyle.circle = true;

    if (size?.percent !== undefined) size.percent = 9;

    assert.equal(pair[1].build().pointStyle.circle, false);
    assert.deepEqual(pair[1].build(), pair[0].build());
    layer(pair, "Fläche", {
      color: 1,
      off: true,
      frozen: true,
      locked: true,
      plot: false,
      lineweight: 0.25,
    });
    layer(pair, "FLÄCHE", { color: 2, locked: false });
    layer(pair, "Fläche", { frozen: false, off: false, plot: true, lineweight: "Default" });
    layer(pair, "zero", { lineweight: -0 });
  }

  const offset = [1, -0];
  const letters = { after: 0, text: "GAS", height: 1.5, offset, rotation: -0, orient: "upright" };
  const symbol = { after: 1, glyph: 8, file: "valve.shx", scale: 0.5 };
  const dash = { name: "Buried", pattern: [2, -1], marks: [letters, symbol] };

  const initial = start({
    linetypes: [
      dash,
      { name: "Fine", pattern: [], marks: [] },
      { name: "FINE", pattern: [-0, -1] },
    ],
  });

  offset[0] = 77;
  dash.pattern[0] = 90;
  assert.deepEqual(initial[1].build(), initial[0].build());
  assert.equal(initial[1].build().linetypes[0].marks[0].offset[0], 1);
  assert.equal(initial[1].build().linetypes[0].pattern[0], 2);

  for (const d of initial) {
    d.linetype(dash);
    d.textStyle({ name: "Notes", font: "Arial", widthFactor: 1, obliqueAngle: -0 });
    d.textStyle({ name: "NOTES", font: "txt.shx", widthFactor: 1.3, obliqueAngle: 85.0000001 });
    d.line([0, 0], [1, 1], { linetype: dash });
  }

  assert.deepEqual(replies.splice(0), ["linetype", "textStyle", "textStyle", "stroke"]);
  assert.deepEqual(initial[1].build(), initial[0].build());
  assert.equal(JSON.stringify(initial[1].build()), JSON.stringify(initial[0].build()));

  const [a, b] = start({ units: "mm" });

  for (const d of [a, b]) {
    d.linetype({ name: "Dash", description: "dash", pattern: [2, -1] });
    d.layer("Pipe", { linetype: "Dash", plot: false });
  }

  assert.deepEqual(replies.splice(0), ["linetype", "layer"]);
  layer([a, b], "PIPE", { color: 7, locked: true });
  layer([a, b], "pipe", { linetype: "Continuous", plot: true });

  function painted([plain, accelerated], options, expected) {
    plain.line([0, 0], [10, 0], options);
    accelerated.line([0, 0], [10, 0], options);
    assert.deepEqual(replies.splice(0), expected, JSON.stringify(options));
    assert.deepEqual(accelerated.build(), plain.build());
    assert.equal(JSON.stringify(accelerated.build()), JSON.stringify(plain.build()));
  }

  const standard = reference.defineStandard({
    id: "per-file",
    version: "1",
    extends: reference.BUILT_IN_STANDARD,
    sheetFiles: "sheet-per-file",
    layers: {
      "C-PROP": { color: 7, linetype: "PHANTOM", pen: "heavy", byDiscipline: { C: { color: 1 } } },
    },
  });

  const firm = start({ standard, discipline: "c", fields: { number: "C-2", title: "Façade" } });
  layer(firm, "c-prop", { locked: true }, ["layer", "linetype"]);
  assert.equal(firm[1].build().layers.find((entry) => entry.name === "C-PROP").color, 1);
  layer(firm, "C-PROP", { off: true });
  layer(firm, "C-BLDG", {});
  painted(firm, { pen: "HeAvY", linetype: "pHaNtOm" }, ["penStroke"]);
  painted(firm, { lineweight: "ByBlock", linetypeScale: 4 }, ["penStroke"]);
  painted(firm, { lineweight: "ByLayer" }, ["penStroke"]);
  const builtIn = start({ standard: reference.BUILT_IN_STANDARD });
  layer(builtIn, "C-BLDG", {});
  painted(builtIn, { pen: "fine" }, ["penStroke"]);

  const dimensions = reference.BUILT_IN_STANDARD.dimensionStyles.dims;

  const plans = reference.defineStandard({
    id: "plans",
    version: "1",
    extends: reference.BUILT_IN_STANDARD,
    sheetFiles: "sheet-per-file",
    dimensionStyles: {
      dims: {
        ...dimensions,
        scaleNames: { "1in-10ft": "Plan dimensions" },
        layoutName: "Paper dimensions",
        byDiscipline: { C: { arrowSize: 0.25 } },
      },
    },
    textRoles: {
      note: {
        font: "Arial",
        height: 0.1,
        styleName: "Firm note",
        byDiscipline: {
          C: { font: "romans.shx", height: 0.125, widthFactor: 0.8, obliqueAngle: -5 },
        },
      },
    },
  });

  const annotations = start({
    standard: plans,
    units: "ft",
    discipline: "c",
    fields: { number: "A-1" },
  });

  for (const d of annotations) {
    const plan = d.view("south", { scale: "1in-10ft" });

    function notes(where) {
      d.text([-0, 1], "Door", { role: "NOTE", align: "center", ...where });
      d.paragraph("Door\nSchedule", { at: [1, -0], role: "label", width: 8, ...where });
      d.linearDimension([0, 0], [40, 0], [-0, -3], where);
      d.leader("NOTE", { at: [30, 14], to: [28, 8], role: "title", ...where });
    }

    notes({ view: plan });
    d.alignedDimension([3, 3], [31, 6], 2, { style: "dims", view: plan });
    d.layout("A-1", () => notes({}));
    d.block("TAG", {}, () => {
      d.text([0, 0], "N", { role: "heading" });
      d.attribute("LABEL", [2, 3], { value: "Code", role: "note" });
    });
  }

  const native = replies.splice(0);

  for (const [op, count] of Object.entries({
    // Model, layout and block uses share the five effective text roles.
    textRole: 5,
    textStyle: 0,
    dimensionRole: 2,
    leaderRole: 2,
    text: 4,
    paragraph: 2,
    leader: 2,
    linearDimension: 2,
    alignedDimension: 1,
  })) {
    assert.equal(native.filter((name) => name === op).length, count, op);
  }

  const paper = annotations[1].build();
  assert.deepEqual(paper, annotations[0].build());
  assert.deepEqual(
    paper.textStyles.find((style) => style.name === "Firm note"),
    {
      name: "Firm note",
      font: "romans.shx",
      widthFactor: 0.8,
      obliqueAngle: -5,
    },
  );
  assert.equal(paper.entities[0].height, 1.25);
  assert.equal(JSON.stringify(paper), JSON.stringify(annotations[0].build()));
  assert.deepEqual(
    paper.dimensionStyles.map((s) => [s.name, s.arrowSize, s.suffix]),
    [
      ["Plan dimensions", 0.25, "'"],
      ["Paper dimensions", 0.25, '"'],
    ],
  );

  const missing = start({ standard: plans });

  const messages = missing.map((d) => {
    try {
      d.text([0, 0], "x", { role: "NOTE" });
    } catch (error) {
      assert(error instanceof reference.DrawingError);

      return error.message;
    }

    assert.fail("A role with discipline overrides needs a discipline");
  });

  assert.match(messages[1], /in the discipline C of the standard/);
  assert.equal(messages[1], messages[0]);
  assert.deepEqual(replies.splice(0), ["textRole"]);

  // A lookalike view must fail the builder's identity check before a style
  // or entity reaches the engine. Getters must run only in the host.
  const other = annotations[0].view("other", { scale: "1in-10ft" });
  const own = annotations[1].view("other", { scale: "1in-10ft" });
  assert.throws(
    () => annotations[1].text([0, 0], "x", { role: "note", view: other }),
    reference.DrawingError,
  );
  assert.deepEqual(replies.splice(0), []);

  const counts = annotations.map((d, i) => {
    let count = 0;
    d.paragraph("ABC", {
      role: "note",
      view: i ? own : other,
      get at() {
        count++;

        return [1, 2];
      },
    });

    return count;
  });

  assert.equal(counts[1], counts[0]);
  assert.deepEqual(annotations[1].build(), annotations[0].build());
  assert(!replies.splice(0).includes("paragraph"));

  for (const options of [
    { discipline: "" },
    { discipline: "Y" },
    { discipline: 1 },
    { dxf: "R12" },
    { linetypes: [] },
    { linetypeScale: 1 },
    { fields: { number: "C/4" } },
    { fields: { project: "x\t" } },
    { fields: { extra: "?" } },
    { fields: { title: 3 } },
    { fields: [1] },
    { oops: true },
  ]) {
    const make = (lib) => lib.createDrawing({ standard, ...options });
    assert.deepEqual(
      failure(() => make(api)),
      failure(() => make(reference)),
    );
    assert.deepEqual(replies.splice(0), []);
  }

  for (const options of [
    { pen: "fake" },
    { pen: "fine", lineweight: "ByLayer" },
    { lineweight: 0.15 },
    { pen: 4 },
    { linetype: { name: "new", pattern: [2, -1] } },
    { linetype: "Missing" },
  ]) {
    const draw = (d) => d.line([0, 0], [1, 1], { id: "beam", ...options });
    assert.deepEqual(
      failure(() => draw(firm[1])),
      failure(() => draw(firm[0])),
    );
    assert.deepEqual(firm[1].build(), firm[0].build());
  }

  replies.length = 0;
  // A foreign standard is checked by the library that owns the builder.
  const foreign = structuredClone(standard);
  assert.deepEqual(
    api.createDrawing({ standard: foreign }).build(),
    reference.createDrawing({ standard: foreign }).build(),
  );
  assert.deepEqual(replies, []);

  const defaults = {
    color: "ByLayer",
    transparency: "ByLayer",
    linetype: "byLAYER",
    lineweight: "ByLayer",
    linetypeScale: 1,
  };

  painted(start({ dxf: "R12" }), defaults, ["ink", "stroke"]);
  painted([a, b], {}, []);
  painted([a, b], { color: 255, transparency: "ByBlock" }, ["ink"]);
  painted([a, b], { lineweight: "ByBlock", linetype: "CONTINUOUS" }, ["stroke"]);
  painted(
    [a, b],
    { color: "ByBlock", transparency: 90, lineweight: "Default", linetype: "byBLOCK" },
    ["ink", "stroke"],
  );
  painted([a, b], { color: 10, linetype: "dash" }, ["ink", "stroke"]);
  painted([a, b], { linetype: "center" }, ["stroke", "linetype"]);
  layer([a, b], "DASHED-PIPE", {
    linetype: { name: "dAsh", description: "dash", pattern: [2, -1] },
  });
  layer([a, b], "DASHED-PIPE", { off: true });
  painted([a, b], { linetype: { name: "valve", pattern: [1, 0, -0, -3] } }, ["stroke"]);
  layer([a, b], "VALVES", { linetype: "VaLvE", locked: true });
  const channels = [-0, 255, 0];
  painted(
    [a, b],
    {
      color: channels,
      transparency: -0,
      lineweight: -0,
      linetype: "Continuous",
      linetypeScale: 0.000001,
    },
    ["ink", "stroke"],
  );
  channels[1] = 127;
  assert.equal(b.build().entities.at(-1).color[1], 255);

  function changing(engine) {
    const d = engine.createDrawing();
    const options = { color: [10, 20, 30], lineweight: 0.3 };
    const point = [0, 0];
    Object.defineProperty(point, "0", {
      get() {
        options.color[0] = 80;
        options.lineweight = 0.5;

        return 1;
      },
    });

    return d.line(point, [3, 4], options).build();
  }

  assert.deepEqual(changing(api), changing(reference));
  assert.deepEqual(replies.splice(0), ["begin", "ink", "stroke"]);

  function failure(make) {
    try {
      make();
    } catch (error) {
      return [error.name, error.message];
    }

    assert.fail("expected a refusal");
  }

  for (const options of [
    { units: "yd" },
    { linetypes: [{ name: "Only", pattern: [1] }] },
    { linetypes: [{ name: "ByLayer", pattern: [] }] },
    { linetypes: [{ name: "Bad", pattern: [1, -1], marks: [{ after: 1, text: "A", height: 0 }] }] },
    { linetypes: [], dxf: "R12" },
    { dxf: "R14" },
    { units: "in", bad: undefined },
    { discipline: "A" },
    { linetypeScale: 0 },
    { linetypeScale: 1e100 },
    { linetypeScale: 1e-8 },
    { linetypeScale: 4, dxf: "R12" },
    { pointStyle: { figure: "tick" }, dxf: "R12" },
    { pointStyle: { figure: "dot", circle: 1 } },
    { pointStyle: { figure: "fine" } },
    { pointStyle: { figure: "none", size: { percent: 1, extra: undefined } } },
  ]) {
    assert.deepEqual(
      failure(() => api.createDrawing(options)),
      failure(() => reference.createDrawing(options)),
    );
  }

  for (const make of [
    (d) => d.textStyle({ name: "Standard", font: "Arial" }),
    (d) => d.textStyle({ name: "Notes", font: "Arial", obliqueAngle: 85.000001 }),
    (d) => d.textStyle({ name: "Notes", font: "Arial", widthFactor: 0.009 }),
    (d) =>
      d.linetype({
        name: "Bad",
        pattern: [3, -1],
        marks: [{ after: 1, glyph: 0, file: "valve.shx", scale: 1 }],
      }),
    (d) => d.line([0, 0], [1, 1], { linetype: { name: "Dash", pattern: [4, -1] } }),
  ]) {
    assert.deepEqual(
      failure(() => make(b)),
      failure(() => make(a)),
    );
    assert.deepEqual(b.build(), a.build());
  }

  // A valid inline definition can still conflict with the current table.
  assert.deepEqual(replies.splice(0), ["stroke"]);

  for (const options of [
    { color: 0 },
    { color: [1, 2, 256] },
    { color: Object.assign(Array(3), { 0: 1, 2: 3 }) },
    { transparency: 91 },
    { transparency: null },
    { linetypeScale: 0.0000001 },
    { linetype: "bad name" },
    { lineweight: 0.17 },
    { pen: "thin" },
    { lineweight: "BYBLOCK" },
  ]) {
    const draw = (d) => d.line([0, 0], [4, 5], { id: "reuse", ...options });
    assert.deepEqual(
      failure(() => draw(b)),
      failure(() => draw(a)),
    );
    assert.deepEqual(b.build(), a.build());
  }

  // "bad name" is syntactically valid. Only the live lookup rejects it.
  assert.deepEqual(replies.splice(0), ["stroke"]);
  painted([a, b], { id: "reuse", color: 2 }, ["ink"]);

  for (const [name, options] of [
    ["0", { frozen: true }],
    ["Pipe", { color: 0 }],
    ["Pipe", { linetype: "Bad type" }],
    ["Pipe", { plot: "true" }],
    ["Pipe", { lineweight: 0.17 }],
    ["Pipe", { color: 257 }],
  ]) {
    assert.deepEqual(
      failure(() => b.layer(name, options)),
      failure(() => a.layer(name, options)),
    );
    assert.deepEqual(b.build(), a.build());
  }

  assert.deepEqual(replies.splice(0), ["layer"]);

  // Respect the original order even on a refused command. An invalid scale
  // stops before the inline definition, but an invalid weight follows it.
  const next = { name: "late", pattern: [1, -1] };

  for (const args of [{ linetypeScale: 0 }, { lineweight: 3 }]) {
    const draw = (d) => d.line([2, 3], [4, 6], { linetype: next, ...args });
    assert.deepEqual(
      failure(() => draw(b)),
      failure(() => draw(a)),
    );
    assert.deepEqual(b.build(), a.build());
  }

  assert.equal(b.build().linetypes.at(-1).name, "late");
  assert.deepEqual(replies.splice(0), ["linetype"]);

  const [base, draft] = start({ units: "in" });
  const stripe = { offset: [0.5, 1], base: [-0, 0.5], dashes: [-0, 1, -1], angle: 45 };
  const pattern = { lines: [stripe], description: "Brick", name: "BRICK" };
  const tile = { lines: [{ angle: 30, offset: [2, 1], base: [0, 0] }], name: "Tile" };

  for (const list of [
    [],
    "*Brick, Paving\n45, 0, 1, 0, 1\n*BRICK\n0, 0, 0, 1, 5\n",
    [pattern, tile, { ...tile, name: "brick" }],
    Array.from({ length: 50 }, (_, i) => ({ ...tile, name: "Test" + i })),
  ]) {
    const earlier = draft.build();
    const saved = JSON.stringify(earlier);
    base.patterns(list);
    assert.equal(draft.patterns(list), draft);
    assert.deepEqual(replies.splice(0), ["patterns"]);
    assert.deepEqual(draft.build(), base.build());
    assert.equal(JSON.stringify(draft.build()), JSON.stringify(base.build()));
    assert.equal(JSON.stringify(earlier), saved);
  }

  stripe.base[0] = 6;
  stripe.dashes[0] = 7;
  pattern.name = "Changed";
  const registered = draft.build().patterns[0];
  assert.equal(registered.name, "Brick");
  assert.deepEqual(registered.lines[0].base, [-0, 0.5]);
  assert.deepEqual(registered.lines[0].dashes, [-0, 1, -1]);

  const invalid = { ...tile, lines: [{ ...stripe, offset: [1, 0] }] };

  for (const rejected of [[{ ...tile, name: "Absent" }, tile, invalid], "*Empty\n", [null]]) {
    const before = draft.build();
    assert.deepEqual(
      failure(() => draft.patterns(rejected)),
      failure(() => base.patterns(rejected)),
    );
    assert.deepEqual(draft.build(), before);
    assert.deepEqual(replies.splice(0), []);
  }

  for (const builder of [base, draft])
    builder.hatch(
      [
        [0, 0],
        [3, 0],
        [3, 4],
        [0, 4],
      ],
      { pattern: { name: "bRick", scale: 0.25 } },
    );
  assert.deepEqual(draft.build(), base.build());
  assert.deepEqual(replies.splice(0), ["hatch"]);

  // No eager reads at the boundary. A getter sees the same call count even
  // if the record cannot go through a JSON request.
  function observed(engine) {
    const fields = [];

    const d = engine.createDrawing({
      get units() {
        fields.push("units");

        return "ft";
      },
    });

    d.layer("Pipe", {
      get color() {
        fields.push("color");

        return 5;
      },
    });

    return [fields, d.build()];
  }

  assert.deepEqual(observed(api), observed(reference));
  assert.deepEqual(replies, []);
}
