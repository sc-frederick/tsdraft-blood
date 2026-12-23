// Each plot owns one model index. A change of drawing, attached file
// set or plot visibility starts another. Per-viewport freezes stay with
// the drawing walk, since they apply inside inserts as well.
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const stride = 6;
export const declinedView = new Error("Cannot index this view");

export function modelViews(call) {
  let last;

  return (drawing, options = {}) => {
    if (!littleEndian) return undefined;
    const { xrefs, drawNoPlot } = options;

    if (last?.drawing !== drawing || last?.xrefs !== xrefs || last?.drawNoPlot !== drawNoPlot) {
      last = { drawing, xrefs, drawNoPlot, build };
    }

    return last;
  };

  function build(items, measure, relative) {
    if (items.length > 2_000_000) return undefined;
    const packed = new Float64Array((items.length + 1) * stride);
    const rows = [];
    let at = stride;

    for (const shown of items) {
      const e = shown[1];

      if (e.kind === "line" && finite(e.from) && finite(e.to)) {
        packed[at] = e.from[0];
        packed[at + 1] = e.from[1];
        packed[at + 2] = e.to[0];
        packed[at + 3] = e.to[1];
        packed[at + 4] = -1;
      } else if (
        (e.kind === "arc" || e.kind === "circle") &&
        finite(e.center) &&
        Number.isFinite(e.radius)
      ) {
        packed[at] = e.center[0];
        packed[at + 1] = e.center[1];
        packed[at + 2] = e.radius;
        packed[at + 4] = -2;
      } else {
        const item = measure(shown);

        if (!item) continue;
        packed.set(item.box, at);
        packed[at + 4] = item.slack;
        packed[at + 5] = relative ? item.figure.relative : item.figure.absolute;
      }

      rows.push(shown);
      at += stride;
    }

    const bytes = new Uint8Array(packed.buffer, 0, at * 8);

    return {
      count: rows.length,
      select(rect, pen, point) {
        packed.set(rect);
        packed[4] = pen;
        packed[5] = point;
        let result;

        try {
          result = call("tsdraft_views", bytes, 4 * (rows.length + 1), true);
        } catch (err) {
          if (!(err instanceof RangeError)) throw err;
        }

        if (!result) throw declinedView;
        const indices = new Uint32Array(result.buffer, result.byteOffset, result.byteLength / 4);
        const chosen = new Array(indices[0]);

        for (let i = 0; i < chosen.length; i++) chosen[i] = rows[indices[i + 1]];

        return chosen;
      },
    };
  }
}

function finite(point) {
  return (
    Array.isArray(point) &&
    point.length === 2 &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1])
  );
}
