// Drive the standalone server through two open pipes. The reference router
// supplies the protocol expectations, not the server or its metadata.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { routeMcp } from "../cli/src/mcp-protocol.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = mkdtempSync(join(tmpdir(), "mcp session "));

const server = spawn(binary, ["mcp"], {
  cwd,
  env: { ...process.env, PATH: "" },
  stdio: ["pipe", "pipe", "pipe"],
  timeout: timeLimit(60000),
  killSignal: "SIGKILL",
});

const closed = once(server, "close");
let log = "";

server.stderr.setEncoding("utf8");

server.stderr.on("data", (part) => {
  log += part;
});

const replies = createInterface({ input: server.stdout, crlfDelay: Infinity })[
  Symbol.asyncIterator
]();

const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
const host = { feedback: false, files: () => [], skill: () => undefined };
let count = 0;

function request(id, method, params) {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params });
}

async function write(bytes) {
  if (!server.stdin.write(bytes)) await once(server.stdin, "drain");
}

async function read() {
  const item = await replies.next();
  assert.equal(item.done, false, "MCP stream closed before reply " + (count + 1) + " " + log);
  const actual = JSON.parse(item.value);
  assert.equal(actual.jsonrpc, "2.0");
  assert.deepEqual(
    Object.keys(actual).sort(),
    ["id", "jsonrpc", "error" in actual ? "error" : "result"].sort(),
  );
  count++;

  return actual;
}

async function compare(line) {
  const expected = routeMcp(line, host);
  assert.equal(expected.kind, "send");
  assert.deepEqual(
    await read(),
    JSON.parse(JSON.stringify({ jsonrpc: "2.0", ...expected.reply })),
    line.slice(0, 150),
  );
}

async function call(method, params = {}) {
  const id = count + 1;
  await write(request(id, method, params) + "\n");
  const answer = await read();
  assert.equal(answer.id, id);
  assert.ok(answer.result, JSON.stringify(answer.error));

  return answer.result;
}

