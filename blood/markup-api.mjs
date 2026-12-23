import { editedPicture } from "../src/read/kept.ts";
import { changesPicture } from "../src/edit/changes.ts";
import { drawCallouts } from "../src/place-callouts.ts";
import {
  DrawingBuilder,
  calloutContext,
  drawNoteAsParagraph,
  leaderAsDrawn,
} from "../src/drawing.ts";
import { editSpaceOf } from "../src/edit/spaces.ts";
import { changedLayer } from "../src/edit/changed.ts";
import { READ_FORMAT } from "../src/read/model.ts";
import { layerKey } from "../src/layers.ts";
import { written } from "../src/format.ts";
import { isString } from "../src/guards.ts";
import { authoredPrototype } from "./author-api.mjs";
import { drawingBytes, isProxy, readBytes } from "./dwg-snapshot.mjs";
import { calloutList } from "./read-operations.mjs";
import { requestBytes } from "./response.mjs";

const decline = Symbol("unsupported markup input");
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;
const build = DrawingBuilder.prototype.build;

// Look at plain own data only. In particular don't call an iterator, getter,
// or builder method to discover whether an invocation can use Blood.
function get(object, key) {
  if (!object || isProxy?.(object)) throw decline;
  const proto = Object.getPrototypeOf(object);

  if (proto !== Object.prototype && proto !== null) throw decline;
  const property = Object.getOwnPropertyDescriptor(object, key);

  if (!property) {
    if (key in object) throw decline;

    return;
  }

  if (!("value" in property) || !property.enumerable) throw decline;

  return property.value;
}

function snapshot(picture) {
  if (picture === undefined) return;

  return { pieces: get(picture, "pieces"), defs: get(picture, "defs") };
}

function handles(value) {
  if (value === undefined) return;

  if (
    !value ||
    isProxy?.(value) ||
    Object.getPrototypeOf(value) !== Set.prototype ||
    Object.hasOwn(value, Symbol.iterator) ||
    Object.hasOwn(value, "size") ||
    value.size > 1000000
  )
    throw decline;
  const list = [];

  for (const handle of Set.prototype.values.call(value)) {
    if (!isString(handle)) throw decline;
    list.push(handle);
  }

  return list;
}

// A drawn fragment repeated by reference compares identical at both
// positions in editedPicture. The JSON copy loses that distinction. Walk
// only a successful data snapshot, so no user iterator or getter fires.
function distinctFragments(run) {
  const seen = new Set();

  for (const item of run.fragments) {
    if (seen.has(item)) throw decline;
    seen.add(item);
  }
}

function inputFor(op, kept, change) {
  const request = {
    op,
    kept: snapshot(kept),
    drawn: snapshot(get(change, "drawn")),
    xref: get(change, "xref"),
    erased: handles(get(change, "erased")),
  };

  if (op === "edited") request.changed = handles(get(change, "changed"));
  else {
    request.added = handles(get(change, "added"));
    request.moved = handles(get(change, "moved"));
  }

  return request;
}

// An edit builder may already have changed how its file's layers draw.
// The statement sequence lives on the builder's identity, outside JSON.
function stated(read, space) {
  if (!space?.layers.size) return read;

  return {
    ...read,
    layers: read.layers.map((layer) => {
      const changes = space.layers.get(layerKey(layer.name));

      if (!changes) return layer;
      let result = layer;

      for (const change of changes) {
        if (!readBytes(change, true)) throw decline;
        result = changedLayer(result, change, read);
      }

      return result;
    }),
  };
}

function requestFor(d, read, callouts, options) {
  if (
    !d ||
    isProxy?.(d) ||
    (Object.getPrototypeOf(d) !== DrawingBuilder.prototype &&
      !authoredPrototype(Object.getPrototypeOf(d))) ||
    get(read, "format") !== READ_FORMAT ||
    Object.hasOwn(d, "build") ||
    DrawingBuilder.prototype.build !== build ||
    !Object.getOwnPropertyDescriptor(d, "units")?.value ||
    Object.getOwnPropertyDescriptor(d, "dxf")?.value !== "R2018" ||
    !Object.getOwnPropertyDescriptor(d, "linetypeScale")?.value
  )
    throw decline;
  const space = editSpaceOf(d);

  if (space?.layout !== undefined) throw decline;
  const drawing = build.call(d);

  if (!drawingBytes(drawing, { omitUndefined: true }) || !readBytes(read, true)) throw decline;

  const context = calloutContext(d);
  const { standard } = context;
  let fileStyles;

  if (standard) {
    if (context.discipline !== undefined || !readBytes({ standard }, true)) throw decline;
    callouts = calloutList(callouts, context);

    if (!callouts) throw decline;
    // A standard can bind a style id directly to a file name, without
    // requiring a view. Only the builder knows which bindings are live.
    fileStyles = [];

    for (const { styleName } of Object.values(standard.leaderStyles)) {
      if (isString(styleName) && context.fileStyle(styleName)) fileStyles.push({ name: styleName });
    }
  }

  return {
    op: "draw",
    standard,
    fileStyles,
    drawing,
    read: stated(read, space),
    callouts,
    options,
    edit: space !== undefined,
    editRatio: space?.ratio,
  };
}

