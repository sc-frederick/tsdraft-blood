import assert from "node:assert/strict";
import {
  checkEditedCopy,
  createDrawing,
  dxfEditor,
  dwgEditor,
  editDrawing,
  editPreview,
  lintEdit,
  toDXF,
  toDWG,
} from "../src/index.ts";

const saved = (value) => JSON.parse(JSON.stringify(value));

export async function checkPreviewAdditions(check, live, hits, host) {
  for (const [format, editor, bytes] of [
    ["dxf", dxfEditor, Buffer.from(toDXF(host))],
    ["dwg", dwgEditor, toDWG(host)],
  ]) {
    const file = "site." + format;
    const read = await editor.read(bytes);

    function preview(label, r, plan) {
      const before = hits.preview;
      const input = saved(r);
      check(format + " " + label, r, [], plan);
      assert.deepEqual(saved(r), input);

      if (!live) return;
      assert.equal(hits.preview, before + 3, label + " native previews");
      const actual = live.editPreview(r, plan);
      const expected = editPreview(r, plan);
      assert.deepEqual(actual, expected);

      for (const [i, space] of [r.model, ...r.layouts].entries()) {
        const result = i === 0 ? actual.edited.model : actual.edited.layouts[i - 1];
        const reference = i === 0 ? expected.edited.model : expected.edited.layouts[i - 1];

        for (const entity of space.entities ?? []) {
          assert.equal(
            result.entities.includes(entity),
            reference.entities.includes(entity),
            label + " retained entity",
          );
        }
      }

      for (const [i, layout] of actual.drawn.layouts.entries()) {
        for (const entity of layout.entities ?? [])
          assert.ok(actual.edited.layouts[i].entities.includes(entity));
      }

      for (const key of ["images", "underlays"]) {
        assert.equal(actual.drawn[key], actual.edited[key]);

        for (const [i, def] of r[key].entries()) {
          assert.equal(
            actual.edited[key][i] === def,
            expected.edited[key][i] === def,
            label + " definition identity",
          );
        }
      }
    }

    async function audit(label, source, r, plan, written) {
      if (!live) return;
      const before = hits.audit;
      const expected = await checkEditedCopy(editor, source, r, plan, written);
      assert.deepEqual(
        await live.checkEditedCopy(editor, source, r, plan, written),
        expected,
        label,
      );
      assert.equal(hits.audit, before + 1, label + " native audit");
    }

    async function apply(label, source, r, draw, name = "R1") {
      const plan = saved(editDrawing({ file, name, sha256: r.sha256 }, draw).build(r));
      preview(label, r, plan);

      if (live) {
        const before = hits.preview;
        assert.deepEqual(live.lintEdit(plan, r), lintEdit(plan, r), label + " diagnostics");
        assert.equal(hits.preview, before + 1, label + " native lint");
      }

      const written = editor.edit(source, plan, r);
      await audit(label, source, r, plan, written);

      return [written, await editor.read(written), plan];
    }

    const notes = createDrawing({ units: "in" });

    const dimensions = {
      name: "D",
      textHeight: 0.1,
      arrowSize: 0.1,
      extensionOffset: 0,
      extensionBeyond: 0,
      textGap: 0,
      precision: 0,
    };

    const callout = { name: "NOTE", textHeight: 0.15, arrowSize: 0.1, landing: 0.3, gap: 0.06 };
    const schedule = { name: "S", textHeight: 0.2 };

    notes.dimensionStyle(dimensions);
    notes.leaderStyle(callout);
    notes.tableStyle(schedule);
    const dimension = (m) => m.linearDimension([0, 0], [8, 0], [0, 3], { style: "D" });
    const leader = (m) => m.leader("new", { style: "NOTE", at: [6, 6], to: [0, 1] });
    const table = (m) => m.table({ style: "S", at: [15, 6], columns: [2], rows: [["B"]] });
    dimension(notes);
    leader(notes);
    table(notes);
    notes.layout("Sheet", { paper: "ANSI A" }, () => {});
    const drawing = notes.build();

    const paper = await editor.read(
      format === "dwg" ? toDWG(drawing) : Buffer.from(toDXF(drawing)),
    );

    for (const [kind, draw] of [
      ["dimensions", dimension],
      ["leaders", leader],
      ["tables", table],
    ]) {
      const plan = saved(
        editDrawing({ file, name: "R1", sha256: paper.sha256 }, (e) => {
          e.model(draw);
          e.layout("Sheet", draw);
        }).build(paper),
      );

      preview("add " + kind, paper, plan);
      const next = saved(editPreview(paper, plan).edited);
      preview("replace " + kind, next, plan);
      preview("remove " + kind, next, saved({ ...plan, additions: undefined }));
    }

    for (const [kind, draw] of [
      [
        "new dimension style",
        (m) => {
          m.dimensionStyle(dimensions);
          dimension(m);
        },
      ],
      [
        "new table style",
        (m) => {
          m.tableStyle(schedule);
          table(m);
        },
      ],
      [
        "new leader style",
        (m) => {
          m.leaderStyle(callout);
          leader(m);
        },
      ],
      [
        "curved leader",
        (m) => {
          m.leaderStyle({ ...callout, shaft: "curved" });
          leader(m);
        },
      ],
      [
        "open arrow",
        (m) => {
          m.leaderStyle({ ...callout, arrowhead: "open" });
          leader(m);
        },
      ],
      [
        "block callout",
        (m) => {
          m.block("TAG", {}, () => m.circle([0, 0], 2));
          m.leaderStyle({ ...callout, block: "TAG" });
          m.leader({ block: "TAG" }, { style: "NOTE", at: [6, 6], to: [0, 1] });
        },
      ],
      [
        "attributed block callout",
        (m) => {
          m.block("TAG", {}, () =>
            m.circle([0, 0], 2).attribute("NUM", [0, 0], { height: 1, value: "A" }),
          );
          m.leaderStyle({ ...callout, block: "TAG" });
          m.leader(
            { block: "TAG", attributes: { NUM: "8" } },
            { style: "NOTE", at: [6, 6], to: [0, 1] },
          );
        },
      ],
      [
        "new attributed block insert",
        (m) => {
          m.block("TAG", {}, () =>
            m.circle([0, 0], 2).attribute("NUM", [0, 0], { height: 1, value: "A" }),
          );
          m.insert("TAG", [6, 6], { attributes: { NUM: "8" } });
        },
      ],
      [
        "mixed annotation objects",
        (m) =>
          m.layer("NOTES", { color: 3 }, () => {
            m.dimensionStyle(dimensions);
            m.leaderStyle(callout);
            m.tableStyle(schedule);
            dimension(m);
            leader(m);
            table(m);
            m.image("path.png", [3, 4], { pixels: [20, 10], width: 6 });
          }),
      ],
    ]) {
      const plan = saved(
        editDrawing({ file, name: "R1", sha256: read.sha256 }, (e) => {
          e.model(draw);
          e.layout("Sheet", draw);
        }).build(read),
      );

      preview(kind, read, plan);
    }

    const pair = (m) => {
      m.image("maps/plan.png", [1, 2], { pixels: [40, 30], width: 4, id: "map" });
      m.underlay("ref.pdf", [5, 2], { pageSize: [12, 7], id: "page" });
    };

    const shared = (e) => {
      e.model(pair);
      e.layout("Sheet", (m) => {
        m.underlay("ref.pdf", [7, 2], { pageSize: [12, 7], id: "detail" });
        m.image("maps\\plan.png", [3, 4], { pixels: [40, 30], width: 8, id: "key" });
      });
    };

    const [issued, after, first] = await apply("shared model and sheet", bytes, read, shared);
    await audit("unwritten additions", bytes, read, first, bytes);

    if (format === "dxf") {
      const text = Buffer.from(issued).toString();
      const changed = text.replace("ref.pdf", "bad.pdf");
      assert.notEqual(text, changed);
      await audit("wrong page path", bytes, read, first, Buffer.from(changed));
    }

    const revision = { ...first, revision: { number: "B" } };
    preview("media with revision metadata", read, revision);

    // Revision cloud coverage can require the page's full placed geometry.
    // Preserve every diagnostic, including when the native linter declines.
    if (live) assert.deepEqual(live.lintEdit(revision, read), lintEdit(revision, read));

    const screened = {
      ...read,
      layouts: read.layouts.map((l) => ({ ...l, plotStyleTable: "screening 25%.ctb" })),
    };

    if (live) assert.deepEqual(live.lintEdit(first, screened), lintEdit(first, screened));
    await apply("paper media with new layer", bytes, read, (e) =>
      e.layout("Sheet", (m) => m.layer("A-MAP", { color: 2 }, () => pair(m))),
    );
    await apply(
      "paper uses a new page and an existing image",
      issued,
      after,
      (e) =>
        e.layout("Sheet", (m) => {
          m.image("maps/plan.png", [7, 0], { pixels: [40, 30], width: 8 });
          m.underlay("update/ref.pdf", [0, 0], { pageSize: [6, 4] });
        }),
      "overlay",
    );
    await apply("repeat in place", issued, after, shared);
    await apply("second named set", issued, after, shared, "overlay");
    await apply("retire and replace", issued, after, (e) =>
      e.model((m) => {
        m.underlay("other/ref.pdf", [0, 0], { pageSize: [5, 6], id: "page" });
        m.image("maps/plan.png", [2, 3], { pixels: [80, 60], width: 4, id: "map" });
        m.image("new/plan.png", [3, 5], { pixels: [40, 30], width: 2 });
        m.image("new/plan.png", [4, 6], { pixels: [40, 30], width: 1 });
        m.underlay("ref.pdf", [0, 1], { pageSize: [5, 6], page: "2" });
      }),
    );
    await apply("move set to paper", issued, after, (e) => e.layout("Sheet", pair));
    await apply("retire set", issued, after, () => {});

    const outline = [
      [1, 1],
      [8, 1],
      [8, 6],
      [1, 6],
    ];

    await apply("screen and fill", bytes, read, (e) =>
      e.model((m) => {
        m.hatch(outline);
        m.hatch(outline, { pattern: { spacing: 0.75, angle: 30, crossed: true } });
        m.wipeout(outline);
      }),
    );
  }
}
