// Test the actual synchronous FileEditor contract. A fallback that writes
// the same bytes must not count as a successful standalone rewrite.
import assert from "node:assert/strict";
import * as reference from "../src/index.ts";
import site from "../examples/site-plan.ts";
import { readOperations } from "./read-operations.mjs";
import { checkImportedEdits, checkLiveDXF } from "./check-live-rewrite-dxf.mjs";
import { checkRewritePolicy } from "./check-live-rewrite-policy.mjs";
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

function mixedDrawing() {
  const s = reference.createDrawing();
  s.layer("Notes", { color: 3 });
  s.line([1, 2], [5, 9]);
  s.circle([5, 6], 3);
  s.arc([14, 4], 3, 15, 60);
  s.polyline([
    [0, 1],
    [2, 3],
    [4, 1],
  ]);
  s.point([2, 3], { rotation: 34 });
  s.ellipse([5, 2], [5, 4], 0.8);
  s.text([2, 4], "RM 20", { height: 0.25 });
  s.paragraph("Room 40", { at: [2, 1], height: 1, width: 14 });
  s.block("Tag", {}, () => {
    s.circle([0, 0], 2);
    s.attribute("NO", [0, 0], { value: "A", height: 0.5 });
  });
  s.block("Pin", {}, () => s.line([0, 0], [3, 4]));
  s.insert("Tag", [5, 6], { attributes: { NO: "A1" } });
  s.insert("Pin", [2, 3]);
  s.layout("S", { paper: "ARCH B" }, (sheet) => {
    s.line([5, 6], [7, 8]);
    sheet.viewport([1, 1], 7, 10, { center: [5, 2.5], ratio: 12 });
  });

  return s.build();
}

const annotations = {
  paragraph: (m) =>
    m.paragraph("CHECK PIPE Ø", { at: [5, 2], height: 0.25, width: 2, id: "notes" }),
  existingBlock: (m) => m.insert("Tag", [1, 2], { attributes: { NO: "7" } }),
  defaults: (m) => m.insert("Tag", [1, 2]),
  block: (m) => {
    m.block("LABEL", {}, () => m.attribute("ID", [0, 0], { value: "A", height: 0.25 }));
    m.insert("LABEL", [7, 5], { attributes: { ID: "7" } });
  },
  style: (m) => {
    m.textStyle({ name: "SANS", font: "Arial" });
    m.text([0, 0], "Example", { style: "SANS", height: 1 });
  },
  dimension: (m) => {
    m.dimensionStyle({
      name: "DIMS",
      textHeight: 0.1,
      arrowSize: 0.1,
      extensionOffset: 0.1,
      extensionBeyond: 0.1,
      textGap: 0.05,
      precision: 2,
    });
    m.linearDimension([0, 0], [10, 0], [0, 3], { style: "DIMS" });
  },
  table: (m) => {
    m.tableStyle({ name: "SCHED", textHeight: 0.1 });
    m.table({ style: "SCHED", at: [40, 40], columns: [2], rows: [["A"]] });
  },
  leader: (m) => {
    m.leaderStyle({ name: "NOTES", textHeight: 0.1, arrowSize: 0.1, landing: 0.2, gap: 0.05 });
    m.leader("M", { style: "NOTES", at: [10, 10], to: [5, 5] });
  },
};

