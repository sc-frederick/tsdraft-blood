import assert from "node:assert/strict";
import { createDrawing, DrawingError, toDWG } from "../src/index.ts";
import { readContainer, section } from "../src/read/dwg/container.ts";
import { readObjectMap, readRawObject } from "../src/read/dwg/objects.ts";
import kitchen from "../examples/outdoor-kitchen.ts";

export function checkObjects(engine) {
  function check(drawing, label) {
    const bytes = engine.toDWG(drawing);
    assert.deepEqual(bytes, toDWG(drawing), label);
    const file = readContainer(bytes);
    const data = section(file, "AcDb:AcDbObjects").data;
    const map = readObjectMap(section(file, "AcDb:Handles").data);
    const records = map.entries.map((entry) => readRawObject(data, entry));
    assert.ok(
      records.every((record) => record.crcOk),
      label + " object checksums",
    );

    return records;
  }

  check(kitchen, "outdoor kitchen");

  // Cross the 15-bit text bit count and object byte count, then write the
  // largest permitted text. Follow each large record with a small one.
  const drawing = createDrawing();

  for (const length of [0, 255, 256, 2046, 2047, 16300, 16384, 65534]) {
    drawing.text([1, length], "界".repeat(length));
    drawing.line([2, length], [3, length]);
  }

  // The model space block lists the handles of all these objects. This
  // forces a third modular-char byte and several batches of short records.
  for (let i = 0; i < 1500; i++) drawing.line([0, i], [1, i]);
  const records = check(drawing.build(), "large streams and multiple batches");
  assert.ok(records.some((record) => record.handleStreamBits >= 0x4000));
  assert.ok(records.some((record) => record.size > 0x1ffff));

  const tooLong = createDrawing().text([0, 0], "x".repeat(65535)).build();
  assert.throws(() => engine.toDWG(tooLong), DrawingError);
}
