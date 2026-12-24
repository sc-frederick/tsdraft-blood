# Library calls Blood declines

The saved calls in `calls/` came from a TypeScript package that asked Blood first. Where Blood gave
nothing, TypeScript answered or refused in its place. TypeScript is gone, so each such call needs a
reason. 4,924 of the 127,700 calls still give nothing.

Each group has the function, why it declined and how many calls. `reference-declined_tests.blood` reads
this page. It fails when a declined call is not here, when a call here is answered now, when a count is
wrong, or when a test or a set of runs named here is gone. So a new decline needs a reason on this
page. For a drawing that Blood refuses, it also asks for the message a person gets.

When a call here is answered, take its number out and correct the count.

## Not a gap

### author: a value the builder refuses (1,189)

TypeScript refuses them too, in the same words or clearer ones. Each request was put to both builders. The first pass found 26 where Blood's refusal didn't name the field, and those now do. Shown by `library-declined-builder_tests.blood`.

- `author-api` 24-45 48-67 70-85 88-103 106-133 136-163 166-193 196-211 252-258 267-292 374-384 386-389 411-417 419-431 434-437 439 441 442 444 445 447-449 451 452 460-462 531 532 536 538 544 545 711-715 718 719 739-742 795-912 914-926 928-947 1292-1302 1304-1314 1316-1330 1332-1345 1405-1427 1429 1430 1432-1452 1454-1460 1462-1467 1470-1476 1483-1486 1491-1500 1502 1505 1506 1508-1510 1521-1546 1556-1559 1562 1566-1575 1580-1583 1587-1590 1594-1631 1635 1640 1646 1652 1653 1657-1663 1668-1670 1675-1677 1682-1684 1689-1691 1696 1749 1754-1794 1797-1809 1811 1814 1819 1820 1825 1828 1830 1831 1834-1837 1840-1845 1852 1861-1870 1879 1880 1901-1906 1911 1921 1936 1951 1956 1966 1986 1996 2021 2026 2031 2046 2061 2076 2091 2096 2141 2173-2199 2201 2203-2229 2231 2233-2268 2270-2275 2277-2280 2295-2304 2307 2310 2311 2324-2353 2357-2381 2384-2390 2392-2405 2414-2417 2452 2453 2458 2459 2464 2465 2470 2471 2476 2477 2482 2483 2488 2489 2494 2495 2500 2501 2506 2507 2512 2513 2518 2519 2522-2530 2532-2605 2607-2652 2703 2707-2727 2730 2732 2733 2737 2739 2740 2744 2746 2747 2751 2754 2758 2761 2782 2789 2792 2795 2801 2802 2809 2811 2813 2816 2818 2820 2823 2826 2828 2829 2831 2832 2834 2835 2838

### author: a style given as its definition (4)

TypeScript takes the definition where the style's name goes. In Blood `d.text_style` and `d.dimension_style` define it first, and the drawing is the same. Shown by `builder-helpers_tests.blood`.

- `author-api` 2200 2202 2230 2232

### author: a value that means "not given" in Blood (25)

An empty list, null, false, 0 or an empty text where TypeScript wants the option left out, `closed: 1` for a boolean, and a line break in a leader's note, which Blood documents as a new line. The all-Blood builder has a type for each option, so it takes these as the default or can't be given them. Shown by `builder-validation-tests.blood`.

- `author-api` 373 418 913 927 1303 1315 1331 1428 1431 1453 1461 1468 1469 1832 1833 1838 1839 2269 2276 2354-2356 2391 2531 2606

### author: a packet only the bridge made (9)

It names inserted attributes, title block cells and zone marks by number, for a TypeScript object that held them. `d.insert`, `d.title_block` and `d.grid` take them by name. Shown by `library-blocks_tests.blood` and `library-drawn_tests.blood`.

- `author-api` 485-487 489 658-661 663

### dimension: a dimension or a style TypeScript refuses too (449)

As a drawing, 441 of them get an error of `lint`, word for word the same in both. The other 8 have a name, an id or an arrowhead of the wrong kind, or measure no length, and the builder refuses those. Shown by `dimension-api-tests.blood` and `library-dimensions_tests.blood`.

