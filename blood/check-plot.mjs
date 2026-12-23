// Standalone plotting deliberately goes through the real command, with no
// preload or browser adapter. Compare each decompressed stream as well as
// the complete PDF including every object offset, bookmark and file ID.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { createDrawing, toSVG, svgToPDF } from "../src/index.ts";
import { PAPERS } from "../src/papers.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";

const binary = fileURLToPath(new URL("./dist/tsdraft-blood", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "blood-plot-"));

function run(args, input = "", ok = true, command = "pdf") {
  const { status, stdout, stderr } = spawnSync(binary, [command, ...args], {
    input,
    maxBuffer: 32 * 1024 * 1024,
  });

  assert.equal(status, ok ? 0 : 1, stderr.toString());

  if (!ok) {
    assert.equal(stdout.length, 0, "a rejected sheet must not leave a partial PDF");
    assert.match(stderr.toString(), /tsdraft-blood/);
  }

  return stdout;
}

function same(actual, expected) {
  const bytes = Buffer.from(expected);

  if (actual.equals(bytes)) return;
  let at = 0;

  while (actual[at] === bytes[at]) at++;
  const context = (file) => file.toString("latin1", Math.max(0, at - 35), at + 70);
  assert.fail(`PDF differs at byte ${at}.\nBlood ${context(actual)}\nReference ${context(bytes)}`);
}

function check(sheets, title) {
  const files = sheets.map((svg, i) => {
    const file = join(directory, `sheet ${i}.svg`);
    writeFileSync(file, svg);

    return file;
  });

  const args = title === undefined ? files : ["--title", title, ...files];
  same(run(args), svgToPDF(sheets, { title }));
  const compressed = run(["--compress", ...args]);

  const streams = [
    ...compressed
      .toString("latin1")
      .matchAll(/<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g),
  ];

  assert.equal(streams.length, sheets.length);
  let index = 0;
  same(
    compressed,
    svgToPDF(sheets, {
      title,
      deflate(raw) {
        const match = streams[index++];
        const start = match.index + match[0].length;
        const data = compressed.subarray(start, start + Number(match[1]));
        assert.deepEqual(inflateSync(data), Buffer.from(raw));

        return data;
      },
    }),
  );
  assert.equal(index, sheets.length);
  run([files[0], "-"], sheets[0].replace("</svg>", "<unknown/></svg>"), false);

  return compressed;
}

