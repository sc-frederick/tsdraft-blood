import { isString } from "../src/guards.ts";
import { joinPicture } from "../src/picture-marks.ts";
import { decipherSat, sabEdges, satEdges } from "../src/read/modeler.ts";
import { edgesInPlan } from "../src/read/plan.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;

function textBytes(text) {
  if (isString(text) && text.length <= limit && text.isWellFormed()) return encoder.encode(text);
}

export function modelerAPI(call) {
  function request(op, bytes) {
    if (!bytes || bytes.length > limit) return;
    const input = new Uint8Array(1 + bytes.length);
    input[0] = op;
    input.set(bytes, 1);

    const data = requestBytes(
      call,
      "tsdraft_modeler",
      input,
      Math.min(8 << 20, 4096 + input.length * 2),
    );

    if (data) return JSON.parse(decoder.decode(data)).result;
  }

  function binary(bytes) {
    if (
      isProxy?.(bytes) ||
      !(bytes instanceof Uint8Array) ||
      (Object.getPrototypeOf(bytes) !== Uint8Array.prototype &&
        Object.getPrototypeOf(bytes) !== globalThis.Buffer?.prototype) ||
      ["length", "buffer", "byteLength", "byteOffset"].some((key) => Object.hasOwn(bytes, key)) ||
      bytes.buffer.detached
    )
      return;

    return request(1, bytes);
  }

  function projected(solid) {
    const result = request(3, readBytes({ solid }));

    if (!result) return;
    const { pen, curves } = result;
    delete pen.linetypeScale;

    return curves.map(([index, curve]) => {
      if (curve.kind !== "spline") return { ...pen, ...curve };
      // A control spline reuses the source arrays, including frozen ones.
      const { knots, weights } = solid.edges[index];

      return {
        ...pen,
        kind: curve.kind,
        degree: curve.degree,
        knots,
        controlPoints: curve.controlPoints,
        ...(weights !== undefined && { weights }),
      };
    });
  }

  return {
    satEdges: (text) => request(0, textBytes(text)) ?? satEdges(text),
    sabEdges: (bytes) => binary(bytes) ?? sabEdges(bytes),
    decipherSat: (text) => request(2, textBytes(text)) ?? decipherSat(text),
    edgesInPlan: (solid) => projected(solid) ?? edgesInPlan(solid),
    joinPicture: (pieces, defs) =>
      request(4, readBytes({ pieces, defs })) ?? joinPicture(pieces, defs),
  };
}
