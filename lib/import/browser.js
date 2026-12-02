import { readInput } from './reader.js';
import { zipEntries, checkedEntry } from './zip-entries.js';
import { refuse } from './limits.js';
export { plain, checkRows, matchHeadings, IMPORT_LIMITS, ImportError } from './reader.js';

async function unzip(bytes) {
  const result = new Map();
  for (const entry of zipEntries(bytes)) {
    let value = entry.raw;
    if (entry.method === 8) {
      const reader = new Blob([entry.raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      value = new Uint8Array(entry.inflated);
      let offset = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (chunk.value.length > value.length - offset) refuse('import.tooLarge');
          value.set(chunk.value, offset);
          offset += chunk.value.length;
        }
        if (offset !== value.length) refuse('import.zip');
      } catch (error) {
        await reader.cancel().catch(() => {});
        if (error?.reason) throw error;
        refuse('import.zip');
      } finally {
        reader.releaseLock();
      }
    }
    result.set(entry.name, checkedEntry(entry, value));
  }
  return result;
}

/** Read the picked file on this device, before uploading any review parts. */
export function readRows(input, options) {
  return readInput(input, options, unzip);
}
export { reviewParts } from './review-parts.js';
