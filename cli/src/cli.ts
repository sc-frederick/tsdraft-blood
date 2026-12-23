#!/usr/bin/env node
// The tsdraft command. `render` builds a drawing file once and prints a BuildState as JSON;
// `dev` serves a live preview that rebuilds on every save.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { parseCli, cliOptions, type CliStage } from "./cli-options.ts";
import { brief } from "./brief.ts";
import { endBuildsWithCommand } from "./build.ts";
import { endChecks } from "./check.ts";
import { readerGone } from "./guards.ts";
import { commandRender } from "./command-render.ts";
import { dxfPathProblem } from "./render.ts";
import type { WriteOptions } from "./write.ts";

// A drawing file is TypeScript, which Node runs by stripping its types: from 22.18, or 23.6.
const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);

if (major < 22 || (major === 22 && minor < 18) || (major === 23 && minor < 6)) {
  process.stderr.write(
    `tsdraft needs Node 22.18 or later to run a drawing file. This is Node ${process.versions.node}.\n`,
  );
  process.exit(1);
}

endBuildsWithCommand();

process.on("exit", endChecks);

const HELP = `Usage: tsdraft <command> [options]

Create, inspect and edit CAD drawings with TypeScript.

  render     Export a drawing and print a JSON report
  dev        Preview a drawing as you edit it
  shows      List entities in a drawing or sheet
  write      Apply edits to drawing files
  docs       Read the guide and reference offline
  mcp        Start the MCP server
  feedback   Manage feedback reports and sharing

Run tsdraft <command> --help for options, e.g. tsdraft render --help.
`;

const COMMAND_HELP = {
  render: `Usage: tsdraft render <file> [options]

Write SVG and PNG files and print a JSON report.
Example: tsdraft render plan.ts --pdf --brief

  --out <dir>              Output folder (default: out beside the file)
  --width <px>             PNG width (default: 1600)
  --pdf                    Plot layouts to PDF
  --drawing-json           Save the drawing as JSON
  --dxf <path>             Export to a .dxf file
  --view <x0,y0,x1,y1>     Draw only this rectangle
  --layout <name>          Use sheet coordinates for --view
  --draw-no-plot           Include non-plotting layers
  --brief                  Print a shorter report
  --check                  Run the project's TypeScript checker
  --ratio <n>              Check text at plot scale 1:n
  --over <file.dxf>        Check text against an underlying DXF
  --over-skip <layers>     Ignore these DXF layers (comma-separated)
  --leader-layers <layers> Treat lines on these layers as leaders (comma-separated)
  --reader <package|dir>   Choose a DWG reader
  --timeout <ms>           Build time limit (default: 10000)`,
  dev: `Usage: tsdraft dev <file> [options]

Start a local preview that updates on save.
Example: tsdraft dev plan.ts --port 5000

  --port <n>              Listen on this port (default: 4610 or a free port)
  --draw-no-plot          Include non-plotting layers
  --reader <package|dir>  Choose a DWG reader
  --timeout <ms>          Build time limit (default: 10000)`,
  shows: `Usage: tsdraft shows <file> [options]

List entities as JSON. By default, search model space.
Example: tsdraft shows plan.dxf --near 10,20 --within 5

  --sheet <name>          Search the sheet including its viewports
  --layout <name>         Search paper space only, instead of --sheet
  --near <x,y>            Sort by distance from this point
  --within <d>            Limit the search radius around --near
  --xref <name>=<file>    Follow this external reference (repeatable)
  --reader <package|dir>  Choose a DWG reader`,
  write: `Usage: tsdraft write <edit.ts>... [options]

Check edits, write copies and print the results as JSON.
Example: tsdraft write edits.ts --out revised

  --out <dir>             Output folder (default: out beside the edits)
  --root <dir>            Preserve paths relative to this folder
  --in-place              Replace originals and overwrite prior .bak backups
  --reader <package|dir>  Choose a DWG editor
  --timeout <ms>          Build time limit (default: 10000)`,
  docs: `Usage: tsdraft docs [topic]

List topics or read one offline.

  tsdraft docs setup                Get started
  tsdraft docs line                 Look up a builder call
  tsdraft docs guide                Read the entire guide
  tsdraft docs command              Read the full command reference
  tsdraft docs text-sizes [report.json]  Look up text heights by scale`,
  mcp: `Usage: tsdraft mcp

Serve the render and execute tools over standard input and output.
Example: claude mcp add tsdraft -- npx tsdraft mcp`,
  feedback: `Usage: tsdraft feedback --kind <kind> --subject <subject> [options]
       tsdraft feedback mode [on|off]
       tsdraft feedback list [--json]

Sharing is off by default. When enabled, only the report ID, kind, subject
and tsdraft version are sent. Free text stays local.
Example: tsdraft feedback --kind bug --subject render

  --kind <kind>        bug, confusing, missing_capability, wrong_docs or other
  --subject <subject>  A command, tool, library feature or general
  --expected <text>    What you expected (up to 300 characters)
  --actual <text>      What happened (up to 300 characters)
  --workaround <text>  How you worked around it (up to 300 characters)`,
};

