import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDrawing, toDWG } from "../src/index.ts";
import { CONTAINER_LIMITS, readContainer } from "../src/read/dwg/container.ts";
import { magicSequence } from "../src/read/dwg/page-format.ts";
import { layoutFile } from "../src/write/dwg/container.ts";
import { compress } from "../src/write/dwg/lz77.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import site from "../examples/site-plan.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import * as shower from "../examples/shower/shower.ts";
import { containerReader } from "./read-container.mjs";

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const raw = (values) => Uint8Array.from(values);

// Compress just the logical bytes of a short last page and leave extra
// bytes after the required trailer. Store its pages out of logical order.
function unusual() {
  return layoutFile([
    {
      id: 7,
      name: "Système",
      pageSize: 8,
      size: 13,
      compression: 2,
      encrypted: 0,
      pages: [
        { startOffset: 8, stored: raw([2, 1, 2, 3, 4, 5, 17, 0, 0, 23]) },
        { startOffset: 0, stored: raw([1, 1, 2, 3, 4, 0x5c, 0, 17, 0, 0]) },
      ],
    },
    {
      id: 1,
      name: "Raw",
      pageSize: 7,
      size: 4,
      compression: 1,
      encrypted: 0,
      pages: [{ startOffset: 0, stored: raw([8, 7, 6, 5, 4]) }],
    },
  ]);
}

// The writer normally compresses both maps. Place the uncompressed bytes in
// those slots, then label them as such. Include a negative gap entry and its
// four tree links in the page map. Checksum mismatches are observable data.
function rawMaps() {
  const file = layoutFile(
    [
      {
        id: 1,
        name: "Test",
        pageSize: 3,
        size: 6,
        compression: 1,
        encrypted: 0,
        pages: [
          { startOffset: 0, stored: raw([1, 2, 3]) },
          { startOffset: 3, stored: raw([4, 5, 6]) },
        ],
      },
    ],
    {
      compressSystemPage: (data, type) => {
        if (type !== 0x41630e3b) return data;
        const map = new Uint8Array(data.length + 24);
        viewOf(map).setInt32(0, -1, true);
        map.set(data, 24);

        return map;
      },
    },
  );

  const view = viewOf(file);
  const mask = magicSequence(0x6c);
  const pm = 256 + (view.getUint32(0xd4, true) ^ viewOf(mask).getUint32(0x54, true));
  const sm = 256 + 2 * 64;
  view.setUint32(sm + 12, 1, true);
  view.setUint32(pm + 12, 1, true);
  view.setUint32(pm + 4, view.getUint32(pm + 8, true), true);

  return { file, pm, sm };
}

// One literal run, a match long enough to reach byte 32768, then a
// distance of 32768 using the high bit of a far opcode. Finish with the
// remaining opcode classes. Supply enough file padding for the 64x budget.
function largePage() {
  const stream = [1, 1, 2, 3, 4, 0x20, ...Array(128).fill(0), 91, 12, 0];
  stream.push(0x1a, 0, 0, 0x18, 1, 0, 0, 0x21, 12, 0, 0x4c, 0, 0x11, 0, 0);
  const stored = new Uint8Array(768);
  stored.set(stream);
  const size = 32768 + 4 + 10 + 3 + 3;

  return layoutFile([
    {
      id: 17,
      name: "All classes",
      pageSize: size,
      size,
      compression: 2,
      encrypted: 0,
      pages: [{ startOffset: 0, stored }],
    },
  ]);
}

