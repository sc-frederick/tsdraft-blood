// A real listener over a temporary project, without Node on the server's PATH.
// Compare downloads with the command's files, then break and repair the inputs.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { createDrawing, readDXF, toJSON, toDXF, toDWG } from "../src/index.ts";
import { grayPng } from "../cli/test/pixels.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const png = existsSync(join(dirname(binary), "resvg"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "dev command ")));
const local = (name) => join(cwd, name);
const env = { PATH: "" };
const timeout = timeLimit(50000);
const title = "Étage + L2";
const source = "Store room.json";

function save(name, data) {
  writeFileSync(local(name + ".new"), data);
  renameSync(local(name + ".new"), local(name));
}

function drawing(radius) {
  const d = createDrawing({ units: "in" });
  d.layer("Edge", { color: 3 }, () => d.circle([3, 4], radius));
  d.layout(title, { paper: "ANSI A" }, () => d.rect([1, 1], radius, 5));
  d.layout("Index", { paper: "ANSI B" }, () => d.line([0, 1], [3, 4]));

  return d.build();
}

function render(args) {
  const r = spawnSync(binary, ["render", ...args, "--out", "reference"], {
    cwd,
    env,
    encoding: "utf8",
    timeout,
  });

  if (r.error) throw r.error;
  assert.equal(r.status, 0, r.stderr);

  return JSON.parse(r.stdout).outputs;
}

async function get(url, status = 200) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeLimit(15000)) });

  if (r.status !== status) assert.fail(`${url}: ${r.status} ${(await r.text()).slice(0, 300)}`);

  return r;
}

async function picture(url, path, mime, number) {
  const r = await get(url);
  assert.equal(r.headers.get("x-tsdraft-build"), String(number));
  assert.equal(r.headers.get("content-type"), mime);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), readFileSync(path));
}

async function state(base, after = 0) {
  const r = await get(`${base}/state.json?after=${after}&timeout=10000`);
  const document = await r.json();
  assert.ok(document.build > after);
  assert.equal(document.pending, null);
  assert.equal(document.schema, 3);
  assert.equal(r.headers.get("x-tsdraft-build"), String(document.build));
  assert.equal(r.headers.get("x-tsdraft-session"), document.session);

  return document;
}

async function serve(args, visit, program = binary, environment = env) {
  const command =
    program === process.execPath
      ? [resolve(import.meta.dirname, "../cli/src/cli.ts"), "dev", ...args]
      : ["dev", "--port=0", ...args];

  const child = spawn(program, command, {
    cwd,
    env: environment,
    timeout,
    killSignal: "SIGKILL",
  });

  const done = once(child, "close");
  const banner = createInterface({ input: child.stdout });
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d;
  });

  try {
    const first = await Promise.race([
      once(banner, "line").then(([line]) => line),
      done.then(() => ""),
    ]);

    const base = /^tsdraft dev +(http:\/\/127\.0\.0\.1:\d+) /.exec(first)?.[1];
    assert.ok(base, first + " " + stderr);
    await visit(base);
    child.kill("SIGTERM");
    assert.deepEqual(await done, [0, null], stderr);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await done;
    assert.ok(!existsSync(local("out")), "a dev build published files");
  }
}

