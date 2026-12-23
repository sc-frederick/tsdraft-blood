import assert from "node:assert/strict";
import * as library from "../src/index.ts";
import { LEFT_OUT, without } from "../cli/src/omit.ts";
import { aboutEntity } from "../cli/src/worker/diagnostics.ts";
import { withPath } from "../cli/src/worker/errors.ts";
import { cliOmitAPI } from "./cli-omit.mjs";

const unexpected = () => assert.fail("expected a native recovery or diagnostic result");
const line = { kind: "line", layer: "0", from: [-3.25, 0], to: [5, 2.5] };
const circle = { kind: "circle", layer: "Hidden", center: [3, 4], radius: 1 };

const base = {
  format: 0,
  units: "in",
  dxf: "R2018",
  layers: [
    { name: "0", color: 7 },
    { name: "Hidden", color: 2, off: true, frozen: true, plot: false },
  ],
  entities: [line, circle],
};

const block = { name: "B", base: [0, 0], entities: [line, circle] };

const viewport = {
  corner: [1.2345678, 1],
  width: 5,
  height: 4,
  layer: "Hidden",
  center: [0, 0],
  ratio: 7.5,
};

const layout = {
  name: "A",
  paper: "ANSI A",
  entities: [line, circle],
  viewports: [viewport, { ...viewport, ratio: 0 }],
};

const found = (details, severity = "error") => ({
  severity,
  rule: "format",
  message: "test",
  ...details,
});

