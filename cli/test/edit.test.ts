// The preview of an edit file: `render` and `dev` draw the firm's file as it will plot after the
// edit, a second picture of what the edit changes, and each statement with its call and its box.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import fs, { chmodSync } from "node:fs";
import { open } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createDrawing, readDXF, toDXF } from "tsdraft";
import { Builder } from "../src/build.ts";
import type { BuildState } from "../src/state.ts";
import { timeLimit } from "../../test/time-limit.ts";
import { screened } from "../../test/plot-table.ts";
import { projectPlotStyles } from "../src/plot-styles.ts";
import { inScratch } from "./scratch.ts";

const root = join(import.meta.dirname, "..");

/** A plan of a wall, a tag and a note, and a sheet that shows it through a viewport. */
async function plan(dir: string) {
  const d = createDrawing({ units: "ft" });
  d.layer("A-WALL", { color: 1 }).layer("A-ANNO", { color: 3 });
  d.layer("A-WALL", {}, () => d.rect([0, 0], 100, 60));
  d.layer("A-ANNO", {}, () => {
    d.text([10, 50], "TAG", { height: 2 });
    d.circle([50, 30], 5);
  });
  d.layout("Sheet", { paper: "ARCH D" }, (s) => {
    s.viewport([2, 2], 20, 16, { center: [50, 30], ratio: 120 });
  });
  const bytes = new TextEncoder().encode(toDXF(d.build()));
  writeFileSync(join(dir, "plan.dxf"), bytes);
  const read = await readDXF(bytes, { geometry: true });
  const [wall, tag, circle] = (read.model.entities ?? []).map((e) => e.handle!);

  return { sha: createHash("sha256").update(bytes).digest("hex"), wall, tag, circle };
}

/** An edit file of plan.dxf, its statements on the lines after the first. */
const editFile = (sha256: string, ...statements: string[]) =>
  [
    `import { editDrawing } from "tsdraft";`,
    `export default editDrawing({ file: "./plan.dxf", sha256: ${JSON.stringify(sha256)}, name: "rev-1" }, (e) => {`,
    ...statements.map((s) => `  ${s}`),
    `});`,
  ].join("\n");

function run(...args: string[]) {
  return runIn({}, ...args);
}

/** Runs the command with `env` added to the environment. */
function runIn(env: Record<string, string>, ...args: string[]) {
  const done = spawnSync(process.execPath, [join(root, "src/cli.ts"), ...args], {
    encoding: "utf8",
    timeout: 120_000,
    env: { ...process.env, ...env },
  });

  return { status: done.status, json: JSON.parse(done.stdout) };
}

const render = (file: string, out: string) => {
  const { status, json } = run("render", file, "--out", out, "--width", "400");

  // SAFETY: the command writes its state as the JSON of a BuildState.
  return { status, state: json as BuildState };
};

test("render draws an edit file's source after the edit, and a picture of what it changes", () =>
  inScratch(async (dir) => {
    const { sha, wall, tag, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      editFile(
        sha,
        `e.erase(${JSON.stringify(tag)});`,
        `e.move(["${circle}"], { by: [20, 0] });`,
        `e.change("${wall}", { color: 5 });`,
        `e.model((d) => d.layer("A-ANNO", () => d.line([0, 0], [5, 5])));`,
      ),
    );
    const { status, state } = render(file, dir);
    assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));
    const edited = readFileSync(state.outputs.svg!, "utf8");
    assert.doesNotMatch(edited, new RegExp(`data-id="${tag}"`));
    assert.match(edited, /<circle cx="70" cy="30"/);
    const changes = state.outputs.changes!;
    assert.equal(changes.svg, join(dir, "rev-1.edit.changes.svg"));
    assert.equal(changes.png, join(dir, "rev-1.edit.changes.png"));
    const marked = readFileSync(changes.svg!, "utf8");

    for (const mark of ["erased", "moved-from", "moved", "added"])
      assert.match(marked, new RegExp(`data-change="${mark}"`));
    assert.deepEqual(
      changes.layouts.map((l) => [l.name, l.svg]),
      [["Sheet", join(dir, "rev-1.edit.layout-Sheet.changes.svg")]],
    );
    assert.match(readFileSync(changes.layouts[0]!.svg, "utf8"), /data-change="moved"/);
    const { edit } = state;
    // `moved` counts the changed wall, which is drawn again as the moved circle is.
    assert.deepEqual(
      [edit?.source, edit?.applied, edit?.erased, edit?.moved],
      [join(dir, "plan.dxf"), true, 1, 2],
    );
    assert.deepEqual(
      edit?.statements.map((s) => [s.kind, s.handles, s.call?.file, s.call?.line]),
      [
        ["erase", [tag], file, 3],
        ["move", [circle], file, 4],
        ["change", [wall], file, 5],
      ],
    );
    // The move's box holds the circle where it was and where it goes, and so does its sheet's.
    assert.deepEqual(edit?.statements[1]!.box, { min: [45, 25], max: [75, 35] });
    assert.equal(edit?.statements[1]!.layouts[0]?.name, "Sheet");
    // A change's box is its entity's, so `--view` goes to it.
    assert.deepEqual(edit?.statements[2]!.box, { min: [0, 0], max: [100, 60] });
  }));

test("edit.moved counts a text whose value changes, which moves nothing", () =>
  inScratch(async (dir) => {
    const { sha, tag } = await plan(dir);
    const file = join(dir, "text.edit.ts");
    writeFileSync(file, editFile(sha, `e.change(${JSON.stringify(tag)}, { text: "NOTE" });`));
    const { status, state } = render(file, dir);
    assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));
    assert.deepEqual([state.edit?.erased, state.edit?.moved], [0, 1]);
    assert.match(readFileSync(state.outputs.changes!.svg!, "utf8"), /data-change="moved"/);
  }));

test("an edit planned on other bytes is an error, and the pictures draw the file as it is", () =>
  inScratch(async (dir) => {
    const { tag } = await plan(dir);
    const file = join(dir, "stale.edit.ts");
    writeFileSync(file, editFile("0".repeat(64), `e.erase(${JSON.stringify(tag)});`));
    const { status, state } = render(file, dir);
    assert.equal(status, 2);
    assert.equal(state.ok, true);
    assert.deepEqual([state.edit?.applied, state.edit?.erased, state.edit?.moved], [false, 0, 0]);
    const [hash] = state.diagnostics;
    assert.equal(hash?.rule, "edit-hash");
    assert.match(hash!.message, /draw it as it is, without the edit/);
    assert.match(readFileSync(state.outputs.svg!, "utf8"), new RegExp(`data-id="${tag}"`));
  }));

test("lintEdit's errors come with their calls, and write refuses the edit, naming them", () =>
  inScratch(async (dir) => {
    const { sha, tag } = await plan(dir);
    const file = join(dir, "missing.edit.ts");
    writeFileSync(file, editFile(sha, `e.erase(${JSON.stringify(tag)});`, `e.erase("FFFFF");`));
    const { status, state } = render(file, dir);
    assert.equal(status, 2);
    const missing = state.diagnostics.find((d) => d.rule === "edit-missing");
    assert.deepEqual(
      [missing?.severity, missing?.statement, missing?.handle, missing?.call?.line],
      ["error", 1, "FFFFF", 4],
    );
    // The statement that applies is drawn.
    assert.equal(state.edit?.erased, 1);
    const written = run("write", file, "--out", join(dir, "out"));
    assert.equal(written.status, 2);
    const [result] = written.json.files;
    assert.equal(result.written, false);
    assert.match(result.reason, /^lintEdit gives an error for the edit, the first edit-missing/);
    assert.deepEqual(
      result.diagnostics.map((d: { rule: string; call?: { line: number } }) => [
        d.rule,
        d.call?.line,
      ]),
      [["edit-missing", 4]],
    );
  }));

test("dev serves the picture of an edit's changes at ?changes=1, drawn when asked for", () =>
  inScratch(async (dir) => {
    const { sha, tag } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(file, editFile(sha, `e.erase(${JSON.stringify(tag)});`));

    const server = spawn(process.execPath, [join(root, "src/cli.ts"), "dev", file], {
      stdio: ["ignore", "pipe", "inherit"],
    });

    try {
      const base = await new Promise<string>((resolve) =>
        server.stdout.on("data", (b: Buffer) => {
          const url = /http:\/\/\S+/.exec(b.toString())?.[0];

          if (url) resolve(url);
        }),
      );

      // SAFETY: the server answers state.json with the JSON of a BuildState.
      const state = (await (await fetch(`${base}/state.json?after=0`)).json()) as BuildState;
      assert.equal(state.ok, true, JSON.stringify(state.error));
      const at = `${base}/drawing.svg?session=${state.session}&build=${state.build}`;
      assert.equal(state.outputs.changes?.svg, `${at}&changes=1`);
      assert.equal(state.outputs.changes?.layouts[0]?.svg, `${at}&layout=Sheet&changes=1`);
      const changes = await (await fetch(state.outputs.changes!.svg!)).text();
      assert.match(changes, /data-change="erased"/);
      const sheet = await fetch(state.outputs.changes!.layouts[0]!.svg);
      assert.equal(sheet.status, 200);
      const edited = await (await fetch(state.outputs.svg!)).text();
      assert.doesNotMatch(edited, /data-change=/);
    } finally {
      server.kill();
    }
  }));

