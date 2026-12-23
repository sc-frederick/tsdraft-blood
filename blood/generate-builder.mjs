// The builder accepts the concrete, resolved forms of Drawing's records. Keep
// the spelling and order of the JSON fields independent of the Blood API.
import { readFileSync, writeFileSync } from "node:fs";
import { API } from "typescript/unstable/sync";
import { resolve } from "node:path";
import { layerKey, layoutNameKey } from "../src/layers.ts";
import { PAPERS, PLOT_STYLE_TABLES } from "../src/papers.ts";
import * as linetypes from "../src/linetypes.ts";
import { CLOUD_BULGE } from "../src/polylines.ts";
import * as rules from "../src/rules.ts";
import * as arrowheads from "../src/arrowheads.ts";

const root = resolve(import.meta.dirname, "..");

function drawingSource() {
  const api = new API();

  try {
    return api
      .updateSnapshot({ openProjects: [resolve(root, "tsconfig.json")] })
      .getProjects()[0]
      .program.getSourceFile(resolve(root, "src/drawing.ts"));
  } finally {
    api.close();
  }
}

const source = drawingSource();

const types = new Map(source.statements.filter((s) => s.name).map((s) => [s.name.text, s]));

function fields(name) {
  const node = types.get(name);

  if (!node?.members) throw Error("Expected an interface for " + name);

  const parents =
    node.heritageClauses?.flatMap((h) => h.types.flatMap((t) => fields(t.expression.text))) ?? [];

  return [
    ...parents,
    ...node.members.map((m) => [m.name.text, m.type.getText(), !!m.postfixToken]),
  ];
}

const entities = types
  .get("Entity")
  .type.types.flatMap((t) =>
    t.getText() === "Spline" ? ["FitSpline", "ControlSpline"] : t.getText(),
  );

const tables = {
  Linetype: "linetypes",
  TextStyle: "textStyles",
  HatchPattern: "patterns",
  Xref: "xrefs",
  DimensionStyle: "dimensionStyles",
  LeaderStyle: "leaderStyles",
  TableStyle: "tableStyles",
};

const nested = [
  "PointStyle",
  "LinetypeText",
  "LinetypeGlyph",
  "PatternLine",
  "HatchLoop",
  "TableCellStyle",
  "TableCellContent",
];

const special = [
  "TextAttributeDefinition",
  "ParagraphAttributeDefinition",
  "Viewport",
  "SheetLink",
];

const methods = {
  FitSpline: "spline",
  PointEntity: "point",
  HatchPattern: "pattern",
  SheetLink: "link",
  TextAttributeDefinition: "attribute",
  ParagraphAttributeDefinition: "paragraph_attribute",
};

const snake = (name) => name.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
const method = (name) => methods[name] ?? snake(name);

const input = (name) =>
  ({ TextAttributeDefinition: "Attribute", ParagraphAttributeDefinition: "ParagraphAttribute" })[
    name
  ] ?? name;

const short = {
  Line: ["from", "to"],
  Circle: ["center", "radius"],
  Arc: ["center", "radius", "startAngle", "endAngle"],
  Text: ["at", "value"],
  PointEntity: ["at"],
  Polyline: ["points"],
  FitSpline: ["fitPoints"],
  ControlSpline: ["controlPoints"],
  Ellipse: ["center", "majorAxis", "ratio"],
  Wipeout: ["points"],
  Insert: ["block", "at"],
  Hatch: ["loops"],
};

const custom = {
  "LinetypeGlyph.glyph": "Glyph",
  "PointStyle.size": "PointSize",
  "SheetLink.at": "LinkArea",
  "SheetLink.view": "PaperRect",
  "Table.header": "Vec<TableCell>",
  "Table.rows": "Vec<Vec<TableCell>>",
  "Table.rowHeights": "Vec<Option<f64>>",
  "DimensionStyle.textMask": "TextMask",
  "Polyline.widths": "Vec<Point>",
  "Image.pixels": "Point",
  "Underlay.pageSize": "Point",
  "Insert.scale": "Point",
  "LinearDimension.angle": "f64",
};

