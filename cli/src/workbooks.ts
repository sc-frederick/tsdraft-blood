// The workbook frames the copies show on paper. The command records what the engineer
// needs to paste back. It never reads the file a frame links to.
import type {
  DrawingRead,
  ReadEntity,
  Shown,
  ShownEntity,
  WorkbookAnswer,
  WorkbookFrame,
} from "tsdraft";
import { sheetPlotScale } from "./framed.ts";
import { workbookKey } from "./workbook-key.ts";

export { workbookKey };

/** One appearance of a workbook. Its drawing may be attached several times. */
export interface WorkbookView extends WorkbookFrame {
  readonly box: ShownEntity["box"];
  readonly viewport?: number;
  readonly linked: boolean;
  readonly source?: string;
}

/** Run the sheet query only on drawings that can show a workbook. */
export function hasWorkbook(read: DrawingRead): boolean {
  const workbook = (e: ReadEntity) => e.kind === "ole-frame" && e.object?.kind === "workbook";

  return (
    read.model.entities?.some(workbook) === true ||
    read.layouts.some((l) => l.entities?.some(workbook)) ||
    read.blocks.some((b) => b.entities.some(workbook))
  );
}

export interface WorkbookList {
  readonly views: readonly WorkbookView[];
  readonly incomplete: boolean;
}

export function workbookViews(
  file: string,
  found: ReadonlyMap<string, string>,
  shown: Shown | undefined,
): WorkbookList {
  if (!shown) return { views: [], incomplete: true };
  const views: WorkbookView[] = [];
  let incomplete = shown.capped;

  for (const e of shown.entities) {
    if (e.object?.kind !== "workbook") continue;
    const name = e.xrefs.at(-1);
    const holder = name === undefined ? file : found.get(name);

    if (!holder || !e.handle || !/^[0-9a-f]{1,16}$/i.test(e.handle)) {
      incomplete = true;
      continue;
    }

    views.push({
      file: holder,
      handle: e.handle,
      box: e.box,
      ...(e.viewport !== undefined && { viewport: e.viewport }),
      linked: e.object.linked,
      ...(e.object.source !== undefined && { source: e.object.source }),
    });
  }

  return { views, incomplete };
}

/** The answer to one appearance of a workbook, in the results of a write. */
export type WorkbookReview = WorkbookView & {
  readonly sheet: string;
  readonly layout: string;
} & (
    | { readonly status: "unanswered" | "unchanged" }
    | { readonly status: "stale"; readonly note: string; readonly png: string }
  );

/** The frame as shown on one of the job's sheets, including any crop the job asked for. */
export interface WorkbookPicture extends WorkbookView {
  readonly sheet: string;
  readonly layout: string;
  readonly changed: boolean;
  readonly png?: string;
}

/** One answer per edit and frame. Edits of the same sheet can share a crop. */
export class WorkbookReviews {
  readonly #answers = new Map<string, Map<string, WorkbookAnswer>>();
  readonly #stale = new Map<string, Set<string>>();

  add(edit: string, sheets: readonly string[], entries: readonly WorkbookAnswer[]): void {
    const answers = new Map<string, WorkbookAnswer>();
    this.#answers.set(edit, answers);

    for (const entry of entries) {
      const key = workbookKey(entry);
      answers.set(key, entry);

      if (entry.status === "stale") {
        for (const sheet of sheets) {
          let stale = this.#stale.get(sheet);

          if (!stale) this.#stale.set(sheet, (stale = new Set()));
          stale.add(key);
        }
      }
    }
  }

  needsCrop(sheet: string, frame: WorkbookView): boolean {
    return this.#stale.get(sheet)?.has(workbookKey(frame)) === true;
  }

  /** A pictured change needs an answer for every workbook. On an unchanged sheet
   * still report each explicit answer, even if the edit only asks for a new paste. */
  forEdit(
    edit: string,
    pictures: readonly WorkbookPicture[],
    warnings: string[],
  ): WorkbookReview[] {
    const answers = this.#answers.get(edit);
    const missed = new Set(answers?.keys());
    const reviews: WorkbookReview[] = [];

    for (const { changed, png, ...frame } of pictures) {
      const key = workbookKey(frame);
      const answer = answers?.get(key);

      if (!changed && !answer) continue;
      missed.delete(key);

      if (answer?.status === "stale" && png)
        reviews.push({ ...frame, status: "stale", note: answer.note, png });
      else
        reviews.push({
          ...frame,
          status: answer?.status === "unchanged" ? "unchanged" : "unanswered",
        });
    }

    for (const key of missed) {
      const entry = answers!.get(key)!;
      warnings.push(`No sheet of this edit shows workbook frame ${entry.handle} in ${entry.file}`);
    }

    return reviews;
  }
}

/** A crop on paper. Keep the SVG's upward drawing coordinates and mark the frame
 * in the downward coordinates of its viewBox. Only the hexadecimal handle is printed. */
export function workbookCrop(svg: string, frame: WorkbookView): string {
  const scale = sheetPlotScale(svg);
  const x = frame.box[0] * scale;
  const bottom = frame.box[1] * scale;
  const right = frame.box[2] * scale;
  const top = frame.box[3] * scale;
  const width = right - x;
  const height = top - bottom;
  const size = Math.max(width, height);

  if (!Number.isFinite(size) || !(size > 0) || !/^[0-9a-f]{1,16}$/i.test(frame.handle))
    throw new Error("The workbook has no usable frame on the sheet");
  // Enough context on each side to locate the frame. Reserve a label above even a tall frame.
  const across = Math.max(width, size * 0.6) + size * 0.5;
  const down = Math.max(height, size * 0.35) + size * 0.5;
  const left = x + (width - across) / 2;
  const y = -top + (height - down) / 2;
  const view = [left, y, across, down].join(" ");
  const band = across * 0.046;
  const box = `x="${x}" y="${-top}" width="${width}" height="${height}" fill="none"`;
  const ink = "#a72d13";

  const marker = [
    `<rect ${box} stroke="#ffffff" stroke-width="${across * 0.008}"/>`,
    `<rect ${box} stroke="${ink}" stroke-width="${across * 0.004}"/>`,
    `<rect x="${left}" y="${y}" width="${across}" height="${band}" fill="${ink}"/>`,
    `<text x="${left + band * 0.4}" y="${y + band * 0.72}" font-family="JetBrains Mono" font-size="${band * 0.58}" fill="#ffffff">Workbook ${frame.handle}</text>`,
  ];

  return svg
    .replace(/viewBox="[^"]+"/, `viewBox="${view}"`)
    .replace("</svg>", marker.join("\n") + "\n</svg>");
}