// Only inspect these fields after the complete request passed readBytes.
// A builder can resolve a standard's id to a different file style and
// define it on first use. Its private registry is absent from d.build().
function checkStyles({ edit, drawing, callouts, standard, read }) {
  if (standard || !edit || !Array.isArray(callouts) || !callouts.length) return;

  const known = new Set((drawing.leaderStyles ?? []).map((s) => layerKey(s.name)));

  // Undrawable file rows are absent from build(), and a file's Standard
  // is installed under an alias. The read still supplies their diagnostics.
  for (const row of read.leaderStyles ?? []) {
    if (row.shaft === "none" || (row.shaft === "curved" && layerKey(row.name) === "standard"))
      known.add(layerKey(row.name));
  }

  for (const c of callouts) {
    if (c?.kind !== "label" && (!isString(c?.style) || !known.has(layerKey(c.style))))
      throw decline;
  }
}

function pointKey([x, y]) {
  return String(written(x)) + "," + written(y);
}

// The line search must try another tip when a chosen one would join a
// leader already drawn on a named layer, including a bend between legs.
// Recheck only that case before committing any part of the plan.
function checkTips({ drawing, options }, placements) {
  if (options.as !== "lines" || !drawing.entities.length) return;
  const names = new Set((options.leaderLayers ?? []).map(layerKey));

  if (options.leaderLayer !== undefined) names.add(layerKey(options.leaderLayer));

  if (!names.size) return;

  const tips = new Set();

  for (const p of placements) {
    if (p.placed && p.kind !== "label") tips.add(pointKey(p.path[0]));
  }

  if (!tips.size) return;

  for (const layer of drawing.layers) {
    if (layer.off || layer.frozen || (layer.plot === false && !options.drawNoPlot))
      names.delete(layerKey(layer.name));
  }

  for (const e of drawing.entities) {
    if (!names.has(layerKey(e.layer))) continue;

    if (e.kind === "line" && (tips.has(pointKey(e.from)) || tips.has(pointKey(e.to))))
      throw decline;

    if (
      e.kind === "polyline" &&
      !e.closed &&
      !e.bulges?.some((b) => written(b) !== 0) &&
      e.points.some((p) => tips.has(pointKey(p)))
    )
      throw decline;
  }
}

// Validate the whole reply before predeclaring even the first layer.
// The note, path and leader objects supplied to the builder retain the
// references the caller receives in the placement list.
function checked(plan, requests, options, standard) {
  const { placements, layers, actions, declarations = [] } = plan;

  if (
    !Array.isArray(placements) ||
    placements.length !== requests.length ||
    !Array.isArray(actions) ||
    !Array.isArray(layers) ||
    !layers.every(isString)
  )
    throw decline;

  if (!Array.isArray(declarations) || declarations.length > placements.length) throw decline;
  const defined = new Set();
  let previous = -1;

  for (const { index, at, to } of declarations) {
    if (
      !standard ||
      !Number.isInteger(index) ||
      index <= previous ||
      !requests[index] ||
      requests[index].kind === "label" ||
      ![at, to].every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))
    )
      throw decline;
    defined.add(index);
    previous = index;
  }

  let at = 0;
  const names = new Set();

  for (const [index, p] of placements.entries()) {
    if (!p || !isString(p.id)) throw decline;

    if (p.placed === false) {
      if (!isString(p.code) || !isString(p.reason)) throw decline;
      continue;
    }

    const a = actions[at++];

    if (
      p.placed !== true ||
      !a ||
      a.index !== index ||
      p.id !== requests[index]?.id ||
      !Array.isArray(p.text) ||
      !p.text.every(isString) ||
      !Array.isArray(p.note?.at)
    )
      throw decline;

    if (a.layer !== undefined) {
      if (!isString(a.layer)) throw decline;
      names.add(a.layer);
    }

    if (requests[index]?.kind === "label") {
      if (p.kind !== "label" || a.layer !== requests[index].layer) throw decline;

      if (a.kind !== "label" || !Array.isArray(p.corners)) throw decline;
    } else {
      if (
        !p.leader ||
        !Array.isArray(p.leader.at) ||
        !Array.isArray(p.leader.to) ||
        !Array.isArray(p.path) ||
        p.path.length < 2
      )
        throw decline;

      if (
        (standard && !defined.has(index)) ||
        p.kind !== undefined ||
        a.kind !== (options.as === "lines" ? "lines" : "leader") ||
        a.layer !== options.leaderLayer
      )
        throw decline;
      // A path shares its connection and tip with the returned leader.
      const { leader, path } = p;

      if (standard && requests[index].view !== undefined && !leader.view) throw decline;

      if (leader.view !== undefined) {
        const view = requests[index].view;

        if (!view || view.id !== leader.view.id || view.scale !== leader.view.scale) throw decline;
        leader.view = view;
      }

      const shaft = Array.isArray(leader.to[0]) ? leader.to[0] : [leader.to];

      for (const [i, point] of [...shaft, leader.at].entries()) {
        if (point[0] === path[i]?.[0] && point[1] === path[i]?.[1]) path[i] = point;
      }
    }

    if (a.kind !== "leader") {
      if (!a.note || a.note.value !== p.note.value || a.note.height !== p.note.height)
        throw decline;
      a.note.at = p.note.at;
    }
  }

  if (
    actions.length !== at ||
    names.size !== layers.length ||
    [...names].some((name, i) => name !== layers[i])
  )
    throw decline;

  return plan;
}

