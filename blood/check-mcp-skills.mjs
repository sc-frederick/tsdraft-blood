// Check the packaged executable over stdio. Compare both skill metadata
// and the bytes returned for every advertised Markdown resource.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { routeMcp } from "../cli/src/mcp-protocol.ts";
import { skillEntries, skillEntry, skillFiles } from "../cli/src/skills.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft skills "));
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };

function session(program, calls) {
  const requests = calls.map(([method, params], id) =>
    JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  );

  const result = spawnSync(program, ["mcp"], {
    cwd: temp,
    env: { ...process.env, PATH: "" },
    input: requests.join("\n") + "\n",
    encoding: "utf8",
    timeout: timeLimit(30000),
    maxBuffer: 16 * 1024 * 1024,
  });

  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");

  const replies = result.stdout
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

  assert.equal(replies.length, requests.length);

  for (const [index, reply] of replies.entries()) {
    assert.equal(reply.id, index);
    assert.equal(reply.jsonrpc, "2.0");
  }

  return { requests, replies };
}

function compare(program) {
  const files = skillFiles();
  const [entry] = skillEntries();

  const calls = [
    ["initialize", {}],
    ["ping"],
    ["skills/list"],
    ["skills/get", { uri: entry.uri }],
    ["resources/list"],
    ["skills/list", { _meta: meta }],
    ["skills/get", { uri: entry.uri, _meta: meta }],
    ["resources/list", { _meta: meta }],
    ["resources/read", { uri: entry.uri, _meta: meta }],
    ["skills/get", { uri: "skill://draw/guide.md" }],
  ];

  for (const uri of [
    undefined,
    null,
    0,
    {},
    "file:///etc/example.md",
    "skill://draw/private.md",
    "skill://draw/../outside.md",
    "skill://draw/%2e%2e/outside.md",
    "skill://draw/..\\outside.md",
    "skill://draw//guide.md",
    "skill://draw/guide.md?read",
    "skill://draw/guide.md#section",
    "skill://draw/GUIDE.md",
    "skill://draw/guide.md\u0000",
    "skill://other/SKILL.md",
  ]) {
    calls.push(["resources/read", { uri }], ["skills/get", { uri }]);
  }

  const first = calls.length;

  for (const { uri } of files) calls.push(["resources/read", { uri }]);
  calls.push(["skills/list"], ["ping"]);
  const { requests, replies } = session(program, calls);

  const host = {
    serverInfo: replies[0].result.serverInfo,
    files: skillFiles,
    skills: skillEntries,
    skill: skillEntry,
  };

  for (let i = 1; i < requests.length; i++) {
    const expected = routeMcp(requests[i], host);
    assert.equal(expected.kind, "send");
    assert.deepStrictEqual(replies[i], { jsonrpc: "2.0", ...expected.reply }, requests[i]);
  }

  const manifest = replies[2].result.skills[0].resources;

  for (const [index, { uri, text }] of files.entries()) {
    const bytes = Buffer.from(replies[first + index].result.contents[0].text);
    assert.deepStrictEqual(bytes, Buffer.from(text), uri);
    assert.deepStrictEqual(manifest[index], {
      uri,
      size: bytes.length,
      digest: "sha256:" + createHash("sha256").update(bytes).digest("hex"),
    });
  }
}

function unavailable(program) {
  const { replies } = session(program, [
    ["ping"],
    ["resources/list"],
    ["skills/list"],
    ["resources/read", { uri: "skill://draw/guide.md" }],
    ["ping"],
  ]);

  assert.deepStrictEqual(replies[0].result, {});
  assert.deepStrictEqual(replies.at(-1).result, {});

  for (const reply of replies.slice(1, -1)) assert.equal(reply.error.code, -32603);
}

try {
  compare(binary);
  // Do not mutate the real installation. Neither unlisted pages nor
  // links to files outside the package are eligible for publication.
  const copy = join(temp, "server");
  const skills = join(temp, "skills");
  const draw = join(skills, "draw");
  const page = join(draw, "guide.md");
  const outside = join(temp, "outside.md");
  copyFileSync(binary, copy);
  unavailable(copy);
  cpSync(join(dirname(binary), "skills"), skills, { recursive: true });
  writeFileSync(join(draw, "private.md"), "not a packaged page");
  compare(copy);
  renameSync(page, outside);
  unavailable(copy);
  symlinkSync(outside, page);
  unavailable(copy);
  rmSync(page);
  renameSync(outside, page);
  renameSync(draw, join(temp, "linked"));
  symlinkSync(join(temp, "linked"), draw, "dir");
  unavailable(copy);
  rmSync(draw);
  renameSync(join(temp, "linked"), draw);
  truncateSync(page, 2097153);
  unavailable(copy);
  console.log(
    "Matched the draw skill manifest and all " +
      skillFiles().length +
      " resource texts, byte sizes and digests.",
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
