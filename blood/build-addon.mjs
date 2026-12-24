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

export const platform = `${process.platform}-${process.arch}`;

// The platforms with a package of their own, and how npm tells which one fits a machine.
export const platforms = {
  "linux-x64": { os: ["linux"], cpu: ["x64"], libc: ["glibc"] },
  "linux-arm64": { os: ["linux"], cpu: ["arm64"], libc: ["glibc"] },
  "darwin-arm64": { os: ["darwin"], cpu: ["arm64"] },
};

export const addonName = `tsdraft-${platform}.node`;

// With --portable, Linux addons are linked against the C library of AlmaLinux 8, glibc 2.28. That is
// the oldest Node's own builds run on, while an addon linked on Ubuntu 24.04 needs glibc 2.38.
export const images = {
  "linux-x64":
    "quay.io/pypa/manylinux_2_28_x86_64@sha256:70ef1f19865cfe172f19bc340a8937d119f29a00822803ae3f1880a6e5ae4de7",
  "linux-arm64":
    "quay.io/pypa/manylinux_2_28_aarch64@sha256:1f465d74b21124b939ef162897c89b92d97d287e3e82480618edd5a9ae5126a6",
};

// Any CPU of the architecture. Blood's own default is AVX2 on x64 and Armv8.2 on Linux arm64, where
// an older one would stop Node with an illegal instruction. macOS 11 is the first for Apple silicon.
const target = { BLOOD_CPU: "generic", MACOSX_DEPLOYMENT_TARGET: "11.0" };

function compiler(include, portable) {
  const image = portable && images[platform];

  if (!image) return [process.env.CC ?? "cc"];
  const mounts = [include, here].flatMap((dir) => ["-v", `${dir}:${dir}`]);
  const user = `${process.getuid()}:${process.getgid()}`;

  return ["docker", "run", "--rm", "--user", user, ...mounts, "-w", here, image, "gcc"];
}

// Blood frees a thread's memory when the thread ends, which is after Node closes an addon that only
// a worker used. With nodelete the code is still there.
const linking =
  process.platform === "darwin"
    ? [
        "-bundle",
        "-Wl,-undefined,dynamic_lookup,-dead_strip,-x",
        "-Wl,-exported_symbol,_napi_register_module_v1",
        "-Wl,-exported_symbol,_node_api_module_get_api_version_v1",
      ]
    : [
        "-shared",
        "-Wl,--exclude-libs,ALL,-z,noexecstack,-z,now,-z,nodelete,-s",
        "-lm",
        "-pthread",
        "-ldl",
      ];

export function buildAddon({ portable = false } = {}) {
  if (!platforms[platform]) {
    throw new Error("No addon for " + platform + ". Use the Wasm package");
  }

  const include = headers();
  mkdirSync(dist, { recursive: true });
  const env = portable ? { ...process.env, ...target } : process.env;
  const options = { cwd: here, stdio: "inherit", env };
  const output = ["--emit", "staticlib", "--emit-header", "dist/tsdraft-addon.h"];

  execFileSync(
    "blood",
    [
      "build",
      "tsdraft.compress_page",
      "--release",
      "--opt",
      "3",
      ...output,
      "-o",
      "dist/tsdraft.a",
    ],
    options,
  );

  return linkAddon(include, portable, options);
}

function linkAddon(include, portable, options) {
  // The generated header fixes the calling convention. A missing operation
  // or incompatible type in the adapter's allowlist fails the build.
  const entries = symbols.map((symbol) => {
    if (!/^tsdraft_[a-z0-9_]+$/.test(symbol)) throw new Error("Invalid export " + symbol);

    return "ENTRY(" + symbol + ")\n";
  });

  writeFileSync(join(dist, "addon-entries.inc"), entries.join(""));
  const path = join(dist, addonName);
  const temp = path + "." + process.pid + ".node";
  const [command, ...before] = compiler(include, portable);
  const warnings = ["-Wall", "-Wextra", "-Werror"];
  const code = ["-std=c11", ...warnings, "-O2", "-fPIC", "-fvisibility=hidden"];
  const sources = ["-I", include, "-I", dist, "addon.c", "dist/tsdraft.a"];

  try {
    execFileSync(command, [...before, ...code, ...sources, ...linking, "-o", temp], options);
    addonEngine(temp);
    renameSync(temp, path);

    return path;
  } finally {
    rmSync(temp, { force: true });
  }
}

if (import.meta.main) console.log(buildAddon({ portable: process.argv.includes("--portable") }));
