# Images, underlays, hatches and masks

Rules for agents who change images, PDF underlays, hatches, gradients, wipeouts or masks.
[README.md](README.md) has the rules that hold for every change. Paths are from `blood/`.

## Images and underlays

- An image's place, its clip as the file holds it and its frame are worked out in
  `cad-dxf-images.blood` for the DXF and `dwg-fills.blood` for the DWG, and drawn from
  `scene-figures.blood`. The three must agree.
- A file is keyed by its exact path. A lost key would write a file twice.
- A file's bytes are untrusted. `raster.blood` checks a JPEG or PNG before it is held, and a PNG is
  decoded only up to `RASTER_PIXELS`.
- A browser drops the colors of a pixel of no alpha, which the leading CAD app plots for an image not
  marked transparent. So the picture holds such a PNG again without its transparency. Past a size limit
  it holds the file as it is and marks it `data-opaque`, which the plot reads. That is the one place the
  preview and the plot part.
- An underlay's page is one drawing unit to an inch at scale 1, whatever the units. The library draws no
  PDF page: a picture shows the page from the PNG it is given, and `pdf_page_size` in `pdf-pages.blood`
  reads only a page's size.
- The DXF leaves out a scale of 1, as the leading CAD app saves it, and always writes the contrast and
  the fade. That app saves no contrast of 75 and no fade of 25, but reads a file without them as other
  values. A reader takes a file without them as 75 and 25.

## Fills

- A hatch's loops are filled by parity, one path with `fill-rule="evenodd"`, which the plot writes as
  `f*`. The writers make that the leading CAD app's rule too, by island style normal and polyline loops.
- tsdraft ships no hatch pattern. A firm's pattern file gives them. A hatch finds its pattern by the key
  of its name, and the first of a name counts.
- `lint-patterns.blood` is the one check of what a pattern draws, for the builder, `lint` and the
  pictures. A pattern that would draw more than 1,000,000 lines across its loops, or place a number of
  1e100 or more, is refused, and a picture draws none of its lines.
- A gradient is worked out in `scene-gradient.blood` from the loops and numbers as written. The plot makes
  a shading of it in the loops' clip. It plots in its own colors whatever the plot style table. Black is
  written as `0,0,1`, since the leading CAD app reads a 421 of 0 as no color.
- The wipeout frame is the dictionary variable `WIPEOUTFRAME`, which is what that app reads, beside
  `WIPEOUTVARIABLES`, which it does not.