async function session() {
  // Each response below is awaited before another byte is sent. read-to-EOF
  // and reads that wait to fill their entire buffer would both deadlock.
  const init = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
  assert.equal(init.serverInfo.name, "tsdraft-blood");
  assert.ok(init.serverInfo.version && init.instructions);
  assert.equal(init.protocolVersion, "2025-06-18");
  assert.ok(init.capabilities.tools && init.capabilities.resources);
  host.serverInfo = init.serverInfo;
  host.instructions = init.instructions;
  await write("\n \t\r\n" + request(undefined, "notifications/initialized") + "\r");
  await write("\n" + request(undefined, "notifications/cancelled", { requestId: "next" }) + "\n");
  await write('{"id":1,"result":{}}\n{"error":null}\n');
  const next = request("next", "ping");
  await write(next + "\r");
  await compare(next);

  const lines = [
    "{",
    "null",
    "[]",
    '{"jsonrpc":"2.0","method":"ping","id":-0}',
    '{"jsonrpc":"2.0","method":"ping","method":"missing","id":0,"id":"duplicate"}',
    request(null, "ping"),
    request(9, "ping", []),
    request("🔎", "not-a-method"),
    request(0, "server/discover"),
    request("v", "ping", { _meta: meta }),
    request(5, "initialize", { protocolVersion: "future" }),
    request(4, "ping", {
      _meta: { "io.modelcontextprotocol/protocolVersion": { z: 1, 3: "old" } },
    }),
    request(6, "resources/templates/list"),
    request(7, "resources/read", { uri: "file:///unlisted" }),
    request(8, "resources/read", { uri: "skill://draw/../../drawing.json" }),
    request(8, "resources/read", { uri: "skill://draw/unknown.md" }),
    request(9, "skills/get", { uri: { z: 2, 0: "bad" } }),
    request(10, "tools/call", { name: "unknown" }),
    request(11, "tools/call", {
      name: "render",
      arguments: { file: "a.json", width: 0 },
      _meta: meta,
    }),
    request(12, "tools/call", { name: "render", arguments: {} }),
  ];

  await write("\n" + lines.join("\r\n") + "\n");

  for (const line of lines) await compare(line);

  // Split a multi-byte character and an escaped quote in separate writes.
  const split = request('a🖊"b', "ping");
  const bytes = Buffer.from(split + "\n");
  const pencil = bytes.indexOf("🖊");

  for (const part of [
    bytes.subarray(0, pencil + 1),
    bytes.subarray(pencil + 1, pencil + 5),
    bytes.subarray(pencil + 5),
  ])
    await write(part);
  await compare(split);
  const long = request("x".repeat(131073) + "漢字", "ping");
  await write(long + "\n");
  await compare(long);
  await write(Buffer.from([255, 10]));
  await compare("{");

  const { tools } = await call("tools/list");
  assert.ok(tools.some((tool) => tool.name === "render"));
  assert.ok(!tools.some((tool) => tool.name === "execute"));
  const { resources } = await call("resources/list");
  assert.ok(resources.length);
  const resource = resources[0];
  const { contents } = await call("resources/read", { uri: resource.uri });
  assert.equal(contents[0].uri, resource.uri);
  assert.equal(contents[0].mimeType, "text/markdown");
  assert.equal(Buffer.byteLength(contents[0].text), resource.size);
  const list = await call("skills/list", { _meta: meta });
  assert.equal(list.resultType, "complete");
  assert.ok(list.skills.length);
  const skill = await call("skills/get", { uri: list.skills[0].uri, _meta: meta });
  assert.equal(skill.skill.uri, list.skills[0].uri);
  assert.deepEqual(skill._meta["io.modelcontextprotocol/serverInfo"], host.serverInfo);

  // Send a valid tool request that cannot open its input. It must not
  // prevent a subsequent ping or overwrite the stateless response metadata.
  const refused = await call("tools/call", {
    name: "render",
    arguments: { file: "missing.json" },
    _meta: meta,
  });

  assert.equal(refused.isError, true);
  assert.equal(refused.ttlMs, 0);
  assert.deepEqual(refused._meta["io.modelcontextprotocol/serverInfo"], host.serverInfo);

  // Even an executable named like a saved model is only data in MCP.
  writeFileSync(join(cwd, "inert.json"), "#!/bin/sh\necho wrong > ran\necho '{}'\n", {
    mode: 0o755,
  });

  for (const kind of ["program", "module", "edit-module", "json"]) {
    const id = count + 1;
    await write(
      request(id, "tools/call", { name: "render", arguments: { file: "inert.json", kind } }) + "\n",
    );
    const reply = await read();
    assert.equal(reply.id, id);
    assert.ok(
      reply.result?.isError === true || reply.error?.code === -32602,
      JSON.stringify(reply),
    );
    assert.equal(existsSync(join(cwd, "ran")), false);
  }

  // Once oversized, consume the whole rest of this line. A request-shaped
  // suffix is data to discard, even when the next read begins there.
  await write(Buffer.alloc((4 << 20) + 1, 32));
  const large = await read();
  assert.equal(large.error.code, -32600);
  assert.equal(large.id, null);
  const after = request("after", "ping");
  await write(request("discard", "ping") + "\n" + after + "\n");
  await compare(after);
  const last = request("end", "ping");
  server.stdin.end(last);
  await compare(last);
  assert.equal((await replies.next()).done, true);
  assert.deepEqual(await closed, [0, null], log);
}

