// The deployed host must work without a source tree and inside node_modules,
// where Node does not strip TypeScript. Reuse the CLI's runtime type guards.
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";

export function writeModuleHost(folder) {
  const guards = "../cli/src/guards.ts";
  const source = readFileSync(new URL("./module-host.mjs", import.meta.url), "utf8");
  const types = readFileSync(new URL(guards, import.meta.url), "utf8");
  const deployed = source.replace(guards, "./module-guards.mjs");

  if (deployed === source) throw new Error("The module host must import the CLI type guards");
  writeFileSync(join(folder, "module-guards.mjs"), stripTypeScriptTypes(types));
  writeFileSync(join(folder, "module-host.mjs"), deployed);
  copyFileSync(new URL("./reader-host.mjs", import.meta.url), join(folder, "reader-host.mjs"));
  const runtime = readFileSync(new URL("../cli/src/program.ts", import.meta.url), "utf8");
  const program = stripTypeScriptTypes(runtime).replace('"./guards.ts"', '"./module-guards.mjs"');
  writeFileSync(join(folder, "execute-program.mjs"), program);
  copyFileSync(new URL("./execute-host.mjs", import.meta.url), join(folder, "execute-host.mjs"));
}

if (import.meta.main) writeModuleHost(join(import.meta.dirname, "dist"));
