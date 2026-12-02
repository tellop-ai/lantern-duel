import { IMPORT_LIMITS as L, bounded, decode, refuse } from './limits.js';
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function filename(name) {
  if (!name || name.length > 256 || name.includes('\\') || name.includes('\0') || name.startsWith('/') || /[:%]/.test(name) || name.split('/').some((part) => !part || part === '.' || part === '..')) refuse('import.zip');
  return name;
}
// Extra fields are bounded TLVs. Conflicting names, ZIP64 and encryption metadata
// would change the interpretation of the central record and are unsupported.
function extras(bytes, originalName, originalComment = new Uint8Array()) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ids = new Set(); let pos = 0;
  while (pos < bytes.length) {
    if (pos + 4 > bytes.length) refuse('import.zip');
    const id = view.getUint16(pos, true), size = view.getUint16(pos + 2, true); pos += 4;
    if (pos + size > bytes.length || ([0x7075, 0x6375].includes(id) && ids.has(id)) || [1, 0x0017, 0x0018, 0x0019, 0x9901].includes(id)) refuse('import.zip');
    if ([0x7075, 0x6375].includes(id)) {
      const original = id === 0x7075 ? originalName : originalComment;
      if (size < 5 || bytes[pos] !== 1 || view.getUint32(pos + 1, true) !== crc32(original) || decode(bytes.subarray(pos + 5, pos + size)) !== decode(original)) refuse('import.zip');
    }
    ids.add(id); pos += size;
  }
}
/** Central/local metadata, descriptors and occupied ranges must agree. */
export function zipEntries(bytes) {
  bounded(bytes.length, L.fileBytes);
  const b = bytes;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 22) refuse('import.zip');
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === b.length) { if (end !== -1) refuse('import.zip'); end = i; }
  }
  if (end < 0 || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) refuse('import.zip');
  const count = view.getUint16(end + 10, true), size = view.getUint32(end + 12, true), start = view.getUint32(end + 16, true);
  if (!count || count !== view.getUint16(end + 8, true) || start + size !== end) refuse('import.zip');
  bounded(count, L.entries);
  const records = [], names = new Set(); let pos = start, total = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || view.getUint32(pos, true) !== 0x02014b50) refuse('import.zip');
    const flags = view.getUint16(pos + 8, true), method = view.getUint16(pos + 10, true), crc = view.getUint32(pos + 16, true), compressed = view.getUint32(pos + 20, true), inflated = view.getUint32(pos + 24, true);
    const n = view.getUint16(pos + 28, true), extra = view.getUint16(pos + 30, true), comment = view.getUint16(pos + 32, true), offset = view.getUint32(pos + 42, true);
    if ((flags & ~(0x808 | (method === 8 ? 6 : 0))) || ![0, 8].includes(method) || view.getUint16(pos + 34, true) || compressed === 0xffffffff || inflated === 0xffffffff || offset === 0xffffffff || pos + 46 + n + extra + comment > end) refuse('import.zip');
    extras(b.subarray(pos + 46 + n, pos + 46 + n + extra), b.subarray(pos + 46, pos + 46 + n), b.subarray(pos + 46 + n + extra, pos + 46 + n + extra + comment));
    bounded(compressed, L.fileBytes); bounded(inflated, L.entryBytes); bounded(total += inflated, L.inflatedBytes);
    const name = filename(decode(b.subarray(pos + 46, pos + 46 + n)));
    if (names.has(name)) refuse('import.zip'); names.add(name);
    if (offset + 30 > start || view.getUint32(offset, true) !== 0x04034b50) refuse('import.zip');
    const ln = view.getUint16(offset + 26, true), le = view.getUint16(offset + 28, true), data = offset + 30 + ln + le;
    if (ln !== n || data + compressed > start || view.getUint16(offset + 6, true) !== flags || view.getUint16(offset + 8, true) !== method || view.getUint32(offset + 10, true) !== view.getUint32(pos + 12, true) || decode(b.subarray(offset + 30, offset + 30 + ln)) !== name) refuse('import.zip');
    extras(b.subarray(offset + 30 + ln, data), b.subarray(offset + 30, offset + 30 + ln));
    const metadata = [crc, compressed, inflated], localMetadata = [14, 18, 22].map((at) => view.getUint32(offset + at, true));
    let occupiedEnd = data + compressed;
    if (flags & 8) {
      if (localMetadata.some((value, i) => value !== 0 && value !== metadata[i])) refuse('import.zip');
      const candidates = [];
      for (const signed of [false, true]) {
        const at = occupiedEnd + (signed ? 4 : 0), length = signed ? 16 : 12;
        if (occupiedEnd + length <= start && (!signed || view.getUint32(occupiedEnd, true) === 0x08074b50) && metadata.every((value, i) => view.getUint32(at + i * 4, true) === value)) candidates.push(occupiedEnd + length);
      }
      if (candidates.length !== 1) refuse('import.zip');
      occupiedEnd = candidates[0];
    } else if (localMetadata.some((value, i) => value !== metadata[i])) refuse('import.zip');
    records.push({ name, offset, data, compressed, inflated, method, crc, occupiedEnd }); pos += 46 + n + extra + comment;
  }
  if (pos !== end) refuse('import.zip');
  const ordered = [...records].sort((a, c) => a.offset - c.offset); let next = 0;
  for (const r of ordered) { if (r.offset !== next) refuse('import.zip'); next = r.occupiedEnd; }
  if (next !== start) refuse('import.zip');
  return records.map(r => ({ ...r, raw: b.subarray(r.data, r.data + r.compressed) }));
}

export function checkedEntry(entry, value) {
  if (value.length !== entry.inflated || crc32(value) !== entry.crc) refuse('import.zip');
  return value;
}
