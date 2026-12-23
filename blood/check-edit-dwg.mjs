import assert from "node:assert/strict";
import { dwgEditor, editDrawing, editDWG, toDWG } from "../src/index.ts";
import site from "../examples/site-plan.ts";

export async function checkEditDWG(engine) {
  const bytes = toDWG(site);
  const before = bytes.slice();
  const read = await engine.dwgEditor.read(bytes);
  const source = { name: "rev-1", file: "site.dwg", sha256: read.sha256 };
  const layer = site.layers[0].name;
  const lines = (r) => r.model.census.layers[layer]?.kinds.LINE ?? 0;

  assert.deepEqual(read, await dwgEditor.read(bytes));
  assert.deepEqual(engine.dwgEditor.structure(bytes), dwgEditor.structure(bytes));
  const unchanged = editDrawing(source).build(read);

  const addition = editDrawing(source, (edit) =>
    edit.model((model) => model.layer(layer, () => model.line([3, 1], [11, 8]))),
  ).build(read);

  for (const edit of [unchanged, addition]) {
    const expected = editDWG(bytes, edit, read);
    const copy = engine.editDWG(bytes, edit, read);
    assert.deepEqual(copy, expected);
    assert.deepEqual(engine.dwgEditor.edit(bytes, edit, read), expected);
    assert.deepEqual(bytes, before);
    const again = await engine.readDWG(copy);
    assert.equal(lines(again), lines(read) + Number(edit === addition));
  }

  const wrong = { ...addition, sha256: "0".repeat(64) };
  assert.throws(() => engine.editDWG(bytes, wrong, read), /changed after/);
  assert.throws(() => engine.dwgEditor.edit(bytes, wrong, read), /changed after/);
}
