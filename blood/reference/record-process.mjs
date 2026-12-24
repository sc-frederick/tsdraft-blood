// node:child_process with each run of a program in blood/dist/ saved by record.mjs.
// Every run is repeated in a fresh folder with no Node on its PATH. One that then gives
// something else is counted and left out, since a test could not repeat it either.
import * as real from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { zstdCompressSync } from "node:zlib";

export * from "node:child_process";

const dist = join(import.meta.dirname, "../dist");
const repo = join(import.meta.dirname, "../..");
const base = tmpdir();
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
// Leave out runs on whole font folders and the like. The reference has 50 MB in all.
const HEAVY = 1_000_000;
const cases = new Map();
const seen = new Set();
const unstable = [];
// Every path an earlier run made. A later run rarely needs them.
const outputs = new Set();

// Copies of the built programs are kept by name.
const programs = new Map();

for (const name of fs.readdirSync(dist)) {
  const found = fs.statSync(join(dist, name));
  if (found.isFile()) programs.set(found.size, name);
}

function builtProgram(bytes) {
  if (bytes.length < 1_000_000) return;
  const name = programs.get(bytes.length);

  if (name && fs.readFileSync(join(dist, name)).equals(bytes)) return name;
}

function tree(root) {
  const found = new Map();
  const inodes = new Map();

  function walk(folder) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const name = relative(root, path);
      if (entry.isDirectory()) {
        found.set(name, { dir: true });
        try {
          walk(path);
        } catch {
          found.set(name, { odd: true });
        }
      } else if (entry.isSymbolicLink()) found.set(name, { link: fs.readlinkSync(path) });
      else if (entry.isFile()) {
        try {
          const { mode, nlink, ino } = fs.statSync(path);
          const first = nlink > 1 ? inodes.get(ino) : undefined;
          if (nlink > 1 && !first) inodes.set(ino, name);
          found.set(name, { bytes: fs.readFileSync(path), mode: mode & 0o777, hard: first });
        } catch {
          found.set(name, { odd: true });
        }
      } else found.set(name, entry.isFIFO() ? { fifo: true } : { odd: true });
    }
  }

  if (fs.existsSync(root)) walk(root);
  return found;
}

// Replace the temporary folder, wall times and process ids, which differ on each run.
export function settle(bytes, root) {
  const text = Buffer.from(bytes).toString("utf8");
  if (!Buffer.from(text).equals(Buffer.from(bytes))) return Buffer.from(bytes);
  return Buffer.from(
    text
      .replaceAll(root, "{root}")
      .replaceAll(root.slice(1), "{bare}")
      .replaceAll(dist, "{dist}")
      .replaceAll(repo + "/", "{root}/repo/")
      .replace(/(\\?"(?:ms|\w+Ms|pid|finishedAt|startedAt)\\?": ?)[\d.]+/g, "$10")
      .replace(/(\\?"(?:finishedAt|startedAt|at|written)\\?": ?\\?")20\d\d-[^"\\]+/g, "$1{time}")
      .replace(/(\\?"timings\\?": ?)\{[^}]*\}/g, "$1{times}")
      .replace(/blood-[0-9a-f-]{8,}/g, "blood-{session}"),
  );
}

function changes(before, after, root) {
  const made = [];
  const gone = [...before.keys()].filter((k) => !after.has(k)).sort();
  for (const [path, now] of after) {
    const old = before.get(path);
    if (now.dir || now.odd || now.fifo) {
      if (!old) made.push({ path, dir: true });
    } else if (now.link !== undefined) {
      if (old?.link !== now.link) made.push({ path, link: now.link.replaceAll(root, "{root}") });
    } else if (!old?.bytes || !old.bytes.equals(now.bytes)) {
      made.push({ path, bytes: settle(now.bytes, root) });
    }
  }
  made.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { made, gone };
}

const outcome = (r, change, root) => ({
  status: r.status,
  signal: r.signal ?? null,
  stdout: settle(r.stdout ?? "", root),
  stderr: settle(r.stderr ?? "", root),
  ...change,
});

function differs(a, b) {
  if (a.status !== b.status)
    return `status ${a.status} then ${b.status}: ${b.stderr.toString().slice(0, 200)}`;
  for (const k of ["stdout", "stderr"])
    if (!a[k].equals(b[k])) {
      const i = a[k].findIndex((x, j) => x !== b[k][j]);
      return `${k} at ${i}: ${a[k].subarray(Math.max(0, i - 40), i + 60)} | ${b[k].subarray(Math.max(0, i - 40), i + 60)}`;
    }
  const names = (x) =>
    JSON.stringify([x.gone, x.made.map((f) => [f.path, f.link, f.bytes && sha(f.bytes)])]);
  if (names(a) !== names(b))
    return "files " + names(a).slice(0, 300) + " | " + names(b).slice(0, 300);
}

