// The container of an AC1032 DWG: file header, section pages, page map and section map
// (ODA spec chapter 4, which AC1032 still follows per chapters 6 to 8).
//
// Layout of the file this module writes:
//
//   0x000  plain header, 0x80 bytes
//   0x080  header data, 0x6C bytes, XORed with the magic sequence
//   0x0EC  bytes 0xEC to 0xFF of the magic sequence
//   0x100  the pages of each data section, in the order the sections are given
//          the section map page
//          the page map page
//          a second copy of the masked header data, which ends the file
//
// Every page starts on a multiple of 0x20 and is padded to one with the magic sequence.
import { crc32, pageChecksum } from "../../read/dwg/checksum.ts";
import { compress } from "./lz77.ts";
import {
  DATA_HEADER_MASK,
  DATA_PAGE_TYPE,
  FIRST_PAGE_ADDRESS,
  magicSequence,
} from "../../read/dwg/page-format.ts";

const PAGE_MAP_TYPE = 0x41630e3b;
const SECTION_MAP_TYPE = 0x4163003b;
const HEADER_DATA_SIZE = 0x6c;

/** The page size the leading CAD app gives every compressed section. */
export const DEFAULT_PAGE_SIZE = 0x7400;

const MAGIC = magicSequence(0x100);
const align32 = (n: number): number => (n + 31) & ~31;

/** A section as the caller provides it. */
export interface SectionInput {
  name: string;
  /** Section number. The section map lists sections from the highest number down. */
  id: number;
  data: Uint8Array;
  /** Decompressed size of each page. */
  pageSize: number;
  compressed: boolean;
}

/** A page ready to be placed: the bytes that follow its header. */
export interface StoredPage {
  stored: Uint8Array;
  /** Offset of this page's data in the section. */
  startOffset: number;
}

export interface StoredSection {
  name: string;
  id: number;
  /** Logical size of the section in bytes. */
  size: number;
  pageSize: number;
  /** 2 when the pages are compressed, 1 when they are stored as they are. */
  compression: number;
  encrypted: number;
  pages: StoredPage[];
}

/** Compresses one page. */
export type PageCompressor = (
  page: Uint8Array,
  section: SectionInput,
  startOffset: number,
) => Uint8Array;

/** Cuts a section into pages and compresses them. Each page is zero-filled to the page size. */
export function storeSection(
  input: SectionInput,
  compressPage: PageCompressor = (page) => compress(page),
): StoredSection {
  const pages: StoredPage[] = [];

  for (let at = 0; at < input.data.length; at += input.pageSize) {
    const page = new Uint8Array(input.pageSize);
    page.set(input.data.subarray(at, Math.min(input.data.length, at + input.pageSize)));
    pages.push({
      stored: input.compressed ? compressPage(page, input, at) : page,
      startOffset: at,
    });
  }

  return {
    name: input.name,
    id: input.id,
    size: input.data.length,
    pageSize: input.pageSize,
    compression: input.compressed ? 2 : 1,
    encrypted: 0,
    pages,
  };
}

/** The fields of the plain header that do not follow from the layout. */
export interface FileHeaderFields {
  /** Byte 0x0B. */
  maintenanceVersion: number;
  /** Byte 0x0C. The leading CAD app writes 3. */
  byte0C: number;
  /** Byte 0x11: the version code that AcDb:AuxHeader also carries, 33 for AC1032. */
  versionCode: number;
  /** Bytes 0x13 and 0x14: the drawing's code page, 30 for ANSI_1252. */
  codePage: number;
  /** Bytes 0x34 to 0x43, four longs that the leading CAD app fills with build numbers. */
  buildNumbers: readonly [number, number, number, number];
}

export const DEFAULT_FILE_HEADER: FileHeaderFields = {
  maintenanceVersion: 0,
  byte0C: 3,
  versionCode: 33,
  codePage: 30,
  buildNumbers: [0, 0, 0, 0],
};

export interface LayoutOptions {
  header?: FileHeaderFields;
  /**
   * Compresses a system page.
   */
  compressSystemPage?: (data: Uint8Array, type: number) => Uint8Array;
  /** Compresses a data page. Defaults to the compressor in lz77.ts. */
  compressPage?: PageCompressor;
}

class Out {
  buf = new Uint8Array(1 << 16);
  length = 0;

  reserve(n: number): void {
    if (this.length + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + n));
    next.set(this.buf);
    this.buf = next;
  }

  put(bytes: Uint8Array): void {
    this.reserve(bytes.length);
    this.buf.set(bytes, this.length);
    this.length += bytes.length;
  }

  /** Pads to a multiple of 0x20 with the start of the magic sequence. */
  pad(): void {
    const n = align32(this.length) - this.length;
    this.put(MAGIC.subarray(0, n));
  }
}

