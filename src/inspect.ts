// What a reader of the plot would call a mistake in its text, which no rule of a file forbids:
// a text over another, a text that runs out of the outline it starts in, a text off the paper.
// `lint` holds the rules a file must meet. These are warnings about the picture.
import {
  blocksByKey,
  eachDrawn,
  mapPoint,
  referencedByKey,
  type LayerRef,
  type Matrix,
  type Placement,
  type Referenced,
  type XrefDrawings,
} from "./blocks.ts";
import { callOf, type CallSite } from "./callsite.ts";
import { boxOf, type Box } from "./box.ts";
import { dimensionPicture, pictureTexts, isDimension } from "./dimensions.ts";
import { leaderBlock, leaderPicture } from "./leaders.ts";
import { outlineWithin } from "./leader-outline.ts";
import { leaderRepeats } from "./leader-walks.ts";
import { boxer, type Boxer } from "./extents.ts";
import { ellipsePoint, fitSpline, splinePolyline } from "./curves.ts";
import { drawnLoops, loopOutline, maskOf } from "./fills.ts";
import { imageCorners, imageFrame } from "./images.ts";
import { underlayCorners, underlayFrame } from "./underlays.ts";
import {
  tableMatrix,
  tableMeasures,
  tableParagraph,
  tablePicture,
  type TablePicture,
} from "./tables.ts";
import { tableCost } from "./table-walks.ts";
import type {
  Block,
  Drawing,
  Entity,
  Insert,
  Leader,
  LeaderStyle,
  Paragraph,
  Point,
  Polyline,
  Table,
  TextStyle,
  Units,
  Viewport,
} from "./drawing.ts";
import { validViewportView, type ViewportView } from "./layouts.ts";
import { written } from "./format.ts";
import { layerKey } from "./layers.ts";
import { inStyle, measurer } from "./measure.ts";
import {
  layoutDimensionText,
  measured,
  paragraphInStyle,
  paragraphMeasurer,
} from "./paragraphs.ts";
import { fromPaper, plotRatioProblem, type PaperScale } from "./paper.ts";
import { paperInfo } from "./papers.ts";
import { arcPoint, polylineBands, polylineSides } from "./polylines.ts";
import { READ_PAPER, READ_PLOT_SCALE, type ReadPaperLayout } from "./picture-marks.ts";
import type { DrawingRead, ReadEntity } from "./read/model.ts";
import { layoutPaper, pictureDrawing, UNITS } from "./read/picture.ts";
import { idKey, shown, tableProblem, turning, viewportProblem } from "./rules.ts";
import { filled, isFinitePair, Strings } from "./shape.ts";
import { visibility } from "./svg.ts";
import { isNumber, isObjectOrArray, isString } from "./guards.ts";

/**
 * The checks `inspectText` makes. `text-check-capped` says that it stopped short. One of them,
 * `leader-crosses-leader`, is about two leaders, not a text, though the type keeps its name.
 */
export type TextRule =
  | "text-overlaps-text"
  | "text-leaves-boundary"
  | "text-off-paper"
  | "text-crossed-by-leader"
  | "leader-crosses-leader"
  | "leader-tip-off-target"
  | "text-over-linework"
  | "text-mask-covers-linework"
  | "text-too-small"
  | "text-smaller-than-notes"
  | "text-check-capped";

/** What names a text, or the outline it left, among the entities of its space. */
export interface TextOccurrence {
  /** The index of the entity in its space. For what an insert draws, the insert's. */
  readonly entity: number;
  /** For the text of an insert's attribute, the attribute's tag. */
  readonly attribute?: string;
  /** The entity's `id`, when it has one. */
  readonly id?: string;
}

/** A warning about a text as it plots. */
export interface TextWarning extends Partial<TextOccurrence> {
  readonly rule: TextRule;
  readonly severity: "warning";
  readonly message: string;
  /** The layout the text is on. Missing for a text of model space. */
  readonly layout?: string;
  /** The index of the viewport showing `other`. When present, `other` is in model space. */
  readonly viewport?: number;
  /** The layer the entity names. */
  readonly layer?: string;
  /**
   * The box around the text as it plots, and around the other text too when two overlap, or the
   * piece of a leader's shaft that passes through it, in the coordinates of its space: drawing
   * units in model space, paper units on a layout.
   */
  readonly bounds?: { readonly min: Point; readonly max: Point };
  /** The other text of an overlap, the closed polyline a text leaves, or the leader through it. */
  readonly other?: TextOccurrence;
  /** The call that drew the entity, when the drawing's builder recorded calls. */
  readonly call?: CallSite;
  /**
   * With `over`, the handle of the entity of the file drawn over that the warning is about: the
   * text the drawing's text or leader comes near, or the linework or symbol it lies over.
   */
  readonly overHandle?: string;
}

/** A text warning as it is made, a field at a time in the order it is given out. */
interface WarningMade {
  rule: TextRule;
  severity: "warning";
  message: string;
  layout?: string;
  viewport?: number;
  entity?: number;
  attribute?: string;
  id?: string;
  layer?: string;
  bounds?: { readonly min: Point; readonly max: Point };
  other?: TextOccurrence;
  call?: CallSite;
}

export interface InspectOptions {
  /**
   * Check each arrow of a leader against the plotted geometry on its sheet, at
   * `scale` or in a viewport showing its tip. A leader's `target` limits the check
   * to one entity by id, or by handle in `over`.
   */
  readonly checkLeaderTips?: boolean;
  /** How close an arrow must land, in inches on paper. Defaults to 0.05. */
  readonly leaderTipTolerance?: number;
  /**
   * Warn once per entity when any of its letters plot below 3/32 in on a full-size sheet.
   * Checks layout text, the model scale given here and each viewport that shows the text.
   * For a drawing with a standard, use the standard's own height checks in `lint` instead.
   */
  readonly checkTextSize?: boolean;
  /** Also warn when a paper multileader's mask screens linework in a viewport. */
  readonly warnOnScreening?: boolean;
  /** Counts the layers whose `plot` is false too, as `toSVG` draws them with the same option. */
  readonly drawNoPlot?: boolean;
  /**
   * The drawing each xref stands for, by the xref's name, as `toSVG` takes them. The texts of the
   * drawings given for the drawing's own xrefs are checked, and not those of their attachments.
   */
  readonly xrefs?: XrefDrawings;
  /**
   * The scale model space plots at, with the drawing's units. With it, model space's text keeps
   * 1/32 in on paper clear, as a sheet's notes do: `text-overlaps-text`, `text-crossed-by-leader`
   * and `text-over-linework` warn of a text or a leader that comes within that of another, and
   * two leaders cross when they meet more than 1/64 in on paper from all four of their ends, or
   * run together for more than that. A layout's text keeps today's rules. A ratio outside
   * `PLOT_RATIOS`, from 0.01 to 1,000,000, or units that are not the drawing's, throws a
   * `RangeError`.
   */
  readonly scale?: PaperScale;
  /**
   * A file read with `geometry`, as `readDXF(bytes, { geometry: true })` gives it, that model
   * space is drawn over and does not include, such as a survey under a new plan. Model space's
   * texts and leaders are held against its texts, leaders, linework and symbols as an edit's are
   * against the file it edits, and never its own against each other. Under `scale` that adds
   * `text-over-linework` against it alone. A file whose `$INSUNITS` states units that are not the
   * drawing's throws a `RangeError`.
   */
  readonly over?: OverFile;
  /**
   * Layers of the drawing whose lines and open polylines are leaders: each chain of them, joined
   * end to end where exactly two ends meet, is one leader, whose note is the text nearest one of
   * its ends within that text's height. Only what model space and each layout hold themselves. An
   * open polyline of more than 64 points or with a bulge is no leader.
   */
  readonly leaderLayers?: readonly string[];
}

/** The file a drawing is drawn over, for `inspectText`'s `over`. */
export interface OverFile {
  readonly read: DrawingRead;
  /** Its layers to leave out whole, such as a survey's contours, which a plan lies over. */
  readonly skipLayers?: readonly string[];
}

/** How far a text may reach into another, or past an outline, as a share of its height. */
const TOLERANCE = 0.1;

/** Half a unit in the last written decimal place of a tip's coordinates. */
const TIP_ROUNDING = 0.0000005;

/** What a text keeps clear of everything else, on paper, in inches, under a plot scale. */
const GAP = 1 / 32;

/** How far from their ends two leaders may meet, or run together, on paper, in inches. */
const SLACK = 1 / 64;

/** A symbol whose box has a side longer than this on paper, in inches, is read by its lines. */
const SYMBOL = 1 / 2;

/** The clearances of a space under a plot scale, in drawing units. */
interface Clearance {
  readonly gap: number;
  readonly slack: number;
  readonly symbol: number;
}

/**
 * The clearances a plot scale gives, in drawing units. Throws on a ratio `plotRatioProblem`
 * refuses, and on units that are not the drawing's.
 */
function clearanceOf(scale: PaperScale, units: Units | undefined, plotScale = 1): Clearance {
  const problem = plotRatioProblem(scale.ratio);

  if (problem !== undefined) throw new RangeError(`scale.ratio: ${problem}`);

  if (units !== undefined && scale.units !== units) {
    throw new RangeError(
      `scale.units: ${JSON.stringify(scale.units)} is not the drawing's units, ${JSON.stringify(units)}`,
    );
  }

  return {
    gap: fromPaper(GAP, "in", scale) / plotScale,
    slack: fromPaper(SLACK, "in", scale) / plotScale,
    symbol: fromPaper(SYMBOL, "in", scale) / plotScale,
  };
}

/** A distance in drawing units as it plots, in inches, with a clearance's gap for 1/32 in. */
function onPaper(distance: number, clear: Clearance): string {
  return `${((distance / clear.gap) * GAP).toFixed(3)} in`;
}

/**
 * The most work one drawing is checked for, counted in what the checks look at: each box the
 * grid looks at, the eight corners of two texts held against each other, each point of an
 * outline held against a text, eight times over for the four sides of its box, and `CROSSING` for
 * each piece of a leader's shaft held against a text. Each place of a leader counts its shafts'
 * points, one for each eight. The walk of an
 * insert counts `WALKED` for each block it enters and each item it reads there, and as much for
 * each 32 characters of a text it reads there, or of what a dimension's label reads, and of the
 * lines of a leader's note with their characters. Each insert
 * takes its first `FREE` of those steps free, and the walks of all of them as many more as one
 * walk of every block and xref would take. `text-over-linework` counts a unit for each point of
 * linework it reads, two for a line and one for an arc or a circle, as many as the chords of an arc
 * an insert stretches, `CROSSING` for each piece held against a text, and the walk of each insert
 * whose box meets a text it judges as above, with free steps of its own reckoned the same way
 * from the whole blocks and xrefs.
 */
const MAX_WORK = 16_000_000;

/** What holding one piece of a leader's shaft against a text counts, against `MAX_WORK`. */
const CROSSING = 16;

/** The shortest value or list of points a call reads once, however many places share it. */
const LONG = 256;

/** What the walk of an insert counts for each step, against `MAX_WORK`. */
const WALKED = 16;

/** The steps the walk of each insert takes free of the limit. */
const FREE = 64;

/** A block that draws nothing `inspectText` looks at, which stands in for one. */
const NOTHING: Block = { name: "", entities: [] };

export { boxOf, type Box };

/** What draws a text or an outline, as `TextOccurrence` names it, with the entity's layer. */
interface Placed {
  readonly entity: number;
  readonly attribute: string | undefined;
  readonly id: string | undefined;
  readonly layer: string;
}

interface PlacedText extends Placed {
  readonly value: string;
  /** The point the text is justified to. */
  readonly at: Point;
  /** The box of its capitals: the baseline's start and end, then the top's end and start. */
  readonly corners: readonly Point[];
  /** The same box, smaller on every side by what a text may reach past an outline. */
  readonly inner: readonly Point[];
  readonly height: number;
  readonly box: Box;
  /** For a line of a leader's note, the place of that leader, as `Shaft.owner` names it. */
  readonly owner: number | undefined;
  /** Which place of an entity drew it, the same for every line of one paragraph. */
  readonly group: number;
  /** True for a text with a mask behind it, which hides the linework under it. */
  readonly masked: boolean;
}

/** The parts of paper notes visible in one viewport, mapped back into model space. */
interface NoteView {
  readonly where: string;
  readonly notes: readonly PlacedText[];
  readonly freezes: (layer: LayerRef) => boolean;
  readonly text: (index: number, by: PlacedText) => void;
  readonly line: (index: number, by: Placed) => void;
}

/** A shaft of a leader where it is drawn: from its tip, through its bends, to its landing or note. */
interface Shaft extends Placed {
  /** Which place of a leader drew it, counted from 0 in its space. */
  readonly owner: number;
  /**
   * How near one of its ends another leader may cross it and not warn: a tenth of its text height,
   * or of its arrowhead's size with no note, or a thousandth of its length with neither.
   */
  readonly reach: number;
  readonly tip: Point;
  readonly end: Point;
  /**
   * Whether its end may point into a text, as the end of an old leader, which has no note of its
   * own, meets the text it names. A leader with a note or a block ends beside that.
   */
  readonly endPoints: boolean;
  /** Whether its note may be at either end, as a leader of lines has: it has no tip of its own. */
  readonly either: boolean;
}

/** One straight piece of a leader's shaft. */
interface Piece {
  /** The index of its shaft. */
  readonly shaft: number;
  readonly from: Point;
  readonly to: Point;
  readonly box: Box;
}

/** One tip of a top-level leader. The same arrow may appear on several sheets. */
interface Arrow {
  readonly shaft: Shaft;
  readonly target: string | undefined;
  readonly note: number | undefined;
  readonly miss: (where: string) => void;
}

/** What a tip can reach in one space. A paper tip can reach through several viewports. */
interface TipQuery {
  readonly arrow: Arrow;
  readonly point: Point;
  readonly radius: number;
  readonly through?: boolean;
  found: boolean;
}

type LayoutPaper = ReturnType<typeof layoutPaper>;

type Projection = NonNullable<ReturnType<typeof noteProjection>>;

interface TipSpace {
  readonly arrows: readonly Arrow[];
  readonly search: (
    queries: TipQuery[],
    projection?: Projection,
    freezes?: (ref: LayerRef) => boolean,
  ) => void;
}

interface Outline extends Placed {
  readonly points: readonly Point[];
  readonly area: number;
  readonly box: Box;
  /** True for a rectangle with level sides, which is its own box: most outlines are. */
  readonly upright: boolean;
}

/**
 * Looks at the text of a drawing as it plots, and warns about:
 *
 * - `text-too-small` with `checkTextSize`: a text that plots below 3/32 in on paper.
 * - `leader-tip-off-target` with `checkLeaderTips`: an arrow misses the entity it names
 *   or reaches nothing visible within 0.05 in on paper.
 * - `text-overlaps-text`: two texts whose boxes overlap by more than a tenth of the smaller
 *   one's height. The warning is on the later text, and `other` names the earlier.
 * - `text-leaves-boundary`: a text whose point is inside a closed polyline, or on it, and
 *   whose box reaches more than a tenth of its height past the smallest such polyline, which
 *   `other` names: a note past the sheet's border, a label out of its room, a field out of
 *   its cell.
 * - `text-off-paper`: on a layout, a text whose box reaches that far past the paper.
 * - `leader-crosses-leader`: two leaders whose shafts cross, more than a tenth of the larger one's
 *   text height from each end of both shafts: of its arrowhead's size for a leader with no note,
 *   and a thousandth of the shaft's length for one with no arrowhead either.
 *   The warning is on the later leader, `other` names the earlier, and `bounds` hold the crossing
 *   with that text height around it. A pair warns once, and two roots of one leader never do.
 * - `text-crossed-by-leader`: a text that a leader's shaft passes through, from its tip through
 *   its bends to where it meets its landing or note, reaching more than a tenth of the text's
 *   height inside its box, when its tip is not within a tenth of the text's height of the box: a
 *   leader may point at a text. The box is around every line of a paragraph, so a tip anywhere in
 *   one, between its lines too, points at each line. An old leader, with no note of its own, may
 *   end at a text the same way; a leader with a note or a block ends beside it, and its end in
 *   another text is no excuse. The earliest such leader is named by `other`, and a leader never
 *   counts against its own note.
 *
 * A text's box is the one `measureText` gives: its capitals, turned and leaned as the text
 * is. A dimension's text counts as a text, where the dimension's picture puts it, and so does
 * each line of a leader's note. Only what plots counts, as in `toSVG`: nothing on a layer that is off, frozen or set not
 * to plot. A paper multileader's note is also checked against text and linework visible
 * through each viewport. Its mask screens linework, reported only with `warnOnScreening`.
 * An insert counts for the texts, the attributes and the
 * closed polylines its block draws, where the insert puts them, and a text with no characters
 * but spaces is left out. Each text gets one warning per rule in its own space and one per viewport.
 *
 * Under `scale`, model space's text keeps 1/32 in on paper clear instead: a text within that of
 * another's box, a leader within it of any text but its own note's, linework within it of a text,
 * as `text-over-linework` warns for the render of an edit, and two leaders that meet more than
 * 1/64 in from all four ends, or run together that far, each warning saying how near on paper.
 * With a scale, a line or polyline in model space that passes through a dimension's figure
 * also gives `text-over-linework`. A gap in the line around the figure is enough.
 *
 * It never changes what `lint` reports or what `toDXF` writes. Its work is bounded: a drawing
 * with more text and outlines near each other than it checks gets one `text-check-capped`
 * warning, and the rest is not held against other texts or outlines. Like `toSVG`, it may
 * throw on a drawing `lint` reports an error for.
 */
export function inspectText(drawing: Drawing, options: InspectOptions = {}): TextWarning[] {
  return options.over === undefined
    ? inspectWithin(drawing, options, MAX_WORK)
    : inspectOverWithin(drawing, options, options.over, MAX_WORK);
}

/** The name the file drawn over is given as an xref: no xref of a drawing can have it. */
const OVER = "<over>";

/**
 * Internal, not part of the library's interface: `inspectText` over a read file within a limit of
 * work. Its picture is an xref the checks walk as part of model space, after model space's own
 * entities, and the warnings it is in are put on the drawing's entity.
 */
export function inspectOverWithin(
  drawing: Drawing,
  options: InspectOptions,
  over: OverFile,
  limit: number,
): TextWarning[] {
  const units = UNITS.get(over.read.header.insunits ?? 0);

  if (units !== undefined && isString(drawing.units) && units !== drawing.units) {
    throw new RangeError(
      `over: the file is drawn in ${JSON.stringify(units)}, and the drawing in ${JSON.stringify(drawing.units)}`,
    );
  }

  const skip = new Set(filled(over.skipLayers).map((name) => layerKey(name)));

  // An insert on a layer skipped is left out with its attributes, which the picture would draw as
  // texts beside it, in model space and in the blocks; in a block, one on layer 0 is on the layer of
  // the insert of its block, which the walk leaves out where that is skipped.
  const unattributed = (list: readonly ReadEntity[], inBlock: boolean): readonly ReadEntity[] =>
    list.map((e) =>
      e.kind === "insert" &&
      e.attributes !== undefined &&
      e.attributes.length > 0 &&
      skip.has(layerKey(e.layer)) &&
      !(inBlock && layerKey(e.layer) === layerKey("0"))
        ? { ...e, attributes: [] }
        : e,
    );

  const read =
    skip.size === 0
      ? over.read
      : {
          ...over.read,
          model: {
            ...over.read.model,
            ...(over.read.model.entities !== undefined && {
              entities: unattributed(over.read.model.entities, false),
            }),
          },
          blocks: over.read.blocks.map((b) => ({ ...b, entities: unattributed(b.entities, true) })),
        };

  const picture = pictureDrawing(read);

  // What the file draws on its layer 0 is on the layer the walk's insert of it is on, which is
  // shown as the file's layer 0 is: hidden where it is off, frozen or, in a plot, does not plot.
  // The insert itself is never frozen, so the rest of the file is drawn, and a top-level insert of
  // the file on a layer 0 that freezes it, which would draw its block's other layers through the
  // walk's insert, is left out, as `visibility` draws nothing of it.
  const zeroKey = layerKey("0");
  const zero = filled(picture.drawing.layers).find((l) => layerKey(l.name) === zeroKey);

  const zeroFrozen =
    zero !== undefined &&
    (zero.frozen === true || (options.drawNoPlot !== true && zero.plot === false));

  const zeroHidden = zeroFrozen || zero?.off === true;

  const entities =
    skip.size === 0 && !zeroFrozen
      ? picture.drawing.entities
      : picture.drawing.entities.filter(
          (e) =>
            !skip.has(layerKey(e.layer)) &&
            !(zeroFrozen && e.kind === "insert" && layerKey(e.layer) === zeroKey),
        );

  // A layer skipped is frozen in the file, so what its blocks draw on it, and an insert on it inside
  // a block with all it draws, are left out too.
  const tabled = new Set(filled(picture.drawing.layers).map((l) => layerKey(l.name)));

  const layers =
    skip.size === 0
      ? picture.drawing.layers
      : [
          ...filled(picture.drawing.layers).map((l) =>
            skip.has(layerKey(l.name)) ? { ...l, frozen: true } : l,
          ),
          // One its entities name that its table lacks.
          ...[...new Map(filled(over.skipLayers).map((n) => [layerKey(n), n])).values()].flatMap(
            (name) => (tabled.has(layerKey(name)) ? [] : [{ name, color: 7, frozen: true }]),
          ),
        ];

  const own = filled(drawing.entities);
  const count = own.length;
  const isOver = (entity: number | undefined): boolean => entity !== undefined && entity >= count;
  const handleOf = (entity: number) => picture.handles.get(entities[entity - count] ?? {});

  const found = inspectWithin(
    {
      ...drawing,
      layers: [
        ...filled(drawing.layers),
        { name: OVER, color: 7, ...(zeroHidden && { off: true }) },
      ],
      xrefs: [...filled(drawing.xrefs), { name: OVER, path: "over" }],
    },
    {
      ...options,
      xrefs: {
        ...options.xrefs,
        [OVER]: {
          ...picture.drawing,
          entities,
          layers,
        },
      },
    },
    limit,
    (layout, at) => layout !== undefined || at.entity < count,
    {
      over: OVER,
      tipHandle: (layout, index) =>
        layout === undefined && isOver(index) ? handleOf(index) : undefined,
      // The file's linework is held against the drawing's texts under a plot scale alone.
      ...(options.scale !== undefined && {
        linework: { counts: (layout, at) => layout === undefined && isOver(at.entity) },
      }),
    },
  );

  return found.flatMap((w): TextWarning[] => {
    if (w.layout !== undefined) return [w];
    const { other, ...rest } = w;

    if (isOver(w.entity)) {
      // A leader of the drawing through a text of the file: the warning is the leader's.
      if (other === undefined || isOver(other.entity)) return [];
      const by = own[other.entity];
      const handle = handleOf(w.entity!);
      const call = callOf(own, other.entity);

      return [
        {
          rule: w.rule,
          severity: w.severity,
          message: w.message,
          entity: other.entity,
          ...(other.attribute !== undefined && { attribute: other.attribute }),
          ...(other.id !== undefined && { id: other.id }),
          ...(by !== undefined && { layer: by.layer }),
          ...(w.bounds !== undefined && { bounds: w.bounds }),
          ...(call !== undefined && { call }),
          ...(handle !== undefined && { overHandle: handle }),
        },
      ];
    }

    if (other === undefined || !isOver(other.entity)) return [w];
    const handle = handleOf(other.entity);

    return [{ ...rest, ...(handle !== undefined && { overHandle: handle }) }];
  });
}

