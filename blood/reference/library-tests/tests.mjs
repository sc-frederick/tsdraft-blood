// Write library-FILE_tests.blood, one Blood test for each recorded test that passes, and
// reference/DRAWING-TESTS.md with what doesn't. Give it the output of the replay:
//
//   dist/library-check $(ls reference/data/library) > dist/library.txt
//   node reference/library-tests/tests.mjs dist/library.txt
//
// This goes with src/ and test/.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { files } from "./files.mjs";

const blood = join(import.meta.dirname, "../..");
const data = join(blood, "reference/data/library");
const report = new Map();
let current;
for (const line of readFileSync(process.argv[2], "utf8").split("\n")) {
  const head = /^(ok|FAIL) +([\w-]+\/\d+): (.*)$/.exec(line);
  if (head) report.set(head[2], (current = { ok: head[1] === "ok", counts: head[3], why: [] }));
  else if (line.startsWith("     ")) current.why.push(line.trim());
}

/** Tests written by hand, or not ported, by their place in data/library/, with the reason. */
const other = JSON.parse(readFileSync(join(import.meta.dirname, "by-hand.json"), "utf8"));

const quoted = (text) => '"' + text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("$", "$$$$") + '"';
const table = [];
const failing = [];
const partial = [];
for (const file of files) {
  const tests = [];
  const row = { file, cases: 0, replayed: 0, hand: 0, dropped: 0, failing: 0 };
  for (const name of readdirSync(join(data, file)).sort()) {
    const id = `${file}/${name.split(".")[0]}`;
    const whole = zstdDecompressSync(readFileSync(join(data, file, name)));
    const head = whole.indexOf("\n") + 1;
    const [at, length] = JSON.parse(whole.subarray(0, head))["test.json"];
    const text = whole.subarray(head + at, head + at + length).toString();
    const title = JSON.parse(text).test;
    const found = report.get(id);
    if (!found) throw new Error(`No report of ${id}`);
    row.cases++;
    if (other[id]) {
      row[other[id].drop ? "dropped" : "hand"]++;
      continue;
    }
    const same = Number(/(\d+) the same/.exec(found.counts)?.[1] ?? 0);
    if (!found.ok || same === 0) {
      row.failing++;
      failing.push({ id, title, why: found.why.length ? found.why : ["nothing of it is replayed: " + found.counts] });
      continue;
    }
    row.replayed++;
    const left = [];
    if (text.includes('"$more"')) left.push("a sample of its calls");
    const unfit = /(\d+) not JSON/.exec(found.counts);
    const untyped = /(\d+) untyped/.exec(found.counts);
    const checked = /(\d+) checked first/.exec(found.counts);
    if (checked) left.push(`without ${checked[1]} calls on drawings with an error, which Blood refuses to draw`);
    if (unfit) left.push(`without ${unfit[1]} calls on values no JSON holds`);
    if (untyped && untyped[1] !== "0") left.push(`without ${untyped[1]} calls the Blood compiler refuses`);
    if (left.length) partial.push(`${id}: ${left.join(", ")}`);
    tests.push(`test ${quoted(`${file}: ${title}`)} { provide { std.sys.Host } { library_case("${id}")? } }`);
  }
  table.push(row);
  const out = join(blood, `library-${file}_tests.blood`);
  if (tests.length) writeFileSync(out, `// The tests of test/${file}.test.ts, replayed from reference/data/library/${file}/.\nnamespace tsdraft\n\n${tests.join("\n")}\n`);
  else if (existsSync(out)) rmSync(out);
}
const sum = (key) => table.reduce((n, row) => n + row[key], 0);
const keys = ["cases", "replayed", "hand", "dropped", "failing"];
const cut = (text) => (text.length > 300 ? text.slice(0, 300) + "…" : text).replaceAll("\n", " ");
writeFileSync(
  join(blood, "reference/DRAWING-TESTS.md"),
  `# The drawing tests, case by case

Made by \`library-tests/tests.mjs\` from a run of \`tsdraft.library_check.main\`. A replayed case makes
the calls of the TypeScript test in Blood and compares every answer and error text. The cases by
hand and those not ported are in \`library-tests/by-hand.json\`, and those not ported in
[DROPPED.md](DROPPED.md) too.

| File | Cases | Replayed | By hand | Not ported | Failing |
| --- | ---: | ---: | ---: | ---: | ---: |
${table.map((row) => `| \`${row.file}\` | ${keys.map((k) => row[k]).join(" | ")} |`).join("\n")}
| **All** | ${keys.map((k) => sum(k)).join(" | ")} |

## Failing

Each with the first call that differs, and how many do.

${failing.map((f) => `- \`${f.id}\` ${f.title.replaceAll("<", "&lt;")}: ${f.why.length} differ. \`${cut(f.why[0]).replaceAll("`", "'")}\``).join("\n")}

## Replayed in part

${partial.map((line) => `- \`${line.replace(":", "\`:")}`).join("\n")}
`,
);
console.log(keys.map((k) => `${sum(k)} ${k}`).join(", "));