test("an edit that gives an xref a new path has no picture of changes in render or dev", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "ft" });
    d.xref("MODEL", "old/M-1.dwg", { attach: true });
    d.insert("MODEL", [0, 0]);
    d.line([0, 0], [10, 0]);
    d.layout("Sheet", { paper: "ARCH D" }, (s) => {
      s.viewport([2, 2], 20, 16, { center: [5, 0], ratio: 12 });
    });
    const bytes = toDXF(d.build());
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const file = join(dir, "repath.edit.ts");
    const sha = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(file, editFile(sha, `e.xref("MODEL", { path: "M-1.dwg" });`));
    const { status, state } = render(file, dir);
    assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));
    assert.equal(state.outputs.changes, null);
    assert.ok(state.outputs.svg && state.outputs.layouts.length === 1);
    assert.ok(state.outputs.layouts[0]!.coverage?.occupiedPercent);
    assert.deepEqual(
      readdirSync(dir).filter((f) => f.includes(".changes.")),
      [],
    );
    assert.ok(state.diagnostics.some((g) => g.rule === "edit-xref" && g.severity === "warning"));

    const server = spawn(process.execPath, [join(root, "src/cli.ts"), "dev", file], {
      stdio: ["ignore", "pipe", "inherit"],
    });

    try {
      const base = await new Promise<string>((resolve) =>
        server.stdout.on("data", (b: Buffer) => {
          const url = /http:\/\/\S+/.exec(b.toString())?.[0];

          if (url) resolve(url);
        }),
      );

      // SAFETY: the server answers state.json with the JSON of a BuildState.
      const shown = (await (await fetch(`${base}/state.json?after=0`)).json()) as BuildState;
      assert.equal(shown.ok, true, JSON.stringify(shown.error));
      assert.equal(shown.outputs.changes, null);
      const asked = await fetch(`${shown.outputs.svg!}&changes=1`);
      assert.equal(asked.status, 404);
    } finally {
      server.kill();
    }
  }));

/** Runs `tsdraft write` with `args`, and gives its exit code and its JSON. */
function writeRun(...args: string[]) {
  const done = spawnSync(process.execPath, [join(root, "src/cli.ts"), "write", ...args], {
    encoding: "utf8",
    timeout: 120_000,
  });

  return { status: done.status, job: JSON.parse(done.stdout) };
}

/** A render of `file` to `to` with `--dxf`, its JSON a BuildState. */
const renderDxf = (file: string, to: string, ...more: string[]) => {
  const out = join(file, "..");

  const { status, json } = run(
    "render",
    file,
    "--out",
    out,
    "--width",
    "400",
    "--dxf",
    to,
    ...more,
  );

  // SAFETY: the command writes its state as the JSON of a BuildState.
  return { status, state: json as BuildState };
};

/** What the edits of `overBackground` do by default: place a note by the xrefs, and say what they were. */
const PLACES = [
  `const [p] = drawCallouts(d, read, [{ id: "a", text: "NOTE", to: [0, 0], style: "N" }], { xrefs });`,
  `const bg = xrefs.BG.read.model.entities.length;`,
  `d.text([20, 20], \`GIVEN \${Object.keys(xrefs).join()} \${bg} \${p.placed}\`, { height: 0.1 });`,
];

/**
 * A sheet that shows the xref `BG`, `bg.dxf`, which holds a line and the text `BACKGROUND`, and an
 * edit of it whose function names `params` and draws in model space by `body`.
 */
async function overBackground(dir: string, params = "e, read, xrefs", body = PLACES) {
  const background = createDrawing({ units: "in" });
  background.line([-5, 0.5], [5, 0.5]);
  background.text([-5, 5], "BACKGROUND", { height: 0.1 });
  writeFileSync(join(dir, "bg.dxf"), toDXF(background.build()));
  const d = createDrawing({ units: "in" });
  d.leaderStyle({ name: "N", textHeight: 0.1, arrowSize: 0.05, landing: 0.1, gap: 0.05 });
  d.xref("BG", "bg.dwg", { attach: true });
  d.insert("BG", [0, 0]);
  // The builder names only a DWG, which a test cannot read, so the file's path names the DXF.
  const bytes = toDXF(d.build()).replace("bg.dwg", "bg.dxf");
  writeFileSync(join(dir, "plan.dxf"), bytes);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const file = join(dir, "notes.edit.ts");
  writeFileSync(
    file,
    [
      `import { drawCallouts, editDrawing } from "tsdraft";`,
      `export default editDrawing({ file: "./plan.dxf", sha256: "${sha}", name: "notes", ratio: 1 }, (${params}) =>`,
      `  e.model((d) => {`,
      ...body.map((line) => `    ${line}`),
      `  }),`,
      `);`,
    ].join("\n"),
  );

  return file;
}

/**
 * Runs `tsdraft write` in a new project, `project`, whose read cache starts empty, and gives its exit
 * code and JSON.
 */
function writeCold(project: string, ...args: string[]) {
  mkdirSync(join(project, "node_modules"), { recursive: true });
  writeFileSync(join(project, "package.json"), '{ "dependencies": { "tsdraft": "*" } }');
  symlinkSync(join(root, ".."), join(project, "node_modules", "tsdraft"), "dir");

  const done = spawnSync(process.execPath, [join(root, "src/cli.ts"), "write", ...args], {
    cwd: project,
    encoding: "utf8",
    timeout: 120_000,
  });

  return { status: done.status, job: JSON.parse(done.stdout) };
}

test("an edit's function that takes the xrefs is given the render's reads of them, in render and in write", () =>
  inScratch(async (dir) => {
    const file = await overBackground(dir);
    const { status, state } = render(file, dir);
    assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));
    assert.match(readFileSync(state.outputs.svg!, "utf8"), />GIVEN BG 2 true</);

    // The written copy is made in `write`'s own process, which reads the xrefs the same way.
    const to = join(dir, "copy", "plan.dxf");
    const written = renderDxf(file, to);
    assert.equal(written.status, 0, JSON.stringify(written.state));
    const copy = await readDXF(readFileSync(to), { geometry: true });
    const texts = (copy.model.entities ?? []).flatMap((e) => (e.kind === "text" ? [e.value] : []));
    assert.deepEqual(texts, ["GIVEN BG 2 true"]);

    // An xref whose file is gone is not given, so the notes are refused rather than placed.
    renameSync(join(dir, "bg.dxf"), join(dir, "bg.dxf.gone"));
    const gone = render(file, dir);
    assert.notEqual(gone.status, 0);
    assert.match(gone.state.error?.message ?? "", /model space shows the xref "BG", and no read/);
  }));

test("write reads an edit's xrefs cold within a time limit under the default read's, and a function of two parameters reads none", () =>
  inScratch(async (dir) => {
    const file = await overBackground(dir);

    const bg = createHash("sha256")
      .update(readFileSync(join(dir, "bg.dxf")))
      .digest("hex");

    /** The SHA-256 of each file whose read the cache of `project` keeps. */
    const kept = (project: string) => {
      const reads = join(project, "node_modules", ".cache", "tsdraft", "reads");

      return readdirSync(reads)
        .filter((name) => name.endsWith(".json"))
        .map((name) => JSON.parse(readFileSync(join(reads, name), "utf8")).sha256);
    };

    // Each read's CPU limit must fit under the one `write` sets its edit's process from this.
    const cold = join(dir, "cold");
    const written = writeCold(cold, file, "--timeout", "60000", "--out", join(dir, "copy"));
    assert.equal(written.status, 0, JSON.stringify(written.job));
    assert.ok(kept(cold).includes(bg));

    const two = await overBackground(dir, "e, read", [`d.text([20, 20], "TWO", { height: 0.1 });`]);
    const fresh = join(dir, "fresh");
    const twoWritten = writeCold(fresh, two, "--out", join(dir, "two"));
    assert.equal(twoWritten.status, 0, JSON.stringify(twoWritten.job));
    // `write` reads the source and the copy, and the xref only for a function that takes it.
    assert.equal(kept(fresh).includes(bg), false);
  }));

