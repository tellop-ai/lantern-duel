import { inflateRawSync } from 'node:zlib';
import { zipEntries, checkedEntry } from './zip-entries.js';
import { refuse } from './limits.js';
export { crc32 } from './zip-entries.js';

export function unzip(bytes) {
  const result = new Map();
  for (const entry of zipEntries(bytes)) {
    let value = entry.raw;
    if (entry.method === 8) {
      try {
        const expanded = inflateRawSync(value, { maxOutputLength: Math.max(1, entry.inflated), info: true });
        if (expanded.engine.bytesWritten !== value.length) refuse('import.zip');
        value = expanded.buffer;
      } catch (error) {
        if (error?.reason) throw error;
        refuse('import.tooLarge');
      }
    }
    result.set(entry.name, checkedEntry(entry, value));
  }
  return result;
}
