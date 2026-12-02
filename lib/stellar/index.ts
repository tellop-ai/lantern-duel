/**
 * This app's Stellar library: Stellar's test network only.
 *
 *   network.ts     the test network's addresses, address and amount checks, explorer links
 *   freighter.ts   the person's Varial (formerly Freighter) wallet: status, connect, sign
 *   horizon.ts     a wallet's balances; building and sending a test money payment
 *   friendbot.ts   free test money for a wallet
 *   fundraiser.ts  the fundraising contract: read it; prepare, send and confirm a change
 *   contract.ts    any other contract this app published: read it; prepare and send a call
 *   deployment.ts  checks for `stellar/deployment.json`, `stellar/fundraiser.settings.json`
 *                  and each `stellar/contracts/<name>.json`
 *   server.ts      reads those files from disk (server code only; not exported here)
 *
 * A person's action goes: build (or prepare) → `signWithWallet` → send
 * (`submitSigned` for a payment, `sendSigned` for the fundraiser, `sendCall`
 * for any other contract). Every call answers `{ ok: true, ... }` or
 * `{ ok: false, reason }`, where `reason` is one of `STELLAR_PROBLEMS`; show
 * words for it from `lib/i18n/locales/`.
 *
 * The rules that keep a page working inside Tellop: never ask the network while
 * the page loads, except `readFundraiser` when a contract is published; read
 * balances only after the person has connected a wallet; and treat "no wallet",
 * "not connected" and "no test money yet" as ordinary states, never as errors
 * written to the console.
 */

export {
  MAX_STROOPS,
  NotTestnetError,
  STELLAR_PROBLEMS,
  STROOPS_PER_UNIT,
  TESTNET,
  TESTNET_PASSPHRASE,
  assertTestnet,
  balanceToStroops,
  explorerAccountUrl,
  explorerContractUrl,
  explorerTxUrl,
  formatTestMoney,
  isAccountAddress,
  isContractAddress,
  isTestnet,
  isTransactionHash,
  readSignedTransaction,
  resolveEndpoints,
  toStroops,
} from './network.ts';
export type { Endpoints, ResolvedEndpoints, SignedTransactionCheck, StellarProblem } from './network.ts';

export { connectWallet, freighterStatus, insideTellopPreview, signWithWallet } from './freighter.ts';
export type { ConnectResult, SignResult, WalletStatus } from './freighter.ts';

export { buildPayment, loadBalances, refusalFromCode, submitSigned } from './horizon.ts';
export type {
  BalancesResult,
  BuildResult,
  OtherBalance,
  PaymentRequest,
  RefusalReason,
  ResultCodes,
  SubmitResult,
} from './horizon.ts';

export { fundWithTestMoney } from './friendbot.ts';
export type { FundResult } from './friendbot.ts';

export {
  FUNDRAISER_ERRORS,
  READ_ONLY_SOURCE,
  buildContribute,
  buildRefund,
  buildWithdraw,
  fundraiserErrorName,
  readContribution,
  readFundraiser,
  sendSigned,
} from './fundraiser.ts';
export type {
  ContributeRequest,
  ContributionReading,
  FundraiserErrorName,
  FundraiserReading,
  FundraiserState,
  PreparedCall,
  RefundRequest,
  SendResult,
  WithdrawRequest,
} from './fundraiser.ts';

export { prepareCall, readContract, sendCall } from './contract.ts';
export type { ContractArgument, ContractReading, PreparedContractCall, SentCall } from './contract.ts';

export {
  DEPLOYMENT_FILE,
  MAX_FILE_BYTES,
  SETTINGS_FILE,
  SETTINGS_LIMITS,
  contractRecordPath,
  parseContractRecord,
  parseDeployment,
  parseSettings,
  readDeploymentText,
  readSettingsText,
} from './deployment.ts';
export type {
  ContractRecord,
  ContractRecordProblem,
  ContractRecordReading,
  Deployment,
  DeploymentProblem,
  DeploymentReading,
  Settings,
  SettingsProblem,
  SettingsReading,
} from './deployment.ts';
