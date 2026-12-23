// Host a trusted drawing in a fresh Node process. Blood owns the deadline and all
// drawing operations. Keep the protocol separate even from direct writes to fd 1.
import { fork } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { Socket } from "node:net";
import { isAbsolute, relative, sep } from "node:path";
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
function trackImports(entries) {
  const named = entries && new Set();
  const indexes = entries && new Set();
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
      // Reuse the exact loaded URL, even if the path or a symlink changed since.
      if (entries?.has(specifier) && context.parentURL === import.meta.url) {
        return { url: specifier, shortCircuit: true };
      }

      if (/^(\.{0,2}\/|file:)/.test(specifier) && context.parentURL?.startsWith("file:")) {
        track(fileURLToPath(new URL(specifier, context.parentURL)));
      }

      const result = next(specifier, context);

      if (entries) {
        if (specifier === "tsdraft") named.add(result.url);

        // A source checkout or an aliased package also exposes callOf from
        // the sibling callsite module. Don't probe every imported index file.
        if (indexes.has(context.parentURL) && /^\.\/callsite\.[jt]s$/.test(specifier)) {
          entries.add(context.parentURL);
        }
      }

      return result;
    },
    load(url, context, next) {
      if (url.startsWith("file:")) {
        const path = fileURLToPath(url);
        track(path);

        if (entries) {
          if (named.has(url)) entries.add(url);

          if (
            path.endsWith(sep + "src" + sep + "index.ts") ||
            path.endsWith(sep + "dist" + sep + "index.js")
          ) {
            indexes.add(url);
          }
        }
      }

      return next(url, context);
    },
  });

  // A module may have caught the failed import.
  return () => {
    if (failure) throw failure;
  };
}

// The builder keeps records in a WeakMap keyed by the original arrays. Use
// only the library instances already in this drawing's module graph.
async function callReaders(entries, key = "callOf") {
  const readers = new Set();

  for (const url of entries) {
    try {
      const library = await import(url);
      const read = own(library, key);

      if (isFunction(read)) readers.add(read);
    } catch {
      // An optional library that failed to load cannot provide calls.
    }
  }

  return readers;
}

function own(value, key) {
  if (!isObject(value) || types.isProxy(value)) return undefined;

  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

// Each copy of tsdraft knows only the objects its builder made. Leave an
// unreadable stack empty without shifting the remaining statement or entity indices.
function siteOf(readers, subject, index, files, root) {
  for (const read of readers) {
    try {
      const call = read(subject, index);

      if (call === undefined) continue;
      const file = own(call, "file");
      const line = own(call, "line");
      const column = own(call, "column");

      if (!isString(file) || !Number.isSafeInteger(line) || !Number.isSafeInteger(column)) continue;
      let name = files.get(file);

      if (name === undefined) {
        name = file.startsWith("file://") ? fileURLToPath(file) : file;

        if (root !== undefined) {
          const from = relative(root, name);

          if (from !== ".." && !from.startsWith(".." + sep) && !isAbsolute(from)) name = from;
        }

        files.set(file, name);
      }

      return { file: name, line, column };
    } catch {
      // A stack formatter may throw. Try the next copy of the library.
    }
  }

  return null;
}

// Stream the table into the same bounded encoder as the drawing.
function writeCalls(model, readers, root, append, quote) {
  const files = new Map();

  function location(list, index) {
    if (!isObject(list[index])) return null;
    const site = siteOf(readers, list, index, files, root);

    return site ? site.file + ":" + site.line + ":" + site.column : null;
  }

  function calls(list) {
    append("[");

    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i++) {
        if (i) append(",");
        const at = location(list, i);

        if (at === null) append("null");
        else quote(at);
      }
    }

    append("]");
  }

  append(',"calls":{"entities":');
  calls(own(model, "entities"));
  append(',"layouts":[');
  const listed = own(model, "layouts");
  const layouts = Array.isArray(listed) ? listed : [];

  for (let i = 0; i < layouts.length; i++) {
    if (i) append(",");
    const layout = layouts[i];
    const name = own(layout, "name");

    append('{"name":');
    quote(isString(name) ? name : "");
    append(',"entities":');
    calls(own(layout, "entities"));
    append(',"viewports":');
    calls(own(layout, "viewports"));
    append("}");
  }

  append("]");
  const blocks = own(model, "blocks");

  if (Array.isArray(blocks) && blocks.length) {
    append(',"blocks":[');

    for (let i = 0; i < blocks.length; i++) {
      if (i) append(",");
      const block = blocks[i];
      const name = own(block, "name");
      append('{"name":');
      quote(isString(name) ? name : "");
      append(',"entities":');
      calls(own(block, "entities"));
      append(',"attributes":[');
      const attributes = own(block, "attributes");

      if (Array.isArray(attributes)) {
        for (let j = 0; j < attributes.length; j++) {
          if (j) append(",");
          const tag = own(attributes[j], "tag");
          const at = location(attributes, j);

          if (!isString(tag) || at === null) append("null");
          else {
            append("[");
            quote(tag);
            append(",");
            quote(at);
            append("]");
          }
        }
      }

      append("]}");
    }

    append("]");
  }

  append("}");
}

