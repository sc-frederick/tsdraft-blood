// Differential replay against the project writer on synthetic AC1032 files.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createDrawing, editDrawing, editDWG, readDWG, toDWG } from "../src/index.ts";
import { readContainer } from "../src/read/dwg/container.ts";
import { buildContainer } from "../src/write/dwg/container.ts";
import { history } from "./check-rewrite-dwg-history.mjs";
import site from "../examples/site-plan.ts";
import permit from "../examples/plan-set/set.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(resolve(tmpdir(), "tsdraft-edit-dwg-"));
const script = resolve(temp, "edit.json");
let count = 0;

function run(bytes, edit, file = "-") {
  writeFileSync(script, JSON.stringify(edit));

  return spawnSync(binary, ["edit-dwg", script, file], {
    input: file === "-" ? bytes : undefined,
    maxBuffer: 64 * 1024 * 1024,
  });
}

async function fixture(bytes, name = "rev-1") {
  const read = await readDWG(bytes, { geometry: true });
  const source = { name, file: "source.dwg", sha256: read.sha256 };
  const edit = (fn) => editDrawing(source, fn).build(read);

  const compare = (label, fn, file) => {
    const plan = edit(fn);
    const expected = editDWG(bytes, plan, read);
    const result = run(bytes, plan, file);
    assert.equal(result.status, 0, label + " " + (result.error?.message ?? result.stderr));
    assert.ok(
      result.stdout.equals(expected),
      label + " differs at byte " + result.stdout.findIndex((x, i) => expected[i] !== x),
    );
    count++;

    return result.stdout;
  };

  return { read, edit, compare };
}

function reject(bytes, plan, label) {
  const result = run(bytes, plan);
  assert.equal(result.signal, null, label);
  assert.ok(result.status === 1 || result.status === 2, label + " " + result.stderr);
  assert.equal(result.stdout.length, 0, label);
  assert.ok(result.stderr.length > 0, label);
  count++;
}

