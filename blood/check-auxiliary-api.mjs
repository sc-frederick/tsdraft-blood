import assert from "node:assert/strict";
import { OlePictures } from "../src/index.ts";
import { frameData, linkedFrame } from "../test/ole-drawing.ts";
import { auxiliaryAPI } from "./auxiliary-api.mjs";

const decoder = new TextDecoder();
const both = { olePictures: true, oleObjects: true };
const objectOf = (data) => data.subarray(98);

// A version-four compound file with a single FAT page. The uncompressed
// top-down image uses 4096-byte sectors. It can be reused without allocating
// another copy of the source to exercise the cumulative pixel budget.
function square() {
  const side = 512,
    size = 4096,
    length = 54 + side * side * 3;

  const sectors = Math.ceil(length / size);
  const object = Buffer.alloc(30 + (sectors + 3) * size);
  const data = object.subarray(30);
  const template = frameData(24).subarray(128);
  object.writeUInt32LE(data.length, 26);
  template.copy(data, 0, 0, 512);
  data.writeUInt16LE(4, 26);
  data.writeUInt16LE(12, 30);
  data.writeUInt32LE(1, 40);
  template.copy(data, size, 512, 1024);
  data.writeUInt32LE(2, size + 128 + 116);
  data.writeUInt32LE(length, size + 128 + 120);
  const fat = data.subarray(2 * size, 3 * size);
  fat.fill(255);
  fat.writeUInt32LE(0xfffffffe, 0);
  fat.writeUInt32LE(0xfffffffd, 4);

  for (let i = 0; i < sectors; i++)
    fat.writeUInt32LE(i + 1 === sectors ? 0xfffffffe : i + 3, 4 * (2 + i));
  const bmp = data.subarray(3 * size);
  bmp.write("BM");
  bmp.writeUInt32LE(length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(side, 18);
  bmp.writeInt32LE(-side, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp[56] = 0xaa;

  return object;
}

function quotas(api) {
  const bytes = new api.OlePictures();
  const minimum = 30 + 9 * 512;
  const missed = bytes.allocate(minimum);
  assert.equal(missed.length, minimum);
  assert.deepEqual(missed, new Uint8Array(minimum));
  bytes.attach({}, missed);
  // Leave less than one sector. Even the unreadable frame used its bytes.
  const last = 30 + 512 * Math.floor(((96 << 20) - minimum - 30) / 512);
  assert.equal(bytes.allocate(last + 512), undefined);
  assert.equal(bytes.allocate(last).length, last);
  assert.equal(bytes.allocate(minimum), undefined);

  const object = square(),
    reference = {};

  new OlePictures(both).attach(reference, object);
  assert.equal(reference.bitmap.width, 512);
  const pixels = new api.OlePictures(both);

  for (let i = 0; i < 63; i++) {
    const frame = {};
    pixels.attach(frame, object);
    assert.deepEqual(frame, reference);
  }

  // A setter can consume the final allowance between assigning the
  // identity and the bitmap. Only the inner frame can take those pixels.
  const inner = {};

  const outer = {
    set object(value) {
      assert.deepEqual(value, reference.object);
      pixels.attach(inner, object);
    },
  };

  pixels.attach(outer, object);
  assert.deepEqual(inner, reference);
  assert.equal(outer.bitmap, undefined);
  assert.equal(pixels.allocate(1566).length, 1566);
  const exhausted = {};
  pixels.attach(exhausted, objectOf(frameData()));
  assert.deepEqual(exhausted, { object: reference.object });
}

function checkOle(api, hits) {
  const dib = objectOf(frameData());
  const link = objectOf(linkedFrame("C:\\Data\\file.xlsx"));

  for (const opts of [
    undefined,
    {},
    both,
    { olePictures: true },
    { oleObjects: true },
    { oleObjects: 1, olePictures: "true" },
  ]) {
    const reader = new api.OlePictures(opts);
    const reference = new OlePictures(opts);
    assert.ok(reader instanceof OlePictures);

    for (const n of [
      -1,
      0,
      30,
      30 + 2 * 512,
      30 + 3 * 512,
      30 + 8 * 512,
      30 + 9 * 512,
      4639,
      NaN,
      3.5,
      "4638",
      1n,
      2 ** 32 + 4638,
    ]) {
      const before = hits[2];
      assert.deepEqual(reader.allocate(n), reference.allocate(n));
      assert.equal(hits[2], before + 1);
    }

    for (const data of [
      dib,
      objectOf(frameData(24)),
      link,
      new Uint8Array(dib),
      new Uint8Array(),
    ]) {
      const expected = { kind: "ole-frame", bitmap: "old", object: "old" };
      const actual = { ...expected };
      const before = hits[3];
      reference.attach(expected, data);
      assert.equal(reader.attach(actual, data), undefined);
      assert.deepEqual(actual, expected);
      assert.equal(hits[3], before + 1);
    }
  }

  const getters = [];

  const reader = new api.OlePictures({
    get olePictures() {
      getters.push("pictures");

      return true;
    },
    get oleObjects() {
      getters.push("objects");

      return true;
    },
  });

  const order = [];
  reader.attach(
    {
      set object(o) {
        order.push(o.kind);
      },
      set bitmap(b) {
        order.push(b.width);
      },
    },
    dib,
  );
  assert.deepEqual(getters, ["pictures", "objects"]);
  assert.deepEqual(order, ["picture", 31]);
  assert.throws(() => reader.attach(Object.freeze({}), dib), TypeError);
  assert.throws(() => new api.OlePictures(null), TypeError);
  const reference = new OlePictures(both);

  function check(data) {
    const expected = {},
      actual = {};

    const before = hits[3];
    reference.attach(expected, data);
    reader.attach(actual, data);
    assert.deepEqual(actual, expected);
    assert.equal(hits[3], before + 1);
  }

  for (const code of [0x316, 0x315, 0x319, 0x20810, 0x20820, 0x20830, 0x20832, 0x20833, 0x20821]) {
    const data = Buffer.from(dib);
    data.writeUInt32LE(code, 30 + 512 + 80);
    check(data);
  }

  for (const source of [
    "C:\\Data\\a.xlsx",
    "\uFEFFC:\\Data\\withBOM.xlsx",
    "\uFEFF",
    "C:\\Data\\bad\uD800.xlsx",
    "\\\\share\\Études\\表.xlsx",
    "D:\\" + "b\\".repeat(2200) + "d.xlsx",
  ]) {
    for (const range of [false, true]) check(objectOf(linkedFrame(source, range)));
  }

  const large = objectOf(frameData(32, true));
  check(large);
  large.writeUInt32LE(111, 30 + 112 * 512);
  check(large);
  const first = dib.readUInt32LE(30 + 640 + 116);
  const bmp = 512 * (first + 1);

  for (const [offset, value] of [
    [-4, 0],
    [0, 0],
    [30, 99],
    [44, 0xffffffff],
    [48, first + 1],
    [72, 0xffffffff],
    [512 + 76, 0xffffffff],
    [640 + 72, 1],
    [640 + 120, 4095],
    [640 + 116, 1],
    [640 + 124, 1],
    [1024, 0],
    [1024 + 4 * first, first],
    [1024 + 8, 0],
    [bmp, 0],
    [bmp + 10, 54],
    [bmp + 18, 0x7fffffff],
    [bmp + 22, 0],
    [bmp + 54, 1],
  ]) {
    const data = Buffer.from(dib);
    data.writeUInt32LE(value, 30 + offset);
    check(data);
  }

  const mini = link.readUInt32LE(30 + 640 + 116);
  const head = 2048 + mini * 64;

  for (const [offset, value] of [
    [60, 1],
    [64, 0xffffffff],
    [512 + 116, 0],
    [512 + 120, 32],
    [640 + 116, mini + 1],
    [1536 + 4 * mini, mini],
    [head, 0],
    [head + 4, 0],
    [head + 12, 1],
    [head + 16, 2],
    [head + 20, 0xffffffff],
    [head + 24, 0],
    [head + 24, 0xffffffff],
    [head + 28, 0x400],
  ]) {
    const data = Buffer.from(link);
    data.writeUInt32LE(value, 30 + offset);
    check(data);
  }
}

// Observe the budget sent to Blood across failures and object-only reads.
function balances(call) {
  const observed = [];
  let refuse = false;

  const { OlePictures: Reader } = auxiliaryAPI((symbol, input, ...args) => {
    assert.equal(symbol, "tsdraft_auxiliary");
    const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
    observed.push([
      input[0],
      view.getUint32(2, true),
      input[0] === 2 ? view.getUint32(6, true) : 0,
    ]);

    if (!refuse) return call(symbol, input, ...args);
  });

  const reader = new Reader(both);
  const object = objectOf(frameData());
  const cost = 31 * 45;
  const pixels = 1 << 24;
  const bytes = 96 << 20;
  const issue = new Error("setter");
  assert.throws(
    () =>
      reader.attach(
        {
          set object(value) {
            throw issue;
          },
        },
        object,
      ),
    (e) => e === issue,
  );
  assert.throws(
    () =>
      reader.attach(
        {
          set bitmap(value) {
            throw issue;
          },
        },
        object,
      ),
    (e) => e === issue,
  );
  reader.allocate(1566);
  refuse = true;
  reader.allocate(1566);
  const frame = {};
  reader.attach(frame, object);
  assert.equal(frame.bitmap.width, 31);
  refuse = false;
  reader.allocate(1566);
  assert.deepEqual(observed, [
    [3, pixels, 0],
    [3, pixels, 0],
    [2, pixels - cost, bytes],
    [2, pixels - cost, bytes - 1566],
    [3, pixels - cost, 0],
    [2, pixels - 2 * cost, bytes - 2 * 1566],
  ]);
  // No pixels left. Only a reader requesting identities still reserves bytes.
  const reservation = new Uint8Array(14);
  reservation[0] = 2;
  const fields = new DataView(reservation.buffer);
  fields.setUint32(6, bytes, true);
  fields.setUint32(10, 4638, true);

  for (const flags of [0, 1, 2, 3]) {
    reservation[1] = flags;
    const result = JSON.parse(decoder.decode(call("tsdraft_auxiliary", reservation, 64, true)));
    assert.equal(result.left, flags & 1 ? bytes - 4638 : undefined);
  }

  const input = new Uint8Array(object.length + 6);
  input.set(object, 6);
  input.set([3, 3]);
  const view = new DataView(input.buffer);

  for (const remaining of [0, cost - 1, cost]) {
    view.setUint32(2, remaining, true);
    const result = JSON.parse(decoder.decode(call("tsdraft_auxiliary", input, 8192, true)));
    assert.equal(result.object.kind, "picture");
    assert.equal(!!result.bitmap, remaining === cost);
  }
}

export function checkAuxiliaryAPI(call) {
  const hits = { 2: 0, 3: 0, retries: 0 };

  const api = auxiliaryAPI((symbol, input, ...args) => {
    const output = call(symbol, input, ...args);

    if (symbol === "tsdraft_auxiliary") {
      if (output?.length === 4) hits.retries++;
      else if (output?.length) hits[input[0]]++;
    }

    return output;
  });

  checkOle(api, hits);
  balances(call);
  quotas(api);

  for (const n of Object.values(hits)) assert.ok(n > 0);

  return hits;
}
