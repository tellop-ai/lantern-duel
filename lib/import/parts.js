import { IMPORT_LIMITS, refuse } from './limits.js';
import { saveRows, undoRows } from './persist.js';
import { IMPORT_PART_ROWS, IMPORT_PART_BYTES, jsonBytes } from './review-parts.js';
export { IMPORT_PART_ROWS } from './review-parts.js';

/** Store this once alongside the immutable checked review, under its server-issued key. */
export function startImport(checked) {
  if (!Array.isArray(checked?.rows) || checked.rows.length > IMPORT_LIMITS.rows) refuse();
  const keys = new Set();
  const entries = [];
  for (const entry of checked.rows) {
    if (!['new', 'already-there'].includes(entry.status) || typeof entry.key !== 'string' ||
        !entry.key.trim() || keys.has(entry.key)) refuse('import.problemRows');
    keys.add(entry.key);
    if (entry.status === 'new') entries.push(entry);
  }
  return { entries, state: { revision: 0, total: entries.length, cursor: 0, savedCount: 0, removedCount: 0,
    status: entries.length ? 'ready' : 'saved', receiptCount: 0 } };
}

/** CAS is a durable, actor-scoped server operation. The pending claim survives a lost response. */
async function advance(current, changes, compareAndSet, receiptChange) {
  const next = { ...current, ...changes, revision: current.revision + 1 };
  if (await compareAndSet(current.revision, next, receiptChange) !== true) refuse('import.saveUnconfirmed');
  return next;
}

/** One request handles at most one records write. Read state afresh for each request. */
export async function saveImportPart({ entries, readEntries, state }, { model, prepare, existingKeys, compareAndSet, roomToday }) {
  if (state.status === 'saved') return state;
  if (state.status !== 'ready') refuse('import.saveUnconfirmed');
  const { addsLeft } = await roomToday();
  if (addsLeft !== null && (!Number.isSafeInteger(addsLeft) || addsLeft < 0)) refuse();
  if (addsLeft === 0) return { ...state, paused: true, addsLeft: 0 };
  const count = Math.min(IMPORT_PART_ROWS, addsLeft ?? IMPORT_PART_ROWS, state.total - state.cursor);
  const candidates = readEntries ? await readEntries(state.cursor, count) : entries.slice(state.cursor, state.cursor + count);
  if (!Array.isArray(candidates) || !count || candidates.length !== count) refuse();
  const candidatesByKey = new Set(candidates.map(entry => entry.key));
  const found = await existingKeys([...candidatesByKey]);
  if (!Array.isArray(found) || found.some(key => !candidatesByKey.has(key))) refuse();
  const known = new Set(found);
  const part = [];
  let bytes = 0;
  for (const entry of candidates) {
    const length = jsonBytes(entry);
    if (part.length && bytes + length > IMPORT_PART_BYTES) break;
    bytes += length;
    part.push(known.has(entry.key) ? { ...entry, status: 'already-there' } : entry);
  }
  const claim = await advance(state, { status: 'saving' }, compareAndSet);
  let result;
  while (!result) {
    try {
      result = await saveRows({ rows: part }, { model, prepare });
    } catch (error) {
      // Only a local, pre-write size refusal can safely retry with fewer rows.
      if (error?.reason === 'import.tooLarge' && part.length > 1) {
        part.length = Math.ceil(part.length / 2);
        continue;
      }
      const refused = error?.reason === 'day-limit' || error?.messageKey === 'error.saveRefused' ||
        error?.messageKey === 'error.cannotChange' || (error?.name === 'ImportError' && error.reason !== 'import.saveUnconfirmed');
      if (!refused) throw error;
      const ready = await advance(claim, { status: 'ready' }, compareAndSet);
      return error.reason === 'day-limit' ? { ...ready, paused: true, addsLeft: 0 }
        : { ...ready, paused: true, reason: error.messageKey };
    }
  }
  const cursor = state.cursor + part.length;
  return advance(claim, { cursor, status: cursor === state.total ? 'saved' : 'ready',
    savedCount: state.savedCount + result.savedCount,
    receiptCount: state.receiptCount + Number(result.savedCount > 0) }, compareAndSet,
    result.savedCount ? { index: state.receiptCount, savedIds: result.savedIds } : undefined);
}

export async function undoImportPart(state, { model, ownerWhere, compareAndSet, readReceipt }) {
  if (state.status === 'undone') return state;
  if (!['ready', 'saved', 'undoing'].includes(state.status) || !state.receiptCount) refuse('import.saveUnconfirmed');
  const index = state.receiptCount - 1;
  const ids = await readReceipt(index);
  if (!Array.isArray(ids) || !ids.length || ids.length > IMPORT_PART_ROWS) refuse('import.saveUnconfirmed');
  const claim = await advance(state, { status: 'removing' }, compareAndSet);
  let result;
  try {
    result = await undoRows(ids, { model, ownerWhere });
  } catch (error) {
    if (error?.messageKey !== 'error.saveRefused' && error?.messageKey !== 'error.cannotChange') throw error;
    const ready = await advance(claim, { status: 'undoing' }, compareAndSet);
    return { ...ready, paused: true, reason: error.messageKey };
  }
  return advance(claim, { receiptCount: index, removedCount: state.removedCount + result.removedCount,
    status: index ? 'undoing' : 'undone' }, compareAndSet, { index, remove: true });
}

/** Only these fields travel back to the view. The actor-scoped receipt stays opaque. */
export function importProgress(state, receipt, reviewKey) {
  return { reviewKey, revision: state.revision, cursor: state.cursor, status: state.status,
    savedCount: state.savedCount, removedCount: state.removedCount, paused: state.paused === true,
    reason: state.reason, addsLeft: state.addsLeft, receipt: state.receiptCount ? receipt : null };
}

/** Send a bounded review to the component; save and undo always use the full server review. */
export function importSample(checked) {
  const counts = { new: 0, alreadyThere: 0, problem: 0 };
  const rows = [];
  for (const row of checked.rows) {
    const kind = row.status === 'already-there' ? 'alreadyThere' : row.status;
    if (!Object.hasOwn(counts, kind)) refuse();
    if (++counts[kind] <= (kind === 'problem' ? 100 : 25)) rows.push(row);
  }
  return { rows, counts };
}
