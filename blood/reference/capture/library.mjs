// Record the drawing tests of the TypeScript library and pack them for blood/library-*-tests.blood.
// `node blood/reference/capture.mjs library` records every file. LIBRARY="rules drawn" records those.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { files, own } from "../library-tests/files.mjs";
import { pack } from "../library-tests/pack.mjs";

const root = join(import.meta.dirname, "../../..");
const given = process.env.LIBRARY_RECORDED;
const folder = given ?? mkdtempSync(join(tmpdir(), "tsdraft-library-"));
const wanted = process.env.LIBRARY?.split(" ") ?? [...files, ...own];
const queue = [...wanted];

async function record(file) {
  const out = join(folder, file + ".jsonl");
  if (given && existsSync(out)) return;
  await promisify(execFile)(
    process.execPath,
    [
      "--max-old-space-size=3000",
      "--import",
      "./blood/reference/library-tests/record.mjs",
      own.includes(file) ? `blood/reference/library-tests/test/${file}.test.ts` : `test/${file}.test.ts`,
    ],
    { cwd: root, env: { ...process.env, TSDRAFT_RECORD: out }, maxBuffer: 1 << 28 },
  ).catch((error) => {
    // A test that looks at its own place in the file fails here. What it asked is recorded.
    if (!/ℹ tests \d+/.test(error.stdout ?? "")) throw error;
  });
}

const workers = Math.max(1, Math.min(4, availableParallelism() - 2));
await Promise.all(
  Array.from({ length: workers }, async () => {
    while (queue.length) await record(queue.shift());
  }),
);
for (const file of wanted) pack(file, readFileSync(join(folder, file + ".jsonl"), "utf8"));
if (!given) rmSync(folder, { recursive: true });
