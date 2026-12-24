// Turn a recording into the data the Blood tests replay.
//
// data/library/FILE/NN.zst holds one test. Its first line is JSON, the place and length of each part
// after that line: test.json is {"test": its name, "steps": [...]}, and each value of some size is
// ID.json, ID.bin or, for a text the engine writes, ID.txt. A long result is kept as ID.txt.sum.
import { createHash } from "node:crypto";
import { archive, sum } from "../save.mjs";
import { byHand, edits } from "./files.mjs";
import { gzipSync, inflateSync } from "node:zlib";

// JSON with -0 as itself. A field that is undefined is left out, as toJSON leaves it, but not one the
// library refuses by its name alone.
function json(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (value.$ === "-0") return "-0";
  if (Array.isArray(value)) return `[${value.map(json).join(",")}]`;
  const fields = Object.entries(value).filter(
    ([k, v]) => v !== undefined && (v?.$ !== "undefined" || k === "__proto__"),
  );
  return `{${fields.map(([k, v]) => `${JSON.stringify(k)}:${json(v)}`).join(",")}}`;
}

// A test compresses its plots with Node's zlib, and Blood with its own, which fits a stream into other
// bytes. So a compressed stream is kept as what it holds, without its length, and the table at the end
// without the places the lengths give or the ID made of all the bytes. library-replay.blood does the same to Blood's plot.
function inflated(pdf) {
  const text = pdf.toString("latin1");
  const out = [];
  let [at, packed] = [0, false];
  for (;;) {
    const open = text.indexOf(">>\nstream\n", at);
    const length = open < 0 ? null : /\/Length (\d+)/.exec(text.slice(at, open));
    if (!length) break;
    const head = text.slice(at, open);
    const close = open + 10 + Number(length[1]);
    if (head.includes("/FlateDecode") && !head.includes("/DecodeParms")) {
      packed = true;
      out.push(Buffer.from(head.replace(/\/Length \d+/, "/Length ") + ">>\nstream\n", "latin1"));
      out.push(inflateSync(pdf.subarray(open + 10, close)));
    } else out.push(pdf.subarray(at, close));
    at = close;
  }
  if (!packed) return pdf;
  const table = text.indexOf("\nxref\n", at);
  out.push(pdf.subarray(at, table));
  out.push(pdf.subarray(text.indexOf("\ntrailer\n", table), text.indexOf(" /ID ", table)));
  return Buffer.concat(out);
}

// `recordings` are texts of one line for each value and test, which can be too long to join.
export function pack(file, recordings) {
  const values = new Map();
  const tests = [];
  let parts;
  for (const recording of recordings) {
    for (const line of recording.split("\n")) {
      if (!line) continue;
      const item = JSON.parse(line);
      if (item.test) tests.push(item);
      else values.set(item.value, item.json);
    }
  }

  const read = (base64, plot) => {
    const data = Buffer.from(base64, "base64");
    return plot ? inflated(data) : data;
  };

  // A result is only compared, so a long one can be kept as its hashes.
  function place(value, result, plot) {
    if (value?.$ !== "value") return value;
    const whole = values.get(value.id);
    const text = result && typeof whole === "string";
    const bytes = whole?.$ === "bytes";
    const data = text ? whole : bytes ? read(whole.base64, plot) : json(whole);
    const id = createHash("sha256").update(data).digest("hex").slice(0, 16);
    const name = `${id}.${text ? "txt" : bytes ? "bin" : "json"}`;
    const long = result && (text || bytes) && data.length > 65536 && gzipSync(data).length > 65536;
    parts.set(long ? name + ".sum" : name, long ? sum(Buffer.from(data)) : data);
    return { $: text ? "text" : bytes ? "data" : "value", id };
  }

  const step = (s) => ({
    ...s,
    args: s.args?.map((a) => place(a, false)),
    ...("result" in s && { result: place(s.result, true, /(to|To)PDF$/.test(s.fn)) }),
    ...(s.error && {
      error: s.error.message,
      refused: s.error.name,
      diagnostics: place(s.error.diagnostics, false),
    }),
    ...(s.body && { body: s.body.map(step) }),
  });

  tests.forEach((t, i) => {
    if (byHand[file]?.some((title) => t.test.startsWith(title))) return;
    parts = new Map();
    const steps = edits.includes(file) ? t.steps.filter((s) => s.fn === "editDrawing") : t.steps;
    if (steps.length === 0) return;
    const text = json({ test: t.test, steps: steps.map(step) });
    archive(`library/${file}/${String(i + 1).padStart(2, "0")}`, [["test.json", text], ...parts]);
  });
}
