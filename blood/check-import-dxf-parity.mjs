// Compare the CLI and Wasm directly with the reference reader. Only
// fallback tests call the public engine, so a native refusal stays visible.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDrawing, readDXF, toDWG } from "../src/index.ts";
import { createAdapters } from "./engine.mjs";
import { readOptionsSnapshot, readSnapshot } from "./read-model.mjs";
import { readObject } from "./read-objects.mjs";
import { wasmEngine } from "./wasm.mjs";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const wasm = process.argv[3] ?? join(import.meta.dirname, "dist/tsdraft.wasm");
const call = await wasmEngine(readFileSync(wasm), (raw) => raw);
const symbol = "tsdraft_import_dxf";
let count = 0;
let objectCount = 0;

async function compare(name, source) {
  const bytes = Buffer.from(source);

  for (const geometry of [false, true]) {
    const label = name + (geometry ? " geometry" : " census");
    const expected = JSON.parse(JSON.stringify(await readDXF(bytes, { geometry })));
    const args = ["read-dxf", ...(geometry ? ["--geometry"] : []), "-"];
    const cli = spawnSync(binary, args, { input: bytes, encoding: "utf8" });
    assert.equal(cli.status, 0, label + " " + (cli.error?.message ?? cli.stderr));
    assert.deepEqual(JSON.parse(cli.stdout), expected, label + " CLI");
    const snapshot = readSnapshot(call, symbol, bytes, geometry);
    assert.ok(snapshot, label + " refused by Wasm");
    assert.deepEqual(JSON.parse(snapshot), expected, label + " Wasm");
    const options = readOptionsSnapshot(call, symbol, bytes, { geometry });
    assert.ok(options, label + " options refused by Wasm");
    assert.deepEqual(JSON.parse(options), expected, label + " Wasm options");
    count++;
  }
}

const groups = (...pairs) => pairs.join("\n") + "\n";

const section = (kind, ...records) =>
  groups(0, "SECTION", 2, kind) + records.join("") + groups(0, "ENDSEC");

const drawing = (...records) => section("ENTITIES", ...records) + groups(0, "EOF");
const text = (value) => groups(0, "TEXT", 10, 0, 20, 0, 40, 1, 1, value);
const line = (id) => groups(0, "LINE", 5, id, 330, "A", 10, 0, 20, 1, 11, 2, 21, 3);

// Only a string can override the declared encoding. Its bytes and digest
// still refer to the original UTF-8 input even across a surrogate pair.
const legacy = section(
  "HEADER",
  groups(9, "$ACADVER", 1, "AC1015", 9, "$DWGCODEPAGE", 3, "ANSI_1252"),
);

const namedLayer =
  legacy +
  section("TABLES", groups(0, "TABLE", 2, "LAYER", 0, "LAYER", 2, "Café", 70, 0, 0, "ENDTAB")) +
  groups(0, "EOF");

for (const [name, source] of [
  ["ASCII", legacy + drawing(text("Cafe"))],
  ["non-ASCII", legacy + drawing(text("Café"))],
  ["layer", namedLayer],
  ["split pair", "999\r\n" + "x".repeat((1 << 20) - 6) + "😀\r\n" + namedLayer],
]) {
  const bytes = Buffer.from(source);

  for (const settings of [undefined, { geometry: true }, { geometry: true, fieldText: false }]) {
    const fromString = readObject(call, source, settings);
    const fromBytes = readObject(call, bytes, settings);
    assert.ok(fromString && fromBytes, name + " refused");
    assert.deepEqual(fromString, await readDXF(source, settings), name + " string");
    assert.deepEqual(fromBytes, await readDXF(bytes, settings), name + " bytes");
    assert.equal(fromString.encoding, "utf-8");
    assert.equal(fromBytes.encoding, "windows-1252");
    assert.equal(fromString.sha256, fromBytes.sha256);
    assert.equal(fromString.bytes, bytes.length);

    if (source.endsWith(namedLayer)) {
      assert.equal(fromString.layers[0].name, "Café");
      assert.equal(fromBytes.layers[0].name, "CafÃ©");
    }

    objectCount += 2;
  }
}