/**
 * Internal, not part of the library's interface: whether the caller wants to hear about a text or
 * a leader, by its space, `layout` undefined for model space, and by the entity as a warning names
 * it: its index in its space, with `attribute` for an insert's attribute text.
 */
export type TextConcerns = (layout: string | undefined, at: TextOccurrence) => boolean;

/**
 * Internal, not part of the library's interface: `inspectText` that makes only the warnings that
 * concern the caller. A text gets a warning for each text before it that it overlaps and each
 * leader through it, where the text or the other concerns the caller, so a warning the caller
 * wants is never hidden by another; the rules about the text alone warn only for a text that
 * concerns it.
 */
export function inspectTextConcerning(
  drawing: Drawing,
  options: InspectOptions,
  concerns: TextConcerns,
  judged: InternalChecks = {},
): TextWarning[] {
  return inspectWithin(drawing, options, MAX_WORK, concerns, judged);
}

/**
 * Internal, not part of the library's interface: `inspectText` with checks of its own, for every
 * text, as `inspectReadText` without handles asks for an old leader's note by its read.
 */
export function inspectTextWith(
  drawing: Drawing,
  options: InspectOptions,
  judged: InternalChecks,
): TextWarning[] {
  return inspectWithin(drawing, options, MAX_WORK, undefined, judged);
}

/** Internal, not part of the library's interface: checks only an edit's render asks for. */
export interface InternalChecks {
  /** The read handle a leader can name, including in the file it is drawn over. */
  readonly tipHandle?: (layout: string | undefined, index: number) => string | undefined;
  /** Size only new text. Count each of the file's own notes once for comparison. */
  readonly editSize?: (
    layout: string | undefined,
    at: TextOccurrence,
  ) => { readonly added: boolean; readonly note: boolean };
  /** Whether a model-space insert draws the picture of a read dimension. */
  readonly dimension?: (at: TextOccurrence) => boolean;
  /**
   * `text-over-linework`: a text that concerns the caller whose box a line, a polyline, an arc or
   * a circle passes into by more than a tenth of its height, of the space's own or of what an
   * insert or an xref draws. The earliest such entity is named by `other`, and apart from it the
   * earliest whose linework is the text's own, as `own` says. It needs `concerns`.
   */
  readonly linework?: LineworkChecks;
  /** The linework checks of a read layout, at its own plot scale. */
  readonly layoutLinework?: LineworkChecks;
  /**
   * Under a plot scale, the text an old leader names as its note, by the leader: the entity whose
   * text it is, or undefined for a leader that names none here, whose note is then the text
   * nearest its end, within that text's height, of those that concern the caller and that no
   * leader has before it.
   */
  readonly noteOf?: (
    layout: string | undefined,
    leader: TextOccurrence,
  ) => TextOccurrence | undefined;
  /**
   * Under a plot scale, takes what model space holds that its checks hold a text or a leader
   * against: every text and leader, and the linework whose box meets `region`, as `Obstacles`.
   * With `linework`, whose rules it reads the linework by, and given once the checks end.
   */
  readonly collect?: { readonly region: Box; readonly take: (found: Obstacles) => void };
  /**
   * The name of an xref of the drawing whose model space model space is drawn over: its entities
   * are walked as model space's, before its own, with indexes after them.
   */
  readonly over?: string;
  /**
   * Of model space's lines and open polylines on `leaderLayers`, whether the one at an index is a
   * leader. Missing, each one is.
   */
  readonly lineLeader?: (index: number) => boolean;
}

/**
 * Internal, not part of the library's interface: what model space holds, under a plot scale, as
 * the checks read it, for `placeCallouts` to hold a note and a leader against by the same rules.
 */
export interface Obstacles {
  /** What a text keeps clear of another's corners, and a leader's slack, in drawing units. */
  readonly gap: number;
  readonly slack: number;
  /** Each text, the lines of one place joined, with the place of the leader whose note it is. */
  readonly texts: readonly ObstacleText[];
  /** Each shaft of a leader, from its tip through its landing. */
  readonly shafts: readonly ObstacleShaft[];
  /** Each straight piece of a shaft, by the index of its shaft. */
  readonly pieces: readonly ObstaclePiece[];
  /** Each piece of linework, with how far it is from a text's corners. */
  readonly strokes: readonly ObstacleStroke[];
  /** Whether the checks stopped at their limit, so that what they read is not all there is. */
  readonly capped: boolean;
}

export interface ObstacleText {
  readonly entity: number;
  readonly corners: readonly Point[];
  readonly box: Box;
  /** The place of the leader whose note it is, as `ObstacleShaft.owner` names it. */
  readonly owner: number | undefined;
}

export interface ObstacleShaft {
  readonly entity: number;
  readonly owner: number;
  readonly tip: Point;
  readonly end: Point;
  /** Whether it is a leader of lines, a chain of them joined end to end, `tip` and `end` its ends. */
  readonly either: boolean;
}

export interface ObstaclePiece {
  readonly shaft: number;
  readonly from: Point;
  readonly to: Point;
  readonly box: Box;
}

export interface ObstacleStroke {
  readonly entity: number;
  readonly box: Box;
  /** How far it comes to a text's box, given by its corners: 0 where it meets or enters it. */
  readonly apart: (corners: readonly Point[]) => number;
  /** The points it is held by, where it is a straight piece or a symbol's box. */
  readonly points?: readonly Point[];
}

/**
 * Internal, not part of the library's interface: what model space holds under `options.scale`,
 * as the checks read it, with the linework whose box meets `region`, and of the lines on
 * `options.leaderLayers` the leaders `lineLeader` names. No warning is made.
 */
export function inspectObstacles(
  drawing: Drawing,
  options: InspectOptions & { readonly scale: PaperScale },
  linework: LineworkChecks,
  region: Box,
  lineLeader?: InternalChecks["lineLeader"],
): Obstacles {
  let found: Obstacles | undefined;

  inspectWithin(drawing, options, MAX_WORK, () => false, {
    linework,
    collect: { region, take: (o) => (found = o) },
    ...(lineLeader !== undefined && { lineLeader }),
  });

  // Model space that is no list holds nothing.
  return (
    found ?? {
      gap: clearanceOf(options.scale, drawing.units).gap,
      slack: clearanceOf(options.scale, drawing.units).slack,
      texts: [],
      shafts: [],
      pieces: [],
      strokes: [],
      capped: false,
    }
  );
}

/** Internal, not part of the library's interface: what `text-over-linework` holds a text against. */
export interface LineworkChecks {
  /**
   * Whether an entity of a space draws linework that counts, as a dimension's picture does not.
   * Missing, every entity's does.
   */
  readonly counts?: (layout: string | undefined, at: TextOccurrence) => boolean;
  /**
   * Whether the linework of the entity `by` is the text's own, as the symbol of the insert whose
   * attribute it is. Missing, the entity that draws the text is its own.
   */
  readonly own?: (layout: string | undefined, text: TextOccurrence, by: TextOccurrence) => boolean;
  /**
   * Under a plot scale, whether an insert is read by its lines alone and never as a symbol, as a
   * dimension's picture is. Missing, no insert is.
   */
  readonly lines?: (layout: string | undefined, at: TextOccurrence) => boolean;
}

