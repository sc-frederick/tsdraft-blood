import assert from "node:assert/strict";
import * as library from "../src/index.ts";
import permit, { xrefs as permitRefs } from "../examples/plan-set/set.ts";
import site from "../examples/site-plan.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import * as shower from "../examples/shower/shower.ts";
import { givenDrawings } from "../cli/src/worker/exports.ts";
import { textSizes, xrefSummaries, layoutSummaries } from "../cli/src/worker/summaries.ts";
import { cliListedAPI } from "./cli-listed.mjs";
import { requestBytes } from "./response.mjs";

function refuse() {
  assert.fail("Blood declined a listing");
}

function base(fields = {}) {
  return {
    format: 0,
    dxf: "R2018",
    units: "in",
    layers: [{ name: "0", color: 7 }],
    entities: [],
    ...fields,
  };
}

function insert(block) {
  return { kind: "insert", layer: "0", at: [0, 0], block };
}

function ref(name, attach = false, path = name + ".dwg") {
  return { name, attach, path };
}

function scales(api) {
  const sheets = [
    { viewports: [{ ratio: 240 }, { ratio: 0.75 }, { ratio: 240 }] },
    { viewports: [{ ratio: 12.125 }, { ratio: 10 }] },
  ];

  function check(...args) {
    assert.deepStrictEqual(api.textSizes(library, ...args, refuse), textSizes(library, ...args));
  }

  for (const units of ["in", "ft", "mm", "cm", "m"]) {
    for (const paper of ["in", "mm"]) {
      for (const issue of [undefined, "full", "half", "preview"]) {
        for (const ratio of [undefined, 240, 12, 1 / 3, 0, -2, 1e105, 1e-12]) {
          check(units, sheets, ratio, paper, paper === "mm" ? 2.75 : 3 / 32, issue);
        }
      }
    }
  }

  for (const minimum of [undefined, 0, -1, 1e-12, 1e99])
    check("m", sheets, 40, "mm", minimum, "half");
  check("unknown", [], undefined, "in", 1, undefined);
  check("unknown", sheets, undefined, "in", 1, undefined);
  check("in", [], undefined, "in", 0.1, undefined);
  check("in", sheets, 1, "cm", 1, undefined);
  check("in", [{ viewports: [{ ratio: 0 }] }], 1, "mm", 1, undefined);
}

