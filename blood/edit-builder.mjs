// A live edit is built one call at a time. A callback can catch a refusal,
// inspect the read, change an input or start another build between calls.
// Never replay the callback, even if one argument needs host semantics.
import { holdCall } from "../src/callsite.ts";
import { fileOutsideText } from "../src/dimensions.ts";
import { createDrawingInFile } from "../src/drawing.ts";
import { isFunction, isNumber, isPlainRecord, isString } from "../src/guards.ts";
import { layerKey } from "../src/layers.ts";
import { withFace } from "../src/text-font.ts";
import { plotRatioProblem } from "../src/paper.ts";
import {
  additionsOf,
  canonicalHandle,
  copyTransform,
  copyEntityChanges,
  copyViewportChanges,
  EDIT_FORMAT,
  EDIT_LIMITS,
  EditError,
  lazyEditRead,
  recordStatementCalls,
  statementCall,
  stretchProblem,
  transformProblem,
  unitsOf,
  verticesProblem,
  workbookProblem,
} from "../src/edit/model.ts";
import {
  entityChangesProblem,
  layerChangesProblem,
  viewportChangesProblem,
  xrefChangesProblem,
} from "../src/edit/change-shape.ts";
import { editedRead as referenceEditedRead } from "../src/edit/edited.ts";
import { fileTables } from "../src/edit/file-tables.ts";
import { revisionKitAPI } from "./revision-kit.mjs";
import { drawCopy, rowPlan, SCHEDULE_LIMITS } from "../src/edit/schedule.ts";
import { recordEditSpace } from "../src/edit/spaces.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 32 * 1024 * 1024;

const tables = [
  "layers",
  "linetypes",
  "textStyles",
  "blocks",
  "dimensionStyles",
  "leaderStyles",
  "tableStyles",
  "patterns",
];

const advice =
  "Make the sheet a new drawing that attaches this file as an xref: d.xref and d.insert at [0, 0], then d.layout with its viewports";

// Inspect only data properties. A getter must run exactly when the host
// planner asks for it, even when a previous row or layout already matched.
function mapped(list, maximum, project) {
  if (
    isProxy?.(list) ||
    !Array.isArray(list) ||
    list.length > maximum ||
    Object.getPrototypeOf(list) !== Array.prototype
  )
    return;
  const out = [];

  for (let i = 0; i < list.length; i++) {
    const entry = Object.getOwnPropertyDescriptor(list, i);

    if (!entry || !("value" in entry) || isProxy?.(entry.value)) return;
    const value = project(entry.value);

    if (value === undefined) return;
    out.push(value);
  }

  return out;
}

function sheetNames(layouts) {
  if (isProxy?.(layouts) || !Array.isArray(layouts) || Object.hasOwn(layouts, "find")) return;

  return mapped(layouts, 200000, (sheet) => {
    if (!isPlainRecord(sheet) || !isString(sheet.name)) return;
    const { name, paperUnits } = sheet;

    return paperUnits === undefined ? { name } : { name, paperUnits };
  });
}

// Only an undefined live cell means "keep". A literal null must still
// reach the public row error. Do not elide unknown or undefined options.
function rowInput(read, where, given, options = {}) {
  if (isProxy?.(given) || isProxy?.(options) || !isPlainRecord(options)) return;
  let remaining = SCHEDULE_LIMITS.cells;

  function row(item) {
    if (!isPlainRecord(item)) return;

    const cells = mapped(item.cells, remaining, (value) =>
      value === undefined ? null : isString(value) ? value : undefined,
    );

    if (!cells) return;
    remaining -= cells.length;

    return { ...item, cells };
  }

  const rows = mapped(Array.isArray(given) ? given : [given], SCHEDULE_LIMITS.edges, row);

  if (!rows) return;

  if (options.revise !== undefined) {
    const revise = mapped(options.revise, SCHEDULE_LIMITS.cells, row);

    if (!revise) return;
    options = { ...options, revise };
  }

  const request = { op: "row", where, rows, options };

  if (!plainBytes(request)) return;
  // DrawingRead has optional undefined fields and non-JSON font metrics.
  const input = readBytes({ ...request, read }, true);

  if (!input || input.length > limit || !read) return;

  if (!readBytes({ textStyles: read.textStyles, dimensionStyles: read.dimensionStyles }, true))
    return;

  return input;
}

