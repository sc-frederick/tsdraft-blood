## createDrawing(options?)

Starts a drawing. With `standard`, the drawing is drawn to it: see `DrawingOptions.standard`.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `units` | allowed | allowed | Defaults to `"in"`. `"cm"`, `"ft"`, `"in"`, `"m"`, `"mm"` |
| `dxf` | allowed | allowed | The DXF version to check the drawing against and export. Defaults to `"R2018"`, which a drawing drawn to a standard is. `"R12"`, `"R2018"` **With a standard** The DXF version to check the drawing against and export. Defaults to `"R2018"`, which a drawing drawn to a standard is. |
| `linetypes` | allowed | — | Define these linetypes in order. Pass a literal list to let the compiler check their names on layers and entities. R2018 without a standard only. |
| `linetypeScale` | allowed | — | The global linetype scale, which multiplies every linetype's pattern. Defaults to 1. Under a standard it is the standard's, and may not be given. |
| `recordCalls` | allowed | allowed | Whether to record the call that draws each entity, so that a `lint` diagnostic names it in `call`. It more than doubles the time the builder takes. Defaults to `false`, or to `true` when `globalThis.TSDRAFT_RECORD_CALLS` is `true`, which a tool that runs drawing files sets before it runs them. |
| `pointStyle` | allowed | allowed | What figure every point plots as, and how big. Defaults to a dot. R2018 only. |
| `standard` | — | allowed | The standard the drawing is drawn to, which `defineStandard` returns. `layer()` then names a layer of the standard, which gives its color, linetype, lineweight and plot flag, an entity's `pen` names a pen of it, and the linetype scale is the standard's. |
| `discipline` | — | allowed | The drawing's discipline, a discipline of the standard: a model drawing's, or a sheet's, under `sheetFiles` `"sheet-per-file"`. An entry of the standard with `byDiscipline` takes that discipline's fields. |
| `fields` | — | allowed | The values the drawing's sheets share in their title blocks, by what a field fills, such as `project`, and by its tag for a field that fills none of them. `titleBlock()` gives a sheet's own, which take their place. Under `sheetFiles` `"one-drawing"` a sheet's number is its layout's name, and `fields` gives none. |

## d.linetype(linetype)

Defines a linetype, or updates the one of the same name. `dashed` and
`DASHED` are the same linetype, as in CAD, and keep the first spelling.
tsdraft exports the linetypes plans use, such as `DASHED` and `HIDDEN`.
Chain this call or keep its return value to use the name in a literal.
A drawing drawn to a standard defines none: its linetypes are the standard's.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `name` | required | — | `string` |
| `description` | allowed | — | Shown beside the name in CAD's linetype lists. Defaults to `""`. |
| `pattern` | required | — | A dash is a positive length, a gap a negative one, and a dot 0. Empty for a solid line. |
| `marks` | allowed | — | Texts and shapes the pattern draws, each at the end of a length of it, in order: see `Linetype.marks`. A text's style is one of the drawing's. |

## d.patterns(file)

Adds hatch patterns, which a hatch names in its `pattern`: the text of a pattern file, which
`parsePatterns` reads, or definitions. tsdraft has no patterns of its own, so pass the firm's
file. A pattern of a name the drawing has replaces it and keeps the first spelling, as
`linetype()` does, and of two of one name in one call the first is added, as CAD programs read
a pattern file. Nothing is added when one is refused. A hatch is checked against its pattern
when it is drawn; one a later pattern of its name makes too dense is left to `lint`.

```ts
d.patterns(readFileSync("firm.pat", "utf8"));
d.hatch(slab, { pattern: { name: "AR-CONC", scale: 0.5 } });
```

## d.textStyle(style)

Defines a text style, or updates the one of the same name. `notes` and `NOTES` are the
same style, and keep the first spelling. `Standard` is in every drawing, with the font
`txt.shx`. A drawing drawn to a standard defines none: its texts' styles are its roles'.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `name` | required | — | `string` |
| `font` | required | — | One of `FONTS`: an SHX font by its file name, a TrueType font by its typeface. |
| `widthFactor` | allowed | — | How wide each character is drawn, as a share of the font's own width, from 0.01 to 100. Defaults to 1. |
| `obliqueAngle` | allowed | — | The slant of each character, in degrees to the right, from -85 to 85. Defaults to 0. |

## d.layer(name, options?, draw?)

Defines or updates a layer. With `draw`, entities drawn inside it go on this layer, as
`layer(name, draw)` or `layer(name, options, draw)`.
`wall` and `WALL` are the same layer, as in CAD, and keep the first spelling.
Options left out keep the values the layer has.

Drawn to a standard, `name` is a layer of the standard, which gives its color, linetype,
lineweight and plot flag, and `options` sets only its states: `off`, `frozen` and `locked`.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `color` | allowed | — | A number from 1 to 255 in the color index CAD programs share. |
| `linetype` | allowed | — | Defaults to `"Continuous"`. It cannot be ByLayer or ByBlock. A name, as `LinetypeChoice` takes one, or a definition. R2018 only. |
| `lineweight` | allowed | — | In millimetres, or `"Default"`, which is 0.25 mm. Defaults to `"Default"`. R2018 only. |
| `off` | allowed | allowed | Hides the layer. R2018 only. **With a standard** Hides the layer. |
| `frozen` | allowed | allowed | Hides the layer and leaves it out of regeneration. Layer "0" cannot be frozen. R2018 only. **With a standard** Hides the layer and leaves it out of regeneration. |
| `locked` | allowed | allowed | Keeps the layer's entities from being edited in CAD. R2018 only. **With a standard** Keeps the layer's entities from being edited in CAD. |
| `plot` | allowed | — | Whether the layer plots. Defaults to `true`. R2018 only. |

## d.view(id, options)

Declares a view: a scale of the standard, by its id, under an id of the drawing's, which
`view()` takes. Any number of viewports can show it at its scale's ratio, and annotation
in model space names the view it is read in. `view.paper(length)` is a length on paper in
drawing units at the view's ratio.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `scale` | — | required | A scale of the drawing's standard, by its id, such as `"1in-10ft"`. |

## d.line(from, to, options?)

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.polyline(points, closed?, options?)

A polyline through `points`, and back to the first when `closed`. `bulges` makes a side an
arc, `width` or `widths` draws the sides wide, and `radius` rounds every corner with an arc,
as a bar's hook is bent: `d.polyline(hook, false, { radius: bend, width: bar })`.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `bulges` | allowed | allowed | The bulge of each side, one for each: 0 for a straight side, and for an arc the tangent of a quarter of the angle it turns through, greater than 0 when it turns counterclockwise. `bulgeThrough` gives the bulge of the arc through a third point. R2018 only. |
| `widths` | allowed | allowed | The width of each side at its start and at its end, one pair for each side. R2018 only. |
| `linetypeGeneration` | allowed | allowed | Runs the linetype's pattern on past each vertex: see `Polyline.linetypeGeneration`. R2018 only. |
| `radius` | allowed | allowed | Rounds every corner with an arc of this radius, tangent to both sides, as a bar's bend or a duct's turn is drawn. The polyline then holds the arcs' ends in place of its corners. With `width` only, not `bulges` or `widths`. R2018 only. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `width` | allowed | allowed | `number` |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.rect(corner, width, height, options?)

