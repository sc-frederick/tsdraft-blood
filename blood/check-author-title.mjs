import assert from "node:assert/strict";
import {
  BUILT_IN_STANDARD as base,
  createDrawing,
  defineStandard,
  DrawingError,
} from "../src/index.ts";
import {
  blockHandles,
  definitionHandle,
  insertAttributeHandle,
  insertEndHandle,
} from "../src/blocks.ts";
import { idHandle } from "../src/handles.ts";
import { authorAPI } from "./author-api.mjs";

export function checkAuthorTitle(call) {
  const replies = [];
  const scales = [];
  const zones = [];
  const copies = [];
  const decoder = new TextDecoder();

  const engine = authorAPI((symbol, input, ...rest) => {
    const result = call(symbol, input, ...rest);

    if (symbol === "tsdraft_author" && input[0] === 123 && result?.length > 4) {
      const { op } = JSON.parse(decoder.decode(input));
      const answer = JSON.parse(decoder.decode(result));

      if (op === "title") replies.push(answer);

      if (op === "fillScale") scales.push(answer);

      if (op === "zone") zones.push(answer);

      if (op === "titleBlocks") copies.push(answer);
    }

    return result;
  });

  const perFile = defineStandard({
    id: "individual",
    version: "1",
    extends: base,
    sheetFiles: "sheet-per-file",
  });

  function sheets(create) {
    const failures = [];

    const d = create({
      recordCalls: false,
      units: "ft",
      standard: base,
      fields: { project: "Lot 7", drawnBy: "A.B." },
    });

    const plan = d.view("plan", { scale: "1in-10ft" });
    const detail = d.view("detail", { scale: "1in-20ft" });
    d.layout("A-1", (s) => {
      for (const bad of [
        { number: "A-2" },
        { paper: "A4" },
        { title: "a\nb" },
        null,
        [],
        { title: 100 },
      ]) {
        assert.throws(
          () => s.titleBlock(bad),
          (e) => {
            assert.ok(e instanceof DrawingError);
            failures.push(e.diagnostics.map(({ rule, message }) => [rule, message]));

            return true;
          },
        );
      }

      assert.ok(Object.isFrozen(s.drawingArea));
      const area = s.zone("ViEWs");
      assert.ok(Object.isFrozen(area));
      assert.equal(area.width, 27);
      assert.equal(area.height, 21.5);
      assert.throws(() => s.zone("missing"), DrawingError);
      s.titleBlock({ project: "École", title: "PLAN" });
      d.layer("G-ANNO-NPLT", () => s.viewport([1, 3], 10, 10, { view: plan, center: [0, 0] }));
    });
    d.layout("A-2", (s) => {
      s.titleBlock({ title: "SECTIONS" });
      d.layer("G-ANNO-NPLT", () => {
        s.viewport([1, 3], 10, 10, { view: plan, id: "second-view", center: [0, 0] });
        s.viewport([12, 3], 10, 10, { view: detail, center: [0, 0] });
      });
    });
    d.layout("A-3", (s) => s.titleBlock());
    const file = create({ recordCalls: false, units: "ft", standard: perFile });
    file.layout("Page", (s) => s.titleBlock({ number: "S1", scale: "CUSTOM" }));

    return [d.build(), file.build(), failures];
  }

  const actual = sheets(engine.createDrawing);
  assert.deepEqual(actual, sheets(createDrawing));
  assert.deepEqual(
    replies.map(({ attributes }) => attributes.SHEET),
    ["A-1", "A-2", "A-3", "S1"],
  );
  assert.deepEqual(replies[0].attributes, {
    PROJECT: "École",
    TITLE: "PLAN",
    DRAWN: "A.B.",
    SHEET: "A-1",
  });
  assert.deepEqual(replies[0].scaleTags, ["SCALE"]);
  assert.equal(zones.length, 5);
  assert.equal(zones[1].left, 0.5);
  assert.deepEqual(
    scales,
    actual[0].layouts.slice(0, 2).map((layout) => layout.entities[0].attributes),
  );
  assert.deepEqual(Object.keys(scales[0]), ["PROJECT", "TITLE", "SCALE", "DRAWN", "SHEET"]);
  assert.deepEqual(replies[0].tags, Object.keys(base.titleBlocks.plain.fields));
  assert.equal(replies[0].title.id, "A-1.title-block");
  assert.equal(replies[3].number, "S1");
  assert.deepEqual(replies[3].scaleTags, []);
  assert.equal(actual[0].layouts[1].entities[0].attributes.SCALE, "AS NOTED");

  // A field getter must be read only by the normal drawing method.
  const live = engine.createDrawing({ recordCalls: false, units: "ft", standard: base });
  let reads = 0;
  live.layout("A-4", (s) =>
    s.titleBlock({
      get title() {
        reads++;

        return "DETAILS";
      },
    }),
  );
  assert.equal(reads, 1);
  assert.equal(replies.length, 4);
  assert.equal(copies.length, 5);
  checkCopies(engine.createDrawing, copies);
}