// An older binary refuses the flagged length. The host must still read
// the original string, without retrying it as encoded file bytes.
{
  let packet;

  const old = createAdapters((key, data, ...args) => {
    if (key === "tsdraft_dxf_read") return call(key, data, ...args);
    assert.equal(key, symbol + "_with");
    assert.equal(packet, undefined);
    packet = data;

    return undefined;
  });

  assert.deepEqual(await old.readDXF(namedLayer), await readDXF(namedLayer));
  assert.deepEqual(
    Buffer.from(packet),
    Buffer.concat([Buffer.from([2, 0, 0, 128]), Buffer.from("{}" + namedLayer)]),
  );
  const short = call(symbol + "_with", packet, 4, true);
  const required = new DataView(short.buffer, short.byteOffset, 4).getUint32(0, true);
  assert.ok(required > 4);
  assert.equal(call(symbol + "_with", packet, required).length, required);

  const damaged = packet.slice();
  damaged[damaged.indexOf(0xc3)] = 0xff;
  assert.equal(call(symbol + "_with", damaged, required, true), undefined);
  damaged[3] = 0;
  assert.ok(call(symbol + "_with", damaged, required, true));
}

// The same flag must be rejected even on an otherwise valid DWG request.
{
  const file = toDWG(createDrawing().line([0, 0], [1, 2]).build());
  const packet = Buffer.concat([Buffer.from([2, 0, 0, 0]), Buffer.from("{}"), file]);
  assert.ok(call("tsdraft_import_dwg_with", packet, 4, true));
  packet[3] = 128;
  assert.equal(call("tsdraft_import_dwg_with", packet, 4, true), undefined);
}

// A group code is trimmed as decoded text. Numeric values have their
// own whitespace rules. Both passes must agree on the record boundary.
await compare(
  "padded codes, escaped layer names and numeric boundaries",
  drawing(
    groups(
      " -000000",
      "LINE",
      "\v10\t",
      "-0.125",
      "\u300020\u00a0",
      " 1e-6 ",
      "000011",
      1e16,
      "21",
      0.0001,
      8,
      'Café "雪"',
      999,
      "comment",
      311,
      "ff",
    ),
    groups(0, "LINE", 10, "NaN", 20, 2, 11, 4, 21, 1),
    line("C"),
  ),
);

await compare(
  "a second name on a repeated block handle",
  section(
    "TABLES",
    groups(0, "BLOCK_RECORD", 5, "a", 2, "First", 0, "BLOCK_RECORD", 5, "00A", 2, "Next"),
  ) + drawing(groups(0, "INSERT", 2, "Next"), groups(0, "INSERT", 2, "First")),
);

await compare(
  "attribute with a damaged number",
  section(
    "BLOCKS",
    groups(0, "BLOCK", 2, "Labels", 0, "ATTDEF", 2, "NAME", 40, "bad", 0, "ENDBLK"),
  ) + drawing(line("A")),
);

await compare(
  "records outside their sections",
  section("HEADER", groups(0, "VERTEX")) +
    section("CLASSES", groups(0, "IMAGE", 340, "1")) +
    section("TABLES", groups(0, "FIELD", 5, "2")) +
    section(
      "OBJECTS",
      groups(0, "IMAGEDEF", 5, "1", 100, "AcDbRasterImageDef", 1, "path"),
      groups(0, "PDFDEFINITION", 5, "3", 100, "Other", 1, "wrong", 2, "wrong"),
    ) +
    groups(0, "EOF"),
);

await compare(
  "spline counts restricted to the spline subclass",
  drawing(groups(0, "SPLINE", 100, "Other", 74, 2, 11, 1, 21, 2, 11, 3, 21, 4)),
);