test("write skips an xref over its file size limit", () =>
  inScratch(async (dir) => {
    const file = await overBackground(dir, "e, read, xrefs", [
      'd.text([20, 20], xrefs.BG ? "GIVEN" : "SKIPPED", { height: 0.1 });',
    ]);

    const background = createDrawing({ units: "in" });

    for (let n = 0; n < 400; n++) background.line([n, 0], [n, 1]);
    const bg = toDXF(background.build());
    const maxFileBytes = 32_000;
    assert.ok(Buffer.byteLength(bg) > maxFileBytes);
    writeFileSync(join(dir, "bg.dxf"), bg);

    const { findReaders } = await import("../src/readers.ts");
    const { writeEdits } = await import("../src/write.ts");
    const readers = findReaders({ cwd: dir, inputs: [file] });
    const out = join(dir, "out");
    const to = join(out, "copy.dxf");
    const job = await writeEdits([file], { readers, cwd: dir, out, to, limits: { maxFileBytes } });
    assert.equal(job.files[0]?.written, true, JSON.stringify(job.files));
    const copy = await readDXF(readFileSync(to), { geometry: true });
    const texts = (copy.model.entities ?? []).flatMap((e) => (e.kind === "text" ? [e.value] : []));
    assert.deepEqual(texts, ["SKIPPED"]);
  }));

test("write's xref reads share the edit's deadline, skipping those out of time", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "in" });
    d.xref("ONE", "silent-one.dwg", { attach: true });
    d.insert("ONE", [0, 0]);
    d.xref("TWO", "silent-two.dwg", { attach: true });
    d.insert("TWO", [10, 0]);
    const bytes = toDXF(d.build());
    writeFileSync(join(dir, "plan.dxf"), bytes);

    for (const name of ["silent-one.dwg", "silent-two.dwg"])
      writeFileSync(join(dir, name), randomUUID());

    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "notes.edit.ts");
    writeFileSync(
      file,
      [
        `import { editDrawing } from "tsdraft";`,
        // The reads' deadline is the edit's 200 s less its reserve of a quarter, 150 s. This edit
        // runs its clock ahead to just before that, so the first hanging read ends in about a
        // second and the second gets no time. The edit then draws the time on its clock: about
        // 150 s with the reserve, 170 s with only 30 s of it, and 200 s with none.
        `const realNow = Date.now;`,
        `let shift;`,
        `Date.now = () => {`,
        `  const now = realNow();`,
        `  shift ??= performance.timeOrigin + 149_000 - now;`,
        `  return now + shift;`,
        `};`,
        `const at = () => "AT " + Math.round((Date.now() - performance.timeOrigin) / 1000);`,
        `export default editDrawing({ file: "./plan.dxf", sha256: "${sha}", name: "notes" }, (e, read, xrefs) =>`,
        `  e.model((d) => {`,
        `    d.text([0, 0], "XREFS " + Object.keys(xrefs).length, { height: 0.1 });`,
        `    d.text([0, 1], at(), { height: 0.1 });`,
        `  }),`,
        `);`,
      ].join("\n"),
    );

    const project = join(dir, "project");
    const started = Date.now();

    const written = writeCold(
      project,
      file,
      "--reader",
      join(root, "test/fixtures/read/reader-a"),
      "--timeout",
      "200000",
      "--out",
      join(dir, "copy"),
    );

    assert.equal(written.status, 0, JSON.stringify(written.job));
    assert.ok(Date.now() - started < timeLimit(30_000), `${Date.now() - started} ms`);

    const [result] = written.job.files;
    assert.equal(result.written, true);
    assert.deepEqual(result.warnings, [
      `The xref "ONE", ${join(dir, "silent-one.dwg")}, is skipped: ran out of the edit's time for xref reads`,
      `The xref "TWO", ${join(dir, "silent-two.dwg")}, is skipped: ran out of the edit's time for xref reads`,
    ]);
    const copy = await readDXF(readFileSync(join(dir, "copy", "plan.dxf")), { geometry: true });
    const texts = (copy.model.entities ?? []).flatMap((e) => (e.kind === "text" ? [e.value] : []));
    assert.equal(texts[0], "XREFS 0");
    // The reads stopped at the edit's deadline less its reserve, by the edit's clock.
    const at = Number(texts[1]?.replace("AT ", ""));
    assert.ok(at >= 149 && at < 160, texts[1]);
  }));

test("write names each xref it could not give the edit's function, and stops at 16", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "in" });

    for (let k = 1; k <= 18; k++) d.xref(`X${k}`, `gone-${k}.dwg`).insert(`X${k}`, [0, 0]);
    const bytes = toDXF(d.build());
    const source = join(dir, "plan.dxf");
    writeFileSync(source, bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "notes.edit.ts");
    writeFileSync(
      file,
      [
        `import { editDrawing } from "tsdraft";`,
        `export default editDrawing({ file: "./plan.dxf", sha256: "${sha}", name: "notes" }, (e, read, xrefs) =>`,
        `  e.model((d) => d.text([0, 0], "XREFS " + Object.keys(xrefs).length, { height: 0.1 })),`,
        `);`,
      ].join("\n"),
    );
    const { status, job } = writeRun(file, "--out", join(dir, "copy"));
    assert.equal(status, 0, JSON.stringify(job));
    const { warnings } = job.files[0];
    assert.equal(warnings.length, 17, JSON.stringify(warnings));
    assert.equal(
      warnings[0],
      `The xref "X1" of ${source} is skipped: its path "gone-1.dwg" finds no file from that file's folder, nor by its name there`,
    );
    assert.equal(warnings[16], "2 more xrefs are skipped, or draw another file");
  }));

test("an edit's function with a default among its parameters is told to name all three, in render and in write", () =>
  inScratch(async (dir) => {
    const file = await overBackground(dir, "e, read, xrefs = {}");

    const told =
      /name all three parameters of the edit function, with no defaults, to be given the xrefs/;

    const { status, state } = render(file, dir);
    assert.notEqual(status, 0);
    assert.match(state.error?.message ?? "", told);
    // `write` makes the edit in a process of its own, which gives the same.
    const written = writeRun(file, "--out", join(dir, "copy"));
    assert.notEqual(written.status, 0);
    assert.match(written.job.files[0].reason, told);
  }));

test("dev draws an xref whose file appears after a build that found none, as the edit's function is given it", () =>
  inScratch(async (dir) => {
    const file = await overBackground(dir, "e, read, xrefs", [
      `d.text([20, 20], \`GIVEN \${Object.keys(xrefs).join()}\`, { height: 0.1 });`,
    ]);

    const background = readFileSync(join(dir, "bg.dxf"));
    rmSync(join(dir, "bg.dxf"));

    const server = spawn(process.execPath, [join(root, "src/cli.ts"), "dev", file], {
      stdio: ["ignore", "pipe", "inherit"],
    });

    try {
      const base = await new Promise<string>((resolve) =>
        server.stdout.on("data", (b: Buffer) => {
          const url = /http:\/\/\S+/.exec(b.toString())?.[0];

          if (url) resolve(url);
        }),
      );

      // SAFETY: the server answers state.json with the JSON of a BuildState.
      let state = (await (await fetch(`${base}/state.json?after=0`)).json()) as BuildState;
      assert.equal(state.ok, true, JSON.stringify(state.error));
      let svg = await (await fetch(state.outputs.svg!)).text();
      assert.doesNotMatch(svg, /BACKGROUND/);

      // The file appears, and the edit is saved again: each build that gives the function the
      // xref draws it too.
      writeFileSync(join(dir, "bg.dxf"), background);
      writeFileSync(`${file}.new`, `${readFileSync(file, "utf8")}\n// saved\n`);
      renameSync(`${file}.new`, file);

      for (let builds = 0; !/>GIVEN BG</.test(svg); builds++) {
        assert.ok(builds < 10, "no build gave the edit the xref");
        const asked = `${base}/state.json?after=${state.build}&session=${state.session}`;
        // SAFETY: as above.
        state = (await (await fetch(asked)).json()) as BuildState;
        assert.equal(state.ok, true, JSON.stringify(state.error));
        svg = await (await fetch(state.outputs.svg!)).text();
      }

      assert.match(svg, />BACKGROUND</);
    } finally {
      server.kill();
    }
  }));

