// Run after pnpm build and blood/build.sh. Only the temporary package gets
// the Node entry. Its browser default and all existing types stay as built.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { addonName, buildAddon, platform, platforms } from "./build-addon.mjs";
import { writeModuleHost } from "./build-module-host.mjs";

const blood = import.meta.dirname;
const root = dirname(blood);
const output = join(blood, "dist");

function archive(stage) {
  const args = ["pack", "--ignore-scripts", "--silent", "--pack-destination", output];

  return join(output, execFileSync("npm", args, { cwd: stage, encoding: "utf8" }).trim());
}

// Follow static imports and re-exports from the Wasm and CLI adapters. Resolve
// source imports to the same compiled modules as the public API.
function copyAdapters(stage) {
  const files = new Set([
    "blood/wasm.mjs",
    "blood/addon.mjs",
    "blood/document.mjs",
    "blood/dxf-read.mjs",
    "blood/read-dwg.mjs",
    "blood/stream-read.mjs",
  ]);

  for (const file of files) {
    const source = readFileSync(join(root, file), "utf8");
    const folder = posix.dirname(file);

    const compiled = source.replace(
      // Only top-level declarations. A "from" drawing field is not a module.
      /^((?:import|export)\s+(?:[\w$*,{}\s]+\bfrom\s+)?["'])([^"'\r\n]+)(["'])/gm,
      (match, start, specifier, end) => {
        if (file === "blood/addon.mjs" && ["node:module", "node:util"].includes(specifier))
          return match;
        const target = posix.join(folder, specifier);

        if (target.startsWith("src/") && target.endsWith(".ts")) {
          const js = "dist/" + target.slice(4, -3) + ".js";

          return start + posix.relative(folder, js) + end;
        }

        if (specifier.startsWith(".") && target.startsWith("blood/") && target.endsWith(".mjs")) {
          files.add(target);

          return match;
        }

        throw new Error(`Unexpected dependency in ${file}: ${specifier}`);
      },
    );

    mkdirSync(join(stage, folder), { recursive: true });
    writeFileSync(join(stage, file), compiled);
  }
}

// The library's entry takes a fifth of a second to load. Most of the command's processes need a few
// of its modules, so each imports what it uses from the module that has it. The same modules serve
// the entry. A process that needs a call Blood overrides keeps the entry, except the plotter.
function importParts(stage, overrides) {
  const cli = join(stage, "cli/dist");
  const entry = readFileSync(join(stage, "dist/index.js"), "utf8");
  const modules = new Map();

  for (const [, names, from] of entry.matchAll(/^export \{([^}]*)\} from "\.\/([^"]+)";/gm)) {
    for (const name of names.split(",").map((text) => text.trim()))
      if (name) modules.set(name.split(" as ").at(-1), { from, name: name.split(" as ")[0] });
  }

  for (const file of globSync("**/*.js", { cwd: cli })) {
    const path = join(cli, file);
    const source = readFileSync(path, "utf8");

    const parts = source.replace(/^import \{([^}]*)\} from "tsdraft";/gm, (whole, list) => {
      const names = list.split(",").map((text) => text.trim());

      if (file === "pdf-child.js" && list.trim() === "svgToPDF")
        return 'import { svgToPDF } from "./plot.js";';

      if (names.some((name) => overrides.has(name.split(" as ")[0]))) return whole;

      return names
        .map((text) => {
          const [name, local = name] = text.split(" as ");
          const found = modules.get(name);

          if (!found) throw new Error(`No module in dist/ exports ${name}, for ${file}`);
          const taken = found.name === local ? local : `${found.name} as ${local}`;
          const folder = posix.join("cli/dist", posix.dirname(file));

          return `import { ${taken} } from "${posix.relative(folder, "dist/" + found.from)}";`;
        })
        .join("\n");
    });

    if (parts !== source) writeFileSync(path, parts);
  }
}

