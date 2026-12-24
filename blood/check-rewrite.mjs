import assert from "node:assert/strict";
import {
  checkEdit,
  createDrawing,
  dxfEditor,
  dwgEditor,
  editDrawing,
  EditError,
  toDXF,
  toDWG,
} from "../src/index.ts";
import { createAdapters } from "./engine.mjs";

export async function checkRewrite(call) {
  let checked = 0;
  const written = { dwg: 0, dxf: 0 };

  const engine = createAdapters((symbol, ...args) => {
    const data = call(symbol, ...args);

    if (data && data.length !== 4) {
      if (symbol === "tsdraft_check_edit") checked++;

      if (symbol === "tsdraft_rewrite_dxf") written.dxf++;

      if (symbol === "tsdraft_rewrite_dwg") written.dwg++;
    }

    return data;
  });

  const model = createDrawing().line([0, 0], [3, 5]).build();
  const json = JSON.stringify({ format: 0, file: "empty", statements: [{}] });
  assert.deepEqual(engine.checkEditJSON(json), checkEdit(JSON.parse(json)));
  assert.equal(checked, 1);
  assert.throws(() => engine.checkEditJSON(null), TypeError);
  assert.throws(() => engine.checkEditJSON("["), SyntaxError);

  for (const [format, editor, input, apply] of [
    ["dwg", dwgEditor, toDWG(model), engine.editDWGJSON],
    ["dxf", dxfEditor, new TextEncoder().encode(toDXF(model)), engine.editDXFJSON],
  ]) {
    const original = Buffer.from(input);
    const bytes = Buffer.concat([Buffer.alloc(5), original]).subarray(5);
    const read = await editor.read(bytes);
    const source = { file: "site." + format, name: "rev-1", sha256: read.sha256 };
    const fresh = editDrawing(source).build(read);

    const added = editDrawing(source, (edit) =>
      edit.model((site) => site.layer("0", () => site.line([7, 2], [14, 3]))),
    ).build(read);

    for (const plan of [fresh, added]) {
      const text = JSON.stringify(plan);
      const before = checked;
      assert.deepEqual(engine.checkEditJSON(text), []);
      assert.equal(checked, before + 1);
      const count = written[format];
      const out = await apply(bytes, text);
      assert.equal(written[format], count + 1, "expected Blood " + format + " writer");
      assert.deepEqual(Buffer.from(out), Buffer.from(editor.edit(bytes, plan, read)));
      assert.deepEqual(bytes, original);
    }

    await assert.rejects(
      apply(bytes, JSON.stringify({ ...fresh, sha256: "0".repeat(64) })),
      /changed after/,
    );
    await assert.rejects(apply(bytes, "{}"), EditError);
    await assert.rejects(apply(bytes, fresh), TypeError);
    await assert.rejects(apply("bad", json), TypeError);
    assert.equal(written[format], 2);
  }
}
