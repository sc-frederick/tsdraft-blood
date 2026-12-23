// A real stdin/stdout session must retain the operator's reader, even
// after the project changes how that package name resolves.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { createDrawing, dxfEditor, toDXF } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const root = realpathSync(resolve(import.meta.dirname, ".."));
const core = JSON.stringify(pathToFileURL(join(root, "dist/index.js")).href);
const top = realpathSync(mkdtempSync(join(tmpdir(), "mcp reader ")));
const cwd = join(top, "project");
const folder = join(top, "operator reader");
const other = join(top, "other");
const name = "@local/draft";
const link = join(cwd, "node_modules", name);
const env = { PATH: dirname(process.execPath), PRIVATE_VALUE: "omitted" };
const options = { cwd, env, timeout: timeLimit(120000), killSignal: "SIGKILL" };
const save = (path, value) => writeFileSync(join(cwd, path), value);
const file = "nested/part.dwg";
const edit = "move.edit.ts";
const revision = { file: edit, input: "edit-module" };
const host = { file: "host.dxf", xrefs: { Part: file } };

function run(args, status = 0) {
  const r = spawnSync(binary, args, { ...options, encoding: "utf8", input: "" });
  assert.ifError(r.error);
  assert.equal(r.status, status, r.stderr + args.join(" "));

  if (status) {
    assert.ok(r.stderr);
    assert.equal(r.stdout, "");

    return;
  }

  return JSON.parse(r.stdout);
}

async function session(flags, registered, check) {
  const server = spawn(binary, ["mcp", ...flags], options);
  const done = once(server, "close");
  const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
  let id = 0;
  let stderr = "";
  server.stderr.on("data", (chunk) => {
    stderr += chunk;
  });

  async function rpc(method, params = {}) {
    id += 1;
    server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const { value } = await lines.next();
    assert.ok(value, stderr);
    const reply = JSON.parse(value);
    assert.equal(reply.id, id);
    assert.ok(reply.result, value.slice(0, 500));

    return reply.result;
  }

  async function call(tool, args, reject = false) {
    const input = tool === "render" ? { images: 0, timeout: 60000, ...args } : args;
    const reply = await rpc("tools/call", { name: tool, arguments: input });
    const text = reply.content[0].text;
    assert.equal(
      reply.isError,
      reject ? true : undefined,
      JSON.stringify(args) + " " + text.slice(0, 500),
    );

    return reject ? text : JSON.parse(text);
  }

  try {
    const { tools } = await rpc("tools/list");
    assert.deepEqual(
      tools.map((t) => t.name),
      ["render", "shows"],
    );

    for (const tool of tools)
      assert.equal(tool.inputSchema.properties.reader?.type, registered ? "string" : undefined);
    await check(call);
    await rpc("ping");
    server.stdin.end();
    assert.deepEqual(await done, [0, null], stderr);
  } finally {
    if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
    await done;
  }
}

function manifest(paired) {
  writeFileSync(
    join(folder, "package.json"),
    JSON.stringify({
      name,
      version: "1.2.3",
      type: "module",
      tsdraft: {
        readers: { ".dwg": "./read.js" },
        ...(paired && { editors: { ".dwg": "./edit.js" } }),
      },
    }),
  );
}

