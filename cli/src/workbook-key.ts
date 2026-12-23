import type { WorkbookFrame } from "tsdraft";
import { realPath } from "./xref-file.ts";

export function workbookKey(frame: WorkbookFrame): string {
  return realPath(frame.file) + "\0" + frame.handle.toUpperCase().replace(/^0+(?=.)/, "");
}
