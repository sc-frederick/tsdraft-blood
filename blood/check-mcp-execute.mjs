// Only an operator flag may permit an MCP client to run arbitrary JS.
// All programs here work in a disposable project under the test process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { grayPng } from "../cli/test/pixels.ts";
import { programResult } from "../cli/src/brief-mcp.ts";
import { createDrawing, toDXF, toJSON } from "../src/index.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft execute ")));
const save = (file, value) => writeFileSync(join(cwd, file), value);
const picture = Buffer.from(grayPng(2, 2));
const run = (code, timeout) => ({ name: "execute", arguments: { code, timeout } });
const marker = '(await import("node:fs")).writeFileSync("ran","x")';
const env = { PATH: dirname(process.execPath) };

function invoke(args, requests, status = 0) {
  const input = requests
    .map((job, id) => JSON.stringify({ jsonrpc: "2.0", id, ...job }) + "\n")
    .join("");

  const p = spawnSync(binary, ["mcp", ...args], {
    cwd,
    env,
    input,
    encoding: "utf8",
    timeout: timeLimit(120000),
    maxBuffer: 16777216,
  });

  assert.ifError(p.error);
  assert.equal(p.status, status, p.stderr + p.stdout.slice(-500));

  if (status) {
    assert.ok(p.stderr);
    assert.equal(p.stdout, "");

    return [];
  }

  const rows = p.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .sort((a, b) => a.id - b.id);

  assert.equal(rows.length, requests.length);

  for (const [id, row] of rows.entries()) {
    assert.equal(row.id, id);
    assert.equal(row.jsonrpc, "2.0");
  }

  return rows;
}

function session(args, calls) {
  const rows = invoke(args, [
    { method: "tools/list" },
    ...calls.map((params) => ({ method: "tools/call", params })),
    { method: "ping" },
  ]);

  const tools = rows.shift().result.tools;
  assert.deepEqual(
    tools.map((t) => t.name),
    args.includes("--execute") ? ["render", "shows", "execute"] : ["render", "shows"],
  );

  if (args.includes("--execute")) {
    assert.match(tools.at(-1).description, /permissions/);
    assert.equal(tools.at(-1).annotations.destructiveHint, true);
  }

  assert.ok(rows.pop().result);

  return rows;
}

function body(reply, kind) {
  const result = reply.result;
  assert.ok(result, JSON.stringify(reply));
  const text = result.content[0].text;
  const answer = JSON.parse(text);
  assert.equal(result.isError, kind ? true : undefined, text.slice(0, 320));
  assert.equal(answer.ok, !kind, text.slice(0, 320));

  if (kind) assert.equal(answer.error.kind, kind, text.slice(0, 320));

  return answer;
}

