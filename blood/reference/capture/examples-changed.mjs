// The examples with a dimension changed in their parameters. The Blood ones must follow the same
// change to the same output, which shows that they work positions out and do not copy them.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { drawing } from "../save.mjs";

// Imported with ?wide, a module and the example files it imports have these changes.
const changes = {
  "outdoor-kitchen.ts": [
    ['kind: "grill", width: 36', 'kind: "grill", width: 42'],
    ["wall = { width: 132", "wall = { width: 141"],
  ],
  "site-plan.ts": [
    ["house = { width: 52", "house = { width: 47.5"],
    ["sitePlan()", 'sitePlan("1in-20ft")'],
  ],
};
registerHooks({
  resolve(name, context, next) {
    const found = next(name, context);
    const follow = context.parentURL?.endsWith("?wide") && found.url.includes("/examples/");
    return follow ? { ...found, url: found.url + "?wide" } : found;
  },
  load(url, context, next) {
    if (!url.endsWith("?wide")) return next(url, context);
    const path = fileURLToPath(url.slice(0, -"?wide".length));
    let source = readFileSync(path, "utf8");
    for (const [from, to] of changes[path.split("/").at(-1)] ?? []) {
      if (!source.includes(from)) throw new Error(`${path} has no ${from}`);
      source = source.replace(from, to);
    }
    return { format: "module-typescript", source, shortCircuit: true };
  },
});

const wide = (path) => import(`../../../examples/${path}?wide`).then((m) => m.default);
drawing("examples/outdoor-kitchen-wide", await wide("outdoor-kitchen.ts"));
drawing("examples/site-plan-wide", await wide("site-plan.ts"));
