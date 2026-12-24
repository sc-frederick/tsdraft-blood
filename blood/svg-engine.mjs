// The library's `toSVG` runs in TypeScript, but `tsdraft render` draws with
// Blood's SVG code. Tests use this engine so they still reach that code.
import { createAdapters, createEngine } from "./engine.mjs";

export function svgEngine(call) {
  const engine = createEngine(call);
  engine.toSVG = createAdapters(call).toSVG;

  return engine;
}
