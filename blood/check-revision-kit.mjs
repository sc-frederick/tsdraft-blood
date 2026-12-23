import assert from "node:assert/strict";
import { createDrawing, editDrawing, rectangleRoute, toDXF } from "../src/index.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { revisionKit } from "../src/edit/revision.ts";
import { editBuilderAPI } from "./edit-builder.mjs";
import { revisionKitAPI } from "./revision-kit.mjs";

const revision = { number: "2", date: "12/01/26", description: "MEP", by: "AB" };

const grid = {
  layout: "plan-ÿ",
  window: [
    [22.9, 0.9],
    [32.1, 4.1],
  ],
};

const windowBox = {
  window: [
    [6, 6],
    [9, 8],
  ],
};

function sheet({
  blank = true,
  up = false,
  layers = ["G-ANNO-REVS"],
  two = false,
  paragraph = false,
} = {}) {
  const d = createDrawing({ units: "in" });

  for (const name of layers) d.layer(name, { color: 3 });
  d.block("REVDELTA", {}, () => {
    d.polyline(
      [
        [-0.15, -0.1],
        [0.15, -0.1],
        [0, 0.16],
      ],
      true,
    );
    d.attribute("REV_NO", [0, -0.05], { value: "", height: 0.1, align: "center" });
    d.attribute("REMARK", [0, -0.15], { value: "", height: 0.1 });
  });
  d.block("Title", {}, () => {
    for (const n of [1, 10, 2]) {
      d.attribute("REV" + n, [30, n], { value: "", height: 0.08 });
      d.attribute("REV-DATE" + n, [31, n], { value: "", height: 0.08 });
      d.attribute("DESC" + n, [32, n], { value: "", height: 0.08 });
    }
  });
  d.line([-20, 0], [12, 1]);
  d.circle([1, 1], 0.5);
  d.text([1, 2], "NOTE", { height: 0.2 });
  d.layout("PLAN-Ÿ", { paper: "ARCH D" }, (s) => {
    s.viewport([2, 2], 9, 12, { center: [0, 0], ratio: 2 });
    s.viewport([12, 3], 9, 12, { center: [0, 0], ratio: 2, twist: 30 });
    d.insert("Title", [0, 0], { attributes: { REV1: "1" } });
    const x = [23, 24, 27, 30, 32];
    const y = blank ? [4, 3, 2, 1] : [4, 3, 2];

    for (const v of y) d.line([x[0], v], [x.at(-1), v]);

    for (const u of x) d.line([u, y[0]], [u, y.at(-1)]);

    if (up) y.reverse();
    [
      ["NO.", "DATE", "DESCRIPTION", "BY"],
      ["1", "10/01/26", "PERMIT", "SF"],
    ].forEach((values, j) => {
      values.forEach((v, i) => {
        const at = [x[i] + 0.1, Math.min(y[j], y[j + 1]) + 0.3];

        if (paragraph && j === 1 && i === 2) d.paragraph(v, { at, height: 0.15, width: 2 });
        else d.text(at, v, { height: 0.1 });
      });
    });
  });

  if (two)
    d.layout("B", { paper: "ARCH D" }, (s) =>
      s.viewport([2, 2], 18, 10, { center: [0, 0], ratio: 1 }),
    );

  return readDXFNow(toDXF(d.build()), { geometry: true });
}

function outcome(body) {
  try {
    return body();
  } catch (e) {
    return { name: e.name, message: e.message, statement: e.statement };
  }
}

// Observe the kit independently of the builder, including statement ranges,
// identity of the after-read and the exact options sent to a drawing.
function observe(make, read, body) {
  const events = [];
  const entities = [];
  let statements = 0;

  const d = {
    build: () => ({ entities }),
    layer(name, fn) {
      events.push(["layer", name]);
      fn();
    },
  };

  for (const method of ["cloud", "insert", "text", "paragraph"]) {
    d[method] = (...args) => {
      events.push([method, ...args]);
      entities.push(args);
    };
  }

  const kit = make({
    read: () => read,
    drawing(layout) {
      events.push(["drawing", layout]);

      return d;
    },
    fail(message) {
      throw new Error(message);
    },
    hold: (method) => method.name,
    recall: (...args) => events.push(["recall", ...args]),
    count: () => statements,
    change(...args) {
      statements++;
      events.push(["change", ...args]);
    },
    row(...args) {
      statements += 2;
      events.push(["row", ...args]);
    },
  });

  const result = outcome(() => {
    const value = body(kit, read, events);
    kit.finish(() => {
      events.push("after");

      return read;
    }, []);

    return value;
  });

  return { events, result, record: kit.record() };
}

