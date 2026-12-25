// Pack, install and exercise the local variant outside the checkout. No
// registry, source imports, native library or optional PNG renderer needed.
// --native takes the archive with the addon and the standalone command inside,
// and --platform the addon's own package from pack.mjs --platform.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { pack, packPlatform } from "./pack.mjs";

const root = dirname(import.meta.dirname);
const native = process.argv.includes("--native");
const platform = process.argv.includes("--platform");
const tarballs = [await pack({ native }), ...(platform ? [packPlatform()] : [])];
const project = mkdtempSync(join(tmpdir(), "tsdraft-blood-consumer-"));
const installed = join(project, "node_modules/tsdraft");
const write = (file, text) => writeFileSync(join(project, file), text);
const read = (file) => readFileSync(join(project, file), "utf8");
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: project, encoding: "utf8" });

function checkCommand(manifest) {
  const executable = join(project, "node_modules/.bin/tsdraft-blood");
  const folder = join(installed, "blood");
  assert.equal(manifest.bin.tsdraft, "cli/dist/cli.js");
  assert.equal(existsSync(executable), native);
  assert.equal(existsSync(join(folder, "tsdraft-blood")), native);
  assert.equal(existsSync(join(folder, "resvg")), false);
  assert.equal(existsSync(join(folder, "module-host.mjs")), native);
  assert.equal(existsSync(join(folder, "reader-host.mjs")), native);
  assert.equal(existsSync(join(folder, "execute-host.mjs")), native);
  assert.equal(existsSync(join(folder, "execute-program.mjs")), native);

  if (!native) {
    assert.equal(manifest.bin["tsdraft-blood"], undefined);

    return;
  }

  assert.equal(manifest.bin["tsdraft-blood"], "blood/tsdraft-blood");
  const bytes = readFileSync(executable);
  assert.equal(bytes.subarray(0, 4).toString("ascii"), "\x7fELF");
  assert.ok(bytes.equals(readFileSync(join(root, "blood/dist/tsdraft-blood"))));

  for (const file of [
    "page.html",
    "mark.svg",
    "fonts/JetBrainsMono-Regular.ttf",
    "fonts/OFL.txt",
  ]) {
    const source = readFileSync(join(root, "cli/assets", file));
    assert.ok(readFileSync(join(folder, file)).equals(source), file);
  }

  // Only the trusted program test here gives its child a path to Node.
  // Confirm the installed runtime can load inside node_modules.
  execFileSync(process.execPath, [join(root, "blood/check-mcp-execute.mjs"), executable], {
    cwd: project,
    stdio: "inherit",
  });

  // Start the data commands from outside the build tree with an empty path.
  for (const name of ["command", "render-command", "mcp-transport", "dev-command"]) {
    execFileSync(process.execPath, [join(root, "blood", "check-" + name + ".mjs"), executable], {
      cwd: project,
      env: { ...process.env, PATH: "" },
      stdio: "inherit",
    });
  }
}

function checkCalls() {
  const calls = read("calls").split("\n");
  assert.ok(!calls.includes("tsdraft_drawing_r12"), "TypeScript wrote R12 DXF");
  assert.ok(!calls.includes("tsdraft_author"), "TypeScript built the line");
  assert.ok(calls.includes("tsdraft_output"), "Blood wrote the DXF and PDF");
}

