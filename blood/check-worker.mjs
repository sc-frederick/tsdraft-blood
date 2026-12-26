// The work the npm command does on files, done three times: with TypeScript, with Blood's native
// library and with its Wasm. Each side runs in its own process, where the command's own modules in
// cli/src get that side's tsdraft, and everything they return has to be the same.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import * as reference from "../src/index.ts";
import { createAdapters } from "./engine.mjs";

const [side, folder] = process.argv.slice(2);
const sides = ["typescript", "native", "wasm"];

// The exports these cases have to reach.
const asked = [
  "tsdraft_check_read",
  "tsdraft_cli_edit_checks",
  "tsdraft_cli_read_set",
  "tsdraft_cli_review",
  "tsdraft_cli_summaries",
  "tsdraft_dwg",
  "tsdraft_dxf_document",
  "tsdraft_edit_audit",
  "tsdraft_handles",
  "tsdraft_import_dxf_with",
  "tsdraft_lint",
  "tsdraft_markup",
  "tsdraft_object_read",
  "tsdraft_output",
  "tsdraft_plot",
  "tsdraft_quick",
  "tsdraft_read_container",
  "tsdraft_rewrite_dwg",
];

// What Blood hands back to TypeScript, by the case and the export asked: malformed statements, and
// pictures that walk further or hold more fields than Blood takes on. Anything else handed back
// would agree with TypeScript without having run in Blood.
const handedBack = [
  "chain.dxf empty chain worker tsdraft_cli_edit_checks",
  "chain.dxf empty chain worker tsdraft_markup",
  "chain.dxf empty chain worker tsdraft_output",
  "fields/sheets.dxf dynamic fields worker tsdraft_output",
  "malformed statement dwg tsdraft_output",
  "malformed statement dxf tsdraft_output",
  "many.dxf past the limit worker tsdraft_output",
  "many.dxf view past the limit worker tsdraft_output",
];

const answered = new Set();
const unanswered = new Set();
let current;

function adapters(call) {
  return createAdapters((name, ...rest) => {
    const answer = call(name, ...rest);

    if (answer === undefined) unanswered.add(current + " " + name);
    else answered.add(name);

    return answer;
  });
}

// The library's code for edit previews and `shows` has no adapter, so a program asks it.
function askProgram(job, ...values) {
  const binary = fileURLToPath(new URL("./dist/library-check", import.meta.url));

  const paths = values.map((value, i) => {
    const path = join(folder, `program-${i}.json`);
    writeFileSync(path, JSON.stringify(value));

    return path;
  });

  const run = spawnSync(binary, [job, ...paths], { encoding: "utf8", maxBuffer: 2 ** 28 });

  if (run.status !== 0) throw new Error(run.stderr.trim().replace("library-check: ", ""));

  return JSON.parse(run.stdout) ?? undefined;
}

const program = {
  editPreview: (read, edit) => askProgram("live-edit-preview", edit, read),
  nearPoint: (read, at, options) => askProgram("shows", { kind: "near", at, ...options }, read),
  sheetShows: (read, layout, options) =>
    askProgram("shows", { kind: "sheet", layout, ...options }, read),
  spaceShows: (read, options) => askProgram("shows", { kind: "space", ...options }, read),
};

async function sideEngine() {
  if (side === "native") {
    const { editPreview: _, ...asked } = program;

    return { ...(await import("./native.mjs")).nativeEngine(adapters), ...asked };
  }

  const wasm = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

  return (await import("./wasm.mjs")).wasmEngine(wasm, adapters);
}

// The command's own steps that Blood has a version of. Each takes the command's as its last
// argument, for what Blood leaves to it.
const steps = {
  "worker/edit-checks.ts": [
    "attributesOnly",
    "changedInPlace",
    "dimensionsByHandle",
    "editDimensionWarnings",
    "editTextWarnings",
    "measuredOf",
    "ofChangedBlocks",
    "placedOnly",
    "scaleOf",
  ],
  "worker/read-set.ts": ["readSet"],
  "worker/diagnostics.ts": ["dimensionWarnings", "textWarnings"],
  "worker/drawing-set.ts": ["drawingSummaries"],
};

