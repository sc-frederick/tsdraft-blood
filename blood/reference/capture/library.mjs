// Record the drawing tests of the TypeScript library and pack them for blood/library-*-tests.blood.
// `node blood/reference/capture.mjs library` records every file. LIBRARY="rules drawn" records those.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { edits, files, own } from "../library-tests/files.mjs";
import { pack } from "../library-tests/pack.mjs";

const root = join(import.meta.dirname, "../../..");
const given = process.env.LIBRARY_RECORDED;
const folder = given ?? mkdtempSync(join(tmpdir(), "tsdraft-library-"));
const wanted = process.env.LIBRARY?.split(" ") ?? [...files, ...own, ...edits];
// The tests of bounded work take minutes in all, so each is recorded by itself.
const titles = [
  ...readFileSync(join(root, "test/bounded.test.ts"), "utf8").matchAll(/^test\("([^"]*)"/gm),
].map((m) => m[1]);
const recordings = (file) =>
  file === "bounded" ? titles.map((title, i) => ({ file, title, name: `bounded-${i + 1}` })) : [{ file, name: file }];
const queue = wanted.flatMap(recordings);

async function record({ file, title, name }) {
  const out = join(folder, name + ".jsonl");
  if (given && existsSync(out)) return;
  await promisify(execFile)(
    process.execPath,
    [
      "--max-old-space-size=3000",
      "--import",
      "./blood/reference/library-tests/record.mjs",
      ...(title ? [`--test-name-pattern=^${title.replace(/[^A-Za-z0-9 ]/g, ".")}$`] : []),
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
const text = ({ name }) => readFileSync(join(folder, name + ".jsonl"), "utf8");
for (const file of wanted) pack(file, recordings(file).map(text));
if (!given) rmSync(folder, { recursive: true });
