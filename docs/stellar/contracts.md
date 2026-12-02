# Writing this app's own contracts

> **About this file:** written by Pathnomic Labs for the Tellop Stellar kit, not trimmed from Stellar's skills. It holds Tellop's rules for the contracts in this project: when to write one, where they live, their files, the crates they may use, what Tellop refuses, who may call them, the values each is given when it is published, connecting them to each other and to contracts already on the test network, publishing them, and calling them from the page. Where this file and `AGENTS.md` differ, `AGENTS.md` wins.

## When to write one

- **First ask whether the app needs a contract at all.** What only the app itself keeps belongs in its own data (`lib/data/`, `AGENTS.md` rule 1), never on Stellar. A contract is for what many wallets share, or test money moved by rules nobody can change once it is published: a shop, a subscription charged when someone presses or paid ahead (a contract never acts on its own, only when it is called), a token, a collectible, badges, a vote, a vault, a fundraiser.
- **One contract for each separate job.** A token and the shop that sells it are two contracts, each in its own folder, connected through the values they are published with (below).
- **Tellop's fundraiser, when the app has it**, is `contracts/fundraiser/`: it collects test XLM towards a goal by an end date, and gives it back if the goal is missed. A new app starts with no contract: an app has the fundraiser only as a copy of the fundraiser from Tellop's Stellar app store. Tellop builds, tests, counts and publishes it like every other contract of the app, alone or beside others, with the same one press.
- **Change `contracts/fundraiser/` only when the person asks for a change to how the fundraiser works**, and never into another kind of contract: write a new one beside it, under another name. Changed or not, it keeps its constructor's inputs as they are and `stellar/fundraiser.settings.json`, or Tellop publishes none of the app's contracts.
- **Tellop does not check what a contract does.** It builds each one and runs its tests, but nobody reviews the code you write. Never write on a page or tell the person that a contract is checked, reviewed or safe.

## Where they live

- **At most eight contracts of the app's own.** For more, for a folder whose name Tellop refuses, or for two names that differ only in case, Tellop refuses them all: it builds and publishes none until the folders are right.
- **One contract in one folder, `contracts/<name>/`.** The name is lowercase letters, digits and `-`, starts with a letter and has at most 40 characters (`^[a-z][a-z0-9-]{0,39}$`), for example `badges` or `class-vote`. **The name `fundraiser` is kept for Tellop's store fundraiser:** never name a contract you write `fundraiser`. A project that has `contracts/fundraiser/` keeps its constructor's inputs and `stellar/fundraiser.settings.json`: Tellop reads its values only from that file. Never use one of the names Tellop refuses either:
  - `constructor` or `prototype`;
  - a name that starts with `secret`, `credential` or `service-account`, or a device name (`con`, `aux`, `nul`, `prn`, `com0` to `com9`, `lpt0` to `lpt9`): you may not read or write a settings file in a folder whose name starts with `secret` or `credential` (`contracts/secretary/Cargo.toml` is one), and Tellop's save check refuses a file named after `service-account` or a device, so the contract could never be written, or its values and record saved;
  - a name that holds `tellop`, its dashes aside (`tellop-badges`, `tel-lop`, `checked-by-tellop`): the person sees the contract's name on Tellop's Stellar page, and a contract you write never reads as Tellop's own.
- **The name is how Tellop and the app know the contract.** Its values for publishing are `stellar/contracts/<name>.values.json` (below), and once it is published Tellop writes its record, `stellar/contracts/<name>.json`.
- **Never a contract inside another's folder, and never two joined.** Each `Cargo.toml` has its own empty `[workspace]`, so it never joins a Cargo workspace above it. Each contract builds alone, from its own folder: Tellop builds them one after another, by name.

## Its files

Tellop reads only these files of a contract, from the project's last saved version. Every other file in the folder is left out of the build, so the contract can never read it.

