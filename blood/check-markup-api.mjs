// Compare both the public answer and the completed ABI reply. A declined
// call followed by a reference result must not count as a Blood hit.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ts from "../src/index.ts";
import { markupAPI } from "./markup-api.mjs";

const decoder = new TextDecoder();
const encoder = new TextEncoder();
const style = { name: "N", textHeight: 0.1, arrowSize: 0.05, landing: 0.1, gap: 0.05 };
const leader = { id: "entry", style: "N", text: "LOBBY", to: [0, 0] };

const label = {
  kind: "label",
  id: "wing",
  near: [8, 2],
  layer: "E-TEXT",
  textHeight: 0.11,
  within: 0.3,
  text: "WEST",
};

function builder() {
  const d = ts.createDrawing({ units: "in" });
  d.leaderStyle(style);

  return d;
}

function random() {
  let state = 934421;

  return (n) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;

    return Math.floor((state / 4294967296) * n);
  };
}

function sample(next) {
  const handles = [
    undefined,
    "A",
    "000a",
    "B",
    "0",
    "0000",
    "?",
    "02",
    "3",
    "FFFF000000000001",
    "1234567890abcdef0",
  ];

  const names = ["d", "α", "x", "missing", "__proto__"];

  const run = (index, xref) => {
    const fragments = [];
    const count = next(10);

    for (let i = 0; i < count; i++) {
      const f = {
        index: i,
        handle: handles[next(handles.length)],
        defs: [names[next(names.length)]],
      };

      if (xref === undefined && next(3) === 0) f.run = run(index, next(2) ? "X" : "Y");
      else if (next(5) !== 0) f.svg = next(6) ? String(next(99)) + "°" : "";
      fragments.push(f);
    }

    return {
      kind: "fragments",
      space: index === 0 ? "paper" : "model",
      viewport: index || undefined,
      xref,
      open: "(",
      between: "|",
      close: ")",
      empty: "∅",
      fragments,
    };
  };

  return {
    pieces: ["<svg>", { kind: "defs" }, run(0), run(1), run(2), { kind: "defs" }, "</svg>"],
    defs: { d: "D" + next(10), α: "A", ["__proto__"]: "P", x: "" },
  };
}

async function fixture() {
  const d = ts.createDrawing({ units: "in" });
  d.layer("A-WALL", () => d.rect([30, 40], 16, 10));
  d.text([32, 47], "SITE", { height: 1.25 });
  d.circle([38, 46], 3);
  d.block("ITEM", {}, () => {
    d.line([0, 0], [2, 3]);
    d.line([2, 3], [3, 4]);
  });
  d.insert("ITEM", [42, 43]);
  d.layout("Plan", { paper: "ARCH D" }, (sheet) => {
    d.text([1, 1], "PAPER", { height: 0.2 });
    sheet.viewport([2, 2], 20, 16, { center: [38, 45], ratio: 2 });
  });

  return ts.readDXF(ts.toDXF(d.build()), { geometry: true });
}