function paintRow(d, copy) {
  d.layer(copy.layer, () => d[copy.method](...copy.args));
}

function invoke(call, request, fail) {
  // Refuse a large list before enumerating even its first handle.
  const list = request.handles;

  if (
    list !== undefined &&
    (isProxy?.(list) || !Array.isArray(list) || list.length > EDIT_LIMITS.handles)
  )
    return;

  let input;

  if (request.op === "row")
    input = rowInput(request.read, request.where, request.rows, request.options);
  else if (request.op === "additions" || request.op === "fileTables")
    input = readBytes(request, true);
  else input = plainBytes(request, limit);

  if (!input || input.length > limit) return;

  const bytes = requestBytes(
    call,
    "tsdraft_edit_builder",
    input,
    Math.min(65536, input.length + 256),
    limit,
  );

  if (!bytes) return;
  const reply = JSON.parse(decoder.decode(bytes));

  if (reply.problem !== undefined) fail(reply.problem);

  return reply;
}

// A file block contributes its insertion base and attribute definitions,
// never its geometry. Leave custom array methods and accessors to fileTables
// so the callback observes exactly the same reads, in the same order.
export function editFileTables(call, read) {
  if (!isProxy || isProxy(read) || !isPlainRecord(read)) return;

  // Read only own fields until readBytes verifies Object.prototype.
  const own = (record, key) => (Object.hasOwn(record, key) ? record[key] : undefined);
  const list = own(read, "blocks");

  const blocks = mapped(list, 200000, (block) => {
    if (!isPlainRecord(block)) return;

    return {
      name: own(block, "name"),
      anonymous: own(block, "anonymous"),
      base: own(block, "base"),
      attributeDefinitions: own(block, "attributeDefinitions"),
    };
  });

  if (!blocks || Reflect.ownKeys(list).length !== blocks.length + 1) return;
  const textStyles = own(read, "textStyles");

  const reply = invoke(call, {
    op: "fileTables",
    read: {
      layers: own(read, "layers"),
      linetypes: own(read, "linetypes"),
      textStyles,
      dimensionStyles: own(read, "dimensionStyles"),
      leaderStyles: own(read, "leaderStyles") ?? [],
      tableStyles: own(read, "tableStyles"),
      blocks,
    },
  });

  if (!reply) return;
  const { tables: file, sources } = reply;
  file.aliases = new Map(file.aliases);
  file.undrawn = new Map(file.undrawn);

  // The new records get the same hidden associations as the live builder.
  // An index preserves the face even for distinct styles of the same name.
  for (const [i, style] of file.textStyles.entries()) withFace(style, textStyles[sources[i]]);

  for (const style of file.dimensionStyles)
    if (style.textFit === "outside") fileOutsideText.add(style);

  return file;
}

