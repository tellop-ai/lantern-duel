# Wallet and payments in the page

> **About this file:** trimmed by Pathnomic Labs for the Tellop Stellar kit from Stellar's `stellar-dev-skill` (Apache-2.0, https://github.com/stellar/stellar-dev-skill) at commit `ceeb2f17a0fd1da3f47e28c6a73a026883020c09`: `skills/dapp/SKILL.md` (Goals, Recommended Dependencies, Wallet Integration: Varial, Transaction Building, Transaction Submission, Transaction UX Checklist). Upstream text is kept as written; lines that start **Kit note** or **Cut for this kit** are ours. Where this file and `AGENTS.md` differ, `AGENTS.md` wins.

> **Kit note:** the examples import `horizon`, `rpc` and `config` from `@/lib/stellar`, a file of upstream's own; this app's `lib/stellar/` has none of those names. Read the examples to learn what the network does, then call or extend `lib/stellar/` (AGENTS.md section 11).

> **Kit note:** the examples print with `console` and `throw` English errors; this app shows every expected state in words from `lib/i18n/locales/`, writes no error to the console for one, and its calls answer `{ ok: false, reason }` (AGENTS.md rule 3 and section 11).

Client-side development with `@stellar/stellar-sdk`, wallet connection, signing, and submitting transactions. Covers both classic Stellar operations and smart contract invocation from the browser or Node.js.

## Goals

> **Kit note:** in this app the single instance is `lib/stellar/`, and the wallet is Varial only (formerly Freighter: the same wallet and browser extension under a new name).

> **Kit note:** a person's action goes: build or prepare (`buildPayment`, `buildContribute`, `buildWithdraw`, `buildRefund`, or `prepareCall` for another contract), then `signWithWallet`, then send (`submitSigned` for a payment, `sendSigned` for the fundraiser, `sendCall` for another contract). `buildContribute`, `buildWithdraw`, `buildRefund` and `sendSigned` are the steps for Tellop's fundraiser, when the app has it. `lib/stellar/index.ts` says what each file there does (AGENTS.md section 11).

- Single SDK instance for the app (RPC/Horizon + transaction building)
- Varial wallet integration (or multi-wallet via Stellar Wallets Kit)
- Clean separation of client/server in Next.js
- Transaction sending with proper confirmation handling

## Recommended Dependencies

> **Kit note:** both packages this app needs are already installed: `@stellar/stellar-sdk` 16.4.1 and `@stellar/freighter-api` 6.0.1, the wallet's package under its name from before Varial, which works with Varial unchanged. Install nothing, `@stellar/varial-sdk` included (AGENTS.md rule 7).

