// Pure argument parsing and the individual checks made between host operations.
// A write, for example, looks up readers before it checks the timeout.
import { parseArgs } from "node:util";
import { TIMER_MAX } from "./guards.ts";
import type { TextCheck } from "./worker/protocol.ts";

/** The flags of render, dev and shows that write takes none of. */
const WRITE_NOT = [
  "width",
  "port",
  "draw-no-plot",
  "pdf",
  "view",
  "layout",
  "sheet",
  "near",
  "within",
  "xref",
] as const;

/** The flags of render, dev and write that shows takes none of. */
const SHOWS_NOT = ["out", "width", "port", "timeout", "draw-no-plot", "pdf", "view"] as const;

/** The highest port a TCP server listens on. */
const PORT_MOST = 65_535;

/** The plot ratios the library takes, as `PLOT_RATIOS` gives them. */
const PLOT_RATIO_LEAST = 0.01;
const PLOT_RATIO_MOST = 1_000_000;

class OptionError extends Error {}

function usage(problem: string): never {
  throw new OptionError(problem);
}

// A rectangle or a point often starts with a negative number, which parseArgs takes for an option
// unless it is written --view=-1,...: join --view or --near and a value that starts with a number
// into one argument.
const JOINED = new Set(["--view", "--near"]);

export function parseCli(input: string[]) {
  const args = input.flatMap((arg, i, all) =>
    JOINED.has(arg) && /^-?[\d.]/.test(all[i + 1] ?? "")
      ? []
      : JOINED.has(all[i - 1] ?? "") && /^-?[\d.]/.test(arg)
        ? [`${all[i - 1]}=${arg}`]
        : [arg],
  );

  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      width: { type: "string" },
      port: { type: "string" },
      timeout: { type: "string" },
      "draw-no-plot": { type: "boolean" },
      pdf: { type: "boolean" },
      "drawing-json": { type: "boolean" },
      dxf: { type: "string" },
      ratio: { type: "string" },
      over: { type: "string" },
      "over-skip": { type: "string" },
      "leader-layers": { type: "string" },
      brief: { type: "boolean" },
      check: { type: "boolean" },
      view: { type: "string" },
      layout: { type: "string" },
      sheet: { type: "string" },
      near: { type: "string" },
      within: { type: "string" },
      xref: { type: "string", multiple: true },
      root: { type: "string" },
      "in-place": { type: "boolean" },
      reader: { type: "string" },
      kind: { type: "string" },
      subject: { type: "string" },
      expected: { type: "string" },
      actual: { type: "string" },
      workaround: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
}

type Parsed = ReturnType<typeof parseCli>;

export type CliStage = "command" | "timeout" | "xrefs" | "near" | "within" | "drawing";

type Xref = { readonly name: string; readonly file: string } | { readonly problem: string };

interface Options {
  readonly xrefs?: readonly Xref[];
  readonly problem?: string;
  readonly timeout?: number;
  readonly near?: [number, number];
  readonly within?: number;
  readonly port?: number;
  readonly width?: number;
  readonly view?: [number, number, number, number];
  readonly textCheck?: TextCheck;
}

