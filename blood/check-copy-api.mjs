import assert from "node:assert/strict";
import * as ref from "../src/index.ts";
import site from "../examples/site-plan.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { copyAPI } from "./copy-api.mjs";
import { reachAPI } from "./reach-api.mjs";

const edit = (...statements) => ({
  format: 0,
  file: "plan.dxf",
  sha256: "a".repeat(64),
  name: "rev-1",
  statements,
});

const copy = (handles, transform = { by: [2, -3] }) => ({ kind: "copy", handles, transform });

function comparable(plan) {
  if (plan === undefined) return;

  return {
    ...plan,
    handles: [...plan.handles],
    anonymous: [...plan.anonymous],
    copies: plan.copies.map(({ transform: t, ...item }) => ({
      ...item,
      transform: [
        t.identity,
        t.moveOnly,
        t.scale,
        t.rotate,
        t.cos,
        t.sin,
        t.about,
        t.by,
        t.mirror?.line,
        t.point([1, -0]),
        t.vector([3.1, 8.2]),
        t.direction([2, 0]),
        t.size(0.1),
        t.degrees(25),
        t.radians(1.5),
      ],
    })),
  };
}

function fixture() {
  const d = ref.createDrawing({ units: "in" });
  d.line([0, 0], [5, 0]);
  d.circle([2, 4], 1.5);
  d.text([3, 0], "NOTE", { height: 1.5 });
  d.layer("INK", { color: 2 });
  d.block("DETAIL", { base: [1, 2] }, () => {
    d.layer("INK", {}, () => d.line([1, 2], [3, 2]));
    d.line([16, 12], [21, 12]);
  });
  d.insert("DETAIL", [50, 60], { rotation: 90, scale: [-2, 3] });

  for (const [name, x] of [
    ["West", 50],
    ["East", 26],
    ["Hidden", 50],
  ]) {
    d.layout(name, { paper: "ARCH D" }, (s) => {
      s.viewport([1, 1], 10, 10, {
        center: [x, 58],
        ratio: 1,
        ...(name === "Hidden" && { frozenLayers: ["INK"] }),
      });
      d.line([0, 0], [2, 1]);
    });
  }

  return readDXFNow(ref.toDXF(d.build()), { geometry: true });
}

// Include two independent copies of the same anonymous hierarchy, with
// the child preceding its parent in file order and a reversed sort table.
function dependencies() {
  const d = ref.createDrawing({ units: "ft" });
  d.block("INNER", {}, () => d.circle([0, 0], 1));
  d.block("OUTER", {}, () => {
    d.line([0, 0], [6, 4]);
    d.attribute("NO", [0, 0], { value: "1", height: 0.25 });
    d.insert("INNER", [2, 2]);
  });

  for (const x of [0, 20]) d.insert("OUTER", [x, 0], { attributes: { NO: "7" } });
  d.dimensionStyle({
    name: "D",
    textHeight: 0.1,
    arrowSize: 0.1,
    extensionOffset: 0,
    extensionBeyond: 0,
    textGap: 0,
    precision: 0,
  });
  d.linearDimension([0, 0], [10, 0], [0, 2], { style: "D" });
  d.hatch(
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ],
    { id: "hatch" },
  );
  d.line([0, 0], [10, 0]);
  d.text([1, 2], "NOTE", { height: 1 });

  const read = readDXFNow(
    ref.toDXF(d.build()).replaceAll("INNER", "*U9").replaceAll("OUTER", "*U8"),
    { geometry: true },
  );

  const blocks = read.blocks.map((b) =>
    b.name === "*U8"
      ? { ...b, drawOrder: [...b.entities.map((e) => "00" + e.handle).reverse(), "DEAD"] }
      : b,
  );

  const line = read.model.entities.find((e) => e.kind === "line");
  const text = read.model.entities.find((e) => e.kind === "text");

  const entities = read.model.entities.map((e) =>
    e.kind === "hatch"
      ? {
          ...e,
          associative: true,
          loops: e.loops.map((l) => ({ ...l, boundaries: ["00" + line.handle] })),
        }
      : e,
  );

  entities.unshift({
    kind: "leader",
    points: [
      [0, 2],
      [1, 2],
    ],
    layer: "0",
    handle: "A000",
    note: text.handle,
  });

  return { ...read, blocks, model: { ...read.model, entities } };
}

