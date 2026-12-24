// Whole-read sheet discovery. The worker's shared graph is cyclic, while
// the native renderer takes only the attachments each parent declares.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { walkXrefs } from "../cli/src/xref-reads.ts";
import { overLimit } from "../cli/src/xref-hint.ts";
import { createDrawing, layerKey, readDWG, readDXF, toDWG, toDXF } from "../src/index.ts";
import { frameData, frameFile, linkedFrame } from "../test/ole-drawing.ts";

const driver = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/job-xrefs-check"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "sheet proofs ")));
const root = join(cwd, "job");
const host = join(root, "plans/sheet.dxf");
const base = join(root, "parts/base.dxf");
const detail = join(root, "parts/detail.dwg");
const options = { geometry: true, oleObjects: true, olePictures: true };
let checks = 0;

function drawing(length, refs = [], dwg = false) {
  const d = createDrawing({ units: "in" });
  d.line([0, 0], [length, 1]);

  for (const [i, [name, , attach = true]] of refs.entries()) {
    d.xref(name, `ref${i}.dwg`, { attach });
    d.insert(name, [i * 3, 1]);
  }

  if (dwg) return Buffer.from(toDWG(d.build()));
  let text = toDXF(d.build());

  for (const [i, [, target]] of refs.entries()) text = text.replaceAll(`ref${i}.dwg`, () => target);

  return Buffer.from(text);
}

function save(path, bytes) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

function run(read, copies, error) {
  const result = spawnSync(driver, [], {
    cwd,
    env: { PATH: "" },
    input: JSON.stringify({
      root,
      host,
      read,
      copies: copies.map(([source, data]) => ({ source, data: data.toString("base64") })),
    }),
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 64 << 20,
  });

  assert.ifError(result.error);
  checks++;

  if (error) {
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);

    return;
  }

  assert.equal(result.status, 0, result.stderr);

  return JSON.parse(result.stdout);
}

async function compare(read, copies = []) {
  const found = [];
  const pastXrefs = [];
  const edited = new Map(copies);
  const watched = new Set([host, ...edited.keys()]);

  const graph = await walkXrefs(
    host,
    read,
    layerKey,
    async ({ name, found: path }) => {
      watched.add(path);
      const bytes = edited.get(path) ?? readFileSync(path);
      const part = await (/\.dwg$/i.test(path) ? readDWG : readDXF)(bytes, options);

      found.push([name, path]);

      if (edited.has(path) && overLimit(part)) pastXrefs.push(name);

      return { read: part };
    },
    (path) => watched.add(path),
  );

  const byKey = new Map(Object.entries(graph).map(([name, { read }]) => [layerKey(name), read]));

  function tree(parent, chain = []) {
    const children = {};

    for (const ref of parent.xrefs) {
      if (chain.length && ref.overlay) continue;
      const part = byKey.get(layerKey(ref.name));

      if (!part || chain.includes(part)) continue;
      children[ref.name] = { read: part, xrefs: tree(part, [...chain, part]) };
    }

    return children;
  }

  const actual = run(read, copies);
  assert.deepEqual(actual.metadata, { found, pastXrefs });
  assert.deepEqual(actual.xrefs, JSON.parse(JSON.stringify(tree(read))));
  assert.deepEqual(new Set(actual.watch), watched);

  return actual;
}

try {
  const original = drawing(1, [["Base", "../parts/base.dxf", false]]);
  const old = drawing(2, [["Existing", "old.dwg"]]);
  const leaf = drawing(3, [], true);
  save(host, original);
  save(base, old);
  save(join(root, "parts/old.dwg"), leaf);
  save(detail, leaf);
  save(join(root, "plans/detail.dwg"), drawing(15, [], true));

  const read = await readDXF(original, options);
  await compare(read);

  const changed = drawing(4, [
    ["Detail", "missing\\detail.dwg"],
    ["Overlay", "old.dwg", false],
    ["Ledger", "book.dxf"],
  ]);

  const book = join(root, "parts/book.dxf");
  save(book, Buffer.from(frameFile(linkedFrame("costs.xlsx"))));

  const edits = [
    [base, changed],
    [detail, drawing(5, [], true)],
  ];

  const after = await compare(read, edits);
  assert.deepEqual(after.metadata.found, [
    ["Base", base],
    ["Detail", detail],
    ["Ledger", book],
  ]);

  await compare(read, [...edits, [book, Buffer.from(frameFile(frameData()))]]);

  // The caller has already read the edited host. Don't re-read either
  // the old bytes or its copy to choose the host's attachments.
  const newHost = drawing(6, [
    ["One", "../parts/base.dxf"],
    ["Two", "../parts/base.dxf"],
    ["Other", "detail.dwg"],
  ]);

  const revised = await readDXF(newHost, options);
  await compare(revised, [[host, newHost], ...edits]);

  const large = Buffer.from(
    changed.toString().replace(/\nINSERT\r?\n/, "\nINSERT\n70\n1000\n71\n1000\n"),
  );

  assert.ok(overLimit(await readDXF(large, options)));
  const truncated = await compare(revised, [[base, large]]);
  assert.deepEqual(truncated.metadata.pastXrefs, ["One", "Two"]);
  save(base, large);
  assert.deepEqual((await compare(read)).metadata.pastXrefs, []);
  save(base, old);

  const alias = join(root, "parts/other.dxf");
  linkSync(base, alias);
  run(read, [[alias, changed]], /hard link/);
  run(read, [...edits, [alias, changed]], /hard link/);
  run(read, [...edits, ...edits], /Duplicate/);
  run(
    read,
    [[base, Buffer.from("unreadable")]],
    /The file ends after group code "unreadable", with no value/,
  );
  run(read, [[root + "/../job/parts/base.dxf", changed]], /source/);
  run(read, [[join(cwd, "other.dxf"), changed]], /source/);

  const link = join(root, "parts/link.dxf");
  symlinkSync(base, link);
  symlinkSync(join(root, "parts"), join(root, "alias"));
  run(read, [[link, changed]], /source/);
  run(read, [[join(root, "alias/base.dxf"), changed]], /source/);

  const unsafe = drawing(7, [
    ["Symlink", "../parts/link.dxf"],
    ["Directory", "../alias/base.dxf"],
    ["Outside", "../../other.dxf"],
  ]);

  save(join(cwd, "other.dxf"), old);
  const skipped = run(await readDXF(unsafe, options), edits);
  assert.deepEqual(skipped.metadata, { found: [], pastXrefs: [] });
  assert.deepEqual(skipped.xrefs, {});
  assert.deepEqual(readFileSync(host), original);
  assert.deepEqual(readFileSync(base), old);
  assert.deepEqual(readFileSync(detail), leaf);
  console.log(`job xrefs: ${checks} checks`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