async function referencesAndCurves({ live, file, make, compare, dwg, transform }) {
  const d = reference.createDrawing({ units: "in" });

  const outline = [
    [2, 1],
    [11, 1],
    [11, 9],
    [2, 9],
  ];

  const points = [
    [0, 0],
    [2, 4],
    [4, 3],
    [5, 6],
  ];

  d.hatch(outline);
  d.spline(points);
  d.xref("BASE", "base.dwg", { attach: true });
  d.xref("SURVEY", "survey.dwg");
  d.insert("BASE", [1, 2]);
  d.insert("SURVEY", [4, 7]);

  const bytes = file(d.build());
  const read = await live.read(bytes);
  const [fill, spline] = read.model.entities.map((e) => e.handle);

  const check = (label, fn, direct = true) =>
    compare(live.edit, bytes, make(fn, read), read, direct, label);

  for (const target of [fill, spline]) {
    check("move " + target, (q) => q.move([target], transform));
    check("copy " + target, (q) => q.copy([target], transform));
    check("erase " + target, (q) => q.erase(target));
    check("pen " + target, (q) => q.change(target, { color: 3 }));
  }

  check("new hatch", (q) => q.model((m) => m.hatch(outline)));
  check("new spline", (q) => q.model((m) => m.spline(points)));
  check("media", (q) =>
    q.model((m) => {
      m.image("maps/aerial.png", [0, 0], { pixels: [40, 30], width: 4, id: "aerial" });
      m.underlay("details.pdf", [4, 5], { pageSize: [12, 7], id: "detail" });
    }),
  );

  check("signed zero and coordinates near the rounding boundary", (q) =>
    q.model((m) => m.line([-0, -0.00000049], [4, -0.00000051])),
  );
  // Converting the first clip point to pixels and back leaves tiny
  // negative coordinates. The saved mark must hash them as JSON zeros.
  check("rotated image clip at the origin", (q) =>
    q.model((m) =>
      m.image("maps/plan.png", [3, 1], {
        pixels: [90, 60],
        width: 2,
        rotation: 21,
        clip: [
          [-0, 0],
          [10, 25],
          [30, 5],
        ],
      }),
    ),
  );

  check("repath", (q) => q.xref("base", { path: "../café/測量.dwg" }));
  check("two paths", (q) => {
    q.xref("BASE", { path: "base.dwg" });
    q.xref("SURVEY", { path: "new/survey.dwg" });
  });
  const same = check("same path", (q) => q.xref("BASE", { path: "base.dwg" }), false);

  if (!dwg) assert.equal(same.buffer, bytes.buffer);
  check("missing xref", (q) => q.xref("NONE", { path: "new.dwg" }), false);
  check("wrong extension", (q) => q.xref("BASE", { path: "new.dxf" }), false);
  check(
    "mixed plan",
    (q) => {
      q.xref("BASE", { path: "new.dwg" });
      q.erase(fill);
    },
    false,
  );
  const path = read.xrefs[0].path;
  read.xrefs[0].path = "tampered.dwg";
  check("changed read", (q) => q.xref("BASE", { path: "new.dwg" }), false);
  read.xrefs[0].path = path;
}

