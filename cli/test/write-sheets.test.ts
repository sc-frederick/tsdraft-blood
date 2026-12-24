// The changed sheets: `tsdraft write` draws each layout whose picture an edit changes, with every
// copy of the job in place of its source, as a PNG and a PDF beside the copies. An xref may name only
// a DWG, so the DWG package's tests draw a sheet through its xref.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, relative } from "node:path";
import { test } from "node:test";
import { workbookCrop } from "../src/workbooks.ts";
import { createDrawing, readDXF, toDXF, toSVG } from "tsdraft";
import { frameData, frameFile, linkedFrame } from "../../test/ole-drawing.ts";
import type { WriteJob } from "../src/write.ts";
import { decode, grayPng, pdfPage } from "./pixels.ts";
import { inScratch } from "./scratch.ts";

const root = join(import.meta.dirname, "..");

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** A plan with a wall and a tag, and its own layout, which shows it through a viewport. */
async function project(dir: string) {
  const d = createDrawing({ units: "ft" });
  d.layer("A-WALL", { color: 1 }).layer("A-ANNO", { color: 3 });
  d.layer("A-WALL", {}, () => d.rect([0, 0], 100, 60));
  d.layer("A-ANNO", {}, () => d.text([10, 50], "TAG", { height: 2 }));
  d.layout("Sheet", { paper: "ARCH D" }, (l) => {
    l.viewport([2, 2], 20, 16, { center: [50, 30], ratio: 120 });
  });
  const plan = toDXF(d.build());
  writeFileSync(join(dir, "plan.dxf"), plan);
  const read = await readDXF(plan, { geometry: true });
  const tag = read.model.entities!.find((e) => e.kind === "text")!.handle!;

  return { plan: sha256(plan), tag };
}

/** An edit file of plan.dxf that names `sheets`, its statements in its body. */
const editFile = (sha: string, sheets: readonly string[], ...statements: string[]) =>
  [
    `import { editDrawing } from "tsdraft";`,
    `export default editDrawing({ file: "./plan.dxf", sha256: ${JSON.stringify(sha)}, name: "rev-1", sheets: ${JSON.stringify(sheets)} }, (e) => {`,
    ...statements.map((s) => `  ${s}`),
    `});`,
  ].join("\n");

function run(cwd: string, ...args: string[]) {
  return runUnder([], cwd, ...args);
}

/** Runs the command under `prefix`, such as `prlimit` and its limits. */
function runUnder(prefix: readonly string[], cwd: string, ...args: string[]) {
  const [command, ...rest] = [...prefix, process.execPath, join(root, "src/cli.ts"), ...args];

  const done = spawnSync(command!, rest, {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
  });

  return { status: done.status, json: done.stdout ? JSON.parse(done.stdout) : undefined };
}

interface Check {
  check: string;
  passed: boolean;
  problems: string[];
  sheets?: { file: string; layout: string; png: string; pdf: string }[];
}

const sheetsCheck = (job: { files: { checks?: Check[] }[] }) =>
  job.files[0]!.checks!.find((c) => c.check === "sheets")!;

test("render and the changed sheets check use the project's TrueType file for labels and paragraphs", () =>
  inScratch(async (dir) => {
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(join(root, ".."), join(dir, "node_modules/tsdraft"), "dir");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ type: "module", dependencies: { tsdraft: "*" } }),
    );
    const d = createDrawing({ units: "ft" });
    d.textStyle({ name: "LABEL", font: "Arial" });
    d.layer("NOTES", { color: 7 }, () => d.line([0, 0], [100, 0]));
    d.layout("Sheet", { paper: "ARCH D" }, (sheet) =>
      sheet.viewport([2, 2], 20, 16, { center: [50, 30], ratio: 120 }),
    );
    const file = "JetBrainsMono-Regular.ttf";
    const source = toDXF(d.build()).replace("arial.ttf", file).replace("Arial", "JetBrains Mono");
    mkdirSync(join(dir, "plans"));
    writeFileSync(join(dir, "plans", "plan.dxf"), source);
    writeFileSync(
      join(dir, "rev.edit.ts"),
      editFile(
        sha256(source),
        [],
        'e.model(d => d.layer("NOTES", () => {' +
          'd.text([50,30], "Dog", { height: 2, align: "center", valign: "bottom", style: "LABEL", id: "tag" });' +
          'd.paragraph("Dog II", { at:[10,20], height: 7.3, width: 30, style: "LABEL", id: "note" });' +
          "}));",
      ).replace("./plan.dxf", "./plans/plan.dxf"),
    );

    const missing = run(dir, "write", "rev.edit.ts");
    assert.notEqual(missing.status, 0);
    assert.match(JSON.stringify(missing.json), /justify it left/);

    mkdirSync(join(dir, "fonts"));
    cpSync(join(root, "assets/fonts", file), join(dir, "fonts", file));
    const preview = run(dir, "render", "rev.edit.ts", "--out", "preview", "--width", "640");
    assert.equal(preview.status, 0, JSON.stringify(preview.json).slice(0, 1200));
    assert.deepEqual(preview.json.outputs.pngFonts, [
      { font: "JetBrains Mono", face: "JetBrains Mono" },
    ]);
    const svg = readFileSync(preview.json.outputs.svg, "utf8");
    assert.match(svg, /textLength="18"[^>]*>Dog</);
    assert.match(svg, /textLength="12"[^>]*>II</);

    const { status, json } = run(dir, "write", "rev.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    const check = sheetsCheck(json);
    assert.ok(check.passed);
    const pdf = readFileSync(check.sheets![0]!.pdf, "latin1");
    assert.match(pdf, /JetBrainsMono/);
    const after = await readDXF(readFileSync(json.files[0].copy), { geometry: true });
    const tag = after.model.entities!.find((e) => e.kind === "text");

    assert.ok(tag?.kind === "text");
    assert.deepEqual(tag.alignAt, [50, 30]);
    assert.ok(Math.abs(tag.at[0] - (50 - 1800 / 730)) < 1e-9);
    assert.ok(Math.abs(tag.at[1] - (30 + 600 / 730)) < 1e-9);
  }));

