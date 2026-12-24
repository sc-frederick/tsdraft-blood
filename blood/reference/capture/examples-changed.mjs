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
  // The plan set, from its house: a longer, narrower lanai, a window and an inside wall moved,
  // and a flatter roof.
  "house.ts": [
    ["LANAI: Rect = [384, 528, 616, 672]", "LANAI: Rect = [384, 528, 604, 684]"],
    ['win("A", [444, 0, 480, 8])', 'win("A", [440, 0, 476, 8])'],
    ["[384, 168, 618, 172.5]", "[384, 180, 618, 184.5]"],
    ["rect: [384, 6, 618, 168]", "rect: [384, 6, 618, 180]"],
    ["rect: [384, 172.5, 618, 264]", "rect: [384, 184.5, 618, 264]"],
    ["pitch: 6,", "pitch: 5,"],
  ],
  // These sheets have some of the house's numbers typed in. The Blood sheets read the house.
  "elevations.ts": [["6:12", "5:12"]],
  "roof.ts": [["6:12", "5:12"]],
  "structure-framing.ts": [["6:12", "5:12"]],
  "structure.ts": [
    ["[0, 384, 616, 624], 528", "[0, 384, 604, 624], 528"],
    ["[0, 192, 528, 672], 624", "[0, 192, 528, 684], 624"],
    ["[0, 672], 624", "[0, 684], 624"],
  ],
  "plans.ts": [
    ["672 : 528", "684 : 528"],
    ["740 : 600", "752 : 600"],
    ["760 : 620", "772 : 620"],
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
      source = source.replaceAll(from, to);
    }
    return { format: "module-typescript", source, shortCircuit: true };
  },
});

const wide = (path) => import(`../../../examples/${path}?wide`).then((m) => m.default);
drawing("examples/outdoor-kitchen-wide", await wide("outdoor-kitchen.ts"));
drawing("examples/site-plan-wide", await wide("site-plan.ts"));
drawing("examples/plan-set-changed", await wide("plan-set/set.ts"));
