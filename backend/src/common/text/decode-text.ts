/**
 * Turns the bytes of an uploaded text file (CSV) into a string. Excel on Arabic Windows saves "CSV" as windows-1256 or
 * UTF-16, Google Sheets as UTF-8: read the BOM first, then look for the tell-tale NUL bytes of unmarked UTF-16, then try
 * strict UTF-8, and only then fall back to windows-1256.
 */
export type SourceEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1256';

export function decodeUploadedText(buf: Buffer): { text: string; encoding: SourceEncoding } {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16le' };
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buf.subarray(2)), encoding: 'utf-16be' };
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(buf.subarray(3)), encoding: 'utf-8' };

  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  if (sample.length >= 4) {
    let evenNul = 0;
    let oddNul = 0;
    for (let i = 0; i < sample.length; i++) if (sample[i] === 0) (i % 2 === 0 ? evenNul++ : oddNul++);
    const pairs = sample.length / 2;
    if (oddNul / pairs > 0.3 && evenNul / pairs < 0.05) return { text: new TextDecoder('utf-16le').decode(buf), encoding: 'utf-16le' };
    if (evenNul / pairs > 0.3 && oddNul / pairs < 0.05) return { text: new TextDecoder('utf-16be').decode(buf), encoding: 'utf-16be' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1256').decode(buf), encoding: 'windows-1256' };
  }
}
