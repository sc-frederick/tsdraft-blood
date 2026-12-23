import assert from "node:assert/strict";
import { fitted, framed } from "../cli/src/framed.ts";
import { farFromOrigin } from "../cli/src/worker/diagnostics.ts";
import { createDrawing, toSVG } from "../src/index.ts";
import { cliFrameAPI } from "./cli-frame.mjs";

const unexpected = () => assert.fail("expected a Blood frame request");

export function checkCliFrame(call) {
  let calls = 0;

  const api = cliFrameAPI((name, input, ...args) => {
    assert.equal(name, "tsdraft_cli_frame");
    assert.ok(input.length < 600, "the request must not include the picture body");
    calls++;

    return call(name, input, ...args);
  });

  function compare(svg, width = 1600) {
    const before = calls;
    const expected = framed(svg);
    assert.deepEqual(api.framed(svg, unexpected), expected);
    assert.deepEqual(api.fitted(svg, width, unexpected), fitted(svg, width));

    for (const older of [false, true]) {
      const args = [expected.min, expected.max, expected.svg, width, older];
      assert.deepEqual(api.farFromOrigin(...args, unexpected), farFromOrigin(...args));
    }

    assert.equal(calls - before, 4);
  }

  const drawing = createDrawing().line([-0.25, 1], [6.5, 100]).build();
  compare(toSVG(drawing, { margin: 0 }));
  compare(toSVG(drawing, { margin: 0, background: [255, 255, 255] }));

  for (const box of [
    "0 0 0.1 0.05",
    "-0 -0 1 1",
    "-0.0000004 0.0000005 1.0000005 1.0000015",
    "37496366 -4 10 4",
    "900000 0 100 400",
    "-1e20 1e21 10 20",
    "1.2345678912345678e30 -123 1e-7 2e-8",
    "0 0 1 16000000",
    "0 0 1 16000001",
    "0 0 2 1000",
  ]) {
    compare('<svg viewBox="' + box + '"></svg>');
  }

  const rect = '<rect data-background="" x="0" y="0" width="1" height="2" fill="#fff"/>';
  const svg = '<svg viewBox="0 0 1 2">';
  compare(svg + rect + rect + "<text>π &amp; 🌏</text></svg>", 12.75);
  compare(svg + "a".repeat(1 << 20) + "</svg>", 0);

  for (const [reach, across, width, older] of [
    [4294967295.999999, 819200, undefined, undefined],
    [4294967296, 819200, 1600, false],
    [900000.5, 116, 1600, false],
    [37496366.4, 10.4, 1600, true],
    [1e22, 1e-8, 200, true],
    [1e90, 1e40, 1600, false],
  ]) {
    const args = [[-reach, -0], [0, 1], '<svg viewBox="0 0 ' + across + ' 1"/>', width, older];
    assert.deepEqual(api.farFromOrigin(...args, unexpected), farFromOrigin(...args));
  }

  for (const source of ["<svg/>", '<svg viewBox="1 2"/>', '<svg viewBox="0 0 bad 2"/>']) {
    assert.deepEqual(api.framed(source, framed), framed(source));
    assert.deepEqual(api.fitted(source, 40, fitted), fitted(source, 40));
  }

  const refused = cliFrameAPI(() => undefined);
  assert.deepEqual(refused.framed(svg, framed), framed(svg));
  assert.deepEqual(refused.fitted(svg, 40, fitted), fitted(svg, 40));
  assert.deepEqual(api.fitted(svg, NaN, fitted), fitted(svg, NaN));

  const low = [1, 2];
  const high = [1e9, 4];
  const fallback = (...args) => args;
  const request = [low, high, svg, 1600, true];

  assert.deepEqual(refused.farFromOrigin(...request, fallback), request);

  Object.defineProperty(low, "0", { get: unexpected });
  assert.equal(api.farFromOrigin(...request, fallback)[0], low);

  assert.equal(call("tsdraft_cli_frame", new Uint8Array([2, 1]), 128, true), undefined);
  assert.equal(call("tsdraft_cli_frame", new Uint8Array([99]), 128, true), undefined);
}