/** `inspectText` with `most` units of work, and only what `concerns` says, when it is given. */
export function inspectWithin(
  drawing: Drawing,
  options: InspectOptions,
  most: number,
  concerns?: TextConcerns,
  judged: InternalChecks = {},
): TextWarning[] {
  const { tablesOf, hidden, frozen, styleOf, key, styleCopies, layerOf } = visibility(
    drawing,
    options.drawNoPlot,
  );

  const clearance =
    options.scale === undefined ? undefined : clearanceOf(options.scale, drawing.units);

  const out: TextWarning[] = [];
  /** What model space holds, for `judged.collect`. */
  let collected: Omit<Obstacles, "gap" | "slack" | "capped"> | undefined;
  let work = 0;
  let capped = false;
  /** Where the checks are, put into words only once they stop there: an entity of a space. */
  const at = { insert: false, index: 0, space: "" };
  let stopped = "";

  /** Counts the cost of a step, and says whether there is room left to take it. */
  const spend = (cost: number, where?: string): boolean => {
    if (capped) return false;
    work += cost;
    capped = work > most;

    if (capped) stopped = where ?? `${at.insert ? "insert" : "entity"} #${at.index} of ${at.space}`;

    return !capped;
  };

  const walk = (cost: number): boolean => spend(cost * WALKED);
  const { measure, again: readAgain } = measurer();
  const paragraphs = paragraphMeasurer();
  /** The paragraphs, and the layouts of long values, whose lines a place has read. */
  const expanded = new WeakSet<object>();
  /**
   * Whether each value of `LONG` characters or more holds only spaces, read once. One that took
   * the place of another, as `Strings` keeps them, is read again and paid for by its length,
   * and past the limit counts as blank, so nothing is kept of it.
   */
  const blanks = new Strings<boolean>();

  const blank = (value: string, where?: string): boolean => {
    if (value.length < LONG) return value.trim() === "";

    // Past the limit a long value is not looked up, which compares it with another.
    if (capped) return true;
    const known = blanks.get(value);

    if (known !== undefined) return known;

    if (blanks.clashes(value) && !spend(Math.floor(value.length / 32), where)) return true;
    const found = value.trim() === "";
    blanks.set(value, found);

    return found;
  };

  const allBlocks = blocksByKey(drawing.blocks);
  const referenced = referencedByKey(drawing, options.xrefs);

  const { blocks, xrefs, steps } = looked(allBlocks, referenced, hidden, frozen, (value) =>
    blank(value, "the texts of the blocks"),
  );

  // The file drawn over, an xref of the drawing: its model space whole, for the linework, and cut
  // to what the checks keep, for the rest, with the index of each of its entities in the whole.
  const overKey = judged.over === undefined ? undefined : key(judged.over);
  const overWhole = overKey === undefined ? undefined : referenced.get(overKey);
  const overCut = overKey === undefined ? undefined : xrefs.get(overKey);
  const overList: readonly Entity[] = overWhole ? filled(overWhole.drawing.entities) : [];
  const overIndex = new Map<unknown, number>();

  if (overCut) overList.forEach((e, i) => overIndex.set(e, i));

  const leaderKeys =
    options.leaderLayers === undefined
      ? undefined
      : new Set(filled(options.leaderLayers).map((name) => key(name)));

  /**
   * Every block of each xref the walk follows, as `toSVG` finds a leader's block in: the walk's
   * own are cut to what the checks keep, which leaves a block of linework empty.
   */
  const xrefBlocks = new Map<Referenced, ReadonlyMap<string, Block>>();

  for (const [name, cut] of xrefs) {
    const whole = referenced.get(name);

    if (whole) xrefBlocks.set(cut, whole.blocks);
  }

  /** The steps the walks have left free of the limit, besides each insert's own. */
  let pool = steps;
  /** The outline of each long list of points no insert maps, worked out once however many hold it. */
  const outlined = new WeakMap<object, Pick<Outline, "points" | "area" | "box" | "upright">>();

  const outlineOf = (
    points: readonly Point[],
  ): Pick<Outline, "points" | "area" | "box" | "upright"> => {
    const area = Math.abs(shoelace(points));
    const box = boxOf(points);
    // A polygon that fills its box is the box.
    const upright = written(area) === written(2 * (box[2] - box[0]) * (box[3] - box[1]));

    return { points, area, box, upright };
  };

  /**
   * The lines of each leader's note that hold a character, as texts where its picture puts them,
   * and its shafts, each from its tip, worked out once, with what reading them again costs.
   */
  const repeats = leaderRepeats();

  interface LeaderParts {
    readonly mask?: readonly Point[];
    readonly style: LeaderStyle;
    readonly textStyle: TextStyle | undefined;
    /** The blocks its content block was found in. */
    readonly blocks: ReadonlyMap<string, Block>;
    readonly texts: Paragraph[];
    /** Whether it draws a note or a block of its own, which its shafts end beside. */
    readonly noted: boolean;
    /** Its text height, or its arrowhead's size when it has no note of its own. */
    readonly height: number;
    readonly shafts: readonly (readonly Point[])[];
    /** The shafts by the file's own points, each on to the far end of its landing where it has one. */
    readonly landed: readonly (readonly Point[])[];
    /** What reading the note again costs, as `walk` counts it. */
    readonly cost: number;
    /** How many points the shafts hold. */
    readonly points: number;
  }

  const notes = new WeakMap<Leader, LeaderParts>();

  /** The box of each block a table's cell holds, by its drawing, boxed once for the call. */
  const blockBoxes = new Map<
    Drawing,
    {
      readonly box: Boxer;
      readonly known: Map<string, readonly [number, number, number, number] | undefined>;
    }
  >();

  const blockBoxOf = (
    of: Drawing,
    name: string,
  ): readonly [number, number, number, number] | undefined => {
    let held = blockBoxes.get(of);

    if (!held) {
      held = {
        box: boxer(
          of.textStyles,
          of.blocks,
          undefined,
          undefined,
          undefined,
          of.dimensionStyles,
          of.leaderStyles,
        ),
        known: new Map(),
      };
      blockBoxes.set(of, held);
    }

    const k = key(name);

    if (held.known.has(k)) return held.known.get(k);
    const found = held.box([{ kind: "insert", layer: "0", block: name, at: [0, 0] }]);
    held.known.set(k, found);

    return found;
  };

  /** The picture of each table, worked out once, with each cell paid for as it is read. */
  const tablePictures = new WeakMap<Table, TablePicture | undefined>();

  const tableOf = (table: Table, from: Referenced | undefined): TablePicture | undefined => {
    if (tablePictures.has(table)) return tablePictures.get(table);
    tablePictures.set(table, undefined);

    // Its cells are paid for before they are read. A table or a style the rules refuse draws
    // nothing, and is not read.
    if (!isString(table.style) || !walk(tableCost(table))) return undefined;
    const tables = tablesOf(from);
    const style = tables.tableStyles.get(key(table.style));

    if (style === undefined || tableProblem(table) !== undefined) return undefined;
    const drawingOf = from?.drawing ?? drawing;

    const picture = tablePicture(
      table,
      style,
      tableMeasures(
        (name) => (name === undefined ? undefined : tables.textStyles.get(key(name))),
        (name) => blockBoxOf(drawingOf, name),
      ),
    );

    tablePictures.set(table, picture);

    return picture;
  };

  /**
   * A leader's note, as the paragraph it is laid out as, where its picture holds it, and its
   * shafts as its picture draws them, each from its tip: the arrowhead draws the stretch from
   * there to where the shaft's line starts. Its content block is found in the drawing it is in,
   * `from` or this one, as `toSVG` finds it, so its far root starts past the block's far edge.
   */
  const noteOf = (
    leader: Leader,
    style: LeaderStyle,
    textStyle: TextStyle | undefined,
    from: Referenced | undefined,
  ): LeaderParts => {
    const inner = (from && xrefBlocks.get(from)) ?? allBlocks;
    const known = notes.get(leader);

    if (known?.style === style && known.textStyle === textStyle && known.blocks === inner) {
      return known;
    }

    const findBlock = (name: string) => inner.get(key(name));
    // A leader that shares its shafts or its note with another is read again, and paid for.
    const again = repeats(leader);
    const content = leaderBlock(leader, style);
    const block = isString(content) ? findBlock(content) : undefined;

    // A block in place of the note is placed by its outline, which is paid for as it is read the
    // first time, however many blocks share what it holds.
    if (
      (again > 0 && !walk(again)) ||
      (block !== undefined && outlineWithin(block, findBlock, spend) === undefined)
    ) {
      return {
        style,
        textStyle,
        blocks: inner,
        texts: [],
        noted: false,
        height: 0,
        shafts: [],
        landed: [],
        cost: 0,
        points: 0,
      };
    }

    const picture = leaderPicture(leader, style, textStyle, findBlock);
    const { note } = picture;
    const texts = note.value.trim() === "" ? [] : [note];

    // The picture draws each shaft that has a tip, the far root's once it has one, in order.
    const tips = [
      ...filled(leader.shafts),
      ...(picture.farConnection === undefined ? [] : filled(leader.farShafts)),
    ].flatMap((shaft) => filled(shaft).slice(0, 1));

    let points = 0;

    const shafts = picture.shafts.map((drawn, i) => {
      const tip = tips[i];
      const start = drawn[0];
      points += drawn.length + 1;

      if (tip === undefined || start === undefined) return drawn;
      const at: Point = [written(tip[0]), written(tip[1])];

      return at[0] === start[0] && at[1] === start[1] ? drawn : [at, ...drawn];
    });

    // Under a plot scale each shaft is the file's own points, from its tip through its bends to
    // where it meets its landing, and on to the landing's far end: the first root's to its
    // landing, the far root's to the far landing.
    const rooted = (
      list: Leader["shafts"] | undefined,
      connection: Point | undefined,
      landing: readonly [Point, Point] | undefined,
    ): Point[][] =>
      connection === undefined
        ? []
        : filled(list).flatMap((shaft) => {
            const points = filled(shaft);

            return points.length === 0
              ? []
              : [[...points, connection, ...(landing === undefined ? [] : [landing[1]])]];
          });

    // The file's own point where the shafts meet, not the picture's, which is rounded as written.
    const landed = [
      ...rooted(leader.shafts, leader.at, picture.landing),
      ...rooted(leader.farShafts, picture.farConnection, picture.farLanding),
    ];

    const result: LeaderParts = {
      ...(picture.mask && { mask: picture.mask.corners }),
      style,
      textStyle,
      blocks: inner,
      texts,
      landed,
      noted: texts.length > 0 || picture.block !== undefined,
      // A leader with no note of its own, as an old leader a file holds, has a text height only
      // because its style needs one: its arrowhead is what is drawn at its end.
      height: texts.length > 0 ? picture.sizes.textHeight : picture.sizes.arrowSize,
      shafts,
      cost: Math.floor(note.value.length / 32),
      points,
    };

    notes.set(leader, result);

    return result;
  };

  /** The linework checks of each space, made once the other checks of every space are done. */
  const lineworkChecks: (() => void)[] = [];

  /**
   * The steps the linework walks have left free of the limit, besides each insert's own: as many
   * as one walk of every whole block and xref, worked out when first asked.
   */
  let lineSteps: number | undefined;
  let linePooled = 0;

  const linePool = (): number => {
    if (lineSteps === undefined) {
      const lists = new Set<unknown>();
      let steps = 0;

      const count = (list: readonly Entity[]): void => {
        if (lists.has(list)) return;
        lists.add(list);
        steps += 1 + filled(list).length;
      };

      for (const block of allBlocks.values()) count(block.entities);

      for (const xref of referenced.values()) {
        count(xref.drawing.entities);

        for (const block of xref.blocks.values()) count(block.entities);
      }

      lineSteps = steps;
    }

    return lineSteps - linePooled;
  };

  /** Boxes an insert where it is placed, from the box of its block, kept for the call. */
  let placedBoxer: Boxer | undefined;

  const boxesOf = (): Boxer =>
    (placedBoxer ??= boxer(
      drawing.textStyles,
      drawing.blocks,
      hidden,
      frozen,
      referenced,
      drawing.dimensionStyles,
      drawing.leaderStyles,
      undefined,
      undefined,
      drawing.tableStyles,
      styleCopies,
    ));

  const placedBox = (insert: Insert): PlacedBox => {
    const boxes = boxesOf();
    const box = boxes([insert]);

    return { box, sure: boxes.capped === undefined };
  };

  // Model space supplies its walk to the sheets, which hold only the visible part of
  // each note against it. Every visit uses this call's budget and measurement caches.
  let checkView: ((view: NoteView) => void) | undefined;

  let checkSizesIn:
    | ((viewport: Viewport, paper: LayoutPaper, layout: string, index: number) => void)
    | undefined;

  const reportSizes: (() => void)[] = [];
  const tolerance = options.leaderTipTolerance ?? 0.05;

  if (
    options.checkLeaderTips &&
    (!isNumber(tolerance) || !Number.isFinite(tolerance) || tolerance < 0)
  )
    throw new RangeError("leaderTipTolerance must be a finite, non-negative length in inches");

  /** The strokes of another annotation count too. Its lettering was checked separately. */
  const hitsAnnotation = (
    drawn: Exclude<Entity, Insert>,
    from: Referenced | undefined,
    region: Region,
  ): boolean => {
    const tables = tablesOf(from);

    if (drawn.kind === "leader") {
      const style = tables.leaderStyles.get(key(drawn.style));

      if (!style) return false;
      const name = drawn.textStyle ?? style.textStyle;

      const parts = noteOf(
        drawn,
        style,
        name === undefined ? undefined : tables.textStyles.get(key(name)),
        from,
      );

      return (
        spend(parts.points) &&
        parts.shafts.some((path) => path.some((p, j) => j > 0 && region.straight(path[j - 1]!, p)))
      );
    }

    if (drawn.kind === "table") {
      const picture = tableOf(drawn, from);
      const to = tableMatrix(drawn);

      return (
        !!picture &&
        spend(picture.lines.length) &&
        picture.lines.some((l) => region.straight(mapPoint(to, l.from), mapPoint(to, l.to)))
      );
    }

    if (!isDimension(drawn)) return false;
    const style = tables.dimensionStyles.get(key(drawn.style));

    if (
      !style ||
      !spend(
        (drawn.text?.length ?? 0) +
          (drawn.textBelow?.length ?? 0) +
          (style.prefix?.length ?? 0) +
          (style.suffix?.length ?? 0) +
          1,
      )
    )
      return false;

    const font =
      style.textStyle === undefined ? undefined : tables.textStyles.get(key(style.textStyle));

    const d = dimensionPicture(drawn, style, font);

    return (
      [...d.dimensionLines, ...d.extensionLines, ...d.leader].some(([a, b]) =>
        region.straight(a, b),
      ) ||
      d.dimensionArcs.some((a) =>
        region.bent({
          center: a.center,
          r: a.radius,
          from: a.start,
          sweep: (((a.end - a.start) % 360) + 360) % 360 || 360,
        }),
      ) ||
      d.arrowheads.some((points) => touchesPolygon(points, region))
    );
  };

  let modelTips: TipSpace | undefined;

  const space = (
    entities: readonly Entity[],
    layout?: string,
    paper?: LayoutPaper,
    viewports?: readonly Viewport[],
  ): void => {
    const paperBox: Box | undefined = paper && [0, 0, paper.width, paper.height];
    // The caller's scale is model space's. Layout clearance applies only to linework.
    const clear = layout === undefined ? clearance : undefined;
    const layoutChecks = layout === undefined ? undefined : judged.layoutLinework;

    const checks =
      layoutChecks ?? (layout === undefined || !clearance ? judged.linework : undefined);
    // The entities of the file drawn over come after the space's own.

    const ownCount = filled(entities).length;
    const over = layout === undefined ? overList : [];
    const entityAt = (i: number): Entity => (i < ownCount ? entities[i]! : over[i - ownCount]!);
    let texts: PlacedText[] = [];
    const outlines: Outline[] = [];
    const shafts: Shaft[] = [];
    const pieces: Piece[] = [];
    /** The places of leaders kept so far. */
    let leaders = 0;
    /** The places of entities that kept texts so far. */
    let groups = 0;

    /**
     * Keeps one shaft of the place `owner` of a leader, from its tip, with its pieces. With no
     * `reach`, a thousandth of the shaft's own length. `either` says that its note may be at
     * either end, as a leader of lines has.
     */
    const keepShaft = (
      points: readonly Point[],
      by: Placed,
      owner: number,
      reach: number,
      endPoints: boolean,
      either = false,
    ): void => {
      const tip = points[0];
      const end = points[points.length - 1];

      if (tip === undefined || end === undefined) return;
      const shaft = shafts.length;
      let length = 0;

      for (let i = 1; i < points.length; i++) {
        length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
      }

      // With neither a height nor an arrowhead, a thousandth of the shaft's own length.
      const near = reach > 0 ? reach : length / 1000;

      shafts.push({
        ...by,
        owner,
        reach: Number.isFinite(near) ? near : 0,
        tip,
        end,
        endPoints,
        either,
      });

      for (let i = 1; i < points.length; i++) {
        const piece = { shaft, from: points[i - 1]!, to: points[i]! };
        const box = boxOf([piece.from, piece.to]);

        // A point the picture cannot place, as of a leader the rules refuse, crosses nothing.
        if (box.every((n) => Number.isFinite(n))) pieces.push({ ...piece, box });
      }
    };

    /**
     * Keeps what the rules look at: a text with something to draw, a closed polyline, or a
     * leader's shafts. `owner` is the place of the leader whose note a text is.
     */
    const keep = (
      target: PlacedText[],
      drawn: Exclude<Entity, Insert>,
      index: number,
      matrix?: Matrix,
      from?: Referenced,
      attribute?: string,
      made?: boolean,
      owner?: number,
      behind?: boolean,
    ): void => {
      const { id, layer } = entityAt(index);
      const place = (p: Point): Point => (matrix ? mapPoint(matrix, p) : p);
      const group = groups++;

      // A leader's mask is behind its note; a paragraph holds its own. Under a plot scale a mask
      // hides nothing: the text keeps clear of what is under it all the same.
      const masked =
        clear === undefined &&
        (behind === true || (drawn.kind === "paragraph" && maskOf(drawn.mask) !== undefined));

      const keepText = (value: string, corners: readonly Point[], anchor?: () => Point): void => {
        const placed = matrix ? corners.map(place) : corners;
        const inner = innerBox(placed);

        if (!inner) return;
        target.push({
          entity: index,
          attribute,
          id,
          layer,
          value,
          at: anchor ? anchor() : placed[0]!,
          corners: placed,
          inner: inner.corners,
          height: inner.height,
          box: boxOf(placed),
          owner,
          group,
          masked,
        });
      };

      if (drawn.kind === "leader") {
        // Each line of a leader's note is a text where its picture puts it.
        const tables = tablesOf(from);
        const style = tables.leaderStyles.get(key(drawn.style));

        if (style === undefined) return;
        const named = drawn.textStyle ?? style.textStyle;
        const textStyle = named === undefined ? undefined : tables.textStyles.get(key(named));
        const note = noteOf(drawn, style, textStyle, from);

        // The note and the shafts are read again for each place they are drawn.
        if (!walk(note.cost) || !spend(Math.floor(note.points / 8))) return;
        const placing = leaders++;

        // An insert scales the text height with the rest.
        const scale = matrix
          ? Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]))
          : 1;

        const reach = TOLERANCE * note.height * scale;

        for (const text of note.texts) {
          keep(
            target,
            text,
            index,
            matrix,
            from,
            attribute,
            undefined,
            placing,
            maskOf(drawn.mask) !== undefined,
          );
        }

        if (target !== texts) return;

        // Under a plot scale a leader's line runs on through its landing, as a sheet reads it.
        for (const listed of clear ? note.landed : note.shafts) {
          keepShaft(
            matrix ? listed.map(place) : listed,
            { entity: index, attribute, id, layer },
            placing,
            reach,
            !note.noted,
          );
        }

        return;
      }

      if (drawn.kind === "table") {
        // Each cell's text is a paragraph where the table's picture puts it.
        const picture = tableOf(drawn, from);

        if (picture === undefined || (target !== texts && !walk(picture.texts.length))) return;

        for (const text of picture.texts)
          keep(target, tableParagraph(drawn, text), index, matrix, from, attribute);

        return;
      }

      if (isDimension(drawn)) {
        // A dimension's text is a text where its picture puts it.
        const style = tablesOf(from).dimensionStyles.get(key(drawn.style));

        if (style === undefined) return;

        // Its style's prefix and suffix are read for each dimension that has the style.
        const reads =
          (style.prefix?.length ?? 0) +
          (style.suffix?.length ?? 0) +
          (drawn.text?.length ?? 0) +
          (drawn.textBelow?.length ?? 0);

        if (!walk(Math.floor(reads / 32))) return;
        const tables = tablesOf(from);

        const font =
          style.textStyle === undefined ? undefined : tables.textStyles.get(key(style.textStyle));

        // Each line of its texts is a text where its block's paragraph lays it out.
        for (const text of pictureTexts(dimensionPicture(drawn, style, font), font)) {
          for (const line of measured(text, layoutDimensionText(text)).lines) {
            if (line.value.trim() === "") continue;
            keepText(line.value, line.corners);
          }
        }

        return;
      }

      if (drawn.kind === "paragraph") {
        // Each line of a paragraph that draws a character is a text where its layout puts it.
        // Only the first place of a paragraph, of a value not laid out before, is free. Any other
        // pays first: by its value's length to lay a long value out again, and by its lines to
        // read them again.
        const paragraph = paragraphInStyle(drawn, styleOf(drawn, from));
        // A value the drawing does not hold, as an uneven insert makes of an attribute, is no
        // first place of anything.
        const again = made ? paragraphs.made(paragraph) : paragraphs.again(paragraph);

        if (again > 0 && !spend(again)) return;
        const layout = paragraphs.layout(paragraph);
        const repeated = again > 0 || made === true || expanded.has(drawn) || expanded.has(layout);
        expanded.add(drawn);
        expanded.add(layout);

        if (repeated && !walk(layout.lines.length)) return;

        for (const line of measured(paragraph, layout).lines) {
          keepText(line.value, line.corners);
        }

        return;
      }

      if (drawn.kind === "text") {
        const style = styleOf(drawn, from);
        const { corners } = measure(inStyle(drawn, style));
        keepText(drawn.value, corners, () => place(drawn.at));
      } else if (drawn.kind === "polyline") {
        if (matrix && !spend(Math.floor(drawn.points.length / 8))) return;
        const long = !matrix && drawn.points.length >= LONG;
        let found = long ? outlined.get(drawn.points) : undefined;

        if (!found) {
          const listed = filled(drawn.points);
          found = outlineOf(matrix ? listed.map(place) : listed);

          if (long) outlined.set(drawn.points, found);
        }

        if (!(found.area > 0)) return;
        outlines.push({ entity: index, attribute, id, layer, ...found });
      }
    };

    /**
     * Keeps the lines and open polylines the space holds itself on the layers `keys` names as
     * leaders: each chain of them joined end to end, where exactly two ends meet as written, is
     * one, its note at either end. Each point is paid for before it is read. A polyline of more
     * than `MOST_LEADER_POINTS` points, one with a bulge, and one with a point that is not two
     * finite numbers are no leaders.
     */
    const keepLineLeaders = (keys: ReadonlySet<string>): void => {
      const lines: LinePiece[] = [];

      filled(entities).forEach((e, index) => {
        if (capped || !isObjectOrArray(e) || !isString(e.layer) || !keys.has(key(e.layer))) return;

        if (hidden({ name: e.layer })) return;

        if (layout === undefined && judged.lineLeader?.(index) === false) return;

        if (e.kind === "line") {
          const from: unknown = e.from;
          const to: unknown = e.to;

          if (spend(2) && isFinitePair(from) && isFinitePair(to)) {
            lines.push({ entity: index, points: [from, to] });
          }
        } else if (e.kind === "polyline" && e.closed !== true) {
          const points = leaderPoints(e.points, e.bulges, spend);

          if (points !== undefined) lines.push({ entity: index, points });
        }
      });

      if (capped) return;

      for (const chain of chained(lines)) {
        const { id, layer } = entities[chain.entity]!;
        keepShaft(
          chain.points,
          { entity: chain.entity, attribute: undefined, id, layer },
          leaders++,
          0,
          true,
          true,
        );
      }
    };

    // A text whose value is no string, which `lint` refuses, draws nothing.
    const wanted = (e: Exclude<Entity, Insert>): boolean =>
      e.kind === "text" || e.kind === "paragraph"
        ? isString(e.value) && !blank(e.value)
        : isDimension(e) ||
          e.kind === "leader" ||
          e.kind === "table" ||
          (e.kind === "polyline" && e.closed && Array.isArray(e.points) && e.points.length > 2);

    const where = layout === undefined ? "model space" : `layout ${shown(layout)}`;

    /** Pays for a step of the walk of an insert: its own free steps first, then the pool's. */
    const stepper = (): ((cost: number) => boolean) => {
      let free = FREE;

      return (cost) => {
        if (capped) return false;
        const own = Math.min(free, cost);
        free -= own;
        const pooled = Math.min(pool, cost - own);
        pool -= pooled;

        return own + pooled === cost || walk(cost - own - pooled);
      };
    };

    /** Keeps what an insert draws, as the entity `index()` names, paying for each text first. */
    const keepDrawn =
      (index: () => number, step: (cost: number) => boolean) =>
      (drawn: Exclude<Entity, Insert>, placement: Placement): void => {
        // A text is read for each place it is drawn, blank or not, so it is paid for first.
        if (
          (drawn.kind === "text" || drawn.kind === "paragraph") &&
          isString(drawn.value) &&
          !step(Math.floor(drawn.value.length / 32))
        ) {
          return;
        }

        if (!wanted(drawn) || hidden(placement.layer)) return;
        keep(
          texts,
          drawn,
          index(),
          placement.matrix,
          placement.from,
          placement.attribute,
          placement.made,
        );
      };

    // The file drawn over is walked first, so that a warning of the drawing's own text that comes
    // near the file's is the drawing's.
    if (over.length > 0 && overCut && overKey !== undefined) {
      const name = judged.over!;
      const cut = overCut.drawing.entities;
      let current = ownCount;
      const step = stepper();
      at.insert = false;
      at.index = 0;
      at.space = "the file drawn over";

      eachDrawn(
        { kind: "insert", layer: name, block: name, at: [0, 0] },
        blocks,
        frozen,
        keepDrawn(() => current, step),
        new Map([[overKey, overCut]]),
        step,
        key,
        undefined,
        undefined,
        (i) => {
          at.index = overIndex.get(cut[i]) ?? 0;
          current = ownCount + at.index;
        },
      );
    }

    filled(entities).forEach((entity, index) => {
      // Once the checks have stopped, no entity is read again.
      if (capped) return;
      at.insert = entity.kind === "insert";
      at.index = index;
      at.space = where;

      // Most entities are no insert, and are looked at without the walk an insert needs. A long
      // text that took the place of another of its length is read again, and paid for; `keep`
      // pays for a paragraph's.
      if (entity.kind !== "insert") {
        const value: unknown = entity.kind === "text" ? entity.value : undefined;

        if (isString(value) && value.length >= LONG && readAgain(value)) {
          if (!spend(Math.floor(value.length / 32))) return;
        }

        if (wanted(entity) && !hidden({ name: entity.layer })) keep(texts, entity, index);

        return;
      }

      if (frozen({ name: entity.layer })) return;
      const step = stepper();
      eachDrawn(
        entity,
        blocks,
        frozen,
        keepDrawn(() => index, step),
        xrefs,
        step,
        key,
      );
    });

    if (leaderKeys !== undefined && leaderKeys.size > 0) keepLineLeaders(leaderKeys);

    // Under a plot scale the lines of one place of an entity, a paragraph's, are one box around
    // them all, as a sheet's note is read.
    const lines = texts;

    if (clear) texts = joinedLines(texts);
    // What model space holds under a plot scale, for a caller that collects it.
    const collect = clear && layout === undefined ? judged.collect : undefined;
    const strokes: ObstacleStroke[] = [];

    if (collect) collected = { texts, shafts, pieces, strokes };

    /**
     * Adds a warning. Its message quotes texts, tags and names, `quoted` characters in all, and
     * holds them, so it pays a unit for each before it is put into words. Its bounds hold the
     * text, the other text of an overlap, and the points `reach` names.
     */
    const warn = (
      rule: TextRule,
      text: Placed,
      message: () => string,
      quoted: number,
      other?: Placed,
      reach?: readonly Point[],
      viewport?: number,
    ): void => {
      if (!spend(quoted)) return;
      // What is no text, a leader, has its bounds from `reach` alone.
      const corners = isPlacedText(text) ? text.corners : [];
      let box = isPlacedText(text) ? text.box : boxOf(reach ?? []);

      if (viewport === undefined && other && isPlacedText(other))
        box = boxOf([...corners, ...other.corners]);
      else if (reach) box = boxOf([...corners, ...reach]);

      const call = callOf(entities, text.entity);
      const warning: WarningMade = { rule, severity: "warning", message: message() };

      if (layout !== undefined) warning.layout = layout;

      if (viewport !== undefined) warning.viewport = viewport;
      warning.entity = text.entity;

      if (text.attribute !== undefined) warning.attribute = text.attribute;

      if (text.id !== undefined) warning.id = text.id;
      warning.layer = text.layer;

      warning.bounds = {
        min: [written(box[0]), written(box[1])],
        max: [written(box[2]), written(box[3])],
      };

      if (other !== undefined) warning.other = occurrence(other);

      if (call !== undefined) warning.call = call;
      out.push(warning);
    };

    /**
     * Whether each text and each shaft concerns the caller, asked once each when `concerns` is
     * given, with whether any of the space does: a text that does not looks only for those that do.
     */
    const textConcerned = concerns && texts.map((t) => concerns(layout, occurrence(t)));

    /** Under a plot scale, whether `by` is the text's own: of its entity, or as `own` says. */
    const ownTo = (text: Placed, by: Placed): boolean =>
      by.entity === text.entity ||
      (checks?.own?.(layout, occurrence(text), occurrence(by)) ?? false);

    const shaftConcerned = concerns && shafts.map((s) => concerns(layout, occurrence(s)));
    const anyText = textConcerned?.includes(true) ?? true;
    const anyShaft = shaftConcerned?.includes(true) ?? true;

    if (options.checkLeaderTips && !capped) {
      const arrows: Arrow[] = [];

      for (const [i, shaft] of shafts.entries()) {
        if (!spend(1, where)) return;

        if (shaft.either || shaft.entity >= ownCount || shaftConcerned?.[i] === false) continue;
        const leader = entityAt(shaft.entity);

        if (leader.kind !== "leader" || layerOf({ name: shaft.layer })?.plot === false) continue;
        const style = tablesOf(undefined).leaderStyles.get(key(leader.style));

        if (style?.arrowhead === "none" || (leader.arrowSize ?? style?.arrowSize) === 0) continue;
        const target = isString(leader.target) ? leader.target : undefined;
        const note = judged.noteOf?.(layout, occurrence(shaft))?.entity;
        let warned = false;
        arrows.push({
          shaft,
          target,
          note,
          miss: (place) => {
            if (warned || capped) return;
            warned = true;
            warn(
              "leader-tip-off-target",
              shaft,
              () => {
                const goal = target === undefined ? "visible geometry" : `target ${shown(target)}`;
                const [x, y] = shaft.tip;

                return `The leader tip at [${written(x)}, ${written(y)}] does not reach ${goal} within ${tolerance} in ${place}`;
              },
              (target?.length ?? 0) + place.length,
              undefined,
              [shaft.tip],
            );
          },
        });
      }

      // Index the tips, which are usually far fewer than a plan's strokes. Walk
      // the actual block contents once per view, including the file drawn over.
      const search: TipSpace["search"] = (queries, projection, freezes = () => false) => {
        if (!queries.length || !spend(queries.length, where)) return;

        const near = grid(
          queries.map((q) => grown(boxOf([q.point]), q.radius + TIP_ROUNDING)),
          spend,
        );

        let left = queries.length;

        const freeze = (ref: LayerRef) =>
          frozen(ref) || layerOf(ref)?.plot === false || freezes(ref);

        const boxes = boxesOf();

        const draw = (drawn: Exclude<Entity, Insert>, placement: Placement, index: number) => {
          if (left === 0 || capped || hidden(placement.layer) || freeze(placement.layer)) return;
          const { from, matrix } = placement;
          const cost = boxes.spent;
          const local = boxes.entityBox(drawn, from && { inside: from, inner: from.blocks });

          if (!spend(boxes.capped ? most + 1 : boxes.spent - cost + 1, where) || !local) return;
          const bounds = matrix ? boxOf(boxPoints(local).map((p) => mapPoint(matrix, p))) : local;
          let letters: PlacedText[] | undefined;

          near(bounds, (i) => {
            const q = queries[i]!;
            const { shaft, note, target } = q.arrow;

            if (q.found || capped || (!q.through && (shaft.entity === index || note === index)))
              return;

            if (target !== undefined) {
              const name = judged.tipHandle?.(layout, index) ?? entityAt(index).id;

              if (
                !isString(name) ||
                !spend(name.length + target.length, where) ||
                idKey(name) !== idKey(target)
              )
                return;
            }

            const region = nearTip(q, projection, matrix, spend);

            if (!region) return;
            let hit = meetsGeometry(drawn, region, spend);

            if (
              drawn.kind === "leader" ||
              drawn.kind === "table" ||
              isDimension(drawn) ||
              drawn.kind === "text" ||
              drawn.kind === "paragraph"
            ) {
              if (!letters) {
                letters = [];
                keep(letters, drawn, index, matrix, from, placement.attribute, placement.made);
              }

              const placed = matrix ? nearTip(q, projection, undefined, spend) : region;

              if (placed && spend(letters.length))
                hit = letters.some((t) => touchesPolygon(t.corners, placed));

              if (!hit) hit = hitsAnnotation(drawn, from, region);
            }

            if (hit) {
              q.found = true;
              left--;
            }
          });
        };

        const step = (cost: number) => left > 0 && walk(cost);

        for (let i = 0; i < ownCount && left && spend(1, where); i++)
          eachDrawn(
            entities[i]!,
            allBlocks,
            freeze,
            (e, p) => draw(e, p, i),
            referenced,
            step,
            key,
          );

        if (left && !capped && over.length && overWhole && overKey !== undefined) {
          let index = ownCount;
          const name = judged.over!;
          eachDrawn(
            { kind: "insert", layer: name, block: name, at: [0, 0] },
            allBlocks,
            freeze,
            (e, p) => draw(e, p, index),
            new Map([[overKey, overWhole]]),
            step,
            key,
            undefined,
            undefined,
            (i) => {
              index = ownCount + i;
            },
          );
        }
      };

      if (layout === undefined) {
        modelTips = { arrows, search };

        if (options.scale && arrows.length) {
          const radius = fromPaper(tolerance, "in", options.scale);
          const at = `at 1:${options.scale.ratio} in model space`;
          lineworkChecks.push(() => {
            const queries = arrows.map((arrow) => ({
              arrow,
              point: arrow.shaft.tip,
              radius,
              found: false,
            }));

            search(queries);

            for (const q of queries) if (!q.found) q.arrow.miss(at);
          });
        }
      } else if (paper && (arrows.length || modelTips?.arrows.length)) {
        lineworkChecks.push(() =>
          checkSheetTips(
            { arrows, search },
            modelTips,
            paper,
            layout,
            filled(viewports),
            drawing.units,
            tolerance,
            spend,
          ),
        );
      }
    }

    const nearText = grid(
      texts.map((t) => t.box),
      spend,
    );

    if (options.checkTextSize || judged.editSize) {
      // Use the answers for whole paragraphs for their lines, too. An edit can touch
      // one attribute of an insert without touching the rest of its text.
      const wantedTags = new Map<number, Set<string | undefined>>();

      // Layout notes are measured in printed paper units. Model notes stay in model units.
      const heightOf = (text: PlacedText) => written(text.height * (paper?.scale ?? 1));
      const sizes = judged.editSize && noteHeights();
      const notes = new Map<number, PlacedText>();

      if (textConcerned || judged.editSize) {
        for (const [i, text] of texts.entries()) {
          if (judged.editSize) {
            if (!spend(1, where)) return;
            const { added, note } = judged.editSize(layout, occurrence(text));

            // A paragraph has one vote even when it fills the sheet. A block's
            // attributes, a table and a dimension picture are not stand-alone notes.
            if (note && !notes.has(text.entity)) {
              notes.set(text.entity, text);

              if (!added) sizes!.count(key(text.layer), heightOf(text));
            }

            if (!added) continue;
          }

          if (textConcerned?.[i] === false) continue;
          const tags = wantedTags.get(text.entity) ?? new Set<string | undefined>();
          tags.add(text.attribute);
          wantedTags.set(text.entity, tags);
        }
      }

      if (sizes) {
        for (const text of notes.values()) {
          if (!wantedTags.has(text.entity)) continue;
          const usual = sizes.usual(key(text.layer));

          if (usual === undefined || heightOf(text) >= usual.height) continue;
          const units = paper?.units ?? drawing.units;

          warn(
            "text-smaller-than-notes",
            text,
            () =>
              `${named(text)} is ${heightOf(text)} ${units} tall. Most existing notes ${usual.where} are ${usual.height} ${units} tall`,
            quotes(text),
          );
        }
      }

      const onlyWanted = textConcerned !== undefined || judged.editSize !== undefined;

      const checkHeight = (line: PlacedText) =>
        !onlyWanted || wantedTags.get(line.entity)?.has(line.attribute) === true;

      // For an edit, index just the new text for the viewport checks. Thousands
      // of old notes inside a large viewport need no clipping or insert walks.
      const toMeasure = onlyWanted ? lines.filter(checkHeight) : lines;

      // A text seen in several viewports needs the largest model height of the scales
      // that actually show it. For an insert or a paragraph report its smallest line.
      const small = new Map<
        number,
        {
          text: PlacedText;
          minimum: number;
          units: Units;
          at: string;
        }
      >();

      const consider = (text: PlacedText, minimum: number, units: Units, at: string) => {
        if (text.entity >= ownCount || heightOf(text) >= written(minimum)) return;

        if (!checkHeight(text)) return;
        const held = small.get(text.entity);

        if (!held || text.height / minimum < held.text.height / held.minimum)
          small.set(text.entity, { text, minimum, units, at });
      };

      const scale =
        layout === undefined ? options.scale : paper && { ratio: 1, units: paper.units };

      if (scale !== undefined) {
        const minimum = fromPaper(3 / 32, "in", scale);
        const at = layout === undefined ? `at 1:${scale.ratio}` : "on the layout";

        for (const line of toMeasure) consider(line, minimum, scale.units, at);
      }

      if (layout === undefined && toMeasure.length) {
        const near =
          toMeasure === texts
            ? nearText
            : grid(
                toMeasure.map((t) => t.box),
                spend,
              );

        checkSizesIn = (viewport, paper, name, index) => {
          const layers: unknown = viewport?.frozenLayers;

          if (!spend(1 + name.length + (Array.isArray(layers) ? layers.length : 0))) return;

          if (viewportProblem(viewport, paper.units, drawing.units) !== undefined) return;
          const projection = noteProjection(viewport, paper, drawing.units);

          if (!projection) return;
          const { box, sheet, clip } = projection;
          const here = `in viewport #${index} of layout ${shown(name)} at 1:${projection.ratio}`;

          const minimum =
            fromPaper(3 / 32, "in", { ratio: viewport.ratio, units: drawing.units }) / paper.scale;

          const keys = new Set(filled(viewport.frozenLayers).map(key));

          const freezes = (ref: LayerRef) =>
            keys.has(key(ref.of ? `${ref.of.name}|${ref.name}` : ref.name));

          const visited = new Set<number>();

          const visible = (line: PlacedText) => {
            if (written(line.height) >= written(minimum) || !spend(CROSSING, here)) return;
            const clipped = clippedTo(line.corners.map(sheet), clip);

            if (clipped.length >= 3 && Math.abs(shoelace(clipped)) > 0)
              consider(line, minimum, drawing.units, here);
          };

          near(box, (i) => {
            const text = toMeasure[i]!;

            if (text.entity >= ownCount || !spend(1, here)) return;

            if (keys.size === 0) return visible(text);

            if (freezes({ name: text.layer })) return;
            const entity = entityAt(text.entity);

            if (entity.kind !== "insert") return visible(text);

            if (visited.has(text.entity)) return;
            visited.add(text.entity);

            // The insert can be on while one nested insert or attribute is frozen here.
            eachDrawn(
              entity,
              blocks,
              (ref) => frozen(ref) || freezes(ref),
              (drawn, place) => {
                if (
                  capped ||
                  hidden(place.layer) ||
                  freezes(place.layer) ||
                  drawn.kind === "polyline"
                )
                  return;

                if (
                  (drawn.kind === "text" || drawn.kind === "paragraph") &&
                  isString(drawn.value) &&
                  !walk(Math.ceil(drawn.value.length / 32))
                )
                  return;

                if (!wanted(drawn)) return;
                const found: PlacedText[] = [];
                keep(
                  found,
                  drawn,
                  text.entity,
                  place.matrix,
                  place.from,
                  place.attribute,
                  place.made,
                );

                for (const line of found) visible(line);
              },
              xrefs,
              walk,
              key,
            );
          });
        };
      } else if (layout !== undefined && paper && checkSizesIn && Array.isArray(viewports)) {
        if (spend(viewports.length, where)) {
          const list = filled<Viewport>(viewports);

          for (let i = 0; i < list.length && !capped; i++) checkSizesIn(list[i]!, paper, layout, i);
        }
      }

      const report = () => {
        for (const { text, minimum, units, at } of small.values()) {
          if (capped) break;
          warn(
            "text-too-small",
            text,
            () =>
              `${named(text)} is ${heightOf(text)} ${units} tall. It needs at least ${written(minimum)} ${units} to plot at 3/32 in ${at}`,
            quotes(text) + at.length,
          );
        }
      };

      // Only model space can gain another warning when a later layout shows it.
      if (small.size > 0 || (layout === undefined && checkSizesIn)) reportSizes.push(report);
    }

    const nearOutline = grid(
      outlines.map((o) => o.box),
      spend,
    );

    /**
     * The texts before this one that it overlaps, in order: the earliest alone, or with `concerns`
     * each of those that concern the caller, or every one when this one does.
     */
    const overlapped = (text: PlacedText, index: number, mine: boolean): PlacedText[] => {
      const found: number[] = [];
      (mine ? nearText : nearConcernedText)(
        clear ? grown(text.box, clear.gap) : text.box,
        (other) => {
          if (
            (concerns !== undefined || found.length === 0 || other < found[0]!) &&
            (mine || textConcerned?.[other] === true) &&
            !(clear && ownTo(text, texts[other]!)) &&
            spend(8) &&
            (clear
              ? polygonsApart(text.corners, texts[other]!.corners) < clear.gap
              : overlap(text, texts[other]!))
          ) {
            if (concerns === undefined) found[0] = other;
            else found.push(other);
          }
        },
        index,
      );

      // The grid gives each cell's texts in order, but the cells one after another.
      return found.sort((a, b) => a - b).map((i) => texts[i]!);
    };

    const nearPiece = grid(
      pieces.map((p) => p.box),
      spend,
    );

    /**
     * With `concerns`, grids of only the texts and the pieces of shafts that concern the caller,
     * which one that does not searches: it looks at nothing else, so the firm's own crowded
     * texts and leaders cost nothing near each other.
     */
    const nearConcernedText = concernedGrid(
      texts.map((t) => t.box),
      textConcerned,
      spend,
    );

    const nearConcernedPiece = concernedGrid(
      pieces.map((p) => p.box),
      shaftConcerned && pieces.map((p) => shaftConcerned[p.shaft]!),
      spend,
    );

    /**
     * For each text, the box a leader may point into it by: around every line its entity's place
     * drew, so a tip anywhere in a paragraph, between its lines too, points at all of them.
     */
    const aimed: Aimed[] = [];

    for (let first = 0; first < texts.length;) {
      const group = texts[first]!.group;
      let last = first + 1;

      while (last < texts.length && texts[last]!.group === group) last++;
      const box = around(texts, first, last);

      for (let i = first; i < last; i++) aimed.push(box);
      first = last;
    }

    /**
     * The earliest piece of a leader's shaft that passes through the text, of a leader that does
     * not point into its paragraph, nor end in it with no note of its own, and whose note it is
     * not; of a leader that concerns the caller unless the text does.
     */
    /**
     * Under a plot scale, the note of each shaft of a leader with no note of its own, by the shaft,
     * as a sheet's old leader names it: the text it names, or else, of the texts that concern the
     * caller and that no leader before it has, the one whose box is nearest its end, within that
     * text's height. A multileader's note is its own and no other leader's.
     */
    const endNotes = new Map<number, number>();

    if (clear) {
      let tallest = 0;
      /** The first text of each entity, by its index and attribute, for the note a leader names. */
      const firstOf = new Map<string, number>();
      /** The texts a leader has: a multileader's note, one named, or one taken by its end. */
      const taken = new Set<number>();

      texts.forEach((t, i) => {
        tallest = Math.max(tallest, t.height);
        const k = `${t.entity} ${t.attribute ?? ""}`;

        if (!firstOf.has(k)) firstOf.set(k, i);

        if (t.owner !== undefined) taken.add(i);
      });

      // Leader by leader, in the order the space holds them, as a sheet reads them: a note named
      // is the leader's, and one found by its end is a text no leader before it has.
      shafts.forEach((shaft, s) => {
        if (!shaft.endPoints || capped) return;
        const named = judged.noteOf?.(layout, occurrence(shaft));

        const found =
          named === undefined ? undefined : firstOf.get(`${named.entity} ${named.attribute ?? ""}`);

        if (found !== undefined) {
          endNotes.set(s, found);
          taken.add(found);

          return;
        }

        let best = Infinity;
        let note: number | undefined;

        // A leader of lines has no tip of its own: its note is at the end it is nearest.
        for (const end of shaft.either ? [shaft.end, shaft.tip] : [shaft.end]) {
          const [x, y] = end;

          nearText([x - tallest, y - tallest, x + tallest, y + tallest], (i) => {
            if (taken.has(i) || textConcerned?.[i] === false || !spend(8)) return;
            const t = texts[i]!;

            // A leader of lines names no note: its note is a text the space holds itself, never
            // one an insert draws, such as the name in the symbol its tip is on.
            if (shaft.either && !isNote(entityAt(t.entity))) return;
            const apart = pointApart(end, t.corners);

            if (apart <= t.height && (apart < best || (apart === best && i < note!))) {
              best = apart;
              note = i;
            }
          });
        }

        if (note !== undefined) {
          endNotes.set(s, note);
          taken.add(note);
        }
      });
    }

    /**
     * The pieces, by their index, of the leaders whose shafts pass through or near the text, each
     * with, under a plot scale, the least distance any piece of its leader the grid finds comes to
     * the text: each such piece is paid for as it is held against the text.
     */
    const crossing = (
      text: PlacedText,
      index: number,
      mine: boolean,
    ): { readonly piece: number; readonly apart: number }[] => {
      let by = -1;
      /** With `concerns`, the earliest piece through the text of each place of a leader. */
      const byLeader = new Map<number, number>();
      /** Under a plot scale, how near each place of a leader comes, by its pieces found. */
      const nearest = new Map<number, number>();

      (mine ? nearPiece : nearConcernedPiece)(
        clear ? grown(text.box, clear.gap) : text.box,
        (other) => {
          const piece = pieces[other]!;
          const shaft = shafts[piece.shaft]!;
          // Under a plot scale the rest of a leader found is read too, for how near it comes.
          const found = by >= 0 ? shafts[pieces[by]!.shaft]!.owner : undefined;

          if (by >= 0 && other > by && !(clear && shaft.owner === found)) return;
          const earlier = byLeader.get(shaft.owner);

          if (earlier !== undefined && earlier < other && !clear) return;

          if (shaft.owner === text.owner || !(mine || shaftConcerned?.[piece.shaft] === true))
            return;

          // Under a plot scale a leader keeps clear of every text but its own note.
          if (clear && (ownTo(text, shaft) || endNotes.get(piece.shaft) === index)) return;

          if (!spend(CROSSING)) return;

          const aim = aimed[index]!;
          const into = (p: Point): boolean => holds(aim.box, p) || holds(aim.grown, p);
          const apart = clear ? segmentApart(text.corners, piece.from, piece.to) : 0;

          if (
            clear
              ? apart < clear.gap
              : !into(shaft.tip) &&
                !(shaft.endPoints && into(shaft.end)) &&
                reachesInto(text.inner, piece.from, piece.to)
          ) {
            nearest.set(shaft.owner, Math.min(nearest.get(shaft.owner) ?? Infinity, apart));

            if (concerns === undefined) {
              if (by < 0 || other < by) by = other;
            } else if (earlier === undefined || other < earlier) byLeader.set(shaft.owner, other);
          }
        },
      );

      const of = (piece: number) => ({
        piece,
        apart: nearest.get(shafts[pieces[piece]!.shaft]!.owner) ?? 0,
      });

      if (concerns === undefined) return by < 0 ? [] : [of(by)];

      return [...byLeader.values()].sort((a, b) => a - b).map(of);
    };

    /** The smallest closed polyline the text's point is in, when the text runs past it. */
    const left = (text: PlacedText): Outline | undefined => {
      let around: Outline | undefined;
      nearOutline([text.at[0], text.at[1], text.at[0], text.at[1]], (other) => {
        const outline = outlines[other]!;

        if (around && around.area <= outline.area) return;

        // The grid finds an outline by its box, which settles it for a rectangle.
        if (outline.upright || (spend(outline.points.length) && inside(text.at, outline.points))) {
          around = outline;
        }
      });

      // A search cut short may have missed the smallest, so it judges nothing.
      if (!around || capped) return undefined;

      if (around.upright) return boxWithin(text, around.box) ? undefined : around;

      return spend(8 * around.points.length) && !within(text.inner, around.points)
        ? around
        : undefined;
    };

    /**
     * Warns of each pair of places of leaders whose shafts cross away from their ends, once a pair,
     * on the later. The pieces of each place are together and in the order of the places, so a
     * piece looks only at those before its place's first.
     */
    const leadersCrossing = (): void => {
      for (let first = 0; first < pieces.length && !capped;) {
        const owner = shafts[pieces[first]!.shaft]!.owner;
        let last = first + 1;

        while (last < pieces.length && shafts[pieces[last]!.shaft]!.owner === owner) last++;
        /** Where this place crosses each earlier one, by the earlier's place. */
        const met = new Map<number, { readonly shaft: number; readonly box: Box }>();
        /** Under a plot scale, how far each pair of shafts runs together, by both shafts. */
        const together = new Map<string, number>();

        // A leader that does not concern the caller looks only at those that do.
        const search =
          shaftConcerned?.[pieces[first]!.shaft] === false ? nearConcernedPiece : nearPiece;

        for (let i = first; i < last && !capped; i++) {
          const piece = pieces[i]!;
          const shaft = shafts[piece.shaft]!;

          search(
            // Under a plot scale, grown by the millionth of a unit two shafts on one line may lie
            // apart, as a sheet reads them.
            clear ? grown(piece.box, 1e-6) : piece.box,
            (other) => {
              const earlier = pieces[other]!;
              const by = shafts[earlier.shaft]!;

              if (met.has(by.owner)) return;

              if (
                shaftConcerned !== undefined &&
                !shaftConcerned[piece.shaft] &&
                !shaftConcerned[earlier.shaft]
              ) {
                return;
              }

              if (!spend(CROSSING)) return;
              const reach = clear ? clear.slack : Math.max(shaft.reach, by.reach);
              let crossed: Point | undefined;
              /** Whether the shafts cross by running together, which no end excuses. */
              let along = false;

              if (clear) {
                const found = meetingOrAlong(piece.from, piece.to, earlier.from, earlier.to);

                if (found === undefined) return;

                if ("along" in found) {
                  // Two shafts that lie along one line cross once they run together for more
                  // than the slack in all, however their pieces divide the stretch.
                  const pair = `${piece.shaft} ${earlier.shaft}`;
                  const length = (together.get(pair) ?? 0) + found.along;
                  together.set(pair, length);

                  if (!(length > reach)) return;
                  along = true;
                }

                crossed = found.at;
              } else crossed = meeting(piece.from, piece.to, earlier.from, earlier.to);

              if (!crossed) return;
              const [x, y] = crossed;
              const ends = [shaft.tip, shaft.end, by.tip, by.end];

              if (!along && ends.some((e) => Math.hypot(e[0] - x, e[1] - y) <= reach)) return;
              // Around the crossing by the larger text height, ten times the reach.
              const around = 10 * reach;
              const box: Box = [x - around, y - around, x + around, y + around];
              met.set(by.owner, { shaft: earlier.shaft, box });
            },
            first,
          );
        }

        for (const owner of [...met.keys()].sort((a, b) => a - b)) {
          const { shaft, box } = met.get(owner)!;

          warn(
            "leader-crosses-leader",
            shafts[pieces[first]!.shaft]!,
            () => "A leader crosses another leader. Move or bend one of them so they do not cross",
            0,
            shafts[shaft],
            [
              [box[0], box[1]],
              [box[2], box[3]],
            ],
          );
        }

        first = last;
      }
    };

    /**
     * Warns of each text that concerns the caller and that linework passes into: the space's own
     * lines, polylines, arcs and circles, and those its inserts and xrefs draw, walked through the
     * whole blocks. The earliest is named, and apart from it the earliest that is the text's own.
     * Each point read is paid for before it is read, and an arc is held against a box as an arc.
     * Under a plot scale it warns of linework that comes within the gap instead, the text's own
     * aside, and an insert is its symbol: the box around the linework it draws, turned with it,
     * or that linework when the box has a side longer than 1/2 in on paper.
     */
    const overLinework = (
      mine: readonly boolean[],
      checks: LineworkChecks,
      clear: Clearance | undefined,
      view?: NoteView,
    ): void => {
      // A text with a mask behind it hides what it lies over.
      const judgedTexts = view?.notes ?? texts.filter((t, i) => mine[i] && !t.masked);

      if (judgedTexts.length === 0 && !collect) return;
      at.space = view?.where ?? where;
      /** How near linework may come: under a plot scale the gap, or else not into the text. */
      const reach = clear?.gap ?? 0;

      const near = grid(
        judgedTexts.map((t) => t.box),
        spend,
      );

      const judgedBox = grown(
        boxOf(judgedTexts.flatMap((t) => (view ? [...t.corners, ...t.inner] : t.corners))),
        reach,
      );

      // Collecting, the linework of the region is read as well.
      const all: Box = collect
        ? [
            Math.min(judgedBox[0], collect.region[0]),
            Math.min(judgedBox[1], collect.region[1]),
            Math.max(judgedBox[2], collect.region[2]),
            Math.max(judgedBox[3], collect.region[3]),
          ]
        : judgedBox;

      let smallest = Infinity;

      for (const t of judgedTexts) smallest = Math.min(smallest, t.height);
      /** For each text judged, the first linework of its own under it, and of any other. */
      const own: (Placed | undefined)[] = [];
      const others: (Placed | undefined)[] = [];
      /** Under a plot scale, how near the linework `others` names comes, and whether a symbol. */
      const apartBy: number[] = [];
      const symbolBy: boolean[] = [];

      const isOwn = (text: PlacedText, by: Placed): boolean =>
        checks.own === undefined
          ? by.entity === text.entity
          : checks.own(layout, occurrence(text), occurrence(by));

      /**
       * Holds one piece of linework, by its box and how far it is from a text's box, against each
       * text: 0 when it passes in, and with no plot scale, Infinity when it does not.
       */
      const stroke = (
        box: Box,
        apart: (text: Pick<PlacedText, "corners" | "inner">) => number,
        by: Placed,
        symbol = false,
        points?: ObstacleStroke["points"],
      ): void => {
        // Most linework is nowhere near what an edit adds, and is passed over for nothing.
        if (capped || !meets(box, all)) return;

        if (collect && meets(box, grown(collect.region, reach))) {
          strokes.push({
            entity: by.entity,
            box,
            apart: (corners) => apart({ corners, inner: corners }),
            ...(points !== undefined && { points }),
          });
        }

        near(grown(box, reach), (k) => {
          const text = judgedTexts[k]!;

          if (view && (text.inner.length === 0 || others[k])) return;

          if (own[k] !== undefined && others[k] !== undefined) return;

          // Under a plot scale the text's own linework is no fault, and the earliest entity found
          // stands, with the least distance any piece of it comes to.
          if (clear && ((others[k] !== undefined && others[k] !== by) || ownTo(text, by))) return;

          if (clear && others[k] === by && apartBy[k] === 0) return;

          if (!spend(CROSSING)) return;
          const d = apart(text);

          if (!(clear ? d < clear.gap : d === 0)) return;
          const found = !view && isOwn(text, by) ? own : others;

          if (found[k] === undefined || (found[k] === by && d < apartBy[k]!)) {
            found[k] = by;
            apartBy[k] = d;
            symbolBy[k] = symbol;
          }
        });
      };

      const segment = (a: Point, b: Point, by: Placed): void =>
        stroke(
          boxOf([a, b]),
          (text) =>
            clear
              ? segmentApart(text.corners, a, b)
              : (view ? entersClip(text.inner, a, b) : reachesInto(text.inner, a, b))
                ? 0
                : Infinity,
          by,
          false,
          [a, b],
        );

      /** The chords of an arc a matrix stretches, close enough for the check that reads them. */
      const chords = (arc: Arc, m: Matrix): number => {
        const r = arc.r * Math.hypot(m[0], m[1], m[2], m[3]);
        // No further from the arc than a quarter of what a text may reach past linework, or under
        // a plot scale a sixteenth of the gap.
        const sag = clear ? clear.gap / 16 : (TOLERANCE * smallest) / 4;
        const step = r > sag ? 2 * Math.acos(1 - sag / r) : Math.PI / 2;
        const wanted = Math.ceil((Math.abs(arc.sweep) * Math.PI) / 180 / step);

        return Math.min(MOST_CHORDS, Math.max(1, Number.isFinite(wanted) ? wanted : 1));
      };

      /** An arc where its matrix puts it: as an arc, or as chords when the matrix stretches it. */
      const curve = (arc: Arc, by: Placed, matrix: Matrix | undefined): void => {
        const placed = matrix ? placedArc(matrix, arc) : arc;

        if (placed) {
          const { center, r } = placed;
          const box: Box = [center[0] - r, center[1] - r, center[0] + r, center[1] + r];

          stroke(
            box,
            (text) =>
              clear
                ? arcApart(text.corners, placed)
                : arcInto(text.inner, placed, !!view)
                  ? 0
                  : Infinity,
            by,
          );

          return;
        }

        const m = matrix!;
        const count = chords(arc, m);

        if (!spend(count)) return;
        let last = mapPoint(m, onArc(arc, arc.from));

        for (let i = 1; i <= count && !capped; i++) {
          const point = mapPoint(m, onArc(arc, arc.from + (arc.sweep * i) / count));
          segment(last, point, by);
          last = point;
        }
      };

      /** Holds what one entity draws against the texts. */
      const lines = (drawn: LineDrawn, by: Placed, matrix: Matrix | undefined): void =>
        piecesOf(
          spend,
          () => capped,
          drawn,
          matrix,
          (a, b) => segment(a, b, by),
          (arc) => curve(arc, by, matrix),
        );

      /**
       * What an entity draws as linework: a line, a polyline, an arc or a circle as it is, and under
       * a plot scale a spline or an ellipse as a polyline of chords within a sixty-fourth of the gap
       * of it, its points paid for before they are worked out.
       */
      const linework = (e: Exclude<Entity, Insert>, matrix?: Matrix): LineDrawn | undefined => {
        if (isLinework(e)) return e;

        if (!clear || (e.kind !== "spline" && e.kind !== "ellipse")) return undefined;

        // Flattened where the block draws it, finer by as much as the insert enlarges it, so its
        // chords stray no further from it where it is placed.
        const enlarged = matrix
          ? Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3]))
          : 1;

        const by = enlarged > 0 && Number.isFinite(enlarged) ? enlarged : 1;
        const points = curvePoints(e, clear.gap / 64 / by, clear.gap / 4 / by, spend);

        return points && { kind: "polyline", layer: e.layer, points, closed: false };
      };

      /**
       * Under a plot scale, holds an insert's symbol against the texts: the box around the linework
       * it draws, in the frame of its turn, or that linework when a side of the box is longer than
       * the symbol's limit. Each point is paid for once to box it and once more to hold it.
       */
      const symbol = (entity: Insert, by: Placed, walked: (draw: SymbolDraw) => void): void => {
        const limit = clear!.symbol;
        const turn = ((Number.isFinite(entity.rotation) ? entity.rotation! : 0) * Math.PI) / 180;
        const u: Point = [Math.cos(turn), Math.sin(turn)];
        const v: Point = [-u[1], u[0]];
        const extent: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity];
        const held: [LineDrawn, Matrix | undefined][] = [];

        const add = (p: Point): void => {
          const s = p[0] * u[0] + p[1] * u[1];
          const t = p[0] * v[0] + p[1] * v[1];
          extent[0] = Math.min(extent[0], s);
          extent[1] = Math.max(extent[1], s);
          extent[2] = Math.min(extent[2], t);
          extent[3] = Math.max(extent[3], t);
        };

        walked((drawn, matrix) => {
          held.push([drawn, matrix]);
          piecesOf(
            spend,
            () => capped,
            drawn,
            matrix,
            (a, b) => {
              add(a);
              add(b);
            },
            (arc) => {
              const placed = matrix ? placedArc(matrix, arc) : arc;

              if (placed) {
                for (const p of arcReach(placed, turn)) add(p);

                return;
              }

              const count = chords(arc, matrix!);

              if (!spend(count)) return;

              for (let i = 0; i <= count; i++) {
                add(mapPoint(matrix!, onArc(arc, arc.from + (arc.sweep * i) / count)));
              }
            },
          );
        });

        const [s0, s1, t0, t1] = extent;

        if (capped || !(s1 >= s0 && t1 >= t0)) return;

        if (s1 - s0 > limit || t1 - t0 > limit) {
          for (const [drawn, matrix] of held) if (!capped) lines(drawn, by, matrix);

          return;
        }

        const corner = (s: number, t: number): Point => [s * u[0] + t * v[0], s * u[1] + t * v[1]];

        const box = [corner(s0, t0), corner(s1, t0), corner(s1, t1), corner(s0, t1)];
        stroke(boxOf(box), (text) => polygonsApart(text.corners, box), by, true, box);
      };

      // A viewport sees the same texts as the normal walk, but its own freezes apply at
      // every depth. Keep the lines of just one entity at a time, without its shafts.
      const seen = new Set<number>();

      const inView = (drawn: Exclude<Entity, Insert>, index: number, place?: Placement): void => {
        if (!view || drawn.kind === "polyline" || !wanted(drawn)) return;

        if (
          (drawn.kind === "text" || drawn.kind === "paragraph") &&
          !walk(Math.ceil(drawn.value.length / 32))
        )
          return;
        const found: PlacedText[] = [];
        keep(found, drawn, index, place?.matrix, place?.from, place?.attribute, place?.made);

        for (const other of found) {
          if (capped) break;
          near(other.box, (k) => {
            const note = judgedTexts[k]!;

            if (seen.has(k) || !note.corners.length || !spend(CROSSING)) return;

            if (overlap(note, other, true)) {
              seen.add(k);
              view.text(k, other);
            }
          });
        }
      };

      const frozenHere = view ? (ref: LayerRef) => frozen(ref) || view.freezes(ref) : frozen;

      filled(entities).forEach((entity, index) => {
        if (capped) return;
        at.insert = entity.kind === "insert";
        at.index = index;

        const by: Placed = {
          entity: index,
          attribute: undefined,
          id: entity.id,
          layer: entity.layer,
        };

        if (checks.counts?.(layout, occurrence(by)) === false) return;

        if (entity.kind !== "insert") {
          const layer = { name: entity.layer };

          if (hidden(layer) || view?.freezes(layer)) return;
          const drawn = linework(entity);

          if (drawn) lines(drawn, by, undefined);
          else if (view) inView(entity, index);

          return;
        }

        if (frozenHere({ name: entity.layer })) return;
        // An insert whose box misses every text judged is not walked. Under a plot scale its
        // symbol is turned with it, which may reach past the box of what it draws by as much again.
        const placed = placedBox(entity);

        const reached =
          placed.box && clear
            ? grown(
                placed.box,
                Math.hypot(placed.box[2] - placed.box[0], placed.box[3] - placed.box[1]),
              )
            : placed.box;

        if (placed.sure && (reached === undefined || !meets(reached, all))) return;
        let free = FREE;

        const step = (cost: number): boolean => {
          if (capped) return false;
          const own = Math.min(free, cost);
          free -= own;
          const pooled = Math.min(linePool(), cost - own);
          linePooled += pooled;

          return own + pooled === cost || walk(cost - own - pooled);
        };

        const walked = (draw: SymbolDraw): void => {
          eachDrawn(
            entity,
            allBlocks,
            frozenHere,
            (drawn, placement) => {
              if (capped || hidden(placement.layer) || view?.freezes(placement.layer)) return;
              const curves = linework(drawn, placement.matrix);

              if (curves) draw(curves, placement.matrix);
              else if (view) inView(drawn, index, placement);
            },
            referenced,
            view ? walk : step,
            key,
          );
        };

        if (clear && checks.lines?.(layout, occurrence(by)) !== true) symbol(entity, by, walked);
        else walked((drawn, matrix) => lines(drawn, by, matrix));
      });

      // The linework of the file drawn over, entity by entity, as the space's own: an insert of it
      // as its symbol under a plot scale, the rest as its lines.
      if (clear && over.length > 0 && overWhole && overKey !== undefined) {
        let current = -1;
        let held: [LineDrawn, Matrix | undefined][] = [];

        const flush = (): void => {
          const entity = over[current];

          if (entity === undefined || capped) return;

          const by: Placed = {
            entity: ownCount + current,
            attribute: undefined,
            id: entity.id,
            layer: entity.layer,
          };

          const pieces = held;
          held = [];

          if (checks.counts?.(layout, occurrence(by)) === false) return;

          if (
            entity.kind === "insert" &&
            clear &&
            checks.lines?.(layout, occurrence(by)) !== true
          ) {
            symbol(entity, by, (draw) => {
              for (const [drawn, matrix] of pieces) draw(drawn, matrix);
            });
          } else for (const [drawn, matrix] of pieces) if (!capped) lines(drawn, by, matrix);
        };

        let free = FREE;

        const step = (cost: number): boolean => {
          if (capped) return false;
          const ownSteps = Math.min(free, cost);
          free -= ownSteps;
          const pooled = Math.min(linePool(), cost - ownSteps);
          linePooled += pooled;

          return ownSteps + pooled === cost || walk(cost - ownSteps - pooled);
        };

        at.insert = false;
        at.space = "the file drawn over";
        const name = judged.over!;

        eachDrawn(
          { kind: "insert", layer: name, block: name, at: [0, 0] },
          allBlocks,
          frozen,
          (drawn, placement) => {
            const curves =
              capped || hidden(placement.layer) ? undefined : linework(drawn, placement.matrix);

            if (curves) held.push([curves, placement.matrix]);
          },
          new Map([[overKey, overWhole]]),
          step,
          key,
          undefined,
          undefined,
          (i) => {
            flush();
            current = i;
            at.index = i;
          },
        );
        flush();
      }

      judgedTexts.forEach((text, k) => {
        for (const by of [own[k], others[k]]) {
          if (by === undefined) continue;

          if (view) {
            view.line(k, by);
            continue;
          }

          const apart = apartBy[k] ?? 0;
          const what = symbolBy[k] === true ? "a symbol" : "linework";

          warn(
            "text-over-linework",
            text,
            () =>
              clear && apart > 0
                ? `${named(text)} comes within ${onPaper(apart, clear)} on paper of ${what}, closer than 1/32 in. Move it clear, or move what it is near`
                : `${named(text)} plots over ${what}. Move it clear of the lines, or move what it covers`,
            quotes(text),
            by,
          );
        }
      });
    };

    if (layout === undefined) {
      checkView = (view) => {
        if (spend(ownCount, view.where)) overLinework([], {}, undefined, view);
      };
    } else if (!capped && Array.isArray(viewports) && paper && checkView) {
      const leaders = texts.filter(
        (t, i) =>
          t.owner !== undefined &&
          textConcerned?.[i] !== false &&
          entityAt(t.entity).kind === "leader",
      );

      if (leaders.length > 0) {
        const check = checkView;
        lineworkChecks.push(() => {
          if (!spend(viewports.length, where)) return;
          const list = filled<Viewport>(viewports);

          for (let index = 0; index < list.length && !capped; index++) {
            const viewport = list[index]!;
            const here = `viewport #${index} of ${where}`;
            const layers: unknown = viewport?.frozenLayers;

            if (
              !spend(CROSSING * leaders.length + (Array.isArray(layers) ? layers.length : 0), here)
            )
              break;

            if (viewportProblem(viewport, paper.units, drawing.units) !== undefined) continue;
            const projection = noteProjection(viewport, paper, drawing.units);

            if (!projection) continue;
            const { model, sheet, clip, scale } = projection;
            const placed: PlacedText[] = [];
            const originals: PlacedText[] = [];
            let lastMask: number | undefined;

            for (const note of leaders) {
              // Clip on paper before undoing the twist. A mask covers the whole paragraph,
              // including the margin and the space between its lines, once per leader.
              const corners = clippedTo(note.corners, clip).map(model);
              let stroke = note.inner;

              if (note.masked) {
                const leader = entityAt(note.entity);
                stroke =
                  options.warnOnScreening && lastMask !== note.owner && leader.kind === "leader"
                    ? (notes.get(leader)?.mask ?? [])
                    : [];
                lastMask = note.owner;
              }

              const inner = clippedTo(stroke, clip).map(model);

              if (!corners.length && !inner.length) continue;
              originals.push(note);
              placed.push({
                ...note,
                corners,
                inner,
                height: note.height / scale,
                box: boxOf([...corners, ...inner]),
              });
            }

            if (!placed.length) continue;
            const frozenKeys = new Set(filled(viewport.frozenLayers).map(key));
            check({
              where: here,
              notes: placed,
              freezes: (ref) =>
                frozenKeys.size > 0 &&
                frozenKeys.has(key(ref.of ? `${ref.of.name}|${ref.name}` : ref.name)),
              text: (k, by) => {
                const note = originals[k]!;
                warn(
                  "text-overlaps-text",
                  note,
                  () =>
                    `${named(note)} plots over ${named(by, false)} in viewport ${index}. Move one of them or make it shorter`,
                  quotes(note) + quotes(by),
                  by,
                  clippedTo(by.corners.map(sheet), clip),
                  index,
                );
              },
              line: (k, by) => {
                const note = originals[k]!;
                warn(
                  note.masked ? "text-mask-covers-linework" : "text-over-linework",
                  note,
                  () =>
                    note.masked
                      ? `The mask behind ${named(note, false)} covers linework in viewport ${index}. Check that the linework should be hidden`
                      : `${named(note)} plots over linework in viewport ${index}. Move the note clear of the lines`,
                  quotes(note),
                  by,
                  note.masked ? placed[k]!.inner.map(sheet) : undefined,
                  index,
                );
              },
            });
          }
        });
      }
    }

    texts.forEach((text, index) => {
      at.insert = entityAt(text.entity).kind === "insert";
      at.index = text.entity;
      const mine = textConcerned?.[index] ?? true;
      const overs = capped || !(mine || anyText) ? [] : overlapped(text, index, mine);

      for (const over of overs) {
        warn(
          "text-overlaps-text",
          text,
          () => {
            const apart = clear ? polygonsApart(text.corners, over.corners) : 0;

            return clear && apart > 0
              ? `${named(text)} comes within ${onPaper(apart, clear)} on paper of ${named(over, false)}, closer than 1/32 in. Move one of them or make it shorter`
              : `${named(text)} plots over ${named(over, false)}. Move one of them or make it shorter`;
          },
          quotes(text) + quotes(over),
          over,
        );
      }

      const around = capped || !mine ? undefined : left(text);

      if (around) {
        warn(
          "text-leaves-boundary",
          text,
          () =>
            `${named(text)} starts inside a closed polyline and runs past it. Make it shorter, break it into lines that measureText says fit, or move it`,
          quotes(text),
          around,
        );
      }

      if (mine && paperBox && !boxWithin(text, paperBox)) {
        warn(
          "text-off-paper",
          text,
          () =>
            `${named(text)} runs off the paper of layout ${shown(layout)}, which is ${paperBox[2]} by ${paperBox[3]}`,
          quotes(text) + (layout?.length ?? 0),
        );
      }

      const throughs = capped || !(mine || anyShaft) ? [] : crossing(text, index, mine);

      for (const { piece: at, apart } of throughs) {
        const through = pieces[at]!;

        warn(
          "text-crossed-by-leader",
          text,
          () =>
            clear && apart > 0
              ? `A leader passes within ${onPaper(apart, clear)} on paper of ${named(text, false)}, closer than 1/32 in. Move the text or the leader`
              : `A leader passes through ${named(text, false)}. Move the text or the leader`,
          quotes(text),
          shafts[through.shaft],
          [through.from, through.to],
        );
      }
    });

    if (!capped && anyShaft) leadersCrossing();
    // The linework walks every block, so it waits for the other checks of every space.

    if (checks && (textConcerned?.includes(true) === true || collect)) {
      const lineClear =
        layoutChecks && paper
          ? clearanceOf({ ratio: 1, units: paper.units }, undefined, paper.scale)
          : clear;

      lineworkChecks.push(() => overLinework(textConcerned ?? [], checks, lineClear));
    }

    // A grid may run up to a dimension, but not through its figure. Judge only the strokes
    // model space holds itself, never the lines inside a dimension's own picture. An edit
    // already holds its named texts clear of all linework under the plot scale.
    if (clear && !capped && (!checks || judged.over !== undefined)) {
      const figures = texts.map(
        (text, i) =>
          text.entity < ownCount &&
          textConcerned?.[i] !== false &&
          (isDimension(entityAt(text.entity)) || judged.dimension?.(occurrence(text)) === true),
      );

      if (figures.includes(true)) {
        const counts = (_: string | undefined, by: TextOccurrence) => {
          if (by.entity >= ownCount) return false;
          const kind = entityAt(by.entity).kind;

          return kind === "line" || kind === "polyline";
        };

        lineworkChecks.push(() => overLinework(figures, { counts }, undefined));
      }
    }
  };

  if (Array.isArray(drawing.entities)) space(drawing.entities);

  for (const layout of filled(drawing.layouts)) {
    if (!Array.isArray(layout?.entities)) continue;
    // SAFETY: only the picture of a read sets `READ_PAPER`, as the layout's own paper, which
    // `toSVG` plots it on; no caller can name it.
    const read = layout as ReadPaperLayout;

    const paper =
      read[READ_PAPER] ?? (isString(layout.paper) ? paperInfo(layout.paper) : undefined);

    space(
      layout.entities,
      layout.name,
      paper && layoutPaper(paper, read[READ_PLOT_SCALE]),
      layout.viewports,
    );
  }

  for (const check of lineworkChecks) if (!capped) check();

  for (const report of reportSizes) if (!capped) report();

  if (judged.collect && clearance && collected) {
    judged.collect.take({ ...collected, gap: clearance.gap, slack: clearance.slack, capped });
  }

  if (capped) {
    out.push({
      rule: "text-check-capped",
      severity: "warning",
      message: `The drawing draws more text and closed polylines, or holds more near each other, than inspectText checks: it stopped short at ${stopped}, so a text from there on may overlap another or leave its outline with no warning`,
    });
  }

  return out;
}