- `dimension-api` 13 22 30 33 35 44 49 51 55 57 64 72 79 87 95 105 115 122 130 139 146 153 160 168 179 187 194 202 209 216 219 221 240 248 255 264 272 279 286 289 291 301 315 322 329 343 351 368 375 382 389 396 403 411 428 444 451 458 473 484 491 500 507 514 521 530 540 543 545 553 560 567 570 572 580 588 599 606 621 628 642 650 661 668 675 682 690 697 704 712 723 737 745 752 759 766 774 786 793 800 807 814 827 845 852 859 873 880 888 896 906 913 928 945 947 964 971 974 976 984 991 994 996 1004 1012 1022 1029 1042 1049 1056 1063 1071 1087 1094 1101 1108 1111 1113 1120 1129 1139 1153 1160 1163 1165 1172 1175 1177 1187 1196 1203 1210 1217 1224 1231 1238 1246 1263 1277 1290 1297 1305 1322 1329 1350 1357 1365 1382 1396 1414 1416 1424 1427 1429 1436 1444 1451 1464 1471 1479 1490 1497 1504 1518 1525 1532 1551 1558 1565 1568 1570 1577 1584 1591 1610 1617 1620 1622 1629 1636 1658 1668 1675 1682 1689 1696 1703 1710 1718 1728 1735 1742 1749 1763 1770 1778 1789 1796 1810 1817 1824 1831 1878 1881 1883 1911 1918 1925 1932 1939 1946 1949 1951 1959 1971 1978 1985 1992 2000 2014 2022 2033 2040 2047 2054 2061 2068 2075 2083 2093 2100 2114 2121 2128 2138 2140 2150 2157 2164 2171 2178 2185 2192 2200 2210 2217 2224 2231 2238 2252 2260 2278 2285 2292 2299 2306 2313 2321 2332 2353 2360 2367 2374 2382 2393 2400 2403 2405 2412 2419 2433 2436 2438 2448 2455 2462 2476 2483 2490 2498 2509 2516 2521 2542 2549 2552 2554 2566 2586 2593 2600 2607 2615 2627 2634 2641 2648 2655 2662 2669 2677 2686 2693 2700 2707 2714 2721 2728 2737 2746 2753 2760 2768 2775 2782 2797 2814 2825 2827 2841 2848 2856 2866 2879 2886 2893 2900 2907 2915 2919 2921 2929 2936 2943 2950 2955 2962 2988 2995 3002 3009 3016 3031 3036 3043 3050 3055 3062 3070 3077 3086 3096 3103 3110 3117 3120 3122 3130 3137 3145 3155 3163 3170 3177 3184 3187 3189 3196 3214 3221 3231 3233 3240 3247 3254 3263 3273 3280 3287 3294 3301 3308 3315 3318 3320 3333 3340 3347 3354 3361 3368 3383 3394 3401 3408 3415 3428 3435 3443 3453 3456 3458 3471 3478 3485 3492 3500 3510 3513 3515 3522 3529 3536 3543 3550 3561 3563 3836-3846 3849

### lint: a drawing with a field that is missing, unknown or of the wrong kind (875)

`lint` and every writer give the message that names the entity and the field. The test below asks for the message of every one of them. Shown by `lint-input-tests.blood` and `model_tests.blood`.

