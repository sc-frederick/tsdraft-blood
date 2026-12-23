// Built-in files and custom readers share the same worker protocol.
// Load tsdraft only when no third-party reader was selected.
import { readDWG, readDXF, type ReadDrawingFile } from "tsdraft";

export const readDrawingFile: ReadDrawingFile = (chunks, name, options) =>
  /\.dwg$/i.test(name) ? readDWG(chunks, options) : readDXF(chunks, options);
