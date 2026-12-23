// No inherited home, configuration, endpoint or proxy. The sole receiver is a
// disposable in-process mock bound to numeric loopback on an ephemeral port.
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
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { FEEDBACK_INSTRUCTIONS, feedbackTool, versionOf } from "../cli/src/feedback.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cli = resolve(import.meta.dirname, "../cli/src/cli.ts");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const version = versionOf(json(resolve(import.meta.dirname, "../package.json")).version);
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft feedback ")));
const config = join(cwd, "config/tsdraft/feedback.json");
const folder = join(cwd, "state/tsdraft/feedback");
const home = join(cwd, "home");

const state = join(
  home,
  process.platform === "darwin" ? "Library/Application Support/tsdraft" : ".local/state/tsdraft",
);

const hour = join(state, "feedback-hour.json");

const env = {
  PATH: dirname(process.execPath),
  HOME: home,
  XDG_CONFIG_HOME: join(cwd, "config"),
  XDG_STATE_HOME: join(cwd, "state"),
  TMPDIR: cwd,
};

const args = [
  "--kind",
  "bug",
  "--subject",
  " tsdraft  render ",
  "--actual",
  "  fixture text  ",
  "--workaround",
  "   ",
];

const on = { TSDRAFT_FEEDBACK: "on" };
const options = (extra) => ({ cwd, env: { ...env, ...extra }, timeout: 30000, encoding: "utf8" });
const permissions = (file) => statSync(file).mode & 0o777;

function run(argv, extra = {}, code = 0, reference = false) {
  const p = spawnSync(
    reference ? process.execPath : binary,
    [...(reference ? [cli] : []), "feedback", ...argv],
    options(extra),
  );

  assert.ifError(p.error);
  assert.equal(p.status, code, p.stderr + p.stdout);

  if (code) assert.equal(p.stdout, "");
  else assert.equal(p.stderr, "");

  return code ? p.stderr : p.stdout;
}

function compare(argv, extra = {}, code = 0) {
  const expected = run(argv, extra, code, true);
  const actual = run(argv, extra, code);

  if (code) assert.equal(actual, expected);
  else assert.deepEqual(JSON.parse(actual), JSON.parse(expected));
}

function receipt(value, via = "cli", kind = "bug", subject = "render", dir = folder) {
  const { id, status, payload, saved } = value;
  assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u);
  assert.deepEqual(payload, { id, kind, subject, tsdraft: version });
  assert.equal(saved, join(dir, id + ".json"));
  assert.equal(value.sent, status === "sent");
  assert.ok(!JSON.stringify(value).includes("fixture text"));
  assert.equal(permissions(saved), 0o600);
  const copy = json(saved);
  assert.equal(new Date(copy.createdAt).toISOString(), copy.createdAt);

  for (const [key, expected] of Object.entries({
    id,
    via,
    kind,
    subject,
    status,
    reason: value.reason,
  }))
    assert.equal(copy[key], expected);

  return copy;
}

