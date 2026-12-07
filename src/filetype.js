'use strict';
// Detect the real file type from its first bytes. File names and browser MIME types can lie.
function detectType(buf) {
  const ascii = (a, b) => buf.toString('latin1', a, b);
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return { kind: 'image', mime: 'image/png', ext: 'png' };
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return { kind: 'image', mime: 'image/gif', ext: 'gif' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp', ext: 'webp' };
  if (ascii(4, 8) === 'ftyp' && /^(isom|iso2|iso4|iso5|iso6|mp41|mp42|avc1|M4V |MSNV|dash)$/.test(ascii(8, 12))) {
    return { kind: 'video', mime: 'video/mp4', ext: 'mp4' };
  }
  if (buf.readUInt32BE(0) === 0x1a45dfa3 && buf.includes('webm')) return { kind: 'video', mime: 'video/webm', ext: 'webm' };
  return null;
}
module.exports = { detectType };
