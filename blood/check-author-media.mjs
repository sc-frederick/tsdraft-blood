// Check make() in isolation. The author adapter adds the shared entity
// options only after a successful reply.
import assert from "node:assert/strict";
import { createDrawing } from "../src/index.ts";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const origin = [0, 0];

const square = [
  [0, 0],
  [3, 0],
  [3, 3],
  [0, 3],
];

const bow = [
  [0, 0],
  [3, 3],
  [3, 0],
  [0, 3],
];

const sized = { pixels: [4000, 3000], width: 400 };
const sheet = { pageSize: [36, 24] };

function reference({ op, dxf, layer, args, options }) {
  const d = createDrawing({ units: "in", dxf });
  d.layer(layer, {}, () => d[op](...args, options));
  const { id: _id, color: _color, ...entity } = d.build().entities[0];

  return entity;
}

export function checkAuthorMedia(call) {
  let made = 0,
    refused = 0,
    retries = 0;

  function invoke(input) {
    const bytes = requestBytes(
      (...args) => {
        const data = call(...args);

        if (data?.length === 4) retries++;

        return data;
      },
      "tsdraft_author",
      encoder.encode(input),
      96,
      32 << 20,
    );

    if (bytes?.length) return JSON.parse(decoder.decode(bytes));
  }

  function compare(op, args, options = {}, dxf = "R2018") {
    const request = { op, dxf, layer: "Media", args, options };
    const input = JSON.stringify(request, (_, v) => (Object.is(v, -0) ? JSON.rawJSON("-0") : v));
    const label = input.slice(0, 330);
    let expected;

    try {
      expected = reference(request);
    } catch (error) {
      assert.equal(error.name, "DrawingError", label);
    }

    const result = invoke(input);
    assert.deepEqual(result, expected, label);

    if (expected === undefined) refused++;
    else made++;

    return result;
  }

  const image = (options = {}, at = origin, path = "images/a.png") =>
    compare("image", [path, at], { ...sized, ...options });

  const page = (options = {}, at = origin, path = "refs/arch.pdf") =>
    compare("underlay", [path, at], { ...sheet, ...options });

  assert.equal(image().height, 300);
  image({ rotation: -Number.MIN_VALUE }, [Number.MIN_VALUE, -1e-305]);
  page({ rotation: 0.0000001, scale: 1e-6 }, [-Number.MIN_VALUE, 1e-305]);
  compare("image", ["a.png", origin], {});
  compare("underlay", ["a.pdf", origin], {});
  compare("image", ["a.png", origin], { pixels: [1, 2] });
  compare("image", ["a.png", origin], { width: 1 });
  compare("wipeout", [
    [
      [-1e-300, 1e-300],
      [5, 0],
      [0, 1],
    ],
  ]);
  assert.equal(page({ scale: 1 }).scale, 1);
  compare("wipeout", [square], { id: "cover", color: 2 });
  compare("wipeout", [square], {}, "R12");
  compare("image", ["a.png", origin], sized, "R12");
  compare("underlay", ["a.pdf", origin], sheet, "R12");

  for (const points of [
    null,
    {},
    [],
    [
      [1, 2],
      [3, 4],
    ],
    [
      [0, 0],
      [1, 1],
      [2, 2],
    ],
    [
      [0, 0],
      [0, 0],
      [0, 0],
    ],
    [
      [0, 0],
      [1, 0],
      [0, 5e-7],
    ],
    [
      [0, 0],
      [1, 0],
      [0, 5.1e-7],
    ],
    bow,
    [...square, origin],
    [origin, ...square, origin, origin],
    [...square, [3, 0]],
    [[1e100, 0], ...square],
    [
      [-0, 0],
      [1, -0],
      [0, 1],
    ],
    [[1, 2, 3], ...square],
    [null, ...square],
  ]) {
    compare("wipeout", [points]);
  }

  // The author skips pairwise crossings only above 4096 input corners.
  for (const n of [4096, 4097]) compare("wipeout", [[...bow, ...Array(n - 4).fill(origin)]]);

  image({
    pixels: [31, 45],
    width: 4.1,
    height: 2.2,
    rotation: -399,
    transparent: true,
    clip: square,
    invertClip: true,
    id: "img",
    color: 4,
  });
  page({
    page: "2",
    scale: 48,
    rotation: 90,
    clip: square,
    invertClip: true,
    fade: 80,
    contrast: 20,
    monochrome: true,
    on: false,
  });
  page(
    {
      page: "1",
      rotation: -0,
      fade: -0,
      contrast: 100,
      on: true,
      monochrome: false,
      invertClip: false,
    },
    [-0, 2],
  );
  image(
    {
      rotation: -0,
      clip: [
        [-0, -0],
        [1, 2],
      ],
      transparent: false,
      invertClip: false,
    },
    [-0, 1],
  );

  for (const path of [
    "",
    "/abs",
    "\\network",
    "C:\\a",
    "a?b",
    "|",
    "file\u0000x",
    "x\n",
    "bad\u007f",
    "\ue803",
    "😀",
    "a\\M+1010f",
    "b\\m+5AbCd",
    "b\\m+6AbCd",
    "ref\\U+0041",
    "../新しい\\Ä",
    1,
    null,
  ]) {
    image({}, origin, path);
    page({}, origin, path);
  }

  for (const n of [32000, 32001]) page({}, origin, "x".repeat(n));

  for (const field of ["invertClip", "transparent", "on", "monochrome"]) {
    for (const value of [false, true, null, "false", 1, {}]) {
      const opts = { [field]: value };

      if (field === "transparent" || field === "invertClip") image(opts);

      if (field !== "transparent") page(opts);
    }
  }

  for (const v of [
    null,
    false,
    [],
    {},
    [1],
    [1, 2, 3],
    [1, "2"],
    [1, null],
    [-1, 0],
    [1, 1.1],
    [2147483647, 1],
    [2147483648, 1],
    [1e-8, 2],
    [1e100, 1],
  ]) {
    image({ pixels: v });
    page({ pageSize: v });
    image({}, v);
    page({}, v);
  }

  for (const value of [
    -1,
    -0,
    1e-16,
    4.99e-7,
    5e-7,
    5.01e-7,
    1e-6,
    0.1,
    2,
    1e95,
    9.9e99,
    1e100,
    1e305,
    "1",
    null,
    false,
    [],
  ]) {
    image({ width: value });
    image({ height: value });
    page({ scale: value });
    image({ rotation: value });
    page({ rotation: value });
  }

  image({ width: 1e-6, pixels: [2147483647, 1] });
  image({ width: 1e99, pixels: [1, 2147483647] });
  page({ scale: 1e98 }, [9e99, 0]);
  page({ pageSize: [1e96, 1e96], scale: 10000 });

  for (const p of [
    "0",
    "01",
    "-1",
    "+1",
    "1.5",
    "1 ",
    "1\n",
    "2147483647",
    "2147483648",
    "12345678901",
    2,
    null,
    "",
  ])
    page({ page: p });

  for (const n of [null, false, "1", -1, 0, 19, 20, 20.5, 80, 81, 100, 101]) {
    page({ fade: n });
    page({ contrast: n });
  }

  for (const clip of [
    null,
    42,
    {},
    [],
    [[1, 2]],
    [
      [1, 0],
      [1, 2],
    ],
    [
      [1, 0],
      [1, 0],
    ],
    [
      [1, 2],
      [3, 4],
    ],
    [
      [0, 0],
      [1e-6, 2],
    ],
    [
      [0, 0],
      [2e-6, 2],
    ],
    [
      [0, 0],
      [1, 1],
      [2, 2],
    ],
    [
      [0, 0],
      [1, 1],
      [1.0000002, 1],
    ],
    [
      [0, 0],
      [5, 0],
      [0, 1],
      [1e100, 2],
    ],
    [...square, ["1", 1]],
    [origin, [2, 3, 4]],
    [origin, null],
    bow,
  ]) {
    image({ clip });
    page({ clip });
  }

  for (const rotation of [0, 45, 90, 270, -360, 12.5, 17 * 360]) {
    image({
      rotation,
      clip: [
        [0, 0],
        [1, 1],
      ],
      width: 1,
      pixels: [1, 1],
    });
    page({
      rotation,
      clip: [
        [0, 0],
        [1, 1],
      ],
    });
  }

  // Use the unrounded placement in the two-corner tolerance check.
  for (const x of [0.0000004, -0.0000004, 0.00000051]) {
    page(
      {
        clip: [
          [1, 0],
          [1.000001, 1],
        ],
      },
      [x, 0],
    );
    image(
      {
        width: 1,
        pixels: [1, 1],
        clip: [
          [1, 0],
          [1.000001, 1],
        ],
      },
      [x, 0],
    );
  }

  let state = 173178;
  const pick = (n) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const pair = () => [pick(500) - 250, pick(500) - 250];

  for (let i = 0; i < 48; i++) {
    const clip = [pair(), pair()];
    const rotation = (pick(3600) - 1800) / 4;
    image(
      { clip, rotation, width: (pick(200) + 1) / 13, pixels: [pick(4000) + 1, pick(2000) + 1] },
      pair(),
    );
    page(
      { clip, rotation, scale: (pick(100) + 1) / 17, contrast: 20 + pick(81), fade: pick(81) },
      pair(),
    );
    compare("wipeout", [[pair(), pair(), pair(), pair()]]);
  }

  assert.ok(made > 100 && refused > 100 && retries > 0);

  return { made, refused, retries };
}
