// Live previews skip inapplicable operations, while a writer still refuses
// the same plan. Fail here if a successful comparison used the JS fallback.
import assert from "node:assert/strict";
import { checkDrawingRead, checkEdit, editedRead, editPreview } from "../src/index.ts";
import { previewAPI } from "./preview.mjs";

export function checkPreviewLive(call, read, previous, plan) {
  const fallback = () => assert.fail("The native preview declined a supported edit");
  const api = previewAPI(call, { checkDrawingRead, editedRead: fallback, editPreview: fallback });

  function compare(input, statements, extra = {}) {
    const edit = {
      format: 0,
      name: plan.name,
      file: plan.file,
      sha256: input.sha256,
      statements,
      ...extra,
    };

    assert.deepEqual(checkEdit(edit), []);
    const expected = editPreview(input, edit);
    const actual = api.editPreview(input, edit);
    assert.deepEqual(actual, expected);
    const edited = api.editedRead(input, edit);
    assert.deepEqual(edited, editedRead(input, edit));
    assert.equal(edited === input, expected.edited === input);
    assert.equal(actual.edited === input, expected.edited === input);

    if (expected.edited === input) {
      assert.equal(actual.drawn, input);
    }

    const saved = JSON.stringify(input);
    assert.deepEqual(
      api.editPreviewJSON(saved, JSON.stringify(edit)),
      editPreview(JSON.parse(saved), JSON.parse(JSON.stringify(edit))),
    );

    return actual;
  }

  const [first, second, third] = read.model.entities;
  const move = { kind: "move", handles: [first.handle], transform: { by: [1, 2] } };
  const missing = { kind: "change", handle: second.handle, changes: { layer: "missing" } };
  const frozen = { kind: "layer", name: "0", changes: { frozen: true } };
  const conflict = { kind: "erase", handles: [first.handle] };
  const badPath = { kind: "xref", name: "BASE", changes: { path: "bad.dxf" } };

  const host = {
    ...read,
    xrefs: [{ overlay: false, name: "BASE", path: "before.dwg", handle: "AB11" }],
  };

  compare(host, [badPath]);
  compare(host, [badPath, move]);
  compare(read, [missing, frozen]);
  compare(read, [move, conflict]);
  const mixed = compare(read, [move, missing]);
  assert.equal(mixed.edited.model.entities[1], second);
  assert.equal(mixed.drawn.model.entities[0], mixed.edited.model.entities[0]);

  const copy = (handles) => ({ kind: "copy", handles, transform: { by: [10, 0] } });
  compare(read, [copy([first.handle, first.handle, third.handle])]);
  compare(read, [copy(["FFFFFFF", second.handle])]);
  const header = { ...read.header };
  delete header.handseed;
  compare({ ...read, header }, [copy([first.handle]), missing]);
  compare({ ...read, header }, [move], { additions: plan.additions });
  const prior = previous.model.entities.find((e) => e.mark?.id === "wall");
  compare(previous, [copy([prior.handle])], { additions: plan.additions });

  // The snapshot boundary must neither observe an accessor nor repair
  // an invalid UTF-16 name before the reference reader sees it.
  const guarded = previewAPI(() => assert.fail("unsafe native edit"), {
    checkDrawingRead,
    editedRead: (source, edit) => {
      assert.equal(edit, unsafe);

      return source;
    },
  });

  const unsafe = { ...plan, statements: [{ ...badPath, changes: { path: "site\ud800.dwg" } }] };
  assert.equal(guarded.editedRead(host, unsafe), host);
  Object.defineProperty(unsafe, "statements", {
    get: () => assert.fail("preview observed the edit accessor"),
  });
  assert.equal(guarded.editedRead(host, unsafe), host);

  return compare;
}
