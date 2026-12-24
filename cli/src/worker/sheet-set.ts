// A package that draws with another engine replaces this module, so that the layouts of a read are
// drawn at once.
import type { DrawingRead } from "tsdraft";
import type { CoreLibrary } from "./library.ts";
import type { ReadContext } from "./reads.ts";

/** Gives the function that draws one layout of a read, by its name, which throws as `readPicture` does. */
export function layoutPictures(
  library: CoreLibrary,
  read: DrawingRead,
  options: ReadContext["options"],
): (layout: string) => string {
  return (layout) => library.readPicture(read, { ...options, layout }).svg;
}