function commandOptions({ values, positionals }: Parsed): void {
  const [command, target] = positionals;

  if (command === undefined || values.help) return;

  if (command === "docs") {
    const sizes = target?.toLowerCase() === "text-sizes";

    if (positionals.length > (sizes ? 3 : 2) || Object.keys(values).length)
      usage("Give one topic to tsdraft docs, or leave it out to list the topics.");

    return;
  }

  const FEEDBACK_FLAGS = ["kind", "subject", "expected", "actual", "workaround", "json"] as const;

  if (command === "feedback") {
    const other = Object.keys(values).find((flag) => !FEEDBACK_FLAGS.some((f) => f === flag));

    if (other !== undefined) usage(`--${other} does not go with feedback.`);

    const action = target;

    const reportFlag = ["kind", "subject", "expected", "actual", "workaround"].find((flag) =>
      Object.hasOwn(values, flag),
    );

    if (action !== undefined && reportFlag !== undefined) {
      usage(`--${reportFlag} goes with a report: tsdraft feedback --kind … --subject ….`);
    }

    if (values.json !== undefined && action !== "list") usage("--json goes with list.");

    return;
  }

  for (const flag of FEEDBACK_FLAGS) {
    if (values[flag] !== undefined) usage(`--${flag} goes with feedback.`);
  }

  if (values["drawing-json"] && command !== "render") usage("--drawing-json goes with render.");

  if (values.dxf !== undefined && command !== "render") usage("--dxf goes with render.");

  if (values.brief && command !== "render") usage("--brief goes with render.");

  if (values.check && command !== "render") usage("--check goes with render.");

  for (const flag of ["ratio", "over", "over-skip", "leader-layers"] as const) {
    if (values[flag] !== undefined && command !== "render") usage(`--${flag} goes with render.`);
  }

  if (values["over-skip"] !== undefined && values.over === undefined) {
    usage("--over-skip goes with --over.");
  }

  if (values.over !== undefined && !/\.dxf$/i.test(values.over)) {
    usage(`--over takes a DXF, not ${JSON.stringify(values.over)}.`);
  }

  if (command === "mcp") {
    if (positionals.length > 1 || Object.keys(values).length > 0) usage("mcp takes nothing more.");

    return;
  }

  if (command === "write") {
    const edits = positionals.slice(1);

    if (edits.length === 0) usage("Give an edit file.");

    for (const flag of WRITE_NOT) {
      if (values[flag] !== undefined) usage(`--${flag} does not go with write.`);
    }

    return;
  }

  if (values.root !== undefined) usage("--root goes with write.");

  if (values["in-place"]) usage("--in-place goes with write.");

  if (!target) usage("Give a drawing file.");

  if (command === "shows") {
    if (positionals.length > 2) {
      usage(`shows takes one drawing file, not ${positionals.slice(1).join(", ")}.`);
    }

    for (const flag of SHOWS_NOT) {
      if (values[flag] !== undefined) usage(`--${flag} does not go with shows.`);
    }

    if (values.sheet !== undefined && values.layout !== undefined) {
      usage("--sheet asks about a whole sheet, and --layout about its paper alone: give one.");
    }

    if (values.within !== undefined && values.near === undefined)
      usage("--within goes with --near.");

    return;
  }

  for (const flag of ["sheet", "near", "within", "xref"] as const) {
    if (values[flag] !== undefined) usage(`--${flag} goes with shows.`);
  }
}

function drawingOptions({ values, positionals }: Parsed): Options {
  const command = positionals[0];

  if (positionals.length > 2) {
    usage(`${command} takes one drawing file, not ${positionals.slice(1).join(", ")}.`);
  }

  if (values.port !== undefined && command !== "dev") usage("--port goes with dev.");

  for (const flag of ["out", "width"] as const) {
    if (values[flag] !== undefined && command === "dev") usage(`--${flag} does not go with dev.`);
  }

  if (values.view !== undefined && command !== "render") usage("--view goes with render.");

  if (values.layout !== undefined && values.view === undefined) usage("--layout goes with --view.");

  if (values.pdf && command !== "render") usage("--pdf goes with render.");

  if (values.pdf && values.view !== undefined)
    usage("--pdf plots whole sheets, and --view draws one rectangle.");

  if (values.pdf && values["draw-no-plot"]) {
    usage(
      "--pdf plots the sheets as they plot, and --draw-no-plot draws layers a plot leaves out.",
    );
  }

  if (command === "dev") {
    const port = number(values.port, "--port");

    if (port !== undefined && port > PORT_MOST) {
      usage(`--port must be at most ${PORT_MOST}, not ${JSON.stringify(values.port)}`);
    }

    return port === undefined ? {} : { port };
  }

  const width = number(values.width, "--width") ?? 1600;
  const view = values.view === undefined ? undefined : rectangle(values.view);

  const textCheck = textCheckOf(values);

  return {
    width,
    ...(view !== undefined && { view }),
    ...(textCheck !== undefined && { textCheck }),
  };
}

