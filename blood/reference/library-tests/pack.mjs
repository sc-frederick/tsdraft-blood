// Turn a recording into the data the Blood tests replay.
//
// data/library/FILE/NN.json holds one test: {"test": its name, "steps": [...]}. A value of some size is
// in data/library/values/ID.json, or ID.txt for a text the engine writes.
import { createHash } from "node:crypto";
import { input, save } from "../save.mjs";
import { byHand } from "./files.mjs";

const kept = new Set();

// JSON with -0 as itself. A field that is undefined is left out, as toJSON leaves it.
function json(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (value.$ === "-0") return "-0";
  if (Array.isArray(value)) return `[${value.map(json).join(",")}]`;
  const fields = Object.entries(value).filter(([, v]) => v !== undefined && v?.$ !== "undefined");
  return `{${fields.map(([k, v]) => `${JSON.stringify(k)}:${json(v)}`).join(",")}}`;
}

export function pack(file, recording) {
  const values = new Map();
  const tests = [];
  for (const line of recording.split("\n")) {
    if (!line) continue;
    const item = JSON.parse(line);
    if (item.test) tests.push(item);
    else values.set(item.value, item.json);
  }

  // A result is only compared, so a long one can be kept as its hashes.
  function place(value, result) {
    if (value?.$ !== "value") return value;
    const whole = values.get(value.id);
    const text = result && typeof whole === "string";
    const bytes = whole?.$ === "bytes";
    const data = text ? whole : bytes ? Buffer.from(whole.base64, "base64") : json(whole);
    const id = createHash("sha256").update(data).digest("hex").slice(0, 16);
    const name = `library/values/${id}.${text ? "txt" : bytes ? "bin" : "json"}`;
    if (!kept.has(name)) {
      kept.add(name);
      if (result && (text || bytes)) save(name, data);
      else input(name, data);
    }
    return { $: text ? "text" : bytes ? "data" : "value", id };
  }

  const step = (s) => ({
    ...s,
    args: s.args?.map((a) => place(a, false)),
    ...("result" in s && { result: place(s.result, true) }),
    ...(s.error && {
      error: s.error.message,
      refused: s.error.name,
      diagnostics: place(s.error.diagnostics, false),
    }),
    ...(s.body && { body: s.body.map(step) }),
  });

  tests.forEach((t, i) => {
    if (byHand[file]?.some((title) => t.test.startsWith(title))) return;
    const name = `library/${file}/${String(i + 1).padStart(2, "0")}.json`;
    input(name, json({ test: t.test, steps: t.steps.map(step) }));
  });
}
