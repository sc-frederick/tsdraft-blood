// Reads the container of an AC1032 DWG: file header, page map, section map and section pages
// (ODA spec chapter 4). Every address, size and count the file states is held to the file and to
// a budget of decompressed bytes before it is used, and each section byte is written once.
import { ReadError } from "../groups.ts";
import { crc32, pageChecksum } from "./checksum.ts";
import {
  DATA_HEADER_MASK,
  DATA_PAGE_TYPE,
  FIRST_PAGE_ADDRESS,
  magicSequence,
} from "./page-format.ts";
import { messageOf } from "../../guards.ts";
import { decompressInto, type Lz77Stats } from "./lz77.ts";

export interface PageRef {
  /** Page number, the key into the page map. */
  number: number;
  /** Physical size of the page in the file. */
  size: number;
  /** File address of the page. */
  address: number;
}

export interface SectionPage {
  number: number;
  /** Bytes stored after the 32-byte page header. */
  dataSize: number;
  startOffset: number;
  address: number;
  /** Physical size from the page header. */
  pageSize: number;
  headerChecksum: number;
  dataChecksum: number;
  headerChecksumOk: boolean;
  dataChecksumOk: boolean;
  /** Stored bytes, compressed if the section is. */
  stored: Uint8Array;
  /** Bytes of the stored data the compressed stream used, up to and including its terminator. */
  consumed: number;
  stats: Lz77Stats | undefined;
}

export interface Section {
  name: string;
  id: number;
  size: number;
  pageCount: number;
  maxPageSize: number;
  unknown: number;
  compressed: number;
  encrypted: number;
  pages: SectionPage[];
  data: Uint8Array;
  /** Why the section's data could not be read whole, when it could not. */
  problem: string | undefined;
}

export interface SystemPage {
  type: number;
  address: number;
  decompressedSize: number;
  compressedSize: number;
  compressionType: number;
  checksum: number;
  checksumOk: boolean;
  data: Uint8Array;
  stored: Uint8Array;
  consumed: number;
}

export interface Container {
  version: string;
  /** The first 0x80 plain bytes. */
  plainHeader: Uint8Array;
  /** The 0x6C decrypted bytes of the header data. */
  headerData: Uint8Array;
  headerCrcOk: boolean;
  fields: Record<string, number>;
  pageMapPage: SystemPage;
  sectionMapPage: SystemPage;
  pages: PageRef[];
  sections: Section[];
  /** Raw description fields of the section map's own header. */
  sectionMapHeader: number[];
}

/** What decompression may write in all, and the largest page a section may state. */
export interface ContainerLimits {
  /** The most bytes the maps and the sections hold in all, as a multiple of the file's size. */
  readonly ratio: number;
  /** The most bytes they hold in all. The budget is the smaller of the two. */
  readonly bytes: number;
  /** The largest page size a section may state. */
  readonly pageSize: number;
}

/**
 * Bound the combined size of the sections, which stay in memory as the reader decompresses them.
 * The absolute limit also applies to large files.
 */
export const CONTAINER_LIMITS: ContainerLimits = {
  ratio: 64,
  bytes: 1536 * 1024 * 1024,
  pageSize: 64 * 1024 * 1024,
};

/**
 * Stay below the 2^24 keys at which V8's Map throws. At 0x7400 bytes per data page a 1 GB drawing
 * needs about 36,000 pages.
 */
export const MOST_PAGES = 1 << 22;

/** Bound the number of entries in the section map. A drawing usually has about fifteen. */
export const MOST_SECTIONS = 1024;

/** The bytes decompression may still write, which each map and section is held to first. */
class Budget {
  left: number;
  constructor(file: Uint8Array, limits: ContainerLimits) {
    this.left = Math.min(limits.bytes, Math.floor(file.length * limits.ratio));
  }
  take(n: number, what: string): void {
    if (!(n <= this.left))
      throw new ReadError(
        `${what} states ${n} bytes, past the ${this.left} bytes a read of this file may decompress`,
      );
    this.left -= n;
  }
}

