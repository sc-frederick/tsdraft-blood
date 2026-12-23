import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { FONTS } from "../src/fonts.ts";
import { cliFontsAPI } from "./cli-fonts.mjs";

// Source checks run before the package's dist/ is built. Resolve only the
// two font modules' self-import while loading the unmodified command.
const parents = new Set(
  ["fonts", "font-choice"].map(
    (name) => new URL("../cli/src/" + name + ".ts", import.meta.url).href,
  ),
);

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "tsdraft" && parents.has(context.parentURL)) {
      return { url: new URL("../src/index.ts", import.meta.url).href, shortCircuit: true };
    }

    return next(specifier, context);
  },
});

let reference;

try {
  reference = {
    ...(await import("../cli/src/fonts.ts")),
    ...(await import("../cli/src/font-choice.ts")),
  };
} finally {
  hook.deregister();
}

function names(rows) {
  const encoded = rows.map(({ text }) => Buffer.from(text, "utf16le").swap16());
  const body = 6 + rows.length * 12;
  const data = Buffer.alloc(28 + body + encoded.reduce((sum, b) => sum + b.length, 0));
  data.writeUInt16BE(1, 4);
  data.write("name", 12);
  data.writeUInt32BE(28, 20);
  data.writeUInt16BE(rows.length, 30);
  data.writeUInt16BE(body, 32);
  let offset = 0;
  rows.forEach(({ platform = 3, id = 1, lang = 0x409 }, i) => {
    const pos = 34 + 12 * i;
    data.writeUInt16BE(platform, pos);
    data.writeUInt16BE(lang, pos + 4);
    data.writeUInt16BE(id, pos + 6);
    data.writeUInt16BE(encoded[i].length, pos + 8);
    data.writeUInt16BE(offset, pos + 10);
    encoded[i].copy(data, 28 + body + offset);
    offset += encoded[i].length;
  });

  return data;
}

function caps(height = 731, em = 1000, version = 2) {
  const data = Buffer.alloc(180);
  data.writeUInt16BE(2, 4);
  data.write("head", 12);
  data.writeUInt32BE(64, 20);
  data.write("OS/2", 28);
  data.writeUInt32BE(90, 36);
  data.writeUInt16BE(em, 82);
  data.writeUInt16BE(version, 90);
  data.writeInt16BE(height, 178);

  return data;
}

function metadataCases(check) {
  const shipped = readFileSync(reference.SHIPPED.file);
  const copy = Buffer.concat([Buffer.from([7]), shipped, Buffer.from([1])]);

  const samples = [
    shipped,
    copy.subarray(1, copy.length - 1),
    Uint8Array.from(shipped),
    Buffer.alloc(0),
    Buffer.alloc(5),
    Buffer.alloc(40, 255),
    names([]),
    names([{ text: "" }]),
    names([{ text: "\uFEFF鐵\u0000🚀" }]),
    names([{ text: "\ud800X\udc00" }]),
    names([{ text: "a".repeat(32767) }]),
    names([
      { text: "Mac", platform: 1 },
      { text: "other", id: 3 },
    ]),
    names([
      { text: "日本語", lang: 0x411 },
      { text: "Français", lang: 0x40c },
    ]),
    caps(),
    caps(1200),
    caps(0),
    caps(-200),
    caps(400, 0),
    caps(600, 1024, 1),
  ];

  const multi = names([{ text: "Erste", lang: 0x407 }, { text: "English" }, { text: "English 2" }]);

  for (let i = 0; i <= multi.length; i++) samples.push(multi.subarray(0, i));
  const duplicate = caps();
  duplicate.writeUInt16BE(3, 4);
  duplicate.write("head", 44);
  duplicate.writeUInt32BE(66, 52);
  duplicate.writeUInt16BE(2048, 84);
  samples.push(duplicate);
  const odd = names([{ text: "abc" }]);
  odd.writeUInt16BE(7, 42);
  samples.push(odd);
  const empty = names([{ text: "" }]);
  empty.writeUInt16BE(65535, 44);
  samples.push(empty);
  const cut = names([{ text: "first", lang: 0x40c }, { text: "second" }]);
  cut.writeUInt16BE(65535, 56);
  samples.push(cut);

  for (const path of [
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ]) {
    try {
      samples.push(readFileSync(path));
    } catch {
      /* Optional system fixtures. */
    }
  }

  for (const sample of samples) {
    check("familyName", sample);
    check("capHeight", sample);
  }
}

