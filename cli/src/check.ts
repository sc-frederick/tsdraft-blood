// `check` in a program of `tsdraft mcp`'s `execute`, and `render --check`: the project's own
// TypeScript compiler, run as `tsc --noEmit`, with what it reports as data. It runs in the server,
// so that the end of the program, its cancel or its deadline ends the compiler too.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { checkOutput } from "./brief-check.ts";
import type { CheckResult } from "./node-types.ts";
import { isObject, isString } from "./guards.ts";

export { diagnosticsOf } from "./brief-check.ts";

/** How long `check` lets the compiler run unless the program says otherwise. */
export const CHECK_TIMEOUT = 60_000;

interface CheckOptions {
  readonly timeout: number;
  readonly signal: AbortSignal;
}

/** How the compiler ended, and all it printed. */
interface Ran {
  readonly code: number;
  readonly output: string;
}

/** The most the compiler may print. */
const OUTPUT_MAX = 64 * 1024 * 1024;

/**
 * Each compiler running, by how to end it. TypeScript's launcher may start the compiler as a
 * process of its own, so it runs in a group of its own, which ends whole, and when the server
 * exits, whatever the path to the exit.
 */
const running = new Set<() => void>();

/** Ends every compiler running, as before the process ends on a signal. */
export function endChecks(): void {
  for (const end of running) end();
}

type Failure = Exclude<CheckResult, { kind: "ok" }>;

/** Runs the compiler of the project in `cwd` as `tsc --noEmit`, with the tsconfig.json there. */
export async function check(cwd: string, options: CheckOptions): Promise<CheckResult> {
  const cancelled = { kind: "aborted", message: "check was cancelled" } as const;

  if (options.signal.aborted) return cancelled;
  let compiler: Typescript;

  try {
    compiler = typescriptOf(cwd);
  } catch (error) {
    return {
      kind: "typescript-unavailable",
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const { version, tsc } = compiler;
  // The project named, so that the compiler never takes a tsconfig.json from a folder above.
  const args = [tsc, "--noEmit", "--pretty", "false", "--project", cwd];

  const failed = (message: string): Failure => ({ kind: "check-failed", message });
  const windows = process.platform === "win32";
  let child;

  try {
    child = spawn(process.execPath, args, { cwd, detached: !windows, stdio: "pipe" });
  } catch (error) {
    return failed(`tsc did not run: ${error instanceof Error ? error.message : String(error)}`);
  }

  const ran = await new Promise<Ran | Failure>((done) => {
    let output = "";
    let why: Failure | null = null;
    let settled = false;
    let exited = false;

    const settle = (answer: Ran | Failure) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      running.delete(cancel);
      options.signal.removeEventListener("abort", cancel);

      done(answer);
    };

    const end = (reason: Failure) => {
      why ??= reason;

      try {
        // On Windows the launcher starts the compiler as a process of its own, which the tree
        // kill takes too, and at once, so that it also serves the exit handler.
        if (windows && child.pid !== undefined) {
          spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
        }

        if (!windows && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        // The launcher at least, even where the tree kill could not run.
        else child.kill("SIGKILL");
      } catch {
        // It has ended already.
      }

      // Its process has gone already: what it started may hold the pipes, so answer now.
      if (exited) settle(why);
    };

    const cancel = () => end(cancelled);
    // First, so that a process that could not start fails the check, never the server.
    child.once("error", (error) => {
      end(failed(`tsc did not run: ${error.message}`));
      settle(why ?? failed(error.message));
    });

    running.add(cancel);
    options.signal.addEventListener("abort", cancel, { once: true });

    const timer = setTimeout(
      () =>
        end({
          kind: "check-timeout",
          message: `tsc ran for longer than ${options.timeout} ms and was ended`,
        }),
      options.timeout,
    );

    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8");

      stream?.on("data", (chunk: string) => {
        output += chunk;

        if (output.length > OUTPUT_MAX)
          end(failed(`tsc printed more than ${OUTPUT_MAX} characters`));
      });
    }

    // A check that was ended answers once its process has gone, without waiting for pipes that
    // something it started may still hold.
    // So does one that a signal ended, after its group, which may hold the pipes, is ended too.
    child.once("exit", (_code, signal) => {
      exited = true;

      if (why !== null) settle(why);
      else if (signal !== null) end(failed("tsc was ended by a signal"));
    });

    child.once("close", (exitCode) => {
      if (why !== null) settle(why);
      else if (exitCode === null) settle(failed("tsc was ended by a signal"));
      else settle({ code: exitCode, output });
    });
  });

  if ("kind" in ran) return ran;
  const { code, output } = ran;

  return checkOutput(output, code, version);
}

/** A TypeScript a project installed. */
interface Typescript {
  readonly version: string;
  /** The path of its `tsc`, which Node runs. */
  readonly tsc: string;
}

/** The TypeScript the project in `from` installed. */
function typescriptOf(from: string): Typescript {
  let manifest: string;

  try {
    manifest = createRequire(join(from, "package.json")).resolve("typescript/package.json");
  } catch {
    throw new Error(
      `check runs the project's own TypeScript, and none is installed from ${from}: install typescript and @types/node, as the guide's "Setup" says`,
    );
  }

  const json: unknown = JSON.parse(readFileSync(manifest, "utf8"));
  const version = isObject(json) && "version" in json ? json.version : null;
  const bin = isObject(json) && "bin" in json ? json.bin : null;
  const path = isObject(bin) && "tsc" in bin && isString(bin.tsc) ? bin.tsc : null;

  if (!isString(version) || path === null) {
    throw new Error(`The TypeScript at ${dirname(manifest)} names no tsc`);
  }

  return { version, tsc: resolve(dirname(manifest), path) };
}
