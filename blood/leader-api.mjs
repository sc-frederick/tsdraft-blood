import { leaderArrowheadInfo } from "../src/arrowheads.ts";
import * as reference from "../src/leaders.ts";
import { leaderPlacesBlock as placesBlock } from "../src/leader-walks.ts";
import { outlineOf } from "../src/leader-outline.ts";
import { layerKey } from "../src/layers.ts";
import { leaderStyleNameProblem, drawnEllipse, drawnSpline } from "../src/rules.ts";
import { textFontOf } from "../src/text-font.ts";
import { isBoolean, isString, isRecord } from "../src/guards.ts";
import { written } from "../src/format.ts";
import { filled } from "../src/shape.ts";
import { drawingBytes, isProxy } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const sides = ["right", "left", "above", "below"];

const own = [
  "shaft",
  "gap",
  "landing",
  "arrowSize",
  "textStyle",
  "attachment",
  "textHeight",
  "frame",
  "verticalAttachment",
];

const symbol = "tsdraft_leader";
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const pack = (value) => drawingBytes(value, { omitUndefined: true, limit: 16 << 20 });

// Only read plain data directly. The reference controls the evaluation
// order of getters, and a proxy may even observe a descriptor lookup.
function plain(value) {
  if (!value || isProxy?.(value)) return false;
  const prototype = Object.getPrototypeOf(value);

  return (
    (prototype === Object.prototype || prototype === null) &&
    Object.values(Object.getOwnPropertyDescriptors(value)).every((d) => "value" in d)
  );
}

function supported(e, s, font) {
  if (
    !e ||
    !s ||
    !isString(e.layer) ||
    (font !== undefined && (!isRecord(font) || textFontOf(font)))
  )
    return false;

  if (font?.font !== undefined && !isString(font.font)) return false;

  for (const v of [font?.widthFactor, font?.obliqueAngle, s.scale, s.blockScale, e.width]) {
    if (v !== undefined && (!Number.isFinite(v) || Math.abs(v) > 1e12)) return false;
  }

  for (const field of ["textHeight", "arrowSize", "landing", "gap"]) {
    const value = e[field] ?? s[field];

    if (!Number.isFinite(value) || Math.abs(value) > 1e12) return false;
  }

  for (const k of ["text", "shafts", "farShafts"])
    if (e[k] !== undefined && !Array.isArray(e[k])) return false;

  for (const obj of [e, s]) {
    for (const field of ["attachment", "verticalAttachment", "textStyle", "shaft", "block"]) {
      if (obj[field] !== undefined && !isString(obj[field])) return false;
    }

    if (obj.frame !== undefined && !isBoolean(obj.frame)) return false;
  }

  return true;
}

function safeCurves(block) {
  const entities = block.entities;

  if (!Array.isArray(entities) || entities.length > 4096) return false;

  for (const e of entities) {
    if (e?.kind === "insert") return false;

    if (e?.kind === "ellipse" && !drawnEllipse(e)) return false;

    if (e?.kind === "spline") {
      if (
        [e.knots, e.controlPoints, e.weights, e.fitPoints].some((list) => list?.length > 4096) ||
        !drawnSpline(e)
      )
        return false;
    }
  }

  return true;
}

// A JSON tree does not retain shared point arrays. A straight shaft
// ends at its root, as does a vertical curve, unless the fit ended in
// duplicate points and the spline removed the final point.
function restore(picture, leader) {
  picture.note.at = picture.location;

  if (picture.landing) picture.landing[0] = picture.connection;

  if (picture.farLanding) picture.farLanding[0] = picture.farConnection;

  if (picture.block && leader.attributes !== undefined)
    picture.block.attributes = leader.attributes;
  const ends = [picture.connection, picture.farConnection];

  if (picture.curved && !picture.vertical) ends.fill(undefined);

  for (let i = 0; i < picture.shafts.length; i++) {
    const root = i < picture._split ? 0 : 1;
    const [arrow, linked] = picture._links[i];
    const path = picture.shafts[i];

    if (arrow) picture.arrowheads[arrow - 1].insert.at = path[0];

    if (!linked) continue;
    ends[root] ??= path.at(-1);
    path[path.length - 1] = ends[root];
  }

  delete picture._links;
  delete picture._split;

  return picture;
}