export function checkRevisionKit(call) {
  const hits = new Set();
  const decoder = new TextDecoder();
  let decline;
  let retries = 0;

  const native = (name, input, ...args) => {
    if (name !== "tsdraft_revision_kit") return call(name, input, ...args);
    const request = JSON.parse(decoder.decode(input));

    if (decline === request.op) return;
    const bytes = call(name, input, ...args);
    assert.ok(bytes?.length, "Blood declined " + request.op);

    if (bytes.length > 4) hits.add(request.op);
    else if (bytes.length === 4) retries++;

    return bytes;
  };

  const api = revisionKitAPI(native);
  const builder = editBuilderAPI(native);
  const read = sheet();
  const h = read.model.entities[0].handle;
  const title = read.layouts[0].entities.find((e) => e.kind === "insert").handle;

  function same(body, r = read) {
    const expected = observe(revisionKit, r, body);
    assert.deepEqual(observe(api.revisionKit, r, body), expected);

    return expected;
  }

  function compare(body, r = read) {
    const source = { file: "firm.dxf", sha256: r.sha256, name: "rev-2" };
    const expected = outcome(() => editDrawing(source, body).build(r));
    const actual = outcome(() => builder.editDrawing(source, body).build(r));
    assert.deepEqual(actual, expected);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected));

    return actual;
  }

  const both = (kit, r, events) => {
    const rev = kit.revision({ ...revision, number: "漢/📐" });

    const c = rev.cloud([r.model.entities[0].handle], {
      layout: "plan-ÿ",
      route(target) {
        assert.equal(target.read, r);
        const { read: _source, ...fields } = target;
        events.push(fields);

        return rectangleRoute(target);
      },
    });

    rev.delta({ cloud: c });
    kit.delta([-1, 1], { model: true, scale: 2, rotation: 33 });

    return c;
  };

  assert.ok(same(both).result.id);
  same((kit) => kit.revision(revision).row({ layout: "plan-ÿ" }));
  same((kit) =>
    kit.revision(revision).row({ titleBlock: title, tags: { number: "rev2", by: "DESC2" } }),
  );
  same((kit) => kit.revision(revision).row({ grid }));
  same((kit) => kit.revision(revision).row({ grid }), sheet({ blank: false }));
  same((kit) => kit.revision(revision).cloud(windowBox, { model: true, arc: 2 }));
  same((kit) => kit.revision(revision).cloud(windowBox, { layout: "PLAN-Ÿ", route: () => [] }));
  same((kit) =>
    kit.revision(revision).cloud(windowBox, {
      layout: "PLAN-Ÿ",
      route: () => [
        [-50, -50],
        [50, -50],
        [50, 50],
        [-50, 50],
      ],
    }),
  );
  same((kit) => kit.revision(revision).cloud([h]), sheet({ two: true }));

  for (const bad of [
    null,
    [],
    {},
    { number: "" },
    { number: "a".repeat(65) },
    { number: "📐".repeat(33) },
    { number: "2", date: 1 },
    { number: "x", delta: null },
  ]) {
    same((kit) => kit.revision(bad));
  }

  for (const bad of [
    (kit) => kit.cloud([]),
    (kit) => kit.delta(null),
    (kit) => {
      kit.revision(revision);
      kit.revision({ number: "1" });
    },
    (kit) => kit.revision(revision).row(null),
    (kit) => kit.revision(revision).row({ layout: "Z" }),
    (kit) => kit.revision(revision).row({ grid: {} }),
    (kit) => kit.revision(revision).row({ grid: windowBox }),
    (kit) => kit.revision(revision).row({ grid: { ...grid, layout: "Missing" } }),
    (kit) => kit.revision(revision).cloud(["F".repeat(39) + "📐"]),
    (kit) => kit.revision(revision).delta({ cloud: { id: "other" } }),
    (kit) => kit.revision(revision).row({ titleBlock: title, tags: { number: "INVALID" } }),
    (kit) => kit.revision(revision).row({ grid, columns: { date: 2 } }),
    (kit) => kit.revision(revision).row({ grid, columns: { number: -1 } }),
    (kit) => {
      const rev = kit.revision(revision);
      rev.row({ layout: "PLAN-Ÿ" });
      rev.row({ titleBlock: title });
    },
    (kit) => kit.revision(revision).cloud(null),
    (kit) => kit.revision(revision).cloud([h], null),
    (kit) => kit.revision(revision).cloud([h], { route: 3 }),
    (kit) => kit.revision(revision).cloud([h], { layout: "X" }),
    (kit) => kit.revision(revision).cloud([h], { layout: "X", model: true }),
    (kit) => kit.revision(revision).cloud([h], { arc: 0 }),
    (kit) => kit.revision(revision).cloud([]),
    (kit) => kit.revision(revision).cloud(["BAD-HANDLE"]),
    (kit) => kit.revision(revision).cloud(["0000ffFF"]),
    (kit) => kit.revision(revision).cloud([title], { model: true }),
    (kit) => kit.revision(revision).cloud(windowBox),
    (kit) =>
      kit.revision(revision).cloud({
        window: [
          [0, 0],
          [1, 0],
        ],
      }),
    (kit) => kit.revision(revision).delta([]),
    (kit) => kit.revision(revision).delta({ cloud: "none" }),
    (kit) => kit.revision(revision).delta([0, 0]),
    (kit) => kit.revision(revision).delta([0, 0], { layout: "bad" }),
    (kit) => kit.revision(revision).delta([0, 0], { model: true, scale: 0 }),
    (kit) => kit.revision({ ...revision, delta: { tag: "unknown" } }).delta([0, 0]),
  ])
    assert.ok(same(bad).result.message);

  for (const layers of [[], ["REV-1", "REV-2"], ["REV", "A-REV"], ["SHRUB-REV", "CLOUD"]]) {
    same(
      (kit, r) => kit.revision(revision).cloud([r.model.entities[0].handle], { model: true }),
      sheet({ layers }),
    );
  }

  const built = compare((e, r) => {
    const rev = e.revision(revision);
    const cloud = rev.cloud([r.model.entities[0].handle]);
    rev.delta({ cloud });
    rev.row({ layout: "plan-ÿ" });
    e.move([r.model.entities[0].handle], { by: [0, 1] });
  });

  assert.ok(built.additions?.layouts["PLAN-Ÿ"].length >= 3, JSON.stringify(built).slice(0, 200));
  compare((e, r) => {
    const handle = r.model.entities[2].handle;
    e.revision(revision).cloud([handle], { model: true });
    e.change(handle, { text: "A" });
  });
  compare((e, r) => {
    const handle = r.model.entities[1].handle;
    e.revision(revision).cloud([handle]);
    e.erase(handle);
  });

  for (const options of [
    {},
    { blank: false },
    { up: true },
    { up: true, blank: false },
    { paragraph: true },
  ]) {
    const made = compare((e) => e.revision(revision).row({ grid }), sheet(options));
    assert.ok(made.revision?.rowAdditions?.length, JSON.stringify(made).slice(0, 200));
  }

  compare((e) => {
    const rev = e.revision(revision);
    assert.throws(() => rev.cloud([]));
    rev.cloud(windowBox, { model: true });
  });
  const thrown = new Error("route refused");
  assert.throws(
    () =>
      builder
        .editDrawing({ file: "firm.dxf", sha256: read.sha256, name: "r" }, (e) =>
          e.revision(revision).cloud(windowBox, {
            model: true,
            route() {
              throw thrown;
            },
          }),
        )
        .build(read),
    (e) => e === thrown,
  );

  // An invalid delta is rejected before a reader that might itself fail.
  for (decline of [undefined, "delta"]) {
    const early = api.revisionKit({
      read() {
        throw new Error("reader");
      },
      fail(message) {
        throw new Error(message);
      },
    });

    const r = early.revision(revision);
    assert.throws(() => r.delta(null), /delta: at is a point/);
    assert.throws(() => r.delta([0, 0], null), /delta: options is an object/);
    assert.throws(() => r.delta([0, 0]), /reader/);
  }

  decline = undefined;
  const many = Array(20000).fill(h);
  same((kit) => kit.revision(revision).cloud(many, { model: true }));
  assert.ok(retries > 0);
  decline = "row";
  same((kit) => kit.revision(revision).row({ grid }));

  for (decline of ["revision", "cloud", "delta", "plans", "outline", "insert"]) same(both);
  decline = undefined;
  same((kit) => {
    const rev = kit.revision(revision);
    rev.row({ layout: "PLAN-Ÿ" });
    rev.cloud(windowBox, { model: true, arc: NaN });
  });
  // A refused route must leave no gap in the next cloud's id.
  same((kit) => {
    const rev = kit.revision(revision);
    assert.throws(() => rev.cloud(windowBox, { model: true, route: false }));
    const c = rev.cloud(windowBox, { model: true });
    kit.revision({ ...revision, layer: "Other" }).delta({ cloud: c.id });

    return c;
  });

  const denied = {
    ...read,
    layers: read.layers.map((l) =>
      l.name === "G-ANNO-REVS" ? { ...l, on: false, frozen: true, plot: false } : l,
    ),
  };

  same((kit) => kit.revision(revision).cloud(windowBox, { model: true }), denied);
  assert.deepEqual([...hits].sort(), [
    "cloud",
    "delta",
    "insert",
    "outline",
    "plans",
    "revision",
    "row",
  ]);
}
