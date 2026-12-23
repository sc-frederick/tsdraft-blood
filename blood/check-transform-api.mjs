import { readDXFNow } from "../src/read/dxf.ts";
import assert from "node:assert/strict";
import * as ref from "../src/index.ts";
import { transformAPI } from "./transform-api.mjs";

function values(t) {
  if (!t) return;

  const {
    point: _p,
    vector: _v,
    direction: _d,
    size: _s,
    degrees: _deg,
    radians: _rad,
    mirror,
    ...rest
  } = t;

  return { ...rest, ...(mirror && { line: mirror.line }) };
}

export function checkTransformAPI(call) {
  const seen = new Set();

  let completed = 0,
    bytes = 0;

  const api = transformAPI((symbol, input, capacity, optional) => {
    assert.equal(symbol, "tsdraft_transform");
    bytes = input.length;
    const reply = call(symbol, input, capacity, optional);

    if (reply?.length > 4) {
      completed++;
      seen.add(input[0]);
    }

    return reply;
  });

  function checked(name, expected, fn) {
    const before = completed;
    const actual = fn();
    assert.deepEqual(actual, expected);
    assert.ok(completed > before, name + " must finish in Blood");

    return actual;
  }

  function same(name, ...args) {
    return checked(name, ref[name](...args), () => api[name](...args));
  }

  function pair(name, a, b) {
    let actual;
    checked(name, values(b), () => values((actual = a())));

    if (!b) return;
    assert.equal(actual.direction === actual.vector, b.direction === b.vector);

    for (const p of [
      [-0, 0],
      [1, -0],
      [11.123456789012344, 1e-22],
      [-5, 3],
    ]) {
      for (const key of ["point", "vector", "direction"]) {
        const made = checked(name + "." + key, b[key](p), () => actual[key](p));
        assert.notEqual(made, p);
      }
    }

    for (const x of [-0, 0, -90.1, 1e20])
      for (const key of ["size", "degrees", "radians"]) {
        checked(name + "." + key, b[key](x), () => actual[key](x));
      }

    return actual;
  }

  const transforms = [
    {},
    { by: [-0, 1] },
    { about: [2, 3], by: [8, -1], scale: 1.3, rotate: 450 },
    { rotate: -360 },
    { rotate: 0.1, scale: 0.1, about: [0.7, -5] },
    { rotate: -31.23456789 },
    { rotate: 1e15 },
    {
      mirror: [
        [1, 2],
        [5, 2],
      ],
    },
    {
      mirror: [
        [1, 2],
        [1, 0],
      ],
      by: [7, -8],
    },
    {
      mirror: [
        [0, 0],
        [1, -1],
      ],
    },
    {
      mirror: [
        [2, 3],
        [7, 10],
      ],
    },
    {
      mirror: [
        [0, 0],
        [1e-200, 3e-200],
      ],
    },
  ];

  for (const t of transforms) {
    const expected = ref.applied(t);
    const got = pair("applied", () => api.applied(t), expected);

    if (t.about) assert.equal(got.about, t.about);

    if (t.by) assert.equal(got.by, t.by);

    if (t.mirror) {
      assert.equal(got.mirror.line, t.mirror);
      assert.equal(got.about, t.mirror[0]);
    }

    const below = pair("seenFromBelow", () => api.seenFromBelow(got), ref.seenFromBelow(expected));

    if (t.mirror) assert.equal(below.mirror.ink, got.mirror.ink);

    for (const angle of [0, 45, 90, -90, 180, 72.234, 270]) {
      checked("reverses", ref.reverses(angle, expected), () => api.reverses(angle, got));
    }

    same("transformProblem", t);
  }

  for (const t of [
    null,
    [],
    true,
    42,
    { rotate: Infinity },
    { scale: NaN },
    { by: [0, "2"] },
    { mirror: [[], []] },
    {
      mirror: [
        [0, 0],
        [0, 1],
      ],
      about: [1, 2],
    },
    { about: undefined, scale: 3 },
    { hidden: undefined },
    { ["a".repeat(39) + "😸"]: true },
    { rotate: -1.2e16 },
    { scale: 1e-7 },
  ])
    same("transformProblem", t);

  for (const a of [-0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 1.25])
    for (const b of [true, false]) same("mirroredAttachment", a, b);

  const window = [
      [-1, 2],
      [3, -2],
    ],
    by = [3.1, -0.5];

  const stretch = pair(
    "stretchApplied",
    () => api.stretchApplied(window, by),
    ref.stretchApplied(window, by),
  );

  assert.equal(stretch.by, by);

  for (const s of [
    { kind: "copy", transform: transforms[9] },
    { kind: "move", transform: transforms[3] },
    { kind: "stretch", by },
    { kind: "erase" },
  ]) {
    pair("transformOf", () => api.transformOf(s), ref.transformOf(s));
  }

  const data = {
    get unrelated() {
      throw new Error("unused geometry");
    },
  };

  const at = [0, -0],
    from = [-3, 4],
    to = [2, 0.1],
    direction = [1, 0];

  const points = [from, at, to, [7, 1]],
    bulges = [0, 0.5, -0.25, -0];

  const poly = {
    kind: "polyline",
    points,
    bulges,
    width: 2,
    widths: [
      [0, 1],
      [2, 3],
    ],
    closed: true,
  };

  const letter = { kind: "text", at, stored: at, alignAt: from, rotation: 90, height: 3 };

  const mtext = {
    kind: "mtext",
    at,
    height: 3,
    width: 8,
    attachment: 2,
    rotation: 90,
    columns: { heights: [0, 4], gutter: 1, extra: 3 },
  };

  const loop = { points, bulges, edges: [{ kind: "line" }], held: data };

  const hatch = {
    kind: "hatch",
    loops: [loop],
    patternAngle: 20,
    patternScale: 3,
    patternLines: [{ angle: 30, base: from, offset: at, dashes: [-1, 0, 1] }],
    gradient: { angle: -20 },
  };

  const dim = {
    kind: "dimension",
    from,
    to,
    line: at,
    textAt: from,
    style: "D",
    layer: "A",
    type: "linear",
    angle: 45,
  };

  const arc = { kind: "arc", center: at, radius: 2, start: 0, end: 180 };
  const line = { kind: "line", from, to };

  const leader = {
    kind: "multileader",
    shafts: [points],
    at,
    direction,
    landing: 1,
    roots: [],
    textAt: from,
    width: 3,
    textDirection: direction,
    text: "",
    textHeight: 1,
    arrowSize: 0.5,
  };

  const entities = [
    line,
    poly,
    { kind: "circle", center: at, radius: 0.25 },
    arc,
    { kind: "point", at, rotation: 90 },
    { kind: "ellipse", center: at, majorAxis: from, startParameter: 5, endParameter: 45 },
    {
      kind: "spline",
      controlPoints: points,
      fitPoints: [at, from],
      knots: [0, 3, 4],
      knotSpacing: "square-root",
      startTangent: from,
      endTangent: to,
    },
    letter,
    mtext,
    { ...mtext, columns: { height: 2, count: 2 } },
    {
      kind: "insert",
      at,
      scale: [0, 2],
      rotation: 270,
      attributes: [{ ...letter, paragraph: mtext }],
    },
    dim,
    { ...dim, type: "aligned", angle: 0 },
    { kind: "radial-dimension", center: at, point: from, start: to, jog: to, textAt: at },
    { kind: "angular-dimension", at, textAt: to, first: [from, to], second: [at, from] },
    { kind: "arc-length-dimension", center: at, at, textAt: from },
    { kind: "ordinate-dimension", origin: at, feature: from, leaderEnd: to, textAt: at },
    leader,
    {
      ...leader,
      roots: [{ at, direction, landing: 1, shafts: [points] }],
      block: { at, rotation: 30, scale: 2 },
      boxHeight: 17,
      landingGap: 2,
    },
    { kind: "leader", points, horizontal: at },
    { kind: "solid", points },
    { kind: "wipeout", points },
    { kind: "ole-frame", corners: [at, to] },
    { kind: "image", at, u: from, v: to, clip: points },
    { kind: "underlay", at, scale: [1, 1.3], rotation: 0, clip: points },
    hatch,
    { kind: "table", at, direction },
    { kind: "ray" },
    { kind: "mline" },
    { kind: "body" },
    { kind: "region" },
    { kind: "3dsolid" },
  ];

  for (const t of [
    transforms[0],
    transforms[1],
    transforms[2],
    transforms[4],
    transforms[10],
    null,
  ]) {
    const expected = t ? ref.applied(t) : ref.stretchApplied(window, by);
    const got = t ? api.applied(t) : stretch;

    for (const entity of entities) {
      const e = { ...entity, metadata: data };
      const want = ref.movedEntity(e, expected);
      const output = checked("move " + e.kind, want, () => api.movedEntity(e, got));
      assert.equal(output === e, want === e);

      for (const key of Object.keys(e))
        if (want[key] === e[key] && Object.hasOwn(want, key)) assert.equal(output[key], e[key]);

      if (output.loops) assert.equal(output.loops[0].held, data);
    }

    const ink = { up: [-1, 3], along: [0.1, 3.1], start: at, exactAlong: true, exactUp: false };

    for (const rotation of [-37.25, 0, 90, 180, 270])
      for (const align of [0, 2, 3, 5]) {
        const p = {
          rotation,
          start: from,
          alignAt: align ? to : undefined,
          align,
          valign: 0,
          backward: align === 0,
          upsideDown: align === 2,
          ink,
        };

        checked("mirroredText", ref.mirroredText(p, expected), () => api.mirroredText(p, got));
      }
  }

  for (const boundary of [
    poly,
    { ...poly, closed: false },
    { ...poly, bulges: undefined },
    { ...poly, points: [at] },
  ])
    same("sameRun", loop, boundary);
  const space = { kind: "layout", name: "A-101" };

  for (const e of [
    ...entities,
    { ...hatch, loops: [{ points, edges: [{ kind: "arc" }] }] },
    { ...poly, closed: false, bulges: [1] },
    { ...dim, placed: true, overrides: { scale: 1, textMove: 1, textVertical: 0 } },
    { ...dim, type: "aligned" },
    { ...letter, align: "fit" },
  ]) {
    for (const w of [
      window,
      [
        [50, 40],
        [51, 48],
      ],
      [
        [-10, -10],
        [10, 10],
      ],
      [
        [1, -1],
        [3, 1],
      ],
      [
        [3, 1],
        [-3, 4],
      ],
    ]) {
      const got = same("stretchedEntity", e, w, by, space);

      if (got.entity?.loops) assert.equal(got.entity.loops[0].held, data);
    }
  }

  const done = api.stretchedEntity(
    line,
    [
      [-10, -10],
      [10, 10],
    ],
    by,
    space,
  );

  assert.equal(
    api.stretchedEntity(
      poly,
      [
        [-10, -10],
        [10, 10],
      ],
      by,
      space,
    ),
    done,
  );

  const index = {
    byHandle: new Map(
      [line, poly, dim, letter, hatch, arc, poly, poly].map((entity, i) => [
        (i + 1).toString(),
        { kind: "entity", entity, space },
      ]),
    ),
  };

  const edit = {
    statements: [
      { kind: "clone" },
      { kind: "stretch", window, by, handles: ["01", "2", "1", "3", "4", "5", "6", "99"] },
      { kind: "vertices", handle: "02", points: [at, from] },
      { kind: "vertices", handle: "7", points: [at, from, to], bulges: [0, 0, 0] },
      { kind: "vertices", handle: "8", points: [at, from, at] },
    ],
  };

  const plan = same("stretchPlan", edit, index);
  assert.equal(api.stretchPlan(edit, index), plan);
  assert.equal(plan.repointed.get("2").entity.widths, poly.widths);
  const d = ref.createDrawing({ units: "in" });
  d.text([18, 30], "NOTE", { height: 2, rotation: 130 });
  d.paragraph("FIRST\nSECOND", { at: [3, 10], height: 2, width: 15, rotation: -150 });
  d.text([0, 0], "UP", { height: 1, rotation: 60 });
  d.layout("A-1", { paper: "ARCH D" }, (s) =>
    s.viewport([2, 2], 20, 10, { center: [10, 20], ratio: 10, twist: 30 }),
  );
  const read = readDXFNow(ref.toDXF(d.build()), { geometry: true });
  const viewport = read.layouts[0].viewports[0].handle;

  for (const twist of [undefined, 50, -90, 180]) {
    same("uprightTurns", read, { viewport, twist });
    assert.ok(bytes < 2048);
  }

  same("uprightTurns", read, { viewport: "not a handle" });
  const s = { kind: "move", transform: transforms[10] };
  const t = api.transformOf(s, read);
  const note = read.model.entities[0];

  const mirrored = checked(
    "mirrored placement",
    ref.movedEntity(note, ref.transformOf(s, read)),
    () => api.movedEntity(note, t),
  );

  assert.equal(mirrored.at, mirrored.stored);
  assert.equal(t.mirror.ink, api.transformOf(s, read).mirror.ink);

  // Stateful host callbacks and unrecognized Applied implementations
  // keep their own calling order, exceptions and identity.
  const issue = new Error("ink unavailable");
  let count = 0;

  const ink = () => {
    count++;
    throw issue;
  };

  const custom = api.applied(s.transform, ink);
  assert.equal(custom.mirror.ink, ink);
  assert.throws(
    () => api.movedEntity(note, custom),
    (e) => e === issue,
  );
  assert.equal(count, 1);
  const replacement = { ...api.applied({ by }), point: () => at };
  assert.equal(api.movedEntity(line, replacement).to, at);
  assert.equal(
    api.transformProblem({
      get unknown() {
        throw issue;
      },
    }),
    ref.transformProblem({ unknown: 0 }),
  );
  assert.throws(
    () =>
      api.applied({
        get rotate() {
          throw issue;
        },
      }),
    (e) => e === issue,
  );

  const changed = [4, -2],
    center = [6, -9];

  const transform = { about: center, rotate: 33.3, scale: 2, by: changed };

  const first = api.applied(transform),
    second = ref.applied(transform);

  changed[1] = 5;
  center[0] = 7;
  checked("live coordinates", second.point(at), () => first.point(at));
  const detached = first.point;
  checked("detached method", second.point(to), () => detached(to));
  assert.throws(
    () => api.stretchedEntity({ kind: "line", from: at }, window, by, space),
    TypeError,
  );
  const moveStatement = { kind: "move", transform };

  const plain = api.transformOf(moveStatement, {
    get model() {
      throw issue;
    },
  });

  assert.equal(plain.about, center);
  assert.ok(bytes < 256);
  const stale = api.applied({ by });
  stale.direction = () => {
    throw issue;
  };

  assert.throws(
    () => api.reverses(60, stale),
    (e) => e === issue,
  );

  for (const x of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) assert.ok(seen.has(x));

  return completed;
}
