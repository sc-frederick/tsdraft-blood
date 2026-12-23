// Host a trusted drawing in a fresh Node process. Blood owns the deadline and all
// drawing operations. Keep the protocol separate even from direct writes to fd 1.
import { fork } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { types } from "node:util";
import { isFunction, isNumber, isObject, isString } from "../cli/src/guards.ts";

const limit = 64 * 1024 * 1024;
const tooLarge = "Drawing module output exceeds 64 MiB";

function version(path) {
  try {
    const s = statSync(path, { bigint: true });

    return `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}:${realpathSync.native(path)}`;
  } catch {
    return null;
  }
}

// Observe both the spelling followed by resolve (even if missing) and the file
// read by load. A second version in the same build tells dev to rebuild again.
function trackImports() {
  const seen = new Map();
  let count = 0;
  let bytes = 0;
  let failure;

  function track(path) {
    if (path.includes(sep + "node_modules" + sep)) return;
    const stamp = version(path);
    const versions = seen.get(path) ?? new Set();

    if (versions.has(stamp)) return;
    bytes += Buffer.byteLength(path);

    if (++count > 4096 || bytes > 4 * 1024 * 1024) {
      failure = new Error("Too many drawing dependencies (4096 files or 4 MiB of paths)");
      throw failure;
    }

    versions.add(stamp);
    seen.set(path, versions);
    process.send({ cmd: "tsdraft-file", file: [path, stamp] });
  }

  registerHooks({
    resolve(specifier, context, next) {
      if (/^(\.{0,2}\/|file:)/.test(specifier) && context.parentURL?.startsWith("file:")) {
        track(fileURLToPath(new URL(specifier, context.parentURL)));
      }

      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith("file:")) track(fileURLToPath(url));

      return next(url, context);
    },
  });

  // A module may have caught the failed import.
  return () => {
    if (failure) throw failure;
  };
}

// Serialize only plain data. JSON.stringify on an object would call toJSON before
// even a replacer could reject it, and would change -0, non-finite numbers and holes.
// Bound the expanded bytes as we go, including repeated references to the same object.
function encode(data) {
  const open = new Set();
  const chunks = [];
  let pending = "";
  let size = 0;

  function flush() {
    const chunk = Buffer.from(pending);
    size += chunk.length;

    if (size > limit) throw new Error(tooLarge);
    chunks.push(chunk);
    pending = "";
  }

  function append(text) {
    pending += text;

    if (pending.length >= 32768) flush();
  }

  function quote(text) {
    if (text.length + size > limit) throw new Error(tooLarge);

    if (text.length <= 32768) return append(JSON.stringify(text));

    // Escapes can expand one character to six bytes. Split before quoting,
    // keeping each surrogate pair together even at a chunk boundary.
    append('"');
    let start = 0;

    while (start < text.length) {
      let end = Math.min(start + 32768, text.length);
      const last = text.charCodeAt(end - 1);

      if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
      append(JSON.stringify(text.slice(start, end)).slice(1, -1));
      start = end;
    }

    append('"');
  }

  function write(value, path) {
    if (value === null || value === true || value === false) return append(String(value));

    if (isString(value)) return quote(value);

    if (Number.isFinite(value)) {
      return append(Object.is(value, -0) ? "-0" : String(value));
    }

    if (!isObject(value) || types.isProxy(value)) {
      const type = isNumber(value) ? String(value) : "expected plain data";
      throw new Error(path + " cannot be written as JSON (" + type + ")");
    }

    const array = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);

    if (!array && prototype !== Object.prototype && prototype !== null) {
      throw new Error(path + " must be a plain JSON object");
    }

    if (open.has(value)) throw new Error(path + " contains a circular reference");
    open.add(value);
    append(array ? "[" : "{");
    let count = 0;

    for (const key of Reflect.ownKeys(value)) {
      if (array && key === "length") continue;
      const field = Object.getOwnPropertyDescriptor(value, key);

      if (!isString(key) || !field.enumerable || !("value" in field)) {
        throw new Error(path + " must contain only enumerable JSON data fields");
      }

      if (array && key !== String(count)) throw new Error(path + " must be a dense array");

      if (!array && field.value === undefined) continue;

      if (count++ > 0) append(",");

      if (!array) {
        quote(key);
        append(":");
      }

      write(field.value, path + (array ? "[" + key + "]" : "." + key));
    }

    if (array && count !== value.length) throw new Error(path + " must be a dense array");
    append(array ? "]" : "}");
    open.delete(value);
  }

  write(data, "exports");
  flush();

  return Buffer.concat(chunks, size);
}

