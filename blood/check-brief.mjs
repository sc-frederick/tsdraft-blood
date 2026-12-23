import assert from "node:assert/strict";
import { relative } from "node:path";
import { brief, BRIEF_DIAGNOSTICS } from "../cli/src/brief.ts";
import { diagnosticsOf, checkOutput } from "../cli/src/brief-check.ts";
import { programResult, renderResult, LOG_LIMIT } from "../cli/src/brief-mcp.ts";
import { PNG_SKIPPED } from "../cli/src/brief-constants.ts";
import { briefAPI } from "./brief.mjs";

function decline() {
  assert.fail("Expected Blood to project the report");
}

function output(name, extra = {}) {
  return {
    name,
    svg: "/root/" + name + ".svg",
    png: "/root/" + name + ".png",
    pngError: null,
    ...extra,
  };
}

export function checkBrief(call) {
  const done = { brief: 0, check: 0, diagnostics: 0, program: 0, images: 0, render: 0 };
  let retries = 0;
  const decoder = new TextDecoder();

  const api = briefAPI((symbol, input, ...args) => {
    assert.equal(symbol, "tsdraft_brief");
    const wire = decoder.decode(input);
    assert(!wire.includes("private image bytes"));
    assert(!wire.includes("unrelated geometry"));
    const bytes = call(symbol, input, ...args);
    assert.ok(bytes?.length);

    if (bytes.length === 4) retries++;
    else done[JSON.parse(wire).op]++;

    return bytes;
  });

  function compare(state, code = 0, cwd = "/root") {
    const expected = brief(state, code, cwd);
    const before = done.brief;
    const actual = api.brief(state, code, cwd, relative, decline);
    assert.equal(done.brief, before + 1);
    assert.deepEqual(actual, expected);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected));

    if (state.drawing) {
      assert.equal(actual.extents, state.drawing.extents);
      assert.equal(actual.counts, state.drawing.counts);
      assert.equal(actual.omitted, state.drawing.omitted);
    }

    if (state.typescript && "error" in state.typescript)
      assert.equal(actual.typescript, state.typescript);

    return actual;
  }

  const empty = {
    svg: null,
    png: null,
    pngError: null,
    pdf: null,
    pdfError: null,
    layouts: [],
    view: null,
    changes: null,
    pngFonts: [],
  };

  const base = {
    ok: true,
    file: "/root/plan.ts",
    ms: 0.125,
    log: "",
    outputs: empty,
    diagnostics: [],
    error: null,
    drawing: null,
  };

  const minimal = compare(base);
  assert.equal(minimal.success, true);

  for (const key of ["layouts", "xrefs", "omitted", "log", "error", "typescript", "pdf"])
    assert(!Object.hasOwn(minimal, key));

  for (const file of ["/root", "/root/..sibling/file", "/outside/other.ts", "./input.ts"]) {
    compare(
      {
        ...base,
        file,
        ok: false,
        error: { name: "Exit", message: "failed", file: null, line: null, column: null },
      },
      1,
    );
  }

  const callSite = { file: "/root/main.ts", line: 8, column: 2 };

  const error = {
    name: "Output",
    message: "could not write",
    file: "/root/io.ts",
    line: null,
    column: null,
  };

  const diagnostic = {
    severity: "warning",
    rule: "image",
    message: "a warning",
    call: callSite,
    caller: { ...callSite, file: "/other/a.ts" },
    xref: "frame",
    layout: "A",
    viewport: 0,
    block: "note",
    entity: 0,
    kind: "text",
    id: "a",
    layer: "0",
    item: "entities[0]",
    bounds: { min: [-1.000001, 0.000001], max: [-0.000001, 1.999999] },
  };

  compare({
    ...base,
    diagnostics: [
      { ...diagnostic, viewport: -0, entity: -0, id: "-0", call: { ...callSite, line: -0 } },
    ],
  });

  const diagnostics = Array.from({ length: BRIEF_DIAGNOSTICS + 2 }, (_, i) => ({
    ...diagnostic,
    message: "warning " + i,
  }));

  diagnostics.push(
    { rule: "line", severity: "error", message: "first" },
    { rule: "image", severity: "error", message: "second" },
  );

  const drawing = {
    units: "ft",
    extents: { min: [1, 2], max: [10, 20] },
    counts: { entities: 100, layers: 2 },
    omitted: [],
    blocks: ["unrelated geometry"],
    layouts: [
      { name: "A", paper: "ARCH D", viewports: [{ data: "unrelated geometry" }] },
      { name: "B", paper: "ANSI A", viewports: [] },
    ],
    xrefs: [
      { name: "PLAN", shown: true, xrefs: [{ name: "AREA", shown: false, xrefs: [] }] },
      { name: "KEY", shown: true, xrefs: [] },
    ],
  };

  const outputs = {
    ...empty,
    ...output("model", { png: null, pngError: PNG_SKIPPED }),
    layouts: [
      output("blank", { blank: true }),
      output("missing", { png: null, pngError: "out of memory" }),
      output("one", { pngSize: { width: 800, height: 600 } }),
    ],
    view: output("detail"),
    changes: { ...output("edits"), layouts: [output("E1"), output("E2")] },
    pdf: "/etc/file.pdf",
    dxfError: "",
    drawingJson: "/root/sheet.json",
    drawingJsonError: null,
  };

  const typescript = {
    ok: false,
    diagnostics: [
      ...diagnostics.map((d) => ({
        severity: "message",
        message: d.message,
        code: "TS001",
        ...callSite,
      })),
      { severity: "error", code: "TS2345", file: "/root/a.ts", message: "bad call" },
      { severity: "error", code: "TS9999", message: "bad config" },
    ],
  };

  const full = {
    ...base,
    diagnostics,
    drawing,
    outputs,
    typescript,
    error,
    log: "  \uFEFFlog 📐\t ",
  };

  const made = compare(full, 2);
  assert.equal(made.diagnostics[0].message, "first");
  assert.equal(made.typescript.diagnostics[0].message, "bad call");
  assert.equal(made.more, 4);
  assert.equal(made.pictures[0].shows, "view");
  assert.equal(made.pictures.at(-1).shows, "layout blank");
  assert.equal(made.log, "log 📐");

  compare({ ...base, typescript: { ok: false, error: "missing compiler" } });
  compare({ ...base, drawing: { ...drawing, layouts: [], xrefs: [], omitted: undefined } });
  compare({ ...base, diagnostics: [{ ...diagnostic, bounds: { min: [-0, 0], max: [-0, 0] } }] });

  for (const log of [" \t\n", "a".repeat(1500), "𝄞" + "b".repeat(1499), "多".repeat(1501)])
    compare({ ...base, log });

  for (const extra of [
    output("skipped", { pngError: PNG_SKIPPED, png: null }),
    { pdfError: "PDF" },
    { drawingJsonError: "json" },
    { dxfError: "DXF" },
    { dxf: "/root/out.dxf" },
    { svg: null, pngError: "invisible" },
    { layouts: [output("no", { png: null, pngError: "broken" })] },
  ])
    compare({ ...base, outputs: { ...empty, ...extra } });

  const logs = [
    "",
    "help with no diagnostics",
    "ignored\r\n  note before\n",
    "error TS12: \n  indented\n    detail  \n \t\nno match\n\u00a0continued\n",
    "a(b)/x.ts(0003,0004): warning TS014: first\r\n  chain\r\nmessage TS2: global\n",
    "error TS90: this (1,2): error TS5: is a file\nerror TS1: ok\r\n",
    "(1,1): error TS1: no file\nfile(,1): error TS1: missing\nfoo(1,1): note TS1: unknown",
    "d.ts(1,2): error TS3: broken\rmessage\nmessage TS4: x\u2028y\nwarning TS2: continued\r",
    "x(12345678901234567890,001): error TS3345: 🔧\n   also: a \uFEFF",
    "📐" + "z".repeat(1999),
    "x".repeat(9999),
    "  warning TS9: indent\nerror TS1: m\n\uFEFFline\n\u2000\u202fnext\u2009\n",
    "file(" + "(".repeat(3000) + "2,3): warning TS99: many brackets\n",
    "file(" + "9".repeat(320) + ",4): error TS5: huge",
    "t.ts(1,1): message TS777: note\n".repeat(220),
  ];

  for (const output of logs) {
    assert.deepEqual(api.diagnosticsOf(output, decline), diagnosticsOf(output));

    for (const code of [0, 1, 2]) {
      const expected = checkOutput(output, code, "7.0");
      const result = api.checkOutput(output, code, "7.0", decline);
      assert.deepEqual(result, expected);
      assert.equal(JSON.stringify(result), JSON.stringify(expected));
    }
  }

  for (const log of [
    "",
    " \n\t ",
    "👓" + "x".repeat(LOG_LIMIT - 1),
    "\x7f\u000e\b\f" + "😀".repeat(LOG_LIMIT),
  ]) {
    for (const value of [
      { json: '{ "score": 1.00, "text":"😺" }' },
      { error: { kind: "Error", message: "not found", line: 0, column: 2 } },
      { json: "null" },
    ]) {
      const program = { ...value, images: ["private image bytes", "image two"] };
      assert.deepEqual(api.programResult(program, log, decline), programResult(program, log));
    }
  }

  function render(run, code, images) {
    const seen = [];

    const answer = run(
      made,
      code,
      images,
      (path) => {
        seen.push(path);

        return seen.length % 2
          ? null
          : { type: "image", data: "private image bytes", mimeType: "image/png" };
      },
      decline,
    );

    return { seen, answer };
  }

  for (const code of [0, 1, 2])
    for (const images of [0, 1, 2, 8])
      assert.deepEqual(render(api.renderResult, code, images), render(renderResult, code, images));

  // On a post-read refusal the host must not read any PNG twice.
  const refused = briefAPI((symbol, input, ...args) =>
    JSON.parse(decoder.decode(input)).op === "render" ? undefined : call(symbol, input, ...args),
  );

  const replay = (made, code, images, read) =>
    refused.renderResult(made, code, images, read, renderResult);

  assert.deepEqual(render(replay, 1, 2), render(renderResult, 1, 2));
  const trap = new Error("PNG reader failed");
  assert.throws(
    () =>
      api.renderResult(
        made,
        1,
        2,
        () => {
          throw trap;
        },
        decline,
      ),
    (e) => e === trap,
  );
  assert.throws(() => api.brief({ ...base, file: null }, 1, "/root", relative, brief), TypeError);
  assert.throws(() => api.diagnosticsOf(null, diagnosticsOf), TypeError);

  for (const [key, count] of Object.entries(done)) assert.ok(count > 0, key);
  assert.ok(retries > 0);
  const fallback = briefAPI(() => undefined);
  assert.deepEqual(fallback.brief(full, 2, "/root", relative, brief), made);
  assert.deepEqual(
    fallback.diagnosticsOf("error TS123: test", diagnosticsOf),
    diagnosticsOf("error TS123: test"),
  );
}