test("an edit's standard gives the preview, writer and changed sheet the same TrueType file", () =>
  inScratch(async (dir) => {
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(join(root, ".."), join(dir, "node_modules/tsdraft"), "dir");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ type: "module", dependencies: { tsdraft: "*" } }),
    );
    const d = createDrawing({ units: "ft" });
    d.textStyle({ name: "LABEL", font: "Arial" });
    d.text([50, 30], "Old", { height: 2, align: "center", valign: "bottom", style: "LABEL" });
    d.layout("Sheet", { paper: "ARCH D" }, (sheet) =>
      sheet.viewport([2, 2], 20, 16, { center: [50, 30], ratio: 120 }),
    );
    const file = "JetBrainsMono-Regular.ttf";
    const source = toDXF(d.build()).replace("arial.ttf", file).replace("Arial", "JetBrains Mono");
    writeFileSync(join(dir, "plan.dxf"), source);
    writeFileSync(
      join(dir, "font.edit.ts"),
      [
        'import { defineStandard, BUILT_IN_STANDARD, editDrawing } from "tsdraft";',
        'const standard = defineStandard({ id:"office", version:"1", extends: BUILT_IN_STANDARD,',
        `  fontFiles: ["lettering/${file}"] });`,
        `export default editDrawing({ file: "./plan.dxf", sha256: "${sha256(source)}",`,
        '  name: "rev-1", standard }, (e, read) => {',
        '  e.change(read.model.entities.find(t => t.kind === "text").handle, { text: "Dogs" });',
        "});",
      ].join("\n"),
    );
    const missing = run(dir, "write", "font.edit.ts");
    // Without the file a DXF keeps its stored start for a CAD program to recompute.
    assert.equal(missing.status, 0, JSON.stringify(missing.json));
    const prior = await readDXF(readFileSync(missing.json.files[0].copy), { geometry: true });
    const original = prior.model.entities!.find((e) => e.kind === "text");
    assert.ok(original?.kind === "text");

    mkdirSync(join(dir, "lettering"));
    cpSync(join(root, "assets/fonts", file), join(dir, "lettering", file));
    const preview = run(dir, "render", "font.edit.ts", "--out", "preview", "--width", "640");
    assert.equal(preview.status, 0, JSON.stringify(preview.json).slice(0, 1200));
    assert.deepEqual(preview.json.outputs.pngFonts, [
      { font: "JetBrains Mono", face: "JetBrains Mono" },
    ]);
    // Four advances of 600 units at a capital height of 730, plotted two units tall.
    assert.match(
      readFileSync(preview.json.outputs.svg, "utf8"),
      /textLength="6\.575342"[^>]*>Dogs</,
    );

    const { status, json } = run(dir, "write", "font.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    const check = sheetsCheck(json);
    assert.ok(check.passed);
    assert.match(readFileSync(check.sheets![0]!.pdf, "latin1"), /JetBrainsMono/);
    const after = await readDXF(readFileSync(json.files[0].copy), { geometry: true });
    const tag = after.model.entities!.find((e) => e.kind === "text");
    assert.ok(tag?.kind === "text");
    assert.deepEqual(tag.alignAt, [50, 30]);
    assert.notDeepEqual(tag.at, original.at);
    assert.ok(Math.abs(tag.at[0] - (50 - 2400 / 730)) < 1e-9);
  }));