> **Requires Node.js 22+.** As of SDK v16, Node 22 is the minimum (older Node produces an `EBADENGINE` warning). v16 also folded `@stellar/stellar-base` into `@stellar/stellar-sdk`, is ESM-first, and uses native `fetch` instead of axios. If you still import `@stellar/stellar-base` directly, switch the import to `@stellar/stellar-sdk` and uninstall the base package (keeping both breaks `instanceof` checks). See the [migration guide](https://stellar.github.io/js-stellar-sdk/guides/00-migration).

> **Cut for this kit:** the install commands: they name `@stellar/varial-sdk`, which this app has as `@stellar/freighter-api`, and a multi-wallet library this app does not have.

> **Sourcing:** SDK mechanics below (init, transaction building, contract invocation, submission, data fetching, error handling) track the official [JS SDK docs](https://stellar.github.io/js-stellar-sdk/) (which also publish [`llms.txt`](https://stellar.github.io/js-stellar-sdk/llms.txt) / [`llms-full.txt`](https://stellar.github.io/js-stellar-sdk/llms-full.txt) bundles for agents). Wallet integrations (Varial, Stellar Wallets Kit), passkey smart accounts, and the OpenZeppelin relayer are separate packages, not part of the JS SDK — verify those against their own upstream docs.

## Wallet Integration

> **Kit note:** `lib/stellar/freighter.ts` already does this (`freighterStatus()`, `connectWallet()`, `signWithWallet()`), stays silent inside Tellop's preview where no wallet can run, and checks the wallet is on the test network; call it rather than the wallet package.

> **Kit note:** the example imports these calls from `@stellar/varial-sdk`, the new name of the wallet's package. This app has the same calls in `@stellar/freighter-api`, which `lib/stellar/freighter.ts` uses; never install `@stellar/varial-sdk` (AGENTS.md rule 7).

### Varial (Primary Browser Wallet)
```typescript
// hooks/useVarial.ts
import { useState, useEffect, useCallback } from "react";
import {
  isConnected,
  getAddress,
  requestAccess,
  signTransaction,
  getNetwork,
} from "@stellar/varial-sdk";

export function useVarial() {
  const [connected, setConnected] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [network, setNetwork] = useState<string | null>(null);

  useEffect(() => {
    checkConnection();
  }, []);

  const checkConnection = async () => {
    const { isConnected: installed, error } = await isConnected();
    if (error || !installed) return;

    // getAddress returns address: "" until the app has been granted access,
    // so a non-empty address means we're already authorized.
    const { address: addr, error: addressError } = await getAddress();
    if (addressError || !addr) return;

    const { network: net, error: networkError } = await getNetwork();
    if (networkError) return;
    setConnected(true);
    setAddress(addr);
    setNetwork(net);
  };

  const connect = useCallback(async () => {
    const { isConnected: installed, error } = await isConnected();
    if (error || !installed) {
      throw new Error("Varial extension not installed");
    }

    // requestAccess prompts the user and returns the granted address.
    const { address: addr, error: accessError } = await requestAccess();
    if (accessError) throw new Error(accessError.message);

    const { network: net, error: networkError } = await getNetwork();
    if (networkError) throw new Error(networkError.message);
    setConnected(true);
    setAddress(addr);
    setNetwork(net);

    return addr;
  }, []);

  const disconnect = useCallback(() => {
    setConnected(false);
    setAddress(null);
    setNetwork(null);
  }, []);

  const sign = useCallback(
    async (xdr: string, networkPassphrase: string) => {
      if (!connected) throw new Error("Wallet not connected");
      const { signedTxXdr, error } = await signTransaction(xdr, {
        networkPassphrase,
      });
      if (error) throw new Error(error.message);
      return signedTxXdr;
    },
    [connected]
  );

  return { connected, address, network, connect, disconnect, sign };
}
```

> **Cut for this kit:** Stellar Wallets Kit, a multi-wallet library, and Blux, another library for wallets and contract calls (`@bluxcc/core`, `@bluxcc/react`): this app has neither (AGENTS.md rule 7).

## Transaction Building

> **Kit note:** `buildPayment()` in `lib/stellar/horizon.ts` builds this payment, for the test network only. Contract calls are in `contract-calls.md`.

### Basic Payment
```typescript
import * as StellarSdk from "@stellar/stellar-sdk";
import { horizon, config } from "@/lib/stellar";

export async function buildPaymentTx(
  sourceAddress: string,
  destinationAddress: string,
  amount: string,
  asset: StellarSdk.Asset = StellarSdk.Asset.native()
) {
  const account = await horizon.loadAccount(sourceAddress);

  const transaction = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: config.networkPassphrase,
  })
    .addOperation(
      StellarSdk.Operation.payment({
        destination: destinationAddress,
        asset: asset,
        amount: amount,
      })
    )
    .setTimeout(180)
    .build();

  return transaction.toXDR();
}
```

## Transaction Submission

> **Kit note:** `submitSigned()` (a payment, `lib/stellar/horizon.ts`), `sendSigned()` (Tellop's fundraiser, when the app has it, `lib/stellar/fundraiser.ts`) and `sendCall()` (another contract, `lib/stellar/contract.ts`) do this, wait a bounded time, and answer a reason instead of throwing.

> **Kit note:** `sendSigned()` sends once and never resends on its own: it waits on `PENDING` and `DUPLICATE`, answers `busy` for `TRY_AGAIN_LATER` (show it in words and let the person try again) and a refusal's reason for `ERROR`. Write no resending loop of your own.

### Submit and Wait for Confirmation
```typescript
import * as StellarSdk from "@stellar/stellar-sdk";
import { rpc, horizon, config } from "@/lib/stellar";

export async function submitTransaction(signedXdr: string) {
  const transaction = StellarSdk.TransactionBuilder.fromXDR(
    signedXdr,
    config.networkPassphrase
  );

  // For smart contract transactions, use RPC
  if (transaction.operations.some(op => op.type === "invokeHostFunction")) {
    return submitSorobanTransaction(signedXdr);
  }

  // For classic transactions, use Horizon
  return submitClassicTransaction(signedXdr);
}

async function submitSorobanTransaction(signedXdr: string) {
  const transaction = StellarSdk.TransactionBuilder.fromXDR(
    signedXdr,
    config.networkPassphrase
  ) as StellarSdk.Transaction;

  // status: "PENDING" | "DUPLICATE" | "TRY_AGAIN_LATER" | "ERROR"
  let response = await rpc.sendTransaction(transaction);

  // TRY_AGAIN_LATER: not queued. Usually this source account already has a
  // transaction in flight, so resending the same signed transaction is safe.
  // If the queue was full, stellar-core bans this exact transaction for 10
  // ledgers, so resends keep failing: rebuild and re-sign with a higher fee.
  for (let i = 0; response.status === "TRY_AGAIN_LATER" && i < 5; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    response = await rpc.sendTransaction(transaction);
  }

  if (response.status === "ERROR") {
    // errorResult is the parsed TransactionResult (raw RPC field: errorResultXdr)
    throw new Error("Transaction rejected", { cause: response.errorResult });
  }
  if (response.status === "TRY_AGAIN_LATER") {
    throw new Error("Not queued; rebuild with a higher fee or resubmit later");
  }

  // PENDING or DUPLICATE (already queued): poll for completion.
  // pollTransaction handles the retry loop (default 30 attempts, 1s apart;
  // tune with { attempts, sleepStrategy }) instead of a hand-rolled while
  // loop that can spin forever.
  const getResponse = await rpc.pollTransaction(response.hash);

  if (getResponse.status === "SUCCESS") {
    return {
      hash: response.hash,
      result: getResponse.returnValue,
    };
  }

  throw new Error(`Transaction failed: ${getResponse.status}`);
}

async function submitClassicTransaction(signedXdr: string) {
  const transaction = StellarSdk.TransactionBuilder.fromXDR(
    signedXdr,
    config.networkPassphrase
  ) as StellarSdk.Transaction;

  const response = await horizon.submitTransaction(transaction);
  return {
    hash: response.hash,
    ledger: response.ledger,
  };
}
```

## Transaction UX Checklist

> **Kit note:** the app's wallet card (`app/wallet-card.tsx`; in the fundraiser, `app/wallet-panel.tsx` and `app/wallet-actions.tsx`) follows this list. Every message is plain words from `lib/i18n/locales/` (never "transaction" or "XDR"), and a finished payment is shown as a Stellar Expert link outside the preview rather than its raw hash.

- [ ] Show loading state during wallet signing
- [ ] Display transaction hash immediately after submission
- [ ] Track confirmation status (pending → success/failed)
- [ ] Handle common errors with clear messages:
  - Wallet not connected
  - User rejected signing
  - Insufficient XLM for fees
  - Account not funded
  - Network mismatch (wallet on wrong network)
  - Transaction timeout/expired
- [ ] Prevent double-submission while processing
- [ ] Show destination and amount before signing

> **Cut for this kit:** `skills/dapp/react.md`'s ready-made components, its Blux ones included: they use plain buttons and fields, fixed colours and English words, which this app's rules refuse (AGENTS.md rules 5, 6 and 6a). `app/wallet-card.tsx` (in the fundraiser, `app/wallet-panel.tsx`) is this app's own version.
