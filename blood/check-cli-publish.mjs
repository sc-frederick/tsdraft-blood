// Build with blood build tsdraft.publish_check.main --dev -o dist/publish-check.
// Compare the entire published tree to the in-memory artifacts, including
// during real contention. All paths here live under one temporary directory.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const driver = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/publish-check"));
const root = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft pass ")));
const dest = join(root, "published");
const source = join(root, "source");
const stagePrefix = ".tsdraft-stage-";
const file = (path, data = path) => ({ path, hex: Buffer.from(data).toString("hex") });

const files = [
  file("A/plan.dwg", [0, 255, 60, 1]),
  file("A/plan.pdf", Buffer.alloc(131073, 127)),
  file("A/sheets/Étage 2.svg"),
  file("B/plan.dwg", "other"),
  file("empty", ""),
];

const options = { cwd: root, encoding: "utf8", timeout: 30000 };
const request = (args) => JSON.stringify({ dir: dest, files, sources: [source], ...args });

function clean() {
  assert.deepEqual(
    readdirSync(root).filter((p) => p.startsWith(stagePrefix)),
    [],
  );
}

function run(args, error) {
  const p = spawnSync(driver, [], { ...options, input: request(args) });
  assert.ifError(p.error);
  assert.equal(p.signal, null);
  assert.equal(p.stdout, "");

  if (error) {
    assert.ok(p.status === 1 || p.status === 2, p.stderr);
    assert.match(p.stderr, error);
  } else {
    assert.equal(p.status, 0, p.stderr);
    assert.equal(p.stderr, "");
  }

  clean();
}

function verify(dir, expected) {
  const paths = new Set();

  for (const { path, hex } of expected) {
    for (let p = path; p !== "."; p = dirname(p)) paths.add(p);
    const entry = join(dir, path);
    assert.deepEqual(readFileSync(entry), Buffer.from(hex, "hex"), path);
    assert.equal(lstatSync(entry).nlink, 1);
  }

  assert.deepEqual(new Set(readdirSync(dir, { recursive: true })), paths);

  for (const p of ["", ...paths]) {
    const stat = lstatSync(join(dir, p));
    assert.ok(stat.isDirectory() || stat.isFile());
    assert.equal(stat.mode & 0o077, 0);
  }
}

function publish(args) {
  return new Promise((done, reject) => {
    const child = execFile(driver, [], options, (error, stdout, stderr) => {
      if (error && error.code !== 1 && error.code !== 2) reject(error);
      else done({ code: error?.code ?? 0, stdout, stderr });
    });

    child.stdin.end(request(args));
  });
}

// Wait for the second file. The first has closed and the destination
// preflight is over. No test hooks or sleeps in the publishing path.
async function duringStage(name, change, pattern) {
  const dir = join(root, name);
  const siblings = Array.from({ length: 512 }, (_, i) => file("copies/" + i));
  let changed = false;

  const watcher = setInterval(() => {
    if (changed) return;
    const stage = readdirSync(root).find((path) => path.startsWith(stagePrefix));

    if (!stage) return;
    const copies = join(root, stage, "job", "copies");

    if (!existsSync(join(copies, "1"))) return;
    assert.ok(!existsSync(dir));
    change(dir, copies);
    changed = true;
  }, 1);

  try {
    const result = await publish({ dir, files: siblings });
    assert.ok(changed, "missed the staging interval");
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stderr, pattern);
    clean();
  } finally {
    clearInterval(watcher);
  }
}

try {
  writeFileSync(source, "source");
  run({ sources: [source, join(root, "missing")] });
  verify(dest, files);
  run({ files: [file("new")] }, /already exists/);
  verify(dest, files);

  for (const path of [
    "",
    ".",
    "..",
    "x/.",
    "x/..",
    "../source",
    "foo/../../source",
    "a//b",
    "/absolute",
    "x/",
    "foo\\bar",
    "C:/test",
    "x\0y",
    "x\ny",
    "a".repeat(256),
    "d/".repeat(128) + "f",
    "d".repeat(250).concat("/").repeat(16) + "f".repeat(80),
  ]) {
    run({ dir: join(root, "invalid"), files: [file("ok"), file(path)] }, /path|limit|deep/i);
  }

  for (const names of [
    ["x", "x"],
    ["x", "x/y"],
    ["x/y", "x"],
  ]) {
    run({ dir: join(root, "invalid"), files: names.map((p) => file(p)) }, /Conflicting/);
  }

  for (const dir of [
    "relative",
    "/",
    root + "/",
    root + "//no",
    root + "/published/../no",
    root + "/./no",
    root + "/no\0",
  ]) {
    run({ dir, files: [file("one")] }, /path|absolute/i);
  }

  run({ dir: join(root, "invalid"), files: [] }, /4096/);
  run(
    { dir: join(root, "invalid"), files: Array.from({ length: 4097 }, (_, i) => file(String(i))) },
    /4096/,
  );
  run({ dir: join(root, "invalid"), mixed: true }, /Sources changed/);
  assert.ok(!existsSync(join(root, "invalid")));

  const empty = join(root, "empty");
  mkdirSync(empty);
  const before = lstatSync(empty);
  run({ dir: empty }, /already exists/);
  assert.equal(lstatSync(empty).ino, before.ino);
  run({ dir: source }, /already exists/);

  for (const name of ["empty", "dangling"]) {
    const path = join(root, name + "-link");
    symlinkSync(name, path);
    run({ dir: path }, /already exists/);
    assert.equal(readlinkSync(path), name);
    run({ dir: join(path, "out") }, /.+/);
    assert.equal(readlinkSync(path), name);
  }

  assert.deepEqual(readdirSync(empty), []);
  run({ dir: join(root, "missing/out") }, /.+/);
  assert.ok(!existsSync(join(root, "missing")));
  assert.equal(readFileSync(source, "utf8"), "source");

  const race = join(root, "race");

  const contenders = Array.from({ length: 4 }, (_, id) => [
    file("who", String(id)),
    file("nested/" + id),
    file("more", Buffer.alloc(65537, id)),
  ]);

  const results = await Promise.all(
    contenders.map((batch) => publish({ dir: race, files: batch })),
  );

  const winner = results.findIndex((r) => r.code === 0);
  assert.ok(winner >= 0);

  for (const [id, result] of results.entries()) {
    assert.equal(result.stdout, "");

    if (id === winner) continue;
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stderr, /already exists/);
  }

  verify(race, contenders[winner]);
  clean();

  await duringStage("competing", (p) => mkdirSync(p), /already exists/);
  assert.deepEqual(readdirSync(join(root, "competing")), []);
  await duringStage("symlink", (p) => symlinkSync("empty", p), /already exists/);
  assert.equal(readlinkSync(join(root, "symlink")), "empty");
  assert.deepEqual(readdirSync(empty), []);
  await duringStage(
    "corrupt",
    (_, copies) => writeFileSync(join(copies, "0"), "changed!"),
    /Staged (entry changed|bytes differ)/,
  );
  assert.ok(!existsSync(join(root, "corrupt")));
  await duringStage(
    "stale",
    () => {
      const next = join(root, "replacement");
      writeFileSync(next, "source");
      renameSync(next, source);
    },
    /Source changed/,
  );
  assert.ok(!existsSync(join(root, "stale")));
  assert.equal(readFileSync(source, "utf8"), "source");
  console.log(
    "Checked atomic job publication, exact bytes, path limits, collisions, races and source replacement.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
