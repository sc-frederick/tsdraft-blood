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

// By a test's place in data/library/: {"hand": the Blood test's name} for one written by hand, {"drop":
// why} for one not ported, and {"calls": {"12": why}} for one replayed but for the calls it numbers, with
// "parts" for the number of Blood tests that share its calls. A reason is a sentence, or the name of
// one in "reasons".
const { reasons, tests: other } = JSON.parse(readFileSync(join(import.meta.dirname, "by-hand.json"), "utf8"));
const reason = (why) => reasons[why] ?? why;
const callOf = (why) => /^[\w./$-]+: \[(\d+)\]/.exec(why)?.[1];

const quoted = (text) => '"' + text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("$", "$$$$") + '"';
const table = [];
const failing = [];
const partial = [];
const apart = [];
const written = [];
const dropped = [];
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
    const entry = other[id] ?? {};
    if (entry.drop) {
      row.dropped++;
      dropped.push(`\`${id}\` ${title}: ${reason(entry.drop)}`);
      continue;
    }
    if (entry.hand) {
      row.hand++;
      written.push(`\`${id}\` ${title}: \`${entry.hand}\``);
      continue;
    }
    const same = Number(/(\d+) the same/.exec(found.counts)?.[1] ?? 0);
    const but = entry.calls ?? {};
    for (const call of Object.keys(but)) {
      if (!found.why.some((why) => callOf(why) === call)) throw new Error(`${id}: call ${call} no longer differs`);
    }
    if (found.why.some((why) => !(callOf(why) in but)) || same === 0) {
      row.failing++;
      failing.push({ id, title, why: found.why.length ? found.why : ["nothing of it is replayed: " + found.counts] });
      continue;
    }
    row.replayed++;
    const left = [];
    if (text.includes('"$more"')) left.push("a sample of its calls");
    const unfit = /(\d+) not JSON/.exec(found.counts);
    const untyped = /(\d+) untyped/.exec(found.counts);
    if (unfit) left.push(`without ${unfit[1]} calls on values no JSON holds`);
    if (untyped && untyped[1] !== "0") left.push(`without ${untyped[1]} calls the Blood compiler refuses`);
    const calls = Object.keys(but);
    if (calls.length) {
      const why = new Map();
      for (const call of calls) why.set(but[call], [...(why.get(but[call]) ?? []), call]);
      apart.push(`\`${id}\` ${[...why].map(([w, c]) => `call ${c.join(", ")}: ${reason(w)}`).join(" ")}`);
    }
    if (left.length) partial.push(`${id}: ${left.join(", ")}`);
    // Hostile input takes a development build past the 30 s a test gets.
    const long = file === "bounded" ? "@timeout(secs: 300)\n" : "";
const parts = entry.parts ?? 1;
    for (let part = 0; part < parts; part++) {
      const name = `${file}: ${title}${parts > 1 ? `, part ${part + 1} of ${parts}` : ""}`;
      const args = [id, ...(calls.length || parts > 1 ? [calls.join(",")] : [])].map((v) => `"${v}"`);
      if (parts > 1) args.push(part, parts);
      tests.push(`${long}test ${quoted(name)} { provide { std.sys.Host } { library_case(${args.join(", ")})? } }`);
    }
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
the calls of the TypeScript test in Blood and compares every answer and error text.
\`tsdraft.library_speed.main\` holds the calls that have a time limit to it, in a release build.
\`library-tests/by-hand.json\` lists the cases written by hand, those not ported, and the calls that
differ for a reason. Each is below with its reason.

| File | Cases | Replayed | By hand | Not ported | Failing |
| --- | ---: | ---: | ---: | ---: | ---: |
${table.map((row) => `| \`${row.file}\` | ${keys.map((k) => row[k]).join(" | ")} |`).join("\n")}
| **All** | ${keys.map((k) => sum(k)).join(" | ")} |

## Failing

Each with the first call that differs, and how many do.

${failing.map((f) => `- \`${f.id}\` ${f.title.replaceAll("<", "&lt;")}: ${f.why.length} differ. \`${cut(f.why[0]).replaceAll("`", "'")}\``).join("\n")}

## Replayed but for a call or more that differs

A call listed here gives another answer in Blood for the reason given. The rest of the test is compared.

${apart.map((line) => `- ${line}`).join("\n")}

## Written by hand

${written.map((line) => `- ${line}`).join("\n")}

## Not ported

${dropped.map((line) => `- ${line}`).join("\n")}

## Replayed in part

${partial.map((line) => `- \`${line.replace(":", "\`:")}`).join("\n")}
`,
);
console.log(`${apart.length} but for some calls`);
console.log(keys.map((k) => `${sum(k)} ${k}`).join(", "));