// Run a case again in a fresh folder. Gives what differs, if anything.
function repeat(entry, files) {
  const root = fs.mkdtempSync("/tmp/abrecord-again-");
  const fill = (text) => text.replaceAll("{root}", root).replaceAll("{dist}", dist);
  // Files such as saved plans can hold absolute paths.
  const move = (bytes) =>
    bytes?.includes(base) ? Buffer.from(bytes.toString("utf8").replaceAll(base, root)) : bytes;
  let odd = false;

  for (const [path, f] of files) {
    const to = join(root, path);
    fs.mkdirSync(dirname(to), { recursive: true });

    if (f.dir) fs.mkdirSync(to, { recursive: true });
    else if (f.odd) odd = true;
    else if (f.fifo) real.spawnSync("mkfifo", [to]);
    else if (f.hard && fs.existsSync(join(root, f.hard))) fs.linkSync(join(root, f.hard), to);
    else if (f.link !== undefined) fs.symlinkSync(f.link.replaceAll(base, root), to);
    else {
      fs.writeFileSync(to, move(f.bytes));
      fs.chmodSync(to, f.mode);
    }
  }

  fs.mkdirSync(join(root, entry.cwd), { recursive: true });
  const prior = tree(root);
  const env = entry.env.map((e) => fill(e).split(/=(.*)/s).slice(0, 2));

  const again = real.spawnSync(join(dist, entry.program), entry.args.map(fill), {
    cwd: join(root, entry.cwd),
    env: { PATH: "/usr/bin:/bin", HOME: root, ...Object.fromEntries(env) },
    input: move(entry.stdin),
    maxBuffer: 1 << 29,
    timeout: 60000,
  });

  const second = outcome(again, changes(prior, tree(root), root), root);

  for (const [path, f] of tree(root)) if (f.dir) fs.chmodSync(join(root, path), 0o755);
  fs.rmSync(root, { recursive: true, force: true });

  return odd ? "it uses a pipe, device or locked file" : differs(entry.wanted, second);
}

function record(program, args, options, run) {
  const name = basename(program);
  const given = options.cwd ?? process.cwd();
  const cwd = resolve(given instanceof URL ? given.pathname : String(given));

  if (args.some((a) => /\.[mc]?[jt]sx?$|^--(reader|module)/.test(String(a)))) {
    unstable.push([name, args, "it runs JavaScript or TypeScript"]);
    return run();
  }

  const before = tree(base);
  const result = run();
  const after = tree(base);

  if (result.error) {
    unstable.push([name, args, "did not run: " + result.error.message]);
    return result;
  }

  const files = new Map(before);

  // Copy what it names from the repository beside its temporary files.
  function shared(path) {
    if (path === dist) return "{dist}";
    const rel = relative(repo, path);

    if (rel === "" || rel.startsWith("..") || !fs.existsSync(path)) return;

    if (fs.statSync(path).isDirectory()) {
      if (path === cwd) return;
      files.set(join("repo", rel), { dir: true });
      for (const [k, v] of tree(path)) files.set(join("repo", rel, k), v);
    } else files.set(join("repo", rel), { bytes: fs.readFileSync(path), mode: 0o644 });

    return join("{root}/repo", rel);
  }

  const moved = args.map(String).map((arg) => {
    if (arg.includes(base)) return arg.replaceAll(base, "{root}");

    if (arg === "" || arg === "-" || arg.startsWith("--") || !/[./]/.test(arg)) return arg;
    const path = resolve(cwd, arg);

    return (!path.startsWith(base) && shared(path)) || arg;
  });

  const env = Object.entries(options.env ?? {})
    .filter(([k, v]) => v !== undefined && process.env[k] !== v && k !== "PATH")
    .map(([k, v]) => `${k}=${String(v).replaceAll(base, "{root}")}`);

  env.push("TSDRAFT_SYSTEM_FONTS=0");

  const feedback = (options.env ?? process.env).TSDRAFT_FEEDBACK;

  if (feedback !== undefined && !env.some((e) => e.startsWith("TSDRAFT_FEEDBACK="))) {
    env.push("TSDRAFT_FEEDBACK=" + feedback);
  }

  const inside = relative(base, cwd);

  const entry = {
    program: name,
    args: moved,
    cwd: inside.startsWith("..") ? "" : inside,
    env,
    stdin: options.input === undefined ? undefined : Buffer.from(options.input),
    files,
    wanted: outcome(result, changes(before, after, base), base),
  };

  const listed = [...files].map(([k, v]) => [k, v.dir, v.link, v.bytes && sha(v.bytes)]);
  const key = sha(
    JSON.stringify([name, moved, inside, env, entry.stdin && sha(entry.stdin), listed]),
  );

  if (seen.has(key)) return result;
  seen.add(key);

  // Leave out what earlier runs made, unless this one then goes differently.
  const lean = new Map([...files].filter(([path]) => !outputs.has(path)));
  let why = repeat(entry, lean);

  if (!why) entry.files = lean;
  else if (lean.size < files.size) why = repeat(entry, files);

  for (const { path } of entry.wanted.made) outputs.add(path);
  let weight = 0;

  for (const f of entry.files.values()) {
    if (!f.bytes) continue;
    f.program = builtProgram(f.bytes);

    if (!f.program) weight += zstdCompressSync(f.bytes).length;
  }

  if (!why && weight > HEAVY) why = `its files take ${weight} bytes`;

  if (why) unstable.push([name, moved, why]);
  else cases.set(key, entry);

  return result;
}

const ours = (program) =>
  String(program).includes("/dist/") || String(program).startsWith("dist/")
    ? dirname(resolve(String(program))) === dist
    : false;

export function spawnSync(program, args, options) {
  if (!Array.isArray(args)) return real.spawnSync(program, args, options);
  const run = () => real.spawnSync(program, args, options);
  return ours(program) ? record(resolve(program), args, options ?? {}, run) : run();
}

export function execFileSync(program, args, options) {
  const real1 = () => real.execFileSync(program, args, options);
  if (!Array.isArray(args) || !ours(program)) return real1();
  const { encoding, stdio, ...rest } = options ?? {};
  record(resolve(program), args, rest, () =>
    real.spawnSync(program, args, { maxBuffer: 1 << 28, ...rest }),
  );
  return real1();
}

export { base, cases, unstable };
