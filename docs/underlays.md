# Underlays

Use `d.underlay` to place a PDF page beneath a plan in R2018. A CAD program needs the original PDF.
A tsdraft preview also needs a [PNG of that page](#plotting).

For a standalone PNG or JPEG, use [an image](images.md).

## Drawing one

`d.underlay(path, at, ...)` places the lower-left corner of a PDF page at `at`. Here page 2
of the architect's plan starts at the origin with a 50% fade.

`pdfinfo -f 2 -l 2 arch/A-101.pdf` prints the page's width and height in points, 72 to an inch.

```blood
let d = create_drawing(units: "ft")
d.on("X-ARCH", color: 8) { d =>
    d.underlay("arch/A-101.pdf", (0.0, 0.0), page: "2", page_size: (36.0, 24.0), scale: 48.0, fade: 50.0)
}
```

### Set the insertion and scale

| Argument    | Value                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------- |
| `path`      | Relative to the drawing file. Use `/` or `\`. Writers store `\`. Absolute paths are refused. |
| `at`        | Lower-left corner of the page                                                                |
| `page`      | Page number as a string, starting at `"1"` (the default)                                     |
| `page_size` | Original page width and height in inches                                                     |
| `scale`     | Drawing units per inch of the PDF. At 1, one inch covers one drawing unit.                   |
| `rotation`  | Degrees counterclockwise about the lower-left corner                                         |

An insert scales and rotates an underlay with the rest of the block. To check scale, compare a
known length on the page with the same distance in drawing units.

### Reuse the same page

Each `PDFUNDERLAY` points to a shared `PDFDEFINITION` for its path and page. The file stores the
reference and placement. The original PDF supplies the contents and page size when reopened.

Both separators count alike. A definition name combines the file stem and page, such as
`A-101 - 2`. Files from different folders with the same stem get a bracketed number after the
stem.

## How it plots

| Goal                                           | Option                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------- |
| Show a rectangle or polygon                    | Set `clip` in drawing coordinates. Two corners define a rectangle aligned to the page. |
| Hide the clipped part instead                  | `invert_clip: true`                                                                    |
| Fade toward white                              | `fade` from 0 to 80, whole numbers                                                     |
| Move lightness toward middle gray, keeping hue | `contrast` from 20 to 100. The default 100 leaves colors unchanged.                    |
| Convert colors to grays of equal lightness     | `monochrome: true`                                                                     |
| Show only the frame                            | `on: false`                                                                            |

The plot style table leaves page colors alone. Unpainted parts reveal earlier linework. A painted
white background hides it.

### Hide the outline

A frame follows the page or its clip in the underlay's layer, color and lineweight. Give
`create_drawing` an `underlay_frame` once for the whole drawing.

| Setting          | CAD screen | Plot, preview, SVG and PDF |
| ---------------- | ---------- | -------------------------- |
| `"on"` (default) | Visible    | Visible                    |
| `"screen"`       | Visible    | Hidden                     |
| `"off"`          | Hidden     | Hidden                     |

## Plotting

Make a transparent PNG of the page and keep it beside the PDF, as `<file>.page<N>.png`. The
commands that draw look for it there.

```sh
pdftocairo -png -transp -cropbox -r 150 -f 2 -l 2 -singlefile arch/A-101.pdf arch/A-101.pdf.page2
```


### Choose the PNG resolution

Start at 150–300 pixels per inch. CAD programs plot at 400.

For several faded, monochrome or contrast-adjusted pages, use 150. SVG stores those images
uncompressed at about 5⅓ characters per pixel, which counts toward its length limit.

SVG stores a copy per page and set of colors. PDF stores the picture once.

### Diagnose a missing page

| Symptom                        | Check                                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| A refused picture              | Match the PDF page proportions to within one pixel.                                                            |
| `Missing or invalid reference` | Supply the page picture and keep it within 100,000,000 pixels.                                                 |
| CLI warning                    | The page's PNG is not beside the PDF. The warning includes the command to create it.                           |
| CLI size error                 | When the PDF is present, verify `page_size` against the requested page. A nonexistent page appears as missing. |

For a missing or invalid reference, the plot shows the message, file and page at the insertion
point. The text has no frame and measures 1/5 in high at scale 1.

### Plot a referenced sheet

A referenced drawing finds its PDF and PNG in its own folder, so keep them beside the drawing that
places the page. A same-named file in the host drawing's folder cannot replace a missing PDF in an
attachment.

The saved drawing has the page number and scale, and the PDF supplies the size.


## A page's size

`tsdraft render` reads the page's size from the PDF as a viewer displays the page, and reports a
`page_size` that differs.

| PDF setting | How the reader calculates size                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| Page order  | Count pages in tree order, ignoring stale `/Count` values.                                             |
| Inheritance | For a missing box or `/Rotate`, use the nearest ancestor's entry. Treat null as missing.               |
| Page box    | Clip the CropBox to the MediaBox. Use the MediaBox if the CropBox is missing or misses the MediaBox.   |
| Units       | Divide points by 72 and multiply by `/UserUnit`. Use 1 for a missing, nonnumeric or nonpositive value. |
| Rotation    | Swap width and height for quarter turns such as 90°, 270° or −90°. Treat nonmultiples of 90° as 0°.    |

### Supported PDF structures

It reads cross-reference tables, streams and hybrids, and prefers newer appended updates. It also reads
packed objects in object streams, and FlateDecode with or without a PNG predictor.

If cross-references are broken, it scans for object headers. Encrypted files work when the
pages are outside object streams.

## Reading

A [read](reading.md) returns the path and page. Read the PDF itself for the page size.

- **Placement** includes the corner, scale on each axis, rotation from 0° up to 360° and clip in
  drawing coordinates.
- **Appearance** includes fade, contrast, monochrome and visibility.

Its `underlays` include unused definitions that CAD programs preserve through a save and purge.
Its `underlay_frame` tells you when frames do not plot.

## What is refused

R12 drawings hold no underlays. For R2018, check these limits.

| Setting              | Requirement                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Path                 | Relative, 1–32,000 characters. Omit `* ? < > \| : "`, multibyte escapes and characters invalid in text.          |
| `page`               | A string of digits from `"1"` to `"2147483647"`, without leading zeros.                                          |
| `page_size`, `scale` | Both dimensions and the scale must stay positive when written. Keep them and the scaled dimensions below 1e100.  |
| `fade`, `contrast`   | Whole numbers from 0 to 80 for fade and 20 to 100 for contrast                                                   |
| `clip`               | 2–10,000 points. Rectangles need width and height along the page axes. Polygons need at least 3 distinct points. |
| `invert_clip`        | Requires a clip                                                                                                  |
