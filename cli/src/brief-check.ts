// A compiler's output, once the process has finished.
import type { CheckDiagnostic, CheckResult } from "./node-types.ts";

/** The end of what the compiler printed, given when it reported nothing `check` can read. */
const OUTPUT_LIMIT = 2_000;

export function checkOutput(output: string, code: number, version: string): CheckResult {
  const diagnostics = diagnosticsOf(output);

  // A failure the compiler reports as no diagnostic, such as its help when it finds no
  // tsconfig.json, is the call's error rather than an empty list.
  if (code !== 0 && diagnostics.length === 0) {
    const tail = output.trim().slice(-OUTPUT_LIMIT);

    return {
      kind: "check-failed",
      message: `tsc ended with code ${code} and reported no diagnostic. What it printed: ${tail}`,
    };
  }

  return {
    kind: "ok",
    check: {
      ok: code === 0 && !diagnostics.some((d) => d.severity === "error"),
      typescript: version,
      diagnostics,
    },
  };
}

const LOCATED = /^(.+)\((\d+),(\d+)\): (error|warning|message) (TS\d+): (.*)$/;
const GLOBAL = /^(error|warning|message) (TS\d+): (.*)$/;

function severity(value: string | undefined): CheckDiagnostic["severity"] {
  return value === "warning" || value === "message" ? value : "error";
}

/** The diagnostics of `tsc --pretty false`: one a line, a chain's further lines indented. */
export function diagnosticsOf(output: string): CheckDiagnostic[] {
  const found: CheckDiagnostic[] = [];

  for (const line of output.split(/\r?\n/)) {
    const at = LOCATED.exec(line);
    const global = at ? null : GLOBAL.exec(line);
    const last = found.at(-1);

    if (at) {
      found.push({
        file: at[1] ?? "",
        line: Number(at[2]),
        column: Number(at[3]),
        severity: severity(at[4]),
        code: at[5] ?? "",
        message: at[6] ?? "",
      });
    } else if (global) {
      found.push({
        severity: severity(global[1]),
        code: global[2] ?? "",
        message: global[3] ?? "",
      });
    } else if (last && /^\s+\S/.test(line)) {
      found[found.length - 1] = { ...last, message: `${last.message}\n${line.trim()}` };
    }
  }

  return found;
}
