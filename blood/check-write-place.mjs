// Exercise the public in-place command without instrumentation. Both edits
// repath xrefs, so a successful job retires the old picture without needing
// a renderer. A refused job must put that picture back along with the CAD.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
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
  truncateSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { createDrawing, dwgEditor, dxfEditor, toDWG, toDXF } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const run = promisify(execFile);
const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft place # ")));
const cwd = join(scratch, "project");
const first = join(cwd, "plans/First.dxf");
const second = join(cwd, "refs/Second.dwg");
const sources = [first, second];
const backup = (path) => path.slice(0, -4) + ".bak";
const lock = join(dirname(second), "sEcOnD.DwL2");
const out = join(cwd, "prior issue");
const record = join(out, ".tsdraft-write.json");
const picture = join(out, "old.png");
const library = new URL("../src/index.ts", import.meta.url).href;
const edits = ["first.edit.ts", "second.edit.ts"];
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const drawing = createDrawing().xref("Base", "old.dwg").build();
const originals = [Buffer.from(toDXF(drawing)), Buffer.from(toDWG(drawing))];

function fixture() {
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(cwd, "package.json"), '{"type":"module"}');

  for (const [i, path] of sources.entries()) {
    mkdirSync(dirname(path));
    writeFileSync(path, originals[i]);
    chmodSync(path, i === 0 ? 0o640 : 0o600);
    const header = { name: "Relocate", file: relative(cwd, path), sha256: digest(originals[i]) };
    writeFileSync(
      join(cwd, edits[i]),
      `import { editDrawing } from ${JSON.stringify(library)};
export default editDrawing(${JSON.stringify(header)}, e => e.xref("Base", {path: "new.dwg"}));
`,
    );
  }

  writeFileSync(backup(first), "an older version");
  writeFileSync(picture, "prior picture");
  const saved = { sha256: digest(readFileSync(picture)), sheet: relative(out, first) };
  writeFileSync(record, JSON.stringify({ copies: {}, pictures: { "old.png": saved } }));
}

// Include directories so an empty staging folder also fails the check.
// A rename changes ctime, but the identity, permissions and bytes must survive.
function describe(path) {
  const stat = lstatSync(path, { bigint: true });
  const entry = { dev: stat.dev, ino: stat.ino, mode: stat.mode, links: stat.nlink };

  if (stat.isFile()) entry.hash = digest(readFileSync(path));

  if (stat.isSymbolicLink()) entry.target = readlinkSync(path);

  return entry;
}

function snapshot() {
  const paths = readdirSync(cwd, { recursive: true }).map((name) => join(cwd, name));

  return new Map(paths.map((path) => [path, describe(path)]));
}

async function write(refusal) {
  const args = ["write", ...edits, "--in-place", "--out", out];

  const result = await run(binary, args, {
    cwd,
    timeout: timeLimit(90000),
    env: { PATH: dirname(process.execPath), XDG_CACHE_HOME: join(scratch, "cache") },
  }).catch((error) => {
    assert.equal(error.code, 2, error.stderr || error.message);

    return error;
  });

  assert.equal(result.code ?? 0, refusal ? 2 : 0, result.stdout);
  const job = JSON.parse(result.stdout);
  assert.equal(job.inPlace, true);
  assert.equal(job.out, out);
  assert.equal(job.root, cwd);
  assert.equal(job.files.length, 2);

  for (const [i, row] of job.files.entries()) {
    assert.equal(row.edit, join(cwd, edits[i]));
    assert.equal(row.source, sources[i]);
    assert.equal(row.written, !refusal);

    assert.equal(row.copy, row.source);

    if (!refusal) {
      assert.equal(row.backup, backup(row.source));
      assert.equal(row.checks.length, 5);
      assert.ok(row.checks.every((check) => check.passed));
    } else {
      assert.equal(row.backup, undefined);
      assert.ok(row.reason);
      assert.doesNotMatch(row.reason, /recover prior files/i);
    }
  }

  if (refusal) {
    const row = job.files[1];
    assert.match(row.reason, refusal, result.stdout);

    if (row.refusedBy === "lock") assert.equal(job.files[0].refusedBy, "job", result.stdout);

    return row.refusedBy;
  }
}

async function commit() {
  fixture();
  const before = snapshot();
  await write();
  const after = snapshot();
  const paths = new Set(before.keys());
  paths.delete(picture);
  paths.add(backup(second));
  assert.deepEqual(new Set(after.keys()), paths);
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), { copies: {} });

  for (const [i, path] of sources.entries()) {
    assert.deepEqual(after.get(backup(path)), before.get(path));
    assert.equal(after.get(path).mode, before.get(path).mode);
    assert.notEqual(after.get(path).ino, before.get(path).ino);
    const editor = i === 0 ? dxfEditor : dwgEditor;
    const read = await editor.read(readFileSync(path), undefined, undefined, true);
    assert.equal(read.xrefs[0].path, "new.dwg");
  }
}

async function guards() {
  fixture();
  writeFileSync(lock, "open");
  const locked = snapshot();
  assert.equal(await write(/sEcOnD\.DwL2.*open/), "lock");
  assert.deepEqual(snapshot(), locked);

  fixture();
  chmodSync(second, 0o440);
  const readOnly = snapshot();
  assert.equal(await write(/read-only/i), "path");
  assert.deepEqual(snapshot(), readOnly);

  fixture();
  const target = join(cwd, "owner.txt");
  writeFileSync(target, "kept by the owner");
  symlinkSync(target, backup(second));
  const linked = snapshot();
  assert.equal(await write(/link/i), "path");
  assert.deepEqual(snapshot(), linked);
}

// After moving each original to .bak the CLI hashes the displaced older
// backup. Make that interval long enough to act on a directory event even
// on one CPU. Interrupt the record commit only after BOTH originals moved.
// This also tests undo when the first drawing had no previous .bak.
async function rollback(target, refusal) {
  fixture();
  const last = target === record ? second : first;

  if (last === second) renameSync(backup(first), backup(second));
  truncateSync(backup(last), 32 * 1024 * 1024);
  const expected = snapshot();
  let changed = false;
  let problem;

  const events = watch(dirname(last), (_event, leaf) => {
    if (changed || problem || leaf !== basename(backup(last))) return;

    try {
      for (const path of sources) {
        if (path === second && last === first) {
          assert.deepEqual(describe(second), expected.get(second));
          break;
        }

        assert.deepEqual(describe(backup(path)), expected.get(path));
        assert.notEqual(lstatSync(path, { bigint: true }).ino, expected.get(path).ino);
      }

      assert.equal(existsSync(picture), false);

      if (target === record) assert.deepEqual(describe(record), expected.get(record));
      writeFileSync(target, "intervening writer");
      expected.set(target, describe(target));
      changed = true;
    } catch (error) {
      problem = error;
    }
  });

  try {
    const category = await write(refusal);

    if (target === lock) assert.equal(category, "lock");
  } finally {
    events.close();
    assert.ifError(problem);
  }

  assert.ok(changed, `intervened after placing ${last}`);
  assert.deepEqual(snapshot(), expected);
}

try {
  await commit();
  await guards();
  await rollback(lock, /sEcOnD\.DwL2.*open/);
  await rollback(second, /changed/i);
  await rollback(record, /changed/i);
  console.log(
    "In-place write preserved backups and rolled back late lock, drawing and record changes.",
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
