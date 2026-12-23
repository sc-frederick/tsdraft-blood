import assert from "node:assert/strict";
import { createDrawing, dxfEditor, toDXF } from "../src/index.ts";

// The authoring API draws independent hatches. Link each of its loops to
// the corresponding closed polyline, in both directions in the DXF.
async function associative(island = false) {
  const d = createDrawing({ units: "in" });

  const loops = [
    [
      [0, 0],
      [9, 0],
      [9, 4],
      [0, 4],
    ],
  ];

  if (island)
    loops.push([
      [2, 1],
      [2, 3],
      [4, 3],
      [4, 1],
    ]);

  for (const points of loops) d.polyline(points, true);
  d.hatch(
    loops.map((points) => ({ points })),
    { pattern: { spacing: 0.5, angle: 30 } },
  );
  const raw = toDXF(d.build());
  const before = await dxfEditor.read(Buffer.from(raw));
  const handles = before.model.entities.map((e) => e.handle);
  const hatch = handles.pop();
  const start = raw.indexOf("AcDbHatch\r\n");
  assert.ok(start > 0);
  let lines = raw.slice(0, start);
  let fill = raw.slice(start).replace("\r\n71\r\n0\r\n", "\r\n71\r\n1\r\n");

  for (const line of handles) {
    const header = "LWPOLYLINE\r\n5\r\n" + line + "\r\n";
    assert.ok(lines.includes(header));
    lines = lines.replace(
      header,
      header + "102\r\n{ACAD_REACTORS\r\n330\r\n" + hatch + "\r\n102\r\n}\r\n",
    );
    fill = fill.replace("\r\n97\r\n0\r\n", "\r\n97\r\n1\r\n330\r\n" + line + "\r\n");
  }

  const file = Buffer.from(lines + fill);
  const read = await dxfEditor.read(file);
  const entity = read.model.entities.at(-1);
  assert.ok(entity.associative);
  assert.deepEqual(
    entity.loops.map((loop) => loop.boundaries),
    handles.map((h) => [h]),
  );

  return { file, read, line: handles[0], hole: handles[1], hatch };
}

export async function links(compare, refuse, plan) {
  const { file, read, line, hatch } = await associative();
  const move = { by: [2, -3], scale: 1.25, rotate: 32, about: [1, 2] };
  const both = [line, hatch];
  compare("move linked hatch", file, read, (e) => e.move(both, move));

  const right = {
    window: [
      [8, -1],
      [11, 7],
    ],
    by: [2, 1],
  };

  compare("stretch linked hatch", file, read, (e) => e.stretch(both, right));
  compare("stretch whole linked hatch", file, read, (e) =>
    e.stretch(both, {
      window: [
        [-1, -1],
        [11, 7],
      ],
      by: [2, 1],
    }),
  );

  const padded = Buffer.from(
    file
      .toString()
      .replace("\r\n71\r\n1\r\n91\r\n", "\r\n71\r\n  001  \r\n91\r\n")
      .replace("\r\n97\r\n1\r\n330\r\n", "\r\n97\r\n  001  \r\n330\r\n"),
  );

  assert.notDeepEqual(padded, file);
  compare("detach padded hatch counts", padded, await dxfEditor.read(padded), (e) =>
    e.copy([hatch], move),
  );
  const two = await associative(true);
  const outer = [two.hatch, two.line];
  compare("stretch perimeter, leaving island untouched", two.file, two.read, (e) =>
    e.stretch(outer, right),
  );
  compare("copy without island detaches both loops", two.file, two.read, (e) =>
    e.copy(outer, move),
  );
  compare("copy all loops", two.file, two.read, (e) => e.copy([...outer, two.hole], move));
  refuse(
    two.file,
    two.read,
    plan(two.read, (e) => e.move(outer, move)),
  );
  compare("erase linked hatch", file, read, (e) => e.erase(hatch));
  compare("erase hatch and boundary", file, read, (e) => e.erase(...both));
  compare("erase hatch and move boundary", file, read, (e) => {
    e.move([line], move);
    e.erase(hatch);
  });

  for (const h of [line, hatch]) {
    refuse(
      file,
      read,
      plan(read, (e) => e.move([h], move)),
    );
    refuse(
      file,
      read,
      plan(read, (e) => e.stretch([h], right)),
    );
    compare("copy one side of association " + h, file, read, (e) => e.copy([h], move));
  }

  refuse(
    file,
    read,
    plan(read, (e) => e.erase(line)),
  );
  refuse(
    file,
    read,
    plan(read, (e) => {
      e.move([line], move);
      e.move([hatch], move);
    }),
  );

  for (const handles of [both, [hatch, line]]) {
    const copied = compare("copy both sides " + handles.join(","), file, read, (e) =>
      e.copy(handles, move),
    );

    const result = await dxfEditor.read(copied);
    const added = result.model.entities.slice(2);
    const source = added.find((e) => e.kind === "polyline");
    const fill = added.find((e) => e.kind === "hatch");
    assert.deepEqual(fill.loops[0].boundaries, [source.handle]);
    compare("move copied linked hatch", copied, result, (e) =>
      e.move([fill.handle, source.handle], { by: [3, 0] }),
    );
  }
}