- `lint-input` 9 14 19 24 29 34 39 44 49 54 59 64 69 74 79 84 89 94 99 104 109 114 119 124 129 134 139 144 149 154 159 164 169 174 179 184 189 194 199 204 209 214 219 224 229 234 239 244 249 254 259 264 269 274 279 284 289 294 299 304 309 314 319 324 329 334 339 344 349 354 359 364 369 374 379 384 389 394 399 404 409 414 419 424 429 434 439 444 449 454 459 464 470 476 482 488 494
- `lint-live` 6 8 285
- `model` 11 13 15 17 19 21 23 26 28 30 32 34 36 38 40 42 44 46 48 50 52 54 56 58 60 62 64 66 68 70 73 75 77 79 81 83 87 89 91 93 95 98 102 104 107 109 111 113 115 117 119 121 123 125 127 130 132 134 137 139 141 143 145 147 149 152 154 156 158 160 164 166 168 171 175 177 180 183 185 187 189 193 213 215 217 219 221 223 225 227 229 231 233 235 237 239 241 244 248 250 252 254 256 258 260 262 265 268 270 272 275 278 280 290 292 295 311 313 315 317 319 321 324 330 332 334 336 338 340 343 345 347 349 351 354 356 358 360 362 365 367 369 373 376 378 380 382 384 386 388 390 392 394 396 398 401 403 406 408 412 414 416 419 421 423 425 427 429 431 433 435 437 439 441 443 445 447 449 452 454 456 458 461 463 469 473 475 477 479 482 484 486 489 491 494 496 498 500 502 504 508 510 512 516 518 520 522 524 528 530 532 535 537 540 542 545 548 550 553 557 559 561 563 565 567 569 571 573 575 579 581 583 586 588 590 592 594 596 598 600 602 604 606 608 610 612 614 623 625 627 629 633 635 637 639 641 643 645 647 652 654 656 658 660 662 665 667 669 673 675 677 679 683 685 687 689 693 695 697 699 701 703 705 707 709 713 715 717 720 722 726 728 730 732 734 736 738 740 742 745 747 749 753 755 757 759 761 767 769 771 773 776 780 782 784 788 790 792 794 796 798 800 803 805 808 813 815 817 819 823 825 827 829 832 834 836 838 840 846 850 852 854 858 860 862 864 866 873 875 877 879 881 883 886 892 896 898 900 902 904 907 911 919 922 924 926 928 930 932 934 936 938 940 943 947 949 951 953 968 970 972 974 976 978 980 982 986 990 997 1000 1003 1005 1007 1009 1011 1015 1024 1028 1031 1033 1035 1037 1039 1043 1045 1047 1049 1051 1054 1058 1060 1066 1072 1074 1077 1079 1081 1083 1089 1091 1093 1097 1101 1103 1107 1109 1111 1114 1116 1118 1120 1123 1125 1127 1131 1133 1135 1137 1142 1144 1150 1152 1154 1158 1160 1162 1164 1168 1172 1175 1177 1179 1184 1186 1188 1192 1196 1201 1204 1206 1209 1215 1217 1219 1222 1224 1228 1230 1232 1234 1236 1240 1243 1245 1249 1251 1253 1257 1301 1303 1308 1310 1312 1314 1317 1319 1321 1323 1325 1327 1329 1333 1337 1341 1345 1347 1349 1351 1360 1362 1365 1367 1369 1371 1373 1377 1379 1381 1383 1385 1387 1390 1392 1394 1401 1404 1406 1408 1413 1415 1417 1419 1421 1423 1429 1432 1434 1436 1438 1440 1442 1444 1446 1451 1453 1455 1457 1459 1463 1465 1467 1469 1474 1479 1486 1489 1491 1493 1495 1520 1523 1525 1527 1529 1549 1552 1554 1556 1558 1560 1562 1564 1566 1568 1570 1572 1574 1576 1578 1580 1582 1584 1586 1590 1594 1597 1599 1601 1603 1605 1607 1609 1616 1619 1621 1623 1625 1627 1629 1631 1633 1640 1643 1645 1647 1649 1651 1658 1661 1663 1665 1667 1670 1677 1680 1682 1684 1686 1688 1690 1697 1701 1703 1705 1707 1709 1711 1713 1715 1719 1728 1731 1733 1738 1740 1743 1746 1748 1750 1757 1759 1761 1763 1765 1767 1770 1773 1775 1780 1783 1785 1787 1789 1791 1796 1798 1800 1805 1807 1809 1811 1813 1815 1817 1819 1821 1825 1827 1829 1831 1833 1836 1838 1840 1843 1845 1849 1851 1853 1860 1863 1865 1867 1869 1871 1873 1875 1879 1881 1883 1885 1887 1889 1896 1899 1901 1903 1905 1913 1916 1918 1920 1922 1929 1932 1934 1936 1938 1940 1942 1944 1946 1953 1956 1958 1960 1962 1964 1966 1968 1970 1977 1980 1982 1989 1991 1993 1995 1999 2002 2004 2009 2012 2014 2016 2018 2024 2026 2033 2035 2037 2039 2041 2043 2048 2050 2057 2059 2061 2063 2065 2067 2072 2074 2081 2083 2085 2087 2089 2091 2096 2098 2102 2104 2106 2111 2114 2119 2121 2126 2129 2131 2133 2135 2137 2139 2141 2143 2148 2150 2152 2154 2162
- `output` 156 165