| File | What it holds |
|---|---|
| `Cargo.toml` | The contract's description and dependencies: start from the example below (or from `contracts/fundraiser/`'s, when the app has it), then follow the rules below |
| `src/lib.rs` | The contract, starting `#![no_std]`, with `#[cfg(test)] mod test;` |
| `src/test.rs` | Its tests. Required: Tellop runs them after every change, and a failing test fails the change |
| `rust-toolchain.toml` | Left out, or copied byte for byte from `contracts/fundraiser/` when the app has it: Tellop refuses any other. Never write one yourself |
| `.gitignore` | The one line `target/`: it keeps the local build folder out of every version |
| `Cargo.lock` | Optional. Leave it out rather than write one by hand: Tellop works it out from the allowed crates |

- More `.rs` files may go under `src/`, in folders under it too, each named with letters, digits, `_` and `-`, starting with a letter, a digit or `_`.
- In a contract's folder, a `README.md`, a data file or a picture never reaches the build.

Tellop refuses the whole contract, and builds nothing, for any of these in its folder:

- **A link or another project:** a link (symlink) anywhere in it, a folder with its own Git history, or the contract's folder itself saved as a link.
- **A name it cannot read:** any file or folder name with a control or invisible character, or bytes that are not UTF-8, even a file that never reaches the build.
- **Two names that differ only in case** among the files above (`src/Util.rs` and `src/util.rs`).
- **A file that is not text:** one of the files above that is not UTF-8, or a `.rs` file that does not read as Rust (a string or a comment never closed).
- **A `build.rs`** anywhere, a program Cargo would build beside the contract (`src/main.rs` or a folder `src/bin/`, in any case), or a folder named `target` (in any case) under `src/`.
- **Too much:** more than 64 of the files above, one over 256 KB, or over 1 MB in all.

## `Cargo.toml`

Start from this example (or from `contracts/fundraiser/Cargo.toml`, when the app has it). Change the package's `name` to exactly the folder's name, its `description`, and the dependencies:

```toml
[package]
name = "badges"
version = "1.0.0"
edition = "2021"
rust-version = "1.98.1"
publish = false
license = "Apache-2.0"
description = "Badges the owner gives to wallets, a limited number in all."

# Its own workspace root, so it never joins a Cargo workspace above it.
[workspace]

[lib]
crate-type = ["cdylib"]
doctest = false

[dependencies]
soroban-sdk = "=26.1.1"
stellar-access = "=0.7.2"
stellar-macros = "=0.7.2"

[dev-dependencies]
soroban-sdk = { version = "=26.1.1", features = ["testutils"] }

[profile.release]
opt-level = "z"
overflow-checks = true
debug = 0
strip = "symbols"
debug-assertions = false
panic = "abort"
codegen-units = 1
lto = true
```

Tellop refuses the contract, and builds nothing, unless `Cargo.toml` keeps to these rules:

- **Plain TOML only:** one-line strings, whole numbers in decimal, `true` and `false`, lists of strings and one-line `{ … }` tables. Never a multi-line string (`"""` or `'''`), a number with a fraction, a date, a byte-order mark, a control character other than a tab, or a key or a table written twice.
- **Only these tables:** `[package]`, `[lib]`, `[dependencies]`, `[dev-dependencies]`, `[features]`, `[profile.release]`, `[profile.dev]`, `[profile.test]` and an empty `[workspace]`. Never `[build-dependencies]`, `[patch]`, `[replace]`, `[target.…]`, any `[[…]]` (`[[bin]]`, `[[test]]`, `[[example]]`, `[[bench]]`), or another profile such as `[profile.release-with-logs]`.
- **`[package]` keys only:** `name`, `version`, `edition`, `rust-version`, `publish`, `license`, `description`, `authors`, `keywords`, `categories`, `repository`, `homepage`, `documentation`, `resolver`, each a string, a number, `true`, `false` or a list of strings. Never `build`, `links`, `workspace` or `[package.metadata.…]`.
- **`name` is exactly the folder's name** (`contracts/badges/` has `name = "badges"`), **and `edition` is exactly `"2021"`**.
- **`[features]`:** each feature a list of strings.
- **`[lib]` is required**, with `crate-type = ["cdylib"]` (or `["cdylib", "rlib"]`) and `doctest = false`. The only other keys are `test` and `bench`, each `true` or `false`. Never `proc-macro`, `path` or `harness`.
- **Every dependency is an allowed crate at its exact version** (below), written `"=26.1.1"` or as a table whose `version` is required and whose only other keys are `features`, `default-features` and `optional`. Never `path`, `git`, `registry`, `package` (a renamed crate) or `workspace = true`.
- **A profile sets only** `opt-level`, `debug`, `strip`, `debug-assertions`, `overflow-checks`, `lto`, `panic`, `incremental`, `codegen-units`, `rpath` or `split-debuginfo`, never to a list or a table.