await compare(
  "a table dictionary entry with no style object",
  section(
    "ENTITIES",
    groups(0, "ACAD_TABLE", 100, "AcDbTable", 342, "A", 91, 1, 92, 1, 141, 1, 142, 1, 171, 1),
  ) +
    section(
      "OBJECTS",
      groups(0, "DICTIONARY", 5, "1", 3, "ACAD_TABLESTYLE", 350, "2"),
      groups(0, "DICTIONARY", 5, "2", 3, "Missing", 350, "A"),
    ) +
    groups(0, "EOF"),
);

await compare(
  "a definition that resumes after a different subclass",
  section(
    "OBJECTS",
    groups(0, "PDFDEFINITION", 5, "1", 100, "AcDbUnderlayDefinition", 1, "plan.pdf") +
      groups(100, "Other", 2, "wrong", 100, "AcDbUnderlayDefinition", 2, "2"),
  ) + groups(0, "EOF"),
);

// Serialized reference comparisons normalize signed zero. Check its
// exact sign on a live geometry coordinate separately.
const signed = Buffer.from(drawing(groups(0, "LINE", 10, "-0", 20, 1, 11, 2, 21, 3)));
const signedRead = readObject(call, signed, { geometry: true });

assert.deepEqual(signedRead, await readDXF(signed, { geometry: true }));

assert.ok(Object.is(signedRead.model.entities[0].from[0], -0));

for (const record of [
  groups(0, "LINE", 70, "9223372036854775808"),
  groups(0, "LINE", 10, 1e100),
  groups(0, "CIRCLE", 50, 1000001),
  groups(0, "POLYLINE", 0, "VERTEX", 70, "bad", 0, "SEQEND"),
  groups(0, "LINE") + groups(8, "layer").repeat(200001),
]) {
  const input = Buffer.from(drawing(record));

  for (const geometry of [false, true])
    assert.equal(readSnapshot(call, symbol, input, geometry), undefined);
}

const mlineVertex = (x, start) =>
  groups(11, x, 21, 2, 12, 1, 22, 0, 13, 0, 23, 1) +
  groups(74, 2, 41, -3, 41, start, 75, 1, 42, 5, 74, 1, 41, 6, 75, 0);

const multiline = groups(0, "MLINE", 100, "AcDbMline", 71, 3, 72, 2, 73, 2);

await compare(
  "multiline offsets, changes of start and breaks",
  drawing(
    multiline + mlineVertex(2, 3) + mlineVertex(9, 0),
    multiline + mlineVertex(3, 0) + mlineVertex(9, 2),
    multiline + groups(11, 2, 21, 7, 74, 3, 41, 1, 41, 0, 41, 2),
    multiline + groups(210, 1),
    multiline + groups(230, -1) + mlineVertex(2, 3) + mlineVertex(9, 0),
    multiline + groups(11, 2, 21, 7, 74, 2, 41, 1),
    multiline + mlineVertex(3, 0).replace("41\n-3", "75\n0\n41\n-3") + mlineVertex(4, 0),
    groups(0, "MLINE", 73, 9000000, 11, 2, 21, 7, 74, 0),
    line("B"),
  ),
);

await compare(
  "degenerate curves, construction geometry and angular measurements",
  drawing(
    groups(0, "ELLIPSE", 100, "AcDbEllipse", 11, 1, 40, 1.5),
    groups(0, "ELLIPSE", 100, "AcDbEllipse", 11, 0, 21, 0, 40, 1),
    groups(0, "ELLIPSE", 100, "AcDbEllipse", 31, 1, 40, 0.5),
    groups(0, "RAY", 11, 0, 21, 0),
    groups(0, "RAY", 11, 3, 21, 4, 210, 1),
    groups(0, "XLINE", 11, 2, 31, 1),
    groups(0, "POINT", 10, 8, 20, 4, 50, 90, 210, 1, 230, -1),
    groups(0, "DIMENSION", 70, 5, 42, 1e308),
    groups(0, "DIMENSION", 70, 2, 42, -1e308),
    groups(0, "DIMENSION", 70, 2, 42, -1),
    groups(0, "DIMENSION", 70, 5, 42, 1e306),
    line("C"),
  ),
);

