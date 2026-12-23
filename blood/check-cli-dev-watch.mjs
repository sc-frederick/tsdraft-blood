// Compare Blood's metadata probes against the dev worker's actual fileVersion.
// Synchronize over pipes so every change lands at a known point in a build.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileVersion } from "../cli/src/version.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/dev-watch-check"));
const dir = mkdtempSync(join(tmpdir(), "dev watch "));
const plan = join(dir, "plan.json");
const future = join(dir, "later", "deep", "xref.dwg");
const asset = join(dir, "asset.png");
const a = join(dir, "a");
const b = join(dir, "b");
const link = join(dir, "linked");
const source = join(a, "source.dxf");
const alias = join(b, "source.dxf");
const paths = [plan, future, asset, join(link, "source.dxf")];

function replaceLink(path, target) {
  symlinkSync(target, path + ".new");
  renameSync(path + ".new", path);
}

async function compare() {
  const driver = spawn(binary, paths, {
    cwd: dir,
    env: { ...process.env, PATH: "" },
    timeout: timeLimit(30000),
    killSignal: "SIGKILL",
  });

  const closed = once(driver, "close");
  const replies = createInterface({ input: driver.stdout })[Symbol.asyncIterator]();
  let log = "";
  driver.stderr.setEncoding("utf8");
  driver.stderr.on("data", (chunk) => {
    log += chunk;
  });
  let count = 0;

  async function step(command, expected, name) {
    driver.stdin.write(command);
    const reply = await replies.next();
    assert.equal(reply.done, false, name + " " + log);
    assert.deepEqual(JSON.parse(reply.value), expected, name);
    count++;
  }

  async function begin() {
    await step("b", [false, true, 50], "begin");
    await step("i", [false, true, 50], "include inputs");
  }

  async function settle() {
    for (let left = 7; left >= 0; left--) {
      await step("t", [left === 0, true, left], "debounce " + left);
    }
  }

  async function update(name, action, expected = true) {
    const before = paths.map(fileVersion);
    action();
    const changed = paths.some((path, index) => fileVersion(path) !== before[index]);
    assert.equal(changed, expected, "TypeScript " + name);
    await step("p", [false, changed, changed ? 8 : 50], name);

    if (!changed) return;
    await settle();
    await begin();
    await step("f", [true, false, 50], "stable " + name);
    await step("p", [false, false, 50], "idle " + name);
  }

  try {
    await step("p", [false, false, 50], "baseline");
    await update(
      "ignore unrelated files",
      () => writeFileSync(join(dir, "plan.dwl"), "lock"),
      false,
    );
    await update(
      "create parents",
      () => mkdirSync(join(dir, "later", "deep"), { recursive: true }),
      false,
    );
    await update("create xref", () => writeFileSync(future, "xref"));
    await update("remove parent tree", () => rmSync(join(dir, "later"), { recursive: true }));
    await update("atomic replacement", () => {
      writeFileSync(plan + ".new", "same");
      renameSync(plan + ".new", plan);
    });
    await update("in-place write", () => {
      writeFileSync(plan, "edit");
      utimesSync(plan, 1, 1);
    });
    await update("retarget directory link to a hard link", () => replaceLink(link, "b"));
    await update("replace through new parent", () => {
      writeFileSync(alias + ".new", "new");
      renameSync(alias + ".new", alias);
    });
    await update("dangling asset link resolves", () => writeFileSync(join(dir, "image"), "png"));
    await update("write target", () => writeFileSync(join(dir, "image"), "png again"));
    await update("retarget asset link", () => replaceLink(asset, "other"));
    await update("write old target", () => writeFileSync(join(dir, "image"), "ignored"), false);
    await update("remove target", () => rmSync(join(dir, "other")));
    await update("recreate target", () => writeFileSync(join(dir, "other"), "changed"));
    await begin();
    const before = fileVersion(alias);
    writeFileSync(alias, "changed during build");
    assert.notEqual(fileVersion(alias), before);
    await step("i", [false, true, 50], "re-read dependency");
    await step("f", [false, true, 8], "discard mixed build");
    await settle();
    await begin();
    await step("f", [true, false, 50], "stable retry");
    driver.stdin.end();
    assert.equal((await replies.next()).done, true);
    assert.deepEqual(await closed, [0, null], log);
    assert.equal(log, "");
    console.log("Standalone dev watch passed " + count + " state checks");
  } finally {
    if (driver.exitCode === null && driver.signalCode === null) driver.kill("SIGKILL");
    await closed;
  }
}

try {
  mkdirSync(a);
  mkdirSync(b);
  writeFileSync(source, "source");
  linkSync(source, alias);
  symlinkSync("a", link);
  symlinkSync("image", asset);
  writeFileSync(join(dir, "other"), "other");
  writeFileSync(plan, "same");
  await compare();
} finally {
  rmSync(dir, { recursive: true, force: true });
}
