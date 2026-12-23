// Exercise real filesystem races after the first destination is visible.
// A large retired picture keeps verification busy while the competing
// write arrives. No hooks or sleeps in the command under test.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { createDrawing, toDXF } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const run = promisify(execFile);
const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft rollback ")));
const digest = (b) => createHash("sha256").update(b).digest("hex");
const data = Buffer.from(toDXF(createDrawing().xref("Base", "original.dwg").build()));
const retired = Buffer.alloc(16 * 1024 * 1024, 17);
const pictureHash = digest(retired);
const source = join(cwd, "ref.dxf");
const sheet = join(cwd, "sub", "sheet.dxf");
const out = join(cwd, "issued");
const copy = join(out, "ref.dxf");
const picture = join(out, "previous.png");
const record = join(out, ".tsdraft-write.json");
const lock = join(out, ".tsdraft-update.lock");
const competing = Buffer.from("changed outside the writer");

function plan(file, path) {
  const target = join(cwd, file + ".json");

  const edit = {
    format: 0,
    file: basename(file),
    sha256: digest(data),
    name: "Relocate",
    statements: [{ kind: "xref", name: "Base", changes: { path } }],
  };

  writeFileSync(target, JSON.stringify(edit));

  return ["--edit", join(cwd, file), target];
}

function issue(...args) {
  return run(binary, ["write-job", "--project-dir", cwd, "--out", out, ...args], {
    cwd,
    encoding: "utf8",
    timeout: timeLimit(60000),
    env: { PATH: process.env.PATH },
  });
}

async function rollback(editRecord) {
  writeFileSync(source, data);
  const previous = readFileSync(record);
  const before = readFileSync(copy);
  const id = statSync(copy).ino;
  const target = editRecord ? record : source;
  let changed = false;

  const events = watch(out, (_type, leaf) => {
    if (changed || leaf !== "ref.dxf" || !existsSync(copy) || statSync(copy).ino === id) return;
    changed = true;
    writeFileSync(target, competing);
  });

  try {
    await assert.rejects(
      issue("--update", ...plan("ref.dxf", "next.dwg"), ...plan("sub/sheet.dxf", "new.dwg")),
      (error) => {
        assert.equal(error.code, 1, error.stderr);
        const reply = JSON.parse(error.stdout);
        assert.match(reply.reason, /changed/i);
        assert.deepEqual(reply.results, []);

        return true;
      },
    );
  } finally {
    events.close();
  }

  assert.ok(changed, "intervened after the first exchange");
  assert.deepEqual(readFileSync(target), competing);
  assert.equal(statSync(copy).ino, id);
  assert.deepEqual(readFileSync(copy), before);
  assert.equal(digest(readFileSync(picture)), pictureHash);
  assert.deepEqual(readdirSync(out).sort(), [".tsdraft-write.json", "previous.png", "ref.dxf"]);

  if (!editRecord) assert.deepEqual(readFileSync(record), previous);
}

try {
  mkdirSync(join(cwd, "sub"));
  writeFileSync(source, data);
  writeFileSync(sheet, data);
  await issue(...plan("ref.dxf", "first.dwg"));
  const contents = JSON.parse(readFileSync(record));
  contents.pictures = { "previous.png": { sha256: pictureHash, sheet: "../ref.dxf" } };
  writeFileSync(record, JSON.stringify(contents));
  writeFileSync(picture, retired);
  mkdirSync(lock);
  writeFileSync(join(lock, "kept"), "writer in progress");
  await assert.rejects(issue("--update", ...plan("ref.dxf", "next.dwg")), /already in progress/);
  assert.equal(readFileSync(join(lock, "kept"), "utf8"), "writer in progress");
  rmSync(lock, { recursive: true });
  await rollback(false);
  await rollback(true);
  console.log("Write-job respected the update lock and rolled back two concurrent changes.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