// A marker from inside the child proves the request is active before we
// send anything else. Keep stdin open across requests, as a real client does.
async function live(native) {
  const project = join(cwd, native ? "native" : "npm");
  const save = (file, text) => writeFileSync(join(project, file), text);
  const blocked = "await new Promise(() => setInterval(() => {}, 500));";
  const started = '(await import("node:fs")).writeFileSync("started","yes");';
  mkdirSync(project);
  save("package.json", '{"type":"module"}');
  save("stall.ts", started + blocked + "export default {};");

  const args = native
    ? ["mcp", "--execute", "--module", "stall.ts", "--check"]
    : [resolve(import.meta.dirname, "../cli/src/cli.ts"), "mcp"];

  const child = spawn(native ? binary : process.execPath, args, {
    cwd: project,
    env: { PATH: dirname(process.execPath), HOME: project, TSDRAFT_FEEDBACK: "off" },
    timeout: timeLimit(90000),
  });

  const finished = once(child, "close");
  const rows = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (s) => {
    stderr += s;
  });
  const execute = (code) => ({ name: "execute", arguments: { code, timeout: 30000 } });
  const cancel = (requestId) => request(undefined, "notifications/cancelled", { requestId });

  const render = {
    name: "render",
    arguments: {
      file: "stall.ts",
      images: 0,
      timeout: 30000,
    },
  };

  if (native) render.arguments.input = "module";

  const next = async (id) => {
    const row = await rows.next();
    assert.ok(!row.done, stderr);
    const reply = JSON.parse(row.value);
    assert.equal(reply.id, id, row.value.slice(0, 500));
    assert.ok(reply.result && !reply.result.isError, row.value.slice(0, 500));

    return reply.result;
  };

  async function begin(server, id, job) {
    const marker = join(project, "started");
    rmSync(marker, { force: true });
    server.stdin.write(request(id, "tools/call", job) + "\n");
    const end = Date.now() + timeLimit(12000);

    while (!existsSync(marker) && server.exitCode === null && Date.now() < end) await delay(15);
    assert.ok(existsSync(marker), project + " did not start " + id + " " + stderr.slice(-500));
  }

  const answers = [];

  try {
    const cases = [
      execute(started + blocked),
      render,
      execute('return await render("stall.ts",{timeout:30000})'),
    ];

    if (native) {
      mkdirSync(join(project, "node_modules/typescript"), { recursive: true });
      save("tsconfig.json", "{}");
      save(
        "node_modules/typescript/package.json",
        '{"name":"typescript","version":"1.0.0","bin":{"tsc":"tsc.cjs"}}',
      );
      save(
        "node_modules/typescript/tsc.cjs",
        'require("node:fs").writeFileSync("started","yes");setInterval(()=>{},500);',
      );
      cases.push(execute("return await check()"));
      cases.push({ name: "render", arguments: { ...render.arguments, check: true } });
    }

    for (const [i, job] of cases.entries()) {
      await begin(child, i, job);
      const active = Date.now();
      // A ping must work before the cancellation. Numeric and string IDs
      // stay distinct. Another job arriving during this wait stays queued.
      const ping = request("ping", "ping");

      if (native) {
        const queued = execute(started.replace("started", "queued-ran"));
        child.stdin.write(request("queued", "tools/call", queued) + "\n");
      }

      child.stdin.write(cancel(String(i)) + "\n" + ping + "\n");
      await next("ping");

      if (native) child.stdin.write(cancel("queued") + "\n");

      const after = Buffer.from(
        cancel(i) + "\n" + request("next β", "tools/call", execute("return 42")) + "\n",
      );

      // Split a UTF-8 sequence across reads while the active call unwinds.
      const cut = after.indexOf("β") + 1;
      child.stdin.write(after.subarray(0, cut));
      await delay(20);
      child.stdin.write(after.subarray(cut));
      const response = await next("next β");
      const answer = JSON.parse(response.content[0].text);
      assert.equal(answer.value, 42);
      assert.ok(Date.now() - active < timeLimit(10000), "A cancellation waited for the timeout");
      assert.equal(existsSync(join(project, "queued-ran")), false);

      if (i < 3) answers.push(answer);
      assert.equal(existsSync(join(project, "out", "stall.svg")), false);
    }

    if (native) {
      // EOF still delivers the unterminated cancellation and drains the
      // queued job once, even though stdin has already closed.
      await begin(child, 20, execute(started + blocked));
      child.stdin.end(request(21, "tools/call", execute("return true")) + "\n" + cancel(20));
      await next(21);
    } else child.stdin.end();
    assert.equal((await rows.next()).done, true);
    assert.deepEqual(await finished, [0, null], stderr);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await finished;
  }

  if (native) {
    // With both pipes closed there is no client to receive an answer. Do
    // not wait for the tool deadline or leave its process running.
    const gone = spawn(binary, args, {
      cwd: project,
      env: { PATH: dirname(process.execPath), HOME: project, TSDRAFT_FEEDBACK: "off" },
      timeout: timeLimit(45000),
    });

    const closed = once(gone, "close");

    try {
      await begin(gone, 30, execute(started + blocked));
      const when = Date.now();
      gone.stdout.destroy();
      gone.stdin.end();
      assert.deepEqual(await closed, [0, null]);
      assert.ok(Date.now() - when < timeLimit(6000), "MCP waited for a disconnected client");
    } finally {
      if (gone.exitCode === null && gone.signalCode === null) gone.kill();
      await closed;
    }
  }

  return answers;
}

try {
  await session();
  const reference = await live(false);
  assert.deepEqual(await live(true), reference);
  console.log(
    "Standalone MCP completed " +
      count +
      " JSON-RPC replies plus active cancellation and shutdown checks",
  );
} finally {
  if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
  await closed;
  rmSync(cwd, { recursive: true, force: true });
}