const defaults = {
  "OrdinateDimension.origin": "Point { x: 0.0, y: 0.0 }",
  "Linetype.description": '""',
  "Polyline.closed": "false",
  "ControlSpline.degree": "3.0",
  "TextAttributeDefinition.value": '""',
  "ParagraphAttributeDefinition.value": '""',
};

for (const name of ["Text", "Paragraph", ...special.slice(0, 2)]) {
  defaults[name + ".rotation"] = "0.0";
  defaults[name + ".height"] = "0.125";
}

const omit = {
  TextStyle: { widthFactor: 1, obliqueAngle: 0 },
  Xref: { attach: false },
  Polyline: { linetypeGeneration: false },
  ControlSpline: { closed: false },
  FitSpline: { closed: false },
  Table: { rotation: 0 },
  Insert: { rotation: 0 },
  Text: { align: "left", valign: "baseline" },
  Paragraph: { align: "left", valign: "top", lineSpacing: 1, lineSpacingStyle: "at-least" },
  Image: { invertClip: false, transparent: false },
  Underlay: { invertClip: false, monochrome: false, on: true, fade: 0, contrast: 100 },
  DimensionStyle: {
    scale: 1,
    units: "decimal",
    arrowhead: "closed-filled",
    prefix: "",
    suffix: "",
    measurementScale: 1,
    fraction: "inline",
    fractionScale: 1,
    textPlacement: "above",
    textFit: "inside",
    radialText: "aligned",
    angleUnits: "degrees",
    anglePrecision: 0,
    arcSymbol: "before",
  },
  LeaderStyle: {
    scale: 1,
    arrowhead: "closed-filled",
    attachment: "first-line",
    direction: "horizontal",
    verticalAttachment: "center",
    frame: false,
    shaft: "straight",
    blockConnection: "extents",
    blockScale: 1,
  },
};

omit.TextAttributeDefinition = omit.Text;

omit.ParagraphAttributeDefinition = omit.Paragraph;

const stringAliases = new Set([
  "LeaderAttachment",
  "LeaderVerticalAttachment",
  "LeaderSide",
  "LeaderShaftKind",
  "LeaderDirection",
  "LeaderBlockConnection",
  "TextAlign",
  "ParagraphAlign",
  "TextVerticalAlign",
  "ParagraphVerticalAlign",
  "LineSpacingStyle",
  "MarkOrient",
  "PointFigure",
]);

function bloodType(key, t) {
  if (custom[key]) return custom[key];

  if (t === "P" && key.endsWith(".textAt")) return "Point";

  if (key.endsWith(".lineweight") && t.includes("|")) return "Lineweight";

  if (t === "number") return "f64";

  if (t === "boolean") return "bool";

  if (t === "string" || t.startsWith('"') || t.startsWith("(typeof ") || stringAliases.has(t))
    return "str";

  if (t === "Readonly<Record<string, string>>") return "Map<str, str>";

  if (t === "readonly (readonly Point[])[]") return "Vec<Vec<Point>>";

  if (t.startsWith("readonly ") && t.endsWith("[]"))
    return "Vec<" + bloodType("", t.slice(9, -2)) + ">";

  if (
    [
      "Point",
      "EntityColor",
      "EntityTransparency",
      "TableCell",
      "TextMask",
      "HatchGradient",
      "HatchPatternChoice",
      "TableCellStyle",
      "HatchLoop",
      "PatternLine",
      "LinetypeMark",
      "ParagraphColumns",
    ].includes(t)
  )
    return t;
  throw Error(key + ": " + t);
}

