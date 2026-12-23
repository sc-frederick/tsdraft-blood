// Blood chooses the package, module and input. Only the restricted child
// imports reader code. Its fd 3 is separate from logs and from the
// supervisor's first line, which describes the stream sent to the reader.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  fstatSync,
  readFileSync,
  realpathSync,
  statSync,
  writeSync,
} from "node:fs";
import { Readable } from "node:stream";
import { Socket } from "node:net";
import { basename, parse } from "node:path";
import { pathToFileURL } from "node:url";
import { isFunction } from "./module-guards.mjs";

const MB = 1024 * 1024;
const maxFile = 1024 * MB;
const maxAnswer = 128 * MB;
const host = import.meta.filename;
const parent = process.ppid;
const message = (e) => (e instanceof Error ? e.message : String(e)).slice(0, 2000);

function loadingError(error) {
  try {
    return deniedPath(error) ?? message(error);
  } catch {
    // An error thrown during import can have a getter for code or cause.
    return message(error);
  }
}

function deniedPath(error) {
  let at = error;

  for (let depth = 0; depth <= 8 && at; depth++) {
    if (at.code === "ERR_ACCESS_DENIED" && at.permission === "FileSystemRead") {
      const path = at.resource || "a file";

      const advice = /(^|[\\/])node_modules[\\/]tsdraft([\\/]|$)/.test(path)
        ? ". Link the reader's tsdraft directly to the running tsdraft's folder"
        : "";

      return `it was denied reading ${path}, which is outside its own folder and the running tsdraft's${advice}`;
    }

    at = at.cause;
  }
}

function answer(value) {
  let text;

  try {
    text = JSON.stringify(value);
  } catch (error) {
    text = JSON.stringify({ malformed: "it is not JSON: " + message(error) });
  }

  const data = Buffer.from(text);

  for (let pos = 0; pos < data.length;) pos += writeSync(3, data, pos);
  process.exit(0);
}

async function read(name, options, module, action) {
  if (!process.permission) throw new Error("The reader needs Node permissions");
  setInterval(() => process.ppid !== parent && process.exit(1), 1000).unref();
  let fn;
  let editor;

  try {
    const loaded = await import(pathToFileURL(module).href);

    if (action === "edit" || action === "editor-read") {
      editor = loaded.editor;

      if (!isFunction(editor?.read) || !isFunction(editor?.edit))
        throw new Error(module + " exports no editor");
    } else {
      fn = loaded.readDrawingFile;

      if (!isFunction(fn)) throw new Error(module + " exports no readDrawingFile");
    }
  } catch (error) {
    answer({ error: loadingError(error), loading: true });
  }

  try {
    // Node can expose a Linux socket pair as an empty stdin in a sandbox.
    const input = process.stdin;

    const socket =
      process.platform === "linux" && !(input instanceof Socket) && fstatSync(0).isSocket();

    const stream = socket ? createReadStream("", { fd: 0, autoClose: false }) : input;

    if (action === "supervise") answer({ read: await fn(stream, name, JSON.parse(options)) });

    // The bounded config (possibly a full edit) precedes the source on
    // stdin. Neither the edit nor its contents become command arguments.
    const parts = [];

    for await (const part of stream) parts.push(part);
    const payload = Buffer.concat(parts);
    const offset = Number(options);
    const config = JSON.parse(payload.toString("utf8", 0, offset));
    const inputBytes = payload.subarray(offset);

    if (!editor) answer({ read: await fn(Readable.from(inputBytes), name, config) });

    const read = await editor.read(
      inputBytes,
      config.only,
      config.blocks,
      action === "edit" || config.fieldText,
    );

    if (action === "editor-read") answer({ read });
    const bytes = editor.edit(inputBytes, config, read);

    if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 64 * MB)
      throw new Error("Expected an edited copy up to 64 MiB");
    answer({ written: Buffer.from(bytes).toString("base64") });
  } catch (error) {
    answer({ error: message(error), loading: false });
  }
}

function ended(code, signal, stderr) {
  if (stderr.includes("heap out of memory"))
    return "the reading process ran out of memory, over its heap of 2048 MB";

  if (signal === "SIGXCPU")
    return "the reading process used its limit of CPU time, the timeout and 30 seconds, before it answered";

  const last = stderr.trim().split("\n").at(-1)?.slice(0, 300);
  const why = signal ? "with " + signal : "with exit code " + code;

  return "the reading process ended " + why + " before it answered" + (last ? ": " + last : "");
}

