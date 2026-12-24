# The standard

Rules for agents who change a standard's document, or what the builder and `lint` do under one.
[README.md](README.md) has the rules that hold for every change. Paths are from `blood/`.

- `standard-data.blood` holds the one table of a document's fields: each field's type, the rule of its
  value, its default and whether the hash reads it. `standard.json` at the root is the built-in
  standard, and `standard.schema.json` describes the fields to an editor. `standard-files_tests.blood`
  fails when the two files, the table and the version do not agree. A default, once released, never
  changes: a change of behavior comes as a new field or value. A change to what the built-in standard
  states raises its version and its hash.
- `standard.blood` and `standard-merge.blood` resolve a document with at most one parent. A parent given as JSON is what an
  earlier call returned, and its hash is checked again before it is used. The first failure stops the
  resolver, and only then does `standard-problems.blood` walk the document for every error.
- The builder finds an entry of a standard in any case, as the leading CAD app does. What it refuses
  under a standard has its words in `builder-refusals.blood`, and names the standard by id and
  version. A drawing without a standard is built as it was before standards.
- A title block's block, the blocks it inserts and their text styles enter the drawing under their own
  names when `title_block()` first places it, and one the drawing has with another definition is
  refused. Never rename one, since its handles come from its name. The builder fills a title block's
  scale when the sheet is finished.
- A role's text style and a dimension or leader style enter the drawing on first use, under the id in
  capitals. In model space the scale's id follows a dimension or leader style's: `DIMS-1in-10ft`. A
  view's id is taken when `view()` declares it. One viewport may use that id, and each other viewport
  of the same view takes an id of its own. The builder keeps the id of the view in the entity's `view`,
  which neither writer writes.
- Check annotation in another view at that view's scale, and dedicated linework at any scale. Use the
  grid to find candidates and test the geometry against the turned window. Count the points on each
  visit against the same limit as the rest of the checks.
- `lint` runs a standard's rules, in `lint-standard*.blood`, after the others, and only when a standard
  is given. A rule the builder refuses has the same rule name in `lint`, and the same words where they
  fit a finished drawing. The rules read each item once and pay with `firm_spend` for anything they do
  again. `lint-standard-adopt.blood` checks the whole document and its hash on each call: time it apart
  from the rules, since it can hide what the rest costs.
- A style in architectural units and a standard's `layoutName` or `scaleNames` decide the names in the
  file. The builder, `lint` and the resolver must give the same name.
