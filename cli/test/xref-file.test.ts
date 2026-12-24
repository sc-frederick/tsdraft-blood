// Where the command finds the file an xref's path names.
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDrawing, readDXF, toDXF } from "tsdraft";
import { isFileItself, xrefFile } from "../src/xref-file.ts";
import { walkXrefs } from "../src/xref-reads.ts";

test("a relative path is found from the host's folder, and any other path by its file name there", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft-xref-file-")));

  try {
    mkdirSync(join(dir, "sheets"));
    mkdirSync(join(dir, "model"));
    writeFileSync(join(dir, "model/plan.dwg"), "");
    writeFileSync(join(dir, "sheets/new.dwg"), "");
    const host = join(dir, "sheets/A-101.dwg");

    assert.equal(xrefFile(host, "..\\model\\plan.dwg"), join(dir, "model/plan.dwg"));

    for (const path of [
      "C:new.dwg",
      "C:\\Jobs\\new.dwg",
      "c:/Jobs/new.dwg",
      "/mnt/jobs/new.dwg",
      "\\\\server\\jobs\\new.dwg",
      "gone/new.dwg",
    ])
      assert.equal(xrefFile(host, path), join(dir, "sheets/new.dwg"), path);

    assert.equal(xrefFile(host, "C:plan.dwg"), undefined);

    // CAD programs add `.dwg` to a path without it, one with another ending too.
    writeFileSync(join(dir, "model/plan.v2.dwg"), "");
    assert.equal(xrefFile(host, "../model/plan"), join(dir, "model/plan.dwg"));
    assert.equal(xrefFile(host, "../model/plan.v2"), join(dir, "model/plan.v2.dwg"));
    assert.equal(xrefFile(host, "C:\\Jobs\\new"), join(dir, "sheets/new.dwg"));

    // A path that names no file does not find a drawing named as the folder is.
    writeFileSync(join(dir, "sheets.dwg"), "");
    writeFileSync(`${dir}.dwg`, "");

    for (const path of ["", ".", "./", "..", "../", "gone/", "gone\\..", "C:", "C:\\"])
      assert.equal(xrefFile(host, path), undefined, path);
  } finally {
    rmSync(`${dir}.dwg`, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a hard link to the host is the host", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft-xref-file-")));

  try {
    const host = join(dir, "plan.dxf");
    writeFileSync(host, "");
    const linked = join(dir, "linked.dxf");
    linkSync(host, linked);

    assert.equal(isFileItself(linked, host), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a bare name is looked for once, and a link to the host is the host", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft-xref-file-")));

  try {
    const host = join(dir, "plan.dxf");
    writeFileSync(host, "");
    const passed: string[] = [];
    assert.equal(
      xrefFile(host, "bg.dxf", (at) => passed.push(at)),
      undefined,
    );
    assert.deepEqual(passed, [join(dir, "bg.dxf")]);

    // An xref of a file to itself draws nothing, whatever path finds it.
    symlinkSync(host, join(dir, "self.dxf"));
    const d = createDrawing({ units: "ft" });
    d.xref("SELF", "self.dwg");
    d.xref("HOST", "./plan.dwg");
    // The builder names only a DWG; the paths name the DXFs.
    const read = await readDXF(toDXF(d.build()).replaceAll(".dwg", ".dxf"));
    assert.deepEqual(
      read.xrefs.map((x) => x.path),
      ["self.dxf", "./plan.dxf"],
    );

    const asked: string[] = [];

    await walkXrefs(
      host,
      read,
      (n) => n,
      async ({ found }) => {
        asked.push(found);

        return undefined;
      },
      () => {},
    );

    assert.deepEqual(asked, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
