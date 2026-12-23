// The host owns live drawing objects, callbacks and statement provenance.
// Revision decisions, including all deferred geometry, go through one ABI.
import { isFunction, isObjectOrArray, isPlainRecord, isRecord } from "../src/guards.ts";
import { revisionKit as referenceKit } from "../src/edit/revision.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const limit = 64 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

// A declined request may arrive after successful calls. Restore the kit's
// private state from accepted declarations only. No edit, route, hold,
// read, statement or drawing callback runs a second time.
function resume(c, history, done, outlines, pending) {
  const refused = Symbol("restoring a refused row");
  let restoring = true;
  let source;
  const inert = { build: () => ({ entities: [] }), layer() {} };
  let skipped = 0;
  let revision;

  const context = {
    read() {
      if (restoring) return source;

      if (!pending) return c.read();
      const value = pending.read;
      pending = undefined;

      return value;
    },
    drawing: (layout) => (restoring || skipped++ < done ? inert : c.drawing(layout)),
    count: () => (restoring ? 0 : pending ? pending.from : c.count()),
    hold: (method) => (restoring ? undefined : pending ? pending.site : c.hold(method)),
    recall: (...args) => {
      if (!restoring) c.recall(...args);
    },
    change: (...args) => {
      if (!restoring) c.change(...args);
    },
    row: (...args) => {
      if (!restoring) c.row(...args);
    },
    fail(message) {
      if (restoring) throw refused;
      pending = undefined;

      return c.fail(message);
    },
  };

  const kit = referenceKit(context);
  let used = 0;

  for (const step of history) {
    source = step.read;

    if (step.op === "revision") revision = kit.revision(step.value);
    else if (step.op === "row") {
      // A failed copy still reserved the row. Restore that reservation,
      // leaving all of the already drawn pieces in their original space.
      try {
        revision.row(step.where);
      } catch (error) {
        if (error !== refused) throw error;
      }
    } else if (step.op === "cloud") {
      const { route, ...options } = step.options;

      if (route)
        options.route = (target) => (used < outlines.length ? outlines[used++] : route(target));
      kit.cloud(step.around, options);
    } else kit.delta(step.at, step.options);
  }

  restoring = false;

  return { kit, revision };
}

function paint(d, copy) {
  d.layer(copy.layer, () => d[copy.method](...copy.args));
}

