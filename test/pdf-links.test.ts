import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  createDrawing,
  DrawingError,
  fromJSON,
  lint,
  svgToPDF,
  toJSON,
  toPDF,
  toSVG,
  type Drawing,
  type Layout,
  type SheetLink,
} from "../src/index.ts";
import { lintWithin } from "../src/lint.ts";
import { svgWithin } from "../src/svg.ts";

const latin1 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("latin1");

/** Each annotation the PDF holds, as written. */
const annotations = (pdf: string): string[] =>
  [...pdf.matchAll(/<< \/Type \/Annot .*>>/g)].map(([found]) => found);

/** A string as `toPDF` writes a text string. */
const hex = (value: string): string =>
  `<FEFF${[...value].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()).join("")}>`;

/** An index sheet that links to a detail sheet, and the detail sheet back. */
function linkedSet(): Drawing {
  const d = createDrawing({ units: "ft" });
  d.layout("G-001", { paper: "ARCH D" }, (sheet) => {
    d.text([1, 20], "1 / S-6", { height: 0.25, id: "ref-1" });
    sheet.link("ref-1", { layout: "S-6", view: [2, 2, 12, 10], title: "1 / S-6  Connections" });
    sheet.link([1, 1, 3, 2], { layout: "S-6" });
  });
  d.layout("S-6", { paper: "ARCH D" }, (sheet) => {
    sheet.link([30, 1, 35, 2], { layout: "G-001", title: "Index" });
  });

  return d.build();
}

test("sheet.link keeps each link on its layout, and JSON keeps them", () => {
  const drawing = linkedSet();
  assert.deepEqual(drawing.layouts![0]!.links, [
    { at: "ref-1", layout: "S-6", view: [2, 2, 12, 10], title: "1 / S-6  Connections" },
    { at: [1, 1, 3, 2], layout: "S-6" },
  ]);
  assert.deepEqual(fromJSON(toJSON(drawing)), drawing);
  // A layout with no link has no list of them, so its JSON is as before.
  const plain = createDrawing().layout("A", { paper: "ARCH D" }, () => {});
  assert.equal("links" in plain.build().layouts![0]!, false);
  assert.deepEqual(lint(drawing), []);
});

test("sheet.link finds only entities already drawn on this sheet and keeps their spelling", () => {
  const d = createDrawing();
  const paper = { paper: "ARCH D" } as const;
  const target = { layout: "A" };
  d.line([1, 1], [2, 2], { id: "model" });
  d.layout("A", paper, (sheet) => {
    d.text([1, 1], "Index", { height: 0.25, id: "Index" });
    sheet.link("index", target);
    sheet.viewport([2, 2], 5, 5, { center: [1, 1], ratio: 12, id: "view" });

    for (const id of ["model", "view", "detail"]) {
      assert.throws(() => sheet.link(id, target), /which is not drawn/);
    }

    d.text([1, 2], "Detail", { height: 0.25, id: "Detail" });
    sheet.link("DETAIL", target).link("INDEX", target);
  });
  d.layout("B", paper, (sheet) => {
    assert.throws(() => sheet.link("Index", target), /which is not drawn/);
  });
  const drawing = d.build();
  assert.deepEqual(
    drawing.layouts![0]!.links!.map((link) => link.at),
    ["Index", "Detail", "Index"],
  );
  const links = annotations(latin1(toPDF(drawing)));
  assert.equal(links.length, 3);
  assert.equal(links[0], links[2]);
  assert.notEqual(links[0], links[1]);
});

test("a link on an interrupted sheet cannot supply an id when the sheet is drawn again", () => {
  const d = createDrawing();
  const target = { layout: "A" };
  assert.throws(
    () =>
      d.layout("A", { paper: "ARCH D" }, (sheet) => {
        d.line([1, 1], [2, 2], { id: "Key" });
        sheet.link("key", target).link("KEY", target);
        throw new Error("Interrupted");
      }),
    /Interrupted/,
  );
  d.layout("A", { paper: "ARCH D" }, (sheet) => {
    assert.throws(() => sheet.link("Key", target), /which is not drawn/);
    d.line([2, 2], [3, 3], { id: "KEY" });
    sheet.link("key", target);
  });
  assert.deepEqual(d.build().layouts![0]!.links, [{ at: "KEY", layout: "A" }]);
});

