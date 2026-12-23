// Exercise the native listener over real loopback sockets. Keep a partial
// request, multiple event streams and a long poll open across a file save.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = mkdtempSync(join(tmpdir(), "dev http "));
const file = join(cwd, "plan.json");
const children = new Set();
const sockets = new Set();
const controller = new AbortController();

function save(radius) {
  const model = {
    format: 0,
    dxf: "R2018",
    units: "mm",
    layers: [{ name: "0", color: 7 }],
    entities: [{ kind: "circle", layer: "0", center: [0, 0], radius }],
  };

  writeFileSync(file + ".new", JSON.stringify(model, null, 2));
  renameSync(file + ".new", file);
}

function launch(port) {
  const args = ["dev", file];

  if (port !== undefined) args.push("--port", String(port));

  const child = spawn(binary, args, {
    cwd,
    env: { ...process.env, PATH: "" },
    timeout: timeLimit(45000),
    killSignal: "SIGKILL",
  });

  const closed = once(child, "close");
  const info = { child, closed, log: "" };
  children.add(info);
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (part) => {
    info.log += part;
  });

  return info;
}

async function start(port) {
  const info = launch(port);
  const lines = createInterface({ input: info.child.stdout });

  const banner = await Promise.race([
    once(lines, "line").then(([line]) => line),
    info.closed.then(() => ""),
  ]);

  const match = /^tsdraft dev +(?<base>http:\/\/127\.0\.0\.1:(?<port>\d+)) +/.exec(banner);
  assert.ok(match, banner + " " + info.log);
  const bound = Number(match.groups.port);
  assert.ok(bound >= 1024 && bound <= 65535);

  if (port !== undefined) assert.equal(bound, port);

  return { ...info, base: match.groups.base, port: bound };
}

async function stop(server, signal) {
  server.child.kill(signal);
  assert.deepEqual(await server.closed, [0, null], server.log);
}

function connect(port) {
  const socket = createConnection({ host: "127.0.0.1", port });
  sockets.add(socket);
  socket.once("close", () => sockets.delete(socket));
  socket.setTimeout(timeLimit(6000), () => socket.destroy(new Error("HTTP request timed out")));

  return socket;
}

async function raw(port, request, expected, end = "\r\n\r\n") {
  const socket = connect(port);
  socket.write(request + end);
  let data = "";
  socket.setEncoding("utf8");

  for await (const chunk of socket) data += chunk;
  assert.equal(data.split(" ")[1], String(expected), data.slice(0, 150));
  assert.match(data, /\r\nx-tsdraft-session: /i);
}

async function stream(base, session) {
  const response = await fetch(base + "/events", {
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeLimit(24000))]),
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  assert.equal(response.headers.get("x-tsdraft-session"), session);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";

  async function next(expected) {
    for (;;) {
      const end = buffered.indexOf("\n\n");

      if (end < 0) {
        const { done, value } = await reader.read();
        assert.equal(done, false, "unexpected end of event stream");
        buffered += value;
        continue;
      }

      const frame = buffered.slice(0, end);
      buffered = buffered.slice(end + 2);

      if (frame.startsWith(":")) continue;
      const [name, data] = frame.split("\n");
      assert.equal(name, "event: " + expected);
      assert.ok(data.startsWith("data: "));

      return JSON.parse(data.slice(6));
    }
  }

  assert.equal((await next("hello")).session, session);

  return { next, close: () => reader.cancel() };
}

