import { applied, seenFromBelow } from "../src/edit/transform.ts";
import { inkOf, mirroredAttachment, mirroredText, reverses } from "../src/edit/mirror.ts";
import {
  sameRun,
  stretchPlan,
  stretchApplied,
  stretchedEntity,
  transformOf,
} from "../src/edit/stretch.ts";
import { transformProblem } from "../src/edit/model.ts";
import { movedEntity } from "../src/edit/moved.ts";
import { uprightTurns } from "../src/edit/upright.ts";
import { indexRead } from "../src/edit/reach.ts";
import { byHandle, canonicalHandle, handleKey } from "../src/read/model.ts";
import { sheetShows, viewportToPaper } from "../src/read/questions.ts";
import { byName } from "../src/extents.ts";
import { layoutMtext } from "../src/read/mtext.ts";
import { layerKey } from "../src/layers.ts";
import { isObjectOrArray, isRecord, isString } from "../src/guards.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const decline = Symbol("transform fallback");
const methods = ["point", "vector", "direction", "degrees", "radians", "size"];

const reference = {
  applied,
  seenFromBelow,
  mirroredAttachment,
  mirroredText,
  reverses,
  uprightTurns,
  sameRun,
  stretchPlan,
  stretchApplied,
  stretchedEntity,
  transformOf,
  movedEntity,
  transformProblem,
};

function get(value, key) {
  if (!isObjectOrArray(value) || isProxy?.(value)) throw decline;
  const d = Object.getOwnPropertyDescriptor(value, key);

  if (!d) {
    if (key in value) throw decline;

    return;
  }

  if (!("value" in d)) throw decline;

  return d.value;
}

function pick(value, keys) {
  const out = {};

  for (const key of keys.split(" ")) {
    if (!key) continue;
    const item = get(value, key);

    if (item !== undefined) out[key] = item;
  }

  return out;
}

function list(values, fn) {
  if (
    isProxy?.(values) ||
    !Array.isArray(values) ||
    Object.getPrototypeOf(values) !== Array.prototype ||
    Object.hasOwn(values, Symbol.iterator) ||
    Object.hasOwn(values, "map") ||
    values.length > 500000
  )
    throw decline;
  const out = [];

  for (let i = 0; i < values.length; i++) out.push(fn(get(values, i)));

  return out;
}

function validPoint(v) {
  return (
    !isProxy?.(v) &&
    Array.isArray(v) &&
    v.length === 2 &&
    Number.isFinite(get(v, 0)) &&
    Number.isFinite(get(v, 1))
  );
}

// Values outside the Transform type must still receive the same diagnostic.
// Unknown properties matter only by name, regardless of their contents.
function validated(t) {
  if (isProxy?.(t)) throw decline;

  if (!isRecord(t)) return null;
  const out = Object.create(null);

  for (const key in t) {
    if (!["about", "by", "scale", "rotate", "mirror"].includes(key)) {
      out[key] = null;

      return out;
    }
  }

  for (const key of ["mirror", "by", "about", "rotate", "scale"]) {
    const v = get(t, key);

    if (v === undefined) continue;

    const valid =
      key === "mirror"
        ? !isProxy?.(v) &&
          Array.isArray(v) &&
          v.length === 2 &&
          validPoint(get(v, 0)) &&
          validPoint(get(v, 1))
        : key === "by" || key === "about"
          ? validPoint(v)
          : Number.isFinite(v);

    out[key] = valid ? v : null;
  }

  return out;
}

function parameters(t) {
  const n = pick(t, get(t, "mirror") === undefined ? "by about rotate scale" : "by mirror");

  for (const key of ["by", "about"]) if (n[key] !== undefined && !validPoint(n[key])) throw decline;

  for (const key of ["rotate", "scale"])
    if (n[key] !== undefined && !Number.isFinite(n[key])) throw decline;

  return n;
}

const fields = {
  line: "from to",
  polyline: "points width widths bulges",
  circle: "center radius",
  arc: "center radius start end",
  point: "at rotation",
  ellipse: "center majorAxis startParameter endParameter",
  spline: "controlPoints fitPoints knots knotSpacing startTangent endTangent",
  text: "at stored alignAt height rotation",
  insert: "at scale rotation",
  mtext: "at height width rotation attachment",
  dimension: "from to line textAt type angle",
  "radial-dimension": "center point start jog textAt",
  "angular-dimension": "vertex from to first second at textAt",
  "arc-length-dimension": "center at textAt",
  "ordinate-dimension": "origin feature leaderEnd textAt",
  multileader:
    "shafts at direction landing textAt width textDirection boxHeight landingGap textHeight arrowSize",
  leader: "points horizontal",
  solid: "points",
  wipeout: "points",
  "ole-frame": "corners",
  image: "at u v clip",
  underlay: "at scale rotation clip",
  hatch: "patternAngle patternScale",
  table: "at direction",
};