### lint: input that is not JSON (7)

The command says that the JSON cannot be parsed, and where. Shown by `command-input-tests.blood`.

- `lint-live` 10 12 14 16
- `model` 5 7 9

### lint: a packet only the bridge made (2)

A drawing in pieces, to be put together in WebAssembly memory. Blood holds the drawing whole. Shown by `lint-input-tests.blood`.

- `lint-input` 2 3

### output: a drawing that `lint` refuses (894)

Each gets the message of `lint`. The test below asks for the message of every one of them. Shown by `lint_tests.blood` and `library-drawing_tests.blood`.

- `drawing-pictures` 9
- `dxf-r12` 22 25
- `dxf-r2018` 177-210 212-226 228-232 234-238 240-244 246-250 252-296 298-302 304-308 310-314 316-320 322-346 348-352 354-358 360-364 366-390 392-396 398-492 494-588 590-594 596-600 602-636 638-672 674-708 710-724 726-730 732-736 738 740-742 744-768 770-894 897-901 904-908 911-915 918-922 925-929 932-936 938 940-972 974 976-1008 1010-1029 1031-1036
- `imported` 16 17
- `inspect-live` 3 5 7 9 11 13 15 17 19 21 23 25 64
- `live-render` 11 12 15 16 20 21 51 52 54 55 57 58 63 65 67 69 71 88 89 96 97 104 105 112 113 120 121 128 129 136 137 144 145 150 151 162 163 167 168 172 173 176 183 184 187 188 190 191 193 194 197 198 200 201 204 205 207 218 257-259 262 263
- `output` 155

### output: options the picture does not take (7)

A color, a size, a view, a standard or an xref of the wrong kind. The message names the option. Shown by `scene-tests.blood`.

- `output` 129 130 152-154 158 161

### output: a picture part of a live TypeScript object (8)

Images and options that a page passed as JavaScript objects, with a size that disagrees with the image, a repeated option or text that isn't base64. Blood reads each picture's size from its file. Shown by `library-images_tests.blood`.

- `drawing-pictures` 7 8
- `live-render` 212 238-241 288

### output: a picture past the work TypeScript allows (6)

Inserts that would draw more than 2,000,000 entities. Both say how many. Shown by `block-walks-tests.blood`.

- `scene-cost` 7-12

### raster: a damaged or unsupported image (470)

A PNG or a JPEG with a bad header, a missing chunk or impossible sizes. The drawing keeps the image's frame and warns. Shown by `raster-tests.blood` and `library-images_tests.blood`.

- `raster` 0-2 5 8 11 14-17 20-53 56-59 62-65 68 71 74 77-95 98-101 104-137 140-143 146-194 198-200 202 203 210 212 213 219-222 228 231-302 311-322 331-351 355 359-363 368-375 383-386 396-399 411-414 431-434 443-529 538-541 543-559 563 567-571 576-583 650-653 662 664 667 669 672-687 689 692-701

### pdf_pages: a damaged PDF, or a page it does not have (70)

`lint` and the picture say that the page could not be measured. Shown by `library-pdf-pages_tests.blood`.

- `pdf-pages` 3 10 12 15-18 20-79 85-87

### object_read: a sound DWG object, read with less work left than it needs (322)

The old comparison gave the decoder an allowance of 0 to 53 units, to see where it stops. A real read has 48 units for each byte of the file. With the same allowance Blood's reader stops at the same place, in TypeScript's words. Shown by `reference-declined-reads_tests.blood`.

- `object-read` 2-54 62-114 121 123-175 181 183-235 241 243-295 301 303-355

### object_read: a DWG object with an impossible count (24)

