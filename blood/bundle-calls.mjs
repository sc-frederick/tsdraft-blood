// Every public call that the package may send to Blood, on a small drawing and on a large one. The
// check of bundles runs this in the package, in bundles of it and on the TypeScript in dist/.
import { createHash } from "node:crypto";
import { isRecord } from "../src/guards.ts";

const encoder = new TextEncoder();
const noteStyle = { name: "NOTE", textHeight: 4.5, arrowSize: 4, landing: 4, gap: 2 };

const plain = (_, value) => {
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");

  if (value instanceof Map) return [...value];

  // Blood lists some keys in another order.
  return isRecord(value)
    ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)))
    : value;
};

function drawings({ createDrawing }) {
  const small = createDrawing();
  small.leaderStyle(noteStyle);
  small.line([0, 0], [40, 30]).circle([20, 15], 4);

  small.layout("A", { paper: "ANSI B" }, (sheet) => {
    sheet.viewport([1, 1], 10, 8, { center: [20, 15], ratio: 48 });
    small.text([1, 9.5], "SHEET A", { height: 0.2 });
  });

  const large = createDrawing();
  large.leaderStyle(noteStyle);
  const rows = Array.from({ length: 900 }, (_, i) => ["P" + i, "PANEL " + (i % 9), "NOTE", "A"]);
  const table = { style: "S", at: [9, 9], columns: [1, 1, 1, 1], rows };
  large.line([0, 0], [40, 30]).tableStyle({ name: "S", textHeight: 0.1 }).table(table);

  for (let i = 0; i < 9; i++)
    large.layout("S" + i, { paper: "ANSI A" }, (sheet) =>
      sheet.viewport([1, 1], 6, 6, { center: [3, 3], ratio: 1 }),
    );

  return { small: small.build(), large: large.build() };
}

/** A checksum of what each call gives, or its error, by its name and what it was given. */
export async function bundleCalls(api) {
  const results = {};

  async function put(name, run) {
    let text;

    try {
      const value = await run();
      text = JSON.stringify(value, plain) ?? "undefined";
    } catch (error) {
      text = `${error?.name}: ${error?.message}`;
      name += " throws";
    }

    results[name] = createHash("sha256").update(text).digest("hex").slice(0, 16);
  }

  for (const [size, drawing] of Object.entries(drawings(api))) {
    for (const call of ["lint", "lintDWG", "toDXF", "toPDF", "toDWG"])
      await put(`${call} ${size}`, () => api[call](drawing));

    await put(`fromJSON ${size}`, () => api.fromJSON(api.toJSON(drawing)));
    const { name: layout } = drawing.layouts[0];
    await put(`svgToPDF ${size}`, () => api.svgToPDF([api.toSVG(drawing, { layout })]));

    for (const kind of ["dxf", "dwg"]) {
      const label = `${size} ${kind}`;
      const [read, edit] = kind === "dxf" ? ["readDXF", "editDXF"] : ["readDWG", "editDWG"];
      const editor = api[kind + "Editor"];

      const file = kind === "dxf" ? encoder.encode(api.toDXF(drawing)) : api.toDWG(drawing);
      await put(`${read} ${label}`, () => api[read](file, { geometry: true }));
      const held = await editor.read(file);

      const change = api
        .editDrawing({ name: "R1", file: "a." + kind, sha256: held.sha256 }, (e) =>
          e.model((model) => model.layer("0", () => model.line([2, 3], [4, 5]))),
        )
        .build(held);

      const copy = editor.edit(file, change, held);
      const xref = { name: "X", path: "x.dwg" };

      const given = {
        read: [file],
        edit: [file, change, held],
        xrefPathsWritten: [file, new Map()],
        xrefPathOnly: [file, copy, "0", file, xref, "y.dwg"],
      };

      for (const [method, own] of Object.entries(editor))
        await put(`${kind}Editor.${method} ${label}`, () => own(...(given[method] ?? [file])));

      await put(`${edit} ${label}`, () => api[edit](file, change, held));

      await put(`checkEditedCopy ${label}`, () =>
        api.checkEditedCopy(editor, file, held, change, copy),
      );

      if (kind === "dxf") await put(`dxfStructure ${label}`, () => api.dxfStructure(file));
      await put(`readPicture ${label}`, () => api.readPicture(held));
      const notes = [{ id: "a", text: "ROOF DRAIN", to: [20, 15], style: "NOTE" }];
      await put(`placeCallouts ${label}`, () => api.placeCallouts(held, notes, { ratio: 48 }));

      await put(`drawCallouts ${label}`, () => {
        const sheet = api.createDrawing();
        sheet.leaderStyle(noteStyle);

        return [api.drawCallouts(sheet, held, notes, { ratio: 48 }), sheet.build()];
      });
    }
  }

  await put("lint of nothing", () => api.lint(undefined));
  await put("readDWG of nothing", () => api.readDWG(new Uint8Array(9)));

  return results;
}
