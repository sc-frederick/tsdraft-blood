// Raw plans are stable JSON snapshots. The object APIs also take a caller's
// DrawingRead (which may be filtered) and keep their separate contract.
import { requestBytes } from "./response.mjs";
import { isString } from "../src/guards.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const maxPlan = 16 * 1024 * 1024;
const maxFile = 64 * 1024 * 1024;

function planBytes(text) {
  if (!isString(text)) throw new TypeError("Expected edit JSON");

  if (text.length > maxPlan || !text.isWellFormed()) return;
  const bytes = encoder.encode(text);

  if (bytes.length <= maxPlan) return bytes;
}

// One request format for live plans and the JSON entry points. Blood
// checks the file digest before applying a plan and declines incomplete edits.
export function rewriteBytes(call, file, plan, dwg) {
  if (!plan || plan.length > maxPlan || file.length > maxFile) return;
  const data = new Uint8Array(4 + plan.length + file.length);
  new DataView(data.buffer).setUint32(0, plan.length, true);
  data.set(plan, 4);
  data.set(file, 4 + plan.length);

  return requestBytes(
    call,
    dwg ? "tsdraft_rewrite_dwg" : "tsdraft_rewrite_dxf",
    data,
    file.length + Math.min(plan.length * 2, 1048576) + 65536,
  );
}

// Keep looking up the installed editor at call time, including any host
// overrides. Its private fallback copy must not start a second rewrite.
const fallback = new WeakSet();

export function rewriteFallback(file) {
  return fallback.has(file);
}

export function rewriteAPI(call, engine) {
  async function apply(file, text, dwg) {
    if (!(file instanceof Uint8Array)) throw new TypeError("Expected drawing file bytes");
    const result = rewriteBytes(call, file, planBytes(text), dwg);

    if (result) return result;

    const edit = JSON.parse(text);
    const problems = engine.checkEdit(edit);

    if (problems.length)
      throw new engine.EditError("The edit is malformed: " + problems.join("; "));
    const editor = dwg ? engine.dwgEditor : engine.dxfEditor;
    const copy = new Uint8Array(file);
    fallback.add(copy);

    try {
      const read = await editor.read(copy, edit.only);

      return editor.edit(copy, edit, read);
    } finally {
      fallback.delete(copy);
    }
  }

  return {
    checkEditJSON(text) {
      const plan = planBytes(text);
      const data = plan && requestBytes(call, "tsdraft_check_edit", plan, 8192);

      return data ? JSON.parse(decoder.decode(data)) : engine.checkEdit(JSON.parse(text));
    },
    editDXFJSON(file, text) {
      return apply(file, text, false);
    },
    editDWGJSON(file, text) {
      return apply(file, text, true);
    },
  };
}
