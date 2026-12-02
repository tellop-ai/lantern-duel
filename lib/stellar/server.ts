/**
 * Reading this app's Stellar files from disk. **Server code only** (a server
 * component, a route handler, a check): it uses Node's file system, so a page
 * that runs in the browser must never import it, and `index.ts` does not
 * re-export it.
 *
 * `stellar/deployment.json` appears when the person publishes from Tellop, so a
 * page that shows it should read it on each request (for example with
 * `export const dynamic = 'force-dynamic'` on the page) rather than import it:
 * an import of a file that is not there yet stops the app from building. The
 * same holds for `stellar/contracts/<name>.json` ({@link loadContractRecord})
 * and `stellar/outside-contracts.json` ({@link loadOutsideContract}).
 */

/// <reference types="node" />
// (TypeScript 6 no longer loads Node's types by itself; this file is the one that needs them.)

import { constants } from 'node:fs';
import { lstat, open, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import {
  DEPLOYMENT_FILE,
  MAX_FILE_BYTES,
  OUTSIDE_CONTRACTS_FILE,
  OUTSIDE_CONTRACTS_MAX_BYTES,
  SETTINGS_FILE,
  contractRecordPath,
  outsideContractIn,
  parseContractRecord,
  parseOutsideContracts,
  readDeploymentText,
  readSettingsText,
} from './deployment.ts';
import type {
  ContractRecordReading,
  DeploymentReading,
  OutsideContractReading,
  OutsideContractsProblem,
  OutsideContractsReading,
  SettingsReading,
} from './deployment.ts';

type FileText = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'missing' } | { readonly kind: 'too-large' };

async function readSmallFile(file: string): Promise<FileText> {
  try {
    const info = await lstat(file);
    if (!info.isFile()) return { kind: 'missing' };
    if (info.size > MAX_FILE_BYTES) return { kind: 'too-large' };
    return { kind: 'text', text: await readFile(file, 'utf8') };
  } catch {
    return { kind: 'missing' };
  }
}

/** `stellar/deployment.json` under `projectRoot` (the folder the app runs from), checked. */
export async function loadDeployment(projectRoot: string = process.cwd()): Promise<DeploymentReading> {
  const file = await readSmallFile(path.join(projectRoot, DEPLOYMENT_FILE));
  if (file.kind === 'too-large') return { published: false, reason: 'too-large' };
  return readDeploymentText(file.kind === 'text' ? file.text : null);
}

/**
 * The record of the published contract in `contracts/<name>/` under
 * `projectRoot`, checked. A name no contract folder can have is `bad-name`, and
 * nothing is read for it.
 */
export async function loadContractRecord(name: string, projectRoot: string = process.cwd()): Promise<ContractRecordReading> {
  const relative = contractRecordPath(name);
  if (relative === null) return { published: false, reason: 'bad-name' };
  const file = await readSmallFile(path.join(projectRoot, relative));
  if (file.kind === 'too-large') return { published: false, reason: 'too-large' };
  return parseContractRecord(file.kind === 'text' ? file.text : null);
}

/** `stellar/fundraiser.settings.json` under `projectRoot`, checked against `now`. */
export async function loadSettings(projectRoot: string = process.cwd(), now: Date = new Date()): Promise<SettingsReading> {
  const file = await readSmallFile(path.join(projectRoot, SETTINGS_FILE));
  if (file.kind === 'too-large') return { ok: false, reason: 'too-large' };
  return readSettingsText(file.kind === 'text' ? file.text : null, now);
}

type ListText = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'absent' } | { readonly kind: 'refused'; readonly reason: OutsideContractsProblem };

/** Whether a file system answer means "nothing there". */
const isAbsent = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && ['ENOENT', 'ENOTDIR'].includes(String((error as { code?: unknown }).code));

/**
 * The outside list's words, read as strictly as Tellop reads them: one plain
 * file of one name, never through a link (at its name or for the `stellar`
 * folder) or a second name, at most {@link OUTSIDE_CONTRACTS_MAX_BYTES}, and
 * bytes that are exactly UTF-8 with no byte-order mark.
 */
