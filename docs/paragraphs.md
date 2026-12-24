# Paragraphs

Use `d.paragraph` for a note that wraps, a multiline callout or a block of specifications. CAD
stores it as one `MTEXT` object you can select, move and edit. Use `d.text` for a single line that
never wraps.

**Requires R2018.**

## Placing a paragraph

```blood
d.paragraph("ALL WORK SHALL COMPLY WITH THE CODES IN FORCE.", at: (1.0, 20.0), width: 4.0, height: 0.1)
```

The note starts at the upper left corner `(1.0, 20.0)`. Its capitals are 0.1 drawing units tall and
its lines wrap at 4 units.

Omit `width` to break only at explicit line feeds and fit the box to the widest line.

| Option               | How it places the note                                                          | Default      |
| -------------------- | ------------------------------------------------------------------------------- | ------------ |
| `align`              | Horizontal anchor and line alignment. Choose `"left"`, `"center"` or `"right"`. | `"left"`     |
| `valign`             | Vertical anchor at `at`. Choose `"top"`, `"middle"` or `"bottom"`.              | `"top"`      |
| `height`             | Capital height                                                                  | 0.125        |
| `rotation`           | Degrees counterclockwise around `at`                                            | 0            |
| `line_spacing`       | Spacing factor from 0.25 to 4                                                   | 1            |
| `line_spacing_style` | Minimum spacing `"at-least"` or fixed baselines `"exactly"`                     | `"at-least"` |

Name a defined text style in `style`.

### Columns

```blood
d.paragraph("NOTES\n1. VERIFY.", at: (1.0, 20.0), width: 3.0, column_count: 2, column_height: 6.0)
d.paragraph("NOTES\n1. VERIFY.", at: (1.0, 12.0), width: 3.0, column_height: 6.0)
d.paragraph("NOTES\n1. VERIFY.", at: (1.0, 4.0), width: 3.0, columns: [6.0, 4.0])
```

Set `width` for **one column**. A line that would extend below its column's height moves to the top
of the next one.

Use `\N` to force a column break. In a final column that takes all remaining lines, `\N` just breaks
the line.

| Options                         | What happens when the text runs long                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `column_count`, `column_height` | The last column extends past its height. The box reserves space for every column, even empty ones.                             |
| `column_height`                 | Adds as many columns of that height as needed.                                                                                 |
| `columns`                       | Fills the given heights in order and adds one column for the rest. Only heights reached by the text survive a file round trip. |

- **Gap.** Set `column_gutter` in drawing units. It defaults to five times the text height.
- **Anchor.** `align` and `valign` apply to each column separately. With `valign: "bottom"` each
  last line ends at the height of `at`.
- **Inspect.** `layout_paragraph` returns the boxes in `columns` and a `column` for each line.

### Other entity options

Paragraphs also take `id`, `linetype` and `lineweight`. Under a standard you can use a `pen`. Name
a `role` for height and style, plus the `view` in model space.

## The value

### Write and read line breaks

| Where         | How to represent a break                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| `paragraph()` | A line feed outside an inline code becomes `\P`.                                                              |
| File from CAD | A bare line feed lays out like `\P`. A stored `\P` reads back as `\P`.                                        |
| Edit          | Replacing a part preserves existing line feeds. A whole new value replaces them along with the original text. |

### Breaks, escapes and groups

Use these `MTEXT` codes inside the value. To draw an input string literally, pass it to
`paragraph_plain`. In a Blood string, write each backslash twice: `"\\PNEXT"`.

| Code             | Draws                                                                 |
| ---------------- | --------------------------------------------------------------------- |
| `\P`             | A paragraph break                                                     |
| `\N`             | A paragraph break that starts the next column                         |
| `\~`             | A space the line does not break at                                    |
| `\\`, `\{`, `\}` | A backslash and a brace                                               |
| `{` and `}`      | A local formatting group. Changes end at `}`. Nest at most 16 groups. |

### Character formatting