async function pictures(read, compare) {
  const entities = read.model.entities;
  const moved = new Set(entities.slice(1).map((e) => e.handle));
  const erased = new Set([entities[0].handle]);
  const added = new Set(["AB012"]);

  const only = {
    ...read,
    model: {
      ...read.model,
      entities: [
        { ...entities[1], at: [38, 46] },
        { kind: "circle", layer: "0", handle: "AB012", center: [39, 49], radius: 0.5 },
      ],
    },
  };

  for (const options of [{}, { layout: "Plan" }]) {
    const kept = ts.readPicture(read, options);
    const drawn = ts.readPicture(only, options);

    const all = new Set([
      ...erased,
      ...moved,
      ...read.layouts.flatMap((l) => l.entities?.map((e) => e.handle) ?? []),
    ]);

    compare("changesPicture", kept, { read, erased: all });
    compare("changesPicture", kept, { read, erased, moved, added, drawn });
    compare("editedPicture", kept, { erased, changed: moved, drawn });
  }

  const host = ts.createDrawing({ units: "in" });
  host.xref("FILE", "model.dwg", { attach: true });
  host.insert("FILE", [0, 0]);
  host.insert("FILE", [20, 10]);
  const loaded = await ts.readDXF(ts.toDXF(host.build()), { geometry: true });
  const kept = ts.readPicture(loaded, { xrefs: { FILE: read } });
  const drawn = ts.readPicture(loaded, { xrefs: { FILE: only } });
  compare("editedPicture", kept, { xref: "FILE", erased, changed: moved, drawn });
  compare("changesPicture", kept, { xref: "FILE", erased, moved, added, drawn, read });

  const workshop = await ts.readDWG(
    readFileSync(new URL("../test/workshop.dwg", import.meta.url)),
    { geometry: true },
  );

  const original = ts.readPicture(workshop);
  const handles = new Set(workshop.model.entities.map((e) => e.handle).filter(Boolean));
  compare("editedPicture", original, { erased: handles });
  compare("changesPicture", original, { moved: handles, read: workshop });

  const next = random();

  for (let i = 0; i < 80; i++) {
    const before = sample(next);

    const change = {
      xref: [undefined, "X", "Y"][next(3)],
      erased: new Set(["000b", "3", "?"]),
      moved: new Set(["0", "000A"]),
      added: new Set(["2", "FFFF000000000001"]),
      drawn: sample(next),
    };

    compare("editedPicture", before, { ...change, changed: change.moved });
    compare("changesPicture", before, change);
  }
}

function draw(fn, read, list, options) {
  const d = builder();
  d.line([20, 20], [21, 20]);
  const calls = [];

  for (const method of ["layer", "leader", "polyline"]) {
    const original = d[method];
    d[method] = function (...args) {
      calls.push([method, method === "layer" ? args[0] : args, args.length]);

      return original.apply(this, args);
    };
  }

  const placements = fn(d, read, list, options);

  return { placements, calls, drawing: d.build() };
}

function edited(fn, read) {
  let placements;

  const edit = ts
    .editDrawing({ file: "site.dxf", sha256: read.sha256, name: "Notes", ratio: 1 }, (e) =>
      e.model((d) => {
        d.leaderStyle(style);
        placements = fn(d, read, [label, leader]);
      }),
    )
    .build(read);

  return { placements, edit };
}

