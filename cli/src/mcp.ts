// `tsdraft mcp`: the command as an MCP server on stdin and stdout, for an agent whose harness
// speaks MCP. Two tools: `render`, which builds a drawing file and answers with its brief and its
// pictures as images, and `execute`, which runs a program over the same builds and reads and
// answers with only what the program returns. The drawing files stay on disk, written with the
// agent's own tools, and the rest of the command stays the command.
import { type ChildProcess, fork } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BRIEF_DIAGNOSTICS, brief, type Brief } from "./brief.ts";
import { Builder } from "./build.ts";
import { openSession } from "./session.ts";
import { buildOptions, commandRender, type Rendered } from "./command-render.ts";
import type { Feedback } from "./feedback.ts";
import { feedbackMode } from "./feedback-mode.ts";
import {
  endOnFailedStdout,
  isNumber,
  isObject,
  isString,
  type Json,
  type JsonObject,
} from "./guards.ts";
import {
  type CallValue,
  type ProgramAnswer,
  type ProgramCall,
  type ProgramError,
  type ProgramRequest,
  PNG_LIMIT,
  RESULT_LIMIT,
  SHOW_LIMIT,
} from "./program.ts";
import { dxfPathProblem } from "./render.ts";
import { skillEntries, skillEntry, skillFiles } from "./skills.ts";
import { standardInput, standardOutput } from "./stdio.ts";

import {
  BUILD_TIMEOUT_MAX,
  DEFAULT_IMAGES,
  PROGRAM_TIMEOUT,
  PROGRAM_TIMEOUT_MAX,
  InputError,
  renderInput,
  routeMcp,
  type Fields,
  fieldsOf,
  type McpHost,
  type Id,
  type Reply,
  type RenderInput,
  type RenderRequest,
  type Route,
} from "./mcp-protocol.ts";

/** The end of what a program printed that its answer keeps. */
const LOG_LIMIT = 4_000;

// Beside this file: TypeScript in a checkout, JavaScript in the published package.
const here = import.meta.url.endsWith(".ts") ? ".ts" : ".js";
const programPath = new URL(`./program${here}`, import.meta.url);
const guidePath = fileURLToPath(new URL("../../docs/guide.md", import.meta.url));

type Content =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

type ToolResult = { readonly content: readonly Content[]; readonly isError?: boolean };