function applyPlan(d, { layers, actions, placements, declarations = [] }, requests) {
  // Style lookup can define a role and a scaled leader even in lines
  // mode, or when no position was free. Commit in input order, before
  // any layer callback, only once the full plan has passed validation.
  for (const { index, at, to } of declarations) {
    const { text, style, view } = requests[index];
    leaderAsDrawn(d, isString(text) ? [text] : text, { style, view, at, to });
  }

  for (const name of layers) d.layer(name);

  for (const { kind, index, note, layer } of actions) {
    const p = placements[index];

    if (kind === "leader") {
      d.leader(p.text, p.leader);
      continue;
    }

    const label = kind === "label";

    if (!label) drawNoteAsParagraph(d, note);
    const draw = label ? () => drawNoteAsParagraph(d, note, true) : () => d.polyline(p.path);

    if (layer === undefined) draw();
    else d.layer(layer, draw);
  }

  return placements;
}

export function markupAPI(call) {
  const sizes = new WeakMap();

  function run(request) {
    const input = readBytes(request, true);

    if (!input) throw decline;

    if (request.op === "draw") checkStyles(request);

    if (request.op === "edited" && request.drawn) {
      for (const piece of request.drawn.pieces) {
        if (piece.kind !== "fragments") continue;

        if (request.xref === undefined) distinctFragments(piece);
        else {
          for (const item of piece.fragments) {
            if (item.run?.xref === request.xref) distinctFragments(item.run);
          }
        }
      }
    }

    const result = requestBytes(
      call,
      "tsdraft_markup",
      input,
      Math.min(limit, Math.max(input.length, 4096)),
      limit,
    );

    if (!result) throw decline;

    return JSON.parse(decoder.decode(result)).value;
  }

  function picture(op, kept, change) {
    try {
      const request = inputFor(op, kept, change);

      if (op === "changes") {
        const read = get(change, "read");

        if (read !== undefined) {
          if (get(read, "format") !== READ_FORMAT) throw decline;

          if (!sizes.has(read)) {
            const values = run({ op: "sizes", read });

            if (
              !values ||
              Array.isArray(values) ||
              Object.getPrototypeOf(values) !== Object.prototype
            )
              throw decline;
            sizes.set(read, values);
          }

          request.sizes = sizes.get(read);
        }
      }

      const result = run(request);

      if (isString(result)) return result;
    } catch {
      // A non-data input or refused request still gets the original diagnostics.
    }

    return op === "edited" ? editedPicture(kept, change) : changesPicture(kept, change);
  }

  return {
    editedPicture: (kept, change) => picture("edited", kept, change),
    changesPicture: (kept, change) => picture("changes", kept, change),
    drawCallouts(d, read, callouts, options = {}) {
      let plan;

      try {
        const request = requestFor(d, read, callouts, options);
        plan = run(request);

        if (plan?.error !== undefined) {
          if (!isString(plan.message) || !["RangeError", "TypeError"].includes(plan.error))
            throw decline;
        } else {
          checked(plan, callouts, options, request.standard);
          checkTips(request, plan.placements);
        }
      } catch {
        return drawCallouts(d, read, callouts, options);
      }

      if (plan.error === "TypeError") throw new TypeError(plan.message);

      if (plan.error === "RangeError") throw new RangeError(plan.message);

      // A callback may have already drawn a note, or thrown after changing
      // a layer. Its exception must propagate without retrying the drawing.
      return applyPlan(d, plan, callouts);
    },
  };
}