function failures(call, api, read) {
  const noEngine = markupAPI(() => undefined);
  const options = { ratio: 1, as: "lines", leaderLayer: "P" };
  const list = [leader, label];
  const expected = draw(ts.drawCallouts, read, list, options);
  assert.deepEqual(draw(noEngine.drawCallouts, read, list, options), expected);

  const incomplete = markupAPI(() =>
    encoder.encode(
      JSON.stringify({
        value: { layers: ["EXTRA"], actions: [], placements: expected.placements },
      }),
    ),
  );

  assert.deepEqual(draw(incomplete.drawCallouts, read, list, options), expected);

  const d = builder();
  const original = d.polyline;
  const error = new Error("stop after drawing");
  let count = 0;
  d.polyline = function (points) {
    count++;
    original.call(this, points);
    throw error;
  };

  assert.throws(
    () => api.drawCallouts(d, read, [leader], options),
    (e) => e === error,
  );
  assert.equal(count, 1);
  assert.deepEqual(
    d.build().entities.map((e) => e.kind),
    ["paragraph", "polyline"],
  );

  // A builder can reject a layer after it is defined. Nothing may run
  // twice, and no note should precede all the layer definitions.
  const rejected = builder();
  const defined = [];
  rejected.layer = (name) => {
    defined.push(name);

    if (defined.length === 2) throw error;

    return rejected;
  };

  assert.throws(
    () => api.drawCallouts(rejected, read, list, options),
    (e) => e === error,
  );
  assert.deepEqual(defined, ["P", "E-TEXT"]);
  assert.equal(rejected.build().entities.length, 0);

  let reads = 0;

  const opts = {
    get ratio() {
      reads++;

      return 1;
    },
  };

  const reference = draw(ts.drawCallouts, read, [leader], opts);
  const expectedReads = reads;
  reads = 0;
  assert.deepEqual(draw(api.drawCallouts, read, [leader], opts), reference);
  assert.equal(reads, expectedReads);

  for (const config of [{}, { ratio: 1, as: "bogus" }, { ratio: 1, leaderLayer: "NOT-LINES" }]) {
    assert.throws(() => draw(api.drawCallouts, read, list, config));
  }

  assert.throws(
    () => api.drawCallouts(ts.createDrawing({ units: "ft" }), read, list, { ratio: 1 }),
    /units/,
  );
  const kept = { pieces: ["<x/>"], defs: {} };
  assert.equal(call("tsdraft_markup", encoder.encode("{}"), 32, true), undefined);
  const request = encoder.encode(JSON.stringify({ op: "edited", kept }));
  const short = call("tsdraft_markup", request, 4, true);
  assert.equal(short.length, 4);
  const size = new DataView(short.buffer, short.byteOffset, 4).getUint32(0, true);
  const bytes = call("tsdraft_markup", request, size, true);
  assert.equal(bytes.length, size);
  assert.deepEqual(JSON.parse(decoder.decode(bytes)), { value: "<x/>" });
  const fragment = { handle: "a", index: 0, defs: [], svg: "same" };

  const run = {
    kind: "fragments",
    space: "model",
    open: "",
    between: "|",
    close: "",
    empty: "",
    fragments: [],
  };

  const drawn = { pieces: [{ ...run, fragments: [fragment, fragment] }], defs: {} };
  assert.equal(api.editedPicture({ pieces: [run], defs: {} }, { drawn }), "same|same");

  // Builder-only annotations in the wire format cannot be set by a
  // caller to supply a refusal or replace the resolved leader style.
  for (const fields of [{ _problem: "unrelated" }, { _source: { style: "wrong" } }]) {
    const input = [{ ...leader, ...fields }];
    assert.deepEqual(
      draw(api.drawCallouts, read, input, options),
      draw(ts.drawCallouts, read, input, options),
    );
  }

  const standard = ts.createDrawing({ units: "in", standard: ts.BUILT_IN_STANDARD });
  const view = standard.view("plan", { scale: "1in-10ft" });

  const [placed] = api.drawCallouts(standard, read, [{ ...leader, style: "notes", view }], {
    ratio: 120,
  });

  assert.equal(placed.placed, true);
  assert.equal(placed.leader.view, view);
  assert.equal(standard.build().entities.length, 1);
  let iterated = 0;

  const erased = {
    *[Symbol.iterator]() {
      iterated++;
      yield "a";
    },
  };

  assert.equal(api.editedPicture(kept, { erased }), "<x/>");
  assert.equal(iterated, 1);
}