export async function serve(): Promise<void> {
  const cwd = process.cwd();
  // stdout is the protocol's. Whatever else would print there goes to stderr.
  const output = standardOutput();
  const write = output.write.bind(output);
  process.stdout.write = process.stderr.write.bind(process.stderr);
  /** Ends the children with the server, however it ends: none has started before it is set. */
  let end = (): void => {};

  // A client that has gone has closed the pipe: the server goes too.
  endOnFailedStdout((code) => {
    end();
    process.exit(code);
  }, output);

  const send = (message: Reply): void => {
    write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  };

  // Read once, when the server starts. With feedback off nothing more of it is loaded or read.
  const loaded = feedbackMode().mode === "off" ? undefined : await import("./feedback.ts");
  const feedback = loaded && { module: loaded, session: new loaded.Feedback({ via: "mcp" }) };

  const serverInfo = { name: "tsdraft", version: packageVersion() };

  const serverInstructions = feedback
    ? `${instructions(cwd)}\n\n${feedback.module.FEEDBACK_INSTRUCTIONS}`
    : instructions(cwd);

  const builds = new Builds();
  const programs = new Programs(builds, cwd);
  /** What stops a request in flight, by its id, for `notifications/cancelled`. */
  const cancels = new Map<Id, () => void>();

  const host: McpHost = {
    serverInfo,
    instructions: serverInstructions,
    feedback: !!feedback,
    tools: () => (feedback ? [...tools(cwd), feedback.module.feedbackTool()] : tools(cwd)),
    files: skillFiles,
    skills: skillEntries,
    skill: skillEntry,
  };

  const answer = async ({ id, tool, extra }: Extract<Route, { kind: "call" }>): Promise<void> => {
    const reply = (result: JsonObject) => send({ id, result: { ...result, ...extra } });

    if (tool.name === "feedback") {
      if (feedback) reply(await feedbackCall(feedback.session, tool.args, feedback.module));

      return;
    }

    const token: Token = { cancelled: false };
    cancels.set(id, () => {
      token.cancelled = true;
      builds.stop(token);
      programs.cancel(id);
    });

    try {
      const result =
        tool.name === "render"
          ? await renderTool(builds, tool, cwd, token)
          : await programs.run(id, tool.code, tool.timeout);

      if (!token.cancelled) reply(result);
    } catch (error) {
      if (token.cancelled) return;

      if (error instanceof InputError) {
        return reply({ content: [{ type: "text", text: error.message }], isError: true });
      }

      throw error;
    } finally {
      cancels.delete(id);
    }
  };

  const lines = createInterface({ input: standardInput(), crlfDelay: Infinity });

  lines.on("line", (line) => {
    const route = routeMcp(line, host);

    if (route.kind === "ignore") return;

    if (route.kind === "send") return send(route.reply);

    if (route.kind === "cancel") return cancels.get(route.id)?.();

    answer(route).catch((error: unknown) => {
      const text = error instanceof Error ? error.message : String(error);
      send({ id: route.id, error: { code: -32603, message: text } });
    });
  });

  end = () => {
    programs.close();
    builds.close();
  };

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => {
      end();
      process.exit(0);
    });
  }

  await new Promise<void>((done) => lines.once("close", done));
  end();
}

/** Whether the request a piece of work is for was cancelled, or its program ended. */
interface Token {
  cancelled: boolean;
}

/** The build running, by the token of what asked for it, and how to stop it. */
interface Running {
  readonly token: Token;
  /** Stops the build and any check running beside it. */
  readonly stop: AbortController;
}

/** A build that was not started, because what asked for it was cancelled first. */
class Skipped extends Error {}

/**
 * The builders, kept between calls so that a build after the first finds a process waiting with
 * the library loaded, as `tsdraft dev` does. Builds run one at a time.
 */
class Builds {
  #warm: { key: string; builder: Builder } | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #running: Running | undefined;

  /**
   * Builds and writes the pictures of `file`, a path from the working folder, and gives what
   * `use` makes of it. `use` runs before the next build starts, so the pictures it reads are
   * this build's. A build whose token was cancelled before its turn does not start.
   */
  async render<T>(
    file: string,
    input: RenderInput,
    token: Token,
    use: (rendered: Rendered) => T,
  ): Promise<T> {
    const dxfProblem =
      input.dxf === undefined ? undefined : dxfPathProblem(resolve(file), input.dxf);

    if (dxfProblem !== undefined) throw new InputError(`${dxfProblem}.`);

    const run = this.#queue.then(async () => {
      if (token.cancelled) throw new Skipped("Cancelled before it started");
      const running: Running = { token, stop: new AbortController() };
      this.#running = running;

      try {
        return use(await this.#render(resolve(file), input, running));
      } finally {
        this.#running = undefined;
      }
    });

    this.#queue = run.catch(() => {});

    return run;
  }

  /** Stops the build `token` asked for, when it is the one running, so the next need not wait. */
  stop(token: Token): void {
    if (this.#running?.token !== token) return;
    this.#running.stop.abort();
  }

  async #render(file: string, input: RenderInput, running: Running): Promise<Rendered> {
    const options = { ...input, signal: running.stop.signal };

    // A view is drawn by a builder of its own, as `render --view` draws it.
    if (input.view) return commandRender(file, options);
    const common = buildOptions(input);
    const key = JSON.stringify(common);

    if (this.#warm?.key !== key) {
      this.#warm?.builder.close();
      this.#warm = { key, builder: new Builder({ ...common, warm: true }) };
    }

    return commandRender(file, options, this.#warm.builder);
  }

  close(): void {
    this.#warm?.builder.close();
    this.#warm = undefined;
  }
}

