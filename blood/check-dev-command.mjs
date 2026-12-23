// A real listener over a temporary project, without Node on the server's PATH.
// Compare downloads with the command's files, then break and repair the inputs.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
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

async function serve(args, visit, program = binary) {
  const child = spawn(program, ["dev", "--port", "0", ...args], {
    cwd,
    env,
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

try {
  await authored();
  await unavailable();
  await imported();

  for (const option of [
    ["-"],
    [source, "--out", "out"],
    [source, "--port", "90000"],
    [source, "--port", "1"],
    [source, "--pdf"],
    [source, "--timeout", "0"],
  ]) {
    const r = spawnSync(binary, ["dev", ...option], { cwd, env, timeout: timeLimit(5000) });
    assert.equal(r.status, 1, JSON.stringify(option));
  }

  console.log(
    "Live dev downloads, stale requests, last good build, edits, reference changes, recovery and option checks passed",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
