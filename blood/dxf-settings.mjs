// The options of a DXF read as Blood takes them. Each is read as the host's
// reader reads it: a flag counts only when it is true or false, another key
// says nothing, and what is wrong with `only` or `blocks` is Blood's to say.
import { isNumber, isObjectOrArray, isString } from "../src/guards.ts";

const mostBlocks = 6000;
const mostParts = 1024;
const text = JSON.stringify;

// JSON has no -0 through stringify, and the read gives an area's corners back.
const number = (n) => (Object.is(n, -0) ? "-0" : String(n));

// Blood's text holds no half of a surrogate pair, and no layout's name has one.
const layout = (name) =>
  !isString(name) ? "null" : name.isWellFormed() ? text(name) : text({ spelled: text(name) });

function area(value) {
  const [a, b] = Array.isArray(value) ? value : [];
  const numbers = Array.isArray(a) && Array.isArray(b) ? [a[0], a[1], b[0], b[1]] : [];

  if (numbers.length !== 4 || !numbers.every((n) => isNumber(n) && Number.isFinite(n)))
    return "null";
  const [x0, y0, x1, y1] = numbers.map(number);

  return `[[${x0},${y0}],[${x1},${y1}]]`;
}

function list(values, item, most) {
  if (values === undefined || values === null) return "null";

  if (!Array.isArray(values)) return "0";

  // One past the most is enough to be told of it.
  return `[${Array.from(values.slice(0, most + 1), item).join()}]`;
}

const part = (only) =>
  !isObjectOrArray(only) || Array.isArray(only)
    ? "null"
    : `{"layouts":${list(only.layouts, layout, mostParts)},"areas":${list(only.areas, area, mostParts)}}`;

const block = (handle) => (isString(handle) ? text(handle.toWellFormed()) : "null");

/** The settings an import reads, each as JSON. */
export function dxfSettings(options) {
  const settings = {};
  const geometry = options.geometry === true;
  const only = geometry ? options.only : undefined;

  if (geometry) {
    settings.geometry = "true";

    if (options.olePictures === true) settings.olePictures = "true";

    if (options.oleObjects === true) settings.oleObjects = "true";
  }

  if (options.fieldText === false) settings.fieldText = "false";
  const blocks = options.blocks;

  if (blocks !== undefined) settings.blocks = list(blocks ?? 0, block, mostBlocks);

  if (only !== undefined) settings.only = part(only);

  return settings;
}

export const settingsText = (settings) =>
  `{${Object.entries(settings)
    .map(([key, value]) => `"${key}":${value}`)
    .join()}}`;
