// A package that draws with another engine replaces this module, so that a build reads its drawing
// once for all the engine's work on it.
import type { Drawing } from "tsdraft";
import type { Library } from "./library.ts";

/**
 * Runs a job that uses one drawing many times and doesn't change it. `given` is everything else of
 * the user's that the job reads.
 */
export function inOneRun<T>(
  _library: Library,
  _drawing: Drawing,
  _given: readonly unknown[],
  job: () => T,
): T {
  return job();
}
