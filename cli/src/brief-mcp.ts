// MCP tool results. The server supplies the image reader and the program's
// original JSON so neither report needs to start a process.
import type { Brief } from "./brief.ts";
import type { ProgramError } from "./program.ts";

/** The end of what a program printed that its answer keeps. */
export const LOG_LIMIT = 4_000;

export type Content =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly data: string; readonly mimeType: string };

export type ToolResult = { readonly content: readonly Content[]; readonly isError?: boolean };

/** How a program ended: its value as JSON, or its error, and the PNGs it showed. */
export interface Done {
  readonly json?: string;
  readonly error?: ProgramError;
  readonly images: readonly string[];
}

export function renderResult(
  made: Brief,
  code: number,
  images: number,
  read: (path: string) => Content | null,
): ToolResult {
  const attached: Content[] = [];

  const pictures = made.pictures.map((picture) => {
    if (attached.length >= images || picture.png === null) return picture;
    const png = read(picture.png);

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
}

export function programResult(done: Done, log: string): ToolResult {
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
}
