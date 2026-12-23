// Test the actual synchronous FileEditor contract. A fallback that writes
// the same bytes must not count as a successful standalone rewrite.
import assert from "node:assert/strict";
import * as reference from "../src/index.ts";
import site from "../examples/site-plan.ts";
import { liveRewriteAPI } from "./live-rewrite.mjs";
import { rewriteAPI } from "./rewrite.mjs";

function outcome(make) {
  try {
    return make();
  } catch (error) {
    assert.ok(error instanceof reference.EditError);

    return { message: error.message, statement: error.statement };
  }
}

function source(read, format) {
  return { name: "rev-1", file: "site." + format, sha256: read.sha256 };
}

function addition(read, format, draw) {
  return reference
    .editDrawing(source(read, format), (e) => e.model((m) => m.layer("0", () => draw(m))))
    .build(read);
}

function line(m) {
  m.line([3.25, -0], [9, 7], { id: "line.1" });
}

export async function checkLiveRewrite(call) {
  const small = reference.createDrawing().line([1, 2], [4, 5]).build();

  for (const format of ["dxf", "dwg"]) {
    const dwg = format === "dwg";
    const editor = reference[format + "Editor"];
    const api = dwg ? "DWG" : "DXF";

    let attempts = 0,
      completed = 0,
      reads = 0,
      fallback = 0;

    let decline = false;

    function invoke(symbol, ...args) {
      assert.equal(symbol, "tsdraft_rewrite_" + format);
      attempts++;

      if (decline) return;
      const out = call(symbol, ...args);

      if (out?.length > 4) completed++;

      return out;
    }

    const key = format + "Editor";

    const original = {
      ...reference,
      [key]: {
        ...editor,
        read(...args) {
          reads++;

          return editor.read(...args);
        },
        edit(...args) {
          fallback++;

          return editor.edit(...args);
        },
      },
    };

    const json = rewriteAPI(invoke, original);
    const engine = liveRewriteAPI(invoke, original);
    Object.assign(original, engine);
    const live = engine[key];
    const write = engine["edit" + api];

    function file(drawing) {
      const data = dwg
        ? reference.toDWG(drawing)
        : new TextEncoder().encode(reference.toDXF(drawing));

      const padded = Buffer.concat([Buffer.alloc(7), data, Buffer.alloc(9)]);

      return padded.subarray(7, 7 + data.length);
    }

    function compare(method, bytes, plan, read, fast = true) {
      const before = Buffer.from(bytes);
      const expected = outcome(() => editor.edit(bytes, plan, read));
      const counts = [attempts, completed, reads];
      const written = outcome(() => method(bytes, plan, read));
      assert.deepEqual(written, expected);
      assert.deepEqual(Buffer.from(bytes), before);
      assert.equal(reads, counts[2], "edit must not call the reader");
      assert.equal(completed, counts[1] + Number(fast), format + " completed rewrites");

      if (!fast) assert.equal(attempts, counts[0], "ineligible requests should not reach Blood");

      return written;
    }

    const drawing = file(site);
    // Mirror the CLI, including field text, with the normal builder callback.
    const full = reference.withTextFonts(await live.read(drawing, undefined, undefined, true), []);
    let callbacks = 0;

    const plan = addition(full, format, (m) => {
      callbacks++;
      line(m);
    });

    const out = compare(live.edit, drawing, plan, full);
    compare(write, drawing, plan, full);
    assert.equal(callbacks, 1);
    const after = await live.read(out);
    assert.equal(after.model.entities.length, full.model.entities.length + 1);
    assert.equal(after.edits[0].name, plan.name);
    compare(live.edit, out, addition(after, format, line), after, false);
    compare(
      live.edit,
      out,
      reference.editDrawing(source(after, format)).build(after),
      after,
      false,
    );

    if (!dwg) {
      const lf = reference.toDXF(small).replaceAll("\r\n", "\n");

      for (const text of [lf, lf.replace("0\nSECTION", "0\r\nSECTION")]) {
        const input = new TextEncoder().encode(text);
        const doc = await live.read(input);
        compare(live.edit, input, addition(doc, format, line), doc, text === lf);
      }
    }

    const bytes = file(small);
    const read = await live.read(bytes);
    const normal = addition(read, format, line);

    const broken = {
      ...normal,
      additions: {
        ...normal.additions,
        model: [{ ...normal.additions.model[0], layer: "missing" }],
      },
    };

    compare(live.edit, bytes, broken, read, false);
    const publicRead = await engine["read" + api](bytes, { geometry: true });
    compare(write, bytes, normal, publicRead);
    compare(live.edit, bytes, normal, read);
    compare(live.edit, new Uint8Array(bytes), normal, read);

    const many = addition(read, format, (m) => {
      m.point([1, 4]);
      m.circle([3, 5], 2);
      m.arc([1, 0], 2, 10, 60);
      m.polyline([
        [0, 0],
        [1, 2],
        [3, 1],
      ]);
      m.ellipse([1, 1], [3, 3], 0.7);
      m.layer("Work", { color: 3 }, () => m.line([2, 2], [5, 6], { color: 5 }));
    });

    compare(live.edit, bytes, many, read);
    const handle = read.model.entities[0].handle;

    const move = reference
      .editDrawing(source(read, format), (e) => e.move([handle], { by: [1.25, -2] }))
      .build(read);

    compare(live.edit, bytes, move, read);

    const moveHandles = (...handles) => ({
      ...move,
      statements: [{ ...move.statements[0], handles }],
    });

    for (const bad of [
      moveHandles("FFFFFF"),
      moveHandles(handle, handle),
      moveHandles("0" + handle),
      moveHandles("bad-handle"),
    ])
      compare(live.edit, bytes, bad, read, false);

    const only = {
      areas: [
        [
          [0, 0],
          [12, 12],
        ],
      ],
    };

    for (const fields of [
      { only },
      { units: "mm" },
      { sheets: ["job.dwg"] },
      { workbooks: [] },
      { ratio: 10 },
      { revision: {} },
      { format: 3 },
      { sha256: "0".repeat(64) },
    ])
      compare(live.edit, bytes, { ...normal, ...fields }, read, false);
    compare(live.edit, bytes, normal, { ...read }, false);
    compare(live.edit, bytes, normal, await editor.read(new Uint8Array(bytes)), false);
    compare(live.edit, bytes, normal, await live.read(bytes, only), false);
    compare(live.edit, bytes, normal, await live.read(bytes, undefined, []), false);
    compare(write, bytes, normal, await engine["read" + api](bytes), false);
    const text = addition(read, format, (m) => m.text([1, 1], "Live"));
    compare(live.edit, bytes, text, read, false);

    // Check getter observations independently. The snapshot may not
    // evaluate these before the fallback runs.
    let observed = 0;

    const getter = {
      ...normal,
      get additions() {
        observed++;

        return normal.additions;
      },
    };

    const expected = editor.edit(bytes, getter, read);
    const seen = observed;
    observed = 0;
    const start = attempts;
    assert.deepEqual(live.edit(bytes, getter, read), expected);
    assert.equal(observed, seen);
    assert.equal(attempts, start);

    const alias = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    alias[bytes.length - 1] ^= 1;
    const count = completed;
    assert.throws(() => live.edit(bytes, normal, read), /changed after/);
    assert.equal(completed, count);
    alias[bytes.length - 1] ^= 1;

    const changed = await live.read(bytes);
    const old = changed.model.entities[0].handle;
    changed.model.entities[0].handle = "BEEF";
    compare(live.edit, bytes, normal, changed, false);

    if (dwg) {
      assert.equal(await live.read(bytes), changed);
      compare(live.edit, bytes, normal, changed, false);
    }

    changed.model.entities[0].handle = old;
    changed.layers.find((l) => l.name === "0").locked = true;
    compare(live.edit, bytes, normal, changed, false);
    const clean = file(small);
    const fresh = await live.read(clean);

    if (dwg) {
      const held = file(small);
      const cached = await live.read(held);
      const record = live.records(held).get(handle);
      record[record.length - 1] ^= 1;
      compare(live.edit, held, normal, cached, false);
    }

    decline = true;
    const prior = [attempts, fallback, reads];
    const wanted = editor.edit(clean, normal, fresh);
    assert.deepEqual(live.edit(clean, normal, fresh), wanted);
    assert.deepEqual([attempts, fallback, reads], [prior[0] + 1, prior[1] + 1, prior[2]]);
    assert.deepEqual(await json["edit" + api + "JSON"](clean, JSON.stringify(normal)), wanted);
    assert.deepEqual([attempts, fallback, reads], [prior[0] + 2, prior[1] + 2, prior[2] + 1]);

    // Replacing the host editor after construction must still take effect.
    const custom = new Uint8Array([0]);
    original[key] = { ...live, edit: () => custom };
    assert.equal(await json["edit" + api + "JSON"](clean, JSON.stringify(normal)), custom);
  }
}