/** What the walk of an insert reads, as `looked` leaves it. */
interface Looked {
  readonly blocks: ReadonlyMap<string, Block>;
  readonly xrefs: ReadonlyMap<string, Referenced>;
  /** The steps one walk of every block and every xref's model space takes. */
  readonly steps: number;
}

/**
 * The blocks and the xrefs as the walk of an insert finds them, each holding only what the
 * checks can keep: a text with something to draw, a dimension, a closed polyline, an attribute
 * definition, and an insert of a block or an xref that holds any of these, itself or through what
 * it inserts. What is on a layer of its own that is hidden is left out wherever it is placed, and
 * so is an insert on one that is frozen. A block left with nothing stands as one that draws
 * nothing. The walk then pays only for what the checks look at.
 */
function looked(
  blocks: ReadonlyMap<string, Block>,
  xrefs: ReadonlyMap<string, Referenced>,
  hidden: (layer: LayerRef) => boolean,
  frozen: (layer: LayerRef) => boolean,
  blank: (value: string) => boolean,
): Looked {
  let steps = 0;

  /** Whether the checks may keep an entity that is no insert, as `wanted` judges it. */
  const kept = (e: Exclude<Entity, Insert>): boolean => {
    switch (e.kind) {
      case "text":
      case "paragraph":
        return isString(e.value) && !blank(e.value);
      case "polyline":
        return Boolean(e.closed) && Array.isArray(e.points) && e.points.length > 2;
      case "linear-dimension":
      case "aligned-dimension":
      case "radius-dimension":
      case "diameter-dimension":
      case "jogged-radius-dimension":
      case "angular-dimension":
      case "arc-length-dimension":
      case "ordinate-dimension":
      case "leader":
      case "table":
        return true;
      default:
        return false;
    }
  };

  /** A drawing's blocks, or an xref's model space, with what the checks keep and its inserts. */
  interface Read {
    readonly entities: Entity[];
    /** The key of each insert's block, by its index in `entities`. */
    readonly inserts: Map<number, string>;
    /** Whether it holds something the checks keep, apart from its inserts. */
    draws: boolean;
  }

  const read = (list: readonly Entity[], of: Referenced | undefined): Read => {
    const out: Read = { entities: [], inserts: new Map(), draws: false };

    for (const e of filled(list)) {
      // An item that is no object, as a drawing made by hand may hold, is left for the walk to
      // read as it did.
      if (!isObjectOrArray(e)) {
        out.entities.push(e);
        continue;
      }

      // An entity on a layer of its own hides as that layer does, wherever it is placed.
      const layer: unknown = e.layer;

      const own =
        isString(layer) && layer !== "0" ? (of ? { name: layer, of } : { name: layer }) : undefined;

      if (e.kind === "insert") {
        const name: unknown = e.block;

        if (!isString(name) || (own && frozen(own))) continue;
        out.inserts.set(out.entities.length, layerKey(name));
        out.entities.push(e);
      } else if (kept(e) && !(own && hidden(own))) {
        out.draws = true;
        out.entities.push(e);
      }
    }

    return out;
  };

  /**
   * The blocks of one drawing that draw something the checks keep, given which xrefs do, with
   * each block's entities cut to those.
   */
  const settle = (
    within: ReadonlyMap<string, Block>,
    of: Referenced | undefined,
    xrefDraws: (key: string) => boolean,
  ): Map<string, Block> => {
    const reads = new Map<Block, Read>();
    // A list that many blocks share is read once, and so are the keys it inserts.
    const lists = new Map<unknown, Read>();
    const holders = new Map<Read, Block[]>();
    const insertedBy = new Map<string, Read[]>();
    const toXref = new Set<Read>();
    const defined = new Map<unknown, boolean>();
    const drawing = new Set<Block>();

    for (const block of within.values()) {
      let found = lists.get(block.entities);

      if (!found) {
        lists.set(block.entities, (found = read(block.entities, of)));
        holders.set(found, []);

        for (const key of new Set(found.inserts.values())) {
          if (!within.has(key) && xrefDraws(key)) toXref.add(found);
          const by = insertedBy.get(key);

          if (by) by.push(found);
          else insertedBy.set(key, [found]);
        }
      }

      reads.set(block, found);
      holders.get(found)!.push(block);
      let definitions = defined.get(block.attributes);

      if (definitions === undefined) {
        defined.set(block.attributes, (definitions = filled(block.attributes).length > 0));
      }

      if (found.draws || definitions || toXref.has(found)) drawing.add(block);
    }

    const keys = new Map<Block, string>();

    for (const [key, block] of within) keys.set(block, key);
    // Each list that inserts a block that draws is reached once, with every block that holds it.
    const reached = new Set<Read>();

    for (const block of drawing) {
      for (const found of insertedBy.get(keys.get(block)!) ?? []) {
        if (reached.has(found)) continue;
        reached.add(found);

        for (const by of holders.get(found)!) drawing.add(by);
      }
    }

    const draws = (key: string): boolean => {
      const block = within.get(key);

      return block ? drawing.has(block) : xrefDraws(key);
    };

    const out = new Map<string, Block>();
    const placings = new Map<Read, Entity[]>();
    // What many blocks share is walked free of the limit once.
    const counted = new Set<unknown>();

    const count = (list: readonly unknown[] | undefined, steps: () => number): number => {
      if (counted.has(list)) return 0;
      counted.add(list);

      return steps();
    };

    for (const [key, block] of within) {
      if (!drawing.has(block)) {
        out.set(key, NOTHING);
        continue;
      }

      const found = reads.get(block)!;
      let placed = placings.get(found);

      if (!placed) {
        const { entities, inserts } = found;
        placed = entities.filter((_, i) => !inserts.has(i) || draws(inserts.get(i)!));
        placings.set(found, placed);
      }

      out.set(key, { ...block, entities: placed });
      const listed = placed;
      steps +=
        1 +
        count(listed, () => listed.length + characters(listed)) +
        count(block.attributes, () => filled(block.attributes).length);
    }

    return out;
  };

  // An xref's model space, read once for each drawing given, and walked without xrefs of its own:
  // the checks read the drawings given for the drawing's own xrefs, and none they attach.
  const done = new Map<Drawing, Referenced | undefined>();
  const outXrefs = new Map<string, Referenced>();

  for (const [key, xref] of xrefs) {
    if (!done.has(xref.drawing)) {
      const entities: Entity[] = [];

      const of: Referenced = {
        name: xref.name,
        drawing: { ...xref.drawing, entities },
        blocks: xref.blocks,
        xrefs: new Map(),
      };

      const inner = settle(xref.blocks, of, () => false);
      const space = read(xref.drawing.entities, of);
      space.entities.forEach((e, i) => {
        const placed = space.inserts.get(i);

        if (placed === undefined || (inner.get(placed) ?? NOTHING) !== NOTHING) entities.push(e);
      });
      steps += 1 + entities.length + characters(entities);
      done.set(xref.drawing, entities.length > 0 ? { ...of, blocks: inner } : undefined);
    }

    const found = done.get(xref.drawing);

    if (found) outXrefs.set(key, { ...found, name: xref.name });
  }

  const out = settle(blocks, undefined, (key) => outXrefs.has(key));

  return { blocks: out, xrefs: outXrefs, steps };
}