A closed rectangle from its lower-left corner, `width` along X and `height` along Y. `radius`
rounds its corners.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `radius` | allowed | allowed | Quarter circles up to half the shorter side. A radius of 0 leaves square corners. R2018 only. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.cloud(outline, options)

A revision cloud along a closed outline: the corners of a rectangle, or an outline drawn
around what changed. It is one closed polyline of arcs from point to point along each side,
each bulging out of the outline, so the cloud crosses nothing inside it. `arc` is about how
far apart each arc's ends are, and `width` draws it wide. An arc that would reach across the
outline, in a notch narrower than it bulges, is refused. R2018 only.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `arc` | required | required | About how far apart the ends of each arc are, in drawing units: each side of the outline holds the whole number of arcs nearest its length over this, and at least one. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `width` | allowed | allowed | `number` |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.donut(center, outside, options?)

A donut: a filled ring `outside` across about `center`, with a hole `inside` across, which
defaults to 0 for a filled dot, such as a bar cut in a section. It is one closed polyline of
two half circles, as wide as the ring. R2018 only.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `inside` | allowed | allowed | The diameter of its hole, less than the outside diameter. Defaults to 0: a filled dot. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.hatch(boundary, options?)

A hatch, filled solid in the current layer's color: one outline's points, or a list of loops.
The area inside an odd number of loops is filled, so a loop inside another is a hole and one
inside a hole fills again, whichever way each runs. A loop's `bulges` make its sides arcs, as
a polyline's do. R2018 only.

With `pattern`, it draws a pattern's lines in its pen instead: a pattern `patterns()` added,
by its name, or lines of its own `spacing` apart, crossed by as many square to them when
`crossed`. A pattern that would draw more than 1,000,000 lines across the loops is refused.

```ts
d.hatch([
  { points: [[0, 0], [8, 0], [8, 0.5], [0, 0.5]] },
  { points: [[3, 0], [3.5, 0], [3.5, 0.5]] },
]);
d.patterns(readFileSync("firm.pat", "utf8"));
d.hatch([[0, 1], [8, 1], [8, 3], [0, 3]], {
  pattern: { name: "AR-CONC", scale: 0.25, angle: 45, origin: [0, 1] },
});
d.hatch([[10, 1], [12, 1], [12, 3], [10, 3]], { pattern: { spacing: 0.125, crossed: true } });
```

With `gradient`, it is filled from one color to another: two colors, or one color and its
tint, `linear` across the loops or in one of the other kinds, turned by `angle`.

```ts
d.hatch([[0, 4], [8, 4], [8, 6], [0, 6]], {
  gradient: { name: "linear", angle: 90, colors: [[30, 120, 200], [255, 255, 255]] },
});
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pattern` | allowed | allowed | The lines it is drawn with in its pen: a pattern that `patterns()` added, by its name, with its `scale`, `angle` and `origin`, or lines of its own, `spacing` apart. Solid when left out. |
| `gradient` | allowed | allowed | Its gradient: two colors, or one color and its tint, never with a pattern. Each color is `[red, green, blue]`, each a whole number from 0 to 255. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.wipeout(points, options?)

A wipeout: a polygon filled with the paper's color, which hides what is drawn before it, such
as the lines behind a note. Its frame shows as `Drawing.wipeoutFrame` says. R2018 only.

```ts
d.wipeout([[2, 2], [5, 2], [5, 3], [2, 3]]);
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.image(path, at, options)

A raster image: the PNG or JPEG file at `path`, from the folder of this drawing's file, with
its lower-left corner at `at`, `width` drawing units wide. `pixels` are the file's own, which
`rasterSize` reads, and its height defaults to the width times the file's height over its
width. `clip` hides what lies outside two corners of a rectangle along its sides or a
polygon, in the drawing's coordinates. R2018 only.

```ts
d.image("aerial.png", [0, 0], { pixels: [4000, 3000], width: 400 });
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `pixels` | required | required | The file's width and height in pixels, which `rasterSize` reads from its bytes. |
| `width` | required | required | How wide the image is along its bottom edge, in drawing units. |
| `height` | allowed | allowed | How high it is. Defaults to the width times the file's height over its width. |
| `rotation` | allowed | allowed | Degrees counterclockwise. Defaults to 0. |
| `clip` | allowed | allowed | The outline that clips it, in the drawing's coordinates: two opposite corners of a rectangle along its sides, or the points of a polygon, three or more. |
| `invertClip` | allowed | allowed | True to show the image outside its clip and hide what the clip holds. |
| `transparent` | allowed | allowed | True to show what is behind the transparent pixels of a PNG. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.underlay(path, at, options)

A page of the PDF file at `path`, from the folder of this drawing's file, with its lower-left
corner at `at` and one drawing unit to an inch of the page, times `scale`. `pageSize` is the
page's own, which `pdfPageSize` reads. `clip` hides what lies outside two corners of a
rectangle along its sides or a polygon, in the drawing's coordinates. R2018 only.

```ts
d.underlay("arch.pdf", [0, 0], { page: "2", pageSize: [36, 24], scale: 48 });
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `page` | allowed | allowed | The page's number from 1, as a string. Defaults to `"1"`. |
| `pageSize` | required | required | The page's width and height in inches, which `pdfPageSize` reads from the file. |
| `scale` | allowed | allowed | Drawing units to an inch of the page. Defaults to 1. |
| `rotation` | allowed | allowed | Degrees counterclockwise. Defaults to 0. |
| `clip` | allowed | allowed | The outline that clips it, in the drawing's coordinates: two opposite corners of a rectangle along the page's sides, or the points of a polygon, three or more. |
| `invertClip` | allowed | allowed | True to show the page outside its clip and hide what the clip holds. |
| `fade` | allowed | allowed | How far its colors are mixed toward white, a whole number from 0 to 80. Defaults to 0. |
| `contrast` | allowed | allowed | How far its lightness keeps from a middle gray, a whole number from 20 to 100. Defaults to 100. |
| `monochrome` | allowed | allowed | True to plot it in grays. |
| `on` | allowed | allowed | False to show its frame alone. Defaults to true. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.circle(center, radius, options?)

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.point(at, options?)

A point at `at`, which plots as the figure the drawing's `pointStyle` gives, turned by
`rotation` degrees counterclockwise. R2018 only.

```ts
const d = createDrawing({ pointStyle: { figure: "cross", circle: true, size: 0.25 } });
d.point([10, 5]);
d.point([12, 5], { rotation: 30 });
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `rotation` | allowed | allowed | How far the figure is turned, in degrees counterclockwise. Brought into 0 up to 360. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.arc(center, radius, startAngle, endAngle, options?)