const checks = {
  Polyline: "author_prepare_polyline(d, mut o)?",
  ControlSpline: "prepare_control_spline(mut o)?",
  FitSpline: "check_fit_spline(o)?",
  Image: "prepare_image(mut o)?",
  Underlay: "check_underlay(o)?",
  Hatch: "check_hatch(o)?",
  Leader: "check_leader(o)?",
  Table: "check_table(o)?",
  Viewport: "author_prepare_viewport(d, mut o)?",
  Ellipse: "prepare_ellipse(mut o)?",
  Arc: "prepare_arc(mut o)?",
  Text: "author_check_text(d, o)?",
  Paragraph: "check_paragraph(o)?",
  Wipeout: 'if o.points.len() < 3 { fail drawing_error("A wipeout needs at least three points") }',
  HatchPattern: 'if o.lines.is_empty() { fail drawing_error("A pattern needs at least one line") }',
  Xref: "author_path(o.path, true)?",
  Linetype: "author_check_linetype(o)?",
  OrdinateDimension: 'author_choice("axis", o.axis, ["x", "y"])?',
  DimensionStyle: "author_dimension_style(o)?",
  TableCellContent:
    'if o.text.is_some() && o.block.is_some() { fail drawing_error("A cell contains text or a block") }',
  LeaderStyle: "author_leader_style(o)?",
};

const listTypes = new Set();

function value(t, v) {
  if (t === "str" || t === "bool") return "std.json.encode(" + v + ")";

  if (t === "f64") return "author_number(" + v + ")?";

  if (t === "Point") return "author_point(" + v + ")?";

  if (t === "Option<f64>") return "author_nullable(" + v + ")?";

  if (t.startsWith("Vec<")) {
    listTypes.add(t);

    return "author_" + snake(t.replace(/[<>]+/g, "_").replace(/_$/, "")) + "(d, " + v + ")?";
  }

  return "author_" + snake(t) + "(d, " + v + ")?";
}

const choices = {
  TextAlign: "TEXT_ALIGNS",
  TextVerticalAlign: "TEXT_VERTICAL_ALIGNS",
  ParagraphAlign: "PARAGRAPH_ALIGNS",
  ParagraphVerticalAlign: "PARAGRAPH_VERTICAL_ALIGNS",
  LineSpacingStyle: "LINE_SPACING_STYLES",
  MarkOrient: "MARK_ORIENTS",
  LeaderAttachment: "LEADER_ATTACHMENTS",
  LeaderVerticalAttachment: "LEADER_VERTICAL_ATTACHMENTS",
  LeaderSide: "LEADER_SIDES",
  LeaderDirection: "LEADER_DIRECTIONS",
  LeaderShaftKind: "LEADER_SHAFT_KINDS",
  LeaderBlockConnection: "LEADER_BLOCK_CONNECTIONS",
};

function encode(name, field, t, v) {
  const key = name + "." + field;

  if (field === "layer") return "std.json.encode(d.current)";

  if (field === "kind") return "std.json.encode(" + t + ")";

  if (field === "attributes")
    return (
      "author_attributes(d, " +
      (name === "Leader" ? 'o.block ?? ""' : "o.block") +
      ", " +
      v +
      ", " +
      (name === "Leader") +
      ")?"
    );

  if (key === "LinetypeGlyph.scale") return "author_shape_scale(" + v + ")?";

  if (field === "value") return "author_text(" + v + ", " + name.startsWith("Paragraph") + ")?";

  if (
    field === "textStyle" ||
    (field === "style" && (name.startsWith("Text") || name.startsWith("Paragraph")))
  ) {
    return "author_style(d, " + v + ", " + ["TableCellStyle", "Leader"].includes(name) + ")?";
  }

  if (field === "style" && name !== "LinetypeText") {
    const group = { Leader: "leaderStyles", Table: "tableStyles" }[name] ?? "dimensionStyles";

    return 'std.json.encode(author_reference(d, "' + group + '", ' + v + ")?)";
  }

  if (field === "block" && name !== "LeaderStyle")
    return "std.json.encode(author_block_reference(d, " + v + ", " + (name === "Insert") + ")?)";

  if (field === "linetype") return "author_linetype(d, " + v + ")?";

  if (field === "linetypeScale") return "author_scale(d, " + v + ")?";

  if (key === "SheetLink.at") return "author_link_area(d, " + v + ")?";

  if (key === "PointEntity.rotation") return "author_angle(" + v + ", false)?";

  if (key === "LinearDimension.angle") return "author_angle(" + v + ", true)?";

  if (key === "Insert.scale") return "author_insert_scale(" + v + ")?";

  if (["Paragraph.mask", "DimensionStyle.textMask"].includes(key))
    return "author_mask(" + v + ", true)?";

  if (key === "Leader.mask") return "author_mask(" + v + ", false)?";

  if (key === "DimensionStyle.jogAngle") return "author_jog(" + v + ")?";

  if (
    [
      "height",
      "radius",
      "textHeight",
      "ratio",
      "widthFactor",
      "measurementScale",
      "blockScale",
    ].includes(field) ||
    (field === "width" && name !== "Polyline") ||
    (field === "scale" && name !== "Insert")
  )
    return "author_size(" + v + ', "' + field + '")?';

  return value(bloodType(key, t), v);
}