/** Whether an entity is a text or a paragraph, which a leader of lines may have as its note. */
function isNote(e: Entity): boolean {
  return e.kind === "text" || e.kind === "paragraph";
}

/** The most points a polyline of a leader layer may have and be read as a leader. */
const MOST_LEADER_POINTS = 64;

/**
 * A polyline's points as a leader's, paid for by `spend` before they are read, or undefined for one
 * of more than `MOST_LEADER_POINTS` points, one with a point that is not two finite numbers, and
 * one with a bulge, whose arcs a leader of lines never draws.
 */
function leaderPoints(
  given: Polyline["points"],
  bulgesGiven: Polyline["bulges"],
  spend: (cost: number) => boolean,
): Point[] | undefined {
  const points: unknown = given;
  const bulges: unknown = bulgesGiven;

  if (!Array.isArray(points) || points.length > MOST_LEADER_POINTS || !spend(points.length)) {
    return undefined;
  }

  const out: Point[] = [];

  for (let i = 0; i < points.length; i++) {
    const p: unknown = points[i];
    const bulge: unknown = Array.isArray(bulges) ? bulges[i] : undefined;

    if (!isFinitePair(p)) return undefined;

    if (i < points.length - 1 && isNumber(bulge) && bulge !== 0) return undefined;
    out.push(p);
  }

  return out;
}