test("render --dxf of an edit file of a DXF writes the copy tsdraft write makes, and exits 0", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    const source = join(dir, "plan.dxf");
    const before = readFileSync(source);
    writeFileSync(file, editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`));
    const to = join(dir, "copy", "plan.dxf");
    // No --check: tsc would check the whole package, and other tests write files into it.
    const args = ["--out", dir, "--width", "400", "--brief", "--dxf", to];
    const { status, json } = run("render", file, ...args);

    assert.equal(status, 0, JSON.stringify(json));
    assert.equal(resolve(json.dxf), to);
    assert.equal(json.dxfError, undefined);
    assert.deepEqual(readFileSync(source), before);
    assert.notDeepEqual(readFileSync(to), before);
    const copy = readFileSync(to);

    // Beside the copy only write's record, which lists it; the pictures of the sheets are not kept.
    assert.deepEqual(readdirSync(join(dir, "copy")).sort(), [".tsdraft-write.json", "plan.dxf"]);

    // The loop renders again to the same path, and replaces its own copy.
    assert.equal(renderDxf(file, to).status, 0);

    // tsdraft write makes the same bytes, and replaces the render's copy; a render replaces write's.
    const written = writeRun(file, "--out", join(dir, "copy"));
    assert.equal(written.status, 0, JSON.stringify(written.job));
    assert.equal(written.job.files[0].copy, to);
    assert.deepEqual(readFileSync(to), copy);
    assert.equal(renderDxf(file, to).status, 0);

    // A copy a person changed is theirs.
    writeFileSync(to, "a person's change");
    const changed = renderDxf(file, to);
    assert.equal(changed.status, 1);
    assert.match(changed.state.outputs.dxfError ?? "", /changed since a write made it/);
    assert.equal(readFileSync(to, "utf8"), "a person's change");
  }));

test("render --dxf of an edit file never replaces a file a write did not make, nor the source", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    const source = join(dir, "plan.dxf");
    const before = readFileSync(source);
    writeFileSync(file, editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`));
    // Another of the firm's files beside the source, which the edit does not name.
    const other = join(dir, "A-102.dxf");
    writeFileSync(other, "the firm's A-102");
    const foreign = renderDxf(file, other);
    assert.equal(foreign.status, 1);
    assert.equal(foreign.state.outputs.dxf, null);
    assert.match(foreign.state.outputs.dxfError ?? "", /is a file a write did not make/);
    assert.equal(readFileSync(other, "utf8"), "the firm's A-102");
    const itself = renderDxf(file, source);
    assert.equal(itself.status, 1);
    assert.match(
      itself.state.outputs.dxfError ?? "",
      /is the source itself, which a write never replaces: give --dxf <another path>/,
    );
    assert.deepEqual(readFileSync(source), before);
  }));

test("render --dxf of an edit file writes nothing when the edit names another source than it built", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    // The same bytes under another name, which the edit names from its second load on.
    writeFileSync(join(dir, "b.dxf"), readFileSync(join(dir, "plan.dxf")));
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      [
        `import { existsSync, writeFileSync } from "node:fs";`,
        `const mark = new URL("./loaded", import.meta.url);`,
        `const again = existsSync(mark);`,
        `writeFileSync(mark, "");`,
        editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`).replace(
          `"./plan.dxf"`,
          `again ? "./b.dxf" : "./plan.dxf"`,
        ),
      ].join("\n"),
    );
    const to = join(dir, "copy.dxf");
    const { status, state } = renderDxf(file, to);
    assert.equal(state.edit?.source, join(dir, "plan.dxf"));
    assert.equal(status, 1);
    assert.match(state.outputs.dxfError ?? "", /names .*b\.dxf .* as when it was built/);
    assert.equal(existsSync(to), false);
  }));

test("render --dxf of an edit file whose source changed writes nothing, and exits 2", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(file, editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`));
    writeFileSync(join(dir, "plan.dxf"), `${readFileSync(join(dir, "plan.dxf"), "utf8")}\n`);
    const to = join(dir, "copy.dxf");
    writeFileSync(to, "an earlier copy");
    const { status, state } = renderDxf(file, to);
    assert.equal(status, 2);
    assert.ok(state.diagnostics.some((d) => d.rule === "edit-hash"));
    assert.equal(state.outputs.dxf, null);
    assert.match(state.outputs.dxfError ?? "", /The build reported errors/);
    assert.equal(readFileSync(to, "utf8"), "an earlier copy");
  }));

test("render --dxf of an edit file gives a failure to set up the write as dxfError, and exits 1", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(file, editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`));
    const to = join(dir, "copy.dxf");
    const args = ["--out", dir, "--width", "400", "--dxf", to];
    const { status, json } = runIn({ TMPDIR: join(dir, "missing") }, "render", file, ...args);
    // SAFETY: the command writes its state as the JSON of a BuildState.
    const state = json as BuildState;
    assert.equal(status, 1);
    assert.equal(state.outputs.dxf, null);
    assert.match(state.outputs.dxfError ?? "", /^The edited copy could not be written: .*ENOENT/);
    assert.equal(existsSync(to), false);
  }));

test("render --dxf of an edit file removes its write's folder when it is ended", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    // The build loads the edit once, and the write loads it again: from then on it waits.
    writeFileSync(
      file,
      [
        `import { existsSync, writeFileSync } from "node:fs";`,
        `const mark = new URL("./loaded", import.meta.url);`,
        `if (existsSync(mark)) await new Promise((go) => setTimeout(go, 60_000));`,
        `writeFileSync(mark, "");`,
        editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`),
      ].join("\n"),
    );
    const temporary = join(dir, "tmp");
    mkdirSync(temporary);
    const args = ["render", file, "--out", dir, "--width", "400", "--dxf", join(dir, "copy.dxf")];

    const child = spawn(process.execPath, [join(root, "src/cli.ts"), ...args], {
      env: { ...process.env, TMPDIR: temporary },
      stdio: "ignore",
    });

    const ended = new Promise((done) => child.once("exit", done));

    try {
      const started = Date.now();

      while (readdirSync(temporary).length === 0 && Date.now() - started < 60_000)
        await new Promise((go) => setTimeout(go, 50));
      assert.equal(readdirSync(temporary).length, 1);
      child.kill("SIGTERM");
      await ended;
      assert.deepEqual(readdirSync(temporary), []);
      assert.deepEqual(
        readdirSync(dir).filter((name) => name.includes("tsdraft-write")),
        [],
      );
    } finally {
      child.kill("SIGKILL");
    }
  }));

/** An edit file of plan.dxf that runs `head` first, with the count of its loads before as `n`. */
const countedEdit = (sha: string, head: string, statement: string) =>
  [
    `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";`,
    `const mark = new URL("./loads", import.meta.url);`,
    `const n = existsSync(mark) ? readFileSync(mark, "utf8").length : 0;`,
    `appendFileSync(mark, "x");`,
    head,
    editFile(sha, statement),
  ].join("\n");

test("render --dxf of an edit file never replaces a project's own file at the record's path", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(file, editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`));
    mkdirSync(join(dir, "copy"));
    const record = join(dir, "copy", ".tsdraft-write.json");
    writeFileSync(record, `{"owner":"project fixture"}`);
    const { status, state } = renderDxf(file, join(dir, "copy", "plan.dxf"));
    assert.equal(status, 1);
    assert.match(state.outputs.dxfError ?? "", /is there and is no record of a write/);
    assert.equal(readFileSync(record, "utf8"), `{"owner":"project fixture"}`);
    assert.equal(existsSync(join(dir, "copy", "plan.dxf")), false);
  }));

test("render --dxf of an edit file never replaces a file at the path it cannot read", (t) =>
  inScratch(async (dir) => {
    const to = join(dir, "other.dxf");
    writeFileSync(to, "the firm's other file");
    chmodSync(to, 0o200);

    try {
      readFileSync(to);

      return t.skip("this process can read a write-only file");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EACCES")) throw error;
    }

    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(file, editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`));
    const { status, state } = renderDxf(file, to);
    chmodSync(to, 0o600);
    assert.equal(status, 1);
    assert.match(state.outputs.dxfError ?? "", /cannot be read to tell whether a write made it/);
    assert.equal(readFileSync(to, "utf8"), "the firm's other file");
  }));