// Serialize only plain data. JSON.stringify on an object would call toJSON before
// even a replacer could reject it, and would change -0, non-finite numbers and holes.
// Bound the expanded bytes as we go, including repeated references to the same object.
function encode(data, readers, root, sites, cap = sites ? 16 * 1024 * 1024 : limit) {
  const open = new Set();
  const chunks = [];
  let pending = "";
  let size = 0;

  function flush() {
    const chunk = Buffer.from(pending);
    size += chunk.length;

    if (size > cap) throw new Error(tooLarge);
    chunks.push(chunk);
    pending = "";
  }

  function append(text) {
    pending += text;

    if (pending.length >= 32768) flush();
  }

  function quote(text) {
    if (text.length + size > cap) throw new Error(tooLarge);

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

    // Only consult the drawing after every field has passed the data checks.
    if (value === data && readers?.size && data.edit) {
      const files = new Map();
      append(',"statementCalls":[');

      for (let i = 0; i < data.edit.statements.length; i++) {
        if (i) append(",");
        write(siteOf(readers, data.edit, i, files), "statementCalls");
      }

      append("]");
    }

    append(array ? "]" : "}");
    open.delete(value);
  }

  if (sites) writeCalls(sites, readers, root, append, quote);
  else write(data, "exports");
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

// The child has a separate data pipe. Neither the module's console output
// nor its stdin can be mistaken for the read supplied by Blood.
async function editInput() {
  const input = new Socket({ fd: 4, readable: true, writable: false });
  const chunks = [];
  let bytes = 0;

  for await (const chunk of input) {
    bytes += chunk.length;

    if (bytes > 128 * 1024 * 1024) throw new Error("Edit input exceeds 128 MiB");
    chunks.push(chunk);
  }

  let data;

  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes));
    data = JSON.parse(text);
  } catch {
    throw new Error("Expected edit input as UTF-8 JSON");
  }

  if (!object(data) || !object(data.read) || (data.xrefs !== undefined && !object(data.xrefs))) {
    throw new Error("Expected edit input with a read object and optional xrefs object");
  }

  return data;
}

async function buildEdit(file, entries, check) {
  const build = own(file, "build");
  const source = own(file, "source");

  if (!isFunction(build) || !object(source)) {
    throw new Error("The default export must be an edit file made by editDrawing");
  }

  const flag = Object.getOwnPropertyDescriptor(file, "takesXrefs");

  if (flag && (!("value" in flag) || ![true, false, undefined].includes(flag.value))) {
    throw new Error("Expected a boolean takesXrefs on the edit file");
  }

  const takesXrefs = flag?.value === true;
  const header = encode({ source, takesXrefs });

  if (
    !isString(own(source, "file")) ||
    !isString(own(source, "sha256")) ||
    !isString(own(source, "name"))
  ) {
    throw new Error("Expected file, sha256 and name strings in the edit source");
  }

  check();

  if (process.exitCode) throw new Error("The edit module exited with code " + process.exitCode);
  process.send({ cmd: "tsdraft-source", header });
  const { read, xrefs = {} } = await editInput();
  const edit = build.call(file, () => read, takesXrefs ? xrefs : {});
  check();

  if (!object(edit) || !Array.isArray(own(edit, "statements"))) {
    throw new Error("Expected the edit builder to return an Edit with statements");
  }

  const readers = await callReaders(entries, "statementCall");

  return encode({ edit }, readers);
}