| Code              | Draws                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `\L` and `\l`     | Underline on and off                                                                                   |
| `\K` and `\k`     | Strike-through on and off                                                                              |
| `\H0.2;`, `\H2x;` | The height of the characters after it, in drawing units or times the last                              |
| `\W0.8;`          | Their width factor, in the place of the style's                                                        |
| `\Q15;`           | Their oblique angle in degrees, -85 to 85, in the place of the style's                                 |
| `\A0;` to `\A2;`  | Baseline, center or top of line                                                                        |
| `\C1;`            | Color index. `\C0;` is ByBlock and `\C256;` is ByLayer. See [Colors](colors.md).                       |
| `\c255;`          | True color with blue first. 255 gives red with no effect on layout.                                    |
| `\fArial\|b1;`    | One of the [TrueType fonts](text.md#styles-and-fonts), bold with `b1`. `i0`, `c` and `p` pass through. |
| `\Fromans.shx;`   | One of the SHX fonts                                                                                   |

### Stacks, symbols and tabs

| Code                 | Draws                                                                    |
| -------------------- | ------------------------------------------------------------------------ |
| `\S1/2;`             | A fraction stacked over a level bar                                      |
| `\S1#2;`             | A fraction stacked beside a slash                                        |
| `\S+0.1^-0.2;`       | Two parts stacked with no bar, as a tolerance                            |
| `\S2^ ;` and `\S^2;` | A superscript and a subscript                                            |
| `%%d`, `%%p`, `%%c`  | A degree sign, a plus-or-minus sign and a diameter sign                  |
| `\U+XXXX`            | The character of that code point                                         |
| A tab                | A move to the next tab stop                                              |
| `\pxi-3,l3,t3;`      | The indents, tab stops, justification, room and spacing of the paragraph |

Other `%%` sequences draw literally. For example, `100%%%` draws three percent signs, while `%%%d`
draws a percent sign followed by a degree sign.

Stack digits or uppercase letters with `.`, `,`, `+` or `-`. Parts stay as tall as the surrounding
text. Use spaces alone below a superscript or an empty top above a subscript.

### Write formatting with helpers

```blood
let owner = "SMITH & JONES"
let heading = paragraph_bold("GENERAL NOTES", "Arial")
let verify = paragraph_underline("VERIFY")
let half = paragraph_stack("1", "2")?
let square = paragraph_superscript("2")?
let name = paragraph_plain(owner)?
d.paragraph("$heading\n1. $verify ALL DIMENSIONS IN THE FIELD.\n2. GAP 3$half\", AREA 12 FT$square.\n3. OWNER: $name",
    at: (1.0, 20.0), width: 4.0, height: 0.1)
```

| Helper                                                       | Result                                                                                                     |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `paragraph_underline(text)`                                  | Underlined group                                                                                           |
| `paragraph_bold(text, font)`                                 | Bold TrueType face, measured with its own widths. The code names its font.                                 |
| `paragraph_stack(top, bottom, separator: "/")?`              | Horizontal bar by default (`"/"`), slash (`"#"`) or no bar (`"^"`)                                         |
| `paragraph_superscript(text)?`, `paragraph_subscript(text)?` | Raised or lowered part                                                                                     |
| `paragraph_plain(text)?`                                     | Escapes backslashes and braces. Replaces the second percent sign in `%%d`, `%%p` and `%%c` with `\U+0025`. |

### Start a list and reset the indent

`paragraph_list(items, marks: "1.", sub_marks: "A.", indent: 3.0)?` writes a mark, a tab and text
for each item. It joins the paragraphs with `\P`.

- Each item is a `ParagraphItem { text: "..." }`, and `items` adds a second level.
- Choose marks from `"1."`, `"1)"`, `"A."` or `"a."`.
- `indent` defaults to three text heights. Each level adds the same hanging indent.

A `\p` code affects its entire paragraph and all following paragraphs until another code changes it.
**Reset the list settings** with `paragraph_format` before the next note, as here.

```blood
let notes = paragraph_list([
    ParagraphItem { text: "VERIFY ALL DIMENSIONS IN THE FIELD." },
    ParagraphItem { text: "DO NOT SCALE THE DRAWINGS.", items: ["USE THE DIMENSIONS SHOWN.", "ASK THE ENGINEER."] },
])?
let reset = paragraph_format(ParagraphSettings { indent: .Some(0.0), left: .Some(0.0), tabs: .Some([]) })?
d.paragraph("GENERAL NOTES\n$notes\n${reset}END OF NOTES", at: (1.0, 20.0), width: 4.0, height: 0.1)
```

### Paragraph formatting

`paragraph_format(ParagraphSettings { ... })?` writes a `\p` code with `x` for units of text height.
In a file, numbers start in drawing units and stay in heights after the first `x`.

| Property                  | Meaning                                                           | Reset in a file              |
| ------------------------- | ----------------------------------------------------------------- | ---------------------------- |
| `indent`, `left`, `right` | First line relative to left indent, then left and right indents   | `i*`, `l*`, `r*`             |
| `tabs`                    | Stops from the left of the box, `[]` for none                     | `t` or `t*` for defaults     |
| `justification`           | `"left"`, `"center"`, `"right"`, `"justified"` or `"distributed"` | `q*` for inherited alignment |
| `before`, `after`         | Extra room before and after                                       | `b*`, `a*`                   |
| `spacing`                 | `("m", value)` for a factor or `("e", value)` for exact spacing   | `s*`                         |

## What is refused

For formatting errors, start with the code named in the message.

### Syntax

- A `{` that is never closed, a `}` that closes nothing, and groups nested more than 16 deep.
- A code tsdraft does not know, such as `\Z`, and a backslash at the end of the value.
- A code with no `;` to end it, such as `\fArial` with nothing after it.

### Fonts and characters

| Problem                           | How to fix it                                                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Unknown `\f` or `\F` font         | Choose one of the [fonts](text.md#styles-and-fonts).                                                           |
| Italic (`\f...\|i1;`) or bold SHX | Remove italic. For bold, select a TrueType face.                                                               |
| Repeated or unknown option        | Use `b0` or `b1`, `i0`, and `c` or `p` followed by digits. Avoid conflicting settings like `\fArial\|b1\|b0;`. |
| `%%c` in SHX                      | Use TrueType for the diameter sign `Ø`. The narrower SHX symbol measures approximately when read.              |
| Invalid character                 | Remove U+0000–U+001F except tab, U+007F, characters above U+FFFF and private-use U+E800–U+E8FF.                |

#### Unknown fonts in existing files

For measurement only, tsdraft substitutes the nearest font for an unknown `\f`. For an unknown `\F`,
it uses the surrounding SHX font or `simplex.shx`.

When [editing a firm's drawing](editing.md), replacement text can retain the original text's exact
font code. A font named only in a style gets no such allowance.

### Unsupported options and ranges

- **Tabs and spacing.** Remove unknown `\p` options, right (`tr`), center (`tc`) and decimal
  (`td`) stops, and minimum-spacing `sa`.
- **Size.** Use positive height and width factors with up to 15 digits before the decimal point.
- **Angle and alignment.** Keep the angle within ±85° and `\A` at 0, 1 or 2.
- **Color.** The maximum color index is 257. True color goes up to 16777215.
- **Codes.** Character spacing (`\T`), overline (`\O`), dimension breaks (`\X`) and code-page
  characters (`\M+NXXXX`) have no paragraph layout.
- **Stacks.** Replace lowercase parts such as `\Sx/y;`. The metrics cover digits and capitals.
  Remove underlining and strike-through from stacks.

### Column and size errors

1. Use positive column widths and heights and a nonnegative gutter. Supply an integer count or list
   length from 1 to 1,000.
2. Check that height and any width stay positive when written. The spacing factor must already be
   0.25–4 before rounding.
3. Verify `align`, `valign` and `line_spacing_style` against the placement options and check that
   the drawing defines the style.

Without columns, `\N` triggers a warning and breaks the line like `\P`.

## How a paragraph is laid out

Use `measure_paragraph` to reserve space for the finished note. Use `layout_paragraph` for
individual runs, bars and underlines before rotation and placement.

The extents, pictures, PDFs, checks of text and initial DXF view share this layout. It uses
`measure_text` widths and ink bounds.

Height, width, spacing, style width factor and oblique angle use the writers' six-decimal precision.

```blood
let note = measure_paragraph(ParagraphToMeasure {
    value: "ALL WORK SHALL COMPLY WITH THE CODES IN FORCE.", height: 0.1, width: 1.5, font: "Arial",
})?
let count = note.lines.len() // 3
```

**Check the example.** The 1.5-unit-wide note wraps into three lines in Arial. Its frame spans the
full width. Its ink occupies a different box.

| Return value | What to use it for                                         |
| ------------ | ---------------------------------------------------------- |
| `lines`      | Capital boxes for lines that draw characters               |
| `corners`    | Corners enclosing everything drawn                         |
| `frame`      | Box placed by `align` and `valign`                         |
| `box`        | `[left, bottom, right, top]` enclosing the rotated corners |
| `bottom`     | The lowest Y of what is drawn                              |
| `height`     | Extent along the drawing's Y axis                          |

To stack notes, give each its `at` and subtract your gap from the last `bottom`.

A blank paragraph has no `box`, zero height and `bottom` equal to the Y coordinate of `at` (zero at
the origin).

### Why a line wraps

Lines break at spaces or before tabs. A word wider than the box stays whole and extends past it. In
the rules below, `h` is the paragraph's capital height.

A **run** groups characters with the same font, face and format. Each character's advance tells the
layout how far to move the pen.

The next run starts where those advances end. If the last character's ink reaches farther, as with
an `f`, the next run starts there.

#### Check whether a word fits

1. Add the advances from the line's first point up to the next word. Ignore the left edge of the
   line's first letter.
2. Add the word's ink width. For a word containing stacks, test the part after the last stack, or
   that stack if it ends the word.
3. For slanted text, add twice the last letter's lean regardless of width factor.
4. Keep the word if the total fits the width.

Lines keep leading spaces and drop trailing spaces. The first character's left ink edge and last
character's right ink edge define the line ends.

With `"left"`, the start sits on `at`. With `"right"` or `"center"`, the end or midpoint sits there.
Width alone never moves a line.

#### Apply indents

Without a width, indents alone cannot move a line. With a width, all lines wrap at the right indent.

- On the first line, add the first-line indent to the left indent. Keep the start inside the box.
- Start later lines at the left indent.
- On an indented line or one with a tab, move a word to the next line even if it just reaches the
  full width.

#### How tabs move text

A tab wraps with the following word. After it, measure wrapping as if the line started at the
stop. The next letter's ink starts there.

**With a width**, measure stops from the box's left edge. Ignore stops at or beyond the right
indent.

1. Try the left indent, then the specified stops.
2. Take the first that puts the next letter's first point past the pen.
3. If none works, try multiples of `4h`.

**Without a width**, count the left indent and multiples of `4h` from the line's first letter. A tab
before that letter has no effect.

#### Alignment and justification

- **Left, center and right.** Align between the line start and right indent or about `at` without
  a width. A paragraph's justification can override `align`.
- **Justified.** Expand spaces after the last tab equally to reach the right indent. Use `align`
  for the last line.
- **Distributed.** Expand gaps between letters or stacks after the last tab on every line. Center
  without a width or if the line overflows.
- **Overflow.** Leave over-wide lines unexpanded. Expanded lines use separate runs for each word
  and space or each letter.

#### Mixed formatting on one line

Each run uses its own height, width factor and slant. The tallest run sets the top and contributes a
third of its height below, followed by a third of the paragraph height.

Use `\A1;` to center following runs on the tallest run or `\A2;` to align their tops. After a
slanted run, allow for the lean at the top of its final capital.

These formatting changes shift the alignment reference from the ink edge to the line's first point.

- Spaces or tabs have their own format.
- The last retained character and the trailing spaces have different formats.

### Vertical spacing

Use `"at-least"` to accommodate tall characters or `"exactly"` for fixed baseline spacing. A line
whose box extends below its column starts at the top of the next column.

Each column starts one column width plus the gutter beyond the previous one. A paragraph spacing
override sets its own line box.

#### Minimum spacing

With `"at-least"`, the first line starts at the top of the box. The box ends at the bottom of the
last line's ink.

Each line takes `line_spacing × (ascent + allowance + h/3)`. A plain line at the default spacing
takes `5h/3`.

| Term      | How to measure it                                                                                                 |
| --------- | ----------------------------------------------------------------------------------------------------------------- |
| Ascent    | How far letters reach above the baseline, at least `h` for ordinary capitals. An `Å` or a stack can reach higher. |
| Allowance | One third of the tallest run's height. Use zero if a stack reaches higher than every run.                         |

#### Fixed baselines

With `"exactly"`, the first baseline sits `h` below the box top. Each subsequent baseline sits
`line_spacing × 5h/3` lower regardless of content. The box ends `h/3` below the last baseline.

#### Paragraph spacing overrides

A factor `f` sets the distance between line tops to `f × 5/4 × (ascent + allowance)`. For ordinary
capitals at factor 1, this is `5h/3`.

The box extends below the last line's top by the smaller of that distance and `ascent + allowance`.

An exact value `v` sets each baseline `v` below its line's top. The next line starts `5v/3` lower.

The box ends `2v/3` below the last baseline, less `4/3` of any excess of `v` over `h`.

#### Space between paragraphs

- `before` adds space above the first line, even in the first paragraph. A positive value reserves
  at least `h/4`.
- `after` adds space before the next paragraph. It has no effect at the top of a column.

Once a `\p` code includes `x`, subsequent codes also use text heights.

### Fonts and bars

The style's width factor scales everything along a line. Bold runs use the bold face's own widths
and ink.

In TrueType, multiply the first letter's bottom by the tangent of the oblique angle to find the
shift at the start. Multiply the ascent by that tangent for the end.

#### Underlines and strike-throughs

An underline spans the run from the first character through the final character's advance. Across a
tab, it runs from the pen to the stop.

| Stroke             | Position                 |
| ------------------ | ------------------------ |
| TrueType underline | At the font's descent    |
| SHX underline      | `h/5` below the baseline |
| Strike-through     | `h/2` above the baseline |

#### Fractions and other stacks

Center both parts of a fraction on a bar as wide as the wider part's ink. The font sets the gap from
a stack to the next character.

| Part or code | Position                                                             |
| ------------ | -------------------------------------------------------------------- |
| Numerator    | Starts at the top of the stack with its baseline `h/6` above the bar |
| Denominator  | Starts `h/6` below the bar and shares the line's baseline            |
| `^`          | Left-aligns the parts without a bar                                  |
| `#`          | Draws a slash between the parts                                      |
| Superscript  | Sits `h/3` up over a space                                           |
| Subscript    | Sits on the baseline under an empty top                              |

### When measurements are estimates

Check `approximate` before relying on a tight fit. It can be true in these cases.

- Unknown codes, characters outside the metrics, or an unlisted font.
- SHX slant, `%%c`, justified or distributed SHX text, or stacked TrueType text outside Arial.
- Negative indents or room, unordered tab stops or a `\p` size above `1e15` drawing units, where
  the value is capped.
- Paragraph spacing factor outside 0.25–4 or exact spacing at or below zero.

Each render checks individual lines for text collisions, crossing the outline they start in or
extending off the paper.

## In the picture and the plot

An SVG has a `data-paragraph` group with separate runs for stack parts and pen lines for
underlines, strike-throughs, bars and slashes.

- TrueType uses the starting point and advances.
- SHX uses the laid-out endpoints.
- Bold runs use `font-weight="bold"` and the bold face's capital height.

The command looks for the bold file, such as `arialbd.ttf`, beside the regular one. Without it a PDF
falls back to Helvetica-Bold, Times-Bold or Courier-Bold.

## Reading

A [read](reading.md) gives the `MTEXT` point, height, width, attachment, rotation, style, value and
line spacing settings. For columns, it reads the trailing embedded object and uses `width` for each
column.

- **Rotation.** Prefer the direction in groups 11 and 21. The fallback reads group 50 in degrees
  as CAD does, despite radians in the DXF Reference. tsdraft writes the direction.
- **Layout.** An unlisted font is laid out as the nearest listed one. A
  substitute font or an unsupported code marks the result approximate.

See [Reading drawing files](reading.md) for the rest.

## Not yet

Character spacing (`\T`), overlines, lowercase stacks, right, center and decimal tab stops, and
right-to-left column flow are unsupported. For paragraph attributes, see
[Blocks](blocks.md#attributes-of-paragraph-text).
