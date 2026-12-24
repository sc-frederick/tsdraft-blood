// Check every picture, including blank layouts. A fallback to separate
// toSVG calls would pass an output-only comparison.
import assert from "node:assert/strict";
import { createDrawing, toSVG } from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import shower from "../examples/shower/shower.ts";
import site from "../examples/site-plan.ts";
import { liveOutput } from "./live-output.mjs";

export function checkDrawingPictures(call) {
  let successful = 0;
  let sizes = 0;
  let total = 0;
  let force = false;

  const output = liveOutput(
    (name, bytes, capacity, optional) => {
      assert.equal(name, "tsdraft_output");
      const reply = call(name, bytes, capacity, optional);

      if (force) {
        const tiny = call(name, bytes, 4, optional);
        assert.equal(tiny?.length, 4);
        const needed = new DataView(tiny.buffer, tiny.byteOffset, tiny.length).getUint32(0, true);
        assert.equal(needed, reply?.length);
        force = false;
      }

      if (reply?.length === 4) sizes++;

      if (reply?.length > 4) successful++;

      return reply;
    },
    () => {},
  );

  function match(label, drawing, options = {}, short = false) {
    const before = successful;
    const beforeSizes = sizes;
    force = short;
    const answer = output("pictures", drawing, options);
    assert.equal(successful, before + 1, label);
    assert.equal(sizes, beforeSizes, label + " needed a second render");

    assert.equal(force, false);
    assert.ok(answer.model === toSVG(drawing, options), label + " model");
    assert.equal(answer.layouts.length, drawing.layouts?.length ?? 0, label);
    total++;

    for (const [i, picture] of answer.layouts.entries()) {
      const layout = drawing.layouts[i].name;
      assert.equal(picture.name, layout, label);
      assert.ok(picture.svg === toSVG(drawing, { ...options, layout }), label + " " + layout);
      total++;
    }
  }

  const d = createDrawing();
  d.line([0, 0], [40, 10]);
  d.layout("Číslo 3", { paper: "ANSI A" }, () => {});
  d.layout("使う", { paper: "ANSI A" }, () => d.line([1, 2], [4, 5]));
  const sample = d.build();
  match("utf8", sample, { margin: 0 }, true);
  match("model only", createDrawing().line([0, 0], [12, 5]).build());
  match("site", site, { margin: 0 });
  match("kitchen", kitchen, { drawNoPlot: true, margin: 0 });
  match("shower", shower, { plotTransparency: true });
  match("permit", permit, { margin: 0, xrefs });
  match("permit without sheets", { ...permit, layouts: [] }, { margin: 0, xrefs });
  assert.equal(output("pictures", sample, { view: [1, 1, 4, 4] }), undefined);
  assert.equal(output("pictures", sample, { layout: "使う" }), undefined);
  assert.equal(output("pictures", { ...sample, entities: [null] }), undefined);
  let reads = 0;

  const exotic = {
    ...sample,
    get units() {
      reads++;

      return "in";
    },
  };

  assert.equal(output("pictures", exotic), undefined);
  assert.equal(reads, 0);
  console.log(
    "Matched",
    total,
    "SVG pictures in",
    successful,
    "drawing sets,",
    sizes,
    "size retries",
  );
}

if (import.meta.main) {
  const { nativeEngine } = await import("./native.mjs");
  nativeEngine(checkDrawingPictures);
}
