// Write the rule of every callback in the src/read/dwg schemas as data, so Blood can run a whole
// layout without calling back. A rule is found by calling the callback with records of many
// values and keeping the first rule below that always answers the same. No drawing is needed.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { callbacks } from "./object-read-fields.mjs";

const powers = Array.from({ length: 32 }, (_, i) => 2 ** i);
const many = [-2, -1, ...Array(1100).keys(), ...powers, ...powers.map((p) => p + 5), 0xffff];
const few = [0, 1, 2, 3, 4, 5, 8, 9, 15, 16, 17, 32, 64, 128, 256, 512];
const add = (total, p) => total + p;
const where = (values, test) => values.filter(test).reduce(add, 0);
const fits = (a, b, c) => (a === undefined ? c === 2 : (a & 8) !== 0 && b !== 15);
const kinds = powers.slice(0, 10);
const kindIn = (mask, a) => ((a === 0 ? 1024 : kinds.includes(a) ? a : 0) & mask) !== 0;
const no = () => 0;

// Only these two tell a field the layout lacks from a zero.
const absent = (op) => (op === "fit" || op === "control" ? undefined : 0);

// What each rule of object-read-fields.blood answers for its operands, as its number and then the
// values of the names it reads, 0 for one the record lacks. The first part finds the number from
// the callback's own answers.
const when = {
  equal: [(ask) => many.find((v) => ask(v) === true), (n, a) => a === n],
  unequal: [(ask) => many.find((v) => ask(v) === false), (n, a) => a !== n],
  set: [(ask) => where(powers, (p) => ask(p) === true), (n, a) => (a & n) !== 0],
  fieldValue: [
    (ask) => where(kinds, (p) => ask(p) === true) + (ask(0) === true ? 1024 : 0),
    kindIn,
  ],
  clear: [(ask) => where(powers, (p) => ask(p) === false), (n, a) => (a & n) === 0],
  atLeast: [(ask) => many.find((v) => ask(v) === true), (n, a) => a >= n],
  edge: [
    (ask) => where(powers, (p) => ask(powers.indexOf(p)) === true),
    (n, a) => a >= 0 && a < 32 && ((1 << a) & n) !== 0,
  ],
  tangent: [no, (_, a, b) => a === 4 && b > 0],
  columns: [no, (_, a, b) => a === 1 && b !== 0],
  annotated: [no, (_, a, b) => a > 1 && b > 0],
  block: [no, (_, a, b) => a === 0 && b === 1],
  margins: [no, (_, a, b) => a !== 0 && (b & 1) !== 0],
  empty: [no, (_, a, b) => a === 1 && b === 0],
  attributes: [no, (_, a, b) => a === 2 && b === 1],
  modeler: [(ask) => many.find((v) => ask(0, v) === true), (n, a, b) => a === 0 && b === n],
  tableValue: [
    (ask) => where(kinds, (p) => ask(p, 0) === true),
    (n, a, b) => (b & 1) === 0 && kindIn(n, a),
  ],
  heights: [no, (_, a, b, c) => a === 1 && b === 2 && c === 0],
  fit: [no, (_, a, b, c) => fits(a, b, c)],
  control: [no, (_, a, b, c) => !fits(a, b, c)],
};

const count = {
  value: [no, (_, a) => a],
  textArea: [no, (_, a) => ((a & 2) !== 0 ? 512 : 0)],
  ole: [(ask) => many.find((v) => v > 0 && ask(v) !== v), (n, a) => (a >= n ? a - n : a)],
  product: [no, (_, a, b) => a * b],
};

const def = {
  value: [no, (_, a) => a],
  y: [no, (_, a) => a + 0.5],
  scale: [no, (_, a, b) => (a === 1 ? 1 : b)],
};

const roles = { when, count, def };

/** More values to try, for a condition that turns on one `many` and `few` lack: each number in the
 * callback's own source and its neighbours, with fractions where every field it reads is a real. */
function likely(fn, names, layout) {
  const numbers = String(fn).match(/(?<![\w$.])(0x[\da-f]+|\d[\d_]*(\.\d+)?(e[+-]?\d+)?)/gi) ?? [];
  const near = numbers.map((text) => Number(text.replaceAll("_", ""))).flatMap((n) => [n, -n]);

  const real = names.every((name) =>
    ["BD", "RD", "DD"].includes(layout.findLast((field) => field.name === name)?.type),
  );

  const steps = real ? [-1, -0.25, 0, 0.25, 1] : [-1, 0, 1];
  const values = near.flatMap((n) => steps.map((step) => n + step));

  return real ? [0.5, -0.5, ...values] : values.filter(Number.isInteger);
}

/** A value of the kind that `field` of a layout reads, which its rule sees as the number `v`. */
function valued(field, v, inner) {
  if (Array.isArray(field.type))
    return [new Proxy({}, { get: (_, name) => (inner.add(name), v), has: () => true })];

  if (field.count) return { length: v, __proto__: Array.prototype };

  switch (field.type) {
    case "BLL":
      return BigInt(v);
    case "H":
      return { code: 5, value: v };
    case "ENC":
      return { raw: v };
    case "2RD":
    case "3BD":
      return [v, v + 0.5];
    default:
      return v;
  }
}

