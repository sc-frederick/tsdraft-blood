# Output that differs from TypeScript 0.9.1 on purpose

`repeat DIST --accept "why" NAME RUN...` and `reference --accept "why" NAME CALL...` add a line here
and save what those runs or calls give now. The reference then holds Blood's own output for them, so
say what makes the new output right.

- Runs `command` 13 14 15: The help no longer calls PNGs optional, since Blood draws them
- Runs `command` 73 74 75 76: A refused drawing lists its problems, as DrawingError in src/lint.ts words them
- Runs `render-png` 1 2 3 4 5 6: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `dev-command` 0 4: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `render-project` 13 15: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `cli-project-fonts` 0 2 4 13: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `render-typescript` 3 4: A module is now a Blood file, so the refusal of a JSON or DWG file says what it must export
- Runs `write-job` 13: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `write-update` 0 1 2: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Calls `read-objects` 115 116 117 360 363 364 366 368 371 373 379 388 389 390 391 392 393 394 395 396 397 398 399 400 401 402 403 404 405 406 407 408 409 410 411 412 413 414 415 416 417 418 419 420 421 422 423 424 425 426 427 428 434 435 436 437 438 439 440 441: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
- Calls `live-rewrite` 0 5: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
- Calls `dxf-read` 0 1 18 19 136 138 140 141 160 172 173 176 177 178 179 180 181 187 188 195 196 197 199 200 201 202 203 204 205 206 214 215 216 218 219 220: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
- Calls `import-dxf-parity` 0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 27 28 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65 66 67 68 69 70 71 72 73 74 75 76 77 78 79 80 81 82 83 84 85 86 87 88 89 90 91 92 93 94 95 96 97 98 99 100 101 102 103 104 105 106 107 108 109 110 111 112 113 114 115 116 117 118 119 120 121 122 123 124 125 126 127 128 129 130 131 132 133 134 135 136 137 138 139 140 141 142 143 144 145 146 147 148 149 150 151 152 153 154 155 156 157 158 159 160 161 162 163 164 165 166 167 168 169 170 171 172 173 174 175 176 177 178 179 180 181 182 183 184 185 186 187 188 189 190 191 192 193 194 195 196 197 198 199 200 201 202 203 204 205 206 207 208 209 210 211 212 213 214 215 216 217 218 219 220 221 222 223 224 225 226 227 228 229 230 231 232 233 234 235 236 237 238 239 240 241 242 243 244 245 246 247 248 249 250 251 252 253 254: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
- Calls `read-model` 0 2 4 5 7 9 11 12 29 32 33: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
- Calls `edit-dxf` 0 1: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
- Calls `page` 2: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
- Calls `preview` 77 78 79 80 123 124 155 156 157 158 200 201: The new DXF reader writes keys in another order; the values are the ones saved before
- Calls `rewrite` 56: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
- Calls `stream-read` 1 10 18: The new DXF reader writes keys in another order; TypeScript's readDXF gives the same values
