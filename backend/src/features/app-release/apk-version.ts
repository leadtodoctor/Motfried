/**
 * Reading the version out of an APK.
 *
 * A published build is offered to the phones by the versionCode in version.json, and
 * that number used to be typed by the admin next to the file. Typed wrong - a bigger
 * number than the build actually carries - every phone installed the build and was told
 * again that a newer one existed, forever, since the installed code never reached the
 * published one. The number belongs to the file, so it is read from the file.
 *
 * An APK is a zip whose AndroidManifest.xml is Android's binary XML. This reads exactly
 * as much of both as the question needs - the central directory to find the manifest,
 * the string pool and the <manifest> element to find `package`, `versionCode` and
 * `versionName` - with node's own zlib and no dependency. Anything that does not read as
 * an APK answers null; the caller says so to the admin.
 */
import * as zlib from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

/** The bytes of one file inside a zip, or null when it is not there or the zip is malformed. */
export function zipEntry(buffer: Buffer, wantedName: string): Buffer | null {
  // The end-of-central-directory record sits at the very end, before a comment of up to
  // 64 KB; scan back for its signature.
  const earliest = Math.max(0, buffer.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= earliest; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entryCount = buffer.readUInt16LE(eocd + 10);
  let at = buffer.readUInt32LE(eocd + 16);
  for (let n = 0; n < entryCount; n++) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL_SIGNATURE) return null;
    const method = buffer.readUInt16LE(at + 10);
    const compressedSize = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localOffset = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    if (name === wantedName) {
      if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) return null;
      const localNameLength = buffer.readUInt16LE(localOffset + 26);
      const localExtraLength = buffer.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const raw = buffer.subarray(start, start + compressedSize);
      if (raw.length !== compressedSize) return null;
      if (method === 0) return raw;
      if (method === 8) {
        try {
          return zlib.inflateRawSync(raw);
        } catch {
          return null;
        }
      }
      return null;
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const UTF8_FLAG = 0x100;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;

/** The strings of a binary-XML string pool chunk starting at `at`. */
function readStringPool(buffer: Buffer, at: number): string[] {
  const stringCount = buffer.readUInt32LE(at + 8);
  const flags = buffer.readUInt32LE(at + 16);
  const stringsStart = at + buffer.readUInt32LE(at + 20);
  const utf8 = (flags & UTF8_FLAG) !== 0;
  const strings: string[] = [];
  for (let i = 0; i < stringCount; i++) {
    let p = stringsStart + buffer.readUInt32LE(at + 28 + i * 4);
    if (utf8) {
      // Two lengths - in characters, then in bytes - each one or two bytes long.
      if (buffer[p] & 0x80) p += 2;
      else p += 1;
      let byteLength = buffer[p];
      if (byteLength & 0x80) {
        byteLength = ((byteLength & 0x7f) << 8) | buffer[p + 1];
        p += 2;
      } else {
        p += 1;
      }
      strings.push(buffer.toString("utf8", p, p + byteLength));
    } else {
      let length = buffer.readUInt16LE(p);
      p += 2;
      if (length & 0x8000) {
        length = ((length & 0x7fff) << 16) | buffer.readUInt16LE(p);
        p += 2;
      }
      strings.push(buffer.toString("utf16le", p, p + length * 2));
    }
  }
  return strings;
}

/**
 * `{ packageName, versionCode, versionName, versionCodeOffset }` from a binary
 * AndroidManifest.xml, or null when it is not one or names no version. The offset is
 * where the code's four bytes sit in the manifest - for tools (and tests) that rewrite it.
 */
export function readManifestVersion(axml: Buffer | null) {
  if (!axml || axml.length < 8 || axml.readUInt16LE(0) !== RES_XML_TYPE) return null;
  let strings: string[] | null = null;
  let at = axml.readUInt16LE(2);
  const end = Math.min(axml.length, axml.readUInt32LE(4));
  while (at + 8 <= end) {
    const type = axml.readUInt16LE(at);
    const headerSize = axml.readUInt16LE(at + 2);
    const size = axml.readUInt32LE(at + 4);
    if (size < 8 || at + size > end) return null;
    if (type === RES_STRING_POOL_TYPE) {
      strings = readStringPool(axml, at);
    } else if (type === RES_XML_START_ELEMENT_TYPE && strings) {
      const name = strings[axml.readUInt32LE(at + 20)];
      if (name === "manifest") {
        const attributeStart = at + headerSize + axml.readUInt16LE(at + 24);
        const attributeSize = axml.readUInt16LE(at + 26);
        const attributeCount = axml.readUInt16LE(at + 28);
        const found: any = {};
        for (let i = 0; i < attributeCount; i++) {
          const a = attributeStart + i * attributeSize;
          const attrName = strings[axml.readUInt32LE(a + 4)];
          const rawValue = axml.readUInt32LE(a + 8);
          const dataType = axml[a + 15];
          const data = axml.readUInt32LE(a + 16);
          if (attrName === "versionCode" && (dataType === TYPE_INT_DEC || dataType === TYPE_INT_HEX)) {
            found.versionCode = data;
            found.versionCodeOffset = a + 16;
          } else if (attrName === "versionName") found.versionName = strings[dataType === TYPE_STRING ? data : rawValue] ?? null;
          else if (attrName === "package") found.packageName = strings[dataType === TYPE_STRING ? data : rawValue] ?? null;
        }
        if (!Number.isInteger(found.versionCode)) return null;
        return {
          packageName: found.packageName ?? null,
          versionCode: found.versionCode,
          versionName: found.versionName ?? null,
          versionCodeOffset: found.versionCodeOffset,
        };
      }
    }
    at += size;
  }
  return null;
}

/** The version an APK carries, or null when the bytes are not an APK with a versioned manifest. */
export function readApkVersion(buffer: unknown) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return null;
  try {
    return readManifestVersion(zipEntry(buffer, "AndroidManifest.xml"));
  } catch {
    return null;
  }
}