/** The names of `names` in every order. */
const orders = (names) =>
  names.length < 2
    ? [names]
    : names.flatMap((name) =>
        orders(names.filter((other) => other !== name)).map((rest) => [name, ...rest]),
      );

/** Records of the fields `names` of `layout` with each of `values`. One field may be absent if the
 * layout reads it for some records or versions only, or not at all. */
function* grid(names, values, layout) {
  if (!names.length) return yield {};
  const [name, ...others] = names;

  const always = layout.some(
    (field) => field.name === name && !field.when && field.from === undefined && !field.before,
  );

  for (const rest of grid(others, values, layout)) {
    if (!always) yield rest;

    for (const value of values) yield { ...rest, [name]: value };
  }
}

/** The rule of a callback, which is the `role` of a field of `layout`. */
export function infer(fn, role, layout) {
  const inner = new Set();
  const read = new Set();
  const around = new Set();

  /** The callback's answer, or undefined where it refuses the record. */
  function ask(values) {
    const has = (_, name) => (read.add(name), values[name] !== undefined);

    const get = (_, name) => {
      if (!has(_, name)) return;
      const field = layout.findLast((other) => other.name === name);

      return field && valued(field, values[name], inner);
    };

    const beside = { get: (_, name) => void around.add(name) };

    try {
      return fn(new Proxy({}, { has, get }), new Proxy({}, beside));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
  }

  // Which fields the callback reads can depend on their values, so look until none is new.
  for (let known = -1; known < read.size;) {
    known = read.size;

    for (const values of grid([...read], known < 3 ? few : [0, 1, 2], layout)) ask(values);
  }

  if (!read.size) return context(fn, role);
  const names = [...read];
  assert.ok(names.length < 4 && !around.size, `the ${role} reads ${names} and ${[...around]}`);
  const seen = [];
  const values = [...(names.length === 1 ? many : few), ...likely(fn, names, layout)];

  for (const record of grid(names, [...new Set(values)], layout)) {
    const answer = ask(record);

    if (answer !== undefined && !Number.isNaN(answer)) seen.push([record, answer]);
  }

  // A condition that no value here meets, or that all do, would pass for one that never changes.
  if (role === "when") {
    const answers = new Set(seen.map(([, answer]) => answer));
    assert.equal(answers.size, 2, `the ${role} of ${names} always answers ${[...answers]}: ${fn}`);
  }

  for (const [op, [number, answer]] of Object.entries(roles[role])) {
    if (answer.length - 1 !== names.length) continue;

    for (const order of orders(names)) {
      const argument = number((...values) =>
        ask(Object.fromEntries(order.map((name, i) => [name, values[i]]))),
      );

      if (
        argument !== undefined &&
        seen.every(
          ([values, was]) =>
            answer(argument, ...order.map((name) => values[name] ?? absent(op))) === was,
        )
      )
        return { op, names: order, argument };
    }
  }

  assert.fail(`no rule answers as the ${role} of ${names}: ${fn}`);
}

/** The rule of a callback that reads no field beside it, but maybe the record or item around. */
function context(fn, role) {
  const read = [];

  const record = (has, value) =>
    new Proxy({}, { has: (_, n) => has(n), get: (_, n) => (read.push(n), value(n)) });

  const all = () => true;
  const at = (index, parent, prev) => fn({}, { index, parent, prev });

  try {
    const [first, later] = [0, 1].map((index) => at(index, undefined, undefined));

    if (role === "when" && first !== later) {
      assert.deepEqual([first, at(2), at(3)], [!later, later, later]);

      return { op: first ? "first" : "later", names: [], argument: 0 };
    }

    if (later) return { op: "constant", names: [], argument: later };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }

  if (role === "def") {
    // The first item's coordinate has a name of its own.
    at(
      1,
      undefined,
      record(all, () => 7),
    );
    at(
      2,
      undefined,
      record(
        (n) => n !== read[0],
        () => 7,
      ),
    );
    assert.equal(read.length, 2);

    return { op: "previous", names: read, argument: 0 };
  }

  const answers = [0, 1, 2, 3].map((v) =>
    at(
      1,
      record(all, () => v),
    ),
  );

  assert.equal(new Set(read).size, 1, String(fn));

  assert.deepEqual(
    answers,
    role === "when" ? [false, true, false, false] : [0, 1, 2, 3],
    String(fn),
  );

  return { op: "parent", names: [read[0]], argument: 0 };
}

if (import.meta.main) {
  const lines = [""];

  for (const [fn, role, layout, field] of callbacks()) {
    const { op, names, argument } = infer(fn, role, layout);
    const text = [field.name, role, op, argument, ...names].join(" ") + ";";

    if (lines.at(-1).length + text.length > 98) lines.push("");
    lines[lines.length - 1] += text;
  }

  const text =
    "// Generated by node blood/generate-dwg-rules.mjs from src/read/dwg schemas. Each callback's\n" +
    "// field, role, rule, number and the names it reads, in the order of `callbacks`.\n" +
    `export default \`\n${lines.join("\n")}\`;\n`;

  const path = new URL("./dwg-rules.mjs", import.meta.url);

  if (process.argv.includes("--check")) assert.equal(readFileSync(path, "utf8"), text);
  else writeFileSync(path, text);
}