function readSystemPage(file: Uint8Array, address: number, budget: Budget, what: string) {
  if (!(address >= 0 && address + 20 <= file.length))
    throw new ReadError(`the ${what} is not in the file`);
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const type = dv.getUint32(address, true);
  const decompressedSize = dv.getUint32(address + 4, true);
  const compressedSize = dv.getUint32(address + 8, true);
  const compressionType = dv.getUint32(address + 12, true);
  const checksum = dv.getUint32(address + 16, true);

  if (address + 20 + compressedSize > file.length)
    throw new ReadError(`the ${what} runs past the end of the file`);
  budget.take(decompressedSize, `the ${what}`);
  const header = Uint8Array.from(file.subarray(address, address + 20));
  header.fill(0, 16, 20);
  const stored = file.subarray(address + 20, address + 20 + compressedSize);
  const sum = pageChecksum(pageChecksum(0, header), stored);
  const data = new Uint8Array(decompressedSize);
  let consumed = decompressedSize;

  try {
    if (compressionType === 2) {
      const r = decompressInto(stored, data, true);
      const after = stored.subarray(r.consumed, r.consumed + 2);

      if (r.written !== decompressedSize) throw new Error(`it holds ${r.written} bytes`);

      // As on a data page, two zero bytes follow the stream terminator.
      if (!(after.length === 2 && after[0] === 0 && after[1] === 0))
        throw new Error("two zero bytes do not follow its terminator");
      consumed = r.consumed;
    } else {
      if (stored.length < decompressedSize) throw new Error(`it stores ${stored.length} bytes`);
      data.set(stored.subarray(0, decompressedSize));
    }
  } catch (e) {
    throw new ReadError(`the ${what} does not decompress: ${messageOf(e)}`);
  }

  const page: SystemPage = {
    type,
    address,
    decompressedSize,
    compressedSize,
    compressionType,
    checksum,
    checksumOk: sum === checksum,
    data,
    stored,
    consumed,
  };

  return page;
}

/** Optional decoder for full pages with exactly two zero bytes after the terminator.
 * Return undefined to use the built-in decoder. Only the latter collects opcode statistics. */
export type StoredPageDecoder = (encoded: Uint8Array, size: number) => Uint8Array | undefined;

/**
 * Reads the container: the maps, then each section's pages into its data. Throws a `ReadError`
 * for a file whose header or maps cannot be read or whose sections need more than the budget,
 * and marks a section whose pages cannot be read with its `problem`.
 */