try {
  write("package.json", JSON.stringify({ private: true, type: "module" }));
  run(
    "npm",
    "install",
    "--offline",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--omit=optional",
    ...tarballs,
  );
  assert.match(read("node_modules/tsdraft/blood/THIRD-PARTY-NOTICES.txt"), /Sun Microsystems/);
  const manifest = JSON.parse(read("node_modules/tsdraft/package.json"));
  const original = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(manifest.private, true);
  checkCommand(manifest);
  assert.equal(manifest.exports["."].types, original.exports["."].types);
  assert.equal(manifest.exports["."].default, original.exports["."].default);

  for (const [name, entry] of Object.entries(original.exports)) {
    if (name !== ".") assert.deepEqual(manifest.exports[name], entry);
  }

  copyFileSync(new URL("./package-trace.mjs", import.meta.url), join(project, "trace.mjs"));
  write(
    "plan.ts",
    `import "./trace.mjs";
import { createDrawing, type Drawing } from "tsdraft";
const d = createDrawing({ dxf: "R12" }).line([0, 0], [3, 4]);
for (let i = 0; i < 500; i++) d.line([i / 100, 5], [i / 100, 6]);
const drawing: Drawing = d.build();
export default drawing;
`,
  );

  // Blood answers a drawing with this much text in tables, and TypeScript the plain ones.
  write(
    "set.ts",
    `import "./trace.mjs";
import { createDrawing } from "tsdraft";
const d = createDrawing();
for (let i = 0; i < 500; i++) d.line([i / 100, 5], [i / 100, 6]);
const rows = Array.from({ length: 900 }, (_, i) => ["P" + i, "PANEL " + (i % 9), String(i), "NOTE", "A"]);
d.tableStyle({ name: "S", textHeight: 0.1 }).table({ style: "S", at: [9, 9], columns: [1, 1, 1, 1, 1], rows });
for (let i = 0; i < 9; i++) {
  d.layout("S" + i, { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([1, 1], 6, 6, { center: [3, 3], ratio: 1 });
  });
}
export default d.build();
`,
  );

  if (native) {
    const reply = JSON.parse(
      run(
        join(project, "node_modules/.bin/tsdraft-blood"),
        "render",
        "plan.ts",
        "--input",
        "module",
        "--out",
        "from-module",
        "--drawing-json",
      ),
    );

    assert.equal(reply.ok, true, JSON.stringify(reply.error));
    assert.equal(JSON.parse(readFileSync(reply.outputs.drawingJson, "utf8")).dxf, "R12");
    assert.ok(existsSync(reply.outputs.svg));
  }

  write(
    "consumer.ts",
    `import drawing from "./plan.ts";
import * as api from "tsdraft";
import { wasmEngine } from "tsdraft/wasm";
import { createSession } from "tsdraft/node";
import { toPNG } from "tsdraft/png";
const dxf: string = api.toDXF(drawing);
const fromBytes = async (bytes: Uint8Array): Promise<typeof api> => {
  const engine = await wasmEngine(bytes);
  const json = engine.toJSON(drawing);
  const dxf: string = engine.dxfJSON(json);
  const dwg: Uint8Array = engine.dwgJSON(json);
  const standard: string = engine.standardJSON(json,{files:"{}"});
  const svg: string = engine.svgJSON(json, {view:[0,0,1,2],ink:[3,2,1],plotTransparency:true});
  const diagnostics: ReturnType<typeof api.lint> = engine.lintJSON(json);
  const labels: ReturnType<typeof api.inspectText> = engine.inspectTextJSON(json);
  const dimensions: ReturnType<typeof api.inspectDimensions> = engine.inspectDimensionsJSON(json);
  const pdf: Uint8Array = engine.plotJSON(json, {title: "A", layouts: ["A"], compress:true, plotTransparency:true});
  return engine;
};
// @ts-expect-error R12 layer names cannot contain spaces.
const bad = () => api.createDrawing({ dxf: "R12" }).layer("A WALL");
export { createSession, toPNG, fromBytes, dxf };
`,
  );

  for (const module of ["nodenext", "preserve"]) {
    write(
      "tsconfig.json",
      JSON.stringify({
        compilerOptions: {
          module,
          types: [],
          strict: true,
          noEmit: true,
          allowImportingTsExtensions: true,
        },
        files: ["consumer.ts"],
      }),
    );
    run(process.execPath, join(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json");
  }

  run(
    process.execPath,
    "--input-type=module",
    "-e",
    `
    import assert from "node:assert/strict";
    import { writeFileSync } from "node:fs";
    import { dxf } from "./consumer.ts";
    import drawing from "./plan.ts";
    import set from "./set.ts";
    import * as api from "tsdraft";
    import * as original from "./node_modules/tsdraft/dist/index.js";
    assert.deepEqual(Object.keys(api), Object.keys(original));
    assert.equal(dxf, original.toDXF(drawing));
    assert.equal(api.toDXF(set), original.toDXF(set));
    assert.deepEqual(api.lint(set), original.lint(set));
    assert.deepEqual(api.toPDF(set), original.toPDF(set));
    const files = [["readDXF", new TextEncoder().encode(api.toDXF(set)), 1536], ["readDWG", api.toDWG(set), 128]];
    for (const [read, bytes, kilobytes] of files) {
      assert.ok(bytes.length > kilobytes * 1024, read + " of a file that Blood reads");
      assert.deepEqual(await api[read](bytes), await original[read](bytes));
    }
    assert.equal(api.toSVG(drawing), original.toSVG(drawing));
    const indirect = { ...drawing, get entities(){return drawing.entities;} };
    assert.equal(api.toSVG(indirect), original.toSVG(drawing));
    assert.equal(api.leaderArrowheadInfo("open"), original.leaderArrowheadInfo("open"));
    assert.ok(api.createDrawing() instanceof api.DrawingBuilder);
    assert.ok(new api.DrawingBuilder() instanceof original.DrawingBuilder);
    assert.deepEqual(await api.readDXF(dxf), await original.readDXF(dxf));
    async function* chunks() {
      const bytes = new TextEncoder().encode(dxf);
      yield bytes.subarray(0, 13);
      yield bytes.subarray(13);
    }
    assert.deepEqual(await api.readDXF(chunks()), await original.readDXF(chunks()));
    const plan = api.createDrawing();
    plan.line([0, 0], [4, 5]);
    plan.layout("A", { paper: "ANSI A" }, () => { plan.circle([1, 1], 0.25); plan.rect([1, 1], 2, 3); });
    const sheet = plan.build();
    assert.equal(api.toDXF(sheet), original.toDXF(sheet));
    // An accessor stays with the general writer and its binary DXF adapter.
    const version = { get version() { return "R2018"; } };
    assert.equal(api.toDXF(sheet,version), original.toDXF(sheet,version));
    const dwg = api.toDWG(sheet);
    assert.deepEqual(dwg, original.toDWG(sheet));
    // TypeScript writes a drawing with a getter, and Blood only compresses its pages.
    const lazy = { ...sheet, get entities(){return sheet.entities;} };
    assert.deepEqual(api.toDWG(lazy),dwg);
    assert.deepEqual(await api.readDWG(dwg), await original.readDWG(dwg));
    for (const extension of ["dwg", "dxf"]) {
      const binary = extension === "dwg";
      const bytes = binary ? dwg : new TextEncoder().encode(api.toDXF(sheet));
      writeFileSync("input." + extension, bytes);
      const options = {geometry: true, fieldText: true, olePictures: true};
      const result = await (binary ? original.readDWG : original.readDXF)(bytes, options);
      writeFileSync(extension + ".json", JSON.stringify({read: result}));
      const editor = binary ? api.dwgEditor : api.dxfEditor;
      const read = await editor.read(bytes);
      assert.deepEqual(read, await (binary ? original.dwgEditor : original.dxfEditor).read(bytes));
      const change = api.editDrawing({ name: "revision", file: "a." + extension, sha256: read.sha256 },
        (edit) => edit.model((model) => model.layer("0", () => model.line([2, 3], [4, 5])))).build(read);
      const key = binary ? "editDWG" : "editDXF";
      const expected = original[key](bytes, change, read);
      assert.deepEqual(editor.edit(bytes, change, read), expected);
      assert.deepEqual(api[key](bytes, change, read), expected);
      // Reads not made by this editor use the ordinary record path.
      const external = await (binary ? original.dwgEditor : original.dxfEditor).read(bytes);
      assert.deepEqual(api[key](bytes, change, external), expected);
    }
    assert.deepEqual(api.toPDF(sheet), original.toPDF(sheet));
    const pictures = [api.toSVG(sheet, { layout: "A" })];
    // These workers prepare the image before the optional rasterizer and
    // summarize its pixels afterwards. Exercise both without native addons.
    const worker = (name) => import("./node_modules/tsdraft/cli/dist/" + name + ".js");
    const batch = await worker("worker/drawing-set");
    const other = { ...api, toSVG: (_, options) => "foreign " + (options.layout ?? "model") };
    const external = batch.drawingPictures(other, sheet, {}, true);
    assert.equal(external.model, "foreign model");
    assert.equal(external.layouts[0].svg, "foreign A");
    const alone = batch.drawingPictures(api, sheet, {}, false);
    assert.deepEqual(alone, { model: original.toSVG(sheet, { margin: 0 }), layouts: [] });
    // The picture of the model alone keeps the blocks a drawing inherits.
    const doors = api.createDrawing();
    doors.block("DOOR", {}, () => doors.line([0, 0], [50, 50]));
    doors.insert("DOOR", [5, 5]);
    const { blocks, ...own } = doors.build();
    const heir = Object.assign(Object.create({ blocks }), own);
    assert.equal(batch.drawingPictures(api, heir, {}, false).model, original.toSVG(heir, { margin: 0 }));
    const warnings = await worker("worker/diagnostics");
    other.inspectText = () => [{ rule: "custom", message: "used caller's library", severity: "warning" }];
    assert.equal(warnings.textWarnings(other, sheet, {}, false)[0].rule, "custom");
    const { without, LEFT_OUT } = await worker("omit");
    const kept = without(sheet, new Set(["entities[0]"]));
    assert.equal(kept.entities[0], LEFT_OUT);
    assert.equal(kept.layouts[0].entities[0], sheet.layouts[0].entities[0]);
    const summary = {
      ok: true, file: "/tmp/test/plan.ts", ms: 0.125, log: "", diagnostics: [], error: null, drawing: null,
      outputs: { svg:null, png:null, pngError:null, pdf:null, pdfError:null, layouts:[], view:null, changes:null, pngFonts:[] },
    };
    // The command's small steps are the repo's own modules, with the library's parts imported alone.
    const compiled = (name) => import(${JSON.stringify(pathToFileURL(join(root, "cli/dist")).href)} + "/" + name + ".js");
    const checkWorker = async (source, method, ...args) => {
      const before = await compiled(source);
      const after = await worker(source);
      assert.deepEqual(after[method](...args), before[method](...args));
    };
    await checkWorker("brief", "brief", summary, 0, "/tmp");
    await checkWorker("brief-check", "checkOutput", "site.ts(4,7): error TS1002: Unterminated string literal.", 1, "7.0");
    await checkWorker("brief-mcp", "programResult", { json: '{"sheets":4}', images:[] }, "ok");
    await checkWorker("xref-areas", "together", null, [[[1,1], [2,2]]], 2);
    const names = await worker("sheet-names");
    const taken = new Set();
    assert.equal(names.layoutFile("X", "A", taken), "X.layout-A");
    assert.equal(names.layoutFile("X", "a", taken), "X.layout-a-2");
    const workbook = { file: "plan.ts", handle: "00ad" };
    const frame = { kind: "ole-frame", object: { kind: "workbook", linked: false } };
    await checkWorker("workbook-key", "workbookKey", workbook);
    await checkWorker("workbooks", "hasWorkbook", { model: { entities: [frame] }, layouts: [], blocks: [] });
    await checkWorker("workbooks", "workbookViews", "plan.ts", new Map(), { entities: [], capped: false });
    const { WorkbookReviews } = await worker("workbooks");
    const review = new WorkbookReviews();
    review.add("change", ["A-1"], [{ ...workbook, status: "stale" }]);
    assert.equal(review.needsCrop("A-1", { ...workbook, handle: "AD" }), true);
    assert.equal(review.needsCrop("A-1", { ...workbook, handle: "BE" }), false);
    const fonts = await worker("fonts");
    const fontData = (await import("node:fs")).readFileSync(fonts.SHIPPED.file);
    assert.equal(fonts.familyName(fontData), fonts.SHIPPED.face);
    assert.equal(fonts.capHeight(fontData), 0.73);
    assert.equal(fonts.shippedCap(), 0.73);
    await checkWorker("font-choice", "systemCap", "Arial", "Liberation Sans", 0.72, false);
    await checkWorker("font-choice", "projectFace", "Notes", "notes.ttf", 0.72, undefined);
    const chosen = new Map([["Notes", { family: "Notes", face: "Notes", file: "a.ttf", capHeight: 0.73 }]]);
    const label = '<text font-family="Notes">Plot</text>';
    await checkWorker("fonts", "pictureFaces", label, chosen);
    await checkWorker("fonts", "pngFonts", ["Notes", "Other"], label, chosen);
    await checkWorker("fonts", "pdfFiles", chosen);
    const { pngInput } = await worker("png-input");
    const svg = [pictures[0], 128, [], 0.7];
    assert.deepEqual(pngInput(...svg), (await compiled("png-input")).pngInput(...svg));
    const { sheetCoverage } = await worker("sheet-coverage");
    const pixels = new Uint8Array(48 * 32 * 4).fill(255);
    pixels.fill(0, 0, 3);
    const image = [pixels, 48, 32, 9, 6];
    assert.deepEqual(sheetCoverage(...image), (await compiled("sheet-coverage")).sheetCoverage(...image));
    const read = await api.readDXF(dxf, { geometry: true });
    const { fieldsMove, SPENT_FIELD } = await worker("fields-preview");
    const before = { notes: { approximate: {} } };
    assert.equal(fieldsMove(before, read, { ...read }), false);
    before.notes.approximate[SPENT_FIELD] = true;
    assert.equal(fieldsMove(before, read, read), true);
    const { sheetPreview } = await worker("sheet-preview");
    assert.equal(sheetPreview(api, read, {}, []), undefined);
    assert.deepEqual(api.svgToPDF(pictures), original.svgToPDF(pictures));
    const special = api.toSVG(sheet, {layout:"A"}).replace(/<circle [^>]*\\/>/, '<g opacity="0.25"><path d="M 0 0 L 1 1" stroke="#000000"/></g>');
    assert.deepEqual(api.svgToPDF([special], {fonts:{}}), original.svgToPDF([special], {fonts:{}}));
    // A caller who asks for missing glyphs also exercises the per-page
    // path, including the opacity group's host callbacks.
    const callbacks = { fonts:{}, missing() {} };
    assert.deepEqual(api.svgToPDF(pictures, callbacks), original.svgToPDF(pictures, callbacks));
    assert.deepEqual(api.svgToPDF([special], callbacks), original.svgToPDF([special], callbacks));
    // A drawing with an accessor is not packed whole. toSVG draws its sheets.
    const accessor = { ...sheet, get entities() { return sheet.entities; } };
    assert.deepEqual(api.toPDF(accessor), original.toPDF(sheet));
    const paragraph = { value: "Height: 8", height: 0.1, width: 4 };
    assert.deepEqual(api.layoutParagraph(paragraph), original.layoutParagraph(paragraph));
    assert.deepEqual(api.fromJSON(JSON.stringify(sheet)), sheet);
    assert.deepEqual(api.ellipsePoint([0, 0], [3, 0], 0.5, 0), original.ellipsePoint([0, 0], [3, 0], 0.5, 0));
    assert.deepEqual(api.parseParagraph("sample"), original.parseParagraph("sample"));
    assert.equal(api.lineSpacing(2), original.lineSpacing(2));
    assert.equal(api.bulgeThrough([0, 0], [1, 1], [2, 0]), original.bulgeThrough([0, 0], [1, 1], [2, 0]));
  `,
  );
  checkCalls();

  // A program that only builds a drawing must not wait for the engine.
  run(
    process.execPath,
    "--input-type=module",
    "-e",
    `
    import assert from "node:assert/strict";
    const loaded = () => assert.fail("building loaded the engine");
    WebAssembly.Module = WebAssembly.instantiate = process.dlopen = loaded;
    const { createDrawing, measureText } = await import("tsdraft");
    const { length } = measureText({ value: "NOTE", height: 1 });
    assert.equal(createDrawing().line([0, 0], [length, 0]).build().entities.length, 1);
  `,
  );
  const reached = new Set(read("calls").trim().split("\n"));

  for (const name of [
    "output",
    "dxf_document",
    "sha256",
    "rewrite_dwg",
    "dwg",
    "compress_page",
    "lint",
    "plot",
    "object_read",
    "quick",
    "handles",
    "dxf_read",
    "read_container",
    "pdf",
  ]) {
    assert.ok(reached.has("tsdraft_" + name), "Installed package missed " + name);
  }

  // The library and the command answer small questions themselves. See owners.md.
  for (const name of [
    "measure",
    "brief",
    "cli_plan",
    "cli_fonts",
    "cli_workbook",
    "png_input",
    "coverage",
    "sheet_preview",
  ]) {
    assert.ok(!reached.has("tsdraft_" + name), "A small call went to Blood: " + name);
  }

  write("calls", "");

  // Use the same Node version for the installed binary, its worker and
  // the test harness even if another node is first on PATH.
  const cli = join(project, "node_modules/.bin/tsdraft");
  // The CLI can import the engine before it loads the drawing, and PDF
  // workers never load the drawing. Observe every process from startup.
  const trace = pathToFileURL(join(project, "trace.mjs")).href;

  const traced = {
    cwd: project,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: "--import=" + trace },
  };

  const render = (...args) =>
    JSON.parse(execFileSync(process.execPath, [cli, "render", ...args], traced));

  const guide = execFileSync(process.execPath, [cli, "docs", "guide"], traced);
  assert.equal(guide, readFileSync(join(root, "docs/guide.md"), "utf8"));
  write(
    "small.ts",
    `import { createDrawing } from "tsdraft";
export default createDrawing().line([0, 0], [3, 4]).build();
`,
  );
  assert.equal(render("small.ts", "--dxf", "small.dxf").ok, true);
  assert.equal(read("calls"), "", "docs and a small drawing made no call to Blood");
  write("calls", "");

  const state = render("plan.ts", "--dxf", "plan.dxf");

  assert.equal(state.ok, true);
  assert.match(read("plan.dxf"), /AC1009/);
  assert.match(readFileSync(state.outputs.svg, "utf8"), /^<svg /);
  assert.equal(read("calls"), "", "a drawing without viewports made no call to Blood");

  assert.equal(render("set.ts", "--dxf", "set.dxf").ok, true);
  checkCalls();
  assert.ok(read("calls").split("\n").includes("tsdraft_output:pictures"), "Blood drew the set");

  write("calls", "");
  write(
    "sheet.ts",
    `import { createDrawing } from "tsdraft";
const sheet = createDrawing();
sheet.layout("A", { paper: "ANSI A" }, () => {
  sheet.rect([1, 1], 3, 2);
  for (let i = 0; i < 500; i++) sheet.line([i / 100, 5], [i / 100, 6]);
});
export default sheet.build();
`,
  );

  // Exercise the packaged worker's stdin and its dedicated answer channel.
  for (const type of ["dxf", "dwg"]) {
    write("calls", "");
    const name = "input." + type;
    const options = { geometry: true, fieldText: true, olePictures: true };

    const job = spawnSync(
      process.execPath,
      ["--import", trace, join(installed, "cli/dist/read-child.js"), name, JSON.stringify(options)],
      {
        cwd: project,
        input: readFileSync(join(project, name)),
        stdio: ["pipe", "ignore", "pipe", "pipe"],
        timeout: 30000,
      },
    );

    assert.ifError(job.error);
    assert.equal(job.status, 0, String(job.stderr));
    assert.deepEqual(JSON.parse(String(job.output[3])), JSON.parse(read(type + ".json")));
    // Blood reads a DWG's objects for the library's reader, and a DXF whole.
    const symbol = type === "dwg" ? "tsdraft_object_read" : "tsdraft_import_dxf_with";
    assert.ok(read("calls").split("\n").includes(symbol), type + " worker skipped Blood");
  }

  write("calls", "");

  // Imported layouts should come from one engine request. Both reader
  // processes wrote the same source bytes used to compute the reference.
  for (const type of ["dxf", "dwg"]) {
    write("calls", "");
    const imported = render("input." + type);
    assert.equal(imported.ok, true);
    assert.deepEqual(
      imported.outputs.layouts.map((sheet) => sheet.name),
      ["A"],
    );
    assert.ok(
      read("calls").split("\n").includes("tsdraft_cli_read_set"),
      type + " read worker skipped the set",
    );
  }

  write("calls", "");

  // Use the installed entry and real stdio. Every request here completes
  // synchronously so closing stdin cannot cancel a pending worker operation.
  const requests = [
    "{",
    { id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    { method: "notifications/initialized" },
    { id: "tools", method: "tools/list" },
    { id: 2, method: "server/discover" },
    {
      id: 3,
      method: "tools/call",
      params: { name: "render", arguments: { file: "x", view: [0, 0, 1, 1], pdf: true } },
    },
    { id: "skills", method: "skills/list" },
    { id: 4, method: "tools/call", params: { name: "execute", arguments: { code: " " } } },
  ];

  const answers = execFileSync(process.execPath, [cli, "mcp"], {
    ...traced,
    input:
      requests
        .map((entry) => (entry === "{" ? entry : JSON.stringify({ jsonrpc: "2.0", ...entry })))
        .join("\n") + "\n",
  })
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

  assert.deepEqual(
    answers.map(({ id }) => id),
    [null, 1, "tools", 2, 3, "skills", 4],
  );
  assert.equal(answers[0].error.code, -32700);
  assert.equal(answers[1].result.protocolVersion, "2024-11-05");
  assert.ok(answers[2].result.tools.some((tool) => tool.name === "render"));
  assert.equal(answers[3].result._meta["io.modelcontextprotocol/serverInfo"].name, "tsdraft");
  assert.match(answers[4].result.content[0].text, /pdf plots whole sheets/);
  assert.ok(answers[5].result.skills.length > 0);
  assert.equal(answers[6].result.isError, true);
  assert.equal(read("calls"), "", "the MCP server made no call to Blood");
  write("calls", "");

  const page = render("sheet.ts", "--pdf");

  assert.equal(page.ok, true);
  assert.equal(page.outputs.layouts.length, 1);
  assert.match(readFileSync(page.outputs.pdf, "latin1"), /^%PDF-1.7/);
  assert.ok(!read("calls").includes("tsdraft_cli_"), "TypeScript checked a plain sheet");
  write("calls", "");

  const plot = render("set.ts", "--pdf");

  assert.equal(plot.ok, true);
  assert.equal(plot.outputs.layouts.length, 9);
  assert.match(readFileSync(plot.outputs.pdf, "latin1"), /^%PDF-1.7/);
  const plotted = read("calls").split("\n");

  for (const name of ["tsdraft_output:pictures", "tsdraft_cli_summaries", "tsdraft_cli_review"]) {
    assert.ok(plotted.includes(name), "the installed render worker completed " + name);
  }

  const used = new Set(read("backends").trim().split("\n"));
  assert.deepEqual([...used], [native || platform ? "native" : "wasm"]);

  if (native || platform) {
    // The same installed tarball remains usable without native addons.
    const program = `
      import { toDXF } from "tsdraft";
      import set from "./set.ts";
      if (!toDXF(set).includes("AC1032")) throw new Error("Expected R2018 DXF");
    `;

    for (const [flags, backend] of [
      [["--no-addons"], ""],
      [[], "wasm"],
    ]) {
      write("backends", "");
      const env = { ...traced.env, TSDRAFT_BACKEND: backend };
      execFileSync(process.execPath, [...flags, "--input-type=module", "-e", program], {
        ...traced,
        env,
      });
      assert.deepEqual([...new Set(read("backends").trim().split("\n"))], ["wasm"]);
    }
  }

  for (const name of ["tsdraft_output", "tsdraft_plot", "tsdraft_pdf"]) {
    assert.ok(plotted.includes(name), "Installed CLI missed " + name);
  }

  run(
    process.execPath,
    "--conditions=browser",
    "--input-type=module",
    "-e",
    `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import * as api from "tsdraft";
    import * as original from "./node_modules/tsdraft/dist/index.js";
    import { wasmEngine } from "tsdraft/wasm";
    assert.equal(api, original);
    const engine = await wasmEngine(readFileSync(new URL(import.meta.resolve("tsdraft/tsdraft.wasm"))));
    const drawing = api.createDrawing({ dxf: "R12" }).build();
    assert.equal(engine.toDXF(drawing), api.toDXF(drawing));
    const d = api.createDrawing();
    d.line([0, 0], [3, 4]);
    d.layout("A", {paper:"ANSI A"}, () => d.rect([1,1],2,3));
    const sheet = d.build();
    const json = api.toJSON(sheet);
    assert.equal(engine.dxfJSON(json), api.toDXF(sheet));
    assert.deepEqual(engine.dwgJSON(json),api.toDWG(sheet));
    const bytes = new TextEncoder().encode(api.toDXF(sheet));
    assert.deepEqual(JSON.parse(await engine.readDXFJSON(bytes, {geometry:true})),
      JSON.parse(JSON.stringify(await api.readDXF(bytes,{geometry:true}))));
    const dwg = api.toDWG(sheet);
    assert.deepEqual(JSON.parse(await engine.readDWGJSON(dwg, {geometry:true})),
      JSON.parse(JSON.stringify(await api.readDWG(dwg,{geometry:true}))));
    const part = {geometry:true,only:{areas:[[[0,0],[3,3]]]}};
    for(const [snapshot,read,file] of [[engine.readDXFJSON,api.readDXF,bytes],[engine.readDWGJSON,api.readDWG,dwg]]){
      const view = await snapshot(file,part);
      assert.deepEqual(engine.checkDrawingReadJSON(view),[]);
      const imported = JSON.parse(view);
      assert.deepEqual(engine.readPictureJSON(view), api.readPicture(imported));
      assert.equal(engine.svgReadJSON(view), api.toSVG(imported));
      assert.deepEqual(engine.inspectReadTextJSON(view),api.inspectReadText(imported));
      assert.deepEqual(engine.inspectReadDimensionsJSON(view),api.inspectReadDimensions(imported));
      assert.deepEqual(JSON.parse(view),JSON.parse(JSON.stringify(await read(file,part))));
    }
    assert.equal(engine.svgJSON(json, {layout:"A"}), api.toSVG(sheet, {layout:"A"}));
    assert.deepEqual(engine.inspectTextJSON(json), api.inspectText(sheet));
    assert.deepEqual(engine.inspectDimensionsJSON(json), api.inspectDimensions(sheet));
    assert.deepEqual(engine.plotJSON(json), api.toPDF(sheet));
    assert.deepEqual(engine.plotJSON(json, {compress:true}), api.toPDF(sheet, {deflate:engine.deflatePDF}));
  `,
  );
  run(
    process.execPath,
    "--experimental-vm-modules",
    "--disable-warning=ExperimentalWarning",
    "--disallow-code-generation-from-strings",
    join(root, "scripts/library-alone.ts"),
    join(installed, "dist"),
  );
  console.log("Passed installed API, CLI, backend tracing, types and browser checks", ...tarballs);
} finally {
  rmSync(project, { recursive: true, force: true });
}
