// Run each stage on the bytes returned by the preceding native edit.
// Check both public read modes and the entire DWG, including retained pages.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createDrawing, readDWG, toDWG } from "../src/index.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { readRawObject, decodeObject } from "../src/read/dwg/objects.ts";
import { encodeObject } from "../src/write/dwg/object-frame.ts";
import { XRECORD_FIELDS } from "../src/write/dwg/edit-add.ts";
import { readContainer } from "../src/read/dwg/container.ts";
import {
  buildContainer,
  DEFAULT_PAGE_SIZE,
  layoutFile,
  storeSection,
} from "../src/write/dwg/container.ts";
import { copyOf } from "../src/write/dwg/edit.ts";
import { Records } from "../src/write/dwg/edit-records.ts";
import { blocks } from "./check-rewrite-dwg-blocks.mjs";
import { pictures } from "./check-rewrite-dwg-pictures.mjs";
import { placement } from "./check-rewrite-dwg-placement.mjs";

// Some dictionaries retain unused slots. The next entry must precede
// those slots so readers that stop at the first empty name can find it.
function vacantRoot(bytes) {
  const { document } = readDWGBytes(bytes);
  const records = new Records(document);

  const index = document.handles.findIndex(
    (_, i) =>
      records.kind(i) === "DICTIONARY" && records.decoded(i).rec.names.includes("ACAD_LAYOUT"),
  );

  assert.ok(index >= 0);
  const { rec, pad } = records.decoded(index);
  rec.names.push("", "");
  rec.entries.push({ code: 2, value: 0 }, { code: 2, value: 0 });
  rec.entryCount += 2;

  return copyOf(document, { records: new Map([[index, records.encode(index, rec, pad)]]) });
}

function alteredMark(bytes, handle) {
  const { document } = readDWGBytes(bytes);
  const records = new Records(document);
  const index = records.indexOfHex(handle);
  const { rec, pad } = records.decoded(index);
  const bytesOfMark = rec.eed[0].data;

  bytesOfMark[bytesOfMark.length - 2] ^= 1;

  return copyOf(document, { records: new Map([[index, records.encode(index, rec, pad)]]) });
}

// Recompute the frame CRC, page checksums and input digest. Only the
// edit record's UTF-16 group length is defective.
function corruptHistory(bytes, handle) {
  const { document } = readDWGBytes(bytes);
  const index = new Records(document).indexOfHex(handle);

  const raw = readRawObject(document.objects, {
    handle: document.handles[index],
    offset: document.offsets[index],
  });

  const { rec } = decodeObject(raw, document.classNames, XRECORD_FIELDS);

  rec.data[6] = 255;
  rec.data[7] = 255;
  const frame = encodeObject(raw.type, XRECORD_FIELDS, rec);

  return copyOf(document, { records: new Map([[index, frame]]) });
}

