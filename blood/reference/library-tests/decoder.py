"""Write library-decode.blood: the builder's records from the JSON of a recorded test.

    python3 blood/reference/library-tests/decoder.py

Run it from the repository root after changing a public record of the builder.
"""
import glob
import re

FILES = sorted(f for f in glob.glob("blood/builder*.blood") if "test" not in f)
source = "\n".join(open(f).read() for f in FILES)
source = re.sub(r"^\s*//.*$", "", source, flags=re.M)

# The records a test's options hold, found from the ones the calls take.
ROOTS = """DrawingOptions LayerOptions LineOptions Line PolylineOptions Polyline CircleOptions Circle
PointEntityOptions PointEntity ArcOptions Arc EllipseOptions Ellipse FitSplineOptions FitSpline
ControlSplineOptions ControlSpline TextOptions Text Paragraph InsertOptions Insert LinearDimension
AlignedDimension RadiusDimension DiameterDimension JoggedRadiusDimension AngularDimension
ArcLengthDimension OrdinateDimension Leader Image Underlay HatchOptions Hatch WipeoutOptions Wipeout
Table Linetype TextStyle HatchPattern Xref DimensionStyle LeaderStyle TableStyle Attribute
ParagraphAttribute Viewport HatchLoop Vec<str> Vec<Point> Vec<HatchPattern> LinetypeText LinetypeGlyph TableCellContent Map<str,str>""".split()

# Read by hand in library-builder.blood.
BY_HAND = """HatchGradient MaskFill EntityColor EntityTransparency Lineweight PointSize LinetypeMark Glyph TableCell TextMask
UnderlayFrame HatchPatternChoice GradientColors Point""".split()

PRIMITIVE = {"f64": "replay_f64", "str": "replay_str", "bool": "replay_bool", "u8": "replay_u8", "u64": "replay_u64"}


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
        line = line.strip().rstrip(",")
        if not line:
            continue
        f = re.match(r"pub (\w+): (.*?)(?: = (.*))?$", line)
        if not f:
            raise SystemExit(f"{name}: {line}")
        found.append(f.groups())
    return found


made, out, todo = set(), [], []


def reader(kind):
    """The function that reads a value of this type."""
    if kind in PRIMITIVE:
        return PRIMITIVE[kind]
    if kind.startswith("Vec<") or kind.startswith("Option<") or kind.startswith("Map<"):
        name = "replay_" + re.sub(r"\W+", "_", snake(kind.replace(" ", "").replace("Vec", "vec").replace("Option", "maybe").replace("Map", "map"))).strip("_").replace("__", "_")
        if name not in made:
            made.add(name)
            if kind.startswith("Vec<"):
                inner = kind[4:-1]
                call = reader(inner)
                out.append(f"""priv fn {name}(n: std.json.DocNode) -> {kind} fails {{ Untyped }} {{
    if !n.is_array() {{ fail Untyped {{ why: "a list" }} }}
    let items: {kind} = []
    let it = n.elems()
    while it.next(n) is .Some(item) {{ items.push({call}(item)?) }}
    move items
}}
""")
            elif kind.startswith("Option<"):
                call = reader(kind[7:-1])
                out.append(f"""priv fn {name}(n: std.json.DocNode) -> {kind} fails {{ Untyped }} {{
    if n.is_null() {{ return .None }}
    .Some({call}(n)?)
}}
""")
            else:
                call = reader(kind[4:-1].split(",")[1].strip())
                out.append(f"""priv fn {name}(n: std.json.DocNode) -> {kind} fails {{ Untyped }} {{
    if !n.is_object() {{ fail Untyped {{ why: "a map" }} }}
    let items: {kind} = Map.new()
    let it = n.fields()
    while it.next(n) is .Some(item) {{ items.insert(item.key_str(),{call}(item.value)?) }}
    move items
}}
""")
        return name
    if kind not in BY_HAND and kind not in made:
        made.add(kind)
        todo.append(kind)
    return "replay_" + snake(kind)


def record(name):
    list_ = fields(name)
    text = [f"priv fn replay_{snake(name)}(n: std.json.DocNode) -> {name} fails {{ Untyped }} {{"]
    known = ",".join(f'"{camel(f)}"' for f, _, _ in list_)
    text.append(f"    replay_known(n,[{known}])?")
    required = [(f, t) for f, t, d in list_ if d is None]
    text.append(f"    let o = {name} {{")
    for f, t in required:
        text.append(f'        {f}: {reader(t)}(replay_need(n,"{camel(f)}")?)?,')
    text.append("    }")
    for f, t, d in list_:
        if d is None:
            continue
        if t.startswith("Option<"):
            text.append(f'    if n.get("{camel(f)}") is .Some(v) {{ o.{f} = .Some({reader(t[7:-1])}(v)?) }}')
        else:
            text.append(f'    if n.get("{camel(f)}") is .Some(v) {{ o.{f} = {reader(t)}(v)? }}')
    text.append("    move o")
    text.append("}\n")
    out.append("\n".join(text))


for root in ROOTS:
    reader(root)
while todo:
    record(todo.pop(0))

open("blood/library-decode.blood", "w").write(
    "// Written by reference/library-tests/decoder.py from the builder's public records.\n"
    "// A recorded test holds a call's options as JSON. A value no field can hold fails as Untyped:\n"
    "// in Blood the compiler refuses it.\nnamespace tsdraft\n\n" + "\n".join(out))
