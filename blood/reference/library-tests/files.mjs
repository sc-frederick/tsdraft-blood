// The library test files the drawing track replays.
export const files = `
blocks curves dimensions drawing drawn format gradients grid-figure images
inspect-dimensions inspect-over inspect-scale inspect intent layouts leaders leader-tips linetypes measure
model-colors named-linetypes paragraphs patterns pdf-links pdf-pages pdf place-callouts plan-set point-options
points polylines printed-heights rules shapes shape standard-lint standard tables text-font
truetype underlays unknown-options viewport-notes xrefs
`.trim().split(/\s+/);

// Tests written out in Blood, with the input they make, since it is large and simply made.
// Every test of bounded.test.ts is one too.
export const byHand = {
  intent: ["what the work of a call could not take"],
};

// Cases of our own in library-tests/test/, for what the library's tests leave out. Their Blood tests
// are written by hand, and they are not in the count of the library's.
export const own = ["edit-standard"];