function checkCopies(create, copies) {
  const source = createDrawing({ units: "in" });
  source.textStyle({ name: "FORM", font: "Arial" });
  source.textStyle({ name: "OTHER", font: "Arial" });
  source.layer("C-PROP");
  source.block("Unused", {}, () => {});
  source.block("Scale box", {}, () =>
    source.attribute("SCALE", [33, 0.5], { value: "-", height: 0.1, style: "FORM" }),
  );
  const nestedId = "S6980407.title-block";
  source.block("Fields", {}, () => {
    source.attribute("NUMBER", [33, 1], { value: "-", height: 0.25 });
    source.insert("Scale box", [0, 0], { id: nestedId });
    source.insert("Scale box", [0, 1]);
    source.layer("C-PROP", () => source.line([0.5, 0.5], [35.5, 0.5]));
  });

  const standard = defineStandard({
    id: "nested",
    version: "1",
    extends: base,
    defaultSheetFormat: "nested",
    titleBlocks: {
      nested: {
        paper: "ARCH D",
        block: source.build(),
        blockName: "Fields",
        layer: "C-PROP",
        drawingArea: [0.5, 0.5, 35.5, 23.5],
        fields: { NUMBER: { fills: "number" } },
      },
    },
    sheetFormats: { nested: { paper: "ARCH D", titleBlock: "nested" } },
  });

  function copy(make) {
    const result = [];

    for (const conflict of ["none", "block", "xref", "id", "attribute"]) {
      const d = make({ recordCalls: false, units: "ft", standard });

      if (conflict === "block") d.block("Fields", {}, () => {});

      if (conflict === "xref") d.xref("Fields", "fields.dwg");

      if (conflict === "id" || conflict === "attribute")
        d.line([0, 0], [1, 0], { id: conflict === "id" ? nestedId : "t74230822" });

      for (const page of ["A-1", "A-2"]) {
        d.layout(page, (s) => {
          if (conflict === "none") {
            s.titleBlock();

            return;
          }

          assert.throws(
            () => s.titleBlock(),
            (err) => {
              result.push([err.diagnostics[0].rule, err.message]);

              return err instanceof DrawingError;
            },
          );
        });
      }

      result.push(d.build());
    }

    return result;
  }

  const before = copies.length;
  assert.deepEqual(copy(create), copy(createDrawing));
  assert.equal(copies.length - before, 10);
  const { blocks, styles } = copies[before];
  assert.deepEqual(
    styles.map((s) => s.name),
    ["FORM"],
  );
  assert.deepEqual(
    blocks.map((b) => b.name),
    ["Scale box", "Fields"],
  );
  assert.deepEqual(blocks[1].layers, ["C-PROP"]);
  assert.deepEqual(
    blocks[1].claims.map(([handle]) => handle),
    [
      ...Object.values(blockHandles("Fields")),
      definitionHandle("Fields", "NUMBER"),
      idHandle(nestedId),
      insertAttributeHandle(nestedId, "SCALE"),
      insertEndHandle(nestedId),
    ],
  );
}
