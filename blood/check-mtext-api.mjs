import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as reference from "../src/index.ts";
import { attachTextFont, registerTextFont, textInk } from "../src/text-font.ts";
import { mtextAPI } from "./mtext-api.mjs";

const file = "JetBrainsMono-Regular.ttf";

const fileFont = reference.readTextFont(
  file,
  readFileSync(new URL("../cli/assets/fonts/" + file, import.meta.url)),
);

const base = {
  kind: "mtext",
  layer: "0",
  style: "BODY",
  value: "Check these notes",
  height: 1,
  width: 8,
  attachment: 1,
  at: [2.25, -3.5],
  rotation: 0,
  lineSpacing: 1,
  lineSpacingStyle: "at-least",
};

const arial = { font: "Arial" };

export function checkMtextAPI(call) {
  let completed = 0;
  let retries = 0;
  let operation;

  const api = mtextAPI((name, bytes, ...args) => {
    assert.equal(name, "tsdraft_layout");
    operation = bytes[0];
    const result = call(name, bytes, ...args);

    if (result?.length === 4) retries++;
    else if (result) completed++;

    return result;
  });

  function compare(mtext, style) {
    let layout;

    for (const name of ["layoutMtext", "measureMtext"]) {
      const before = completed;
      const actual = api[name](mtext, style);
      const expected = reference[name](mtext, style);
      assert.equal(operation, name === "layoutMtext" ? 17 : 18);
      assert.equal(completed, before + 1, name + " must finish in Blood");
      assert.deepEqual(actual, expected, name);
      assert.equal(JSON.stringify(actual), JSON.stringify(expected), name + " property order");

      if (name === "layoutMtext") {
        layout = actual;
        assert.equal(layout.columns[0] === layout.frame, expected.columns[0] === expected.frame);

        for (const [i, line] of layout.lines.entries())
          for (const [j, run] of line.runs.entries())
            assert.equal(run.fileFont, expected.lines[i].runs[j].fileFont);
      }
    }

    return layout;
  }

  assert.equal(compare(base).approximate, true);
  assert.equal(compare(base, arial).approximate, false);
  assert.equal(compare(base, { family: "Unknown", font: "Arial" }).approximate, true);
  assert.equal(compare(base, { family: " arial.TTF ", font: "Unknown" }).approximate, false);

  for (const font of [
    "C:\\CAD\\romans.shx",
    "Times New Roman",
    "Arial Narrow",
    "simplex",
    "tXt.shx",
    "",
  ]) {
    for (const attachment of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 3.5]) {
      compare(
        {
          ...base,
          attachment,
          rotation: attachment * -11.3,
          lineSpacing: 1.5,
          lineSpacingStyle: "exactly",
        },
        { font, widthFactor: 1 / 3, oblique: -13.875 },
      );
    }
  }

  for (const rotation of [8571234567891230000, 400.5, -30, 4e-7, 359.9999996, -0, 90, 180, 270])
    compare({ ...base, rotation, value: "HHHH", height: 1e9, width: 0 }, arial);

  for (const [height, width] of [
    [1, 8.234652113580001],
    [0.1000004, 0.823466],
  ])
    compare({ ...base, value: "HHHH HHHH", height, width }, arial);

  for (const value of [
    "",
    " ",
    "A\\PB\\PC",
    "ALPHA\nBETA\r\nGAMMA",
    "\\S1#2; \\S3/4; \\S5^6;",
    "\\pxi-3,l3,tr3;- ONE\\P- TWO",
    "a {\\Q-0;z\\Q0;b\\Q14.2;c}d",
    "\\fUnknown Font;X\\Labc\\l",
    "\\fArial|b1;B\\P\\C2;\\OCOLOR\\o",
    "{\\H1.5x;LARGE}\\P\\pqd;A B C",
    "\\punknown;A\\zignored",
    "é∅中🙂",
    "\\P".repeat(240),
  ]) {
    compare({ ...base, at: [-0, -0], value }, arial);
  }

  assert.ok(retries > 0);

  const style = reference.withTextFonts(
    { textStyles: [{ name: "BODY", font: file, family: fileFont.family }] },
    [fileFont],
  ).textStyles[0];

  for (const columns of [
    { height: 2 },
    { height: 2, count: 2 },
    { heights: [1, 2.5, 3], gutter: 0 },
    { height: 1, count: 4, gutter: 0.25 },
  ]) {
    const mtext = { ...base, columns, value: "IIII\\NII", height: 0.73, width: 5 };

    for (const face of [style, arial]) compare(mtext, face);
  }

  const alias = { family: "Arial", font: file };
  attachTextFont(alias, registerTextFont({ ...fileFont, family: "Arial" }, textInk(fileFont)));

  for (const face of [style, alias])
    compare({ ...base, value: "A{\\fArial;BC}D\\PЖ\\S1/2;" }, face);

  // A refusal leaves the original operation in charge of every observable read.
  const never = mtextAPI(() => assert.fail("unexpected native call"));
  const refused = mtextAPI(() => undefined);
  const angles = Array.from({ length: 65 }, (_, i) => `\\Q${i - 32};A`).join("");

  for (const name of ["layoutMtext", "measureMtext"]) {
    assert.deepEqual(refused[name](base, style), reference[name](base, style));
    const many = { ...base, value: angles };
    const before = completed;
    assert.deepEqual(api[name](many, arial), reference[name](many, arial));
    assert.equal(completed, before);

    let reads = 0;

    const accessor = {
      ...base,
      get value() {
        reads++;

        return base.value;
      },
    };

    assert.deepEqual(never[name](accessor, arial), reference[name](base, arial));
    assert.equal(reads, 1);

    const proxy = new Proxy(base, {
      getOwnPropertyDescriptor: () => assert.fail("descriptor trap"),
    });

    assert.deepEqual(never[name](proxy, arial), reference[name](base, arial));
    assert.throws(
      () =>
        never[name](base, {
          get family() {
            throw new RangeError("face");
          },
        }),
      /face/,
    );
    assert.throws(() => never[name](undefined), TypeError);

    for (const value of ["\ud800", "A\udfff"]) {
      const item = { ...base, value };
      assert.deepEqual(never[name](item, arial), reference[name](item, arial));
    }
  }

  const over = mtextAPI(
    () => assert.fail("oversized request"),
    () => "deferred",
  );

  assert.equal(over.layoutMtext({ ...base, value: "A".repeat(0x400001) }, arial), "deferred");

  for (const opcode of [17, 18]) {
    const packet = Uint8Array.of(opcode, 255, 255, 255, 255, 123, 125);
    assert.equal(call("tsdraft_layout", packet, 40, true), undefined);
  }
}
