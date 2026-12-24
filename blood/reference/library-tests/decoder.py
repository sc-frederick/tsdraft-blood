"""Write library-decode.blood: the builder's options from the JSON of a recorded test.

    python3 blood/reference/library-tests/decoder.py

Run it from the repository root after changing a public options struct of the builder.
"""
import glob
import re

FILES = sorted(f for f in glob.glob("blood/builder*.blood") if "test" not in f)
source = "\n".join(open(f).read() for f in FILES)
source = re.sub(r"^\s*//.*$", "", source, flags=re.M)

OPTIONS = """EntityOptions PolylineOptions RectOptions CloudOptions DonutOptions PointOptions EllipseOptions
SplineOptions ControlSplineOptions TextOptions ParagraphOptions AttributeOptions InsertOptions ImageOptions
UnderlayOptions HatchOptions DimensionOptions PlacedDimensionOptions LinearDimensionOptions RadialDimensionOptions
OrdinateDimensionOptions LeaderOptions LeaderBlockOptions TableOptions NewDrawing StandardDrawing LayerOptions
LinetypeOptions TextStyleOptions PatternLineOptions PatternOptions XrefOptions DimensionStyleOptions LeaderStyleOptions
TableStyleOptions CellStyle BlockOptions LayoutOptions ZoneOptions ViewportOptions LinkOptions ViewOptions CellOptions
LinetypeTextOptions LinetypeShapeOptions""".split()

READERS = {
    "f64": "replay_f64", "str": "replay_str", "bool": "replay_bool", "i64": "replay_i64",
    "(f64, f64)": "replay_pair", "(f64, f64, f64, f64)": "replay_area", "Vec<f64>": "replay_numbers",
    "Vec<str>": "replay_vec_str", "Vec<(f64, f64)>": "replay_pairs", "Vec<(str, str)>": "replay_fields",
    "Vec<LinetypeMark>": "replay_marks", "CellStyle": "replay_cell_style_of",
}

# An option that TypeScript writes as one value of several shapes, and Blood as fields of their own:
# the recorded key, the fields it fills, and the lines that read `v`.
SHAPES = [
    ("color", {"color", "rgb"}, "(o.color,o.rgb) = replay_ink(v)?"),
    ("transparency", {"transparency"}, "o.transparency = replay_clear(v)?"),
    ("lineweight", {"lineweight", "linetype"}, "o.lineweight = replay_weight(v)?"),
    ("linetype", {"linetype"}, "o.linetype = replay_line_name(mut d,v)?"),
    ("view", {"view:DrawingView"}, "o.view = replay_view(d,v)?"),
    ("style", {"style"}, "o.style = replay_style_name(mut d,v)?"),
    ("mask", {"mask", "mask_color", "mask_offset"}, "(o.mask,o.mask_color,o.mask_offset) = replay_mask(v)?"),
    ("textMask", {"text_mask", "mask_color"}, "(o.text_mask,o.mask_color) = replay_text_mask(v)?"),
    ("scale", {"scale", "scale_xy"}, "if v.is_array() { o.scale_xy = replay_pair(v)? } else { o.scale = replay_f64(v)? }"),
    ("along", {"along", "angle"}, "if v.is_str() { o.along = replay_str(v)? } else { o.angle = replay_f64(v)? }"),
    ("columnSpan", {"block_scale", "columns:i64"}, "o.columns = replay_i64(v)?"),
    ("rowSpan", {"block_scale", "rows:i64"}, "o.rows = replay_i64(v)?"),
    ("glyph", {"glyph", "number"}, "if v.is_str() { o.glyph = replay_str(v)? } else { o.number = replay_i64(v)? }"),
    ("pointStyle", {"point_style", "point_circle", "point_square", "point_size", "point_percent"}, """replay_known(v,["figure","circle","square","size"])?
        if v.get("figure") is .Some(x) { o.point_style = replay_str(x)? }
        if v.get("circle") is .Some(x) { o.point_circle = replay_bool(x)? }
        if v.get("square") is .Some(x) { o.point_square = replay_bool(x)? }
        if v.get("size") is .Some(x) {
            if x.get("percent") is .Some(part) { o.point_percent = replay_f64(part)? } else { o.point_size = replay_f64(x)? }
        }"""),
    ("columns", {"columns:Vec<f64>", "column_height", "column_count", "column_gutter"}, """replay_known(v,["heights","height","count","gutter"])?
        if v.get("heights") is .Some(x) { o.columns = replay_numbers(x)? }
        if v.get("height") is .Some(x) { o.column_height = replay_f64(x)? }
        if v.get("count") is .Some(x) { o.column_count = replay_i64(x)? }
        if v.get("gutter") is .Some(x) { o.column_gutter = replay_f64(x)? }"""),
    ("pattern", {"pattern", "spacing", "crossed", "scale", "angle", "origin"}, """replay_known(v,["name","scale","angle","origin","spacing","crossed"])?
        if v.get("name") is .Some(x) { o.pattern = replay_str(x)? }
        if v.get("scale") is .Some(x) { o.scale = replay_f64(x)? }
        if v.get("angle") is .Some(x) { o.angle = replay_f64(x)? }
        if v.get("origin") is .Some(x) { o.origin = replay_pair(x)? }
        if v.get("spacing") is .Some(x) { o.spacing = replay_f64(x)? }
        if v.get("crossed") is .Some(x) { o.crossed = replay_bool(x)? }"""),
    ("gradient", {"gradient", "rgb1", "rgb2", "tint", "centered", "angle"}, """replay_known(v,["name","angle","centered","colors","color","tint"])?
        if v.get("name") is .Some(x) { o.gradient = replay_str(x)? }
        if v.get("angle") is .Some(x) { o.angle = replay_f64(x)? }
        if v.get("centered") is .Some(x) { o.centered = replay_bool(x)? }
        if v.get("color") is .Some(x) { o.rgb1 = replay_rgb(x)? }
        if v.get("tint") is .Some(x) { o.tint = replay_f64(x)? }
        if v.get("colors") is .Some(x) {
            if !x.is_array() || x.len() != 2 { fail Untyped { why:"two colors" } }
            o.rgb1 = replay_rgb(x.at(0) ?? x)?
            o.rgb2 = replay_rgb(x.at(1) ?? x)?
        }"""),
    ("frame", {"frame", "no_frame"}, "if replay_bool(v)? { o.frame = true } else { o.no_frame = true }"),
    ("to", {"to", "to_all", "shafts"}, "(o.to,o.to_all,o.shafts) = replay_shafts(v)?"),
    ("toFarSide", {"to_far_side", "far_shafts"}, "(o.to_far_side,o.far_shafts) = replay_far_shafts(v)?"),
    ("title", {"title", "title_cell"}, "if v.is_str() { o.title = replay_str(v)? } else { o.title_cell = [replay_table_cell(v)?] }"),
    ("header", {"header:Vec<str>", "header_cells"}, "(o.header,o.header_cells) = replay_row(v)?"),
    ("rows", {"rows:Vec<Vec<str>>", "cells"}, "(o.rows,o.cells) = replay_rows(v)?"),
    ("rowHeights", {"row_heights"}, "o.row_heights = replay_row_heights(v)?"),
]


