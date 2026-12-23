import { isPlainRecord, isString } from "../src/guards.ts";
import { isFinitePair, tableProblem, tableStyleProblem, textStyleProblem } from "../src/rules.ts";
import * as reference from "../src/tables.ts";
import { paragraphInStyle } from "../src/paragraphs.ts";
import { textFontOf, withFace } from "../src/text-font.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { editInk } from "./edit-ink.mjs";
import { liveStyleFaces } from "./live-svg.mjs";
import { paragraphLayoutAPI } from "./paragraph-layout.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 32 * 1024 * 1024;

// Use the public rules before measuring. In particular, invalid tables
// share the reference's empty picture and never run callbacks.
function valid(table, style) {
  return (
    tableStyleProblem(style) === undefined &&
    tableProblem(table, () => undefined, style) === undefined &&
    !["lineweight", "fill", "color", "align", "valign"].some((key) => Object.hasOwn(style, key))
  );
}

function titleCell(table) {
  const { title } = table;

  return { ...(isString(title) ? { text: title } : title), columnSpan: table.columns.length };
}

function sourceCell(table, row, column) {
  if (table.title !== undefined && row-- === 0) return table.title;

  if (table.header !== undefined && row-- === 0) return table.header[column];

  return table.rows[row][column];
}

function textFields(text) {
  if (text.textStyle === null) text.textStyle = undefined;

  if (text.color === null) text.color = undefined;

  return text;
}

function plainBox(value) {
  return (
    value === undefined ||
    (Array.isArray(value) && value.length === 4 && value.every(Number.isFinite))
  );
}

// A callback may hand back the same mutable box on every call. Keep
// each set of coordinates separately from the box returned to the caller.
function boxAtCall(box) {
  if (isProxy?.(box) || !Array.isArray(box) || box.length !== 4) return box;
  const values = [0, 1, 2, 3].map((i) => Object.getOwnPropertyDescriptor(box, i)?.value);

  return values.every(Number.isFinite) ? values : box;
}

function styleAtCall(style) {
  if (isProxy?.(style) || !isPlainRecord(style)) return style;
  const { font, widthFactor, obliqueAngle } = style;

  return withFace({ font, widthFactor, obliqueAngle }, style);
}

function snapshot(args) {
  const bytes = readBytes(args, true);

  if (bytes && bytes.length <= limit) return bytes;
}