test("sheet.link refuses a link it cannot make, at the call", () => {
  const refused = (draw: (link: (...args: readonly unknown[]) => void) => void): string => {
    try {
      createDrawing().layout("A", { paper: "ARCH D" }, (sheet) => {
        // SAFETY: the test gives the call arguments of the wrong type on purpose.
        const link = sheet.link as (...a: readonly unknown[]) => void;
        draw((...args) => link(...args));
      });
    } catch (error) {
      assert.ok(error instanceof DrawingError);

      return error.message;
    }

    return "nothing refused";
  };

  assert.match(
    refused((link) => link([2, 2, 1, 3], { layout: "B" })),
    /lower-left corner to its upper-right/,
  );
  assert.match(
    refused((link) => link([0, 0, 1], { layout: "B" })),
    /four finite numbers/,
  );
  assert.match(
    refused((link) => link([0, 0, 1, Infinity], { layout: "B" })),
    /four finite numbers/,
  );
  assert.match(
    refused((link) => link("note", { layout: "B" })),
    /entity "note", which is not drawn/,
  );
  assert.match(
    refused((link) => link([0, 0, 1, 1], {})),
    /names the layout it goes to/,
  );
  assert.match(
    refused((link) => link([0, 0, 1, 1], { layout: "a|b" })),
    /layout/i,
  );
  assert.match(
    refused((link) => link([0, 0, 1, 1], { layout: "B", title: 3 })),
    /title is a string/,
  );
  assert.match(
    refused((link) => link([0, 0, 1, 1], { layout: "B", view: [0, 0, 0, 0] })),
    /view, \[0, 0, 0, 0\]/,
  );
  assert.match(
    refused((link) => link([0, 0, 1, 1], { layout: "B", page: 2 })),
    /link\(\) has no option "page".*tsdraft docs sheet\.link/,
  );

  // After its layout is drawn, a sheet takes no link.
  let kept: { link: (at: string, options: { layout: string }) => void } | undefined;
  const d = createDrawing().layout("A", { paper: "ARCH D" }, (sheet) => (kept = sheet));
  assert.throws(() => kept!.link("x", { layout: "A" }), /inside the draw of layout\(\)/);
  assert.equal(d.build().layouts![0]!.links, undefined);
});

test("lint warns of a link that goes nowhere or reaches off its paper", () => {
  const base = linkedSet();
  // SAFETY: the set has two layouts.
  const [index, detail] = base.layouts! as [Layout, Layout];

  const warnings = (links: readonly SheetLink[], options?: Parameters<typeof lint>[1]): string[] =>
    lint({ ...base, layouts: [{ ...index, links }, detail] }, options).map(
      (d) => `${d.severity} ${d.rule}: ${d.message}`,
    );

  assert.deepEqual(warnings([{ at: [1, 1, 2, 2], layout: "s-6" }]), []);
  assert.match(
    warnings([{ at: [1, 1, 2, 2], layout: "S-7" }]).join("\n"),
    /^warning link: Link #0 of layout "G-001": it goes to the layout "S-7", which the drawing does not have/,
  );
  // A sheet of another drawing of the set, named to lint, is a sheet a link may go to.
  assert.deepEqual(warnings([{ at: [1, 1, 2, 2], layout: "S-7" }], { sheets: ["S-7"] }), []);
  assert.match(
    warnings([{ at: [35, 1, 37, 2], layout: "S-6" }]).join("\n"),
    /warning link: .*its at reaches from 35, 1 to 37, 2, past the paper, which is 36 by 24/,
  );
  assert.match(
    warnings([{ at: [1, 1, 2, 2], layout: "S-6", view: [30, 20, 40, 30] }]).join("\n"),
    /warning link: .*its view reaches from 30, 20 to 40, 30, past the paper/,
  );
  assert.match(
    warnings([{ at: [2, 2, 1, 1], layout: "S-6" }]).join("\n"),
    /warning link: .*upper-right.*The PDF has no link there/,
  );
  assert.match(
    warnings([{ at: "nothing", layout: "S-6" }]).join("\n"),
    /warning link: .*its at names "nothing", which is no entity of the layout/,
  );
  // A field of the wrong type is an error that names the link to leave out.

  const wrong = lint({
    ...base,
    // SAFETY: the test gives a link of the wrong shape on purpose.
    layouts: [{ ...index, links: [{ at: [1, 1, 2, 2], layout: 3 } as never] }, detail],
  });

  assert.deepEqual(
    wrong.map(({ severity, rule, item }) => [severity, rule, item]),
    [["error", "link", "layouts[0].links[0]"]],
  );
});