/** A line or an open polyline of a leader layer, by its index in its space. */
interface LinePiece {
  readonly entity: number;
  readonly points: readonly Point[];
}

/**
 * The leaders lines make: pieces joined end to end where exactly two ends meet as written, each
 * chain from one of its free ends, under the index of the piece it starts with. A piece or a chain
 * that closes on itself is an arrowhead, and makes none.
 */
function chained(lines: readonly LinePiece[]): LinePiece[] {
  const at = (p: Point): string => `${written(p[0])} ${written(p[1])}`;

  const open = lines.filter(
    (l) => l.points.length >= 2 && at(l.points[0]!) !== at(l.points[l.points.length - 1]!),
  );

  // Each end of a piece is a slot: twice its index, and one more for its last point.
  const slots = new Map<string, number[]>();

  const slotKey = (slot: number): string => {
    const points = open[slot >> 1]!.points;

    return at(slot & 1 ? points[points.length - 1]! : points[0]!);
  };

  for (let slot = 0; slot < 2 * open.length; slot++) {
    const k = slotKey(slot);
    const list = slots.get(k);

    if (list) list.push(slot);
    else slots.set(k, [slot]);
  }

  /** The end of another piece that meets this one, where exactly two ends meet. */
  const partner = (slot: number): number | undefined => {
    const list = slots.get(slotKey(slot))!;

    return list.length === 2 ? list.find((s) => s !== slot) : undefined;
  };

  const used = new Set<number>();
  const out: LinePiece[] = [];

  /** The chain that starts at the end `slot` names, which meets no other. */
  const from = (slot: number): void => {
    const points: Point[] = [];

    for (let at: number | undefined = slot; at !== undefined && !used.has(at >> 1);) {
      const piece = open[at >> 1]!;
      used.add(at >> 1);
      const run = at & 1 ? [...piece.points].reverse() : piece.points;

      // One at a time: a chain may be longer than a call's arguments may be.
      for (let k = points.length === 0 ? 0 : 1; k < run.length; k++) points.push(run[k]!);
      at = partner(at ^ 1);
    }

    out.push({ entity: open[slot >> 1]!.entity, points });
  };

  for (let i = 0; i < open.length; i++) {
    if (used.has(i)) continue;

    if (partner(2 * i) === undefined) from(2 * i);
    else if (partner(2 * i + 1) === undefined) from(2 * i + 1);
  }

  return out;
}

/** The steps the walk counts for the lengths of the texts among some entities. */
function characters(entities: readonly Entity[]): number {
  let steps = 0;

  for (const e of entities) {
    if ((e?.kind === "text" || e?.kind === "paragraph") && isString(e.value)) {
      steps += Math.floor(e.value.length / 32);
    }
  }

  return steps;
}

function occurrence({ entity, attribute, id }: Placed): TextOccurrence {
  const at: TextOccurrence = attribute === undefined ? { entity } : { entity, attribute };

  return id === undefined ? at : { ...at, id };
}

function isPlacedText(placed: Placed): placed is PlacedText {
  return "corners" in placed;
}

/** The characters `named` quotes. */
function quotes(text: PlacedText): number {
  return text.value.length + (text.attribute?.length ?? 0);
}

/** A text by its value, and by its tag when it is an attribute. */
function named(text: PlacedText, first = true): string {
  const what = text.attribute === undefined ? "text" : `attribute ${shown(text.attribute)}`;

  return `${first ? what[0]!.toUpperCase() + what.slice(1) : what} ${shown(text.value)}`;
}

/**
 * A text's box made smaller on every side by what a text may reach past an outline, a tenth of its
 * height or of `of`, with the text's height in the picture, or undefined for a box with no length
 * or no height.
 */
function innerBox(
  corners: readonly Point[],
  of?: number,
): { corners: readonly Point[]; height: number } | undefined {
  const c0 = corners[0]!;
  const c1 = corners[1]!;
  const c2 = corners[2]!;
  const c3 = corners[3]!;
  const alongX = c1[0] - c0[0];
  const alongY = c1[1] - c0[1];
  const upX = c3[0] - c0[0];
  const upY = c3[1] - c0[1];
  const length = Math.hypot(alongX, alongY);
  const side = Math.hypot(upX, upY);

  // A text whose capitals measure no longer than a stroke is tall, such as "." or "!", has a
  // box that is a line. It has no inside to shrink across, only its ends to bring in.
  if (length === 0) {
    if (!(side > 0 && Number.isFinite(side))) return undefined;
    const reach = TOLERANCE * (of ?? side);
    const u = Math.min(reach / side, 1 / 2);
    const bottom: Point = [c0[0] + u * upX, c0[1] + u * upY];
    const top: Point = [c3[0] - u * upX, c3[1] - u * upY];

    return { corners: [bottom, bottom, top, top], height: side };
  }

  // The distance from the baseline to the top of a capital, whatever the text's lean.
  const height = Math.abs(alongX * upY - alongY * upX) / length;

  if (!(height > 0 && Number.isFinite(length + side))) return undefined;
  // By a tenth of the height, or of `of`, the height of a paragraph's first line.
  const reach = TOLERANCE * (of ?? height);
  const a = Math.min(reach, length / 2) / length;
  const u = Math.min(reach / height, 1 / 2);
  // The part of the up side square to the baseline, as long as the height. The baseline is made a
  // unit first, so that no length is squared and a long one stays finite.
  const ex = alongX / length;
  const ey = alongY / length;
  const slide = ex * upX + ey * upY;
  const crossX = upX - slide * ex;
  const crossY = upY - slide * ey;

  const move = (p: Point, i: number, j: number): Point => [
    p[0] + i * a * alongX + j * u * crossX,
    p[1] + i * a * alongY + j * u * crossY,
  ];

  return {
    corners: [move(c0, 1, 1), move(c1, -1, 1), move(c2, -1, -1), move(c3, 1, -1)],
    height,
  };
}

/** Twice the area of a polygon, positive when its points run counterclockwise. */
function shoelace(points: readonly Point[]): number {
  let sum = 0;

  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }

  return sum;
}

/** The same paper clip and view as the plot, in both directions. */
function noteProjection(viewport: Viewport, paper: LayoutPaper, units: Units) {
  const view = validViewportView(viewport, paper.units, units);
  const [x, y] = view.paperCenter;

  const clip: Box = [
    written(Math.max(0, x - view.width / 2)),
    written(Math.max(0, y - view.height / 2)),
    written(Math.min(paper.width, x + view.width / 2)),
    written(Math.min(paper.height, y + view.height / 2)),
  ];

  if (Math.fround(clip[0]) >= Math.fround(clip[2]) || Math.fround(clip[1]) >= Math.fround(clip[3]))
    return undefined;
  const [cos, sin] = turning(view.twist);

  const model = ([a, b]: Point): Point => {
    const u = (a - x) / view.scale;
    const v = (b - y) / view.scale;

    return [view.center[0] + u * cos + v * sin, view.center[1] + v * cos - u * sin];
  };

  const sheet = ([a, b]: Point): Point => {
    const u = (a - view.center[0]) * view.scale;
    const v = (b - view.center[1]) * view.scale;

    return [x + u * cos - v * sin, y + u * sin + v * cos];
  };

  // The viewport maps model coordinates to the layout. Its printed ratio also
  // accounts for the page setup, which can convert between inches and millimetres.
  const ratio = viewport.ratio / paper.scale;

  return { model, sheet, clip, scale: view.scale, box: view.box, ratio };
}

function boxPoints([x, y, u, v]: Box): Point[] {
  return [
    [x, y],
    [u, y],
    [u, v],
    [x, v],
  ];
}

/** A model arrow must land in every view showing it. A paper arrow can land
 * on the paper itself or on the visible part of any one view beneath it. */
function checkSheetTips(
  sheet: TipSpace,
  model: TipSpace | undefined,
  paper: LayoutPaper,
  layout: string,
  viewports: readonly Viewport[],
  units: Units,
  tolerance: number,
  spend: (cost: number) => boolean,
): void {
  // Search the layout in its own units before projecting the radius into each view.
  const radius = fromPaper(tolerance, "in", { units: paper.units, ratio: 1 }) / paper.scale;
  const place = `on layout ${shown(layout)}`;

  const paperTips = sheet.arrows.map((arrow) => ({
    arrow,
    point: arrow.shaft.tip,
    radius,
    found: false,
  }));

  sheet.search(paperTips);

  if (model && viewports.length && spend(model.arrows.length + viewports.length)) {
    const tips = model.arrows;

    const near = grid(
      tips.map((arrow) => boxOf([arrow.shaft.tip])),
      spend,
    );

    for (const [index, viewport] of viewports.entries()) {
      const layers: unknown = viewport?.frozenLayers;

      if (!spend(1 + place.length + paperTips.length + (Array.isArray(layers) ? layers.length : 0)))
        return;

      if (viewportProblem(viewport, paper.units, units) !== undefined) continue;
      const view = noteProjection(viewport, paper, units);

      if (!view) continue;
      const frozen = new Set(filled(viewport.frozenLayers).map(layerKey));

      const freezes = (ref: LayerRef) =>
        frozen.has(layerKey(ref.of ? `${ref.of.name}|${ref.name}` : ref.name));

      const queries: TipQuery[] = [];

      for (const q of paperTips) {
        if (q.found || !meets(grown(boxOf([q.point]), radius), view.clip)) continue;
        queries.push({
          arrow: q.arrow,
          point: view.model(q.point),
          radius: radius / view.scale,
          found: false,
          through: true,
        });
      }

      near(view.box, (i) => {
        const arrow = tips[i]!;
        const point = arrow.shaft.tip;

        if (!freezes({ name: arrow.shaft.layer }) && meets(view.clip, boxOf([view.sheet(point)])))
          queries.push({ arrow, point, radius: radius / view.scale, found: false });
      });

      model.search(queries, view, freezes);
      const where = `in viewport #${index} ${place} at 1:${view.ratio}`;
      const reached = new Set<Arrow>();

      for (const q of queries) {
        if (q.through) {
          if (q.found) reached.add(q.arrow);
        } else if (!q.found) q.arrow.miss(where);
      }

      for (const q of paperTips) if (reached.has(q.arrow)) q.found = true;
    }
  }

  for (const q of paperTips) if (!q.found) q.arrow.miss(place);
}