try {
  const sheets = permit.layouts.map(({ name }) => toSVG(permit, { layout: name, xrefs }));
  const title = "Building 3 • Plan set 🏗";
  const compressed = check(sheets, title);
  const json = JSON.stringify(permit);
  const modelPath = join(directory, "plan set.json");
  const refsPath = join(directory, "xref drawings.json");
  writeFileSync(modelPath, json);
  writeFileSync(refsPath, JSON.stringify(xrefs));
  const plot = (args, input = json, ok = true) => run(args, input, ok, "plot");
  const refs = ["--xrefs", refsPath];
  same(plot(["--title", title, ...refs, "-"]), svgToPDF(sheets, { title }));
  same(plot(["--compress", ...refs, "--title", title, modelPath], ""), compressed);

  // Nonsequential requests preserve their order, including repeats. Verify
  // the second stdin route with the drawing on disk and references piped in.
  const selected = [sheets.length - 1, 0, 0];
  const layouts = selected.flatMap((i) => ["--layout", permit.layouts[i].name]);
  same(
    plot([...layouts, "--xrefs", "-", modelPath], JSON.stringify(xrefs)),
    svgToPDF(selected.map((i) => sheets[i])),
  );
  plot(["--layout", permit.layouts[0].name, "--layout", "nonexistent", ...refs, "-"], json, false);
  plot(["--xrefs", "-", "-"], "", false);
  plot(["--xrefs", "-", modelPath], "[]", false);
  plot(["--xrefs", "-", modelPath], '{"broken":{"drawing":{}}}', false);
  plot(
    ["--xrefs", "-", modelPath],
    JSON.stringify({ a: { drawing: Object.values(xrefs)[0], xrefs: { bad: null } } }),
    false,
  );
  plot(["--layout"], "", false);
  plot(["--title"], "", false);
  plot(["-"], JSON.stringify(createDrawing().build()), false);
  plot(["-"], JSON.stringify(createDrawing({ dxf: "R12" }).build()), false);
  run([...layouts, "-"], json, false, "svg");
  same(run(["-"], sheets[0]), svgToPDF([sheets[0]]));
  const d = createDrawing({ units: "mm" });

  for (const [i, paper] of Object.keys(PAPERS).entries()) {
    d.layout("L" + i, { paper }, () => {
      d.line([1, 2], [5, 3]);
      d.text([2, 2], "Café & ∅", { height: 0.125 });
    });
  }

  const model = d.build();
  const pages = model.layouts.map(({ name }) => toSVG(model, { layout: name }));
  check(pages);

  const shades = createDrawing();
  const profiles = [
    "linear",
    "cylinder",
    "inverted-cylinder",
    "spherical",
    "inverted-spherical",
    "hemispherical",
    "inverted-hemispherical",
    "curved",
    "inverted-curved",
  ];

  shades.layout("Gradients", { paper: "ANSI A" }, () => {
    for (const [i, name] of profiles.entries()) {
      shades.hatch(
        [
          {
            points: [
              [i, 0],
              [i + 0.75, 0],
              [i + 0.75, 2],
              [i, 1],
            ],
            bulges: [0, 0, 0.6, 0],
          },
        ],
        {
          gradient: {
            name,
            angle: 15 * i,
            centered: i % 2 === 0,
            colors: [
              [10, 20, 30],
              [255, 127, 0],
            ],
          },
        },
      );
    }

    shades.text([0, 3], "Hatch profiles", { height: 0.28 });
  });
  const colored = shades.build();
  const svg = toSVG(colored, { layout: "Gradients" });
  const expected = check([svg], "Gradients");
  same(plot(["--compress", "--title", "Gradients", "-"], JSON.stringify(colored)), expected);

  // Choose the same gradient twice. One shading dictionary serves both paths.
  const shading =
    '<linearGradient id="shade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="0" spreadMethod="pad" gradientTransform="matrix(2 0 0 3 0 0)"><stop offset="0" stop-color="#bbaacc"/><stop offset="1" stop-color="#0102ff"/></linearGradient>';
  const mark = '<path d="M 0 0 L 2 0 L 1 2 Z" fill="url(#shade)" stroke="none"/>';
  const reuse = pages[0].replace("</svg>", "<defs>" + shading + "</defs>" + mark + mark + "</svg>");
  check([reuse, reuse]);

  for (const invalid of [
    reuse.replace('offset="1"', 'offset="0"'),
    reuse.replace("#bbaacc", "#123"),
    reuse.replace('id="shade"', 'id="other"'),
    reuse.replace('spreadMethod="pad"', 'spreadMethod="reflect"'),
    reuse.replace("</defs>", shading + "</defs>"),
  ]) {
    run(["-"], invalid, false);
  }

  const groups = ["Z", "𝄞", "Ä", "Ｗ", "A&amp;B", "𝄞A"].map(
    (layer) => `<line x1="1" y1="3" x2="1" y2="2" stroke="#123456" data-layer="${layer}"/>`,
  );

  const unicode = pages[0].replace("</svg>", () => groups.join("") + "</svg>");
  check([unicode, pages[0], unicode], "Ø");
  run([], "", false);
  run(["--title"], "", false);
  run(["-"], "<svg/>", false);
  run(["-"], sheets[0].replace('data-picture="3"', 'data-picture="4"'), false);
  console.log(
    `Standalone PDF matched ${sheets.length} permit sheets, ${pages.length} paper sizes and mixed Unicode layers.`,
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