function shared(value, key, keys) {
  const item = get(value, key);

  if (item !== undefined) return pick(item, keys);
}

function textPlacement(e, mirror) {
  if (!mirror) return pick(e, fields.text);
  const ink = mirror.ink(get(e, "handle"));

  if (ink === undefined) return {};

  return {
    ...pick(e, "alignAt align valign rotation backward upsideDown"),
    ink: pick(ink, "along up start"),
  };
}

function geometry(e, mirror) {
  const kind = get(e, "kind");

  if (!isString(kind)) throw decline;

  if (kind === "text") return { kind, ...textPlacement(e, mirror) };
  const out = { kind, ...pick(e, Object.hasOwn(fields, kind) ? fields[kind] : "") };

  if (kind === "insert") {
    const attrs = get(e, "attributes");

    if (attrs !== undefined)
      out.attributes = list(attrs, (a) => {
        const p = textPlacement(a, mirror);

        if (!mirror) p.paragraph = shared(a, "paragraph", "at height width rotation");

        return p;
      });
  } else if (!mirror && kind === "mtext")
    out.columns = shared(e, "columns", "height heights gutter");
  else if (!mirror && kind === "multileader") {
    out.roots = list(get(e, "roots"), (r) => pick(r, "at direction landing shafts"));
    out.text = get(e, "text") === "" ? "" : "present";
    out.block = shared(e, "block", "at scale rotation");
  } else if (!mirror && kind === "hatch") {
    out.loops = list(get(e, "loops"), (l) => pick(l, "points"));
    const lines = get(e, "patternLines");

    if (lines !== undefined)
      out.patternLines = list(lines, (l) => pick(l, "angle base offset dashes"));
    out.gradient = shared(e, "gradient", "angle");
  }

  return out;
}

function patch(source, delta) {
  if (delta === null) return source;

  if (delta === false) return;
  const out = { ...source };

  for (const [key, value] of Object.entries(delta)) {
    if (
      (key === "rotation" && source.kind === "point") ||
      (key === "angle" && source.kind === "dimension")
    )
      delete out[key];

    if (value === null) delete out[key];
    else if (["loops", "patternLines", "attributes", "roots"].includes(key))
      out[key] = value.map((p, i) => patch(source[key][i], p));
    else if (key === "columns" && value.heights !== undefined) out[key] = value;
    else if (["columns", "paragraph", "block", "gradient"].includes(key))
      out[key] = patch(source[key], value);
    else out[key] = value;
  }

  if (delta.startFrom === "file") out.stored = out.at;

  return out;
}

const stretchFields = {
  line: "from to",
  polyline: "points closed bulges",
  solid: "points",
  circle: "center",
  arc: "center radius start end",
  point: "at",
  insert: "at",
  mtext: "at",
  text: "align alignAt stored",
  dimension:
    "from to line textAt type angle placed text textBelow overrides layer style color trueColor alpha linetype lineweight linetypeScale",
};

function row(e, space, vertices = false) {
  const kind = get(e, "kind");

  if (!isString(kind)) throw decline;

  const keys = vertices
    ? "closed points heavy widths bulges"
    : Object.hasOwn(stretchFields, kind)
      ? stretchFields[kind]
      : "";

  const entry = { kind, ...pick(e, keys) };

  // Let malformed records fail where the reference reads them. A missing
  // point must never turn into a stretch at the origin.
  if (!vertices) {
    let required = [];

    if (kind === "line") required = ["from", "to"];
    else if (kind === "dimension") required = ["from", "to", "line", "textAt"];
    else if (kind === "arc" || kind === "circle") required = ["center"];
    else if (["point", "insert", "mtext"].includes(kind)) required = ["at"];
    else if (kind === "text") {
      if (entry.alignAt !== undefined) required.push("alignAt");

      if (entry.alignAt === undefined || entry.align === "aligned" || entry.align === "fit")
        required.push("stored");
    }

    for (const key of required) if (!validPoint(entry[key])) throw decline;
  }

  if (!vertices && kind === "hatch") {
    entry.loops = list(get(e, "loops"), (l) => {
      const value = pick(l, "points bulges");
      const edges = get(l, "edges");

      if (edges !== undefined) value.edges = list(edges, (edge) => pick(edge, "kind"));

      return value;
    });
  }

  if (!vertices && kind === "dimension")
    return { e: entry, space: get(space, "kind"), name: get(space, "name") };

  return { e: entry };
}

