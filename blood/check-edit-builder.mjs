import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ts from "../src/index.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { editSpaceOf } from "../src/edit/spaces.ts";
import { editBuilderAPI } from "./edit-builder.mjs";

const decoder = new TextDecoder();

const source = {
  file: "job.dxf",
  sha256: "AB".repeat(32),
  name: "Rev-A",
  ratio: 48,
  only: { layouts: ["A-01"] },
  sheets: ["a.dxf"],
};

function result(run) {
  try {
    return run();
  } catch (error) {
    if (!(error instanceof ts.EditError)) throw error;

    return { error: error.message, statement: error.statement };
  }
}

function sheet() {
  const d = ts.createDrawing({ units: "in" });
  d.layer("Wall", { color: 1 }).layer("G-ANNO-REVS", { color: 3 });
  d.textStyle({ name: "Label", font: "Arial" });

  for (const x of [0, 10]) d.line([x, 0], [x, 20]);

  for (const y of [0, 10, 20]) d.line([0, y], [10, y]);
  d.text([5, 15], "Dog", { height: 1, align: "middle", style: "Label" });
  d.text([5, 5], "Lot", { height: 1, align: "middle", style: "Label" });
  d.layout("A-01", { paper: "ARCH D" }, (s) =>
    s.viewport([2, 2], 20, 15, { center: [5, 10], ratio: 2 }),
  );

  return readDXFNow(ts.toDXF(d.build()), { geometry: true });
}

