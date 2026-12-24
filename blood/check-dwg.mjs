// Whole DWG files that Blood writes from a drawing's JSON, byte for byte against TypeScript, and
// the drawings it must leave alone.
import assert from "node:assert/strict";
import { FONT_METRICS, createDrawing, lintDWG, toDWG as reference, toJSON } from "../src/index.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import permit from "../examples/plan-set/set.ts";
import shower from "../examples/shower/shower.ts";
import site from "../examples/site-plan.ts";
import { fileOutsideText } from "../src/dimensions.ts";
import { dwgJSON, toDWG } from "./container.mjs";
import { drawingBytes, xrefBytes, isProxy } from "./dwg-snapshot.mjs";
import { dwgCases } from "./dwg-cases.mjs";
import { declinedCases } from "./dwg-limit-cases.mjs";
import { undefinedCases } from "./undefined-cases.mjs";

const line = { kind: "line", layer: "0", from: [0, 0], to: [4, 3] };

const plain = (fields) => ({
  format: 0,
  dxf: "R2018",
  units: "ft",
  layers: [{ name: "0", color: 7 }],
  entities: [line],
  ...fields,
});

function outcome(write) {
  try {
    return write();
  } catch (error) {
    return { name: error.name, message: error.message, diagnostics: error.diagnostics };
  }
}

export function checkDWG(call) {
  let written = 0;

  // Counts the files that come from Blood.
  function counted(symbol, ...rest) {
    const output = call(symbol, ...rest);

    if (symbol === "tsdraft_dwg" && output?.length > 8) written++;

    return output;
  }

  function same(name, drawing, native = true) {
    const before = written;
    const expected = outcome(() => reference(drawing));
    assert.deepEqual(
      outcome(() => toDWG(drawing, counted)),
      expected,
      name,
    );
    assert.equal(
      written - before,
      native ? 1 : 0,
      `${name} from ${native ? "Blood" : "TypeScript"}`,
    );
  }

  const label = createDrawing()
    .textStyle({ name: "Notes", font: "Verdana" })
    .text([0, 0], "SHOP", { style: "Notes", align: "center", valign: "baseline" })
    .build();

  const labelJSON = toJSON(label);
  const saved = FONT_METRICS.Verdana;

  try {
    delete FONT_METRICS.Verdana;
    same("missing font metrics", label, false);
    assert.throws(() => dwgJSON(labelJSON, counted), { name: "DrawingError" });
  } finally {
    FONT_METRICS.Verdana = saved;
  }

  same("restored font metrics", label);

  const drawings = { ...dwgCases(), site, kitchen, shower, permit };

  for (const [name, drawing] of Object.entries(drawings)) {
    same(name, drawing);

    // The writer of the edits and of what Blood declines still has the same parts.
    const parts = (symbol, ...rest) =>
      symbol === "tsdraft_dwg" ? undefined : call(symbol, ...rest);

    if (name !== "permit") assert.deepEqual(toDWG(drawing, parts), reference(drawing), name);
  }

  for (const [name, drawing] of Object.entries(declinedCases())) same(name, drawing, false);

  // An undefined field either fails a check or leaves the file as it was.
  for (const [name, drawing] of undefinedCases(Object.values(dwgCases())))
    same(name, drawing, lintDWG(drawing).length === 0);

  // An answer of the size it needs, and then the file.
  const small = (symbol, input, capacity, optional) =>
    call(
      symbol,
      input,
      symbol === "tsdraft_dwg" && capacity === 4 * input.length + 1_048_576 ? 64 : capacity,
      optional,
    );

  assert.deepEqual(toDWG(site, small), reference(site));

  checkText(call);
  checkSources(same);
}

// JSON text goes straight to Blood, and TypeScript names what is wrong with it.
function checkText(call) {
  const json = toJSON(site);
  assert.deepEqual(dwgJSON(json, call), reference(site));
  // Other spellings of the same values give the same file.
  const spaced = JSON.stringify(JSON.parse(json), null, 2).replaceAll('"kind"', '"\\u006bind"');
  assert.deepEqual(dwgJSON(spaced, call), reference(site));
  const exact = toJSON(plain({ entities: [{ ...line, to: [100, 0.0000001] }] }));
  const loose = exact.replace("100", "1.0e2").replace("1e-7", "0.00000010");
  assert.notEqual(loose, exact);
  assert.deepEqual(dwgJSON(loose, call), dwgJSON(exact, call));

  for (const text of [
    "",
    "{",
    "null",
    "\ud800",
    " ".repeat(4_194_305),
    "[]",
    json.slice(0, -1),
    json + "}",
    json.replace('"format":0', '"format":1'),
    toJSON(plain({ extra: 1 })),
    toJSON(plain({ entities: [{ ...line, layer: "missing" }] })),
    toJSON(plain()).replace("[4,3]", "[4,1e999]"),
    toJSON(plain()).replace('"0"', '"\\ud800"'),
  ]) {
    assert.throws(() => dwgJSON(text, call), { name: "DrawingError" }, text.slice(0, 60));
  }

  assert.throws(() => dwgJSON(plain(), call), TypeError);
}