Keep the example's `[profile.release]` as it is, and `soroban-sdk` with `features = ["testutils"]` in `[dev-dependencies]`, as the example has it: the tests need it.

## The allowed crates

These eight are the only crates a contract may name in `[dependencies]` and `[dev-dependencies]`, each at exactly this version; never a crate that one of them uses itself. Tellop keeps a copy of each on the person's Mac and builds with no network, so a crate outside this list, or another version, cannot be found.

| Crate | Version | What it gives |
|---|---|---|
| `soroban-sdk` | `=26.1.1` | The contract itself: `#[contract]`, `#[contractimpl]`, storage, events, addresses, the test money's client (`token`). In `[dev-dependencies]` again with `features = ["testutils"]` for the tests |
| `stellar-access` | `=0.7.2` | OpenZeppelin: one owner (`ownable`), roles (`access_control`), handing either to someone else (`role_transfer`) |
| `stellar-macros` | `=0.7.2` | OpenZeppelin: `#[only_owner]`, `#[only_admin]`, `#[only_role]`, `#[only_any_role]`, `#[has_role]`, `#[has_any_role]`, `#[when_not_paused]`, `#[when_paused]` |
| `stellar-contract-utils` | `=0.7.2` | OpenZeppelin: `pausable`, `merkle_distributor`, `math`, `crypto` (and `upgradeable`, which a contract here never uses: below) |
| `stellar-tokens` | `=0.7.2` | OpenZeppelin: tokens, `fungible` (with `burnable`, `capped`, `allowlist`, `blocklist`, `votes`), `non_fungible`, `vault`, `rwa` |
| `stellar-governance` | `=0.7.2` | OpenZeppelin: `governor`, `timelock`, `votes` |
| `stellar-accounts` | `=0.7.3` | OpenZeppelin: smart accounts, their policies and verifiers |
| `stellar-fee-abstraction` | `=0.7.2` | OpenZeppelin: paying the network's fee in another token |

**Prefer OpenZeppelin's building blocks to your own** for an owner, roles, a pause switch or a token: they are written for exactly this and used by many contracts. Tellop's fundraiser uses `ownable`, `#[only_owner]` and `pausable`.

## Never

