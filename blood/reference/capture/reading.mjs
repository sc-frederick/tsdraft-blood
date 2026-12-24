// What the TypeScript tests of reading and editing ask of the library, and each answer. One child
// process a test file, since the recorder stands in front of that file's imports.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { input } from "../save.mjs";

const root = join(import.meta.dirname, "../../..");
const only = process.env.READING?.split(",");

const files = (
  "read read-fuzz edit-copy edit-change read-picture edit-revision edit-additions edit read-fields write-dwg " +
  "edit-mirror edit-notes edit-upright edit-xref export inspect-read-text modeler ole-picture plot-ink " +
  "read-dwg read-kept read-leader-fields read-part read-questions"
)
  .split(" ")
  .filter((f) => !only || only.includes(f));

const work = mkdtempSync(join(tmpdir(), "reading-"));

function run(name) {
  const test = `test/${name}.test.ts`;

  const modules = [...readFileSync(join(root, test), "utf8").matchAll(/from "\.\.\/(src\/[^"]+)"/g)];

  mkdirSync(join(work, name));

  const env = {
    ...process.env,
    CAPTURE: join(work, name),
    CAPTURE_MODULES: [...new Set(modules.map((m) => m[1]))].join(","),
  };

  return new Promise((done) => {
    execFile(
      process.execPath,
      ["--import", "./blood/reference/reading/record.mjs", test],
      { cwd: root, env, maxBuffer: 1e9 },
      (error, stdout) => {
        const failed = [...new Set(stdout.match(/^✖ .*\(.*$/gm))];
        if (error) console.log(`${name}: ${failed.join("; ") || error.message}`);
        done();
      },
    );
  });
}

const queue = [...files];

await Promise.all(
  Array.from({ length: 6 }, async () => {
    while (queue.length) await run(queue.shift());
  }),
);

for (const name of files)
  for (const n of readdirSync(join(work, name)).sort())
    input(`reading/${name}/${n}.jsonl`, readFileSync(join(work, name, n), "utf8"));

rmSync(work, { recursive: true });
