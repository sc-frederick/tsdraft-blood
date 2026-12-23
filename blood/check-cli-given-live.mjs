import assert from "node:assert/strict";
import { recordCalls } from "../src/callsite.ts";
import * as library from "../src/index.ts";
import {
  drawingsOf,
  exportedXrefs,
  givenDrawings,
  givenErrors,
} from "../cli/src/worker/exports.ts";
import { cliGivenAPI } from "./cli-given.mjs";

const unexpected = () => assert.fail("expected a native drawing export result");
const ref = (name, attach = true) => ({ name, path: name + ".dwg", attach });

const model = (...xrefs) => ({
  format: 0,
  dxf: "R2018",
  units: "in",
  layers: [{ name: "0", color: 7 }],
  entities: [],
  xrefs,
});

function sameBindings(actual, expected) {
  assert.deepEqual([...actual.keys()], [...expected.keys()]);
  const keys = [...actual.keys()];
  let i = 0;

  for (const [xref, expectedValue] of expected) {
    assert.equal(keys[i++], xref);
    const value = actual.get(xref);
    assert.equal(value.drawing, expectedValue.drawing);
    assert.equal(value.name, expectedValue.name);
    assert.equal(value.preview, expectedValue.preview);
    assert.deepEqual(value.errors, expectedValue.errors);
    sameBindings(value.nested, expectedValue.nested);
  }
}

function fallbacks(api, host, good) {
  let touched = 0;

  const trap = () => {
    touched++;
    throw new Error("unexpected access");
  };

  const unsafe = new Proxy(
    {},
    { get: trap, ownKeys: trap, getOwnPropertyDescriptor: trap, getPrototypeOf: trap },
  );

  const fallback = (...args) => args;
  const accessor = Object.defineProperty({}, "Base", { enumerable: true, get: trap });
  const nested = { drawing: good, xrefs: accessor };
  const wrapper = Object.defineProperty({}, "drawing", { get: trap });
  const held = { ...host, xrefs: [Object.defineProperty({}, "name", { get: trap })] };

  for (const source of [unsafe, accessor, { Base: unsafe }, { Base: wrapper }, { Base: nested }]) {
    const result = api.givenDrawings(library, host, source, [], fallback);
    assert.equal(result[2], source);
  }

  for (const source of [accessor, unsafe]) {
    assert.equal(api.exportedXrefs(library, host, source, fallback)[2], source);
  }

  assert.equal(api.exportedXrefs(library, held, { Base: good }, fallback)[1], held);
  assert.equal(api.givenDrawings(library, host, {}, [["Base", unsafe]], fallback)[1], host);

  const errors = new Map([
    [
      host.xrefs[0],
      {
        preview: false,
        errors: [Object.defineProperty({}, "message", { get: trap })],
        nested: new Map(),
      },
    ],
  ]);

  assert.equal(api.givenErrors(errors, [], fallback)[0], errors);
  assert.equal(api.givenErrors(unsafe, [], fallback)[0], unsafe);
  assert.equal(touched, 0);

  const noNative = cliGivenAPI(() => undefined);
  const refs = { Base: good };
  assert.equal(noNative.exportedXrefs(library, host, refs, fallback)[2], refs);
  assert.equal(noNative.givenDrawings(library, host, refs, [], fallback)[2], refs);
}