async function authored() {
  const args = [source, "--assets", "media.json"];
  save(source, toJSON(drawing(2)));
  save("media.json", "{}");
  const files = render([...args, "--pdf", ...(png ? ["--pngs", "3", "--width", "256"] : [])]);
  await serve(args, async (base) => {
    const s = await state(base);
    assert.equal(s.ok, true, JSON.stringify(s.error));
    assert.equal(s.file, local(source));
    assert.equal(s.build, s.shownBuild);
    const model = s.outputs;
    assert.equal(model.layouts.length, 2);
    assert.equal(model.layouts[0].name, title);
    assert.match(model.layouts[0].svg, /layout=%C3%89tage%20%2B%20L2/);

    for (const [i, view] of [model, ...model.layouts].entries()) {
      const ref = i === 0 ? files : files.layouts[i - 1];
      await picture(view.svg, ref.svg, "image/svg+xml", s.build);
      await picture(view.pdf, ref.pdf, "application/pdf", s.build);

      if (png) {
        await picture(view.png + "&width=256", ref.png, "image/png", s.build);
        const copy = await get(view.png + "&width=256");
        assert.equal(copy.headers.get("x-tsdraft-width"), "256");
        await copy.arrayBuffer();
      }
    }

    await picture(model.pdf, files.pdf, "application/pdf", s.build);
    const calls = await get(base + "/calls.json");
    assert.deepEqual(await calls.json(), {
      session: s.session,
      build: s.build,
      entities: [],
      layouts: [],
    });
    await get(base + "/drawing.svg?session=old", 409);
    await get(base + "/drawing.svg?build=02", 409);
    await get(base + "/drawing.svg?changes=1", 404);
    await get(base + "/drawing.pdf?layout=missing", 404);
    await get(base + "/drawing.svg?layout=missing", 404);
    save(source, "{invalid");
    const failed = await state(base, s.build);
    assert.equal(failed.ok, false);
    assert.ok(failed.error?.message);
    assert.equal(failed.shownBuild, s.build);
    assert.deepEqual(failed.outputs, s.outputs);
    await picture(model.svg, files.svg, "image/svg+xml", s.build);
    await picture(model.pdf, files.pdf, "application/pdf", s.build);
    rmSync(local(source));
    const missing = await state(base, failed.build);
    assert.equal(missing.ok, false);
    assert.equal(missing.shownBuild, s.build);
    save(source, toJSON(drawing(4)));
    const latest = await state(base, missing.build);
    assert.ok(latest.ok);
    assert.equal(latest.shownBuild, latest.build);
    await get(model.svg, 409);
    await get(model.pdf, 409);
    const now = render([...args, "--pdf"]);
    await picture(latest.outputs.svg, now.svg, "image/svg+xml", latest.build);
    await picture(latest.outputs.pdf, now.pdf, "application/pdf", latest.build);
    save("media.json", "[");
    const broken = await state(base, latest.build);
    assert.equal(broken.ok, false);
    save("media.json", "{}");
    assert.equal((await state(base, broken.build)).ok, true);
  });
}

async function imported() {
  const d = createDrawing({ units: "in" });
  d.line([1, 1], [2, 5]);
  d.xref("Part", "elsewhere.dwg", { attach: true });
  d.insert("Part", [8, 9]);
  const bytes = toDXF(d.build());
  const read = await readDXF(bytes, { geometry: true, olePictures: true });

  const plan = {
    format: 0,
    file: "host.dxf",
    name: "R",
    sha256: read.sha256,
    statements: [
      { kind: "move", handles: [read.model.entities[0].handle], transform: { by: [1, 3] } },
    ],
  };

  const args = ["host.dxf", "--edit", "edit.json", "--xref", "Part=part.dwg"];
  save("host.dxf", bytes);
  save("edit.json", JSON.stringify(plan));
  save("first.dwg", toDWG(drawing(2)));
  save("second.dwg", toDWG(drawing(3)));
  symlinkSync("first.dwg", local("part.dwg"));
  await serve(args, async (base) => {
    const s = await state(base);
    assert.ok(s.ok, JSON.stringify(s.error));
    assert.ok(s.edit);
    const a = render([...args, "--changes"]);
    await picture(s.outputs.svg, a.svg, "image/svg+xml", s.build);
    await picture(s.outputs.changes.svg, a.changes.svg, "image/svg+xml", s.build);
    const before = readFileSync(a.svg, "utf8");
    symlinkSync("second.dwg", local("part.tmp"));
    renameSync(local("part.tmp"), local("part.dwg"));
    const updated = await state(base, s.build);
    const b = render([...args, "--changes", "--pdf"]);
    assert.notEqual(before, readFileSync(b.svg, "utf8"));
    await picture(updated.outputs.svg, b.svg, "image/svg+xml", updated.build);
    // R2018 exports synthesize a blank Layout1 for a model-only drawing.
    assert.equal(updated.outputs.layouts[0].name, "Layout1");
    await picture(updated.outputs.pdf, b.pdf, "application/pdf", updated.build);
    await picture(
      updated.outputs.changes.layouts[0].svg,
      b.changes.layouts[0].svg,
      "image/svg+xml",
      updated.build,
    );
    save("edit.json", "{");
    const failed = await state(base, updated.build);
    assert.equal(failed.ok, false);
    assert.deepEqual(failed.outputs, updated.outputs);
  });
}

