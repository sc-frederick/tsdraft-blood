// The packaged read child passes only its own binary stdin to streamRead.
import assert from "node:assert/strict";
import { PassThrough, Readable } from "node:stream";
import site from "../examples/site-plan.ts";
import { readDWG, readDXF, toDWG, toDXF } from "../src/index.ts";
import { createAdapters } from "./engine.mjs";
import { streamRead } from "./stream-read.mjs";

const options = { geometry: true, fieldText: true, olePictures: true };
const chunk = (value) => Buffer.from(value);

// Do not let a second pull after a fatal group hide behind a finite test file.
async function earlyFailure(read, pieces, expected, dwg = false) {
  const events = [];

  async function* source() {
    try {
      for (const piece of pieces) {
        events.push("piece");
        yield piece;
      }

      assert.fail("pulled after a fatal chunk");
    } finally {
      events.push("closed");
    }
  }

  await assert.rejects(streamRead(read, source(), options, dwg), expected);
  assert.deepEqual(events, [...pieces.map(() => "piece"), "closed"]);
}

// A pipe can stay open until the reader reports its first error.
async function openPipe(read) {
  const source = new PassThrough();
  const timer = setTimeout(() => source.destroy(new Error("reader waited for EOF")), 3000);

  try {
    const result = streamRead(read, source, options);
    source.write(chunk("0\nENDSEC\nbad\nvalue\n"));
    await assert.rejects(result, /Line 3 should hold/);
    assert.equal(source.destroyed, true);
  } finally {
    clearTimeout(timer);
    source.destroy();
  }
}

async function handoff(dwg) {
  const first = chunk("0\nSECTION\n");
  const over = new Uint8Array((dwg ? 64 : 16) * 1024 * 1024);
  const last = chunk("tail");
  let closed = 0;
  let pulled = 0;

  async function* source() {
    try {
      pulled++;
      yield first;
      pulled++;
      yield over;
      pulled++;
      yield last;
    } finally {
      closed++;
    }
  }

  async function consume(input, flags) {
    assert.equal(pulled, dwg ? 2 : 0);
    assert.equal(flags, options);
    const received = [];

    for await (const piece of input) received.push(piece);

    assert.equal(received.length, 3);
    assert.equal(received[0], first);
    assert.equal(received[1], over);
    assert.equal(received[2], last);

    return "complete";
  }

  assert.equal(await streamRead(consume, source(), options, dwg), "complete");
  assert.equal(closed, 1);
  assert.equal(pulled, 3);
}

async function accessOrder(read, dwg) {
  const failure = new Error("source failure");

  async function run(wrapped) {
    const events = [];

    async function* source() {
      events.push("started");
      yield chunk("0\nSECTION\n");
      events.push("failed");
      throw failure;
    }

    const flags = {
      get geometry() {
        events.push("geometry");

        return true;
      },
    };

    await assert.rejects(
      wrapped ? streamRead(read, source(), flags, dwg) : read(source(), flags),
      (error) => error === failure,
    );

    return events;
  }

  assert.deepEqual(await run(true), await run(false));

  async function* broken() {
    yield chunk("0\nSECTION\n");
    throw failure;
  }

  await assert.rejects(streamRead(read, broken(), options, dwg), (error) => error === failure);
}

export async function checkStreamRead(call) {
  const calls = [];

  const engine = createAdapters((name, ...args) => {
    const result = call(name, ...args);

    // A DWG's container and records take many calls, and its digest one.
    const many = /^tsdraft_(object_read|read_container)$/.test(name);

    if (result?.length > 4 && !many && (name !== "tsdraft_dxf_read" || args[0][0] === 0))
      calls.push(name);

    return result;
  });

  for (const dwg of [false, true]) {
    const file = Buffer.from(dwg ? toDWG(site) : toDXF(site));
    const read = dwg ? engine.readDWG : engine.readDXF;
    const reference = dwg ? readDWG : readDXF;
    const parts = [file.subarray(0, 2), file.subarray(2, 557), file.subarray(557)];

    calls.length = 0;
    const source = Readable.from(parts, { objectMode: false });
    const actual = await streamRead(read, source, options, dwg);
    assert.deepEqual(calls, [dwg ? "tsdraft_sha256" : "tsdraft_import_dxf_with"]);
    assert.deepEqual(actual, await reference(file, options));

    const partial = { geometry: true, only: { layouts: [site.layouts[0].name] }, blocks: [] };
    assert.deepEqual(
      await streamRead(read, Readable.from(parts), partial, dwg),
      await reference(file, partial),
    );
    await handoff(dwg);
    await accessOrder(read, dwg);
  }

  const read = engine.readDXF;

  // The digest sees the yielded bytes immediately, while header discovery
  // may still retain the first view for decoding. The producer overwrites
  // the same storage after decoding the header and again after EOF.
  async function* reused() {
    const start = chunk("0\nSECTION\n2\nENTITIES\n0\nLINE\n10\n1\n20\n2\n11\n3\n21\n4\n");
    const view = Buffer.alloc(start.length, 32);
    yield view;
    view.set(start);
    yield chunk("0\nENDSEC\n");
    view.fill(0);
    yield chunk("0\nEOF\n");
    yield Buffer.from([0xff, 0xfe, 0, 13, 10]);
  }

  calls.length = 0;
  assert.deepEqual(await streamRead(read, reused(), options), await readDXF(reused(), options));
  assert.deepEqual(calls, ["tsdraft_import_dxf_with"]);
  await openPipe(read);
  await earlyFailure(read, [chunk("AutoCAD Bin"), chunk("ary DXF\r\n")], /binary DXF/);
  await earlyFailure(read, [chunk("0\nENDSEC\n"), chunk("bad\nx\n")], /Line 3 should hold/);
  await earlyFailure(read, [chunk("0\nENDSEC\n"), chunk("x".repeat(1048577))], /longer than/);
  await earlyFailure(read, [chunk("0\nSECTION\n"), "text"], /expects a Uint8Array/);
  await earlyFailure(engine.readDWG, [null], TypeError, true);

  const terminal = Object.assign(Readable.from([]), { isTTY: true });
  await streamRead((input) => assert.equal(input, terminal), terminal, options);

  let pulled = false;

  async function* waiting() {
    pulled = true;
    yield chunk("");
  }

  await assert.rejects(streamRead(read, waiting(), { blocks: ["invalid"] }), /not a handle/);
  assert.equal(pulled, false);

  const first = chunk("0\nENDSEC\n");
  const full = chunk("1\n" + "x".repeat(128 * 1024));
  const tail = chunk("x".repeat(128 * 1024));

  await earlyFailure(read, [first, full, ...Array(7).fill(tail), chunk("x")], /longer than/);

  async function* many() {
    for (let i = 0; i < 5000; i++) yield chunk("");
    yield chunk("0\nEOF\n");
  }

  assert.deepEqual(await streamRead(read, many(), options), await readDXF(many(), options));
}