export function cliOptions(stage: CliStage, parsed: Parsed): Options {
  const { values } = parsed;

  try {
    switch (stage) {
      case "command":
        commandOptions(parsed);

        return {};
      case "timeout": {
        const timeout = milliseconds(values.timeout);

        return timeout === undefined ? {} : { timeout };
      }

      case "drawing":
        return drawingOptions(parsed);
      case "xrefs": {
        // The host resolves each earlier path before reporting a malformed pair.
        const xrefs: Xref[] = [];

        for (const given of values.xref ?? []) {
          const at = given.indexOf("=");

          if (at <= 0 || at === given.length - 1) {
            xrefs.push({ problem: "--xref " + given + ": give <name>=<file>." });
            break;
          }

          xrefs.push({ name: given.slice(0, at), file: given.slice(at + 1) });
        }

        return { xrefs };
      }

      case "near":
        return values.near === undefined ? {} : { near: point(values.near) };
      case "within":
        return values.within === undefined ? {} : { within: distance(values.within) };
    }
  } catch (error) {
    if (error instanceof OptionError) return { problem: error.message };
    throw error;
  }
}

/** The rectangle `--view` names: four numbers with commas between, the second corner above the first. */
function rectangle(value: string): [number, number, number, number] {
  const parts = value.split(",").map((part) => (part.trim() === "" ? NaN : Number(part)));
  const [x0 = NaN, y0 = NaN, x1 = NaN, y1 = NaN] = parts;

  if (parts.length !== 4 || !parts.every(Number.isFinite) || !(x1 > x0 && y1 > y0)) {
    usage(
      `--view must be x0,y0,x1,y1, the lower-left and the upper-right corner of a rectangle, not ${JSON.stringify(value)}`,
    );
  }

  return [x0, y0, x1, y1];
}

/** The point `--near` names: two numbers with a comma between. */
function point(value: string): [number, number] {
  const parts = value.split(",").map((part) => (part.trim() === "" ? NaN : Number(part)));

  if (parts.length !== 2 || !parts.every(Number.isFinite)) {
    usage(`--near must be x,y, not ${JSON.stringify(value)}`);
  }

  return [parts[0]!, parts[1]!];
}

/** What `--ratio`, `--over`, `--over-skip` and `--leader-layers` give the text warnings. */
function textCheckOf(values: {
  readonly ratio?: string | undefined;
  readonly over?: string | undefined;
  readonly "over-skip"?: string | undefined;
  readonly "leader-layers"?: string | undefined;
}): TextCheck | undefined {
  const ratio = values.ratio === undefined ? undefined : Number(values.ratio);

  if (ratio !== undefined && !(ratio >= PLOT_RATIO_LEAST && ratio <= PLOT_RATIO_MOST)) {
    usage(
      `--ratio must be a number from ${PLOT_RATIO_LEAST} to ${PLOT_RATIO_MOST}, not ${JSON.stringify(values.ratio)}`,
    );
  }

  const layers = (value: string | undefined) =>
    value
      ?.split(",")
      .map((name) => name.trim())
      .filter((name) => name !== "");

  const overSkip = layers(values["over-skip"]);
  const leaderLayers = layers(values["leader-layers"]);

  const check: TextCheck = {
    ...(ratio !== undefined && { ratio }),
    ...(values.over !== undefined && { over: values.over }),
    ...(overSkip !== undefined && { overSkip }),
    ...(leaderLayers !== undefined && { leaderLayers }),
  };

  return Object.keys(check).length === 0 ? undefined : check;
}

function distance(value: string): number {
  const n = Number(value);

  if (!Number.isFinite(n) || n < 0)
    usage(`--within must be a distance of 0 or more, not ${JSON.stringify(value)}`);

  return n;
}

function number(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);

  if (!Number.isInteger(n) || n <= 0) {
    usage(`${flag} must be a positive whole number, not ${JSON.stringify(value)}`);
  }

  return n;
}

function milliseconds(value: string | undefined): number | undefined {
  const n = number(value, "--timeout");

  if (n !== undefined && n > TIMER_MAX)
    usage(`--timeout must be at most ${TIMER_MAX}, not ${JSON.stringify(value)}`);

  return n;
}