// Call the ABI directly so an unintentional reference fallback fails the test.
export function checkReadContainer(call) {
  const read = containerReader(call);

  function check(file, label) {
    const expected = readContainer(file);
    const actual = read(file);
    assert.ok(actual, label + " decoded by Blood");
    assert.deepEqual(actual, expected, label);

    for (const [i, section] of actual.sections.entries()) {
      assert.equal(section.data.buffer.byteLength, section.size);

      for (const [j, page] of section.pages.entries()) {
        const other = expected.sections[i].pages[j];
        assert.equal(page.stored.buffer, file.buffer);
        assert.equal(page.stored.byteOffset, other.stored.byteOffset);

        if (page.stats) {
          assert.deepEqual([...page.stats.opcodeClasses], [...other.stats.opcodeClasses]);
        }
      }
    }

    return actual;
  }

  const workshop = readFileSync(new URL("../test/workshop.dwg", import.meta.url));
  const kept = check(workshop, "workshop");

  for (const [name, drawing] of Object.entries({
    empty: createDrawing().build(),
    kitchen,
    site,
    permit,
    ...xrefs,
    pvc: shower.pvc,
    bonded: shower.makeShower(true),
  })) {
    check(toDWG(drawing), name);
  }

  assert.deepEqual(kept, readContainer(workshop), "results survive later calls");
  check(unusual(), "raw pages, out-of-order offsets, short streams and extra padding");

  // A section map is allowed to exceed the default data-page size.
  const many = Array.from({ length: 340 }, (_, id) => ({
    name: "Section " + id,
    id,
    size: 0,
    pageSize: 0,
    compression: 1,
    encrypted: 0,
    pages: [],
  }));

  const wide = check(layoutFile(many), "compressed map larger than a data page");
  assert.ok(wide.sectionMapPage.decompressedSize > 0x7400);

  const large = check(largePage(), "extended offsets and all opcode classes");
  assert.equal(large.sections[0].pages[0].stats.maxOffset, 32768);

  const { file, pm, sm } = rawMaps();
  const rawContainer = check(file, "uncompressed maps with a gap");
  assert.equal(rawContainer.pages[0].number, -1);
  assert.equal(rawContainer.sectionMapPage.checksumOk, false);

  // A repeated page can expand well past the initial adapter allocation.
  const zeros = new Uint8Array(24000);

  const packed = layoutFile([
    {
      id: 1,
      name: "Zeros",
      pageSize: zeros.length,
      size: zeros.length,
      compression: 2,
      encrypted: 0,
      pages: [{ startOffset: 0, stored: compress(zeros) }],
    },
  ]);

  check(packed, "large expansion");

  const damaged = Uint8Array.from(workshop);
  const first = kept.sections.find((s) => s.pages.length).pages[0];

  for (const at of [
    0xe8,
    kept.pageMapPage.address + 16,
    kept.sectionMapPage.address + 16,
    first.address + 24,
    first.address + 28,
  ]) {
    damaged[at] ^= 1;
    check(damaged, "checksum at " + at);
  }

  // A damaged stream, unlike a checksum mismatch, needs the original
  // reader's error or section problem. Verify refusal before invoking it.
  function fallback(bytes, label) {
    assert.equal(read(bytes), undefined, label);
    let result;

    try {
      result = readContainer(bytes);
    } catch (error) {
      assert.equal(error.name, "ReadError", label);

      return;
    }

    assert.ok(
      result.sections.some((s) => s.problem),
      label,
    );
  }

  for (const length of [0, 255, 256, pm + 19, pm + 21]) {
    fallback(file.subarray(0, length), "truncated at " + length);
  }

  const section = sm + 20 + 20;
  const entry = section + 96;
  const page = pm + 20 + 24;

  for (const [at, value, label] of [
    [pm + 4, 0xffffffff, "map budget"],
    [sm + 20, 1025, "too many sections"],
    [section + 4, 0xffffffff, "section budget"],
    [section + 8, 10000, "page count"],
    [section + 12, 0, "zero page size"],
    [section + 12, 67108865, "page size limit"],
    [section + 28, 1, "encrypted"],
    [entry, 123, "missing page"],
    [entry + 16, 1, "repeated page"],
    [entry + 24, 1, "overlap"],
    [entry + 28, 0xffffffff, "huge start"],
    [page + 4, 32, "page exceeds slot"],
    [page + 16, 123, "missing section map"],
    [256, 0, "bad page tag"],
  ]) {
    const copy = file.slice();
    viewOf(copy).setUint32(at, value, true);
    fallback(copy, label);
  }

  // Keep two independent lengths even on a map/header disagreement.
  const different = file.slice();
  viewOf(different).setUint32(entry + 4, 1, true);
  check(different, "page lengths disagree");
  const duplicate = file.slice();
  viewOf(duplicate).setUint32(page + 8, 1, true);
  assert.equal(read(duplicate), undefined, "ambiguous page number");
  const sparse = file.slice();
  viewOf(sparse).setUint32(section, 7, true);
  assert.equal(read(sparse), undefined, "incomplete section");

  const badAddress = file.slice();
  badAddress.fill(255, 0xd4, 0xdc);
  fallback(badAddress, "page map outside file");
  damaged[first.address + 32 + first.consumed] = 1;
  fallback(damaged, "bad data page trailer");

  for (const page of [kept.pageMapPage, kept.sectionMapPage]) {
    const copy = Uint8Array.from(workshop);
    copy[page.address + 20 + page.consumed] = 1;
    fallback(copy, "bad system page trailer");
  }

  const otherVersion = file.slice();
  otherVersion[5] = 49;
  assert.equal(read(otherVersion), undefined);
  assert.equal(read(file, { ...CONTAINER_LIMITS, bytes: 1 }), undefined);
}