Arc from `startAngle` counterclockwise to `endAngle`. Angles are stored
from 0 up to 360, so -90 becomes 270, because the leading CAD app's AUDIT rejects
angles outside that range.

Angles are written with 6 decimals. An arc within 0.000001 degrees of a
full turn would be written with equal angles, which that app holds as an
arc of no length, so it throws: draw a circle instead.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.ellipse(center, majorAxis, ratio, options?)

An ellipse about `center`, with `majorAxis` from the center to one end of its major axis and
`ratio` its minor radius over its major, above 0 and at most 1. With `startParameter` and
`endParameter`, an arc of it, counterclockwise from one to the other. A parameter is not the
angle a point is at, except at multiples of 90 degrees: see `Ellipse`. R2018 only.

```ts
d.ellipse([10, 5], [4, 0], 0.5);
d.ellipse([10, 5], [0, 3], 0.6, { startParameter: 0, endParameter: 180 });
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `startParameter` | allowed | allowed | For an arc of the ellipse, the parameter it starts at, in degrees counterclockwise from the end of the major axis. Given with `endParameter` or not at all. Brought into 0 up to 360. |
| `endParameter` | allowed | allowed | For an arc of the ellipse, the parameter it ends at, in degrees. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.spline(fitPoints, options?)

A spline through `fitPoints`: the cubic the leading CAD app's `SPLINE` fits through them, its
knots spaced by the chords, with the tangents given at its ends or worked out from the points. `closed` runs it from the last
point back to the first, smooth through it. R2018 only.

```ts
d.spline([[0, 0], [10, 4], [20, 2], [30, 6]]);
d.spline([[0, 0], [10, 4], [20, 2]], { startTangent: [0, 1] });
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `startTangent` | allowed | allowed | The direction it leaves the first point in. Worked out from the points when left out. |
| `endTangent` | allowed | allowed | The direction it arrives at the last point in. Worked out from the points when left out. |
| `closed` | allowed | allowed | True to run from the last point back to the first, smooth through it. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.controlSpline(controlPoints, options?)

A spline by its control points: a B-spline of `degree`, 3 unless given, with clamped uniform
knots unless `knots` are given, rational with `weights`. `closed` makes it periodic: without
`knots`, its first `degree` control points are added again at the end, with uniform knots, so
it closes smooth on them. R2018 only.

```ts
d.controlSpline([[0, 0], [5, 8], [10, 0], [15, 8]]);
d.controlSpline([[0, 0], [0, 5], [5, 5]], { degree: 2, weights: [1, Math.SQRT1_2, 1] });
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `degree` | allowed | allowed | From 1 up to `SPLINE_DEGREE_MOST`. Defaults to 3. |
| `knots` | allowed | allowed | As many as the control points and the degree together, and one more, none less than the one before. Defaults to clamped uniform knots: the degree and one more of 0, then 1, 2 and on, and the degree and one more of the last. |
| `weights` | allowed | allowed | One for each control point, each above 0, for a rational spline. |
| `closed` | allowed | allowed | True for a periodic spline, smooth where it joins. Without `knots`, the first `degree` control points are added again at the end, with uniform knots, so the curve closes on them. |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. |

## d.text(at, value, options?)

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `rotation` | allowed | allowed | Degrees counterclockwise. |
| `align` | allowed | allowed | Where `at` is along the text's line. Defaults to `"left"`. R2018 only. `"center"`, `"left"`, `"middle"`, `"right"` |
| `valign` | allowed | allowed | Where `at` is up and down the text's line. Defaults to `"baseline"`. R2018 only. `"baseline"`, `"bottom"`, `"middle"`, `"top"` |
| `height` | allowed | — | Defaults to 0.125. A text with a role takes the role's. |
| `style` | allowed | — | A text style of the drawing, or a definition of one. Defaults to `"Standard"`. R2018 only. A text with a role is in the role's text style. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. In model space, the view a text with a role is read in, which `view()` returns. |
| `role` | — | allowed | A text role of the drawing's standard, which gives the text its text style and the height it plots at: that height on a layout and in a block, and `view.paper` of it in model space. |

## d.paragraph(value, options)

Paragraph text: one entity whose lines wrap at `width` and break at each line feed, held as
the leading CAD app's multi-line text. Its box is placed by `at`, which `align` and `valign`
name a point of, its upper left corner by default. The value may hold that app's inline
codes, which `underline`, `bold`, `stack`, `superscript`, `subscript` and `plain` write, and
a line feed in it is written as `\P`. R2018 only.

```ts
d.paragraph(`GENERAL NOTES\n1. ALL WORK SHALL COMPLY WITH ${underline("THE CODES")}.`, {
  at: [1, 10],
  width: 4,
  height: 0.1,
});
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for the entity that no other entity of the drawing has: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. Diagnostics and `toSVG` carry it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `linetype` | allowed | — | A linetype as `LinetypeChoice` takes one: `"Continuous"`, `"ByBlock"`, `"ByLayer"`, one of the library's by name, or a definition. R2018 only. Under a standard, a linetype of the standard by name, which the drawing then has. |
| `lineweight` | allowed | allowed | In millimetres, or `"ByLayer"`, `"ByBlock"` or `"Default"`. R2018 only. Under a standard, `"ByLayer"` or `"ByBlock"`, and a pen gives a lineweight. |
| `linetypeScale` | allowed | allowed | Its own linetype scale, a positive number. Defaults to 1. R2018 only. |
| `at` | required | required | The point of the paragraph's box `align` and `valign` name. |
| `width` | allowed | allowed | The width its lines wrap at. Missing, its lines break only at a line feed. |
| `rotation` | allowed | allowed | Degrees counterclockwise. |
| `align` | allowed | allowed | Where `at` is across the box, and how the lines are set in it. Defaults to `"left"`. `"center"`, `"left"`, `"right"` |
| `valign` | allowed | allowed | Where `at` is up and down the box. Defaults to `"top"`. `"bottom"`, `"middle"`, `"top"` |
| `lineSpacing` | allowed | allowed | A factor of the spacing of its lines, from 0.25 to 4. Defaults to 1. |
| `lineSpacingStyle` | allowed | allowed | Defaults to `"at-least"`. `"at-least"`, `"exactly"` |
| `columns` | allowed | allowed | Columns its lines flow through, each `width` wide, in drawing units: `{ count, height }` for that many, `{ height }` for as many as it takes, or `{ heights }` for one of each height. |
| `mask` | allowed | allowed | A mask behind it, which hides what is drawn before it there: `true` for the drawing's background, or `{ color, offsetFactor }`, over its box grown by the factor less one times its height, 1.5 unless given. |
| `height` | allowed | — | Defaults to 0.125. A text with a role takes the role's. |
| `style` | allowed | — | A text style of the drawing, or a definition of one. Defaults to `"Standard"`. R2018 only. A text with a role is in the role's text style. |
| `pen` | — | allowed | A pen of the drawing's standard, whose lineweight the entity takes. |
| `view` | — | allowed | The model view this linework belongs to, as returned by `view()`. Leave it out for geometry shared across views. It does not scale the linework. In model space, the view a paragraph with a role is read in, which `view()` returns. |
| `role` | — | allowed | A text role of the drawing's standard, which gives the text its text style and the height it plots at: that height on a layout and in a block, and `view.paper` of it in model space. |

