// A new definition owns its contents and is shared by all its placements.
// The fixture compares the complete file with editDWG before each re-read.
import assert from "node:assert/strict";
import { createDrawing, readDWG, toDWG } from "../src/index.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { seedSections } from "../src/write/dwg/edit-add.ts";
import { Records } from "../src/write/dwg/edit-records.ts";
import { copyOf } from "../src/write/dwg/edit.ts";

export async function blocks(fixture, reject, readBack) {
  const base = createDrawing();
  base.block("Existing", {}, () => base.point([0, 0]));
  base.layout("Sheet1", { paper: "ANSI B" }, () => {});
  base.layout("Sheet2", { paper: "ANSI B" }, () => {});
  const input = toDWG(base.build());
  const { compare, edit } = await fixture(input);
  const part = (m) => m.block("Part", { base: [1, 2] }, () => m.line([1, 2], [4, 5]));

  const place = (m) => {
    part(m);
    m.insert("Part", [8, 3], { id: "first", rotation: 30, scale: 2 });
    m.insert("Part", [10, 10]);
  };

  const first = compare("new block and repeated placements", (q) => q.model(place));
  await readBack(first, "read repeated placements");

  // Exercise relative owners as well as the default HANDSEED of 2^53.
  const { document } = readDWGBytes(input);
  const sections = seedSections(document, 2n ** 53n - 65536n, new Records(document).budget);
  const low = await fixture(copyOf(document, { sections }));
  low.compare("new block with relative owners", (q) => q.model(place));
  const after = await fixture(first, "rev-2");
  const definition = after.read.blocks.find((b) => b.name === "Part");
  assert.equal(definition.entities[0].kind, "line");
  assert.equal(after.read.model.entities[0].mark.id, "first");
  after.compare("insert the new block again", (q) => q.model((m) => m.insert("Part", [2, 3])));
  const again = await fixture(first);
  again.compare("replace previous insert with a different definition", (q) =>
    q.model((m) => {
      m.block("Bolt", {}, () => m.circle([1, 2], 0.5));
      m.insert("Bolt", [3, 2], { id: "first" });
    }),
  );

  const tagged = compare("new DWG block with attributes", (q) =>
    q.model((m) => {
      m.block("TAG", {}, () => m.attribute("NO", [0, 0], { value: "1", height: 0.25 }));
      m.insert("TAG", [5, 5], { attributes: { NO: "7" } });
    }),
  );

  await readBack(tagged, "read attributed insert");
  const back = await readDWG(tagged, { geometry: true });
  assert.equal(back.model.entities[0].attributes[0].value, "7");
  const mounted = await fixture(tagged);
  mounted.compare("remove marked insert and its attributes");
  mounted.compare("replace marked insert with new attributes", (q) =>
    q.model((m) => m.insert("TAG", [8, 3], { attributes: { NO: "25" } })),
  );
  const noted = await fixture(tagged, "rev-2");
  noted.compare("place an existing tag using defaults", (q) =>
    q.model((m) => m.insert("TAG", [2, 1])),
  );
  compare("nested attributes in a paper space definition", (q) =>
    q.layout("Sheet2", (m) => {
      m.block("Label", {}, () => {
        m.text([0, 0], "CODE", { height: 0.4 });
        m.attribute("ID", [1, 1], { value: "1", height: 0.25 });
        m.attribute("ZONE", [2, 1], { value: "3", height: 0.25 });
      });
      m.block("Outer", {}, () =>
        m.insert("Label", [5, 4], { attributes: { ID: "102", ZONE: "9" } }),
      );
      m.insert("Outer", [2, 3]);
      m.insert("Label", [2, 1], { attributes: { ID: "15", ZONE: "1" } });
    }),
  );
  compare("nested insert and new layer", (q) =>
    q.model((m) => {
      part(m);
      m.block("Assembly", {}, () => {
        m.insert("Existing", [4, 5]);
        m.insert("Part", [3, 4]);
        m.layer("Cut", { color: 3 }, () => m.circle([2, 3], 1));
      });
      m.insert("Assembly", [10, 9]);
      m.line([2, 1], [4, 5]);
    }),
  );

  const shared = compare("block shared by model and layouts", (q) => {
    q.model(place);

    for (const sheet of ["Sheet1", "Sheet2"]) {
      q.layout(sheet, (m) => {
        part(m);
        m.insert("Part", [1, 2]);
      });
    }
  });

  await readBack(shared, "read block across spaces");
  const sheets = await readDWG(shared, { geometry: true });
  assert.equal(sheets.blocks.filter((b) => b.name === "Part").length, 1);

  for (const sheet of sheets.layouts) assert.equal(sheet.entities[0].block, "Part");
  compare("polyline, text and arc inside a named block", (q) =>
    q.model((m) => {
      m.block("Profile", {}, () => {
        m.polyline(
          [
            [0, 0],
            [2, 0],
            [1, 1],
          ],
          true,
        );
        m.text([1, 1], "Ø", { height: 0.25 });
        m.arc([1, 1], 2, 45, 90);
      });
      m.insert("Profile", [7, 2], { scale: [2, 3], rotation: 30 });
    }),
  );
  const plan = edit((q) => q.model(place));
  const defs = plan.additions.definitions;
  const block = defs.blocks[0];

  const bad = (value) => ({
    ...plan,
    additions: { ...plan.additions, definitions: { ...defs, blocks: [value] } },
  });

  reject(input, bad({ ...block, name: "Existing" }), "conflicting DWG definition");
  reject(input, bad({ ...block, entities: [plan.additions.model[0]] }), "recursive DWG definition");
}
