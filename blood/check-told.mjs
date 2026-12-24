// Every picture must give the PDF or the error of src/pdf.ts, whatever is in
// it. Drawn pictures and ones that use what toSVG seldom writes are damaged at
// random, from a fixed seed, and both writers get the same ones.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { createDrawing, svgToPDF, toPDF, toSVG } from "../src/index.ts";
import { rasterSamples } from "./check-raster-samples.mjs";

const font = readFileSync(
  new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
);

function sheets() {
  const d = createDrawing({ units: "in" });

  const lines = [
    [0, 0],
    [3, 1],
    [2, 4],
  ];

  d.layout("A", { paper: "ANSI A" }, (sheet) => {
    d.line([1, 1], [2, 3.5]);
    d.circle([4, 4], 1.25);
    d.polyline(lines, true);
    d.text([1, 2], "Café & <∑> 45°", { height: 0.25, id: "note" });
    d.hatch([{ points: lines, bulges: [0, 0.4, 0] }], {
      gradient: {
        name: "cylinder",
        colors: [
          [10, 20, 30],
          [255, 127, 0],
        ],
      },
    });
    sheet.link("note", { layout: "b", view: [1, 1, 5, 4], title: "See B" });
  });
  d.layout("B", { paper: "ISO A3" }, () => d.ellipse([90, 90], [30, 5], 0.4));

  const drawing = d.build();
  const drawn = drawing.layouts.map(({ name }) => toSVG(drawing, { layout: name }));
  const png = Buffer.from(rasterSamples().find((file) => file[0] !== 255)).toString("base64");

  const text = (font, value, more = "") =>
    `<text data-layer="L&amp;∆" fill="#0102fF" data-height=".2" data-font="${font}"${more}>${value}</text>`;

  // One of each thing a picture of a layout can hold.
  const every = `<svg xmlns="http://www.w3.org/2000/svg" data-picture="3" data-layout="Any" data-paper="ANSI B" viewBox="0 -11 17 11">
<clipPath id="r"><rect x="1" y="-9" width="3" height="4"/></clipPath>
<clipPath id="p"><path d="M 1 -1 A 4 3 0 0 1 5 -5 Z" clip-rule="evenodd"/></clipPath>
<defs><image id="i" width="1" height="1" preserveAspectRatio="none" href="data:image/png;base64,${png}"/>
<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" spreadMethod="pad" gradientTransform="matrix(2 0 0 3 5 -5)"><stop offset="0" stop-color="#bbaacc"/><stop offset="0.5" stop-color="#0102ff"/><stop offset="1" stop-color="#ffffff"/></radialGradient></defs>
<g clip-path="url(#r)" transform="scale(1.5) rotate(3 1 1)" stroke="#123456" stroke-width="0.05"><line x1="1" y1="-2" x2="4" y2="-7" data-thinnest=""/><g clip-path="url(#p)" data-layer="X"><rect x="1" y="-3" width="2" height="2" fill="#ff0000"/></g></g>
<g opacity="0.25" fill="none">${text("Arial", "?✔&quot;", ' textLength="4"')}<g opacity=".5"><circle cx="3" cy="-4" r="2" stroke="currentColor" stroke-width="0.1"/></g></g>
<use href="#i" transform="translate(2 -3) skewX(10)" data-layer="Photos"/><use href="#i" data-opaque=""/>
<path d="M 0 -1 L 4 -2 C 1 -2 3 -4 5 -6 A 3 2 20 1 0 1 -1 Z" fill="url(#g)" stroke="none" fill-rule="evenodd"/>
<path d="M .9 -.2 A .419207 .458426 222.8054 1 0 -.491715 .888062" stroke="#123456" transform="matrix(2 0 1 2 .5 .25)"/>
<polygon points="1,-2 3,-4 5,-1" fill="#123456" stroke="none"/><polyline points="0 0 1 -1" stroke="#000000"/>
<g fill="#000000"><ellipse cx="5" cy="-5" rx="3" ry="1" stroke-width="1"/>${text("Courier New", "ABC", ' font-weight="bold" transform="rotate(30 1 0)"')}</g>
<g><rect visibility="hidden" x="1" y="-2" width="3" height="1" data-link="any" data-link-view="0 0 5 5" data-link-title="Self"/></g>
<rect visibility="hidden" x="1" y="1" width="2" height="2"/>
</svg>`;

  return [...drawn, every];
}

const numbers =
  "0 -0 1 -1 .5 -.5 1. 1.e2 2e-1 1e3 1E3 +1 1e999 -1e999 1e15 -1e15 999999999999999.9 4503599627370.497 1e16 1e40 1e160 1e200 1e-200 5e-324 360000000 1e9 NaN Infinity 0x10 1_0 1,2".split(
    " ",
  );