test("an edit preview and the changed sheet load the image and PDF page the edit adds", () =>
  inScratch(async (dir) => {
    const { plan } = await project(dir);
    mkdirSync(join(dir, "maps"));
    writeFileSync(join(dir, "maps/site.png"), grayPng(40, 30));
    writeFileSync(join(dir, "detail.pdf"), pdfPage(792, 612));
    writeFileSync(join(dir, "detail.pdf.page1.png"), grayPng(110, 85));

    for (const [layout, from, target] of [
      ["Host", "plan", "host"],
      ["Nested", "host", "nested"],
    ] as const) {
      const host = createDrawing({ units: "ft" });
      host.xref(from, from + ".dwg", { attach: true }).insert(from, [0, 0]);
      host.layout(layout, { paper: "ARCH D" }, (s) =>
        s.viewport([2, 2], 20, 16, { center: [50, 30], ratio: 120 }),
      );
      writeFileSync(join(dir, target + ".dxf"), toDXF(host.build()).replace(".dwg", ".dxf"));
    }

    writeFileSync(
      join(dir, "files.edit.ts"),
      editFile(
        plan,
        ["host.dxf", "nested.dxf"],
        'e.model(m => m.layer("A-ANNO", () => {',
        '  m.image("maps/site.png", [10, 10], { pixels: [40, 30], width: 20, id: "site" });',
        '  m.underlay("detail.pdf", [50, 10], { pageSize: [11, 8.5], id: "section" });',
        "}));",
      ),
    );
    const preview = run(dir, "render", "files.edit.ts", "--out", "preview", "--width", "640");
    assert.equal(preview.status, 0, JSON.stringify(preview.json).slice(0, 900));
    const svg = readFileSync(preview.json.outputs.svg, "utf8");
    assert.ok(svg.includes('data-pixels="40 30"'), "the added image");
    assert.ok(svg.includes('data-pixels="110 85"'), "the added PDF page");

    for (const layout of ["Host", "Nested"]) {
      const named = readdirSync(join(dir, "preview")).find(
        (f) => f.includes(layout) && f.endsWith(".svg"),
      );

      assert.ok(named, layout);
      const onSheet = readFileSync(join(dir, "preview", named), "utf8");
      assert.ok(onSheet.includes('data-pixels="40 30"'), layout);
      assert.ok(onSheet.includes('data-pixels="110 85"'), layout);
    }

    const { status, json } = run(dir, "write", "files.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    const check = sheetsCheck(json);
    assert.ok(check.passed);
    assert.deepEqual(check.sheets!.map((s) => s.layout).sort(), ["Host", "Nested", "Sheet"]);

    for (const sheet of check.sheets!) {
      const pdf = readFileSync(sheet.pdf, "latin1");
      assert.equal(pdf.match(/\/Subtype\s*\/Image\b/g)?.length, 2, sheet.layout);
    }
  }));

test("the workbook crop and marker follow the imported layout's plot scale", async () => {
  const d = createDrawing({ units: "in" });
  d.layout("A", { paper: "ANSI B" }, () => {});
  const read = await readDXF(toDXF(d.build()), { geometry: true });

  const layout = { ...read.layouts[0]!, paperUnits: 1, plotScale: 25.4 };
  const svg = toSVG({ ...read, layouts: [layout] }, { layout: "A" });

  const crop = workbookCrop(svg, {
    file: "plan.dxf",
    linked: true,
    handle: "AB",
    box: [5, 5, 10, 10],
  });

  assert.ok(crop.includes('viewBox="95.25 -285.75 190.5 190.5"'));
  assert.ok(crop.includes('<rect x="127" y="-254" width="127" height="127" fill="none"'));
});

test("a workbook paste gets its own labelled crop, even on an unchanged sheet", () =>
  inScratch(async (dir) => {
    const source = "C:\\Tables\\Loads.xlsx";
    const text = frameFile(linkedFrame(source, true));
    const file = join(dir, "plan.dxf");
    writeFileSync(file, text);
    const read = await readDXF(text, { geometry: true });
    const handle = read.model.entities![0]!.handle!;
    const frame = JSON.stringify({ file: "./plan.dxf", handle });
    const note = "Recalculate row 5";
    const stale = `e.stale(${frame}, "${note}");`;
    const where = join(dir, "rev.edit.ts");
    writeFileSync(where, editFile(sha256(text), [], stale));
    const { status, json } = run(dir, "write", "rev.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    const result = json.files[0];
    assert.equal(readFileSync(result.copy, "utf8"), text);
    assert.equal(sheetsCheck(json).sheets, undefined);
    const png = join(dir, "out", `plan.workbook-${handle}.layout-A.png`);

    assert.deepEqual(result.workbooks, [
      {
        file,
        sheet: file,
        layout: "A",
        viewport: 0,
        handle,
        box: [4, 3, 8, 7],
        linked: true,
        source,
        status: "stale",
        note,
        png,
      },
    ]);

    const pixels = decode(readFileSync(png));
    assert.equal(pixels.width, 960);
    assert.equal(pixels.height, 960);
    // The red label has white letters. The outline marks four corners inset by a sixth.
    assert.equal(pixels.at(4, 4), 167);
    assert.ok(Array.from({ length: 400 }, (_, x) => pixels.at(x, 21)).some((r) => r === 255));
    assert.equal(pixels.at(160, 480), 167);
    assert.equal(pixels.at(480, 800), 167);
    const record = () => JSON.parse(readFileSync(join(dir, "out/.tsdraft-write.json"), "utf8"));
    assert.equal(record().pictures[relative(json.out, png)].sha256, sha256(readFileSync(png)));

    writeFileSync(where, editFile(sha256(text), [], `e.unchanged(${frame});`));
    const next = run(dir, "write", "rev.edit.ts");
    assert.equal(next.status, 0, JSON.stringify(next.json));
    assert.equal(next.json.files[0].workbooks[0].status, "unchanged");
    assert.ok(!existsSync(png));
    assert.equal(record().pictures, undefined);

    writeFileSync(png, "keep this");
    writeFileSync(where, editFile(sha256(text), [], stale));
    const taken = run(dir, "write", "rev.edit.ts");
    assert.notEqual(taken.status, 0);
    assert.equal(sheetsCheck(taken.json).passed, false);
    assert.equal(readFileSync(png, "utf8"), "keep this");
  }));

test("an embedded workbook has no link, an ordinary picture gets no answer, and a missed frame is reported", () =>
  inScratch(async (dir) => {
    for (const workbook of [true, false]) {
      const data = frameData();

      if (workbook) data.writeUInt32LE(0x20830, 128 + 512 + 80);
      const plan = frameFile(data);
      const read = await readDXF(plan, { geometry: true });
      const [book, line] = read.model.entities!;
      writeFileSync(join(dir, "plan.dxf"), plan);
      const note = `e.unchanged({file: "plan.dxf", handle: "${book!.handle}"});`;

      writeFileSync(
        join(dir, "rev.edit.ts"),
        editFile(sha256(plan), [], `e.erase("${line!.handle}");`, note),
      );
      const { status, json } = run(dir, "write", "rev.edit.ts");
      assert.equal(status, 0, JSON.stringify(json));
      const result = json.files[0];

      if (workbook) {
        assert.equal(result.workbooks[0].status, "unchanged");
        assert.equal(result.workbooks[0].linked, false);
        assert.ok(!("source" in result.workbooks[0]));
        assert.equal(result.warnings.length, 0);
      } else {
        assert.equal(result.workbooks, undefined);
        assert.match(result.warnings.join(" "), /No sheet of this edit shows workbook frame/);
      }

      writeFileSync(
        join(dir, "rev.edit.ts"),
        editFile(sha256(plan), [], note, note.replace("plan.dxf", "./plan.dxf")),
      );
      const twice = run(dir, "write", "rev.edit.ts");
      assert.notEqual(twice.status, 0);
      assert.match(twice.json.files[0].reason, /same workbook frame/);
    }
  }));

test("a host can show two workbooks with the same handle, with only one answered", () =>
  inScratch(async (dir) => {
    const plan = frameFile(linkedFrame("one.xlsx"));
    const other = frameFile(linkedFrame("two.xlsx"));
    writeFileSync(join(dir, "plan.dxf"), plan);
    writeFileSync(join(dir, "other.dxf"), other);
    const read = await readDXF(plan, { geometry: true });
    const [book, line] = read.model.entities!;
    const sheet = createDrawing({ units: "in" });
    sheet.xref("LEFT", "plan.dwg", { attach: true }).insert("LEFT", [0, 0]);
    sheet.xref("RIGHT", "other.dwg", { attach: true }).insert("RIGHT", [9, 0]);
    sheet.layout("Plan", { paper: "ARCH D" }, (s) =>
      s.viewport([2, 2], 24, 10, { center: [8, 4], ratio: 1 }),
    );
    const host = join(dir, "host.dxf");
    writeFileSync(host, toDXF(sheet.build()).replaceAll(".dwg", ".dxf"));

    writeFileSync(
      join(dir, "rev.edit.ts"),
      editFile(
        sha256(plan),
        ["host.dxf"],
        `e.erase("${line!.handle}");`,
        `e.stale({ file: "other.dxf", handle: "${book!.handle}" }, "Update the total");`,
      ),
    );
    const { status, json } = run(dir, "write", "rev.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    const job: WriteJob = json;
    const views = job.files[0]!.workbooks!;
    assert.equal(views.length, 3);
    const shown = views.filter((v) => v.sheet === host);
    assert.deepEqual(
      shown.map((v) => [v.file, v.handle, v.status, v.source, v.box]),
      [
        [join(dir, "plan.dxf"), book!.handle, "unanswered", "one.xlsx", [7, 5, 11, 9]],
        [join(dir, "other.dxf"), book!.handle, "stale", "two.xlsx", [16, 5, 20, 9]],
      ],
    );
    assert.ok(shown[1]?.status === "stale" && existsSync(shown[1].png));
    assert.equal(sheetsCheck(json).sheets?.length, 2);
    assert.ok(views.filter((v) => v.status === "unanswered").every((v) => !("png" in v)));
  }));

test("write draws a layout an edit changes as a PNG and a PDF, and takes it away once it does not", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    const { status, json } = run(dir, "write", "rev-1.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    const check = sheetsCheck(json);
    assert.equal(check.passed, true);
    assert.deepEqual(
      check.sheets!.map((s) => [s.file, s.layout]),
      [[join(dir, "plan.dxf"), "Sheet"]],
    );
    const [drawn] = check.sheets!;
    assert.equal(drawn!.png, join(dir, "out/plan.layout-Sheet.png"));
    assert.equal(drawn!.pdf, join(dir, "out/plan.layout-Sheet.pdf"));
    assert.deepEqual([...readFileSync(drawn!.png).subarray(1, 4)], [0x50, 0x4e, 0x47]);
    assert.equal(readFileSync(drawn!.pdf, "latin1").slice(0, 5), "%PDF-");
    const record = JSON.parse(readFileSync(join(dir, "out/.tsdraft-write.json"), "utf8"));
    assert.deepEqual(record.pictures["plan.layout-Sheet.png"], {
      sha256: sha256(readFileSync(drawn!.png)),
      sheet: relative(join(dir, "out"), join(dir, "plan.dxf")),
    });
    assert.deepEqual(record.copies["plan.dxf"], {
      sha256: sha256(readFileSync(join(dir, "out/plan.dxf"))),
      source: "../plan.dxf",
    });

    // An edit that changes nothing draws no sheet, and the earlier picture goes.
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, []));
    const again = run(dir, "write", "rev-1.edit.ts");
    assert.equal(again.status, 0, JSON.stringify(again.json));
    assert.equal(sheetsCheck(again.json).sheets, undefined);
    assert.equal(existsSync(drawn!.png), false);
    assert.equal(existsSync(drawn!.pdf), false);
    const after = JSON.parse(readFileSync(join(dir, "out/.tsdraft-write.json"), "utf8"));
    assert.equal(after.pictures, undefined);
  }));

