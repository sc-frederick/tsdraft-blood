// Write library-FILE_tests.blood, one Blood test for each recorded test that passes, and
// reference/DRAWING-TESTS.md with what doesn't. Give it the output of the replay:
//
//   dist/library-check --notes $(ls reference/data/library) > dist/library.txt
//   node reference/library-tests/tests.mjs dist/library.txt
//
// This goes with src/ and test/.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { again, files } from "./files.mjs";

const blood = join(import.meta.dirname, "../..");
const data = join(blood, "reference/data/library");
const report = new Map();
// What the replay left out: {test, call, kind, fn, why}.
const notes = [];
let current;
for (const line of readFileSync(process.argv[2], "utf8").split("\n")) {
  if (line.startsWith("note\t")) {
    const [, test, call, kind, fn, why] = line.split("\t");
    notes.push({ test, call: Number(call), kind, fn, why });
    continue;
  }
  const head = /^(ok|FAIL) +([\w-]+\/[\w-]+): (.*)$/.exec(line);
  if (head) report.set(head[2], (current = { ok: head[1] === "ok", counts: head[3], why: [] }));
  else if (line.startsWith("     ")) current.why.push(line.trim());
}

// By a test's place in data/library/: {"hand": the Blood test's name} for one written by hand, {"drop":
// why} for one not ported, and {"calls": {"12": why}} for one replayed but for the calls it numbers, with
// "parts" for the number of Blood tests that share its calls. A reason is a sentence, or the name of
// one in "reasons".
// "inside" says of each function inside the library what its result is for.
const { reasons, tests: other, inside } = JSON.parse(readFileSync(join(import.meta.dirname, "by-hand.json"), "utf8"));
const reason = (why) => reasons[why] ?? why;
const callOf = (why) => /^[\w./$-]+: \[(\d+)\]/.exec(why)?.[1];

// Whether a value was only too large, and not also one no JSON holds.
const tooLarge = (why) => {
  const marks = JSON.parse(why);
  return marks.includes("large") && !marks.some((m) => ["slots", "hole", "proxy", "getter", "cycle", "keys", "bigint", "surrogate"].includes(m));
};
const quoted = (text) => '"' + text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("$", "$$$$") + '"';
const table = [];
const repeated = [];
const failing = [];
const partial = [];
const apart = [];
const written = [];
const dropped = [];
for (const file of [...files, ...again]) {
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
    if (found.why.some((why) => !(callOf(why) in but)) || (same === 0 && !again.includes(file))) {
      row.failing++;
      failing.push({ id, title, why: found.why.length ? found.why : ["nothing of it is replayed: " + found.counts] });
      continue;
    }
    row.replayed++;
    const left = [];
    if (text.includes('"$more"')) left.push("a sample of its calls");
    const of = (kind) => notes.filter((n) => n.test === id && n.kind === kind);
    const calls_ = (n) => `${n} call${n === 1 ? "" : "s"}`;
    const large = of("unfit").filter((n) => tooLarge(n.why));
    const unfit = of("unfit").length - large.length;
    if (unfit) left.push(`without ${calls_(unfit)} on values no JSON holds`);
    if (large.length) left.push(`without ${calls_(large.length)} on values too large to record`);
    if (of("untyped").length) left.push(`without ${calls_(of("untyped").length)} of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)`);
    const calls = Object.keys(but);
    if (calls.length) {
      const why = new Map();
      for (const call of calls) why.set(but[call], [...(why.get(but[call]) ?? []), call]);
      apart.push(`\`${id}\` ${[...why].map(([w, c]) => `call ${c.join(", ")}: ${reason(w)}`).join(" ")}`);
    }
    if (left.length) partial.push(`${id}: ${left.join(", ")}`);
    // Hostile input takes a development build past the 30 s a test gets.
    const long = file === "bounded" || again.includes(file) ? "@timeout(secs: 300)\n" : "";
const parts = entry.parts ?? 1;
    for (let part = 0; part < parts; part++) {
      const name = `${again.includes(file) ? id : file}: ${title}${parts > 1 ? `, part ${part + 1} of ${parts}` : ""}`;
      const args = [id, ...(calls.length || parts > 1 ? [calls.join(",")] : [])].map((v) => `"${v}"`);
      if (parts > 1) args.push(part, parts);
      tests.push(`${long}test ${quoted(name)} { provide { std.sys.Host } { library_case(${args.join(", ")})? } }`);
    }
  }
  (again.includes(file) ? repeated : table).push(row);
  const out = join(blood, `library-${file}_tests.blood`);
  if (tests.length) writeFileSync(out, `// ${again.includes(file) ? `Calls of the TypeScript tests that were recorded again. reference/DRAWING-TESTS.md says why.` : `The tests of test/${file}.test.ts, replayed from reference/data/library/${file}/.`}\nnamespace tsdraft\n\n${tests.join("\n")}\n`);
  else if (existsSync(out)) rmSync(out);
}
const sum = (key) => table.reduce((n, row) => n + row[key], 0);
const keys = ["cases", "replayed", "hand", "dropped", "failing"];
const cut = (text) => (text.length > 300 ? text.slice(0, 300) + "…" : text).replaceAll("\n", " ");
const inTests = notes.filter((n) => files.includes(n.test.split("/")[0]));
const limited = new Map();
for (const n of inTests.filter((n) => n.kind === "budget")) limited.set(n.test, [...(limited.get(n.test) ?? []), n.call]);
const skipped = new Map();
for (const n of inTests.filter((n) => n.kind === "inner")) {
  const at = skipped.get(n.fn) ?? { calls: 0, tests: new Set() };
  at.calls++;
  at.tests.add(n.test);
  skipped.set(n.fn, at);
}
for (const fn of skipped.keys()) if (!inside[fn]) throw new Error(`Say in by-hand.json what ${fn} is for`);
const total = (map, of) => [...map.values()].reduce((n, v) => n + of(v), 0);
const unfits = inTests.filter((n) => n.kind === "unfit");
const larges = unfits.filter((n) => tooLarge(n.why));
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