function commands() {
  compare(["mode"]);
  compare(args, {}, 1);
  compare(["list", "--json"]);
  assert.equal(run(["list"]), "No reports in " + folder + ".\n");
  assert.ok(!existsSync(config) && !existsSync(hour) && !existsSync(folder));

  for (const argv of [
    ["mode", "auto"],
    ["mode", "on", "now"],
    ["list", "x"],
    ["list", "--kind", "bug"],
    ["--json"],
    ["unknown"],
    ["--kind", "bug"],
    [...args, "--expected", "😀".repeat(301)],
  ])
    compare(argv, on, 64);
  assert.equal(
    run(["--help"]).trim(),
    run(["--help"], {}, 0, true).replaceAll("tsdraft feedback", "tsdraft-blood feedback").trim(),
  );
  const setting = JSON.parse(run(["mode", "on"]));
  assert.deepEqual(setting, { mode: "on", from: "config", file: config });
  assert.deepEqual(json(config), { mode: "on" });
  assert.equal(permissions(config), 0o600);
  assert.equal(permissions(dirname(config)), 0o700);
  compare(["mode"], { TSDRAFT_FEEDBACK: " off " });
  compare(["mode", "off"], on);
  compare(args, { TSDRAFT_FEEDBACK: "auto" }, 1);
  writeFileSync(config, "not JSON");
  compare(["mode"]);
  compare(args, {}, 1);
  compare(["mode"], { XDG_CONFIG_HOME: "relative" });
  run(["mode", "on"]);
  const a = JSON.parse(run([...args, "--expected", "😀".repeat(300)]));
  assert.equal(a.status, "not sent");
  assert.match(a.reason, /no feedback endpoint yet/u);
  const local = receipt(a);
  assert.equal(local.expected, "😀".repeat(300));
  assert.equal(local.actual, "fixture text");
  assert.ok(!("workaround" in local));
  assert.equal(permissions(folder), 0o700);
  assert.equal(permissions(hour), 0o600);
  assert.equal(json(hour).length, 1);
  const b = JSON.parse(run(args, { TSDRAFT_FEEDBACK_DIR: "project/reports", CI: "1" }));
  receipt(b, "cli", "bug", "render", join(cwd, "project/reports"));
  assert.equal(json(hour).length, 2);
  assert.match(b.reason, /in CI/u);
  writeFileSync(join(folder, "broken.json"), "{");
  writeFileSync(join(folder, "11111111-1111-4111-8111-111111111111.json"), JSON.stringify(local));
  run(["mode", "off"]);
  compare(["list", "--json"]);
  assert.deepEqual(JSON.parse(run(["list", "--json"])), [local]);
  assert.equal(run(["list"]), run(["list"], {}, 0, true));
  const start = Date.now();
  writeFileSync(
    hour,
    JSON.stringify([
      ...Array(10).fill(start),
      start - 3600001,
      start + 3600000,
      null,
      "not a time",
    ]),
  );
  assert.match(run(args, { ...on, TSDRAFT_FEEDBACK_DIR: "other" }, 1), /about 10 reports/u);
  assert.ok(!existsSync(join(cwd, "other")));
  writeFileSync(hour, JSON.stringify([start - 3600001, start + 3600000, null, "not a time"]));

  const fallback = JSON.parse(
    run(args, { ...on, XDG_STATE_HOME: "relative", DO_NOT_TRACK: "yes" }),
  );

  receipt(fallback, "cli", "bug", "render", join(state, "feedback"));
  assert.equal(json(hour).length, 1);
}

function start(extra) {
  const proc = spawn(binary, ["mcp"], options(extra));
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const closed = once(proc, "close");
  let stderr = "";
  proc.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });
  let id = 0;

  async function ask(...queries) {
    proc.stdin.write(
      queries
        .map(
          ([method, params]) => JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n",
        )
        .join(""),
    );
    const replies = [];

    for (const _query of queries) {
      const row = await lines.next();
      assert.ok(!row.done, stderr);
      replies.push(JSON.parse(row.value));
    }

    return replies.sort((a, b) => a.id - b.id);
  }

  return {
    ask,
    async end() {
      proc.stdin.end();
      assert.deepEqual(await closed, [0, null], stderr);
      assert.equal(stderr, "");
    },
  };
}

const call = (extra) => [
  "tools/call",
  { name: "feedback", arguments: { kind: "bug", subject: "render", ...extra } },
];

const init = ["initialize", { protocolVersion: "2025-06-18" }];
const list = ["tools/list", {}];
const text = (row) => row.result.content[0].text;

async function sessions(url, posts) {
  const off = start({});

  try {
    const [hello, tools, refusal] = await off.ask(init, list, call());
    assert.ok(!hello.result.instructions.includes("feedback"));
    assert.ok(!tools.result.tools.some((t) => t.name === "feedback"));
    assert.equal(refusal.error.code, -32602);
  } finally {
    await off.end();
  }

  run(["mode", "on"]);
  const mcp = start({ TSDRAFT_FEEDBACK_URL: url });

  try {
    const [hello, tools, invalid] = await mcp.ask(init, list, call({ actual: 7 }));
    assert.ok(hello.result.instructions.includes(FEEDBACK_INSTRUCTIONS));
    assert.deepEqual(
      tools.result.tools.find((t) => t.name === "feedback"),
      feedbackTool(),
    );
    assert.equal(invalid.result.isError, true);
    assert.equal(text(invalid), "actual is text.");

    const [first] = await mcp.ask(
      call({
        kind: "missing_capability",
        subject: "execute",
        actual: " fixture text ",
        unknown: "discard",
        expected: null,
      }),
    );

    const answer = JSON.parse(text(first));
    const copy = receipt(answer, "mcp", "missing_capability", "execute");
    assert.equal(answer.sent, true);
    assert.equal(copy.actual, "fixture text");
    assert.ok(!("unknown" in copy) && !("expected" in copy));
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].body, answer.payload);
    assert.equal(posts[0].before.reason, "the send had not ended");
    run(["mode", "off"]);
    const [second, third, fourth] = await mcp.ask(call(), call(), call());

    for (const item of [second, third]) {
      const value = JSON.parse(text(item));
      receipt(value, "mcp");
      assert.match(value.reason, /off now/u);
    }

    assert.equal(fourth.result.isError, true);
    assert.match(text(fourth), /already filed 3 reports/u);
    assert.equal(posts.length, 1);
  } finally {
    await mcp.end();
  }
}