// ANSI B is a key of the plotter's papers that is not turned there, so its read turn must win.
for (const [media, units, sides, page] of [
  ["ISO_A3_(297.00_x_420.00_MM)", "1", "297\r\n45\r\n420", "841\\.89 1190\\.551"],
  ["ARCH E", "1", "297\r\n45\r\n420", "841\\.89 1190\\.551"],
  ["ANSI B", "0", "279.4\r\n45\r\n431.8", "792 1224"],
] as const) {
  test(`write plots a read layout on ${media} in ${units === "1" ? "millimetres" : "inches"} with its medium turned`, () =>
    inScratch(async (dir) => {
      const d = createDrawing({ units: "mm" });
      d.layout("Sheet", { paper: "ARCH E" }, () => d.line([1, 1], [2, 1]));

      const plan = toDXF(d.build())
        .replace("ARCH_full_bleed_E_(36.00_x_48.00_Inches)", media)
        .replace("\r\n44\r\n914.400024\r\n45\r\n1219.199951\r\n", `\r\n44\r\n${sides}\r\n`)
        .replace(
          "\r\n72\r\n0\r\n73\r\n1\r\n74\r\n5\r\n",
          `\r\n72\r\n${units}\r\n73\r\n1\r\n74\r\n5\r\n`,
        );

      writeFileSync(join(dir, "plan.dxf"), plan);
      const read = await readDXF(plan, { geometry: true });
      const tag = read.layouts[0]!.entities!.find((e) => e.kind === "line")!.handle!;
      writeFileSync(join(dir, "rev-1.edit.ts"), editFile(sha256(plan), [], `e.erase("${tag}");`));

      const { status, json } = run(dir, "write", "rev-1.edit.ts");
      assert.equal(status, 0, JSON.stringify(json));
      const [sheet] = sheetsCheck(json).sheets!;
      const pdf = readFileSync(sheet!.pdf, "latin1");
      assert.match(pdf, new RegExp(`/MediaBox \\[0 0 ${page}\\] /Rotate 270\\b`));
    }));
}