try {
  const path = resolve(import.meta.dirname, "../test/workshop.dwg");
  const input = readFileSync(path);
  const { read, edit, compare } = await fixture(input);
  const [poly, circle, text] = read.model.entities.map((e) => e.handle);
  compare("workshop unchanged", undefined, path);
  compare("workshop block with arc", (q) =>
    q.model((m) => {
      m.block("Marker", {}, () => m.arc([0, 0], 3, 15, 78));
      m.insert("Marker", [4, 5]);
    }),
  );
  compare("erase", (q) => q.erase(circle));
  compare("move", (q) => q.move([circle, text, poly], { by: [12, -7] }));
  compare("rotate and scale", (q) =>
    q.move([circle, text, poly], { scale: 1.5, about: [20, 7], rotate: 37, by: [1, 2] }),
  );
  compare("mirror", (q) =>
    q.move([poly, circle], {
      mirror: [
        [1, 2],
        [10, 11],
      ],
    }),
  );
  compare("copy", (q) => q.copy([circle], { by: [40, 40] }));
  compare("copy group", (q) =>
    q.copy([poly, circle, text], { by: [240, 0], rotate: 90, about: [0, 0] }),
  );
  compare("stretch", (q) =>
    q.stretch([poly], {
      window: [
        [-1, -1],
        [1, 200],
      ],
      by: [-7, 0],
    }),
  );
  compare("stretch circle", (q) =>
    q.stretch([circle], {
      window: [
        [12, 33],
        [80, 90],
      ],
      by: [12, 16],
    }),
  );
  compare("vertices", (q) =>
    q.vertices(poly, {
      points: [
        [0, 0],
        [21, 0],
        [21, 20],
        [10, 34],
        [0, 20],
      ],
      bulges: [0, 0, 0.2, 0, 0],
    }),
  );
  compare("change pen", (q) =>
    q.change(circle, {
      color: 3,
      layer: "LABEL",
      lineweight: 35,
      linetype: "Continuous",
      linetypeScale: 2,
    }),
  );
  compare("true color", (q) => q.change(poly, { trueColor: 0xabcdef }));
  compare("text", (q) => q.change(text, { text: "NEW ROOM Ω" }));
  compare("replace text", (q) =>
    q.change(text, { text: { replace: ["SHOP", "ROOM"] }, height: 9 }),
  );
  compare("layer", (q) =>
    q.layer("OUTLINE", { on: false, locked: true, color: 4, plot: false, lineweight: 25 }),
  );
  const noop = edit();
  reject(input, { ...noop, statements: [{ kind: "erase", handles: ["BAD"] }] }, "absent handle");
  reject(
    input,
    { ...noop, statements: [{ kind: "change", handle: circle, changes: { text: "x" } }] },
    "wrong kind",
  );

  // Sign the corrupted source itself so these cases reach the DWG checks.
  const corrupt = (bytes, label) => {
    const sha256 = createHash("sha256").update(bytes).digest("hex");

    reject(bytes, { ...noop, sha256 }, label);
  };

  corrupt(input.subarray(0, 256), "truncated input");
  const header = Uint8Array.from(input);

  header[0x90] ^= 1;
  corrupt(header, "header CRC");

  const partsOfFile = readContainer(input).sections.map((s) => ({
    id: s.id,
    name: s.name,
    pageSize: s.maxPageSize,
    compressed: s.compressed === 2,
    data: s.data,
  }));

  for (const [name, offset] of [
    ["AcDb:Handles", 2],
    ["AcDb:Header", 28],
    ["AcDb:Classes", 28],
    ["AcDb:AcDbObjects", 10],
  ]) {
    const section = partsOfFile.find((s) => s.name === name);

    section.data[offset] ^= 1;
    corrupt(buildContainer(partsOfFile), name);
    section.data[offset] ^= 1;
  }

  reject(
    input,
    {
      ...noop,
      statements: [{ kind: "change", handle: text, changes: { text: { replace: ["O", "Z"] } } }],
    },
    "ambiguous replacement",
  );
  reject(
    input,
    { ...noop, statements: [{ kind: "layer", name: "0", changes: { frozen: true } }] },
    "frozen current layer",
  );
  reject(
    input,
    { ...noop, statements: [{ kind: "change", handle: circle, changes: { layer: "MISSING" } }] },
    "absent layer",
  );
  compare("one erase with repeated handle", (q) => q.erase(text, text));
  compare("one move with repeated aliases", (q) =>
    q.move([circle, "0" + circle, circle.toLowerCase()], { by: [2, -3] }),
  );

  for (const [label, fn] of [
    ["repeated copy", (q) => q.copy([circle, circle], { by: [10, 0] })],
    [
      "overlapping change",
      (q) => {
        q.change(text, { text: "X" });
        q.move([text], { by: [1, 0] });
      },
    ],
    [
      "overlapping layer",
      (q) => {
        q.layer("OUTLINE", { on: false });
        q.layer("outline", { plot: false });
      },
    ],
    [
      "overlapping deletion",
      (q) => {
        q.erase(circle);
        q.erase(circle);
      },
    ],
  ]) {
    const plan = edit(fn);
    assert.throws(() => editDWG(input, plan, read));
    reject(input, plan, label);
  }

  reject(
    input,
    {
      ...noop,
      additions: {
        model: [{ kind: "line", layer: "0", from: [0, 0], to: [0, 0] }],
        layouts: {},
        definitions: {},
      },
    },
    "degenerate addition",
  );
  compare("combined statements", (q) => {
    q.erase(text);
    q.move([circle], { by: [6, 3] });
    q.change(poly, { layer: "OPENING", trueColor: 0x336688 });
  });
  const basic = createDrawing();

  basic.line([1, 2], [7, 8]);
  basic.arc([10, 5], 3, 15, 78);
  const curves = await fixture(toDWG(basic.build()));
  const handles = curves.read.model.entities.map((e) => e.handle);
  curves.compare("line and arc", (q) => q.move(handles, { rotate: 90, about: [4, 5], by: [2, 1] }));
  curves.compare("mirror line and arc", (q) =>
    q.move(handles, {
      mirror: [
        [-2, 3],
        [7, 3],
      ],
    }),
  );
  curves.compare("stretch line", (q) =>
    q.stretch([handles[0]], {
      window: [
        [0, 0],
        [2, 3],
      ],
      by: [2, 1],
    }),
  );
  const detail = createDrawing();

  detail.polyline(
    [
      [0, 0],
      [3, 4],
      [9, 7],
    ],
    false,
    { bulges: [0.5, -0.25] },
  );
  detail.point([5, 7], { rotation: 30 });
  detail.ellipse([4, 10], [20, 1], 0.6);
  const parts = await fixture(toDWG(detail.build()));
  const ids = parts.read.model.entities.map((e) => e.handle);
  parts.compare("curved stretch", (q) =>
    q.stretch([ids[0]], {
      window: [
        [2, 2],
        [5, 5],
      ],
      by: [6, 1],
    }),
  );
  parts.compare("reflect primitives", (q) =>
    q.move(ids, {
      mirror: [
        [1, 2],
        [8, 10],
      ],
    }),
  );
  parts.compare("scale primitives", (q) => q.move(ids, { scale: 1.25, about: [3, 5], rotate: 27 }));
  const drawing = createDrawing();

  drawing.hatch([
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ]);
  const patch = await fixture(toDWG(drawing.build()));
  patch.compare("hatch", (q) =>
    q.move([patch.read.model.entities[0].handle], {
      rotate: 27,
      about: [2, 3],
      scale: 2,
      by: [1, 4],
    }),
  );
  const empty = await fixture(toDWG(createDrawing().build()));
  const add = (q) => q.model((m) => m.layer("0", () => m.line([3, 1], [11, 8])));
  empty.compare("empty unchanged");
  empty.compare("add line", add);
  const markup = (q) => q.model((m) => m.layer("MARK", { color: 3 }, () => m.line([0, 2], [1, 4])));
  empty.compare("new markup layer", markup);
  empty.compare("add shapes", (q) =>
    q.model((m) =>
      m.layer("0", () => {
        m.line([1.24567, 2], [3.5, 10], { id: "edge" });
        m.circle([12, 14], 2.5);
        m.arc([28, 5], 4, 30, 210);
      }),
    ),
  );
  empty.compare("add point", (q) => q.model((m) => m.point([3, 2], { rotation: 20 })));
  empty.compare("add polyline", (q) =>
    q.model((m) =>
      m.polyline(
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        true,
      ),
    ),
  );
  empty.compare("add text", (q) =>
    q.model((m) => m.text([10, 20], "A-112", { height: 3, rotation: 30 })),
  );
  compare("copy plus addition", (q) => {
    q.copy([circle], { by: [10, 4] });
    add(q);
  });
  const plan = await fixture(toDWG(site));
  plan.compare("site unchanged");
  plan.compare("site line", add);
  plan.compare("site markup", markup);
  const line = plan.read.model.entities.find((e) => e.kind === "line").handle;
  plan.compare("site move", (q) => q.move([line], { by: [3, -2] }));
  plan.compare("site text and line", (q) =>
    q.model((m) =>
      m.layer("C-PROP", () => {
        m.line([1, 1], [3, 1]);
        m.text([3, 2], "LOT", { height: 2 });
      }),
    ),
  );
  plan.compare("site copy", (q) => q.copy([line], { by: [3, -2] }));
  plan.compare("site erase", (q) => q.erase(line));
  plan.compare("paper and model", (q) => {
    add(q);
    q.layout("C-101", (sheet) => sheet.layer("0", () => sheet.line([1, 2], [4, 5])));
  });
  const vp = plan.read.layouts[0].viewports[0].handle;
  plan.compare("translate viewport", (q) => q.move([vp], { by: [1.25, -2.5] }));
  reject(
    toDWG(site),
    plan.edit((q) => q.move([vp], { scale: 2, about: [1, 2] })),
    "scale viewport",
  );
  plan.compare("viewport changes", (q) =>
    q.viewport(vp, { center: [32, 12], twist: 15, ratio: 0.05, on: false, freeze: ["C-PROP"] }),
  );
  const set = await fixture(toDWG(permit));
  set.compare("permit unchanged");
  set.compare("permit paper", (q) =>
    q.layout("C-101", (sheet) => sheet.layer("0", () => sheet.line([1, 2], [4, 5]))),
  );
  set.compare("xref path", (q) => q.xref(set.read.xrefs[0].name, { path: "sheets/title.dwg" }));
  const host = createDrawing({ units: "ft" });
  host.xref("BASE", "base.dwg", { attach: true });
  host.xref("SURVEY", "survey.dwg");
  host.insert("BASE", [0, 0]);
  host.insert("SURVEY", [1, 1]);
  const original = toDWG(host.build());
  const links = await fixture(original, "repath");

  const same = links.compare("same xref path preserves the source bytes", (q) =>
    q.xref("BASE", { path: "base.dwg" }),
  );

  assert.ok(same.equals(original));
  links.compare("literal xref paths with incomplete multibyte escapes", (q) =>
    q.xref("BASE", { path: "sub\\U+0041\\M+base.dwg" }),
  );
  reject(
    original,
    links.edit((q) => q.xref("BASE", { path: "sub\\M+10041base.dwg" })),
    "complete multibyte escape in xref path",
  );
  links.compare("same and changed xref paths", (q) => {
    q.xref("BASE", { path: "base.dwg" });
    q.xref("SURVEY", { path: "model/survey.dwg" });
  });
  const projected = await history(binary, fixture, reject, site);
  count += projected;
  console.log(`DWG rewrite: ${count} checks passed`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
