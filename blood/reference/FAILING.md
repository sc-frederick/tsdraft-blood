# Saved runs that fail

TypeScript's answer is saved and Blood's is not the same. `dist/repeat` counts these apart and
fails if one starts to pass. A line is the file of runs, their numbers, a colon and what is wrong.

Blood makes an edit that TypeScript refuses, for track 3:

- `rewrite-scope` 90: the edit erases a record the read leaves out

Both refuse, in other words, for track 3:

- `rewrite-scope` 31: an edit erases a record the read leaves out
- `rewrite-scope` 36 95: an area that is not two corners

Blood refuses pictures that TypeScript plots, for track 2:

- `plot-pair` 14 15: a set with over 16,384 layers, the limit of `page_layer_number`. The saved refusal was Blood's, and the new one says that the first line on the next layer is something tsdraft does not draw
