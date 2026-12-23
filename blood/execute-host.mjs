// One explicitly authorized program per Node process. This adapter carries
// the CLI program runtime's IPC messages over pipes. It is NOT a sandbox.
// The program runs with the operator's full permissions.
import { createInterface } from "node:readline";
import { isFunction, isString } from "./module-guards.mjs";

const write = process.stdout.write.bind(process.stdout);
let log = "";

function capture(data, encoding, callback) {
  const done = isFunction(encoding) ? encoding : callback;
  log = (log + (isString(data) ? data : Buffer.from(data).toString())).slice(-8000);

  if (done) queueMicrotask(done);

  return true;
}

process.stdout.write = capture;

process.stderr.write = capture;

// A turn consists of exactly one message in each direction, even for
// Promise.all(). This prevents large simultaneous writes blocking the pipes.
const queued = [];
let waiting = false;
let finished = false;

function next() {
  if (waiting || finished || !queued.length) return;
  const message = queued.shift();
  waiting = true;

  if (message.type === "done") {
    finished = true;
    message.log = log;
  }

  write(JSON.stringify(message) + "\n");
}

process.send = (message) => {
  if (message.type === "ready") return;

  if (queued.length >= 256) throw new Error("Too many outstanding drawing requests");
  queued.push(message);
  next();
};

await import("./execute-program.mjs");

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let started = false;

for await (const line of input) {
  const packet = JSON.parse(line);

  if (packet.type !== (started ? "answer" : "run")) break;
  started = true;
  waiting = false;
  process.emit("message", packet);
  next();
}

process.exit(0);