/** Cut a convex text or mask outline against each side of a viewport on paper. */
function clippedTo(points: readonly Point[], box: Box): readonly Point[] {
  const clipped = cutTo(points, box);

  return clipped.length >= 3 && shoelace(clipped) !== 0 ? clipped : [];
}

/** Keep what falls in the box, including strokes with no area. */
function cutTo(points: readonly Point[], box: Box): readonly Point[] {
  for (const edge of [0, 1, 2, 3] as const) {
    const axis = edge % 2;
    const out: Point[] = [];
    let p = points.at(-1);

    if (!p) return [];

    for (const q of points) {
      const a = p[axis]! - box[edge];
      const b = q[axis]! - box[edge];

      if (a * b < 0) {
        const t = a / (a - b);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }

      if (edge < 2 ? b >= 0 : b <= 0) out.push(q);
      p = q;
    }

    points = out;
  }

  return points;
}

/** A segment enters a clipped, counterclockwise note if some part lies inside every edge. */
function entersClip(points: readonly Point[], a: Point, b: Point): boolean {
  let start = 0;
  let end = 1;

  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    const from = side(p, q, a);
    const to = side(p, q, b);

    if (from <= 0 && to <= 0) return false;

    if (from <= 0) start = Math.max(start, from / (from - to));

    if (to <= 0) end = Math.min(end, from / (from - to));
  }

  return start < end;
}

/** Whether two texts' boxes overlap by more than the tolerance, along every side of both. */
function overlap(a: PlacedText, b: PlacedText, clipped = false): boolean {
  const tolerance = TOLERANCE * Math.min(a.height, b.height);

  // A clipped note can have more than four sides. Otherwise two sides of each suffice.
  const first = clipped ? a.corners.length : 2;

  for (let side = 0; side < first + (clipped ? b.corners.length : 2); side++) {
    const corners = side < first ? a.corners : b.corners;
    const i = side < first ? side : side - first;
    const p = corners[i]!;
    const q = corners[(i + 1) % corners.length]!;
    const nx = q[1] - p[1];
    const ny = p[0] - q[0];
    const size = Math.hypot(nx, ny);
    let a0 = Infinity;
    let a1 = -Infinity;
    let b0 = Infinity;
    let b1 = -Infinity;

    for (const point of a.corners) {
      const along = (point[0] * nx + point[1] * ny) / size;

      if (along < a0) a0 = along;

      if (along > a1) a1 = along;
    }

    for (const point of b.corners) {
      const other = (point[0] * nx + point[1] * ny) / size;

      if (other < b0) b0 = other;

      if (other > b1) b1 = other;
    }

    if (!(Math.min(a1, b1) - Math.max(a0, b0) > tolerance)) return false;
  }

  return true;
}

/** Whether a text's plotted box comes no further than a tenth of its height past an upright box. */
function boxWithin(text: PlacedText, box: Box): boolean {
  const reach = TOLERANCE * text.height;

  return (
    meets(text.box, box) &&
    text.box[0] >= box[0] - reach &&
    text.box[1] >= box[1] - reach &&
    text.box[2] <= box[2] + reach &&
    text.box[3] <= box[3] + reach
  );
}

/**
 * A point in the frame of a text's box, a parallelogram from its first corner: how far along the
 * baseline and how far up the side, each 0 to 1 inside it. Undefined for a box with no area.
 */
function framed(box: readonly Point[]): ((p: Point) => Point) | undefined {
  const o = box[0]!;
  const ux = box[1]![0] - o[0];
  const uy = box[1]![1] - o[1];
  const vx = box[3]![0] - o[0];
  const vy = box[3]![1] - o[1];
  const det = ux * vy - uy * vx;

  if (!(det !== 0 && Number.isFinite(det))) return undefined;

  return (p) => {
    const dx = p[0] - o[0];
    const dy = p[1] - o[1];

    return [(dx * vy - dy * vx) / det, (ux * dy - uy * dx) / det];
  };
}

/** Where a leader's tip points into the lines of one place of an entity: in either box. */
interface Aimed {
  /** Around every line, in the frame of the first. */
  readonly box: readonly Point[];
  /**
   * The same, larger on every side by a tenth of the height, measured as `innerBox` measures it,
   * so a lean moves no edge sideways. Its slanted sides lean less, so `box` holds what it leaves.
   */
  readonly grown: readonly Point[];
}

/**
 * The box around the texts from `first` up to `last`, the lines of one place of an entity, in the
 * frame of the first's: from the least to the most of their corners along its baseline and up its
 * side, and that box grown by what a text may reach past an outline, a tenth of its height.
 */
function around(texts: readonly PlacedText[], first: number, last: number): Aimed {
  const lead = texts[first]!;
  const frame = framed(lead.corners);

  if (!frame) return { box: lead.corners, grown: lead.corners };
  let minS = Infinity;
  let minT = Infinity;
  let maxS = -Infinity;
  let maxT = -Infinity;

  for (let i = first; i < last; i++) {
    for (const corner of texts[i]!.corners) {
      const [s, t] = frame(corner);
      minS = Math.min(minS, s);
      minT = Math.min(minT, t);
      maxS = Math.max(maxS, s);
      maxT = Math.max(maxT, t);
    }
  }

  const o = lead.corners[0]!;
  const ux = lead.corners[1]![0] - o[0];
  const uy = lead.corners[1]![1] - o[1];
  const vx = lead.corners[3]![0] - o[0];
  const vy = lead.corners[3]![1] - o[1];
  const at = (s: number, t: number): Point => [o[0] + s * ux + t * vx, o[1] + s * uy + t * vy];
  const reach = TOLERANCE * lead.height;
  // Along the baseline at the start and end, and square to it at the top and bottom, as
  // `innerBox` measures, so a lean moves no edge sideways.
  const e: Point = [ux / Math.hypot(ux, uy), uy / Math.hypot(ux, uy)];
  const slide = e[0] * vx + e[1] * vy;
  const crossX = vx - slide * e[0];
  const crossY = vy - slide * e[1];
  const cross = Math.hypot(crossX, crossY);
  const a: Point = [reach * e[0], reach * e[1]];
  const c: Point = [(reach * crossX) / cross, (reach * crossY) / cross];

  const move = (p: Point, i: number, j: number): Point => [
    p[0] + i * a[0] + j * c[0],
    p[1] + i * a[1] + j * c[1],
  ];

  const box = [at(minS, minT), at(maxS, minT), at(maxS, maxT), at(minS, maxT)];

  return {
    box,
    grown: [move(box[0]!, -1, -1), move(box[1]!, 1, -1), move(box[2]!, 1, 1), move(box[3]!, -1, 1)],
  };
}

/** The box of an insert where it is placed, and whether the boxer's work left it whole. */
interface PlacedBox {
  /** Undefined for one that draws nothing. */
  readonly box: Box | undefined;
  readonly sure: boolean;
}

/** Whether two boxes meet. */
export function meets(a: Box, b: Box): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

/** Where two segments meet, or undefined when they do not, or lie along one line. */
function meeting(a: Point, b: Point, c: Point, d: Point): Point | undefined {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const across = rx * sy - ry * sx;

  if (!(across !== 0 && Number.isFinite(across))) return undefined;
  const qx = c[0] - a[0];
  const qy = c[1] - a[1];
  const t = (qx * sy - qy * sx) / across;
  const u = (qx * ry - qy * rx) / across;

  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + t * rx, a[1] + t * ry] : undefined;
}

/**
 * Where two segments meet, as a sheet's leaders are held against each other under a plot scale:
 * the point where two that are not parallel cross, or where two parallel ones whose second starts
 * within a millionth of a unit of the first's line start to share a stretch, with its length.
 * Undefined when they do not meet.
 */
export function meetingOrAlong(
  a: Point,
  b: Point,
  c: Point,
  d: Point,
): { readonly at: Point; readonly along?: number } | undefined {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const across = rx * sy - ry * sx;
  const qx = c[0] - a[0];
  const qy = c[1] - a[1];
  const length = Math.hypot(rx, ry);

  if (Math.abs(across) > 1e-12 * Math.max(1, length * Math.hypot(sx, sy))) {
    const t = (qx * sy - qy * sx) / across;
    const u = (qx * ry - qy * rx) / across;
    const slack = 1e-9;

    return t >= -slack && t <= 1 + slack && u >= -slack && u <= 1 + slack
      ? { at: [a[0] + t * rx, a[1] + t * ry] }
      : undefined;
  }

  // Parallel: they share a stretch only when they lie on one line.
  if (!(length > 0) || Math.abs(rx * qy - ry * qx) / length > 1e-6) return undefined;
  const ux = rx / length;
  const uy = ry / length;
  const from = qx * ux + qy * uy;
  const to = (d[0] - a[0]) * ux + (d[1] - a[1]) * uy;
  const lo = Math.max(0, Math.min(from, to));
  const hi = Math.min(length, Math.max(from, to));

  return hi >= lo ? { at: [a[0] + ux * lo, a[1] + uy * lo], along: hi - lo } : undefined;
}

/** A box larger by `by` on every side. */
export function grown(box: Box, by: number): Box {
  return by > 0 ? [box[0] - by, box[1] - by, box[2] + by, box[3] + by] : box;
}

/** The distance from a point to the segment from `a` to `b`. */
function pointToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const square = dx * dx + dy * dy;

  const t =
    square > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / square)) : 0;

  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}

/** The distance between two segments: 0 where they meet. */
function segmentToSegment(a: Point, b: Point, c: Point, d: Point): number {
  const abc = side(a, b, c);
  const abd = side(a, b, d);
  const cda = side(c, d, a);
  const cdb = side(c, d, b);

  if (
    ((abc <= 0 && abd >= 0) || (abc >= 0 && abd <= 0)) &&
    ((cda <= 0 && cdb >= 0) || (cda >= 0 && cdb <= 0))
  ) {
    // Both pairs of ends on either side, or on the line: they meet, unless the four lie on one
    // line apart, which the distances below settle.
    if (abc !== 0 || abd !== 0 || cda !== 0 || cdb !== 0) return 0;
  }

  return Math.min(
    pointToSegment(a, c, d),
    pointToSegment(b, c, d),
    pointToSegment(c, a, b),
    pointToSegment(d, a, b),
  );
}

/** The distance from a point to a text's or a symbol's box, a parallelogram: 0 inside it. */
export function pointApart(p: Point, box: readonly Point[]): number {
  if (holds(box, p)) return 0;
  let least = Infinity;

  for (let i = 0; i < box.length; i++) {
    least = Math.min(least, pointToSegment(p, box[i]!, box[(i + 1) % box.length]!));
  }

  return least;
}

/** The distance from the segment from `a` to `b` to a box, a parallelogram: 0 where it meets it. */
export function segmentApart(box: readonly Point[], a: Point, b: Point): number {
  if (holds(box, a)) return 0;
  let least = Infinity;

  for (let i = 0; i < box.length && least > 0; i++) {
    least = Math.min(least, segmentToSegment(a, b, box[i]!, box[(i + 1) % box.length]!));
  }

  return least;
}

/** The distance between two boxes, parallelograms: 0 where they overlap or touch. */
export function polygonsApart(one: readonly Point[], other: readonly Point[]): number {
  if (holds(other, one[0]!) || holds(one, other[0]!)) return 0;
  let least = Infinity;

  for (let i = 0; i < one.length && least > 0; i++) {
    least = Math.min(least, segmentApart(other, one[i]!, one[(i + 1) % one.length]!));
  }

  return least;
}

/** The distance from a point to an arc. */
function pointToArc(p: Point, arc: Arc): number {
  const dx = p[0] - arc.center[0];
  const dy = p[1] - arc.center[1];
  const far = Math.hypot(dx, dy);

  if (far > 0 && alongArc(arc, (Math.atan2(dy, dx) * 180) / Math.PI)) return Math.abs(far - arc.r);
  const start = onArc(arc, arc.from);
  const end = onArc(arc, arc.from + arc.sweep);

  return Math.min(
    Math.hypot(p[0] - start[0], p[1] - start[1]),
    Math.hypot(p[0] - end[0], p[1] - end[1]),
  );
}

/**
 * The distance from the segment from `a` to `b` to an arc: 0 where they meet, or else the least
 * of each one's ends to the other and of the point of the arc square to the segment's line.
 */
function segmentToArc(a: Point, b: Point, arc: Arc): number {
  const [cx, cy] = arc.center;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const fx = a[0] - cx;
  const fy = a[1] - cy;
  const square = dx * dx + dy * dy;

  if (square > 0) {
    // Where the segment meets the circle: |a + t (b - a) - center| = r, for t from 0 to 1.
    const half = fx * dx + fy * dy;
    const c = fx * fx + fy * fy - arc.r * arc.r;
    const d = half * half - square * c;

    if (d >= 0) {
      for (const t of [(-half - Math.sqrt(d)) / square, (-half + Math.sqrt(d)) / square]) {
        if (t < 0 || t > 1) continue;

        if (alongArc(arc, (Math.atan2(fy + t * dy, fx + t * dx) * 180) / Math.PI)) return 0;
      }
    }
  }

  const start = onArc(arc, arc.from);
  const end = onArc(arc, arc.from + arc.sweep);

  let least = Math.min(
    pointToArc(a, arc),
    pointToArc(b, arc),
    pointToSegment(start, a, b),
    pointToSegment(end, a, b),
  );

  // The foot of the center on the segment, and the arc's point toward it.
  const t = square > 0 ? -(fx * dx + fy * dy) / square : -1;

  if (t > 0 && t < 1) {
    const px = fx + t * dx;
    const py = fy + t * dy;
    const far = Math.hypot(px, py);

    if (far > 0 && alongArc(arc, (Math.atan2(py, px) * 180) / Math.PI)) {
      least = Math.min(least, Math.abs(far - arc.r));
    }
  }

  return least;
}

/** The distance from an arc to a box, a parallelogram: 0 where it meets it or lies inside. */
function arcApart(box: readonly Point[], arc: Arc): number {
  if (holds(box, onArc(arc, arc.from))) return 0;
  let least = Infinity;

  for (let i = 0; i < box.length && least > 0; i++) {
    least = Math.min(least, segmentToArc(box[i]!, box[(i + 1) % box.length]!, arc));
  }

  return least;
}

/**
 * The points of an arc that reach furthest along each side of a frame turned by `turn` radians:
 * its ends, and each point square to a side that it holds.
 */
function arcReach(arc: Arc, turn: number): Point[] {
  const out = [onArc(arc, arc.from), onArc(arc, arc.from + arc.sweep)];

  for (let quarter = 0; quarter < 4; quarter++) {
    const angle = (turn * 180) / Math.PI + quarter * 90;

    if (alongArc(arc, angle)) out.push(onArc(arc, angle));
  }

  return out;
}

/**
 * The points of a spline or an ellipse, close enough for a clearance: an ellipse in chords no
 * further from it than `sag`, a spline in pieces of chords about `chord` long. Each point is paid
 * for before it is worked out; undefined past the limit, or for a curve its numbers cannot make.
 */
function curvePoints(
  e: Extract<Entity, { kind: "spline" | "ellipse" }>,
  sag: number,
  chord: number,
  spend: (cost: number) => boolean,
): Point[] | undefined {
  try {
    if (e.kind === "ellipse") {
      const major = Math.hypot(e.majorAxis[0], e.majorAxis[1]);
      const from = e.startParameter ?? 0;
      const sweep = ((((e.endParameter ?? 360) - from) % 360) + 360) % 360 || 360;
      // An ellipse is its major circle squashed, so a chord strays no further than that circle's.
      const step = major > sag ? 2 * Math.acos(1 - sag / major) : Math.PI / 2;
      const wanted = Math.ceil((sweep * Math.PI) / 180 / step);
      const count = Math.min(MOST_CHORDS, Math.max(1, Number.isFinite(wanted) ? wanted : 1));

      if (!spend(count + 1)) return undefined;

      return Array.from({ length: count + 1 }, (_, i) =>
        ellipsePoint(
          e.center,
          e.majorAxis,
          e.ratio,
          ((from + (sweep * i) / count) * Math.PI) / 180,
        ),
      );
    }

    const given: unknown = "fitPoints" in e ? e.fitPoints : e.controlPoints;

    if (!Array.isArray(given) || !spend(given.length)) return undefined;

    // A spline through fit points is the cubic fitted through them by chord, as the writers write it.
    const fitted =
      "fitPoints" in e
        ? fitSpline(e.fitPoints, "chord", e.startTangent, e.endTangent, e.closed === true)
        : undefined;

    const degree = fitted ? 3 : "degree" in e ? e.degree : 3;
    const knots = fitted ? fitted.knots : "knots" in e ? e.knots : [];
    const points = fitted ? fitted.controlPoints : "controlPoints" in e ? e.controlPoints : [];
    const weights = fitted || !("weights" in e) ? undefined : e.weights;

    let length = 0;

    for (let i = 1; i < points.length; i++)
      length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
    const pieces = Math.max(1, points.length - degree);
    const wanted = Math.ceil(length / pieces / chord);
    const steps = Math.min(256, Math.max(4, Number.isFinite(wanted) ? wanted : 4));

    if (!spend(pieces * steps + 1)) return undefined;

    return splinePolyline(degree, knots, points, weights, steps);
  } catch {
    // A spline the rules refuse draws nothing here.
    return undefined;
  }
}

/**
 * Prefer a layer's notes when it has at least two. A new layer can use
 * the other notes in the same space. A lone title or a tie sets no size.
 */
function noteHeights() {
  const tally = () => ({ total: 0, counts: new Map<number, number>(), most: 0, height: 0 });
  const space = tally();
  const layers = new Map<string, ReturnType<typeof tally>>();

  return {
    count(layer: string, height: number) {
      const own = layers.get(layer) ?? tally();
      layers.set(layer, own);

      for (const record of [own, space]) {
        record.total++;
        const count = (record.counts.get(height) ?? 0) + 1;
        record.counts.set(height, count);

        if (count > record.most) {
          record.most = count;
          record.height = height;
        }
      }
    },
    usual(layer: string) {
      const own = layers.get(layer);
      const here = own !== undefined && own.total >= 2;
      const { total, most, height } = here ? own : space;

      if (total < 2 || most * 2 <= total) return undefined;

      return { height, where: here ? "on this layer" : "in this space" };
    },
  };
}

/** What draws a piece of a symbol, where the insert's matrix puts it. */
type SymbolDraw = (drawn: LineDrawn, matrix: Matrix | undefined) => void;

/**
 * The texts with each run of lines of one place of an entity, a paragraph's, joined into one: its
 * box around them all, in the frame of the first, and the first's height and the rest of it.
 */
function joinedLines(texts: readonly PlacedText[]): PlacedText[] {
  const out: PlacedText[] = [];

  for (let first = 0; first < texts.length;) {
    const lead = texts[first]!;
    let last = first + 1;

    while (last < texts.length && texts[last]!.group === lead.group) last++;
    const corners = last > first + 1 ? around(texts, first, last).box : undefined;
    const inner = corners && innerBox(corners, lead.height);

    if (corners && inner) {
      out.push({
        ...lead,
        value: texts
          .slice(first, last)
          .map((t) => t.value)
          .join(" "),
        corners,
        inner: inner.corners,
        box: boxOf(corners),
      });
    } else out.push(...texts.slice(first, last));

    first = last;
  }

  return out;
}

/** What `text-over-linework` holds a text against. */
type LineDrawn = Extract<Exclude<Entity, Insert>, { kind: "line" | "polyline" | "arc" | "circle" }>;

function isLinework(e: Exclude<Entity, Insert>): e is LineDrawn {
  return e.kind === "line" || e.kind === "polyline" || e.kind === "arc" || e.kind === "circle";
}

/**
 * Each piece of what one entity draws, where its matrix puts it, paying a unit for each point
 * it reads: a straight piece to `straight` and an arc to `bent`.
 */
function piecesOf(
  spend: (cost: number) => boolean,
  stopped: () => boolean,
  drawn: LineDrawn,
  matrix: Matrix | undefined,
  straight: (a: Point, b: Point) => void,
  bent: (arc: Arc) => void,
): void {
  const place = (p: Point): Point => (matrix ? mapPoint(matrix, p) : p);

  if (drawn.kind === "line") {
    if (spend(2)) straight(place(drawn.from), place(drawn.to));

    return;
  }

  if (drawn.kind === "circle" || drawn.kind === "arc") {
    if (!spend(1)) return;
    const { center, radius } = drawn;

    const sweep =
      drawn.kind === "circle"
        ? 360
        : (((drawn.endAngle - drawn.startAngle) % 360) + 360) % 360 || 360;

    const from = drawn.kind === "circle" ? 0 : drawn.startAngle;
    bent({ center, r: radius, from, sweep });

    return;
  }

  const listed: unknown = drawn.points;

  if (!Array.isArray(listed) || !spend(listed.length)) return;
  const points = filled(drawn.points);
  // Each side's bulge is read by its index alone: a list of bulges longer than the points,
  // which polylines may share, is never walked past them.
  const bulges: unknown = drawn.bulges;

  const bulgeAt = (i: number): number => {
    const b: unknown = Array.isArray(bulges) ? bulges[i] : undefined;

    return isNumber(b) ? b : 0;
  };

  const sides = drawn.closed && points.length > 2 ? points.length : points.length - 1;

  for (let i = 0; i < sides && !stopped(); i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const arc = bulgeArc(a, b, bulgeAt(i));

    if (arc) bent(arc);
    else straight(place(a), place(b));
  }
}