function object(value) {
  return isObject(value) && !Array.isArray(value);
}

function drawing(value) {
  return (
    object(value) &&
    Array.isArray(value.layers) &&
    Array.isArray(value.entities) &&
    isString(value.units)
  );
}

// Check the same module boundary as the CLI. The actual drawing and checks
// are validated by Blood. The encoder has already refused cycles and getters.
function checkXrefs(refs) {
  if (!object(refs)) throw new Error("The export 'xrefs' must be an object");

  for (const [name, given] of Object.entries(refs)) {
    const pair = object(given) && Object.hasOwn(given, "drawing");

    if (!drawing(pair ? given.drawing : given)) {
      throw new Error("Expected a Drawing or { drawing, xrefs } for xref " + name);
    }

    if (pair && given.xrefs !== undefined) checkXrefs(given.xrefs);
  }
}

// A DrawingBuilder has build on its prototype. Do not run an accessor to test it.
function builder(value) {
  for (let at = value; isObject(at) && !types.isProxy(at); at = Object.getPrototypeOf(at)) {
    const field = Object.getOwnPropertyDescriptor(at, "build");

    if (field) return isFunction(field.value);
  }

  return false;
}

async function load(path) {
  const check = trackImports();
  const module = await import(pathToFileURL(path).href);

  if (!("default" in module)) throw new Error("The file has no default export. Export d.build()");
  const make = module.default;
  const value = isFunction(make) ? await make() : make;
  check();

  if (builder(value)) {
    throw new Error("The default export is a builder. Export d.build() instead");
  }

  const { xrefs, standard, intent } = module;
  const body = encode({ drawing: value, xrefs, standard, intent });

  if (!drawing(value))
    throw new Error("The default export must be a Drawing, or a function that returns one");

  if (xrefs !== undefined) checkXrefs(xrefs);

  if (standard !== undefined && !object(standard))
    throw new Error("The export 'standard' must be an object");

  if (intent !== undefined && !object(intent))
    throw new Error("The export 'intent' must be an object");

  return body;
}

function describe(error) {
  return (
    (error instanceof Error ? error.message : String(error)).slice(0, 8000) ||
    "Cannot load drawing module"
  );
}

async function run(path) {
  let result;

  try {
    result = { body: await load(path) };
  } catch (error) {
    result = { error: describe(error) };
  }

  // Drain queued output, then exit even when the drawing has active timers.
  await Promise.all(
    [process.stdout, process.stderr].map(
      (stream) => new Promise((resolve) => stream.write("", resolve)),
    ),
  );
  process.send({ cmd: "tsdraft-result", ...result }, () => process.exit(process.exitCode ?? 0));
}

function host(path) {
  // Worker threads share descriptors, so writes via fs or native code could
  // land in the JSON. Only this process has the real stdout.
  const child = fork(import.meta.filename, [path, "--worker"], {
    serialization: "advanced",
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });

  const files = [];
  let log = "";
  let body;
  let error;

  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8").on("data", (chunk) => {
      log = (log + chunk).slice(-8000);
    });
  }

  child.on("message", (message) => {
    if (message?.cmd === "tsdraft-file") files.push(message.file);

    if (message?.cmd === "tsdraft-result") {
      error = message.error;
      body = message.body;
    }
  });

  child.on("error", (cause) => {
    error = describe(cause);
  });

  child.on("close", (code, signal) => {
    const tail = Buffer.from("," + JSON.stringify({ files, log: log.toWellFormed() }).slice(1));

    if (signal) error = "Drawing process stopped by " + signal;
    else if (code !== 0) error = "Drawing process exited with code " + code;
    else if (!body && !error) error = "Drawing process exited without returning a drawing";
    else if (body && body.length - 1 + tail.length > limit) error = tooLarge;

    const head = error
      ? Buffer.from(JSON.stringify({ error: error.toWellFormed() }).slice(0, -1))
      : body.subarray(0, -1);

    // Even a failure can exceed the wire budget through long, escaped realpaths.
    if (head.length + tail.length > limit) {
      process.stdout.write(
        JSON.stringify({ error: tooLarge, files: files.slice(0, 1), log: log.toWellFormed() }),
      );

      return;
    }

    process.stdout.write(head);
    process.stdout.write(tail);
  });
}

if (process.argv[3] === "--worker" && process.send) await run(process.argv[2]);
else host(process.argv[2]);