export async function media(compare, refuse, plan) {
  const d = createDrawing({ units: "in" });
  d.line([0, 0], [9, 8]);
  d.layout("Sheet1", { paper: "ANSI B" }, () => {});
  const source = Buffer.from(toDXF(d.build()));
  const read = await dxfEditor.read(source);

  const image = (m) =>
    m.image("maps/aerial.png", [0, 0], { pixels: [40, 30], width: 4, id: "aerial" });

  const page = (m) => m.underlay("details.pdf", [4, 5], { pageSize: [12, 7], id: "detail" });

  const draw = (e) => {
    e.model((m) => {
      image(m);
      page(m);
    });
    e.layout("Sheet1", (m) => {
      m.image("maps\\aerial.png", [1, 1], { pixels: [40, 30], width: 8, id: "key" });
      m.underlay("details.pdf", [8, 2], { pageSize: [12, 7], id: "table" });
    });
  };

  compare("add one image", source, read, (e) => e.model(image));
  compare("add one PDF", source, read, (e) => e.model(page));
  const placed = compare("share image and PDF across model and paper", source, read, draw);
  const after = await dxfEditor.read(placed);
  assert.deepEqual(
    after.images.map((entry) => entry.images),
    [2],
  );
  assert.deepEqual(
    after.underlays.map((entry) => entry.underlays),
    [2],
  );
  compare("replace placed files", placed, after, draw);
  const removed = compare("remove media placements", placed, after);
  const empty = await dxfEditor.read(removed);
  assert.equal(empty.images[0].images, 0);
  assert.equal(empty.underlays[0].underlays, 0);
  compare("reuse retained definitions", removed, empty, draw);
  compare("new edit shares media", placed, after, draw, "overlay");
  compare(
    "same image name with different path",
    placed,
    after,
    (e) => e.model((m) => m.image("other/aerial.png", [1, 1], { pixels: [40, 30], width: 4 })),
    "other",
  );
  compare(
    "same image path with different pixels",
    placed,
    after,
    (e) => e.model((m) => m.image("maps/aerial.png", [1, 1], { pixels: [80, 60], width: 4 })),
    "other",
  );
  compare(
    "same PDF name with different path",
    placed,
    after,
    (e) => e.model((m) => m.underlay("new/details.pdf", [1, 1], { pageSize: [10, 10] })),
    "other",
  );

  const handles = after.model.entities
    .filter((e) => e.kind === "image" || e.kind === "underlay")
    .map((e) => e.handle);

  compare(
    "mixed new and existing definitions",
    placed,
    after,
    (e) => {
      e.model((m) => {
        page(m);
        image(m);
        m.underlay("details.pdf", [9, 5], { page: "2", pageSize: [10, 8] });
        m.image("new/aerial.png", [12, 6], { pixels: [88, 90], width: 1.5 });
        m.image("new/aerial.png", [13, 1], { pixels: [88, 90], width: 2.5 });
      });
    },
    "mixed",
  );
  compare("same basename across spaces", source, read, (e) => {
    e.model((m) => {
      image(m);
      page(m);
    });
    e.layout("Sheet1", (m) => {
      m.image("other/aerial.png", [8, 8], { pixels: [120, 140], width: 3 });
      m.underlay("other/details.pdf", [5, 7], { pageSize: [9, 7] });
    });
  });
  compare("move placement between spaces", placed, after, (e) => e.layout("Sheet1", image));
  compare("replace type of marked placement", placed, after, (e) =>
    e.model((m) => m.line([1, 2], [5, 8], { id: "aerial" })),
  );

  const erased = compare(
    "remove media by handle",
    placed,
    after,
    (e) => e.erase(...handles),
    "other",
  );

  const missing = await dxfEditor.read(erased);
  refuse(erased, missing, plan(missing, draw));
  compare("drop previously erased placements", erased, missing);

  const changed = compare(
    "change image color",
    placed,
    after,
    (e) => e.change(handles[0], { color: 3 }),
    "other",
  );

  const manual = await dxfEditor.read(changed);
  refuse(changed, manual, plan(manual, draw));
  compare("replay with explicit image erasure", changed, manual, (e) => {
    e.erase(handles[0]);
    draw(e);
  });
  refuse(
    placed,
    after,
    plan(after, (e) => e.copy(handles, { by: [2, 3] }), "other"),
  );
}

