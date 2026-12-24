// Exercise the public readers directly. The CLI has its own stdin adapter.
import assert from "node:assert/strict";
import { readDWG, readDXF, ReadError, toDWG, toDXF } from "../src/index.ts";
import { partDrawing, PART_AREA } from "../test/part-drawing.ts";
import site from "../examples/site-plan.ts";
import { createAdapters } from "./engine.mjs";

async function* pieces(bytes) {
  yield bytes.subarray(0, 2);
  yield bytes.subarray(2, 17);

  for (let at = 17; at < bytes.length; at += 64) yield bytes.subarray(at, at + 64);
}

async function rejected(read, source, options) {
  try {
    await read(source, options);
  } catch (error) {
    return error;
  }

  assert.fail("expected a rejected read");
}

// Track both iterator cleanup and when the read settles relative to other
// microtasks. A fallback must never touch the iterator a second time.
async function observed(read, file, failure, plain) {
  let tick = 0;
  const events = [];

  function step() {
    if (++tick < 40) queueMicrotask(step);
  }

  const source = {
    get [Symbol.asyncIterator]() {
      events.push(["iterator", tick]);

      return async function* () {
        try {
          events.push(["first", tick]);
          yield file;
          events.push(["last", tick]);

          if (failure) throw failure;
        } finally {
          events.push(["close", tick]);
        }
      };
    },
  };

  const options = {
    get geometry() {
      events.push(["option", tick]);

      return true;
    },
  };

  const input = plain ? source[Symbol.asyncIterator]() : source;
  const flags = plain ? undefined : options;
  step();

  if (failure) assert.equal(await rejected(read, input, flags), failure);
  else await read(input, flags);

  events.push(["settled", tick]);

  return events;
}

