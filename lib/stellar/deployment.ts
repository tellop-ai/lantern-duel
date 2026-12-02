/**
 * The files that describe this app's fundraiser and its other contracts, read
 * and checked.
 *
 *  - `stellar/deployment.json` is written by Tellop when the person publishes
 *    the fundraising contract from Tellop's Stellar page. Until then it does not
 *    exist, and the app shows its fundraiser as a preview ("not published yet").
 *    Never write or edit this file: Tellop owns it.
 *  - `stellar/fundraiser.settings.json` says what the next publish will set up:
 *    the goal, the end date and who receives the money. This one may be edited
 *    (the goal, the date, the beneficiary), and Tellop checks it again before it
 *    publishes. After publishing, the contract itself is the truth: read it with
 *    `readFundraiser`.
 *  - `stellar/contracts/<name>.json` records another contract the person
 *    published, the one in `contracts/<name>/`. Tellop owns it as it owns
 *    `stellar/deployment.json`. Call that contract through `contract.ts`.
 *  - `stellar/outside-contracts.json` names the contracts already on the test
 *    network that this app's own contracts use: a flat object of a name and a
 *    contract address, at most 16. It is the only place such an address is
 *    written; `loadOutsideContract(name)` answers one only while the whole list
 *    is good, and one wrong entry refuses every name. It refuses the same
 *    shapes and names by the same rules Tellop reads the list by, but it learns
 *    this app's own contracts from the app's files (the folders in `contracts/`
 *    and their records), where Tellop learns them from the last saved version
 *    and every address it published them at. So Tellop still refuses a list
 *    that names an address an own contract had before it was published again,
 *    or one whose record file is gone, and this check answers it.
 *
 * Each is checked field by field and key by key: a missing field, an extra
 * field or a value of the wrong shape means "not usable", with a reason, and
 * never a guess. The checks are pure functions of the parsed JSON, so they run
 * the same in the browser, on the server and in a check. Reading the files from
 * disk is in `server.ts`, which only server code may import.
 */

import { isAccountAddress, isContractAddress, isTransactionHash, toStroops } from './network.ts';

/** Where Tellop writes the published contract's details, from the project folder. */
export const DEPLOYMENT_FILE = 'stellar/deployment.json';

/** Where the fundraiser's settings live, from the project folder. */
export const SETTINGS_FILE = 'stellar/fundraiser.settings.json';

/** The largest file either reader accepts. Both are a few hundred bytes. */
export const MAX_FILE_BYTES = 64 * 1024;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactly(value: Record<string, unknown>, keys: readonly string[]): 'ok' | 'unexpected-keys' | 'missing-keys' {
  const present = Object.keys(value);
  if (present.some((key) => !keys.includes(key))) return 'unexpected-keys';
  if (keys.some((key) => !Object.hasOwn(value, key))) return 'missing-keys';
  return 'ok';
}

/** A moment in UTC, the way `Date.prototype.toISOString` writes it (milliseconds optional). */
const ISO_INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/;

/** A calendar date, `YYYY-MM-DD`. */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A moment with an explicit offset, `YYYY-MM-DDTHH:MM[:SS[.sss]](Z|+HH:MM|-HH:MM)`. */
const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/;

/** Whether year, month and day name a real day (so "2026-02-30" does not quietly become March). */
function realDay(year: string, month: string, day: string): boolean {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day)
  );
}

