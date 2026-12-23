// Read only the type declarations of the reference guard, as data.
// New schema combinators must be accounted for before regenerating.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { API } from "typescript/unstable/sync";
import { SyntaxKind as K } from "typescript/unstable/ast";
import { isBoolean, isString } from "../src/guards.ts";
import { FIELD_PARTS } from "../src/read/fields.ts";
import { READ_FORMAT } from "../src/read/model.ts";

export function readSchema() {
  const api = new API();
  const file = (path) => resolve(import.meta.dirname, "..", path);

  try {
    const config = file("tsconfig.json");
    const snapshot = api.updateSnapshot({ openProjects: [config] });
    const source = snapshot.getProject(config).program.getSourceFile(file("src/read/check.ts"));
    const declarations = source.statements.flatMap((s) => s.declarationList?.declarations ?? []);
    const definitions = new Map(declarations.map((d) => [d.name.text, d.initializer]));
    const values = new Map([["FIELD_PARTS", FIELD_PARTS]]);

    function read(node, kind) {
      switch (node.kind) {
        case K.Identifier:
          if (node.text === "kind" && kind !== undefined) return kind;

          if (!values.has(node.text)) {
            assert.ok(definitions.has(node.text), node.text);
            values.set(node.text, read(definitions.get(node.text)));
          }

          return values.get(node.text);
        case K.StringLiteral:
          return node.text;
        case K.NumericLiteral:
          return Number(node.text);
        case K.TrueKeyword:
          return true;
        case K.FalseKeyword:
          return false;
        case K.ArrayLiteralExpression:
          return node.elements.map((item) => read(item, kind));
        case K.ParenthesizedExpression:
        case K.AsExpression:
          return read(node.expression, kind);
        case K.ObjectLiteralExpression: {
          const object = Object.create(null);

          for (const item of node.properties) {
            if (item.kind === K.SpreadAssignment)
              Object.assign(object, read(item.expression, kind));
            else {
              assert.equal(item.kind, K.PropertyAssignment);
              object[item.name.text] = read(item.initializer, kind);
            }
          }

          return object;
        }

        case K.CallExpression: {
          assert.equal(node.expression.text, "MODELER");
          const fn = definitions.get("MODELER");
          assert.equal(fn.kind, K.ArrowFunction);
          assert.equal(fn.parameters[0].name.text, "kind");

          return read(fn.body, read(node.arguments[0]));
        }

        default:
          assert.fail("Unsupported read schema expression " + node.kind);
      }
    }

    return {
      root: read(definitions.get("DRAWING_READ")),
      entities: read(definitions.get("ENTITY")),
      limit: read(definitions.get("MAX_PROBLEMS")),
    };
  } finally {
    api.close();
  }
}

function generate({ root, entities, limit }) {
  const rules = [];
  const fields = [];
  const variants = [];
  const options = [];
  const ids = new Map();

  function rule(type) {
    const key = JSON.stringify(type);

    if (ids.has(key)) return ids.get(key);
    const index = rules.length;
    ids.set(key, index);
    rules.push(undefined);
    let tag;
    let data = {};

    if (isString(type)) {
      assert.ok(
        [
          "string",
          "number",
          "boolean",
          "point",
          "point3",
          "corners",
          "count",
          "alpha",
          "entity",
        ].includes(type),
        type,
      );
      tag = type[0].toUpperCase() + type.slice(1);
    } else {
      const keys = (...allowed) =>
        assert.ok(
          Object.keys(type).every((k) => allowed.includes(k)),
          key,
        );

      if ("fields" in type) {
        keys("fields");
        tag = "Record";

        const rows = Object.entries(type.fields).map(([name, value]) => {
          const optional = name.endsWith("?");
          const field = optional ? name.slice(0, -1) : name;

          return (
            "GuardField { name: " +
            JSON.stringify(field) +
            ", rule: " +
            rule(value) +
            ", optional: " +
            optional +
            " }"
          );
        });

        data = { first: fields.length, count: rows.length };
        fields.push(...rows);
      } else if ("list" in type) {
        keys("list", "most", "asLongAs");
        tag = "List";
        data = { child: rule(type.list), most: type.most, text: type.asLongAs };
      } else if ("map" in type) {
        keys("map");
        tag = "Map";
        data = { child: rule(type.map) };
      } else if ("literal" in type) {
        keys("literal", "or");
        tag = "Literal";
        data = { child: rule(type.or), text: type.literal };
      } else if ("orNull" in type) {
        keys("orNull");
        tag = "Nullable";
        data = { child: rule(type.orNull) };
      } else if ("either" in type) {
        keys("either", "named");
        tag = "Either";
        const choices = type.either.map((fields) => rule({ fields }));
        data = { first: variants.length, count: choices.length, text: type.named };
        variants.push(...choices);
      } else {
        keys("oneOf");
        tag = "OneOf";

        const choices = type.oneOf.map((v) => {
          assert.ok(isString(v) || isBoolean(v));

          return JSON.stringify(v);
        });

        data = { first: options.length, count: choices.length, text: choices.join(" or ") };
        options.push(...choices.map((choice) => JSON.stringify(choice)));
      }
    }

    const parts = Object.entries(data)
      .filter(([, v]) => v !== undefined)
      .map(([name, v]) => ", " + name + ": " + JSON.stringify(v));

    rules[index] = "GuardRule { tag: ." + tag + parts.join("") + " }";

    return index;
  }

  const top = rule({ fields: root });

  const cases = Object.entries(entities).map(
    ([kind, fields]) => "        " + JSON.stringify(kind) + " => .Some(" + rule({ fields }) + "),",
  );

  const table = (name, element, rows) =>
    "priv const GUARD_" +
    name +
    ": [" +
    element +
    "; " +
    rows.length +
    "] = [\n    " +
    rows.join(",\n    ") +
    ",\n]\n";

  return [
    "// Generated by node blood/generate-read-guard.mjs from src/read/check.ts.\nnamespace tsdraft\n",
    "priv const GUARD_FORMAT: u64 = " +
      READ_FORMAT +
      "\npriv const GUARD_LIMIT: u64 = " +
      limit +
      "\npriv const GUARD_ROOT: u64 = " +
      top +
      "\n",
    "priv fn guard_kind(kind: str) -> Option<u64> {\n    match kind {\n" +
      cases.join("\n") +
      "\n        _ => .None,\n    }\n}\n",
    table("RULES", "GuardRule", rules),
    table("FIELDS", "GuardField", fields),
    table("OPTIONS", "str", options),
    table("VARIANTS", "u64", variants),
  ].join("\n");
}

if (import.meta.main) {
  const source = generate(readSchema());
  const output = new URL("./guard-read-schema.blood", import.meta.url);

  if (process.argv.includes("--check")) {
    assert.ok(readFileSync(output, "utf8") === source, "Run node blood/generate-read-guard.mjs");
  } else {
    writeFileSync(output, source);
  }
}