## d.block(name, options, draw)

Defines a block: what `draw` draws goes in the block and not in the drawing, in the
block's own coordinates, and `insert` then places it. Inside `draw` the current layer
starts as `"0"`, which in a block stands for the layer of each insert, and `layer()` puts
entities on a layer of their own. A block is defined once, and not inside another.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `base` | allowed | allowed | The point of the block that an insert puts at its `at`. Defaults to `[0, 0]`. |

## d.xref(name, path, options?)

References another drawing's DWG file as an xref, under a name that no block and no other
xref has. `insert(name, at)` then places it, as it places a block, and the leading CAD app
loads the file and draws it there each time it opens this drawing. `path` leads from the folder
of this drawing's file to the DWG file, such as `"base.dwg"` or `"../survey/base.dwg"`.
The xref is an overlay unless `attach` is true: a drawing that references this one draws an
attachment too, and never an overlay.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `attach` | allowed | allowed | `boolean` |

## d.attribute(tag, at, options?)

Adds an attribute definition to the block being drawn: a text that each insert of the
block carries with a value of its own, under `tag`. It is placed and justified as `text()`
places a text, or with `kind: "paragraph"` as `paragraph()` places a paragraph, whose value
and each insert's hold a paragraph's codes, and goes on the current layer.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `kind` | allowed | allowed | `"paragraph"` Defaults to `"text"`. |
| `value` | allowed | allowed | The value of an insert that does not set the attribute, with a paragraph's codes: a line feed in it is written as `\P`. Defaults to `""`. The value of an insert that does not set the attribute. Defaults to `""`. |
| `width` | allowed | allowed | The width its lines wrap at. Missing, its lines break only at a line feed. |
| `align` | allowed | allowed | Where `at` is across the box, and how the lines are set in it. Defaults to `"left"`. `"center"`, `"left"`, `"right"` Where `at` is along the text's line. Defaults to `"left"`. `"center"`, `"left"`, `"middle"`, `"right"` |
| `valign` | allowed | allowed | Where `at` is up and down the box. Defaults to `"top"`. `"bottom"`, `"middle"`, `"top"` Where `at` is up and down the text's line. Defaults to `"baseline"`. `"baseline"`, `"bottom"`, `"middle"`, `"top"` |
| `lineSpacing` | allowed | allowed | A factor of the spacing of its lines, from 0.25 to 4. Defaults to 1. |
| `lineSpacingStyle` | allowed | allowed | Defaults to `"at-least"`. `"at-least"`, `"exactly"` |
| `prompt` | allowed | allowed | What CAD asks for when the block is inserted by hand. Defaults to the tag. |
| `rotation` | allowed | allowed | Degrees counterclockwise. |
| `height` | allowed | — | Defaults to 0.125. A text with a role takes the role's. |
| `style` | allowed | — | A text style of the drawing, or a definition of one. Defaults to `"Standard"`. R2018 only. A text with a role is in the role's text style. |
| `role` | — | allowed | A text role of the drawing's standard, which gives the text its text style and the height it plots at: that height on a layout and in a block, and `view.paper` of it in model space. |

## d.insert(block, at, options?)

Places a block or an xref of the drawing with its base point at `at`, on the current
layer. Inside `block()`, it places it in the block being drawn. In model space under a
standard, `view` scales it by `view.paper(1)`, so a block drawn in paper units plots at its
size.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for the insert that no other entity of the drawing has. The insert's attributes keep their handles with it. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `rotation` | allowed | allowed | Degrees counterclockwise, about the insert's point. Defaults to 0. |
| `attributes` | allowed | allowed | A value for each attribute to set, by its tag. The others have their default values. |
| `scale` | allowed | allowed | One number for both axes, or `[x, y]`. Defaults to 1. A negative scale mirrors the block, and no scale may be 0. An insert with a view takes the view's. |
| `view` | — | allowed | In model space, the view the insert is read in, which `view()` returns. The insert's scale is then `view.paper(1)`, so a block drawn in paper units plots at its size. An insert in model space of a block that holds texts with roles names one. |

## d.dimensionStyle(style)