async function load(path, mode) {
  const calls = mode === "--calls";
  const entries = calls || mode === "--edit" ? new Set() : undefined;
  const root = calls ? process.cwd() : undefined;

  if (calls) globalThis.TSDRAFT_RECORD_CALLS = true;
  const check = trackImports(entries);
  const module = await import(pathToFileURL(path).href);

  if (!("default" in module)) throw new Error("The file has no default export. Export d.build()");

  if (mode === "--edit") return { body: await buildEdit(module.default, entries, check) };
  const make = module.default;
  const value = isFunction(make) ? await make() : make;
  check();

  if (builder(value)) {
    throw new Error("The default export is a builder. Export d.build() instead");
  }

  const { xrefs, standard, intent } = module;
  const readers = entries?.size ? await callReaders(entries) : undefined;
  const body = encode({ drawing: value, xrefs, standard, intent });

  if (!drawing(value))
    throw new Error("The default export must be a Drawing, or a function that returns one");

  if (xrefs !== undefined) checkXrefs(xrefs);

  if (standard !== undefined && !object(standard))
    throw new Error("The export 'standard' must be an object");

  if (intent !== undefined && !object(intent))
    throw new Error("The export 'intent' must be an object");

  // Call sites are optional. A long stack path or a drawing close to the
  // byte limit must not turn a successful build into a failed one.
  if (readers?.size) {
    try {
      return { body, sites: encode(undefined, readers, root, value) };
    } catch {
      return { body };
    }
  }

  return { body };
}

function describe(error) {
  try {
    const message = error instanceof Error ? error.message : String(error);

    if (isString(message) && message) return message.slice(0, 8000).toWellFormed();
  } catch {
    // A value thrown by a module may not convert to a string.
  }

  return "Cannot load drawing module";
}

// Only the VM can observe a thrown value or materialize its lazy stack.
// Blood selects the project frame, remaps locations and builds the report.
function exceptionOf(cause) {
  if (cause instanceof Error) {
    const info = {
      name: isString(cause.name) ? cause.name.slice(0, 256).toWellFormed() : "Error",
      emptyMessage: cause.message === "",
      code: isString(cause.code) ? cause.code.slice(0, 1024).toWellFormed() : null,
      stack: "",
    };

    try {
      const stack = cause.stack;

      if (isString(stack)) info.stack = stack.slice(0, 65536).toWellFormed();
      const diagnostics = own(cause, "diagnostics");

      if (Array.isArray(diagnostics))
        info.diagnostics = JSON.parse(encode(diagnostics, undefined, undefined, undefined, 524288));
    } catch {
      // A custom stack formatter or non-data diagnostics are optional.
    }

    return info;
  }

  let thrown;

  try {
    thrown = isString(cause)
      ? cause.slice(0, 8000).toWellFormed()
      : encode(cause, undefined, undefined, undefined, 8000).toString();
  } catch {
    thrown = "an unprintable value";
  }

  return { name: "Error", thrown, stack: "" };
}

async function run(path, mode) {
  let result;

  try {
    result = await load(path, mode);
  } catch (error) {
    result = { error: describe(error) };

    if (process.argv[5] === "--report") result.exception = exceptionOf(error);
  }

  // Drain queued output, then exit even when the drawing has active timers.
  await Promise.all(
    [process.stdout, process.stderr].map(
      (stream) => new Promise((resolve) => stream.write("", resolve)),
    ),
  );
  process.send({ cmd: "tsdraft-result", ...result }, () => process.exit(process.exitCode ?? 0));
}

