// Mutate the shortest valid example of each field. This includes deleting
// required fields, changing primitive types, introducing an unexpected key
// and putting a bad element in an otherwise plausible list.
import assert from "node:assert/strict";
import { isObjectOrArray, isString } from "../src/guards.ts";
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

function samples() {
  const records = new Map();

  function visit(text, value, path, scope) {
    if (!isObjectOrArray(value)) return;

    if (Array.isArray(value)) {
      for (const [i, v] of value.entries()) visit(text, v, [...path, i], scope);

      return;
    }

    if (scope === "entities" && !value.kind) return;

    if (path.length > 6 && scope !== "attributes" && !lists.has(scope)) return;
    const name = isString(value.kind) ? value.kind : scope;

    for (const key of [...Object.keys(value), "unknownn"]) {
      const id = (name || "root") + "." + key;

      if (!records.has(id)) records.set(id, { text, path, key });

      if (key !== "unknownn") visit(text, value[key], [...path, key], key);
    }
  }

  const seeds = cadFixtures.map(([, text]) => text);

  for (const drawing of lintCases()) seeds.push(JSON.stringify(drawing));

  for (const text of seeds.sort((a, b) => a.length - b.length)) {
    if (text.length > 16000) break;
    const drawing = JSON.parse(text);

    if (!lint(drawing).some((d) => d.severity === "error")) visit(text, drawing, [], "");
  }

  return records;
}

export function checkLintFields(call) {
  let count = 0;
  const decode = new TextDecoder("utf-8", { fatal: true });
  const fields = samples();
  assert.ok(fields.size >= 380, "Expected representative drawing and style records");

  for (const [id, { text, path, key }] of fields) {
    const drawing = JSON.parse(text);
    const object = path.reduce((owner, part) => owner[part], drawing);

    for (const value of [undefined, null, false, 23, "", [], {}, [1, "a"], "a"]) {
      if (value === undefined) delete object[key];
      else object[key] = value;
      const input = JSON.stringify(drawing);
      const expected = lint(JSON.parse(input));
      const label = id + " = " + JSON.stringify(value);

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
  }

  console.log("Matched lint on " + count + " variations across " + fields.size + " fields.");
}