## Stopped at a limit the test set

A test may give a call a small limit. Each engine counts its work its own way, so where npm stopped, the
replay lets Blood stop elsewhere or not at all. That was so for ${total(limited, (v) => v.length)} calls of ${limited.size} tests. npm was asked each of them
again with its own limits, and Blood is compared with that answer in \`data/library/limits/\`.

${[...limited].map(([test, calls]) => `- \`${test}\` ${calls.length === 1 ? "call" : "calls"} ${calls.join(", ")}`).join("\n")}

## Slower than npm

These calls take Blood longer than the test's limit, because npm stops at a limit on its work and Blood
works on. Each has a time of its own in \`SPEED_ALLOWED\` in [library-speed.blood](../library-speed.blood).

- \`bounded/19\` call 14: 400 dimensions share a prefix of 100,000 letters. npm stops its box after two of them. Blood lays out all 400.
- \`large/bounded-32\` call 5, 9: The box of 1,000 paragraphs of 36,000 characters, each of another width. npm stops at paragraph 112. Blood lays out all of them.
- \`large/bounded-32\` call 6, 10: The pictures of the same paragraphs. npm refuses them at paragraph 56, and Blood once the picture has 500,000,000 characters.

\`large/bounded-26\` call 6 and 7 have a time of their own too, but aren't slower than npm. The test had npm
stop at 5,000,000 characters. Blood goes on to 500,000,000, and npm takes longer than Blood to get there.

## Recorded again

\`limits/\` has the calls above, asked again with npm's own limits. No limit is let pass there: each call that
still differs is listed with its reason, under "Replayed but for a call or more that differs".
\`large/\` has the values of ${repeated.find((r) => r.file === "large")?.cases ?? 0} tests that were too large for the first recording and that Blood
can take. Both are named by the test they come from, and number their calls from 1.

| Folder | Cases | Replayed | Failing |
| --- | ---: | ---: | ---: |
${repeated.map((row) => `| \`${row.file}\` | ${["cases", "replayed", "failing"].map((k) => row[k]).join(" | ")} |`).join("\n")}

## Calls inside the library

The tests also call ${skipped.size} functions inside the TypeScript library that Blood has no match for, ${total(skipped, (v) => v.calls)} times. The
replay skips them.

| Function | Calls | Tests | What it gives |
| --- | ---: | --- | --- |
${[...skipped].sort((a, b) => b[1].calls - a[1].calls).map(([fn, at]) => `| \`${fn}\` | ${at.calls} | ${[...at.tests].map((t) => `\`${t}\``).join(" ")} | ${inside[fn]} |`).join("\n")}

## Replayed in part

${unfits.length} calls take or give a value the recording doesn't hold. ${unfits.length - larges.length} of those are values no JSON holds: lists
with empty slots or fields of their own, proxies, getters, cycles, big integers and half characters. The
other ${larges.length} were only too large to record. They run from 9 MB to no end, and Blood takes a drawing file of
64 MiB at most. Those that fit are in \`data/library/large/\`.

${partial.map((line) => `- \`${line.replace(":", "\`:")}`).join("\n")}
`,
);
console.log(`${apart.length} but for some calls`);
console.log(keys.map((k) => `${sum(k)} ${k}`).join(", "));
