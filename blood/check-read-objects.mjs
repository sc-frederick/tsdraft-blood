// Unlike the JSON comparison tests these check the live read model,
// including dictionary order and whether two fields share a point.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  checkDrawingRead,
  createDrawing,
  editDrawing,
  editPreview,
  fromJSON,
  inspectReadText,
  readDWG,
  readDXF,
  readPicture,
  toDWG,
  toDXF,
  toSVG,
} from "../src/index.ts";
import { isObjectOrArray } from "../src/guards.ts";
import { withFields, mtextHandles } from "../test/fields-dxf.ts";
import { partDrawing, PART_AREA } from "../test/part-drawing.ts";
import { frameData, frameFile } from "../test/ole-drawing.ts";
import { readObject } from "./read-objects.mjs";

function identities(expected, actual, label) {
  const original = new WeakMap(),
    restored = new WeakMap();

  function visit(a, b) {
    if (!isObjectOrArray(a)) return;

    if (original.has(a)) {
      assert.equal(b, original.get(a), label + " lost a shared reference");

      return;
    }

    assert.ok(!restored.has(b), label + " combined independent objects");
    original.set(a, b);
    restored.set(b, a);
    assert.equal(Object.getPrototypeOf(a), Object.getPrototypeOf(b), label);

    if (!Object.getPrototypeOf(a)) assert.deepStrictEqual(Object.keys(a), Object.keys(b), label);
    assert.deepStrictEqual(Object.getOwnPropertySymbols(a), Object.getOwnPropertySymbols(b), label);

    for (const key of Object.keys(a)) visit(a[key], b[key]);
  }

  visit(expected, actual);
}