export function checkCopyAPI(call) {
  let completed = 0,
    retries = 0;

  const operations = new Map();

  const api = copyAPI((symbol, input, capacity, optional) => {
    const out = call(symbol, input, capacity, optional);

    if (symbol === "tsdraft_copy") {
      if (out?.length === 4) retries++;
      else if (out?.length) {
        completed++;
        operations.set(input[0], (operations.get(input[0]) ?? 0) + 1);
      }
    }

    return out;
  });

  function compare(op, name, ...args) {
    const before = operations.get(op) ?? 0;
    const expected = ref[name](...args);
    const got = api[name](...args);
    assert.ok((operations.get(op) ?? 0) > before, name + " must complete in Blood");

    if (name === "copyPlan" || name === "copyPlanOf") {
      assert.deepEqual(comparable(got), comparable(expected));

      if (got)
        for (const c of got.copies) {
          assert.equal(c.space, reachAPI(call).indexRead(args[0]).byHandle.get(c.of).space);
          const t = args[1].statements[c.statement].transform;

          if (t.by) assert.equal(c.transform.by, t.by);

          if (t.about) assert.equal(c.transform.about, t.about);

          if (t.mirror) {
            assert.equal(c.transform.mirror.line, t.mirror);
            assert.equal(c.transform.about, t.mirror[0]);
            assert.equal(c.transform.direction, c.transform.vector);
          }

          for (const { of, block } of c.blocks ?? []) {
            const source = reachAPI(call).indexRead(args[0]).blocksByHandle.get(of);
            assert.equal(block.base, source.base);
            assert.notEqual(block.entities, source.entities);
          }
        }
    } else assert.deepEqual(got, expected);

    return got;
  }

  assert.equal(api.Refusals, ref.Refusals);
  const refusals = new api.Refusals();

  for (let i = 0; i < 22; i++) refusals.add("copy " + i, i);
  assert.throws(
    () => refusals.throwAny(),
    (e) => e instanceof ref.EditError && e.message.endsWith("and 2 more"),
  );
  compare(1, "copies", edit());
  compare(
    1,
    "copies",
    edit(copy(["1"]), {
      get kind() {
        throw new Error("unreachable");
      },
    }),
  );

  for (const h of ["000", "Af", "001e20", "", "0G", "abc:def"])
    for (const ofHandle of [undefined, "000a", ""]) compare(2, "copyKey", 3, h, ofHandle);

  for (const statement of [-0, 1.234, 1e-7, 1e-6, 1e20, 1e21])
    compare(2, "copyKey", statement, "a0");

  for (const kind of [
    "ACDB_TEXTOBJECTCONTEXTDATA_CLASS",
    "ACDB_OBJECTCONTEXTDATA_CLASS",
    "ACDB_1_aOBJECTCONTEXTDATA_CLASS",
    "ACDB_-OBJECTCONTEXTDATA_CLASS",
    "AcDb_TEXT",
    "",
    "OBJECTCONTEXTDATA_CLASS",
  ])
    compare(3, "isContext", kind);

  for (const bounds of [undefined, [-0, 0, 2, 2], [4, 5, 7, 9], [1.5, 0, 8, 5]])
    compare(7, "rectangleRoute", {
      box: [-0, -0, 1, 2],
      offset: 0.5,
      bounds,
      get read() {
        throw new Error("unused read");
      },
    });
  const read = fixture();
  const handles = read.model.entities.map((e) => e.handle);
  const all = edit(copy(handles));
  const first = compare(4, "copyPlanOf", read, all);
  assert.ok(first.copies.length);
  const seed = BigInt("0x" + read.header.handseed);
  assert.equal(api.copyPlan(read, all, seed), first);
  assert.equal(api.copyPlanOf(read, all), first);

  for (const start of [-16n, -1n, 0n, 14n, (1n << 64n) - 1n, 1n << 130n]) {
    const plan = compare(4, "copyPlan", read, all, start);
    assert.equal(api.copyPlan(read, all, start), plan);
  }

  compare(4, "copyPlan", read, edit(), seed);
  compare(4, "copyPlan", { ...read, model: { ...read.model, entities: undefined } }, all, seed);
  const longSeed = { ...read, header: { ...read.header, handseed: "FFFFFFFFFFFFFFFF" } };
  assert.ok(compare(4, "copyPlanOf", longSeed, all).next > 1n << 64n);

  for (const field of ["images", "tableStyles", "leaderStyles"]) {
    const occupied = { ...read, [field]: [{ name: "X", handle: read.header.handseed }] };
    assert.equal(compare(5, "copyPlanOf", occupied, all), undefined);
  }

  const encoded = new TextEncoder();

  for (const s of ["\x01{}", "\x03null", "\x04{}", "\x09null", '\x03"\\ud800"', "\xff{}"])
    assert.equal(call("tsdraft_copy", encoded.encode(s), 256, true)?.length ?? 0, 0);
  compare(4, "copyPlan", read, edit(copy(handles, { rotate: 90 })), seed);
  compare(
    4,
    "copyPlan",
    read,
    edit(copy([handles[0], handles[0], handles[2]]), copy([handles[2], handles[1]])),
    seed,
  );
  compare(
    4,
    "copyPlan",
    read,
    edit(
      copy(handles, {
        mirror: [
          [0, 0],
          [1, 2],
        ],
      }),
    ),
    seed,
  );
  compare(1, "copyPlanOf", read, edit());

  for (const handseed of [undefined, "0", "bad seed", "1"])
    compare(5, "copyPlanOf", { ...read, header: { ...read.header, handseed } }, all);
  const member = read.blocks.find((b) => b.name === "DETAIL").entities[0].handle;
  const move = { kind: "move", handles: [member], transform: { by: [0, 8] } };
  const placed = compare(6, "statementPlace", read, move);
  assert.deepEqual(placed.model, [26, 56, 50, 60]);
  assert.deepEqual(
    placed.layouts.map((l) => l.layout),
    ["West", "East"],
  );
  compare(6, "statementPlace", read, move, ref.editedRead(read, edit(move)));
  compare(6, "statementPlace", read, { kind: "change", handle: member, changes: { color: 1 } });
  const erase = { kind: "erase", handles: [handles[0]] };
  const before = compare(6, "statementPlace", read, erase);
  assert.equal(api.statementPlace(read, erase).model, before.model);
  compare(6, "statementPlace", read, { kind: "layer" });
  compare(6, "statementPlace", read, {
    kind: "vertices",
    handle: handles[0],
    points: [
      [100, 101],
      [-33, 0],
    ],
  });
  compare(6, "statementPlace", read, {
    kind: "stretch",
    handles,
    window: [
      [0, 0],
      [1, 2],
    ],
    by: [3, -2],
  });
  compare(
    6,
    "statementPlace",
    read,
    copy(handles, {
      mirror: [
        [0, 0],
        [2, 3],
      ],
    }),
  );
  compare(
    6,
    "statementPlace",
    read,
    copy([...handles, read.layouts[0].entities[0].handle], {
      about: [8, 7],
      rotate: 36.75,
      scale: 1.2,
    }),
  );
  const graph = dependencies();
  const graphHandles = graph.model.entities.map((e) => e.handle);
  const graphPlan = compare(4, "copyPlan", graph, edit(copy(graphHandles)), 0xffn);
  const inserts = graphPlan.copies.filter((c) => c.entity.kind === "insert");
  assert.deepEqual(
    inserts.map((x) => x.blocks.map((b) => b.block.name)),
    [
      ["*U10", "*U11"],
      ["*U12", "*U13"],
    ],
  );
  assert.ok(graphPlan.copies.some((x) => x.picture?.entities.length));

  const { entity: hatch, of: sourceHatch } = graphPlan.copies.find(
    (c) => c.entity.kind === "hatch",
  );

  assert.equal(
    hatch.loops[0].boundaries[0],
    graphPlan.copies.find((c) => c.entity.kind === "line").handle,
  );
  assert.equal(
    graphPlan.copies[0].entity.note,
    graphPlan.copies.find((c) => c.entity.kind === "text").handle,
  );
  const partial = compare(4, "copyPlan", graph, edit(copy([graphHandles[0], sourceHatch])), 1n);
  assert.equal(partial.copies.length, 1);
  assert.ok(!("associative" in partial.copies[0].entity));

  const dynamic = {
    ...graph,
    blocks: graph.blocks.map((b) => (b.name === "*U9" ? { ...b, stateOf: "Door" } : b)),
  };

  assert.ok(
    !compare(4, "copyPlan", dynamic, edit(copy(graphHandles)), 1n).copies.some((x) => x.blocks),
  );

  const built = ref
    .editDrawing({ file: "plan.dxf", name: "rev-1", sha256: read.sha256 }, (e) =>
      e.copy(handles, { by: [6, 7] }),
    )
    .build(read);

  compare(4, "copyPlanOf", read, built);
  // Exercise both model and paper space in the two writer test drawings.
  let count = 0;

  for (const drawing of [site, kitchen]) {
    const whole = readDXFNow(ref.toDXF(drawing), { geometry: true });

    const list = [whole.model, ...whole.layouts].flatMap((s) =>
      (s.entities ?? []).flatMap((e) => e.handle ?? []),
    );

    for (const transform of [
      { by: [2400, 0] },
      { by: [1, -2], about: [3.25, -7.5], rotate: 37.5, scale: 1.25 },
    ]) {
      const statement = copy(list, transform);
      const plan = compare(4, "copyPlanOf", whole, edit(statement));
      count += plan.copies.length;
      compare(6, "statementPlace", whole, statement);
    }
  }

  assert.ok(count > 200);
  let state = 17356;
  const sample = (n) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const point = () => [sample(41) - 20, sample(41) - 20];

  for (let i = 0; i < 48; i++) {
    const t = {
      by: point(),
      about: point(),
      rotate: sample(1440) / 2 - 360,
      scale: (sample(15) + 1) / 8,
    };

    const h = handles.filter(() => sample(3));

    if (!h.length) h.push(handles[0]);

    if (i % 5 === 0) h.push("00" + h[0]);
    const statement = copy(h, t);
    compare(4, "copyPlan", read, edit(statement), BigInt(sample(65536)));
    compare(6, "statementPlace", read, statement);
    compare(7, "rectangleRoute", {
      box: [...point(), 25, 22],
      offset: sample(8) / 4,
      bounds: [-5, -7, 11, 13],
    });
  }

  assert.throws(
    () => api.statementPlace(read, { kind: "vertices", handle: handles[0] }),
    TypeError,
  );
  assert.throws(() => api.statementPlace(read, { kind: "copy", handles }), TypeError);
  const issue = new Error("not a handle");

  const fail = () => {
    throw issue;
  };

  for (const run of [
    () => api.copyKey(0, { replace: fail }),
    () =>
      api.copies({
        get statements() {
          return fail();
        },
      }),
    () =>
      api.statementPlace(read, {
        get kind() {
          return fail();
        },
      }),
    () =>
      api.rectangleRoute({
        get box() {
          return fail();
        },
      }),
    () =>
      api.copyPlanOf(
        {
          ...read,
          get header() {
            return fail();
          },
        },
        all,
      ),
  ])
    assert.throws(run, (e) => e === issue);
  const sparse = edit();
  sparse.statements[4] = copy(["2"]);
  assert.equal(api.copies(sparse), true);
  const unsupported = copyAPI(() => undefined);
  assert.equal(unsupported.copyPlan(read, all, seed), ref.copyPlan(read, all, seed));
  assert.equal(unsupported.copyPlanOf(read, all), ref.copyPlanOf(read, all));
  assert.equal(unsupported.copyKey(2, "00bc"), "2:BC");
  assert.equal(api.copyKey(0, "ß"), ref.copyKey(0, "ß"));
  assert.equal(api.copyKey(Number.POSITIVE_INFINITY, "00a"), "Infinity:A");
  assert.equal(api.isContext({ toString: () => "ACDB_OBJECTCONTEXTDATA_CLASS" }), true);
  const malformed = copyAPI(() => new Uint8Array([123, 125]));
  assert.equal(malformed.copyKey(1, "00FF"), "1:FF");
  const brokenRetry = copyAPI(() => new Uint8Array([255, 255, 255, 255]));
  assert.equal(brokenRetry.copyKey(1, "00FF"), "1:FF");
  assert.ok(retries > 0);

  for (let op = 1; op <= 9; op++) assert.ok(operations.has(op));

  return completed;
}