const pattern = (n, dashes, ...values) =>
  groups(0, "HATCH", 100, "AcDbHatch", 70, 0, 91, 0, 75, 0, 76, 1, 78, n) +
  groups(53, 45, 43, 0, 44, 0, 45, 0, 46, 1, 79, dashes) +
  values.map((v) => groups(49, v)).join("");

await compare(
  "hatch pattern and dash counts in both directions",
  drawing(
    pattern(0, 0),
    pattern(2, 0),
    pattern(1, 1),
    pattern(1, 0, 2),
    pattern(1, 2, 3, -1),
    pattern(1, 1) + groups(98, 0, 49, 1),
    pattern(1, 0) + groups(98, 0, 53, 30),
    line("D"),
  ),
);

await compare(
  "tilted raster graphics and overflowing PDF clip",
  drawing(
    groups(0, "WIPEOUT", 100, "AcDbWipeout", 31, 1),
    groups(0, "IMAGE", 100, "AcDbRasterImage", 30, -1),
    groups(0, "PDFUNDERLAY", 100, "AcDbUnderlayReference", 230, -1),
    groups(0, "IMAGE", 30, 2, 100, "AcDbRasterImage", 30, 0, 210, 1),
    groups(0, "WIPEOUT", 31, 0, 100, "AcDbWipeout", 31, 1),
    groups(0, "PDFUNDERLAY", 230, -1, 100, "AcDbUnderlayReference", 11, 1, 11, 2, 21, 2),
    groups(
      0,
      "PDFUNDERLAY",
      100,
      "AcDbUnderlayReference",
      41,
      1e308,
      42,
      1e308,
      11,
      1,
      21,
      1,
      11,
      5,
      21,
      5,
    ),
    line("E"),
  ),
);

const table = section(
  "TABLES",
  groups(0, "TABLE", 2, "BLOCK_RECORD", 0, "BLOCK_RECORD", 5, "0a", 2, "*Model_Space", 0, "ENDTAB"),
);

const insert =
  groups(0, "INSERT", 5, "10", 102, "{ACAD_XDICTIONARY", 360, "0D1", 102, "}") +
  groups(2, "B", 10, 1, 20, 3);

const links =
  groups(0, "DICTIONARY", 5, "d1", 3, "ACAD_FILTER", 360, "d2") +
  groups(0, "DICTIONARY", 5, "0d2", 3, "SPATIAL", 350, "d3");

const filter =
  groups(0, "SPATIAL_FILTER", 5, "0D3", 100, "AcDbSpatialFilter") +
  groups(70, 2, 10, 1, 20, 2, 10, 4, 20, 8);

const transform =
  groups(11, 4, 21, 5, 72, 1, 40, 9) +
  [0, -1, 0, 3, 1, 0, 0, 7, 0, 0, 1, 0].map((x) => groups(40, x)).join("");

const sort =
  groups(0, "SORTENTSTABLE", 5, "C1", 330, "FF", 100, "AcDbSortentsTable", 330, "A") +
  groups(331, "10", 5, "F0", 331, "010", 5, "1", 331, "11", 5, "0F0");

const objects = section("OBJECTS", sort) + groups(0, "EOF");

await compare(
  "block draw order without model geometry",
  table.replace("*Model_Space", "B") +
    section(
      "BLOCKS",
      groups(0, "BLOCK", 330, "0A", 2, "B"),
      line("10"),
      line("12"),
      groups(0, "ENDBLK"),
    ) +
    objects,
);

