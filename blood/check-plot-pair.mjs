// blood build tsdraft.plot_pair_check.main --release --opt 3 -o dist/plot-pair-check
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { svgToPDF, toSVG } from "../src/index.ts";
import { storedPng } from "../src/raster.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";

const binary = fileURLToPath(new URL("./dist/plot-pair-check", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "blood-plot-pair-"));

function check(sheets, modes, reference = false) {
  const files = sheets.map((sheet, i) => {
    const path = join(dir, i + ".svg");
    writeFileSync(path, sheet);

    return path;
  });

  for (const mode of modes) {
    function run(strategy) {
      const { status, stdout, stderr } = spawnSync(binary, [strategy, mode, ...files], {
        maxBuffer: 64 * 1024 * 1024,
      });

      assert.equal(status, 0, stderr.toString());

      return stdout;
    }

    const actual = run("pair");
    const expected = run("twice");
    let at = 0;

    for (let i = 0; i <= sheets.length; i++) {
      const start = expected.indexOf(10, at) + 1;
      assert.ok(start > at);
      const end = start + Number(expected.toString("ascii", at, start - 1));
      const what = mode + (i < sheets.length ? " sheet " + (i + 1) : " combined");
      assert.ok(end > start && end <= expected.length, what);
      assert.ok(actual.subarray(at, end).equals(expected.subarray(at, end)), what);

      if (reference && mode === "plain") {
        const pdf =
          i < sheets.length ? svgToPDF([sheets[i]]) : svgToPDF(sheets, { title: "Combined • Set" });

        assert.ok(actual.subarray(start, end).equals(Buffer.from(pdf)), "TypeScript " + what);
      }

      at = end;
    }

    assert.equal(actual.length, at);
    assert.equal(expected.length, at);
  }
}

function checkLimits() {
  const first = join(dir, "layers.svg");
  const next = join(dir, "limit.svg");
  writeFileSync(first, page("Layers", Array.from({ length: 16384 }, (_, i) => line(i)).join("")));

  function reject(sheet, message) {
    writeFileSync(next, sheet);

    for (const strategy of ["twice", "pair"]) {
      const { status, stderr } = spawnSync(binary, [strategy, "plain", first, next], {
        maxBuffer: 8 * 1024 * 1024,
      });

      assert.equal(status, 1);
      assert.equal(stderr.toString().trim(), message);
    }
  }

  reject(page("Full", line("new")), "Unsupported or malformed vector content on sheet 2 (Full)");

  // A /oc4 reference fits the 3x input budget with two bytes left. In the
  // set this layer is /oc10003, so the closing EMC would cross the limit.
  const steps = " L 1 1 L 2 2".repeat(160);
  const path = `<path d="M 0 0${steps}" data-layer="9999" transform="translate(123456789.0123 987654321.0543)" fill="none" stroke="#000000"/>`;
  const padded = path.padEnd(3548 - page("Max", "").length);
  reject(page("Max", padded), "Vector stream for sheet 2 is too large");
}

function page(name, body) {
  return `<svg data-picture="3" data-layout="${name}" data-paper="ANSI A" viewBox="0 -8 11 8">${body}</svg>`;
}

function line(layer) {
  return `<line data-layer="${layer}" x1="0" y1="0" x2="3" y2="2" stroke="#003399"/>`;
}

function label(layer, font, transform = "") {
  return `<text data-layer="${layer}" data-font="${font}" data-height="1" fill="#000000" ${transform}>/F4 /oc5 /OC /oc6 BDC (\\) Ω</text>`;
}

try {
  const sheets = permit.layouts.map(({ name }) => toSVG(permit, { layout: name, xrefs }));
  check(sheets, ["plain", "compress"], true);
  // Different first-use order and widths in both directions, including an
  // invisible text reservation and resource-like strings in labels and names.
  const layers = Array.from({ length: 110 }, (_, i) => line("Layer " + i));
  const a = page("A", label("A&amp;B", "Arial") + layers.join("") + label("/oc4", "Courier New"));

  const b = page(
    "B",
    label("B", "Times New Roman", 'transform="scale(0)"') +
      label("/oc4", "Courier New") +
      layers.toReversed().join("") +
      label("A&amp;B", "Arial"),
  );

  const link = '<rect x="1" y="-2" width="1" height="1" visibility="hidden" data-link="B"/>';
  const form = '<g opacity="0.3">' + line("New") + label("/oc4", "Arial") + "</g>";

  const shade =
    '<defs><linearGradient id="s" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="0" spreadMethod="pad" gradientTransform="matrix(2 0 0 3 0 0)"><stop offset="0" stop-color="#bbaacc"/><stop offset="1" stop-color="#0102ff"/></linearGradient></defs><path d="M 0 0 L 2 0 L 1 2 Z" fill="url(#s)" stroke="none"/>';

  const png = Buffer.from(storedPng(1, 1, 4, Uint8Array.of(10, 20, 30, 127))).toString("base64");
  const image = `<defs><image id="r" width="1" height="1" preserveAspectRatio="none" href="data:image/png;base64,${png}"/></defs><use href="#r" data-layer="Photo"/>`;
  check(
    [
      a,
      a,
      b,
      page("Blank", ""),
      page("Link", "<g>" + link + "</g>"),
      page("Form", form),
      page("Shade", shade),
      page("Image", image),
      b,
      page("Again", image),
      a,
    ],
    ["plain", "compress", "levels", "one", "set"],
  );
  checkLimits();
  console.log(
    "Paired PDF bytes matched for all permit sheets, the combined set and mixed resources.",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
