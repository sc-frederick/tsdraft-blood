// Stands in for the writer's object-frame.ts while legacy-dwg-fixtures.mjs
// builds a database. It keeps each record instead of encoding it as R2018,
// one byte apiece, so a record's offset in the object map gives its place.
let records = [];

export function encodeObject(type, fields, rec) {
  records.push({ type, fields, rec: { ...rec } });

  return new Uint8Array(1);
}

export function takeRecords() {
  const taken = records;
  records = [];

  return taken;
}
