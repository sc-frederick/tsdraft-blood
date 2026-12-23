// Mutate the shortest valid example of each field. This includes deleting
// required fields, changing primitive types, introducing an unexpected key
// and putting a bad element in an otherwise plausible list.
import assert from "node:assert/strict";
import { isBoolean, isNumber, isObjectOrArray, isString } from "../src/guards.ts";
import { lint } from "../src/index.ts";
import { cadFixtures } from "./check-cad-dxf.mjs";
import { lintCases } from "./check-lint.mjs";
import { requestBytes } from "./response.mjs";

const lists = new Set([
  "entities",
  "layers",
  "layouts",
  "xrefs",
  "dimensionStyles",
  "textStyles",
  "leaderStyles",
  "linetypes",
  "tableStyles",
  "viewports",
  "blocks",
  "patterns",
  "links",
]);

function representation(value) {
  if (isString(value)) return "string";

  if (isBoolean(value)) return "boolean";

  if (isNumber(value)) return "number";

  return value === undefined ? "missing" : "object";
}

function samples(corpus) {
  const records = new Map();

  function visit(text, value, path, scope) {
    if (!isObjectOrArray(value)) return;

    if (Array.isArray(value)) {
      for (const [i, v] of value.entries()) visit(text, v, [...path, i], scope);

      return;
    }

    if (scope === "entities" && !value.kind) return;

    if (corpus) {
      if (path.length >= 24) return;
    } else if (path.length > 6 && scope !== "attributes" && !lists.has(scope)) return;

    const name = isString(value.kind) ? value.kind : scope;

    for (const key of [...Object.keys(value), "unknownn"]) {
      const field = (name || "root") + "." + key;
      const id = corpus ? field + ":" + representation(value[key]) : field;

      if (!records.has(id)) records.set(id, { text, path, key });

      if (key !== "unknownn") visit(text, value[key], [...path, key], key);
    }
  }

  const seeds = cadFixtures.map(([, text]) => text);

  for (const drawing of lintCases()) seeds.push(JSON.stringify(drawing));

  const limit = corpus ? 48000 : 16000;

  if (corpus) {
    for (const seed of corpus) {
      if (seed.length <= limit) seeds.push(seed);
    }
  }

  for (const text of seeds.sort((a, b) => a.length - b.length)) {
    if (text.length > limit) break;
    const drawing = JSON.parse(text);

    if (!lint(drawing).some((d) => d.severity === "error")) visit(text, drawing, [], "");
  }

  return records;
}

// The corpus sweep keeps examples of each representation of a field and
// crosses the limits for written coordinates, sizes, angles and strings.
const basic = [undefined, null, false, 23, "", [], {}, [1, "a"], "a"];

const extended = [
  undefined,
  null,
  false,
  true,
  0,
  -1,
  1e-14,
  1e99,
  1e103,
  0.5,
  "",
  [],
  {},
  [1, "a"],
  "a",
  "a\\b",
  "\u0000",
  "ByLayer",
  [[1, 1]],
  { kind: "line" },
];

export function* lintFieldCases(corpus) {
  const fields = samples(corpus);
  assert.ok(fields.size >= 380, "Expected representative drawing and style records");

  for (const [id, { text, path, key }] of fields) {
    const drawing = JSON.parse(text);
    const object = path.reduce((owner, part) => owner[part], drawing);

    for (const value of corpus ? extended : basic) {
      if (value === undefined) delete object[key];
      else object[key] = value;

      yield [id + " = " + JSON.stringify(value), JSON.stringify(drawing)];
    }
  }
}

export function checkLintFields(call) {
  let count = 0;
  const decode = new TextDecoder("utf-8", { fatal: true });

  for (const [label, input] of lintFieldCases()) {
    const expected = lint(JSON.parse(input));

    const result = requestBytes(
      call,
      "tsdraft_lint_input",
      Buffer.from(input),
      4096,
      32 * 1024 * 1024,
    );

    assert.ok(result, "Declined " + label);
    assert.deepStrictEqual(JSON.parse(decode.decode(result)), expected, label);
    count++;
  }

  console.log(
    "Matched lint on " + count + " variations across " + count / basic.length + " fields.",
  );
}