async function delivery() {
  const posts = [];
  let status = 201;

  const mock = createServer(async (req, res) => {
    let data = "";
    req.setEncoding("utf8");

    for await (const chunk of req) data += chunk;
    const body = JSON.parse(data);
    const before = json(join(folder, body.id + ".json"));
    posts.push({ body, before, method: req.method, path: req.url, headers: req.headers });

    if (status === 0) res.destroy();
    else res.writeHead(status, { Location: "/no-redirect" }).end();
  });

  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  const origin = "http://127.0.0.1:" + mock.address().port;
  const url = origin + "/fixture";

  try {
    await sessions(url, posts);
    // Refuse a report before delivery if the local copy cannot be made.
    const block = join(cwd, "not-a-directory");
    writeFileSync(block, "unchanged");
    assert.match(
      run(args, { ...on, TSDRAFT_FEEDBACK_URL: url, TSDRAFT_FEEDBACK_DIR: block }, 1),
      /feedback/u,
    );
    assert.equal(readFileSync(block, "utf8"), "unchanged");
    assert.equal(posts.length, 1);

    for (const [extra, reason] of [
      [{ DO_NOT_TRACK: "1" }, /DO_NOT_TRACK/u],
      [{ TSDRAFT_TELEMETRY: " Off " }, /TSDRAFT_TELEMETRY/u],
      [{ GITHUB_ACTIONS: "yes" }, /in CI/u],
      [{ TSDRAFT_FEEDBACK_URL: url.replace("127.0.0.1", "name@127.0.0.1") }, /may only name/u],
      ...["?", "#", "@name"].map((suffix) => [
        { TSDRAFT_FEEDBACK_URL: url + suffix },
        /may only name/u,
      ]),
      [{ TSDRAFT_FEEDBACK_URL: url.replace("http:", "https:") }, /may only name/u],
      [{ TSDRAFT_FEEDBACK_URL: url.replace("127.0.0.1", "localhost") }, /may only name/u],
    ]) {
      writeFileSync(hour, "[]");
      const value = JSON.parse(run(args, { ...on, TSDRAFT_FEEDBACK_URL: url, ...extra }));
      assert.equal(value.status, "not sent");
      assert.match(value.reason, reason);
      receipt(value);
    }

    assert.equal(posts.length, 1);

    for (status of [307, 503, 204, 0]) {
      const p = spawn(
        binary,
        ["feedback", ...args],
        options({ ...on, TSDRAFT_FEEDBACK_URL: url, CI: " false ", DO_NOT_TRACK: "0" }),
      );

      const closed = once(p, "close");
      let output = "";
      p.stdout.setEncoding("utf8");

      for await (const chunk of p.stdout) output += chunk;
      assert.deepEqual(await closed, [0, null]);
      const value = JSON.parse(output);
      receipt(value);
      assert.equal(value.status, status === 204 ? "sent" : "failed");

      if (status === 0) assert.match(value.reason, /could not be reached/u);
      else if (status !== 204) assert.equal(value.reason, "the endpoint answered " + status);
      assert.deepEqual(posts.at(-1).body, value.payload);
    }

    assert.equal(posts.length, 5);

    for (const post of posts) {
      assert.equal(post.method, "POST");
      assert.equal(post.path, "/fixture");
      assert.deepEqual(Object.keys(post.headers).sort(), [
        "connection",
        "content-length",
        "content-type",
        "host",
      ]);
      assert.equal(post.headers["content-type"], "application/json");
      assert.equal(post.before.status, "not sent");
    }

    compare(["list", "--json"]);
  } finally {
    mock.close();
  }
}

try {
  mkdirSync(home);
  commands();
  await delivery();
  console.log("Standalone feedback CLI and MCP match the reference contract in a temporary home.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