async function addEngine(stage, native, version) {
  copyAdapters(stage);
  const dir = join(stage, "blood");
  const binary = join(dir, "tsdraft.wasm");
  copyFileSync(join(output, "tsdraft.wasm"), binary);
  copyFileSync(join(blood, "THIRD-PARTY-NOTICES.txt"), join(dir, "THIRD-PARTY-NOTICES.txt"));

  // Validate the staged imports and Wasm symbols before packing. Discover the
  // overrides by identity so adding an adapter needs no second export list.
  const api = await import(pathToFileURL(join(stage, "dist/index.js")));
  const { wasmEngine } = await import(pathToFileURL(join(dir, "wasm.mjs")));
  const engine = await wasmEngine(readFileSync(binary));
  const overrides = Object.keys(api).filter((key) => engine[key] !== api[key]);
  let addon = `platformAddon(${JSON.stringify(version)})`;

  if (native) {
    copyFileSync(buildAddon(), join(dir, addonName));
    addon = `preferredAddon(${JSON.stringify(addonName)})`;
  }

  // A process that makes one kind of call imports this and the adapter of that call alone.
  writeFileSync(
    join(dir, "call.js"),
    `import { readFileSync } from "node:fs";
import { ${addon.slice(0, addon.indexOf("("))} } from "./addon.mjs";
import { lazyCaller, wasmCaller } from "./load.mjs";
const wasm = () => wasmCaller(readFileSync(new URL("./tsdraft.wasm", import.meta.url)));
export const call = lazyCaller(() => ${addon} ?? wasm());
`,
  );
  writeFileSync(
    join(dir, "node.js"),
    `import { call } from "./call.js";
import { createEngine } from "./engine.mjs";
export const engine = createEngine(call);
`,
  );
  writeFileSync(
    join(dir, "index.js"),
    `import { engine } from "./node.js";
export * from "../dist/index.js";
export const { ${overrides.join(", ")} } = engine;
`,
  );

  // The CLI and the library share one engine instance. Protocol methods are
  // private to the packaged CLI. Keep its original parser for inputs the
  // UTF-8 transport cannot express, such as unpaired UTF-16 surrogates.
  const cli = join(stage, "cli/dist");
  writeFileSync(
    join(cli, "read-built-in.js"),
    `import { call } from "../../blood/call.js";
import { streamRead } from "../../blood/stream-read.mjs";
// read-child.ts has the file's name as its first argument. Loading the one reader here, before
// any read, keeps a module that can't load a failed load.
const dwg = /\\.dwg$/i.test(process.argv[2] ?? "");
async function reader() {
  if (!dwg) {
    const { readDXF } = await import("../../blood/dxf-read.mjs");
    return (input, options) => readDXF(input, options, call);
  }
  const { dwgReader, readParts } = await import("../../blood/read-dwg.mjs");
  const read = dwgReader(readParts(call));
  return async (input, options) => (await read(input, options)).read;
}
const read = await reader();
export const readDrawingFile = (chunks, _name, options) => streamRead(read, chunks, options, dwg);
`,
  );
  writeFileSync(
    join(cli, "plot.js"),
    `import { call } from "../../blood/call.js";
import { plotAPI } from "../../blood/document.mjs";
const plots = plotAPI(call);
export const svgToPDF = (pictures, options = {}) => plots.document(pictures, options);
`,
  );
  importParts(stage, new Set(overrides));

  // Keep constants and the original host functions available to each
  // wrapper. Positional parameters include optional arguments left out by
  // a caller, so the last argument always names the reference function.
  function dispatch(file, methods, dependency = "") {
    const folder = dirname(join(cli, file));
    const original = "reference-" + posix.basename(file) + ".js";
    const entry = posix.relative(posix.dirname("cli/dist/" + file), "blood/node.js");
    renameSync(join(cli, file + ".js"), join(folder, original));

    const installed =
      file.startsWith("worker/") &&
      Object.values(methods).some((params) => params.startsWith("library, "));

    if (installed) dependency += `import * as installed from "../../../blood/index.js";\n`;

    const exports = Object.entries(methods).map(([name, params]) => {
      const args = [params];

      const signature =
        file === "fonts" ? params.replace(/\bknown$/, "known = reference.faces()") : params;

      if (name === "renderInput") args.push("reference.InputError");

      if (name === "brief") args.push("relative");

      if (name === "workbookKey") args.push("realPath");

      if (name === "docs") args.push("readBook");

      if (name === "sizesFromReport") args.push("readReport");
      args.push("reference." + name);

      if (name === "xrefParts") args.push("reference.together");

      if (installed && params.startsWith("library, ")) {
        return `export const ${name} = (${signature}) => library === installed
  ? engine.${name}(${args.join(", ")})
  : reference.${name}(${params});`;
      }

      return `export const ${name} = (${signature}) => engine.${name}(${args.join(", ")});`;
    });

    writeFileSync(
      join(cli, file + ".js"),
      `import { engine } from "${entry}";
${dependency}import * as reference from "./${original}";
export * from "./${original}";
${exports.join("\n")}
`,
    );
  }

  // A drawing may import another version or its own implementation of
  // tsdraft. Only batch the calls on this package's exact module instance.
  renameSync(join(cli, "worker/drawing-set.js"), join(cli, "worker/reference-set.js"));
  writeFileSync(
    join(cli, "worker/drawing-set.js"),
    `import * as installed from "../../../blood/index.js";
import { engine } from "../../../blood/node.js";
import * as reference from "./reference-set.js";
import { LEFT_OUT } from "../omit.js";
import { withPath } from "./errors.js";
export { errorsFirst } from "./reference-set.js";

export function drawingDiagnostics(library, drawing, refs, found) {
  const fallback = () => reference.drawingDiagnostics(library, drawing, refs, found);
  if (library !== installed) return fallback();
  return engine.linted(drawing, refs, found, LEFT_OUT, withPath, fallback);
}

export function drawingPictures(library, drawing, options, sheets) {
  if (library === installed) {
    // The picture of a large model space takes half as long this way as in toSVG.
    // A copy would lose what a drawing inherits, so only a plain one is copied.
    const plain = sheets || Object.getPrototypeOf(drawing) === Object.prototype;
    const drawn = sheets ? drawing : { ...drawing, layouts: [] };
    const pictures = plain && engine.drawingPictures(drawn, { margin: 0, ...options });
    if (pictures) {
      for (const [i, sheet] of pictures.layouts.entries()) {
        const layout = drawing.layouts[i];
        if (layout.entities.length === 0 && layout.viewports.length === 0) sheet.blank = true;
      }
      return pictures;
    }
  }
  return reference.drawingPictures(library, drawing, options, sheets);
}

export function drawingSummaries(library, drawing) {
  if (library !== installed) return reference.drawingSummaries(library, drawing);
  return engine.drawingSummaries(library, drawing, reference.drawingSummaries);
}
`,
  );

  dispatch("cli-options", { parseCli: "args", cliOptions: "stage, parsed" });
  dispatch("worker/one-run", { inOneRun: "library, drawing, given, job" });
  dispatch("worker/exports", {
    exportedXrefs: "library, drawing, referenced",
    givenDrawings: "library, drawing, referenced, previews",
    givenErrors: "given, chain",
  });
  dispatch("worker/edit-checks", {
    ofChangedBlocks: "library, read, after",
    changedInPlace: "read, after",
    placedOnly: "read, after, handles",
    attributesOnly: "read, after, handles",
    dimensionsByHandle: "read",
    measuredOf: "entity",
    scaleOf: "edit, read",
    editDimensionWarnings: "library, after, handles, options",
    editTextWarnings: "library, after, handles, drawn, options",
  });
  dispatch("worker/read-set", { readSet: "library, read, options, fontsOf, width" });
  dispatch("worker/sheet-set", { layoutPictures: "library, read, options" });
  dispatch("framed", { framed: "svg", fitted: "svg, width" });
  renameSync(join(cli, "omit.js"), join(cli, "reference-omit.js"));
  writeFileSync(
    join(cli, "omit.js"),
    `import { engine } from "../../blood/node.js";
import * as reference from "./reference-omit.js";
export { LEFT_OUT } from "./reference-omit.js";

export function without(drawing, items) {
  return engine.without(drawing, items, reference.LEFT_OUT, () => reference.without(drawing, items));
}
`,
  );
  dispatch("worker/diagnostics", {
    farFromOrigin: "min, max, svg, width, older",
    textWarnings: "library, drawing, referenced, drawNoPlot, checked",
    dimensionWarnings: "library, drawing, referenced, drawNoPlot",
    intentWarnings: "library, drawing, intent",
  });
  dispatch("worker/summaries", {
    textSizes: "library, units, layouts, ratio, paperUnits, minimum, issueSize",
    xrefSummaries: "library, drawing, given",
  });
  dispatch(
    "docs",
    { docs: "topic", sizesFromReport: "file" },
    `import { readFileSync, statSync } from "node:fs";
function readBook(name) {
  const path = name === "builder" ? "dist/builder.md" : name === "command" ? "docs/command.md" : "docs/guide.md";
  return readFileSync(new URL("../../" + path, import.meta.url));
}

function readReport(path) {
  const stat = statSync(path);
  if (!stat.isFile()) return;
  return stat.size < 64 * 1024 * 1024 ? readFileSync(path) : null;
}
`,
  );
  dispatch("mcp-protocol", { routeMcp: "line, host", renderInput: "options" });
  dispatch("font-metadata", { familyName: "bytes", capHeight: "bytes" });
  dispatch("font-choice", {
    projectFace: "name, path, capHeight, bold",
    systemCap: "font, face, measured, bold",
  });
  dispatch("fonts", {
    pictureFaces: "svg, known",
    pngFonts: "fonts, svg, known",
    pdfFiles: "known",
  });
  dispatch("brief", { brief: "state, code, cwd" }, 'import { relative } from "node:path";\n');
  dispatch("brief-check", { diagnosticsOf: "output", checkOutput: "output, code, version" });
  dispatch("brief-mcp", { programResult: "done, log", renderResult: "made, code, images, read" });
  dispatch("xref-areas", { together: "a, b, limit", xrefParts: "library, read, incoming" });
  dispatch("xref-hint", { pastBlocks: "read", sheetHint: "read, most" });
  dispatch("sheet-names", {
    sheetStem: "folder, name, layout, taken",
    layoutFile: "name, layout, taken",
    pictureTwin: "own, stem, others",
  });
  dispatch("sheet-preview", { sheetPreview: "library, read, options, names" });
  dispatch("fields-preview", { fieldsMove: "before, read, after" });
  dispatch(
    "workbook-key",
    { workbookKey: "frame" },
    'import { realPath } from "./xref-file.js";\n',
  );
  dispatch("workbooks", {
    hasWorkbook: "read",
    workbookViews: "file, found, shown",
    workbookCrop: "svg, frame",
  });
  dispatch("png-input", { pngInput: "svg, width, faces, capHeight" });
  dispatch("sheet-coverage", { sheetCoverage: "pixels, width, height, across, down" });
  writeFileSync(
    join(dir, "wasm.d.mts"),
    `type Cells = readonly (string | null)[];
type Insertion = { cells: Cells } & ({ before: number } | { after: number });
type ScheduleRequest = import("../dist/index.js").ScheduleWhere & { rows: Insertion | readonly Insertion[]; revise?: readonly { row: number; cells: Cells }[] };
type ReadDisplay = Pick<import("../dist/index.js").ReadSvgOptions, "layout" | "file" | "background" | "ink" | "view" | "margin" | "strokeWidth" | "drawNoPlot" | "plotTransparency"> & { xrefs?: string; assets?: string };
export declare function wasmEngine(bytes: ArrayBuffer | Uint8Array): Promise<typeof import("../dist/index.js") & {
  deflatePDF(bytes: Uint8Array, level?: number): Uint8Array;
  lintJSON(json: string, options?: Parameters<typeof import("../dist/index.js").lint>[1]): ReturnType<typeof import("../dist/index.js").lint>;
  readScheduleJSON(json: string, where: import("../dist/index.js").ScheduleWhere): import("../dist/index.js").ReadSchedule;
  scheduleRowsJSON(json: string, request: ScheduleRequest): ReturnType<typeof import("../dist/edit/schedule.js").rowPlan>;
  placeCalloutsJSON(read: string, callouts: string, options: string): import("../dist/index.js").CalloutPlacement<import("../dist/index.js").Placeable>[];
  editPreviewJSON(read: string, edit: string): import("../dist/index.js").EditPreview;
  lintEditJSON(edit: string, read: string): import("../dist/index.js").EditDiagnostic[];
  lintDWGJSON(json: string): ReturnType<typeof import("../dist/index.js").lintDWG>;
  checkIntentJSON(json: string, intent: string): ReturnType<typeof import("../dist/index.js").checkIntent>;
  inspectTextJSON(json: string, options?: Parameters<typeof import("../dist/index.js").inspectText>[1]): ReturnType<typeof import("../dist/index.js").inspectText>;
  inspectDimensionsJSON(json: string, options?: Parameters<typeof import("../dist/index.js").inspectDimensions>[1]): ReturnType<typeof import("../dist/index.js").inspectDimensions>;
  checkDrawingReadJSON(json: string): string[];
  svgReadJSON(json: string, options?: ReadDisplay): string;
  readPictureJSON(json: string, options?: ReadDisplay): import("../dist/index.js").ReadPicture;
  inspectReadTextJSON(json: string, options?: import("../dist/index.js").ReadTextOptions): import("../dist/index.js").ReadTextWarning[];
  inspectReadDimensionsJSON(json: string, options?: import("../dist/index.js").ReadDimensionsOptions): import("../dist/index.js").ReadDimensionWarning[];
  checkEditJSON(json: string): string[];
  editDXFJSON(input: Uint8Array, edit: string): Promise<Uint8Array>;
  editDWGJSON(input: Uint8Array, edit: string): Promise<Uint8Array>;
  readDXFJSON(input: Uint8Array, options?: import("../dist/index.js").ReadOptions): Promise<string>;
  readDWGJSON(input: Uint8Array, options?: import("../dist/index.js").ReadOptions): Promise<string>;
  standardJSON(json: string, options?: { files?: string }): string;
  dxfJSON(json: string): string;
  dwgJSON(json: string): Uint8Array;
  svgJSON(json: string, options?: Pick<import("../dist/index.js").SvgOptions, "layout" | "background" | "ink" | "view" | "margin" | "strokeWidth" | "drawNoPlot" | "plotTransparency"> & { xrefs?: string; assets?: string }): string;
  plotJSON(json: string, options?: {
    layouts?: readonly string[];
    xrefs?: string;
    assets?: string;
    title?: string;
    compress?: boolean;
    plotTransparency?: boolean;
  }): Uint8Array;
}>;
`,
  );
}

