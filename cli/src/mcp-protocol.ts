// Each MCP line becomes a reply or a request for the host to run or cancel.
import { isBoolean, isNumber, isObject, isString, type Json, type JsonObject } from "./guards.ts";
import { SHOW_LIMIT } from "./program.ts";
import { SKILLS_EXTENSION, type SkillFile } from "./skills.ts";

/**
 * The versions of MCP this server speaks after an `initialize`, newest first. All of them have
 * tools and images, and none has batches: 2025-03-26, which has them, is not offered.
 */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2024-11-05"];

/**
 * The versions that have no `initialize`: each request names its version in `_meta`, and
 * `server/discover` says what the server has. A client must use one of them for skills.
 */
const STATELESS_VERSIONS = ["2026-07-28"];

const VERSION_KEY = "io.modelcontextprotocol/protocolVersion";

const CAPABILITIES = { tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION]: {} } };

/**
 * What a stateless result adds, and every result of the skills extension: it is whole, and a
 * client keeps it for no time, and for this user alone, since the instructions hold a path.
 */
const COMPLETE = { resultType: "complete", ttlMs: 0, cacheScope: "private" };

/** The pictures `render` attaches unless it is asked for another number. */
export const DEFAULT_IMAGES = 2;

const DEFAULT_TIMEOUT = 10_000;
export const BUILD_TIMEOUT_MAX = 600_000;
export const PROGRAM_TIMEOUT = 120_000;
export const PROGRAM_TIMEOUT_MAX = 600_000;

export type Id = string | number;

/** The fields of an object the client sent, each as JSON gave it. */
export type Fields = ReadonlyMap<string, unknown>;

export function fieldsOf(value: unknown): Fields {
  return new Map(isObject(value) && !Array.isArray(value) ? Object.entries(value) : []);
}

export type Reply =
  | { readonly id: Id | null; readonly result: JsonObject }
  | {
      readonly id: Id | null;
      readonly error: { readonly code: number; readonly message: string; readonly data?: Json };
    };

/** A tool's input that cannot be used, said to the agent as the tool's own error. */
export class InputError extends Error {}

/** The options of one render, as the tool or a program gives them. */
export interface RenderInput {
  readonly view?: readonly [number, number, number, number];
  readonly layout?: string;
  readonly drawNoPlot: boolean;
  readonly pdf: boolean;
  readonly drawingJson: boolean;
  /** Where to write the drawing's DXF, from the server's folder. */
  readonly dxf?: string;
  /** Runs the project's own TypeScript as `tsc --noEmit` beside the build. */
  readonly check: boolean;
  readonly width: number;
  readonly timeout: number;
  readonly reader?: string;
  /** How many PNGs to draw, in the order of a brief's pictures. Every one when not given. */
  readonly pngs?: number;
}

export interface McpHost {
  readonly serverInfo: { readonly name: string; readonly version: string };
  readonly instructions: string;
  readonly feedback: boolean;
  tools(): JsonObject[];
  files(): readonly SkillFile[];
  skills(): JsonObject[];
  skill(uri: string): JsonObject | undefined;
}

export type RenderRequest = {
  readonly name: "render";
  readonly file: string;
  readonly input: RenderInput;
  readonly images: number;
};

type Tool =
  | RenderRequest
  | { readonly name: "execute"; readonly code: string; readonly timeout: number }
  | { readonly name: "feedback"; readonly args: Fields };

export type Route =
  | { readonly kind: "ignore" }
  | { readonly kind: "cancel"; readonly id: Id }
  | { readonly kind: "send"; readonly reply: Reply }
  | { readonly kind: "call"; readonly id: Id; readonly tool: Tool; readonly extra: JsonObject };

const IGNORE: Route = { kind: "ignore" };

function send(reply: Reply): Route {
  return { kind: "send", reply };
}

