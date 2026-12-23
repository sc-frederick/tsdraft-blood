// Exercise the make step directly so a fallback cannot hide a bad entity.
import assert from "node:assert/strict";
import { createDrawing } from "../src/index.ts";
import { leaderPicture } from "../src/leaders.ts";
import { LEADER_ATTACHMENTS } from "../src/rules.ts";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const layer = "A-NOTES";
const style = { name: "Notes", textHeight: 1.25, arrowSize: 1, landing: 2, gap: 0.5 };
const base = { style: "NOTES", at: [10, 5], to: [1, 2] };

const fonts = [
  { name: "Wide", font: "Arial", widthFactor: 1.25, obliqueAngle: -12 },
  { name: "Narrow", font: "romans.shx", widthFactor: 0.75 },
];

function builder(definition) {
  const d = createDrawing();

  for (const font of fonts) d.textStyle(font);
  d.leaderStyle(definition);

  return d;
}

export function checkAuthorLeader(call) {
  function make(text, options, overrides = {}, extra = {}) {
    const registered = builder({ ...style, ...overrides }).build();

    const input = JSON.stringify(
      {
        op: "leader",
        dxf: "R2018",
        layer,
        args: [text],
        options,
        leaderStyle: registered.leaderStyles[0],
        textStyles: registered.textStyles,
        ...extra,
      },
      (_, v) => (Object.is(v, -0) ? JSON.rawJSON("-0") : v),
    );

    const bytes = requestBytes(call, "tsdraft_author", encoder.encode(input), 4);

    return bytes && JSON.parse(decoder.decode(bytes));
  }

  function reference(text, options, overrides) {
    const d = builder({ ...style, ...overrides });
    d.layer(layer, () => d.leader(text, options));

    return d.build().entities[0];
  }

  function same(text, fields = {}, overrides = {}) {
    const options = { ...base, ...fields };
    const expected = reference(text, options, overrides);
    const actual = make(text, options, overrides);
    assert.deepStrictEqual(actual, expected, JSON.stringify({ text, options, overrides }));
    assert.deepStrictEqual(Object.keys(actual), Object.keys(expected));

    return actual;
  }

  function invalid(text, fields = {}, overrides = {}) {
    const options = { ...base, ...fields };
    const label = JSON.stringify({ text, options, overrides });
    assert.throws(() => reference(text, options, overrides), label);
    assert.equal(make(text, options, overrides), undefined, label);
  }

  same("A");
  same(["", "  ", "A %%c Ø25", "梁"], {
    to: [
      [2, 0],
      [
        [3, 3],
        [5, 6],
      ],
      [[1, 0]],
    ],
    at: [-0, 5],
    arrowSize: -0,
    landing: -1e-8,
    gap: -0.0000004,
    textStyle: "STANDARD",
    frame: false,
    mask: false,
  });
  same(
    "Steel",
    {
      to: [-0, -5],
      target: "Anchor_2.1-a",
      textStyle: "wIDE",
      textHeight: 1.1,
      shaft: "straight",
      width: 2.2,
      landing: 0,
      arrowSize: 0,
      gap: 0,
      frame: true,
      mask: { offsetFactor: 0.9999999, color: 256 },
      attachment: "middle",
      side: "left",
      verticalAttachment: "line",
      toFarSide: [
        [
          [-2, 0],
          [-3, 5],
        ],
        [8, 9],
      ],
    },
    { scale: 1.25, shaft: "curved" },
  );
  same(
    "Shaft",
    {
      to: [
        [
          [2, 3],
          [3, 4],
          [6, 4],
        ],
      ],
      shaft: "curved",
      mask: true,
      toFarSide: [40, 12],
    },
    { arrowhead: "open", textStyle: "Wide" },
  );
  same("Tiny", { textHeight: 0.000001, arrowSize: 0.0000001, width: 0.000001, gap: 0.000001 });
  same("Scaled", { landing: 0.000001, gap: 0.000001, arrowSize: -1e-7 }, { scale: 0.1 });
  same("A".repeat(4096), {
    mask: {},
    to: [
      [1, 0],
      [2, 5],
    ],
  });

  for (const attachment of LEADER_ATTACHMENTS)
    same(["Top", "Bottom"], { attachment, frame: false }, { frame: true });

  // The far tip may coincide with the *drawn* root even though it is
  // distinct from the anchor. Compute it independently with each font.
  for (const side of ["left", "right", "above", "below"]) {
    for (const choice of [undefined, "narrow", "STANDARD"]) {
      const overrides = { scale: 1.5, textStyle: "Wide", direction: "vertical" };
      const text = ["Two words", "Á é"];

      const options = {
        side,
        width: 12.5,
        attachment: "underline-all",
        verticalAttachment: "line",
        toFarSide: [30, 20],
        ...(choice && { textStyle: choice }),
      };

      const entity = same(text, options, overrides);
      const font = fonts.find((f) => f.name === (entity.textStyle ?? overrides.textStyle));
      const { farConnection } = leaderPicture(entity, { ...style, ...overrides }, font);
      assert.ok(farConnection);
      invalid(text, { ...options, toFarSide: farConnection }, overrides);
      const [x, y] = farConnection;
      invalid(text, { ...options, toFarSide: [[[x + 1e-8, y]]] }, overrides);
      same(text, { ...options, toFarSide: [x + 1e-6, y] }, overrides);
    }
  }

  for (const text of [
    "",
    "  ",
    ["", " "],
    [],
    [null],
    [1],
    ["A", false],
    null,
    1,
    "a\nb",
    "a\\P",
    "b}",
    "{",
    "\u007f",
    "\ue800",
    "🚧",
  ])
    invalid(text);

  for (const at of [null, "1,2", [], [1], [1, 2, 3], [0, null], [0, true], [1e100, 1]])
    invalid("A", { at });

  for (const to of [
    null,
    "1,2",
    [],
    [[]],
    [1],
    [1, 2, 3],
    [[1, null]],
    [[[2, "3"]]],
    [[false, 0]],
    [1, 1e100],
    [10, 5.00000001],
    [
      [
        [2, 3],
        [2.0000001, 3],
        [9, 4],
      ],
    ],
  ])
    invalid("A", { to });

  for (const toFarSide of [
    [],
    [[]],
    [1],
    [true, 2],
    [
      [
        [1, 2],
        [1, 2],
      ],
    ],
  ])
    invalid("A", { toFarSide });

  for (const field of ["arrowSize", "textHeight", "width", "landing", "gap"]) {
    for (const value of [true, false, null, "1", -0.000001, 1e100])
      invalid("A", { [field]: value });
  }

  for (const field of ["width", "textHeight"]) {
    for (const value of [0, -0, 1e-7]) invalid("A", { [field]: value });
  }

  for (const field of ["width", "textHeight", "arrowSize"])
    invalid("A", { [field]: 1e-6 }, { scale: 0.1 });

  for (const field of [
    "target",
    "style",
    "side",
    "attachment",
    "verticalAttachment",
    "shaft",
    "textStyle",
  ]) {
    for (const value of ["", null, 1, "bad/value"]) invalid("A", { [field]: value });
  }

  for (const textStyle of ["Missing", { name: "Inline", font: "Arial" }])
    invalid("A", { textStyle });

  for (const mask of [
    null,
    "true",
    0,
    [],
    { color: false },
    { color: 0 },
    { color: 1.5 },
    { color: 257 },
    { offsetFactor: "1" },
    { offsetFactor: 5.000001 },
    { other: true },
  ])
    invalid("A", { mask });

  for (const frame of [null, 1, "false", {}]) invalid("A", { frame });
  invalid("A", { role: "body" });
  invalid("A", { view: "A" });
  assert.equal(make("A", base, {}, { dxf: "R12" }), undefined);
  assert.equal(make("A", base, {}, { leaderStyle: undefined }), undefined);
  assert.equal(make("A", { ...base, style: "Other" }), undefined);
  assert.equal(make({ block: "Label" }, base), undefined);
  assert.equal(make("A", { ...base, id: "a", color: 3 }).id, undefined);
}
