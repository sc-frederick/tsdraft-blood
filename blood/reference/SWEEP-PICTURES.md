# Pictures of drawings with an error that differ

npm's `toSVG` draws most drawings that lint refuses, and so does Blood. The shape sweep compares 8,260 of
them and the pictures of their sheets with npm's. These are the cases whose picture differs, by their
number in the sweep. [shape-sweep_tests.blood](../shape-sweep_tests.blood) fails when a case not listed
here differs, or when one listed here no longer does.

To see what a case holds, run `dist/sweep-check 1 1 774`. See [the shape sweep](README.md#the-shape-sweep).

An infinite number, `1e999`. Both draw the entity, but write NaN and Infinity in different places,
or another view box around them:

- 637 648 690 709 720 731 742 753 764 973 992 1003 1014 1025 1036 1375 1385 1386 1750 2006 2015 2016
- 2027 2037 2056 2139 2140 2808 2816 2934 2943 2954 3093 3251 3530 3539 3564 3573 3584 3628 3653 3696
- 3697 3705 3722 3731 3732 3750 3760 3829 3970 4111 4121 4154 4163 4187 4196 4197 4215 4225 4340 4349
- 4367 4389 4400 5082 5941 5968 6078 6112 6268 6302 6328 6426 6436 6455 6465 6515 6614 6625 6703 6730
- 6802 6811 6829 6839 6858 6868 7268 7400 7409 7457 7467 7951 7961 7994 8003 8052 8060 8061 8072 8083
- 8763 8771 8789 8798 8841 8850 8851 8909 8918 8937 8947 8958 8976 8986 10089 10125 10152 10275 10427
- 10565 10587 10598 11486 11513 11620 11751 11778 11887 12039 12066 12317 13146 13155

npm refuses the picture of model space and draws a sheet that doesn't show the mistake. Blood
refuses the sheet too, as its command does for both:

- 631 632 633 634 642 643 644 645 1679 1721 1787 1788 1789 1790 1791 1792 1793 1794 1796 1797 1798
- 1799 1804 1806 1807 1808 1809 2111 2112 2191 2264 2265 2267 2268 2269 2469 2780 2803 2812 2818 2823
- 2904 2930 2939 3054 3075 3080 3084 3089 3094 3223 3256 3470 3614 3815 4015 4421 4709 5028 5325 5354
- 5358 5381 5385 5408 5412 5505 5683 5927 6099 6289 6501 6689 6904 7254 7511 7640 7699 7853 8115 8330
- 8545 8727 8872

A circle without a center, in a linetype with letters. Both write the letters at NaN, which no
viewer shows, and npm adds a rotation:

- 2793 2794 2796 2797 2798 2799 2920 2922 2923 2924 2925 9439 9441 9442 9443 9444 9445 9549 9551 9552
- 9553 9554 9555

A size or a scale of 0 or less. The entity is drawn, with a mask or a dash of another size:

- 972 1373 1383 1384 2026 4366 6514 6702 10564 11886 12038

A value of the wrong type that npm passes over on a sheet or for a block that isn't there, and Blood
refuses. The command then leaves the entity out and lists it in `drawing.omitted`:

- 7660 7661 9034 9036 9699 9700 9701 11118 11119

The view box differs in the last digit:

- 4315 4317 4318 4319 4320 4321 4322

A value of the wrong type in one field. The entity is drawn, with another view box, mask or dashes:

- 126 2221 2225 4071 5067 5070 5075 5076 10454