export function readContainer(
  file: Uint8Array,
  limits: ContainerLimits = CONTAINER_LIMITS,
  decodePage?: StoredPageDecoder,
): Container {
  if (file.length < FIRST_PAGE_ADDRESS) throw new ReadError("the file is too short for a DWG");
  const budget = new Budget(file, limits);
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const version = String.fromCharCode(...file.subarray(0, 6));
  const magic = magicSequence(0x6c);
  const headerData = new Uint8Array(0x6c);

  for (let i = 0; i < 0x6c; i++) headerData[i] = file[0x80 + i]! ^ magic[i]!;
  const hv = new DataView(headerData.buffer);
  const u32 = (o: number) => hv.getUint32(o, true);
  const u64 = (o: number) => Number(hv.getBigUint64(o, true));

  const fields = {
    x0c: u32(0x0c),
    x10: u32(0x10),
    x14: u32(0x14),
    rootGap: u32(0x18),
    leftGap: u32(0x1c),
    rightGap: u32(0x20),
    x24: u32(0x24),
    lastPageId: u32(0x28),
    lastPageEnd: u64(0x2c),
    secondHeaderAddress: u64(0x34),
    gapAmount: u32(0x3c),
    pageAmount: u32(0x40),
    x44: u32(0x44),
    x48: u32(0x48),
    x4c: u32(0x4c),
    pageMapId: u32(0x50),
    pageMapAddress: u64(0x54),
    sectionMapId: u32(0x5c),
    pageArraySize: u32(0x60),
    gapArraySize: u32(0x64),
    crc: u32(0x68),
  };

  const forCrc = headerData.slice();
  forCrc.fill(0, 0x68, 0x6c);
  const headerCrcOk = crc32(0, forCrc) === fields.crc;

  const pageMapPage = readSystemPage(
    file,
    fields.pageMapAddress + FIRST_PAGE_ADDRESS,
    budget,
    "page map",
  );

  const pages: PageRef[] = [];
  const pm = new DataView(pageMapPage.data.buffer);
  let address = FIRST_PAGE_ADDRESS;

  for (let o = 0; o + 8 <= pageMapPage.data.length;) {
    const number = pm.getInt32(o, true);
    const size = pm.getUint32(o + 4, true);
    o += 8;

    if (number < 0) o += 16;

    if (pages.length >= MOST_PAGES)
      throw new ReadError(`the page map lists more than ${MOST_PAGES} pages`);
    pages.push({ number, size, address });
    address += size;
  }

  const byNumber = new Map(pages.map((p) => [p.number, p]));
  const sectionMapRef = byNumber.get(fields.sectionMapId);

  if (!sectionMapRef) throw new ReadError("the section map's page is not in the page map");
  const sectionMapPage = readSystemPage(file, sectionMapRef.address, budget, "section map");
  const map = sectionMapPage.data;

  if (map.length < 20) throw new ReadError("the section map is too short");
  const sm = new DataView(map.buffer);
  const count = sm.getUint32(0, true);
  const sectionMapHeader = [0, 4, 8, 12, 16].map((o) => sm.getUint32(o, true));

  if (count > (map.length - 20) / 96 || count > MOST_SECTIONS)
    throw new ReadError(`the section map lists ${count} sections`);
  const sections: Section[] = [];
  /** Every page a section names, so that no page is read twice. */
  const named = new Set<number>();
  let o = 20;

  for (let i = 0; i < count; i++) {
    if (o + 96 > map.length) throw new ReadError("the section map ends inside a section");
    const size = Number(sm.getBigUint64(o, true));
    const pageCount = sm.getUint32(o + 8, true);
    const maxPageSize = sm.getUint32(o + 12, true);
    const unknown = sm.getUint32(o + 16, true);
    const compressed = sm.getUint32(o + 20, true);
    const id = sm.getUint32(o + 24, true);
    const encrypted = sm.getUint32(o + 28, true);
    let name = "";

    for (let k = 0; k < 64; k++) {
      const c = map[o + 32 + k]!;

      if (c === 0) break;
      name += String.fromCharCode(c);
    }

    o += 96;

    if (pageCount > (map.length - o) / 16)
      throw new ReadError(`the section map lists more pages of ${name} than it holds`);
    budget.take(size, `the section ${name}`);

    const section: Section = {
      name,
      id,
      size,
      pageCount,
      maxPageSize,
      unknown,
      compressed,
      encrypted,
      pages: [],
      data: new Uint8Array(size),
      problem: undefined,
    };

    const fail = (problem: string): void => {
      section.problem ??= problem;
    };

    if (maxPageSize > limits.pageSize || (maxPageSize === 0 && size > 0))
      fail(`a page size of ${maxPageSize} bytes`);

    if (encrypted !== 0) fail("its pages are encrypted");

    for (let p = 0; p < pageCount; p++) {
      const number = sm.getUint32(o, true);
      const dataSize = sm.getUint32(o + 4, true);
      const startOffset = Number(sm.getBigUint64(o + 8, true));
      o += 16;
      // A page the page map lists is looked for first, so that the set of pages named holds no
      // more than the page map's.
      const ref = byNumber.get(number);

      if (!ref || ref.address + 32 > file.length) {
        fail(`page ${number} is not in the file`);
        continue;
      }

      if (named.has(number)) {
        fail(`page ${number} is named twice`);
        continue;
      }

      named.add(number);
      const mask = (DATA_HEADER_MASK ^ ref.address) >>> 0;
      const hdr = new Uint8Array(32);
      const hd = new DataView(hdr.buffer);

      for (let k = 0; k < 32; k += 4)
        hd.setUint32(k, (dv.getUint32(ref.address + k, true) ^ mask) >>> 0, true);

      if (hd.getUint32(0, true) !== DATA_PAGE_TYPE) {
        fail(`page ${number} is not a data page`);
        continue;
      }

      const hDataSize = hd.getUint32(8, true);
      const pageSize = hd.getUint32(12, true);
      const headerChecksum = hd.getUint32(24, true);
      const dataChecksum = hd.getUint32(28, true);

      // A page holds no more than its place in the page map, so pages each fit a place of their
      // own and none is read twice: the page map lays the places out one after another.
      if (32 + hDataSize > ref.size) {
        fail(`page ${number} holds more than its place in the page map`);
        continue;
      }

      if (ref.address + 32 + hDataSize > file.length) {
        fail(`page ${number} runs past the end of the file`);
        continue;
      }

      if (!(startOffset < size)) fail(`page ${number} starts past the section's end`);
      const stored = file.subarray(ref.address + 32, ref.address + 32 + hDataSize);
      const dsum = pageChecksum(0, stored);
      const h0 = hdr.slice();
      h0.fill(0, 24, 28);
      const hsum = pageChecksum(dsum, h0);
      section.pages.push({
        number,
        dataSize,
        startOffset,
        address: ref.address,
        pageSize,
        headerChecksum,
        dataChecksum,
        headerChecksumOk: hsum === headerChecksum,
        dataChecksumOk: dsum === dataChecksum,
        stored,
        consumed: hDataSize,
        stats: undefined,
      });
    }

    // Each page holds the part of the section from its start, at most a page long. Two parts
    // that overlap would write a byte twice, so the pages are checked before any is read.
    const part = (page: SectionPage): number =>
      Math.min(page.startOffset + maxPageSize, size) - page.startOffset;

    const inOrder = section.pages.toSorted((a, b) => a.startOffset - b.startOffset);

    for (let k = 1; k < inOrder.length; k++) {
      const before = inOrder[k - 1]!;

      if (inOrder[k]!.startOffset < before.startOffset + part(before))
        fail("two of its pages overlap");
    }

    for (const page of section.problem === undefined ? section.pages : []) {
      const out = section.data.subarray(page.startOffset, page.startOffset + part(page));

      try {
        if (compressed === 2) {
          // The stream can extend through the padding on the last page. Two zero bytes follow the
          // terminator (spec 4.7).
          const decoded = decodePage?.(page.stored, maxPageSize);

          if (decoded && decoded.length === maxPageSize) {
            out.set(decoded.subarray(0, out.length));
            page.consumed = page.stored.length - 2;
            continue;
          }

          const r = decompressInto(page.stored, out, true, maxPageSize);
          const after = page.stored.subarray(r.consumed, r.consumed + 2);

          if (r.written < out.length) throw new Error(`it holds ${r.written} bytes`);

          if (!(after.length === 2 && after[0] === 0 && after[1] === 0))
            throw new Error("two zero bytes do not follow its terminator");

          page.consumed = r.consumed;
          page.stats = r.stats;
        } else {
          if (page.stored.length < out.length)
            throw new Error(`it stores ${page.stored.length} bytes`);
          out.set(page.stored.subarray(0, out.length));
        }
      } catch (e) {
        fail(`page ${page.number} does not decompress: ${messageOf(e)}`);
        break;
      }
    }

    // A section whose pages are not sound holds nothing a read can trust.
    if (section.problem !== undefined) section.data = new Uint8Array(0);
    sections.push(section);
  }

  return {
    version,
    plainHeader: Uint8Array.from(file.subarray(0, 0x80)),
    headerData,
    headerCrcOk,
    fields,
    pageMapPage,
    sectionMapPage,
    pages,
    sections,
    sectionMapHeader,
  };
}

/** The section of a name. Throws a `ReadError` when the file has none, or when it is not sound. */
export function section(c: Container, name: string): Section {
  const s = c.sections.find((x) => x.name === name);

  if (!s) throw new ReadError(`the file has no section ${name}`);

  if (s.problem !== undefined)
    throw new ReadError(`the section ${name} is not sound: ${s.problem}`);

  return s;
}