test("write draws two files when their multiplied sheets deadline reaches Node's cap", () =>
  inScratch(async (dir) => {
    const { plan } = await project(dir);
    writeFileSync(join(dir, "second.dxf"), readFileSync(join(dir, "plan.dxf")));

    const edit = (file: string, name: string) =>
      `import { editDrawing } from "tsdraft";\n` +
      `export default editDrawing({ file: "./${file}", sha256: ${JSON.stringify(plan)}, name: ${JSON.stringify(name)} });\n`;

    writeFileSync(join(dir, "one.edit.ts"), edit("plan.dxf", "one"));
    writeFileSync(join(dir, "two.edit.ts"), edit("second.dxf", "two"));

    const { status, json } = run(
      dir,
      "write",
      "one.edit.ts",
      "two.edit.ts",
      "--timeout",
      "1073741824",
    );

    assert.equal(status, 0, JSON.stringify(json));
    assert.equal(json.files.filter((f: { written: boolean }) => f.written).length, 2);
  }));

test("write fails a sheet it cannot draw, and writes no copy", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);

    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, ["A-102.dxf"], `e.erase("${tag}");`));

    const { status, json } = run(dir, "write", "rev-1.edit.ts");
    assert.equal(status, 2);
    const [file] = json.files;
    assert.equal(file.written, false);
    assert.match(file.reason, /failed the check sheets/);
    const check = sheetsCheck(json);
    assert.equal(check.passed, false);
    assert.match(check.problems.join("\n"), /A-102\.dxf/);
    assert.equal(existsSync(join(dir, "out/plan.dxf")), false);
    // No temporary copy is left behind.
    const left = existsSync(join(dir, "out")) ? readdirSync(join(dir, "out")) : [];
    assert.deepEqual(left, existsSync(join(dir, "out")) ? [".tsdraft-write.json"] : []);
  }));

test("a write takes away only its own files' pictures, though another file's name starts as theirs", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    // A second drawing named so that its pictures start as plan.dxf's do.
    const other = readFileSync(join(dir, "plan.dxf"));
    writeFileSync(join(dir, "plan.layout-Detail.dxf"), other);

    writeFileSync(
      join(dir, "other.edit.ts"),
      editFile(plan, [], `e.erase("${tag}");`).replace("./plan.dxf", "./plan.layout-Detail.dxf"),
    );

    const first = run(dir, "write", "other.edit.ts");
    assert.equal(first.status, 0, JSON.stringify(first.json));
    const [kept] = sheetsCheck(first.json).sheets!;
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, []));
    const second = run(dir, "write", "rev-1.edit.ts");
    assert.equal(second.status, 0, JSON.stringify(second.json));
    assert.equal(existsSync(kept!.png), true);
    assert.equal(existsSync(kept!.pdf), true);
  }));

test("a write takes away nothing outside its out folder, whatever its record names", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    assert.equal(run(dir, "write", "rev-1.edit.ts").status, 0);
    const victim = join(dir, "victim.png");
    writeFileSync(victim, "a file of the user's");
    const at = join(dir, "out/.tsdraft-write.json");
    const record = JSON.parse(readFileSync(at, "utf8"));
    const named = { sha256: sha256(readFileSync(victim)), sheet: join(dir, "plan.dxf") };
    record.pictures = { ...record.pictures, "../victim.png": named, [victim]: named };
    writeFileSync(at, JSON.stringify(record));
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, []));
    assert.equal(run(dir, "write", "rev-1.edit.ts").status, 0);
    assert.equal(existsSync(victim), true);
  }));

test("a write takes away no recorded picture through a link, at its name or at a folder's", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    assert.equal(run(dir, "write", "rev-1.edit.ts").status, 0);
    mkdirSync(join(dir, "elsewhere"));
    const victim = join(dir, "elsewhere/victim.png");
    writeFileSync(victim, "a file of the user's");
    symlinkSync("../elsewhere", join(dir, "out/sub"));
    symlinkSync("../elsewhere/victim.png", join(dir, "out/linked.png"));
    // Links to folders inside the out folder: to another folder of it, and to the folder itself.
    mkdirSync(join(dir, "out/kept"));
    const inside = join(dir, "out/kept/victim.png");
    const own = join(dir, "out/own.png");
    writeFileSync(inside, "a file of the user's");
    writeFileSync(own, "a file of the user's");
    symlinkSync("kept", join(dir, "out/inner"));
    symlinkSync(".", join(dir, "out/self"));
    const at = join(dir, "out/.tsdraft-write.json");
    const record = JSON.parse(readFileSync(at, "utf8"));
    const named = { sha256: sha256(readFileSync(victim)), sheet: join(dir, "plan.dxf") };

    record.pictures = {
      ...record.pictures,
      "sub/victim.png": named,
      "linked.png": named,
      "inner/victim.png": named,
      "self/own.png": named,
    };

    writeFileSync(at, JSON.stringify(record));
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, []));
    assert.equal(run(dir, "write", "rev-1.edit.ts").status, 0);
    assert.equal(existsSync(victim), true);
    assert.equal(lstatSync(join(dir, "out/linked.png")).isSymbolicLink(), true);
    assert.equal(existsSync(inside), true);
    assert.equal(existsSync(own), true);
    assert.equal(JSON.parse(readFileSync(at, "utf8")).pictures, undefined);
  }));