function instantMs(text: unknown): number | null {
  if (typeof text !== 'string') return null;
  const match = ISO_INSTANT.exec(text);
  if (match === null || !realDay(match[1], match[2], match[3])) return null;
  if (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

/* ------------------------------------------------------------------------ */
/* stellar/deployment.json                                                  */
/* ------------------------------------------------------------------------ */

export type Deployment = {
  readonly published: true;
  readonly network: 'testnet';
  /** The fundraising contract's address (`C...`). */
  readonly contractId: string;
  /** The app's own Stellar account, which published the contract (`G...`). */
  readonly accountAddress: string;
  /** SHA-256 of the exact contract program Tellop published. */
  readonly wasmSha256: string;
  /** When it was published (ISO 8601, UTC). */
  readonly publishedAt: string;
  /** The two changes that published it: uploading the program, and creating the contract. */
  readonly transactions: { readonly upload: string; readonly create: string };
};

export type DeploymentProblem =
  | 'missing'
  | 'too-large'
  | 'not-json'
  | 'not-an-object'
  | 'unexpected-keys'
  | 'missing-keys'
  | 'wrong-network'
  | 'bad-contract-id'
  | 'bad-account-address'
  | 'bad-wasm-hash'
  | 'bad-published-at'
  | 'bad-transactions';

export type DeploymentReading = Deployment | { readonly published: false; readonly reason: DeploymentProblem };

const DEPLOYMENT_KEYS = Object.freeze(['network', 'contractId', 'accountAddress', 'wasmSha256', 'publishedAt', 'transactions']);
const TRANSACTION_KEYS = Object.freeze(['upload', 'create']);

/** Checks the parsed contents of `stellar/deployment.json`. Anything but the exact shape is "not published". */
export function parseDeployment(value: unknown): DeploymentReading {
  const no = (reason: DeploymentProblem): DeploymentReading => ({ published: false, reason });
  if (!isPlainObject(value)) return no('not-an-object');
  const keys = hasExactly(value, DEPLOYMENT_KEYS);
  if (keys !== 'ok') return no(keys);
  if (value.network !== 'testnet') return no('wrong-network');
  if (!isContractAddress(value.contractId)) return no('bad-contract-id');
  if (!isAccountAddress(value.accountAddress)) return no('bad-account-address');
  if (!isTransactionHash(value.wasmSha256)) return no('bad-wasm-hash');
  if (instantMs(value.publishedAt) === null) return no('bad-published-at');
  const transactions = value.transactions;
  if (
    !isPlainObject(transactions) ||
    hasExactly(transactions, TRANSACTION_KEYS) !== 'ok' ||
    !isTransactionHash(transactions.upload) ||
    !isTransactionHash(transactions.create)
  ) {
    return no('bad-transactions');
  }
  return {
    published: true,
    network: 'testnet',
    contractId: value.contractId,
    accountAddress: value.accountAddress,
    wasmSha256: value.wasmSha256,
    publishedAt: value.publishedAt as string,
    transactions: { upload: transactions.upload, create: transactions.create },
  };
}

/** Checks the text of `stellar/deployment.json`; `null` or `undefined` means the file is not there. */
export function readDeploymentText(text: string | null | undefined): DeploymentReading {
  if (text === null || text === undefined) return { published: false, reason: 'missing' };
  if (text.length > MAX_FILE_BYTES) return { published: false, reason: 'too-large' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { published: false, reason: 'not-json' };
  }
  return parseDeployment(value);
}

/* ------------------------------------------------------------------------ */
/* stellar/contracts/<name>.json                                            */
/* ------------------------------------------------------------------------ */

/** A contract's folder name, Tellop's own rule: a lowercase letter first, then lowercase letters, digits or `-`, 40 at most. */
const CONTRACT_NAME = /^[a-z][a-z0-9-]{0,39}$/;

/**
 * Names of that shape Tellop still refuses: two that a plain object already
 * has, and the ones Tellop's save check refuses as a file name (a sign-in
 * file's, a device's, or the AI engine's own settings file's), so their record
 * could never be saved. The engine's name is spelled in two parts, as Tellop's
 * own save check spells it, so the kit never prints it.
 */
const REFUSED_CONTRACT_NAME = new RegExp(
  `^(?:constructor|prototype|con|prn|aux|nul|com[0-9]|lpt[0-9]|open${'code'})$|^(?:secrets?|credentials?)(?:-|$)|^service-account`,
);

/** Where the record of the contract in `contracts/<name>/` lives, from the project folder; `null` for a name no folder can have. */
export function contractRecordPath(name: unknown): string | null {
  const usable = typeof name === 'string' && CONTRACT_NAME.test(name) && !REFUSED_CONTRACT_NAME.test(name) &&
    // Tellop's Stellar page shows the name as words, so a contract the AI wrote never holds `tellop`, dashes aside.
    !name.split('-').join('').includes('tellop');
  return usable ? `stellar/contracts/${name}.json` : null;
}

export type ContractRecord = {
  readonly published: true;
  /** The contract's address (`C...`). */
  readonly contractId: string;
  /** When it was published (ISO 8601, UTC). */
  readonly publishedAt: string;
  /** SHA-256 of the exact contract program that was published. */
  readonly wasmSha256: string;
  /**
   * Whether this is the reviewed fundraiser's own build. A contract the AI wrote or changed is `false`.
   * The AI can write this file too, and no page shows a contract as checked: a page never reads `checked`.
   */
  readonly checked: boolean;
};

export type ContractRecordProblem =
  | 'bad-name'
  | 'missing'
  | 'too-large'
  | 'not-json'
  | 'not-an-object'
  | 'unexpected-keys'
  | 'missing-keys'
  | 'bad-contract-id'
  | 'bad-published-at'
  | 'bad-wasm-hash'
  | 'bad-checked';

export type ContractRecordReading = ContractRecord | { readonly published: false; readonly reason: ContractRecordProblem };

const CONTRACT_RECORD_KEYS = Object.freeze(['contractId', 'publishedAt', 'wasmSha256', 'checked']);

/**
 * Checks the text of one `stellar/contracts/<name>.json`; `null` or `undefined`
 * means the file is not there. Anything but the exact shape is "not published".
 */
export function parseContractRecord(text: string | null | undefined): ContractRecordReading {
  const no = (reason: ContractRecordProblem): ContractRecordReading => ({ published: false, reason });
  if (text === null || text === undefined) return no('missing');
  if (text.length > MAX_FILE_BYTES) return no('too-large');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return no('not-json');
  }
  if (!isPlainObject(value)) return no('not-an-object');
  const keys = hasExactly(value, CONTRACT_RECORD_KEYS);
  if (keys !== 'ok') return no(keys);
  if (!isContractAddress(value.contractId)) return no('bad-contract-id');
  if (instantMs(value.publishedAt) === null) return no('bad-published-at');
  if (!isTransactionHash(value.wasmSha256)) return no('bad-wasm-hash');
  if (typeof value.checked !== 'boolean') return no('bad-checked');
  return {
    published: true,
    contractId: value.contractId,
    publishedAt: value.publishedAt as string,
    wasmSha256: value.wasmSha256,
    checked: value.checked,
  };
}

/* ------------------------------------------------------------------------ */
/* stellar/outside-contracts.json                                           */
/* ------------------------------------------------------------------------ */

/** The list of contracts already on the test network that this app's own contracts use, from the project folder. */
export const OUTSIDE_CONTRACTS_FILE = 'stellar/outside-contracts.json';

/** The most names the list may hold. */
export const OUTSIDE_CONTRACTS_MOST = 16;

/** The largest list read, in bytes: sixteen names and their addresses take under 2 KB, so a longer file is no list. */
export const OUTSIDE_CONTRACTS_MAX_BYTES = 8192;

/** The test money's own contract on the test network: a value names it as it is, never through the list. */
export const TEST_MONEY_CONTRACT = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

/** The word a value names the app's own account by: never an outside contract. */
const APP_ACCOUNT_WORD = 'app-account';

const CONTRACT_SHAPE = /^C[A-Z2-7]{55}$/;

/**
 * Why the whole list is refused. The file: `link` (a link at its name or for
 * the `stellar` folder, or a second name for the same file), `not-a-file`,
 * `too-large`, `unreadable`, `not-json` (a byte-order mark or bytes that are not
 * UTF-8 among them), `not-an-object`. The list: `too-many`. A name: `tellop-name`,
 * `bad-name` (no contract folder could have it), `own-name` (one of this app's
 * own contracts). A value: `not-text`, `app-account`, `not-a-contract` (a wallet's
 * `G...` among them), `bad-checksum`, `test-money`, `own-id` (the address one of
 * this app's own contracts was published at), `same-address` (one address under
 * two names).
 */
export type OutsideContractsProblem =
  | 'link'
  | 'not-a-file'
  | 'too-large'
  | 'unreadable'
  | 'not-json'
  | 'not-an-object'
  | 'too-many'
  | 'tellop-name'
  | 'bad-name'
  | 'own-name'
  | 'not-text'
  | 'app-account'
  | 'not-a-contract'
  | 'bad-checksum'
  | 'test-money'
  | 'own-id'
  | 'same-address';

export type OutsideContract = { readonly name: string; readonly contractId: string };

export type OutsideContractsReading =
  | { readonly ok: true; readonly contracts: readonly OutsideContract[] }
  | { readonly ok: false; readonly reason: OutsideContractsProblem };

/** What this app already is, which no outside contract may be: its own contracts' names and addresses, and its account. */
export type OwnContractFacts = {
  readonly names: readonly string[];
  readonly ids: readonly string[];
  readonly account?: string | undefined;
};

/** One name of the list: its address, or why it has none (`not-listed`: a good list that does not name it). */
export type OutsideContractReading =
  | { readonly listed: true; readonly contractId: string }
  | { readonly listed: false; readonly reason: OutsideContractsProblem | 'not-listed' };

/**
 * Checks the text of `stellar/outside-contracts.json`; `null` or `undefined`
 * means there is no list, which names nothing. Every entry is checked, in the
 * file's order, before any name is answered: one wrong entry refuses the
 * whole list, with the first problem found.
 */
export function parseOutsideContracts(text: string | null | undefined, own: OwnContractFacts): OutsideContractsReading {
  const no = (reason: OutsideContractsProblem): OutsideContractsReading => ({ ok: false, reason });
  if (text === null || text === undefined) return { ok: true, contracts: [] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return no('not-json');
  }
  if (!isPlainObject(value)) return no('not-an-object');
  const entries = Object.entries(value);
  if (entries.length > OUTSIDE_CONTRACTS_MOST) return no('too-many');
  const contracts: OutsideContract[] = [];
  for (const [name, address] of entries) {
    if (name.split('-').join('').includes('tellop')) return no('tellop-name');
    if (contractRecordPath(name) === null) return no('bad-name');
    if (own.names.includes(name)) return no('own-name');
    if (typeof address !== 'string') return no('not-text');
    if (address === APP_ACCOUNT_WORD || (own.account !== undefined && address === own.account)) return no('app-account');
    if (!CONTRACT_SHAPE.test(address)) return no('not-a-contract');
    if (!isContractAddress(address)) return no('bad-checksum');
    if (address === TEST_MONEY_CONTRACT) return no('test-money');
    if (own.ids.includes(address)) return no('own-id');
    if (contracts.some((listed) => listed.contractId === address)) return no('same-address');
    contracts.push({ name, contractId: address });
  }
  contracts.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { ok: true, contracts };
}

/** One name's answer from a checked list. */
export function outsideContractIn(reading: OutsideContractsReading, name: string): OutsideContractReading {
  if (!reading.ok) return { listed: false, reason: reading.reason };
  const found = reading.contracts.find((contract) => contract.name === name);
  return found === undefined ? { listed: false, reason: 'not-listed' } : { listed: true, contractId: found.contractId };
}

/* ------------------------------------------------------------------------ */
/* stellar/fundraiser.settings.json                                         */
/* ------------------------------------------------------------------------ */

/**
 * The limits a settings file must stay within. Tellop applies the same limits
 * again before it publishes.
 */
export const SETTINGS_LIMITS = Object.freeze({
  /** The largest goal, in test money. */
  maxGoal: 1_000_000_000,
  /** How far ahead the end may be, in days from now. */
  maxDays: 90,
});

const DAY_MS = 24 * 60 * 60 * 1000;

export type Settings = {
  readonly ok: true;
  /** The goal, in test money, exactly as written in the file. */
  readonly goal: number;
  /** When the fundraiser ends, as an ISO 8601 moment in UTC. */
  readonly endsAt: string;
  /** The same moment in seconds since 1970 (UTC): what the contract is given. */
  readonly deadline: number;
  /** `app-account` (the app's own Stellar account receives the money) or a `G...` address. */
  readonly beneficiary: string;
};

export type SettingsProblem =
  | 'missing'
  | 'too-large'
  | 'not-json'
  | 'not-an-object'
  | 'unexpected-keys'
  | 'missing-keys'
  | 'bad-goal'
  | 'goal-too-large'
  | 'bad-end-date'
  | 'ends-in-past'
  | 'ends-too-late'
  | 'bad-beneficiary';

export type SettingsReading = Settings | { readonly ok: false; readonly reason: SettingsProblem };

const SETTINGS_KEYS = Object.freeze(['goal', 'endsAt', 'beneficiary']);

/**
 * When `endsAt` ends, in milliseconds since 1970, or `null` if it is not a date.
 *
 * A date alone ("2026-11-15") means the fundraiser runs through that whole day
 * in UTC: it ends at the next midnight, UTC. A moment needs its offset
 * ("2026-11-15T18:00:00Z", "2026-11-15T21:00+03:00").
 */
function endMs(text: unknown): number | null {
  if (typeof text !== 'string') return null;
  const date = ISO_DATE.exec(text);
  if (date !== null) {
    if (!realDay(date[1], date[2], date[3])) return null;
    return Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])) + DAY_MS;
  }
  const moment = ISO_DATE_TIME.exec(text);
  if (moment === null || !realDay(moment[1], moment[2], moment[3])) return null;
  if (Number(moment[4]) > 23 || Number(moment[5]) > 59 || Number(moment[6] ?? '0') > 59) return null;
  const offset = moment[8];
  if (offset !== 'Z' && (Number(offset.slice(1, 3)) > 23 || Number(offset.slice(4, 6)) > 59)) return null;
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Checks the parsed contents of `stellar/fundraiser.settings.json` against
 * `now` (for "the end is ahead, and at most 90 days ahead").
 *
 * The goal is a number of test money units, positive, with at most 7 decimals
 * and at most {@link SETTINGS_LIMITS}`.maxGoal`. The beneficiary is the word
 * `app-account` or a valid `G...` address.
 */
