// Pictures and the PNGs resvg makes of them with the shipped font alone, so
// that they are the same on every machine.
import { readFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { toPNG } from "../../../cli/src/png.ts";
import kitchen from "../../../examples/outdoor-kitchen.ts";
import permit from "../../../examples/plan-set/set.ts";
import shower from "../../../examples/shower/shower.ts";
import site from "../../../examples/site-plan.ts";
import { input, save, tsdraft } from "../save.mjs";

const { toSVG } = tsdraft;

async function picture(name, svg, width = 1600) {
  const sheet = svg.includes(" data-layout=");
  const { png, coverage } = await toPNG(svg, width, new Map(), sheet);
  input(`png/${name}.svg`, svg);
  input(`png/${name}-${width}.png`, png);
  if (sheet) save(`png/${name}.json`, coverage);
}

await picture("site-plan", toSVG(site));
await picture("site-sheet", toSVG(site, { layout: site.layouts[0].name }));
await picture("kitchen", toSVG(kitchen), 900);
await picture("shower", toSVG(shower, { layout: "P-1" }));
for (const layout of ["A-301", "E-101", "G-001"]) await picture(layout, toSVG(permit, { layout }));

const head =
  '<svg xmlns="http://www.w3.org/2000/svg" data-picture="3" viewBox="0 -24 36 24" data-layout="T" data-paper="ARCH D">\n' +
  '<rect x="0" y="-24" width="36" height="24" fill="#ffffff" data-paper-sheet=""/>\n' +
  '<g transform="scale(1 -1)" fill="none" stroke-width="0.009843" stroke-linecap="round" stroke-linejoin="round">\n';
const sheet = (name, body) => picture(name, head + body + "</g></svg>\n", 800);

function chunk(kind, body) {
  const data = Buffer.concat([Buffer.from(kind), body]);
  const out = Buffer.alloc(8);
  out.writeUInt32BE(body.length, 0);
  out.writeUInt32BE(crc32(data), 4);

  return Buffer.concat([out.subarray(0, 4), data, out.subarray(4)]);
}

/** An RGBA PNG of what `at` gives for each pixel. */
function png(width, height, at) {
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) rows.set(at(x, y), y * (width * 4 + 1) + 1 + x * 4);
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  size.set([8, 6, 0, 0, 0], 8);

  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", size),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const image = (id, kind, data) =>
  `<image id="${id}" width="1" height="1" preserveAspectRatio="none" href="data:image/${kind};base64,${data.toString("base64")}"/>`;
const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAoADwDASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAQH/8QAFhABAQEAAAAAAAAAAAAAAAAAABNh/8QAFwEBAQEBAAAAAAAAAAAAAAAAAAcEBv/EABoRAAIDAQEAAAAAAAAAAAAAAAAVFFFhAgP/2gAMAwEAAhEDEQA/AM0oURU0prGowuLPS2hRFTSmijAz0toURU0poowM9LaFEVNKaKMDPSKmlNRUKKgownTTS2mlNRUKCjA00tppTUVCgowNNLaaU1FQoKMDTSOpUFDjedHCSO7FSoEbzoSO7FSoEbzoSO7FSoEbzoSO7P/Z", "base64");
const disc = png(300, 200, (x, y) => [0, 128, 0, Math.hypot(x - 150, y - 100) < 80 ? 128 : 0]);
await sheet(
  "images",
  `<defs>${image("g", "jpeg", jpeg)}${image("d", "png", disc)}</defs>
<rect x="0" y="0" width="36" height="12" fill="#ffcc88"/>
<use href="#g" transform="matrix(9 0 0 -6 1 23)"/><use href="#d" transform="matrix(9 3 2 -6 21 20)"/>
<use href="#d" transform="matrix(12 0 0 -8 1 11)"/>
<g opacity="0.4"><use href="#g" transform="matrix(8 0 0 -6 26 11)"/></g>
<clipPath id="k"><path d="M 14 1 L 25 1 L 19 9 Z M 17 2 L 21 2 L 19 5 Z" clip-rule="evenodd"/></clipPath>
<g clip-path="url(#k)"><use href="#g" transform="matrix(12 0 0 -9 14 10)"/></g>`,
);

const stops = (...list) =>
  list.map(([at, color]) => `<stop offset="${at}" stop-color="${color}"/>`).join("");
await sheet(
  "gradients",
  `<defs><linearGradient id="a" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="0" spreadMethod="pad" gradientTransform="matrix(10 5 -5 10 2 4)">${stops([0, "#ff0000"], [0.3, "#00ff00"], [1, "#0000ff"])}</linearGradient><radialGradient id="b" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" spreadMethod="pad" gradientTransform="matrix(8 0 0 5 26 12)">${stops([0, "#ffffff"], [1, "#203040"])}</radialGradient></defs>
<path d="M 1 1 L 15 1 L 15 23 L 1 23 Z M 5 5 L 10 5 L 10 15 L 5 15 Z" fill="url(#a)" fill-rule="evenodd" stroke="none"/>
<path d="M 18 12 A 8 9 0 1 1 34 12 A 8 9 0 1 1 18 12 Z" fill="url(#b)" fill-rule="evenodd" stroke="#000000"/>`,
);

const spokes = Array.from({ length: 72 }, (_, i) => {
  const turn = (i * Math.PI) / 36;

  return `<line x1="0" y1="0" x2="${(40 * Math.cos(turn)).toFixed(6)}" y2="${(40 * Math.sin(turn)).toFixed(6)}" stroke="#aa0000" stroke-width="0.02"/>`;
}).join("");
await sheet(
  "clips",
  `<clipPath id="r"><rect x="2.03" y="2.01" width="14.5" height="19.7"/></clipPath><clipPath id="q"><path d="M 5 5 L 30 8 L 12 22 Z"/></clipPath>
<g clip-path="url(#r)"><g transform="translate(9 12) rotate(20) scale(0.5)" stroke-width="0.019686">${spokes}</g><g clip-path="url(#q)"><rect x="0" y="0" width="36" height="24" fill="#88ccff"/></g></g>
<g opacity="0.35"><circle cx="24" cy="12" r="7" fill="#008800" stroke="#000000" stroke-width="0.5"/><circle cx="28" cy="12" r="7" fill="#880088"/></g>
<g clip-path="url(#q)"><polyline points="0,0 36,24 0,24 36,0" stroke="#000000" stroke-width="0.3"/></g>
<path d="M 1 1 A 900000 900000 0 0 1 35 23" stroke="#ff0000" stroke-width="0.05"/>`,
);

const text = (y, value, more = "") =>
  `<text transform="translate(1 ${y}) scale(1 -1)"${more} font-size="1.2" font-family="Arial, Helvetica, sans-serif" data-height="0.9" xml:space="preserve" fill="#000000" stroke="none" data-font="Arial">${value}</text>`;
await sheet(
  "text",
  text(22, "ÀÉÎÕÜ ñç ½ ° ± Ø — “q” 1&quot; &lt;&amp;&gt;") +
    text(20, "HELD TO A LENGTH", ' textLength="30" lengthAdjust="spacingAndGlyphs"') +
    text(18, "Bold", ' font-weight="bold"') +
    text(16, "∅ € ∑ Ω Ж 漢") +
    text(14, "a  b&#9;c") +
    '<text transform="translate(3 4) rotate(30) scale(1 -1) skewX(-15)" font-size="1" font-family="x" data-height="0.4" xml:space="preserve" fill="#0000ff" stroke="none" data-font="x">SMALL OBLIQUE TEXT 0123456789</text>',
);

const pen = (y, more) =>
  `<polyline points="5,${y} 20,${y + 12} 24,${y} 60,${y + 2} 61,${y + 9} 90,${y + 1}" stroke="currentColor" stroke-width="9" vector-effect="non-scaling-stroke"${more}/>`;
await picture(
  "pens",
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -60 100 60">
<g transform="scale(1 -1)" fill="none" stroke-width="1" vector-effect="non-scaling-stroke">
${pen(5, "")}${pen(22, ' stroke-linecap="round"')}${pen(39, ' stroke-linecap="round" stroke-linejoin="round"')}
<path d="M 70 40 L 90 40 L 80 55 Z" stroke="#ff00ff" stroke-width="5"/><path d="M 95 50 L 95 50" stroke="#ffff00" stroke-width="12" stroke-linecap="round"/>
</g>
</svg>
`,
  800,
);

// What an edit erases and moves, as src/edit/changes.ts marks it.
const changes = readFileSync(new URL("../../../src/edit/changes.ts", import.meta.url), "utf8");
const [, lines] = /const STYLE =([\s\S]*?);\n\n/.exec(changes);
const style = Array.from(lines.matchAll(/"(?:[^"\\]|\\.)*"/g), ([part]) => JSON.parse(part)).join("");
await picture(
  "changes",
  head.replace("\n<rect", style + "\n<rect") +
    `<g class="tsdraft-erased" stroke-dasharray="0.5 0.25" data-change="erased"><line x1="1" y1="2" x2="30" y2="9" stroke="#0000ff" stroke-width="0.08"/><path d="M 3 12 A 5 5 0 0 0 13 12 L 13 20 L 3 20 Z" fill="#00ff00" stroke="none" stroke-width="0.05"/><text transform="translate(15 20) scale(1 -1)" font-size="1.2" font-family="Arial" data-height="0.9" fill="#000000" stroke="none" data-font="Arial">ERASED</text></g>
<g class="tsdraft-moved-from" stroke-dasharray="1 0.5" data-change="moved-from"><g transform="translate(20 4) scale(0.5)"><circle cx="8" cy="12" r="7" stroke="#ff00ff" stroke-width="0.2"/></g><polyline points="16,16 30,16 30,22" stroke="#000000" stroke-width="0.06"/></g>
<g opacity="0.3"><line x1="1" y1="23" x2="35" y2="1" stroke="#000000" stroke-width="0.05"/></g></g></svg>
`,
  800,
);