test("a write names its pictures apart from another job's file of the same name", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    // Two folders' plan.dxf, each the root of its own job, into one out folder.
    const edit = editFile(plan, [], `e.erase("${tag}");`);

    for (const folder of ["a", "b"]) {
      mkdirSync(join(dir, folder));
      writeFileSync(join(dir, folder, "plan.dxf"), readFileSync(join(dir, "plan.dxf")));
      writeFileSync(
        join(dir, `${folder}.edit.ts`),
        edit.replace("./plan.dxf", `./${folder}/plan.dxf`),
      );
    }

    const first = run(dir, "write", "a.edit.ts");
    assert.equal(first.status, 0, JSON.stringify(first.json));
    const collision = run(dir, "write", "b.edit.ts");
    assert.equal(collision.status, 2, JSON.stringify(collision.json));
    assert.match(collision.json.files[0].reason, /is a copy of another source/);

    const other = join(dir, "b/plan.dxf");
    renameSync(join(dir, "a/plan.dxf"), join(dir, "a/offline.dxf"));
    const second = run(dir, "write", "b.edit.ts", "--in-place");
    assert.equal(second.status, 0, JSON.stringify(second.json));
    assert.equal(sheetsCheck(first.json).sheets![0]!.png, join(dir, "out/plan.layout-Sheet.png"));
    assert.equal(
      sheetsCheck(second.json).sheets![0]!.png,
      join(dir, "out/plan.layout-Sheet-2.png"),
    );
    const record = JSON.parse(readFileSync(join(dir, "out/.tsdraft-write.json"), "utf8"));
    assert.equal(
      record.pictures["plan.layout-Sheet.png"].sheet,
      relative(join(dir, "out"), join(dir, "a/plan.dxf")),
    );
    assert.equal(
      record.pictures["plan.layout-Sheet-2.png"].sheet,
      relative(join(dir, "out"), join(dir, "b/plan.dxf")),
    );
    renameSync(join(dir, "a/offline.dxf"), join(dir, "a/plan.dxf"));
    // The returning sheet keeps its name, and removing both pictures frees it.

    assert.equal(
      sheetsCheck(run(dir, "write", "a.edit.ts").json).sheets![0]!.png,
      join(dir, "out/plan.layout-Sheet.png"),
    );
    rmSync(join(dir, "out/plan.layout-Sheet.png"));
    rmSync(join(dir, "out/plan.layout-Sheet.pdf"));
    renameSync(join(dir, "b/plan.bak"), other);
    const again = run(dir, "write", "b.edit.ts", "--in-place");
    assert.equal(again.status, 0, JSON.stringify(again.json));
    assert.equal(sheetsCheck(again.json).sheets![0]!.png, join(dir, "out/plan.layout-Sheet.png"));
  }));