export async function checkIterableReads(call, identities) {
  const drawing = partDrawing();
  let hits = [];
  let attempts = 0;
  let batches = 0;
  let decline = false;

  const engine = createAdapters((name, ...args) => {
    const importing = name.startsWith("tsdraft_import_");

    if (name === "tsdraft_dxf_read" && args[0][0] === 0) batches++;

    if (importing) {
      attempts++;

      if (decline) return;
    }

    const result = call(name, ...args);

    if (importing && result?.length > 4) hits.push(name);

    return result;
  });

  for (const dwg of [true, false]) {
    const format = dwg ? "dwg" : "dxf";
    const file = Buffer.from(dwg ? toDWG(drawing) : toDXF(drawing));
    const read = dwg ? engine.readDWG : engine.readDXF;
    const reference = dwg ? readDWG : readDXF;
    const symbol = "tsdraft_import_" + format;

    async function compare(make, suffix) {
      const expected = await reference(...make());
      hits = [];
      attempts = 0;
      batches = 0;
      const actual = await read(...make());
      assert.deepEqual(hits, suffix === undefined ? [] : [symbol + suffix]);
      assert.deepEqual(actual, expected);
      identities(expected, actual, format + " stream");
    }

    await compare(() => [pieces(file)], dwg ? "" : "_with");
    assert.equal(batches, 0, "a completed import must not also run the body scanner");
    await compare(() => [pieces(file), { geometry: true }], dwg ? "_geometry" : "_with");
    await compare(() => [pieces(file), { geometry: true, fieldText: false }], "_with");
    await compare(
      () => [
        pieces(file),
        {
          geometry: true,
          only: { layouts: ["a", "B"], areas: [PART_AREA] },
          blocks: ["00a", "b", "A"],
        },
      ],
      dwg ? "_with" : undefined,
    );

    await compare(
      () => {
        const options = { geometry: false };

        async function* changing() {
          yield file.subarray(0, 30);
          options.geometry = true;
          yield* pieces(file.subarray(30));
        }

        return [changing(), options];
      },
      dwg ? "_geometry" : "_with",
    );

    // The engine's DXF method has always adopted the reference reader's
    // promise. DWG and its reference both await the document directly.
    const baseline = dwg ? readDWG : async (...args) => readDXF(...args);

    for (const plain of [true, false])
      for (const failure of [undefined, new Error("iterator failed")])
        assert.deepEqual(
          await observed(read, file, failure, plain),
          await observed(baseline, file, failure, plain),
        );

    decline = true;
    await compare(() => [pieces(file), { geometry: true }]);
    assert.equal(attempts, 1);
    decline = false;

    for (const value of [null, { length: 2 ** 30 + 1 }]) {
      const events = [];

      async function* broken() {
        try {
          yield value;
          assert.fail("read past fatal chunk");
        } finally {
          events.push("closed");
        }
      }

      attempts = 0;
      const error = await rejected(read, broken());
      assert.deepEqual(error, await rejected(reference, broken()));
      assert.ok(error instanceof (dwg && value === null ? TypeError : ReadError));
      assert.deepEqual(events, ["closed", "closed"]);
      assert.equal(attempts, 0);
    }

    if (dwg) {
      const siteBytes = toDWG(site);
      await compare(() => [pieces(siteBytes), { geometry: true }], "_geometry");
      assert.equal(attempts, 1, "a small compressed DWG should need only one parse");
      await compare(() => [pieces(siteBytes), { geometry: true, fieldText: false }], "_with");
      assert.equal(attempts, 1, "DWG options should use the same initial capacity");

      // The last writes to a held view win, even after its yield.
      await compare(() => {
        async function* mutable() {
          const head = Buffer.alloc(6);
          yield head;
          head.set(file.subarray(0, 6));
          yield file.subarray(6);
        }

        return [mutable()];
      }, "");
      // A producer may supply array-like parts accepted by Uint8Array.set.
      await compare(() => [[Array.from(file.subarray(0, 6)), file.subarray(6)]], "");
      hits = [];
      const truncated = file.subarray(0, 100);
      assert.deepEqual(
        await rejected(read, pieces(truncated)),
        await rejected(reference, pieces(truncated)),
      );
      assert.deepEqual(hits, []);
    } else {
      async function* batched() {
        yield file;
      }

      // A byte view may begin inside a larger allocation. The digest and
      // the model must both refer to those bytes.
      const padded = Buffer.concat([Buffer.alloc(7), file, Buffer.alloc(9)]).subarray(7, -9);

      await compare(() => [padded], "");
      await compare(() => [padded, { geometry: true }], "_geometry");
      await compare(() => [batched(), { geometry: true }], "_with");
      assert.equal(attempts, 1);
      assert.equal(batches, 0, "a large batch should import without replaying its groups");

      decline = true;
      await compare(() => [batched(), { geometry: true }]);
      assert.equal(attempts, 1);
      assert.ok(batches > 0, "a refused batch must replay through the scanner");
      decline = false;

      for (const version of ["AC1015", "AC1032"]) {
        const header = Buffer.from(
          "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\n" +
            version +
            "\n9\n$DWGCODEPAGE\n3\nANSI_1252\n0\nENDSEC\n",
        );

        const source = Buffer.concat([
          header,
          Buffer.from("0\nSECTION\n2\nENTITIES\n0\nTEXT\n1\n"),
          Buffer.from([0x80, 0xef, 0xbf, 0xbd, 0xff]),
          Buffer.from("\n0\nENDSEC\n0\nEOF\n"),
          Buffer.from([0, 0xfe, 0x80]),
        ]);

        async function* split() {
          yield source.subarray(0, -22);
          yield source.subarray(-22);
        }

        await compare(() => [split(), { geometry: true }], "_with");
      }

      // An ENDSEC inside a header value cannot terminate discovery.
      const embedded = Buffer.concat([
        Buffer.from("0\nSECTION\n2\nHEADER\n999\nENDSEC in text\n9\n$ACADVER\n1\nAC1015\n"),
        Buffer.from("9\n$DWGCODEPAGE\n3\nANSI_1252\n999\n" + "x".repeat(4096) + "\n0\nENDSEC\n"),
        Buffer.from("0\nSECTION\n2\nENTITIES\n0\nTEXT\n1\nCafé\n0\nENDSEC\n0\nEOF\n", "latin1"),
      ]);

      async function* oneChunk() {
        yield embedded;
      }

      await compare(() => [oneChunk(), { geometry: true }], "_with");

      const head = Buffer.from("0\nSECTION\n2\nENTITIES\n0\nPOINT\n10\n2\n20\n3\n");
      const end = Buffer.from("0\nENDSEC\n0\nEOF\n");
      // Header discovery may retain a view. Hash the original bytes but
      // decode the actual contents when the end of the header arrives.
      await compare(() => {
        async function* reused() {
          const first = Buffer.alloc(head.length, 32);
          yield first;
          first.set(head);
          yield end;
          yield Buffer.from("ignored after EOF");
        }

        return [reused(), { geometry: true }];
      }, "_with");

      // Replaying a bounded prefix must keep the record and partial value
      // that began before the handoff. The rest is still a live stream.
      async function* large() {
        yield Buffer.from("0\nENDSEC\n");
        yield head;
        yield* pieces(Buffer.from("999\n" + "x".repeat(240000)));
        yield Buffer.from("x".repeat(40000) + "\n");
        yield end;
      }

      await compare(() => [large(), { geometry: true }]);
      assert.equal(attempts, 0);
      assert.ok(batches > 0, "a fragmented prefix past the bound must switch to the scanner");

      const tiny = Buffer.concat([head, end]);

      for (const failure of [undefined, new Error("iterator failed")])
        assert.deepEqual(
          await observed(read, tiny, failure, true),
          await observed(baseline, tiny, failure, true),
        );

      attempts = 0;

      for (const text of ["0\nENDSEC\n1\nEOF\nbad\nx\n", "0\nENDSEC\n10\n"]) {
        const broken = Buffer.from(text);
        assert.deepEqual(
          await rejected(read, pieces(broken)),
          await rejected(reference, pieces(broken)),
        );
      }

      async function* malformed() {
        yield Buffer.from("0\nENDSEC\nbad\nx\n");
        assert.fail("pulled a second chunk");
      }

      assert.deepEqual(await rejected(read, malformed()), await rejected(reference, malformed()));
      assert.equal(attempts, 0);
    }
  }
}