function skip(skipped) {
  process.stdout.write(JSON.stringify({ skipped }) + "\n");
}

function supervise(own, folder, link, module, file, options) {
  const allowed = process.allowedNodeEnvironmentFlags;
  const flag = ["--permission", "--experimental-permission"].find((key) => allowed.has(key));

  if (!flag || !allowed.has("--allow-fs-read")) return skip("The reader needs Node permissions");
  const paths = [own, folder];

  if (link && realpathSync.native(link) === own) paths.push(link);

  // Neither a root nor a pattern is a package-sized permission.
  for (const path of paths)
    if (path === parse(path).root || /[*,]/.test(path))
      return skip("Unsafe reader permission path");

  const pinned = mode !== "supervise" ? readFileSync(0) : undefined;
  const offset = pinned ? Number(options) : 0;

  if (pinned) {
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > pinned.length ||
      offset > 64 * MB ||
      pinned.length - offset > 64 * MB
    )
      return skip("Invalid reader input");
  } else {
    let stat;

    try {
      stat = statSync(file);
    } catch (e) {
      return skip("the file cannot be read: " + message(e));
    }

    if (!stat.isFile()) return skip("it is not a file");

    if (stat.size > maxFile)
      return skip(`the file is ${Math.round(stat.size / MB)} MB, over the limit of 1024 MB`);
  }

  const args = [
    "--max-old-space-size=2048",
    flag,
    ...paths.map((path) => "--allow-fs-read=" + path),
    host,
    "read",
    basename(file),
    options,
    module,
    mode,
  ];

  const limits = ["--core=1:1", "--cpu=150:155", "--"];
  const cap = spawnSync("prlimit", [...limits, "true"], { stdio: "ignore" }).status === 0;

  const child = spawn(
    cap ? "prlimit" : process.execPath,
    cap ? [...limits, process.execPath, ...args] : args,
    { stdio: ["pipe", "ignore", "pipe", "pipe"] },
  );

  const source = pinned ? Readable.from(pinned) : createReadStream(file);
  const hash = createHash("sha256");
  const chunks = [];
  let bytes = 0;
  let whole = false;
  let size = 0;
  let tail = "";
  let done = false;

  function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    source.destroy();
  }

  function close(skipped) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    stop();

    if (skipped) return skip(skipped);
    process.stdout.write(JSON.stringify({ bytes, sha256: hash.digest("hex"), whole }) + "\n");

    for (const chunk of chunks) process.stdout.write(chunk);
  }

  const timer = setTimeout(() => close("the read took longer than 120 s, and was ended"), 120000);
  process.once("exit", stop);

  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(1));
  setInterval(() => process.ppid !== parent && process.exit(1), 1000).unref();

  source.on("error", (e) => close("the file cannot be read: " + message(e)));
  source.on("data", (chunk) => {
    // Pinned inputs arrive as one Buffer. Its config is outside the digest.
    if (pinned) chunk = chunk.subarray(offset);
    bytes += chunk.length;

    if (bytes > maxFile) return close("the file grew over the limit of 1024 MB as it was read");
    hash.update(chunk);
  });
  source.on("end", () => (whole = true));
  child.stdin.on("error", () => source.destroy());
  source.pipe(child.stdin);
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (text) => (tail = (tail + text).slice(-4000)));
  child.stdio[3].on("data", (chunk) => {
    if (done) return;
    size += chunk.length;

    if (size > maxAnswer) return close("the reader's answer is over the limit of 128 MB");
    chunks.push(chunk);
  });
  child.stdio[3].on("error", () => close("the reader's answer is malformed: it is not JSON"));
  child.once("error", (e) => close("the reading process could not start: " + message(e)));
  child.once("close", (code, signal) => close(size ? undefined : ended(code, signal, tail)));
}

const [mode, ...args] = process.argv.slice(2);

if (["supervise", "bytes", "editor-read", "edit"].includes(mode)) supervise(...args);
else if (mode === "read") await read(...args);
else process.exitCode = 64;