test("a write to a path of its own keeps its copy when the record beside it cannot be saved", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(file, editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`));
    const to = join(dir, "copy.dxf");
    // The record's rename fails, as when a folder came to its path after the checks.
    const renameSync = fs.renameSync;

    {
      fs.renameSync = (from: fs.PathLike, into: fs.PathLike) => {
        if (String(into) === join(dir, ".tsdraft-write.json"))
          throw Object.assign(new Error("EISDIR: illegal operation on a directory"), {
            code: "EISDIR",
          });
        renameSync(from, into);
      };

      syncBuiltinESMExports();
    }

    try {
      const { findReaders } = await import("../src/readers.ts");
      const { writeEdits } = await import("../src/write.ts");
      const { editHash } = await import("../src/edit-hash.ts");
      const readers = findReaders({ cwd: dir, inputs: [file] });
      const { default: edited } = await import(pathToFileURL(file).href);
      const source = realpathSync(join(dir, "plan.dxf"));
      const { dev, ino } = statSync(source);

      const job = await writeEdits([file], {
        readers,
        cwd: dir,
        out: join(dir, "pictures"),
        to,
        expect: {
          source,
          sha256: sha,
          sheets: [],
          found: { real: source, file: `${dev}:${ino}` },
          plan: editHash(edited.build(await readDXF(readFileSync(source), { geometry: true }))),
        },
      });

      const [result] = job.files;
      assert.equal(result?.written, false);
      assert.match(
        result?.reason ?? "",
        /holds the copy, but the record beside it could not be saved/,
      );
      assert.ok(existsSync(to));
    } finally {
      fs.renameSync = renameSync;
      syncBuiltinESMExports();
    }
  }));

test("render --dxf of an edit file writes nothing when the edit names another SHA-256 as it is applied", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const source = join(dir, "plan.dxf");
    const later = `${readFileSync(source, "utf8")}\n`;
    const laterSha = createHash("sha256").update(later).digest("hex");
    const file = join(dir, "rev-1.edit.ts");
    // The build and the write's first load see the first revision; the load that applies it, a second.
    writeFileSync(
      file,
      countedEdit(
        sha,
        `if (n >= 2) writeFileSync(new URL("./plan.dxf", import.meta.url), ${JSON.stringify(later)});\n` +
          `const sha = n >= 2 ? ${JSON.stringify(laterSha)} : ${JSON.stringify(sha)};`,
        `e.move(["${circle}"], { by: [20, 0] });`,
      ).replace(`sha256: ${JSON.stringify(sha)}`, "sha256: sha"),
    );
    const to = join(dir, "copy.dxf");
    const { status, state } = renderDxf(file, to);
    assert.equal(state.edit?.sha256, sha);
    assert.equal(status, 1);
    assert.match(
      state.outputs.dxfError ?? "",
      /the second time it was loaded than the first, or another SHA-256/,
    );
    assert.equal(existsSync(to), false);
  }));

test("render --dxf of an edit file writes nothing when a later load drops a sheet its build named", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const sheet = createDrawing({ units: "ft" });
    sheet.line([0, 0], [10, 0]);
    const sheetBytes = toDXF(sheet.build());
    const a101 = join(dir, "A-101.dxf");
    writeFileSync(a101, sheetBytes);
    // As if a write had made the sheet there: only the job's own files keep it.
    const sheetSha = createHash("sha256").update(sheetBytes).digest("hex");
    writeFileSync(
      join(dir, ".tsdraft-write.json"),
      JSON.stringify({ copies: { "A-101.dxf": sheetSha } }),
    );
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      countedEdit(sha, "", `e.move(["${circle}"], { by: [20, 0] });`).replace(
        `name: "rev-1" }`,
        `name: "rev-1", sheets: n === 0 ? ["./A-101.dxf"] : [] }`,
      ),
    );
    const { status, state } = renderDxf(file, a101);
    assert.equal(status, 1, JSON.stringify(state.outputs));
    assert.match(
      state.outputs.dxfError ?? "",
      /another edit now than the one its build previewed: it changed since, so build it again/,
    );
    assert.equal(readFileSync(a101, "utf8"), sheetBytes);
  }));

test("render --dxf of an edit file writes nothing when the edit it loads again is not the one it previewed", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    // The build previews a move of 20; the write's loads, as if the file were saved since, one of 40.
    writeFileSync(
      file,
      countedEdit(sha, "", `e.move(["${circle}"], { by: [n === 0 ? 20 : 40, 0] });`),
    );
    const to = join(dir, "copy.dxf");
    const { status, state } = renderDxf(file, to);
    assert.equal(status, 1);
    assert.match(state.outputs.dxfError ?? "", /another edit now than the one its build previewed/);
    assert.match(state.outputs.dxfError ?? "", /not the same on each run/);
    assert.equal(existsSync(to), false);
  }));

test("render --dxf of an edit file writes nothing when its source is a link pointed elsewhere after the build", async () => {
  // Pointed at b.dxf, the same bytes, on the write's first load, or on the load that reads it to
  // edit. As if a write had made `to`: only the build's own read keeps it.
  for (const [load, to] of [
    [1, "a.dxf"],
    [2, "b.dxf"],
  ] as const)
    await inScratch(async (dir) => {
      const { sha, circle } = await plan(dir);
      renameSync(join(dir, "plan.dxf"), join(dir, "a.dxf"));
      writeFileSync(join(dir, "b.dxf"), readFileSync(join(dir, "a.dxf")));
      symlinkSync("a.dxf", join(dir, "plan.dxf"));
      writeFileSync(join(dir, ".tsdraft-write.json"), JSON.stringify({ copies: { [to]: sha } }));
      const file = join(dir, "rev-1.edit.ts");
      writeFileSync(
        file,
        countedEdit(
          sha,
          [
            `import { symlinkSync, unlinkSync } from "node:fs";`,
            `const link = new URL("./plan.dxf", import.meta.url);`,
            `if (n === ${load}) { unlinkSync(link); symlinkSync("b.dxf", link); }`,
          ].join("\n"),
          `e.move(["${circle}"], { by: [20, 0] });`,
        ),
      );
      const before = readFileSync(join(dir, to));
      const { status, state } = renderDxf(file, join(dir, to));
      assert.equal(status, 1, `load ${load}`);
      assert.match(state.outputs.dxfError ?? "", /is not the file the build read, .*a\.dxf/);
      assert.deepEqual(readFileSync(join(dir, to)), before);
    });
});

test("render --dxf of an edit file takes no link, nor a record whose copies or pictures are not of a write, for a write's", () =>
  inScratch(async (dir) => {
    const { sha, circle } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(file, editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`));
    mkdirSync(join(dir, "copy"));
    const to = join(dir, "copy", "plan.dxf");
    const record = join(dir, "copy", ".tsdraft-write.json");
    const noRecord = /is there and is no record of a write/;
    writeFileSync(record, JSON.stringify({ copies: { "plan.dxf": "a project's own value" } }));
    const hashless = renderDxf(file, to);
    assert.equal(hashless.status, 1);
    assert.match(hashless.state.outputs.dxfError ?? "", noRecord);
    assert.equal(existsSync(to), false);
    // Pictures that are not each a SHA-256 and a sheet.
    writeFileSync(record, JSON.stringify({ copies: {}, pictures: { "plan.png": "a value" } }));
    const pictureless = renderDxf(file, to);
    assert.equal(pictureless.status, 1);
    assert.match(pictureless.state.outputs.dxfError ?? "", noRecord);
    assert.equal(existsSync(to), false);
    // A picture with a field a write never gives.
    const someSha = "a".repeat(64);
    const extra = { "plan.png": { sha256: someSha, sheet: "plan.dxf", owner: "a project" } };
    writeFileSync(record, JSON.stringify({ copies: {}, pictures: extra }));
    const extraField = renderDxf(file, to);
    assert.equal(extraField.status, 1);
    assert.match(extraField.state.outputs.dxfError ?? "", noRecord);
    assert.equal(existsSync(to), false);
    // A link at the record's path, to a record of another folder.
    writeFileSync(join(dir, "record.json"), JSON.stringify({ copies: {} }));
    rmSync(record);
    symlinkSync("../record.json", record);
    const linked = renderDxf(file, to);
    assert.equal(linked.status, 1);
    assert.match(linked.state.outputs.dxfError ?? "", noRecord);
    assert.equal(lstatSync(record).isSymbolicLink(), true);
    // A link at the copy's path, to a file whose bytes the record names.
    rmSync(record);
    const firm = join(dir, "firm.dxf");
    writeFileSync(firm, "the firm's file");
    symlinkSync("../firm.dxf", to);
    const firmSha = createHash("sha256").update("the firm's file").digest("hex");
    writeFileSync(record, JSON.stringify({ copies: { "plan.dxf": firmSha } }));
    const copy = renderDxf(file, to);
    assert.equal(copy.status, 1);
    assert.match(
      copy.state.outputs.dxfError ?? "",
      /plan\.dxf is a link, which a write never replaces/,
    );
    assert.equal(lstatSync(to).isSymbolicLink(), true);
    assert.equal(readFileSync(firm, "utf8"), "the firm's file");
  }));

test("render of a DWG with --dxf says to change it with an edit file and tsdraft write", () =>
  inScratch((dir) => {
    writeFileSync(join(dir, "sample.dwg"), "a DWG");

    const done = spawnSync(
      process.execPath,
      [join(root, "src/cli.ts"), "render", join(dir, "sample.dwg"), "--dxf", join(dir, "copy.dxf")],
      { encoding: "utf8", timeout: 120_000 },
    );

    assert.equal(done.status, 64);
    assert.match(done.stderr, /and a DWG with an edit file and tsdraft write/);
  }));

