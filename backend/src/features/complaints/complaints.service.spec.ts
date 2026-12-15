import { complaintsPrefix, imageTypeOf } from './complaints.service';

describe('complaints', () => {
  it('knows a picture by its first bytes, whatever it was called', () => {
    const pad = (b: number[]) => Buffer.concat([Buffer.from(b), Buffer.alloc(16)]);
    expect(imageTypeOf(pad([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe('jpg');
    expect(imageTypeOf(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.ext).toBe('png');
    expect(imageTypeOf(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]))?.ext).toBe('webp');
    expect(imageTypeOf(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(imageTypeOf(Buffer.alloc(3))).toBeNull();
    expect(imageTypeOf(undefined)).toBeNull();
  });

  it('keeps each company in its own folder and refuses anything but a uuid', () => {
    expect(complaintsPrefix('8F14E45F-CEEA-467F-A0E6-1B3A1A2B3C4D')).toBe('complaints/8f14e45f-ceea-467f-a0e6-1b3a1a2b3c4d/');
    expect(() => complaintsPrefix('../recordings')).toThrow();
  });
});