export function revisionKitAPI(call) {
  function send(request, fail) {
    const input = readBytes(request, true);

    if (!input) return;

    // A reader may have associated non-JSON metrics with a style.
    for (const r of [request.read, request.after]) {
      if (r && !readBytes({ textStyles: r.textStyles, dimensionStyles: r.dimensionStyles }, true))
        return;
    }

    const bytes = requestBytes(
      call,
      "tsdraft_revision_kit",
      input,
      Math.min(input.length + 512, 65536),
      limit,
    );

    if (!bytes) return;
    const reply = JSON.parse(decoder.decode(bytes));

    if (reply.problem !== undefined) return fail(reply.problem);

    return reply;
  }

  function revisionKit(c) {
    const asked = [];
    const history = [];
    const ids = [];
    const written = [];
    const statements = [];
    const rowAdditions = [];
    let current;
    let layer;
    let fallback;
    let done = 0;
    const outlines = [];
    const host = (pending) => (fallback ??= resume(c, history, done, outlines, pending));
    const run = (op, fields) => send({ op, current, ...fields }, (message) => c.fail(message));

    function revision(value) {
      const made = !fallback && run("revision", { value });

      if (!made) {
        const live = host();
        live.revision = live.kit.revision(value);

        return live.revision;
      }

      current = value;
      history.push({ op: "revision", value });

      return { number: made.number, cloud, delta, row };
    }

    function cloud(around, options = {}) {
      if (fallback) return fallback.kit.cloud(around, options);
      const read = current === undefined ? undefined : c.read();

      if (isProxy?.(options) || isProxy?.(around)) return host({ read }).kit.cloud(around, options);
      let route;
      let settings = options;

      if (isPlainRecord(options)) {
        ({ route, ...settings } = options);
      }

      const made = run("cloud", {
        read,
        around,
        options: settings,
        layer,
        count: ids.length,
        badRoute: route !== undefined && !isFunction(route),
      });

      if (!made) return host({ read }).kit.cloud(around, options);
      layer = made.layer;
      const id = made.id;
      ids.push(id);
      asked.push({ op: "plans", ask: made.ask, options: settings, route, id });
      history.push({ op: "cloud", read, around: structuredClone(around), options: { ...options } });

      return { id };
    }

    function delta(at, options = {}) {
      if (fallback) return fallback.kit.delta(at, options);

      if (isProxy?.(options) || isProxy?.(at)) return host().kit.delta(at, options);

      // The reader can throw. Check that the call reaches the read before invoking it.
      const read =
        current !== undefined && isRecord(options) && isObjectOrArray(at) ? c.read() : undefined;

      const made = run("delta", { read, at, options, layer, ids });

      if (!made) return host(read === undefined ? undefined : { read }).kit.delta(at, options);
      layer = made.layer;
      const request = { at, options: { ...options } };
      asked.push({ op: "insert", ...request });
      history.push({ op: "delta", read, ...request });
    }

    function draw(what, fn) {
      try {
        fn();
      } catch (error) {
        c.fail(what + ": " + (error instanceof Error ? error.message : "refused"));
      }
    }

    function row(where) {
      if (fallback) return fallback.revision.row(where);
      const site = c.hold(row);
      const from = c.count();
      const read = c.read();
      const made = run("row", { read, where, written, nativeRow: !!c.applyRow });

      if (!made) return host({ read, site, from }).revision.row(where);
      written.push(made.key);
      history.push({ op: "row", read, where: structuredClone(where) });

      if (made.handle !== undefined) c.change(made.handle, made.attributes);
      else {
        const d = c.drawing(made.layout);
        const first = d.build().entities.length;

        if (made.refusal) c.fail(made.refusal);

        if (made.copies) {
          for (const copy of made.copies) {
            if (copy.problem) c.fail(copy.problem);
            draw("row", () => paint(d, copy));
          }
        } else if (made.plan) c.applyRow(made.plan, site, paint);
        else {
          const grid =
            made.layout === undefined ? where.grid : { ...where.grid, layout: made.layout };

          made.row.cells = made.row.cells.map((value) => (value === null ? undefined : value));
          c.row(grid, made.row);
        }

        const end = d.build().entities.length;

        for (let i = first; i < end; i++) rowAdditions.push(made.place + i);
      }

      for (let i = from; i < c.count(); i++) statements.push(i);
      c.recall(from, site);
    }

    function finish(after, changes) {
      if (fallback) return fallback.kit.finish(after, changes);

      if (!asked.length) return;
      const now = after();
      const restore = () => host().kit.finish(() => now, changes);
      const drawn = [];
      let count = 0;

      for (const item of asked) {
        const read = c.read();
        const base = { read, after: now === read ? undefined : now, options: item.options };

        if (item.op === "plans") {
          const made = run("plans", { ...base, id: item.id, ask: item.ask, statements: changes });

          if (!made) return restore();

          for (const plan of made.plans) {
            const { target, scale, extent, id } = plan;
            const { layout, arc } = target;
            const route = item.route;
            const outline = route ? route({ ...target, read: now }) : plan.outline;

            if (route) outlines.push(outline);

            if (!Array.isArray(outline) || outline.length < 3) c.fail(plan.empty);
            const d = c.drawing(layout);
            draw("cloud", () => d.layer(layer, () => d.cloud(outline, { arc, id })));
            done++;

            if (extent && !run("outline", { target, outline, extent })) return restore();
            drawn.push({ id: item.id, layout, outline, scale });
          }
        } else {
          const made = run("insert", { ...base, at: item.at, drawn, count: ++count });

          if (!made) return restore();
          const d = c.drawing(made.layout);
          draw("delta", () => d.layer(layer, () => d.insert(made.block, made.point, made.options)));
          done++;
        }
      }
    }

    function record() {
      const extra = fallback?.kit.record();

      if (!extra && !current) return;
      const own = statements.concat(extra?.statements ?? []);
      const places = rowAdditions.concat(extra?.rowAdditions ?? []);

      return {
        number: extra?.number ?? current.number,
        ...(own.length && { statements: own }),
        ...(places.length && { rowAdditions: places }),
      };
    }

    return { revision, cloud, delta, finish, record };
  }

  return { revisionKit };
}
