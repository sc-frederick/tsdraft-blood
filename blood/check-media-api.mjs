import assert from "node:assert/strict";
import site from "../examples/site-plan.ts";
import * as fills from "../src/fills.ts";
import * as images from "../src/images.ts";
import * as pages from "../src/underlays.ts";
import { mediaAPI } from "./media-api.mjs";

const reference = { ...images, ...pages, ...fills };

const points = [
  [1, 2],
  [5, 10],
  [-4, 10],
  [-4, 4],
];

const image = {
  kind: "image",
  path: "A/Plan.png",
  pixels: [47, 83],
  at: [1.12345678, 2],
  width: 4,
  height: 8,
};

const pdf = {
  kind: "underlay",
  path: "A/Plan.pdf",
  pageSize: [8.5, 11],
  scale: 1.12345678,
  at: [-5, 2],
};

const wipe = { kind: "wipeout", points };

export function checkMediaAPI(call) {
  const hits = new Set();
  let calls = 0;
  let retries = 0;

  const api = mediaAPI((name, bytes, capacity, optional) => {
    assert.equal(name, "tsdraft_media");
    const result = call(name, bytes, capacity, optional);

    if (result?.length === 4) retries++;
    else if (result?.length) {
      hits.add(bytes[0]);
      calls++;
    }

    return result;
  });

  function check(key, ...args) {
    const expected = reference[key](...args);
    const before = calls;
    const actual = api[key](...args);
    assert.deepEqual(actual, expected, key);
    assert.ok(calls > before, key + " must finish in Blood");

    return actual;
  }

  function selected(key, drawing) {
    const expected = Array.from(reference[key](drawing));
    const before = calls;
    const items = Array.from(api[key](drawing));
    assert.equal(items.length, expected.length);
    assert.ok(calls > before, key);
    items.forEach((item, i) => assert.equal(item, expected[i]));

    return items;
  }

  for (const entry of selected("drawingImages", site)) {
    check("imageFrame", entry);
    check("imageCorners", entry);
    check("imageVectors", entry);
  }

  assert.ok(check("imageDefinitions", Array.from(images.drawingImages(site))).length > 0);

  for (const name of [
    "imageDictionaryHandle",
    "rasterVariablesHandle",
    "underlayDictionaryHandle",
    "underlayFrameVariableHandle",
    "wipeoutVariablesHandle",
    "variableDictionaryHandle",
    "wipeoutFrameVariableHandle",
  ])
    check(name);

  for (const path of ["A/Plan.png", "a\\PLAN.png", "Étage/平面.JPG", ""]) {
    for (const key of [
      "imagePathKey",
      "writtenImagePath",
      "underlayPathKey",
      "imageDefinitionHandle",
      "imageReactorHandle",
    ])
      check(key, path);
    check("underlayDefinitionHandle", path, "3");
  }

  const files = [
    "A/Plan.png",
    "A\\Plan.png",
    "B/plan2.jpg",
    "B/Plan.jpg",
    "C/PLAN.gif",
    "file/",
    ".hidden",
  ];

  const pictures = files.map((path, i) => ({ ...image, path, pixels: [i + 1, 13] }));
  const sheets = files.map((path) => ({ ...pdf, path }));
  sheets.push({ ...pdf, page: "2" });

  const sparse = [pdf, image];
  sparse[3] = wipe;

  const drawing = {
    entities: [pictures[0], sheets[0], wipe],
    layouts: [{ entities: [wipe, ...pictures.slice(1), ...sheets.slice(1)] }],
    blocks: [{ entities: sparse }],
  };

  const mutable = { entities: [image, pdf, image] };
  const it = api.drawingImages(mutable);
  assert.equal(it.next().value, image);
  mutable.entities[1] = pictures[0];
  mutable.entities[2] = pdf;
  mutable.entities.push(pictures[1]);
  assert.deepEqual(Array.from(it), pictures.slice(0, 2));
  const all = selected("drawingImages", drawing);
  const underlays = selected("drawingUnderlays", drawing);
  check("wipeoutCount", drawing);
  check("imageDefinitions", all);
  check("underlayDefinitions", new Set(underlays));
  assert.deepEqual(
    api.imageDefinitions(api.drawingImages(drawing)),
    reference.imageDefinitions(all),
  );
  assert.deepEqual(
    api.underlayDefinitions(api.drawingUnderlays(drawing)),
    reference.underlayDefinitions(underlays),
  );

  for (const rotation of [0, -90, 180, 270, 37.125, -271.0123456]) {
    for (const clip of [undefined, points.slice(0, 2), points, [...points, points[0]]]) {
      const picture = { ...image, clip, rotation };
      const page = { ...pdf, clip, rotation, on: false, monochrome: true, invertClip: true };
      const [u, v] = check("imageVectors", picture);
      const [s, t] = check("underlayVectors", page);
      const result = check("imageClip", picture);

      if (clip === points) assert.equal(result.points[0], result.points.at(-1));

      if (clip?.length === 5) assert.notEqual(result.points[0], result.points.at(-1));
      check("wholeImageClip", result.type, result.points, image.pixels);
      check("imageCorners", picture);
      check("imageFrame", picture);
      check("underlayCorners", page);
      check("underlayFrame", page);
      check("underlayFlags", page);
      check("underlayClip", page);
      const pt = check("toImagePixels", image.at, u, v, image.pixels, points[1]);
      check("fromImagePixels", image.at, u, v, image.pixels, pt);
      const inches = check("toPage", pdf.at, s, t, points[2]);
      check("fromPage", pdf.at, s, t, inches);
    }
  }

  check(
    "wholeImageClip",
    1,
    [
      [46.5 + 1e-9, 82.5],
      [-0.5, -0.5],
    ],
    image.pixels,
  );

  for (const frame of [undefined, true, false, "screen"]) check("underlayFrameValue", frame);

  for (const page of [pdf, { ...pdf, page: "3" }]) {
    check("pageOf", page);
    check("missingLines", page);
  }

  check("wipeoutPicture", points);
  check("wipeoutClip", points);

  for (const mask of [
    undefined,
    false,
    true,
    { color: 256, offsetFactor: 1.12345678 },
    { color: 257 },
  ]) {
    check("maskOf", mask);
    check("dimensionMask", { textMask: mask });
  }

  for (const rgb of [
    [255, 34, 67],
    [0, 0, 0],
    [255, 255, 255],
    [2, 190, 19],
  ]) {
    check("rgbNumber", rgb);

    for (const tint of [0, 0.25, 0.7, 1]) check("tintColor", rgb, tint);

    for (const monochrome of [true, false])
      for (const contrast of [20, 75, 100])
        check("underlayColor", rgb, { fade: 25, contrast, monochrome });
  }

  const loops = [{ points, bulges: [0, -1, 0, 0.25] }];
  check("loopBulged", loops[0]);
  check("loopBulged", { bulges: [0, 0.0000001] });

  for (const name of Object.keys(fills.GRADIENT_NAMES)) {
    for (const angle of [0, 45, -37.125])
      for (const centered of [false, true]) {
        const gradient = { name, angle, centered, color: [0, 0, 0], tint: 0.12345678 };
        check("gradientWritten", gradient);
        check("gradientPicture", { loops, gradient });
      }
  }

  const gradient = {
    name: "linear",
    colors: [
      [0, 0, 0],
      [240, 52, 66],
    ],
  };

  check("gradientPicture", {
    loops: [
      {
        points: [
          [0, 0],
          [4, 0],
        ],
        bulges: [1, 1],
      },
    ],
    gradient,
  });
  check("gradientPicture", { loops: [], gradient });
  check("gradientWritten", {
    ...gradient,
    colors: [
      [0, 1, 2],
      [255, 0, -1],
    ],
  });

  const pattern = {
    name: "Lines",
    lines: [{ angle: 30, base: [1, 2], offset: [0, 2], dashes: [2, -1, 0] }],
  };

  const find = api.patternFinder([pattern, { ...pattern, name: "LINES" }]);
  assert.equal(find("lines"), pattern);
  assert.equal(find("missing"), undefined);
  check("hatchLines", { pattern: { name: "lines", scale: 1.5, angle: 15, origin: [0, 2] } }, find);

  function changed(fn) {
    const choice = { name: "Lines", angle: 15, origin: [0, 2] };

    return fn({ pattern: choice }, () => {
      choice.origin[0] = 123;
      choice.angle = 30;
      choice.scale = 2;

      return pattern;
    });
  }

  assert.deepEqual(changed(api.hatchLines), changed(fills.hatchLines));
  const crossed = check("hatchLines", { pattern: { spacing: 0.5, crossed: true, angle: 90 } });
  assert.equal(crossed.lines[0].base, crossed.lines[1].base);

  assert.ok(retries > 0);

  for (let op = 1; op <= 48; op++) assert.ok(hits.has(op), "Missing native operation " + op);

  // A bridge decline must preserve single consumption of callbacks and
  // getters. Iterators outside our control may reuse their yielded value.
  let asked = 0;
  const request = { pattern: { name: "Lines" } };
  const decline = mediaAPI(() => undefined);
  assert.deepEqual(
    decline.hatchLines(request, () => {
      asked++;

      return pattern;
    }),
    fills.hatchLines(request, () => pattern),
  );
  assert.equal(asked, 1);
  let reads = 0;
  assert.deepEqual(
    api.imageVectors({
      ...image,
      get width() {
        reads++;

        return image.width;
      },
    }),
    images.imageVectors(image),
  );
  assert.equal(reads, 1);

  function* filesInTurn() {
    const item = { ...image };

    for (const path of files) {
      item.path = path;
      yield item;
    }
  }

  assert.deepEqual(api.imageDefinitions(filesInTurn()), images.imageDefinitions(filesInTurn()));

  for (const name of ["\ud800", "🧭"])
    assert.equal(api.imageDefinitionHandle(name), images.imageDefinitionHandle(name));
  assert.throws(() => api.imageClip({ ...image, clip: [] }), TypeError);
  assert.throws(() => api.loopBulged(null), TypeError);
  assert.throws(() => api.imagePathKey(1), TypeError);
  assert.throws(() => api.fromPage([0, 1], [1, 0], [0, 1], null), TypeError);
  assert.deepEqual(api.wipeoutPicture([]), fills.wipeoutPicture([]));
  assert.deepEqual(
    api.imageFrame({ ...image, width: NaN }),
    images.imageFrame({ ...image, width: NaN }),
  );
  assert.deepEqual(
    api.toPage([1, 2], [2, 3], [2, 3], [3, 7]),
    pages.toPage([1, 2], [2, 3], [2, 3], [3, 7]),
  );
}
