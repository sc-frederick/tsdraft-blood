import assert from "node:assert/strict";
import { createDrawing, DrawingError } from "../src/index.ts";
import { layerAuditKey, layoutNameKey } from "../src/layers.ts";
import { validLayoutHandles } from "../src/layouts.ts";
import { PAPERS, PLOT_STYLE_TABLES } from "../src/papers.ts";
import { authorAPI } from "./author-api.mjs";

export function checkAuthorLayout(call) {
  const media = new Set();
  const completed = [];
  const links = [];
  const decoder = new TextDecoder();

  const engine = authorAPI((symbol, request, ...rest) => {
    const result = call(symbol, request, ...rest);

    if (symbol === "tsdraft_author" && request[0] === 123 && result?.length > 4) {
      const { op, name, paper } = JSON.parse(decoder.decode(request));

      if (op === "layout") {
        const answer = JSON.parse(decoder.decode(result));
        assert.equal(answer.key, layoutNameKey(name));
        assert.equal(answer.audit, layerAuditKey(name));
        assert.deepEqual(
          answer.claims,
          Object.values(validLayoutHandles(name)).map((handle) => [
            handle,
            `the layout ${JSON.stringify(name)}`,
          ]),
        );
        completed.push(name);
      } else if (op === "paper") {
        const { units, width, height } = PAPERS[paper];
        assert.deepEqual(JSON.parse(decoder.decode(result)), { units, width, height });
        media.add(paper);
      } else if (op === "link") links.push(JSON.parse(decoder.decode(result)));
    }

    return result;
  });

  function sample(create) {
    const d = create({ recordCalls: false });
    const failures = [];

    function refused(fn) {
      assert.throws(fn, (error) => {
        assert.ok(error instanceof DrawingError);
        failures.push(
          error.diagnostics.map(({ rule, message, layout }) => [rule, message, layout]),
        );

        return true;
      });
    }

    refused(() => d.layout("mOdEl", { paper: "A4" }, () => {}));
    refused(() => d.layout("No plot", { paper: "A4", plotStyle: "bad.ctb" }, () => {}));
    const paper = { paper: "ARCH A" };
    const views = [];
    const observed = [];
    assert.throws(
      () =>
        d.layout("Straße", paper, () => {
          throw Error("undo");
        }),
      /undo/,
    );
    d.layout("Straße", paper, (s) => {
      d.line([0, 0], [1, 1], { id: "Key" });
      const r = [-0, 0, 2, 3];
      s.link("KEY", { layout: "Sheet B", view: r, title: "Next" });
      s.link(r, { layout: "Sheet B" });
      r[2] = 22;
      refused(() => s.link("later", { layout: "Sheet B" }));
      refused(() => s.link("KEY", { layout: "Sheet B", view: [0, 0, 0.0000004, 1] }));
      refused(() => s.link([1, 1, 2, 3], { layout: "Model" }));
      s.link("key", {
        get layout() {
          observed.push("layout");

          return "Sheet B";
        },
        get title() {
          observed.push("title");

          return "See page two";
        },
      });
    });
    refused(() => d.layout("STRAßE", paper, () => {}));
    d.layout("Sheet B", paper, () => {});

    for (const [i, name] of Object.keys(PAPERS).entries()) {
      const plotStyle = PLOT_STYLE_TABLES[i % PLOT_STYLE_TABLES.length];
      d.layout(`Layout ${i}`, { paper: name, plotStyle }, (s) => {
        views.push([s.width, s.height, s.units]);
      });
    }

    return { model: d.build(), failures, views, observed };
  }

  const reference = sample(createDrawing);
  const actual = sample(engine.createDrawing);
  assert.deepEqual(actual, reference);
  assert.equal(JSON.stringify(actual), JSON.stringify(reference));
  assert.deepEqual(media, new Set(Object.keys(PAPERS)));
  assert.deepEqual(completed.slice(0, 5), ["No plot", "Straße", "Straße", "STRAßE", "Sheet B"]);
  assert.deepEqual(links, reference.model.layouts[0].links.slice(0, 2));
}
