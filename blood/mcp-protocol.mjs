// The client supplies one UTF-8 line. The host supplies metadata separately,
// and loads help text only when the router actually requests it.
import { isString } from "../src/guards.ts";
import { plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;

function metadata(host, { field, uri }) {
  try {
    switch (field) {
      case "instructions":
        return { instructions: host.instructions };
      case "files":
        return { files: host.files().map(({ uri, size }) => ({ uri, size })) };
      case "resource":
        return { resource: host.files().find((file) => file.uri === uri) ?? null };
      case "tools":
        return { tools: host.tools() };
      case "skills":
        return { skills: host.skills() };
      case "skill":
        return { skill: isString(uri) ? (host.skill(uri) ?? null) : null };
      default:
        throw new Error("Unknown MCP metadata field");
    }
  } catch (error) {
    return { failure: error instanceof Error ? error.message : String(error) };
  }
}

function validJson(line) {
  try {
    JSON.parse(line);

    return true;
  } catch {
    return false;
  }
}

export function protocolAPI(call) {
  function dispatch(request, context) {
    const host = encode.encode(JSON.stringify(context));
    const size = request.length + host.length + 4;

    if (size > limit) return;
    const frame = new Uint8Array(size);
    new DataView(frame.buffer).setUint32(0, request.length, true);
    frame.set(request, 4);
    frame.set(host, 4 + request.length);
    const bytes = requestBytes(call, "tsdraft_protocol", frame, 4096, limit);

    if (bytes) return JSON.parse(decode.decode(bytes));
  }

  function routeMcp(line, host, reference) {
    if (line.length > limit || !line.isWellFormed()) return reference(line, host);
    const context = { empty: {}, serverInfo: host.serverInfo, feedback: host.feedback };
    const request = encode.encode(line);
    let answer = dispatch(request, context);

    if (answer?.kind === "need") {
      answer = dispatch(request, { ...context, ...metadata(host, answer) });
    }

    if (!answer || answer.kind === "need") return reference(line, host);

    if (answer.kind === "call" && answer.tool.name === "feedback") {
      answer.tool.args = new Map(Object.entries(answer.tool.args));
    }

    if (answer.kind === "send") {
      // Blood rejects unpaired surrogate escapes and overly deep documents.
      // Only on a parse error can JSON.parse accept a line Blood declined.
      if (answer.reply.error?.code === -32700 && validJson(line)) return reference(line, host);

      if (Object.hasOwn(answer, "shown")) {
        answer.reply.error.message += JSON.stringify(answer.shown);
        delete answer.shown;
      }
    }

    return answer;
  }

  function renderInput(options, InputError, reference) {
    const request = plainBytes(Object.fromEntries(options));
    const answer = request && dispatch(request, { empty: {}, renderOnly: true });

    if (answer?.error) throw new InputError(answer.error);

    return answer?.input ?? reference(options);
  }

  return { routeMcp, renderInput };
}
