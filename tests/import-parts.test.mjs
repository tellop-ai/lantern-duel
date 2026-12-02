import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ImportError, checkRows, startImport, saveImportPart, undoImportPart, importSample, importProgress, IMPORT_PART_ROWS } from '../lib/import/index.js';

const cwd = process.cwd();
const root = mkdtempSync(path.join(os.tmpdir(), 'tellop-parts-'));
process.chdir(path.resolve(import.meta.dirname, '..'));
process.env.APP_DATA_FILE = path.join(root, 'store.db');
const { roomToday, modelAction, modelBatch, closeStorage } = await import('../lib/data/index.js');
after(async () => { await closeStorage(); process.chdir(cwd); rmSync(root, {recursive:true, force:true}); });

async function review(size, prefix) {
  const checked = checkRows(Array.from({ length: size }, (_, i) => ({ id: prefix+i, name:'Person '+i })), { key:row => row.id });
  const job = startImport(checked);
  // A generated app supplies its model. Use the shipped Person model as a
  // throwaway review and receipt store to exercise the real records API.
  const reviewId = 'review/'+prefix;
  const receiptId = index => reviewId+'/receipt/'+index;
  const find = id => modelAction('Person','findUnique',{where:{id}});
  const reopen = async () => { job.state = JSON.parse((await find(reviewId)).name); };
  await modelAction('Person','create',{ data:{id:reviewId,name:JSON.stringify(job.state)} });
  const options = {
    model:'Person', roomToday,
    existingKeys: async keys => (await modelAction('Person', 'findMany', { where:{ id:{in:keys} }, select:{id:true} })).map(row => row.id),
    readReceipt: async index => JSON.parse((await find(receiptId(index))).name),
    compareAndSet: async (revision, next, receipt) => {
      const header = await find(reviewId);
      if (JSON.parse(header.name).revision !== revision) return false;
      const steps = [{ model:'Person',action:'update',args:{
        where:{id:reviewId,name:header.name},data:{name:JSON.stringify(next)}
      } }];
      if (receipt?.remove) steps.push({ model:'Person',action:'delete',args:{where:{id:receiptId(receipt.index)}} });
      else if (receipt) steps.push({ model:'Person',action:'create',args:{data:{id:receiptId(receipt.index),name:JSON.stringify(receipt.savedIds)}} });
      await modelBatch(steps);
      await reopen();
      return true;
    },
  };
  return { checked, job, options, reopen };
}
test('10,000 rows, four days of room, a restart and a whole-import undo', async () => {
  const { checked, job, options, reopen } = await review(10_000, 'daily-');
  const count = () => modelAction('Person','count',{where:{id:{startsWith:'daily-'}}});
  assert.equal((await roomToday()).addsLeft,null);
  let limit = 2500;
  options.roomToday = async () => ({ addsLeft: Math.max(0, limit - job.state.savedCount) });
  for (let day=1; day<=4; day++) {
    while (job.state.status === 'ready') {
      const result = await saveImportPart({ state:job.state, readEntries:async (from,count)=>job.entries.slice(from,from+count) }, options);
      if (result.paused) break;
    }
    assert.equal(await count(), day*2500);
    assert.equal(job.state.savedCount,day*2500);
    await reopen();
    limit += 2500;
  }
  assert.equal(importSample(checked).rows.length,25);
  assert.equal(job.state.status,'saved');
  assert.deepEqual(await saveImportPart(job, options), job.state);
  assert.equal(importProgress(job.state, 'opaque').receipt, 'opaque');
  while (job.state.receiptCount) await undoImportPart(job.state,options);
  assert.equal(job.state.removedCount,10_000);
  assert.equal(await count(),0);
});
test('a confirmed pause on the third part retains earlier receipts and rechecks new keys before resuming', async () => {
  const { job, options } = await review(5*IMPORT_PART_ROWS, 'pause-');
  await saveImportPart(job,options); await saveImportPart(job,options);
  options.roomToday = async () => ({addsLeft:0});
  assert.equal((await saveImportPart(job,options)).paused,true);
  assert.equal(job.state.savedCount,2*IMPORT_PART_ROWS);
  const other = 'pause-'+job.state.cursor;
  await modelAction('Person','create',{ data:{id:other,name:'Another writer'} });
  options.roomToday=roomToday;
  const stale = structuredClone(job);
  await Promise.allSettled([saveImportPart(job,options),saveImportPart(stale,options)]).then(results => {
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  });
  while (job.state.status==='ready') await saveImportPart(job,options);
  assert.equal(job.state.savedCount,5*IMPORT_PART_ROWS-1);
  while (job.state.receiptCount) await undoImportPart(job.state,options);
  assert.equal((await modelAction('Person','findUnique',{where:{id:other}})).name,'Another writer');
});
test('a refused third write can resume or undo from its last confirmed part', async () => {
  const { job, options } = await review(5*IMPORT_PART_ROWS, 'refusal-');
  await saveImportPart(job,options);
  await saveImportPart(job,options);
  const refused = await saveImportPart(job, { ...options, prepare() { throw new ImportError('import.malformed'); } });
  assert.equal(refused.paused,true);
  assert.equal(refused.cursor,2*IMPORT_PART_ROWS);
  assert.equal(refused.receiptCount,2);
  while (job.state.receiptCount) await undoImportPart(job.state,options);
  assert.equal(await modelAction('Person','count',{where:{id:{startsWith:'refusal-'}}}),0);
});
test('a lost receipt acknowledgement leaves the claim pending and blocks further writes',async()=>{
  const {job,options}=await review(4,'unknown-');
  const cas=options.compareAndSet;
  options.compareAndSet=(rev,next)=>next.status==='saving' ? cas(rev,next) : Promise.reject(Error('receipt unavailable'));
  await assert.rejects(saveImportPart(job,options),/receipt unavailable/);
  assert.equal(job.state.status,'saving');
  await assert.rejects(saveImportPart(job,options),/import.saveUnconfirmed/);
  assert.equal(await modelAction('Person','count',{where:{id:{startsWith:'unknown-'}}}),4);
});
test('older hosts have unknown room, a real zero is kept, and a failed room read stays an error',async()=>{
  const key=Symbol.for('tellop.internalRecordsRoom');
  assert.equal((await roomToday()).addsLeft,null);
  try {
    globalThis[key]=async()=>({ day:'2026-12-01',addsLeft:0 });
    assert.equal((await roomToday()).addsLeft,0);
    globalThis[key]=async()=>{throw Error('offline')};
    await assert.rejects(roomToday(),/offline/);
  } finally {delete globalThis[key];}
});