async function edits() {
  const d = createDrawing({ units: "in" });
  d.line([1, 1], [2, 5]);
  d.xref("Frame", "frame.dwg", { attach: true });
  d.insert("Frame", [8, 9]);
  const bytes = toDXF(d.build());
  const read = await readDXF(bytes, { geometry: true, olePictures: true });
  const header = { file: "original.dxf", sha256: read.sha256, name: "R" };
  const library = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);
  save(
    "revision.ts",
    [
      "import {editDrawing} from " + library + ";",
      "export default editDrawing(" + JSON.stringify(header) + ", (e, r, refs) => {",
      '  console.log("frames", Object.keys(refs).length);',
      "  e.move([r.model.entities[0].handle], {by:[0,1]});",
      "});",
    ].join("\n"),
  );

  const args = [
    "revision.ts",
    "--input",
    "edit-module",
    "--project-dir",
    ".",
    "--project-xrefs",
    "--timeout",
    String(Math.min(600000, timeLimit(12000))),
  ];

  await serve(
    args,
    async (base) => {
      const missing = await state(base);
      assert.equal(missing.ok, false);
      assert.match(missing.error.message, /original\.dxf/);
      save("original.dxf", bytes);
      const first = await state(base, missing.build);
      assert.ok(first.ok, JSON.stringify(first.error));
      assert.equal(first.edit.statements[0].call.file, local("revision.ts"));
      assert.match(first.log, /frames 0/);
      assert.ok(first.outputs.changes.svg);
      const svg = await (await get(first.outputs.svg)).text();
      save("frame.dwg", toDWG(drawing(4)));
      const attached = await state(base, first.build);
      assert.ok(attached.ok, JSON.stringify(attached.error));
      assert.match(attached.log, /frames 1/);
      assert.notEqual(await (await get(attached.outputs.svg)).text(), svg);
      save("original.dxf", toDXF(drawing(6)));
      const stale = await state(base, attached.build);
      assert.equal(stale.edit.applied, false);
      assert.ok(stale.diagnostics.some((d) => d.rule === "edit-hash"));
    },
    binary,
    { PATH: dirname(process.execPath) },
  );
}

async function unavailable() {
  const bare = local("no-tools");
  copyFileSync(binary, bare);
  await serve(
    ["new.json", "--draw-no-plot"],
    async (base) => {
      const failed = await state(base);
      assert.equal(failed.ok, false);
      assert.equal(failed.shownBuild, null);
      assert.equal(failed.outputs.svg, null);
      await get(base + "/drawing.svg", 404);
      save("new.json", toJSON(drawing(2)));
      const s = await state(base, failed.build);
      assert.equal(s.ok, true);
      assert.equal(s.outputs.pdf, null);
      assert.match(s.outputs.pdfError, /--draw-no-plot/);
      assert.equal(s.outputs.png, null);
      assert.match(s.outputs.pngError, /No PNG/);
      await get(base + "/drawing.pdf", 409);
      await get(base + "/drawing.png", 501);
      await get(s.outputs.svg);
      const model = createDrawing({ units: "mm" });
      model.line([0, 0], [3, 5]);
      save("new.json", toJSON(model.build()));
      const alone = await state(base, s.build);
      assert.equal(alone.outputs.layouts.length, 0);
      assert.equal(alone.outputs.pdf, null);
      await get(base + "/drawing.pdf", 404);
    },
    bare,
  );
}