const values = [
  ...numbers,
  "",
  " ",
  "none",
  "currentColor",
  "#123456",
  "#ABCDEF",
  "#12345",
  "red",
  "evenodd",
  "nonzero",
  "bold",
  "hidden",
  "visible",
  "url(#r)",
  "url(#p)",
  "url(#g)",
  "url(#i)",
  "url(#)",
  "url(#r))",
  "#i",
  "#",
  "#g",
  "0.12345",
  "0.123456",
  "0.",
  "in",
  "mm",
  "3",
  "Arial",
  "JetBrains Mono",
  "simplex.shx",
  "Ari&amp;al",
  "A&quot;\\B",
  "&bad;",
  "a & b",
  "ab\u0001\u007f\n\t",
  "é中🚀\u2028",
  "\ud800",
  "x\udc00\ud83d",
  "M 1 2 L 3 4",
  "M 1 2 L 3 4,",
  " M 1,,2\u2003L 3 4 Z",
  "M 0 0 A 1 1 0 0 1 5 5",
  "M 0 0 A 9e9 9e9 0 1 1 1 1",
  "M 0 0 A 1e30 1e30 0 1 1 1 1 Q",
  "M 0 0 A 2 1 1e7 0 1 1 1",
  "M 0 0 L 1e16 3 A 1e30 1e30 0 1 1 1 1",
  "M 0 0 L 1e16 3 X",
  "1,2 3,4 5",
  "1,2 3,4",
  ",1 2",
  "0 0 11 8.5",
  "0 0 0 0",
  "0 0 1e16 1",
  "0 -1 1 0.01",
  "0 0 500 500",
  "translate(1)",
  "translate(1,2) scale(3)",
  " scale( 2 ,3 )\n",
  "scale(1e200) scale(1e200)",
  "scale(1e-200)",
  "scale(0)",
  "scale(1e14)",
  "rotate(1e8)",
  "rotate(1e9)",
  "rotate(12 3)",
  "rotate(-7e5 1 2)",
  "skewX(89.99999)",
  "skewX(1e6)",
  "skewY(3)",
  "matrix(1 0 0 1 0 0)",
  "matrix(1 0 0 1 1e15 0)",
  "matrix(1 0 0 0 0 0)",
  "matrix(1 2 3)",
  "scale()",
  "scale(,1)",
  "scale(1) x",
];

const names =
  "x y x1 y2 width height cx r rx d points id href transform stroke fill stroke-width opacity clip-path clip-rule fill-rule data-layer data-font data-height data-thinnest data-opaque data-link data-link-view data-link-title data-paper-sheet data-paper-units data-medium-rotation data-paper data-layout data-picture visibility font-weight textLength offset stop-color gradientTransform gradientUnits viewBox xmlns onclick data- style".split(
    " ",
  );

const pieces = [
  "<g>",
  "</g>",
  "<g/>",
  "</g/>",
  "<defs>",
  "</defs>",
  "<defs/>",
  "<text>",
  "</text>",
  "</svg>",
  "<svg>",
  "<clipPath id='a'>",
  '<clipPath id="r">',
  "</clipPath>",
  '<g clip-path="url(#r)">',
  '<g opacity="0.5">',
  '<g stroke="#00ff00" fill="none" stroke-width="2">',
  '<g data-layer="A>B">',
  '<g data-layer="A&gt;B">',
  '<line x1="1" y1="2" x2="3" y2="4"/>',
  '<line x1="1" y1="-2" x2="3" y2="-4" stroke="#000000" data-layer="A&gt;B"/>',
  '<line x1="1" y1="-2" x2="3" y2="-4" stroke="#000000" data-layer="A>B"/>',
  '<rect x="1" y="2" width="1" height="1"/>',
  '<text fill="#000000" data-font="Arial" data-height="1">a</text>',
  '<image id="z"/>',
  "<stop/>",
  "<use/>",
  "<script>",
  "text",
  "\u00a0",
  "&",
  "<",
  ">",
  '"',
  "🚀",
  "\udfff",
];

const outcome = (run) => {
  try {
    return { pdf: Buffer.from(run()) };
  } catch (error) {
    return { error: `${error.name}: ${error.message}` };
  }
};

export function samePicture(engine, pictures, options = {}) {
  const told = [[], []];

  const [want, got] = [svgToPDF, engine.svgToPDF].map((plot, i) =>
    outcome(() =>
      plot(pictures, {
        ...options,
        ...(options.missing && { missing: (...args) => told[i].push(args) }),
      }),
    ),
  );

  const same = want.pdf && got.pdf ? want.pdf.equals(got.pdf) : want.error === got.error;

  if (!same || JSON.stringify(told[0]) !== JSON.stringify(told[1])) {
    const at = want.pdf && got.pdf ? want.pdf.findIndex((byte, i) => byte !== got.pdf[i]) : 0;

    const shown = ({ pdf, error }) =>
      error ?? pdf.toString("latin1", Math.max(0, at - 60), at + 90);

    return { want: shown(want), got: shown(got), told };
  }

  return { same: true, refused: Boolean(want.error) };
}

