/**
 * Any other contract this app has, besides the fundraiser: reading from it, and
 * preparing and sending a call for the person's wallet to sign.
 *
 *  - {@link readContract} asks one of the contract's calls for its answer by
 *    *simulating* it, the way `readFundraiser` reads. Nothing is signed, nothing
 *    is changed and nothing costs anything.
 *  - {@link prepareCall} prepares a call for the connected wallet to sign: the
 *    network works out what it will touch and cost, and a refusal the contract
 *    would make is found here, before the person is asked to sign anything. So
 *    is a call that needs another wallet's signature besides the sender's, which
 *    no wallet here can give.
 *  - {@link sendCall} sends what the wallet signed and waits, for a bounded
 *    time, until the network says it went through or failed.
 *
 * The contract's address comes from its record, `stellar/contracts/<name>.json`
 * (`loadContractRecord(name)` in `server.ts`, on the server), by the name of its
 * folder in `contracts/`, or, for a contract this app did not write, from the
 * list `stellar/outside-contracts.json` (`loadOutsideContract(name)`, beside
 * it). Never write a contract's address into the code.
 *
 * A call's arguments are a short list of typed values ({@link ContractArgument}):
 * an address, a whole number (`i128`, `u64`, `u32`, from decimal text or a
 * `bigint`), `bool`, `string` or `symbol`. Each one is converted with the
 * Stellar SDK's own helpers; anything else is refused before the network is
 * asked, as `invalid-value` whatever its type: the fundraiser's
 * `invalid-address` words speak of a wallet, and an argument may be a contract.
 * Only the wallet that sends a call is `invalid-address`.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason }`, `reason` one of
 * `STELLAR_PROBLEMS`, as in `fundraiser.ts`, whose connection to the RPC service
 * these calls share. The fundraiser's words speak of the fundraiser, so where
 * its reasons would be wrong for another contract these calls have their own:
 *
 *  - `call-refused`: the contract itself said no. Its own number for the
 *    refusal is in `code`; show the app's own words for that number.
 *  - `no-such-call`: the contract at that address has no call by that name, or
 *    the name is not one a call can have: it is not the contract the app expects.
 *  - `contract-not-found`: no contract is at that address (the test network is
 *    reset from time to time; publishing again brings it back).
 *  - `contract-archived`: part of the contract's stored data must be restored
 *    before this call can go ahead.
 *  - `not-a-contract-address`: the address handed in is not a contract's.
 *  - `needs-another-signature`: the call asks another wallet to sign as well as
 *    the one sending it. The wallet signs only for itself, so the call could
 *    never go through: it is refused before the person signs or pays.
 */

import { Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';

import { READ_ONLY_SOURCE, call, connect, prepare, sendSigned, simulate } from './fundraiser.ts';
import { isRecord } from './http.ts';
import type { FundraiserErrorName, NetworkProblem, SendResult } from './fundraiser.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints } from './network.ts';

/* ------------------------------------------------------------------------ */
/* Arguments                                                                */
/* ------------------------------------------------------------------------ */

/** One argument of a contract call, with its type: the closed set this library converts. */
export type ContractArgument =
  | { readonly type: 'address'; readonly value: string }
  | { readonly type: 'i128' | 'u64' | 'u32'; readonly value: string | bigint }
  | { readonly type: 'bool'; readonly value: boolean }
  | { readonly type: 'string' | 'symbol'; readonly value: string };

/** The smallest and largest value of each whole-number type. `BigInt(...)`, not a literal: the kit targets ES2017. */
const WHOLE_RANGES: Readonly<Record<'i128' | 'u64' | 'u32', readonly [bigint, bigint]>> = Object.freeze({
  i128: [BigInt('-170141183460469231731687303715884105728'), BigInt('170141183460469231731687303715884105727')],
  u64: [BigInt(0), BigInt('18446744073709551615')],
  u32: [BigInt(0), BigInt(4_294_967_295)],
});

/** A whole number written in decimal: no sign but a leading `-`, no leading zero, at most 39 digits (an `i128`). */
const WHOLE_TEXT = /^(?:0|-?[1-9][0-9]{0,38})$/;

/** A symbol, and a call's name: letters, digits and `_`, at most 32 (the network's own limit). */
const SYMBOL_TEXT = /^[A-Za-z0-9_]{0,32}$/;

function wholeNumber(value: unknown, type: 'i128' | 'u64' | 'u32'): bigint | null {
  let whole: bigint;
  if (typeof value === 'bigint') whole = value;
  else if (typeof value === 'string' && WHOLE_TEXT.test(value)) whole = BigInt(value);
  else return null;
  const [smallest, largest] = WHOLE_RANGES[type];
  return whole < smallest || whole > largest ? null : whole;
}

/** The argument as the network's value, or `null` when it is not one of {@link ContractArgument}'s. */
function toScVal(type: unknown, value: unknown): xdr.ScVal | null {
  switch (type) {
    case 'address':
      return isAccountAddress(value) || isContractAddress(value) ? new Address(value).toScVal() : null;
    case 'i128':
    case 'u64':
    case 'u32': {
      const whole = wholeNumber(value, type);
      return whole === null ? null : nativeToScVal(whole, { type });
    }
    case 'bool':
      return typeof value === 'boolean' ? nativeToScVal(value) : null;
    case 'string':
      return typeof value === 'string' ? nativeToScVal(value, { type: 'string' }) : null;
    case 'symbol':
      return typeof value === 'string' && SYMBOL_TEXT.test(value) ? nativeToScVal(value, { type: 'symbol' }) : null;
    default:
      return null;
  }
}

type Converted = { readonly ok: true; readonly values: readonly xdr.ScVal[] } | { readonly ok: false; readonly reason: 'invalid-value' };

function toScVals(args: unknown): Converted {
  if (!Array.isArray(args)) return { ok: false, reason: 'invalid-value' };
  const values: xdr.ScVal[] = [];
  for (const argument of args) {
    const type = isRecord(argument) ? argument.type : undefined;
    let value: xdr.ScVal | null;
    try {
      value = isRecord(argument) ? toScVal(type, argument.value) : null;
    } catch {
      value = null; // A value the SDK's helpers cannot take is a refusal, never a thrown error.
    }
    if (value === null) return { ok: false, reason: 'invalid-value' };
    values.push(value);
  }
  return { ok: true, values };
}

function isCallName(method: unknown): method is string {
  return typeof method === 'string' && method.length > 0 && SYMBOL_TEXT.test(method);
}

/* ------------------------------------------------------------------------ */
/* Reasons                                                                  */
/* ------------------------------------------------------------------------ */

/** The reasons the fundraiser's helpers give whose words name the fundraiser, and the same reason for any contract. */
const FOR_ANY_CONTRACT = Object.freeze({
  'contract-missing': 'contract-not-found',
  'not-a-fundraiser': 'no-such-call',
  archived: 'contract-archived',
  'contract-refused': 'call-refused',
} as const);

type ForAnyContract<Reason> = Reason extends keyof typeof FOR_ANY_CONTRACT ? (typeof FOR_ANY_CONTRACT)[Reason] : Reason;

function forAnyContract<Reason extends string>(reason: Reason): ForAnyContract<Reason> {
  const renamed = Object.hasOwn(FOR_ANY_CONTRACT, reason) ? FOR_ANY_CONTRACT[reason as keyof typeof FOR_ANY_CONTRACT] : reason;
  return renamed as ForAnyContract<Reason>;
}

/* ------------------------------------------------------------------------ */
/* Reading                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * What the network can answer for any call. A numbered refusal belongs to the
 * contract that was called: the fundraiser's names for its numbers (and for the
 * test money contract's 10) mean nothing for another contract, so here every
 * numbered refusal is `call-refused`, with the number in `code`.
 */
type CallProblem = 'contract-not-found' | 'no-such-call' | 'call-refused' | NetworkProblem;

export type ContractReading =
  | {
      readonly ok: true;
      /**
       * The call's answer, as the Stellar SDK reads it (`scValToNative`): a
       * `bigint` for `i128` and `u64`, a number for `u32`, a `G...` or `C...`
       * text for an address, `null` for nothing. Check its shape before use.
       */
      readonly value: unknown;
    }
  | {
      readonly ok: false;
      readonly reason: 'not-a-contract-address' | 'invalid-value' | CallProblem;
      /** The contract's own number for its refusal, when it refused. */
      readonly code?: number;
    };

/** What the contract's call `method` answers for `args`, by one read-only simulation. */
export async function readContract(
  contractId: string,
  method: string,
  args: readonly ContractArgument[] = [],
  endpoints?: Endpoints,
): Promise<ContractReading> {
  if (!isContractAddress(contractId)) return { ok: false, reason: 'not-a-contract-address' };
  if (!isCallName(method)) return { ok: false, reason: 'no-such-call' };
  const converted = toScVals(args);
  if (!converted.ok) return converted;
  const { server } = connect(endpoints);
  const simulated = await simulate(server, call(contractId, READ_ONLY_SOURCE, '0', method, converted.values));
  if (!simulated.ok) {
    if (simulated.code !== undefined) return { ok: false, reason: 'call-refused', code: simulated.code };
    return { ok: false, reason: forAnyContract(simulated.reason) };
  }
  const returned = simulated.simulation.result?.retval;
  if (returned === undefined) return { ok: false, reason: 'unexpected-answer' };
  try {
    return { ok: true, value: scValToNative(returned) };
  } catch {
    return { ok: false, reason: 'unexpected-answer' };
  }
}

/* ------------------------------------------------------------------------ */
/* Preparing and sending a call                                             */
/* ------------------------------------------------------------------------ */

export type PreparedContractCall =
  | {
      readonly ok: true;
      /** The prepared call, unsigned. Hand it to `signWithWallet`, then to {@link sendCall}. */
      readonly xdr: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'not-a-contract-address'
        | 'invalid-address'
        | 'invalid-value'
        | 'not-funded'
        | 'contract-archived'
        | 'needs-another-signature'
        | CallProblem;
      /** The contract's own number for its refusal, when it refused. */
      readonly code?: number;
    };

/**
 * Whether a prepared call asks anyone but its sender to sign. The network gives
 * the sender's own signature as the source account's (`sorobanCredentialsSourceAccount`);
 * any other entry is another address's, which the wallet cannot sign for.
 */
function needsAnotherSignature(preparedXdr: string): boolean {
  const envelope = xdr.TransactionEnvelope.fromXDR(preparedXdr, 'base64');
  const sourceAccount = xdr.SorobanCredentialsType.sorobanCredentialsSourceAccount().value;
  return envelope.v1().tx().operations().some((operation) =>
    operation.body().invokeHostFunctionOp().auth().some((entry) => entry.credentials().switch().value !== sourceAccount),
  );
}

/**
 * Prepares the contract's call `method` with `args`, sent from the connected
 * wallet `sourceAddress` (`G...`), which signs it and pays the network's small
 * fee. A call that needs any other wallet's signature is `needs-another-signature`.
 */
export async function prepareCall(
  contractId: string,
  method: string,
  args: readonly ContractArgument[],
  sourceAddress: string,
  endpoints?: Endpoints,
): Promise<PreparedContractCall> {
  if (!isContractAddress(contractId)) return { ok: false, reason: 'not-a-contract-address' };
  if (!isAccountAddress(sourceAddress)) return { ok: false, reason: 'invalid-address' };
  if (!isCallName(method)) return { ok: false, reason: 'no-such-call' };
  const converted = toScVals(args);
  if (!converted.ok) return converted;
  const prepared = await prepare(endpoints, contractId, sourceAddress, method, converted.values);
  if (prepared.ok) {
    try {
      return needsAnotherSignature(prepared.xdr) ? { ok: false, reason: 'needs-another-signature' } : prepared;
    } catch {
      return { ok: false, reason: 'unexpected-answer' };
    }
  }
  if (prepared.code !== undefined) return { ok: false, reason: 'call-refused', code: prepared.code };
  return { ok: false, reason: forAnyContract(prepared.reason) };
}

type SendFailure = Extract<SendResult, { readonly ok: false }>;
type UnnumberedReason = Exclude<SendFailure['reason'], FundraiserErrorName>;
type SentFailureReason = ForAnyContract<UnnumberedReason>;

/** {@link sendSigned}'s answer, with no reason that speaks of the fundraiser. */
export type SentCall =
  | Extract<SendResult, { readonly ok: true }>
  | (Omit<SendFailure, 'reason'> & { readonly reason: SentFailureReason });

/**
 * Sends a call the wallet signed, with `sendSigned`, and names a refusal for
 * any contract: a numbered refusal is `call-refused`, with its number in
 * `code`, and a reason whose words name the fundraiser is this library's own.
 * Everything else is exactly `sendSigned`'s answer.
 */
export async function sendCall(signedXdr: string, endpoints?: Endpoints): Promise<SentCall> {
  const sent = await sendSigned(signedXdr, endpoints);
  if (sent.ok) return sent;
  if (sent.code !== undefined) return { ...sent, reason: 'call-refused' };
  // `sendSigned` gives one of the fundraiser's names only with a number, so none is left here.
  return { ...sent, reason: forAnyContract(sent.reason as UnnumberedReason) };
}