It says that a list has -1 items, or more than the record could hold. Blood's reader leaves the list out and gives TypeScript's message. Shown by `reference-declined-reads_tests.blood`.

- `object-read` 56-59 116-119 176-179 236-239 296-299 356-359

### object_read: a part of a DWG object map with handles that cannot be (5)

The part alone has no reader. Seven whole files in the same set have such a map, and both read them with the same result. Shown by `reference-declined-reads_tests.blood`.

- `object-read` 580 583 586 589 592

### read_container: a damaged DWG (24)

The file's sections run past its end, overlap or don't decompress. Both name the same sections and give the same words for the damage. Shown by `reference-declined-reads_tests.blood` and runs `import-dwg-legacy`.

- `page` 144 154
- `read-container` 21-37 39-41 43 44

### read_container: a DWG with one damaged section that no drawing needs (1)

The section `AcDb:RevHistory` does not decompress. Both read the drawing, with the same result. Shown by `reference-declined-reads_tests.blood`.

- `read-container` 42

### import_dwg, import_dwg_geometry and import_dwg_with: a damaged DWG (21)

Every one of these files was read by both. The refusals, and what is read of a file that is only partly damaged, are the same word for word. Shown by `reference-declined-reads_tests.blood` and runs `import-dwg-legacy`.

- `import-dwg-legacy` 72 152 232 312 392 457-460
- `object-read` 578 581 584 587 590 593 595
- `page` 143 153
- `read-model` 33
- `read-objects` 112 445

### import_dwg_with: a sound DWG, sent as if it were text (1)

Only the packet was wrong. Both read the file, with the same result. Shown by `reference-declined-reads_tests.blood`.

- `import-dxf-parity` 31

### import_dxf, import_dxf_geometry and import_dxf_with: a damaged DXF, or a binary one (22)

Every one of these files was read by both, and the refusals are the same word for word. A binary DXF is refused with what to do about it. Shown by `reference-declined-reads_tests.blood` and runs `import-dxf-parity`.

- `dxf-read` 221 222 229 234 239 244 247 250 254 258 261 264 268 273
- `import-dxf-parity` 255-257 260
- `read-model` 34
- `read-objects` 442-444

### import_dxf: a sound DXF, with room for a reply of 3 bytes (1)

Both read the file, with the same result. Shown by `reference-declined-reads_tests.blood`.

- `read-model` 28

### decompress_stored: a page that does not decompress (2)

The reader of the whole file gives TypeScript's message. Shown by `reference-declined-reads_tests.blood`.

- `page` 146 155

### cli_options: options the command does not take (245)

The command says which, points to `--help` and exits with 64, as npm's does. Shown by `command-render-cases-tests.blood` and runs `npm-render`.

- `cli-options` 198-208 307 1205-1207 1215 1216 1231 1232 1240-1245 1253 1268 1290 1291 1299-1301 1309-1316 1324 1326 1334 1342-1344 1352-1355 1370 1378 1386 1394-1396 1404-1409 1417 1432 1440 1441 1449 1478-1480 1488 1489 1504-1506 1514-1519 1527-1535 1543 1565 1566 1574 1575 1583-1588 1603-1610 1618 1619 1627 1628 1643 1651 1666 1674-1677 1692 1693 1701-1704 1712 1720-1723 1731-1737 1745 1753 1754 1762-1767 1782 1797-1805 1813 1821 1836 1844 1859-1862 1870 1892 1900 1908 1916-1919 1941 1942 1950-1953 1968 1983 1991-1995 2010 2011 2019 2020 2028 2043 2044 2094-2096 2118 2119 2127-2129 2137 2145-2151 2166 2181 2182 2197 2212-2218 2226-2228 2250-2253 2261-2269 2277 2278 2286 2294 2295 2303-2306

### plot, vectors, path and svg_parse: an SVG that tsdraft did not draw (89)

Pictures changed by hand: other elements, paths and attributes. All 89 were put to `svgToPDF` of TypeScript 0.9.1. It makes a PDF of `path` 0 1 and `page` 64, and Blood makes the same one, byte for byte. It refuses the other 86. Blood refuses them too, 84 in the same words. For `path` 49 50, an arc with a radius of 1e30, TypeScript names the number that a page can't hold and Blood names the arc. Shown by `reference-declined-reads_tests.blood` and runs `plot`.