test("render --dxf of an edit file of a DWG names the tsdraft write that writes its copy, and exits 1", () =>
  inScratch(async (dir) => {
    // A reader and an editor of .dwg that take a DXF's bytes, so the edit of a DWG builds clean.
    const core = JSON.stringify(pathToFileURL(join(root, "../dist/index.js")).href);
    const reader = join(dir, "dwg-reader");
    mkdirSync(reader);
    writeFileSync(
      join(reader, "package.json"),
      JSON.stringify({
        name: "dwg-reader",
        type: "module",
        tsdraft: { readers: { ".dwg": "./read.js" }, editors: { ".dwg": "./edit.js" } },
      }),
    );
    writeFileSync(
      join(reader, "read.js"),
      `import { readDXF } from ${core};\n` +
        `export const readDrawingFile = (chunks, _name, options) => readDXF(chunks, options);\n`,
    );
    writeFileSync(join(reader, "edit.js"), `export { dxfEditor as editor } from ${core};\n`);
    const { sha, circle } = await plan(dir);
    renameSync(join(dir, "plan.dxf"), join(dir, "plan.dwg"));
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      editFile(sha, `e.move(["${circle}"], { by: [20, 0] });`).replace("./plan.dxf", "./plan.dwg"),
    );
    const to = join(dir, "copy.dxf");
    const { status, state } = renderDxf(file, to, "--reader", reader);
    assert.equal(state.drawing?.counts.errors, 0, JSON.stringify(state.error ?? state.diagnostics));
    assert.equal(status, 1);
    assert.equal(state.outputs.dxf, null);
    const command = `npx tsdraft write ${file} --reader ${reader}`;
    assert.equal(
      state.outputs.dxfError,
      `The edit's source, ${join(dir, "plan.dwg")}, is no DXF, and an edited copy is in its source's format, so it is not written as DXF: write it with \`${command}\``,
    );
    assert.equal(existsSync(to), false);

    // The command it names writes the copy, beside the edit file and never onto the source.
    const ran = spawnSync(
      "sh",
      ["-c", command.replace("npx tsdraft", `"${process.execPath}" "${join(root, "src/cli.ts")}"`)],
      {
        encoding: "utf8",
        timeout: 120_000,
      },
    );

    assert.equal(ran.status, 0, ran.stdout + ran.stderr);
    assert.equal(JSON.parse(ran.stdout).files[0].copy, join(dir, "out", "plan.dwg"));
    assert.ok(existsSync(join(dir, "out", "plan.dwg")));

    // An edit file beside out/plan.dwg that edits it: write's own out folder is the source's.
    const copied = join(dir, "out", "plan.dwg");
    const next = join(dir, "rev-2.edit.ts");
    writeFileSync(
      next,
      editFile(
        createHash("sha256").update(readFileSync(copied)).digest("hex"),
        `e.move(["${circle}"], { by: [20, 0] });`,
      )
        .replace("./plan.dxf", "./out/plan.dwg")
        .replace(`name: "rev-1"`, `name: "rev-2"`),
    );
    const onSource = renderDxf(next, to, "--reader", reader);
    assert.equal(onSource.state.drawing?.counts.errors, 0);
    assert.match(
      onSource.state.outputs.dxfError ?? "",
      new RegExp(
        `write it with \`npx tsdraft write ${next} --reader ${reader} --out <another folder>\`$`,
      ),
    );
  }));

test("render --dxf of an edit file whose build fails leaves the source as it was, and exits 1", () =>
  inScratch(async (dir) => {
    const { sha } = await plan(dir);
    const file = join(dir, "rev-1.edit.ts");
    const source = join(dir, "plan.dxf");
    const before = readFileSync(source);
    writeFileSync(file, editFile(sha, `throw new Error("mid-edit");`));
    const { status, json } = run("render", file, "--out", dir, "--width", "400", "--dxf", source);
    // SAFETY: the command writes its state as the JSON of a BuildState.
    const state = json as BuildState;
    assert.equal(status, 1);
    assert.equal(state.ok, false);
    assert.match(state.error?.message ?? "", /mid-edit/);
    assert.equal(state.outputs.dxf, null);
    assert.match(state.outputs.dxfError ?? "", /The build failed/);
    assert.deepEqual(readFileSync(source), before);
  }));

test("render warns of text an edit adds that lands on the file's text, and never of the file's own", () =>
  inScratch((dir) => {
    const d = createDrawing({ units: "in" });
    d.text([0, 0], "GENERAL NOTES", { height: 6 });
    // The firm's own two notes touch, as a firm's sheet often has them.
    d.text([0, -10], "1. DIMENSIONS ARE TO THE FACE OF STUD", { height: 4.5 });
    d.text([2, -11], "2. SEE SHEET A-601", { height: 4.5 });
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      editFile(
        sha,
        `e.model((d) => {`,
        `  d.text([10, 1], "3 TON AIR HANDLER", { height: 4.5 });`,
        `  d.text([0, -200], "EQUIPMENT SCHEDULE", { height: 6 });`,
        `});`,
      ),
    );
    const { status, state } = render(file, dir);
    assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));
    const warned = state.diagnostics.filter((w) => w.rule === "text-overlaps-text");
    assert.equal(warned.length, 1, JSON.stringify(state.diagnostics));
    assert.match(warned[0]!.message, /3 TON AIR HANDLER/);
    assert.ok(warned[0]!.handle);
  }));

test("render finds a project's plot style by file name and warns if the file cannot be used", () =>
  inScratch((dir) => {
    const d = createDrawing({ units: "in" });
    d.layer("STAMP", { color: 2 });
    d.layout("Plan", { paper: "ARCH D", plotStyle: "monochrome.ctb" }, () => {});
    const source = toDXF(d.build()).replaceAll("monochrome.ctb", "Engineer.ctb");
    const sha = createHash("sha256").update(source).digest("hex");
    writeFileSync(join(dir, "plan.dxf"), source);
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      editFile(
        sha,
        'e.layout("Plan", p=>p.layer("STAMP",()=>p.text([1,2],"APPROVED",{height:0.125,id:"stamp"})));',
      ),
    );

    const warnings = () => {
      const { status, state } = render(file, dir);
      assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));

      return state.diagnostics.filter((w) => w.rule === "edit-addition-layer");
    };

    assert.match(warnings()[0]!.message, /Screening was not checked.*Engineer\.ctb/);
    const styles = join(dir, "Plot Styles");
    mkdirSync(styles);
    const table = join(styles, "ENGINEER.CTB");
    writeFileSync(table, screened(2, 10));
    const pale = warnings();
    assert.equal(pale.length, 1, JSON.stringify(pale));
    assert.ok(pale[0]!.handle);
    assert.match(pale[0]!.message, /stamp.*STAMP.*Plan.*Engineer\.ctb.*230/);
    writeFileSync(table, screened(2, 100));
    assert.deepEqual(warnings(), []);
    writeFileSync(table, "not a table");
    assert.match(warnings()[0]!.message, /Screening was not checked/);
  }));

test("table lookup stays in the project and declines ambiguous or oversized files", () =>
  inScratch((dir) => {
    const source = join(dir, "input", "plan.dxf");
    const layouts = [{ plotStyleTable: "..\\elsewhere\\Test.ctb" }];
    const styles = () => projectPlotStyles(dir, source, layouts, () => {})["test.ctb"];
    const dark = screened(2, 100);
    const light = screened(2, 15);

    for (const name of ["input", "a", "b"]) mkdirSync(join(dir, name));
    writeFileSync(join(dir, "a", "Test.ctb"), dark);
    writeFileSync(join(dir, "b", "test.ctb"), light);
    assert.equal(styles()?.length, 0);
    writeFileSync(join(dir, "Test.ctb"), dark);
    assert.deepEqual(Array.from(styles()!), Array.from(dark));
    writeFileSync(join(dir, "input", "test.ctb"), light);
    assert.deepEqual(Array.from(styles()!), Array.from(light));
    writeFileSync(join(dir, "input", "test.ctb"), new Uint8Array(1_048_577));
    assert.equal(styles()?.length, 0);
  }));

