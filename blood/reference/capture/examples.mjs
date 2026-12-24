// The example drawings, with every output of each.
import { readdirSync, statSync } from "node:fs";
import { drawing } from "../save.mjs";
import site from "../../../examples/site-plan.ts";
import kitchen from "../../../examples/outdoor-kitchen.ts";
import permit from "../../../examples/plan-set/set.ts";
import { makeShower } from "../../../examples/shower/shower.ts";

drawing("examples/site-plan", site);
drawing("examples/outdoor-kitchen", kitchen);
drawing("examples/plan-set", permit);
drawing("examples/shower-pvc", makeShower(false));
drawing("examples/shower-bonded", makeShower(true));
