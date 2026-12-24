// Lets Blood keep what it found about the last large drawing. Every job still sends the drawing as it
// is now, and Blood uses the findings only for exactly the same bytes, so a change can't be missed.
import { origins } from "./dwg-snapshot.mjs";

// The numbers of the jobs in held.blood.
const jobs = new Map([
  ["tsdraft_output", 2],
  ["tsdraft_dwg", 3],
  ["tsdraft_lint_input", 4],
]);

const nothing = new Uint8Array(0);

/** The engine's calls, with one held drawing behind them. It is freed with the drawing. */
export function holding(call) {
  if (!globalThis.FinalizationRegistry) return call;
  const known = new WeakMap();
  // The place in Blood, and a weak reference to the drawing that last used it.
  let handle;
  let last;

  const unused = new FinalizationRegistry((drawing) => {
    if (drawing !== last || !handle) return;
    ask(1, nothing, 8);
    handle = undefined;
  });

  function ask(job, input, capacity) {
    const request = new Uint8Array(12 + input.length);

    if (handle) request.set(handle);
    request[8] = job;
    request.set(input, 12);

    return call("tsdraft_held", request, capacity, true);
  }

  return (symbol, input, capacity, optional) => {
    const drawing = jobs.has(symbol) ? origins.get(input) : undefined;

    if (!drawing) return call(symbol, input, capacity, optional);
    last = known.get(drawing);

    if (!last) {
      last = new WeakRef(drawing);
      known.set(drawing, last);
      unused.register(drawing, last);
    }

    handle ??= ask(0, nothing, 8);

    if (!handle) return call(symbol, input, capacity, optional);

    return ask(jobs.get(symbol), input, capacity);
  };
}