test("toPDF writes each link as a link annotation to its page or a rectangle of it", () => {
  const drawing = linkedSet();
  const pdf = latin1(toPDF(drawing));
  const pages = [...pdf.matchAll(/(\d+) 0 obj\n<< \/Type \/Page .*\/Annots (\d+) 0 R >>/g)];
  assert.equal(pages.length, 2);
  const [index, detail] = pages.map(([, page]) => page!);

  assert.deepEqual(annotations(pdf), [
    // The box of the text it names: as long as the text plots, from below its baseline up.
    `<< /Type /Annot /Subtype /Link /Rect [72 1434 186 1458] /Border [0 0 0] /Dest [${detail} 0 R /FitR 144 144 864 720] /Contents ${hex("1 / S-6  Connections")} >>`,
    `<< /Type /Annot /Subtype /Link /Rect [72 72 216 144] /Border [0 0 0] /Dest [${detail} 0 R /Fit] >>`,
    `<< /Type /Annot /Subtype /Link /Rect [2160 72 2520 144] /Border [0 0 0] /Dest [${index} 0 R /Fit] /Contents ${hex("Index")} >>`,
  ]);
  // The same drawing gives the same bytes.
  assert.equal(latin1(toPDF(drawing)), pdf);
});

test("a link on a paper the plotter turns is placed as the page shows it", () => {
  const d = createDrawing();
  d.layout("E", { paper: "ARCH E" }, (sheet) => {
    sheet.link([40, 30, 47, 35], { layout: "E", view: [2, 2, 12, 10] });
  });
  const pdf = latin1(toPDF(d.build()));
  assert.match(pdf, /\/MediaBox \[0 0 2592 3456\] \/Rotate 270/);
  // 48 by 36 inches on a page of 36 by 48: the paper's X runs down the page, and its Y across.
  assert.match(annotations(pdf)[0]!, /\/Rect \[2160 72 2520 576\] .*\/FitR 144 2592 720 3312\]/);
});

test("a link to a sheet the PDF does not hold is left out", () => {
  const drawing = linkedSet();
  const one = latin1(toPDF(drawing, { layouts: ["S-6"] }));
  // The page keeps its list of links, which holds none.
  assert.match(one, /\/Annots (\d+) 0 R >>/);
  assert.equal(annotations(one).length, 0);
  assert.match(one, /\d+ 0 obj\n\[\]\nendobj/);
  const g = latin1(toPDF(drawing, { layouts: ["G-001"] }));
  assert.equal(annotations(g).length, 0);
});

test("a link goes to a sheet of another drawing in a set of files", () => {
  const index = createDrawing()
    .layout("G-001", { paper: "ARCH D" }, (sheet) => sheet.link([1, 1, 2, 2], { layout: "S-6" }))
    .build();

  const detail = createDrawing()
    .layout("S-6", { paper: "ARCH D" }, () => {})
    .build();
  // Only the set knows the other sheet, so lint is told of it.

  assert.equal(lint(index).length, 1);
  assert.deepEqual(lint(index, { sheets: ["S-6"] }), []);

  const pdf = latin1(
    toPDF([
      { drawing: index, layout: "G-001" },
      { drawing: detail, layout: "S-6" },
    ]),
  );

  const second = [...pdf.matchAll(/(\d+) 0 obj\n<< \/Type \/Page /g)][1]![1];
  assert.match(annotations(pdf)[0]!, new RegExp(`/Dest \\[${second} 0 R /Fit\\]`));
});

test("a sheet without links plots as before: no annotation and no hidden rectangle", () => {
  const d = createDrawing();
  d.layout("A", { paper: "ARCH D" }, () => d.line([1, 1], [2, 2]));
  const drawing = d.build();
  assert.doesNotMatch(toSVG(drawing, { layout: "A" }), /data-link/);
  const pdf = latin1(toPDF(drawing));
  assert.doesNotMatch(pdf, /\/Annots|\/Annot/);
});