export function tableAPI(call) {
  function invoke(bytes) {
    if (!bytes) return;

    const result = requestBytes(
      call,
      "tsdraft_table",
      bytes,
      Math.min(8 << 20, 2048 + bytes.length * 2),
      128 << 20,
    );

    if (result) return JSON.parse(decoder.decode(result)).value;
  }

  const ask = (args) => invoke(snapshot(args));
  const { layoutCellText } = paragraphLayoutAPI(call);

  function tableRows(table) {
    const rows = ask({ op: "rows", table });

    if (!rows) return reference.tableRows(table);
    let r = 0;

    return rows.map(([kind, height]) => {
      let cells;

      if (kind === "title") {
        cells = Array(table.columns.length).fill(null);
        cells[0] = titleCell(table);
      } else if (kind === "header") cells = table.header;
      else cells = table.rows[r++];

      return { kind, cells, height: height ?? undefined };
    });
  }

  function gridCells(table) {
    const grid = ask({ op: "grid", table });

    if (!grid) return reference.gridCells(table);

    return grid.map(([row, column, rows, columns, kind]) => {
      const cell = kind === "title" ? titleCell(table) : sourceCell(table, row, column);

      return { row, column, rows, columns, kind, content: isString(cell) ? { text: cell } : cell };
    });
  }

  function measureTable(table, style, textStyles = [], blocks = []) {
    const fallback = () => reference.measureTable(table, style, textStyles, blocks);

    const request = {
      op: "measure",
      units: "in",
      entities: [table],
      style,
      textStyles,
      blocks,
      layers: [{ name: "0", color: 7 }],
    };

    let bytes = snapshot(request);

    // The normal snapshot refuses attached metrics. Guard the list
    // separately before copying the style fields and their measurements.
    if (
      !bytes &&
      snapshot({ styles: textStyles }) &&
      Array.isArray(textStyles) &&
      textStyles.some(textFontOf)
    ) {
      const faces = liveStyleFaces(textStyles);

      if (!faces) return fallback();
      bytes = snapshot({ ...request, textStyles: textStyles.map((s) => ({ ...s })), faces });
    }

    if (!bytes || !Array.isArray(textStyles) || !Array.isArray(blocks) || !valid(table, style))
      return fallback();

    if (
      !textStyles.every(
        (s) => s && !textStyleProblem(s.name, s.font, s.widthFactor, s.obliqueAngle),
      )
    )
      return fallback();
    const size = invoke(bytes);

    if (!size) return fallback();

    return { ...size, columns: table.columns };
  }

  function tableMeasures(styleOf, blockBox) {
    return {
      textHeight: (text) => {
        if (isProxy?.(text) || !isPlainRecord(text))
          return reference.tableMeasures(styleOf, blockBox).textHeight(text);
        const { value, height: cap, width, textStyle } = text;
        const fields = { value, height: cap, width, textStyle };
        const font = styleOf(textStyle);

        if (textFontOf(font)) {
          // Use the paragraph ABI's cached binary face for individual
          // callbacks. The full grid transfers each face only once.
          const layout = layoutCellText(paragraphInStyle({ value, height: cap, width }, font));

          return layout.frame[3] - layout.frame[1];
        }

        const height = ask({ op: "height", text: fields, font: font ?? null });

        return height ?? reference.tableMeasures(() => font, blockBox).textHeight(fields);
      },
      blockBox,
    };
  }

  function tablePicture(table, style, measures) {
    const base = { units: "in", entities: [table], style };
    const bytes = snapshot({ op: "prepare", ...base });
    const queries = bytes && valid(table, style) && invoke(bytes);

    if (!queries) return reference.tablePicture(table, style, measures);

    // Keep measurement calls in their original order and preserve a
    // distinct result for every occurrence, even for repeated block names.
    const blockName = ([r, c]) => sourceCell(table, r, c).block;

    let changed = false;

    const answers = queries.asks.map((q) => {
      if (Array.isArray(q)) return boxAtCall(measures.blockBox(blockName(q)));
      const height = q.height;
      const measured = measures.textHeight(textFields(q));

      if (height !== q.height) changed = true;

      return measured;
    });

    const names = queries.boxes.map(blockName);
    const drawn = [];

    const boxes = names.map((name) => {
      const box = measures.blockBox(name);
      drawn.push(box);

      return boxAtCall(box);
    });

    // If a callback returned a value outside the native range, replay
    // just the results. A user callback must never be called twice.
    function replay() {
      let i = 0;

      const result = reference.tablePicture(table, style, {
        textHeight: (text) => {
          if (changed) text.height = queries.asks[i].height;

          return answers[i++];
        },
        blockBox: () => (i < answers.length ? answers[i++] : boxes[i++ - answers.length]),
      });

      result.blocks.forEach((item, j) => {
        if (drawn[j] !== undefined) item.box = drawn[j];
      });

      return result;
    }

    const data = {
      op: "picture",
      ...base,
      answers: answers.map((x) => x ?? null),
      boxes: boxes.map((b) => b ?? null),
    };

    const input = snapshot(data);

    if (
      !input ||
      changed ||
      !boxes.every(plainBox) ||
      !answers.every((a, i) => (Array.isArray(queries.asks[i]) ? plainBox(a) : Number.isFinite(a)))
    )
      return replay();

    const picture = invoke(input);

    if (!picture) return replay();

    for (const line of picture.lines) if (line.lineweight === null) line.lineweight = undefined;
    const texts = picture.texts.map(textFields);

    const blocks = picture.blocks.map(({ row, column, at, scale }, i) => {
      const item = { row, column, block: names[i], at, scale };

      if (drawn[i] !== undefined) item.box = drawn[i];

      return item;
    });

    return {
      rows: picture.rows,
      columns: table.columns,
      fills: picture.fills,
      lines: picture.lines,
      texts,
      blocks,
    };
  }

  function tableBox(table, picture, styleOf, blockBox) {
    if (
      !snapshot({ table, picture }) ||
      !Array.isArray(picture?.texts) ||
      !Array.isArray(picture.blocks) ||
      !Array.isArray(picture.columns) ||
      !Array.isArray(picture.rows) ||
      !isFinitePair(table?.at) ||
      !picture.texts.every((t) => isFinitePair(t?.at)) ||
      !picture.blocks.every((b) => isFinitePair(b?.at))
    ) {
      return reference.tableBox(table, picture, styleOf, blockBox);
    }

    const styles = picture.texts.map((text) => styleAtCall(styleOf(text.textStyle)));
    const boxes = picture.blocks.map((b) => boxAtCall(blockBox ? blockBox(b.block) : b.box));

    const data = {
      op: "box",
      table,
      picture,
      styles: styles.map((s) => s ?? null),
      boxes: boxes.map((b) => b ?? null),
    };

    let bytes = snapshot(data);

    if (bytes && styles.some(textFontOf)) {
      // Preserve each callback result even when two cells ask for
      // the same name and the callback supplies different measurements.
      const faces =
        styles.length <= 100000 &&
        styles.every((s) => !textFontOf(s) || isString(s.font)) &&
        editInk(styles.map((s, i) => withFace({ name: String(i) }, s)));

      bytes = faces && snapshot({ ...data, faces });
    }

    if (bytes && boxes.every(plainBox)) {
      const box = invoke(bytes);

      if (box !== undefined) return box ?? undefined;
    }

    let s = 0,
      b = 0;

    return reference.tableBox(
      table,
      picture,
      () => styles[s++],
      () => boxes[b++],
    );
  }

  function cellStyleOf(style, kind) {
    const value = ask({ op: "style", style, kind });

    if (!value) return reference.cellStyleOf(style, kind);
    const { textStyle, textHeight, align, valign, color, fill, lineweight } = value;

    return {
      textStyle: textStyle ?? undefined,
      textHeight,
      align,
      valign,
      color,
      fill,
      lineweight,
    };
  }

  return {
    cellStyleOf,
    gridCells,
    measureTable,
    tableBox,
    tableMeasures,
    tablePicture,
    tableRows,
    tableMargins: (style) => ask({ op: "margins", style }) ?? reference.tableMargins(style),
    tableMatrix: (table) => ask({ op: "matrix", table }) ?? reference.tableMatrix(table),
    tableParagraph: (table, text) =>
      ask({ op: "paragraph", table, text }) ?? reference.tableParagraph(table, text),
    tableInserts: (table, picture) =>
      ask({ op: "inserts", table, picture }) ?? reference.tableInserts(table, picture),
    tablePictureHandle: (place, part) =>
      ask({ op: "partHandle", place, part }) ?? reference.tablePictureHandle(place, part),
    tableStyleDictionaryHandle: () =>
      ask({ op: "dictionary" }) ?? reference.tableStyleDictionaryHandle(),
    validTableStyleHandle: (name) =>
      ask({ op: "styleHandle", name }) ?? reference.validTableStyleHandle(name),
  };
}