Defines a dimension style: the text style and height of its dimensions' text, their
arrowheads, how far the extension lines start from the points and run past the dimension
line, the gap under the text, and how a measurement is written. The sizes are the sizes a
dimension plots at, and `scale` multiplies each: `fromPaper(1, "in", view)` for dimensions
in model space that a viewport shows at the view's ratio, and 1, the default, for
dimensions on a layout. A style is defined once, under a name no other has. A drawing drawn
to a standard defines none: its dimensions name the standard's styles by their ids.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `name` | required | — | `string` |
| `textStyle` | allowed | — | A text style of the drawing. Defaults to `"Standard"`. |
| `textHeight` | required | — | The height of the text, greater than 0. |
| `arrowhead` | allowed | — | One of `ARROWHEADS`. Defaults to `"closed-filled"`. |
| `arrowSize` | required | — | The length of an arrowhead, or 0 for none. |
| `extensionOffset` | required | — | How far from its point an extension line starts. |
| `extensionBeyond` | required | — | How far an extension line runs past the dimension line. |
| `textGap` | required | — | The gap between the dimension line and the text above it. |
| `scale` | allowed | — | What every size is multiplied by, greater than 0. Defaults to 1. |
| `units` | allowed | — | `"decimal"`, the default, or `"architectural"`, which writes feet and inches with a fraction, such as `4'-1 7/16"`, taking a length times the measurement scale as inches. |
| `precision` | required | — | From 0 to 8: the decimals of a measurement in decimal units, and in architectural units the least fraction of an inch, 1 over 2 to this power: 0 for whole inches, 4 for 1/16". |
| `prefix` | allowed | — | Written before each measurement. |
| `suffix` | allowed | — | Written after each measurement, such as `"'"` for feet. |
| `suppressZeros` | allowed | — | The zeros a measurement in decimal units leaves out. Defaults to none. `"both"`, `"leading"`, `"trailing"` |
| `feetInchZeros` | allowed | — | The zeros a measurement in architectural units writes: `"inches"`, the default, writes `4'-0"` and `6"`, `"feet"` writes `4'` and `0'-6"`, `"both"` writes `4'-0"` and `0'-6"`, and `"neither"` writes `4'` and `6"`. |
| `measurementScale` | allowed | — | What a length is multiplied by before it is written, greater than 0. Defaults to 1. |
| `fraction` | allowed | — | In architectural units, how the fraction of an inch is written: `"inline"`, the default, as `4'-1 7/16"`, `"stacked"` over a bar, or `"diagonal"` beside a slash. |
| `fractionScale` | allowed | — | A stacked fraction's height as a share of the text's, from 0.25 to 1. Defaults to 1. |
| `textPlacement` | allowed | — | The text `"above"` the dimension line, the default, or `"centered"` in a break of it. |
| `textFit` | allowed | — | Keep a tight measurement inside, or let it move outside. "leader" is shorthand for outside on a leader. `"inside"`, `"leader"`, `"outside"` |
| `textMove` | allowed | — | How linear and aligned dimensions move text. Defaults to "line", or "leader" for the shorthand. `"free"`, `"leader"`, `"line"` |
| `dimensionLineweight` | allowed | — | The lineweight of the dimension line and its arrowheads, in millimetres, one of `Lineweight`. |
| `extensionLineweight` | allowed | — | The lineweight of the extension lines, in millimetres, one of `Lineweight`. |
| `radialText` | allowed | — | A radial dimension's text `"aligned"` along its line, the default, or `"horizontal"`. |
| `jogAngle` | allowed | — | The angle of a jogged radius dimension's jog to its line, in degrees from 5 to 90. Defaults to 45. |
| `angleUnits` | allowed | — | The units an angular dimension writes its angle in: `"degrees"`, the default, as `45.5°`, `"degrees-minutes-seconds"`, as `45°30'`, `"grads"`, as `50.56g`, or `"radians"`, as `0.79r`. |
| `anglePrecision` | allowed | — | How many decimals an angle takes, from 0, the default, to 8. In degrees, minutes and seconds, 0 writes the degrees, 1 and 2 the minutes too, 3 and 4 the seconds, and more the seconds' decimals. |
| `suppressAngleZeros` | allowed | — | The zeros an angle leaves out, as `suppressZeros` does for a length. `"both"`, `"leading"`, `"trailing"` |
| `textMask` | allowed | — | A mask behind the text: `true` for the drawing's background, or a color index of its own, over the text's box grown by a quarter of its height. Defaults to none. |
| `arcSymbol` | allowed | — | Where an arc length dimension draws the arc symbol: `"before"` its text, the default, `"above"` it, or `"none"`. |

## d.linearDimension(from, to, line, options)

Draws a linear dimension on the current layer: the distance from `from` to `to` along X,
or along `options.along`, with its dimension line through `line`. The leading CAD app holds it
as a dimension, which reads its length again when its points move.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `along` | allowed | allowed | The direction it measures along: `"x"`, the default, `"y"`, or an angle in degrees counterclockwise from +X. |
| `textPlacement` | allowed | allowed | Override the style for this dimension. Draw text above the line or centered in a break. `"above"`, `"centered"` |
| `textAt` | allowed | allowed | The point held for text placed by the drafter. Omit it for automatic placement. |
| `textMove` | allowed | allowed | Override the style's movement for this dimension alone. "free" centers the text at textAt. `"free"`, `"leader"`, `"line"` |
| `style` | required | allowed | A dimension style of the drawing. **With a standard** A dimension style of the standard, by its id. Defaults to its `defaultDimensionStyle`. |
| `scale` | allowed | — | Its own overall scale, `DIMSCALE`, in place of its style's. |
| `text` | allowed | allowed | A text to draw in place of the measurement, in which `<>` stands for the measurement: `"<> TYP"`, or `"VARIES"`. |
| `textBelow` | allowed | allowed | Words under the dimension line, opposite its text: `"WINDOW HEAD HT."`. `<>` in them stands for the measurement where `text` holds none. **With a standard** Words under the dimension line, opposite its text, as `textBelow` of a drawing's own style. |
| `id` | allowed | allowed | A name for the dimension that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `view` | — | allowed | In model space, the view the dimension is read in, which `view()` returns. |

## d.alignedDimension(from, to, offset, options)

Draws an aligned dimension on the current layer: the distance from `from` to `to`, with
its dimension line `offset` to the left of the way from the first to the second, or to the
right for an offset less than 0.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `style` | required | allowed | A dimension style of the drawing. **With a standard** A dimension style of the standard, by its id. Defaults to its `defaultDimensionStyle`. |
| `scale` | allowed | — | Its own overall scale, `DIMSCALE`, in place of its style's. |
| `text` | allowed | allowed | A text to draw in place of the measurement, in which `<>` stands for the measurement: `"<> TYP"`, or `"VARIES"`. |
| `textBelow` | allowed | allowed | Words under the dimension line, opposite its text: `"WINDOW HEAD HT."`. `<>` in them stands for the measurement where `text` holds none. **With a standard** Words under the dimension line, opposite its text, as `textBelow` of a drawing's own style. |
| `id` | allowed | allowed | A name for the dimension that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `textPlacement` | allowed | allowed | Override the style for this dimension. Draw text above the line or centered in a break. `"above"`, `"centered"` |
| `textAt` | allowed | allowed | The point held for text placed by the drafter. Omit it for automatic placement. |
| `textMove` | allowed | allowed | Override the style's movement for this dimension alone. "free" centers the text at textAt. `"free"`, `"leader"`, `"line"` |
| `view` | — | allowed | In model space, the view the dimension is read in, which `view()` returns. |

## d.radiusDimension(center, point, options)

Draws a radius dimension on the current layer: the distance from `center` to `point`, a point
of the circle or arc it measures, read with an R. Its line runs from the center through
`point`, and its text stands outside the circle unless `options.textFromCenter` places it.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `textFromCenter` | allowed | allowed | How far the middle of its text is from the center, along its line, past the center for less than 0. Left out, the text stands outside the circle, past the arrowhead. **With a standard** How far the middle of its text is from the center, as `RadiusDimensionOptions` says. |
| `textPlacement` | allowed | allowed | Override the style for this dimension. Draw text above the line or centered in a break. `"above"`, `"centered"` |
| `style` | required | allowed | A dimension style of the drawing. **With a standard** A dimension style of the standard, by its id. Defaults to its `defaultDimensionStyle`. |
| `scale` | allowed | — | Its own overall scale, `DIMSCALE`, in place of its style's. |
| `text` | allowed | allowed | A text to draw in place of the measurement, in which `<>` stands for the measurement: `"<> TYP"`, or `"VARIES"`. |
| `textBelow` | allowed | allowed | Words under the dimension line, opposite its text: `"WINDOW HEAD HT."`. `<>` in them stands for the measurement where `text` holds none. **With a standard** Words under the dimension line, opposite its text, as `textBelow` of a drawing's own style. |
| `id` | allowed | allowed | A name for the dimension that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `view` | — | allowed | In model space, the view the dimension is read in, which `view()` returns. |

