# The tests of reading and editing files, case by case

A replayed case makes the calls of the TypeScript test again in Blood and compares every answer, file and
error text: `reading-FILE_tests.blood`, and for the edits built with the SDK `library_case` in the
same tests. A case by hand has its own Blood test, for a callback, a stream, a limit or a value the
recording can't hold. The reasons for what is left out are in [DROPPED.md](DROPPED.md#3-reading-tests).

| File | Cases | Replayed | By hand | Dropped | Left |
| ---- | ----- | -------- | ------- | ------- | ------- |
| edit | 19 | 16 | 0 | 0 | 3 |
| edit-additions | 24 | 23 | 0 | 0 | 1 |
| edit-change | 26 | 21 | 0 | 0 | 5 |
| edit-copy | 30 | 30 | 0 | 0 | 0 |
| edit-mirror | 7 | 7 | 0 | 0 | 0 |
| edit-notes | 3 | 3 | 0 | 0 | 0 |
| edit-revision | 43 | 43 | 0 | 0 | 0 |
| edit-upright | 4 | 4 | 0 | 0 | 0 |
| edit-xref | 16 | 15 | 0 | 0 | 1 |
| export | 27 | 27 | 0 | 0 | 0 |
| inspect-read-text | 16 | 16 | 0 | 0 | 0 |
| modeler | 5 | 5 | 0 | 0 | 0 |
| ole-picture | 8 | 7 | 0 | 0 | 1 |
| plot-ink | 5 | 3 | 0 | 0 | 2 |
| read-dwg | 3 | 3 | 0 | 0 | 0 |
| read-fields | 23 | 19 | 0 | 0 | 4 |
| read-fuzz | 16 | 12 | 0 | 0 | 4 |
| read-kept | 6 | 6 | 0 | 0 | 0 |
| read-leader-fields | 14 | 14 | 0 | 0 | 0 |
| read-part | 12 | 8 | 0 | 0 | 4 |
| read-picture | 28 | 25 | 0 | 0 | 3 |
| read-questions | 10 | 10 | 0 | 0 | 0 |
| read | 63 | 54 | 0 | 0 | 9 |
| write-dwg | 6 | 4 | 0 | 0 | 2 |
| **All** | 414 | 375 | 0 | 0 | 39 |

## By hand, in part or whole

