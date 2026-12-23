import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDrawing, toDXF, toSVG } from "../src/index.ts";

export function checkDrawingRead(binary) {
  function preview(input, path = "-") {
    const result = spawnSync(binary, ["preview", path], { input, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);

    return result.stdout;
  }

  const empty = createDrawing({ dxf: "R12" }).build();
  assert.equal(preview(toDXF(empty)), toSVG(empty));

  // Keep coordinates at DXF precision and omit IDs, which R12 does not store.
  const draft = createDrawing({ dxf: "R12", units: "ft" });
  draft.line([-2.5, 0.000001], [7, 8]);
  draft.layer("G-1", { color: 255 }, () => {
    draft.rect([-2, 0], 7, 8);
    draft.polyline([
      [1, 2],
      [3, 4],
    ]);
    draft.arc([0, 0], 2.54, 350, 0.25);
    draft.text([3, 2], " Ø café ^2 微 \\U+0048 \\m+12345 ", { rotation: 90 });
  });
  draft.layer("C", { color: 3 }, () => {
    draft.circle([3, 4], 1.125);
    draft.text([0, 0], '%%C <a> & "b"');
  });

  const drawing = draft.build();
  const dxf = toDXF(drawing);
  const svg = toSVG(drawing);
  assert.equal(preview(dxf), svg);
  assert.equal(preview(dxf.replaceAll("\r\n", "\n")), svg);

  const dir = mkdtempSync(join(tmpdir(), "tsdraft-read-"));

  try {
    const path = join(dir, "model.dxf");
    writeFileSync(path, dxf);
    assert.equal(preview("", path), svg);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  for (const [input, error] of [
    ["", /incomplete/i],
    [dxf.replace("AC1009", "AC1032"), /AC1009/],
    [dxf.replace("2\r\nG-1", "2\r\nc"), /duplicate layer/],
    [dxf.replace("62\r\n255", "62\r\n256"), /color/],
    [dxf.replace("LINE\r\n8", "SPLINE\r\n8"), /SPLINE/],
    [dxf.replace("8\r\n0", "8\r\nBAD"), /undefined layer/],
    [dxf.replace("8\r\nG-1", "8\r\nBAD"), /group 8/],
    [dxf.replace("40\r\n1.125", "40\r\n0"), /positive/],
    [dxf.replace("50\r\n350", "50\r\n0.25"), /coincide/],
    [dxf.replace("70\r\n1\r\n0\r\nVERTEX", "70\r\n8\r\n0\r\nVERTEX"), /flags/],
    [dxf.replace("10\r\n-2.5", "10\r\nNaN"), /number/],
    [dxf.replace("31\r\n0", "31\r\n1"), /group 31/],
    [dxf.replace("SEQEND", "ENDSEC"), /SEQEND/],
    [dxf.replace("\\U+00D8", "\\U+D800"), /Unicode|surrogate/],
    [dxf.slice(0, -1), /incomplete/],
    [dxf + "0\r\nEOF\r\n", /trailing/],
  ]) {
    assert.notEqual(input, dxf);
    const result = spawnSync(binary, ["preview", "-"], { input, encoding: "utf8" });
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, error);
  }
}
