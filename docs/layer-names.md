# Layer names

A CAD layer name identifies a group of drawing objects. For example, `A-WALL` groups wall outlines
so you can hide them or change their lineweight together.

## Layer name examples

An office plan could have these four layers.

| Layer name    | What goes on it                 |
| ------------- | ------------------------------- |
| `A-WALL`      | Wall outlines and fills         |
| `A-DOOR`      | Door panels and swing arcs      |
| `A-ANNO`      | Room names such as `OFFICE 101` |
| `A-ANNO-DIMS` | Width and depth dimensions      |

Here `A` means architectural. Your project may use different names. Check the
[drawing standard](standard.md) before adding a layer.

## Put geometry on a layer

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "in")
    d.on("A-WALL", color: 7, lineweight: 0.5) { d =>
        d.line((0.0, 0.0), (192.0, 0.0))
    }
    d
}
```

The 192-inch line belongs to `A-WALL`. Hide that layer in CAD and the line disappears. To add
another wall, reuse the same layer name.

## Fix a rejected name

Use `A-WALL` instead of `A/WALL` because a slash is illegal in a layer name. Remove leading or
trailing spaces, and reuse the declared spelling.

A name can fail lookup yet still count as a duplicate during `AUDIT`.

| Symptom                                  | Check                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------- |
| Undefined layer despite similar spelling | [Case matching](#layer-names-and-case)                                  |
| Duplicate names                          | [Pairs treated as duplicates](#layer-names-that-audit-calls-duplicates) |
| A name invalidates the drawing           | [Rejected characters](#layer-name-characters)                           |

See [Rules](rules.md) for the other layer-name checks.

## Linetype names

`DASHED` and `dashed` name one linetype. Linetype names follow the same lookup and character rules
as R2018 layer names. R12 cannot define a linetype.

## Text style names

`NOTES` and `notes` name one text style. Text styles use the same character and comparison rules
as layers.

## Layer names and case

The leading CAD app lowercases one character at a time using a smaller, older table than
Unicode's. The checks follow that lookup.

| Declared layer | Spelling on the entity | Lookup          |
| -------------- | ---------------------- | --------------- |
| `MixedCase`    | `mixedcase`            | Match           |
| `CAFÉ`         | `café`                 | Match           |
| `ΑΒΓ`          | `αβγ`                  | Match           |
| `Слой`         | `СЛОЙ`                 | Match           |
| `ΟΔΟΣ`         | `οδοσ`                 | Match           |
| `ΟΔΟΣ`         | `οδος`                 | Undefined layer |

### Spellings that fail lookup

- `ΟΔΟΣ` and `οδος`, because of the final sigma `ς`. `οδοσ` does match.
- `STRASSE` and `straße`, and `TITLE` and `tıtle` with a dotless `ı`.
- `Ÿ` and `ÿ`, `İ` and `i`, and the title-case digraphs such as `ǅ`.
- Georgian, Cherokee and most other letters that gained a case after Unicode 5.1.

Where `AUDIT` would take the entity's spelling for the declared layer's, as it does for `STRASSE`
and `straße`, the message says so. The leading CAD app adds a layer for the entity, and `AUDIT`
then reports a duplicate name.

## Layer names that AUDIT calls duplicates

`AUDIT` can report “Duplicate name” for two layers that the app keeps separate. The checks flag the
second declaration as an error for the pairs below.

The comparison applies in either case and inside longer names. For example, `Hauptstraße 12`
collides with `HAUPTSTRASSE 12`.

### Pairs caught here

- Single letters: `σ` and `ς`, `Ÿ` and `ÿ`, `ß` and `ẞ`, a title-case digraph such as `ǅ` and `ǆ`,
  and a few others.
- A letter and the letters it stands for, including these pairs and ligatures.
  - `ß` and `ss`, `æ` and `ae`, `œ` and `oe`, `ĳ` and `ij`, `þ` and `th`
  - `ǆ` and `dž`, `ǉ` and `lj`, `ǌ` and `nj`, `ǳ` and `dz`
  - Ligatures `ﬀ`, `ﬁ`, `ﬂ`, `ﬃ`, `ﬄ` and `ﬆ`
  - Other letters `ȸ`, `ȹ`, `ʪ`, `ʫ`, `ꜳ`, `ꜵ`, `ꜷ`, `ꜹ`, `ꜽ`, `ꝏ` and `ᴂ`
- A composed character and its decomposed form, such as `é` and an `e` with a combining acute
  accent.
  - Marks can appear in any order Unicode treats as equivalent, such as a dot below before or after
    a circumflex.
  - `AUDIT` keeps Hangul syllables distinct from their decomposed forms. It also distinguishes 40
    Arabic, Indic, Myanmar, kana, Hebrew and CJK compatibility characters from theirs.
- A name with a soft hyphen, U+00AD, inside it or in front of it, and the same name without.

### Pairs only AUDIT may catch

A clean build can still lead to a duplicate-name warning in `AUDIT`. The rule leaves
these cases out to avoid false reports.

- A soft hyphen at the end of only one name or before a combining mark or a Hangul jamo. `AUDIT`
  reports only some pairs.
  - For example, `AUDIT` does not report `coop` and `coop` followed by a soft hyphen.
  - If both names end with a soft hyphen, `AUDIT` compares them as usual.
- Compatibility characters that `AUDIT` takes for their plain forms, such as a modifier letter `ʰ`
  and `h`, `㎏` and `kg`, and Arabic presentation forms.
- Characters that `AUDIT` cannot tell from an unassigned one, such as `Ԥ`, U+0524, and `Ꙡ`,
  U+A660. Two names that differ only in such characters are duplicates to it.

## Layer name characters

**Check R2018 names before export.** The leading CAD app discards the entire drawing for every
range below except the last. The checks reject all of them. These are non-ASCII characters, so they
affect R2018 only.

| Characters                                                                 | What they are                                              |
| -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| U+0080 to U+009F                                                           | C1 control characters                                      |
| U+0600 to U+0603, U+06DD, U+070F, U+17B4, U+17B5                           | Arabic, Syriac and Khmer formatting characters             |
| U+200B to U+200F, U+202A to U+202E, U+2060 to U+2064, U+206A to U+206F     | Zero-width spaces and joiners, and text direction controls |
| U+FEFF, U+FFF9 to U+FFFB                                                   | The byte order mark and annotation characters              |
| U+2071, U+207F, U+2090 to U+2094                                           | Superscript and subscript letters                          |
| Letters in U+2102 to U+214E, such as `ℓ`, `ℕ`, the ohm sign and the kelvin | Letterlike symbols. Use the Greek `Ω`, U+03A9, for ohms.   |
| U+2180 to U+2188                                                           | Roman numeral characters                                   |
| U+2C00 to U+2C5E, except U+2C2F                                            | Glagolitic                                                 |
| U+2C60 to U+2C7D, except U+2C70                                            | Latin Extended-C                                           |
| U+2C80 to U+2CE4                                                           | Coptic                                                     |
| U+2D00 to U+2D25                                                           | Georgian Supplement                                        |
| U+2D30 to U+2D65, U+2D6F                                                   | Tifinagh                                                   |
| Letters in U+2D80 to U+2DDE                                                | Ethiopic Extended                                          |
| U+E800 to U+E8FF                                                           | Private use. That app replaces them and keeps the drawing. |