async function renderTool(
  builds: Builds,
  { file, input, images }: RenderRequest,
  cwd: string,
  token: Token,
): Promise<ToolResult> {
  // Only the pictures it attaches get a PNG: rasterizing the others would only cost time. They
  // are read before the next build can write over them.
  return builds.render(file, { ...input, pngs: images }, token, ({ state, code }) => {
    const made = brief(state, code, cwd);
    const attached: Content[] = [];

    const pictures = made.pictures.map((picture) => {
      if (attached.length >= images || picture.png === null) return picture;
      const png = readPng(resolve(cwd, picture.png));

      if (png === null) return picture;
      attached.push(png);

      return { ...picture, attached: true };
    });

    const answer: Brief = { ...made, pictures };

    // A build that failed is the tool's failure, as the command's exit code 1 is.
    return {
      content: [{ type: "text", text: JSON.stringify(answer) }, ...attached],
      ...(code === 1 && { isError: true }),
    };
  });
}

/** A process that runs one program, and whether it started and loaded the library. */
interface ProgramProcess {
  readonly child: ChildProcess;
  readonly ready: Promise<boolean>;
}

/**
 * The programs `execute` runs, each in a process of its own. One process waits with the library
 * loaded, so that a program starts at once; it never runs a second program.
 */
class Programs {
  readonly #builds: Builds;
  readonly #cwd: string;
  #spare: ProgramProcess | undefined;
  /** Every process alive, the spare among them, so that none outlives the server. */
  readonly #children = new Set<ChildProcess>();
  /** The process of each request, from the moment it is taken. */
  readonly #running = new Map<Id, ChildProcess>();
  /** The token of each request's program, which a cancel sets at once. */
  readonly #tokens = new Map<Id, Token>();
  /** What ends the compiler a request's program started with `check`. */
  readonly #aborts = new Map<Id, AbortController>();
  #closed = false;

  constructor(builds: Builds, cwd: string) {
    this.#builds = builds;
    this.#cwd = cwd;
  }

  #spawn(): ProgramProcess {
    const child = fork(programPath, [], {
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      serialization: "advanced",
      execArgv: ["--disable-warning=ExperimentalWarning", "--max-old-space-size=2048"],
    });

    this.#children.add(child);
    // A failed send or kill is reported through its callback or its return value.
    child.on("error", () => {});

    const ready = new Promise<boolean>((done) => {
      child.on("message", (m: unknown) => {
        if (isObject(m) && "type" in m && m.type === "ready") done(true);
      });

      child.once("exit", () => {
        this.#children.delete(child);

        // A spare that has gone is never handed a program, which would wait for its deadline.
        if (this.#spare?.child === child) this.#spare = undefined;
        done(false);
      });
    });

    return { child, ready };
  }

  cancel(id: Id): void {
    // A build the program left waiting is skipped from now, before its process has gone.
    const token = this.#tokens.get(id);

    if (token) {
      token.cancelled = true;
      this.#builds.stop(token);
    }

    this.#aborts.get(id)?.abort();
    this.#running.get(id)?.kill("SIGKILL");
  }