test("a write's pictures keep their names once its project folder is moved", () =>
  inScratch(async (dir) => {
    const before = join(dir, "before");
    mkdirSync(before);
    const { plan, tag } = await project(before);
    writeFileSync(join(before, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    assert.equal(run(before, "write", "rev-1.edit.ts").status, 0);
    const after = join(dir, "after");
    renameSync(before, after);
    const { status, json } = run(after, "write", "rev-1.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    assert.equal(sheetsCheck(json).sheets![0]!.png, join(after, "out/plan.layout-Sheet.png"));
    assert.deepEqual(readdirSync(join(after, "out")).sort(), [
      ".tsdraft-write.json",
      "plan.dxf",
      "plan.layout-Sheet.pdf",
      "plan.layout-Sheet.png",
    ]);
    const record = JSON.parse(readFileSync(join(after, "out/.tsdraft-write.json"), "utf8"));
    assert.equal(
      record.pictures["plan.layout-Sheet.png"].sheet,
      relative(join(after, "out"), join(after, "plan.dxf")),
    );
  }));

test("a moved project keeps its picture names with a legacy record", () =>
  inScratch(async (dir) => {
    const before = join(dir, "before");
    mkdirSync(before);
    const { plan, tag } = await project(before);
    writeFileSync(join(before, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    assert.equal(run(before, "write", "rev-1.edit.ts").status, 0);
    const at = join(before, "out/.tsdraft-write.json");
    const record = JSON.parse(readFileSync(at, "utf8"));
    record.copies["plan.dxf"] = record.copies["plan.dxf"].sha256;

    for (const picture of Object.values<{ sheet: string }>(record.pictures))
      picture.sheet = join(before, "plan.dxf");
    writeFileSync(at, JSON.stringify(record));
    const after = join(dir, "after");
    renameSync(before, after);
    const { status, json } = run(after, "write", "rev-1.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    assert.equal(sheetsCheck(json).sheets![0]!.png, join(after, "out/plan.layout-Sheet.png"));
    assert.deepEqual(readdirSync(join(after, "out")).sort(), [
      ".tsdraft-write.json",
      "plan.dxf",
      "plan.layout-Sheet.pdf",
      "plan.layout-Sheet.png",
    ]);
  }));

test("a copied project folder's pictures keep their names in the copy", () =>
  inScratch(async (dir) => {
    const job = join(dir, "job");
    mkdirSync(job);
    const { plan, tag } = await project(job);
    writeFileSync(join(job, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    assert.equal(run(job, "write", "rev-1.edit.ts").status, 0);
    const copy = join(dir, "job-copy");
    cpSync(job, copy, { recursive: true });

    const { status, json } = run(copy, "write", "rev-1.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    assert.equal(sheetsCheck(json).sheets![0]!.png, join(copy, "out/plan.layout-Sheet.png"));
    assert.deepEqual(readdirSync(join(copy, "out")).sort(), [
      ".tsdraft-write.json",
      "plan.dxf",
      "plan.layout-Sheet.pdf",
      "plan.layout-Sheet.png",
    ]);
    const record = JSON.parse(readFileSync(join(copy, "out/.tsdraft-write.json"), "utf8"));
    assert.equal(
      record.pictures["plan.layout-Sheet.png"].sheet,
      relative(join(copy, "out"), join(copy, "plan.dxf")),
    );
  }));

test("two jobs whose out folders link to one folder name their pictures apart", () =>
  inScratch(async (dir) => {
    const shared = join(dir, "shared");
    mkdirSync(shared);
    const jobs = ["j1", "j2"].map((name) => join(dir, name));

    for (const job of jobs) {
      mkdirSync(job);
      symlinkSync("../shared", join(job, "out"));
    }

    const pngs = [];

    for (const job of jobs) {
      const { plan, tag } = await project(job);
      writeFileSync(join(job, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
      const { status, json } = run(job, "write", "rev-1.edit.ts", "--in-place");
      assert.equal(status, 0, JSON.stringify(json));
      pngs.push(relative(join(job, "out"), sheetsCheck(json).sheets![0]!.png));
    }

    assert.deepEqual(pngs, ["plan.layout-Sheet.png", "plan.layout-Sheet-2.png"]);
  }));

test("a record that names a sheet by its absolute path still reads", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    mkdirSync(join(dir, "out"));
    writeFileSync(
      join(dir, "out/.tsdraft-write.json"),
      JSON.stringify({
        copies: {},
        pictures: {
          "plan.layout-Sheet.png": {
            sha256: sha256("a picture of the other job's sheet"),
            sheet: join(dir, "other/plan.dxf"),
          },
        },
      }),
    );
    writeFileSync(join(dir, "out/plan.layout-Sheet.png"), "a picture of the other job's sheet");
    mkdirSync(join(dir, "other"));
    writeFileSync(join(dir, "other/plan.dxf"), readFileSync(join(dir, "plan.dxf")));

    const { status, json } = run(dir, "write", "rev-1.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    assert.equal(sheetsCheck(json).sheets![0]!.png, join(dir, "out/plan.layout-Sheet-2.png"));
  }));

test("a folder at the record's path is refused before writing pictures", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    mkdirSync(join(dir, "out/.tsdraft-write.json"), { recursive: true });
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    const { status, json } = run(dir, "write", "rev-1.edit.ts");
    assert.equal(status, 2);
    assert.match(json.files[0].reason, /is there and is no record of a write/);
    assert.equal(existsSync(join(dir, "out/plan.dxf")), false);
    assert.deepEqual(readdirSync(join(dir, "out")), [".tsdraft-write.json"]);
  }));

test("a named sheet shows an edit through a nested attachment with no paper of its own", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    const bridge = createDrawing({ units: "ft" });
    bridge.xref("PLAN", "plan.dwg", { attach: true }).insert("PLAN", [-400, 0]);
    writeFileSync(join(dir, "bridge.dxf"), toDXF(bridge.build()).replaceAll(".dwg", ".dxf"));
    const sheet = createDrawing({ units: "ft" });
    sheet.xref("BRIDGE", "bridge.dwg", { attach: true }).insert("BRIDGE", [600, 0]);
    sheet.layout("Plan", { paper: "ARCH D" }, (s) =>
      s.viewport([2, 2], 20, 16, { center: [250, 30], ratio: 120 }),
    );
    writeFileSync(join(dir, "nested.dxf"), toDXF(sheet.build()).replaceAll(".dwg", ".dxf"));
    writeFileSync(join(dir, "rev.edit.ts"), editFile(plan, ["nested.dxf"], `e.erase("${tag}");`));
    const { status, json } = run(dir, "write", "rev.edit.ts");
    assert.equal(status, 0, JSON.stringify(json));
    const check = sheetsCheck(json);
    assert.ok(check.passed);
    const drawn = check.sheets!.find((s) => s.file === join(dir, "nested.dxf"));
    assert.equal(drawn?.layout, "Plan");
    assert.ok(existsSync(drawn!.pdf));
    assert.ok(existsSync(drawn!.png));
  }));

test("write names a layout with no page setup and asks for a paper size", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "in" });
    d.layout("Sheet", { paper: "ARCH D" }, () => d.line([1, 1], [2, 2]));

    const plan = toDXF(d.build()).replace(
      /4\r\nARCH_full_bleed_D_[^\r]+\r\n([\s\S]*?)44\r\n[\d.]+\r\n45\r\n[\d.]+\r\n/,
      "4\r\n\r\n$1" + "44\r\n0\r\n45\r\n0\r\n",
    );

    const layout = (await readDXF(plan, { geometry: true })).layouts[0]!;
    assert.deepEqual(layout.paperSize, [0, 0]);
    assert.equal(layout.media, "");
    writeFileSync(join(dir, "plan.dxf"), plan);
    const line = layout.entities![0]!.handle!;
    writeFileSync(join(dir, "rev.edit.ts"), editFile(sha256(plan), [], `e.erase("${line}");`));
    const { status, json } = run(dir, "write", "rev.edit.ts");
    assert.equal(status, 2);
    assert.match(sheetsCheck(json).problems.join("\n"), /Sheet.*no page setup.*paper size/i);
    assert.equal(json.files[0].written, false);
  }));

test("a sheet an edit names that attaches no xref of its file fails the sheets' check", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    writeFileSync(join(dir, "A-101.dxf"), readFileSync(join(dir, "plan.dxf")));
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, ["A-101.dxf"], `e.erase("${tag}");`));
    const { status, json } = run(dir, "write", "rev-1.edit.ts");
    assert.equal(status, 2);
    assert.match(sheetsCheck(json).problems.join("\n"), /A-101\.dxf attaches no xref/);
  }));

/** The sheets' check of a job's first file, as `writeEdits` gives it. */
const sheetsOf = (job: WriteJob) => job.files[0]!.checks!.find((c) => c.check === "sheets")!;

/** Writes `data` where a wrapped write was asked to. */
type WriteTo = (data: string | Uint8Array) => void;

/**
 * Runs `tsdraft write` of the edit file in this process, with each write of a file given to `wrap`
 * while it runs, with the file's path, its data and Node's own write of it, and gives the job.
 */
async function writeWith(
  dir: string,
  edit: string,
  wrap: (path: string, data: string | Uint8Array, write: WriteTo) => void,
) {
  const { findReaders } = await import("../src/readers.ts");
  const { writeEdits } = await import("../src/write.ts");
  const file = join(dir, edit);
  const readers = findReaders({ cwd: dir, inputs: [file] });
  const { openSync, writeFileSync: write } = fs;
  // The path each descriptor was opened at, since a whole write writes through one.
  const opened = new Map<number, string>();

  fs.openSync = (path, ...rest) => {
    const fd = openSync(path, ...rest);
    opened.set(fd, String(path));

    return fd;
  };

  fs.writeFileSync = (to, data, ...rest) => {
    const path = Number.isInteger(to) ? (opened.get(Number(to)) ?? "") : String(to);
    // SAFETY: the command writes only strings and bytes.
    wrap(path, data as string | Uint8Array, (bytes) => write(to, bytes, ...rest));
  };

  syncBuiltinESMExports();

  try {
    return await writeEdits([file], { readers, cwd: dir, root: dir });
  } finally {
    fs.openSync = openSync;
    fs.writeFileSync = write;
    syncBuiltinESMExports();
  }
}

