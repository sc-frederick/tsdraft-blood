// The preview computes its geometry, changes, counts and selections in
// Blood. On returning to a live edit, unchanged records retain their JS
// identity and the partial picture shares its entities with the full read.
import { canonicalHandle } from "../src/read/model.ts";
import { additionIds } from "../src/edit/replaced.ts";
import { leaderTargets } from "../src/picture-marks.ts";
import { isString, isObjectOrArray } from "../src/guards.ts";
import { plainBytes } from "./dwg-snapshot.mjs";
import { readSource } from "./imported.mjs";
import { outputBytes } from "./export-model.mjs";

const flags = new TextEncoder().encode('{"format":"edit-preview","live":true}');
const decoder = new TextDecoder("utf-8", { fatal: true });
const max = 64 * 1024 * 1024;
const sets = ["moved", "erased", "added", "blocks", "redrawn"];

function byHandle(records) {
  const index = new Map();

  for (const item of records) {
    if (isObjectOrArray(item) && isString(item.handle)) index.set(item.handle, item);
  }

  return index;
}

// Values are data snapshots here. Do not read a missing dictionary key
// from Object.prototype. A positional match is insufficient after erases.
function reconcile(before, after, links) {
  if (!isObjectOrArray(after) || !isObjectOrArray(before)) return after;
  let changed = false;

  if (Array.isArray(after)) {
    if (!Array.isArray(before)) return after;
    let indexed;

    for (let i = 0; i < after.length; i++) {
      const next = after[i];
      let prior = before[i];

      if (isObjectOrArray(next) && isString(next.handle) && next.handle !== prior?.handle) {
        indexed ??= byHandle(before);
        prior = indexed.get(links.origins.get(next.handle) ?? next.handle);
      }

      after[i] = reconcile(prior, next, links);

      if (!Object.is(after[i], before[i])) changed = true;
    }

    return changed || after.length !== before.length ? after : before;
  }

  if (Array.isArray(before)) return after;

  // An in-place replacement keeps its handle, but both the new entity
  // and the recounted definition are distinct records even if equal.
  if (isString(after.handle) && links.fresh.has(after.handle)) return after;

  for (const key of Object.keys(after)) {
    if (!Object.hasOwn(before, key)) {
      changed = true;
      continue;
    }

    const value = reconcile(before[key], after[key], links);
    after[key] = value;

    if (!Object.is(value, before[key])) changed = true;
  }

  for (const key of Object.keys(before)) {
    if (Object.hasOwn(after, key)) continue;

    if (before[key] !== undefined) changed = true;
    else
      Object.defineProperty(after, key, {
        value: undefined,
        enumerable: true,
        writable: true,
        configurable: true,
      });
  }

  // An attribute edit rebuilds the tag dictionary even when changing
  // one non-empty value to another. The layout and the insert share it.
  if (after.tags && isString(after.handle) && links.attributes.size) {
    const handle = canonicalHandle(after.handle);

    if (links.attributes.has(handle)) {
      let tags = links.attributes.get(handle);

      if (!tags) {
        tags = { ...after.tags };
        links.attributes.set(handle, tags);
      }

      after.tags = tags;
      changed = true;
    }
  }

  return changed ? after : before;
}

// A changed pen or text copies both dictionaries of a layer census, even
// if no counts differ. A move keeps the original layer record.
function touchedLayers(full, names) {
  if (!names) return full;
  const layers = { ...full.census.layers };

  for (const name of names) {
    if (!Object.hasOwn(layers, name)) continue;
    const row = layers[name];
    layers[name] = { ...row, kinds: { ...row.kinds }, lineweights: { ...row.lineweights } };
  }

  return { ...full, census: { ...full.census, layers } };
}

function partial(full, drawn, additions, name) {
  if (!full.entities) return full;
  const index = byHandle(full.entities);
  const entities = [];

  for (const entry of drawn.entities) {
    const item = index.get(entry.handle);

    if (!item) return;

    if (item.kind === "multileader" && item.mark?.name === name) {
      const target = additions.get(item.mark.id)?.entity.target;

      if (target !== undefined) leaderTargets.set(item, target);
    }

    entities.push(item);
  }

  return { ...full, census: drawn.census, entities };
}

function resultOf(data, read, edit) {
  const {
    origins,
    rows,
    fresh,
    active,
    attributes: handles,
    ...preview
  } = JSON.parse(decoder.decode(data));

  for (const key of sets) preview[key] = new Set(preview[key]);

  if (active === false) {
    preview.edited = read;
    preview.drawn = read;

    return preview;
  }

  const attributes = new Map();

  if (handles) {
    for (const handle of handles) attributes.set(handle, undefined);
  } else {
    for (const step of edit.statements) {
      if (step.kind === "change" && step.changes.attributes)
        attributes.set(canonicalHandle(step.handle), undefined);
    }
  }

  const links = {
    attributes,
    fresh: new Set(fresh),
    origins: new Map(Object.entries(origins ?? {})),
  };

  let edited = reconcile(read, preview.edited, links);

  // Applying an edit can leave every visible value equal, for example
  // when a move still reaches the attributes of a conflicted insert.
  if (edited === read && active) edited = { ...read };
  preview.edited = edited;

  if (edited === read && !preview.whole && !sets.some((key) => preview[key].size)) {
    preview.drawn = read;

    return preview;
  }

  if (rows && Object.keys(rows).length) {
    const changed = new Map(Object.entries(rows));
    const model = touchedLayers(edited.model, changed.get(""));
    const layouts = edited.layouts.map((layout) => touchedLayers(layout, changed.get(layout.name)));
    edited = { ...edited, model, layouts };
    preview.edited = edited;
  }

  const added = additionIds(edit);
  const model = partial(edited.model, preview.drawn.model, added, edit.name);

  const layouts = edited.layouts.map((layout, i) =>
    partial(layout, preview.drawn.layouts[i], added, edit.name),
  );

  if (!model || layouts.some((value) => !value)) return;

  preview.drawn = { ...edited, model, layouts };

  return preview;
}

export function previewAPI(call, reference) {
  function preview(read, edit) {
    const source = readSource(read, reference);
    const request = source && plainBytes(edit, max / 4);

    if (request) {
      const data = outputBytes(call, source, undefined, { format: "edit-preview" }, request, flags);

      if (data) return resultOf(data, read, edit);
    }
  }

  return {
    editedRead(read, edit) {
      return preview(read, edit)?.edited ?? reference.editedRead(read, edit);
    },
    editPreview(read, edit) {
      return preview(read, edit) ?? reference.editPreview(read, edit);
    },
    editPreviewJSON(read, edit) {
      if (!isString(read) || !isString(edit)) throw new TypeError("Expected read and edit JSON");
      const original = JSON.parse(read);
      const plan = JSON.parse(edit);

      if (
        read.length <= max &&
        edit.length <= max / 4 &&
        read.isWellFormed() &&
        edit.isWellFormed()
      ) {
        const data = outputBytes(call, read, undefined, { format: "edit-preview" }, edit, flags);
        const value = data && resultOf(data, original, plan);

        if (value) return value;
      }

      return reference.editPreview(original, plan);
    },
  };
}