export function parseSettings(value: unknown, now: Date = new Date()): SettingsReading {
  const no = (reason: SettingsProblem): SettingsReading => ({ ok: false, reason });
  if (!isPlainObject(value)) return no('not-an-object');
  const keys = hasExactly(value, SETTINGS_KEYS);
  if (keys !== 'ok') return no(keys);
  const goal = value.goal;
  if (typeof goal !== 'number' || toStroops(goal) === null) return no('bad-goal');
  if (goal > SETTINGS_LIMITS.maxGoal) return no('goal-too-large');
  const ends = endMs(value.endsAt);
  if (ends === null) return no('bad-end-date');
  const nowMs = now.getTime();
  if (ends <= nowMs) return no('ends-in-past');
  if (ends > nowMs + SETTINGS_LIMITS.maxDays * DAY_MS) return no('ends-too-late');
  const beneficiary = value.beneficiary;
  if (beneficiary !== 'app-account' && !isAccountAddress(beneficiary)) return no('bad-beneficiary');
  return {
    ok: true,
    goal,
    endsAt: new Date(ends).toISOString(),
    deadline: Math.floor(ends / 1000),
    beneficiary: beneficiary as string,
  };
}

/** Checks the text of `stellar/fundraiser.settings.json`; `null` or `undefined` means the file is not there. */
export function readSettingsText(text: string | null | undefined, now: Date = new Date()): SettingsReading {
  if (text === null || text === undefined) return { ok: false, reason: 'missing' };
  if (text.length > MAX_FILE_BYTES) return { ok: false, reason: 'too-large' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-json' };
  }
  return parseSettings(value, now);
}
