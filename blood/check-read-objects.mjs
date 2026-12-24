// Unlike the JSON comparison tests these check the live read model,
// including dictionary order and whether two fields share a point.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  checkDrawingRead,
  createDrawing,
  dxfEditor,
  editDrawing,
  editPreview,
  fromJSON,
  inspectReadText,
  markUnchanged,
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
import { withArrays } from "./check-import-dwg-fields.mjs";
import { readObject } from "./read-objects.mjs";
import { checkIterableReads } from "./check-iterable-reads.mjs";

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

// Use the ordinary editor to produce both the original and replacement
// records. Passing the snapshot back to it must give identical file bytes.
async function revisions(compare) {
  const drawing = createDrawing();
  drawing.text([0, 0], "TSDRAFT");
  drawing.layout("Sheet1", { paper: "ARCH D" }, () => drawing.line([1, 1], [2, 2]));
  const source = toDXF(drawing.build());
  await compare("literal application name", source, { geometry: true });
  let bytes = Buffer.from(source);
  let prior;

  for (const [name, x] of [
    ["rev", 4],
    ["other", 6],
    ["rev", 8],
  ]) {
    const held = Buffer.from(bytes);
    const { actual, expected } = await compare("before " + x, bytes, { geometry: true });

    const plan = editDrawing({ name, file: "notes.dxf", sha256: actual.sha256 }, (e) => {
      e.model((m) => m.layer("0", () => m.line([1, 2], [x, 3], { id: "line" })));
      e.layout("Sheet1", (p) => p.layer("0", () => p.circle([x, 2], 1, { id: "circle" })));
    }).build(expected);

    const out = dxfEditor.edit(bytes, plan, actual);
    assert.deepStrictEqual(out, dxfEditor.edit(bytes, plan, expected));
    assert.deepStrictEqual(Buffer.from(bytes), held);
    bytes = out;
    const before = Buffer.from(bytes);
    await compare("edit census " + x, bytes);

    const { actual: next, expected: original } = await compare("edit geometry " + x, bytes, {
      geometry: true,
      fieldText: true,
      olePictures: true,
    });

    await compare("edit selection " + x, bytes, { geometry: true, only: { layouts: ["Sheet1"] } });
    const entry = next.edits.find((edit) => edit.name === "rev");

    if (prior) assert.deepStrictEqual(entry, prior);
    prior = entry;

    for (const space of [next.model, ...next.layouts]) {
      for (const entity of space.entities) {
        if (!entity.mark) continue;
        assert.ok(markUnchanged(entity));
        assert.equal(entity.mark.handle, entity.handle);
      }
    }

    const again = (await compare("independent read " + x, bytes, { geometry: true })).actual;
    again.edits[0].additions[0].id = "changed";
    again.model.entities.find((e) => e.mark).mark.hash = "";
    assert.deepStrictEqual(next, original);
    assert.deepStrictEqual(Buffer.from(bytes), before);
  }
}