async function check({ base, port }) {
  const head = "GET /state.json HTTP/1.1\r\n";

  for (const [request, status] of [
    [head + "Host: localhost:5000", 200],
    [head + "Host: [::1]", 200],
    [head + "Host: 127.0.0.1.example", 403],
    [head + "Host: localhost\r\nSec-Fetch-Site: cross-site", 403],
    [head + "Host: localhost\r\nhost: localhost", 403],
    [head + "Host: localhost\r\nContent-Length: 5", 400],
    [head + "Host: localhost\r\nTransfer-Encoding: chunked", 400],
    ["POST / HTTP/1.1\r\nHost: localhost", 405],
  ])
    await raw(port, request, status);

  await raw(port, (head + "Host: localhost\r\nX-Large: ").padEnd(16384, "a"), 431, "");

  const partial = connect(port);
  await once(partial, "connect");
  partial.write("GET / HTTP/1.1\r\nHost: local");
  const get = (path) => fetch(base + path, { signal: AbortSignal.timeout(timeLimit(14000)) });
  const initial = await get("/state.json?after=0&timeout=10000");
  assert.equal(initial.status, 200);
  const snapshot = await initial.json();
  const { build, session } = snapshot;
  assert.ok(session && build > 0);
  assert.equal(initial.headers.get("x-tsdraft-session"), session);
  assert.equal(initial.headers.get("x-tsdraft-build"), String(build));
  assert.equal(initial.headers.get("cache-control"), "no-store");
  const first = await stream(base, session);
  const second = await stream(base, session);

  const picture = await (await get("/drawing.svg")).text();

  for (const events of [first, second]) {
    const event = await events.next("build");
    assert.deepEqual(event.state, snapshot);
    assert.deepEqual(event.shownState, snapshot);
    assert.equal(event.svg, picture);
    assert.deepEqual(event.swatches, { 0: "currentColor" });
    assert.deepEqual(event.layouts, []);
  }

  for (const query of ["after=1.25", "after=-1", "after=x", "after=1&timeout=-1"]) {
    const bad = await get("/state.json?" + query);
    assert.equal(bad.status, 400);
    assert.equal(await bad.text(), "after must be a build number, timeout milliseconds");
  }

  const stale = await get("/state.json?after=invalid&session=old-" + session + "&timeout=0");
  assert.equal(stale.status, 200);
  assert.equal((await stale.json()).build, build);
  const expired = await get("/state.json?after=" + build + "&after=0&timeout=30");
  assert.equal(expired.status, 202);
  assert.equal((await expired.json()).build, build);

  const waiting = get("/state.json?after=" + build + "&session=" + session + "&timeout=10000");
  const pages = await Promise.all(["/", "/mark.svg", "/missing"].map(get));
  assert.deepEqual(
    pages.map((page) => page.status),
    [200, 200, 404],
  );
  assert.match(await pages[0].text(), /<html/i);
  assert.equal(pages[1].headers.get("content-type"), "image/svg+xml");
  assert.equal(pages[1].headers.get("cache-control"), null);
  assert.ok((await pages[1].text()).includes("<svg"));
  partial.write("host\r\n\r\n");
  let wire = "";
  partial.setEncoding("utf8");

  for await (const chunk of partial) wire += chunk;
  assert.match(wire, /^HTTP\/1\.1 200 /);
  save(27);
  const update = await waiting;
  assert.equal(update.status, 200);
  const changed = await update.json();
  assert.ok(changed.build > build);
  assert.equal(changed.session, session);

  for (const events of [first, second]) {
    assert.equal((await events.next("start")).build, changed.build);
    assert.equal((await events.next("build")).state.build, changed.build);
    await events.close();
  }

  const resumed = await stream(base, session);
  const now = await resumed.next("build");
  assert.deepEqual(now.state, changed);
  assert.notEqual(now.svg, picture);
  writeFileSync(file, "{");
  assert.equal((await resumed.next("start")).build, changed.build + 1);
  const failed = await resumed.next("build");
  assert.equal(failed.state.ok, false);
  assert.equal(failed.svg, null);
  assert.deepEqual(failed.shownState, changed);
  assert.deepEqual(failed.state.outputs, changed.outputs);
  const reconnected = await stream(base, session);
  const retained = await reconnected.next("build");
  assert.deepEqual(retained.state, failed.state);
  assert.deepEqual(retained.shownState, changed);
  assert.equal(retained.svg, now.svg);
  await resumed.close();
  save(8);
  await reconnected.next("start");
  const recovered = await reconnected.next("build");
  assert.equal(recovered.state.ok, true);
  assert.equal(recovered.svg, await (await get("/drawing.svg")).text());
  // Leave a live stream open through shutdown.
}

try {
  save(5);
  const server = await start();
  const fallback = await start();
  assert.notEqual(fallback.port, server.port);
  await stop(fallback, "SIGINT");
  const busy = launch(server.port);
  const [code, signal] = await busy.closed;
  assert.equal(signal, null);
  assert.notEqual(code, 0, "an explicit occupied port must not fall back");
  await check(server);
  await stop(server, "SIGTERM");
  const again = await start(server.port);
  await stop(again, "SIGTERM");
  console.log("Standalone dev HTTP loopback, long polls, event streams and shutdown passed");
} finally {
  controller.abort();

  for (const socket of sockets) socket.destroy();

  for (const { child, closed } of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await closed;
  }

  rmSync(cwd, { recursive: true, force: true });
}