- **No `build.rs`**, no `[build-dependencies]`, no `proc-macro`, no `[patch]` or `[replace]`, no `path`, `git` or `registry` dependency, no crate outside the allowed set.
- **No file named outside the contract.** `include!`, `include_str!` and `include_bytes!` each take one plain string, never one a macro builds (`concat!`). That string, a `#[path = "…"]` and a macro's `file = "…"` never start with `/` and never hold `..` or `\`, and only the files above reach the build. Never `contractimport!` or `contractfile!`, in any spelling (a path before it, a space before `!`, a `use … as` rename): Tellop refuses a `.rs` file that names either outside a comment or a string. To call another contract, describe its calls with a `#[contractclient]` trait (below).
- **No contract address in any `.rs` file**, not in a comment, a string or a test: a `C` and 55 more capital letters or digits 2 to 7 anywhere in the text, or a string that reads as one once its escapes are read, refuses the contract. The test money's contract is no exception. A contract learns another's address only from the values it is published with (below).
- **No `env!` or `option_env!`**, no `env` renamed (`use core::env as …`), and `option_env` never named at all: the build's surroundings never become part of the contract.
- **No macro of the contract's own** (`macro_rules!`), and `include`, `include_str` and `include_bytes` written only as their own call, never renamed or handed to a macro: a macro could call them where Tellop cannot see. The allowed crates' own macros (`#[only_owner]`, `panic_with_error!`) are fine.
- **No secret, key or recovery phrase in any file**, and no value that looks like one. Tellop's save check reads a contract's files as it reads every file, and one refusal stops every save of the project (`AGENTS.md` section 11).
- **The test network only.** Never an address, a setting or a passphrase for the main network.
- **A published contract never changes.** Never a call that replaces the contract's own program: a change is published again as a new contract. Tellop refuses a `.rs` file that names `update_current_contract_wasm` or OpenZeppelin's `upgradeable` anywhere outside a comment or a string, even as a variable's name.
- **Every storage key carries the app's own word**: `BadgeLimit`, `BadgesGiven`, `Badge(Address)`, never a bare `Limit`. A `#[contracttype]` key is stored by its name, and OpenZeppelin's parts keep their records the same way, so a key named like one of theirs overwrites it. Their names in these crates:
  - owner and roles: `Owner`, `PendingOwner`, `Admin`, `PendingAdmin`, `RoleAdmin`, `HasRole`, `RoleAccounts`, `RoleAccountsCount`, `ExistingRoles`;
  - pause, upgrade and claims: `Paused`, `SchemaVersion`, `Root`, `Claimed`;
  - tokens: `Meta`, `TotalSupply`, `Balance`, `Allowance`, `Cap`, `Allowed`, `Blocked`, `Sac`, `Approval`, `ApprovalForAll`, `Metadata`, `OwnerTokens`, `OwnerTokensIndex`, `GlobalTokens`, `GlobalTokensIndex`, `OwnershipBucket`, `BurnedToken`, `DefaultRoyalty`, `TokenRoyalty`, `TokenIdCounter`, `AssetAddress`, `VirtualDecimalsOffset`;
  - votes and governance: `Delegatee`, `NumCheckpoints`, `DelegateCheckpoint`, `NumTotalSupplyCheckpoints`, `TotalSupplyCheckpoint`, `VotingUnits`, `Name`, `Version`, `VotingDelay`, `VotingPeriod`, `ProposalThreshold`, `Proposal`, `NumQuorumCheckpoints`, `QuorumCheckpoint`, `ProposalVote`, `HasVoted`, `TokenContract`, `MinDelay`, `OperationLedger`;
  - fees and smart accounts: `Count`, `Token`, `TokenIndex`, `ContextRuleData`, `NextId`, `SignerData`, `SignerLookup`, `NextSignerId`, `PolicyData`, `PolicyLookup`, `NextPolicyId`, `AccountContext`;
  - real-world assets (`rwa`): `AddressFrozen`, `FrozenTokens`, `Compliance`, `OnchainId`, `IdentityVerifier`, `HookModules`, `HooksVerified`, `Registry`, `Identity`, `IdentityProfile`, `RecoveredTo`, `ClaimTopics`, `TrustedIssuers`, `IssuerClaimTopics`, `ClaimTopicIssuers`, `Claim`, `ClaimsByTopic`, `Topics`, `Pairs`, `RevokedClaim`, `ClaimNonce`, `ClaimTopicsAndIssuers`, `IdentityRegistryStorage`, `Index`, `Bucket`, `TokenBucket`, `TotalCount`.

## Who may call it

- **An owner or admin is a wallet address given when the contract is published**: in practice the person's own wallet, so they can call the owner's calls from the app in their own browser, signing in Varial. Never the app's own account (`"app-account"`): it only publishes, and never signs a call.
- **The constructor only checks and stores its values.** It runs once, as the app's account publishes the contract: it never asks anyone to sign (`require_auth`) and never moves money. It sets an owner, an admin or a role only with OpenZeppelin's setters that need no signature: `ownable::set_owner`, `access_control::set_admin` and `access_control::grant_role_no_auth`, never `grant_role`. Tellop's publish signs for the creation and nothing else, so a constructor that needs more cannot be published.
- **Every change checks who asked**, with `require_auth()` on the address that acts, or OpenZeppelin's `#[only_owner]` or `#[only_role]`. A call anyone may make says so in its comment.
- **The address that acts is the wallet that sends the call.** No call may need another wallet's signature, a second person's or a contract's: the app can ask only the connected wallet to sign, so `prepareCall` answers `needs-another-signature` before the person signs.
- **A contract that calls another authorizes its own call.** When the shop calls `coins`, and `coins` asks for its minter's `require_auth()`, the shop being that minter is the authorization: the wallet that called the shop still signs alone.