async function projectInputs() {
  const file = "with-files.json";
  const doc = drawing(2);
  const logo = grayPng(2, 2);
  const image = "logo.png";
  const name = "JetBrainsMono-Regular.ttf";
  const font = readFileSync(new URL("../cli/assets/fonts/" + name, import.meta.url));
  const args = [file, "--project-dir", cwd];
  const input = JSON.parse(toJSON(doc));
  input.entities.push({
    kind: "image",
    layer: "0",
    path: image,
    pixels: [2, 2],
    at: [0, 0],
    width: 3,
    height: 2,
  });
  save(file, JSON.stringify(input, null, 2));
  await serve(args, async (base) => {
    const first = await state(base);
    const body = async (snap) => (await get(snap.outputs.svg)).text();
    const present = Buffer.from(logo).toString("base64");
    assert.equal(first.ok, true, first.error?.message);
    assert.ok(!(await body(first)).includes(present));
    save(image, logo);
    const loaded = await state(base, first.build);
    assert.ok((await body(loaded)).includes(present));
    save(image, grayPng(3, 2));
    const wrong = await state(base, loaded.build);
    assert.ok(wrong.diagnostics.some((d) => d.message.includes("3 by 2")));
    assert.ok(!(await body(wrong)).includes(present));

    save(file, toJSON(doc));
    const clean = await state(base, wrong.build);
    assert.equal(clean.ok, true);
    assert.ok(!clean.diagnostics.some((d) => d.message.includes(image)));
  });

  // Start a second server before the requested project font exists.
  {
    const drawing = createDrawing({ units: "in" });
    drawing.textStyle({ name: "Notes", font: "Arial" });
    drawing.text([2, 3], "Scale", { height: 0.35, style: "Notes" });
    drawing.layout("Page", { paper: "ANSI A" }, (s) =>
      s.viewport([0, 0], 10, 8, { center: [3, 2], ratio: 1 }),
    );

    const dxf = toDXF(drawing.build())
      .replace("arial.ttf", name)
      .replace("Arial", "JetBrains Mono");

    const read = await readDXF(dxf, { geometry: true, olePictures: true });
    save("book.read", JSON.stringify(read));
  }

  const read = ["book.read", "--input", "read", "--project-dir", cwd];
  await serve(read, async (base) => {
    const first = await state(base);
    assert.equal(first.ok, true, first.error?.message);
    const before = await (await get(first.outputs.svg)).text();
    mkdirSync(local("fonts"));
    save("fonts/" + name, font);
    const selected = await state(base, first.build);
    assert.equal(selected.ok, true, selected.error?.message);
    const after = await (await get(selected.outputs.svg)).text();
    assert.notEqual(after, before);
    assert.ok(after.includes('data-font="JetBrains Mono"'));
    const exact = render([...read, "--pdf", ...(png ? ["--pngs", "2", "--width", "256"] : [])]);
    assert.deepEqual(selected.outputs.layouts[0].pdfFonts, exact.layouts[0].pdfFonts);
    await picture(selected.outputs.pdf, exact.pdf, "application/pdf", selected.build);

    if (png)
      await picture(selected.outputs.png + "&width=256", exact.png, "image/png", selected.build);
    rmSync(local("fonts/" + name));
    const again = await state(base, selected.build);
    assert.equal(await (await get(again.outputs.svg)).text(), before);
  });
}

async function modules() {
  save("package.json", '{"type":"module"}');
  const name = "sketch.ts";
  const entry = 'import d from "./geometry.ts";export default async () => d;';
  save(name, entry);

  const geometry = (n) =>
    'console.log("radius ' + n + '");export default ' + toJSON(drawing(n)) + ";";

  const args = [name, "--input", "module", "--timeout", String(Math.min(600000, timeLimit(12000)))];

  await serve(
    args,
    async (base) => {
      const missing = await state(base);
      assert.equal(missing.ok, false);
      assert.match(missing.error.message, /geometry\.ts/);
      save("geometry.ts", geometry(1));
      const first = await state(base, missing.build);
      assert.ok(first.ok, JSON.stringify(first.error));
      assert.match(first.log, /radius 1/);
      const svg = await (await get(first.outputs.svg)).text();
      save("geometry.ts", 'throw new Error("broken dependency");export default {};');
      const broken = await state(base, first.build);
      assert.equal(broken.ok, false);
      assert.match(broken.error.message, /broken dependency/);
      assert.equal(broken.error.name, "Error");
      assert.equal(broken.error.file, local("geometry.ts"));
      assert.equal(broken.error.line, 1);
      assert.equal(broken.shownBuild, first.build);
      assert.equal(await (await get(broken.outputs.svg)).text(), svg);

      // Change the imported module while loading it for the first time.
      // Only the replacement may become visible.
      save(
        "geometry.ts",
        'import { writeFileSync } from "node:fs";writeFileSync(new URL("./geometry.ts", import.meta.url),' +
          JSON.stringify(geometry(4)) +
          ");" +
          geometry(2),
      );
      const latest = await state(base, broken.build);
      assert.ok(latest.ok, JSON.stringify(latest.error));
      assert.match(latest.log, /radius 4/);
      assert.notEqual(await (await get(latest.outputs.svg)).text(), svg);
      const library = new URL("../src/index.ts", import.meta.url).href;
      save(
        "geometry.ts",
        [
          "import {createDrawing} from " + JSON.stringify(library) + ";",
          'const d = createDrawing({ units: "in" });',
          "d.line([0,0], [2,3]);",
          'd.layout("A-01", {paper: "ANSI B"}, sheet => {',
          "  d.circle([3,3], 1);",
          "  sheet.viewport([1,1], 8,5, {center: [0,0], ratio: 1});",
          "});",
          "export default d.build();",
        ].join("\n"),
      );
      const located = await state(base, latest.build);
      assert.ok(located.ok, JSON.stringify(located.error));

      const calls = {
        session: located.session,
        build: located.build,
        entities: ["geometry.ts:3:3"],
        layouts: [{ name: "A-01", entities: ["geometry.ts:5:5"], viewports: ["geometry.ts:6:9"] }],
        sheets: [{ name: "A-01", layout: 0 }],
      };

      const query = base + "/calls.json?build=" + located.build;
      assert.deepEqual(await (await get(query)).json(), calls);
      save("geometry.ts", 'throw new Error("lost edit");export default {};');
      const problem = await state(base, located.build);
      assert.equal(problem.ok, false);
      assert.equal(problem.shownBuild, located.build);
      assert.deepEqual(await (await get(query)).json(), calls);
      await get(base + "/calls.json?build=" + problem.build, 409);
    },
    binary,
    { PATH: dirname(process.execPath) },
  );
}