// The executable resolves its own directory, including through npm's .bin
// link. Stage a closed set of assets from this build. Never include other
// local binaries, renderer installations, test drawings or saved reports.
function addCommand(stage, manifest) {
  const target = join(stage, "blood");
  const skill = join(target, "skills/draw");
  const assets = join(stage, "cli/assets");
  mkdirSync(join(target, "fonts"), { recursive: true });
  mkdirSync(skill, { recursive: true });
  copyFileSync(join(output, "tsdraft-blood"), join(target, "tsdraft-blood"));
  writeModuleHost(target);

  for (const file of [
    "page.html",
    "mark.svg",
    "fonts/JetBrainsMono-Regular.ttf",
    "fonts/OFL.txt",
  ]) {
    copyFileSync(join(assets, file), join(target, file));
  }

  copyFileSync(join(assets, "skills/draw/SKILL.md"), join(skill, "SKILL.md"));

  for (const page of globSync("*.md", { cwd: join(stage, "docs") })) {
    copyFileSync(join(stage, "docs", page), join(skill, page));
  }

  copyFileSync(join(stage, "docs/command.md"), join(target, "command.md"));
  copyFileSync(join(stage, "docs/guide.md"), join(target, "guide.md"));
  copyFileSync(join(stage, "dist/builder.md"), join(target, "builder.md"));

  // Refuse a binary for another host or a distribution without its docs.
  execFileSync(join(target, "tsdraft-blood"), ["docs", "d.line"], {
    cwd: stage,
    env: { PATH: "" },
  });
  manifest.bin["tsdraft-blood"] = "blood/tsdraft-blood";
}