export function routeMcp(line: string, host: McpHost): Route {
  if (line.trim() === "") return IGNORE;
  let parsed: unknown;

  try {
    parsed = JSON.parse(line);
  } catch {
    return send({ id: null, error: { code: -32700, message: "Parse error" } });
  }

  const message = fieldsOf(parsed);
  const method = message.get("method");
  const given = message.get("id");
  const supplied = message.get("params");
  // An id is a string or a number. A request with any other is answered as invalid.
  const id = isString(given) || isNumber(given) ? given : undefined;

  // A response to a request of ours: the server sends none, so there is none to take.
  if (method === undefined && (message.has("result") || message.has("error"))) return IGNORE;

  if (
    message.get("jsonrpc") !== "2.0" ||
    !isString(method) ||
    (message.has("id") && id === undefined) ||
    (supplied !== undefined && (!isObject(supplied) || Array.isArray(supplied)))
  ) {
    return send({ id: id ?? null, error: { code: -32600, message: "Invalid Request" } });
  }

  const params = fieldsOf(supplied);

  if (method === "notifications/cancelled") {
    const cancelled = params.get("requestId");

    return isString(cancelled) || isNumber(cancelled) ? { kind: "cancel", id: cancelled } : IGNORE;
  }

  if (id === undefined) return IGNORE;
  const { serverInfo, instructions: serverInstructions } = host;

  const fail = (code: number, text: string) => send({ id, error: { code, message: text } });
  // A stateless request names its version, and a version the server does not speak is refused
  // with the ones it does, so that the client can ask again in one of them.
  const version = fieldsOf(params.get("_meta")).get(VERSION_KEY);
  const stateless = version !== undefined || method === "server/discover";

  if (version !== undefined && !(isString(version) && STATELESS_VERSIONS.includes(version))) {
    return send({
      id,
      error: {
        code: -32022,
        message: `Unsupported protocol version: ${JSON.stringify(version)}`,
        data: { supported: STATELESS_VERSIONS, requested: isString(version) ? version : null },
      },
    });
  }

  const extra: JsonObject = stateless
    ? { ...COMPLETE, _meta: { "io.modelcontextprotocol/serverInfo": serverInfo } }
    : {};

  const reply = (result: JsonObject) => send({ id, result: { ...result, ...extra } });

  try {
    switch (method) {
      case "initialize": {
        const asked = params.get("protocolVersion");

        return reply({
          protocolVersion:
            isString(asked) && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0]!,
          capabilities: CAPABILITIES,
          serverInfo,
          instructions: serverInstructions,
        });
      }

      case "server/discover":
        return reply({
          supportedVersions: STATELESS_VERSIONS,
          capabilities: CAPABILITIES,
          instructions: serverInstructions,
        });

      case "ping":
        return reply({});

      case "tools/list":
        return reply({
          tools: host.tools(),
        });

      case "resources/list":
        return reply({
          resources: host.files().map(({ uri, size }) => ({
            uri,
            name: uri.slice("skill://".length),
            mimeType: "text/markdown",
            size,
          })),
        });

      case "resources/templates/list":
        return reply({ resourceTemplates: [] });

      case "resources/read": {
        const uri = params.get("uri");
        const file = host.files().find((f) => f.uri === uri);

        if (!file) return fail(-32602, `Unknown resource: ${JSON.stringify(uri ?? null)}`);

        return reply({ contents: [{ uri: file.uri, mimeType: "text/markdown", text: file.text }] });
      }

      case "skills/list":
        return reply({ skills: host.skills(), ...COMPLETE });

      case "skills/get": {
        const uri = params.get("uri");
        const skill = isString(uri) ? host.skill(uri) : undefined;

        if (!skill) return fail(-32602, `Unknown skill: ${JSON.stringify(uri ?? null)}`);

        return reply({ skill, ...COMPLETE });
      }

      case "tools/call": {
        const name = params.get("name");
        const args = fieldsOf(params.get("arguments"));

        if (name === "feedback" && host.feedback) {
          return { kind: "call", id, tool: { name, args }, extra };
        }

        if (name === "render") return { kind: "call", id, tool: renderRequest(args), extra };

        if (name === "execute") return { kind: "call", id, tool: programRequest(args), extra };

        return fail(-32602, `Unknown tool: ${JSON.stringify(name ?? null)}`);
      }

      default:
        return fail(-32601, `Method not found: ${method}`);
    }
  } catch (error) {
    if (error instanceof InputError)
      return reply({ content: [{ type: "text", text: error.message }], isError: true });

    return fail(-32603, error instanceof Error ? error.message : String(error));
  }
}