function plans(edit, index, run) {
  const seen = new Set();

  const groups = [],
    sources = [];

  const map = get(index, "byHandle");

  if (isProxy?.(map) || !(map instanceof Map) || map.get !== Map.prototype.get) throw decline;
  const statements = get(edit, "statements");

  if (isProxy?.(statements) || !Array.isArray(statements) || Object.hasOwn(statements, "forEach"))
    throw decline;

  for (let statement = 0; statement < statements.length; statement++) {
    const s = get(statements, statement);
    const kind = get(s, "kind");

    if (kind !== "vertices" && kind !== "stretch") continue;
    const vertices = kind === "vertices";

    const handles = vertices
      ? [canonicalHandle(get(s, "handle"))]
      : list(get(s, "handles"), canonicalHandle);

    const rows = [];

    for (const handle of handles) {
      if (seen.has(handle)) continue;
      const at = map.get(handle);

      if (!at || get(at, "kind") !== "entity") continue;
      seen.add(handle);
      const entity = get(at, "entity");
      rows.push(row(entity, vertices ? undefined : get(at, "space"), vertices));
      sources.push({ statement, handle, entity });
    }

    if (rows.length)
      groups.push({ kind, rows, ...pick(s, vertices ? "points bulges" : "window by") });
  }

  const results = run(13, groups);

  const moved = new Map(),
    repointed = new Map(),
    refused = new Map(),
    kept = new Map();

  for (const [i, made] of results.entries()) {
    const { statement, handle, entity } = sources[i];
    const key = statement + ":" + handle;

    if (made === "move") moved.set(handle, statement);
    else if (made === "none") kept.set(key, "no point of it is in the window");
    else if (isString(made)) refused.set(key, made);
    else repointed.set(handle, { statement, entity: patch(entity, made) });
  }

  return { moved, repointed, refused, kept };
}

// Keep the sheet query and the read's handle/style indexes on the host.
// Neither the geometry outside the viewport nor the read crosses the ABI.
function upright(read, { viewport, twist }, run) {
  const key = handleKey(viewport);
  const empty = () => run(15, { viewport });

  if (key === undefined) return empty();
  const handles = indexRead(read).byHandle;

  for (const layout of read.layouts) {
    const found = layout.viewports.find((v) => handleKey(v.handle) === key);

    if (!found) continue;
    const view = twist === undefined ? found : { ...found, twist };
    const map = viewportToPaper(view);

    if (!map.every(Number.isFinite)) return empty();

    if (!run(14, { map, center: view.center, viewCenter: view.viewCenter })) return [];
    const sheet = { ...layout, viewports: [view] };
    const shown = sheetShows({ ...read, layouts: [sheet] }, sheet.name);
    const styles = byName(read.textStyles);

    const notes = [],
      ids = [];

    for (const item of shown?.entities ?? []) {
      if (item.viewport === undefined || item.handle === undefined) continue;
      const entry = byHandle(handles, item.handle);

      if (entry?.kind !== "entity" || entry.space.kind !== "model") continue;
      const e = entry.entity;

      if (e.kind === "text")
        notes.push({
          rotation: e.rotation,
          backward: e.backward,
          upsideDown: e.upsideDown,
          box: item.box,
        });
      else if (e.kind === "mtext")
        notes.push({
          rotation: e.rotation,
          at: e.at,
          width: e.width,
          frame: layoutMtext(e, styles.get(layerKey(e.style))).frame,
        });
      else continue;
      ids.push(item.handle);
    }

    return run(15, { notes, map, twist: view.twist }).map(([i, transform]) => ({
      handle: ids[i],
      transform,
    }));
  }

  return empty();
}