function isCommand(name: string): name is keyof typeof COMMAND_HELP {
  return Object.hasOwn(COMMAND_HELP, name);
}

// `tsdraft mcp` gives `process.stdout.write` to stderr, so the end waits on the streams' own.
// Each stream's first failure is kept from the start, before anything is written, so that a
// failed write to one, such as a warning to a closed stderr, never ends the command before it
// has written the other.
const printed = (stream: NodeJS.WriteStream): Printed => {
  const kept: Printed = {
    stream,
    write: stream.write.bind(stream),
    failure: undefined,
    keep: (error) => (kept.failure ??= error),
  };

  stream.on("error", kept.keep);

  return kept;
};

const ERR = printed(process.stderr);
const STREAMS = [printed(process.stdout), ERR];

interface Printed {
  readonly stream: NodeJS.WriteStream;
  readonly write: NodeJS.WriteStream["write"];
  failure: Error | undefined;
  readonly keep: (error: Error) => void;
}

/** The exit code for a command used wrongly, as in sysexits.h. */
const USAGE = 64;

/** A command used wrongly: it ends with the problem and a help hint on stderr, and exit code 64. */
class Misuse extends Error {}

function usage(problem: string): never {
  throw new Misuse(problem);
}

const args = process.argv.slice(2);

async function main(): Promise<number | undefined> {
  let parsed: ReturnType<typeof parseCli>;

  try {
    parsed = parseCli(args);
  } catch (error) {
    // SAFETY: parseArgs refuses an argument with a TypeError that says why.
    usage((error as Error).message);
  }

  const { positionals, values } = parsed;

  const [command, target] = positionals;

  if (args.length === 0 || (values.help && command === undefined)) {
    process.stdout.write(HELP);

    return 0;
  }

  if (command === undefined) usage("Give a command.");

  if (!isCommand(command)) usage(`Unknown command ${JSON.stringify(command)}.`);

  if (values.help) {
    process.stdout.write(COMMAND_HELP[command] + "\n");

    return 0;
  }

  const optionsAt = (stage: CliStage) => {
    const options = cliOptions(stage, parsed);

    if (options.problem !== undefined) usage(options.problem);

    return options;
  };

  optionsAt("command");

  if (command === "docs") {
    const { docs, sizesFromReport } = await import("./docs.ts");
    const file = positionals[2];
    const answer = file === undefined ? docs(target) : sizesFromReport(file);

    if (file !== undefined && answer === undefined)
      usage(
        "tsdraft docs text-sizes needs a full render report with drawing.textSizes. Run tsdraft render plan.ts > report.json.",
      );

    if (answer === undefined)
      usage(`No topic ${JSON.stringify(target)}. Run tsdraft docs to list the topics.`);
    process.stdout.write(answer);

    return 0;
  }

  if (command === "feedback") {
    const [action, value, ...more] = positionals.slice(1);

    // The mode alone is read here: with feedback off, nothing more of it is loaded.
    const { configFile, feedbackMode, MODES, OFF_MESSAGE, setFeedbackMode } =
      await import("./feedback-mode.ts");

    if (action === "mode") {
      if (more.length > 0) usage("Give one mode: on or off.");
      const mode = value === undefined ? undefined : MODES.find((m) => m === value);

      if (value !== undefined && mode === undefined) {
        usage(`A mode is on or off, not ${JSON.stringify(value)}.`);
      }

      const file = mode === undefined ? configFile() : setFeedbackMode(mode);
      const now = feedbackMode();
      const overridden = mode !== undefined && now.mode !== mode;

      process.stdout.write(
        `${JSON.stringify(
          {
            ...now,
            file,
            ...(overridden && {
              note: `TSDRAFT_FEEDBACK is set, and it wins: the mode in effect is ${now.mode}.`,
            }),
          },
          null,
          2,
        )}\n`,
      );

      return 0;
    }

    if (action !== undefined && action !== "list") {
      usage(`feedback has no ${JSON.stringify(action)}: give a report, mode or list.`);
    }

    const setting = feedbackMode();

    // A report needs feedback on; the saved copies may be listed at any time.
    if (action === undefined && setting.mode === "off") {
      process.stderr.write(`${setting.problem ?? OFF_MESSAGE}\n`);

      return 1;
    }

    const { feedbackCommand, FeedbackUsage } = await import("./feedback.ts");

    let code;

    try {
      code = await feedbackCommand(positionals.slice(1), values);
    } catch (error) {
      if (error instanceof FeedbackUsage) usage(error.message);
      throw error;
    }

    return code;
  }

  if (command === "mcp") {
    const { serve } = await import("./mcp.ts");
    await serve();

    return 0;
  }

  if (command === "write") {
    const edits = positionals.slice(1);

    const { findReaders, ReaderRefusal } = await import("./readers.ts");
    const { writeEdits } = await import("./write.ts");
    let readers;

    try {
      readers = findReaders({ cwd: process.cwd(), inputs: edits, reader: values.reader });
    } catch (error) {
      if (!(error instanceof ReaderRefusal)) throw error;
      usage(error.message);
    }

    const timeout = optionsAt("timeout").timeout;

    const options: WriteOptions = {
      readers,
      out: values.out,
      root: values.root,
      inPlace: values["in-place"],
      reader: values.reader,
      cwd: process.cwd(),
    };

    if (timeout !== undefined) options.limits = { timeoutMs: timeout };

    const job = await writeEdits(
      edits.map((edit) => realpath(resolve(edit))),
      options,
    );

    process.stdout.write(`${JSON.stringify(job, null, 2)}\n`);

    return job.files.every((f) => f.written) ? 0 : 2;
  }

  if (!target) usage("Give a drawing file.");

  if (command === "shows") {
    const xrefs: Record<string, string> = {};

    for (const entry of optionsAt("xrefs").xrefs ?? []) {
      if ("problem" in entry) usage(entry.problem);
      xrefs[entry.name] = resolve(entry.file);
    }

    const near = optionsAt("near").near;
    const { shows } = await import("./shows.ts");
    const { ReaderRefusal } = await import("./readers.ts");

    const answered = await shows({
      file: resolve(target),
      xrefs,
      ...(values.sheet !== undefined && { sheet: values.sheet }),
      ...(values.layout !== undefined && { layout: values.layout }),
      ...(near !== undefined && { near }),
      ...(values.within !== undefined && { within: optionsAt("within").within! }),
      ...(values.reader !== undefined && { reader: values.reader }),
    }).catch((cause: unknown) => {
      if (cause instanceof ReaderRefusal) usage(cause.message);
      throw cause;
    });

    process.stdout.write(`${JSON.stringify(answered.json, null, 2)}\n`);

    return answered.code;
  }

  // Node reports real paths in stacks and to the import hooks, so the build works with the real
  // path of the file, and so of its project, to place errors and watch imports through a symlink.
  const file = realpath(resolve(target));

  if (values.dxf !== undefined) {
    const problem = dxfPathProblem(file, values.dxf, values.over);

    if (problem !== undefined) usage(`${problem}.`);
  }

  const timeout = optionsAt("timeout").timeout ?? 10_000;

  const drawing = optionsAt("drawing");

  if (command === "dev") {
    const { port } = drawing;
    const { dev } = await import("./dev.ts");

    // `dev` serves until it is stopped and never ends through `exit`, so from here a failed write
    // is its own. A misuse above still ends through `exit`.
    for (const { stream, keep } of STREAMS) stream.off("error", keep);
    await dev(file, {
      port,
      timeout,
      drawNoPlot: values["draw-no-plot"] === true,
      ...(values.reader !== undefined && { reader: values.reader }),
    });
  } else {
    const { width = 1600, view } = drawing;

    const textCheck =
      drawing.textCheck?.over === undefined
        ? drawing.textCheck
        : { ...drawing.textCheck, over: resolve(drawing.textCheck.over) };

    // A signal ends the command without its exit handler, so the compiler, in a process group
    // of its own, is ended first, and the signal then ends the command as it would have.
    if (values.check) {
      for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
        process.once(signal, () => {
          endChecks();
          process.kill(process.pid, signal);
        });
      }
    }

    const { state, code } = await commandRender(file, {
      timeout,
      ...(textCheck !== undefined && { textCheck }),
      drawNoPlot: values["draw-no-plot"] === true,
      ...(values.layout !== undefined && { layout: values.layout }),
      width,
      pdf: values.pdf === true,
      drawingJson: values["drawing-json"] === true,
      ...(values.dxf !== undefined && { dxf: values.dxf }),
      ...(values.reader !== undefined && { reader: values.reader }),
      check: values.check === true,
      ...(values.out !== undefined && { out: values.out }),
      ...(view !== undefined && { view }),
    });

    const printed = values.brief ? brief(state, code, process.cwd()) : state;
    process.stdout.write(`${JSON.stringify(printed, null, 2)}\n`);

    return code;
  }

  return undefined;
}