// Old 2D polylines own a separate record per vertex. Their copies assign
// handles to those records after all top-level additions have been numbered.
export async function polylines(compare, refuse, plan) {
  const d = createDrawing({ units: "in" });
  d.line([-2, -2], [-1, -1]);

  const raw = toDXF(d.build()).replace(
    /(\$HANDSEED\r\n5\r\n)[0-9A-F]+/,
    (_, prefix) => prefix + "F10",
  );

  const start = raw.indexOf("\r\n0\r\nLINE\r\n", raw.indexOf("ENTITIES\r\n"));
  const owner = raw.slice(start).match(/\r\n330\r\n([0-9A-F]+)\r\n/)[1];
  const end = raw.indexOf("0\r\nENDSEC\r\n", start);
  const main = "F00";

  const record = (kind, id, parent, ...groups) => [
    [0, kind],
    [5, id],
    [330, parent],
    [100, "AcDbEntity"],
    [8, 0],
    ...groups,
  ];

  const vertex = (id, x, y, ...groups) =>
    record(
      "VERTEX",
      id,
      main,
      [100, "AcDbVertex"],
      [100, "AcDb2dVertex"],
      [10, x],
      [20, y],
      [30, 0],
      ...groups,
      [70, 0],
    );

  const records = [
    record(
      "POLYLINE",
      main,
      owner,
      [100, "AcDb2dPolyline"],
      [66, 1],
      [10, 0],
      [20, 0],
      [30, 1.5],
      [70, 1],
      [40, 0.125],
      [41, 0.25],
    ),
    vertex("F01", 0, 0, [42, 0.125]),
    vertex("F02", 8, 0, [40, 1], [41, 0.5]),
    vertex("F03", 8, 6),
    vertex("F04", 0, 6),
    record("SEQEND", "F05", main),
  ]
    .flat(2)
    .join("\r\n");

  const bytes = Buffer.from(raw.slice(0, end) + records + "\r\n" + raw.slice(end));
  const read = await dxfEditor.read(bytes);
  assert.ok(read.model.entities.at(-1).heavy);
  const line = read.model.entities[0].handle;
  const transform = { by: [3, 6], scale: 1.75, rotate: 20, about: [1, 0] };
  compare("move heavy polyline", bytes, read, (e) => e.move([main], transform));
  compare("mirror heavy polyline", bytes, read, (e) =>
    e.move([main], {
      mirror: [
        [1, 1],
        [1, 2],
      ],
    }),
  );
  compare("stretch heavy arc", bytes, read, (e) =>
    e.stretch([main], {
      window: [
        [6, -2],
        [10, 2],
      ],
      by: [1, 2],
    }),
  );
  compare("stretch whole heavy polyline", bytes, read, (e) =>
    e.stretch([main], {
      window: [
        [-1, -1],
        [10, 9],
      ],
      by: [1, 2],
    }),
  );

  const points = [
    [0, 0],
    [7, 0],
    [8, 5],
    [0, 5],
  ];

  compare("replace heavy vertices", bytes, read, (e) => e.vertices(main, { points }));
  compare("replace heavy bulges", bytes, read, (e) =>
    e.vertices(main, { points, bulges: [0, 0.1, 0, -0.35] }),
  );
  refuse(
    bytes,
    read,
    plan(read, (e) => e.vertices(main, { points: points.slice(0, 3) })),
  );
  compare("change vertex pens", bytes, read, (e) => e.change(main, { color: 2, lineweight: 25 }));
  compare("erase heavy sequence", bytes, read, (e) => e.erase(main));

  const copied = compare("copy heavy sequence and add", bytes, read, (e) => {
    e.copy([main, line], transform);
    e.model((m) => m.circle([9, 9], 1));
  });

  const result = await dxfEditor.read(copied);
  const last = result.model.entities.filter((e) => e.heavy).at(-1);
  assert.notEqual(last.handle, main);
  compare("erase copied sequence", copied, result, (e) => e.erase(last.handle), "other");

  // A level 3D polyline has world-space vertices even if the header faces down.
  const level = [
    record(
      "POLYLINE",
      main,
      owner,
      [100, "AcDb3dPolyline"],
      [66, 1],
      [10, 0],
      [20, 0],
      [30, 0],
      [70, 8],
      [210, 0],
      [220, 0],
      [230, -1],
    ),
    ...points.map(([x, y], i) =>
      record(
        "VERTEX",
        "F0" + (i + 1),
        main,
        [100, "AcDbVertex"],
        [100, "AcDb3dPolylineVertex"],
        [10, x],
        [20, y],
        [30, 12],
        [70, 32],
      ),
    ),
    record("SEQEND", "F05", main),
  ]
    .flat(2)
    .join("\r\n");

  const world = Buffer.from(raw.slice(0, end) + level + "\r\n" + raw.slice(end));
  const flat = await dxfEditor.read(world);
  compare("move level 3D polyline", world, flat, (q) => q.move([main], { by: [2, 3] }));
  compare("copy level 3D polyline", world, flat, (q) =>
    q.copy([main], { rotate: 30, about: [1, 1] }),
  );
  compare("mirror level 3D polyline", world, flat, (q) =>
    q.mirror(
      [main],
      [
        [1, 0],
        [1, 10],
      ],
    ),
  );
  compare("edit level 3D polyline", world, flat, (q) =>
    q.vertices(main, { points: [[1, 0], ...points.slice(1)] }),
  );
  refuse(
    world,
    flat,
    plan(flat, (q) => q.vertices(main, { points, bulges: [0.5, 0, 0] })),
  );
}

