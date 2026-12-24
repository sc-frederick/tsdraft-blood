// Developer-side build only. Installation never compiles or downloads code.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { addonEngine } from "./addon.mjs";
import { symbols } from "./engine.mjs";

const here = import.meta.dirname;
const dist = join(here, "dist");

function headers() {
  const prefix = dirname(dirname(process.execPath));

  const paths = [
    join(prefix, "include/node"),
    join(prefix, "node_modules", "node-" + process.platform + "-" + process.arch, "include/node"),
    "/usr/local/include/node",
    "/usr/include/node",
  ];

  const found =
    process.env.NODE_INCLUDE_DIR ?? paths.find((dir) => existsSync(join(dir, "node_api.h")));

  if (!found || !existsSync(join(found, "node_api.h"))) {
    throw new Error("Set NODE_INCLUDE_DIR to the folder containing node_api.h");
  }

  return found;
}

export const addonName = `tsdraft-${process.platform}-${process.arch}.node`;

export function buildAddon() {
  if (process.platform !== "linux" || !["x64", "arm64"].includes(process.arch)) {
    throw new Error("Build the native addon on 64-bit Linux or use the portable Wasm package");
  }

  const include = headers();
  mkdirSync(dist, { recursive: true });
  const options = { cwd: here, stdio: "inherit" };
  execFileSync(
    "blood",
    [
      "build",
      "tsdraft.exports.compress_page",
      "--release",
      "--opt",
      "3",
      "--emit",
      "staticlib",
      "--emit-header",
      "dist/tsdraft-addon.h",
      "-o",
      "dist/tsdraft.a",
    ],
    options,
  );

  return linkAddon(include);
}

function linkAddon(include) {
  // The generated header fixes the calling convention. A missing operation
  // or incompatible type in the adapter's allowlist fails the build.
  const entries = symbols.map((symbol) => {
    if (!/^tsdraft_[a-z0-9_]+$/.test(symbol)) throw new Error("Invalid export " + symbol);

    return "ENTRY(" + symbol + ")\n";
  });

  writeFileSync(join(dist, "addon-entries.inc"), entries.join(""));
  const path = join(dist, addonName);
  const temp = path + "." + process.pid + ".node";

  try {
    execFileSync(
      process.env.CC ?? "cc",
      [
        "-std=c11",
        "-Wall",
        "-Wextra",
        "-Werror",
        "-O2",
        "-fPIC",
        "-fvisibility=hidden",
        "-I",
        include,
        "-I",
        dist,
        "-shared",
        "addon.c",
        "dist/tsdraft.a",
        "-Wl,--exclude-libs,ALL,-z,noexecstack",
        "-lm",
        "-pthread",
        "-ldl",
        "-o",
        temp,
      ],
      { cwd: here, stdio: "inherit" },
    );
    addonEngine(temp);
    renameSync(temp, path);

    return path;
  } finally {
    rmSync(temp, { force: true });
  }
}

if (import.meta.main) console.log(buildAddon());