## The values given when it is published

- **Where the app has `contracts/fundraiser/`, the fundraiser keeps `stellar/fundraiser.settings.json`** and its rules (`AGENTS.md` section 11), changed or not.
- **Any other contract's values are its constructor's inputs**, `pub fn __constructor(e: &Env, …)`, after the `Env`: at most 16, each an `Address`, `i128`, `u64`, `u32`, `bool`, `String`, `Symbol` or `Bytes`. Never a list, a map or a struct.
- **They live in `stellar/contracts/<name>.values.json`**: a flat JSON object, each key a constructor input's name exactly as written in the constructor, one key for every input and no other, each value
  - an `Address`: `"G…"` (a wallet), `"contract:<name>"` (another contract of the app's own, below), `"C…"` (the test money's contract, or a contract the outside list names, below), or `"app-account"` for the app's own account. `"app-account"` fits only a receiver of money, like a fundraiser's beneficiary, never an owner, an admin or a role: the app's account signs only publishes, so such a role could never act. The test money's own contract on the test network is `"CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"`;
  - an `i128`, `u64` or `u32`: the whole number as decimal text in quotes, `"100"`: no `+`, no leading zero, a `-` only for an `i128`, and inside the kind's range;
  - a `bool`: JSON's `true` or `false`, without quotes;
  - a `String`: plain text, at most 512 bytes, with no control or invisible character (a line break is one). A contract's address inside it meets the same rules as an `Address` value;
  - a `Symbol`: 1 to 32 letters, digits or `_`;
  - a `Bytes`: lowercase hex text, two digits for each byte, at most 256 bytes, `"00ff"`.
- **A value only the person knows**, such as their own wallet's address as the owner, is `""`: tell the person, in plain words, that they fill it in on Tellop's Stellar page before publishing. The person can change every value there, with no AI. Tellop checks each value against the built contract's own inputs before it publishes.
- **`""` always means "not given yet"**, for every kind, and Tellop publishes nothing while one is left. So an empty `String` or `Bytes` value cannot be given: give the constructor such an input only for a value that is never empty.
- **Name each input for what it holds** (`owner`, `limit`, `ends_at`, `money_contract`): letters, digits and `_`, at most 30 characters, never a name that ends in `token`, `secret`, `password`, `auth` or `key` (`AGENTS.md` section 11).
- **The values are fixed into the contract when it is published.** A change afterwards reaches no contract already published; publishing again makes a new one.

```json
{
  "owner": "",
  "limit": "100"
}
```

## Connecting contracts

- **A contract that calls another describes it with a `#[contractclient]` trait**: only the calls it makes, each with exactly the other contract's name and inputs. It keeps the other's address from its own constructor, and calls it with the client the trait makes.
- **Its tests call a stand-in**: a small `#[contract]` in its own `src/test.rs` that answers the trait as the real contract does. A contract is tested alone, so a trait that differs from the real contract shows first on the test network: copy each call's name and inputs exactly.

```rust
// contracts/shop/src/lib.rs: the one call of `contracts/coins/` the shop makes,
// with exactly its name and inputs.
#[contractclient(name = "CoinsClient")]
pub trait Coins {
    fn mint(e: Env, to: Address, amount: i128);
}

// In one of the shop's calls, with the address its constructor stored:
CoinsClient::new(e, &coins).mint(&buyer, &amount);
```

```rust
// contracts/shop/src/test.rs: a stand-in that answers the trait as `coins` does.
#[contract]
pub struct StandInCoins;

#[contractimpl]
impl StandInCoins {
    pub fn mint(_e: Env, _to: Address, _amount: i128) {}
}
```