// What a caller can hand over that is no list of drawn pictures and options.
function checkCalls(engine, [plain, , every]) {
  const file = new Uint8Array(font);

  const calls = [
    () => [[]],
    () => [""],
    () => [plain],
    () => ["not a picture"],
    () => [[""]],
    () => [["not a picture", plain]],
    () => [new Set([plain])],
    () => [undefined],
    () => [null],
    () => [[undefined]],
    () => [[null]],
    () => [[plain, 5]],
    () => [[{ toString: () => plain }]],
    () => [[Symbol("a")]],
    () => [[plain], null],
    () => [[plain], { title: "" }],
    () => [[plain], { title: 5 }],
    () => [[plain], { title: "()\\\u0000 \udfff\ud800 🚀 \u{10f7ff}" }],
    () => [[plain], { fonts: null }],
    () => [[every], { fonts: [] }],
    () => [[every], { fonts: { Arial: "file" } }],
    () => [[every], { fonts: { Arial: new Uint8Array(3) } }],
    () => [[every], { fonts: { Arial: file.slice(0, 5000) } }],
    () => {
      const gone = file.slice();
      structuredClone(gone, { transfer: [gone.buffer] });

      return [[every], { fonts: { Arial: gone } }];
    },
    () => [[every], { fonts: { Arial: file, "": file, "\ud800": file } }],
    () => [[plain, every], { fonts: { "Courier New Bold": font }, deflate: deflateSync }],
    () => [[plain.replaceAll("Arial", "\ud800")], { fonts: { "\ud800": file } }],
    () => [[plain], { deflate: "zlib" }],
    () => [[plain], { deflate: null, missing: null }],
    () => [[plain], { deflate: () => undefined }],
    () => [[plain], { deflate: () => new Uint8Array() }],
    () => [[plain], { deflate: (bytes) => bytes.fill(65) }],
    () => {
      let turn = 0;

      return [
        [every, every],
        {
          deflate(bytes) {
            if (++turn === 4) throw new TypeError(`No ${bytes.length}`);

            return bytes;
          },
        },
      ];
    },
    () => [
      [every],
      {
        missing(...args) {
          throw new Error(args.join());
        },
      },
    ],
  ];

  for (const [i, make] of calls.entries()) {
    const [want, got] = [svgToPDF, engine.svgToPDF].map((plot) => outcome(() => plot(...make())));
    assert.equal(got.error, want.error, `call ${i}`);
    assert.ok(!want.pdf || want.pdf.equals(got.pdf), `call ${i}`);
  }

  return calls.length;
}