await compare(
  "layout draw order",
  table.replace("*Model_Space", "*Paper_Space") +
    section("ENTITIES", line("12"), line("10"), line("11")) +
    section(
      "OBJECTS",
      groups(0, "LAYOUT", 5, "C2", 100, "AcDbLayout", 1, "Page", 71, 1, 330, "A"),
      sort,
    ) +
    groups(0, "EOF"),
);

await compare("sort table with an unknown owner", section("ENTITIES", line("12")) + objects);

for (const [name, clip] of [
  ["transformed", filter + transform],
  ["disabled", filter + groups(71, 0)],
  ["tilted", filter + groups(210, 0.5)],
  ["duplicate", filter + filter],
  ["polygon", filter.replace("70\n2\n", "70\n3\n") + groups(10, 4, 20, 0)],
]) {
  await compare(
    name + " clip and stable sort",
    table +
      section("ENTITIES", insert, line("011"), line("12")) +
      section("OBJECTS", links, clip, sort) +
      groups(0, "EOF"),
  );
}

const vertex = (x, z, flags = 0) =>
  groups(0, "VERTEX", 70, flags, 10, x, 20, 2, 30, z, 42, x, 40, 3);

const polyline = (flags, z) =>
  groups(0, "POLYLINE", 70, flags, 230, -1, 41, 4) +
  vertex(1, 5) +
  vertex(0, 8, 16) +
  vertex(3, z) +
  groups(0, "SEQEND");

await compare(
  "heavy polylines",
  drawing(polyline(129, 5), polyline(8, 5 + 1e-10), polyline(8, 6), polyline(64, 0)),
);

const hatch = (...edges) =>
  groups(0, "HATCH", 100, "AcDbHatch", 30, 7, 230, -1, 70, 1, 91, 1, 92, 1, 93, edges.length) +
  edges.join("") +
  groups(97, 0, 75, 0);

await compare(
  "edge loops",
  drawing(
    hatch(
      groups(72, 1, 10, 1, 20, 2, 11, 3, 21, 4),
      groups(72, 2, 10, 4, 20, 5, 40, 2, 50, 30, 51, 120, 73, 0),
    ),
    hatch(groups(72, 3, 10, 10, 20, 10, 11, 2, 21, 0, 40, 0.5, 50, 0, 51, 360, 73, 1)),
    hatch(
      groups(72, 4, 94, 2, 73, 1, 74, 0, 95, 6, 96, 3) +
        groups(40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1) +
        groups(10, 1, 20, 2, 42, 1, 10, 3, 20, 4, 42, 2, 10, 5, 20, 6, 42, 1, 97, 0),
    ),
  ),
);

await compare(
  "malformed numbers and counts",
  drawing(
    groups(0, "LINE", 10, "NaN"),
    groups(0, "SPLINE", 71, 15),
    groups(0, "HATCH", 100, "AcDbHatch", 70, 1, 91, 1, 92, "x"),
    groups(0, "VIEWPORT", 67, 1, 41, 1e300, 45, 1e-300),
    line("3"),
  ),
);

await compare(
  "overflow in drawing coordinates",
  drawing(
    groups(0, "WIPEOUT", 100, "AcDbWipeout", 11, 1e308, 22, 1e308, 71, 2, 14, 2, 24, 0),
    groups(0, "DIMENSION", 70, 3, 10, 1e308, 15, 1e308),
    hatch(groups(72, 2, 10, 1e308, 20, 0, 40, 1e308, 50, 0, 51, 90, 73, 1)),
    groups(0, "MULTILEADER", 300, "CONTEXT_DATA{", 290, 0, 296, 1, 46, 1e308, 301, "}"),
    groups(0, "IMAGE", 100, "AcDbRasterImage", 11, 2, 22, 2, 13, 10, 23, 10, 71, 2, 91, 3) +
      groups(14, 6, 24, 1e308, 14, 8, 24, -1e308, 14, 7, 24, 5, 280, 1),
    line("3"),
  ),
);