test("write draws no pictures through a link below out", () =>
  inScratch(async (dir) => {
    mkdirSync(join(dir, "sub"));
    const { plan, tag } = await project(join(dir, "sub"));
    writeFileSync(
      join(dir, "rev-1.edit.ts"),
      editFile(plan, [], `e.erase("${tag}");`).replace("./plan.dxf", "./sub/plan.dxf"),
    );
    mkdirSync(join(dir, "out/other"), { recursive: true });
    symlinkSync("other", join(dir, "out/sub"));
    const { status, json } = run(dir, "write", "rev-1.edit.ts", "--root", dir);
    assert.equal(status, 2, JSON.stringify(json));
    assert.match(sheetsCheck(json).problems.join("\n"), /never writes through/);
    assert.deepEqual(readdirSync(join(dir, "out/other")), []);
  }));

test("a failed copy does not clean up pictures through a folder link", () =>
  inScratch(async (dir) => {
    mkdirSync(join(dir, "sub"));
    const { plan, tag } = await project(join(dir, "sub"));
    writeFileSync(
      join(dir, "rev-1.edit.ts"),
      editFile(plan, [], `e.erase("${tag}");`).replace("./plan.dxf", "./sub/plan.dxf"),
    );

    const job = await writeWith(dir, "rev-1.edit.ts", (path, data, write) => {
      if (path.includes(".tsdraft-write.json")) {
        renameSync(join(dir, "out/sub"), join(dir, "moved"));
        symlinkSync("../moved", join(dir, "out/sub"));

        for (const name of readdirSync(join(dir, "moved")))
          if (name.includes(".tsdraft-write")) rmSync(join(dir, "moved", name));
      }

      write(data);
    });

    assert.equal(job.files[0]!.written, false);
    assert.deepEqual(readdirSync(join(dir, "moved")).sort(), [
      "plan.layout-Sheet.pdf",
      "plan.layout-Sheet.png",
    ]);
  }));

test("a write never saves its record over a link made there as it ran", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    writeFileSync(join(dir, "record.json"), JSON.stringify({ copies: {} }));
    const record = join(dir, "out/.tsdraft-write.json");

    // A link at the record's path, made as the first picture is written.
    const job = await writeWith(dir, "rev-1.edit.ts", (path, data, write) => {
      write(data);

      if (path.includes(".png") && !existsSync(record)) symlinkSync("../record.json", record);
    });

    const [file] = job.files;
    assert.equal(file!.written, false);
    assert.match(sheetsOf(job).problems.join("\n"), /is there and is no record of a write/);
    assert.equal(lstatSync(record).isSymbolicLink(), true);
    assert.equal(readFileSync(join(dir, "record.json"), "utf8"), JSON.stringify({ copies: {} }));
    assert.equal(existsSync(join(dir, "out/plan.dxf")), false);
  }));

test("a sheet whose PDF cannot be written leaves no PNG of it, on the disk or in the record", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));

    const job = await writeWith(dir, "rev-1.edit.ts", (path, data, write) => {
      if (path.includes(".pdf"))
        throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      write(data);
    });

    assert.equal(job.files[0]!.written, false);
    assert.match(sheetsOf(job).problems.join("\n"), /ENOSPC/);
    assert.deepEqual(readdirSync(join(dir, "out")), [".tsdraft-write.json"]);
    const record = JSON.parse(readFileSync(join(dir, "out/.tsdraft-write.json"), "utf8"));
    assert.equal(record.pictures, undefined);
  }));

test("a sheet whose recorded PDF fails part way through its write leaves no file a later write refuses", () =>
  inScratch(async (dir) => {
    const { plan, tag } = await project(dir);
    writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
    assert.equal(run(dir, "write", "rev-1.edit.ts").status, 0);

    // The PDF's write makes its file, writes part of it, and then finds the disk full.
    const job = await writeWith(dir, "rev-1.edit.ts", (path, data, write) => {
      if (path.includes(".pdf")) {
        write(data.slice(0, 100));
        throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      }

      write(data);
    });

    assert.equal(job.files[0]!.written, false);
    // Each picture left is the one the record names.
    const record = JSON.parse(readFileSync(join(dir, "out/.tsdraft-write.json"), "utf8"));

    for (const name of readdirSync(join(dir, "out")).filter((n) => /\.(png|pdf)$/.test(n)))
      assert.equal(
        record.pictures?.[name]?.sha256,
        sha256(readFileSync(join(dir, "out", name))),
        name,
      );

    const again = run(dir, "write", "rev-1.edit.ts");
    assert.equal(again.status, 0, JSON.stringify(again.json));
  }));

const prlimit = spawnSync("prlimit", ["--version"]).status === 0;

// The copy is about 7 kB and the sheet's PNG about 16 kB, so a cap of 10 kB on a file's size stops
// the PNG's write partway. Node ignores the signal the cap raises and gets an error.
test(
  "a sheet whose picture cannot be written whole leaves no part of it, and no file of its own",
  { skip: prlimit ? false : "needs prlimit, to cap the size of a file" },
  () =>
    inScratch(async (dir) => {
      const { plan, tag } = await project(dir);
      writeFileSync(join(dir, "rev-1.edit.ts"), editFile(plan, [], `e.erase("${tag}");`));
      const limits = ["prlimit", "--core=1:1", "--fsize=10000", "--"];
      const { status, json } = runUnder(limits, dir, "write", "rev-1.edit.ts");
      assert.equal(status, 2);
      assert.match(sheetsCheck(json).problems.join("\n"), /EFBIG/);
      assert.deepEqual(readdirSync(join(dir, "out")), [".tsdraft-write.json"]);
    }),
);