// A live drawing can be more than its JSON. Blood takes only plain data, once, and TypeScript
// gets the rest as it is.
function checkSources(same) {
  const native = (name, drawing) => {
    assert.ok(drawingBytes(drawing), name);
    same(name, drawing);
  };

  const standard = (name, drawing) => {
    assert.equal(drawingBytes(drawing), undefined, name);
    same(name, drawing, false);
  };

  native("frozen", Object.freeze(plain({ entities: Object.freeze([Object.freeze(line)]) })));
  native("a shared entity", plain({ entities: [line, line] }));
  native("negative zero", plain({ entities: [{ ...line, from: [-0, 0] }] }));
  native("keys in another order", Object.fromEntries(Object.entries(plain()).reverse()));
  native("a built drawing", createDrawing().line([0, 0], [1, 2]).build());

  standard(
    "a getter",
    Object.defineProperty(plain(), "entities", { get: () => [line], enumerable: true }),
  );
  standard(
    "a getter of a point",
    plain({
      entities: [Object.defineProperty({ ...line }, "to", { get: () => [4, 3], enumerable: true })],
    }),
  );
  standard("a hidden field", Object.defineProperty(plain(), "imageFrame", { value: false }));
  standard("a symbol", plain({ [Symbol("note")]: 1 }));
  const holed = [4, 0, 3];
  delete holed[1];
  standard("a list with a hole", plain({ entities: [{ ...line, to: holed }] }));
  standard("a list with a field", plain({ entities: Object.assign([line], { note: 1 }) }));
  standard("NaN", plain({ entities: [{ ...line, to: [Number.NaN, 0] }] }));
  standard(
    "a lone surrogate",
    plain({
      layers: [
        { name: "0", color: 7 },
        { name: "\ud800", color: 7 },
      ],
    }),
  );
  standard("a class", plain({ entities: [Object.assign(new (class Line {})(), line)] }));
  standard("inherited fields", Object.create(plain()));

  checkOptions();

  // Its toJSON must not run, and neither must anything of what it holds.
  let ran = 0;

  const own = {
    toJSON() {
      ran++;

      return {};
    },
  };

  standard("toJSON", plain(own));
  standard("toJSON of a point", plain({ entities: [{ ...line, to: Object.assign([4, 3], own) }] }));
  assert.equal(ran, 0);

  // A cycle ends in TypeScript's own error or file.
  const cycle = plain();
  cycle.entities = [{ ...line, extra: cycle }];
  standard("a cycle", cycle);

  // A proxy may observe even descriptor reads. Hosts with proxy
  // detection must leave all its behavior to the original writer.
  const reads = new Map();

  const proxy = new Proxy(plain(), {
    get(target, key) {
      assert.notEqual(key, "toJSON");

      return target[key];
    },
    getOwnPropertyDescriptor(target, key) {
      reads.set(key, (reads.get(key) ?? 0) + 1);

      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });

  if (isProxy) {
    assert.equal(drawingBytes(proxy), undefined);
    assert.equal(reads.size, 0);
    standard("proxy fallback", proxy);
  } else {
    assert.deepEqual(drawingBytes(proxy), drawingBytes(plain()));
    assert.ok([...reads.values()].every((count) => count === 1));
  }

  const thrown = new Proxy(plain(), {
    ownKeys() {
      throw new Error("no keys");
    },
  });

  assert.equal(drawingBytes(thrown), undefined);
  const { proxy: revoked, revoke } = Proxy.revocable(plain(), {});
  revoke();
  assert.equal(drawingBytes(revoked), undefined);

  // What a library adds to every object is the drawing's too.
  for (const [target, key] of [
    [Object.prototype, "closed"],
    [Object.prototype, "toJSON"],
  ]) {
    Object.defineProperty(target, key, { value: () => ({}), configurable: true });

    try {
      assert.equal(drawingBytes(plain()), undefined, key);
    } finally {
      delete target[key];
    }
  }

  const expected = drawingBytes(plain());
  Object.defineProperty(Array.prototype, "toJSON", { value: () => [], configurable: true });

  try {
    assert.deepEqual(drawingBytes(plain()), expected);
  } finally {
    delete Array.prototype.toJSON;
  }
}

// The snapshots of other native functions: undefined fields left out, and the drawings of xrefs.
function checkOptions() {
  const text = (bytes) => bytes && new TextDecoder().decode(bytes);
  const omit = { omitUndefined: true };

  const loose = plain({
    blocks: undefined,
    entities: [{ id: undefined, ...line, from: [-0, 0], color: undefined }],
  });

  assert.equal(drawingBytes(loose), undefined);
  assert.equal(text(drawingBytes(loose, omit)), JSON.stringify(loose).replace("[0,0]", "[-0,0]"));
  assert.equal(drawingBytes(plain({ entities: [line, undefined] }), omit), undefined);

  // Requests share a buffer while they are written, and each still keeps its own bytes.
  const first = drawingBytes({ a: 1 });
  let inner;

  const stats = {
    set omitted(count) {
      inner = drawingBytes({ nested: count });
    },
  };

  const outer = drawingBytes({ outer: 2, dropped: undefined }, { ...omit, stats });
  assert.deepEqual([outer, inner].map(text), ['{"outer":2}', '{"nested":1}']);
  assert.equal(drawingBytes({ a: NaN }), undefined);
  assert.equal(drawingBytes({ a: "x".repeat(80) }, { limit: 64 }), undefined);
  assert.equal(drawingBytes({ a: "x".repeat(65536) }).length, 65544);
  assert.equal(drawingBytes({ a: 2 }, { initial: 65537 }).length, 7);
  assert.deepEqual([first, drawingBytes({ a: 2 })].map(text), ['{"a":1}', '{"a":2}']);
  assert.equal(
    drawingBytes(
      Object.defineProperty(plain(), "blocks", { get: () => undefined, enumerable: true }),
      omit,
    ),
    undefined,
  );
  assert.equal(text(drawingBytes({ a: undefined }, omit)), "{}");

  const exact = JSON.stringify(plain()).length;
  assert.equal(drawingBytes(plain(), { limit: exact }).length, exact);
  assert.equal(drawingBytes(plain(), { limit: exact - 1 }), undefined);
  const long = plain({ xrefs: [{ name: "a", path: "x".repeat(5 * 1024 * 1024) }] });
  assert.equal(drawingBytes(long, { limit: 4 * 1024 * 1024 }), undefined);
  assert.equal(text(drawingBytes(long)), JSON.stringify(long));
  assert.equal(text(drawingBytes(long, { limit: 8 * 1024 * 1024 })), JSON.stringify(long));

  const nested = {
    Site: plain(),
    Survey: { drawing: plain(), xrefs: { Roads: { drawing: plain() } } },
  };

  assert.equal(text(xrefBytes(nested)), JSON.stringify(nested));
  assert.equal(
    text(xrefBytes({ Site: loose }, omit)),
    JSON.stringify({ Site: loose }).replace("[0,0]", "[-0,0]"),
  );
  let deep = {};

  for (let i = 0; i < 32; i++) deep = { X: { drawing: plain(), xrefs: deep } };
  assert.equal(text(xrefBytes(deep)), JSON.stringify(deep));
  const cycle = { X: { drawing: plain() } };
  cycle.X.xrefs = cycle;
  assert.equal(xrefBytes(cycle), undefined);
  assert.equal(
    xrefBytes({ X: { drawing: plain(), images: { "a.png": new Uint8Array(4) } } }),
    undefined,
  );
  assert.equal(xrefBytes(new Map([["X", plain()]])), undefined);
  assert.equal(
    xrefBytes({
      get X() {
        return plain();
      },
    }),
    undefined,
  );

  // What a reader attached to a style, at any depth.
  const style = {
    name: "D",
    textHeight: 1,
    arrowSize: 1,
    extensionOffset: 1,
    extensionBeyond: 1,
    textGap: 1,
    precision: 2,
  };

  const styled = plain({ dimensionStyles: [style] });
  assert.ok(drawingBytes(styled));
  fileOutsideText.add(style);
  assert.equal(drawingBytes(styled), undefined);
  assert.equal(xrefBytes({ A: styled }), undefined);
  assert.equal(
    xrefBytes({ A: { drawing: plain(), xrefs: { B: { drawing: styled } } } }),
    undefined,
  );
}
