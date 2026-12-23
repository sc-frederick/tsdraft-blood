// Importing the pure reference must never run the executable, look up
// readers or start a process. The real command drives these same stages.
import assert from "node:assert/strict";
import { parseCli, cliOptions } from "../cli/src/cli-options.ts";
import { cliOptionsAPI } from "./cli-options.mjs";

const stages = ["command", "timeout", "drawing", "xrefs", "near", "within"];

export function checkCliOptions(call) {
  let replies = 0;
  let retries = 0;

  const api = cliOptionsAPI((symbol, ...args) => {
    assert.equal(symbol, "tsdraft_cli_options");
    const bytes = call(symbol, ...args);

    if (bytes?.length === 4) retries++;

    if (bytes?.length && bytes.length !== 4) replies++;

    return bytes;
  });

  function compare(args) {
    const label = JSON.stringify(args).slice(0, 240);
    const before = replies;
    let reference;

    try {
      reference = parseCli(args);
    } catch (error) {
      assert.ok(error instanceof TypeError);
      assert.throws(
        () => api.parseCli(args, parseCli),
        (actual) =>
          actual instanceof TypeError &&
          actual.code === error.code &&
          actual.message === error.message,
        label,
      );
      assert.equal(replies, before, label);

      return;
    }

    const parsed = api.parseCli(args, parseCli);
    assert.equal(replies, before + 1, "parse in Blood " + label);
    assert.equal(Object.getPrototypeOf(parsed.values), null);
    assert.deepEqual(parsed, reference, label);
    assert.deepEqual(Object.keys(parsed.values), Object.keys(reference.values), label);

    for (const stage of stages) {
      const n = replies;
      const actual = api.cliOptions(stage, parsed, cliOptions);
      assert.equal(replies, n + 1, "check " + stage + " in Blood " + label);
      assert.deepEqual(actual, cliOptions(stage, reference), stage + " " + label);
    }

    return parsed;
  }

  for (const args of [
    [],
    ["--help"],
    ["-h"],
    ["-hh"],
    ["render", "--help", "--pdf", "--view", "0,1,2,3"],
    ["dev", "sheet.ts", "--port", "5000", "--timeout", "10000", "--draw-no-plot"],
    [
      "render",
      "sheet.ts",
      "--out=out",
      "--drawing-json",
      "--dxf",
      "plan.dxf",
      "--brief",
      "--check",
      "--width=901",
      "--view",
      "-1,-2,1,2",
      "--layout=Main",
    ],
    [
      "render",
      "sheet.ts",
      "--ratio",
      "240",
      "--over",
      "A.DXF",
      "--over-skip",
      " foo, ,β, \u00a0,foo",
      "--leader-layers= L1,L2 ",
    ],
    [
      "shows",
      "plan.dwg",
      "--near",
      "-.5,+4",
      "--within",
      "-",
      "--sheet",
      "North",
      "--xref",
      "a=ref.dwg",
      "--xref=b=c=d.dxf",
    ],
    ["shows", "a", "--xref=a=a", "--xref=bad", "--xref=c=d", "--near=oops"],
    ["shows", "a", "--xref==file"],
    ["shows", "a", "--xref=name="],
    ["write", "a.ts", "b.ts", "--in-place", "--root=.", "--reader", "a"],
    ["docs", "TeXt-SiZeS", "a.json"],
    ["docs", "topic", "extra"],
    ["docs", "topic", "--brief"],
    ["feedback", "mode", "on"],
    ["feedback", "list", "--json"],
    ["feedback", "--kind=bug", "--subject=plan", "--actual=", "--workaround=x", "--expected", "α"],
    ["feedback", "list", "--expected=x", "--kind", "bug"],
    ["feedback", "--json"],
    ["feedback", "--pdf", "--in-place", "--out=x"],
    ["mcp"],
    ["mcp", "extra"],
    ["mcp", "--kind=a"],
    ["render", "--", "-acme", "--view", "-1,2,3,4", "--", "-h"],
    ["--view", "-1,1,4,5", "render", "sheet.ts", "--view=1,2,3,4"],
    ["--", "--near", "3,2", "--view", "--near", "0,4"],
    ["--near", "-.", "--", "--near"],
    ["-", "--out", "-", "--width=3", "--out=", "--width", "4", "--out=last"],
    ["--no-help"],
    ["--h"],
    ["--unknown"],
    ["-v"],
    ["-hV"],
    ["--help=true"],
    ["--brief="],
    ["--width"],
    ["--near", "--view", "1,2,3,4"],
    ["--width", "-1"],
    ["--layout", "--"],
    ["--view", "-.5,1"],
    ["render", "sheet.ts", "--pdf", "--draw-no-plot", "--view=bad"],
    ["render", "sheet.ts", "--over-skip=all", "--width=0"],
    ["render", "p", "--over=a.dxf."],
    ["render", "sheet.ts", "--port=4", "--width=bad"],
    ["render", "sheet.ts", "--layout=paper"],
    ["shows", "a", "b", "--port=1"],
    ["shows", "a", "--sheet=s", "--layout=p", "--within=0"],
    ["dev", "a", "b", "--timeout=bad", "--width=0"],
    ["dev", "a", "--width=0", "--out=o"],
    ["write", "--width=0"],
    ["write", "a", "--layout=a", "--width=2"],
    ["render", "a", "--in-place", "--root=."],
    ["--xref=base=a", "--xref=ref=b", "--xref=base=c", "--", "--xref=other"],
    ["--out", "--view", "-1,2,3,4"],
    ["--", "-2", "--help"],
    ["--out=-h"],
    ["--pdf", "--pdf"],
  ])
    compare(args);

  for (const n of [
    "",
    " ",
    "\u00a0+1.5\ufeff",
    "1.",
    "+.2",
    "-0",
    "-.25",
    "1e2",
    "1e-7",
    "1e999",
    "1e-999",
    "NaN",
    "Infinity",
    "-Infinity",
    "0x10",
    "0b11",
    "0o10",
    "-0x8",
    "1_000",
    "1,2",
    "١",
    "1e+",
    "65535",
    "65536",
    "2147483647",
    "2147483648",
    "1000000",
    "0.01",
    "0.0099",
    "9007199254740993",
    "5e-324",
  ]) {
    compare(["dev", "a", "--port=" + n, "--timeout=" + n, "--within=" + n]);
    compare(["render", "b", "--width=" + n, "--near=" + n + ",0"]);
    compare(["render", "c", "--view=" + n + ",0,1,10"]);
    compare(["render", "d", "--ratio=" + n]);
  }

  const large = "x".repeat(70000);
  assert.equal(compare(["shows", large]).positionals[1], large);
  assert.ok(retries > 0);

  let seed = 4581;

  function pick(values) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return values[seed % values.length];
  }

  const commands = ["dev", "render", "shows", "write", "feedback", "mcp", "docs"];

  const tokens = [
    "",
    "a",
    "-",
    "--",
    "-h",
    "-hh",
    "--help",
    "--no-help",
    "--near",
    "-2,3",
    "--view",
    "0,1,2,3",
    "--width=7",
    "--new",
    "--out",
    "--pdf",
    "--port",
    "--xref=x=y",
    "--xref=a=b",
    "--layout=xx",
    "--sheet",
    "--draw-no-plot",
    "--over=plan.dxf",
    "--kind=a",
    "--brief",
    "--check",
    "--root",
    "--json",
    "--timeout=0",
    "--dxf",
    "--within=1",
  ];

  for (let i = 0; i < 360; i++) {
    const args = [pick(commands)];
    const count = pick([1, 2, 3, 4, 5, 6, 7]);

    for (let j = 0; j < count; j++) args.push(pick(tokens));
    compare(args);
  }

  // Transport declines call Node once, with exactly the original argv.
  for (const args of [["render", "\ud800"], ["--unknown"], ["--out", "-2"]]) {
    let count = 0;

    const run = () =>
      api.parseCli(args, (original) => {
        assert.equal(original, args);
        count++;

        return parseCli(original);
      });

    if (args[0] === "render") assert.deepEqual(run(), parseCli(args));
    else assert.throws(run, TypeError);
    assert.equal(count, 1);
  }
}
