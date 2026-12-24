# Saved runs that fail

TypeScript's answer is saved and Blood's is not the same. `dist/repeat` counts these apart and
fails if one starts to pass. A line is the file of runs, their numbers, a colon and what is wrong.

Blood refuses pictures that TypeScript plots, for track 2:

- `plot-pair` 14 15: a set with over 16,384 layers, the limit of `page_layer_number`. The saved refusal was Blood's, and the new one says that the first line on the next layer is something tsdraft does not draw