## d.diameterDimension(center, point, options)

Draws a diameter dimension on the current layer: twice the distance from `center` to `point`,
read with a diameter sign. Its line runs through the center from `point` to the point
opposite, and its text stands at `point`'s end, outside the circle unless
`options.textFromCenter` places it.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `textFromCenter` | allowed | allowed | How far the middle of its text is from the center, along its line, past the center for less than 0. Left out, the text stands outside the circle, past the arrowhead. **With a standard** How far the middle of its text is from the center, as `RadiusDimensionOptions` says. |
| `textPlacement` | allowed | allowed | Override the style for this dimension. Draw text above the line or centered in a break. `"above"`, `"centered"` |
| `style` | required | allowed | A dimension style of the drawing. **With a standard** A dimension style of the standard, by its id. Defaults to its `defaultDimensionStyle`. |
| `scale` | allowed | — | Its own overall scale, `DIMSCALE`, in place of its style's. |
| `text` | allowed | allowed | A text to draw in place of the measurement, in which `<>` stands for the measurement: `"<> TYP"`, or `"VARIES"`. |
| `textBelow` | allowed | allowed | Words under the dimension line, opposite its text: `"WINDOW HEAD HT."`. `<>` in them stands for the measurement where `text` holds none. **With a standard** Words under the dimension line, opposite its text, as `textBelow` of a drawing's own style. |
| `id` | allowed | allowed | A name for the dimension that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `view` | — | allowed | In model space, the view the dimension is read in, which `view()` returns. |

## d.joggedRadiusDimension(center, point, start, jog, options)

Draws a jogged radius dimension on the current layer: the distance from `center` to `point`,
for an arc whose center is far off. Its line starts at `start`, jogs across at `jog`, and runs
on toward the center to `point`, with its text along the last stretch.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `style` | required | allowed | A dimension style of the drawing. **With a standard** A dimension style of the standard, by its id. Defaults to its `defaultDimensionStyle`. |
| `scale` | allowed | — | Its own overall scale, `DIMSCALE`, in place of its style's. |
| `text` | allowed | allowed | A text to draw in place of the measurement, in which `<>` stands for the measurement: `"<> TYP"`, or `"VARIES"`. |
| `textBelow` | allowed | allowed | Words under the dimension line, opposite its text: `"WINDOW HEAD HT."`. `<>` in them stands for the measurement where `text` holds none. **With a standard** Words under the dimension line, opposite its text, as `textBelow` of a drawing's own style. |
| `id` | allowed | allowed | A name for the dimension that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `textPlacement` | allowed | allowed | Override the style for this dimension. Draw text above the line or centered in a break. `"above"`, `"centered"` |
| `view` | — | allowed | In model space, the view the dimension is read in, which `view()` returns. |

## d.angularDimension(vertex, from, to, at, options)

Draws an angular dimension on the current layer: the angle at `vertex` between the lines to
`from` and to `to`, with its arc through `at`. The arc's point picks which angle, so the order
of `from` and `to` means nothing.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `style` | required | allowed | A dimension style of the drawing. **With a standard** A dimension style of the standard, by its id. Defaults to its `defaultDimensionStyle`. |
| `scale` | allowed | — | Its own overall scale, `DIMSCALE`, in place of its style's. |
| `text` | allowed | allowed | A text to draw in place of the measurement, in which `<>` stands for the measurement: `"<> TYP"`, or `"VARIES"`. |
| `textBelow` | allowed | allowed | Words under the dimension line, opposite its text: `"WINDOW HEAD HT."`. `<>` in them stands for the measurement where `text` holds none. **With a standard** Words under the dimension line, opposite its text, as `textBelow` of a drawing's own style. |
| `id` | allowed | allowed | A name for the dimension that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `textPlacement` | allowed | allowed | Override the style for this dimension. Draw text above the line or centered in a break. `"above"`, `"centered"` |
| `view` | — | allowed | In model space, the view the dimension is read in, which `view()` returns. |

## d.arcLengthDimension(center, radius, startAngle, endAngle, at, options)

Draws an arc length dimension on the current layer: the length of the arc about `center` of
`radius`, counterclockwise from `startAngle` to `endAngle` in degrees, as `arc` takes them,
with its own arc through `at`.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `style` | required | allowed | A dimension style of the drawing. **With a standard** A dimension style of the standard, by its id. Defaults to its `defaultDimensionStyle`. |
| `scale` | allowed | — | Its own overall scale, `DIMSCALE`, in place of its style's. |
| `text` | allowed | allowed | A text to draw in place of the measurement, in which `<>` stands for the measurement: `"<> TYP"`, or `"VARIES"`. |
| `textBelow` | allowed | allowed | Words under the dimension line, opposite its text: `"WINDOW HEAD HT."`. `<>` in them stands for the measurement where `text` holds none. **With a standard** Words under the dimension line, opposite its text, as `textBelow` of a drawing's own style. |
| `id` | allowed | allowed | A name for the dimension that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `textPlacement` | allowed | allowed | Override the style for this dimension. Draw text above the line or centered in a break. `"above"`, `"centered"` |
| `view` | — | allowed | In model space, the view the dimension is read in, which `view()` returns. |

## d.ordinateDimension(feature, leaderEnd, options)

Draws an ordinate dimension on the current layer: the distance from `options.origin`, or from
`[0, 0]`, to `feature` along `options.axis`, on a leader from near `feature` to `leaderEnd`.
Give `textAt` to place the text. The leader follows it unless `textMove` is `"free"`.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `axis` | required | required | `"x"` gives the feature's X from the origin, with its leader along Y; `"y"` its Y. |
| `origin` | allowed | allowed | The point it measures from. Defaults to `[0, 0]`. |
| `textPlacement` | allowed | allowed | Override the style for this dimension. Draw text above the line or centered in a break. `"above"`, `"centered"` |
| `textAt` | allowed | allowed | The point held for text placed by the drafter. Omit it for automatic placement. |
| `textMove` | allowed | allowed | Override the style's movement for this dimension alone. "free" centers the text at textAt. `"free"`, `"leader"`, `"line"` |
| `style` | required | allowed | A dimension style of the drawing. **With a standard** A dimension style of the standard, by its id. Defaults to its `defaultDimensionStyle`. |
| `scale` | allowed | — | Its own overall scale, `DIMSCALE`, in place of its style's. |
| `text` | allowed | allowed | A text to draw in place of the measurement, in which `<>` stands for the measurement: `"<> TYP"`, or `"VARIES"`. |
| `textBelow` | allowed | allowed | Words under the dimension line, opposite its text: `"WINDOW HEAD HT."`. `<>` in them stands for the measurement where `text` holds none. **With a standard** Words under the dimension line, opposite its text, as `textBelow` of a drawing's own style. |
| `id` | allowed | allowed | A name for the dimension that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `view` | — | allowed | In model space, the view the dimension is read in, which `view()` returns. |