try {
  mkdirSync(join(cwd, "node_modules/@local"), { recursive: true });
  mkdirSync(join(cwd, "nested/node_modules/@local"), { recursive: true });
  mkdirSync(folder);
  mkdirSync(other);
  save("package.json", JSON.stringify({ dependencies: { tsdraft: "*", [name]: "*" } }));
  symlinkSync(root, join(cwd, "node_modules/tsdraft"), "dir");
  symlinkSync(folder, link, "dir");
  symlinkSync(other, join(cwd, "nested/node_modules", name), "dir");
  manifest(false);
  writeFileSync(
    join(other, "package.json"),
    JSON.stringify({ name, tsdraft: { readers: { ".dwg": "./bad.js" } } }),
  );
  writeFileSync(join(other, "bad.js"), 'throw new Error("wrong package");');
  writeFileSync(
    join(folder, "read.js"),
    `import {readDXF} from ${core};
    export async function readDrawingFile(chunks,file,options){
      console.log("never on the MCP pipe");
      if(process.env.PRIVATE_VALUE || file.includes("/") || !options.geometry || !options.fieldText) throw new Error("bad reader arguments");
      if(file==="stall.dwg") await new Promise(resolve=>setTimeout(resolve,10000));
      const r=await readDXF(chunks,options);
      return file==="bad.dwg"?{...r,sha256:"0".repeat(64)}:r;
    }`,
  );
  writeFileSync(join(folder, "edit.js"), `export {dxfEditor as editor} from ${core};`);
  const d = createDrawing().circle([3, 2], 1);
  d.layout("Sheet", { paper: "ANSI A" }, (s) =>
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 }),
  );
  const bytes = Buffer.from(toDXF(d.build()));
  const source = await dxfEditor.read(bytes);
  const header = JSON.stringify({ file, sha256: source.sha256, name: "R" });
  save(
    edit,
    `import {editDrawing} from ${core};
    import {appendFileSync} from "node:fs";
    appendFileSync("ran","1");
    export default editDrawing(${header},(e,r)=>e.move([r.model.entities[0].handle],{by:[1,2]}));`,
  );

  for (const path of [file, "bad.dwg", "stall.dwg", "../outside.dwg"]) save(path, bytes);
  symlinkSync("../outside.dwg", join(cwd, "link.dwg"));
  const drawing = createDrawing().line([0, 0], [1, 1]);
  drawing.xref("Part", "part.dwg", { attach: true });
  drawing.insert("Part", [8, 9]);
  save(host.file, toDXF(drawing.build()));

  for (const args of [
    ["--reader"],
    ["--reader="],
    ["--reader", "./missing"],
    ["--reader", name, "--reader", folder],
  ])
    run(["mcp", ...args], 1);

  await session([], false, async (call) => {
    for (const tool of ["shows", "render"]) await call(tool, { file, reader: name }, true);
    await call("shows", { file }, true);
    await call("render", revision, true);
  });

  const shown = run(["shows", file, "--reader", folder]);
  const attached = run(["shows", host.file, "--reader", folder, "--xref", "Part=" + file]);

  const picture = run([
    "render",
    host.file,
    "--brief",
    "--reader",
    folder,
    "--xref",
    "Part=" + file,
  ]);

  assert.equal(shown.reader.name, name);
  assert.deepEqual(attached.xrefs, ["Part"]);

  await session(["--reader", name], true, async (call) => {
    unlinkSync(link);
    symlinkSync(other, link, "dir");
    assert.deepEqual(await call("shows", { file }), shown);
    assert.deepEqual(await call("shows", { ...host, reader: name }), attached);
    const rendered = await call("render", host);
    assert.deepEqual(rendered, { ...picture, ms: rendered.ms });
    assert.equal((await call("render", { file, reader: name })).success, true);

    for (const tool of ["render", "shows"]) {
      for (const reader of [folder, other, name.toUpperCase(), "", null, { name }])
        await call(tool, { file, reader }, true);
      await call(tool, { file: "link.dwg" }, true);
      await call(tool, { ...host, xrefs: { Part: "../outside.dwg" } }, true);
      await call(tool, { file: "bad.dwg" }, true);
    }

    await call("render", { file: "stall.dwg", timeout: 100 }, true);
    assert.ok(!existsSync(join(cwd, "out/stall.svg")));
    await call("render", revision, true);
    assert.ok(!existsSync(join(cwd, "ran")));
    assert.deepEqual(await call("shows", { file, reader: name }), shown);
  });
  const relative = "../operator reader";
  const registered = ["--reader=" + relative, "--edit-module", edit];
  await session(registered, true, async (call) => {
    await call("render", { ...revision, reader: folder }, true);
    assert.ok(!existsSync(join(cwd, "ran")));
    const refusal = await call("render", { ...revision, dwg: "copy.dwg" }, true);
    assert.match(refusal, /it edits no .dwg files/);
    assert.ok(!existsSync(join(cwd, "copy.dwg")));
  });
  manifest(true);
  await session(registered, true, async (call) => {
    const result = await call("render", { ...revision, reader: relative, dwg: "copy.dwg" });
    assert.equal(result.success, true);
    const copy = readFileSync(join(cwd, "copy.dwg"));
    assert.notDeepEqual(copy, bytes);
    const after = await dxfEditor.read(copy);
    assert.deepEqual(after.model.entities[0].center, [4, 4]);
    await call("render", { ...revision, dwg: "copy.dwg" }, true);
    assert.deepEqual(readFileSync(join(cwd, "copy.dwg")), copy);
    assert.deepEqual(readFileSync(join(cwd, file)), bytes);
  });
  console.log(
    "MCP startup reader registration, CAD queries, xrefs, paired writes and refusals passed",
  );
} finally {
  rmSync(top, { recursive: true, force: true });
}