// The statement that adds one field to a record. Names, numbers and points go
// straight in, without a string of their own.
function append(name, field, t, v) {
  const text = encode(name, field, t, v);
  const start = 'author_field(mut out, "' + field + '", ';

  if (field === "kind") return start + JSON.stringify(t) + ")";
  const call = text.match(/^(std\.json\.encode|author_(?:number|point|size|text))\((.*)\)(\??)$/);

  if (!call || (call[1] === "std.json.encode" && bloodType(name + "." + field, t) !== "str"))
    return start + text + ")";

  const writer = call[1] === "std.json.encode" ? "author_name_field" : call[1] + "_field";

  return writer + '(mut out, "' + field + '", ' + call[2] + ")" + call[3];
}

const lines = [
  "// Generated by generate-builder.mjs from src/drawing.ts. Do not edit.",
  "namespace tsdraft",
];

const put = (s) => lines.push(s);

// Every other record goes to a table, a tag or the sheet's links.
const places = (name) =>
  !tables[name] && !name.endsWith("AttributeDefinition") && name !== "SheetLink";

for (const name of [...nested, ...Object.keys(tables), ...special, ...entities]) {
  const nestedRecord = nested.includes(name);
  const group = tables[name];
  const type = input(name);

  // lineExtension is a file field but not a dimensionStyle builder option.
  const members = fields(name).filter(
    ([field]) => !(name === "DimensionStyle" && field === "lineExtension"),
  );

  const options = short[name];
  const params = [];
  const opt = type + "Options";

  for (const str of options ? [opt, type] : [type]) {
    put("\npub struct " + str + " {");

    for (const [field, t, optional] of members) {
      if (["kind", "layer"].includes(field) || (str === opt && options.includes(field))) continue;
      const key = name + "." + field;
      const b = bloodType(key, t);
      const maybe = optional || key === "ControlSpline.knots" || key === "Image.height";
      put(
        "    pub " +
          snake(field) +
          ": " +
          (maybe
            ? "Option<" + b + "> = .None"
            : b + (key in defaults ? " = " + defaults[key] : "")),
      );

      if (options?.includes(field)) params.push(snake(field) + ": " + b);
    }

    if (name === "Polyline") put("    pub radius: Option<f64> = .None");
    put("}");
  }

  if (options) {
    const args = members
      .filter(([f]) => !["kind", "layer"].includes(f))
      .map(([f, t]) => {
        const id = snake(f);

        const copy = [
          "Point",
          "f64",
          "bool",
          "Lineweight",
          "EntityColor",
          "EntityTransparency",
        ].includes(bloodType(name + "." + f, t));

        return id + ": " + (options.includes(f) ? id : "options." + id) + (copy ? "" : ".clone()");
      });

    if (name === "Polyline") args.push("radius: options.radius");
    put(
      "\npub fn DrawingBuilder." +
        method(name) +
        "(mut d: DrawingBuilder, " +
        params.join(", ") +
        ", options: " +
        opt +
        " = " +
        opt +
        " {}) fails { DrawingError } {",
    );
    put(
      "    d.add_" +
        snake(type) +
        "(" +
        type +
        " {\n        " +
        args.join(",\n        ") +
        "\n    })?\n}",
    );
  }

  const methodName = options ? "add_" + snake(type) : method(name);
  put(
    nestedRecord
      ? "\npriv fn author_" +
          snake(name) +
          "(d: DrawingBuilder, o: " +
          type +
          ") -> str fails { DrawingError } {"
      : "\npub fn DrawingBuilder." +
          methodName +
          "(mut d: DrawingBuilder, move o: " +
          type +
          ") fails { DrawingError } {",
  );

  if (!nestedRecord && !["Line", "Circle", "Arc", "Text", "Polyline"].includes(name))
    put('    author_modern(d, "' + method(name) + '")?');

  if (name.endsWith("Dimension") || name === "Leader" || name === "Table")
    put('    author_outside_block(d, "' + method(name) + '")?');

  if (name.endsWith("AttributeDefinition")) put("    author_check_" + method(name) + "(d, o)?");

  if (name === "SheetLink") {
    put("    author_require_sheet(d)?");
    put("    let _ = author_layout_name(o.layout)?");
  }

  if (group)
    put(
      '    o.name = author_definition(d, "' +
        group +
        '", o.name, ' +
        ["patterns", "linetypes", "textStyles"].includes(group) +
        ")?",
    );

  if (checks[name]) put("    " + checks[name]);

  if (members.some(([f, t]) => f === "view" && t === "string"))
    put('    if o.view.is_some() { author_modern(d, "View")? }');
  put(nestedRecord || !places(name) ? '    let out = "{"' : "    let out = author_open(mut d)");

  for (const [field, t, optional] of members.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (field === "kind" && name === "TextAttributeDefinition") continue;
    const key = name + "." + field;

    const maybe =
      field !== "kind" && (optional || key === "ControlSpline.knots" || key === "Image.height");

    const v = maybe ? "v" : "o." + snake(field);
    const indent = maybe ? "        " : "    ";

    if (maybe) put("    if o." + snake(field) + " is .Some(v) {");
    const alias = choices[t] ?? t.match(/typeof (\w+)/)?.[1];

    const allowed =
      {
        arrowhead: Object.keys(
          name === "LeaderStyle" ? arrowheads.LEADER_ARROWHEADS : arrowheads.ARROWHEADS,
        ),
        suppressAngleZeros: arrowheads.ZERO_SUPPRESSIONS,
      }[field] ??
      rules[alias] ??
      arrowheads[alias];

    if (Array.isArray(allowed))
      put(indent + 'author_choice("' + field + '", ' + v + ", " + JSON.stringify(allowed) + ")?");
    let condition = "";
    const plain = omit[name]?.[field];

    if (plain !== undefined)
      condition = "v != " + (Number.isFinite(plain) ? plain.toFixed(1) : JSON.stringify(plain));

    if (key === "Linetype.marks") condition = "!v.is_empty()";
    const stmt = append(name, field, t, v);
    put(indent + (condition ? "if " + condition + " { " + stmt + " }" : stmt));

    if (maybe) put("    }");
  }

  put('    out.push("}")');

  if (name === "Linetype" || name === "TextStyle")
    put("    author_validate_definition(out, " + (name === "TextStyle") + ")?");

  if (name === "LeaderStyle" || name === "DimensionStyle")
    put("    author_validate_note_style(d, out, " + (name === "LeaderStyle") + ")?");

  if (["HatchPattern", "Leader", "TableStyle", "Table"].includes(name))
    put("    author_validate_" + snake(name) + "(d, out)?");

  if (name.endsWith("Dimension")) put("    author_validate_dimension(d, out)?");

  if (nestedRecord) put("    move out");
  else if (group) {
    if (["dimensionStyles", "leaderStyles", "tableStyles", "xrefs"].includes(group)) {
      const arrow = members.some(([field]) => field === "arrowhead")
        ? 'o.arrowhead.clone() ?? ""'
        : '""';

      put('    author_style_handles(mut d, "' + group + '", o.name, ' + arrow + ")?");
    }

    put('    author_store_record(mut d, "' + group + '", o.name, move out)');
  } else if (name.endsWith("AttributeDefinition"))
    put("    author_store_tag(mut d, o.tag, " + name.startsWith("Paragraph") + ", move out)?");
  else if (name === "SheetLink") put("    d.space.links.push(move out)");
  else {
    const line = members.some(([field]) => field === "linetype") ? "o.linetype" : ".None";

    const owner = name.endsWith("Dimension")
      ? ", .Dimension"
      : name === "Image"
        ? ", .Image"
        : name === "Insert"
          ? ", .Insert(o.block.clone())"
          : "";

    put(
      "    author_place(mut d, o.id, move out, " +
        (name === "Viewport") +
        ", " +
        line +
        owner +
        ")?",
    );
  }

  put("}");
}

