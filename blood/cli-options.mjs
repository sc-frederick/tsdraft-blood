// This adapter is shared by the Node and browser engines. The CLI supplies
// its reference parser, so importing the engine never imports the command
// or the Node option parser and never starts a command.
import { isPlainRecord, isString } from "../src/guards.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 8 * 1024 * 1024;

export function cliOptionsAPI(call) {
  function run(request) {
    const input = plainBytes(request, limit);

    if (!input) return;

    const bytes = requestBytes(
      call,
      "tsdraft_cli_options",
      input,
      Math.min(input.length + 256, 65536),
      limit,
    );

    if (bytes) return JSON.parse(decoder.decode(bytes));
  }

  function parseCli(args, reference) {
    if (!isProxy?.(args) && Array.isArray(args) && args.length <= 100000) {
      const result = run(args);

      if (result) {
        // parseArgs uses a dictionary, with the first occurrence of each
        // flag deciding the position of its key.
        Object.setPrototypeOf(result.values, null);

        return result;
      }
    }

    return reference(args);
  }

  function cliOptions(stage, parsed, reference) {
    if (isString(stage) && !isProxy?.(parsed) && isPlainRecord(parsed)) {
      const { values, positionals } = parsed;

      if (
        !isProxy?.(values) &&
        isPlainRecord(values) &&
        !isProxy?.(positionals) &&
        Array.isArray(positionals) &&
        positionals.length <= 100000
      ) {
        const result = run({ stage, values: { ...values }, positionals });

        if (result) return result;
      }
    }

    return reference(stage, parsed);
  }

  return { parseCli, cliOptions };
}