export function checkEditBuilder(call) {
  const ops = [];
  const revisions = [];

  const api = editBuilderAPI((symbol, input, capacity, optional) => {
    if (symbol === "tsdraft_revision_kit") {
      const bytes = call(symbol, input, capacity, optional);

      if (bytes?.length > 4) revisions.push(JSON.parse(decoder.decode(input)).op);

      return bytes;
    }

    assert.equal(symbol, "tsdraft_edit_builder");
    const reply = call(symbol, input, capacity, optional);

    if (reply?.length > 4) ops.push(JSON.parse(decoder.decode(input)).op);

    return reply;
  });

  assert.deepEqual(Object.keys(api).sort(), ["editDrawing", "statementCall"]);
  const read = sheet();

  const compare = (body, r = read, s = source) => {
    const expected = result(() => ts.editDrawing(s, body).build(r));
    const actual = result(() => api.editDrawing(s, body).build(r));
    assert.deepEqual(actual, expected);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected));

    if (actual.statements)
      for (const i of actual.statements.keys()) {
        assert.deepEqual(api.statementCall(actual, i), ts.statementCall(expected, i));
        assert.deepEqual(ts.statementCall(actual, i), api.statementCall(actual, i));
        assert.deepEqual(api.statementCall(expected, i), ts.statementCall(expected, i));
      }

    return actual;
  };

  const quiet = api.editDrawing(source);
  assert.equal(quiet.source, source);
  assert.equal(quiet.takesXrefs, undefined);
  const first = quiet.build(() => assert.fail("unexpected file read"));
  assert.equal(first.only, source.only);
  assert.notEqual(first.sheets, source.sheets);
  assert.deepEqual(first, ts.editDrawing(source).build(read));
  assert.equal(api.statementCall(first, 0), undefined);
  const xrefs = { base: read };
  let loads = 0;
  let runs = 0;

  const live = api.editDrawing(source, (b, r, x) => {
    runs++;
    assert.equal(x, xrefs);
    assert.equal(loads, runs - 1);
    assert.ok("header" in r);
    assert.equal(r.header, read.header);
    assert.deepEqual(Object.keys(r), Object.keys(read));
    assert.equal(loads, runs);
    b.erase("0f");
  });

  assert.equal(live.takesXrefs, true);

  for (let i = 0; i < 2; i++)
    live.build(() => {
      loads++;

      return read;
    }, xrefs);
  assert.equal(runs, 2);
  assert.equal(loads, 2);

  const before = ops.length;

  const statements = compare((b, r) => {
    assert.equal(r, read);
    b.stale({ file: "A.dwg", handle: "00a" }, "Update");
    b.unchanged({ file: "B.dwg", handle: "0A" });
    b.erase("000", "00aB", "FFeeddccbbaa0011");
    const by = [1, -0];
    b.move(["0001"], { scale: 1, by, about: [4, 3], rotate: 50 });
    by[0] = 90;
    b.mirror(
      ["2"],
      [
        [0, 1],
        [2, 3],
      ],
    );
    b.copy(["5"], {
      by: [1, 2],
      mirror: [
        [0, 0],
        [2, 1],
      ],
    });
    b.stretch(["1", "f0"], {
      by: [2, 3],
      window: [
        [0, 0],
        [10, 4],
      ],
    });
    b.vertices("0af", {
      bulges: [0, 0.5],
      points: [
        [0, 0],
        [3, 4],
        [5, 7],
      ],
    });
    const replace = ["a", "b"];
    b.change("00c", {
      attributes: { ID: { replace } },
      text: { replace },
      layer: "Wall",
      trueColor: 5,
    });
    replace[0] = "later";
    b.layer("Wall", { on: false, locked: true });
    b.xref("P", { path: "../plan.dwg" });
    b.viewport("01a", { center: [0, -0], width: 5, freeze: ["Wall"] });
  });

  assert.deepEqual(ops.slice(before), [
    "begin",
    "workbook",
    "workbook",
    "erase",
    "move",
    "mirror",
    "copy",
    "stretch",
    "vertices",
    "change",
    "layer",
    "xref",
    "viewport",
    "finish",
  ]);
  assert.match(api.statementCall(statements, 0).file, /check-edit-builder\.mjs$/);
  assert.equal(
    api.statementCall({ ...statements, statements: [...statements.statements] }, 0),
    undefined,
  );
  assert.equal(statements.statements[1].transform.by[0], 1);
  assert.equal(statements.statements[6].changes.attributes.ID.replace[0], "a");

  const drawing = compare((b) => {
    b.layer("wALL", { frozen: true });
    b.model((d) => {
      assert.equal(editSpaceOf(d).layers.get("wall")[0].frozen, true);
      d.layer("Extra", { color: 5 }, () => d.line([1, 2], [4, 6]));
    });
    b.layout("a-01", (d) => d.layer("Extra", { color: 5 }, () => d.circle([1, 1], 0.5)));
    b.layout("A-01", (d) => d.line([4, 0], [1, 2]));
  });

  assert.equal(drawing.additions.layouts["A-01"].length, 2);
  assert.equal(drawing.additions.definitions.layers.length, 1);
  assert.deepEqual(ops.slice(-3), ["model", "additions", "finish"]);

  const row = compare((b) =>
    b.row(
      {
        window: [
          [-1, -1],
          [11, 21],
        ],
      },
      { after: 0, cells: ["go"] },
    ),
  );

  assert.ok(row.statements.length);

  const rev = compare((b, r) => {
    const revision = b.revision({
      number: "2",
      date: "12/01/26",
      description: "MEP",
      by: "A",
      layer: "G-ANNO-REVS",
    });

    revision.cloud([r.model.entities[0].handle], { model: true });
    b.move([r.model.entities[0].handle], { by: [0, 3] });
  });

  assert.ok(rev.additions.model.length);

  assert.equal(rev.revision.number, "2");
  assert.deepEqual(revisions, ["revision", "cloud", "plans"]);

  const { read: dwg } = readDWGBytes(
    readFileSync(new URL("../test/workshop.dwg", import.meta.url)),
    { geometry: true },
  );

  const work = compare(
    (b, r) => {
      const [outline] = r.model.entities;
      b.copy([outline.handle], { by: [7, 3] });
      b.layer(outline.layer, { locked: true });
    },
    dwg,
    { file: "workshop.dwg", name: "Sheet", sha256: dwg.sha256 },
  );

  assert.equal(work.statements.length, 2);

  const refusals = [
    (b) => b.erase("bad!"),
    (b) => b.erase("a".repeat(39) + "😀"),
    (b) => b.erase(null),
    (b) => b.move(["no"], { scale: 0 }),
    (b) => b.move("12", { rotate: 4 }),
    (b) => b.copy(["1"], { scale: 0 }),
    (b) => b.mirror(["1"]),
    (b) =>
      b.mirror(
        ["2"],
        [
          [3, 2],
          [3, 2],
        ],
      ),
    (b) =>
      b.stretch(["a"], {
        window: [
          [0, 0],
          [1, 1],
        ],
        by: [0, 0],
      }),
    (b) => b.vertices("a", { points: [[0, 0]] }),
    (b) => b.change("a", { move: {} }),
    (b) => b.change("1", { text: { replace: ["", "new"] } }),
    (b) => b.layer("", {}),
    (b) => b.xref("grid", { path: 7 }),
    (b) => b.viewport("b", { ratio: 0 }),
    (b) => b.unchanged({ file: "", handle: "1" }),
    (b) => b.stale({ file: "a", handle: "1" }, " "),
    (b) => {
      b.unchanged({ file: "p", handle: "00a" });
      b.unchanged({ file: "p", handle: "a" });
    },
    (b) => b.layout("missing", () => assert.fail()),
    (b) => b.model((d) => d.layout()),
    (b) => b.layout("A-01", (d) => d.viewport()),
    (b) => b.cloud([]),
    (b) => b.delta([1, 1]),
    (b) => b.row({}, null),
  ];

  for (const refuse of refusals) {
    const failure = compare((b) => {
      b.erase("1");
      refuse(b);
    });

    assert.equal(failure.statement, 1);
  }

  for (const ratio of [-0, 1e-7, 1e16, 1e21, "1", NaN, Infinity]) {
    const failure = compare(() => assert.fail("ratio must fail before callback"), read, {
      ...source,
      ratio,
    });

    assert.equal(failure.statement, 0);
  }

  for (const insunits of [0, 3, 7]) {
    const failure = compare((b) => b.model(() => assert.fail()), { ...read, header: { insunits } });
    assert.equal(failure.statement, 0);
  }

  compare((b) => b.model((d) => d.line([0, 0], [1, 1])), read, { ...source, units: "ft" });

  const conflict = compare((b) => {
    b.model((d) => d.layer("Extra", { color: 5 }));
    b.layout("A-01", (d) => d.layer("Extra", { color: 4 }));
  });

  assert.match(conflict.error, /spaces define/);

  // A deterministic mix of valid and invalid calls, including recovery
  // after a caught failure. Check the statement offset on every rejection.
  let seed = 145;

  function next() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return seed;
  }

  const cases = Array.from({ length: 160 }, () => {
    const handle = (next() % 1000).toString(16).padStart(5, "0");
    const a = next() % 13;
    const n = (next() % 400) - 85;

    return [handle, a, n];
  });

  const mixed = compare((b) => {
    let count = 0;

    for (const [h, a, n] of cases) {
      try {
        if (a < 4) b.move([h], { by: [a, n], scale: n, about: [n, a] });
        else if (a < 7) b.change(h, { color: n });
        else if (a < 10) b.layer("L" + a, { color: n });
        else b.viewport(h, { ratio: n });
        count++;
      } catch (error) {
        if (!(error instanceof ts.EditError)) throw error;
        assert.equal(error.statement, count);
      }
    }
  });

  assert.ok(mixed.statements.length > 0 && mixed.statements.length < cases.length);

  const custom = compare((b) => {
    b.move(["a"], { by: [0, 2], about: undefined });
    b.change("a", { text: "\ud800" });
    b.viewport("B", { on: false, freeze: undefined });
    b.layer("X", new Proxy({ locked: true }, {}));
  });

  assert.equal(custom.statements.length, 4);
  let callbacks = 0;
  let getters = 0;

  const host = editBuilderAPI(() => undefined)
    .editDrawing(source, (b) => {
      callbacks++;
      b.change("a", {
        get color() {
          getters++;

          return 4;
        },
      });
      b.model((d) => {
        callbacks++;
        d.line([0, 0], [1, 1]);
      });
    })
    .build(read);

  assert.equal(callbacks, 2);
  assert.equal(host.statements[0].changes.color, 4);
  assert.ok(getters > 0);
  // Retry a large statement, then interleave another builder. Neither
  // operation may run the outer callback again or retain its handles.
  let entered = 0;
  let retries = 0;

  const nested = editBuilderAPI((...args) => {
    const bytes = call(...args);

    if (bytes?.length === 4) retries++;

    return bytes;
  });

  const long = "a".repeat(70000);

  const outer = nested
    .editDrawing(source, (b) => {
      entered++;
      b.change("a", { text: long });
      const inner = nested.editDrawing(source, (q) => q.erase("b")).build(read);
      assert.equal(inner.statements[0].handles[0], "B");
      b.erase("c");
    })
    .build(read);

  assert.equal(outer.statements.length, 2);
  assert.equal(outer.statements[0].changes.text, long);
  assert.equal(retries, 1);
  assert.equal(entered, 1);
  const sentinel = new Error("user callback");
  assert.throws(
    () =>
      api
        .editDrawing(source, () => {
          throw sentinel;
        })
        .build(read),
    (e) => e === sentinel,
  );
}
