// Synthetic modeler records, shared by the checks that read modeler data.
export const records = [
  "body 0 0 0 0 0 $1",
  "transform 0 0 0 1 0 -1 0 0 0 0 1 8 12 -3 2 forward forward forward",
  "point 0 0 0 -0 1 2",
  "point 0 0 0 3.75 -4 5",
  "t-vertex $2",
  "vertex $3",
  "straight-curve",
  "t-edge 0 0 0 $4 0 $5 1 $-1 $6 forward",
  "ellipse-curve 0 0 0 1 2 3 3 1 2 1 -3 0 0.75",
  "edge 0 0 0 $4 -2 $5 -0.25 $-1 $8 reversed",
  "intcurve-curve 0 0 0 forward { exact_int_cur 22800 full nurbs 2 open 2 0 2 1 2 0 0 0 1 1 1 0 0.5 2 0 0 1 }",
  "edge 0 0 0 $4 0.25 $5 0.9 $-1 $10 forward",
  "intcurve-curve 0 0 0 reversed { ref 0 }",
  "edge 0 0 0 $4 -1 $5 0 $-1 $12 forward",
  "edge 0 0 0 $4 0 $5 1 $-1 $770 forward",
  "edge 0 0 0 $4 0 $5 1 $16 $6 forward",
  "coedge 0 0 0 0 0 $17 0 0 $18",
  "t-coedge 0 0 0 0 0 $16 0 0 $18",
  "loop 0 0 0 0 0 $19",
  "face",
];

export const modelerText =
  "21500 20 1 0\n4 test 0\n1 1e-6 1e-10\n" + records.join(" #\n") + " #\nEnd-of-ACIS-data\n";

export function modelerBinary() {
  const head = Buffer.alloc(31);
  head.write("ACIS BinaryFile");
  head.writeInt32LE(21500, 15);
  const bytes = [...head, 7, 3, 123, 35, 125];

  const tags = new Map([
    ["forward", 11],
    ["reversed", 10],
    ["{", 15],
    ["}", 16],
  ]);

  const word = (name) => {
    const parts = name.split("-");

    for (const [i, part] of parts.entries())
      bytes.push(i === parts.length - 1 ? 13 : 14, part.length, ...Buffer.from(part));
  };

  for (const record of records) {
    for (const token of record.split(" ")) {
      if (tags.has(token)) bytes.push(tags.get(token));
      else if (token.startsWith("$")) {
        const b = Buffer.alloc(4);
        b.writeInt32LE(Number(token.slice(1)));
        bytes.push(12, ...b);
      } else if (Number.isFinite(Number(token))) {
        const b = Buffer.alloc(8);
        b.writeDoubleLE(Number(token));
        bytes.push(6, ...b);
      } else word(token);
    }

    bytes.push(17);
  }

  word("End-of-ACIS-data");

  return Uint8Array.from([0, 0, ...bytes]).subarray(2);
}
