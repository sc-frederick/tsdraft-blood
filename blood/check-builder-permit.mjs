// Run after building tsdraft.author.main. The binary authors the drawings
// itself, including both PDF paths. Only the comparison uses TypeScript.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { svgToPDF, toDWG, toJSON, toSVG } from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/author"));
const run = (...args) => execFileSync(binary, args, { maxBuffer: 32 * 1024 * 1024 });

function compare(label, actual, expected) {
  const bytes = Buffer.from(expected);

  if (actual.equals(bytes)) return;
  let i = 0;

  while (actual[i] === bytes[i]) i++;
  const context = (data) => data.toString("utf8", Math.max(0, i - 40), i + 75);
  assert.fail(
    `${label} differs at byte ${i}.\nBlood ${context(actual)}\nReference ${context(bytes)}`,
  );
}

const model = run("permit");
const refs = run("permit-xrefs");

compare("Drawing", model, toJSON(permit));

compare("DWG", run("permit-dwg"), toDWG(permit));

assert.deepEqual(Object.keys(xrefs), ["TB-ARCHD"]);

compare("Border", refs, '{"TB-ARCHD":' + toJSON(xrefs["TB-ARCHD"]) + "}");

assert.equal(Number(run("permit-bench", "2")), 2 * (model.length + refs.length));

const sheets = permit.layouts.map(({ name }) => toSVG(permit, { layout: name, xrefs }));

assert.equal(sheets.length, 15);

const plain = svgToPDF(sheets);

compare("PDF", run("permit-pdf"), plain);

compare("Checked PDF", run("permit-checked"), plain);

// Check each inflated payload, then use the exact compressed bytes to
// verify the rest of the file, including cross-references and offsets.
const compressed = run("permit-pdf", "--compress");

compare("Checked compressed PDF", run("permit-checked", "--compress"), compressed);

const streams = [
  ...compressed
    .toString("latin1")
    .matchAll(/\/Length (\d+) \/Filter \/FlateDecode[^\r\n]* >>\nstream\n/g),
];

assert.ok(streams.length >= sheets.length);

let index = 0;

const expected = svgToPDF(sheets, {
  deflate(raw) {
    const match = streams[index++];
    assert.ok(match, "Missing compressed stream");
    const start = match.index + match[0].length;
    const data = compressed.subarray(start, start + Number(match[1]));
    compare("PDF stream " + index, inflateSync(data), raw);

    return data;
  },
});

assert.equal(index, streams.length);

compare("Compressed PDF", compressed, expected);

console.log("Permit set matched the drawing, external border and 15 sheets in both PDF modes.");
