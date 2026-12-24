import { DEFAULT_LEADER_ARROWHEAD, leaderArrowheadInfo } from "../src/arrowheads.ts";
import { clamped, fitSpline } from "../src/curves.ts";
import {
  arcLengthArc,
  dimensionAngle,
  dimensionFileText,
  mtextOfLabel,
} from "../src/dimensions.ts";
import { isFitSpline } from "../src/drawing.ts";
import {
  DEFAULT_PLOT_STYLE_TABLE,
  mediumMargins,
  paperMillimetres,
  PLOTTER,
} from "../src/papers.ts";
import { imageClip, imageVectors, writtenImagePath } from "../src/images.ts";
import {
  attachmentCode,
  leaderOwnFlags,
  leaderPicture,
  noteAttachmentPoint,
  validLeaderStyleHandle,
  verticalAttachmentCode,
} from "../src/leaders.ts";
import { pointMode, pointSize } from "../src/points.ts";
import {
  cellStyleOf,
  gridCells,
  tablePictureHandle,
  tableRows,
  validTableStyleHandle,
} from "../src/tables.ts";
import { underlayClip, underlayFlags } from "../src/underlays.ts";
import {
  attributeTextStart,
  blockHandles,
  definitionHandle,
  placeAttribute,
} from "../src/blocks.ts";
import { heldColor, matchedIndex, storedColor } from "../src/colors.ts";
import { radialOverrides, toDXFR2018 as writeR2018 } from "../src/dxf-r2018.ts";
import {
  hatchLines,
  loopBulged,
  maskOf,
  gradientWritten,
  GRADIENT_NAMES,
  rgbNumber,
  wipeoutClip,
  wipeoutPicture,
} from "../src/fills.ts";
import { STANDARD_TEXT_STYLE } from "../src/fonts.ts";
import {
  dxfOnce,
  fifteenDigits,
  fmt,
  readable,
  sixteenDigits,
  written,
  writtenAngle,
} from "../src/format.ts";
import { isNumber } from "../src/guards.ts";
import { entityLinetype, lineweightCode } from "../src/linetypes.ts";
import { DrawingError, lint as reference } from "../src/lint.ts";
import {
  layoutParagraph,
  paragraphColumnsHeld,
  paragraphInStyle,
  lineSpacingStyleCode,
  paragraphAttachment,
  paragraphDirection,
} from "../src/paragraphs.ts";
import { TEXT_ALIGNS, TEXT_VERTICAL_ALIGNS } from "../src/rules.ts";
import { storedTransparency } from "../src/transparency.ts";

// Leave room for both buffers in Wasm. Oversized files use the reference writer.
const limit = 250_000_000;

// Blood formats a number below 2^52 millionths. A larger one takes its text along.
const fixed = 2 ** 52 / 1e6;

// The most bytes of a group that holds a number, and of the groups of an
// entity or an attribute that hold no number and no string.
const numberSize = 28;
const entitySize = 288;
const largeEntitySize = 448;
const attributeSize = 320;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// The reference writer can retain lone UTF-16 surrogates without a UTF-8 round trip.
const declined = new Error("Drawing exceeds the binary adapter limits");

/**
 * Writes a drawing as `toDXF` does, with one call to Blood for the whole file. The engine gives
 * its own `lint`.
 */
export function toDXFR2018(drawing, options, call, lint = reference) {
  const asked = options.version;

  if (asked !== undefined && asked !== "R2018") {
    throw new Error("Unsupported DXF version: " + JSON.stringify(asked));
  }

  const errors = lint(drawing, options).filter(
    (d) => d.severity === "error" || d.rule === "check-capped",
  );

  if (errors.length > 0) throw new DrawingError(errors);

  try {
    return writeR2018(drawing, undefined, fileWriter(drawing, call));
  } catch (error) {
    if (error !== declined) throw error;

    return writeR2018(drawing);
  }
}