for (const t of listTypes) {
  const fn = value(t, "items").split("(")[0];
  put("\npriv fn " + fn + "(d: DrawingBuilder, items: " + t + ") -> str fails { DrawingError } {");
  put('    let out = "["\n    for item in items {\n        if out.len() > 1 { out.push(",") }');

  const item = {
    "Vec<str>": "out.push(author_text(item, false)?)",
    "Vec<f64>": "author_number_into(mut out, item)?",
    "Vec<Point>": "author_point_into(mut out, item)?",
  }[t];

  put(
    "        " +
      (item ?? "out.push(" + value(t.slice(4, -1), "item") + ")") +
      '\n    }\n    out.push("]")\n    move out\n}',
  );
}

// The library's six implicitly defined patterns are stored on first use.
put("\npriv fn author_library(key: str) -> Option<Linetype> {\n    match key {");

for (const item of Object.values(linetypes)) {
  if (!item?.name || item !== linetypes.libraryLinetype(item.name)) continue;
  const pattern = item.pattern.map((n) => (Number.isInteger(n) ? n.toFixed(1) : String(n)));
  put(
    '        "' +
      layerKey(item.name) +
      '" => .Some(Linetype { name: "' +
      item.name +
      '", description: ' +
      JSON.stringify(item.description) +
      ", pattern: [" +
      pattern.join(", ") +
      "] }),",
  );
}