export async function pack({ native = false } = {}) {
  const stage = mkdtempSync(join(tmpdir(), "tsdraft-blood-pack-"));

  try {
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

    // Copy literal paths directly so a missing build fails before npm pack.
    const files = manifest.files.flatMap((file) =>
      file.includes("*") ? globSync(file, { cwd: root }) : [file],
    );

    for (const file of [...files, "README.md", "LICENSE"]) {
      cpSync(join(root, file), join(stage, file), { recursive: true });
    }

    manifest.private = true;
    manifest.version += native ? "-blood.native" : "-blood";
    delete manifest.scripts;
    delete manifest.devDependencies;
    delete manifest.packageManager;
    manifest.files.push("blood");

    if (native) addCommand(stage, manifest);
    else {
      // npm installs the one that fits the machine, and none where none does.
      for (const name of Object.keys(platforms))
        manifest.optionalDependencies["@tsdraft/" + name] = manifest.version;
    }

    const entry = manifest.exports["."];
    manifest.exports["."] = {
      types: entry.types,
      browser: entry.default,
      node: "./blood/index.js",
      default: entry.default,
    };
    manifest.exports["./wasm"] = { types: "./blood/wasm.d.mts", default: "./blood/wasm.mjs" };
    manifest.exports["./tsdraft.wasm"] = "./blood/tsdraft.wasm";
    writeFileSync(join(stage, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    await addEngine(stage, native, manifest.version);

    return archive(stage);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

/** Packs the addon that build-addon.mjs left in dist/ as this platform's own package. */
export function packPlatform() {
  const stage = mkdtempSync(join(tmpdir(), "tsdraft-blood-pack-"));

  try {
    const { version, license, author, repository, homepage, bugs, engines } = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    );

    const manifest = {
      name: "@tsdraft/" + platform,
      version: version + "-blood",
      private: true,
      description: `The part of tsdraft built for ${platform}. Install tsdraft, which picks it.`,
      homepage,
      bugs,
      license,
      author,
      repository,
      main: "tsdraft.node",
      files: ["tsdraft.node", "THIRD-PARTY-NOTICES.txt"],
      ...platforms[platform],
      engines,
      // Yarn otherwise keeps a package zipped, where an addon can't load.
      preferUnplugged: true,
    };

    writeFileSync(join(stage, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    writeFileSync(join(stage, "README.md"), `# ${manifest.name}\n\n${manifest.description}\n`);
    copyFileSync(join(root, "LICENSE"), join(stage, "LICENSE"));
    copyFileSync(join(blood, "THIRD-PARTY-NOTICES.txt"), join(stage, "THIRD-PARTY-NOTICES.txt"));
    copyFileSync(join(output, addonName), join(stage, "tsdraft.node"));

    return archive(stage);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { argv } = process;

  console.log(
    argv.includes("--platform")
      ? packPlatform()
      : await pack({ native: argv.includes("--native") }),
  );
}