// The exceptional path for an accessor, proxy, non-finite value, explicit
// undefined or input outside the transport bounds. Validate in call order
// and delay the copy until after the stack has been captured.
function localStatement(request, fail, hold) {
  const { op } = request;

  const check = (why) => {
    if (why !== undefined) fail(op + ": " + why);
  };

  let handle;
  const handles = [];

  if (op === "layer" || op === "xref") {
    if (!isString(request.name) || !request.name.length || request.name.length > 255)
      fail(`${op}: the ${op}'s name is not 1 to 255 characters`);
  } else {
    const list = request.handles;

    if (!Array.isArray(list) || list.length > EDIT_LIMITS.handles)
      fail(`${op} takes a list of at most ${EDIT_LIMITS.handles} handles`);

    for (let i = 0; i < list.length; i++) {
      const h = list[i];

      if (!isString(h) || !/^[a-fA-F0-9]{1,16}$/.test(h))
        fail(`${op}: ${JSON.stringify(String(h).slice(0, 40))} is not a handle`);
      handles.push(canonicalHandle(h));
    }

    handle = handles[0];
  }

  const { changes, transform, stretch, vertices, name } = request;

  switch (op) {
    case "erase":
      hold();

      return { kind: op, handles };
    case "move":
    case "copy":
    case "mirror":
      check(
        op === "mirror" && transform.mirror === undefined
          ? "give the line to mirror across, two points apart"
          : transformProblem(transform),
      );
      hold();

      return { kind: op === "mirror" ? "move" : op, handles, transform: copyTransform(transform) };
    case "stretch": {
      check(stretchProblem(stretch));
      hold();
      const [a, b] = stretch.window;

      return {
        kind: op,
        handles,
        window: [
          [a[0], a[1]],
          [b[0], b[1]],
        ],
        by: [stretch.by[0], stretch.by[1]],
      };
    }

    case "vertices":
      check(verticesProblem(vertices));
      hold();

      return {
        kind: op,
        handle,
        points: vertices.points.map((p) => [p[0], p[1]]),
        ...(vertices.bulges !== undefined && { bulges: [...vertices.bulges] }),
      };
    case "change":
      check(entityChangesProblem(changes));
      hold();

      return { kind: op, handle, changes: copyEntityChanges(changes) };
    case "viewport":
      check(viewportChangesProblem(changes));
      hold();

      return { kind: op, handle, changes: copyViewportChanges(changes) };
    case "layer":
      check(layerChangesProblem(changes));
      hold();

      return { kind: op, name, changes: { ...changes } };
    case "xref":
      check(xrefChangesProblem(changes));
      hold();

      return { kind: op, name, changes: { path: changes.path } };
    default:
      throw new TypeError("Unknown edit operation");
  }
}

function additions(spaces, file, send) {
  const held = [];
  const definitions = [];
  const styles = [];
  const aliases = [...file.aliases.values()];
  const most = 200000;

  for (const table of tables) {
    if (table === "patterns") continue;

    if (held.length + file[table].length > most) return additionsOf(spaces, file);

    for (const item of file[table]) held.push([table, item.name]);
  }

  for (const { built } of spaces) {
    if (styles.length + built.entities.length > most) return additionsOf(spaces, file);

    for (const entity of built.entities) {
      if (isProxy?.(entity)) return additionsOf(spaces, file);
      const style = Object.getOwnPropertyDescriptor(entity, "style");

      if ((style && !("value" in style)) || (!style && "style" in entity))
        return additionsOf(spaces, file);
      styles.push(isString(style?.value) ? style.value : null);
    }

    for (const table of tables)
      for (const item of built[table] ?? []) {
        if (definitions.length >= most || isProxy?.(item)) return additionsOf(spaces, file);
        const name = Object.getOwnPropertyDescriptor(item, "name");

        if (!name || !("value" in name) || !isString(name.value)) return additionsOf(spaces, file);
        definitions.push([table, name.value, item]);
      }
  }

  const result = send({ op: "additions", held, definitions, styles, aliases });

  if (!result) return additionsOf(spaces, file);

  if (result.conflict !== undefined) throw new EditError(result.conflict);
  const standard = new Set(result.standard);
  const out = { model: [], layouts: {}, definitions: {} };
  let index = 0;

  for (const { built, key, name } of spaces) {
    const entities = built.entities.map((e) =>
      standard.has(index++) ? { ...e, style: "Standard" } : e,
    );

    if (key === "") out.model = entities;
    else out.layouts[name] = entities;
  }

  for (const [i, owner] of result.owners.entries()) {
    if (owner !== i) continue;
    const [table, , item] = definitions[i];
    (out.definitions[table] ??= []).push(item);
  }

  return out;
}

function header(source, send) {
  const file = source.file;
  const hash = source.sha256;

  // An exotic string-like object may supply its own toLowerCase().
  if (!isString(hash))
    return { format: EDIT_FORMAT, file, sha256: hash.toLowerCase(), name: source.name };
  const name = source.name;

  if (isString(file) && isString(name)) {
    const made = send({ op: "finish", file, sha256: hash, name });

    if (made) return made;
  }

  return { format: EDIT_FORMAT, file, sha256: hash.toLowerCase(), name };
}