// Small faults that damage at random seldom makes.
function checkFaults(engine, [, , every]) {
  const link = '<rect visibility="hidden" x="1" y="-2" width="3" height="1" data-link="any"';

  const faults = [
    ['href="#i" transform', 'href="#" transform'],
    [/"i"|#i(?=")/g, (id) => id.replace("i", "")],
    [/"g"|#g(?=\))/g, (id) => id.replace("g", "a)")],
    ...["\n", "\r", "\u2028", "\u2029", "a)", "&quot;"].map((id) => [
      /"i"|#i(?=")/g,
      (name) => name.replace("i", id),
    ]),
    [link, link.replace('visibility="hidden"', 'data-paper-sheet=""')],
    [link, link.replace("<rect ", '<rect data-paper-sheet="" ')],
    ['stroke-width="1"', 'stroke-width="1e15"'],
    ['fill="none">', 'fill="none" stroke-width="1e15">'],
    ["rotate(30 1 0)", "skewX(450)"],
  ];

  for (const [from, to] of faults) {
    const picture = every.replace(from, to);
    assert.notEqual(picture, every, String(from));
    const found = samePicture(engine, [every, picture]);
    assert.ok(found.same, JSON.stringify({ from: String(from), to: String(to), ...found }));
  }

  // Long names that lines keep coming back to, and attributes no reader uses, take time in
  // proportion to their length. The wide space has the second reader take the picture.
  const layer = (end) => "L".repeat(1_000_000) + end;
  const line = '<path d="M 0 0 L 1 1" stroke="#000000"/>';
  const other = line.replace("/>", ' data-layer="A"/>');
  const head = every.slice(0, every.indexOf(">") + 1);
  const layered = (name, count) => `<g data-layer="${name}">${(line + other).repeat(count)}</g>`;
  const notes = Array.from({ length: 100_000 }, (_, i) => ` data-n${i}=""`).join("");

  for (const [label, ...bodies] of [
    ["long names", ...["B", "C"].map((end) => layered(layer(end), 4_000))],
    ["attributes", `<g${notes}>${line}</g>`],
  ]) {
    const pictures = bodies.map((body) => `${head}\u2003${body}</svg>`);
    const start = performance.now();
    engine.svgToPDF(pictures);
    const spent = performance.now() - start;
    const found = samePicture(engine, pictures);
    assert.ok(found.same && !found.refused, found.want);
    assert.ok(spent < 2_000, `${Math.round(spent)} ms for ${label}`);
  }

  const refused = samePicture(engine, [`${head}<g${notes}><x/></g></svg>`]);
  assert.ok(refused.same && refused.refused, refused.want);

  // A sheet that can't be drawn ends the file where TypeScript ends it.
  const d = createDrawing({ units: "in" });
  d.layout("A", { paper: "ANSI A" }, () => d.text([1, 2], "Café ✔", { height: 0.25 }));
  const drawing = d.build();

  const [want, got] = [toPDF, engine.toPDF].map((plot) => {
    const told = [];

    const { error } = outcome(() =>
      plot(drawing, {
        layouts: ["A", "zz"],
        fonts: { Arial: font },
        missing: (...args) => told.push(args),
        deflate(bytes) {
          told.push(bytes.length);

          return bytes;
        },
      }),
    );

    assert.ok(error);

    return [error, told];
  });

  assert.ok(want[1].length > 0);
  assert.deepEqual(got, want);
}

export function checkTold(engine, count = 1500, seed = 7) {
  const base = sheets();
  checkFaults(engine, base);
  const calls = checkCalls(engine, base);

  // Numerical Recipes' generator, so a failure can be found again.
  const random = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return Math.floor((seed / 2 ** 32) * n);
  };

  const pick = (list) => list[random(list.length)];

  function damage(svg) {
    const tags = [...svg.matchAll(/<[^<>]*>/g)];
    const fields = [...svg.matchAll(/ [\w:-]+="([^"]*)"/g)];

    // Little may be left of it.
    if (!tags.length || !fields.length) return svg + pick(pieces);
    const field = pick(fields);
    const tag = pick(tags);

    const cut = (match, text) =>
      svg.slice(0, match.index) + text + svg.slice(match.index + match[0].length);

    switch (random(12)) {
      case 0:
      case 1:
      case 2:
        return cut(
          field,
          field[0].replace(/"[^]*"/, () => `"${pick(values)}"`),
        );
      case 3: {
        // One number of a list, or of a lone value.
        const inside = [...field[1].matchAll(/-?[\d.]+/g)];

        if (!inside.length) return cut(field, "");
        const number = pick(inside);
        const start = field.index + field[0].indexOf('"') + 1 + number.index;

        return svg.slice(0, start) + pick(numbers) + svg.slice(start + number[0].length);
      }

      case 4:
        return cut(field, "");
      case 5:
        return cut(field, `${field[0]} ${pick(names)}="${pick(values)}"`);
      case 6:
        return cut(tag, "");
      case 7:
        return cut(tag, tag[0] + pick(pieces));
      case 8:
        return cut(tag, tag[0] + pick(tags)[0]);
      case 9: {
        const at = random(svg.length + 1);

        return svg.slice(0, at) + pick([...pieces, ...values, ""]) + svg.slice(at + random(3));
      }

      case 10:
        return svg.slice(0, random(svg.length));
      default:
        return cut(
          field,
          field[0].replaceAll(" ", () => pick(["\n", "\u3000", "  ", "\u0085"])),
        );
    }
  }

  const modes = [
    {},
    { missing: true },
    { deflate: engine.deflatePDF, title: "A \ud800 & 𝄞" },
    { deflate: deflateSync },
    { deflate: deflateSync, missing: true },
    { fonts: { Arial: font, "Arial Bold": font, "JetBrains Mono": font }, missing: true },
  ];

  const wrong = [];
  let refused = 0;

  for (let i = 0; i < count; i++) {
    let picture = damage(pick(base));

    for (let more = random(4); more === 0; more = random(3)) picture = damage(picture);
    const pictures = random(3) ? [picture] : [pick(base), picture];
    const mode = random(modes.length);
    const found = samePicture(engine, pictures, modes[mode]);

    if (found.refused) refused++;

    if (!found.same) wrong.push({ i, mode, ...found, picture });
  }

  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} of ${count} pictures differ`);

  // Both kinds of answer have to be well covered.
  assert.ok(refused > count / 4 && refused < (count * 3) / 4, `${refused} of ${count} refused`);

  return { calls, count, refused };
}