let code: number | undefined;

try {
  code = await main();
} catch (error) {
  if (!(error instanceof Misuse)) throw error;
  const command = args[0];
  const name = command && isCommand(command) ? `tsdraft ${command}` : "tsdraft";
  process.stderr.write(`${error.message}\nRun ${name} --help for usage.\n`);
  code = USAGE;
}

if (code !== undefined) await exit(code);

/**
 * Ends the command once what it printed has left it. A pipe takes 64 KB at once and the rest
 * waits in the process, which `process.exit` alone would drop. A reader that has gone, `EPIPE`,
 * takes nothing more, and the command ends all the same. Any other failed write to stdout, which
 * carries the answer, such as a full disk, ends it with the error on stderr and exit code 1. A
 * failed write to stderr alone keeps the command's own code: it carries only words beside the
 * answer, such as a misuse's help. A stream the command wrote nothing to is never written to here.
 */
async function exit(status: number): Promise<never> {
  // A write that fails reports it on a later turn.
  await new Promise((done) => setImmediate(done));

  const [out, err] = await Promise.all(STREAMS.map(flushed));

  if (out !== undefined && !readerGone(out)) {
    const message = `tsdraft: stdout could not be written: ${out.message}\n`;

    if (err === undefined) await new Promise((done) => ERR.write(message, done));
    process.exit(1);
  }

  process.exit(status);
}

/** The first failure of what the command wrote to a stream, once all of it has left. */
function flushed(printed: Printed): Promise<Error | undefined> {
  const { stream, write } = printed;

  if (printed.failure ?? stream.errored) return Promise.resolve(printed.failure ?? stream.errored!);

  if (stream.writableLength === 0) return Promise.resolve(undefined);

  // What waits is written in order, so an empty write's callback comes once all of it has left.
  return new Promise((done) => {
    stream.once("error", done);
    write("", "utf8", (error) => done(error ?? stream.errored ?? undefined));
  });
}

function realpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    // Missing: the build reports it.
    return path;
  }
}
