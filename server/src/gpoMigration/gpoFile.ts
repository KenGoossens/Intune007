/**
 * Reading GPO export files: what Group Policy analytics accepts is the GPMC
 * XML report (GPMC "Save Report…" or `Get-GPOReport -ReportType Xml`). This
 * module turns whatever the admin has into one such report per GPO:
 *
 * - a single-GPO XML report (GPMC saves these as UTF-16 with a BOM)
 * - a multi-GPO report (`Get-GPOReport -All`), split per GPO
 * - a ZIP, e.g. a zipped `Backup-GPO` folder, read for its gpreport.xml files
 */
import { inflateRawSync } from "node:zlib";

export interface GpoReportFile {
  /** GPO display name from the report. */
  name: string;
  /** GPO GUID (without braces), used to find the imported report afterwards. */
  gpoId: string | null;
  /** First linked OU/domain, which Graph wants as ouDistinguishedName. */
  linkedTo: string | null;
  /** The single-GPO XML report, UTF-8. */
  xml: string;
}

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 5000;
const MAX_GPOS = 100;

export class GpoFileError extends Error {}

/** Decode XML bytes, honouring a UTF-16 or UTF-8 BOM. */
export function decodeXml(bytes: Buffer): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    return swapped.toString("utf16le");
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.subarray(3).toString("utf8");
  // UTF-16 without a BOM still shows as "<\0" at the start.
  if (bytes.length >= 2 && bytes[0] === 0x3c && bytes[1] === 0x00) return bytes.toString("utf16le");
  return bytes.toString("utf8");
}

const firstText = (xml: string, tag: string): string | null => {
  const m = new RegExp(`<(?:\\w+:)?${tag}\\b[^>]*>([^<]*)</(?:\\w+:)?${tag}>`, "i").exec(xml);
  return m ? decodeEntities(m[1].trim()) : null;
};

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

/** Facts about one single-GPO report. */
function describe(xml: string): GpoReportFile {
  // <Identifier><Identifier xmlns="…types">{GUID}</Identifier>…</Identifier>
  const idMatch = /\{?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}?/i.exec(
    /<(?:\w+:)?Identifier\b[^>]*>\s*<(?:\w+:)?Identifier\b[^>]*>([^<]*)</i.exec(xml)?.[1] ?? ""
  );
  const name = firstText(xml, "Name");
  if (!name) throw new GpoFileError("This doesn't look like a GPO report: it has no GPO name");
  return { name, gpoId: idMatch ? idMatch[1].toLowerCase() : null, linkedTo: firstText(xml, "SOMPath"), xml };
}

/**
 * Split an XML report into single-GPO reports. A `Get-GPOReport -All` file
 * wraps every GPO in <report>; each <GPO> element is complete on its own.
 */
export function splitReport(xml: string): GpoReportFile[] {
  const text = xml.replace(/^﻿/, "").trim();
  if (!/<(?:\w+:)?GPO\b/i.test(text)) {
    throw new GpoFileError("This isn't a GPO report. Export it from GPMC (Save Report… as XML) or with Get-GPOReport -ReportType Xml");
  }
  const rootIsGpo = /^(?:<\?xml[^>]*\?>\s*)?<(?:\w+:)?GPO\b/i.test(text);
  if (rootIsGpo) return [describe(text)];

  const blocks: string[] = [];
  const re = /<((?:\w+:)?GPO)\b[^>]*>[\s\S]*?<\/\1>/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let block = m[0];
    // Carry the default namespace down if the block relied on its parent's.
    if (!/\sxmlns=/.test(block.slice(0, block.indexOf(">")))) {
      block = block.replace(/^<((?:\w+:)?GPO)\b/i, '<$1 xmlns="http://www.microsoft.com/GroupPolicy/Settings"');
    }
    blocks.push(`<?xml version="1.0" encoding="utf-8"?>\n${block}`);
    if (blocks.length > MAX_GPOS) throw new GpoFileError(`This file holds more than ${MAX_GPOS} GPOs; split it into smaller exports`);
  }
  if (!blocks.length) throw new GpoFileError("No GPOs were found in this report");
  return blocks.map(describe);
}

/** Minimal ZIP reader: returns entries whose name matches `want`. */
export function readZipEntries(zip: Buffer, want: (name: string) => boolean): { name: string; data: Buffer }[] {
  // End of central directory: last 0x06054b50 within the final 64 KB + 22 bytes.
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new GpoFileError("This ZIP file is damaged or isn't a ZIP");
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  if (count > MAX_ZIP_ENTRIES) throw new GpoFileError("This ZIP holds too many files");

  const out: { name: string; data: Buffer }[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > zip.length || zip.readUInt32LE(p) !== 0x02014b50) throw new GpoFileError("This ZIP file is damaged");
    const method = zip.readUInt16LE(p + 10);
    const compressed = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (!want(name)) continue;
    if (size > MAX_ENTRY_BYTES) throw new GpoFileError(`${name} is too large`);
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) throw new GpoFileError("This ZIP file is damaged");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + compressed);
    if (method === 0) out.push({ name, data: Buffer.from(raw) });
    else if (method === 8) out.push({ name, data: inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES }) });
    else throw new GpoFileError(`${name} uses a ZIP compression this tool can't read`);
  }
  return out;
}

/**
 * Turn an uploaded file into single-GPO reports. Accepts XML reports and
 * ZIPs containing them (a zipped Backup-GPO folder has one gpreport.xml per GPO).
 */
export function readGpoExport(fileName: string, bytes: Buffer): GpoReportFile[] {
  if (bytes.length === 0) throw new GpoFileError("The file is empty");
  if (bytes.length > MAX_FILE_BYTES) throw new GpoFileError("The file is larger than 15 MB");

  const isZip = bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50;
  if (isZip) {
    const entries = readZipEntries(bytes, (n) => /(^|\/)gpreport\.xml$/i.test(n) || (/\.xml$/i.test(n) && !/(^|\/)(backup|bkupinfo|manifest)\.xml$/i.test(n)));
    const reports: GpoReportFile[] = [];
    for (const e of entries) {
      const xml = decodeXml(e.data);
      if (!/<(?:\w+:)?GPO\b/i.test(xml)) continue; // other XML in the backup
      reports.push(...splitReport(xml));
    }
    if (!reports.length) {
      throw new GpoFileError("No GPO reports were found in this ZIP. A Backup-GPO folder needs its gpreport.xml files inside");
    }
    return dedupe(reports);
  }
  if (/\.pol$/i.test(fileName)) {
    throw new GpoFileError("Registry.pol files can't be analysed directly. Export the GPO as an XML report from GPMC instead");
  }
  return dedupe(splitReport(decodeXml(bytes)));
}

function dedupe(reports: GpoReportFile[]): GpoReportFile[] {
  const seen = new Set<string>();
  return reports.filter((r) => {
    const k = r.gpoId ?? r.name;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
