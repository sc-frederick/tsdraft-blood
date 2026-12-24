# The tests of reading and editing files, case by case

A replayed case makes the calls of the TypeScript test again in Blood and compares every answer, file and
error text: `reading-FILE_tests.blood`, and for the edits built with the SDK `library_case` in the
same tests. A case by hand has its own Blood test, for a callback, a stream, a limit or a value the
recording can't hold. The reasons for what is left out are in [DROPPED.md](DROPPED.md#3-reading-tests).

| File | Cases | Replayed | By hand | Dropped | Left |
| ---- | ----- | -------- | ------- | ------- | ------- |
| edit | 19 | 16 | 3 | 0 | 0 |
| edit-additions | 24 | 23 | 1 | 0 | 0 |
| edit-change | 26 | 22 | 3 | 1 | 0 |
| edit-copy | 30 | 30 | 0 | 0 | 0 |
| edit-mirror | 7 | 7 | 0 | 0 | 0 |
| edit-notes | 3 | 3 | 0 | 0 | 0 |
| edit-revision | 43 | 43 | 0 | 0 | 0 |
| edit-upright | 4 | 4 | 0 | 0 | 0 |
| edit-xref | 16 | 16 | 0 | 0 | 0 |
| export | 27 | 27 | 0 | 0 | 0 |
| inspect-read-text | 16 | 16 | 0 | 0 | 0 |
| modeler | 5 | 5 | 0 | 0 | 0 |
| ole-picture | 8 | 7 | 1 | 0 | 0 |
| plot-ink | 5 | 3 | 2 | 0 | 0 |
| read-dwg | 3 | 3 | 0 | 0 | 0 |
| read-fields | 23 | 19 | 4 | 0 | 0 |
| read-fuzz | 16 | 12 | 4 | 0 | 0 |
| read-kept | 6 | 6 | 0 | 0 | 0 |
| read-leader-fields | 14 | 14 | 0 | 0 | 0 |
| read-part | 12 | 8 | 4 | 0 | 0 |
| read-picture | 28 | 27 | 1 | 0 | 0 |
| read-questions | 10 | 10 | 0 | 0 | 0 |
| read | 63 | 54 | 6 | 3 | 0 |
| write-dwg | 6 | 5 | 1 | 0 | 0 |
| **All** | 414 | 380 | 30 | 4 | 0 |

## By hand, in part or whole

- `edit/04`, "an edit file takes the xrefs only when its function names a third parameter": the function of an edit file, in `reading-hand_tests.blood`.
- `edit/05`, "an edit refuses a stale hash, another format, a binary DXF and additions without a read": additions without geometry, in `reading-hand_tests.blood`. The other 11 calls are replayed.
- `edit/07`, "editDrawing builds the edit, and reads the file only when its function asks": `editDrawing` with a callback, in `reading-hand_tests.blood`.
- `edit-additions/20`, "image and PDF additions share a definition across model and paper, with a link for each use": the check of a copy whose edit was built in the test, in `reading-hand_tests.blood`. The other 18 calls are replayed.
- `edit-change/22`, "the scan of a file's text says where it stopped, and reads short texts past there": texts that pass the limits of the scan, in `reading-hand_tests.blood`.
- `edit-change/25`, "a file's long font names are left out, in time in proportion to them": its 64 MiB of font names, in `reading-hand_tests.blood`.
- `edit-change/26`, "a text made shorter in a file that does not read whole fails the check, and passes read with only": the check of the copy that lost a text, in `reading-hand_tests.blood`. The other 12 calls are replayed.
- `ole-picture/06`, "the allocation table of a large object reaches beyond the header": an object too large to keep, in `reading-hand-files_tests.blood`.
- `plot-ink/01`, "screening a black pen at a fifth of full ink gives gray 204": the grays of one table, in `reading-hand_tests.blood`. Its other calls are replayed.
- `plot-ink/02`, "cut, corrupt, oversized and ambiguous tables leave the ink unknown": tables of one name and one that is no table, in `reading-hand_tests.blood`. Its 25 other calls are replayed.
- `read-fields/13`, "a read of a part keeps a text whose worked-out name reaches the area its saved text misses": what the filter of a part keeps, in `reading-hand-parts_tests.blood`. Its reads are replayed.
- `read-fields/20`, "a field after a code that ends is worked out, and one after an unfinished escape or in an argument is not": in `reading-hand-parts_tests.blood`.
- `read-fields/22`, "a text of fields in columns reaches as far as its worked-out length in a read of a part": what the filter of a part keeps, in `reading-hand-parts_tests.blood`. Its reads are replayed.
- `read-fields/23`, "layout-name folding keeps each name's length, which the picture's lookup of the layout relies on": in `reading-hand-parts_tests.blood`.
- `read-fuzz/01`, "readDXF gives a sound read or a ReadError for each bent file, within its time": 100 fixed seeds, in `reading-hand-files_tests.blood`. `tsdraft.reading_fuzz.main` runs more, and also draws and edits.
- `read-fuzz/06`, "a streamed header search finds its fields in linear time": the same file given whole, as Blood streams none, in `reading-hand-files_tests.blood`.
- `read-fuzz/09`, "a streamed header scan stays linear on one long line": the same file given whole, as Blood streams none, in `reading-hand-files_tests.blood`.
- `read-fuzz/10`, "a header's end settles the encoding before later chunks": the same file given whole, as Blood streams none, in `reading-hand-files_tests.blood`.
- `read-part/05`, "paragraph text that its codes enlarge reaches as far as they make it": what the filter of a part keeps, in `reading-hand-parts_tests.blood`. Its reads are replayed.
- `read-part/06`, "a read by layout keeps what it cannot box: an insert of a block that counts a kind, and a spline by fit points alone": what the filter of a part keeps, in `reading-hand-parts_tests.blood`. Its reads are replayed.
- `read-part/11`, "a read by layout keeps an old leader of an annotative style, which draws at a scale the read does not hold": what the filter of a part keeps, in `reading-hand-parts_tests.blood`. Its reads are replayed.
- `read-part/12`, "paragraph text that its tracking spreads reaches as far as it makes it": what the filter of a part keeps, in `reading-hand-parts_tests.blood`. Its reads are replayed.
- `read-picture/25`, "an xref's own attachment draws from the reads given, and a mirrored fitted text spans its points": the nested attachment, in `reading-hand-files_tests.blood`. The other 3 calls are replayed.
- `read/11`, "readDXF reads a file of more than 500 MB within the limits of a read": a file of 40 MB, or of the size in `TSDRAFT_LARGE`, in `reading-hand-files_tests.blood`.
- `read/12`, "readDXF reads a file of more than 500 MB within the limits of a read, with geometry": a file of 40 MB, or of the size in `TSDRAFT_LARGE`, in `reading-hand-files_tests.blood`.
- `read/39`, "checkDrawingRead takes no hole or getter for a value": a null or an object where a point goes, in `reading-hand-files_tests.blood`. The other 2 calls are replayed.
- `read/52`, "A DXF comes back byte for byte from its document": the records of the document against its bytes, in `reading-hand-files_tests.blood`. Its reads are replayed.
- `read/60`, "handleText takes a group's text as a handle past white space at its ends, and nothing else": in `reading-hand-files_tests.blood`.
- `read/61`, "handleText reads a value's ends and at most 16 characters between them": in `reading-hand-files_tests.blood`.
- `write-dwg/02`, "nested empty inserts past the walk limit leave the opening view alone": the opening view past the walk limit, in `reading-hand-files_tests.blood`. Its other call is replayed.
