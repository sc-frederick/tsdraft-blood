import assert from "node:assert/strict";
import { createDrawing, toSVG, svgToPDF } from "../src/index.ts";
import { createEngine } from "./engine.mjs";

// A fallback could make the output match even with a broken page writer.
// Count only calls that actually returned a complete Blood stream.
const counters = new WeakMap();

export function tracedEngine(call) {
  const trace = { pages: 0 };

  const engine = createEngine((name, ...args) => {
    const result = call(name, ...args);

    if (name === "tsdraft_vectors" && result) trace.pages++;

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
