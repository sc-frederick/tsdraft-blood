import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { createDrawing, toSVG, svgToPDF } from "../src/index.ts";
import { createAdapters } from "./engine.mjs";

// A fallback could make the output match even with a broken page writer.
// Count only calls that actually returned a complete Blood stream.
const counters = new WeakMap();

export function tracedEngine(call) {
  const trace = { pages: 0, documents: 0 };

  const engine = createAdapters((name, ...args) => {
    const result = call(name, ...args);

    if (name === "tsdraft_vectors" && result) trace.pages++;

    if (name === "tsdraft_plot" && result?.length > 4) trace.documents++;

    return result;
  });

  counters.set(engine, trace);

  return engine;
}

export function countPages(engine) {
  return counters.get(engine)?.pages;
}

export function checkPage(engine) {
  const plan = createDrawing({ units: "in" });
  plan.layout("A", { paper: "ANSI A" }, () => plan.line([0, 0], [1, 1]));
  const sheet = toSVG(plan.build(), { layout: "A" });
  const picture = (part) => sheet.replace(/<line [^>]*\/>/, () => part);
  const clip = '<clipPath id="rect"><rect x="1" y="2" width="3" height="4"/></clipPath>';
  const line = '<line x1="1" y1="1" x2="4" y2="7" stroke="#123456" stroke-width="0.0125"/>';

  const text = (face, value, style = "") =>
    `<text data-layer="L&amp;∆" fill="#0102fF" data-height=".2" data-font="${face}"${style}>${value}</text>`;

  const examples = [
    clip + `<g clip-path="url(#rect)" data-layer="X">${line}${line}</g>${line}`,
    text("Arial", "6&quot; &amp; Café → Ø ∅ Δ – 🐈️ &#10;你好", ' textLength="4"'),
    text("Courier New", "ABC", ' font-weight="bold" transform="rotate(30 1 0)"'),
    text("Times New Roman", "Δ∆"),
    text("Other", "a".repeat(32769)),
    '<g transform="matrix(2 0 1 2 .5 .25)"><ellipse cx=".5" cy=".5" rx="8" ry="2" stroke="#ff0000"/></g>',
    '<g data-layer="B" fill="#789abc" stroke="#000000"><path fill-rule="evenodd" d="M 1 1 C 0 2 -1 1 0 3 L 4 2 Z"/></g>',
    '<g data-leader="1&quot; DIA&#10;TYP">' + line + "</g>",
    '<path d="M .934828 -.234729 A .419207 .458426 222.8054 1 0 -.491715 .888062" stroke="#123456"/>',
    '<circle cx="1" cy="3" r=".5" stroke="currentColor" data-thinnest=""/>',
    '<g data-layer="B">' + line + text("Arial", "?✔") + "</g>",
  ].map(picture);

  function check(pages, expected, label) {
    const regular = [];
    const accelerated = [];
    const before = countPages(engine);
    const got = engine.svgToPDF(pages, { missing: (...args) => accelerated.push(args) });
    const want = svgToPDF(pages, { missing: (...args) => regular.push(args) });
    assert.deepEqual(got, want, label);
    assert.deepEqual(accelerated, regular, label + " missing");

    if (before !== undefined) assert.equal(countPages(engine) - before, expected, label + " calls");
  }

  check(examples, examples.length, "native vector features");

  const trace = counters.get(engine);
  const before = trace?.documents;
  const title = "A & B — 𝄞";
  const full = engine.svgToPDF(examples, { title });
  assert.deepEqual(full, svgToPDF(examples, { title }));
  const compressed = engine.svgToPDF(examples, { title, deflate: engine.deflatePDF });

  const expected = svgToPDF(examples, {
    title,
    deflate(raw) {
      const stream = engine.deflatePDF(raw);
      assert.deepEqual(inflateSync(stream), Buffer.from(raw));

      return stream;
    },
  });

  assert.deepEqual(compressed, expected);

  if (trace) assert.equal(trace.documents - before, 2, "both complete documents written by Blood");

  const file = readFileSync(
    new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
  );

  const embedded = [picture(text("Arial", "ø Ø ∅ ± ∆")), picture(text("JetBrains Mono", "Båse"))];
  const fonts = { Arial: file, "JetBrains Mono": file, "unused∑": new Uint8Array(0) };

  for (const deflate of [undefined, engine.deflatePDF]) {
    const options = { fonts, title, deflate };
    const reference = svgToPDF(embedded, options);
    assert.ok(Buffer.from(reference).includes("/Subtype /Type0"));
    const previous = trace?.documents;
    assert.deepEqual(engine.svgToPDF(embedded, options), reference);

    if (trace) assert.equal(trace.documents, previous + 1, "font table written by Blood");
  }

  // A map can load a file lazily. Probing the fast path must not read it.
  let loaded = 0;

  const lazy = {
    get Arial() {
      loaded++;

      return file;
    },
  };

  const previous = trace?.documents;
  assert.deepEqual(
    engine.svgToPDF([embedded[0]], { fonts: lazy }),
    svgToPDF([embedded[0]], { fonts }),
  );
  assert.equal(loaded, 1);

  if (trace) assert.equal(trace.documents, previous);
  const bytes = new Uint8Array(131071);
  let seed = 1842;

  for (let i = 0; i < bytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    bytes[i] = seed >>> 24;
  }

  for (const level of [0, 1, 3, 5, 6, 9]) {
    for (const sample of [bytes.subarray(0, 0), bytes.subarray(15, 16), bytes]) {
      const encoded = engine.deflatePDF(sample, level);
      assert.deepEqual(inflateSync(encoded), Buffer.from(sample));
    }
  }

  for (const level of [-1, 1.5, NaN, 10])
    assert.throws(() => engine.deflatePDF(bytes, level), RangeError);

  const inherited = Object.create({ title });
  assert.deepEqual(engine.svgToPDF(examples, inherited), full);
  let reads = 0;

  const withGetter = {
    get title() {
      reads++;

      return title;
    },
  };

  assert.deepEqual(engine.svgToPDF(examples, withGetter), full);
  assert.equal(reads, 1);

  const opacity = picture(`<g opacity="0.25">${text("Arial", "A∆")}${line}</g>`);
  check([examples[1], opacity, examples[1]], 2, "shared resources across a declined page");
  check([picture(line + text("Arial", "x\uD800"))], 0, "unpaired surrogate");

  for (const part of [
    '<g stroke-width="-1"/>',
    '<rect x="1" y="2" height="3"/>',
    '<g transform="turn(1)"/>',
    '<g clip-path="url(#missing)"></g>',
    line.replace("#123456", "unknown"),
    line.replace('x2="4"', 'x2="4e"'),
    line.replace('x2="4"', 'x2="-"'),
    line.replace('x2="4"', 'x2="."'),
    '<text fill="#ffffff">no height</text>',
    text("Arial", "&bogus;"),
    clip.replace('width="3"', 'width="3" transform="scale(2)"'),
    line.replace("/>", "></line>"),
    '<text data-height="1" data-font="Arial"><g/></text>',
    "<g>",
  ]) {
    const pages = [sheet, picture(part)];
    assert.throws(
      () => svgToPDF(pages),
      (error) => {
        assert.throws(() => engine.svgToPDF(pages), { name: error.name, message: error.message });

        return true;
      },
    );
  }
}