test("svgToPDF reads a link only as toSVG writes one", () => {
  const svg = toSVG(linkedSet(), { layout: "G-001" });
  const link = /<rect [^>]*data-link="S-6"\/>/.exec(svg)![0];
  assert.doesNotThrow(() => svgToPDF([svg]));
  assert.throws(
    () =>
      svgToPDF([
        svg.replace(
          link,
          link.replace("<rect ", "<line ").replace(/ (x|y|width|height)="[^"]*"/g, ""),
        ),
      ]),
    /a link that is not a hidden rectangle of the sheet/,
  );
  assert.throws(
    () => svgToPDF([svg.replace(link, link.replace(' visibility="hidden"', ""))]),
    /a link that is not a hidden rectangle of the sheet/,
  );
  assert.throws(
    () => svgToPDF([svg.replace(link, `<g>${link}</g>`)]),
    /a link that is not a hidden rectangle of the sheet/,
  );
  const viewed = /<rect [^>]*data-link-view="[^"]*"[^>]*\/>/.exec(svg)![0];
  assert.throws(
    () =>
      svgToPDF([
        svg.replace(viewed, viewed.replace(/data-link-view="[^"]*"/, 'data-link-view="1 2 3"')),
      ]),
    /the data-link-view "1 2 3"/,
  );
  // A link wholly off the page is no link, and one partly off it is cut to the page.
  const detail = toSVG(linkedSet(), { layout: "S-6" });
  const off = svgToPDF([svg.replace(link, link.replace(/ x="[^"]*"/, ' x="-50"')), detail]);
  assert.equal(annotations(latin1(off)).length, 2);
  const across = svgToPDF([svg.replace(link, link.replace(/ x="[^"]*"/, ' x="-1"')), detail]);
  assert.match(annotations(latin1(across))[1]!, /\/Rect \[0 72 72 144\]/);
});

const qpdf = spawnSync("qpdf", ["--version"]).status === 0;

test(
  "qpdf finds nothing wrong with a PDF of links",
  { skip: !qpdf && "qpdf is not installed" },
  () => {
    const dir = mkdtempSync(join(tmpdir(), "tsdraft-links-"));

    try {
      const file = join(dir, "set.pdf");
      writeFileSync(file, toPDF(linkedSet()));
      const checked = spawnSync("qpdf", ["--check", file], { encoding: "utf8" });
      assert.equal(checked.status, 0, checked.stdout + checked.stderr);
      assert.match(checked.stdout, /No syntax or stream encoding errors found/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("links are paid for and held to the paper, whatever they hold", () => {
  // Many links that share one long title: toSVG refuses the picture at its limit, before it
  // writes them all, and lint reads the list once for each layout it is shared by.
  const title = "&".repeat(100_000);

  const links = Array.from({ length: 20_000 }, () => ({
    at: [0, 0, 1, 1] as const,
    layout: "A",
    title,
  }));

  const many: Drawing = {
    ...createDrawing().build(),
    layouts: [{ name: "A", paper: "ARCH D", viewports: [], entities: [], links }],
  };

  assert.throws(() => svgWithin(many, { layout: "A" }, 2_000), RangeError);

  const shared: Drawing = {
    ...many,
    layouts: Array.from({ length: 50 }, (_, i) => ({
      name: `S${i}`,
      paper: "ARCH D",
      viewports: [],
      entities: [],
      links,
    })),
  };

  assert.match(lintWithin(shared, {}, 100_000).at(-1)!.rule, /check-capped/);
  // SAFETY: plain JavaScript may give lint options of null.
  assert.deepEqual(
    lint(many, null as never).filter((d) => d.severity === "error"),
    [],
  );

  // A rectangle far past the paper is cut to it.
  const far = createDrawing()
    .layout("A", { paper: "ARCH D" }, (sheet) => sheet.link([-1e308, 0, 1e308, 1], { layout: "A" }))
    .build();

  assert.match(annotations(latin1(toPDF(far)))[0]!, /\/Rect \[0 0 2592 72\]/);

  // A view far past the target's paper shows the whole sheet.
  const wide = createDrawing()
    .layout("A", { paper: "ARCH D" }, (sheet) =>
      sheet.link([0, 0, 1, 1], { layout: "A", view: [1e16, 0, 2e16, 1] }),
    )
    .build();

  assert.match(annotations(latin1(toPDF(wide)))[0]!, /\/Dest \[\d+ 0 R \/Fit\]/);

  // An entity on a layer that does not plot has no box, so it gets no link.
  const set = linkedSet();
  const [index, detail] = set.layouts!;

  const unplotted: Drawing = {
    ...set,
    layers: [...set.layers, { name: "OFF", color: 7, off: true }],
    layouts: [
      { ...index!, entities: index!.entities.map((e) => ({ ...e, layer: "OFF" })) },
      detail!,
    ],
  };

  assert.equal(annotations(latin1(toPDF(unplotted))).length, 2);

  // A long name that many links share is paid for each time lint reads it.
  const named = "S".repeat(100_000);

  const repeated: Drawing = {
    ...createDrawing().build(),
    layouts: [
      {
        name: "A",
        paper: "ARCH D",
        viewports: [],
        entities: [],
        links: Array.from({ length: 1_000 }, () => ({ at: [0, 0, 1, 1] as const, layout: named })),
      },
    ],
  };

  assert.match(lintWithin(repeated, {}, 100_000).at(-1)!.rule, /check-capped/);

  // A rectangle that is none once written is refused.
  assert.throws(
    () =>
      createDrawing().layout("A", { paper: "ARCH D" }, (sheet) =>
        sheet.link([0, 0, 1e-7, 1], { layout: "A" }),
      ),
    /with a width and a height/,
  );
});