async function marks(compare) {
  const start = "0\nSECTION\n2\nENTITIES\n";
  const objects = "0\nENDSEC\n0\nSECTION\n2\nOBJECTS\n";
  const end = "0\nENDSEC\n0\nEOF\n";
  const mark = "1001\nTSDRAFT\n1000\n1\n1000\nrev\n1000\nid\n1000\n01f\n1000\nhash\n";
  const line = start + "0\nLINE\n5\n01f\n";

  for (const data of [
    "1001\nTSDRAFT\n",
    mark.replace("TSDRAFT", "tsDraft"),
    mark.replace("TSDRAFT", "TſDRAFT"),
    mark.replace("01f", "not hex"),
    mark.replace("1000\nhash", "1004\nFF"),
    mark + "999\nextra\n",
    mark + "1001\nOTHER\n1000\nextra\n",
    mark + mark,
  ])
    await compare("entity xdata " + data, line + data + end, { geometry: true });

  const sheet =
    "0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nBLOCK_RECORD\n0\nBLOCK_RECORD\n5\nA\n2\n*Paper_Space\n0\nENDTAB\n0\nENDSEC\n" +
    start +
    "0\nINSERT\n5\n01f\n330\nA\n67\n1\n2\nTest\n66\n1\n" +
    mark +
    "0\nATTRIB\n5\n20\n2\nTAG\n1\nOK\n" +
    mark.replace("01f", "20") +
    "0\nSEQEND\n" +
    objects +
    "0\nLAYOUT\n100\nAcDbLayout\n1\nS1\n71\n1\n330\nA\n" +
    end;

  await compare("marked layout insert census", sheet);
  const { actual } = await compare("marked layout insert and attribute", sheet, { geometry: true });
  const layout = actual.layouts[0];
  assert.equal(layout.inserts[0].mark, layout.entities[0].mark);
  assert.equal(layout.entities[0].attributes[0].mark.handle, "20");
  const misplaced = sheet.replace("330\nA\n67\n1", "330\n0000000000000000A");
  await compare("invalid paper owner", misplaced, { geometry: true });

  const root = line + mark + objects + "0\nDICTIONARY\n5\n0A\n3\nTSDRAFT\n350\n00b\n";
  const entries = "0\nDICTIONARY\n5\nB\n3\nrev\\U+002D1\n350\n00c\n3\nalias\n360\nC\n";

  const record =
    "0\nXRECORD\n5\n0C\n102\n{ACAD_REACTORS\n330\nA\n102\n}\n330\n0B\n" +
    "1\nid\n2\n\u00a0001f \n1\nskip\n2\nxyz\n2\nD\n1\nlast\n2\nD\n";

  const history = root + entries + record + end;
  const { actual: read } = await compare("aliased record with reactor", history);
  assert.equal(read.edits[0].additions, read.edits[1].additions);
  assert.equal(read.edits[0].handle, "00C");
  assert.equal(read.edits[0].additions[0].handle, "1F");
  await compare("owner mismatch", history.replace("330\n0B", "330\nA"));
  await compare("invalid owner", history.replace("330\n0B", "330\n0000000000000000B"));
  await compare("unrelated dictionary", history.replace("3\nTSDRAFT", "3\nOTHER"));
  await compare("interrupted entry", history.replace("350\n00b", "999\ncomment\n350\n00b"));

  await compare("repeated edit record", root + entries + record + record + end, { geometry: true });
  await compare("repeated edit dictionary", root + entries + entries + record + end, {
    geometry: true,
  });
  const shared = root + "3\nACAD_TABLESTYLE\n350\nB\n" + entries + record + end;
  await compare("edit record and style of one handle", shared, { geometry: true });
}

export async function checkReadObjects(call, examples = false) {
  await checkIterableReads(call, identities);

  async function compare(label, input, options, dwg = false) {
    const expected = await (dwg ? readDWG : readDXF)(input, options);
    const actual = readObject(call, input, options, dwg);
    assert.ok(actual, label + " must come from Blood");
    assert.deepStrictEqual(actual, expected, label);
    identities(expected, actual, label);
    assert.deepStrictEqual(checkDrawingRead(actual), checkDrawingRead(expected), label);

    return { actual, expected };
  }

  await revisions(compare);
  await marks(compare);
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
  await compare("alignment at a signed zero", justified + end, { geometry: true });
  const reflected = withArrays(true, 0);
  await compare("reflected DWG insert census", reflected, undefined, true);

  for (const options of [{ geometry: true }, { geometry: true, fieldText: true }]) {
    const { actual: mirrored } = await compare("reflected DWG inserts", reflected, options, true);
    const first = mirrored.model.entities[0];
    assert.ok(Object.is(first.at[0], -0));
    assert.ok(Object.is(first.array.columnSpacing, -0));
    assert.equal(first.at, mirrored.model.census.inserts[0].at);
  }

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

  const plan = Buffer.from(toDWG(drawing));
  assert.equal(readObject(never, plan, accessor, true), undefined);
  await compare("options from a getter", text, {
    get geometry() {
      return true;
    },
  });
  assert.equal(
    readObject(
      never,
      plan,
      {
        geometry: true,
        only: {
          get layouts() {
            return assert.fail("read nested accessor");
          },
        },
      },
      true,
    ),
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

  for (const [input, options] of [
    [text, { geometry: true, only: { layouts: ["missing"] } }],
    [text, { blocks: ["invalid"] }],
    [start + "0\nLINE\n10\n"],
  ]) {
    const expected = await readDXF(input, options).catch((error) => error);
    assert.throws(() => readObject(call, input, options), {
      name: "ReadError",
      message: expected.message,
    });
  }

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
