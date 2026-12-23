import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as library from "../src/index.ts";
import { drawnOf, givenDrawings } from "../cli/src/worker/exports.ts";
import { collect } from "../cli/src/worker/imports.ts";
import { pageFiles, rasterFiles } from "../cli/src/worker/picture-files.ts";
import { grayPng, pdfPage } from "../cli/test/pixels.ts";
import { cliMediaAPI } from "./cli-media.mjs";

function drawing(entities, fields = {}) {
  return {
    format: 0,
    dxf: "R2018",
    units: "in",
    layers: [{ name: "0", color: 7 }],
    entities,
    ...fields,
  };
}

function image(path, pixels = [2, 2]) {
  return { kind: "image", path, pixels, layer: "0", at: [0, 0], width: 1, height: 1 };
}

function page(path, pageSize = [11, 8.5], number) {
  return { kind: "underlay", path, pageSize, layer: "0", at: [0, 0], page: number };
}

// Only the reference worker reads these temporary files. Blood receives the
// same bytes and measurements in the explicit maps used by render --assets.
function fixtures(dir) {
  const files = { images: {}, underlays: {}, pageSizes: {} };

  function save(path, data) {
    writeFileSync(join(dir, path), data);

    return Buffer.from(data).toString("base64");
  }

  function pdf(path, data, picture) {
    save(path, data);
    const size = library.pdfPageSize(Buffer.from(data), 1);
    files.pageSizes[path] = size ? { 1: size } : {};

    if (picture) files.underlays[path] = { 1: save(path + ".page1.png", picture) };
  }

  files.images["aerial.png"] = save("aerial.png", grayPng(2, 2));
  files.images["broken.png"] = save("broken.png", "broken");
  const arch = pdfPage(792, 612);
  pdf("arch.pdf", arch, grayPng(110, 85));
  files.underlays["arch.pdf"][9] = save("arch.pdf.page9.png", grayPng(110, 85));
  pdf("unreadable.pdf", "bad PDF", grayPng(32, 32));
  pdf("blank.pdf", arch);
  pdf("broken.pdf", arch, "bad PNG");
  pdf("shape.pdf", arch, grayPng(85, 110));

  return files;
}

function expected(d, refs, file) {
  const budget = { total: 0 };
  const notes = [];

  function check(model, path, name) {
    notes.push(...rasterFiles(library, model, path, budget, name).diagnostics);
    notes.push(...pageFiles(library, model, path, budget).diagnostics);

    return {};
  }

  check(d, file);
  drawnOf(givenDrawings(library, d, refs, []), dirname(file), check);

  return notes;
}

export function checkCliMedia(call) {
  const { cliMedia } = cliMediaAPI(call);
  const dir = mkdtempSync(join(tmpdir(), "tsdraft-media-"));
  const file = join(dir, "plan.ts");

  collect([]);

  try {
    const files = fixtures(dir);

    function compare(d, refs = {}) {
      const notes = expected(d, refs, file);
      const actual = cliMedia(d, refs, files, file);

      assert.deepEqual(actual, notes);

      return actual;
    }

    compare(drawing([image("aerial.png"), page("arch.pdf")]));

    const notes = compare(
      drawing([
        page("arch.pdf"),
        page("arch.pdf", [8.5, 11]),
        page("arch.pdf", [8.5, 11]),
        page("arch.pdf", [11, 8.5], "9"),
      ]),
    );

    assert.deepEqual(
      notes.map((d) => d.severity),
      ["error", "warning"],
    );
    compare(
      drawing(
        [
          page("unreadable.pdf"),
          image("broken.png"),
          page("broken.pdf"),
          page("shape.pdf"),
          image("aerial.png", [3, 2]),
          page("blank.pdf"),
          page("gone.pdf"),
          page("gone.pdf", [1, 1], "2"),
          image("/skip.png"),
          page("D:/skip.pdf"),
        ],
        {
          layouts: [{ entities: [image("sheets\\missing.png"), page("blank.pdf")] }],
          blocks: [{ entities: [image("broken.png"), page("broken.pdf"), image("block.png")] }],
        },
      ),
    );

    const sub = join(dir, "civil");
    mkdirSync(sub);
    const baseFiles = fixtures(sub);

    const base = drawing([image("aerial.png", [3, 3]), page("arch.pdf", [9, 6])], {
      xrefs: [
        { name: "DETAIL", path: "../detail.dwg", attach: true },
        { name: "OVERLAY", path: "overlay.dwg" },
      ],
    });

    const host = drawing([image("aerial.png")], {
      xrefs: [
        { name: "OTHER", path: "other.dwg" },
        { name: "BASE", path: "civil/base.dwg" },
      ],
    });

    const nested = compare(host, {
      base: {
        drawing: base,
        ...baseFiles,
        xrefs: {
          detail: drawing([image("marker.png")]),
          OVERLAY: drawing([image("hidden.png")]),
        },
      },
      OTHER: drawing([image("other.png")]),
      unused: drawing([image("unused.png")]),
    });

    assert.equal(nested.length, 4);
    assert.match(nested[0].message, /of the xref "BASE"/);
    assert.match(nested[2].message, /of the xref "DETAIL"/);
    assert.match(nested[3].message, /of the xref "OTHER"/);

    // Exercise the bounded retry with a report larger than the first buffer.
    const many = drawing(Array.from({ length: 450 }, (_, i) => image("missing-" + i + ".png")));
    assert.equal(compare(many).length, 450);

    const getter = {
      get entities() {
        return assert.fail("getter invoked");
      },
    };

    assert.equal(cliMedia(getter), undefined);
    assert.equal(cliMediaAPI(() => undefined).cliMedia(host), undefined);
  } finally {
    collect(undefined);
    rmSync(dir, { recursive: true, force: true });
  }
}