def spread(read):
    """Blood assigns one place at a time, so a pair goes through locals."""
    m = re.match(r"\((.*?)\) = (.*)$", read)
    if not m:
        return read
    places = m.group(1).split(",")
    names = [chr(97 + i) for i in range(len(places))]
    return f"let ({','.join(names)}) = {m.group(2)}; " + "; ".join(f"{p} = {x}" for p, x in zip(places, names))


def snake(name):
    return re.sub(r"(?<!^)(?=[A-Z])", "_", name).lower()


def camel(name):
    head, *rest = name.split("_")
    return head + "".join(w.capitalize() for w in rest)


def fields(name):
    m = re.search(r"^pub struct " + name + r" \{\n(.*?)^\}", source, re.M | re.S)
    if not m:
        raise SystemExit("no struct " + name)
    found = []
    for line in m.group(1).splitlines():
        line = line.strip()
        if line:
            found.append(re.match(r"pub (\w+): (.*?)(?: = (.*))?$", line).groups())
    return found


EMPTY = {"f64": "0.0", "i64": "0", "str": '""', "(f64, f64)": "ORIGIN", "Vec<f64>": "[]"}
out = []
for name in OPTIONS:
    found = fields(name)
    held = {f for f, _, _ in found} | {f"{f}:{t}" for f, t, _ in found}
    keys, lines, taken = [], [], set()
    for key, needs, read in SHAPES:
        if key == "lineweight" and name == "LayerOptions" or needs <= held:
            keys.append(key)
            lines.append((key, read))
            # The scale of a cell's block only tells a cell's options from the others.
            taken |= {n.split(":")[0] for n in needs} - ({"linetype"} if key == "lineweight" else {"block_scale"})
    if name == "LeaderOptions":
        lines.append(("mask", "if v.as_bool() == .Some(false) { o.no_mask = true }"))
    if name == "HatchOptions":
        keys.append("bulges")
        lines.append(("bulges", "o.bulges = replay_numbers(v)?"))
        taken.add("bulges")
    if "reset" in held:
        # A recorded false says so, where Blood says which states are left.
        keys += ["off", "frozen", "locked", "plot"]
        for key in ["off", "frozen", "locked", "plot"]:
            normal = "false" if key == "plot" else "true"
            lines.append((key, f"o.{key} = replay_bool(v)?; if o.{key} != {normal} {{ o.reset = true }}"))
        taken |= {"off", "frozen", "locked", "plot", "reset"}
    required = []
    for f, t, default in found:
        if default is None:
            required.append((f, camel(f), t))
        if f in taken:
            continue
        if t not in READERS:
            raise SystemExit(f"{name}.{f}: {t}")
        keys.append(camel(f))
        lines.append((camel(f), f"o.{f} = {READERS[t]}(v)?"))
    text = [f"priv fn replay_{snake(name)}(mut d: DrawingBuilder, n: std.json.DocNode, leave: [str]) -> {name} fails {{ Untyped }} {{"]
    text.append("    replay_known_but(n,[" + ",".join(f'"{k}"' for k in keys) + "],leave)?")
    for f, key, _ in required:
        key = {"to": "to"}.get(key, key)
        text.append(f'    let _ = replay_need(n,"{key}")?')
    text.append(f"    let o = {name} {{" + ", ".join(f" {f}: {EMPTY[t]}" for f, _, t in required) + " }")
    for key, read in lines:
        text.append(f'    if n.get("{key}") is .Some(v) {{ {spread(read)} }}')
    text += ["    move o", "}\n"]
    out.append("\n".join(text))

open("blood/library-decode.blood", "w").write(
    "// Written by reference/library-tests/decoder.py from the builder's public options.\n"
    "// A recorded test holds a call's options as JSON. A value no field can hold fails as Untyped:\n"
    "// in Blood the compiler refuses it.\nnamespace tsdraft\n\n" + "\n".join(out))