/** Internal. The corners of a viewport in model space, including its twist. */
export function modelCorners(view: ViewportView): Point[] {
  const [cos, sin] = turning(view.twist);
  const x = view.width / view.scale / 2;
  const y = view.viewHeight / 2;

  const corner = (u: number, v: number): Point => [
    view.center[0] + u * cos + v * sin,
    view.center[1] - u * sin + v * cos,
  ];

  return [corner(-x, -y), corner(x, -y), corner(x, y), corner(-x, y)];
}

/**
 * Internal. Does the view cut the actual geometry? A diagonal can miss the
 * entire view even when the box around the line contains it.
 */
export function lineworkInView(
  entity: Exclude<Entity, Insert>,
  corners: readonly Point[],
  spend: (cost: number) => boolean,
): boolean {
  return meetsGeometry(
    entity,
    {
      at: corners[0]!,
      point: (p) => holds(corners, p),
      straight: (a, b) => segmentApart(corners, a, b) === 0,
      bent: (arc) => arcInto(corners, arc, true),
      span: Math.min(
        Math.hypot(corners[1]![0] - corners[0]![0], corners[1]![1] - corners[0]![1]),
        Math.hypot(corners[2]![0] - corners[1]![0], corners[2]![1] - corners[1]![1]),
      ),
    },
    spend,
  );
}

/** The part of a tip's disk visible here. Measure in the drawing's coordinates
 * even where a block is stretched, and clip strokes at the viewport on paper. */
function nearTip(
  q: TipQuery,
  view: Projection | undefined,
  matrix: Matrix | undefined,
  spend: (cost: number) => boolean,
): Region | undefined {
  const { point: tip } = q;
  const radius = q.radius + TIP_ROUNDING;
  const place = (p: Point): Point => (matrix ? mapPoint(matrix, p) : p);
  let at = tip;
  let span = radius * 2;
  let clip: readonly Point[] | undefined;

  if (view) {
    const [x, y] = view.sheet(tip);
    const [a, b, c, d] = view.clip;
    const r = radius * view.scale;

    if (x - r < a || y - r < b || x + r > c || y + r > d) {
      at = view.model([Math.max(a, Math.min(c, x)), Math.max(b, Math.min(d, y))]);

      if (Math.hypot(at[0] - tip[0], at[1] - tip[1]) > radius) return undefined;
      clip = boxPoints(view.clip).map(view.model);
    }
  }

  if (matrix) {
    const [a, b, c, d, e, f] = matrix;
    const det = a * d - b * c;

    if (!det) return undefined;
    const x = at[0] - e;
    const y = at[1] - f;
    at = [(x * d - y * c) / det, (y * a - x * b) / det];
    span /= Math.hypot(a, b, c, d);
  }

  const near = ([x, y]: Point) => Math.hypot(x - tip[0], y - tip[1]) <= radius;
  const seen = (p: Point) => near(p) && (!clip || holds(clip, p));

  const straight = (a: Point, b: Point) => {
    const start = place(a);
    const end = place(b);

    if (!clip || !view) return pointToSegment(tip, start, end) <= radius;
    const points = cutTo([view.sheet(start), view.sheet(end)], view.clip);

    if (!points.length) return false;
    const p = view.sheet(tip);

    return points.some(
      (u, i) => pointToSegment(p, u, points[(i + 1) % points.length]!) <= radius * view.scale,
    );
  };

  const bent = (arc: Arc): boolean => {
    const placed = matrix ? placedArc(matrix, arc) : arc;

    if (!placed) {
      // Only a nonuniform insert turns an arc into an ellipse.
      const step = 2 * Math.acos(Math.max(-1, 1 - span / (2048 * arc.r)));

      const n = Math.max(
        2,
        Math.min(MOST_CHORDS, Math.ceil((Math.abs(arc.sweep) * Math.PI) / 180 / step)),
      );

      if (!spend(n + 1)) return false;
      let last = onArc(arc, arc.from);

      for (let i = 1; i <= n; i++) {
        const point = onArc(arc, arc.from + (arc.sweep * i) / n);

        if (straight(last, point)) return true;
        last = point;
      }

      return false;
    }

    if (pointToArc(tip, placed) > radius) return false;

    if (!clip) return true;
    // The nearest visible point is radial, an end, or a cut by the frame.

    const angle =
      (Math.atan2(tip[1] - placed.center[1], tip[0] - placed.center[0]) * 180) / Math.PI;

    return (
      (alongArc(placed, angle) && seen(onArc(placed, angle))) ||
      seen(onArc(placed, placed.from)) ||
      seen(onArc(placed, placed.from + placed.sweep)) ||
      arcInto(clip, placed, true, near)
    );
  };

  return { at, span, point: (p) => seen(place(p)), straight, bent };
}

function touchesPolygon(points: readonly Point[], region: Region): boolean {
  return (
    inside(region.at, points) ||
    points.some((a, i) => region.straight(a, points[(i + 1) % points.length]!))
  );
}

/** A window or the area within reach of one arrow. `at` lies inside it. */
interface Region {
  readonly at: Point;
  readonly span: number;
  readonly point: (p: Point) => boolean;
  readonly straight: (a: Point, b: Point) => boolean;
  readonly bent: (arc: Arc) => boolean;
}

function meetsGeometry(
  entity: Exclude<Entity, Insert>,
  region: Region,
  spend: (cost: number) => boolean,
): boolean {
  const outline = (drawn: LineDrawn): boolean => {
    let meets = false;

    piecesOf(
      spend,
      () => meets,
      drawn,
      undefined,
      (a, b) => {
        meets = region.straight(a, b);
      },
      (arc) => {
        meets = region.bent(arc);
      },
    );

    return meets;
  };

  const crosses = (points: readonly Point[]): boolean =>
    points.some((a, i) => region.straight(a, points[(i + 1) % points.length]!));

  // A filled loop can cover the whole view without crossing any edge. Starting
  // with its chords, toggle the area between each chord and the arc it replaces.
  const enclosesView = (loop: Polyline) => {
    const p = region.at;
    let held = inside(p, loop.points);

    if (!loop.bulges) return held;

    for (const s of polylineSides(loop)) {
      const arc = bulgeArc(s.from, s.to, s.bulge);

      if (!arc || side(s.from, s.to, p) * s.bulge > 0) continue;

      if (Math.hypot(p[0] - arc.center[0], p[1] - arc.center[1]) <= arc.r) held = !held;
    }

    return held;
  };

  if (isLinework(entity)) {
    if (outline(entity)) return true;

    if (entity.kind !== "polyline" || (!entity.width && !entity.widths)) return false;

    if (!spend(entity.points.length)) return false;

    for (const band of polylineBands(polylineSides(entity), entity.closed)) {
      if (!band) continue;
      const { startLeft, startRight, endLeft, endRight, arc, side: path } = band;
      const points = [startLeft, endLeft, endRight, startRight];

      if (!arc) {
        if (crosses(points) || inside(region.at, points)) return true;
        continue;
      }

      if (path.startWidth === path.endWidth) {
        const rim: Polyline = {
          kind: "polyline",
          layer: entity.layer,
          closed: true,
          points,
          bulges: [path.bulge, 0, -path.bulge, 0],
        };

        if (outline(rim) || enclosesView(rim)) return true;
        continue;
      }

      // The plot draws a tapered arc in chords of at most five degrees.
      const n = Math.max(2, Math.ceil(Math.abs(arc.sweep) / (Math.PI / 36)));

      if (!spend(2 * n + 2)) return false;

      const edge = (sign: number) =>
        Array.from({ length: n + 1 }, (_, i) => {
          const t = i / n;
          const width = path.startWidth + (path.endWidth - path.startWidth) * t;

          return arcPoint(arc, t, arc.radius + (sign * width) / 2);
        });

      const face = [...edge(1), ...edge(-1).reverse()];

      if (crosses(face) || inside(region.at, face)) return true;
    }

    return false;
  }

  if (entity.kind === "point") return region.point(entity.at);

  if (entity.kind === "ellipse" || entity.kind === "spline") {
    const span = region.span;

    const points = curvePoints(entity, span / 4096, span / 64, spend);

    return (
      points !== undefined &&
      outline({ kind: "polyline", layer: entity.layer, points, closed: false })
    );
  }

  if (entity.kind === "hatch") {
    if (!spend(entity.loops.length)) return false;
    let filledHere = false;

    for (const loop of drawnLoops(entity.loops)) {
      if (!spend(loop.points.length)) return false;
      const boundary = loopOutline(loop, entity.layer);

      if (outline(boundary)) return true;

      if (enclosesView(boundary)) filledHere = !filledHere;
    }

    return filledHere;
  }

  if (entity.kind === "wipeout")
    return (
      spend(entity.points.length) && (crosses(entity.points) || inside(region.at, entity.points))
    );

  if (entity.kind === "image" || entity.kind === "underlay") {
    if (!spend(entity.clip?.length ?? 0)) return false;
    const frame = entity.kind === "image" ? imageFrame(entity) : underlayFrame(entity);
    const page = entity.kind === "image" ? imageCorners(entity) : underlayCorners(entity);

    if (!crosses(page) && !inside(region.at, page)) return false;

    if (!entity.clip || crosses(frame)) return true;

    return inside(region.at, frame) !== (entity.invertClip === true);
  }

  return false;
}

/** The most chords an arc an insert stretches unevenly is cut into, for `text-over-linework`. */
const MOST_CHORDS = 4096;

/** An arc: its center, radius, and the angles, in degrees, it starts at and sweeps, below 0 clockwise. */
interface Arc {
  readonly center: Point;
  readonly r: number;
  readonly from: number;
  readonly sweep: number;
}

/** The arc a polyline's side from `a` to `b` bulges into, or undefined for a straight side. */
function bulgeArc(a: Point, b: Point, bulge: number): Arc | undefined {
  const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);

  if (!(bulge !== 0 && Number.isFinite(bulge) && chord > 0)) return undefined;
  // It turns four times the angle whose tangent is the bulge, left of the chord when it is above
  // 0; its center is off the chord's middle by half the chord times the cotangent of half the turn.
  const off = ((1 - bulge * bulge) / (4 * bulge)) * chord;
  const cx = (a[0] + b[0]) / 2 - ((b[1] - a[1]) / chord) * off;
  const cy = (a[1] + b[1]) / 2 + ((b[0] - a[0]) / chord) * off;

  return {
    center: [cx, cy],
    r: Math.hypot(a[0] - cx, a[1] - cy),
    from: (Math.atan2(a[1] - cy, a[0] - cx) * 180) / Math.PI,
    sweep: (4 * Math.atan(bulge) * 180) / Math.PI,
  };
}

/** The point of an arc at an angle, in degrees. */
function onArc(arc: Arc, angle: number): Point {
  const t = (angle * Math.PI) / 180;

  return [arc.center[0] + arc.r * Math.cos(t), arc.center[1] + arc.r * Math.sin(t)];
}

/**
 * An arc where a matrix puts it, when the matrix keeps a circle a circle: turned, scaled the same
 * both ways, and perhaps mirrored. Undefined for one that stretches it into an ellipse.
 */
function placedArc(m: Matrix, arc: Arc): Arc | undefined {
  const det = m[0] * m[3] - m[1] * m[2];
  const size = Math.abs(det);
  const slack = 1e-9 * size;

  if (
    !(size > 0) ||
    Math.abs(m[0] * m[0] + m[1] * m[1] - size) > slack ||
    Math.abs(m[2] * m[2] + m[3] * m[3] - size) > slack ||
    Math.abs(m[0] * m[2] + m[1] * m[3]) > slack
  ) {
    return undefined;
  }

  const center = mapPoint(m, arc.center);
  const start = mapPoint(m, onArc(arc, arc.from));

  return {
    center,
    r: arc.r * Math.sqrt(size),
    from: (Math.atan2(start[1] - center[1], start[0] - center[0]) * 180) / Math.PI,
    sweep: det > 0 ? arc.sweep : -arc.sweep,
  };
}

/** Whether an angle, in degrees, is on an arc. */
function alongArc(arc: Arc, angle: number): boolean {
  if (Math.abs(arc.sweep) >= 360) return true;
  const turned = arc.sweep >= 0 ? angle - arc.from : arc.from - angle;

  return ((turned % 360) + 360) % 360 <= Math.abs(arc.sweep);
}

/** Whether an arc reaches inside a text's box, past its edges: it crosses one, or lies inside. */
function arcInto(
  box: readonly Point[],
  arc: Arc,
  clipped = false,
  crossing?: (p: Point) => boolean,
): boolean {
  const [cx, cy] = arc.center;

  for (let i = 0; i < box.length; i++) {
    const p = box[i]!;
    const q = box[(i + 1) % box.length]!;
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const fx = p[0] - cx;
    const fy = p[1] - cy;
    // Where the side meets the circle: |p + t (q - p) - center| = r, for t from 0 to 1.
    const a = dx * dx + dy * dy;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - arc.r * arc.r;
    const d = b * b - 4 * a * c;

    if (!(a > 0 && d >= 0)) continue;

    for (const t of [(-b - Math.sqrt(d)) / (2 * a), (-b + Math.sqrt(d)) / (2 * a)]) {
      if (t < 0 || t > 1) continue;
      const angle = (Math.atan2(fy + t * dy, fx + t * dx) * 180) / Math.PI;

      if (alongArc(arc, angle) && (!crossing || crossing([p[0] + t * dx, p[1] + t * dy])))
        return true;
    }
  }

  // Crossing no side, it is inside the box wholly or not at all.
  if (crossing) return false;

  if (clipped) return inside(onArc(arc, arc.from), box);
  const at = framed(box)?.(onArc(arc, arc.from));

  return at !== undefined && at[0] > 0 && at[0] < 1 && at[1] > 0 && at[1] < 1;
}

/** Whether a point is in a text's box, or on its edge, within what the arithmetic can tell. */
function holds(box: readonly Point[], p: Point): boolean {
  const at = framed(box)?.(p);

  if (!at) return false;
  const slack = 1e-9;

  return at[0] >= -slack && at[0] <= 1 + slack && at[1] >= -slack && at[1] <= 1 + slack;
}

/** Whether the segment from `a` to `b` reaches inside a text's box, past its edges. */
function reachesInto(box: readonly Point[], a: Point, b: Point): boolean {
  const frame = framed(box);

  if (!frame) return false;
  const p = frame(a);
  const q = frame(b);
  // The share of the way from `a` to `b` where it is inside, cut down by each pair of sides.
  let enters = 0;
  let leaves = 1;

  for (let axis = 0; axis < 2; axis++) {
    const from = p[axis]!;
    const step = q[axis]! - from;

    if (step === 0) {
      if (!(from > 0 && from < 1)) return false;
      continue;
    }

    enters = Math.max(enters, ((step > 0 ? 0 : 1) - from) / step);
    leaves = Math.min(leaves, ((step > 0 ? 1 : 0) - from) / step);
  }

  return enters < leaves;
}

/** Which side of the line from `a` to `b` the point `p` is on: positive on its left. */
export function side(a: Point, b: Point, p: Point): number {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

/** Whether a point is inside a polygon. A point on its outline is. */
function inside(p: Point, polygon: readonly Point[]): boolean {
  const x = p[0];
  const y = p[1];
  let odd = false;

  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;

    if (
      (a[0] < b[0] ? a[0] <= x && x <= b[0] : b[0] <= x && x <= a[0]) &&
      (a[1] < b[1] ? a[1] <= y && y <= b[1] : b[1] <= y && y <= a[1])
    ) {
      // On the side itself, within what the arithmetic can tell.
      const reach = Math.hypot(b[0] - a[0], b[1] - a[1]);

      if (Math.abs(side(a, b, p)) <= 1e-9 * reach * Math.max(1, reach)) return true;
    }

    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) {
      odd = !odd;
    }
  }

  return odd;
}

/** Whether a box lies wholly in a polygon, which may be concave. Touching its outline is in. */
function within(box: readonly Point[], polygon: readonly Point[]): boolean {
  for (let j = 0; j < box.length; j++) if (!inside(box[j]!, polygon)) return false;

  // Every corner is in, so the box is out only where the outline cuts through one of its sides.
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;

    for (let j = 0; j < box.length; j++) {
      const c = box[j]!;
      const d = box[(j + 1) % box.length]!;

      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return false;
    }
  }

  return true;
}

/**
 * A grid of the boxes `flags` marks alone, which gives each by its index among all of them, below
 * `below`. Without `flags`, the grid of every box.
 */
function concernedGrid(
  boxes: readonly Box[],
  flags: readonly boolean[] | undefined,
  spend: (cost: number) => boolean,
): (box: Box, found: (index: number) => void, below?: number) => void {
  if (flags === undefined) return grid(boxes, spend);
  const picked = boxes.flatMap((_, i) => (flags[i] ? [i] : []));

  const near = grid(
    picked.map((i) => boxes[i]!),
    spend,
  );

  return (box, found, below = boxes.length) =>
    near(box, (k) => {
      const i = picked[k]!;

      if (i < below) found(i);
    });
}

/** The most cells one box is filed under. A larger box is held against every other. */
const MAX_CELLS = 64;

/** The most cells a grid has each way. */
const SPAN = 1024;

/**
 * Files boxes in a grid of cells about their own size, or `least` each way where that is larger,
 * and gives a function that calls `found` with the index of each box below `below` that may touch
 * a given box, once each. It spends one for each box it looks at, and stops when `spend` says
 * there is no room left.
 */
export function grid(
  boxes: readonly Box[],
  spend: (cost: number) => boolean,
  least = 0,
): (box: Box, found: (index: number) => void, below?: number) => void {
  if (boxes.length === 0) return () => {};

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let width = 0;
  let height = 0;

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;

    if (b[0] < minX) minX = b[0];

    if (b[1] < minY) minY = b[1];

    if (b[2] > maxX) maxX = b[2];

    if (b[3] > maxY) maxY = b[3];
    width += b[2] - b[0];
    height += b[3] - b[1];
  }

  // A cell is as large as the boxes are on average, and no smaller than the grid allows over
  // the space the boxes span.
  const cellX = Math.max(width / boxes.length, (maxX - minX) / SPAN, least) || 1;
  const cellY = Math.max(height / boxes.length, (maxY - minY) / SPAN, least) || 1;

  const column = (x: number): number =>
    Math.max(0, Math.min(SPAN - 1, Math.floor((x - minX) / cellX)));

  const row = (y: number): number =>
    Math.max(0, Math.min(SPAN - 1, Math.floor((y - minY) / cellY)));

  // Each cell holds its boxes in the order of their indexes, and so does `large`.
  const cells = new Map<number, number[]>();
  const large: number[] = [];

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    const x0 = column(b[0]);
    const x1 = column(b[2]);
    const y0 = row(b[1]);
    const y1 = row(b[3]);

    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) {
      large.push(i);
      continue;
    }

    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const filed = cells.get(x * SPAN + y);

        if (filed) filed.push(i);
        else cells.set(x * SPAN + y, [i]);
      }
    }
  }

  // The last query that looked at each box, so that a box in two cells is found once.
  const seen = new Int32Array(boxes.length);
  let query = 0;

  return (b, found, below = boxes.length) => {
    query++;

    /** Looks at a box, and says whether there is room to go on. */
    const look = (index: number): boolean => {
      if (!spend(1)) return false;

      if (seen[index] !== query) {
        seen[index] = query;
        const o = boxes[index]!;

        if (o[0] <= b[2] && o[2] >= b[0] && o[1] <= b[3] && o[3] >= b[1]) found(index);
      }

      return true;
    };

    for (let i = 0; i < large.length && large[i]! < below; i++) if (!look(large[i]!)) return;

    // A box outside the grid touches nothing that is filed in it.
    if (b[2] < minX || b[0] > maxX || b[3] < minY || b[1] > maxY) return;
    const x0 = column(b[0]);
    const x1 = column(b[2]);
    const y0 = row(b[1]);
    const y1 = row(b[3]);

    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) {
      for (let i = 0; i < below; i++) if (!look(i)) return;

      return;
    }

    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        const filed = cells.get(x * SPAN + y);

        if (!filed) continue;

        for (let i = 0; i < filed.length && filed[i]! < below; i++) if (!look(filed[i]!)) return;
      }
    }
  };
}
