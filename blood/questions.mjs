// A question takes a DrawingRead and its own request. Only data records
// cross the boundary. A file font or a live frame object needs the host.
import {
  nearPoint,
  sheetShows,
  spaceShows,
  xrefAreas,
  QUESTION_LIMITS,
} from "../src/read/questions.ts";
import { isPlainRecord } from "../src/guards.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const limit = 64 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

// The enclosing record was already checked for getters and cycles. Check
// each attached read for non-JSON metrics as we do for the host.
function plainRefs(refs, budget = { left: 256 }) {
  if (!refs) return true;

  for (const value of Object.values(refs)) {
    if (--budget.left < 0 || !value || !readBytes(value.read ?? value, true)) return false;

    if (value.read && !plainRefs(value.xrefs, budget)) return false;
  }

  return true;
}

// A frame is the one part of an answer that points into the caller's
// read. A handle alone can be missing or repeated in another attachment.
// Ambiguous matches stay with the reference walker.
function restoreFrames(entities, read, refs) {
  if (!entities.some((e) => e.object)) return true;
  const objects = new Map();

  function key(e) {
    const { kind, classId, linked, source } = e.object;

    return JSON.stringify([e.handle, kind, classId, linked, source]);
  }

  function visit(file, children) {
    for (const space of [file.model, ...file.layouts, ...file.blocks]) {
      for (const e of space.entities ?? []) {
        if (e.kind !== "ole-frame" || !e.object) continue;
        const id = key(e);
        objects.set(id, objects.has(id) && objects.get(id) !== e.object ? undefined : e.object);
      }
    }

    for (const value of Object.values(children ?? {}))
      visit(value.read ?? value, value.read ? value.xrefs : undefined);
  }

  visit(read, refs);

  for (const e of entities) {
    if (!e.object) continue;
    const original = objects.get(key(e));

    if (!original) return false;
    e.object = original;
  }

  return true;
}

export function questionsAPI(call) {
  function ask(read, fields, options = {}) {
    if (isProxy?.(options) || !isPlainRecord(options)) return;
    const request = readBytes({ ...options, ...fields }, true);

    if (!request || !plainRefs(options.xrefs)) return;
    const limits = options.limits;

    if (
      limits &&
      Object.keys(QUESTION_LIMITS).some(
        (key) =>
          Object.hasOwn(limits, key) &&
          (!Number.isSafeInteger(limits[key]) ||
            limits[key] < 0 ||
            limits[key] > QUESTION_LIMITS[key]),
      )
    )
      return;
    const source = readBytes(read, true);

    if (!source) return;
    const bytes = new Uint8Array(4 + request.length + source.length);
    new DataView(bytes.buffer).setUint32(0, request.length, true);
    bytes.set(request, 4);
    bytes.set(source, 4 + request.length);

    const data = requestBytes(
      call,
      "tsdraft_questions",
      bytes,
      Math.min(1024 * 1024, 8192 + source.length),
      limit,
    );

    if (!data) return;
    const answer = JSON.parse(decoder.decode(data));

    if (answer?.entities && !restoreFrames(answer.entities, read, options.xrefs)) return;

    return { answer: answer === null ? undefined : answer };
  }

  return {
    spaceShows(read, options) {
      const result = ask(read, { kind: "space" }, options);

      return result ? result.answer : spaceShows(read, options);
    },
    sheetShows(read, layout, options) {
      const result = ask(read, { kind: "sheet", layout }, options);

      return result ? result.answer : sheetShows(read, layout, options);
    },
    nearPoint(read, at, options) {
      const result = ask(read, { kind: "near", at }, options);

      return result ? result.answer : nearPoint(read, at, options);
    },
    xrefAreas(read, layout, xref) {
      const result = ask(read, { kind: "areas", layout, xref });

      return result ? result.answer : xrefAreas(read, layout, xref);
    },
  };
}
