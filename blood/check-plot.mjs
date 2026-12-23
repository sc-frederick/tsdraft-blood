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

function run(args, input = "", ok = true) {
  const { status, stdout, stderr } = spawnSync(binary, ["pdf", ...args], {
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
}

try {
  const sheets = permit.layouts.map(({ name }) => toSVG(permit, { layout: name, xrefs }));
  check(sheets, "Building 3 • Plan set 🏗");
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
