// A render plots every sheet in one process. Check that a plot is the same there as in a process of
// its own, that one it dies on costs that plot alone, and that no process is left behind.
import assert from "node:assert/strict";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createSession } from "../cli/src/node-api.ts";
import { holdPlotter, plot, startPlotter } from "../cli/src/pdf.ts";
import { createDrawing, toSVG } from "../src/index.ts";

const started = [];

const observe = ({ process: child }) => {
  child.once("spawn", () => {
    if (child.spawnargs.some((arg) => basename(arg) === "pdf-child.ts")) started.push(child);
  });
};

const gone = (child) => child.exitCode !== null || child.signalCode !== null;

const d = createDrawing();

for (const [i, name] of ["A", "B", "C"].entries()) {
  d.layout(name, { paper: "ANSI A" }, () => {
    d.rect([1, 1], 3 + i, 2);
    d.text([1, 4], `SHEET ${name} 漢`, { height: 0.2 });
  });
}

const drawing = d.build();
const pictures = drawing.layouts.map(({ name }) => toSVG(drawing, { layout: name }));
const bad = '<svg viewBox="0 0 1 1"><path d="M"/></svg>';
const folder = mkdtempSync(join(tmpdir(), "tsdraft-plot-process-"));

subscribe("child_process", observe);

try {
  const jobs = [...pictures.map((svg) => [svg]), pictures];
  const alone = [];

  for (const job of jobs) alone.push(await plot(job));
  assert.equal(started.length, jobs.length, "a plot outside a job has a process of its own");
  assert.ok(started.every(gone), "and ends it");
  assert.ok(alone.every(({ pdf }) => pdf));
  assert.equal(alone[0].missing[0], "漢");

  // The same bytes from one process, also after a picture it refuses.
  let from = started.length;
  let release = holdPlotter();
  startPlotter();
  const refused = await plot([bad]);
  assert.match(refused.error, /^The sheets could not be plotted: /);

  for (const [i, job] of jobs.entries()) assert.deepEqual(await plot(job), alone[i]);
  assert.equal(started.length, from + 1);
  assert.ok(!gone(started.at(-1)));

  // It dies on a plot after others. That plot is made in a new process.
  started.at(-1).kill("SIGSTOP");
  const interrupted = plot(jobs[1]);
  const next = plot(jobs[2]);
  await new Promise((done) => setTimeout(done, 50));
  started.at(-1).kill("SIGKILL");
  assert.deepEqual(await interrupted, alone[1]);
  assert.deepEqual(await next, alone[2]);
  assert.equal(started.length, from + 2);

  // It dies while it waits.
  const waiting = started.at(-1);
  waiting.kill("SIGKILL");
  assert.deepEqual(await plot(jobs[0]), alone[0]);
  assert.equal(started.length, from + 3);

  // The job's end waits for a plot nobody waits for, and another job keeps the process.
  const other = holdPlotter();
  const unread = plot(jobs[3]);
  await release();
  assert.ok(!gone(started.at(-1)));
  assert.deepEqual(await unread, alone[3]);
  await other();
  assert.ok(started.every(gone));

  // A new process that dies on its first plot fails that plot, as it always has.
  from = started.length;
  release = holdPlotter();
  startPlotter();
  await new Promise((done) => setTimeout(done, 20));
  started.at(-1).kill("SIGSTOP");
  const lost = plot(jobs[0]);
  await new Promise((done) => setTimeout(done, 50));
  started.at(-1).kill("SIGKILL");
  assert.deepEqual(await lost, {
    pdf: null,
    missing: null,
    error: "The sheets could not be plotted: its process ended with SIGKILL",
  });
  assert.deepEqual(await plot(jobs[1]), alone[1]);
  assert.equal(started.length, from + 2);
  await release();
  assert.ok(started.every(gone));

  // A whole render, with the set and each sheet from one process, and one plot for a set of one.
  const library = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);
  const file = join(folder, "plan.ts");
  writeFileSync(join(folder, "package.json"), '{ "type": "module" }\n');
  const session = createSession(folder);

  try {
    for (const names of [["A", "B", "C"], ["A"], []]) {
      writeFileSync(
        file,
        `import { createDrawing } from ${library};
const d = createDrawing();
d.line([0, 0], [1, 1]);
for (const name of ${JSON.stringify(names)}) d.layout(name, { paper: "ANSI A" }, () => d.text([1, 4], name, { height: 1 }));
export default d.build();
`,
      );
      from = started.length;
      const { kind, state } = await session.render("plan.ts", { pdf: true, pngs: 0 });
      assert.equal(kind, names.length ? "ok" : "pdf-failed", JSON.stringify(state.outputs));
      assert.equal(started.length, from + 1);
      assert.ok(started.every(gone));
      const { layouts, pdf } = state.outputs;
      const sheets = layouts.map((made) => readFileSync(made.svg, "utf8"));

      for (const [i, made] of layouts.entries())
        assert.deepEqual(new Uint8Array(readFileSync(made.pdf)), (await plot([sheets[i]])).pdf);

      if (pdf) assert.deepEqual(new Uint8Array(readFileSync(pdf)), (await plot(sheets)).pdf);
    }

    // Cancelled as the first plot begins: nothing is written after it, and the process is gone.
    from = started.length;
    const stop = new AbortController();
    const cancelled = session.render("plan.ts", { pdf: true, pngs: 0, signal: stop.signal });

    while (started.length === from) await new Promise((done) => setTimeout(done, 5));
    stop.abort();
    assert.equal((await cancelled).kind, "aborted");
    assert.ok(started.every(gone));
  } finally {
    await session.close();
  }

  console.log("Matched", jobs.length, "plots in one process and in one each, and 4 ways to end it");
} finally {
  unsubscribe("child_process", observe);

  for (const child of started) if (!gone(child)) child.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true });
}