// The command's modules import the library by name. Give them this side's, and its steps.
// Each replaced module keeps its file's address, as the command asks where its library is.
async function useEngine() {
  const original = new URL("../src/index.ts", import.meta.url).href;
  const command = new URL("../cli/src/", import.meta.url).href;
  const sources = new Map();
  const everything = (url) => `export * from ${JSON.stringify(url)};`;
  let library = original;

  if (side !== "typescript") {
    const engine = await sideEngine();
    const names = Object.keys(reference).filter((name) => engine[name] !== reference[name]);
    globalThis.workerEngine = engine;
    globalThis.workerStep = (name, own) => {
      const last = engine[name].length - 1;

      return (...args) => engine[name](...Array.from({ length: last }, (_, i) => args[i]), own);
    };

    library += "?" + side;
    sources.set(
      library,
      `${everything(original)}\nexport const { ${names.join(", ")} } = globalThis.workerEngine;`,
    );

    for (const [file, names] of Object.entries(steps)) {
      const url = command + file;
      const given = names.map((name) => `${name} = globalThis.workerStep("${name}", own.${name})`);
      sources.set(
        url + "?" + side,
        `${everything(url)}\nimport * as own from ${JSON.stringify(url)};\nexport const ${given.join(", ")};`,
      );
    }
  }

  registerHooks({
    resolve(name, context, next) {
      if (name === "tsdraft" && context.parentURL?.startsWith(command))
        return { shortCircuit: true, url: library };
      const found = next(name, context);
      const replaced = found.url + "?" + side;

      return sources.has(replaced) && context.parentURL !== replaced
        ? { ...found, url: replaced }
        : found;
    },
    load(url, context, next) {
      const text = sources.get(url);

      return text ? { shortCircuit: true, format: "module", source: text } : next(url, context);
    },
  });

  return import(library);
}

// JSON of any result, with bytes as their digest and this side's own folder left out.
function text(value) {
  const json = JSON.stringify(value, (_, v) => {
    if (v instanceof Uint8Array)
      return { bytes: v.length, sha256: createHash("sha256").update(v).digest("hex") };

    if (v instanceof Set) return [...v];

    return v instanceof Map ? Object.fromEntries(v) : v;
  });

  return json?.replaceAll(folder, "<folder>") ?? '"undefined"';
}

async function child() {
  const library = await useEngine();
  process.env.XDG_CACHE_HOME = join(folder, "cache");
  const results = [];

  const bench = {
    library,
    // The command's worker compares what this gives by identity, so only the cases ask the program.
    editPreview: side === "native" ? program.editPreview : reference.editPreview,
    folder,
    path: (...names) => join(folder, ...names),
    save(name, data) {
      const path = join(folder, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);

      return path;
    },
    // Records what a call gives, or why it refuses.
    async record(label, call) {
      let value;
      let refused = false;
      current = label;

      try {
        value = await call();
      } catch (error) {
        if (error instanceof assert.AssertionError) throw error;
        refused = true;
        value = { refused: error.message };
      }

      assert.ok(!results.some(([name]) => name === label), "Two cases are " + label);
      results.push([label, text(value), refused]);

      return refused ? undefined : value;
    },
  };

  for (const name of ["reads", "edits", "writes", "shows"]) {
    const { cases } = await import(`./worker-${name}.mjs`);
    await cases(bench);
  }

  writeFileSync(
    join(folder, "results.json"),
    JSON.stringify({
      results,
      answered: [...answered],
      unanswered: [...unanswered].sort(),
    }),
  );
}

async function parent() {
  const root = mkdtempSync(join(tmpdir(), "tsdraft-worker-"));

  try {
    const [{ results: expected }, ...others] = await Promise.all(
      sides.map(async (name) => {
        const folder = join(root, name);
        mkdirSync(folder);
        const args = ["--experimental-ffi", "--no-warnings", import.meta.filename, name, folder];
        await promisify(execFile)(process.execPath, args, { maxBuffer: 2 ** 26 });

        return JSON.parse(readFileSync(join(folder, "results.json"), "utf8"));
      }),
    );

    for (const [i, { results, answered, unanswered }] of others.entries()) {
      assert.equal(results.length, expected.length);
      assert.deepEqual(unanswered, handedBack, sides[i + 1] + " handed back other work");
      assert.deepEqual(
        asked.filter((name) => !answered.includes(name)),
        [],
        sides[i + 1] + " never asked these",
      );

      for (const [j, [label, actual]] of results.entries()) {
        const [name, wanted] = expected[j];
        assert.equal(label, name);

        // Blood lists some keys in another order.
        if (actual === wanted || isDeepStrictEqual(JSON.parse(actual), JSON.parse(wanted)))
          continue;
        let at = 0;

        while (actual[at] === wanted[at]) at++;
        const near = (s) => s.slice(Math.max(0, at - 80), at + 160);
        assert.fail(
          `${sides[i + 1]} differs for ${label} at ${at}\nactual ${near(actual)}\nexpected ${near(wanted)}`,
        );
      }
    }

    const refusals = expected.filter(([, , refused]) => refused).length;
    console.log(
      `The command's work on files agrees on native and Wasm: ${expected.length} results, ${refusals} of them refusals`,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (side) await child();
else await parent();
