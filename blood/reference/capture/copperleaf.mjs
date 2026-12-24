// The Copperleaf set, with every output. Its own build titles the PDF, so save that too.
import { drawing, save, tsdraft } from "../save.mjs";
import set from "../../../examples/copperleaf/Civil.mts";

drawing("examples/copperleaf", set);
save(
  "examples/copperleaf-titled/out.pdf",
  tsdraft.toPDF(set, {
    title:
      "Copperleaf Bungalow | Issue 13 | Coordinated dwelling study | Sample lot, Port Charlotte, FL",
  }),
);