// File text metrics belong to the read. A new drawing keeps its own
// Standard, and an edit's standard may resolve an id to a file style.
async function liveStyles(api, read, planned) {
  const narrow = { ...read, textStyles: read.textStyles.map((s) => ({ ...s, widthFactor: 0.3 })) };
  assert.deepEqual(
    draw(api.drawCallouts, narrow, [label], { ratio: 1 }),
    draw(ts.drawCallouts, narrow, [label], { ratio: 1 }),
  );

  const local = builder();
  local.textStyle({ name: "LOCAL", font: "Arial", widthFactor: 2 });
  const background = ts.createDrawing({ units: "in" });
  background.textStyle({ name: "LOCAL", font: "Arial", widthFactor: 0.3 });
  background.line([0, 30], [20, 30]);
  const shared = await ts.readDXF(ts.toDXF(background.build()), { geometry: true });
  const own = { ...label, textStyle: "LOCAL" };
  const [placed] = planned.drawCallouts(local, shared, [own], { ratio: 1 });
  assert.equal(placed.captured, true);
  delete placed.captured;
  const other = builder();
  other.textStyle({ name: "LOCAL", font: "Arial", widthFactor: 2 });
  assert.deepEqual([placed], ts.drawCallouts(other, shared, [own], { ratio: 1 }));
  assert.deepEqual(local.build(), other.build());

  const file = builder();
  file.line([50, 50], [51, 50]);
  const source = await ts.readDXF(ts.toDXF(file.build()), { geometry: true });

  const standard = ts.defineStandard({
    id: "company",
    version: "1",
    extends: ts.BUILT_IN_STANDARD,
    leaderStyles: {
      "site-note": { role: "note", styleName: "N", arrowSize: 0.1, landing: 0.1, gap: 0.05 },
    },
  });

  function place(fn) {
    let placements;

    const edit = ts
      .editDrawing(
        { file: "site.dxf", sha256: source.sha256, name: "Site", ratio: 1, standard },
        (e) =>
          e.model((d) =>
            d.layer("C-ANNO-TEXT", () => {
              placements = fn(d, source, [{ ...leader, style: "site-note" }]);
            }),
          ),
      )
      .build(source);

    return { placements, edit };
  }

  const expected = place(ts.drawCallouts);
  assert.equal(expected.placements[0].placed, true);
  const actual = place(planned.drawCallouts);
  assert.equal(actual.placements[0].captured, true);
  delete actual.placements[0].captured;
  assert.deepEqual(actual, expected);

  for (const [name, shaft] of [
    ["N", "none"],
    ["Standard", "curved"],
  ]) {
    const held = {
      ...source,
      leaderStyles: source.leaderStyles.map((row) =>
        row.name.toLowerCase() === name.toLowerCase() ? { ...row, shaft } : row,
      ),
    };

    const refused = (fn) => {
      let answer;
      ts.editDrawing({ file: "site.dxf", sha256: held.sha256, name: "Site", ratio: 1 }, (e) =>
        e.model((d) => {
          [answer] = fn(d, held, [{ ...leader, style: name }]);
        }),
      ).build(held);

      return answer;
    };

    const result = refused(planned.drawCallouts);
    assert.equal(result.captured, true);
    delete result.captured;
    assert.equal(result.code, "bad-input");
    assert.deepEqual(result, refused(ts.drawCallouts));
  }
}

// Drawing a standard's first note also defines its styles when drawing as
// lines. A different builder's otherwise identical view does neither.
function standardPlans(planned, read) {
  const create = () => ts.createDrawing({ standard: ts.BUILT_IN_STANDARD, units: "in" });

  function place(fn, as, foreign) {
    const d = create();
    const own = d.view("plan", { scale: "1in-10ft" });
    const view = foreign ? create().view("plan", { scale: "1in-10ft" }) : own;
    let placement;
    d.layer("C-ANNO-TEXT", () => {
      [placement] = fn(d, read, [{ ...leader, style: "notes", view }], { ratio: 120, as });
    });

    if (foreign) assert.equal(placement.code, "bad-input");
    else {
      assert.equal(placement.leader.view, view);
      delete placement.leader.view;
    }

    return { placement, drawing: d.build() };
  }

  for (const as of ["lines", "multileader"]) {
    for (const foreign of [false, true]) {
      const actual = place(planned.drawCallouts, as, foreign);
      assert.equal(actual.placement.captured, true);
      delete actual.placement.captured;
      assert.deepEqual(actual, place(ts.drawCallouts, as, foreign));
    }
  }
}

function liveTips(planned, read) {
  const options = { as: "lines", leaderLayer: "LEAD", ratio: 1 };

  function place(fn, bend, within) {
    const d = builder();

    if (bend)
      d.layer("LEAD", () => {
        d.line([-1, 0], [0, 0]);
        d.line([0, 0], [1, 0]);
      });
    else fn(d, read, [leader], options);
    const calls = [];
    const original = d.layer;
    d.layer = function (...args) {
      calls.push([args[0], args.length]);

      return original.apply(this, args);
    };

    const [second] = fn(d, read, [{ ...leader, id: "second", text: "EXIT", within }], options);

    return { second, calls, drawing: d.build() };
  }

  for (const bend of [false, true]) {
    for (const within of [0, 0.3]) {
      const expected = place(ts.drawCallouts, bend, within);

      if (within === 0) {
        assert.equal(expected.second.placed, false);
        assert.match(expected.second.reason, /another leader drawn as lines ends/);
      }

      const actual = place(planned.drawCallouts, bend, within);
      assert.equal(actual.second.captured, true);
      delete actual.second.captured;
      assert.deepEqual(actual, expected);
    }
  }
}