// A zero run count selects the file protocol. After the name index come the
// number of source entities, the header, records in file order and name bytes.
// All words are little-endian u32. Fields shared by adjacent entities (owner,
// paper space and next handle) travel only when they change.
function fileWriter(drawing, call) {
  let styleOf, blockOf, patternOf;
  let currentOwner, currentPaper, next;
  let bytes = new Uint8Array(65536);
  let view = new DataView(bytes.buffer);
  let at = 0;
  let capacity = 0;
  let nameBytes = 0;
  let count = 0;
  const names = [];
  const indexes = new Map();

  function reserve(n) {
    if (at + n > limit) throw declined;

    if (at + n <= bytes.length) return;
    const next = new Uint8Array(Math.max(bytes.length * 2, at + n));
    next.set(bytes.subarray(0, at));
    bytes = next;
    view = new DataView(bytes.buffer);
  }

  function byte(value) {
    reserve(1);
    bytes[at++] = value;
  }

  function word(value) {
    reserve(4);
    view.setUint32(at, value, true);
    at += 4;
  }

  function double(value) {
    reserve(8);
    view.setFloat64(at, value, true);
    at += 8;
  }

  function literal(text) {
    byte(text.length);
    reserve(text.length);

    for (let i = 0; i < text.length; i++) bytes[at++] = text.charCodeAt(i);
    capacity += numberSize + text.length;
  }

  function number(value) {
    double(value);
    capacity += numberSize;

    if (!(Math.abs(value) < fixed)) literal(fmt(value));
  }

  // Blood takes whole turns off an angle, which needs its millionths.
  function angle(value) {
    if (!(Math.abs(value) < fixed)) throw declined;
    double(value);
    capacity += numberSize;
  }

  function point([x, y]) {
    number(x);
    number(y);
  }

  function name(value) {
    let index = indexes.get(value);

    if (index === undefined) {
      if (/[\uD800-\uDFFF]/.test(value)) throw declined;
      index = names.length;
      names.push(encoder.encode(value));
      nameBytes += names[index].length;
      indexes.set(value, index);
    }

    word(index);
    capacity += names[index].length;
  }

  // An escape can make a string almost three times as long. lint refuses a text
  // above U+FFFF, which an MTEXT's chunk could cut and a handle hashes by halves.
  function string(value) {
    word(0);
    const start = at;
    reserve(value.length * 3);

    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);

      if (code > 0x7f) {
        if (/[\uD800-\uDFFF]/.test(value)) throw declined;
        at = start + encoder.encodeInto(value, bytes.subarray(start)).written;
        break;
      }

      bytes[at++] = code;
    }

    view.setUint32(start - 4, at - start, true);
    capacity += 3 * (at - start);
  }

  function space(owner, paper, seed) {
    if (currentOwner === owner && currentPaper === paper && next === seed) return;
    byte(0);
    name(owner);
    byte(paper ? 1 : 0);
    word(seed);
    currentOwner = owner;
    currentPaper = paper;
    next = seed;
  }

  // The reference walk also needs these handles to register object reactors.
  function placed(kind, e, place, size) {
    const seed = e.id === undefined ? Number.parseInt(place.handle, 16) : (next ?? 1);
    space(place.owner, place.paper, seed);
    begin(kind, e, size);

    if (e.id === undefined) next++;
  }

  function begin(kind, e, size = entitySize) {
    count++;
    byte(kind);
    const flagsAt = at;
    let flags = 0;
    byte(0);
    // SEQEND names the layer again.
    name(e.layer);
    capacity += size + names[indexes.get(e.layer)].length;

    if (e.id !== undefined) {
      flags |= 1;
      byte(e.id.length);
      reserve(e.id.length);

      for (let i = 0; i < e.id.length; i++) bytes[at++] = e.id.charCodeAt(i);
    }

    const linetype = entityLinetype(e);

    if (linetype !== undefined) {
      flags |= 2;
      name(linetype);
    }

    const color = storedColor(e.color);

    if (color !== undefined) {
      flags |= 4;
      byte(color.index);

      if (color.rgb !== undefined) {
        flags |= 8;
        word(color.rgb);
      }
    }

    const transparency = storedTransparency(e.transparency);

    if (transparency !== undefined) {
      flags |= 16;
      word(transparency);
    }

    if (e.lineweight !== undefined && e.lineweight !== "ByLayer") {
      flags |= 32;
      word(lineweightCode(e.lineweight) + 3);
    }

    if (isNumber(e.linetypeScale) && e.linetypeScale !== 1) {
      flags |= 64;
      number(e.linetypeScale);
    }

    bytes[flagsAt] = flags;
  }

  function polyline(e) {
    begin(2, e);
    const { points, widths, bulges } = e;

    byte((e.closed ? 1 : 0) | (e.linetypeGeneration ? 2 : 0) | (widths ? 4 : 0) | (bulges ? 8 : 0));
    word(points.length);

    if (!widths) number(e.width ?? 0);

    for (let i = 0; i < points.length; i++) {
      point(points[i]);

      if (widths) {
        number(widths[i]?.[0] ?? 0);
        number(widths[i]?.[1] ?? 0);
      }

      if (bulges) number(bulges[i] ?? 0);
    }
  }

  function textFields(e, style, placed, start) {
    const widthFactor = placed?.widthFactor ?? style?.widthFactor ?? 1;
    const obliqueAngle = placed?.obliqueAngle ?? style?.obliqueAngle ?? 0;
    const align = e.align === "middle" ? 4 : TEXT_ALIGNS.indexOf(e.align ?? "left");
    const valign = TEXT_VERTICAL_ALIGNS.indexOf(e.valign ?? "baseline");

    const flags =
      (e.rotation === 0 ? 0 : 1) |
      (widthFactor === 1 ? 0 : 2) |
      (obliqueAngle === 0 ? 0 : 4) |
      (placed?.mirrored ? 8 : 0);

    byte(flags | (align << 4));
    byte(valign);

    if (start) {
      literal(fifteenDigits(start[0]));
      literal(fifteenDigits(start[1]));
    } else point(e.at);
    number(e.height);
    string(e.value);

    if (flags & 1) number(e.rotation);

    if (flags & 2) number(widthFactor);

    if (flags & 4) number(obliqueAngle);
    name(style?.name ?? STANDARD_TEXT_STYLE);

    if (start) point(e.at);
    // The alignment point repeats the first, which may hold two long numbers.
    capacity += 4 * numberSize;
  }

  function insert(e) {
    const block = blockOf(e.block);
    const definitions = block?.attributes ?? [];

    begin(7, e, largeEntitySize);
    const [x, y] = e.scale ?? [1, 1];
    const rotated = e.rotation !== undefined && e.rotation !== 0;
    const embedded = definitions.some((d) => d.kind === "paragraph");
    byte((x === 1 ? 0 : 1) | (y === 1 ? 0 : 2) | (rotated ? 4 : 0) | (embedded ? 8 : 0));
    word(definitions.length);
    name(e.block);
    point(e.at);

    if (x !== 1) number(x);

    if (y !== 1) number(y);

    if (rotated) number(e.rotation);

    for (const definition of definitions) {
      const style = styleOf(definition.style);
      const placed = placeAttribute(definition, style, e, block.base);
      name(definition.layer);
      string(definition.tag);
      const paragraph = definition.kind === "paragraph";

      if (embedded) byte(paragraph ? 1 : 0);

      if (paragraph) paragraphAttribute(definition, style, placed);
      else textFields({ ...definition, ...placed }, style, placed);
      capacity += attributeSize;
    }

    return e.id === undefined && definitions.length > 0 ? definitions.length + 2 : 1;
  }

  function ellipse(e) {
    begin(8, e);
    point(e.center);
    point(e.majorAxis);
    number(e.ratio);
    // These follow writeEntity: the end is past the start by up to a turn.
    const radians = (t) => (writtenAngle(t) * Math.PI) / 180;
    const start = e.startParameter === undefined ? 0 : radians(e.startParameter);
    let end = e.endParameter === undefined ? 2 * Math.PI : radians(e.endParameter);

    if (end <= start) end += 2 * Math.PI;
    literal(start === 0 ? "0" : fifteenDigits(start));
    literal(fifteenDigits(end));
  }

  function paragraph(e) {
    const style = styleOf(e.style);

    const columns =
      e.columns && paragraphColumnsHeld(e, layoutParagraph(paragraphInStyle(e, style)));

    begin(9, e);
    const [cos, sin] = paragraphDirection(e.rotation);
    const turned = cos !== 1 || sin !== 0;
    const mask = maskOf(e.mask);
    byte(
      (turned ? 1 : 0) |
        (mask ? 2 : 0) |
        (mask?.color === undefined ? 0 : 4) |
        (lineSpacingStyleCode(e) === 2 ? 8 : 0) |
        (columns ? 16 : 0),
    );
    byte(paragraphAttachment(e));
    point(e.at);
    number(e.height);
    number(columns ? columns.total : (e.width ?? 0));

    if (columns) number(columns.height);
    string(e.value);
    name(style?.name ?? STANDARD_TEXT_STYLE);

    if (turned) {
      literal(fifteenDigits(cos));
      literal(fifteenDigits(sin));
    }

    number(e.lineSpacing ?? 1);

    if (mask) {
      if (mask.color !== undefined) byte(mask.color);
      number(mask.offsetFactor);
    }

    if (columns) {
      capacity += 512;
      number(readable(columns.tallest));
      byte(columns.type);
      word(columns.count);
      number(columns.width);
      number(columns.gutter);
      byte(columns.auto ? 1 : 0);
      word(columns.heights.length);

      for (const height of columns.heights) number(height);
    }
  }

  function hatch(e) {
    const gradient = gradientWritten(e.gradient);
    const pattern = hatchLines(e, patternOf);
    begin(10, e, largeEntitySize);
    byte(pattern ? 1 : gradient ? 2 : 0);

    if (pattern) name(pattern.name);
    word(e.loops.length);

    for (const loop of e.loops) {
      const bulged = loopBulged(loop);
      byte(bulged ? 1 : 0);
      word(loop.points.length);
      capacity += 64;

      for (let i = 0; i < loop.points.length; i++) {
        point(loop.points[i]);

        if (bulged) number(loop.bulges?.[i] ?? 0);
      }
    }

    byte(pattern ? pattern.type : 1);

    if (gradient) {
      literal(fifteenDigits(gradient.angle));
      byte(gradient.centered ? 0 : 1);
      byte(gradient.single ? 1 : 0);
      number(gradient.tint);

      for (const color of gradient.colors) {
        byte(matchedIndex(color));
        word(rgbNumber(color));
      }

      name(GRADIENT_NAMES[gradient.name]);
      capacity += 192;
    }

    if (!pattern) return;
    number(pattern.angle);
    number(pattern.scale);
    byte(pattern.crossed ? 1 : 0);
    word(pattern.lines.length);

    for (const line of pattern.lines) {
      for (const value of [line.angle, ...line.base, ...line.offset]) literal(fifteenDigits(value));
      word(line.dashes.length);
      capacity += 32;

      for (const dash of line.dashes) literal(fifteenDigits(dash));
    }
  }

  // Packs an entity and returns how many handles it counts when it has no id.
  function pack(e) {
    switch (e.kind) {
      case "line":
        begin(1, e);
        point(e.from);
        point(e.to);

        return 1;
      case "polyline":
        polyline(e);

        return 1;
      case "circle":
        begin(3, e);
        point(e.center);
        number(e.radius);

        return 1;
      case "arc":
        begin(4, e);
        point(e.center);
        number(e.radius);
        angle(e.startAngle);
        angle(e.endAngle);

        return 1;
      case "point":
        begin(5, e);
        point(e.at);
        angle(e.rotation ?? 0);

        return 1;
      case "text":
        begin(6, e);
        textFields(e, styleOf(e.style));

        return 1;
      case "insert":
        return insert(e);
      case "ellipse":
        ellipse(e);

        return 1;
      case "paragraph":
        paragraph(e);

        return 1;
      case "hatch":
        hatch(e);

        return 1;
      case "wipeout": {
        begin(11, e, largeEntitySize);
        const { corner, side } = wipeoutPicture(e.points);
        point(corner);
        number(side);
        clip(wipeoutClip(e.points));

        return 1;
      }

      case "spline":
        spline(e);

        return 1;
      default:
        throw new Error("Unknown R2018 entity " + e.kind);
    }
  }

  function paragraphAttribute(e, style, placed) {
    const { at, height, rotation, mirrored, paragraph } = placed;
    const start = attributeTextStart(e, style, placed);

    const fields = {
      at,
      height,
      rotation,
      value: "",
      align: e.align ?? "left",
      valign: e.valign ?? "top",
    };

    textFields(
      fields,
      style,
      paragraph?.uneven ? placed : { widthFactor: 1, obliqueAngle: 0, mirrored },
      start,
    );
    point(mirrored ? [-at[0], at[1]] : at);
    number(height);
    number(paragraph?.width ?? 0);
    byte(paragraphAttachment(e));
    string(paragraph?.value ?? e.value);
    name(style?.name ?? STANDARD_TEXT_STYLE);
    const [cos, sin] = paragraphDirection(rotation);
    const across = mirrored ? -cos : cos;
    const turned = across !== 1 || sin !== 0;
    byte((mirrored ? 1 : 0) | (turned ? 2 : 0));

    if (turned) {
      literal(fifteenDigits(across));
      literal(fifteenDigits(sin));
    }

    byte(lineSpacingStyleCode(e));
    number(e.lineSpacing ?? 1);
    capacity += 384;
  }

  function clip(points) {
    word(points.length);

    for (const [x, y] of points) {
      literal(fifteenDigits(x));
      literal(fifteenDigits(y));
    }
  }

  function spline(e) {
    begin(12, e, largeEntitySize);
    const rounded = ([x, y]) => [written(x), written(y)];
    const fit = isFitSpline(e);
    const points = fit ? e.fitPoints.map(rounded) : [];

    const held = fit
      ? fitSpline(points, "chord", e.startTangent, e.endTangent, !!e.closed)
      : clamped({
          degree: e.degree,
          knots: e.knots,
          controlPoints: e.controlPoints.map(rounded),
          ...(e.weights && { weights: e.weights.map(written) }),
        });

    if (fit && e.closed) points.push(points[0]);
    const start = e.closed ? held.tangent : e.startTangent;
    const end = e.closed ? held.tangent : e.endTangent;

    const exact =
      fit || held.knots.length !== e.knots.length || held.knots.some((k, i) => k !== e.knots[i]);

    byte(
      (fit ? 1 : 0) |
        (e.closed ? 2 : 0) |
        (held.weights ? 4 : 0) |
        (exact ? 8 : 0) |
        (start ? 16 : 0) |
        (end ? 32 : 0),
    );
    word(fit ? 3 : held.degree);
    word(held.knots.length);
    word(held.controlPoints.length);
    word(points.length);

    for (const tangent of [start, end]) {
      if (!tangent) continue;
      const length = Math.hypot(...tangent);

      for (const v of tangent) literal(v / length === 0 ? "0" : fifteenDigits(v / length));
    }

    for (const knot of held.knots) literal(sixteenDigits(knot));
    const coordinate = exact ? (v) => literal(sixteenDigits(v)) : number;
    held.controlPoints.forEach(([x, y], i) => {
      coordinate(x);
      coordinate(y);

      if (held.weights) coordinate(held.weights[i]);
    });

    for (const p of points) point(p);
  }

  function image(e, place) {
    placed(13, e, place, largeEntitySize);
    point(e.at);

    for (const vector of imageVectors(e)) for (const v of vector) literal(fifteenDigits(v));
    point(e.pixels);
    name(place.definition);
    byte((e.transparent ? 1 : 0) | (e.clip ? 2 : 0) | (e.invertClip ? 4 : 0));
    name(place.reactor);
    const boundary = imageClip(e);
    byte(boundary.type);
    clip(boundary.points);
  }

  function underlay(e, place) {
    placed(14, e, place, largeEntitySize);
    name(place.definition);
    point(e.at);
    const scale = written(e.scale ?? 1);
    const turn = writtenAngle((((e.rotation ?? 0) % 360) + 360) % 360);
    byte((scale !== 1 ? 1 : 0) | (turn !== 0 ? 2 : 0));

    if (scale !== 1) number(scale);

    if (turn !== 0) number(turn);
    byte(underlayFlags(e));
    byte(e.contrast ?? 100);
    byte(e.fade ?? 0);
    clip(underlayClip(e));
  }

  function dimension(e, style, place, { name: block, picture }, measurement) {
    const kind = dimensionKinds[e.kind];
    placed(kind, e, place, largeEntitySize);
    name(block);
    point(picture.definitionPoint);
    point(picture.textPoint);
    const text = dimensionFileText(e);
    byte(
      (e.axis === "x" ? 1 : 0) |
        (e.textFromCenter !== undefined || e.textAt !== undefined ? 2 : 0) |
        (text !== undefined ? 4 : 0),
    );

    if (text !== undefined) string(dxfOnce(text));
    literal(measurement);
    name(style.name);

    switch (e.kind) {
      case "arc-length-dimension": {
        const { center, first, second, start, sweep } = arcLengthArc(e);
        point(first);
        point(second);
        point(center);
        literal(fifteenDigits((start * Math.PI) / 180));
        literal(fifteenDigits((((start + sweep) % 360) * Math.PI) / 180));
        break;
      }

      case "ordinate-dimension":
        point(e.feature);
        point(picture.ordinateEnd ?? e.leaderEnd);
        break;
      case "angular-dimension":
        point(e.from);
        point(e.to);
        point(e.vertex);
        break;
      case "jogged-radius-dimension":
        point(e.start);
        point(e.jog);
        point(e.point);
        break;
      case "radius-dimension":
      case "diameter-dimension":
        point(e.point);
        break;
      default:
        point(e.from);
        point(e.to);

        if (e.kind === "linear-dimension") {
          const angle = dimensionAngle(e);
          byte(angle !== 0 ? 1 : 0);

          if (angle !== 0) number(angle);
        }
    }

    const overrides = radialOverrides(e, style);
    word(overrides.length);

    for (const [code, value] of overrides) {
      word(code);
      number(value);
      capacity += 16;
    }
  }

  function leader(e, style, where) {
    const p = leaderPicture(e, style, where.textStyle, where.findBlock);
    const { sizes, block, mask } = p;
    const arrow = leaderArrowheadInfo(style.arrowhead ?? DEFAULT_LEADER_ARROWHEAD)?.block;
    placed(23, e, where, 2048);
    byte(
      (block ? 1 : 0) |
        (block && style.blockConnection === "insertion" ? 2 : 0) |
        (p.vertical ? 4 : 0) |
        (p.curved ? 8 : 0) |
        (p.frame !== undefined ? 16 : 0) |
        (p.side === "left" ? 32 : 0) |
        (arrow !== undefined ? 64 : 0) |
        (p.farConnection ? 128 : 0),
    );
    byte(attachmentCode(p.attachment));
    byte(verticalAttachmentCode(p.verticalAttachment));
    name(where.textStyleHandle);
    point(p.contentBase);
    number(sizes.textHeight);
    number(sizes.arrowSize);
    number(sizes.gap);

    if (block) {
      name(blockHandles(block.block).record);
      point(block.at);
      number(block.scale?.[0] ?? 1);
      capacity += 384;
    } else {
      byte(p.noteAttachment);
      byte(noteAttachmentPoint(p.side, e.width !== undefined));
      string(dxfOnce(p.note.value));
      point(p.location);
      number(p.note.width ?? 0);
      number(heldColor(e.color));
      byte(!mask ? 0 : mask.color === undefined ? 1 : 2);
      number(
        mask?.color === undefined || mask.color === 256 ? -1073741824 : 0xc3000000 | mask.color,
      );
      number(mask?.factor ?? 0);
    }

    point(e.shafts[0][0]);
    number(sizes.landing);

    function root(connection, direction, shafts) {
      point(connection);
      number(direction);
      word(shafts.length);

      for (const shaft of shafts) {
        capacity += 64;
        word(shaft.length);

        for (const v of shaft) point(v);
      }
    }

    root(p.connection, p.direction, e.shafts);

    if (p.farConnection) root(p.farConnection, p.farDirection ?? -p.direction, e.farShafts ?? []);
    name(validLeaderStyleHandle(style.name));
    word(leaderOwnFlags(e, style));
    name(where.linetype);

    if (arrow !== undefined) name(blockHandles(arrow).record);

    if (block) {
      const definition = where.findBlock(block.block);
      const attributes = definition?.attributes ?? [];
      word(attributes.length);

      for (const a of attributes) {
        capacity += 64;
        name(definitionHandle(definition.name, a.tag));
        string(block.attributes?.[a.tag] ?? a.value);
      }
    }
  }

  function table(e, held, place) {
    placed(24, e, place, 512);
    name(held.name);
    point(e.at);
    name(validTableStyleHandle(held.style.name));
    name(tablePictureHandle(held.place, "record"));
    const [cos, sin] = paragraphDirection(e.rotation);
    literal(cos === 1 ? "1" : fifteenDigits(cos));
    literal(sin === 0 ? "0" : fifteenDigits(sin));
    const { rows, columns } = held.picture;
    word(rows.length);
    word(columns.length);
    byte((e.title === undefined ? 1 : 0) | (e.header === undefined ? 2 : 0));

    for (const h of rows) number(h);

    for (const w of columns) number(w);
    const cells = gridCells(e);
    let i = 0;

    for (const row of tableRows(e)) {
      for (const value of row.cells) {
        capacity += 288;
        const cell = value === null ? undefined : cells[i++];
        const content = cell?.content ?? {};
        const block = content.block === undefined ? undefined : blockOf(content.block);

        const flags =
          (content.align !== undefined || content.valign !== undefined ? 1 : 0) |
          (content.fill !== undefined ? 6 : 0) |
          (content.color !== undefined ? 8 : 0) |
          (content.textHeight !== undefined ? 32 : 0);

        byte(
          (!cell ? 1 : 0) | (block ? 2 : 0) | (block && content.blockScale === undefined ? 4 : 0),
        );
        word(cell?.columns ?? 1);
        word(cell?.rows ?? 1);
        byte(flags);

        if (block) {
          name(blockHandles(block.name).record);
          number(content.blockScale ?? 1);
        }

        if (flags & 1) {
          const own = cellStyleOf(held.style, row.kind);
          byte(
            paragraphAttachment({
              align: content.align ?? own.align,
              valign: content.valign ?? own.valign,
            }),
          );
        }

        if (flags & 6) word(content.fill);

        if (flags & 8) word(content.color);

        if (flags & 32) number(content.textHeight);

        if (!block) {
          const before = capacity;
          string(content.text ?? "");
          capacity += capacity - before;
        }
      }
    }
  }

  function block(begin, end, blockName, owner, fields) {
    byte(32);
    name(begin);
    name(owner);
    byte(fields.paper ? 1 : 0);
    name(blockName);
    capacity += names[indexes.get(blockName)].length + 256;
    byte(
      fields.anonymous
        ? 1
        : fields.xrefPath !== undefined
          ? fields.attach
            ? 4
            : 12
          : fields.hasAttributes
            ? 2
            : 0,
    );
    point(fields.base ?? [0, 0]);
    string(dxfOnce(fields.xrefPath ?? ""));
    fields.contents?.();
    byte(33);
    name(end);
    name(owner);
    byte(fields.paper ? 1 : 0);
  }

  function picture({ name: blockName, handles, picture: p, layer, textStyle, mask }) {
    block(handles.begin, handles.end, blockName, handles.record, {
      anonymous: true,
      contents() {
        const { dimension, extension } = p.lineweights;

        function part(kind, handle, weight) {
          byte(kind);
          name(handle);
          name(handles.record);
          name(layer);

          if (weight !== undefined) number(weight);
          capacity += largeEntitySize;
        }

        function lines(segments, ids, weight) {
          segments.forEach(([from, to], i) => {
            part(40, ids[i], weight);
            point(from);
            point(to);
          });
        }

        lines(p.extensionLines, [...handles.extensionLines, handles.dimensionLine], extension);
        lines(p.dimensionLines, handles.dimensionLines, dimension);
        lines(p.leader, handles.leader, dimension);
        p.dimensionArcs.forEach((arc, i) => {
          part(41, handles.dimensionArcs[i], dimension);
          point(arc.center);
          number(arc.radius);
          number(writtenAngle(arc.start));
          number(writtenAngle(arc.end));
        });
        p.arrowheadEntities.forEach((arrow, i) => {
          if (arrow.kind === "solid") {
            part(42, handles.arrowheads[i]);

            for (const corner of arrow.corners) point(corner);
          } else {
            part(43, handles.arrowheads[i], dimension);
            name(arrow.block);
            point(arrow.at);
            number(arrow.scale);
            const rotated = written(arrow.rotation) !== 0;
            byte(rotated ? 1 : 0);

            if (rotated) number(arrow.rotation);
          }
        });

        function label(text, middle, handle, value) {
          part(44, handle);
          point(middle);
          number(text.height);
          string(value);
          name(textStyle);
          const rotated = written(text.rotation) !== 0;
          byte((rotated ? 1 : 0) | (mask ? 2 : 0) | (mask?.color !== undefined ? 4 : 0));

          if (rotated) for (const v of text.direction) literal(fifteenDigits(v));

          if (mask?.color !== undefined) byte(mask.color);

          if (mask) number(mask.offsetFactor);
        }

        label(p.label, p.textMiddle, handles.text, mtextOfLabel(p.label.value));

        if (p.below)
          label(
            p.below.label,
            p.below.middle,
            handles.belowText,
            p.below.label.value === "" ? "" : mtextOfLabel(p.below.label.value),
          );
      },
    });
  }

  function symbolTable(handle, type, records) {
    byte(34);
    name(type);
    name(handle);
    word(records.length);
    byte(type === "DIMSTYLE" ? 1 : 0);
    capacity += 128;

    if (type === "DIMSTYLE")
      for (const r of records) {
        name(r.handle);
        capacity += 8;
      }

    for (const r of records) {
      byte(35);
      name(r.type);
      byte(r.type === "DIMSTYLE" ? 1 : 0);
      name(r.handle);
      name(handle);
      name(r.subclass);
      name(r.name);
      word(r.flags ?? 0);
      capacity += 128;
      r.fields?.(group);
    }

    byte(36);
  }

  function viewport(
    handle,
    owner,
    layer,
    index,
    center,
    width,
    height,
    display,
    viewHeight,
    twist,
    frozen,
  ) {
    byte(37);
    name(handle);
    name(owner);
    name(layer);
    point(center);
    number(width);
    number(height);
    word(index);
    point(display);
    number(viewHeight);
    number(twist);
    word(frozen.length);

    for (const handle of frozen) name(handle);
    capacity += 768 + 8 * frozen.length;
  }

  // Remaining symbol and object fields carry a typed value, never DXF lines.
  // The first byte holds the type and high bits of the group code.
  function group(code, value) {
    const numeric = isNumber(value);
    const small = numeric && Number.isInteger(value) && value >= 0 && value <= 255;
    byte((small ? 128 : numeric ? 136 : 144) | (code >> 8));
    byte(code);

    if (small) {
      byte(value);
      capacity += 12;
    } else if (numeric) number(value);
    else {
      string(value);
      capacity += 8;
    }
  }

  function finish(units, extents, retain, sheet, limits, handseed) {
    const bodyEnd = at;
    const scale = drawing.linetypeScale;
    const scaled = scale !== undefined && scale !== 1;
    byte(units);
    byte(
      (scaled ? 1 : 0) |
        (drawing.pointStyle !== undefined ? 2 : 0) |
        (retain ? 4 : 0) |
        (sheet ? 8 : 0),
    );

    for (const v of extents) number(v);

    if (scaled) number(scale);

    if (drawing.pointStyle !== undefined) {
      word(pointMode(drawing.pointStyle));
      number(pointSize(drawing.pointStyle));
    }

    if (sheet) {
      for (const v of sheet) number(v);

      for (const v of limits) number(v);
    }

    name(handseed);
    capacity += 640;
    const start = 12 + 8 * names.length;
    const size = start + at + nameBytes;

    if (size + capacity > limit) throw declined;
    const input = new Uint8Array(size);
    const header = new DataView(input.buffer);
    header.setUint32(0, names.length, true);
    header.setUint32(8 + 8 * names.length, count, true);
    input.set(bytes.subarray(bodyEnd, at), start);
    input.set(bytes.subarray(0, bodyEnd), start + at - bodyEnd);
    let end = start + at;
    names.forEach((text, i) => {
      header.setUint32(8 + 8 * i, end, true);
      header.setUint32(12 + 8 * i, text.length, true);
      input.set(text, end);
      end += text.length;
    });

    return decoder.decode(call("tsdraft_dxf_r2018", input, capacity));
  }

  return Object.assign(group, {
    section() {
      byte(46);
      capacity += 48;
    },
    layout(handle, dictionary, record, box, tab, sheet, limits) {
      byte(47);
      name(handle);
      name(dictionary);
      word(tab);

      if (sheet) {
        const { paper, layout } = sheet;
        name(PLOTTER);
        name(paper.media);

        for (const length of [...mediumMargins(paper), paper.medium.width, paper.medium.height])
          number(paperMillimetres(length, paper.units));
        byte(paper.units === "in" ? 0 : 1);
        byte(paper.medium.rotation);
        name(layout.plotStyle ?? DEFAULT_PLOT_STYLE_TABLE);
        string(dxfOnce(layout.name));

        for (const value of limits) number(value);
      }

      for (const value of box) number(value);
      name(record);

      if (sheet) name(sheet.handles.sheet);
      capacity += 768;
    },
    definition(dictionary, def, users) {
      const image = "pixels" in def;
      byte(image ? 48 : 49);
      name(def.handle);
      name(dictionary);
      word(users.length);

      for (const user of users) name(user);
      capacity += 256 + 8 * users.length;
      string(dxfOnce(image ? writtenImagePath(def.path) : def.path.replaceAll("/", "\\")));

      if (image) {
        point(def.pixels);
        literal(fifteenDigits(1 / def.pixels[0]));
      } else name(def.page);
    },
    reactor(handle, image) {
      byte(50);
      name(handle);
      name(image);
      capacity += 144;
    },
    names(resolved) {
      ({ styleOf, patternOf, blockOf } = resolved);
    },
    entity(e, owner, paper, seed) {
      space(owner, paper, seed);
      const used = pack(e);

      if (e.id !== undefined) return 0;
      next += used;

      return used;
    },
    image,
    underlay,
    leader,
    dimension,
    table,
    picture,
    block,
    symbolTable,
    viewport,
    finish,
    ownedBy(handle, owner) {
      byte(38);
      name(handle);
      name(owner);
      capacity += 96;
    },
    classRecord(dxf, cpp, app, flags, count, entity) {
      byte(39);
      name(dxf);
      name(cpp);
      name(app);
      word(flags);
      word(count);
      byte(entity ? 1 : 0);
      capacity += 128;
    },
    mtext(value) {
      byte(45);
      string(value);
      capacity += 8;
    },
  });
}

const dimensionKinds = {
  "linear-dimension": 15,
  "aligned-dimension": 16,
  "diameter-dimension": 17,
  "radius-dimension": 18,
  "jogged-radius-dimension": 19,
  "angular-dimension": 20,
  "arc-length-dimension": 21,
  "ordinate-dimension": 22,
};
