// Copies of small drawings that each hold one undefined field.
import { isObjectOrArray } from "../src/guards.ts";

// Objects whose keys are the drawing's own names.
const named = new Set(["attributes", "fields"]);

/** Each object of a drawing with its path and its role: an entity's kind, or the field it is in. */
function* objects(value, role, path = []) {
  if (!isObjectOrArray(value)) return;

  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) yield* objects(item, role, [...path, i]);

    return;
  }

  if (named.has(role)) return;

  yield { value, role: value.kind ?? role, path };

  for (const [key, item] of Object.entries(value)) yield* objects(item, key, [...path, key]);
}

function without(drawing, path, field) {
  const copy = structuredClone(drawing);
  path.reduce((object, key) => object[key], copy)[field] = undefined;

  return copy;
}

/**
 * For each field that any object of a role has in these drawings, one copy where an object that
 * lacks it holds it as undefined, and one where it replaces a value.
 */
export function* undefinedCases(drawings) {
  const roles = new Map();

  for (const drawing of drawings) {
    for (const { value, role, path } of objects(drawing, "drawing")) {
      if (!roles.has(role)) roles.set(role, { places: [], fields: new Set() });
      const { places, fields } = roles.get(role);
      places.push({ drawing, value, path });

      for (const field of Object.keys(value)) fields.add(field);
    }
  }

  for (const [role, { places, fields }] of roles) {
    for (const field of fields) {
      for (const has of [false, true]) {
        const place = places.find(({ value }) => Object.hasOwn(value, field) === has);

        if (place === undefined) continue;
        const name = `${role}.${field} ${has ? "replaced" : "added"}`;
        yield [name, without(place.drawing, place.path, field)];
      }
    }
  }
}
