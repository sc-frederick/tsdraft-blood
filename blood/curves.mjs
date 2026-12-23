import * as reference from "../src/curves.ts";

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function putPoint(data, at, p) {
  if (!Number.isFinite(p?.[0]) || !Number.isFinite(p[1])) return false;
  data.setFloat64(at, p[0], true);
  data.setFloat64(at + 8, p[1], true);

  return true;
}

function point(data, at) {
  return [data.getFloat64(at, true), data.getFloat64(at + 8, true)];
}

function numbers(data, count) {
  return Array.from({ length: count }, (_, i) => data.getFloat64(8 * i, true));
}

// Pack only the active support for a single evaluation. A caller sampling
// a long spline repeatedly still pays one binary search and O(degree) copies.
function spanStart(degree, knots, n, u) {
  if (u >= knots[n]) {
    let k = n - 1;

    while (k > degree && knots[k] >= knots[n]) k--;

    return k - degree;
  }

  let lo = degree;
  let hi = n;

  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;

    if (u < knots[mid]) hi = mid;
    else lo = mid;
  }

  return lo - degree;
}

function splineInput(mode, degree, knots, points, weights, parameter) {
  const n = points.length;

  if (
    !Number.isInteger(degree) ||
    degree < 1 ||
    degree > reference.SPLINE_DEGREE_MOST ||
    !Number.isInteger(n) ||
    n <= degree ||
    n > 32767 ||
    knots.length !== n + degree + 1 ||
    (weights !== undefined && weights.length !== n) ||
    !Number.isFinite(parameter)
  ) {
    return undefined;
  }

  const first = mode === 4 ? spanStart(degree, knots, n, parameter) : 0;
  const count = mode === 4 ? degree + 1 : n;
  const offset = 16 + (count + degree + 1) * 8;
  const input = new Uint8Array(offset + count * 24);
  const data = view(input);
  input[0] = mode;
  input[1] = degree;
  data.setFloat64(8, parameter, true);

  for (let i = 0; i < count + degree + 1; i++) {
    const t = knots[first + i];

    if (!Number.isFinite(t)) return undefined;
    data.setFloat64(16 + i * 8, t, true);
  }

  for (let i = 0; i < count; i++) {
    const w = weights === undefined ? 1 : weights[first + i];
    const at = offset + 24 * i;

    if (!Number.isFinite(w) || !putPoint(data, at, points[first + i])) return undefined;
    data.setFloat64(at + 16, w, true);
  }

  return input;
}

export function curvesAPI(call) {
  function ellipse(mode, center, major, ratio, start, end) {
    if (![ratio, start, end].every(Number.isFinite)) return undefined;
    const input = new Uint8Array(64);
    const data = view(input);
    input[0] = mode;

    if (!putPoint(data, 8, center) || !putPoint(data, 24, major)) return undefined;
    data.setFloat64(40, ratio, true);
    data.setFloat64(48, start, true);
    data.setFloat64(56, end, true);
    const bytes = call("tsdraft_curves", input, mode === 1 ? 16 : 32, true);

    return bytes && numbers(view(bytes), bytes.length / 8);
  }

  return {
    ellipsePoint(center, major, ratio, t) {
      return (
        ellipse(1, center, major, ratio, t, 0) ?? reference.ellipsePoint(center, major, ratio, t)
      );
    },

    ellipseBox(center, major, ratio, start, end) {
      const whole = start === undefined || end === undefined;

      const box = whole
        ? ellipse(2, center, major, ratio, 0, 0)
        : ellipse(3, center, major, ratio, start, end);

      return box ?? reference.ellipseBox(center, major, ratio, start, end);
    },

    splinePoint(degree, knots, points, weights, u) {
      const input = splineInput(4, degree, knots, points, weights, u);
      const bytes = input && call("tsdraft_curves", input, 16, true);

      return bytes
        ? point(view(bytes), 0)
        : reference.splinePoint(degree, knots, points, weights, u);
    },

    splineBox(degree, knots, points, weights, tolerance) {
      const input = splineInput(5, degree, knots, points, weights, tolerance);
      const bytes = input && call("tsdraft_curves", input, 32, true);

      if (!bytes) return reference.splineBox(degree, knots, points, weights, tolerance);

      return bytes.length === 1 ? undefined : numbers(view(bytes), 4);
    },

    clamped(spline) {
      const { degree, knots, controlPoints, weights } = spline;
      const input = splineInput(6, degree, knots, controlPoints, weights, 0);
      // Each insertion at either end drops at least as many exterior poles.
      const bytes = input && call("tsdraft_curves", input, input.length - 16, true);

      if (!bytes) return reference.clamped(spline);
      const data = view(bytes);
      const count = (bytes.length - (degree + 1) * 8) / 32;
      const offset = (count + degree + 1) * 8;

      return {
        degree,
        knots: numbers(data, count + degree + 1),
        controlPoints: Array.from({ length: count }, (_, i) => point(data, offset + 24 * i)),
        ...(weights !== undefined && {
          weights: Array.from({ length: count }, (_, i) =>
            data.getFloat64(offset + 24 * i + 16, true),
          ),
        }),
      };
    },

    fitSpline(points, spacing, startTangent, endTangent, closed = false) {
      const fallback = () => reference.fitSpline(points, spacing, startTangent, endTangent, closed);

      if (!Array.isArray(points) || points.length < 2 || points.length > 32767) return fallback();
      const input = new Uint8Array(40 + points.length * 16);
      const data = view(input);
      input[0] = 7;

      if (spacing === "square-root") input[1] = 1;
      else if (spacing !== "chord") input[1] = 2;
      input[2] = closed ? 1 : 0;

      if (!closed) {
        if (startTangent !== undefined && !putPoint(data, 8, startTangent)) return fallback();

        if (endTangent !== undefined && !putPoint(data, 24, endTangent)) return fallback();
      }

      for (let i = 0; i < points.length; i++) {
        if (!putPoint(data, 40 + 16 * i, points[i])) return fallback();
      }

      const count = points.length + 2 + input[2];
      const offset = (count + 4) * 8;
      const size = offset + (count + input[2]) * 16;
      const bytes = call("tsdraft_curves", input, size, true);

      if (!bytes) return fallback();
      const result = view(bytes);

      return {
        knots: numbers(result, count + 4),
        controlPoints: Array.from({ length: count }, (_, i) => point(result, offset + 16 * i)),
        ...(closed && { tangent: point(result, size - 16) }),
      };
    },
  };
}