## d.leaderStyle(style)

Defines a leader style: the text style and height of its leaders' notes, their arrowheads,
the length of the landing, the gap between the landing and the note, and which line of the
note the landing meets. The sizes are the sizes a leader plots at, and `scale` multiplies
each: `fromPaper(1, "in", view)` for leaders in model space that a viewport shows at the
view's ratio, and 1, the default, for leaders on a layout. A style is defined once, under a
name no other has. A drawing drawn to a standard defines none: its leaders name the
standard's styles by their ids.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `name` | required | — | `string` |
| `textStyle` | allowed | — | A text style of the drawing. Defaults to `"Standard"`. |
| `textHeight` | required | — | The height of the note's capitals, greater than 0. |
| `arrowhead` | allowed | — | One of `LEADER_ARROWHEADS`. Defaults to `"closed-filled"`. |
| `arrowSize` | required | — | The length of an arrowhead, or 0 for none. |
| `landing` | required | — | The length of the landing, or 0 for none. |
| `gap` | required | — | The gap between the end of the landing and the note. |
| `attachment` | allowed | — | Where the landing meets the side of the note. Defaults to `"first-line"`. |
| `direction` | allowed | — | `"horizontal"`, the default, or `"vertical"`: the landing meets the note's top or bottom. |
| `verticalAttachment` | allowed | — | Where the landing meets a note above or below it. Defaults to `"center"`. `"center"`, `"line"` |
| `frame` | allowed | — | True for a frame around each note, one gap outside it. Defaults to false. |
| `shaft` | allowed | — | `"straight"`, the default, or `"curved"`: a curve through the tip, each bend and the landing. |
| `block` | allowed | — | A block of the drawing its leaders hold in place of a note, as `{ block }` gives one. |
| `blockConnection` | allowed | — | `"extents"`, the default, or `"insertion"`: how a block meets the landing. |
| `blockScale` | allowed | — | What the block is scaled by, times `scale`, greater than 0. Defaults to 1. |
| `scale` | allowed | — | What every size is multiplied by, greater than 0. Defaults to 1. |

## d.tableStyle(style)

Defines a table style: the text height of its cells, its margins, and the cell style of its
title, its header and its data rows. A table names it by `style`. R2018 only.

```ts
d.tableStyle({ name: "SCHEDULE", textHeight: 0.1, title: { textHeight: 0.15 } });
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `name` | required | required | `string` |
| `textStyle` | allowed | allowed | The text style of its cells. Defaults to `"Standard"`. |
| `textHeight` | required | required | The height of its text's capitals, for each kind of row that gives none of its own. |
| `horizontalMargin` | allowed | allowed | The room between a cell's sides and its content. Defaults to a third of `textHeight`. |
| `verticalMargin` | allowed | allowed | The room between a cell's top and bottom and its content. Defaults to a third of `textHeight`. |
| `title` | allowed | allowed | `TableCellStyle` |
| `header` | allowed | allowed | `TableCellStyle` |
| `data` | allowed | allowed | `TableCellStyle` |

## d.table(options)

Draws a table on the current layer, its upper left corner at `at`: a title in one cell across
its columns, a header row and data rows, each row a list of cells, one for each column, with
`null` for a cell that another spans. The leading CAD app holds it as one table a drafter adds
a row to, resizes and edits cell by cell. R2018 only.

```ts
d.table({
  style: "SCHEDULE",
  at: [1, 10],
  columns: [0.6, 1.2, 2.4],
  title: "DOOR SCHEDULE",
  header: ["MARK", "SIZE", "NOTES"],
  rows: [["D1", "3'-0\" x 7'-0\"", "SOLID CORE"]],
});
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `id` | allowed | allowed | A name for this entity that stays the same when the drawing's code changes around it: 1 to 64 letters A to Z or a to z, digits, `.`, `-` and `_`. No two entities of a drawing share one, whatever its case, in model space or in a block. |
| `style` | required | required | A table style of the drawing. |
| `rotation` | allowed | allowed | Degrees counterclockwise. Defaults to 0. |
| `columns` | required | required | The width of each column, from the left. |
| `title` | allowed | allowed | The title, in one cell across every column. Missing, the table has no title row. |
| `titleHeight` | allowed | allowed | The least height of the title row. |
| `header` | allowed | allowed | The header row, a cell for each column. Missing, the table has no header row. A cell that another spans is `null`. |
| `headerHeight` | allowed | allowed | The least height of the header row. |
| `rows` | required | required | The data rows, from the top, each with a cell for each column. A cell that another spans is `null`. |
| `rowHeights` | allowed | allowed | The least height of each data row, or `null` for as tall as its cells need. |
| `at` | required | required | The upper left corner of the table. |
| `color` | allowed | allowed | A table has no color of its own: its style and its cells give its colors. |
| `transparency` | allowed | allowed | A table has no transparency of its own: CAD programs plot its grid opaque. |

## d.leader(text, options)

Draws a leader on the current layer: the note `text`, one line or a list of lines from the
top, joined by a shaft to each point `options.to` names. The shafts meet at `options.at`,
where the landing starts, and the note is a gap past the landing's end. The leading CAD app
holds it as one multileader, which a drafter moves and edits as one.