export async function checkMarkupAPI(call) {
  const read = await fixture();
  let reply;
  let sizes = 0;

  const api = markupAPI((symbol, input, ...args) => {
    const bytes = call(symbol, input, ...args);

    if (bytes?.length > 4) {
      const op = JSON.parse(decoder.decode(input)).op;

      if (op === "sizes") sizes++;
      reply = { op, value: JSON.parse(decoder.decode(bytes)).value };
    }

    return bytes;
  });

  await pictures(read, (name, kept, change) => {
    reply = undefined;
    const actual = api[name](kept, change);
    const expected = ts[name](kept, change);
    assert.equal(reply?.op, name === "changesPicture" ? "changes" : "edited");
    assert.equal(reply.value, expected);
    assert.equal(actual, expected);
  });
  assert.equal(sizes, 2);

  const next = random();

  const checks = [
    [[leader, label, leader], { ratio: 1 }],
    [
      [leader, label, { ...label, id: "second", near: [5, 3] }],
      { ratio: 1, as: "lines", leaderLayer: "P" },
    ],
    [[label], { ratio: 1 }],
    [[], { ratio: 12 }],
  ];

  for (let i = 0; i < 12; i++) {
    const c = {
      ...leader,
      to: [next(20), next(12)],
      text: ["DOOR", String(i)],
      side: i % 2 ? "left" : "right",
    };

    checks.push([[c], { ratio: 1 + next(6), as: i % 3 ? "lines" : "multileader" }]);
  }

  for (const [list, options] of checks) {
    reply = undefined;
    const expected = draw(ts.drawCallouts, read, list, options);
    const actual = draw(api.drawCallouts, read, list, options);
    assert.equal(reply?.op, "draw", JSON.stringify({ list, options }));
    assert.deepEqual(reply.value.placements, expected.placements);
    assert.deepEqual(actual, expected);
  }

  reply = undefined;
  const expected = edited(ts.drawCallouts, read);
  assert.deepEqual(edited(api.drawCallouts, read), expected);
  assert.equal(reply?.op, "draw");
  assert.deepEqual(reply.value.placements, expected.placements);

  const host = ts.createDrawing({ units: "in" });
  host.xref("ARCH", "base.dwg");
  host.insert("ARCH", [2, 2]);
  const missing = await ts.readDXF(ts.toDXF(host.build()), { geometry: true });

  for (const [file, config] of [
    [read, {}],
    [read, { as: "text", leaderLayer: "BAD" }],
    [read, { ratio: 1, leaderLayer: "BAD" }],
    [missing, { ratio: 1 }],
  ]) {
    reply = undefined;
    assert.throws(
      () => draw(ts.drawCallouts, file, [leader], config),
      (error) => {
        const expected = { name: error.name, message: error.message };
        assert.throws(() => draw(api.drawCallouts, file, [leader], config), expected);
        assert.deepEqual(reply?.value, { error: error.name, message: error.message });

        return true;
      },
    );
  }

  // Prove the plan is executed by the adapter itself. Keep a full Blood
  // reply but attach a marker that no reference fallback could produce.
  const planned = markupAPI((...args) => {
    const bytes = call(...args);

    if (!bytes || bytes.length === 4) return bytes;
    const result = JSON.parse(decoder.decode(bytes));
    result.value.placements[0].captured = true;

    return encoder.encode(JSON.stringify(result));
  });

  const d = builder();
  let held;
  d.leader = (text, opts) => {
    held = { text, opts };

    return d;
  };

  const [placed] = planned.drawCallouts(d, read, [leader], { ratio: 1 });
  assert.equal(placed.captured, true);
  assert.equal(placed.leader, held.opts);
  assert.equal(placed.text, held.text);
  assert.equal(placed.path[0], placed.leader.to);
  // A prior leader elsewhere on the layer must not disable the Blood path.
  const other = builder();
  other.layer("LEAD", () => other.line([15, 15], [16, 15]));

  const [fresh] = planned.drawCallouts(other, read, [leader], {
    ratio: 1,
    as: "lines",
    leaderLayer: "LEAD",
  });

  assert.equal(fresh.captured, true);
  liveTips(planned, read);
  await liveStyles(api, read, planned);
  standardPlans(planned, read);
  failures(call, api, read);
}
