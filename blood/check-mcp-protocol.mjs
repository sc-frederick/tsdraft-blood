import assert from "node:assert/strict";
import { routeMcp, renderInput, InputError } from "../cli/src/mcp-protocol.ts";
import { protocolAPI } from "./mcp-protocol.mjs";

const uri = "skill://draft/Über.md";
const file = { uri, size: 9012, digest: "example", text: "Я 🏠\n".repeat(1600) };
const skill = { uri, frontmatter: { name: "draft" }, resources: [{ uri, size: file.size }] };

const host = {
  serverInfo: { name: "tsdraft", version: "0.9.3-blood" },
  feedback: false,
  instructions: "Make drawings\n" + "a".repeat(9300),
  tools: () => [{ name: "render" }, { name: "execute" }],
  files: () => [file],
  skills: () => [skill],
  skill: (key) => (key === uri ? skill : undefined),
};

const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };

export function checkProtocol(call) {
  let completed = 0;
  let retries = 0;

  const engine = protocolAPI((symbol, ...args) => {
    assert.equal(symbol, "tsdraft_protocol");
    const bytes = call(symbol, ...args);

    if (bytes?.length === 4) retries++;
    else if (bytes?.length) completed++;

    return bytes;
  });

  const decline = () => assert.fail("Unexpected TypeScript fallback");
  let tested = 0;

  function compare(line, metadata = host) {
    const expected = routeMcp(line, metadata);
    const actual = engine.routeMcp(line, metadata, decline);
    assert.deepEqual(actual, expected, line.slice(0, 185));
    tested++;
  }

  function request(method, params, id = 17, metadata) {
    compare(JSON.stringify({ jsonrpc: "2.0", method, params, id }), metadata);
  }

  for (const line of [
    "",
    " ",
    "\uFEFF",
    "\r\t\u00a0",
    "{",
    "{}",
    "null",
    "[1,2]",
    "1",
    "false",
    '"hello"',
    '{"jsonrpc":"2.0","method":"ping","id":null}',
    '{"jsonrpc":"2.0","method":"ping"}',
    '{"jsonrpc":"2.0","method":"tools/list","method":"ping","id":1,"id":0}',
    '{"method":"ping","id":"a"}',
    '{"result":2}',
    '{"error":null}',
    '{"id":0,"method":null,"result":1}',
    '{"jsonrpc":"2.0","method":"ping","id":2.3e+4}',
    '{"jsonrpc":"2.0","method":"ping","id":-0}',
    '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"xy"}}',
    '{"jsonrpc":"2.0","method":"tools/call","params":{"name":"render","arguments":{"file":"p","view":[2,1,1e309,3]}},"id":3}',
  ])
    compare(line);

  for (const id of [1, "id", "", false, {}, null, [1]]) {
    for (const input of [{}, [], false, null, { requestId: id }]) {
      request("notifications/cancelled", input, id);
      request("ping", input, id);
    }
  }

  for (const method of [
    "initialize",
    "server/discover",
    "ping",
    "tools/list",
    "tools/call",
    "resources/list",
    "resources/templates/list",
    "resources/read",
    "skills/list",
    "skills/get",
    "notifications/initialized",
    "unknown",
    "",
  ]) {
    for (const _meta of [
      undefined,
      meta,
      true,
      { "io.modelcontextprotocol/protocolVersion": "bad" },
    ]) {
      request(method, { _meta, uri }, "case");
    }
  }

  for (const version of [
    "2024-11-05",
    "2025-06-18",
    "2025-11-25",
    "2026-07-28",
    "",
    null,
    0,
    true,
    ["old"],
    { z: 1, 3: "a" },
  ]) {
    request("initialize", { protocolVersion: version });
    request("ping", { _meta: { "io.modelcontextprotocol/protocolVersion": version } });
    request("resources/read", { uri: version });
    request("skills/get", { uri: version });
    request("tools/call", { name: version });
  }

  request("tools/list", {}, 4, {
    ...host,
    tools() {
      throw new Error("tool metadata failed");
    },
  });
  request("resources/read", { uri }, 8, {
    ...host,
    files() {
      throw "unavailable";
    },
  });
  request("tools/call", { name: "feedback" });
  request("tools/call", { name: "feedback", arguments: { type: "problem", body: "👍" } }, 3, {
    ...host,
    feedback: true,
  });
  request("tools/call", { name: "feedback", arguments: false }, 1, { ...host, feedback: true });

  for (const key of [
    "file",
    "images",
    "timeout",
    "width",
    "view",
    "check",
    "drawNoPlot",
    "pdf",
    "drawingJson",
    "layout",
    "dxf",
    "reader",
    "pngs",
    "code",
  ]) {
    for (const value of [
      undefined,
      null,
      true,
      false,
      0,
      -1,
      1,
      8,
      9,
      1.1,
      600000,
      600001,
      {},
      [],
      [1, 2, 3, 4],
      "",
      "a",
      "\t\u2029",
    ]) {
      const options = { file: "test.ts", code: "return 42", [key]: value };
      const name = key === "code" ? "execute" : "render";
      request("tools/call", { name, arguments: options, _meta: meta });

      if (key === "timeout") request("tools/call", { name: "execute", arguments: options });
    }
  }

  for (const fields of [
    {},
    { view: [0, 1, 1, 3], layout: "P-1" },
    { view: [1, 2, 1, 2] },
    { view: [1, "2", 3, 4] },
    { pdf: true, view: [1, 2, 3, 4] },
    { drawNoPlot: true, pdf: true },
    { timeout: null, width: 32 },
    { layout: "" },
    { pngs: null },
    { pngs: 1, drawingJson: true, reader: "local", dxf: "out.dxf" },
  ]) {
    request("tools/call", { name: "render", arguments: { ...fields, file: "d.ts" } });
    const options = new Map(Object.entries(fields));
    let expected;

    try {
      expected = renderInput(options);
    } catch (error) {
      assert.throws(
        () => engine.renderInput(options, InputError, decline),
        (other) => other instanceof InputError && other.message === error.message,
      );
      continue;
    }

    assert.deepEqual(engine.renderInput(options, InputError, decline), expected);
  }

  const unpaired = '{"jsonrpc":"2.0","id":"\\ud800","method":"ping"}';
  assert.deepEqual(engine.routeMcp(unpaired, host, routeMcp), routeMcp(unpaired, host));
  assert.ok(retries >= 2 && completed >= tested);
  assert.equal(
    call("tsdraft_protocol", new Uint8Array([254, 255, 255, 255, 123, 125]), 4096, true),
    undefined,
  );
  console.log("Blood matched", tested, "MCP requests with", retries, "size retries");
}
