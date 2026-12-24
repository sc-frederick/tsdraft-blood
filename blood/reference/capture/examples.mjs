// The example drawings, with every output of each.
import { drawing, save, tsdraft } from "../save.mjs";
import site, { intent as siteIntent } from "../../../examples/site-plan.ts";
import kitchen from "../../../examples/outdoor-kitchen.ts";
import permit, { intent, xrefs } from "../../../examples/plan-set/set.ts";
import { makeShower } from "../../../examples/shower/shower.ts";

drawing("examples/site-plan", site);
drawing("examples/outdoor-kitchen", kitchen);
drawing("examples/plan-set", permit);
drawing("examples/shower-pvc", makeShower(false));
drawing("examples/shower-bonded", makeShower(true));

// The set again, with the border its xrefs name drawn on each sheet.
const set = "examples/plan-set-bordered";
save(`${set}/drawing.json`, tsdraft.toJSON(permit), { keep: true });
save(`${set}/model.svg`, tsdraft.toSVG(permit, { xrefs }));
save(`${set}/out.pdf`, tsdraft.toPDF(permit, { xrefs }));
permit.layouts.forEach((layout, i) =>
  save(`${set}/layout-${i + 1}.svg`, tsdraft.toSVG(permit, { xrefs, layout: layout.name })),
);
drawing("examples/plan-set-border", Object.values(xrefs)[0]);

// What each design's own check finds.
save("examples/intent/plan-set.json", tsdraft.checkIntent(permit, intent));
save("examples/intent/site-plan.json", tsdraft.checkIntent(site, siteIntent));
