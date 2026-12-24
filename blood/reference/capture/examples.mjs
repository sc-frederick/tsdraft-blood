// The example drawings, with every output of each.
import { drawing, save, tsdraft } from "../save.mjs";
import site from "../../../examples/site-plan.ts";
import kitchen from "../../../examples/outdoor-kitchen.ts";
import permit, { intent, xrefs } from "../../../examples/plan-set/set.ts";
import { makeShower } from "../../../examples/shower/shower.ts";

drawing("examples/site-plan", site);
drawing("examples/outdoor-kitchen", kitchen);
drawing("examples/plan-set", permit);
drawing("examples/shower-pvc", makeShower(false));
drawing("examples/shower-bonded", makeShower(true));

/** Save the outputs that show the xref files, and what the design's own check finds. */
export function withFiles(name, value, files, goal) {
  save(`${name}/xrefs-model.svg`, tsdraft.toSVG(value, { xrefs: files }));
  save(`${name}/xrefs-out.pdf`, tsdraft.toPDF(value, { xrefs: files }));
  value.layouts.forEach((layout, i) =>
    save(
      `${name}/xrefs-layout-${i + 1}.svg`,
      tsdraft.toSVG(value, { xrefs: files, layout: layout.name }),
    ),
  );
  save(`${name}/intent.json`, tsdraft.checkIntent(value, goal));
}
withFiles("examples/plan-set", permit, xrefs, intent);
drawing("examples/plan-set-border", Object.values(xrefs)[0]);
