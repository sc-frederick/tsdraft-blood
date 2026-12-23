// Drive the standalone server through two open pipes. The reference router
// supplies the protocol expectations, not the server or its metadata.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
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

try {
  await session();
  console.log("Standalone MCP completed " + count + " JSON-RPC replies");
} finally {
  if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
  await closed;
  rmSync(cwd, { recursive: true, force: true });
}
