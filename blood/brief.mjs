// The host supplies node:path.relative and the PNG reader. Browser engines
// can import the same module without loading the command or Node libraries.
import { isPlainRecord, isString } from "../src/guards.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;
const decline = Symbol("report fallback");

function record(value) {
  if (isProxy?.(value) || !isPlainRecord(value)) throw decline;

  return value;
}

// The drawing summary can hold every entity in every block. Only pass the
// sections relevant to a brief, preserving host path semantics on Windows.
function buildInput(state, code, cwd, relative) {
  // Many diagnostics can point to the same source file.
  const paths = new Map();

  function file(path) {
    if (path == null) return path;

    if (!isString(path)) throw decline;

    if (!paths.has(path)) paths.set(path, [path, relative(cwd, path)]);

    return paths.get(path);
  }

  function site(value) {
    if (!value) return;
    const { file: path, line, column } = record(value);

    return { file: file(path), line, column };
  }

  function diagnostic(d) {
    const {
      rule,
      severity,
      message,
      call,
      caller,
      xref,
      layout,
      viewport,
      block,
      entity,
      kind,
      id,
      layer,
      item,
      bounds,
    } = record(d);

    if (!isString(rule) || Object.hasOwn(Object.prototype, rule)) throw decline;

    return {
      rule,
      severity,
      message,
      call: site(call),
      caller: site(caller),
      xref,
      layout,
      viewport,
      block,
      entity,
      kind,
      id,
      layer,
      item,
      bounds,
    };
  }

  function picture(made) {
    if (!made) return;
    const { name, blank, svg, png, pngSize, pngError } = record(made);

    return { name, blank, svg: file(svg), png: file(png), pngSize, pngError };
  }

  const { ok, ms, drawing, error, typescript, log, diagnostics, outputs } = record(state);

  const { view, changes, layouts, pdf, pdfError, dxf, dxfError, drawingJson, drawingJsonError } =
    record(outputs);

  if (!isString(state.file) || !isString(log)) throw decline;

  const request = {
    op: "brief",
    ok,
    code,
    file: file(state.file),
    ms,
    log,
    diagnostics: diagnostics.map(diagnostic),
    outputs: {
      ...picture(outputs),
      layouts: layouts.map(picture),
      view: picture(view),
      changes: changes && { ...picture(changes), layouts: changes.layouts.map(picture) },
      pdf: file(pdf),
      pdfError,
      drawingJson: file(drawingJson),
      drawingJsonError,
      dxf: file(dxf),
      dxfError,
    },
  };

  if (error) request.error = { ...site(error), name: error.name, message: error.message };

  if (drawing) {
    const { units, extents, counts, omitted, xrefs, layouts } = record(drawing);
    request.drawing = {
      units,
      extents,
      counts,
      omitted,
      xrefs,
      layouts: layouts.map((layout) => {
        const { name, paper, viewports } = record(layout);

        return { name, paper, viewports: viewports.length };
      }),
    };
  }

  if (typescript) {
    const checked = record(typescript);
    request.typescript =
      "error" in checked
        ? checked
        : {
            ok: checked.ok,
            diagnostics: checked.diagnostics.map((d) => ({
              ...site(d),
              severity: d.severity,
              code: d.code,
              message: d.message,
            })),
          };
  }

  return request;
}

export function briefAPI(call) {
  function run(request) {
    const input = readBytes(request, true);

    if (!input) return;
    const result = requestBytes(call, "tsdraft_brief", input, 4096, limit);

    if (result) return JSON.parse(decoder.decode(result)).value;
  }

  function brief(state, code, cwd, relative, reference) {
    let request;

    try {
      request = buildInput(state, code, cwd, relative);
    } catch {
      return reference(state, code, cwd);
    }

    const result = run(request);

    if (!result) return reference(state, code, cwd);

    // These parts of the reference report point back into the live state.
    if (request.drawing) {
      result.extents = request.drawing.extents;
      result.counts = request.drawing.counts;

      if (result.omitted) result.omitted = request.drawing.omitted;
    }

    if (request.typescript && "error" in request.typescript) result.typescript = request.typescript;

    return result;
  }

  function diagnosticsOf(output, reference) {
    if (isString(output)) {
      const found = run({ op: "diagnostics", output });

      if (found) return found;
    }

    return reference(output);
  }

  function checkOutput(output, code, version, reference) {
    return run({ op: "check", output, code, version }) ?? reference(output, code, version);
  }

  function programResult(done, log, reference) {
    // A program's value is already JSON. Keep the host's JS error encoding,
    // including lone surrogates, and keep base64 image data out of the ABI.
    const result = run({
      op: "program",
      log,
      json: done.json,
      error: done.json === undefined ? JSON.stringify(done.error) : undefined,
    });

    if (!result) return reference(done, log);
    const { text, ...status } = result;
    const images = done.images.map((data) => ({ type: "image", data, mimeType: "image/png" }));

    return { content: [{ type: "text", text }, ...images], ...status };
  }

  function renderResult(made, code, images, read, reference) {
    const paths = made.pictures.map((p) => p.png);
    const plan = run({ op: "images", paths, images });

    if (!plan) return reference(made, code, images, read);

    const results = [];
    const attached = [];
    const content = [];

    for (const index of plan.candidates) {
      if (attached.length >= plan.limit) break;
      const image = read(paths[index]);
      results.push(image);

      if (image === null) continue;
      attached.push(index);
      content.push(image);
    }

    const result = run({ op: "render", pictures: made.pictures, code, attached });

    if (!result) {
      // Never repeat a read if a later request exceeded the wire budget.
      let index = 0;

      return reference(made, code, images, () => results[index++]);
    }

    const { pictures, ...status } = result;
    const text = JSON.stringify({ ...made, pictures });

    return { content: [{ type: "text", text }, ...content], ...status };
  }

  return { brief, diagnosticsOf, checkOutput, programResult, renderResult };
}