test("render checks an added arrow against its named switch, even on a nearby circle", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "in" });
    d.circle([-2, 0], 2);
    d.rect([1, -3], 6, 6);
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const read = await readDXF(bytes, { geometry: true });
    const target = read.model.entities![1]!.handle!;
    const file = join(dir, "rev-1.edit.ts");

    const script = editFile(
      read.sha256,
      "e.model((d) => {",
      '  d.leaderStyle({ name:"NOTES", textHeight:1.25, arrowSize:1, landing:2, gap:0.5 });',
      `  d.leader("SWITCH", {style:"NOTES",at:[-12,10],to:[0,0],target:"${target}"});`,
      '  d.leader("CIRCLE", {style:"NOTES",at:[-12,-10],to:[0,0]});',
      "});",
    );

    writeFileSync(file, script.replace('name: "rev-1" }', 'name: "rev-1", ratio: 12 }'));
    const { status, state } = render(file, dir);
    assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));
    const misses = state.diagnostics.filter((w) => w.rule === "leader-tip-off-target");
    assert.equal(misses.length, 1, JSON.stringify(state.diagnostics));
    assert.ok(misses[0]!.handle);
    assert.ok(misses[0]!.message.includes(target));
  }));

test("render names only the new notes below the read viewport, paper or file heights", () =>
  inScratch((dir) => {
    const d = createDrawing({ units: "in" });
    d.text([0, 0], "OLD", { height: 4.5 });
    d.text([0, 20], "OTHER", { height: 4.5 });
    d.layout("Plan", { paper: "ARCH D" }, (sheet) => {
      sheet.viewport([1, 1], 5, 5, { ratio: 96, center: [0, 0] });
    });
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      editFile(
        sha,
        'e.model((d) => d.text([0, 50], "MECHANICAL", { height: 3.5 }));',
        'e.layout("Plan", (d) => d.text([1, 8], "DATE", { height: 0.08 }));',
      ),
    );
    const { status, state } = render(file, dir);
    assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));

    const found = state.diagnostics.filter(
      (w) => w.rule === "text-too-small" || w.rule === "text-smaller-than-notes",
    );

    assert.equal(found.length, 3, JSON.stringify(state.diagnostics));
    assert.ok(found.every((w) => w.handle));
    assert.match(found.find((w) => w.layout === "Plan")!.message, /DATE.*on the layout/);
    assert.match(
      found.find((w) => w.rule === "text-too-small" && !w.layout)!.message,
      /MECHANICAL.*1:96/,
    );
    assert.match(found.find((w) => w.rule === "text-smaller-than-notes")!.message, /4.5 in/);
  }));

test("an edit file's ratio holds the text it adds 1/32 in on paper clear of the file's", () =>
  inScratch((dir) => {
    const d = createDrawing({ units: "ft" });
    d.text([0, 0], "9.30", { height: 1.875 });
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    // A note 0.3 ft over the spot elevation: clear of it, but not by 0.625 ft, 1/32 in at 1" = 20'.
    const note = `e.model((d) => d.text([0, 2.175], "6 IN CLEANOUT", { height: 1.875 }));`;
    const file = join(dir, "rev-1.edit.ts");

    const warned = (ratio: string) => {
      writeFileSync(
        file,
        editFile(sha, note).replace(`name: "rev-1" }`, `name: "rev-1"${ratio} }`),
      );
      const { status, state } = render(file, dir);
      assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));

      return state.diagnostics.filter((w) => w.rule === "text-overlaps-text");
    };

    assert.deepEqual(warned(""), []);
    const [near] = warned(", ratio: 240");
    assert.match(near?.message ?? "", /comes within 0\.015 in on paper of text "9\.30"/);
  }));

test("an edit that fills in a title block's attribute hears nothing of the block's own touching text", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "in" });
    d.block("TB", {}, () => {
      d.rect([0, 0], 60, 20);
      // The firm's block lays two labels over each other, as a title block may.
      d.text([2, 12], "OWNER", { height: 3 });
      d.text([4, 12.5], "PROJECT NAME", { height: 3 });
      d.attribute("REV", [2, 2], { value: "0", height: 3 });
      d.attribute("BY", [40, 2], { value: "SCF", height: 3 });
    });
    d.insert("TB", [0, 0], { attributes: { REV: "0", BY: "SCF" } });
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const read = await readDXF(bytes, { geometry: true });
    const [tb] = (read.model.entities ?? []).map((e) => e.handle!);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      editFile(sha, `e.change(${JSON.stringify(tb)}, { attributes: { REV: "1" } });`),
    );
    const quiet = render(file, dir);
    assert.equal(quiet.status, 0, JSON.stringify(quiet.state.error ?? quiet.state.diagnostics));
    assert.deepEqual(
      quiet.state.diagnostics.filter((w) => w.rule.startsWith("text-")),
      [],
    );

    // A value long enough to run into the next attribute is the edit's, and is heard of.
    writeFileSync(
      file,
      editFile(
        sha,
        `e.change(${JSON.stringify(tb)}, { attributes: { REV: "1 - ISSUED FOR PERMIT REVIEW" } });`,
      ),
    );
    const loud = render(file, dir);
    const heard = loud.state.diagnostics.filter((w) => w.rule.startsWith("text-"));
    assert.ok(
      heard.some((w) => w.rule === "text-overlaps-text" && /SCF/.test(w.message)),
      JSON.stringify(heard),
    );
  }));

test("an edit that moves an insert hears nothing of its block's own overlaps, and one that moves a text in a block's definition hears of where it lands", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "in" });
    d.block("STAMP", {}, () => {
      // The firm's block lays two labels over each other.
      d.text([0, 0], "SEAL", { height: 3 });
      d.text([1, 0.5], "ENGINEER", { height: 3 });
    });
    d.block("LBL", {}, () => d.text([0, 0], "TAG", { height: 4.5 }));
    d.text([0, 0], "GENERAL NOTES", { height: 6 });
    d.insert("STAMP", [0, 100]);
    d.insert("LBL", [200, 0]);
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const read = await readDXF(bytes, { geometry: true });
    const [, stamp] = (read.model.entities ?? []).map((e) => e.handle!);
    const tag = read.blocks.find((b) => b.name === "LBL")?.entities?.[0]?.handle;
    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "rev-1.edit.ts");

    const heard = (...statements: string[]) => {
      writeFileSync(file, editFile(sha, ...statements));
      const { state } = render(file, dir);
      const moved = state.edit?.statements[0];

      if (moved?.handles[0] === tag) {
        assert.ok(moved?.box && moved.box.min[0] < 3 && moved.box.max[0] > 200);
      }

      return state.diagnostics.filter((w) => w.rule.startsWith("text-")).map((w) => w.rule);
    };

    assert.deepEqual(heard(`e.move([${JSON.stringify(stamp)}], { by: [0, 50] });`), []);
    assert.ok(tag);
    assert.deepEqual(heard(`e.move([${JSON.stringify(tag)}], { by: [-198, 1] });`), [
      "text-overlaps-text",
    ]);
  }));

test("an edit's own insert hears of its block's overlaps, a moved firm insert of none of them, and a change of color of nothing", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "in" });
    d.block("TAG", {}, () => {
      d.text([0, 0], "EQUIP", { height: 3 });
      d.attribute("MARK", [1, 0.5], { value: "X", height: 3 });
    });
    d.block("CELL", {}, () => {
      // The firm's block runs a label past its own cell.
      d.rect([0, 0], 10, 6);
      d.text([1, 2], "MECHANICAL ROOM", { height: 3 });
    });
    d.text([0, 0], "FIRM A", { height: 4.5 });
    d.text([2, 0.5], "FIRM B", { height: 4.5 });
    d.insert("CELL", [0, 100]);
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const read = await readDXF(bytes, { geometry: true });
    const [firmA, , cell] = (read.model.entities ?? []).map((e) => e.handle!);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "rev-1.edit.ts");

    const heard = (...statements: string[]) => {
      writeFileSync(file, editFile(sha, ...statements));
      const { state } = render(file, dir);

      return state.diagnostics.filter((w) => w.rule.startsWith("text-")).map((w) => w.rule);
    };

    assert.deepEqual(
      heard(`e.model((d) => d.insert("TAG", [300, 0], { attributes: { MARK: "AHU-1" } }));`),
      ["text-overlaps-text"],
    );
    assert.deepEqual(heard(`e.move([${JSON.stringify(cell)}], { by: [0, 50] });`), []);
    assert.deepEqual(heard(`e.change(${JSON.stringify(firmA)}, { color: 3 });`), []);
  }));