await compare(
  "damaged vertex and final frame point",
  drawing(
    groups(0, "POLYLINE", 70, 0) + vertex(1, "NaN") + vertex(2, 0) + groups(0, "SEQEND"),
    groups(0, "POLYLINE", 70, 0, 0, "VERTEX", 10, 0, 20, 0) +
      vertex(3, 0) +
      vertex(5, 9, 16) +
      groups(0, "SEQEND"),
  ),
);

await compare(
  "code page fixed by first header",
  Buffer.from(
    section("HEADER", groups(9, "$ACADVER", 1, "AC1015")) +
      section("HEADER", groups(9, "$DWGCODEPAGE", 3, "ANSI_1251")) +
      drawing(text("À")),
    "latin1",
  ),
);

const half = "a".repeat(1 << 19);

await compare(
  "paragraph past the character limit",
  drawing(groups(0, "MTEXT", 3, half, 3, half, 1, "x")),
);

await compare(
  "multibyte line under the character limit",
  section("HEADER", groups(9, "$ACADVER", 1, "AC1032", 9, "$PROJECTNAME", 1, "中".repeat(400000))) +
    drawing(line("A")),
);

await compare("trailing bytes", groups(0, "EOF") + "padding".repeat(128));

await compare(
  "escaped text",
  drawing(text("\\M+18140 \\M+28140 \\M+3B0A1 \\M+4005C \\M+4A140 \\M+58140 \\M+1ABCD")),
);

const upper = Array.from({ length: 128 }, (_, i) => 128 + i);

const pages = [
  "DOS437",
  "DOS850",
  "ANSI_874",
  "ISO8859_1",
  "ISO8859_2",
  "ISO8859_5",
  "ISO8859_7",
  "ISO8859_9",
  "ANSI_1259",
  "unknown",
  ...Array.from({ length: 9 }, (_, i) => "ANSI_" + (1250 + i)),
].map((page) => [page, upper]);

pages.push(
  ["ANSI_932", [0x83, 0x65, 0x83, 0x58, 0x81, 0x40, 0xa1, 0x81]],
  ["ANSI_950", [0xa4, 0xa4, 0x81, 0x40, 0x81, 0x20]],
  ["ANSI_949", [0xb0, 0xa1, 0xc7, 0xd1, 0x81, 0x41]],
  ["ANSI_936", [0xd6, 0xd0, 0x81, 0x30, 0x81, 0x30, 0x90, 0x30, 0x81, 0x30]],
  ["UTF8", [0xe2, 0x82, 0xac, 0xfd]],
);

for (const [page, bytes] of pages) {
  const header = section("HEADER", groups(9, "$ACADVER", 1, "AC1015", 9, "$DWGCODEPAGE", 3, page));
  await compare(
    page,
    Buffer.from(header + drawing(text("a" + String.fromCharCode(...bytes) + "z")), "latin1"),
  );
}

const engine = createAdapters(call);

for (const source of ["AutoCAD Binary DXF\r\n", "0\nSECTION\n2\nENTITIES\n0\nLINE\n10\n"]) {
  const bytes = Buffer.from(source);

  for (const input of [source, bytes]) {
    const options = { geometry: true };
    assert.equal(readObject(call, input, options), undefined);
    const expected = await readDXF(input, options).catch((error) => error);
    assert.equal(expected.name, "ReadError");
    await assert.rejects(engine.readDXF(input, options), {
      name: expected.name,
      message: expected.message,
    });
  }

  const result = spawnSync(binary, ["read-dxf", "--geometry", "-"], {
    input: bytes,
    encoding: "utf8",
  });

  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
}

console.log(count + " DXF reads matched the CLI and both direct Wasm entry points.");

console.log(objectCount + " string and byte reads matched the direct object adapter.");
