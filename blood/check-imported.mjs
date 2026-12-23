import assert from "node:assert/strict";
import {
  createDrawing,
  inspectReadDimensions,
  inspectReadText,
  readPicture,
  readDXF,
  readDWG,
  toDXF,
  toDWG,
  toSVG,
} from "../src/index.ts";
import { leaderTargets } from "../src/picture-marks.ts";
import { createEngine } from "./engine.mjs";

export async function checkImported(call) {
  let pictures = 0;

  const engine = createEngine((name, ...args) => {
    const result = call(name, ...args);

    if (name === "tsdraft_output" && result && result.length !== 4) pictures++;

    return result;
  });

  function check(label, run, expected) {
    const before = pictures;
    const result = run();
    assert.equal(pictures, before + 1, label + " must run in Blood");
    assert.deepEqual(result, expected, label);
  }

  const marked = createDrawing({ units: "in" });
  marked.line([0, 0], [1, 1]);
  marked.leaderStyle({ name: "NOTES", textHeight: 1.25, arrowSize: 1, landing: 2, gap: 0.5 });
  marked.leader("BREAKER", { style: "NOTES", at: [12, 10], to: [0, 0] });
  const preview = await readDXF(toDXF(marked.build()), { geometry: true });
  const leader = preview.model.entities.find((e) => e.kind === "multileader");
  leaderTargets.set(leader, "FEDCBA");

  const tips = {
    scale: { units: "in", ratio: 12 },
    checkLeaderTips: true,
    handles: new Set([leader.handle]),
  };

  const warnings = inspectReadText(preview, tips);
  assert.ok(
    warnings.some((w) => w.rule === "leader-tip-off-target" && w.message.includes("FEDCBA")),
  );
  check("preview target", () => engine.inspectReadText(preview, tips), warnings);

  const drawing = createDrawing({ units: "in" });
  drawing.line([0, 0], [4, 3]);
  drawing.text([1, 1], "SHOP", { height: 0.2 });
  drawing.text([1, 1], "PLAN", { height: 0.2 });
  drawing.layout("P-1", { paper: "ANSI A" }, () => drawing.circle([3, 3], 0.5));
  const sheet = drawing.build();

  for (const file of [
    await readDXF(toDXF(sheet), { geometry: true }),
    await readDWG(toDWG(sheet), { geometry: true }),
  ]) {
    const json = JSON.stringify(file);
    const copy = JSON.parse(json);

    for (const options of [
      { ink: [36, 27, 22], margin: 1 },
      { layout: "P-1", file: "plan.dwg" },
    ]) {
      const picture = readPicture(copy, options);
      check("read SVG snapshot", () => engine.svgReadJSON(json, options), picture.svg);
      check("read picture snapshot", () => engine.readPictureJSON(json, options), picture);
      check("toSVG read", () => engine.toSVG(file, options), toSVG(file, options));
      check("live picture", () => engine.readPicture(file, options), readPicture(file, options));
    }

    const handles = new Set([file.model.entities[1].handle]);

    for (const options of [
      {},
      { handles },
      { handles, added: handles, scale: { ratio: 12, units: "in" } },
    ]) {
      const text = inspectReadText(copy, options);
      const dimensions = inspectReadDimensions(copy, options);
      check("text on a read", () => engine.inspectReadTextJSON(json, options), text);
      check(
        "dimensions on a read",
        () => engine.inspectReadDimensionsJSON(json, options),
        dimensions,
      );
      check(
        "live text",
        () => engine.inspectReadText(file, options),
        inspectReadText(file, options),
      );
      check(
        "live dimensions",
        () => engine.inspectReadDimensions(file, options),
        inspectReadDimensions(file, options),
      );
    }

    assert.throws(() => engine.svgReadJSON("{}"), RangeError);
    assert.throws(() => engine.readPictureJSON("{"), SyntaxError);
    assert.throws(() => engine.readPicture({ ...file, unexpected: undefined }), RangeError);
    assert.deepEqual(engine.inspectReadText(file, { handles: new Set() }), []);
  }

  const host = createDrawing({ units: "in" });
  host.xref("BASE", "base.dwg", { attach: true });
  host.insert("BASE", [10, 10]);
  const source = await readDXF(toDXF(host.build()), { geometry: true });
  const base = await readDWG(toDWG(sheet), { geometry: true });
  const xrefs = { BASE: base };
  const options = { xrefs: JSON.stringify(xrefs), assets: JSON.stringify({ pageSizes: {} }) };
  const json = JSON.stringify(source);
  check(
    "nested read sections",
    () => engine.readPictureJSON(json, options),
    readPicture(source, { xrefs }),
  );
  const fallback = createEngine(() => undefined);
  assert.deepEqual(fallback.readPictureJSON(json, options), readPicture(source, { xrefs }));
}