export function leaderAPI(call) {
  const outlines = new WeakMap();

  function invoke(bytes) {
    if (!bytes) return;

    const result = requestBytes(
      call,
      symbol,
      bytes,
      Math.min(4 << 20, 1024 + 2 * bytes.length),
      64 << 20,
    );

    if (result) return JSON.parse(decoder.decode(result)).value;
  }

  const ask = (data) => invoke(pack(data));
  const scalar = (input, size = 8) => requestBytes(call, symbol, input, size, size);

  function code(index, fallback) {
    return scalar(Uint8Array.of(5, index))?.[0] ?? fallback();
  }

  function leaderPicture(leader, style, textStyle, findBlock) {
    const data = { op: "picture", leader, style, font: textStyle ?? {} };
    const bytes = pack(data);

    if (!bytes || !supported(leader, style, textStyle))
      return reference.leaderPicture(leader, style, textStyle, findBlock);
    const name = reference.leaderBlock(leader, style);
    let replay = findBlock;
    let result;

    if (isString(name) && findBlock != null) {
      const block = findBlock(name);
      // The caller's resolver is invoked just once for the root. On a
      // refusal reuse that answer, passing nested lookups through.
      let first = true;
      replay = (key) => {
        if (!first) return findBlock(key);
        first = false;

        return block;
      };

      if (block !== undefined) {
        if (!plain(block)) return reference.leaderPicture(leader, style, textStyle, replay);
        let outline = outlines.get(block);

        if (!outline) {
          const input = pack({ op: "outline", block });

          if (!input) return reference.leaderPicture(leader, style, textStyle, replay);

          if (safeCurves(block)) outline = invoke(input);

          // Keep nested callback order and the original memoized walk.
          if (!outline) outline = outlineOf(block, findBlock);
          outlines.set(block, outline);
        }

        if (isString(block.name)) result = ask({ ...data, held: { name: block.name, ...outline } });
      } else result = invoke(bytes);
    } else result = invoke(bytes);

    return result
      ? restore(result, leader)
      : reference.leaderPicture(leader, style, textStyle, replay);
  }

  function leaderSizes(e, s) {
    if (plain(e) && plain(s)) {
      const sizes = [
        s.scale ?? 1,
        e.textHeight ?? s.textHeight,
        e.arrowSize ?? s.arrowSize,
        e.landing ?? s.landing,
        e.gap ?? s.gap,
      ];

      if (sizes.every(Number.isFinite)) {
        const input = new Uint8Array(41);
        input[0] = 1;
        const data = view(input);
        sizes.forEach((v, i) => data.setFloat64(1 + 8 * i, v, true));
        const result = scalar(input, 32);

        if (result) {
          const r = view(result);

          return {
            textHeight: r.getFloat64(0, true),
            arrowSize: r.getFloat64(8, true),
            landing: r.getFloat64(16, true),
            gap: r.getFloat64(24, true),
          };
        }
      }
    }

    return reference.leaderSizes(e, s);
  }

  function leaderOwnFlags(e, s) {
    if (plain(e) && (s == null || plain(s))) {
      const input = new Uint8Array(14);
      input[0] = 2;
      own.forEach((key, i) => {
        input[i + 1] = Number(e[key] !== undefined);
      });
      input[10] = Number(reference.leaderBlock(e, s) !== undefined);
      input[11] = e.side === undefined ? 0 : e.side === "above" || e.side === "below" ? 2 : 1;
      input[12] = Number(s?.direction === "vertical");
      input[13] = Number(e.width !== undefined);
      const result = scalar(input);

      if (result) return view(result).getFloat64(0, true);
    }

    return reference.leaderOwnFlags(e, s);
  }

  function leaderSide(e, s) {
    if (!plain(e) || e.side !== undefined || (s != null && !plain(s)))
      return reference.leaderSide(e, s);
    const shaft = filled(filled(e.shafts)[0]);
    const before = shaft[shaft.length - 1];
    const vertical = s?.direction === "vertical";
    const at = vertical ? 1 : 0;

    if (before === undefined) return vertical ? "above" : "right";

    // Read each point once, even when its coordinates are accessor properties.
    const a = e.at[at];
    const b = before[at];

    if (Number.isFinite(a) && Number.isFinite(b)) {
      const input = new Uint8Array(18);
      input[0] = 3;
      input[1] = Number(vertical);
      const data = view(input);
      data.setFloat64(2, a, true);
      data.setFloat64(10, b, true);
      const answer = scalar(input);

      if (answer) return sides[answer[0]];
    }

    const positive = written(a) >= written(b);

    if (vertical) return positive ? "above" : "below";

    return positive ? "right" : "left";
  }

  function attachment(e, s, key, defaultValue, fallback) {
    if (!plain(e) || !plain(s)) return fallback(e, s);

    const own = e[key],
      style = s[key];

    const answer = scalar(Uint8Array.of(6, Number(own != null), Number(style != null)));

    if (!answer) return fallback(e, s);

    return [own, style, defaultValue][answer[0]];
  }

  function leaderPlacesBlock(drawing) {
    const names = ask({ op: "blocks", drawing });

    if (!names) return placesBlock(drawing);
    const used = new Set(names);

    return (name) => used.size > 0 && name.length <= 255 && used.has(layerKey(name));
  }

  return {
    leaderPicture,
    leaderSizes,
    leaderOwnFlags,
    leaderSide,
    leaderPlacesBlock,
    findLeaderStyle(drawing, name) {
      if (!plain(drawing)) return reference.findLeaderStyle(drawing, name);
      const index = ask({ op: "find", drawing: { leaderStyles: drawing.leaderStyles }, name });

      if (index === undefined) return reference.findLeaderStyle(drawing, name);

      return index < 0 ? undefined : drawing.leaderStyles[index];
    },
    leaderCount(drawing) {
      return ask({ op: "count", drawing }) ?? reference.leaderCount(drawing);
    },
    leaderStyleHandle(name) {
      if (leaderStyleNameProblem(name) !== undefined) return reference.leaderStyleHandle(name);

      const bytes = scalar(encoder.encode("\x07" + name), 16);

      return bytes ? decoder.decode(bytes) : reference.leaderStyleHandle(name);
    },
    leaderStyleDictionaryHandle() {
      const bytes = scalar(Uint8Array.of(8), 16);

      return bytes ? decoder.decode(bytes) : reference.leaderStyleDictionaryHandle();
    },
    leaderArrowheadHandles(arrowhead) {
      if (!isString(arrowhead)) return reference.leaderArrowheadHandles(arrowhead);
      const result = ask({ op: "arrow", arrowhead });

      return result === undefined
        ? reference.leaderArrowheadHandles(arrowhead)
        : (result ?? undefined);
    },
    attachmentCode(attachment) {
      if (!isString(attachment) || attachment.length > 32)
        return reference.attachmentCode(attachment);
      const input = encoder.encode("\x04" + attachment);

      return scalar(input)?.[0] ?? reference.attachmentCode(attachment);
    },
    verticalAttachmentCode(value) {
      return code(value === "line" ? 5 : 4, () => reference.verticalAttachmentCode(value));
    },
    noteAttachmentPoint(side, wraps) {
      const index = sides.indexOf(side);

      return code(wraps ? 0 : index < 0 ? 3 : index, () =>
        reference.noteAttachmentPoint(side, wraps),
      );
    },
    leaderAttachment(e, s) {
      return attachment(e, s, "attachment", "first-line", reference.leaderAttachment);
    },
    leaderVerticalAttachment(e, s) {
      return attachment(e, s, "verticalAttachment", "center", reference.leaderVerticalAttachment);
    },
    // Lookups return the shared records from LEADER_ARROWHEADS.
    leaderArrowheadInfo,
    // This shallow copy must preserve caller-owned fields, including
    // non-JSON values, and return the table entities themselves.
    heldByBlock: reference.heldByBlock,
  };
}