export function checkCliOmit(call) {
  let calls = 0;

  const api = cliOmitAPI((symbol, ...args) => {
    assert.equal(symbol, "tsdraft_cli_omit");
    calls++;

    return call(symbol, ...args);
  });

  function recover(drawing, paths) {
    const items = new Set(paths);
    const kept = api.without(drawing, items, LEFT_OUT, unexpected);
    const expected = without(drawing, items);
    assert.deepEqual(kept, expected);
    assert.equal(JSON.stringify(kept), JSON.stringify(expected));

    return kept;
  }

  function annotate(shown, diagnostics, referenced = {}) {
    const expected = [...diagnostics]
      .sort((a, b) => Number(a.severity === "warning") - Number(b.severity === "warning"))
      .map((d) => aboutEntity(library, shown, referenced, d));

    const result = api.linted(shown, referenced, diagnostics, LEFT_OUT, withPath, unexpected);
    assert.deepEqual(result, expected);

    return result;
  }

  const invalid = {
    ...base,
    entities: [null, line, circle],
    linetypes: [{}, {}],
    patterns: [1],
    linetypeScale: 2,
    textStyles: [null, {}],
    dimensionStyles: [1, 2],
    leaderStyles: {},
    tableStyles: [1],
    xrefs: [1, 2],
    blocks: [null, { ...block, attributes: [{ tag: "A" }, null] }, block],
    layouts: [{ ...layout, links: [null, {}] }, layout],
    extra: { name: "retained" },
  };

  const kept = recover(invalid, [
    "entities[0]",
    "layers[1]",
    "blocks[0]",
    "blocks[1].entities[0]",
    "blocks[1].attributes[1]",
    "blocks[2].attributes",
    "layouts[0].links[0]",
    "layouts[0].viewports[1]",
    "layouts[0].entities[1]",
    "layouts[1].entities",
    "layouts[1].links",
    "linetypes[1]",
    "linetypeScale",
    "patterns",
    "textStyles[0]",
    "dimensionStyles",
    "tableStyles",
    "xrefs[1]",
  ]);

  assert.equal(kept.entities[0], LEFT_OUT);
  assert.equal(kept.blocks[0].entities[0], LEFT_OUT);
  assert.equal(kept.layouts[0].entities[1], LEFT_OUT);
  assert.equal(kept.blocks[0].attributes[0], invalid.blocks[1].attributes[0]);
  assert.equal(kept.entities[1], line);
  assert.equal(kept.layers[0], invalid.layers[0]);
  assert.equal(kept.extra, invalid.extra);
  assert.equal(kept.tableStyles, invalid.tableStyles);
  assert.notEqual(kept.blocks[1], block);
  assert.notEqual(kept.layouts[1], layout);
  assert.notEqual(kept.entities, invalid.entities);

  recover(invalid, [
    "entities",
    "layers",
    "blocks",
    "layouts",
    "linetypes",
    "patterns",
    "xrefs",
    "textStyles",
    "leaderStyles",
  ]);
  recover(
    { layers: null, entities: {}, blocks: [{ attributes: null }], layouts: [{ links: false }] },
    [],
  );
  recover({ ...base, entities: [line, line], layouts: [layout] }, [
    "entities[01]",
    "layouts[1]",
    "layers[-1]",
  ]);
  const partial = { ...base, entities: [{ kind: "circle", layer: "0", radius: 1 }, line] };
  const issues = library.lint(partial);
  const paths = issues.flatMap((d) => (d.severity === "error" && d.item ? [d.item] : []));
  assert.deepEqual(paths, ["entities[0]"]);
  const shown = recover(partial, paths);
  const at = { file: "file:///tmp/my%20plan.ts", line: 4, column: 3 };
  const warning = found({ entity: 1, call: at, layer: "stale" }, "warning");
  const rows = annotate(shown, [warning, ...issues]);
  assert.equal(rows[0], issues[0]);
  assert.equal(rows.at(-1).call.file, "/tmp/my plan.ts");
  assert.equal(warning.call, at);
  assert.equal(warning.layer, "stale");

  const insert = {
    kind: "insert",
    layer: "0",
    block: "B",
    at: [10, 12],
    scale: [2, 1],
    rotation: 30,
  };

  const complete = {
    ...base,
    entities: [line, circle, insert],
    blocks: [block],
    layouts: [layout],
  };

  const unmatched = found({ entity: 0, block: "b" });

  const sorted = annotate(complete, [
    found({ entity: 1 }, "warning"),
    found({ viewport: 0, layout: "A" }),
    found({ viewport: 1, layout: "A" }),
    found({ entity: 1, layout: "A" }),
    found({ entity: 0, block: "B" }),
    found({ entity: 2 }),
    found({ entity: 2 }, "warning"),
    found({ entity: 0 }),
    unmatched,
    found({ entity: 10 }),
    found({}),
  ]);

  assert.ok(sorted.includes(unmatched));
  assert.equal(sorted[0].bounds.min[0], 3.734568 - 2.5);
  assert.equal(sorted[1].bounds, undefined);

  const { layer: _layer, ...bareViewport } = viewport;
  annotate({ ...base, layouts: [{ ...layout, viewports: [bareViewport] }] }, [
    found({ viewport: 0, layout: "A" }),
  ]);
  const nested = recover(complete, ["blocks[0].entities[0]", "layouts[0].entities[1]"]);
  annotate(nested, [
    found({ entity: 0, block: "B" }),
    found({ entity: 1, block: "B" }),
    found({ entity: 1, layout: "A" }),
    found({ entity: 0, layout: "A" }),
    found({ entity: 1 }),
  ]);
  const xref = { ...base, xrefs: [{ name: "B", path: "site.dwg" }], entities: [insert] };
  annotate(xref, [found({ entity: 0 })], { B: base });
  annotate(xref, [found({ entity: 0 })]);
  const builder = library.createDrawing();
  builder.text([2.25, 1], "SEE DETAIL", { height: 0.25, rotation: 15 });
  builder.polyline(
    [
      [0, 0],
      [4, 1],
      [5, 8],
    ],
    false,
  );
  builder.arc([1, 3], 5, 30, 125);
  builder.dimensionStyle({
    name: "D",
    textHeight: 0.125,
    arrowSize: 0.1,
    extensionOffset: 0.04,
    extensionBeyond: 0.08,
    textGap: 0.04,
    precision: 3,
  });
  builder.linearDimension([0, 0], [12, 0], [0, -1], { style: "D" });
  const model = builder.build();
  annotate(
    model,
    model.entities.map((_, entity) => found({ entity })),
  );

  let reads = 0;

  const dangerous = {
    ...base,
    get entities() {
      reads++;

      return [];
    },
  };

  const proxy = new Proxy(base, {
    ownKeys() {
      reads++;

      return [];
    },
  });

  const fallback = () => "fallback";

  for (const bad of [dangerous, proxy, { ...base, entities: Array(4) }]) {
    assert.equal(api.without(bad, new Set(), LEFT_OUT, fallback), "fallback");
    assert.equal(api.linted(bad, {}, issues, LEFT_OUT, withPath, fallback), "fallback");
  }

  const opaque = {
    toJSON() {
      reads++;
      throw Error("must never be serialized");
    },
  };

  const raw = api.without(
    { ...base, entities: [opaque, line], extra: opaque },
    new Set(["entities[0]"]),
    LEFT_OUT,
    unexpected,
  );

  assert.equal(raw.entities[0], LEFT_OUT);
  assert.equal(raw.extra, opaque);

  const getter = {
    get entity() {
      reads++;

      return 1;
    },
  };

  assert.equal(api.linted(base, {}, [getter], LEFT_OUT, withPath, fallback), "fallback");
  assert.equal(reads, 0);
  assert.equal(
    api.linted({ ...base, entities: [{ ...LEFT_OUT }] }, {}, issues, LEFT_OUT, withPath, fallback),
    "fallback",
  );
  const off = cliOmitAPI(() => undefined);
  assert.equal(off.without(base, new Set(), LEFT_OUT, fallback), "fallback");
  assert.equal(off.linted(base, {}, issues, LEFT_OUT, withPath, fallback), "fallback");
  assert.ok(calls >= 10);
}