// A timed-out rebuild must keep the existing download and must not drop
// the watch on an import that the killed child never got to report again.
async function timeoutRecovery(native) {
  const entry = "live.ts";
  const part = "part.ts";
  const limit = Math.min(6000, timeLimit(3000));
  const flags = [entry, "--timeout=" + limit, ...(native ? ["--input=module"] : [])];
  save(entry, 'export {default} from "./part.ts";');
  save(part, "export default " + toJSON(drawing(1)) + ";");
  let error;
  await serve(
    flags,
    async (base) => {
      const first = await state(base);
      assert.ok(first.ok, JSON.stringify(first.error));
      const original = await (await get(first.outputs.svg)).text();
      save(part, "await new Promise(() => setInterval(() => {},100));export default {};");
      const failed = await state(base, first.build);
      assert.equal(failed.ok, false);
      assert.equal(failed.error.name, "Timeout");
      assert.equal(failed.shownBuild, first.build);
      assert.equal(failed.outputs.svg, first.outputs.svg);
      assert.equal(await (await get(failed.outputs.svg)).text(), original);
      error = failed.error;
      save(part, "export default " + toJSON(drawing(7)) + ";");
      const repaired = await state(base, failed.build);
      assert.ok(repaired.ok, JSON.stringify(repaired.error));
      assert.equal(repaired.shownBuild, repaired.build);
      assert.notEqual(await (await get(repaired.outputs.svg)).text(), original);

      // Fix the watched dependency during a stalled import. A killed loader
      // cannot return its observations, but the previous watch still knows
      // this file. No second save should be necessary to see the correction.
      save(
        part,
        'import {writeFileSync} from "node:fs";' +
          'writeFileSync(new URL("./part.ts",import.meta.url),' +
          JSON.stringify('console.log("corrected");export default ' + toJSON(drawing(3)) + ";") +
          ");await new Promise(() => setInterval(() => {},100));export default {};",
      );
      const current = await state(base, repaired.build);
      assert.ok(current.ok, JSON.stringify(current.error));
      assert.match(current.log, /corrected/u);

      // This import is new on the build which hangs. Its final response
      // never arrives, so only observations made during load can rearm it.
      save("fresh.ts", "await new Promise(() => setInterval(() => {},100));export default {};");
      save(entry, 'export {default} from "./fresh.ts";');
      const stalled = await state(base, current.build);
      assert.equal(stalled.error.name, "Timeout");
      assert.equal(stalled.shownBuild, current.build);
      save("fresh.ts", "export default " + toJSON(drawing(5)) + ";");
      const fixed = await state(base, stalled.build);
      assert.ok(fixed.ok, JSON.stringify(fixed.error));
      assert.equal(fixed.shownBuild, fixed.build);
    },
    native ? binary : process.execPath,
    { PATH: dirname(process.execPath), HOME: cwd, TSDRAFT_FEEDBACK: "off" },
  );

  return error;
}

try {
  await authored();
  await modules();
  const reference = await timeoutRecovery(false);
  assert.deepEqual(await timeoutRecovery(true), reference);
  await unavailable();
  await imported();
  await edits();
  await projectInputs();

  for (const option of [
    ["-"],
    [source, "--out", "out"],
    [source, "--port", "90000"],
    [source, "--port", "1"],
    [source, "--pdf"],
    [source, "--timeout", "0"],
    [source, "--timeout=0"],
    [source, "--out=invalid"],
    [source, "--input", "--timeout=40", "module"],
  ]) {
    const r = spawnSync(binary, ["dev", ...option], { cwd, env, timeout: timeLimit(5000) });
    assert.equal(r.status, 1, JSON.stringify(option));
  }

  console.log(
    "Live dev downloads, stale requests, last good build, edits, reference changes, project inputs, recovery and option checks passed",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