test("a block's definition edited: a line moved hears nothing of what its text already touched, a text moved onto its sibling does, and so does a hidden text made to plot", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "in" });
    d.layer("HIDDEN", { plot: false }).layer("SHOW", {});
    d.block("TB", {}, () => {
      d.line([0, -5], [60, -5]);
      d.text([0, 0], "ROOM", { height: 3 });
      d.text([0, 20], "PROJECT", { height: 3 });
      d.text([0, 10], "SHEET TITLE", { height: 3 });
    });
    // The firm's own note already lies under the block's ROOM.
    d.text([1, 0.5], "FIRM NOTE", { height: 3 });
    d.layer("HIDDEN", {}, () => d.text([300, 0], "OLD NOTE", { height: 3 }));
    d.text([301, 0.5], "FAR AWAY", { height: 3 });
    d.insert("TB", [0, 0]);
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const read = await readDXF(bytes, { geometry: true });
    const [, hidden] = (read.model.entities ?? []).map((e) => e.handle!);

    const [line, , project] = (read.blocks.find((b) => b.name === "TB")?.entities ?? []).map(
      (e) => e.handle!,
    );

    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "rev-1.edit.ts");

    const heard = (...statements: string[]) => {
      writeFileSync(file, editFile(sha, ...statements));
      const { state } = render(file, dir);

      return state.diagnostics.filter((w) => w.rule.startsWith("text-")).map((w) => w.rule);
    };

    assert.deepEqual(heard(`e.move([${JSON.stringify(line)}], { by: [0, -2] });`), []);
    assert.deepEqual(heard(`e.move([${JSON.stringify(project)}], { by: [1, -9.5] });`), [
      "text-overlaps-text",
    ]);
    assert.deepEqual(heard(`e.change(${JSON.stringify(hidden)}, { layer: "SHOW" });`), [
      "text-overlaps-text",
    ]);
  }));

test("render warns of a dimension an edit adds that measures blank paper, and never of the file's own", () =>
  inScratch(async (dir) => {
    const d = createDrawing({ units: "ft" });
    d.dimensionStyle({
      name: "DIMS",
      textHeight: 0.125,
      arrowSize: 0.125,
      extensionOffset: 0.0625,
      extensionBeyond: 0.125,
      textGap: 0.0625,
      precision: 0,
      arrowhead: "architectural-tick",
    });
    d.rect([0, 0], 100, 60);
    // The firm's own, measuring nothing, as a template's sample does.
    d.linearDimension([200, 0], [230, 0], [200, -5], { style: "DIMS" });
    const bytes = new TextEncoder().encode(toDXF(d.build()));
    writeFileSync(join(dir, "plan.dxf"), bytes);
    const sha = createHash("sha256").update(bytes).digest("hex");
    const file = join(dir, "rev-1.edit.ts");
    writeFileSync(
      file,
      editFile(
        sha,
        `e.model((d) => {`,
        `  d.linearDimension([0, 60], [100, 60], [0, 70], { style: "DIMS" });`,
        `  d.linearDimension([0, 0], [112, 0], [0, -10], { style: "DIMS" });`,
        `});`,
      ),
    );
    const { status, state } = render(file, dir);
    assert.equal(status, 0, JSON.stringify(state.error ?? state.diagnostics));
    const warned = state.diagnostics.filter((w) => w.rule === "dimension-off-geometry");
    assert.deepEqual(
      warned.map((w) => [w.point, w.at]),
      [["to", [112, 0]]],
    );
    assert.ok(warned[0]!.handle);
  }));

// Its own limit bounds the wait for the read, which the mocked clock would not.
test(
  "an edit's build that reads its source has as long as the build of a drawing file read",
  { timeout: 120_000 },
  (t) =>
    inScratch(async (dir) => {
      // A reader whose read waits until the test closes the pipe `held`, once.
      const core = JSON.stringify(pathToFileURL(join(root, "../dist/index.js")).href);
      const reader = join(dir, "held-reader");
      const [held, opened] = [join(reader, "held"), join(reader, "opened")];
      mkdirSync(reader);
      writeFileSync(
        join(reader, "package.json"),
        JSON.stringify({
          name: "held-reader",
          type: "module",
          tsdraft: { readers: { ".dwg": "./read.js" } },
        }),
      );
      writeFileSync(
        join(reader, "read.js"),
        `import { existsSync, readFileSync } from "node:fs";\nimport { readDXF } from ${core};\n` +
          `export const readDrawingFile = (chunks, _name, options) => {\n` +
          `  if (!existsSync(${JSON.stringify(opened)})) readFileSync(${JSON.stringify(held)});\n` +
          `  return readDXF(chunks, options);\n};\n`,
      );

      if (spawnSync("mkfifo", [held]).status !== 0) return t.skip("needs mkfifo, to hold the read");

      // An open for writing that no read met would hold the test's process open after a timeout.
      t.after(() => {
        try {
          closeSync(openSync(held, constants.O_RDONLY | constants.O_NONBLOCK));
        } catch {
          // Gone with its folder.
        }
      });

      // Its own bytes, so that no read kept from another run is found for it.
      const d = createDrawing({ units: "ft" });
      d.text([0, 0], randomUUID(), { height: 1 });
      const bytes = toDXF(d.build());
      writeFileSync(join(dir, "plan.dwg"), bytes);
      const sha = createHash("sha256").update(bytes).digest("hex");
      const file = join(dir, "rev-1.edit.ts");
      writeFileSync(
        file,
        editFile(sha, `e.model((m) => m.text([5, 5], "NOTE", { height: 1 }));`).replace(
          "./plan.dxf",
          "./plan.dwg",
        ),
      );

      t.mock.timers.enable({ apis: ["setTimeout"] });
      const builder = new Builder({ timeout: 10_000, warm: false, reader });

      try {
        const building = builder.build(file, dir);
        // The pipe opens once the read has begun, which the build said before it began.
        const pipe = await open(held, "w");
        await new Promise((resolve) => setImmediate(resolve));
        t.mock.timers.tick(10_000);
        writeFileSync(opened, "");
        await pipe.close();
        const outcome = await building;
        assert.equal(outcome!.ok, true, JSON.stringify(outcome!.error));

        // With a longer --timeout, the reads have it all: what the edit file took to load is not theirs.
        rmSync(opened);
        const second = createDrawing({ units: "ft" });
        second.text([0, 0], randomUUID(), { height: 1 });
        const bytes2 = toDXF(second.build());
        writeFileSync(join(dir, "plan2.dwg"), bytes2);
        const sha2 = createHash("sha256").update(bytes2).digest("hex");
        const file2 = join(dir, "rev-2.edit.ts");
        writeFileSync(
          file2,
          `await new Promise((go) => setTimeout(go, 50));
` +
            editFile(sha2, `e.model((m) => m.text([5, 5], "NOTE", { height: 1 }));`).replace(
              "./plan.dxf",
              "./plan2.dwg",
            ),
        );
        const slow = new Builder({ timeout: 200_000, warm: false, reader });

        try {
          const reading = slow.build(file2, dir);
          const pipe2 = await open(held, "w");
          await new Promise((resolve) => setImmediate(resolve));
          t.mock.timers.tick(200_000);
          const timedOut = await reading;
          await pipe2.close();
          assert.equal(timedOut!.error?.name, "Timeout", JSON.stringify(timedOut!.error));
          assert.match(timedOut!.error!.message, /longer than 200000 ms to read/);
        } finally {
          slow.close();
        }
      } finally {
        builder.close();
      }
    }),
);

test("an edit's function that never returns is ended at --timeout once the reads are done", () =>
  inScratch(async (dir) => {
    const { sha } = await plan(dir);
    const file = join(dir, "loop.edit.ts");
    writeFileSync(file, editFile(sha, "for (;;);"));
    const builder = new Builder({ timeout: 2_000, warm: false });
    // Far short of the read's limit, and far past the build's own on a busy machine.
    const late = new AbortController();

    try {
      const outcome = await Promise.race([
        builder.build(file, dir),
        delay(60_000, undefined, { signal: late.signal }).then(
          () => undefined,
          () => undefined,
        ),
      ]);

      assert.ok(outcome, "the build was not ended within 60 s");
      assert.equal(outcome.error?.name, "Timeout", JSON.stringify(outcome.error));
      assert.match(outcome.error.message, /longer than 2000 ms to build/);
    } finally {
      late.abort();
      builder.close();
    }
  }));

test("an edit with an xref that never returns is ended at --timeout once the reads are done", () =>
  inScratch(async (dir) => {
    const file = await overBackground(dir, "e, read, xrefs", ["for (;;);"]);
    const builder = new Builder({ timeout: 2_000, warm: false });
    const late = new AbortController();

    try {
      const outcome = await Promise.race([
        builder.build(file, dir),
        delay(60_000, undefined, { signal: late.signal }).then(
          () => undefined,
          () => undefined,
        ),
      ]);

      assert.ok(outcome, "the build was not ended within 60 s");
      assert.equal(outcome.error?.name, "Timeout", JSON.stringify(outcome.error));
      assert.match(outcome.error.message, /longer than 2000 ms to build/);
    } finally {
      late.abort();
      builder.close();
    }
  }));
