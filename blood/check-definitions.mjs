import assert from "node:assert/strict";
import {
  createDrawing,
  hatchPatternOf,
  parseLinetypes,
  parsePatterns,
  toDXF,
} from "../src/index.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { definitionsAPI } from "./definitions.mjs";

function outcome(fn, args) {
  try {
    return { value: fn(...args) };
  } catch (error) {
    return { type: error.constructor.name, message: error.message };
  }
}

export function checkDefinitions(call) {
  const reference = { parseLinetypes, parsePatterns, hatchPatternOf };
  let completed = 0;
  let retries = 0;

  const api = definitionsAPI((name, ...args) => {
    assert.equal(name, "tsdraft_definitions");
    const bytes = call(name, ...args);

    if (bytes?.length === 4) retries++;
    else if (bytes?.length) completed++;

    return bytes;
  });

  const counts = { parseLinetypes: 0, parsePatterns: 0, hatchPatternOf: 0 };

  function compare(name, ...args) {
    const before = completed;
    const expected = outcome(reference[name], args);
    const actual = outcome(api[name], args);

    assert.deepEqual(actual, expected, name + " case " + counts[name]);
    assert.equal(completed, before + 1, name + " must finish in Blood, including file diagnostics");
    counts[name]++;

    return actual.value;
  }

  const lin = (...args) => compare("parseLinetypes", ...args);
  const pat = (text) => compare("parsePatterns", text);
  const hatch = (data) => compare("hatchPatternOf", data);

  const gas = [
    ";; survey and utilities",
    "*GAS,Gas line ---- GAS ----",
    'A,.5,-.2,["G,A;S",STANDARD,S=.1,U=0.0,X=-0.1,Y=-.05],-.25 ; the gas main',
    "*FENCE,Fence ---O---",
    "A,.25,-.1,[CIRC1,fence.shx,x=-.1,s=.1,r=1.5708r],-.1,1",
  ].join("\r\n");

  lin(gas);
  lin(gas, null);
  lin(gas, false);
  lin('\ufeff*WATER, main\rA,1,["H[2]O",,A=100g],-.2,["",,U=30d],-.125');
  lin("*ROAD\na,+1.,-.125e+2,0,.0,-0,0b11,0O13,0x10,0x20000000000003");
  lin("*shape\nA,1,[AA,f,R=0d,Y=-0,X=.5,U=2r,A=2,R=0],2,[BB,f,Y=-1]");
  lin('*X\nA,1,["Q",,s=-0,x=2,y=-0,r=g]');
  lin("*X\na");
  lin("*a\nA,2,[X,F,ſ=2,R=1.0d]");
  lin("*X\nA,1,[X,F,0Z=0]");
  lin("");

  for (const row of [
    "B,3",
    "A,",
    "A,1e500",
    "A,0b3",
    'A,"a',
    "A,]",
    "A,[[]]",
    "A,1,[x",
    "A,[T,F]",
    "A,1,[T,F],[U,G]",
    "A,1,[T,F]x",
    "A,1,[]",
    "A,1,[X]",
    "A,1,[X,F,foo]",
    "A,1,[X,F,z=4]",
    "A,1,[X,F,u=]",
    "A,1,[X,F,R=bad]",
    "A,1,[X,F,S= x]",
    "A,1,[X,F,X=Infinity]",
    "A,1,[X,F,Y=]",
  ])
    lin("; comment\r\n\n*Bad\r; gap\r\n" + row);

  for (const text of ["A,1", "* , title", "*No pattern\n*Next\nA,1", "\n*OPEN\r\n;comment"])
    lin(text);

  // A compiled shapes 1.0 file, with two spellings of one glyph. The
  // first record wins. The backing buffer is longer than the supplied view.
  const file = Buffer.concat([
    Buffer.alloc(7),
    Buffer.from("Test-86 shapes 1.0\r\n\x1a"),
    Uint8Array.of(133, 0, 134, 0, 2, 0, 133, 0, 10, 0, 134, 0, 8, 0),
    Buffer.from("CIRC1\0"),
    Uint8Array.of(10, 1, 0xc0, 0),
    Buffer.from("circ1\0"),
    Uint8Array.of(0x10, 0),
    Buffer.from("EOF"),
  ]).subarray(7);

  lin(gas, { shx: { FENCE: file } });
  lin("*A\nA,1,[circ1,ONE.shx],2,[CIRC1,two]", { shx: { one: file, "TWO.shx": file } });
  lin(gas, { shx: { fence: file, "Fence.SHX": file } });
  lin(gas, { shx: { fence: file.subarray(0, 12) } });
  lin(gas, { shx: { other: new Uint8Array() } });
  lin("*A\nA,1,[MISSING,fence]", { shx: { fence: file } });
  lin("*A\nA,1,[CIRC1,FENCE]", { shx: { fence: new Uint8Array() } });
  lin("*A\nA,1,[CIRC1,fence]", { shx: { fence: file.subarray(0, file.length - 6) } });

  const pattern = "*FIRM, test pattern\n15, 1, 2, 0.5, 2, 1, -0.5, 0, -0.5";
  pat(pattern);
  pat("\ufeff*TEST\r\n; first\n45,0,0,0,.125\r90,0,0,.2,.5,1,-1; comment\r*More,\n0,1,2,3,4");
  pat("\u00a0*é, 雪\u2002\r+1,2.,-.1e2,0b10,0Xff,-0,5e-324");

  for (const text of [
    "",
    "; blank\n",
    "*",
    "0,1,2,3,4",
    "*A",
    "*A\r*B\n1,2,3,4,5",
    "*A\n*B\nbad",
    "*A\n1,2,3,4",
    "*A\n1,2,3,4,",
    "*A\n1,2,3,,5,6",
    "*A\n1,2,3,4,NaN",
    "*A\n1,2,3,4,1e309",
    "*A\n1,2,3,4,1e+",
  ])
    pat(text);
  lin(";" + "😀".repeat(500000));
  pat(";" + "a".repeat(1_000_000));
  pat(";" + "a".repeat(999999));
  pat("*ROWS\n" + "0,0,0,0,1\n".repeat(500));
  assert.ok(retries > 0);

  const drawing = createDrawing({ units: "in" });

  const loop = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ];

  drawing.patterns(pattern);
  drawing.hatch(loop, { pattern: { name: "FIRM", angle: 30, scale: 2, origin: [3, -4] } });
  drawing.hatch(loop, { pattern: { spacing: 0.75, angle: 30, crossed: true, origin: [3, -4] } });
  const dxf = toDXF(drawing.build());
  const [named, own] = readDXFNow(dxf, { geometry: true }).model.entities;

  assert.ok(hatch(named).pattern);
  assert.equal(hatch(own).choice.origin, own.patternLines[0].base);
  hatch({ ...own, patternLines: [{ angle: 150, base: [2, -1] }] });
  hatch({ ...named, patternAngle: 33.3333333333333, patternScale: 1 / 36 });

  for (const angle of [0, 90, -90, 180, 270, 360, 15.2, -13.8, 181.71]) {
    hatch({
      ...named,
      patternAngle: angle,
      patternLines: [{ angle, base: [3, 4], offset: [1, 2], dashes: [0, 1, -1] }],
    });
  }

  for (const bad of [
    { solid: true },
    { patternLines: [] },
    { patternScale: 0 },
    { patternScale: -1 },
    { patternScale: 1e-10 },
    { patternAngle: 1e100 },
    { pattern: " bad" },
    { pattern: "$BAD?" },
    { patternLines: [{ angle: 90, base: [0, 0], offset: [0, 2] }] },
    { patternLines: [{ angle: 0, base: [1e105, 0], offset: [1, 1] }] },
    { patternLines: [{ angle: 0, base: [0, 0], offset: [1, 1], dashes: [0, 0] }] },
  ])
    hatch({ ...named, ...bad });
  hatch({});

  for (const invalid of [NaN, Infinity, -Infinity]) {
    assert.equal(hatch({ ...named, patternScale: invalid }), undefined);
    assert.equal(hatch({ ...named, patternAngle: invalid }), undefined);

    for (const fields of [{ angle: invalid }, { base: [invalid, 0] }, { base: [0, invalid] }]) {
      const patternLines = [{ ...own.patternLines[0], ...fields }];
      assert.equal(hatch({ ...own, patternLines }), undefined);
    }
  }

  // Live values outside the wire contract retain their exact JS behavior.
  const fallback = definitionsAPI(() => undefined);

  for (const [name, args] of [
    ["parseLinetypes", [gas, { shx: { fence: file } }]],
    ["parsePatterns", [pattern]],
    ["hatchPatternOf", [own]],
    ["parsePatterns", [null]],
    ["parseLinetypes", [{}]],
    ["hatchPatternOf", [{ ...named, patternLines: [null, {}] }]],
  ])
    assert.deepEqual(outcome(fallback[name], args), outcome(reference[name], args));
  const before = completed;
  let reads = 0;

  const options = {
    get shx() {
      reads++;

      return { fence: file };
    },
  };

  assert.deepEqual(api.parseLinetypes(gas, options), parseLinetypes(gas, { shx: { fence: file } }));
  assert.equal(reads, 1);

  const base = Object.assign([NaN, 0], {
    every() {
      reads++;

      return false;
    },
  });

  assert.equal(api.hatchPatternOf({ ...own, patternLines: [{ angle: 30, base }] }), undefined);
  assert.equal(reads, 2);

  const line = {
    get angle() {
      reads++;

      return NaN;
    },
  };

  assert.equal(api.hatchPatternOf({ ...own, patternLines: [line] }), undefined);
  assert.equal(reads, 3);

  const traps = new Proxy(
    {},
    {
      ownKeys() {
        throw new Error("should not enumerate hatch");
      },
    },
  );

  assert.equal(api.hatchPatternOf(traps), undefined);
  const custom = file.slice();
  Object.defineProperty(custom, "byteLength", {
    get() {
      throw new Error("unused SHX bytes");
    },
  });
  assert.deepEqual(
    api.parseLinetypes("*X\nA,1", { shx: { unused: custom } }),
    parseLinetypes("*X\nA,1"),
  );
  assert.equal(completed, before);

  return counts;
}