- `page` 64 74 76 78 79 81 82 84 85 87 88 90 91 93 94 96 97 99 100 102 103 105 106 108 109 111 112 114 115
- `path` 0 1 20 22 24-26 28-30 32-34 36-38 40-42 44-46 48-50 53 54 56-58 60-62 64
- `svg-parser` 5 7-16 18 19 21 22 24-28 30 31 33 34 36 37

### paragraph: a list numbered past 1,000,000,000,000,000, or by no number (12)

TypeScript throws for the same numbers. Shown by `mtext-tests.blood`.

- `paragraph` 30146 30148 30150-30158 40162

### schedule: a change of a schedule that does not fit it (15)

All 15 were put to TypeScript 0.9.1, and get the same words. They name the row and the cell. Shown by `reference-declined-reads_tests.blood` and runs `schedule-cli`.

- `schedule` 12-17 24-32

### standard: a standard with a mistake (8)

All 8 were put to TypeScript 0.9.1. Six get the same words, with every mistake of the standard listed. For a resolved standard that was changed by hand (21) TypeScript says only that it was changed, and Blood names the entry and what is wrong with it. For broken JSON (22) Blood gives the place in its own words. Shown by `reference-declined-reads_tests.blood` and runs `standard`.

- `standard-api` 15-18 21-24

### shx: a file that is not a compiled shape file (1)

The message says so. Shown by `shx-tests.blood` and runs `shx`.

- `shx-api` 1

### rewrite_dxf, rewrite_dwg, check_edit, check_read and edit_audit: an edit of another file, or a malformed one (9)

The message gives both SHA-256 values, or the field that is wrong. Shown by `reading-edit_tests.blood` and runs `rewrite-scope`.

- `edit-audit` 45
- `live-rewrite` 111 194
- `read-model` 25
- `rewrite` 1 6 48 54 57

### dwg and lint_dwg: a drawing that `lint` refuses for a DWG (15)

Each gets the message of `lint`. Shown by `reading-write-dwg_tests.blood` and runs `write-dwg`.

- `container` 24
- `dwg` 241-252
- `objects` 2
- `review` 36

### canonical, model, cli_docs, protocol and geometry: input that is not JSON, too deep, or cut short (18)

Nesting past the limit, half of a surrogate pair, which only a JavaScript string can hold, and packets with a wrong length. The command says that the JSON cannot be read. Shown by `command-input-tests.blood` and `mcp-protocol_tests.blood`.

- `canonical` 7-11
- `cli-docs` 250
- `geometry` 7
- `lint-live` 11 13 15 17
- `mcp-protocol` 551
- `model` 6 8 10 29 31 76

### curves, coverage, png_input, scalar and cli_frame: a packet with a number or a length that cannot be (20)

Infinite curves, an empty picture box and packets cut short. The all-Blood path checks the drawing before it measures or draws it, and never makes such a packet. Shown by `library-curves_tests.blood`, `pixels_tests.blood` and `cli-frame-tests.blood`.

- `cli-frame` 57-62
- `curves` 867 883-885
- `png-input` 11 16 17 26-29
- `scalar-api` 16-18

### cli_workbook: a workbook question with a wrong field (8)

The bridge asked them in packets. `workbook-tests` asks them of the functions the command uses. Shown by `workbook-tests.blood`.

- `cli-workbook` 0-6 152

### additions, changes, copy, edit_builder, markup, part, reach, table, media, modeler, leader and layout: an edit or a question with a field of the wrong kind (46)

Half of a surrogate pair, a name or an operation the function does not know, and lists where a number belongs. In Blood these are typed arguments. What a person can still get wrong, such as an unknown layout or font, has a message. Shown by `edit-builder-tests.blood`, `reader-sdk-tests.blood`, `part-api-tests.blood` and `library-unknown-options_tests.blood`.