export async function history(binary, fixture, reject, site) {
  let projected = 0;

  async function readBack(bytes, label) {
    for (const geometry of [false, true]) {
      const args = ["read-dwg", ...(geometry ? ["--geometry"] : []), "-"];
      const result = spawnSync(binary, args, { input: bytes, maxBuffer: 64 * 1024 * 1024 });
      assert.equal(result.status, 0, label + " " + result.stderr);
      const expected = JSON.parse(JSON.stringify(await readDWG(bytes, { geometry })));
      assert.deepEqual(JSON.parse(result.stdout), expected, label);
      projected++;
    }
  }

  await blocks(fixture, reject, readBack);
  await pictures(fixture, readBack);
  await placement(fixture, reject, readBack);

  const sparseBase = createDrawing();
  sparseBase.layout("Plan", { paper: "ARCH B" }, () => {});
  const sparse = await fixture(vacantRoot(toDWG(sparseBase.build())));

  const registered = sparse.compare(
    "register media and marks before vacant dictionary slots",
    (q) =>
      q.model((m) => {
        m.image("plan.png", [0, 0], { pixels: [40, 30], width: 4 });
        m.underlay("detail.pdf", [2, 5], { pageSize: [11, 8] });
      }),
  );

  await readBack(registered, "sparse dictionary");
  const reopened = await fixture(registered);
  assert.equal(reopened.read.edits[0].additions.length, 2);
  assert.equal(reopened.read.images.length, 1);
  assert.equal(reopened.read.underlays.length, 1);

  const sections = readContainer(toDWG(createDrawing().build())).sections.map((s) => ({
    name: s.name,
    id: s.id,
    data: s.data,
    pageSize: s.maxPageSize,
    compressed: s.compressed === 2,
  }));

  const extra = {
    name: "AcDb:PrivateNotes",
    id: Math.max(...sections.map((s) => s.id)) + 1,
    data: Uint8Array.from({ length: DEFAULT_PAGE_SIZE + 17 }, (_, i) => (i * 7 + 91) % 256),
    pageSize: DEFAULT_PAGE_SIZE,
    compressed: true,
  };

  const original = buildContainer([...sections, extra]);
  const start = await fixture(original);

  const firstPlan = (q) =>
    q.model((m) => {
      m.line([1.25, 1], [2, 5], { id: "Edge" });
      m.circle([5, 6], 2, { id: "opening" });
      m.text([3, 1], "ROOM Ø", { id: "label", height: 1.25, rotation: 15 });
      m.arc([4, 7], 3, 30, 120, { id: "curve" });
      m.polyline(
        [
          [1, 2],
          [5, 6],
          [1, 7],
        ],
        true,
        { id: "limit" },
      );
      m.point([7, 2], { id: "pin", rotation: 35 });
    });

  const curves = (q) =>
    q.model((m) => {
      m.ellipse([10, 2], [3, 4], 0.55, { id: "oval" });
      m.ellipse([3, 4], [4, 1], 0.25, { startParameter: 320, endParameter: 70, color: 2 });
    });

  const drawn = start.compare("add whole and partial ellipses", curves);
  await readBack(drawn, "read ellipses");
  const curved = await fixture(drawn);
  curved.compare("reapply ellipses", curves);
  curved.compare("drop ellipses");

  const first = start.compare("marked additions", firstPlan);

  await readBack(first, "read additions");
  const held = await fixture(first);
  const edge = held.read.model.entities[0].handle;
  const replay = held.compare("same ids and content", firstPlan);

  await readBack(replay, "read replay");

  const revised = (q) =>
    q.model((m) => {
      m.circle([8, 9], 1.25, { id: "opening" });
      m.line([0, 0], [1, 8], { id: "edge" });
      m.line([4, 2], [8.2, 4], { id: "label" });
      m.line([3, 3], [14, 7], { id: "new-id" });
    });

  const second = held.compare("reuse, reorder, drop and change kind", revised);

  await readBack(second, "read revision");
  const revision = await fixture(second);
  const dropped = revision.compare("remove remaining marks");

  await readBack(dropped, "read dropped");
  const old = await fixture(dropped);
  old.compare("restart empty edit", revised);
  const section = readContainer(second).sections.find((s) => s.name === extra.name);
  assert.deepEqual(section.data, extra.data);
  const unrelated = await fixture(first, "field");
  const duplicated = unrelated.compare("copy strips mark", (q) => q.copy([edge], { by: [4, 1] }));
  await readBack(duplicated, "read unmarked copy");
  const changed = unrelated.compare("manual move", (q) => q.move([edge], { by: [2, 1] }));

  await readBack(changed, "read modified marks");
  const altered = await fixture(changed);
  reject(changed, altered.edit(firstPlan), "refuse modified mark");
  const kept = altered.compare("preserve changed entity after dropping its id");

  await readBack(kept, "read preserved change");
  altered.compare("explicit erase and redraw", (q) => {
    q.erase(edge);
    firstPlan(q);
  });
  const erased = unrelated.compare("manual erasure", (q) => q.erase(edge));
  const absent = await fixture(erased);
  reject(erased, absent.edit(firstPlan), "refuse erased id");
  const forged = alteredMark(first, edge);
  const bad = await fixture(forged);
  reject(forged, bad.edit(firstPlan), "invalid mark hash");

  const corrupt = corruptHistory(first, held.read.edits[0].handle);

  const damaged = {
    ...held.edit(firstPlan),
    sha256: createHash("sha256").update(corrupt).digest("hex"),
  };

  reject(corrupt, damaged, "invalid XRECORD length");

  const another = unrelated.compare("second edit name", (q) =>
    q.model((m) => m.line([3, 4], [7, 8], { id: "Edge" })),
  );

  await readBack(another, "read two edit names");
  const prior = await fixture(another);
  prior.compare("keep independent edit", revised);
  const layout = await fixture(toDWG(site));

  const modelAndPaper = (q) => {
    q.model((m) => m.line([5, 3], [5, 6]));
    q.layout("C-101", (p) => {
      p.line([1, 1], [2, 2]);
      p.circle([2, 5], 1, { id: "cloud" });
    });
  };

  const layered = layout.compare("new layers in model and paper space", (q) => {
    q.model((m) => m.layer("SURVEY", { color: 6 }, () => m.line([3, 4], [9, 2], { id: "border" })));
    q.layout("C-101", (p) =>
      p.layer("REVIEW", { color: 5 }, () => p.circle([2, 3], 1, { id: "item" })),
    );
  });

  await readBack(layered, "read model and paper layers");
  const reviseLayers = await fixture(layered);
  reviseLayers.compare("reapply model and paper layers", (q) => {
    q.model((m) => m.layer("SURVEY", () => m.line([2, 7], [4, 5], { id: "border" })));
    q.layout("C-101", (p) => p.layer("REVIEW", () => p.circle([3, 3], 2, { id: "item" })));
  });

  const sheet = layout.compare("model and layout marks", modelAndPaper);

  await readBack(sheet, "read model and layout marks");
  const sheetEdit = await fixture(sheet);
  sheetEdit.compare("model and layout replay", modelAndPaper);

  const moved = sheetEdit.compare("change space and replace by place", (q) => {
    q.model((m) => m.circle([1, 4], 2, { id: "cloud" }));
    q.layout("C-101", (p) => p.line([3, 2], [1, 7]));
  });

  await readBack(moved, "read moved addition");

  const layerBase = await fixture(toDWG(createDrawing().build()));

  const markup = layerBase.compare("register markup", (q) =>
    q.model((m) => m.layer("RED", { color: 1 }, () => m.line([0, 1], [3, 5], { id: "view" }))),
  );

  const redraw = await fixture(markup);

  const redrawn = redraw.compare("reuse layer and line", (q) =>
    q.model((m) => m.layer("RED", () => m.line([8, 1], [3, 5], { id: "view" }))),
  );

  await readBack(redrawn, "read previous layer");
  const tags = createDrawing();
  tags.block("TAG", {}, () => {
    tags.circle([0, 0], 1);
    tags.attribute("NO", [1, 1], { value: "2", height: 0.25 });
    tags.attribute("ID", [2, 3], { value: "A", height: 0.25 });
  });
  tags.block("PLAIN", {}, () => tags.line([0, 0], [2, 3]));
  tags.insert("TAG", [5, 5], { attributes: { NO: "7", ID: "D" } });
  tags.insert("TAG", [12, 8], { attributes: { NO: "9", ID: "Q" } });
  tags.insert("PLAIN", [3, 0]);
  const library = toDWG(tags.build());
  const tagged = await fixture(library);
  const [one, two, plain] = tagged.read.model.entities.map((e) => e.handle);

  const instances = (q) =>
    q.model((m) => {
      m.insert("PLAIN", [3, 4], { id: "symbol", scale: [2, 3], rotation: 30 });
      m.insert("PLAIN", [9, 2], { id: "second", scale: [1, 2] });
      m.point([2, 1]);
      m.line([1, 2], [3, 7], { id: "red", color: 1 });
      m.circle([7, 4], 1, { color: [127, 48, 20], transparency: 25 });
    });

  const placed = tagged.compare("add colored entities and block references", instances);
  await readBack(placed, "read new block references");
  const revisit = await fixture(placed);
  revisit.compare("reapply marked block references", instances);
  revisit.compare("remove marked block references");

  const copied = tagged.compare("copy attributes and allocate sequence ends", (q) => {
    q.copy([one, two, plain], { by: [1, 3], rotate: 90, about: [0, 0] });
    q.model((m) => m.line([3, 1], [5, 2]));
  });

  await readBack(copied, "read copied insert attributes");
  tagged.compare("rotate and scale attributes", (q) =>
    q.move([one], { about: [2, 1], scale: 1.5, rotate: 25, by: [3, 1] }),
  );
  tagged.compare("mirror block", (q) =>
    q.move([plain], {
      mirror: [
        [1, 1],
        [3, 8],
      ],
    }),
  );
  tagged.compare("erase block references", (q) => q.erase(one, two, plain));

  const updated = tagged.compare("change attribute text and pen", (q) =>
    q.change(one, { color: 4, attributes: { no: "17", ID: { replace: ["D", "F"] } } }),
  );

  await readBack(updated, "read revised attributes");
  reject(
    library,
    tagged.edit((q) => q.change(one, { attributes: { missing: "9" } })),
    "missing attribute",
  );

  const internal = tagged.read.blocks.find((b) => b.name === "PLAIN").entities[0].handle;
  const shared = tagged.read.blocks.find((b) => b.name === "TAG").entities[0].handle;
  tagged.compare("single-use block move", (q) =>
    q.move([internal], { by: [-1, 1], scale: 1.5, about: [0, 1] }),
  );
  tagged.compare("single-use block pen", (q) => q.change(internal, { color: 4 }));
  tagged.compare("single-use block erase", (q) => q.erase(internal));
  reject(
    library,
    tagged.edit((q) => q.copy([internal], { by: [1, 1] })),
    "copy from definition",
  );
  reject(
    library,
    tagged.edit((q) => q.change(shared, { color: 2 })),
    "shared definition",
  );
  const nested = createDrawing();
  nested.block("INNER", {}, () => nested.line([0, 0], [2, 3]));
  nested.block("OUTER", {}, () => nested.insert("INNER", [1, 1]));
  nested.insert("OUTER", [2, 2]);
  const nestedFile = toDWG(nested.build());
  const nestedEdit = await fixture(nestedFile);
  const inner = nestedEdit.read.blocks.find((b) => b.name === "INNER").entities[0].handle;
  reject(
    nestedFile,
    nestedEdit.edit((q) => q.erase(inner)),
    "nested definition",
  );

  const locked = createDrawing();
  locked.layer("KEEP", { locked: true }, () => locked.line([1, 5], [7, 2]));
  const lockedEdit = await fixture(toDWG(locked.build()));
  const lock = lockedEdit.read.model.entities[0].handle;
  lockedEdit.compare("move on locked layer", (q) => q.move([lock], { by: [4, 0] }));
  lockedEdit.compare("change on locked layer", (q) => q.change(lock, { color: 3 }));

  const dashed = createDrawing();
  dashed.linetype({ name: "FINE", pattern: [0.125, -0.0625] });
  dashed.line([2, 2], [3, 3], { linetype: "FINE" });
  const lines = await fixture(toDWG(dashed.build()));

  const dash = (q) =>
    q.model((m) =>
      m.line([0, 0], [2, 1], { linetype: "FINE", linetypeScale: 0.5, lineweight: 0.25 }),
    );

  const markedDash = await fixture(lines.compare("add using existing linetype", dash));
  markedDash.compare("reuse existing linetype", dash);
  lines.compare("layer using existing linetype", (q) =>
    q.model((m) =>
      m.layer("PIPE", { linetype: "FINE", lineweight: 0.18 }, () => m.circle([0, 1], 1)),
    ),
  );

  const originalLayer = start.compare("add weighted layer", (q) =>
    q.model((m) => m.layer("Survey", { color: 3, lineweight: 0.25 }, () => m.line([0, 1], [2, 2]))),
  );

  await readBack(originalLayer, "weighted layer read");

  const points = [
    [0, 0],
    [4, 6],
    [8, 0],
  ];

  const tapered = (q) =>
    q.model((m) =>
      m.polyline(points, false, {
        id: "taper",
        bulges: [0.5, -0.25],
        widths: [
          [1, 2],
          [2, 0],
        ],
        linetypeGeneration: true,
      }),
    );

  const cloud = (q) =>
    q.model((m) => m.polyline(points, true, { id: "cloud", bulges: [0.3, 0.3, 0.3], width: 0.25 }));

  const stroke = (q) =>
    q.model((m) => {
      m.line([1, 2], [3, 4], {
        id: "edge",
        linetype: "Continuous",
        lineweight: 0.35,
        linetypeScale: 2,
        color: 4,
      });
      m.circle([3, 5], 2, { id: "hole", linetype: "ByBlock", lineweight: "ByBlock" });
      m.arc([10, 2], 1, 25, 60, { lineweight: "Default" });
    });

  const paragraph = (q) =>
    q.model((m) =>
      m.paragraph("CHECK PIPE Ø", { at: [5, 2], height: 0.25, width: 2, id: "notes" }),
    );

  const placedNote = (q) =>
    q.model((m) =>
      m.paragraph("Pipe\\PSize", {
        at: [3, 4],
        height: 1.5,
        width: 12,
        align: "center",
        valign: "middle",
        rotation: 30,
        id: "label",
        lineSpacing: 1.5,
        lineSpacingStyle: "exactly",
        mask: { color: 3, offsetFactor: 1.25 },
        color: 5,
      }),
    );

  const unwrapped = (q) => q.model((m) => m.paragraph("Note", { at: [15, 5], height: 1 }));

  const masked = (q) =>
    q.model((m) =>
      m.paragraph("ABC Ø", { at: [15, 5], width: 6, height: 1, mask: true, rotation: 120 }),
    );

  const straight = (q) =>
    q.model((m) =>
      m.polyline(points, true, {
        bulges: [0, 0, 0],
        widths: [
          [0, 0],
          [0, 0],
          [0, 0],
        ],
      }),
    );

  const invalidSides = start.edit(tapered);
  invalidSides.additions.model[0].widths.pop();
  reject(original, invalidSides, "incomplete DWG width pairs");
  const invalidNote = start.edit(placedNote);
  invalidNote.additions.model[0].mask.offsetFactor = 12;
  reject(original, invalidNote, "invalid mask");

  for (const [label, draw] of Object.entries({
    tapered,
    cloud,
    straight,
    stroke,
    paragraph,
    placedNote,
    unwrapped,
    masked,
  })) {
    const bytes = start.compare("add " + label, draw);
    const prior = await fixture(bytes);
    const redo = prior.compare("replay " + label, draw);
    await readBack(redo, "marked " + label);
    const again = await fixture(redo);
    again.compare("drop " + label);
  }

  const mixture = (q) => {
    tapered(q);
    paragraph(q);
    cloud(q);
  };

  for (const compressed of [true, false]) {
    const sectionsOfCopy = sections.map((s, i) =>
      storeSection({
        ...s,
        compressed: s.name === "AcDb:AcDbObjects" ? compressed : i % 2 === 0,
        pageSize: 512 * (1 + (i % 3)),
      }),
    );

    const notes = storeSection({ ...extra, pageSize: 2048, compressed: false });
    notes.pages.reverse();

    const mixed = layoutFile([...sectionsOfCopy, notes], {
      header: {
        maintenanceVersion: 3,
        byte0C: 3,
        versionCode: 33,
        codePage: 30,
        buildNumbers: [7, 92, 135, 77],
      },
    });

    const open = await fixture(mixed);
    const edited = open.compare("mixed page sizes and modes " + compressed, mixture);
    const retained = readContainer(edited).sections.find((s) => s.id === notes.id);
    assert.deepEqual(retained.data, extra.data);
    assert.deepEqual(
      retained.pages.map((p) => p.startOffset),
      notes.pages.map((p) => p.startOffset),
    );
    const reread = await fixture(edited);
    reread.compare("reapply mixed " + compressed, mixture);
  }

  return projected;
}
