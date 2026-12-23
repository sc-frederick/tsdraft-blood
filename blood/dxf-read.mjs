import { isBoolean, isPlainRecord, isString } from "../src/guards.ts";
import { isProxy } from "./dwg-snapshot.mjs";
import { finishDXF, readObject } from "./read-objects.mjs";
import { READ_LIMITS, readDXFWithin } from "../src/read/dxf.ts";
import { badCode, missingValue, tooLong } from "../src/read/groups.ts";

const kinds = ["value", "section", "end", "mleader", "record", "binary", "xdata"];

// A read has separate scanners for header discovery and decoded text. Keep
// only the unfinished pair. A piece without LF extends one line without
// repeatedly sending an ever longer prefix across the boundary.
function scanner(call, group, header, limit) {
  const decoder = new TextDecoder("utf-16le", { ignoreBOM: true });
  let carry = "";
  let tail = 0;
  let lines = 0;
  let ended = false;

  function batch(piece) {
    if (!piece.includes("\n")) {
      const line = lines + (carry.length === tail ? 1 : 2);
      tail += piece.length;

      if (tail > limit) tooLong(line);
      carry += piece;

      return;
    }

    const text = carry + piece;
    const input = new Uint8Array(8 + 2 * text.length);
    const data = new DataView(input.buffer);
    data.setUint32(0, Number(header), true);
    data.setUint32(4, limit, true);

    for (let i = 0; i < text.length; i++) data.setUint16(8 + 2 * i, text.charCodeAt(i), true);

    // Carry has at most one LF. Each complete pair needs two, even
    // an invalid pair skipped while looking for the code page.
    const capacity = 12 * (1 + Math.ceil(piece.length / 2));
    const bytes = call("tsdraft_dxf_read", input, capacity);
    const out = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    for (let i = 12; i < bytes.length; i += 12) {
      lines += 2;
      const tag = out.getUint32(i, true);

      if (tag === 0) continue;
      const start = out.getUint32(i + 4, true);
      const end = out.getUint32(i + 8, true);

      // V8 copies substrings shorter than 13 units. Give longer values
      // their own storage too, so one kept name cannot pin the whole batch.
      const value =
        end - start < 13
          ? text.slice(start, end)
          : decoder.decode(input.subarray(8 + 2 * start, 8 + 2 * end));

      group((tag & 0xffffff) - 1000000, value, kinds[tag >>> 24]);
    }

    // A record budget can fail before the bad pair in this same batch.
    const status = out.getUint32(8, true);

    if (status === 2) badCode(lines + 1);

    if (status === 3 || status === 4) tooLong(lines + status - 2);
    ended = status === 1;
    carry = ended ? "" : text.slice(out.getUint32(0, true));
    tail = out.getUint32(4, true);
  }

  return {
    push(text) {
      // Only the header prefix needs converting to UTF-16LE. A value
      // containing ENDSEC is just a hint. Blood decides where to stop.
      if (!ended && header && text.length > 2048) {
        const marker = text.indexOf("ENDSEC");
        const split = marker < 0 ? 0 : text.indexOf("\n", marker) + 1;

        if (split && split < text.length) {
          batch(text.slice(0, split));
          text = text.slice(split);
        }
      }

      if (!ended) batch(text);

      return ended;
    },
    end() {
      if (tail) batch("\n");

      if (!header && carry.trim() !== "") missingValue(carry);
    },
  };
}

export function readDXF(input, options = {}, call) {
  return readDXFWithin(input, options, READ_LIMITS, (group, header, limit) =>
    scanner(call, group, header, limit),
  );
}

// Defer only the record sink. GroupReader still owns the iterator, header,
// decoder and digest. Check every piece before requesting the next one.
// Every list that can throw mid-stream grows by at most one per record.
// Even the shortest record needs "0\n\n", so this prefix cannot exhaust one.
const prefixLimit = Math.min(256 * 1024, 2 * READ_LIMITS.census);
const flags = new Set(["geometry", "fieldText", "olePictures", "oleObjects"]);

// This is only a sufficient condition for a safe prefix. Any unfamiliar
// code or padding goes to the ordinary Blood scanner before the next pull.
// The common case passes each group to the file importer just once.
const pairs = /^(?:[ \t]*-?\d{1,6}[ \t]*\r?\n(?![^\S\n]*EOF[^\S\n]*\n)[^\n]*\n)+/;
const eof = /^[ \t]*-?0{1,6}[ \t]*\r?\n[^\S\n]*EOF[^\S\n]*\n/;

function boundedBody(call, group, limit, options, save) {
  let prefix = "";
  let carry = "";
  let live;

  function resume() {
    live = scanner(call, group, false, limit);
    carry = "";
    let ended = false;

    // Keep the ordinary scanner's batch bound even on a late refusal.
    for (let at = 0; !ended && at < prefix.length; at += 32768)
      ended = live.push(prefix.slice(at, at + 32768));
    prefix = "";

    return ended;
  }

  function check(piece) {
    carry += piece;

    if (!piece.includes("\n")) return false;
    const complete = pairs.exec(carry);

    if (complete) carry = carry.slice(complete[0].length);

    if (eof.test(carry)) {
      carry = "";

      return true;
    }

    const first = carry.indexOf("\n");

    return first >= 0 && carry.includes("\n", first + 1) && resume();
  }

  return {
    push(piece) {
      if (!live && prefix.length + piece.length > prefixLimit) resume();

      if (live) return live.push(piece);
      prefix += piece;

      return check(piece);
    },
    end() {
      if (!live && carry.length && !carry.endsWith("\n")) check("\n");

      if (live) return live.end();

      // The decoder already removed a possible BOM. Do not let a second
      // leading BOM be removed again by a whole-file import.
      const read = !carry && !prefix.startsWith("\ufeff") && readObject(call, prefix, options);

      if (read) save(read);
      else {
        resume();
        live.end();
      }
    },
  };
}

// A custom iterator getter can change options between checking "only"
// and creating the reader. Keep such inputs on the original scanner.
function ordinaryIterator(input) {
  if (!isProxy || isString(input) || ArrayBuffer.isView(input)) return false;

  for (let at = input; at != null; at = Object.getPrototypeOf(at)) {
    if (isProxy(at)) return false;
    const field = Object.getOwnPropertyDescriptor(at, Symbol.asyncIterator);

    if (field) return "value" in field;
  }

  return false;
}

export function deferredDXF(call, input, options = {}) {
  if (
    !ordinaryIterator(input) ||
    isProxy(options) ||
    !isPlainRecord(options) ||
    "only" in options ||
    "blocks" in options ||
    !Object.keys(options).every((key) => flags.has(key) && isBoolean(options[key])) ||
    [...flags].some((key) => key in options && !Object.hasOwn(options, key))
  )
    return;

  // The constructor takes its settings before the iterator starts. Changes
  // while yielding chunks must not affect the import at the end.
  const settings = { ...options };
  let whole;

  const pending = readDXFWithin(input, options, READ_LIMITS, (group, header, limit) =>
    header
      ? scanner(call, group, true, limit)
      : boundedBody(call, group, limit, settings, (read) => {
          whole = read;
        }),
  );

  return {
    pending,
    finish(stream) {
      if (!whole) return stream;

      // The decoded prefix can omit a BOM or bytes after EOF. The stream
      // also determined its encoding from the original header bytes.
      return finishDXF(whole, stream);
    },
  };
}
