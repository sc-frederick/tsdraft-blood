// Raw plans are stable JSON snapshots. The object APIs also take a caller's
// DrawingRead (which may be filtered) and keep their separate contract.
import { isString } from "../src/guards.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const maxPlan = 16 * 1024 * 1024;
const maxFile = 64 * 1024 * 1024;
const maxResult = 256 * 1024 * 1024;

function planBytes(text) {
  if (!isString(text)) throw new TypeError("Expected edit JSON");

  if (text.length > maxPlan || !text.isWellFormed()) return;
  const bytes = encoder.encode(text);

  if (bytes.length <= maxPlan) return bytes;
}

export function rewriteAPI(call, engine) {
  function request(name, data, initial) {
    const bytes = call(name, data, initial, true);

    if (bytes?.length !== 4) return bytes;
    const size = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);

    if (size <= initial || size > maxResult) return;
    const result = call(name, data, size, true);

    if (result?.length === size) return result;
  }

  async function apply(file, text, dwg) {
    if (!(file instanceof Uint8Array)) throw new TypeError("Expected drawing file bytes");
    const plan = planBytes(text);

    if (plan && file.length <= maxFile) {
      const data = new Uint8Array(4 + plan.length + file.length);
      new DataView(data.buffer).setUint32(0, plan.length, true);
      data.set(plan, 4);
      data.set(file, 4 + plan.length);

      const result = request(
        dwg ? "tsdraft_rewrite_dwg" : "tsdraft_rewrite_dxf",
        data,
        file.length + Math.min(plan.length * 2, 1048576) + 65536,
      );

      if (result) return result;
    }

    const edit = JSON.parse(text);
    const problems = engine.checkEdit(edit);

    if (problems.length)
      throw new engine.EditError("The edit is malformed: " + problems.join("; "));
    const editor = dwg ? engine.dwgEditor : engine.dxfEditor;
    const copy = new Uint8Array(file);
    const read = await editor.read(copy, edit.only);

    return editor.edit(copy, edit, read);
  }

  return {
    checkEditJSON(text) {
      const plan = planBytes(text);
      const data = plan && request("tsdraft_check_edit", plan, 8192);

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
