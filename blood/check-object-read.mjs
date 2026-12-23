import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDrawing, readDWG, ReadError, toDWG } from "../src/index.ts";
import { readContainer, section } from "../src/read/dwg/container.ts";
import { readObjectMap, readRawObject } from "../src/read/dwg/objects.ts";
import { buildContainer, DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { encodeObjectMap } from "../src/write/dwg/sections.ts";

// Rebuild the pages so only the map or object bytes under test are damaged.
function file(map, objects = Uint8Array.of(0xca, 0x0d, 0, 0)) {
  const pageSize = DEFAULT_PAGE_SIZE;

  return buildContainer([
    { name: "AcDb:AcDbObjects", id: 7, data: objects, pageSize, compressed: true },
    { name: "AcDb:Handles", id: 4, data: map, pageSize, compressed: true },
  ]);
}

export async function checkObjectRead(engine) {
  const workshop = readFileSync(new URL("../test/workshop.dwg", import.meta.url));
  const options = { geometry: true, only: { layouts: ["a-101"] } };
  assert.deepEqual(await engine.readDWG(workshop, options), await readDWG(workshop, options));

  // Multiple parts, window boundaries and a text spanning four windows.
  const drawing = createDrawing();

  for (let i = 0; i < 1600; i++) drawing.line([i, 3], [i, 5]);
  drawing.text([1, 2], "界".repeat(65534));
  drawing.line([1, 1], [3, 2]);
  const bytes = toDWG(drawing.build());
  const geometry = { geometry: true };
  assert.deepEqual(await engine.readDWG(bytes, geometry), await readDWG(bytes, geometry));

  const container = readContainer(bytes);
  const objects = section(container, "AcDb:AcDbObjects").data;
  const map = section(container, "AcDb:Handles").data;
  const { entries, sections } = readObjectMap(map);
  assert.ok(sections.length > 2);
  const large = entries.map((entry) => readRawObject(objects, entry)).find((r) => r.size > 100000);
  assert.ok(large);
  large.bytes[large.bytes.length - 1] ^= 1;
  map[sections[0].size] ^= 1;
  map[map.length - 1] ^= 1;
  const damaged = file(map, objects);
  const expected = await readDWG(damaged);
  assert.equal(expected.unread.malformed["a part of the object map whose CRC does not match"], 2);
  assert.equal(expected.unread.malformed["TEXT whose CRC does not match"], 1);
  assert.deepEqual(await engine.readDWG(damaged), expected);

  // Exact high handles, negative deltas, equal offsets and an entry
  // within another record. The sort and overlap rules still apply.
  const safe = 2n ** 53n;

  const high = file(
    encodeObjectMap([
      { handle: safe - 1n, offset: large.offset + 1 },
      { handle: safe, offset: large.offset },
      { handle: safe + 1n, offset: large.offset },
      { handle: 2n * safe - 1n, offset: -1 },
    ]),
    objects,
  );

  assert.deepEqual(await engine.readDWG(high), await readDWG(high));

  // A record with an overlong size must not hide the next valid frame.
  const first = entries[0].offset;
  objects.fill(255, first, first + 8);
  const badSize = file(map, objects);
  assert.deepEqual(await engine.readDWG(badSize), await readDWG(badSize));

  for (const bad of [
    encodeObjectMap([{ handle: 2n * safe, offset: 4 }]),
    encodeObjectMap([{ handle: 2n ** 63n - 1n, offset: 4 }]),
    Uint8Array.of(0, 3, 1, 0, 0),
    Uint8Array.of(0, 11, ...Array(9).fill(128), 0, 0),
    Uint8Array.of(0, 11, 1, ...Array(8).fill(128), 0, 0),
    map.subarray(0, map.length - 4),
    map.subarray(0, map.length - 1),
  ]) {
    const broken = file(bad);
    const error = await readDWG(broken).catch((e) => e);
    assert.ok(error instanceof ReadError);
    await assert.rejects(engine.readDWG(broken), { name: error.name, message: error.message });
  }
}