export function transformAPI(call) {
  const states = new WeakMap(),
    cache = new WeakMap();

  const none = { kind: "none" },
    move = { kind: "move" };

  function run(op, value) {
    // Per-point calls only hold a transform and a coordinate. Give the
    // snapshot a small buffer even for large batches of individual calls.
    const body = op === 5 || value === null ? plainBytes(value, 2048) : readBytes(value, true);

    if (!body || body.length > 33554432) throw decline;
    const input = new Uint8Array(body.length + 1);
    input[0] = op;
    input.set(body, 1);

    const reply = requestBytes(
      call,
      "tsdraft_transform",
      input,
      Math.min(2 << 20, 256 + body.length * 2),
      64 << 20,
    );

    if (!reply?.length) throw decline;

    return JSON.parse(decoder.decode(reply)).value;
  }

  function state(t) {
    const held = states.get(t);

    if (!held) throw decline;

    for (const key of methods) if (get(t, key) !== held.methods[key]) throw decline;

    for (const key of ["mirror", "identity", "scale", "rotate"])
      if (!Object.is(get(t, key), held.api[key])) throw decline;

    return held;
  }

  function prepare(op, n, ink, window, custom = false) {
    const made = run(op, n);

    if (!made) return;
    const { line, moves, ...info } = made;

    if (op !== 2) {
      info.about = n.mirror?.[0] ?? n.about ?? info.about;
      info.by = n.by ?? info.by;
    }

    const mirror = line
      ? { line: op === 2 ? line : n.mirror, ink: ink === undefined ? () => undefined : ink }
      : undefined;

    const params = { ...info, moves, mirror: !!mirror, ...(window !== undefined && { window }) };

    const fallback = () =>
      window
        ? stretchApplied(window, info.by)
        : applied(mirror ? { by: info.by, mirror: mirror.line } : info, ink);

    const functions = {};

    for (const method of methods) {
      functions[method] = (v) => {
        try {
          return run(5, { t: params, method, v });
        } catch (error) {
          if (error !== decline) throw error;

          return fallback()[method](v);
        }
      };
    }

    if (mirror) functions.vector = functions.direction;
    const result = { ...info, ...functions, ...(mirror && { mirror }) };
    states.set(result, {
      methods: functions,
      params,
      api: { ...info, mirror },
      ink: mirror?.ink,
      custom,
    });

    return result;
  }

  const api = {
    applied(t, ink) {
      return prepare(1, parameters(t), ink, undefined, ink !== undefined);
    },
    seenFromBelow(t) {
      const m = get(t, "mirror");
      const n = m ? { by: get(t, "by"), mirror: get(m, "line") } : pick(t, "by about rotate scale");

      return prepare(2, n, m && get(m, "ink"), undefined, states.get(t)?.custom ?? true);
    },
    stretchApplied(window, by) {
      if (window === undefined) throw decline;

      return prepare(3, parameters({ by }), undefined, window);
    },
    transformOf(s, read) {
      const kind = get(s, "kind");

      if (kind === "move" || kind === "copy") {
        const n = parameters(get(s, "transform"));

        return prepare(4, { ...n, kind }, read === undefined ? undefined : inkOf(read));
      }

      return prepare(
        4,
        kind === "stretch" ? { ...parameters({ by: get(s, "by") }), kind } : { kind },
      );
    },
    mirroredAttachment(attachment, reverse) {
      return run(6, { attachment, reverse: !!reverse });
    },
    reverses(angle, t) {
      return run(7, { angle, t: state(t).params });
    },
    mirroredText(p, t) {
      const n = pick(p, "start alignAt rotation align valign backward upsideDown");
      n.ink = pick(get(p, "ink"), "up along");

      return run(8, { p: n, t: state(t).params });
    },
    transformProblem(t) {
      return run(9, validated(t)) || undefined;
    },
    movedEntity(e, t) {
      if (get(t, "identity")) {
        run(10, { identity: true });

        return e;
      }

      const held = state(t);
      const m = held.api.mirror;

      // Let the host run arbitrary callbacks in exactly their original
      // order. A request retry must never call an ink supplier twice.
      if (
        m &&
        ["insert", "text"].includes(get(e, "kind")) &&
        (held.custom || get(m, "ink") !== held.ink)
      )
        throw decline;

      return patch(e, run(10, { e: geometry(e, m), t: held.params }));
    },
    sameRun(loop, boundary) {
      return run(11, {
        loop: pick(loop, "points bulges"),
        boundary: pick(boundary, "points bulges closed"),
      });
    },
    stretchedEntity(e, window, by, space) {
      const made = run(12, { ...row(e, space), window, by });

      if (made === "move") return move;

      if (made === "none") return none;

      return isString(made)
        ? { kind: "refused", why: made }
        : { kind: "points", entity: patch(e, made) };
    },
    stretchPlan(edit, index) {
      const held = cache.get(edit)?.get(index);

      if (held) return held;
      const plan = plans(edit, index, run);

      if (!cache.has(edit)) cache.set(edit, new WeakMap());
      cache.get(edit).set(index, plan);

      return plan;
    },
    uprightTurns(read, options) {
      return upright(read, options, run);
    },
  };

  return Object.fromEntries(
    Object.entries(api).map(([key, fn]) => [
      key,
      (...args) => {
        try {
          return fn(...args);
        } catch (error) {
          if (error !== decline) throw error;

          return reference[key](...args);
        }
      },
    ]),
  );
}