function references(call, api) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function check(name, model, refs, stored = refs, options = {}) {
    const given = givenDrawings(library, model, refs, []);
    const expected = xrefSummaries(library, model, given);
    assert.deepStrictEqual(api.xrefSummaries(library, model, given, refuse), expected, name);
    const layouts = layoutSummaries(library, model);
    const standard = options.standard;

    const sizes =
      options.textSizes === false
        ? undefined
        : textSizes(
            library,
            model.units,
            layouts,
            options.ratio,
            standard?.paperUnits ?? options.paperUnits ?? "in",
            standard?.minTextHeight ?? options.minimum ?? 3 / 32,
            standard?.issueSize ?? options.issueSize,
          );

    const input = encoder.encode(
      JSON.stringify({ op: "listed", model, refs: stored, summaries: { layouts }, options }),
    );

    const output = requestBytes(call, "tsdraft_cli_listed", input, 65536, 64 << 20);
    assert.ok(output, name);
    assert.deepStrictEqual(
      JSON.parse(decoder.decode(output)),
      { xrefs: expected, ...(sizes !== undefined && { textSizes: sizes }) },
      name,
    );

    return expected;
  }

  check("permit", permit, permitRefs);

  for (const [name, drawing] of Object.entries({
    site,
    kitchen,
    shower: shower.default,
    surface: shower.makeShower(true),
  })) {
    check(
      name,
      drawing,
      {},
      {},
      { ratio: 48, standard: { paperUnits: "mm", minTextHeight: 2.75, issueSize: "half" } },
    );
  }

  const extra = base({ units: "cm" });
  const sheet = { name: "Sheet", paper: "ANSI A", viewports: [], entities: [insert("NOTE")] };

  const detail = base({
    units: "ft",
    xrefs: [ref("NOTE", true), ref("OVERLAY")],
    blocks: [
      { name: "Unused", entities: [insert("NOTE")] },
      { name: "Sub", entities: [insert("NOTE"), insert("note")] },
      { name: "Top", entities: [insert("SUB")] },
    ],
    entities: [insert("Top"), insert("top"), insert("Sub"), insert("NOTE"), insert("OVERLAY")],
    layouts: [sheet],
  });

  const host = base({
    xrefs: [ref("Main"), ref("Alias"), ref("Bad"), ref("Missing")],
    blocks: [{ name: "Never", entities: [insert("main")] }],
    entities: [insert("Main"), insert("MAIN")],
    layouts: [{ ...sheet, entities: [insert("Main")] }],
  });

  const file = { drawing: detail, xrefs: { note: extra, OVERLAY: extra } };
  const bad = base({ units: "mm", entities: [insert("UNDEFINED")] });
  const files = { main: file, Alias: detail, Bad: bad };
  const rows = check("nested and refused", host, files, files, { textSizes: false });
  assert.equal(rows[0].inserts, 4);
  assert.equal(rows[0].xrefs[0].inserts, 3);
  assert.equal(rows[0].xrefs[0].shown, true);
  assert.equal(rows[0].xrefs[1].shown, false);
  assert.equal(rows[1].xrefs[0].shown, false);
  assert.equal(rows[2].shown, false);
  assert.equal(rows[2].units, "mm");
  assert.equal(rows[3].units, null);

  check("path aliases", host, { Main: file, Alias: file }, { "Main.dwg": file, "Alias.dwg": file });
  check("name wins", host, { Main: extra }, { "Main.dwg": detail, main: extra });
  check(
    "shadowed name",
    base({
      blocks: [{ name: "Main", entities: [] }],
      xrefs: [ref("main")],
      entities: [insert("MAIN")],
    }),
    { MAIN: file },
  );
  check("name with no prototype", base({ xrefs: [ref("__proto__")] }), { ["__proto__"]: extra });

  let linked = extra;

  for (let i = 0; i < 18; i++) {
    linked = { drawing: base({ xrefs: [ref("NEXT", true)] }), xrefs: { NEXT: linked } };
  }

  check("attachment depth", host, { Main: linked });

  const many = {
    ...file,
    xrefs: {
      ...file.xrefs,
      ...Object.fromEntries(Array.from({ length: 4096 }, (_, i) => ["unset" + i, null])),
    },
  };

  check("lookup limit", host, { Main: many, Alias: file });
}

function guarded(installed) {
  let touched = false;
  const api = cliListedAPI(refuse);

  const skip = (lib, data) => {
    assert.equal(lib, library);

    return data;
  };

  const unreadable = {
    get entities() {
      touched = true;

      return [];
    },
    xrefs: [ref("X")],
    units: "in",
  };

  assert.equal(api.xrefSummaries(library, unreadable, new Map(), skip), unreadable);

  const layouts = [
    {
      get viewports() {
        touched = true;

        return [];
      },
    },
  ];

  assert.equal(api.textSizes(library, "in", layouts, 1, "in", 1, "full", skip), "in");
  assert.equal(touched, false);
  const drawing = base({ xrefs: [ref("X")] });
  const map = new Map();
  map.set({ ...drawing.xrefs[0] }, { errors: [], drawing: base(), nested: new Map() });
  // A key whose fields match is still a distinct object.
  assert.deepStrictEqual(
    installed.xrefSummaries(library, drawing, map, refuse),
    xrefSummaries(library, drawing, map),
  );

  const unsafe = new Map();
  Object.defineProperty(unsafe, "get", {
    get() {
      touched = true;

      return undefined;
    },
  });
  assert.equal(api.xrefSummaries(library, drawing, unsafe, skip), drawing);
  assert.equal(touched, false);

  const empty = cliListedAPI(() => undefined);
  assert.equal(empty.xrefSummaries(library, drawing, map, skip), drawing);
  assert.equal(empty.textSizes(library, "ft", [], 1, "in", 1, "full", skip), "ft");
}

export function checkCliListed(call) {
  const api = cliListedAPI(call);
  scales(api);
  references(call, api);
  guarded(api);
}