async function readListText(projectRoot: string): Promise<ListText> {
  const refused = (reason: OutsideContractsProblem): ListText => ({ kind: 'refused', reason });
  const folder = path.join(projectRoot, path.dirname(OUTSIDE_CONTRACTS_FILE));
  const file = path.join(projectRoot, OUTSIDE_CONTRACTS_FILE);
  try {
    const held = await lstat(folder);
    if (held.isSymbolicLink()) return refused('link');
    if (!held.isDirectory()) return { kind: 'absent' };
  } catch (error) {
    return isAbsent(error) ? { kind: 'absent' } : refused('unreadable');
  }
  let info;
  try {
    info = await lstat(file);
  } catch (error) {
    return isAbsent(error) ? { kind: 'absent' } : refused('unreadable');
  }
  if (info.isSymbolicLink()) return refused('link');
  if (!info.isFile()) return refused('not-a-file');
  if (info.nlink > 1) return refused('link');
  if (info.size > OUTSIDE_CONTRACTS_MAX_BYTES) return refused('too-large');
  let bytes: Uint8Array;
  try {
    // Opened without following a link and without waiting on a pipe, then measured again on what was opened.
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev) return refused('link');
      if (opened.nlink > 1) return refused('link');
      if (opened.size > OUTSIDE_CONTRACTS_MAX_BYTES) return refused('too-large');
      // At most one byte past the cap, whatever the measure said: a file that grew since is refused, never read whole.
      const held = new Uint8Array(OUTSIDE_CONTRACTS_MAX_BYTES + 1);
      let filled = 0;
      for (;;) {
        const { bytesRead } = await handle.read(held, filled, held.byteLength - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
        if (filled === held.byteLength) break;
      }
      bytes = held.subarray(0, filled);
    } finally {
      await handle.close();
    }
  } catch {
    return refused('unreadable');
  }
  if (bytes.byteLength > OUTSIDE_CONTRACTS_MAX_BYTES) return refused('too-large');
  try {
    return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) };
  } catch {
    return refused('not-json');
  }
}

/** The names of this app's own contracts: each folder under `contracts/` that holds a `Cargo.toml`. */
async function ownContractNames(projectRoot: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(path.join(projectRoot, 'contracts'), { withFileTypes: true });
  } catch {
    return [];
  }
  const names: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      await lstat(path.join(projectRoot, 'contracts', entry.name, 'Cargo.toml'));
      names.push(entry.name);
    } catch {
      // No Cargo.toml: not a contract's folder.
    }
  }
  return names.sort();
}

/**
 * `stellar/outside-contracts.json` under `projectRoot`, checked as a whole
 * against what this app already is: its own contracts' names (the folders
 * under `contracts/`), the addresses their records hold, and the app's
 * account from `stellar/deployment.json`. These are the rules Tellop reads the
 * list by, but these facts are the app's files, not what Tellop knows: an
 * address an own contract had before it was published again, or one whose
 * record file is gone, Tellop refuses and this reads as an outside contract.
 */
export async function loadOutsideContracts(projectRoot: string = process.cwd()): Promise<OutsideContractsReading> {
  const list = await readListText(projectRoot);
  if (list.kind === 'refused') return { ok: false, reason: list.reason };
  const names = await ownContractNames(projectRoot);
  const ids: string[] = [];
  for (const name of names) {
    const record = await loadContractRecord(name, projectRoot);
    if (record.published) ids.push(record.contractId);
  }
  const deployment = await loadDeployment(projectRoot);
  if (deployment.published && names.includes('fundraiser')) ids.push(deployment.contractId);
  const account = deployment.published ? deployment.accountAddress : undefined;
  return parseOutsideContracts(list.kind === 'text' ? list.text : null, { names, ids, account });
}

/**
 * The address of the contract the outside list names `name`, a contract already
 * on the test network that this app did not write. It answers only while the
 * whole list is good: one wrong entry refuses every name, with the list's reason,
 * and a name the list does not hold is `not-listed`.
 */
export async function loadOutsideContract(name: string, projectRoot: string = process.cwd()): Promise<OutsideContractReading> {
  return outsideContractIn(await loadOutsideContracts(projectRoot), name);
}