export async function checkReadObjects(call, examples = false) {
  async function compare(label, input, options, dwg = false) {
    const expected = await (dwg ? readDWG : readDXF)(input, options);
    const actual = readObject(call, input, options, dwg);
    assert.ok(actual, label + " must come from Blood");
    assert.deepStrictEqual(actual, expected, label);
    identities(expected, actual, label);
    assert.deepStrictEqual(checkDrawingRead(actual), checkDrawingRead(expected), label);

    return { actual, expected };
  }

  const old = createDrawing({ dxf: "R12" });
  old.line([0, 0], [1, 2]);
  old.text([1, 1], "Lot 3");
  const text = toDXF(old.build());

  for (const value of [text, Buffer.from(text)]) {
    await compare("R12 census", value);
    await compare("R12 geometry", value, { geometry: true });
  }

  const drawing = partDrawing();

  for (const dwg of [false, true]) {
    const file = dwg ? toDWG(drawing) : toDXF(drawing);

    const input = Buffer.concat([Buffer.alloc(16), Buffer.from(file), Buffer.alloc(8)]).subarray(
      16,
      -8,
    );

    const copy = Buffer.from(input);
    const name = dwg ? "dwg" : "dxf";
    await compare(name + " census", input, {}, dwg);
    const { actual, expected } = await compare(name + " geometry", input, { geometry: true }, dwg);
    await compare(
      name + " part",
      input,
      {
        geometry: true,
        only: { layouts: ["a", "B"], areas: [PART_AREA] },
        blocks: ["00a", "b", "A"],
      },
      dwg,
    );
    assert.deepStrictEqual(input, copy);
    assert.deepStrictEqual(inspectReadText(actual), inspectReadText(expected));
    assert.deepStrictEqual(readPicture(actual), readPicture(expected));
    assert.equal(toSVG(actual), toSVG(expected));

    const edit = editDrawing(
      { name: "revision", file: "sheet." + name, sha256: expected.sha256 },
      (e) => e.model((m) => m.line([1, 1], [2, 3])),
    ).build(expected);

    assert.deepStrictEqual(editPreview(actual, edit), editPreview(expected, edit));
  }

  const start = "0\nSECTION\n2\nENTITIES\n",
    end = "0\nENDSEC\n0\nEOF\n";

  const raw =
    start +
    "0\nLINE\n8\n__proto__\n10\n-0\n20\n1\n11\n4\n21\n2\n" +
    "0\nTEXT\n8\nconstructor\n1\nX\n0\nPOINT\n8\n9\n" +
    "0\nINSERT\n2\nB\n66\n1\n0\nATTRIB\n2\n__proto__\n1\nZ\n0\nSEQEND\n" +
    end;

  const { actual } = await compare("dictionary keys, undefined handles and signed zero", raw, {
    geometry: true,
  });

  assert.ok(Object.is(actual.model.entities[0].from[0], -0));
  assert.ok(Object.hasOwn(actual.model.entities[0], "handle"));
  const justified = start + "0\nTEXT\n72\n1\n10\n-0\n20\n1\n1\nABC\n";
  await compare("equal alignment with opposite signed zeros", justified + "11\n0\n21\n1\n" + end, {
    geometry: true,
  });
  assert.equal(readObject(call, justified + end, { geometry: true }), undefined);
  const workshop = readFileSync(new URL("../test/workshop.dwg", import.meta.url));
  await compare("workshop geometry", workshop, { geometry: true }, true);
  await compare(
    "workshop layout",
    workshop,
    { geometry: true, only: { layouts: ["a-101"] } },
    true,
  );

  const spaces =
    "0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nBLOCK_RECORD\n0\nBLOCK_RECORD\n5\nA\n2\n*Paper_Space\n0\nENDTAB\n0\nENDSEC\n" +
    start +
    "0\nTEXT\n330\nA\n67\n1\n40\n1\n1\nX\n0\nENDSEC\n0\nSECTION\n2\nOBJECTS\n" +
    [2, 1]
      .map((i) => "0\nLAYOUT\n100\nAcDbLayout\n1\nS" + i + "\n71\n" + i + "\n330\nA\n")
      .join("") +
    end;

  await compare("space ownership follows file order", spaces, {
    geometry: true,
    only: { layouts: ["S1"] },
  });
  await compare("hidden attribute definition", start + "0\nATTDEF\n60\n1\n2\nNAME\n" + end, {
    geometry: true,
  });

  const defs =
    "0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nTAG\n0\nATTDEF\n5\n2A\n2\nLABEL\n0\nENDBLK\n0\nENDSEC\n";

  const leader = "0\nMULTILEADER\n100\nAcDbMLeader\n300\nCONTEXT_DATA{\n290\n0\n296\n1\n301\n}\n";

  const unknown = Array.from(
    { length: 1000 },
    (_, i) => "330\n" + (4096 + i).toString(16) + "\n302\nX\n",
  );

  for (const count of [999, 1000]) {
    const labels =
      unknown.slice(0, count).join("") + "330\n00001000\n302\nRepeat\n330\n002a\n302\nValue\n";

    await compare(
      "unresolved leader definitions spend slots " + count,
      defs + start + leader + labels + end,
      { geometry: true },
    );
  }

  const ordered = defs.replace(
    "0\nENDBLK",
    "0\nATTDEF\n5\n54\n2\nSECOND\n0\nATTDEF\n5\n12\n2\nFIRST\n0\nENDBLK",
  );

  const labels = "330\n2a\n302\nA\n330\n54\n302\nB\n302\nC\n330\n12\n330\n0054\n302\nD\n";

  const { actual: received } = await compare(
    "leader tag order and repeated groups",
    ordered + start + leader + labels + end,
    { geometry: true },
  );

  assert.deepStrictEqual(Object.entries(received.model.entities[0].block.attributes), [
    ["FIRST", ""],
    ["SECOND", "C"],
    ["LABEL", "A"],
  ]);

  const notes = createDrawing();
  notes.paragraph("Sheet A", { at: [2, 1], height: 0.2 });
  const base = toDXF(notes.build());

  const fields = withFields(base, {
    [mtextHandles(base).get("Sheet A")]: {
      template: "Sheet %<\\_FldIdx 0>%",
      parts: [{ code: "\\AcVar ctab", value: "A", evaluation: 63 }],
    },
  });

  await compare("saved fields", fields, { geometry: true, fieldText: true });
  await compare("hidden field text", fields, { geometry: true, fieldText: false });
  await compare("static OLE", frameFile(frameData()), {
    geometry: true,
    olePictures: true,
    oleObjects: true,
  });

  const never = () => assert.fail("must defer before calling Blood");

  const accessor = {
    get geometry() {
      return assert.fail("read options accessor");
    },
  };

  assert.equal(readObject(never, text, accessor), undefined);
  assert.equal(
    readObject(never, text, {
      geometry: true,
      only: {
        get layouts() {
          return assert.fail("read nested accessor");
        },
      },
    }),
    undefined,
  );
  assert.equal(
    readObject(never, {
      get [Symbol.asyncIterator]() {
        return assert.fail("iterated stream");
      },
    }),
    undefined,
  );
  assert.equal(readObject(never, text, {}, true), undefined);
  assert.equal(readObject(never, start + "0\nLINE\n1001\nTSDRAFT\n" + end), undefined);
  assert.equal(
    readObject(call, text, { geometry: true, only: { layouts: ["missing"] } }),
    undefined,
  );
  assert.equal(readObject(call, text, { blocks: ["invalid"] }), undefined);
  assert.equal(readObject(call, start + "0\nLINE\n10\n"), undefined);
  assert.equal(readObject(call, Buffer.from(text), {}, true), undefined);
  assert.equal(
    readObject(() => undefined, text, {}),
    undefined,
  );

  if (!examples) return;
  const { seedFiles } = await import("../test/read-fuzz.ts");

  for (const [i, input] of seedFiles().entries()) {
    await compare("reader seed " + i, input, { geometry: true, fieldText: true });
  }

  const { cadFixtures } = await import("./check-cad-dxf.mjs");
  const samples = cadFixtures.map(([name, json]) => [name, fromJSON(json)]);

  for (const file of ["outdoor-kitchen", "site-plan", "shower/shower", "plan-set/set"]) {
    const example = await import("../examples/" + file + ".ts");
    samples.push([file, example.default], ...Object.entries(example.xrefs ?? {}));
  }

  for (const [name, sample] of samples) {
    for (const dwg of [false, true]) {
      const input = dwg ? toDWG(sample) : toDXF(sample);

      for (const geometry of [false, true]) await compare(name, input, { geometry }, dwg);
    }
  }
}
