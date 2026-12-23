import { FIXED_DATE } from "../src/write/dwg/database.ts";
import { classesPayload, headerPayload } from "../src/write/dwg/sections.ts";

// One batch for all seven metadata sections. Keep the much larger object
// section separate, as its bytes go straight into the container.
export function metadata(db, call) {
  const classes = classesPayload(db.classes);
  const header = headerPayload(db.header);
  const size = 32 + classes.length + header.length + db.map.length * 12;
  const capacity = 336 + classes.length + header.length + db.map.length * 19;

  if (capacity > 2_000_000_000) throw new RangeError("DWG metadata exceeds byte limit");
  const data = new Uint8Array(size);
  const view = new DataView(data.buffer);
  view.setUint32(0, db.measurement, true);
  view.setUint32(4, db.objectCount, true);
  view.setUint32(8, FIXED_DATE.day, true);
  view.setUint32(12, FIXED_DATE.ms, true);
  view.setUint32(16, db.handSeed, true);
  view.setUint32(20, classes.length, true);
  view.setUint32(24, header.length, true);
  view.setUint32(28, db.map.length, true);
  data.set(classes, 32);
  data.set(header, 32 + classes.length);
  const at = 32 + classes.length + header.length;

  writeEntries(view, at, db.map);

  const bytes = call("tsdraft_sections", data, capacity);
  const head = 290 + classes.length;
  const handles = head + 42 + header.length;

  return {
    history: bytes.subarray(0, 16),
    template: bytes.subarray(16, 22),
    freeSpace: bytes.subarray(22, 111),
    auxiliary: bytes.subarray(111, 240),
    classes: bytes.subarray(240, head),
    header: bytes.subarray(head, handles),
    handles: bytes.subarray(handles),
  };
}

function writeEntries(view, at, entries) {
  for (const { handle, offset } of entries) {
    view.setBigUint64(at, BigInt(handle), true);
    view.setUint32(at + 8, offset, true);
    at += 12;
  }
}

export function editHandles(entries, call) {
  const input = new Uint8Array(entries.length * 12);
  writeEntries(new DataView(input.buffer), 0, entries);

  return call("tsdraft_handles", input, 4 + entries.length * 19, true);
}