- **Another contract of the app's own is named in the values as `"contract:<name>"`**, for an `Address` input only: Tellop gives that input the contract's address when it publishes. Never the contract's own name, and never a name that is not one of the app's contracts. Two contracts may name each other, such as a `coins` token whose minter is the `shop` (`"minter": "contract:shop"`) and the shop that sells the coins (`"coins": "contract:coins"`): Tellop works out both addresses before it publishes either.
- **Never an own contract's address as a `"C…"` value**, even one copied from its record: name it `"contract:<name>"`, or Tellop refuses the values.
- **A contract already on the test network**, one this app did not write, is named once, in `stellar/outside-contracts.json`: a flat JSON object of a name and that contract's `"C…"` address, `{ "price-feed": "C…" }`. Its name keeps the contract-name rule above and is never one of the app's own contracts' names; at most 16. That list is the only place its address is written: a value gives the address itself, and it must be one the list holds.
- **One wrong entry and Tellop reads none of the list**, so no value may name any of its addresses: more than 16 names, a name the rule refuses, a value that is not a contract's address with a good checksum (a `"G…"` too), `"app-account"`, the test money's contract (a value names it as it is), an address one of the app's own contracts has or had, one address under two names, a link, a byte-order mark, or a file over 8,192 bytes.
- **Tellop cannot check an outside contract.** Before the person publishes, Tellop shows each one the list names, with its name and address. It can change, or be gone after Stellar resets the test network, so a page shows its absence as an ordinary state.

## Building, testing and publishing

- **You write the files; Tellop does the rest.** Never run `cargo` or any Stellar tool, never ask the person to, and never write or change `stellar/contracts/<name>.json`: Tellop writes it after a publish.
- **After every change to `contracts/`, Tellop builds each changed contract and runs all its tests**, one contract after another, on the person's Mac, from the last saved version, with no network. A build that does not compile, or a test that fails, fails the change, and you get the first errors back to repair.
- **The person publishes from Tellop's Stellar page**, to the test network only. One Publish publishes every contract of the app's own, each contract another names before the one that names it, and two that name each other together, by name. After a change, Publish again publishes each changed contract and every contract that names one published again, until no other names one: a contract published again is a new contract with a new address and none of its stored data, which those that name it must be given.
- **One publish spends at most 100 test XLM** on the network's fees, and starts only while the app's own account holds that much. The app's own account pays and creates each contract.

## Its tests

`src/test.rs` holds a test for each call the contract has: the ordinary use, each refusal, a caller who may not, and each limit exactly on it and one on each side (`AGENTS.md` rule 9). A test reaches no network and reads no file.

- `Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false })`, so a test writes no snapshot files.
- `e.register(Badges, BadgesArgs::__constructor(&owner, &limit))` publishes the contract inside the test with its values; `BadgesClient::new(&e, &id)` calls it.
- **Register before `e.mock_all_auths()`**, never after: Tellop's publish signs for nothing the constructor asks, so a constructor that asks for a signature must fail its own test, not the publish.
- `e.mock_all_auths()`, after `register`, where a signature is not what the test is about; leave it out to prove that a caller who did not sign is refused.
- `try_<call>` answers `Err(Ok(Error::…))` for the contract's own refusal; `e.ledger().set_timestamp(…)` moves time.

## Refusals and records

- **The contract's own refusals are an `Error` enum** (`#[contracterror]`, `#[repr(u32)]`) **numbered from 900**: the test money's contract refuses with 1 to 15, OpenZeppelin's tokens with 100 to 410 and its other parts from 1000 up, so none of yours reads as theirs.
- **Keep records alive.** A stored record expires unless a write extends it (`extend_ttl`); an expired one is archived, and the app answers `contract-archived` until it is restored.
- **Plain comments.** Give each call one `///` line saying what it does and who may call it: Tellop's Stellar page draws the contract for the person from its source.

## An example contract

`contracts/badges/src/lib.rs`, with the `Cargo.toml` above:

```rust
//! Badges: the owner gives a badge to a wallet, at most `limit` in all.
//! Anyone can read who has one.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env,
};
use stellar_access::ownable;
use stellar_macros::only_owner;

#[cfg(test)]
mod test;

/// About 30 days of ledgers: how long a record stays alive after each write.
const KEEP_ALIVE: u32 = 30 * 17_280;

/// Every refusal this contract makes, numbered from 900 so that none reads as
/// the test money's or OpenZeppelin's.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The constructor's limit was 0.
    LimitNotPositive = 900,
    /// This wallet already has a badge.
    AlreadyHasBadge = 901,
    /// Every badge has been given.
    NoBadgesLeft = 902,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    BadgeLimit,
    BadgesGiven,
    Badge(Address),
}

#[contract]
pub struct Badges;

#[contractimpl]
impl Badges {
    /// Runs once, when the contract is published: checks and stores its values.
    pub fn __constructor(e: &Env, owner: Address, limit: u32) {
        if limit == 0 {
            panic_with_error!(e, Error::LimitNotPositive);
        }
        ownable::set_owner(e, &owner);
        e.storage().instance().set(&DataKey::BadgeLimit, &limit);
    }

    /// Owner only: gives `to` a badge.
    #[only_owner]
    pub fn give(e: &Env, to: Address) -> Result<(), Error> {
        let badge = DataKey::Badge(to);
        if e.storage().persistent().has(&badge) {
            return Err(Error::AlreadyHasBadge);
        }
        let given = Self::given(e);
        let limit: u32 = e.storage().instance().get(&DataKey::BadgeLimit).unwrap();
        if given >= limit {
            return Err(Error::NoBadgesLeft);
        }
        e.storage().persistent().set(&badge, &true);
        e.storage()
            .persistent()
            .extend_ttl(&badge, KEEP_ALIVE, KEEP_ALIVE);
        e.storage().instance().set(&DataKey::BadgesGiven, &(given + 1));
        e.storage().instance().extend_ttl(KEEP_ALIVE, KEEP_ALIVE);
        Ok(())
    }

    /// Anyone: whether `who` has a badge.
    pub fn has_badge(e: &Env, who: Address) -> bool {
        e.storage().persistent().has(&DataKey::Badge(who))
    }

    /// Anyone: how many badges have been given.
    pub fn given(e: &Env) -> u32 {
        e.storage().instance().get(&DataKey::BadgesGiven).unwrap_or(0)
    }
}
```

`contracts/badges/src/test.rs`:

```rust
extern crate std;

use super::*;
use soroban_sdk::{testutils::Address as _, testutils::EnvTestConfig, Env};

/// A test environment that writes no snapshot files.
fn new_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

/// A contract with `limit` badges, then every signature mocked.
fn with_limit(limit: u32) -> (Env, BadgesClient<'static>) {
    let e = new_env();
    let owner = Address::generate(&e);
    // Registered first: a constructor that asked for a signature fails here, as at publish.
    let id = e.register(Badges, BadgesArgs::__constructor(&owner, &limit));
    e.mock_all_auths();
    let client = BadgesClient::new(&e, &id);
    (e, client)
}

#[test]
fn the_owner_gives_one_badge_to_a_wallet() {
    let (e, badges) = with_limit(2);
    let ada = Address::generate(&e);
    badges.give(&ada);
    assert!(badges.has_badge(&ada));
    assert_eq!(badges.given(), 1);
    assert_eq!(badges.try_give(&ada), Err(Ok(Error::AlreadyHasBadge)));
}

#[test]
fn the_last_badge_and_none_after_it() {
    let (e, badges) = with_limit(1);
    badges.give(&Address::generate(&e));
    assert_eq!(
        badges.try_give(&Address::generate(&e)),
        Err(Ok(Error::NoBadgesLeft))
    );
}

#[test]
fn only_the_owner_gives() {
    let e = new_env();
    let owner = Address::generate(&e);
    let id = e.register(Badges, BadgesArgs::__constructor(&owner, &1u32));
    let badges = BadgesClient::new(&e, &id);
    // No signature mocked: the owner did not sign, so the call is refused.
    assert!(badges.try_give(&Address::generate(&e)).is_err());
    assert_eq!(badges.given(), 0);
}

#[test]
#[should_panic]
fn a_limit_of_zero_is_refused() {
    with_limit(0);
}
```