- `additions-api` 15 22-24
- `changes-api` 127 131-134
- `copy-api` 66-71
- `edit-builder` 41 60 61
- `leader-api` 150 173 174
- `markup-api` 215 218 219
- `media-api` 533-536
- `modeler` 26 27
- `mtext-api` 223 224
- `part-api` 108-113
- `reach-api` 148-152
- `table-api` 222-224

## Leftover fast-path limit

None is left among the calls. These were found outside them, where old code stopped so that TypeScript
could take over. All are fixed, and compared with the npm command on the same files:

| What stopped | Then | Now | Checked by |
| ------------ | ---- | --- | ---------- |
| Pictures, PDFs and shape files of one render | 40 MiB, and a picture past it was "not at" its path | 384 MiB | `media-size-tests.blood` |
| Files one render looks for | 1,024 | 65,536 | runs `cli-project-media` |
| Values in the xrefs of a Blood drawing | 500,000, then "too large" | 50,000,000 | `media-size-tests.blood` |
| Entities in a drawing and its xrefs | 1,000,000, then not drawn | 64,000,000 | the same 131 MB picture from npm |
| A write of a file larger than one read keeps | Refused | Read again where its sheets look | `media-size-tests.blood` |
| The SVG a PNG is drawn from | 32 MiB | 512 MiB | a 60 MB picture |
| The SVG of a sheet set | 256 MiB, then not drawn | 1 GiB | a set of 50 sheets, 596 MB |
| A picture `dev` serves | 64 MiB, then a blank page | 512 MiB | the same 81 MB picture from `render` |
| Blocks inside blocks that `inspect` follows | 64 levels, then an error | 512 levels | `inspect_tests.blood` |

## Real gap

None is left among the calls. These were found and fixed:

- 26 refusals of the builder didn't say which field was wrong. `library-declined-builder_tests.blood` has them.
- An edit of a paragraph with an escape before an emoji was refused. `edit-escapes_tests.blood` compares 195 edits.
- A write whose copy failed a check didn't say why. Runs `cli-write` 55 and 75 have the reason now.
- After a file that could not be written, the report still named the ones after it as written. `command-render-cases-tests.blood` has the case.

## Drawings that lint refuses

The declined calls hold 1,752 different drawings with a fault, and both commands drew them with `render`.
At commit `61f1bed8`, 1,714 give the same pictures, messages, omissions and exit code. Each item Blood leaves
out is named in the report. The other 38:

| Blood gives | Drawings |
| ----------- | -------- |
| The same pictures. npm lists a layer or an attribute that is `null` as left out | 837 848 1086 1087 1089 1090 1105 1106 |
| The same pictures, and lists a block or an xref whose fault isn't in any picture as left out | 841 1147 |
| The same pictures, and says why there is no PNG around `NaN` | 46 50 51 |
| The same pictures, and other warnings on lettering of an attribute or a leader with a fault | 1118 1122 1123 1124 1285 1595 1621 |
| Another picture, of an entity with a width of 1e100, a leader without a shaft, or a place that is no point | 129 829 1143 1184 1565 1571 |
| A picture of the item, which npm leaves out. It has a `toString` where a number or a text belongs | 1317 1342 1441 1605 |
| A picture without the insert, which npm draws as an empty group. Its `at` is `null` | 856 |
| Exit code 2 and each error. npm says with exit code 1 that the file holds no drawing | 834 976 980 981 989 991 |
| Exit code 2 and the other pictures. npm stops while it writes a PNG | 997 |

## Small differences that stay

Random drawings and edits, 3,000 and 4,600 of them, were given to both. The edits all gave the same
messages and the same files. Of the drawings:

- 39 already had an error, and Blood added or left out the warning that a viewport shows none of the drawing.
- 15 had a number of 1e17 or more. Blood says that it could not check the drawing in full. TypeScript gave rules that measure with such numbers.
- One with an error is drawn as TypeScript drew it. [SWEEP-PICTURES.md](SWEEP-PICTURES.md) lists the pictures that differ among 8,260.

A drawing as JSON may still hold 64 MiB, as in the npm command. The TypeScript library had no limit.
`inspect` says that blocks nested more than 512 deep are too deep. TypeScript 0.9.1 answered at 20,000.