function renderRequest(args: Fields): RenderRequest {
  const file = args.get("file");

  if (!isString(file) || file === "")
    throw new InputError("Give file: the path of a drawing file.");
  const input = renderInput(args);
  const images = args.get("images") ?? DEFAULT_IMAGES;

  if (!isNumber(images) || !Number.isInteger(images) || images < 0 || images > SHOW_LIMIT) {
    throw new InputError(`images must be a whole number from 0 to ${SHOW_LIMIT}.`);
  }

  return { name: "render", file, input, images };
}

function programRequest(args: Fields): Tool {
  const code = args.get("code");
  const timeout = args.get("timeout") ?? PROGRAM_TIMEOUT;

  if (!isString(code) || code.trim() === "") {
    throw new InputError("Give code: the body of an async function.");
  }

  if (
    !isNumber(timeout) ||
    !Number.isInteger(timeout) ||
    timeout <= 0 ||
    timeout > PROGRAM_TIMEOUT_MAX
  ) {
    throw new InputError(
      `timeout is a whole number of milliseconds, at most ${PROGRAM_TIMEOUT_MAX}.`,
    );
  }

  return { name: "execute", code, timeout };
}

export function renderInput(args: Fields): RenderInput {
  const view = args.get("view");
  const layout = args.get("layout");
  const drawNoPlot = args.get("drawNoPlot") ?? false;
  const pdf = args.get("pdf") ?? false;
  const drawingJson = args.get("drawingJson") ?? false;
  const dxf = args.get("dxf");
  const typecheck = args.get("check") ?? false;
  const width = positive(args, "width", 1600);
  const timeout = positive(args, "timeout", DEFAULT_TIMEOUT);

  // Builds run one at a time, so one that may run without end would hold every call after it.
  if (timeout > BUILD_TIMEOUT_MAX) {
    throw new InputError(`timeout is at most ${BUILD_TIMEOUT_MAX} ms.`);
  }

  const reader = args.get("reader");
  const pngs = args.get("pngs");

  if (pngs !== undefined && (!isNumber(pngs) || !Number.isInteger(pngs) || pngs < 0)) {
    throw new InputError("pngs must be a whole number of 0 or more.");
  }

  if (!isBoolean(drawNoPlot)) throw new InputError("drawNoPlot is true or false.");

  if (!isBoolean(pdf)) throw new InputError("pdf is true or false.");

  if (!isBoolean(drawingJson)) throw new InputError("drawingJson is true or false.");

  if (dxf !== undefined && (!isString(dxf) || dxf === "")) {
    throw new InputError("dxf is the path to write the DXF to.");
  }

  if (!isBoolean(typecheck)) throw new InputError("check is true or false.");

  if (layout !== undefined && !isString(layout)) throw new InputError("layout is a layout's name.");

  if (reader !== undefined && !isString(reader)) {
    throw new InputError("reader is a package's name or a folder.");
  }

  let box: [number, number, number, number] | undefined;

  if (view !== undefined) {
    const [x0, y0, x1, y1] = Array.isArray(view) ? view : [];

    if (
      !Array.isArray(view) ||
      view.length !== 4 ||
      !isNumber(x0) ||
      !isNumber(y0) ||
      !isNumber(x1) ||
      !isNumber(y1) ||
      ![x0, y0, x1, y1].every(Number.isFinite) ||
      !(x1 > x0 && y1 > y0)
    ) {
      throw new InputError(
        "view is [x0, y0, x1, y1]: the lower-left and the upper-right corner of a rectangle.",
      );
    }

    box = [x0, y0, x1, y1];
  }

  if (layout !== undefined && box === undefined) throw new InputError("layout goes with view.");

  if (pdf && box !== undefined) {
    throw new InputError("pdf plots whole sheets, and view draws one rectangle.");
  }

  if (pdf && drawNoPlot) {
    throw new InputError(
      "pdf plots the sheets as they plot, and drawNoPlot draws layers a plot leaves out.",
    );
  }

  return {
    drawNoPlot,
    pdf,
    drawingJson,
    ...(isString(dxf) && { dxf }),
    check: typecheck,
    width,
    timeout,
    ...(box !== undefined && { view: box }),
    ...(isString(layout) && { layout }),
    ...(isString(reader) && { reader }),
    ...(isNumber(pngs) && { pngs }),
  };
}

function positive(args: Fields, name: string, fallback: number): number {
  const n = args.get(name) ?? fallback;

  if (!isNumber(n) || !Number.isInteger(n) || n <= 0) {
    throw new InputError(`${name} must be a positive whole number.`);
  }

  return n;
}
