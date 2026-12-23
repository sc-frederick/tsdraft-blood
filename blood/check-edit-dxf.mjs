import assert from "node:assert/strict";
import kitchen from "../examples/outdoor-kitchen.ts";
import site from "../examples/site-plan.ts";
import { createDrawing, dxfEditor, editDrawing, editDXF, EditError, toDXF } from "../src/index.ts";
import { editDXF as adapt } from "./edit-dxf.mjs";

const encoder = new TextEncoder();

function plan(read, draw) {
  return editDrawing({ file: "plan.dxf", name: "revision", sha256: read.sha256 }, draw).build(read);
}

export async function checkEditDXF(engine) {
  assert.notEqual(engine.editDXF, editDXF);

  function compare(bytes, read, edit) {
    const source = bytes.slice();
    const expected = editDXF(bytes, edit, read);
    const written = engine.editDXF(bytes, edit, read);
    assert.deepEqual(written, expected);
    assert.deepEqual(engine.dxfEditor.edit(bytes, edit, read), expected);
    assert.deepEqual(bytes, source);
    assert.notEqual(written, bytes);

    return written;
  }

  function refuse(bytes, read, edit) {
    let reason;
    assert.throws(
      () => editDXF(bytes, edit, read),
      (error) => {
        reason = error;

        return error instanceof EditError;
      },
    );
    assert.throws(
      () => engine.editDXF(bytes, edit, read),
      (error) =>
        error instanceof EditError &&
        error.message === reason.message &&
        error.statement === reason.statement,
    );

    return reason;
  }

  const d = createDrawing({ units: "in" });
  d.line([0, 0], [5, 7]);
  d.circle([10, 6], 3);
  d.text([4, 2], "Café");
  d.layer("A-OFF", { color: 3, off: true });
  const text = toDXF(d.build());

  // Mixed line ends, a non-UTF-8 comment and bytes beyond EOF must survive.
  const raw = encoder.encode(
    "pad999\n?\n" + text.replaceAll("\r\n", "\n").replace("0\nEOF", "0\r\nEOF") + "tail",
  );

  const bytes = raw.subarray(3);
  bytes[4] = 255;
  const read = await dxfEditor.read(bytes);
  assert.deepEqual(await engine.dxfEditor.read(bytes), read);

  const only = {
    areas: [
      [
        [0, 0],
        [5, 7],
      ],
    ],
  };

  assert.deepEqual(
    await engine.dxfEditor.read(bytes, only, [], true),
    await dxfEditor.read(bytes, only, [], true),
  );
  const [line, circle, label] = read.model.entities;
  compare(bytes, read, plan(read));

  const move = plan(read, (e) => {
    e.move([line.handle], { by: [2, 3] });
    e.erase(circle.handle);
  });

  const moved = compare(bytes, read, move);
  assert.equal(moved[4], 255);
  assert.deepEqual(moved.slice(-4), encoder.encode("tail"));

  const mixed = plan(read, (e) => {
    e.copy([label.handle], { by: [2, 3] });
    e.erase(circle.handle);
    e.model((m) => m.text([4, 5], "新しい Ø"));
  });

  const changed = compare(bytes, read, mixed);
  const after = await dxfEditor.read(changed);
  compare(
    changed,
    after,
    plan(after, (e) => e.model((m) => m.line([2, 0], [5, 7]))),
  );
  refuse(bytes, read, { ...move, sha256: "0".repeat(64) });
  refuse(
    bytes,
    read,
    plan(read, (e) => e.erase("FFFFFFFF")),
  );

  // Exercise an optional call declining the plan, as for an oversized file.
  let calls = 0;

  const fallback = adapt(bytes, mixed, read, (symbol, _input, _capacity, optional) => {
    assert.equal(symbol, "tsdraft_edit_dxf");
    assert.equal(optional, true);
    calls++;
  });

  assert.equal(calls, 1);
  assert.deepEqual(fallback, changed);

  // Editing an xref's layer also patches the header. Its new $VISRETAIN
  // shifts the seed. Padding after the name defeats the second lookup.
  const host = text
    .replace("9\r\n$HANDSEED", () => "9\r\n$VISRETAIN\r\n70\r\n000\r\n9\r\n$HANDSEED")
    .replace(
      /(2\r\n)A-OFF(\r\n[^]*?390\r\n[0-9A-F]+\r\n)/,
      "$1BASE|OFF$21001\r\nAcXRefLayerPropertyOverride\r\n1071\r\n0\r\n",
    );

  for (const padding of ["", " "]) {
    const input = encoder.encode(
      host.replace("$HANDSEED\r\n", () => "$HANDSEED" + padding + "\r\n"),
    );

    const original = await dxfEditor.read(input);

    const edit = plan(original, (e) => {
      e.layer("BASE|OFF", { color: 4 });
      e.model((m) => m.line([0, 0], [1, 1]));
    });

    if (padding) {
      assert.match(refuse(input, original, edit).message, /changed header holds no \$HANDSEED/);
    } else compare(input, original, edit);
  }

  for (const drawing of [site, kitchen]) {
    const file = encoder.encode(toDXF(drawing));
    const original = await dxfEditor.read(file);
    const handles = original.model.entities.filter((e) => e.kind === "line").map((e) => e.handle);
    assert.ok(handles.length > 0);
    compare(
      file,
      original,
      plan(original, (e) => e.copy(handles, { by: [100, -20] })),
    );
  }
}