export function checkCliGiven(call) {
  const seen = new Set();

  const api = cliGivenAPI((symbol, input, ...args) => {
    assert.equal(symbol, "tsdraft_cli_given");
    seen.add(JSON.parse(new TextDecoder().decode(input)).op);

    return call(symbol, input, ...args);
  });

  const good = model();

  const bad = {
    ...good,
    entities: [{ kind: "line", id: "source", from: [0, 0], to: [1, 2], layer: "Missing" }],
  };

  const host = model(ref("Base", false), ref("Other"), ref("BORDER"), ref("Unbound"));
  const child = model(ref("Plan"), ref("Survey", false), ref("Back"));
  const site = { file: "file:///example.ts", line: 12, column: 6 };
  const linted = [];

  const current = {
    ...library,
    lint(drawing) {
      linted.push(drawing);

      return library.lint(drawing).map((d) => ({ ...d, call: site }));
    },
  };

  function check(drawing, referenced, previews = []) {
    const exported = api.exportedXrefs(current, drawing, referenced, unexpected);
    const wanted = exportedXrefs(current, drawing, referenced);
    assert.equal(Object.getPrototypeOf(exported), null);
    assert.deepEqual(Object.keys(exported), Object.keys(wanted));

    for (const key of Object.keys(wanted)) assert.equal(exported[key], wanted[key]);
    const expected = givenDrawings(current, drawing, wanted, previews);
    const order = linted.splice(0);
    const found = api.givenDrawings(current, drawing, exported, previews, unexpected);
    assert.equal(linted.length, order.length);

    for (const [i, doc] of linted.entries()) assert.equal(doc, order[i]);
    linted.length = 0;
    sameBindings(found, expected);
    const drawings = drawingsOf(found);
    const original = drawingsOf(expected);
    assert.equal(drawings.length, original.length);

    for (const [i, doc] of original.entries()) assert.equal(drawings[i], doc);

    for (const chain of [[], ["Outside"]]) {
      const errors = api.givenErrors(found, chain, unexpected);
      assert.deepEqual(errors, givenErrors(expected, chain));

      for (const error of errors) assert.equal(error.call, site);
    }

    return found;
  }

  const pair = { drawing: child, xrefs: { plan: good, PLAN: bad, Survey: bad, Back: host } };
  check(host, { "Base.dwg": good, unknown: bad });
  check(host, { base: pair, BASE: bad, other: pair }, [
    ["border", bad],
    ["Base", good],
  ]);
  const repeated = check(host, { Base: bad, Other: bad }, [["BORDER", good]]);
  assert.equal(repeated.get(host.xrefs[0]).errors, repeated.get(host.xrefs[1]).errors);
  check(host, {
    Base: { drawing: child, xrefs: { Plan: good } },
    Other: { drawing: child, xrefs: { Plan: bad } },
  });
  check(
    host,
    { Base: { drawing: bad, xrefs: { Plan: bad } }, Other: { drawing: good, images: 42 } },
    [["Base", good]],
  );
  check(host, { Base: null, Other: { drawing: false }, BORDER: { entities: [] } }, [
    ["Base", good],
  ]);
  check(host, {}, [
    ["BORDER", child],
    ["border", bad],
    ["Other", bad],
  ]);
  check(host, { Base: pair }, [["BORDER", good]]);
  const recursive = { drawing: child, xrefs: {} };
  recursive.xrefs.Plan = recursive;
  check(host, { Base: recursive });
  check({ ...host, blocks: [{ name: "BASE" }] }, { Base: pair, Other: good });
  const names = model(ref("4"), ref("__proto__"), ref("2"), ref("PŁAN"), ref("Base"));
  check(names, { ["__proto__"]: bad, 4: good, płan: bad, Base: child }, [["2", good]]);
  const thing = { ...good, toJSON: () => assert.fail("serialized a drawing") };
  check(host, { Base: thing });
  let deep = good;

  for (let i = 0; i < 17; i++) deep = { drawing: model(ref("Plan")), xrefs: { Plan: deep } };
  check(host, { Base: deep });
  const wide = Object.fromEntries(Array.from({ length: 4096 }, (_, i) => ["unused" + i, good]));
  check(host, { Base: { drawing: child, xrefs: { Plan: good, ...wide } } });
  const built = library.createDrawing({ units: "in" });
  built.xref("Border", "sheet.dwg").insert("Border", [0, 0]);
  const live = built.build();
  recordCalls(bad.entities, [{ whole: false, stack: "    at place (file:///drawing.ts:21:7)" }]);
  const held = api.givenDrawings(library, live, { border: bad }, [], unexpected);
  const original = held.get(live.xrefs[0]).errors.find((item) => item.id === "source");
  assert.deepEqual(original.call, { file: "file:///drawing.ts", line: 21, column: 7 });
  const mapped = api.givenErrors(held, [], unexpected);
  assert.equal(mapped.find((item) => item.id === "source").call, original.call);
  assert.deepEqual(mapped, givenErrors(held, []));
  check(host, {}, [["Base", pair]]);
  check(host, {
    Base: { drawing: child, images: { "logo.png": new Uint8Array([0, 1]) }, xrefs: { Plan: good } },
  });
  const old = { ...library, drawnXrefs: undefined };
  assert.equal(
    api.givenDrawings(old, host, {}, [], (l) => l),
    old,
  );
  assert.deepEqual(seen, new Set(["offers", "tree", "errors"]));
  fallbacks(api, host, good);
}
