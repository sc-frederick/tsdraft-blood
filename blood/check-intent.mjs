// Differential checks for the parsed, authored drawing interface.
import { deepStrictEqual } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, checkIntent, fromJSON } from "../src/index.ts";
import sheet, { intent as site } from "../examples/site-plan.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-intent-"));
let count = 0;

const rect = (x, y, a, b) => [
  [x, y],
  [a, y],
  [a, b],
  [x, b],
];

const rule = { property: "LOT", footprints: ["House", "house"], distance: 5 };

function compare(name, model, request = { setbacks: [rule] }) {
  const input = JSON.stringify(model);
  const path = join(temp, "model.json");
  const intent = join(temp, "intent.json");
  writeFileSync(path, input);
  writeFileSync(intent, JSON.stringify(request));
  const expected = JSON.parse(JSON.stringify(checkIntent(fromJSON(input), request)));
  const file = count++ % 2 === 0;

  const { stdout, status, stderr } = spawnSync(binary, ["intent", intent, file ? path : "-"], {
    encoding: "utf8",
    input: file ? undefined : input,
    maxBuffer: 64 * 1024 * 1024,
  });

  if (status !== 0) throw Error(name + " (" + status + ") " + stderr);
  const found = JSON.parse(stdout);

  for (let i = 0; i < Math.max(found.length, expected.length); i++) {
    try {
      deepStrictEqual(found[i], expected[i]);
    } catch (error) {
      throw Error(name + " at warning " + i, { cause: error });
    }
  }
}

function parcel(lot, house) {
  const d = createDrawing();
  d.polyline(lot, true, { id: "lot" });
  d.polyline(house, true, { id: "House" });

  return d.build();
}

try {
  compare("site plan", sheet, site);
  compare(
    "moved residence",
    {
      ...sheet,
      entities: sheet.entities.map((e) =>
        e.id === "residence" ? { ...e, points: e.points.map(([x, y]) => [x - 20, y - 12]) } : e,
      ),
    },
    site,
  );
  const lot = rect(0, 0, 100, 100);
  const house = rect(2, 1, 95, 100);
  const normal = parcel(lot, house);
  compare("touching", normal);
  compare("all sides", normal, { setbacks: [{ ...rule, distance: [2, 6, 1, 0] }, rule] });
  compare("off property", parcel(lot, rect(-1, -1, 1, 1)));
  compare(
    "notch",
    parcel(
      [
        [0, 0],
        [100, 0],
        [100, 90],
        [50, 50],
        [0, 90],
      ],
      rect(5, 5, 95, 85),
    ),
  );
  compare(
    "acute",
    parcel(
      [
        [0, 0],
        [100, 100.1],
        [50, 50.050000000000004],
        [0, 100],
      ],
      rect(1, 60, 10, 70),
    ),
  );
  compare(
    "crossed",
    parcel(lot, [
      [0, 0],
      [90, 100],
      [80, 0],
      [0, 100],
    ]),
  );
  compare("same footprint", normal, { setbacks: [{ ...rule, footprints: ["lot"] }] });
  const d = createDrawing();
  d.line([0, 0], [8, 7], { id: "open" });
  d.polyline(lot, false, { id: "chain" });
  compare("wrong kinds", d.build(), {
    setbacks: [{ ...rule, property: "chain", footprints: ["open", "miss"] }],
  });

  for (const request of [
    null,
    [],
    { setbacks: false },
    {
      x: true,
      setbacks: [
        null,
        {},
        { ...rule, extra: 5, distance: [2] },
        { ...rule, distance: -1, footprints: [1] },
        { ...rule, property: "No", footprints: ["missing"] },
        rule,
      ],
    },
    { setbacks: Array(210).fill(null) },
    Object.fromEntries(Array.from({ length: 222 }, (_, i) => ["x" + i, 1])),
  ]) {
    compare("invalid", normal, request);
  }

  for (let i = 0; i < 24; i++) {
    const a = (i + 1) * 0.0137,
      offset = [0, 1e4, 1e8, 1e12][i % 4];

    const move = (points) =>
      points.map(([x, y]) => [
        offset + x * Math.cos(a) - y * Math.sin(a),
        offset + x * Math.sin(a) + y * Math.cos(a),
      ]);

    compare("turned " + i, parcel(move(lot), move(rect(5 - (i % 3) * 0.000001, 2, 95, 98))));
  }

  const circle = (n, r) =>
    Array.from({ length: n }, (_, i) => [
      r * Math.cos((i * 2 * Math.PI) / n),
      r * Math.sin((i * 2 * Math.PI) / n),
    ]);

  compare("large pair", parcel(circle(1000, 50), circle(1000, 20)));

  // Exhaust the shared work allowance over many cached reads of the same
  // profiles. Each outline still fits through the CLI's drawing validator.
  if (process.argv.includes("--dense")) {
    compare("work limit", parcel(circle(800, 1000), circle(48, 10)), {
      setbacks: Array(16).fill(rule),
    });
  }

  console.log("Intent matched TypeScript on " + count + " cases");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
