// Exercise the same installed books and CLI implementation as the package.
// No drawing module or report path crosses the engine boundary.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { docs, sizesFromReport } from "../cli/src/docs.ts";
import { cliDocsAPI } from "./cli-docs.mjs";

function noFallback(value) {
  assert.fail("Unexpected reference fallback for " + String(value).slice(0, 120));
}

function checkTopics(api) {
  const guide = readFileSync(new URL("../docs/guide.md", import.meta.url), "utf8");
  const builder = readFileSync(new URL("../dist/builder.md", import.meta.url), "utf8");
  const command = readFileSync(new URL("../docs/command.md", import.meta.url), "utf8");
  const books = { guide, builder, command };

  const topics = new Set([
    undefined,
    "guide",
    "Command",
    "TEXT-SIZES",
    "line",
    "sheet.titleBlock",
    "createDrawing",
    "",
    "???",
    "###",
    "../package.json",
    "text sizes",
    "d.line(from)",
    "the-builder's-calls",
    "   D...LINE!",
    "SETUP",
    "the builder’s calls",
    "Guİde",
  ]);

  for (const match of guide.matchAll(/^## (.*)$/gm)) topics.add(match[1]);

  for (const match of builder.matchAll(/^## ([^(]+)/gm)) {
    topics.add(match[1]);
    topics.add(match[1].replace(/^(?:d|sheet)\./, ""));
  }

  for (const line of docs().split("\n")) {
    if (line.startsWith("  ")) topics.add(line.slice(2));
  }

  for (const topic of topics) {
    const seen = [];

    const result = api.docs(
      topic,
      (key) => {
        seen.push(key);

        return books[key];
      },
      noFallback,
    );

    const name = topic?.toLowerCase();
    assert.deepEqual(
      seen,
      name === "text-sizes"
        ? []
        : name === "guide" || name === "command"
          ? [name]
          : ["guide", "builder"],
    );
    assert.equal(result, docs(topic), String(topic));
  }

  // Preserve whole-file bytes, heading precedence, prefix matching and
  // end-of-section whitespace. A heading with no LF uses slice(3,-1).
  const custom = {
    guide:
      "\uFEFFignored ## not a heading\r\n## Line\r\nfirst\r\n### a note\t\u00a0\n## Line\nsecond\u2028## Kit\u2029## İD\nend  \n",
    builder: "## d.line(x)\nthird\n## sheet.titleBlock(t)\nlast\n## EndX",
  };

  const text = (topic) => api.docs(topic, (key) => Buffer.from(custom[key]), noFallback);
  assert.equal(text("guide"), custom.guide);
  assert.equal(text("line"), "## Line\r\nfirst\r\n### a note\n");
  assert.equal(text("d.line"), "## d.line(x)\nthird\n");
  assert.equal(text("titleblock"), "## sheet.titleBlock(t)\nlast\n");
  assert.equal(text("not-a-heading"), undefined);
  assert.equal(text("kit"), "## Kit\n");
  assert.equal(text("i-d"), "## İD\nend\n");
  assert.equal(text("id"), undefined);
  assert.equal(text("end"), "## EndX\n");

  for (const body of ["", "abc", "four", "\uFEFF# topic\n", "x".repeat(70000)]) {
    assert.equal(
      api.docs("guide", () => body, noFallback),
      body,
    );
  }

  const err = new Error("missing book");
  assert.throws(
    () =>
      api.docs(
        "command",
        () => {
          throw err;
        },
        noFallback,
      ),
    (e) => e === err,
  );
}

function checkReports(api, dir) {
  const file = join(dir, "report.json");

  const base = {
    minimum: 2.5,
    paperUnits: "mm",
    model: [
      { ratio: 80, height: 0.2 },
      { ratio: 40, height: 0.1 },
      { ratio: 40, height: 0.1 },
    ],
  };

  const drawing = { units: "m", standard: { id: "office", checked: true }, textSizes: base };
  const read = (path) => (statSync(path).isFile() ? readFileSync(path) : undefined);
  let checks = 0;

  function raw(body) {
    writeFileSync(file, body);

    const actual = api.sizesFromReport(
      file,
      (path) => {
        assert.equal(path, file);

        return checks % 2 ? read(path) : readFileSync(path, "utf8");
      },
      noFallback,
    );

    assert.equal(actual, sizesFromReport(file), body.slice(0, 180));
    checks++;
  }

  function report(change = {}, sizes = {}) {
    raw(JSON.stringify({ drawing: { ...drawing, textSizes: { ...base, ...sizes }, ...change } }));
  }

  for (const units of ["in", "ft", "mm", "cm", "m"]) {
    report({ units });
    report({ units, standard: null }, { model: [], paperUnits: "in", minimum: 3 / 32 });
    report({ units }, { issueSize: "half", issuedMinimum: 1.25 });
    report({ units }, { issueSize: "full", issuedMinimum: 2.5 });
  }

  for (const minimum of [
    Number.MIN_VALUE,
    1e-7,
    1e-6,
    1.25e-5,
    0.12345678901234566,
    1e20,
    1e21,
    1.2345e24,
    Number.MAX_VALUE,
  ]) {
    report(
      { standard: null },
      {
        minimum,
        issueSize: "half",
        issuedMinimum: minimum / 2,
        model: [{ ratio: minimum, height: minimum }],
      },
    );
  }

  for (const standard of [
    undefined,
    false,
    0,
    [],
    {},
    { checked: 1 },
    { checked: false },
    { checked: "true" },
  ])
    report({ standard });

  for (const units of [undefined, "IN", "", false, {}, null]) report({ units });

  for (const textSizes of [[], undefined, null, "wrong"]) report({ textSizes });

  for (const paperUnits of [undefined, "ft", "cm", false, null]) report({}, { paperUnits });

  for (const missing of [0, -1, undefined, null, "2", false, [], {}]) {
    report({}, { minimum: missing });
    report({}, { model: [{ ratio: missing, height: 2 }] });
    report({}, { model: [...base.model, { ratio: 2, height: missing }] });
  }

  for (const model of [null, undefined, {}, false, [null], [1], [[]], ["oops"]])
    report({}, { model });

  for (const pair of [
    { issueSize: "half" },
    { issuedMinimum: 1.25 },
    { issueSize: null, issuedMinimum: null },
    { issueSize: "quarter", issuedMinimum: 0.625 },
    { issueSize: "full", issuedMinimum: 1.25 },
    { issueSize: "half", issuedMinimum: 1.2500000000000002 },
    { issueSize: "half", issuedMinimum: "1.25" },
  ])
    report({}, pair);

  for (const bad of [
    "",
    "null",
    "[]",
    "{}",
    "1",
    "export default {}",
    "{",
    '{"drawing":null}',
    "\uFEFF" + JSON.stringify({ drawing }),
  ])
    raw(bad);
  const valid = JSON.stringify({ drawing });
  raw(valid.replace('"minimum":2.5', '"minimum":1e400'));
  raw(valid.replace('"minimum":2.5', '"minimum":1e-400'));
  raw(valid.replace('"minimum":2.5', '"minimum":false,"minim\\u0075m":2.5'));
  raw(valid.replace('"minimum":2.5', '"minimum":2.5,"minimum":null'));
  raw(valid.replace('"drawing":', '"ignored":"\\ud800","drawing":'));
  raw(valid.replace('"drawing":', '"ignored":1e400,"drawing":'));
  report(
    {},
    { model: Array.from({ length: 5000 }, (_, i) => ({ ratio: i + 1, height: (i + 1) / 32 })) },
  );
  const damaged = Buffer.from(valid.replace('"drawing":', '"note":"x","drawing":'));
  damaged[damaged.indexOf('"x"') + 1] = 255;
  writeFileSync(file, damaged);
  assert.equal(api.sizesFromReport(file, read, noFallback), sizesFromReport(file));

  // Excessive nesting in an unrelated field should preserve the host answer.
  const deep = "[".repeat(4100) + "0" + "]".repeat(4100);
  writeFileSync(file, valid.replace('"drawing":', '"other":' + deep + ',"drawing":'));
  assert.equal(api.sizesFromReport(file, read, sizesFromReport), sizesFromReport(file));
  assert.equal(api.sizesFromReport(dir, read, noFallback), undefined);
  assert.equal(api.sizesFromReport(join(dir, "missing"), read, noFallback), undefined);
}

export function checkCliDocs(call) {
  let retries = 0;

  const api = cliDocsAPI((name, ...args) => {
    assert.equal(name, "tsdraft_cli_docs");
    const answer = call(name, ...args);

    if (answer?.length === 4) retries++;

    return answer;
  });

  checkTopics(api);
  const dir = mkdtempSync(join(tmpdir(), "cli-docs-"));

  try {
    checkReports(api, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  assert.ok(retries > 0);
  const declined = cliDocsAPI(() => undefined);
  assert.equal(
    declined.docs(
      "guide",
      () => "",
      (name) => name,
    ),
    "guide",
  );
  assert.equal(
    declined.sizesFromReport(
      "file",
      () => "{}",
      (file) => file,
    ),
    "file",
  );
}