```ts
d.leader(["EXISTING WINDOW", "TO BE REPLACED"], { style: "NOTES", at: [40, 30], to: [32, 24] });
d.leader("2x4 STUDS @ 16\" O.C.", { style: "NOTES", at: [40, 30], to: [[32, 24], [34, 20]] });
```

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `style` | required | allowed | A leader style of the drawing. **With a standard** A leader style of the standard, by its id. Defaults to its `defaultLeaderStyle`. |
| `width` | allowed | allowed | The width the note wraps at, greater than 0, in place of none: times the style's scale. **With a standard** The width the note wraps at on paper, greater than 0. |
| `textStyle` | allowed | — | A text style of the drawing for the note, in place of its style's. |
| `textHeight` | allowed | — | The height of the note's capitals, in place of its style's. |
| `arrowSize` | allowed | allowed | The length of each arrowhead, in place of its style's. **With a standard** The length of each arrowhead on paper, in place of its style's. |
| `landing` | allowed | allowed | The length of the landing, in place of its style's. **With a standard** The length of the landing on paper, in place of its style's. |
| `gap` | allowed | allowed | The gap between the landing and the note, in place of its style's. **With a standard** The gap between the landing and the note on paper, in place of its style's. |
| `id` | allowed | allowed | A name for the leader that no other entity of the drawing has. |
| `color` | allowed | allowed | Its own color: an index from 1 to 255, `"ByLayer"`, the default, `"ByBlock"`, or a true color. R2018 only. |
| `transparency` | allowed | allowed | Its own transparency: a whole percent from 0 to 90, `"ByLayer"`, the default, or `"ByBlock"`. R2018 only. |
| `target` | allowed | allowed | Check each arrow against this entity alone. Give its id in the drawing, or its handle in the file an edit adds to or a plan is drawn over. |
| `at` | required | required | Where the shafts meet and the landing starts. |
| `to` | required | required | What the note names: the tip of each shaft, as `LeaderTargets` says, and at least one. |
| `side` | allowed | allowed | Which side of `at` the note is on. Defaults to the side away from the first shaft: right when `at` is not to the left of the shaft's last point before it, or in a vertical style above when `at` is not below it. `"above"`, `"below"`, `"left"`, `"right"` |
| `attachment` | allowed | allowed | Where the landing meets the side of the note. Defaults to its style's. |
| `verticalAttachment` | allowed | allowed | Where the landing meets a note above or below it. Defaults to its style's. `"center"`, `"line"` |
| `frame` | allowed | allowed | True for a frame around the note. Defaults to its style's. |
| `mask` | allowed | allowed | A mask behind the note: `true` for the drawing's background, or `{ color, offsetFactor }`. |
| `shaft` | allowed | allowed | How its shafts run through their points. Defaults to its style's. `"curved"`, `"straight"` |
| `toFarSide` | allowed | allowed | The shafts of a second root on the note's far side, as `to` gives shafts: its point is worked out from the note, on its other side, or above or below it. |
| `view` | — | allowed | In model space, the view the leader is read in, which `view()` returns. |
| `role` | — | allowed | A text role of the standard for the note, in place of its style's. |

## d.layout(name, options?, draw)

Adds a layout: a sheet of `options.paper` that the leading CAD app shows as a tab and plots as
one page, at 1:1 on `DWG To PDF.pc3`. What `draw` draws goes on the sheet and not in model
space, in the paper's units from the sheet's lower-left corner, and `sheet.viewport()`
shows model space on it at a scale. Inside `draw` the current layer starts as `"0"`. A
layout is defined once, and not inside a block or another layout. That app opens a drawing
on its first layout.

Drawn to a standard, a layout is on a sheet format of the standard, which gives its paper,
its plot style table, its title block and its zones: `layout(name, { sheetFormat }, draw)`,
or `layout(name, draw)` for the standard's `defaultSheetFormat`. The sheet's `zone()` and
`drawingArea` lay it out, and `titleBlock()` places its title block.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `paper` | required | — | One of `PAPERS`, such as `"ARCH D"`. |
| `plotStyle` | allowed | — | Defaults to `"monochrome.ctb"`, which plots every color in black. `"DWF Virtual Pens.ctb"`, `"Grayscale.ctb"`, `"acad.ctb"`, `"monochrome.ctb"` |
| `sheetFormat` | — | allowed | A sheet format of the standard, by its id. Defaults to its `defaultSheetFormat`. |

## d.build()

## sheet.zone(name)

A zone of the layout's sheet format, a box of its drawing area that the sheet is laid out by,
such as `views`. Under a standard alone.

## sheet.titleBlock(fields?)

Places the layout's title block: the firm's drawing as an xref at its point, when the title
block has one, and the block of its fields at `[0, 0]` over it, on the title block's layer. A
field is filled from `fields`, then from `createDrawing`'s `fields`, then by the builder:
under `sheetFiles` `"one-drawing"` the number is the layout's name, and the scale is the label
of the one scale the layout's viewports show, or `AS NOTED` when they show more, which the
builder writes when the layout's `draw` returns. Under a standard alone, once on a layout.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `number` | — | allowed | The sheet's number. Under `sheetFiles` `"one-drawing"` it is the layout's name. |
| `title` | — | allowed | `string` |
| `project` | — | allowed | `string` |
| `date` | — | allowed | `string` |
| `scale` | — | allowed | Defaults to the label of the one scale the layout's viewports show, or `AS NOTED`. |
| `drawnBy` | — | allowed | `string` |
| `checkedBy` | — | allowed | `string` |

## sheet.viewport(corner, width, height, view)

Adds a viewport: a rectangle from its lower-left `corner`, in paper units, that shows
model space about `view.center` at `view.ratio`. Its border is on the current layer, and
its view is locked against zooming. Under a standard it shows the options' `view`, at the
view's scale. One viewport of a view may take the view's id; the others give their own
`id`. `frozenLayers` names the layers frozen here alone, by layer name or as `XREF|LAYER`
for a declared xref, and `twist` turns the view that many degrees counterclockwise about
`center`.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `center` | required | required | The point of model space shown at the middle of the viewport, in drawing units. |
| `ratio` | required | — | How many times larger the model is than its plot, as `fromPaper` takes it: 120 for 1" = 10', 96 for 1/8" = 1'-0", 50 for 1:50. |
| `id` | allowed | allowed | A name for the viewport that no entity and no other viewport of the drawing has. **With a standard** A unique viewport id. One viewport of the view may leave this out to take the view's id. |
| `frozenLayers` | allowed | allowed | Layers frozen here alone, by layer name or as `XREF\|LAYER` for a declared xref. |
| `twist` | allowed | allowed | How far the view is turned, in degrees counterclockwise, under a turn. Defaults to 0. |
| `view` | — | required | The view the viewport shows, which `view()` returns. Its scale gives the ratio. |

## sheet.link(at, options)

Makes a place on the sheet go to a sheet when it is clicked in the PDF `toPDF` plots: the
rectangle `at`, `[x0, y0, x1, y1]` in paper units, or the box of the entity whose `id` is `at`,
drawn on this layout before the link. `options.layout` names the sheet it goes to, which may
be drawn later, `view` a rectangle of that sheet's paper to show in place of the whole, and
`title` what a viewer shows for the link. `lint` warns of a sheet the drawing lacks and of a
rectangle off the paper.

| Option | Without a standard | With a standard | Meaning |
| --- | --- | --- | --- |
| `layout` | required | required | The name of the layout. |
| `view` | allowed | allowed | The rectangle of its paper to show, `[x0, y0, x1, y1]` in its paper units. The whole sheet when left out. |
| `title` | allowed | allowed | What a PDF viewer shows for the link. |