try {
  const model = createDrawing().line([1, 2], [3, 4]).build();
  save("plan.json", toJSON(model));
  save("plan.dxf", toDXF(model));
  save("drawing.mjs", "export default " + toJSON(model));
  save("change.txt", "first line");
  save("view.png", picture);
  save("tsconfig.json", "{}");
  save("package.json", '{"type":"module"}');
  mkdirSync(join(cwd, "node_modules/typescript"), { recursive: true });
  save(
    "node_modules/typescript/package.json",
    JSON.stringify({ name: "typescript", version: "1.2.3", bin: { tsc: "tsc.cjs" } }),
  );
  save(
    "node_modules/typescript/tsc.cjs",
    'console.log("drawing.mjs(2,3): error TS2322: deliberate error"); process.exitCode=2;',
  );
  const mod = ["--module", "drawing.mjs"];

  for (const args of [["--execute", "--execute"], ["--execute=true"]]) invoke(args, [], 1);

  for (const args of [[], mod]) {
    const rejected = session(args, [
      run(marker),
      { name: "execute", arguments: { code: marker, execute: true } },
      { name: "render", arguments: { file: "plan.json", execute: true } },
    ]);

    assert.equal(rejected[0].error.code, -32602);
    assert.equal(rejected[1].error.code, -32602);
    assert.equal(rejected[2].result.isError, true);
  }

  const disabled = session(
    ["--execute"],
    [
      run("  "),
      run(marker, 600001),
      { name: "execute", arguments: { code: marker, reader: "x" } },
      { name: "feedback", arguments: {} },
      run("return await check()"),
      run('return await render("drawing.mjs")'),
      run('return await shows("plan.dxf",{reader:"elsewhere"})'),
    ],
  );

  assert.ok(!existsSync(join(cwd, "ran")));

  for (const row of disabled.slice(0, 3)) assert.equal(row.result.isError, true);
  assert.equal(disabled[3].error.code, -32602);

  for (const row of disabled.slice(4)) body(row, "Uncaught");

  const jobs = [
    run(
      'globalThis.once=1;console.log("log");console.error("error");return {sum:await Promise.resolve(3)}',
    ),
    run(
      "return [globalThis.once??null,tsdraft.createDrawing().line([0,1],[2,3]).build().entities.length]",
    ),
    run('return edit({file:"change.txt",find:"first",replace:"second"})'),
    run('show("view.png");return show({png:"view.png"})'),
    run(
      'const [s,r]=await Promise.all([render("plan.json",{drawingJson:true}),shows("plan.dxf")]); return [s.schema,s.ok,brief(s).success,r.entities[0].kind,s.outputs.svg,s.outputs.drawingJson];',
    ),
    run(
      'const s=await render("drawing.mjs",{check:true});return [s.ok,brief(s).code,s.typescript.diagnostics[0].code]',
    ),
    run("return await check()"),
    run('return await render("../elsewhere.dxf")'),
    run('show("view.png");\nthrow new Error("failed")'),
    run("return ("),
    run("return ()=>{}"),
    run("return 1n"),
    run('return "x".repeat(40000)'),
    run('console.log("y".repeat(6000));setInterval(()=>{},500);'),
    run('for(let i=0;i<9;i++)show("view.png")'),
    run("process.exit(7)"),
    run("for(;;){}", 150),
    run('return await shows("plan.dxf",{near:[1,2]})'),
    run('return "recovered"'),
  ];

  const png = existsSync(join(dirname(binary), "resvg"));

  if (png)
    jobs.push(
      run('const state=await render("plan.json",{pngs:1,width:240}); return show(state.outputs);'),
    );

  const rows = session(["--execute", "--check", ...mod], jobs);
  assert.deepEqual(
    rows[0].result,
    programResult({ json: '{"sum":3}', images: [] }, "log\nerror\n"),
  );
  assert.deepEqual(body(rows[1]).value, [null, 1]);
  assert.equal(body(rows[2]).value, "change.txt");
  assert.equal(readFileSync(join(cwd, "change.txt"), "utf8"), "second line");
  const image = picture.toString("base64");
  assert.deepEqual(
    rows[3].result,
    programResult({ json: '"view.png"', images: [image, image] }, ""),
  );
  const rendered = body(rows[4]).value;
  assert.deepEqual(rendered.slice(0, 4), [3, true, true, "line"]);
  assert.ok(readFileSync(rendered[4], "utf8").includes("<svg"));
  assert.deepEqual(JSON.parse(readFileSync(rendered[5], "utf8")), JSON.parse(toJSON(model)));
  assert.deepEqual(body(rows[5]).value, [true, 2, "TS2322"]);
  const checked = body(rows[6]).value;
  assert.equal(checked.ok, false);
  assert.equal(checked.typescript, "1.2.3");
  assert.equal(checked.diagnostics.length, 1);
  body(rows[7], "Uncaught");
  assert.equal(body(rows[8], "Uncaught").error.line, 2);
  assert.equal(rows[8].result.content[1].data, image);
  body(rows[9], "SyntaxError");
  body(rows[10], "NotJSON");
  body(rows[11], "NotJSON");
  body(rows[12], "TooLarge");
  assert.deepEqual(
    rows[13].result,
    programResult({ json: "null", images: [] }, "y".repeat(6000) + "\n"),
  );
  body(rows[14], "Uncaught");
  body(rows[15], "Exit");
  body(rows[16], "Timeout");
  assert.equal(body(rows[17]).value.entities[0].kind, "line");
  assert.equal(body(rows[18]).value, "recovered");

  if (png) {
    const path = body(rows[19]).value;
    assert.deepEqual(Buffer.from(rows[19].result.content[1].data, "base64"), readFileSync(path));
  }

  console.log(
    "MCP execute opt-in, one-shot runtime, native callbacks, result limits, errors and timeout recovery passed",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
