// Compare the public checker and standalone command on the same parsed
// values, including malformed input, order, duplicate keys and size limits.
import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkEdit } from "../src/index.ts";
import { LINEWEIGHTS } from "../src/linetypes.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-check-edit-"));
const path = join(temp, "edit.json");
let count = 0;
let problems = 0;

function raw(label, input) {
  const expected = checkEdit(JSON.parse(input));
  const file = count++ % 2 === 0;

  if (file) writeFileSync(path, input);

  const child = spawnSync(binary, ["check-edit", file ? path : "-"], {
    encoding: "utf8",
    input: file ? undefined : input,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (child.error) throw child.error;
  equal(child.status, 0, label + " " + child.stderr);
  deepStrictEqual(JSON.parse(child.stdout), expected, label);
  problems += expected.length;

  return expected;
}

const base = {
  format: 0,
  name: "R2-01_A",
  file: "Tower.dwg",
  sha256: "a1".repeat(32),
  statements: [],
};

const compare = (label, fields) => raw(label, JSON.stringify({ ...base, ...fields }));
const handle = "00000000000000bF";
const handles = [handle, "0"];
const change = (changes) => ({ kind: "change", handle, changes });
const layer = (changes) => ({ kind: "layer", name: "WALL", changes });
const viewport = (changes) => ({ kind: "viewport", handle, changes });
const xref = (changes) => ({ kind: "xref", name: "base", changes });
const move = (transform) => ({ kind: "move", handles, transform });
const copy = (transform) => ({ kind: "copy", handles, transform });

const points = [
  [0, 1],
  [2, 0],
];

const stretch = (window, by) => ({ kind: "stretch", handles, window, by });
const vertices = (ps, bulges) => ({ kind: "vertices", handle, points: ps, bulges });
const erase = { kind: "erase", handles };
const book = { file: "Books.dxf", handle: "bf", status: "unchanged" };
const frame = (changes) => ({ ...book, ...changes });

try {
  for (const value of [null, [], false, 1, "", {}]) raw("not an edit", JSON.stringify(value));
  deepStrictEqual(compare("minimal", {}), []);
  deepStrictEqual(
    compare("all statements and optional sections", {
      name: "_".repeat(64),
      units: "ft",
      ratio: 0.01,
      sheets: ["a.dwg", "😀".repeat(2048)],
      only: {
        layouts: ["", "Sheet"],
        areas: [
          [
            [1e40, 0],
            [0, -1e25],
          ],
        ],
      },
      workbooks: [book, frame({ file: "books.dxf", handle, status: "stale", note: "\tNew\n" })],
      statements: [
        erase,
        move({}),
        move({ rotate: -720 }),
        move({ rotate: 15, scale: 1e-6, about: [0, 0] }),
        copy({ mirror: points, by: [1e15, -1e15] }),
        copy({ scale: 1e6, about: [1, 3] }),
        { ...stretch(points, [1, 2]), extra: true },
        vertices(points, [-1e6, 1e6]),
        { ...vertices(points), extra: true },
        vertices(points, []),
        change({
          text: { replace: ["a", ""] },
          width: 0,
          height: 1e-15,
          boxHeight: 0,
          color: 256,
          layer: "A",
          linetype: "ByLayer",
          linetypeScale: 1,
          attributes: { TAG: "", Name: { replace: ["X", "Y"] } },
        }),
        change({ color: 0, lineweight: "ByBlock" }),
        change({ trueColor: 0xffffff, lineweight: "ByLayer" }),
        layer({
          on: false,
          frozen: true,
          plot: true,
          locked: false,
          lineweight: "Default",
          color: 255,
        }),
        viewport({
          corner: [0, 0],
          center: [3, 2],
          ratio: 240,
          on: true,
          freeze: [],
          thaw: ["A"],
          twist: 22,
          width: 5,
          height: 3,
        }),
        xref({ path: "" }),
        xref({ path: "a".repeat(32000) }),
        ...LINEWEIGHTS.map((n) => layer({ lineweight: Math.round(n * 100) })),
      ],
      revision: {
        number: "R",
        statements: [0, 0, 2],
        rowAdditions: ["@model/001", "@layout/🟡/1"],
      },
      additions: {
        model: [{}],
        layouts: { Sheet: [{}] },
        definitions: { layers: [], unknown: [{}] },
      },
    }),
    [],
  );

  compare("header order", {
    format: "0",
    name: "a.b",
    file: "",
    sha256: "F".repeat(64),
    units: "yd",
    sheets: {},
    workbooks: null,
    only: null,
    ratio: false,
    statements: {},
    revision: null,
    additions: [],
  });
  compare("lengths", {
    file: "😀".repeat(2048) + "a",
    name: "b".repeat(65),
    sheets: [""],
    sha256: "a".repeat(63),
    only: { layouts: [null] },
    ratio: 0.001,
  });

  for (const ratio of [
    Number.MIN_VALUE,
    -1e-8,
    1.25e-6,
    0,
    1e6,
    1e6 + 1,
    1e20,
    1e21,
    Number.MAX_VALUE,
    "240",
  ])
    compare("plot ratio", { ratio });

  for (const only of [
    { layouts: false },
    { areas: "a" },
    { areas: [[[]]] },
    { other: true },
    { ['quote"\\\t\n\x01\x7f']: 1 },
    { areas: [points], ["a".repeat(39) + "🚢"]: 0 },
  ])
    compare("read restriction", { only });

  for (const entry of [
    null,
    "abc",
    frame({ file: "x\0y" }),
    frame({ handle: "g" }),
    frame({ status: "stale", note: "\t\uFEFF\u00a0\u3000" }),
    frame({ status: "stale", note: "a".repeat(4097) }),
    frame({ note: null }),
    frame({ status: "new" }),
    frame({ handle }),
  ]) {
    compare("workbooks", { workbooks: [book, entry] });
  }

  compare("statement dispatch, handle accounting and geometry", {
    statements: [
      null,
      [],
      {},
      { kind: 1 },
      { kind: "other" },
      { kind: "copy" },
      { ...move(null), handles: ["X"] },
      { ...copy({ scale: -1 }), handles: ["a".repeat(17)] },
      { ...erase, handles: [""] },
      ...[
        null,
        [],
        { illegal: true },
        { by: [0, null] },
        { by: [2e15, 0] },
        { about: 0 },
        { rotate: false },
        { rotate: 2e15 },
        { rotate: 0.001 },
        { scale: null },
        { scale: 1.00001e6 },
        { scale: 1e-7 },
        { scale: 2 },
        { mirror: [] },
        {
          mirror: [
            [0, 0],
            [1e-200, 0],
          ],
        },
        { mirror: points, about: null, rotate: 1 },
        { mirror: points, rotate: 0 },
        { mirror: points, scale: 1 },
      ].map(move),
      stretch(),
      stretch(
        [
          [0, 0],
          [1, 0],
        ],
        [0, 1],
      ),
      stretch(points, ["x", 0]),
      stretch(points, [0, 0]),
      { kind: "vertices" },
      vertices(),
      vertices([[0, 0]]),
      vertices([null, null]),
      vertices(points, [1, 2, 3]),
      vertices(points, ["a"]),
      vertices(points, [-1000001]),
      { kind: "change" },
      { kind: "layer" },
      { kind: "viewport" },
      { kind: "xref" },
    ],
  });
  compare("entity changes", {
    statements: [
      null,
      [],
      {},
      { bad: true },
      { move: null },
      { text: null },
      { text: { unexpected: true } },
      { text: {} },
      { text: { replace: ["", ""] } },
      { text: { replace: ["a", false] } },
      { width: -1 },
      { width: 1e15 },
      { height: "1" },
      { height: 0 },
      { boxHeight: false },
      { attributes: [] },
      { attributes: {} },
      { attributes: { "": "" } },
      { attributes: { TAG: false } },
      { layer: "" },
      { color: 256.5 },
      { trueColor: 0x1000000 },
      { color: 0, trueColor: 1 },
      { linetype: 5 },
      { lineweight: 4 },
      { lineweight: "5" },
      { linetypeScale: null },
    ].map(change),
  });
  compare("layer, viewport and xref changes", {
    statements: [
      ...[
        {},
        { extra: 1 },
        { locked: 2 },
        { plot: "on" },
        { color: 0 },
        { color: 256 },
        { color: 1, trueColor: 3 },
        { lineweight: "ByLayer" },
        { lineweight: "ByBlock" },
        { trueColor: -1 },
      ].map(layer),
      ...[
        {},
        { zoom: 1 },
        { center: [1e15, 2] },
        { corner: {} },
        { height: 1e-12 },
        { width: 1e15 },
        { ratio: "1" },
        { twist: -1e15 },
        { on: 1 },
        { freeze: null },
        { thaw: ["", 0] },
      ].map(viewport),
      ...[[], {}, { path: null }, { path: "a".repeat(32001) }, { name: "a" }].map(xref),
      { ...layer({}), name: "😀".repeat(128) },
      { ...xref(null), name: "" },
    ],
  });

  for (const revision of [
    {},
    { number: "😀".repeat(33) },
    { number: "1", rowAdditions: {} },
    ...[
      "@model/",
      "@model/-1",
      "@model/1a",
      "@layout//1",
      "@layout/A/B/0",
      "@layout/A/1\n",
      null,
    ].map((id) => ({ number: "2", rowAdditions: [id] })),
    ...[0, [1], [0.5], [-1], [null], [0, 0]].map((statements) => ({ number: "2", statements })),
  ]) {
    compare("revision", { statements: [erase], revision });
  }

  for (const additions of [
    null,
    {},
    { model: [] },
    { model: [], layouts: {} },
    {
      model: [null],
      layouts: { A: 0, B: [1], C: null },
      definitions: { blocks: [false], ["😃".repeat(34)]: 2 },
    },
  ]) {
    compare("addition fields", { additions });
  }

  const prefix = JSON.stringify(base).slice(0, -1);
  raw(
    "duplicates and object-key order",
    prefix +
      ',"format":-0,"ratio":-0,"statements":[{"kind":"change","handle":"1","changes":{"bad":0,"10":true,"2":false}}],' +
      '"additions":{"model":[],"layouts":{"Z":null,"a":false,"9":true,"2":null,"Z":[0],"1":[],"a":[]},"definitions":{}}}',
  );
  raw("oversized JSON numbers", prefix + ',"ratio":1e400,"only":{"areas":[[[0,0],[0,-1e400]]]}}');

  // At 99 problems, the last statement can report two. Both later
  // sections are still checked after the statement loop stops.
  equal(
    compare("statement stop", {
      statements: [...Array(99).fill(null), { kind: "change" }, null],
      revision: {},
      additions: {},
    }).length,
    103,
  );
  compare("list limits", {
    sheets: Array(1001).fill("A"),
    workbooks: Array(1001).fill(null),
    only: { layouts: Array(10001).fill("") },
    statements: Array(100001).fill(null),
    revision: { number: "1", rowAdditions: Array(100001).fill("") },
  });
  compare("shared point and handle budget", {
    statements: [
      { kind: "erase", handles: Array(999999).fill("F") },
      vertices(points),
      move({}),
      vertices(null),
    ],
  });
  const names = Object.fromEntries(Array.from({ length: 10003 }, (_, i) => ["x" + i, ""]));
  compare("name, point, layer and addition limits", {
    only: { areas: Array(10001).fill(null) },
    statements: [
      change({ attributes: names }),
      viewport({ thaw: Object.keys(names) }),
      vertices(Array(100001).fill(null)),
    ],
    additions: {
      model: Array(100000).fill({}),
      layouts: { A: [null] },
      definitions: { X: [null, null] },
    },
  });

  const keys = Object.keys(names)
    .map((k) => JSON.stringify(k) + ":[]")
    .join(",");

  raw(
    "numeric keys precede names at the limit",
    prefix +
      ',"additions":{"model":[],"layouts":{' +
      keys +
      ',"10":false,"x9997":null,"x9996":1,"1":[],"x9996":[]},"definitions":{}}}',
  );

  const reversed = Array.from(
    { length: 10004 },
    (_, i) => JSON.stringify(String(10003 - i)) + ":[]",
  );

  raw(
    "smallest numeric keys survive the limit",
    prefix +
      ',"additions":{"model":[],"layouts":{},"definitions":{' +
      reversed.join(",") +
      ',"9999":[null],"10000":null,"0":null}}}',
  );
  deepStrictEqual(
    compare("inclusive list limits", {
      sheets: Array(1000).fill("a"),
      only: { layouts: Array(10000).fill("") },
      revision: { number: "A", statements: [0] },
      statements: [vertices(Array(100000).fill([0, 1]))],
      additions: { model: Array(100000).fill({}), layouts: {}, definitions: {} },
    }),
    [],
  );
  const long = "😀".repeat(1 << 19);
  equal(
    compare("text UTF-16 limit", {
      statements: [
        change({ text: long }),
        change({ text: long + "x" }),
        change({ text: { replace: [long + "y", ""] } }),
        change({ attributes: { A: { replace: ["x", long + "z"] } } }),
      ],
    }).length,
    3,
  );
  ok(problems > 100);
  console.log("check-edit matched " + count + " parsed edits and " + problems + " diagnostics");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