function systemPage(type: number, data: Uint8Array, stored: Uint8Array): Uint8Array {
  const page = new Uint8Array(20 + stored.length + 20);
  const dv = new DataView(page.buffer);
  dv.setUint32(0, type, true);
  dv.setUint32(4, data.length, true);
  dv.setUint32(8, stored.length, true);
  dv.setUint32(12, 2, true); // compression type
  // The checksum covers the header with a zero checksum, then the stored bytes.
  const sum = pageChecksum(pageChecksum(0, page, 0, 20), stored);
  dv.setUint32(16, sum, true);
  page.set(stored, 20);
  // A second header follows the data, with both sizes and the checksum left zero.
  const tail = 20 + stored.length;
  dv.setUint32(tail, type, true);
  dv.setUint32(tail + 12, 2, true);

  return page;
}

/** Places stored sections in a file and writes the header, the maps and every checksum. */
export function layoutFile(
  sections: readonly StoredSection[],
  options: LayoutOptions = {},
): Uint8Array {
  const header = options.header ?? DEFAULT_FILE_HEADER;
  const compressSystem = options.compressSystemPage ?? ((data: Uint8Array) => compress(data));
  const out = new Out();
  out.put(new Uint8Array(FIRST_PAGE_ADDRESS));

  // Data pages, numbered from 1 in file order.
  const pageMap: { number: number; size: number }[] = [];
  const pageNumbers = new Map<StoredSection, number[]>();
  const firstPageAddress = new Map<string, number>();
  let pageNumber = 0;

  for (const s of sections) {
    const numbers: number[] = [];
    pageNumbers.set(s, numbers);

    for (const p of s.pages) {
      const address = out.length;

      if (numbers.length === 0) firstPageAddress.set(s.name, address);
      const physical = align32(32 + p.stored.length);
      const head = new Uint8Array(32);
      const hv = new DataView(head.buffer);
      const dataSum = pageChecksum(0, p.stored);
      hv.setUint32(0, DATA_PAGE_TYPE, true);
      hv.setUint32(4, s.id, true);
      hv.setUint32(8, p.stored.length, true);
      hv.setUint32(12, physical, true);
      hv.setBigUint64(16, BigInt(p.startOffset), true);
      hv.setUint32(28, dataSum, true);
      // The header checksum is seeded with the data checksum and covers the header with
      // its own field still zero.
      hv.setUint32(24, pageChecksum(dataSum, head), true);
      const mask = (DATA_HEADER_MASK ^ address) >>> 0;

      for (let k = 0; k < 32; k += 4) hv.setUint32(k, (hv.getUint32(k, true) ^ mask) >>> 0, true);
      out.put(head);
      out.put(p.stored);
      out.pad();
      pageNumber++;
      numbers.push(pageNumber);
      pageMap.push({ number: pageNumber, size: physical });
    }
  }

  const dataPages = pageNumber;
  // The leading CAD app leaves two page numbers unused before the two map pages.
  const sectionMapId = dataPages + 3;
  const pageMapId = dataPages + 4;

  // Section map: a 20-byte head, then one description per section, each followed by its pages.
  const ordered = [...sections].sort((a, b) => (a.id === 0 ? -1 : b.id === 0 ? 1 : b.id - a.id));
  const sm = new Uint8Array(20 + ordered.length * 96 + dataPages * 16);
  const sv = new DataView(sm.buffer);
  sv.setUint32(0, ordered.length, true);
  sv.setUint32(4, 2, true);
  sv.setUint32(8, DEFAULT_PAGE_SIZE, true);
  sv.setUint32(12, 0, true);
  sv.setUint32(16, ordered.length, true);
  let o = 20;

  for (const s of ordered) {
    const numbers = pageNumbers.get(s) ?? [];
    sv.setBigUint64(o, BigInt(s.size), true);
    sv.setUint32(o + 8, s.pages.length, true);
    sv.setUint32(o + 12, s.pageSize, true);
    sv.setUint32(o + 16, 1, true); // unknown, 1 as the leading CAD app writes it
    sv.setUint32(o + 20, s.compression, true);
    sv.setUint32(o + 24, s.id, true);
    sv.setUint32(o + 28, s.encrypted, true);

    if (s.name.length > 63) throw new RangeError(`section name too long: ${s.name}`);

    for (let k = 0; k < s.name.length; k++) sm[o + 32 + k] = s.name.charCodeAt(k);
    o += 96;

    for (let k = 0; k < s.pages.length; k++) {
      const p = s.pages[k]!;
      sv.setUint32(o, numbers[k]!, true);
      sv.setUint32(o + 4, p.stored.length, true);
      sv.setBigUint64(o + 8, BigInt(p.startOffset), true);
      o += 16;
    }
  }

  const sectionMapPage = systemPage(SECTION_MAP_TYPE, sm, compressSystem(sm, SECTION_MAP_TYPE));
  out.put(sectionMapPage);
  out.pad();
  pageMap.push({ number: sectionMapId, size: align32(sectionMapPage.length) });

  // Page map: number and size of every page in file order, itself included. The leading CAD app
  // does not record the space the page map really takes, but align32(2 * its size + 1232).
  const pageMapAddress = out.length;
  const pmSize = (pageMap.length + 1) * 8;
  const pageMapExtent = align32(2 * pmSize + 1232);
  pageMap.push({ number: pageMapId, size: pageMapExtent });
  const pm = new Uint8Array(pmSize);
  const pv = new DataView(pm.buffer);
  pageMap.forEach((p, i) => {
    pv.setUint32(i * 8, p.number, true);
    pv.setUint32(i * 8 + 4, p.size, true);
  });
  out.put(systemPage(PAGE_MAP_TYPE, pm, compressSystem(pm, PAGE_MAP_TYPE)));
  const secondHeaderAddress = out.length;

  // Header data.
  const hd = new Uint8Array(HEADER_DATA_SIZE);
  const dv = new DataView(hd.buffer);
  const id = "AcFssFcAJMB";

  for (let k = 0; k < id.length; k++) hd[k] = id.charCodeAt(k);
  dv.setUint32(0x10, HEADER_DATA_SIZE, true);
  dv.setUint32(0x14, 4, true);
  // 0x18, 0x1C, 0x20: root, left and right gap of the free-space tree. No gaps.
  dv.setUint32(0x24, 1, true);
  dv.setUint32(0x28, pageMapId, true); // last page number
  dv.setBigUint64(0x2c, BigInt(pageMapAddress + pageMapExtent - FIRST_PAGE_ADDRESS), true);
  dv.setBigUint64(0x34, BigInt(secondHeaderAddress), true);
  dv.setUint32(0x3c, 0, true); // gap count
  dv.setUint32(0x40, pageMap.length, true); // page count
  dv.setUint32(0x44, 0x20, true);
  dv.setUint32(0x48, 0x80, true);
  dv.setUint32(0x4c, 0x40, true);
  dv.setUint32(0x50, pageMapId, true);
  dv.setBigUint64(0x54, BigInt(pageMapAddress - FIRST_PAGE_ADDRESS), true);
  dv.setUint32(0x5c, sectionMapId, true);
  dv.setUint32(0x60, pageMapId, true); // size of the page number array
  dv.setUint32(0x64, 0, true); // size of the gap array
  dv.setUint32(0x68, crc32(0, hd), true);

  for (let k = 0; k < HEADER_DATA_SIZE; k++) hd[k]! ^= MAGIC[k]!;
  out.put(hd);

  // Plain header.
  const file = out.buf.subarray(0, out.length);
  const fv = new DataView(file.buffer, 0, file.length);

  const pageData = (name: string): number => {
    const a = firstPageAddress.get(name);

    return a === undefined ? 0 : a + 0x20;
  };

  for (let k = 0; k < 6; k++) file[k] = "AC1032".charCodeAt(k);
  file[0x0b] = header.maintenanceVersion;
  file[0x0c] = header.byte0C;
  fv.setUint32(0x0d, pageData("AcDb:Preview"), true);
  file[0x11] = header.versionCode;
  file[0x12] = 0; // maintenance version of the writing application
  fv.setUint16(0x13, header.codePage, true);
  fv.setUint32(0x18, 0, true); // security flags
  fv.setUint32(0x20, pageData("AcDb:SummaryInfo"), true);
  fv.setUint32(0x24, pageData("AcDb:VBAProject"), true);
  fv.setUint32(0x28, 0x80, true);
  fv.setUint32(0x2c, pageData("AcDb:AppInfo"), true);
  fv.setUint32(0x30, pageData("AcDb:AppInfoHistory"), true);
  header.buildNumbers.forEach((v, i) => fv.setUint32(0x34 + i * 4, v, true));
  file.set(hd, 0x80);
  file.set(MAGIC.subarray(0xec, 0x100), 0xec);

  return file.slice();
}

/** Internal alternate for `buildContainer` with its default options. */
export type ContainerBuilder = (sections: readonly SectionInput[]) => Uint8Array;

/** Builds a whole file from section contents. */
export function buildContainer(
  sections: readonly SectionInput[],
  options: LayoutOptions = {},
): Uint8Array {
  return layoutFile(
    sections.map((s) => storeSection(s, options.compressPage)),
    options,
  );
}
