# The plot to PDF

Rules for agents who change the plot or the TrueType reader. [README.md](README.md) has the rules that
hold for every change. Paths are from `blood/`.

- `plot.blood` plots layouts from the pictures already drawn of them, and decides nothing about a
  drawing: every rule of what a sheet plots stays in `scene*.blood`, so the preview and the plot cannot
  part.
- `page-markup.blood` reads the closed set of elements and attributes a sheet's picture has, and refuses
  any other by name. A new element in a picture is drawn in the PDF in the same change.
- It reads each picture once and writes in proportion to it. Points are written with three decimals and
  never with an exponent. The same pictures give the same bytes.
- A sheet says the format of its picture in `data-picture`. Raise the number in the change that gives an
  existing element or attribute another meaning, since the closed set catches a new one and not a changed
  one.
- A text in a TrueType font whose file is given is set in that file, embedded as a subset for the whole
  document. Any other is set in Helvetica, Times or Courier. Either way `Tz` stretches it to the length
  the picture holds it to.
- `truetype.blood` reads a font file and `truetype-subset.blood` cuts it. A font is untrusted input:
  every offset and count is held to the bytes, each glyph is read once, and a file it does not take is
  refused with the reason. A composite glyph built of itself, or nested deeper than 16, is refused, so
  cutting a font it took always ends.
- A sheet's links reach the PDF through the picture as hidden rectangles in the sheet's group, after
  everything the sheet draws: `data-link` names the layout, `data-link-view` its paper and
  `data-link-title` the title. A link goes to the first page whose layout has the name, by the layout key
  of `rule_name`, and is left out when the PDF has no such page. A picture with no link writes the bytes
  it wrote before links.
- Never make a PDF nobody asked for.