## Calling it from the page

Tellop's fundraiser, when the app has it, has its own calls (`lib/stellar/fundraiser.ts`). Every other contract is called through three general calls in `lib/stellar/contract.ts`, each answering `{ ok: true, ... }` or `{ ok: false, reason }`:

- `readContract(contractId, method, args)`: what the call `method` answers, read without signing or changing anything;
- `prepareCall(contractId, method, args, wallet)`: the call prepared for the connected wallet, which signs it with `signWithWallet` and pays the small fee;
- `sendCall(signedXdr)`: sends what the wallet signed and waits a bounded time.

The arguments are a list of `{ type, value }`: `address` (`G…` or `C…`), `i128`, `u64` or `u32` (decimal text or a `bigint`), `bool`, `string`, `symbol`. Any other argument, a wrong address too, answers `invalid-value` before the network is asked. A call that needs a signature from any wallet but the sender's answers `needs-another-signature` from `prepareCall`, before the person signs. A call's answer comes back as the Stellar SDK reads it: a `bigint` for `i128` and `u64`, a number for `u32`; check its shape before use.

- **The contract's address comes only from its record**, through `loadContractRecord(name)` from `lib/stellar/server.ts`, in a server component whose page says `export const dynamic = 'force-dynamic'`. **An outside contract's address comes only from the list**, through `loadOutsideContract(name)` from the same file, which answers it only while the whole list is good by the rules above. It knows the app's own contracts only from their folders and record files, so Tellop can refuse a list it answers. Hand the address to the page from there; never write an address into the code, and never import `stellar/contracts/<name>.json` or `stellar/outside-contracts.json`.
- **Put the app's calls to one contract in one file of `lib/stellar/`** named for it, such as `lib/stellar/badges.ts`, built on these three calls.
- **As a page loads, it reads a contract only once its record says it is published** (`AGENTS.md` rule 3), and an outside contract only through `loadOutsideContract(name)`, once that answers it (its absence is an ordinary state); everything else waits for a press.
- **Show every failure in the kit's words**: `problemWords(reason, locale)` from `app/stellar-problems.ts`. For `call-refused` the contract's own number is in `code`: give each number the contract has its own words in both locale files, under keys written out one by one in the page's code.

```ts
// lib/stellar/badges.ts: the app's calls to its `badges` contract.
import { prepareCall, readContract, sendCall } from './contract.ts';
import { signWithWallet } from './freighter.ts';

/** Whether `wallet` has a badge: one reading, nothing signed. */
export async function hasBadge(contractId: string, wallet: string) {
  const reading = await readContract(contractId, 'has_badge', [{ type: 'address', value: wallet }]);
  if (!reading.ok) return reading;
  if (typeof reading.value !== 'boolean') return { ok: false, reason: 'unexpected-answer' } as const;
  return { ok: true, has: reading.value } as const;
}

/** The owner gives `to` a badge: prepared, signed in the owner's wallet, sent. */
export async function giveBadge(contractId: string, owner: string, to: string) {
  const prepared = await prepareCall(contractId, 'give', [{ type: 'address', value: to }], owner);
  if (!prepared.ok) return prepared;
  const signed = await signWithWallet(prepared.xdr, owner);
  if (!signed.ok) return signed;
  return sendCall(signed.signedXdr);
}
```

```tsx
// app/badges/page.tsx: the server reads the record and hands the address down.
import { getLocale, t } from '../../lib/i18n/index.js';
import { loadContractRecord } from '../../lib/stellar/server.ts';
import { BadgePanel } from './badge-panel.tsx';

export const dynamic = 'force-dynamic';

export default async function BadgesPage() {
  const locale = getLocale();
  const record = await loadContractRecord('badges');
  return (
    <>
      <h1>{t('badges.title', locale)}</h1>
      <BadgePanel contractId={record.published ? record.contractId : null} locale={locale} />
    </>
  );
}
```