export async function checkLiveRewrite(call) {
  const small = reference.createDrawing().line([1, 2], [4, 5]).build();

  await checkImportedEdits(call, small, outcome);

  for (const format of ["dxf", "dwg"]) {
    const dwg = format === "dwg";
    const editor = reference[format + "Editor"];
    const api = dwg ? "DWG" : "DXF";

    let attempts = 0,
      completed = 0,
      reads = 0,
      fallback = 0;

    let decline = false;
    let declineSupport = false;
    let deferLint = false;
    const policy = [];

    function invoke(symbol, ...args) {
      if (symbol === "tsdraft_rewrite_supported") {
        if (declineSupport) return;

        if (deferLint) args[0][5] = 1;
        const result = call(symbol, ...args);
        assert.equal(result?.length, 2);
        policy.push(result[0]);

        return result;
      }

      if (dwg || symbol !== "tsdraft_rewrite_dxf_read")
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
      lintEdit: readOperations(call, reference).lintEdit,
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

    function compare(method, bytes, plan, read, fast = true, label = plan?.name) {
      const before = Buffer.from(bytes);
      const expected = outcome(() => editor.edit(bytes, plan, read));
      const counts = [attempts, completed, reads, fallback];
      const written = outcome(() => method(bytes, plan, read));
      const context = format + " " + label;

      if (fast) {
        assert.ok(expected instanceof Uint8Array, context + " reference: " + expected.message);
        assert.ok(
          written instanceof Uint8Array && Buffer.from(written).equals(expected),
          context + " output",
        );
        assert.equal(Object.getPrototypeOf(written), Object.getPrototypeOf(expected));
      } else assert.deepEqual(written, expected);
      assert.deepEqual(Buffer.from(bytes), before);
      assert.equal(reads, counts[2], "edit must not call the reader");
      assert.equal(completed, counts[1] + Number(fast), context + " completed rewrites");

      if (fast) assert.equal(fallback, counts[3], context + " host calls");
      else assert.equal(attempts, counts[0], "ineligible requests should not reach Blood");

      return written;
    }

    if (!dwg) await checkLiveDXF(engine, live, compare);
    const drawing = file(site);
    // Mirror the CLI, including field text, with the normal builder callback.
    const full = reference.withTextFonts(await live.read(drawing, undefined, undefined, true), []);
    let callbacks = 0;

    if (!dwg) {
      const select = (kind) => full.model.entities.find((e) => e.kind === kind).handle;
      const handles = ["line", "dimension", "multileader"].map(select);

      const copy = reference
        .editDrawing(source(full, format), (q) => q.copy(handles, { by: [2400, 0] }))
        .build(full);

      compare(
        live.edit,
        drawing,
        copy,
        full,
        true,
        "copy a dimension and its picture with a leader and line",
      );
    }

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
    compare(live.edit, out, addition(after, format, line), after);
    compare(live.edit, out, reference.editDrawing(source(after, format)).build(after), after, true);

    if (!dwg) {
      const input = new Uint8Array(drawing);
      const digest = { sha256: full.sha256 };
      const empty = reference.editDrawing(source(full, format)).build(full);
      const copy = compare(write, input, empty, digest);
      assert.notEqual(copy.buffer, input.buffer);
      compare(
        write,
        input,
        { ...empty, workbooks: [{ file: "site.dxf", handle: "1", status: "unchanged" }] },
        full,
      );
      compare(write, input, empty, { sha256: "0".repeat(64) }, false);
      const alias = compare(write, drawing, empty, full, false);
      assert.equal(alias.buffer, drawing.buffer);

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

    const checked = policy.length;
    compare(live.edit, bytes, broken, read, false);
    assert.equal(policy.length, checked + 1);
    assert.equal(policy.at(-1), 3, "combined lint must refuse the missing layer");
    deferLint = true;
    compare(live.edit, bytes, broken, read, false);
    assert.equal(policy.at(-1), 2, "host lint must also refuse the missing layer");
    compare(live.edit, bytes, normal, read);
    assert.equal(policy.at(-1), 2, "a clean host lint still allows a rewrite");
    deferLint = false;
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

    const beforeMove = policy.length;
    compare(live.edit, bytes, move, read);
    assert.equal(policy.length, beforeMove + 1);
    assert.equal(policy.at(-1), 1, "ordinary move uses the combined lint pass");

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

    assert.equal(policy.at(-1), 0);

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
      { ratio: -1 },
      { revision: {} },
      { format: 3 },
      { sha256: "0".repeat(64) },
    ])
      compare(live.edit, bytes, { ...normal, ...fields }, read, false);
    compare(live.edit, bytes, { ...normal, ratio: 10 }, read);
    compare(live.edit, bytes, { ...normal, revision: { number: "B" } }, read);
    const beforeForeign = policy.length;
    compare(live.edit, bytes, normal, { ...read }, false);
    compare(live.edit, bytes, normal, await editor.read(new Uint8Array(bytes)), false);
    assert.equal(policy.length, beforeForeign, "foreign reads must not reach the policy");
    const area = await live.read(bytes, only);
    compare(live.edit, bytes, normal, area, false);
    compare(live.edit, bytes, { ...normal, only }, area);
    compare(
      live.edit,
      bytes,
      {
        ...normal,
        only: {
          areas: [
            [
              [0, 0],
              [200, 200],
            ],
          ],
        },
      },
      area,
      false,
    );
    const within = { ...moveHandles(handle), only };
    compare(live.edit, bytes, within, area);

    const outside = {
      ...within,
      statements: [{ ...within.statements[0], transform: { by: [100, 0] } }],
    };

    compare(live.edit, bytes, outside, area, false);

    const scoped = await engine["read" + api](bytes, {
      geometry: true,
      only: structuredClone(only),
    });

    compare(write, bytes, within, scoped);
    scoped.only.areas[0][0][0] = -10;
    compare(write, bytes, within, scoped, false);

    // Neither option discovery nor scope comparison may read a getter.
    const optionReads = [];

    const options = {
      get geometry() {
        optionReads.push("geometry");

        return true;
      },
      get only() {
        optionReads.push("only");

        return only;
      },
    };

    const expectedRead = await reference["read" + api](bytes, options);
    const expectedOptions = optionReads.splice(0);
    const supplied = await engine["read" + api](bytes, options);
    assert.deepEqual(optionReads, expectedOptions);
    assert.deepEqual(supplied, expectedRead);
    compare(write, bytes, within, supplied, false);
    compare(live.edit, bytes, normal, await live.read(bytes, undefined, []), false);
    compare(write, bytes, normal, await engine["read" + api](bytes), false);
    const text = addition(read, format, (m) => m.text([1, 1], "Live"));
    compare(live.edit, bytes, text, read);

    const mixed = file(mixedDrawing());
    const whole = await live.read(mixed, undefined, undefined, true);
    const handles = whole.model.entities.map((e) => e.handle);
    const [edge, circle, arc, poly, point, ellipse, label, note, tag, pin] = handles;
    const attribute = whole.model.entities.find((e) => e.handle === tag).attributes[0].handle;
    const paper = whole.layouts[0].entities[0].handle;
    const view = whole.layouts[0].viewports[0].handle;
    const transform = { rotate: 37, scale: 1.5, about: [2, 1], by: [4, 1] };
    const make = (fn, doc = whole) => reference.editDrawing(source(doc, format), fn).build(doc);

    const addAcrossSpaces = (q) => {
      q.model((m) => {
        m.insert("Pin", [2, 1], { id: "dot", scale: [2, 3], rotation: 25 });
        m.text([3, 4], "NOTE Ø", { height: 1, rotation: 30, id: "n" });
        m.line([1, 0], [1, 7], { id: "a" });
      });
      q.layout("S", (m) => m.circle([2, 3], 2, { id: "c" }));
    };

    const axis = [
      [1, 2],
      [7, 8],
    ];

    const cases = {
      transform: (q) => q.move(handles, transform),
      fraction: (q) => q.move(handles, { rotate: -361.5, about: [0, 0], by: [0.1, -0.45] }),
      rotate: (q) => q.move(handles, { rotate: -90, about: [1, 2] }),
      scale: (q) => q.move(handles, { scale: 1.3, about: [0.15, 1.4] }),
      move: (q) => q.move(handles, { by: [1.11, 1.333] }),
      separate: (q) => {
        q.move([edge, circle], transform);
        q.move([arc, poly], { by: [2, 3] });
        q.change(label, { text: "X", height: 3 });
        q.layer("Notes", { color: 4, on: false });
      },
      copy: (q) => q.copy(handles, transform),
      copies: (q) => {
        q.copy([arc, tag], transform);
        q.copy([pin, edge], { by: [2, 4] });
      },
      erase: (q) => q.erase(...handles),
      defaultPen: (q) => q.change(label, { lineweight: "Default", linetype: "ByBlock", color: 0 }),
      mirror: (q) => q.mirror([edge, circle, arc, poly, point, ...(dwg ? [ellipse] : [])], axis),
      mirroredCopies: (q) => q.copy([label, note, pin, tag], { mirror: axis }),
      vertices: (q) =>
        q.vertices(poly, {
          points: [
            [1, 1],
            [2, 2],
            [5, 4],
          ],
          bulges: [0, 0.25],
        }),
      stretch: (q) =>
        q.stretch([edge, poly], {
          window: [
            [0, 0],
            [2, 3],
          ],
          by: [2, 4],
        }),
      pens: (q) => {
        q.change(edge, {
          layer: "Notes",
          color: 3,
          lineweight: 35,
          linetype: "Continuous",
          linetypeScale: 2,
        });
        q.change(circle, { trueColor: 0xabcdef });
        q.layer("Notes", { on: false, plot: false, trueColor: 0x0099bc });
      },
      flags: (q) =>
        q.layer("Notes", { frozen: true, locked: true, color: 5, lineweight: 25, plot: false }),
      layers: (q) => {
        q.layer("0", { color: 1 });
        q.layer("Notes", { lineweight: 25, linetype: "Continuous" });
      },
      text: (q) => {
        q.change(label, { text: { replace: ["RM", "OFFICE Ø"] }, height: 1 });
        q.change(note, { text: "Room 20", height: 1.5, width: 6 });
        q.change(tag, { attributes: { NO: "Q1" }, color: 4 });
      },
      tag: (q) => q.change(tag, { attributes: { NO: { replace: ["A", "B"] } } }),
      viewport: (q) =>
        q.viewport(view, {
          center: [32, 12],
          twist: 15,
          ratio: 0.05,
          on: false,
          freeze: ["Notes"],
        }),
      translateView: (q) => q.move([view], { by: [1.25, -2] }),
      thaw: (q) => q.viewport(view, { thaw: ["Notes"] }),
      frame: (q) => q.viewport(view, { corner: [2, 2], height: 5, width: 8 }),
      paper: (q) => {
        q.move([paper], transform);
        q.copy([edge], transform);
        q.layout("S", (m) => m.text([4, 8], "Note 1", { height: 0.3 }));
      },
      layoutCopy: (q) => q.copy([paper], transform),
      layoutErase: (q) => q.erase(paper),
      combination: (q) => {
        q.move([edge], transform);
        q.copy([circle], { by: [6, 5] });
        q.change(label, { text: "abc Ω" });
        q.erase(arc);
        addAcrossSpaces(q);
      },
    };

    for (const [name, draw] of Object.entries(annotations)) cases[name] = (q) => q.model(draw);

    for (const [name, fn] of Object.entries(cases)) {
      const plan = make(fn);
      const snapshot = structuredClone(plan);
      compare(live.edit, mixed, plan, whole, true, name);
      assert.deepEqual(plan, snapshot);
    }

    for (const h of [pin, label, note, tag])
      compare(
        live.edit,
        mixed,
        make((q) => q.mirror([h], axis)),
        whole,
        true,
        "mirror " + h,
      );

    compare(
      write,
      mixed,
      make((q) =>
        q.layout("S", (m) => {
          annotations.block(m);
          annotations.paragraph(m);
        }),
      ),
      whole,
    );

    await referencesAndCurves({ live, file, make, compare, dwg, transform });

    if (dwg) {
      const d = reference.createDrawing();
      d.textStyle({ name: "Title", font: "Arial" });
      d.text([2, 3], "Room 102", { align: "center", valign: "middle", height: 1, style: "Title" });
      d.block("Door", {}, () =>
        d.attribute("ID", [1, 2], { value: "D4", height: 0.5, align: "right" }),
      );
      d.insert("Door", [10, 1], { scale: [-1, 1], rotation: 30 });
      d.paragraph("A\\NB", {
        at: [1, 7],
        height: 1,
        width: 4,
        columns: { count: 2, height: 2, gutter: 1 },
      });
      const input = file(d.build());
      const doc = await live.read(input);
      const [centered, door, columns] = doc.model.entities.map((e) => e.handle);
      compare(
        live.edit,
        input,
        make(
          (q) =>
            q.copy([centered, door], {
              mirror: [
                [-2, 2],
                [5, 10],
              ],
              by: [-1, 2],
            }),
          doc,
        ),
        doc,
      );

      const refused = compare(
        live.edit,
        input,
        make((q) => q.mirror([columns], axis), doc),
        doc,
        false,
      );

      assert.match(refused.message, /columns/);
    }

    compare(write, mixed, make(cases.combination), whole);
    const filtered = await live.read(mixed, { layouts: ["S"] });
    compare(live.edit, mixed, make(cases.paper), filtered, false);
    compare(live.edit, mixed, { ...make(cases.layoutCopy), only: filtered.only }, filtered);
    const asked = await live.read(mixed, undefined, [whole.blocks[0].handle]);
    compare(live.edit, mixed, make(cases.layoutCopy), asked, false);

    const first = compare(live.edit, mixed, make(addAcrossSpaces), whole);
    const previous = await live.read(first);
    const again = make(addAcrossSpaces, previous);
    checkRewritePolicy(call, dwg, read, move, previous, again);
    const beforeReplay = policy.length;
    const repeated = compare(live.edit, first, again, previous);
    assert.equal(policy.length, beforeReplay + 1);
    assert.ok([1, 2].includes(policy.at(-1)));
    const redraw = structuredClone(again);
    redraw.additions.model[2].to = [10, 15];
    const revised = await live.read(compare(live.edit, first, redraw, previous));
    assert.deepEqual(revised.edits, previous.edits);
    assert.deepEqual(revised.model.entities.at(-1).to, [10, 15]);
    assert.deepEqual((await live.read(repeated)).edits, previous.edits);

    const smaller = compare(
      live.edit,
      first,
      make((q) => q.model(line), previous),
      previous,
    );

    assert.equal((await live.read(smaller)).edits[0].additions.length, 1);
    compare(live.edit, first, { ...again, name: "different" }, previous);
    const dropped = compare(live.edit, first, make(undefined, previous), previous);
    assert.deepEqual((await live.read(dropped)).edits[0].additions, []);

    const moved = compare(
      live.edit,
      first,
      make((q) => q.layout("S", (m) => m.line([1, 1], [2, 3], { id: "a" })), previous),
      previous,
    );

    const next = (await live.read(moved)).edits[0].additions[0];
    assert.notEqual(next.handle, previous.edits[0].additions.find((e) => e.id === "a").handle);

    // A manually moved addition still has its old mark. Replaying the
    // same id must report the conflict, even though the handle exists.
    const changedByHand = compare(
      live.edit,
      first,
      {
        ...make((q) => q.move([previous.edits[0].additions[2].handle], { by: [4, 5] }), previous),
        name: "manual",
      },
      previous,
    );

    const stale = await live.read(changedByHand);
    const conflict = compare(live.edit, changedByHand, make(addAcrossSpaces, stale), stale, false);
    assert.match(conflict.message, /changed/i);

    for (const fn of [
      (q) => q.move([whole.blocks[0].entities[0].handle], transform),
      (q) => q.move([attribute], transform),
      (q) => q.layer("0", { frozen: true }),
      (q) => q.move([view], transform),
      (q) => {
        q.move([edge], transform);
        q.change(edge, { color: 3 });
      },
      (q) => q.change(label, { text: { replace: ["absent", "new"] } }),
    ])
      compare(live.edit, mixed, make(fn), whole, false);

    const columns = (q) =>
      q.model((m) =>
        m.paragraph("A note", {
          at: [1, 2],
          height: 1,
          width: 4,
          columns: { count: 2, height: 2, gutter: 1 },
        }),
      );

    const notes = compare(live.edit, mixed, make(columns), whole);
    const priorNotes = await live.read(notes);
    compare(live.edit, notes, make(columns, priorNotes), priorNotes);
    const named = reference.createDrawing();
    named.textStyle({ name: "CAPS", font: "romans.shx" });
    named.text([0, 0], "Old", { align: "center", height: 0.5, style: "CAPS" });
    const styled = file(named.build());
    const styles = await live.read(styled);

    const addNote = (q) =>
      q.model((m) =>
        m.paragraph("Title", { at: [1, 3], height: 1, width: 4, style: "CAPS", rotation: 15 }),
      );

    compare(live.edit, styled, make(addNote, styles), styles);

    if (!dwg)
      compare(
        live.edit,
        styled,
        make((q) => q.change(styles.model.entities[0].handle, { text: "New" }), styles),
        styles,
      );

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
    const guarded = policy.length;
    assert.deepEqual(live.edit(bytes, getter, read), expected);
    assert.equal(observed, seen);
    assert.equal(attempts, start);

    // Even a descriptor lookup can be observable inside an attributed insert.
    const tagged = make(cases.existingBlock);
    const insert = tagged.additions.model[0];
    const traps = [];
    insert.attributes = new Proxy(insert.attributes, {
      getOwnPropertyDescriptor(target, key) {
        traps.push(key);

        return Reflect.getOwnPropertyDescriptor(target, key);
      },
      get(target, key) {
        traps.push(key);

        return target[key];
      },
    });
    const taggedBytes = editor.edit(mixed, tagged, whole);
    const recorded = traps.splice(0);
    assert.ok(recorded.length);
    assert.deepEqual(live.edit(mixed, tagged, whole), taggedBytes);
    assert.deepEqual(traps, recorded);
    assert.equal(attempts, start);

    assert.equal(policy.length, guarded, "accessors and proxies must stay on the host");
    const alias = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    alias[bytes.length - 1] ^= 1;
    const count = completed;
    assert.throws(() => live.edit(bytes, normal, read), /changed after/);
    assert.equal(completed, count);
    alias[bytes.length - 1] ^= 1;

    const changed = await live.read(bytes);
    const old = changed.model.entities[0].handle;
    const beforeMutation = policy.length;
    changed.model.entities[0].handle = "BEEF";
    compare(live.edit, bytes, normal, changed, false);

    if (dwg) {
      assert.equal(await live.read(bytes), changed);
      compare(live.edit, bytes, normal, changed, false);
    }

    changed.model.entities[0].handle = old;
    changed.layers.find((l) => l.name === "0").locked = true;
    compare(live.edit, bytes, normal, changed, false);
    assert.equal(policy.length, beforeMutation, "a mutated read must not reach the policy");
    const clean = file(small);
    const fresh = await live.read(clean);

    if (dwg) {
      const held = file(small);
      const cached = await live.read(held);
      const record = live.records(held).get(handle);
      record[record.length - 1] ^= 1;
      compare(live.edit, held, normal, cached, false);
    }

    declineSupport = true;
    const beforeDecline = fallback;
    compare(live.edit, clean, normal, fresh, false);
    assert.equal(fallback, beforeDecline + 1);
    declineSupport = false;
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
