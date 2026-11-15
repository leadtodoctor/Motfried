/** What a recording is, decided from its first bytes: the client's file name and content type are never trusted. */
export interface AudioType {
  ext: string;
  mime: string;
}

export function detectAudio(b: Buffer): AudioType | null {
  if (b.length < 12) return null;
  const ascii = (from: number, to: number) => b.toString('latin1', from, to);
  if (ascii(0, 3) === 'ID3') return { ext: 'mp3', mime: 'audio/mpeg' };
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return { ext: (b[1] & 0x06) === 0x00 ? 'aac' : 'mp3', mime: (b[1] & 0x06) === 0x00 ? 'audio/aac' : 'audio/mpeg' };
  if (ascii(4, 8) === 'ftyp') return { ext: 'm4a', mime: 'audio/mp4' };
  if (ascii(0, 5) === '#!AMR') return { ext: 'amr', mime: 'audio/amr' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return { ext: 'wav', mime: 'audio/wav' };
  if (ascii(0, 4) === 'OggS') return { ext: 'ogg', mime: 'audio/ogg' };
  return null;
}
