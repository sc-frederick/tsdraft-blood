import { CONTAINER_LIMITS } from "../src/read/dwg/container.ts";

// Mirror read-container-export.blood. The original file owns stored slices.
// Give each decoded section and map its own backing store because downstream
// readers can construct a DataView over the whole of data.buffer.
const symbol = "tsdraft_read_container";
const limit = 128 * 1024 * 1024;
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const names = new TextDecoder("utf-8", { fatal: true });

function headerFields(data) {
  const view = viewOf(data);
  const word = (at) => view.getUint32(at, true);
  const wide = (at) => Number(view.getBigUint64(at, true));

  return {
    x0c: word(0x0c),
    x10: word(0x10),
    x14: word(0x14),
    rootGap: word(0x18),
    leftGap: word(0x1c),
    rightGap: word(0x20),
    x24: word(0x24),
    lastPageId: word(0x28),
    lastPageEnd: wide(0x2c),
    secondHeaderAddress: wide(0x34),
    gapAmount: word(0x3c),
    pageAmount: word(0x40),
    x44: word(0x44),
    x48: word(0x48),
    x4c: word(0x4c),
    pageMapId: word(0x50),
    pageMapAddress: wide(0x54),
    sectionMapId: word(0x5c),
    pageArraySize: word(0x60),
    gapArraySize: word(0x64),
    crc: word(0x68),
  };
}

function unpack(file, bytes) {
  const view = viewOf(bytes);
  let at = 0;

  function word() {
    const value = view.getUint32(at, true);
    at += 4;

    return value;
  }

  function take(n) {
    at += n;

    return bytes.slice(at - n, at);
  }

  function systemPage() {
    const type = word();
    const address = word();
    const decompressedSize = word();
    const compressedSize = word();
    const compressionType = word();
    const checksum = word();
    const checksumOk = word() === 1;
    const consumed = word();

    return {
      type,
      address,
      decompressedSize,
      compressedSize,
      compressionType,
      checksum,
      checksumOk,
      data: take(decompressedSize),
      stored: file.subarray(address + 20, address + 20 + compressedSize),
      consumed,
    };
  }

  function stats() {
    const literalBytes = word();
    const matches = word();
    const maxOffset = word();
    const maxLength = word();
    const overlapping = word();
    const opcodeClasses = new Map();

    for (let i = 0; i < 5; i++) {
      const key = word();
      const count = word();

      if (count) opcodeClasses.set(key, count);
    }

    return { literalBytes, matches, opcodeClasses, maxOffset, maxLength, overlapping };
  }

  function page(compressed) {
    const number = word();
    const dataSize = word();
    const startOffset = word();
    const address = word();

    return {
      number,
      dataSize,
      startOffset,
      address,
      pageSize: word(),
      headerChecksum: word(),
      dataChecksum: word(),
      headerChecksumOk: word() === 1,
      dataChecksumOk: word() === 1,
      stored: file.subarray(address + 32, address + 32 + word()),
      consumed: word(),
      stats: compressed === 2 ? stats() : undefined,
    };
  }

  function section() {
    const length = word();
    const id = word();
    const size = word();
    const pageCount = word();
    const maxPageSize = word();
    const unknown = word();
    const compressed = word();
    const encrypted = word();
    const name = names.decode(take(length));
    const pages = [];

    for (let i = 0; i < pageCount; i++) pages.push(page(compressed));

    return {
      name,
      id,
      size,
      pageCount,
      maxPageSize,
      unknown,
      compressed,
      encrypted,
      pages,
      data: take(size),
      problem: undefined,
    };
  }

  const headerData = take(108);
  const headerCrcOk = word() === 1;
  const count = word();
  const pages = [];

  for (let i = 0; i < count; i++) {
    const number = word() | 0;
    const size = word();
    const address = Number(view.getBigUint64(at, true));
    at += 8;
    pages.push({ number, size, address });
  }

  const pageMapPage = systemPage();
  const sectionMapPage = systemPage();
  const map = viewOf(sectionMapPage.data);
  const sectionMapHeader = [0, 4, 8, 12, 16].map((offset) => map.getUint32(offset, true));
  const sections = [];

  for (let i = 0; i < sectionMapHeader[0]; i++) sections.push(section());

  if (at !== bytes.length) return undefined;

  return {
    version: "AC1032",
    plainHeader: Uint8Array.from(file.subarray(0, 128)),
    headerData,
    headerCrcOk,
    fields: headerFields(headerData),
    pageMapPage,
    sectionMapPage,
    pages,
    sections,
    sectionMapHeader,
  };
}

// Custom budgets must apply before the first allocation. Leave those and
// incomplete reads to readContainer so its section problems and errors survive.
export function containerReader(call) {
  return (file, limits = CONTAINER_LIMITS) => {
    if (
      file.length < 256 ||
      file.length > limit ||
      String.fromCharCode(...file.subarray(0, 6)) !== "AC1032" ||
      limits.ratio !== 64 ||
      limits.bytes !== 1536 * 1024 * 1024 ||
      limits.pageSize !== 64 * 1024 * 1024
    ) {
      return undefined;
    }

    const capacity = Math.min(limit, 4096 + 3 * file.length);
    let bytes = call(symbol, file, capacity, true);

    if (bytes?.length === 4) {
      const size = viewOf(bytes).getUint32(0, true);

      if (size <= capacity || size > limit) return undefined;
      bytes = call(symbol, file, size, true);

      if (bytes?.length !== size) return undefined;
    }

    return bytes ? unpack(file, bytes) : undefined;
  };
}