export function editBuilderAPI(call, Builder, editedRead = referenceEditedRead) {
  const { revisionKit } = revisionKitAPI(call);

  function editDrawing(source, edit = () => {}) {
    return {
      source,
      ...(edit.length >= 3 && { takesXrefs: true }),
      build(read, xrefs = {}) {
        const statements = [];
        const calls = [];

        const fail = (message) => {
          throw new EditError(message, statements.length);
        };

        const send = (request) => invoke(call, request, fail);
        const ratio = source.ratio;

        if (!send({ op: "begin", ...(ratio !== undefined && { ratio }) }) && ratio !== undefined) {
          const problem = isNumber(ratio) ? plotRatioProblem(ratio) : "it is not a number";

          if (problem !== undefined) fail("ratio: " + problem);
        }

        let loaded;
        let file;
        const load = () => (loaded ??= isFunction(read) ? read() : read);
        const spaces = new Map();
        const layers = new Map();

        function drawing(layout) {
          const key = layout === undefined ? "" : layerKey(layout);
          const space = spaces.get(key);

          if (space) return space.d;
          const r = load();
          let units;
          let sheet;

          if (layout === undefined) {
            const given = source.units;
            const insunits = r.header.insunits ?? 0;

            const made =
              Number.isFinite(insunits) && (given === undefined || isString(given))
                ? send({ op: "model", insunits, ...(given !== undefined && { units: given }) })
                : undefined;

            units = made ? made.units : unitsOf({ header: { insunits } }, given, fail);
          } else {
            const layouts = r.layouts;

            // An accessor can return a different layout table on the
            // second lookup, after drawing creation. Keep both reads.
            const names =
              !isProxy?.(r) &&
              isPlainRecord(r) &&
              !isProxy?.(source) &&
              isPlainRecord(source) &&
              sheetNames(layouts);

            if (names) sheet = send({ op: "layout", name: layout, layouts: names });

            if (sheet) units = sheet.units;
            else {
              const found = layouts.find((l) => layerKey(l.name) === key);

              if (found === undefined)
                fail(
                  "layout: the file has no layout " +
                    JSON.stringify(layout) +
                    ", and an edit adds no layout",
                );
              units = found.paperUnits === 1 ? "mm" : "in";
            }
          }

          file ??= editFileTables(call, r) ?? fileTables(r);
          const d = createDrawingInFile({ units, standard: source.standard }, file, Builder);
          Object.defineProperty(d, "layout", {
            value: () => fail("layout: an edit adds no layout. " + advice),
          });

          if (layout !== undefined)
            Object.defineProperty(d, "viewport", {
              value: () => fail("viewport: an edit adds no viewport. " + advice),
            });
          recordEditSpace(d, {
            layout,
            ratio: isNumber(source.ratio) ? source.ratio : undefined,
            layers,
          });

          const name =
            layout === undefined
              ? ""
              : (sheet?.name ?? r.layouts.find((l) => layerKey(l.name) === key)?.name ?? layout);

          spaces.set(key, { name, d });

          return d;
        }

        function applyRow(plan, site, paint) {
          for (const statement of plan.statements) {
            calls.push(site);
            statements.push(statement);
          }

          if (plan.copies.length) {
            const d = drawing(plan.space);
            const styles = load().textStyles;

            for (const copy of plan.copies) {
              try {
                if (paint) paint(d, copy);
                else drawCopy(d, copy.entity, copy.by, copy.value, styles);
              } catch (error) {
                fail(
                  "row: " +
                    (paint ? copy.handle : copy.entity.handle) +
                    " is not copied: " +
                    (error instanceof Error ? error.message : "refused"),
                );
              }
            }
          }
        }

        const kit = revisionKit({
          applyRow,
          read: load,
          drawing,
          fail,
          count: () => statements.length,
          recall: (from, site) => {
            for (let i = from; i < calls.length; i++) calls[i] = site;
          },
          hold: holdCall,
          row: (where, row) => builder.row(where, row),
          change: (handle, attributes) => builder.change(handle, { attributes }),
        });

        const workbooks = [];
        const answered = new Set();

        function answer(entry) {
          const made = send({ op: "workbook", answers: [entry], count: workbooks.length });

          if (made) {
            const key = made.answer.file + "\0" + made.answer.handle;

            if (answered.has(key)) fail("an edit answers the same workbook frame twice");
            answered.add(key);
            workbooks.push(made.answer);
          } else {
            if (workbooks.length >= EDIT_LIMITS.workbooks)
              fail("an edit takes at most " + EDIT_LIMITS.workbooks + " workbook answers");
            const why = workbookProblem(entry, answered);

            if (why) fail(why);
            workbooks.push({ ...entry, handle: canonicalHandle(entry.handle) });
          }
        }

        function issue(request) {
          const made = send(request);
          const capture = () => calls.push(holdCall(builder[request.op]));

          if (made) capture();
          const statement = made ? made.statement : localStatement(request, fail, capture);
          statements.push(statement);

          if (statement.kind === "layer") {
            const key = made?.key ?? layerKey(statement.name);
            const changes = layers.get(key);

            if (changes) changes.push(statement.changes);
            else layers.set(key, [statement.changes]);
          }
        }

        const builder = {
          stale(frame, note) {
            answer({ file: frame?.file, handle: frame?.handle, status: "stale", note });
          },
          unchanged(frame) {
            answer({ file: frame?.file, handle: frame?.handle, status: "unchanged" });
          },
          revision: kit.revision,
          cloud: kit.cloud,
          delta: kit.delta,
          erase(...handles) {
            issue({ op: "erase", handles });
          },
          move(handles, transform) {
            issue({ op: "move", handles, transform });
          },
          mirror(handles, line) {
            issue({ op: "mirror", handles, transform: line === undefined ? {} : { mirror: line } });
          },
          copy(handles, transform) {
            issue({ op: "copy", handles, transform });
          },
          model(draw) {
            draw(drawing(undefined));
          },
          layout(name, draw) {
            if (!isString(name)) fail("layout takes the name of one of the file's layouts");
            draw(drawing(name));
          },
          stretch(handles, stretch) {
            issue({ op: "stretch", handles, stretch });
          },
          vertices(handle, vertices) {
            issue({ op: "vertices", handles: [handle], vertices });
          },
          change(handle, changes) {
            issue({ op: "change", handles: [handle], changes });
          },
          layer(name, changes) {
            issue({ op: "layer", name, changes });
          },
          xref(name, changes) {
            issue({ op: "xref", name, changes });
          },
          row(schedule, rows, options) {
            let plan;
            let native;

            try {
              const read = load();
              native = invoke(
                call,
                { op: "row", read, where: schedule, rows, options },
                (message) => {
                  throw new EditError(message);
                },
              );
              plan = native ?? rowPlan(read, schedule, rows, options);
            } catch (error) {
              fail(error instanceof Error ? "row: " + error.message : "row: refused");
            }

            applyRow(plan, holdCall(builder.row), native && paintRow);
          },
          viewport(handle, changes) {
            issue({ op: "viewport", handles: [handle], changes });
          },
        };

        edit(builder, isFunction(read) ? lazyEditRead(load) : read, xrefs);
        kit.finish(
          () =>
            statements.length === 0
              ? load()
              : editedRead(load(), {
                  format: EDIT_FORMAT,
                  file: source.file,
                  sha256: load().sha256,
                  name: source.name,
                  statements,
                }),
          statements,
        );
        recordStatementCalls(statements, calls);

        const added =
          spaces.size === 0
            ? undefined
            : additions(
                [...spaces].map(([key, { name, d }]) => ({ key, name, built: d.build() })),
                file,
                send,
              );

        const revision = kit.record();

        return {
          ...header(source, send),
          ...(source.units !== undefined && { units: source.units }),
          ...(source.sheets !== undefined && { sheets: [...source.sheets] }),
          ...(source.only !== undefined && { only: source.only }),
          ...(source.ratio !== undefined && { ratio: source.ratio }),
          statements,
          ...(added !== undefined && { additions: added }),
          ...(revision !== undefined && { revision }),
          ...(workbooks.length > 0 && { workbooks }),
        };
      },
    };
  }

  return { editDrawing, statementCall };
}