put("        _ => .None\n    }\n}");

// Compress adjacent case mappings. A layout and a layer have distinct tables.
for (const [name, key] of [
  ["LAYER", layerKey],
  ["LAYOUT", layoutNameKey],
]) {
  const ranges = [];

  for (let i = 0; i <= 65535; i++) {
    const a = String.fromCharCode(i),
      b = key(a);

    if (a === b) continue;

    if (b.length !== 1) throw Error("Unexpected multi-character key");

    const last = ranges.at(-1),
      to = b.charCodeAt(0);

    if (last && last[1] + 1 === i && last[2] + i - last[0] === to) last[1] = i;
    else ranges.push([i, i, to]);
  }

  put(
    "\npriv const AUTHOR_" +
      name +
      "_FOLDS: [(u32, u32, u32); " +
      ranges.length +
      "] = [\n    " +
      ranges.map((r) => "(" + r.join(", ") + ")").join(",\n    ") +
      "\n]",
  );
}

put("\npriv const AUTHOR_CLOUD_BULGE: f64 = " + CLOUD_BULGE);

put(
  "priv const AUTHOR_WEIGHTS: [f64; " +
    linetypes.LINEWEIGHTS.length +
    "] = [" +
    linetypes.LINEWEIGHTS.map((n) => n.toFixed(2)).join(", ") +
    "]",
);

put("\npriv fn author_paper(name: str) -> Point fails { DrawingError } {\n    match name {");

for (const [name, p] of Object.entries(PAPERS))
  put('        "' + name + '" => xy(' + p.width.toFixed(2) + ", " + p.height.toFixed(2) + "),");

put('        _ => { fail drawing_error("Unknown paper $name") }\n    }\n}');

put(
  '\npriv fn author_plot(name: str) fails { DrawingError } {\n    author_choice("plotStyle", name, ' +
    JSON.stringify(PLOT_STYLE_TABLES) +
    ")?\n}",
);

const path = new URL("./builder-records.blood", import.meta.url);
const output = lines.join("\n") + "\n";

if (process.argv.includes("--check")) {
  if (readFileSync(path, "utf8") !== output) throw Error("Run node blood/generate-builder.mjs");
} else writeFileSync(path, output);
