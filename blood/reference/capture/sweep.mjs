// Record what lint, toSVG and toDXF say of every wrong value in test/shape-sweep.ts that JSON can hold.
// blood/shape-sweep_tests.blood puts the same values in the same places.
import { archive, tsdraft } from "../save.mjs";
import { cases, HOLE, treeStandard } from "../../../test/shape-sweep.ts";

const { lint, toDXF, toSVG, BUILT_IN_STANDARD } = tsdraft;

/** The JSON of a value, with "+" for a field left out and undefined for what JSON can't hold. */
function written(value) {
  if (value === undefined) return "+";
  if (value === HOLE || typeof value === "bigint" || Number.isNaN(value)) return undefined;
  if (value === Infinity) return "1e999";
  if (Array.isArray(value) && value.length > 0 && !(0 in value)) return undefined;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

function put(drawing, path, text) {
  if (path.length === 0) return JSON.parse(text);
  const copy = JSON.parse(JSON.stringify(drawing));
  let parent = copy;
  for (const step of path.slice(0, -1)) parent = parent[step];
  if (text === "+") delete parent[path.at(-1)];
  else parent[path.at(-1)] = JSON.parse(text);
  return copy;
}

const intern = () => {
  const list = [];
  const at = new Map();
  return {
    list,
    add(value) {
      const key = JSON.stringify(value);
      if (!at.has(key)) at.set(key, list.push(value) - 1);
      return at.get(key);
    },
  };
};

const drawings = intern();
const values = intern();
const answers = intern();
const reports = intern();

const said = (diagnostics) =>
  reports.add(diagnostics.map((d) => `${d.severity} ${d.rule} ${d.item ?? "-"}: ${d.message}`));

function refusal(run) {
  try {
    run();
    return "";
  } catch (error) {
    return error instanceof tsdraft.DrawingError ? error.message : `(${error.name})`;
  }
}

/** Lint five ways, the refusal of each picture and the refusal of the DXF. */
function answer(drawing) {
  const layouts = Array.isArray(drawing?.layouts) ? drawing.layouts : [];
  return answers.add([
    said(lint(drawing)),
    said(lint(drawing, { version: "R12" })),
    said(lint(drawing, { version: "R2018" })),
    said(lint(drawing, { standard: BUILT_IN_STANDARD })),
    said(lint(drawing, { standard: treeStandard })),
    refusal(() => toSVG(drawing)),
    layouts.map((layout) =>
      typeof layout?.name === "string" ? refusal(() => toSVG(drawing, { layout: layout.name })) : null,
    ),
    refusal(() => toDXF(drawing)),
  ]);
}

const all = [];
for (const { drawing, path, value, smallest, whole } of cases()) {
  const text = written(value);
  const last = path.at(-1);
  // JSON has no list with an item left out.
  if (text === undefined || (text === "+" && typeof last !== "string")) continue;
  const run = (from, at) => [
    drawings.add(from),
    at,
    values.add(text),
    answer(put(from, at, text)),
  ];
  all.push(run(smallest.drawing, smallest.path));
  if (whole) all.push(run(drawing, path));
}

archive("library/sweep", [
  ["cases.json", JSON.stringify({
    drawings: drawings.list,
    standards: [BUILT_IN_STANDARD, treeStandard],
    values: values.list,
    reports: reports.list,
    answers: answers.list,
    cases: all,
  })],
]);
console.log(all.length, drawings.list.length, values.list.length, reports.list.length, answers.list.length);