export async function leaders(compare, refuse, plan) {
  const d = createDrawing({ units: "in" });
  d.text([5, 4], "NORTH", { align: "center", height: 1 });

  const raw = toDXF(d.build()).replace(
    /(\$HANDSEED\r\n5\r\n)[0-9A-F]+/,
    (_, prefix) => prefix + "FF0",
  );

  const first = await dxfEditor.read(Buffer.from(raw));
  const note = first.model.entities[0].handle;
  const start = raw.indexOf("TEXT\r\n5\r\n" + note + "\r\n", raw.indexOf("ENTITIES\r\n"));
  const owner = raw.slice(start).match(/\r\n330\r\n([0-9A-F]+)\r\n/)[1];
  const end = raw.indexOf("0\r\nENDSEC\r\n", start);
  const leader = "F00";

  const record = [
    [0, "LEADER"],
    [5, leader],
    [330, owner],
    [100, "AcDbEntity"],
    [8, 0],
    [100, "AcDbLeader"],
    [3, "Standard"],
    [71, 1],
    [72, 0],
    [73, 0],
    [74, 0],
    [75, 1],
    [40, 1],
    [41, 3],
    [76, 2],
    [10, 0],
    [20, 0],
    [30, 0],
    [10, 5],
    [20, 4],
    [30, 0],
    [340, note],
    [211, 1],
    [221, 0],
    [231, 0],
    [212, 1],
    [222, 2],
    [232, 0],
    [213, 2],
    [223, 0],
    [233, 0],
  ]
    .flat()
    .join("\r\n");

  const linked = raw
    .slice(0, end)
    .replace(
      "TEXT\r\n5\r\n" + note + "\r\n",
      (prefix) => prefix + "102\r\n{ACAD_REACTORS\r\n330\r\n" + leader + "\r\n102\r\n}\r\n",
    );

  const bytes = Buffer.from(linked + record + "\r\n" + raw.slice(end));
  const read = await dxfEditor.read(bytes);
  assert.equal(read.model.entities[1].note, note);
  const both = [leader, note];
  const move = { by: [1, 2] };
  compare("move leader with note", bytes, read, (e) => e.move(both, move));
  compare("copy leader with note", bytes, read, (e) => e.copy(both, move));
  compare("copy leader note first", bytes, read, (e) => e.copy([note, leader], move));
  compare("erase leader only", bytes, read, (e) => e.erase(leader));
  compare("erase leader and note", bytes, read, (e) => e.erase(...both));

  const turn = { rotate: 28, about: [2, 1] };
  const scale = { scale: 1.2, about: [2, 1] };
  refuse(
    bytes,
    read,
    plan(read, (e) => e.move(both, turn)),
  );
  refuse(
    bytes,
    read,
    plan(read, (e) => e.copy(both, scale)),
  );

  const alone = record
    .replace("\r\n73\r\n0\r\n", "\r\n73\r\n3\r\n")
    .replace("340\r\n" + note + "\r\n", "");

  const free = Buffer.from(raw.slice(0, end) + alone + "\r\n" + raw.slice(end));
  const single = await dxfEditor.read(free);
  compare("rotate and scale unlinked leader", free, single, (e) =>
    e.move([leader], { ...turn, ...scale }),
  );
  compare("copy unlinked leader", free, single, (e) => e.copy([leader], turn));

  for (const h of both) {
    refuse(
      bytes,
      read,
      plan(read, (e) => e.move([h], move)),
    );
    refuse(
      bytes,
      read,
      plan(read, (e) => e.copy([h], move)),
    );
  }

  refuse(
    bytes,
    read,
    plan(read, (e) => e.erase(note)),
  );
  compare("stretch justified text by alignment", Buffer.from(raw), first, (e) =>
    e.stretch([note], {
      window: [
        [4.99, 3.99],
        [5.01, 4.01],
      ],
      by: [1, 1],
    }),
  );
  compare("leave justified text in place", Buffer.from(raw), first, (e) =>
    e.stretch([note], {
      window: [
        [-1, -1],
        [1, 1],
      ],
      by: [1, 1],
    }),
  );
}

export async function history(compare) {
  const d = createDrawing({ units: "in" });
  d.line([3, 1], [4, 1]);
  const source = Buffer.from(toDXF(d.build()));
  const read = await dxfEditor.read(source);

  const first = compare("history seed", source, read, (e) =>
    e.model((m) => m.circle([1, 1], 3, { id: "ring" })),
  );

  const written = await dxfEditor.read(first);
  const handle = written.model.entities.at(-1).handle;
  const previous = "  1\r\nring\r\n  2\r\n" + handle + "\r\n";

  const repeat = Buffer.from(
    first.toString().replace(previous, previous + "  1\r\nanother\r\n  2\r\n" + handle + "\r\n"),
  );

  const old = await dxfEditor.read(repeat);
  assert.equal(old.edits[0].additions.length, 2);
  compare("only first history id owns a repeated handle", repeat, old, (e) =>
    e.model((m) => m.circle([1, 1], 5, { id: "RING" })),
  );

  const changed = compare(
    "review change",
    first,
    written,
    (e) => e.move([handle], { by: [1, 0] }),
    "review",
  );

  compare(
    "move a changed addition after dropping its id",
    changed,
    await dxfEditor.read(changed),
    (e) => e.move([handle], { by: [-3, 2] }),
  );
}
