// A render draws its PNGs in a few processes at once. Check that each picture is the one a single
// process draws, that a process that dies costs no picture but the one it dies on, and that no
// more than one process is left waiting.
import assert from "node:assert/strict";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createSession } from "../cli/src/node-api.ts";
import { drawTogether, rendererCount, toPNG } from "../cli/src/png.ts";
import { createDrawing, toSVG } from "../src/index.ts";

const started = [];

/** What a check below does with a process as it starts. */
let onStart = () => {};

const observe = ({ process: child }) => {
  child.once("spawn", () => {
    if (!child.spawnargs.some((arg) => basename(arg) === "png-child.ts")) return;
    started.push(child);
    onStart(child);
  });
};

const gone = (child) => child.exitCode !== null || child.signalCode !== null;
const live = () => started.filter((child) => !gone(child));

async function until(met) {
  const end = performance.now() + 30_000;

  while (!met()) {
    assert.ok(performance.now() < end, "Still waiting for: " + met);
    await new Promise((done) => setTimeout(done, 5));
  }
}

const d = createDrawing();
const names = ["A", "B", "C", "D", "E", "F", "G", "H"];

for (const [i, name] of names.entries()) {
  d.layout(name, { paper: "ANSI B" }, () => {
    for (let k = 0; k < 400; k++) d.line([1 + k / 40, 1], [1 + k / 40, 2 + ((k * (i + 3)) % 7)]);
    d.text([1, 9.5], `SHEET ${name}`, { height: 0.3 });
  });
}

const drawing = d.build();
const pictures = names.map((layout) => toSVG(drawing, { layout }));
const png = async (svg, signal) => (await toPNG(svg, 900, undefined, false, signal)).png;
const together = (list) => Promise.allSettled(list.map((svg) => png(svg)));
const values = (settled) => settled.map(({ value, reason }) => value ?? reason.message);
const folder = mkdtempSync(join(tmpdir(), "tsdraft-png-processes-"));

subscribe("child_process", observe);

try {
  const alone = [];

  for (const svg of pictures) alone.push(await png(svg));
  assert.equal(started.length, 1, "pictures asked for in turn share a process");

  // Also together, outside a render.
  assert.deepEqual(values(await together(pictures)), alone);
  assert.equal(started.length, 1);
  const release = drawTogether();

  // In a render, in as many processes as the machine has room for.
  const most = rendererCount();
  assert.ok(most <= 3 && most <= Math.max(1, availableParallelism() - 1));
  assert.deepEqual(values(await together(pictures)), alone);
  assert.equal(started.length, most);

  await until(() => live().length <= 1);

  // One dies while others draw. Its picture is drawn again, alone.
  let from = started.length;
  let killed = false;

  onStart = (child) => {
    if (killed) return;
    killed = true;
    child.kill("SIGKILL");
  };

  assert.deepEqual(values(await together(pictures)), alone);
  assert.equal(killed, most > 1);

  // Each process dies, so each picture fails with the message it has always had.
  onStart = (child) => child.kill("SIGKILL");
  live().forEach((child) => child.kill("SIGKILL"));

  await until(() => live().length === 0);

  const failures = values(await together(pictures.slice(0, 3)));

  for (const why of failures)
    assert.equal(
      why,
      "No PNG: the renderer @resvg/resvg-js stopped while it drew this picture (SIGKILL). Use the SVG. Other pictures are not affected",
    );

  // A cancel ends the pictures being drawn and drops the rest. The next is drawn as ever.
  onStart = (child) => child.kill("SIGSTOP");
  from = started.length;
  const stop = new AbortController();
  const cancelled = Promise.allSettled(pictures.map((svg) => png(svg, stop.signal)));

  await until(() => started.length >= from + rendererCount());
  onStart = () => {};

  stop.abort();
  assert.ok((await cancelled).every(({ status }) => status === "rejected"));
  assert.deepEqual(await png(pictures[0]), alone[0]);
  assert.equal(live().length, 1);

  release();
  assert.equal(rendererCount(), 1);

  // A whole render writes the same files, and one that can't write ends without its pictures.
  const library = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);
  writeFileSync(join(folder, "package.json"), '{ "type": "module" }\n');
  writeFileSync(
    join(folder, "plan.ts"),
    `import { fromJSON } from ${library};
import { readFileSync } from "node:fs";
export default fromJSON(readFileSync(new URL("./plan.json", import.meta.url), "utf8"));
`,
  );
  writeFileSync(join(folder, "plan.json"), JSON.stringify(drawing));
  const session = createSession(folder);

  try {
    const { kind, state } = await session.render("plan.ts", { width: 900 });
    assert.equal(kind, "ok", JSON.stringify(state));

    for (const [i, { png: path }] of state.outputs.layouts.entries())
      assert.deepEqual(readFileSync(path), alone[i], names[i]);

    const some = await session.render("plan.ts", { width: 900, pngs: 3, out: "some" });
    const made = some.state.outputs.layouts.map(({ png: path }) => path !== null);
    assert.deepEqual(made, [true, true, true, false, false, false, false, false]);

    const blocked = join(folder, "blocked");
    mkdirSync(join(blocked, "plan.layout-B.png"), { recursive: true });
    const refused = await session.render("plan.ts", { width: 900, out: "blocked" });
    assert.equal(refused.kind, "output-failed");
    assert.ok(existsSync(join(blocked, "plan.layout-A.png")));
    assert.ok(!existsSync(join(blocked, "plan.layout-C.svg")));
  } finally {
    await session.close();
  }

  await until(() => live().length <= 1);
  console.log("Matched", pictures.length, "PNGs from one process and from", most);
} finally {
  unsubscribe("child_process", observe);

  for (const child of live()) child.kill("SIGKILL");
  rmSync(folder, { recursive: true, force: true });
}