// The worker has encoded the user data without running toJSON. Join the host's
// metadata at the last brace, checking the complete UTF-8 frame before writing.
function reply(body, metadata, newline, flushed, sites) {
  const tail = Buffer.from("," + JSON.stringify(metadata).slice(1) + newline);

  if (body.length - 1 + tail.length > limit) return false;
  process.stdout.write(body.subarray(0, -1));

  if (sites && body.length - 1 + tail.length + sites.length <= limit) process.stdout.write(sites);
  process.stdout.write(tail, flushed);

  return true;
}

function host(path, mode) {
  // Worker threads share descriptors, so writes via fs or native code could
  // land in the JSON. Only this process has the real stdout.
  const args = [path, "--worker"];
  const editing = mode === "--edit";
  const newline = editing ? "\n" : "";
  const stdio = ["ignore", "pipe", "pipe", "ipc"];

  if (editing) stdio.push("pipe");

  if (editing || mode === "--calls") args.push(mode);

  const watch = process.argv[4] === "--watch";
  const report = watch || process.argv[4] === "--report";

  if (report) args.push("--report");

  const child = fork(import.meta.filename, args, { serialization: "advanced", stdio });
  const input = child.stdio[4];
  const files = [];
  let log = "";
  let body, sites, exception;
  let observations = 0;
  let observedBytes = 0;
  let error;
  let requested = false;

  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8").on("data", (chunk) => {
      log = (log + chunk).slice(-8000);
    });
  }

  // A rejected or oversized read may close the pipe before the last write.
  input?.on("error", () => input.destroy());

  child.on("message", (message) => {
    if (message?.cmd === "tsdraft-file") {
      const pair = message.file;

      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !isString(pair[0]) ||
        !(pair[1] === null || isString(pair[1])) ||
        pair[0].length > 16384 ||
        pair[1]?.length > 32768 ||
        ++observations > 4096
      ) {
        error = "Invalid module dependency";
        child.kill("SIGKILL");

        return;
      }

      // Send each observation before the import can stall. A record
      // separator cannot be the first byte of a JSON result or header.
      const line = "\x1e" + JSON.stringify({ files: [pair] }) + "\n";
      observedBytes += Buffer.byteLength(line);

      if (observedBytes > limit) {
        error = tooLarge;
        child.kill("SIGKILL");

        return;
      }

      if (watch) process.stdout.write(line);
      else files.push(pair);
    }

    if (message?.cmd === "tsdraft-source" && editing && !requested) {
      requested = true;

      const sent = reply(message.header, { files }, newline, () => {
        if (!input.destroyed) process.stdin.pipe(input);
      });

      if (!sent) {
        error = tooLarge;
        child.kill("SIGKILL");
      }
    }

    if (message?.cmd === "tsdraft-result") {
      error = message.error;

      if (report) exception = message.exception;
      body = message.body;
      sites = message.sites;
    }
  });

  child.on("error", (cause) => {
    error = describe(cause);
  });

  child.on("close", (code, signal) => {
    if (requested) {
      process.stdin.unpipe(input);
      process.stdin.pause();
    }

    if (signal) error ??= "Drawing process stopped by " + signal;
    else if (code !== 0) error = "Drawing process exited with code " + code;
    else if (!body && !error) error = "Drawing process exited without returning a drawing";

    const metadata = { files, log: log.toWellFormed() };

    if (!error && reply(body, metadata, newline, undefined, sites)) return;

    const failure = Buffer.from(
      JSON.stringify({ error: (error ?? tooLarge).toWellFormed(), exception }),
    );

    // Even a failure can exceed the wire budget through long, escaped realpaths.
    if (!reply(failure, metadata, newline)) {
      process.stdout.write(
        JSON.stringify({ error: tooLarge, files: files.slice(0, 1), log: metadata.log }) + newline,
      );
    }
  });
}

if (process.argv[3] === "--worker" && process.send) await run(process.argv[2], process.argv[4]);
else host(process.argv[2], process.argv[3]);
