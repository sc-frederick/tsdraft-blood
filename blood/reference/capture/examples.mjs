// The example drawings, with every output of each.
import { readdirSync, statSync } from "node:fs";
import { drawing } from "../save.mjs";
import site from "../../../examples/site-plan.ts";
import kitchen from "../../../examples/outdoor-kitchen.ts";
import permit from "../../../examples/plan-set/set.ts";

drawing("examples/site-plan", site);
drawing("examples/outdoor-kitchen", kitchen);
drawing("examples/plan-set", permit);
