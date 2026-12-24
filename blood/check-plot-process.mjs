// A render plots every sheet in one process. Check that a plot is the same there as in a process of
// its own, that one it dies on costs that plot alone, and that no process is left behind.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import { createSession } from "../cli/src/node-api.ts";
import { holdPlotter, plot, startPlotter } from "../cli/src/pdf.ts";
import { findReaders } from "../cli/src/readers.ts";
import { openSession } from "../cli/src/session.ts";
import { writeEdits } from "../cli/src/write.ts";
import { createDrawing, toDXF, toSVG } from "../src/index.ts";

const started = [];

// What a check below does to each process as it starts. A stopped one never answers.
let plotterStarts;
let rendererStarts;

const observe = ({ process: child }) => {
  child.once("spawn", () => {
    const runs = (name) => child.spawnargs.some((arg) => basename(arg) === name);

    if (runs("png-child.ts") && rendererStarts) child.kill(rendererStarts);

    if (!runs("pdf-child.ts")) return;
    started.push(child);

    if (plotterStarts) child.kill(plotterStarts);
  });
};

const gone = (child) => child.exitCode !== null || child.signalCode !== null;

/** Fails where a job waits for a plot that nobody reads, which a stopped process never makes. */
async function prompt(job) {
  let timer;

  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("The job waited for a plot nobody reads")), 60_000);
  });

  try {
    return await Promise.race([job, late]);
  } finally {
    clearTimeout(timer);
  }
}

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

  // A cancel as a used process is found dead: no process is started to try again.
  release = holdPlotter();
  await plot(jobs[0]);
  from = started.length;
  const dying = started.at(-1);
  dying.kill("SIGSTOP");
  const late = new AbortController();
  const dropped = plot(jobs[1], undefined, late.signal);
  await turn();
  // The plot listens by now, so it hears of the exit first.
  dying.once("exit", () => late.abort());
  dying.kill("SIGKILL");
  await assert.rejects(dropped, { name: "AbortError" });
  assert.equal(started.length, from);
  await release();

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
    // Its folder can't be made, while the first sheet is plotted. The error doesn't wait for that.
    plotterStarts = "SIGSTOP";
    from = started.length;
    const refusal = await prompt(session.render("plan.ts", { pdf: true, pngs: 0, out: "plan.ts" }));
    assert.equal(refusal.kind, "output-failed");
    assert.equal(started.length, from + 1);
    assert.ok(started.every(gone));
  } finally {
    plotterStarts = undefined;
    await session.close();
  }

  // The command, which gives no interrupt, still finishes and writes the plot it waits for.
  writeFileSync(
    file,
    `import { createDrawing } from ${library};
const d = createDrawing();
for (const name of ["A", "B"]) d.layout(name, { paper: "ANSI A" }, () => d.text([1, 4], name));
export default d.build();
`,
  );
  const command = openSession(folder, {});

  try {
    plotterStarts = "SIGSTOP";
    const stop = new AbortController();
    const out = join(folder, "cancelled");
    const last = join(out, "plan.layout-B.svg");
    const ending = command.render("plan.ts", { pdf: true, pngs: 0, out, signal: stop.signal });

    while (!existsSync(last)) await new Promise((done) => setTimeout(done, 5));
    await turn();
    stop.abort();
    started.at(-1).kill("SIGCONT");
    const { layouts, pdf } = (await ending).state.outputs;
    assert.ok(existsSync(layouts[0].pdf));
    assert.equal(layouts[1].pdfError, "The render was cancelled, so it is not plotted");
    assert.equal(pdf, null);
    assert.ok(started.every(gone));
  } finally {
    plotterStarts = undefined;
    await command.close();
  }

  // The renderer fails every sheet of an edit. Their plots are dropped with them.
  writeFileSync(join(folder, "plan.dxf"), toDXF(drawing));
  const edit = join(folder, "move.edit.ts");
  writeFileSync(
    edit,
    `import { editDrawing } from ${library};
const from = ${JSON.stringify({ name: "R1", file: "plan.dxf", sha256: createHash("sha256").update(toDXF(drawing)).digest("hex") })};
export default editDrawing(from, (e, read) => {
  for (const { name, entities } of read.layouts) e.layout(name, () => e.move([entities[0].handle], { by: [0.5, 0] }));
});
`,
  );

  try {
    plotterStarts = "SIGSTOP";
    rendererStarts = "SIGKILL";
    from = started.length;

    const options = {
      readers: findReaders({ cwd: folder, inputs: [edit] }),
      cwd: folder,
      out: join(folder, "written"),
    };

    const { files } = await prompt(writeEdits([edit], options));
    const { problems } = files[0].checks.find(({ check }) => check === "sheets");
    assert.equal(problems.length, 3);
    assert.ok(problems.every((text) => text.includes("No PNG: ")));
    assert.ok(started.length > from);
    assert.ok(started.every(gone));
  } finally {
    plotterStarts = undefined;
    rendererStarts = undefined;
  }

  console.log("Matched", jobs.length, "plots in one process and in one each, and 8 ways to end it");
} finally {
  unsubscribe("child_process", observe);

  for (const child of started) if (!gone(child)) child.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true });
}
