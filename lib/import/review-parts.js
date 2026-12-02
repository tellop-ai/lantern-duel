import { IMPORT_LIMITS, refuse } from './limits.js';

// Leave room for the action envelope, mapping and receipt under the 1 MiB request limit.
export const IMPORT_PART_ROWS = 64;
export const IMPORT_PART_BYTES = 192 * 1024;
export const jsonBytes = value => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/** Send each part to the same authorized, server-held review in ordinal order. */
export function* reviewParts(rows) {
  if (!Array.isArray(rows) || rows.length > IMPORT_LIMITS.rows) refuse('import.tooLarge');
  let part = [], bytes = 2;
  for (const row of rows) {
    const size = jsonBytes(row) + 1;
    if (size + 2 > IMPORT_PART_BYTES) refuse('import.tooLarge');
    if (part.length >= IMPORT_PART_ROWS || size + bytes > IMPORT_PART_BYTES) {
      yield part;
      part = []; bytes = 2;
    }
    part.push(row);
    bytes += size;
  }
  if (part.length) yield part;
}