  async run(id: Id, code: string, timeout: number): Promise<ToolResult> {
    if (this.#closed) throw new Error("The server is ending");
    const taken = this.#spare ?? this.#spawn();
    this.#spare = undefined;
    const { child } = taken;
    // The program's own: once it has ended, by an answer, a cancel or its deadline, a render it
    // left waiting does not start.
    const token: Token = { cancelled: false };
    this.#tokens.set(id, token);
    const abort = new AbortController();
    this.#aborts.set(id, abort);
    // Held from now, so that a cancel or the server's end reaches it while it starts.
    this.#running.set(id, child);
    let log = "";

    const keep = (chunk: string) => {
      log = (log + chunk).slice(-LOG_LIMIT * 2);
    };

    // Decoded as a stream, so a character split between two chunks stays whole.
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding("utf8");
      stream?.on("data", keep);
    }

    try {
      const done = await new Promise<Done>((answered) => {
        // A render the program left waiting must not start once it has answered or ended, even
        // while its process still closes.
        const settle = (result: Done) => {
          token.cancelled = true;
          answered(result);
        };

        const end = (error: ProgramError) => settle({ error, images: [] });

        // The deadline counts from the request, the process's start among it.
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          end({
            kind: "Timeout",
            message: `The program ran for longer than ${timeout} ms and was ended. A render it started may have written its pictures.`,
          });
        }, timeout);

        child.on("message", (m: unknown) => {
          const message = programMessage(m);

          if (message?.type === "done") {
            clearTimeout(timer);
            settle(message);
          } else if (message?.type === "call") {
            // A process that has gone takes the answer with it.
            void this.#call(message, token, abort.signal).then(
              (answer) => child.connected && child.send(answer, () => {}),
              () => {},
            );
          }
        });

        child.once("exit", (exitCode, signal) => {
          clearTimeout(timer);
          const how = signal === null ? `with code ${exitCode}` : `on ${signal}`;
          end({ kind: "Exit", message: `The program's process ended before it answered, ${how}.` });
        });

        void taken.ready.then((ready) => {
          if (!ready) return;
          const request: ProgramRequest = { type: "run", code };
          child.send(request);
        });
      });

      // What the program printed last may still be in its pipes.
      await settled(child);
      const logs = log.length > LOG_LIMIT ? `…${log.slice(-LOG_LIMIT)}` : log;

      const images: Content[] = done.images.map((data) => ({
        type: "image",
        data,
        mimeType: "image/png",
      }));

      // The value is already JSON, and goes in as it is rather than parsed and written again.
      const head =
        done.json === undefined
          ? `"ok":false,"error":${JSON.stringify(done.error)}`
          : `"ok":true,"value":${done.json}`;

      const text = `{${head}${logs === "" ? "" : `,"logs":${JSON.stringify(logs)}`}}`;

      return {
        content: [{ type: "text", text }, ...images],
        ...(done.json === undefined && { isError: true }),
      };
    } finally {
      // Whatever the program left waiting, such as a render queued, is not started, and a render
      // it left running is stopped.
      token.cancelled = true;
      this.#builds.stop(token);
      abort.abort();
      this.#tokens.delete(id);
      this.#aborts.delete(id);
      this.#running.delete(id);
      child.kill("SIGKILL");

      // The next program's process starts once this one is done, unless one waits already.
      if (!this.#closed && this.#spare === undefined) this.#spare = this.#spawn();
    }
  }

  /** Answers a program's call of `render`, `shows` or `check`; a failure is the answer's message. */
  async #call(call: ProgramCall, token: Token, signal: AbortSignal): Promise<ProgramAnswer> {
    try {
      const options = fieldsOf(call.options);

      if (call.name === "check") {
        return { type: "answer", id: call.id, value: await checkOf(this.#cwd, signal) };
      }

      const file = resolve(this.#cwd, call.file ?? "");

      if (call.name === "render") {
        // A program draws the PNGs it asks for, and no others.
        const input = { pngs: 0, ...renderInput(options) };

        return await this.#builds.render(file, input, token, ({ state, code }) => ({
          type: "answer",
          id: call.id,
          value: state,
          brief: brief(state, code, this.#cwd),
        }));
      }

      return { type: "answer", id: call.id, value: await showsOf(file, options) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      return { type: "answer", id: call.id, message };
    }
  }

  close(): void {
    this.#closed = true;
    this.#spare = undefined;

    for (const abort of this.#aborts.values()) abort.abort();

    for (const child of this.#children) child.kill("SIGKILL");
  }
}

/** How a program ended: its value as JSON, or its error, and the PNGs it showed. */
interface Done {
  readonly json?: string;
  readonly error?: ProgramError;
  readonly images: readonly string[];
}

/**
 * A message of a program's process, with each field checked: the program runs in it and can
 * send anything. One that is not as the process sends it is dropped, and the program then ends
 * at its deadline.
 */
function programMessage(m: unknown): (Done & { readonly type: "done" }) | ProgramCall | null {
  const fields = fieldsOf(m);
  const type = fields.get("type");

  if (type === "call") {
    const id = fields.get("id");
    const name = fields.get("name");
    const file = fields.get("file");

    if (!isNumber(id)) return null;

    if (name === "check" && file === undefined) {
      return { type, id, name, options: fields.get("options") };
    }

    if ((name !== "render" && name !== "shows") || !isString(file)) return null;

    return { type, id, name, file, options: fields.get("options") };
  }

  if (type !== "done") return null;
  const json = fields.get("json");
  const error = fieldsOf(fields.get("error"));
  const images = fields.get("images");
  const kind = error.get("kind");
  const message = error.get("message");
  const line = error.get("line");
  const column = error.get("column");

  if (!Array.isArray(images) || images.length > SHOW_LIMIT || !images.every(isString)) return null;

  if (isString(json)) {
    // The process refuses a larger value itself; a program that sent its own answer is held to it.
    if (json.length > RESULT_LIMIT) {
      const why = `The program answered with ${json.length} characters, over the limit of ${RESULT_LIMIT}`;

      return { type, error: { kind: "TooLarge", message: why }, images: [] };
    }

    return { type, json, images };
  }

  if (!isString(kind) || !isString(message)) return null;

  return {
    type,
    error: {
      kind,
      message,
      ...(isNumber(line) && { line }),
      ...(isNumber(column) && { column }),
    },
    images,
  };
}

async function checkOf(cwd: string, signal: AbortSignal): Promise<CallValue> {
  const session = openSession(cwd);
  const result = await session.check({ signal }).finally(() => session.close());

  if (result.kind !== "ok") throw new Error(result.message);
  const checked = result.check;

  return {
    ok: checked.ok,
    typescript: checked.typescript,
    diagnostics: checked.diagnostics.map((d) => ({ ...d })),
  };
}

async function showsOf(file: string, options: Fields): Promise<CallValue> {
  const sheet = options.get("sheet");
  const layout = options.get("layout");
  const near = options.get("near");
  const within = options.get("within");
  const reader = options.get("reader");

  if (sheet !== undefined && !isString(sheet)) throw new Error("sheet is a layout's name");

  if (layout !== undefined && !isString(layout)) throw new Error("layout is a layout's name");

  if (sheet !== undefined && layout !== undefined) {
    throw new Error("sheet asks about a whole sheet, and layout about its paper alone: give one");
  }

  const point =
    Array.isArray(near) &&
    near.length === 2 &&
    isNumber(near[0]) &&
    isNumber(near[1]) &&
    Number.isFinite(near[0]) &&
    Number.isFinite(near[1])
      ? ([near[0], near[1]] as const)
      : undefined;

  if (near !== undefined && point === undefined) throw new Error("near is [x, y]");

  if (within !== undefined && (!isNumber(within) || !Number.isFinite(within) || within < 0)) {
    throw new Error("within is a distance of 0 or more");
  }

  if (within !== undefined && point === undefined) throw new Error("within goes with near");

  const given = options.get("xrefs") ?? {};

  if (!isObject(given) || Array.isArray(given)) {
    throw new Error("xrefs maps each xref's name to its file");
  }

  const xrefs = new Map<string, string>();

  for (const [name, path] of Object.entries(given)) {
    if (!isString(path)) throw new Error("xrefs maps each xref's name to its file");
    xrefs.set(name, resolve(path));
  }

  if (reader !== undefined && !isString(reader)) {
    throw new Error("reader is a package's name or a folder");
  }

  const { shows } = await import("./shows.ts");

  const answered = await shows({
    file,
    xrefs: Object.fromEntries(xrefs),
    ...(isString(sheet) && { sheet }),
    ...(isString(layout) && { layout }),
    ...(point !== undefined && { near: [point[0], point[1]] }),
    ...(isNumber(within) && { within }),
    ...(isString(reader) && { reader }),
  });

  return jsonOf(answered.json);
}

/** The answer of `shows`, which holds only what JSON holds, as the command prints it. */
function jsonOf(value: unknown): Json {
  // SAFETY: `shows` answers with plain data made to be printed with JSON.stringify.
  return value as Json;
}

/** Settles when the process has ended, or a moment after, when its pipes have said all they will. */
async function settled(child: ChildProcess): Promise<void> {
  if (child.stdout?.closed !== false && child.stderr?.closed !== false) return;

  await new Promise<void>((done) => {
    // A process that ends closes its pipes once all it wrote has been read from them.
    const timer = setTimeout(done, 1_000);

    child.once("close", () => {
      clearTimeout(timer);
      done();
    });

    // The program has answered: its process has nothing left to do but end.
    if (child.connected) child.disconnect();
  });
}

/** A PNG this server wrote, as an image to attach, or `null` when it is not there to read. */
function readPng(path: string): Content | null {
  if (extname(path).toLowerCase() !== ".png") return null;

  try {
    if (!statSync(path).isFile() || statSync(path).size > PNG_LIMIT) return null;

    return { type: "image", data: readFileSync(path).toString("base64"), mimeType: "image/png" };
  } catch {
    return null;
  }
}

/** The `feedback` tool: the receipt, or why the report was refused, as the tool's error. */
async function feedbackCall(
  session: Feedback,
  args: Fields,
  { decodeReport, FeedbackRefusal }: typeof import("./feedback.ts"),
): Promise<ToolResult> {
  try {
    const receipt = await session.file(decodeReport(Object.fromEntries(args)));

    return { content: [{ type: "text", text: JSON.stringify(receipt) }] };
  } catch (error) {
    if (!(error instanceof FeedbackRefusal)) throw error;

    return { content: [{ type: "text", text: error.message }], isError: true };
  }
}

function packageVersion(): string {
  const json: unknown = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );

  return isObject(json) && "version" in json && isString(json.version) ? json.version : "0.0.0";
}

function instructions(cwd: string): string {
  const guide = existsSync(guidePath) ? guidePath : "docs/guide.md in the tsdraft package";

  return `tsdraft draws 2D CAD drawings in TypeScript and writes DXF. Read ${guide} before your first drawing: it is short, has the loop of write, check, look and hand over, and names the page to read for each task. The same text is the skill draw, at skill://draw/SKILL.md.

Write and edit the drawing file with your own file tools. render builds it and answers with a brief, each error and warning at the call that made it, and the pictures; with check it also runs the project's tsc, which catches a wrong argument or a misspelt option a build cannot see. execute runs a JavaScript program over builds and DXF or DWG files, and answers with only what it returns. Paths are from ${cwd}.`;
}

function tools(cwd: string): JsonObject[] {
  return [
    {
      name: "render",
      title: "Render a drawing",
      // It runs the drawing file's code and writes its pictures, over the last ones.
      annotations: {
        readOnlyHint: false,
        // With dxf it writes over, or removes, the file at a path the caller names.
        destructiveHint: true,
        idempotentHint: false,
        // It runs the drawing file's code, which may do anything.
        openWorldHint: true,
      },
      description: `Builds a drawing file once, as \`tsdraft render\` does, writes its SVG and PNG pictures to an out folder beside it, and answers with a brief of the build as JSON. It runs the drawing file's code with the permissions of the user who started the server, as the command does. The brief comes first, then the first \`images\` pictures as images: a view, then an edit's pictures of its changes, then each layout's sheet, then model space, then any sheet that holds nothing, which is marked blank.

The brief reports success when the build, requested checks and outputs succeeded. It gives ok for the build alone, code as the command exits (0 for no reported errors, 2 for lint or type errors, 1 for a failed build or DXF), error, with the line to fix, when it failed; units, extents and counts; each layout; rules, every diagnostic counted by its rule; diagnostics, the first ${BRIEF_DIAGNOSTICS}, errors first, each with at, the call in the drawing's code that made it, and bounds, its box in its picture's coordinates; more, how many it leaves out; pictures, each with its PNG path and actual pixel width and height when written, attached when it is one of the images, and blank for a sheet that holds nothing; pdf; drawingJson; dxf; typescript, what tsc reported, with check; and the end of the file's log. For the whole BuildState, such as every insert or dimension, use execute.

Paths are from ${cwd}. Build again after each save.`,
      inputSchema: {
        type: "object",
        properties: {
          file: {
            type: "string",
            description:
              "The drawing file: a TypeScript module whose default export is a Drawing, an edit file, a DXF or a DWG (2000 through 2018 file formats).",
          },
          view: {
            type: "array",
            items: { type: "number" },
            minItems: 4,
            maxItems: 4,
            description:
              "Draws only this rectangle, [x0, y0, x1, y1] from its lower-left to its upper-right corner, in drawing units of model space, or in paper units on layout. Give it a diagnostic's bounds to read small text. No other picture is drawn.",
          },
          layout: {
            type: "string",
            description: "With view: the layout whose sheet the rectangle is on.",
          },
          images: {
            type: "integer",
            minimum: 0,
            maximum: SHOW_LIMIT,
            description: `How many pictures to attach as images. Default ${DEFAULT_IMAGES}. 0 for none: the paths are in the brief.`,
          },
          pdf: { type: "boolean", description: "Also plots the sheets to PDF, each and the set." },
          drawingJson: {
            type: "boolean",
            description:
              "Also writes <name>.drawing.json, the whole drawing as toJSON writes it, with every path and text it holds, which fromJSON reads back. A drawing file only, with no error in the build; drawingJsonError says why none is written.",
          },
          dxf: {
            type: "string",
            description:
              "Also writes the drawing's DXF, as toDXF writes it, to this path, when the build has no error; dxfError says why none is written; after a drawing file's build that reported an error the file at the path is removed. For an edit file of a DXF it writes the edited copy as tsdraft write makes it, with its checks and refusals: it replaces only a copy a write or a render made at the path, and leaves the path alone when it writes none; for one of a DWG, dxfError gives the tsdraft write command. The path ends in .dxf and may not be the drawing file.",
          },
          check: {
            type: "boolean",
            description:
              "Also runs the project's own TypeScript as tsc --noEmit beside the build, which sees an option name the types lack that the build drops. A tsc error makes a code of 0 into 2. It checks the whole project, not only this file.",
          },
          drawNoPlot: { type: "boolean", description: "Also draws the layers that do not plot." },
          width: { type: "integer", minimum: 1, description: "PNG width in pixels. Default 1600." },
          timeout: {
            type: "integer",
            minimum: 1,
            maximum: BUILD_TIMEOUT_MAX,
            description: "How long the build may run, in ms. Default 10000, at most 600000.",
          },
          reader: {
            type: "string",
            description:
              "Optionally choose a reader by package name or folder. DWG reading is built in.",
          },
        },
        required: ["file"],
        additionalProperties: false,
      },
    },
    {
      name: "execute",
      title: "Run a program over drawings",
      // A program may do anything the user who started the server may.
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
      description: `Runs a JavaScript program, the body of an async function: use await, and return what you want back. Only what it returns reaches you, so a large build or read never fills your context. It runs in a process of its own, from ${cwd}, with the permissions of the user who started the server: it is no sandbox. It has:

render(file: string, options?: { view?: [x0, y0, x1, y1]; layout?: string; drawNoPlot?: boolean; pdf?: boolean; drawingJson?: boolean; dxf?: string; check?: boolean; width?: number; timeout?: number; reader?: string; pngs?: number }): Promise<BuildState>
  Builds and writes the SVG pictures as the render tool does, and a PNG of the first pngs of them, 0 unless asked, in the order the brief lists the pictures. It gives the whole BuildState that \`tsdraft render\` prints: { ok, file, ms, error, log, diagnostics: [{ severity, rule, message, call, layer, layout, entity, bounds, ... }], drawing: { units, extents, counts, layers, blocks, inserts: [{ entity, block, layer, id, at, scale, rotation, attributes }], dimensions: [{ entity, kind, measurement, text }], xrefs, layouts: [{ name, paper, width, height, viewports: [{ rectangle, ratio, center, shows }], inserts, dimensions }] }, outputs: { png, svg, layouts: [{ name, png }], view, pdf, drawingJson, dxf, changes }, typescript }.
brief(state): the brief the render tool answers with, from a state render gave.
shows(file: string, options?: { sheet?: string; layout?: string; near?: [x, y]; within?: number; xrefs?: Record<string, string>; reader?: string }): Promise<{ file, reader, from, xrefs, entities: [{ handle, through, kind, layer, color, viewport, box: [x0, y0, x1, y1], text, distance }], capped }>
  What \`tsdraft shows\` prints for a DXF or a DWG: with sheet, what each viewport of that layout shows; with layout, its paper alone; else model space. through holds the handles of the inserts an entity was reached through, text is a text's value, and with near the entities come nearest first, each with its distance.
check(): Promise<{ ok, typescript, diagnostics: [{ file?, line?, column?, severity, code, message }] }>
  Runs the project's own TypeScript as \`tsc --noEmit\`, with the tsconfig.json of ${cwd}, and gives every diagnostic as data. One about the project as a whole has no file.
edit({ file, find, replace }): puts replace in the place of find, which must be in the file exactly once, and throws otherwise.
show(png: string): attaches that PNG to the answer as an image, at most ${SHOW_LIMIT}.
tsdraft: the tsdraft library, such as tsdraft.measureText({ value, height }).
await import("node:fs") and other modules work.

One program can run a whole turn of the loop: edit the drawing, check it, render it, and look closer at each diagnostic with a view of its bounds.

It answers {"ok":true,"value":...,"logs":"..."} with the returned value as JSON and what the program printed, or {"ok":false,"error":{"kind","message","line","column"}}. A value over ${RESULT_LIMIT.toLocaleString("en-US")} characters of JSON is refused, never cut: return only the fields, the counts or the page you need. For example:
  edit({ file: "plan.ts", find: "d.circle([10, 5], 2)", replace: "d.circle([10, 5], 3)" });
  const types = await check();
  if (!types.ok) return types.diagnostics;
  const s = await render("plan.ts", { pngs: 1 });
  show(s.outputs.layouts[0]?.png ?? s.outputs.png);
  // A diagnostic in a block has its bounds in the block's own coordinates, which no view draws.
  for (const d of s.diagnostics.filter((d) => d.bounds && !d.block).slice(0, 3)) {
    const { min, max } = d.bounds;
    const view = [min[0] - 1, min[1] - 1, max[0] + 1, max[1] + 1];
    const close = await render("plan.ts", { view, layout: d.layout, pngs: 1 });
    show(close.outputs.view.png);
  }
  return brief(s);`,
      inputSchema: {
        type: "object",
        properties: {
          code: { type: "string", description: "The body of an async function, in JavaScript." },
          timeout: {
            type: "integer",
            minimum: 1,
            maximum: PROGRAM_TIMEOUT_MAX,
            description: `How long the program may run, in ms. Default ${PROGRAM_TIMEOUT}.`,
          },
        },
        required: ["code"],
        additionalProperties: false,
      },
    },
  ];
}
