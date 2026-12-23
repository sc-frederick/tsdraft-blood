import assert from "node:assert/strict";
import * as ts from "../src/index.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { additionsAPI } from "./additions-api.mjs";
import { leaderTargets } from "../src/picture-marks.ts";

export function checkAdditionsAPI(call) {
  const decoder = new TextDecoder();
  const hits = new Map();

  const api = additionsAPI((symbol, input, ...args) => {
    assert.equal(symbol, "tsdraft_additions");
    const result = call(symbol, input, ...args);

    if (result?.length > 4) {
      const { op } = JSON.parse(decoder.decode(input));
      hits.set(op, (hits.get(op) ?? 0) + 1);
    }

    return result;
  });

  function match(op, ...args) {
    const expected = ts[op](...args);
    const before = hits.get(op) ?? 0;
    const actual = api[op](...args);
    assert.equal(hits.get(op), before + 1, op + " ran in Blood");
    assert.deepStrictEqual(actual, expected, op);

    return actual;
  }

  for (const code of [0, 319, 320, 329.5, 330, 369, 370, 389, 390, 399, 400, 480, 481, 482, 1005])
    match("refersBy", code);

  const raw = new TextEncoder().encode('{"op":"refersBy","code":330}');
  assert.equal(call("tsdraft_additions", raw, 3, true), undefined);
  const size = call("tsdraft_additions", raw, 4, true);
  assert.equal(size.length, 4);
  const needed = new DataView(size.buffer, size.byteOffset, 4).getUint32(0, true);
  assert.equal(needed, '{"value":true}'.length);
  assert.equal(decoder.decode(call("tsdraft_additions", raw, needed, true)), '{"value":true}');

  const records =
    "0\r\nSECTION\r\n2\r\n TABLES \r\n0\n DIMSTYLE \n5\nA\n105\n00b\n0\nENDSEC\n0\nEOF\n";

  match("drawnRecords", records);
  match("drawnRecords", "0\nLINE\n5\n 00a \n1\nraw value  \n0\nNEXT\n2\n");
  match(
    "addedBlocks",
    { blocks: [{ handle: "00a" }] },
    { blocks: [{ handle: "A" }, { handle: "b" }, { handle: "000b" }, {}] },
  );

  match("addedBlocks", { blocks: [] }, { blocks: Array(6002).fill({ handle: "1A" }) });

  const sameRead = {
    get blocks() {
      return assert.fail("read its own blocks");
    },
  };

  assert.deepStrictEqual(api.addedBlocks(sameRead, sameRead), []);

  for (const irregular of ["0\nX\nnot-a-code\nY", "0\nY\n5\nß", "0\nY\n1.25\n1"]) {
    assert.deepStrictEqual(api.drawnRecords(irregular), ts.drawnRecords(irregular));
  }

  for (const seed of [0n, 15n, 255n, 0xffffffffffffffffn, 1n << 85n]) {
    for (const appid of [undefined, "45"]) {
      for (const dictionary of [undefined, "67"]) {
        const file = {
          record: () => appid,
          root: "1",
          entries: (d) =>
            d === "1" ? new Map([["TSDRAFT", dictionary]]) : new Map([["job", "20"]]),
        };

        match("planRecord", { handseed: seed }, file, "job");
      }
    }
  }

  const d = ts.createDrawing({ units: "in" });
  d.layer("A-NOTE", { color: 2 }, () => d.line([0, 0], [100, 0]));
  d.block("TREE", {}, () => d.circle([0, 0], 2));
  d.layer("A-NOTE", () => d.insert("TREE", [5, 5]));
  d.layout("Sheet1", { paper: "ANSI B" }, () => {});
  const source = ts.toDXF(d.build());
  match("drawnRecords", source);
  const read = readDXFNow(source, { geometry: true });
  const file = api.readAdditionsFile(read);
  assert.equal(hits.get("readAdditionsFile"), 1);
  const ref = ts.readAdditionsFile(read);
  assert.equal(file.handseed, ref.handseed);

  for (const [kind, name] of [
    ["LAYER", "a-note"],
    ["BLOCK_RECORD", "tree"],
    ["STYLE", "standard"],
    ["LTYPE", "bylayer"],
    ["LAYER", ""],
    ["LAYER", "missing"],
  ])
    assert.equal(file.record(kind, name), ref.record(kind, name));

  for (const name of [undefined, "sheet1", "missing"])
    assert.equal(file.space(name), ref.space(name));

  for (const dict of ["?ROOT", "?IMAGEDEF", "?TABLESTYLE", "missing"])
    assert.deepStrictEqual(file.entries(dict), ref.entries(dict));

  for (const handseed of ["0", undefined, "BAD-KEY", "1"]) {
    const bad = { ...read, header: { ...read.header, handseed } };
    assert.throws(
      () => ts.readAdditionsFile(bad),
      (e) => {
        assert.throws(() => api.readAdditionsFile(bad), { name: e.name, message: e.message });

        return true;
      },
    );
  }

  const build = (draw) =>
    ts.editDrawing({ file: "firm.dxf", sha256: read.sha256, name: "job" }, draw).build(read);

  function verify(edit, into = file) {
    const plan = match("planAdditions", read, edit, into);

    for (const t of plan.transplants) assert.ok(plan.spaces[t.space].records.includes(t.record));

    for (const item of plan.classes) assert.ok(plan.spaces.some((s) => s.records.includes(item)));
    const added = match("addedOf", read, edit, into);

    for (const s of added.spaces)
      for (const e of s.entities) {
        if (e.mark) assert.equal(e.mark, added.marks.get(e.handle));
        assert.equal(leaderTargets.get(e), plan.marked.get(e.handle)?.target);

        if (e.kind === "text")
          assert.equal(s.census.texts.find((t) => t.handle === e.handle)?.at, e.at);
      }

    return plan;
  }

  const line = build((e) =>
    e.model((m) => {
      m.layer("A-NOTE", () => m.text([4, 10], "NOTE", { height: 2, align: "center", id: "Note" }));
      m.layer("A-REVS", { color: 6 }, () => m.line([0, 0], [5, 5]));
    }),
  );

  verify(line);
  const dwg = api.readAdditionsFile({ ...read, fileFormat: "dwg" });
  verify(line, dwg);
  const seen = [];

  const observed = verify(line, {
    ...file,
    writes: (drawing) => {
      seen.push(drawing);

      return undefined;
    },
  });

  assert.equal(observed.spaces[0].drawing, seen[1]);
  assert.equal(observed.spaces[0].drawing.entities[0], line.additions.model[0]);
  const missing = { ...file, space: () => undefined };
  assert.throws(() => api.planAdditions(read, line, missing), {
    name: "EditError",
    message: "The file has no model space",
  });
  const failure = new Error("entry callback");
  let lookups = 0;
  assert.throws(
    () =>
      api.planAdditions(read, line, {
        ...file,
        entries() {
          lookups++;
          throw failure;
        },
      }),
    (e) => e === failure,
  );
  assert.equal(lookups, 1);

  verify(
    build((e) =>
      e.model((m) => {
        m.block("TAG", {}, () => m.attribute("NO", [0, 0], { value: "A", height: 1 }));
        m.layer("A-NOTE", () => m.insert("TAG", [3, 4], { attributes: { NO: "A-1" }, id: "tag" }));
      }),
    ),
  );
  verify(
    build((e) =>
      e.model((m) => {
        m.dimensionStyle({
          name: "DIMS",
          textHeight: 2,
          arrowhead: "closed-filled",
          arrowSize: 1,
          extensionOffset: 0.5,
          extensionBeyond: 1,
          textGap: 0.5,
          scale: 1,
          precision: 1,
        });
        m.layer("A-NOTE", () => m.linearDimension([0, 0], [8, 0], [0, -5], { style: "DIMS" }));
      }),
    ),
  );
  match("planAdditions", read, line, file, new Map([["note", "1A"]]));
  verify(
    build((e) => {
      const style = { name: "NOTES", textHeight: 0.1, arrowSize: 0.1, landing: 0.2, gap: 0.05 };
      e.model((m) => {
        m.leaderStyle(style);
        m.layer("A-NOTE", () => {
          m.leader("M", { style: "NOTES", at: [10, 10], to: [5, 5], target: "t1" });
          m.insert("TREE", [20, 20], { id: "t1" });
        });
      });
      e.layout("Sheet1", (p) => {
        p.leaderStyle(style);
        p.layer("A-NOTE", () => p.leader("P", { style: "NOTES", at: [3, 3], to: [2, 2] }));
      });
    }),
  );
  verify(
    build((e) => {
      const draw = (m) =>
        m.layer("A-NOTE", () => {
          m.image("maps/aerial.png", [0, 0], { pixels: [40, 30], width: 4 });
          m.underlay("details.pdf", [4, 5], { pageSize: [12, 7] });
        });

      e.model(draw);
      e.layout("Sheet1", draw);
    }),
  );
  assert.ok(hits.get("fileNames") >= 2);
  assert.ok(hits.get("marks") >= 6);
  let state = 0x2abc;

  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return state;
  };

  for (let trial = 0; trial < 20; trial++) {
    const handles = () => ({
      blocks: Array.from({ length: next() % 11 }, () => ({
        handle: "0".repeat(next() % 4) + (next() % 24).toString(16),
      })),
    });

    match("addedBlocks", handles(), handles());
    match("planRecord", { handseed: BigInt(next()) << BigInt(next() % 96) }, file, "job");
  }
}