function decisionCases(check) {
  const bold = { file: "bold.ttf", capHeight: 0.6 };
  const known = new Map();

  for (const [name, info] of Object.entries(FONTS)) {
    const actual = check("projectFace", name, "project/" + info.file, 0.73, bold);
    assert.equal(actual.bold, bold);
    known.set(name, actual);
    check("systemCap", name, name, 0.729, false);
    check("systemCap", name, name, undefined, true);
    check("systemCap", name, "Other", 0.683594, true);
    check("systemCap", name, "Other", undefined, false);
  }

  check("systemCap", "Unlisted", "Unlisted", 0.7, false);
  check("systemCap", "Unlisted", "Alternative", 0.88751, true);
  check("systemCap", "Arial", "Alternate", 1531 / 2003, false);
  check("projectFace", "Substitute", "other.ttf", 1531 / 2003, undefined);
  check("projectFace", "Custom 🚀", "annotation.ttf", 0.7, undefined);
  const face = (family, name) => ({ family, face: name, file: name + ".ttf", capHeight: 0.671 });
  known.set("A", face('&<">', "A1"));
  known.set("B", face('&<">', "B1"));
  known.set("__proto__", face("monospace", "prototype"));
  known.set("Arial Bold", face("other", "bold replacement"));
  known.set("empty", face("", "empty"));
  known.set("repeat", face('&&<<>>""&', "repeat escape"));
  const keys = [...known.keys(), "Unknown", "empty", "A"];

  const all = [...known.values()]
    .map(
      ({ family }) =>
        ' font-family="' +
        family.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;") +
        '"',
    )
    .join("\n");

  for (const svg of [
    "",
    all,
    ' font-family="monospace"',
    ' font-family="&amp;&lt;&quot;>"',
    'font-family="monospace"',
    ' font-family=" font-family="other"',
    ' font-family=""',
    ' font-family="unfinished',
    "🚀".repeat(25000) + all,
  ]) {
    const selected = check("pictureFaces", svg, known);
    const expected = reference.pictureFaces(svg, known);
    selected.forEach((face, i) => assert.equal(face, expected[i]));
    check("pngFonts", keys, svg, known);
  }

  const aliases = new Map([["alias", face(FONTS.Arial.family, "Arial substitute")]]);
  check("pngFonts", ["Arial", "alias", "txt.shx"], all, aliases);
  aliases.set("Arial", face("not present", "override"));
  check("pngFonts", ["Arial", "alias"], all, aliases);
  check("pngFonts", [], all, new Map());
  check("pdfFiles", known);
  check("pdfFiles", new Map());

  const many = new Map(
    Array.from({ length: 2000 }, (_, i) => [
      "Font" + i,
      { ...face("Family" + i, "Font" + i), bold },
    ]),
  );

  check("pdfFiles", many);
}

function fallbackCases(call) {
  const api = cliFontsAPI(call);
  let reads = 0;

  const item = {
    get family() {
      reads++;

      return "abc";
    },
  };

  const known = new Map([["X", item]]);
  assert.equal(api.pictureFaces(' font-family="abc"', known, reference.pictureFaces)[0], item);
  assert.equal(reads, 1);

  const original = {
    get file() {
      reads++;

      return "a.ttf";
    },
  };

  assert.deepEqual(api.pdfFiles(new Map([["test", original]]), reference.pdfFiles), {
    test: "a.ttf",
  });
  assert.equal(reads, 2);
  const names = Array(2);
  names[1] = "Arial";
  assert.deepEqual(
    api.pngFonts(names, "", new Map(), reference.pngFonts),
    reference.pngFonts(names, "", new Map()),
  );
  const special = new Map();
  special.values = () => [item];
  assert.equal(api.pictureFaces(' font-family="abc"', special, reference.pictureFaces)[0], item);
  assert.equal(reads, 3);
  const custom = Buffer.alloc(32);
  Object.defineProperty(custom, "byteLength", {
    get() {
      reads++;

      return 32;
    },
  });
  assert.equal(api.familyName(custom, reference.familyName), undefined);
  assert.equal(reads, 4);
}

export function checkCliFonts(call) {
  let replies = 0,
    retries = 0;

  const modes = new Set();

  const api = cliFontsAPI((symbol, input, ...args) => {
    assert.equal(symbol, "tsdraft_cli_fonts");
    const reply = call(symbol, input, ...args);

    if (reply?.length === 4) retries++;
    else if (reply?.length) {
      replies++;
      modes.add(input[0]);
    }

    return reply;
  });

  function check(name, ...args) {
    const expected = reference[name](...args);
    const before = replies;
    const actual = api[name](...args, () => assert.fail(name + " declined"));
    assert.equal(replies, before + 1, name + " must complete in Blood");
    assert.deepEqual(actual, expected, name + " #" + replies);

    return actual;
  }

  metadataCases(check);
  decisionCases(check);
  assert.equal(modes.size, 7);
  assert.ok(retries > 0);
  fallbackCases(() => assert.fail("Observable input sent to Blood"));
  const fallback = cliFontsAPI(() => undefined);
  const bytes = names([{ text: "fallback" }]);
  assert.equal(fallback.familyName(bytes, reference.familyName), "fallback");
  assert.deepEqual(
    fallback.pngFonts(["X"], "", new Map(), reference.pngFonts),
    reference.pngFonts(["X"], "", new Map()),
  );

  return replies;
}
