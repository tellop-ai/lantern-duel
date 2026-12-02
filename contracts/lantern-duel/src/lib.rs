//! Lantern Duel: collectible battle cards. Each card is an NFT on this
//! contract (OpenZeppelin's non-fungible token, with each holder's list of
//! cards from its enumerable part), with one of 24 kinds. A player buys a pack of 5 cards with test XLM, which goes
//! straight to the shop's owner, then battles the computer with 4 of their own
//! cards, turn by turn. A win earns a prize card.
//!
//! How a battle runs: `start_battle` (signed) draws the battle's random bytes
//! from the network once and keeps them, with the computer's cards. The player
//! then makes one move each turn; after each one the page asks `battle_board`,
//! a read that nobody signs, for the board after the computer's answer. Nothing
//! is written until `finish_battle` (signed), which plays the whole battle again
//! from the kept bytes and the player's moves, refuses any move the rules do not
//! allow, and records the result. The page has no rules of its own: every board
//! it shows is this contract's.
//!
//! Why `finish_battle` may mint at once: the page asks the network for a trial
//! run first, and the wallet signs what that trial run touched. The real run
//! has other random numbers, so a random result must never change which records
//! a call writes, or how large they are. A finished battle's result comes only
//! from kept bytes and the moves, so the trial run and the real run reach the
//! same result and mint the same card number; only the prize card's kind is
//! drawn fresh, and it is one number of a fixed size.
//!
//! Why a card's number comes from its receiver: if numbers counted up across
//! the whole shop, another wallet's new card between one wallet's trial run and
//! its real run would make the real run write records the wallet never signed,
//! and the network would refuse it. So a new card's number is worked out from
//! the receiving wallet, its own count of cards ever made for it and a number
//! the page picks at random for the call (signed with it, so the trial run and
//! the real run agree). Only that wallet's own records decide which records a
//! pack or a prize writes, and nobody can know a wallet's next card numbers
//! before it asks, so nobody can take them first.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    xdr::ToXdr, Address, BytesN, Env, String, Vec,
};
use stellar_tokens::non_fungible::{enumerable::Enumerable, Base, ContractOverrides, NonFungibleToken};

pub mod cards;
pub mod engine;

#[cfg(test)]
mod test;

use engine::{BATTLE_BYTES, LANES};

/// Cards in a pack.
pub const PACK_SIZE: u32 = 5;
/// The most cards `cards_of` answers in one reading.
pub const MOST_CARDS_PER_READING: u32 = 25;
/// The smallest and largest pack price, in whole test XLM.
pub const LOWEST_PACK_PRICE: u32 = 1;
pub const HIGHEST_PACK_PRICE: u32 = 100;
/// The test money's smallest units in one whole test XLM.
const UNITS_PER_XLM: i128 = 10_000_000;
/// About 30 days of ledgers: how long a record stays alive after each write.
const KEEP_ALIVE: u32 = 30 * 17_280;
/// A record is topped up once it has less than 29 days left.
const KEEP_ALIVE_BELOW: u32 = KEEP_ALIVE - 17_280;
/// Random bytes a pack uses: three for each card.
const PACK_BYTES: usize = 3 * PACK_SIZE as usize;

/// Every refusal this contract makes, numbered from 900 so that none reads as
/// the test money's or OpenZeppelin's.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The pack price is not from 1 to 100 test XLM.
    PriceOutOfRange = 900,
    /// The shop's owner cannot be this contract: money paid to it could never leave.
    ShopOwnerIsTheGame = 901,
    /// The test money's contract cannot be this contract.
    MoneyIsTheGame = 902,
    /// The buyer has less test XLM than a pack costs.
    NotEnoughTestMoney = 903,
    /// No card has this number.
    UnknownCard = 904,
    /// The card belongs to someone else.
    NotYourCard = 905,
    /// The same card was picked twice for one battle.
    SameCardTwice = 906,
    /// No battle is waiting for its result: none was started, or its result is recorded.
    NoBattleOpen = 909,
    /// The battle named is not the one waiting for its result.
    WrongBattle = 910,
    /// A move the rules do not allow at that point of the battle.
    IllegalMove = 911,
    /// The moves stop before the battle ends.
    BattleNotOver = 912,
    /// A move after the battle ended.
    MovesAfterEnd = 913,
    /// Something past the 8th move, or a move after an empty place.
    MovesNotWellFormed = 914,
}

// Each key carries the game's own word, so none is one of OpenZeppelin's.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    DuelShopOwner,
    DuelMoney,
    DuelPackPrice,
    DuelCardKind(u32),
    DuelPlayer(Address),
    DuelLastPack(Address),
    DuelBattle(Address),
    DuelCardsMade,
}

/// One card: its number (the NFT's id) and its kind (1 to 24).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CardView {
    pub id: u32,
    pub kind: u32,
}

/// What a player has done. Only numbers of a fixed size, so a write is the
/// same size whatever its values.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct PlayerRecord {
    pub packs: u32,
    /// Battles started.
    pub battles: u32,
    pub wins: u32,
    /// Battles lost, with each battle left unfinished when the next one started.
    pub losses: u32,
    pub draws: u32,
    pub prizes_won: u32,
    /// How many cards were ever made for this wallet: the next one's number comes from it.
    pub made: u32,
}

/// The shop, as the page shows it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ShopInfo {
    pub shop_owner: Address,
    pub money_contract: Address,
    /// Whole test XLM for one pack.
    pub pack_price: u32,
    pub pack_size: u32,
    pub cards_made: u32,
}

/// A player, as the page shows them.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlayerInfo {
    pub packs: u32,
    pub battles: u32,
    pub wins: u32,
    pub losses: u32,
    pub draws: u32,
    pub cards: u32,
    pub prizes_won: u32,
    /// A battle is started and waiting for its result.
    pub battle_open: bool,
}

/// The last pack a player opened. `number` counts the player's packs, so the
/// page can tell this pack from the one before.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PackRecord {
    pub number: u32,
    pub cards: Vec<CardView>,
}

/// A player's battle: the one waiting for its result, or else the last one
/// finished. Every value has a fixed size: 4 cards a side, the battle's
/// random bytes, the moves packed in one number.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BattleRecord {
    /// Counts the player's battles, so the page can tell this one from the one before.
    pub number: u32,
    /// The result is recorded.
    pub finished: bool,
    /// Once finished: 0 lost, 1 won, 2 a draw.
    pub result: u32,
    /// The kind of the prize card a win earned, else 0.
    pub prize: u32,
    /// The number of that prize card, else 0.
    pub prize_card: u32,
    pub player_first: bool,
    /// Once finished, the player's moves, 5 bits each, the first in the lowest bits.
    pub moves: u64,
    pub my_cards: Vec<u32>,
    pub my_kinds: Vec<u32>,
    pub their_kinds: Vec<u32>,
    /// The battle's random bytes (`engine::BATTLE_BYTES`; the contract's
    /// description needs the number written out).
    pub rolls: BytesN<160>,
}

const _: () = assert!(BATTLE_BYTES == 160);

/// What starting a battle answers.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BattleStart {
    pub number: u32,
    pub player_first: bool,
}

/// What finishing a battle answers.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BattleOutcome {
    pub number: u32,
    pub result: u32,
    /// The prize card's kind, else 0.
    pub prize: u32,
    /// The prize card's number, else 0.
    pub card: u32,
}

/// A battle where it stands after some of the player's moves, as the page shows it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BoardView {
    pub number: u32,
    /// The result is recorded.
    pub finished: bool,
    pub over: bool,
    /// Once over: 0 lost, 1 won, 2 a draw.
    pub result: u32,
    /// Why it ended: 0 a lantern went out, 1 a side had no card left, 2 after 8 turns each.
    pub why: u32,
    pub player_first: bool,
    /// The player's moves the battle took.
    pub moves_taken: u32,
    pub player_light: u32,
    pub computer_light: u32,
    /// The player's glow for their next move (0 once over).
    pub glow: u32,
    pub player_turns: u32,
    pub computer_turns: u32,
    /// The player's 4 card numbers, in the order picked.
    pub my_cards: Vec<u32>,
    /// The kinds still in the player's hand, in the order picked; 0 once played.
    pub my_hand: Vec<u32>,
    /// How many cards the computer still holds.
    pub their_hand: u32,
    /// The 4 lanes of each side: kind + 32 * attack + 1024 * health, + 32768 when it
    /// strikes on its side's next turn; 0 for an empty lane.
    pub my_lanes: Vec<u32>,
    pub their_lanes: Vec<u32>,
    /// Bit `code` for each move the player may make next (0 once over).
    pub allowed: u32,
    /// Every step since the start, in order.
    pub steps: Vec<u32>,
}

/// A pack was bought and opened.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PackOpened {
    #[topic]
    pub buyer: Address,
    pub price: i128,
    pub first_card: u32,
    pub kinds: Vec<u32>,
}

/// A battle was started.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BattleStarted {
    #[topic]
    pub player: Address,
    pub number: u32,
}

/// A battle's result was recorded.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BattleFinished {
    #[topic]
    pub player: Address,
    pub number: u32,
    pub result: u32,
    pub prize: u32,
    pub card: u32,
}

#[contract]
pub struct LanternDuel;

fn keep_instance_alive(e: &Env) {
    e.storage().instance().extend_ttl(KEEP_ALIVE_BELOW, KEEP_ALIVE);
}

fn keep_alive(e: &Env, key: &DataKey) {
    e.storage().persistent().extend_ttl(key, KEEP_ALIVE_BELOW, KEEP_ALIVE);
}

fn shop_owner(e: &Env) -> Address {
    e.storage().instance().get(&DataKey::DuelShopOwner).unwrap()
}

fn money(e: &Env) -> Address {
    e.storage().instance().get(&DataKey::DuelMoney).unwrap()
}

fn pack_price(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::DuelPackPrice).unwrap()
}

fn player_record(e: &Env, player: &Address) -> PlayerRecord {
    e.storage()
        .persistent()
        .get(&DataKey::DuelPlayer(player.clone()))
        .unwrap_or_default()
}

fn save_player(e: &Env, player: &Address, record: &PlayerRecord) {
    let key = DataKey::DuelPlayer(player.clone());
    e.storage().persistent().set(&key, record);
    keep_alive(e, &key);
}

fn kind_of_card(e: &Env, id: u32) -> Option<u32> {
    e.storage().persistent().get(&DataKey::DuelCardKind(id))
}

/// The `attempt`-th number the `made`-th card made for `to` may take, in a call
/// whose caller picked `pick`: from the wallet, its own count and the call's
/// pick alone, never from anything shop-wide.
fn card_number(e: &Env, to: &Address, made: u32, pick: u32, attempt: u32) -> u32 {
    let mut words = to.clone().to_xdr(e);
    words.extend_from_array(&made.to_be_bytes());
    words.extend_from_array(&pick.to_be_bytes());
    words.extend_from_array(&attempt.to_be_bytes());
    let hash = e.crypto().sha256(&words).to_array();
    u32::from_be_bytes([hash[0], hash[1], hash[2], hash[3]])
}

/// The first of `to`'s possible numbers for its `made`-th card that no card has:
/// two wallets' numbers can meet, and then the later card takes the next one.
fn free_card_number(e: &Env, to: &Address, made: u32, pick: u32, taken: impl Fn(u32) -> bool) -> u32 {
    let mut attempt: u32 = 0;
    loop {
        let id = card_number(e, to, made, pick, attempt);
        if !taken(id) {
            return id;
        }
        attempt = attempt.wrapping_add(1);
    }
}

/// Mints one card of `kind` to `to`, records its kind and counts it in `to`'s
/// own record (`record` is `to`'s, saved by the caller); `pick` is the call's.
fn mint_card(e: &Env, to: &Address, record: &mut PlayerRecord, pick: u32, kind: u32) -> u32 {
    let id = free_card_number(e, to, record.made, pick, |id| kind_of_card(e, id).is_some());
    record.made = record.made.wrapping_add(1);
    Base::mint(e, to, id);
    // After the mint: OpenZeppelin's holder list puts the card at the place the new balance gives it.
    Enumerable::add_to_owner_enumeration(e, to, id);
    let key = DataKey::DuelCardKind(id);
    e.storage().persistent().set(&key, &kind);
    keep_alive(e, &key);
    let made: u32 = e.storage().instance().get(&DataKey::DuelCardsMade).unwrap_or(0);
    e.storage().instance().set(&DataKey::DuelCardsMade, &made.wrapping_add(1));
    id
}

fn battle_record(e: &Env, player: &Address) -> Option<BattleRecord> {
    e.storage().persistent().get(&DataKey::DuelBattle(player.clone()))
}

fn four(list: &Vec<u32>) -> [u32; LANES] {
    let mut out = [0u32; LANES];
    let mut at = 0;
    while at < LANES {
        out[at] = list.get(at as u32).unwrap_or(0);
        at += 1;
    }
    out
}

/// The battle `record` played with `moves`, the computer answering each one.
fn replay(record: &BattleRecord, moves: u64) -> Result<(engine::Battle, engine::Log, u32), Error> {
    let rolls = record.rolls.to_array();
    engine::play(&four(&record.my_kinds), &four(&record.their_kinds), &rolls, moves).map_err(|refusal| match refusal {
        engine::Refusal::Illegal => Error::IllegalMove,
        engine::Refusal::AfterEnd => Error::MovesAfterEnd,
        engine::Refusal::NotWellFormed => Error::MovesNotWellFormed,
    })
}

/// A lane as `BoardView` gives it.
fn lane_value(card: &engine::Card) -> u32 {
    if !card.alive {
        return 0;
    }
    card.kind
        + 32 * card.attack.clamp(0, 31) as u32
        + 1024 * card.health.clamp(0, 31) as u32
        + if card.warm { 32_768 } else { 0 }
}

/// Checks that `player` holds each card, and keeps the cards' kinds alive.
fn check_cards(e: &Env, player: &Address, ids: &[u32; LANES]) -> Result<[u32; LANES], Error> {
    let mut kinds = [0u32; LANES];
    let mut at = 0;
    while at < LANES {
        let Some(kind) = kind_of_card(e, ids[at]) else {
            return Err(Error::UnknownCard);
        };
        if Base::owner_of(e, ids[at]) != *player {
            return Err(Error::NotYourCard);
        }
        keep_alive(e, &DataKey::DuelCardKind(ids[at]));
        kinds[at] = kind;
        at += 1;
    }
    Ok(kinds)
}

fn u32_list(e: &Env, values: &[u32]) -> Vec<u32> {
    Vec::from_slice(e, values)
}

#[contractimpl]
impl LanternDuel {
    /// Runs once, when the contract is published: checks and stores its values.
    /// `shop_owner` is the wallet paid for every pack; `money_contract` is the
    /// test money's contract; `pack_price` is whole test XLM, from 1 to 100.
    pub fn __constructor(e: &Env, shop_owner: Address, money_contract: Address, pack_price: u32) {
        if !(LOWEST_PACK_PRICE..=HIGHEST_PACK_PRICE).contains(&pack_price) {
            panic_with_error!(e, Error::PriceOutOfRange);
        }
        if shop_owner == e.current_contract_address() {
            panic_with_error!(e, Error::ShopOwnerIsTheGame);
        }
        if money_contract == e.current_contract_address() {
            panic_with_error!(e, Error::MoneyIsTheGame);
        }
        e.storage().instance().set(&DataKey::DuelShopOwner, &shop_owner);
        e.storage().instance().set(&DataKey::DuelMoney, &money_contract);
        e.storage().instance().set(&DataKey::DuelPackPrice, &pack_price);
        Base::set_metadata(
            e,
            String::from_str(e, ""),
            String::from_str(e, "Lantern Duel Cards"),
            String::from_str(e, "LANTERN"),
        );
        keep_instance_alive(e);
    }

    /// The buyer only, signing this call: pays the pack price in test XLM to
    /// the shop's owner and gets 5 new cards, each common, rare, epic or
    /// legendary by the stated odds. `pick`: any number, new for each call
    /// (the page picks it at random); it goes into the new cards' numbers.
    pub fn buy_pack(e: &Env, buyer: Address, pick: u32) -> Result<Vec<CardView>, Error> {
        buyer.require_auth();
        let price = pack_price(e) as i128 * UNITS_PER_XLM;
        let money = token::TokenClient::new(e, &money(e));
        if money.balance(&buyer) < price {
            return Err(Error::NotEnoughTestMoney);
        }
        money.transfer(&buyer, &shop_owner(e), &price);

        let rolls: [u8; PACK_BYTES] = e.prng().gen();
        let mut record = player_record(e, &buyer);
        let mut ids = [0u32; PACK_SIZE as usize];
        let mut kinds = [0u32; PACK_SIZE as usize];
        let mut cards = Vec::new(e);
        let mut at = 0;
        while at < PACK_SIZE as usize {
            let kind = cards::draw_card(rolls[3 * at], cards::pair(rolls[3 * at + 1], rolls[3 * at + 2]));
            let id = mint_card(e, &buyer, &mut record, pick, kind);
            ids[at] = id;
            kinds[at] = kind;
            cards.push_back(CardView { id, kind });
            at += 1;
        }

        record.packs = record.packs.saturating_add(1);
        save_player(e, &buyer, &record);
        let key = DataKey::DuelLastPack(buyer.clone());
        e.storage().persistent().set(
            &key,
            &PackRecord { number: record.packs, cards: cards.clone() },
        );
        keep_alive(e, &key);
        keep_instance_alive(e);
        PackOpened { buyer, price, first_card: ids[0], kinds: u32_list(e, &kinds) }.publish(e);
        Ok(cards)
    }

    /// The player only, signing this call: starts a battle against the
    /// computer with 4 of their own cards, in the order given. The contract
    /// draws the battle's random bytes and the computer's cards once, and keeps
    /// them. A battle left unfinished before this one counts as a loss.
    pub fn start_battle(
        e: &Env,
        player: Address,
        card_a: u32,
        card_b: u32,
        card_c: u32,
        card_d: u32,
    ) -> Result<BattleStart, Error> {
        player.require_auth();
        let ids = [card_a, card_b, card_c, card_d];
        let mut at = 0;
        while at < LANES {
            let mut other = at + 1;
            while other < LANES {
                if ids[at] == ids[other] {
                    return Err(Error::SameCardTwice);
                }
                other += 1;
            }
            at += 1;
        }
        let mine = check_cards(e, &player, &ids)?;
        let mut record = player_record(e, &player);
        if let Some(open) = battle_record(e, &player) {
            if !open.finished {
                record.losses = record.losses.saturating_add(1);
            }
        }

        let rolls: [u8; BATTLE_BYTES] = e.prng().gen();
        let theirs = engine::computer_hand(&mine, &rolls);
        let player_first = engine::player_first(&rolls);
        record.battles = record.battles.saturating_add(1);
        save_player(e, &player, &record);

        let battle = BattleRecord {
            number: record.battles,
            finished: false,
            result: 0,
            prize: 0,
            prize_card: 0,
            player_first,
            moves: 0,
            my_cards: u32_list(e, &ids),
            my_kinds: u32_list(e, &mine),
            their_kinds: u32_list(e, &theirs),
            rolls: BytesN::from_array(e, &rolls),
        };
        let key = DataKey::DuelBattle(player.clone());
        e.storage().persistent().set(&key, &battle);
        keep_alive(e, &key);
        keep_instance_alive(e);
        BattleStarted { player, number: record.battles }.publish(e);
        Ok(BattleStart { number: record.battles, player_first })
    }

    /// Anyone, with nothing signed: the player's battle after `moves` (5 bits
    /// each, the first in the lowest bits, 0 after the last), the computer
    /// answering each one: the board, the moves allowed next and every step
    /// since the start.
    pub fn battle_board(e: &Env, player: Address, moves: u64) -> Result<BoardView, Error> {
        let record = battle_record(e, &player).ok_or(Error::NoBattleOpen)?;
        let (battle, log, taken) = replay(&record, moves)?;
        let me = &battle.sides[engine::PLAYER as usize];
        let them = &battle.sides[engine::COMPUTER as usize];
        let mut my_lanes = [0u32; LANES];
        let mut their_lanes = [0u32; LANES];
        let mut at = 0;
        while at < LANES {
            my_lanes[at] = lane_value(&me.lanes[at]);
            their_lanes[at] = lane_value(&them.lanes[at]);
            at += 1;
        }
        Ok(BoardView {
            number: record.number,
            finished: record.finished,
            over: battle.over,
            result: if battle.over { battle.result } else { 0 },
            why: if battle.over { battle.why } else { 0 },
            player_first: record.player_first,
            moves_taken: taken,
            player_light: me.light.clamp(0, engine::LANTERN_LIGHT) as u32,
            computer_light: them.light.clamp(0, engine::LANTERN_LIGHT) as u32,
            glow: if battle.over { 0 } else { engine::glow(me.turns) },
            player_turns: me.turns,
            computer_turns: them.turns,
            my_cards: record.my_cards.clone(),
            my_hand: u32_list(e, &me.hand),
            their_hand: them.in_hand(),
            my_lanes: u32_list(e, &my_lanes),
            their_lanes: u32_list(e, &their_lanes),
            allowed: battle.allowed(),
            steps: u32_list(e, &log.steps[..log.used]),
        })
    }

    /// The player only, signing this call: records the result of battle
    /// `number`, played with `moves` (as for `battle_board`). The contract plays
    /// the whole battle again from its kept bytes and refuses any move the rules
    /// do not allow, a battle that is not over, and a battle already recorded.
    /// A win mints a prize card at once; `pick`: as for `buy_pack`.
    pub fn finish_battle(e: &Env, player: Address, number: u32, moves: u64, pick: u32) -> Result<BattleOutcome, Error> {
        player.require_auth();
        let mut battle = battle_record(e, &player).ok_or(Error::NoBattleOpen)?;
        if battle.finished {
            return Err(Error::NoBattleOpen);
        }
        if battle.number != number {
            return Err(Error::WrongBattle);
        }
        check_cards(e, &player, &four(&battle.my_cards))?;
        let (played, _, _) = replay(&battle, moves)?;
        if !played.over {
            return Err(Error::BattleNotOver);
        }

        let mut record = player_record(e, &player);
        let mut prize = 0;
        let mut card = 0;
        match played.result {
            engine::WON => {
                let rolls: [u8; 3] = e.prng().gen();
                prize = cards::draw_card(rolls[0], cards::pair(rolls[1], rolls[2]));
                card = mint_card(e, &player, &mut record, pick, prize);
                record.wins = record.wins.saturating_add(1);
                record.prizes_won = record.prizes_won.saturating_add(1);
            }
            engine::LOST => record.losses = record.losses.saturating_add(1),
            _ => record.draws = record.draws.saturating_add(1),
        }
        save_player(e, &player, &record);

        battle.finished = true;
        battle.result = played.result;
        battle.prize = prize;
        battle.prize_card = card;
        battle.moves = moves;
        let key = DataKey::DuelBattle(player.clone());
        e.storage().persistent().set(&key, &battle);
        keep_alive(e, &key);
        keep_instance_alive(e);
        BattleFinished { player, number, result: played.result, prize, card }.publish(e);
        Ok(BattleOutcome { number, result: played.result, prize, card })
    }

    /// Anyone: the shop's owner, the test money's contract, the pack price in
    /// whole test XLM, the pack size and how many cards exist.
    pub fn shop_info(e: &Env) -> ShopInfo {
        ShopInfo {
            shop_owner: shop_owner(e),
            money_contract: money(e),
            pack_price: pack_price(e),
            pack_size: PACK_SIZE,
            cards_made: e.storage().instance().get(&DataKey::DuelCardsMade).unwrap_or(0),
        }
    }

    /// Anyone: what a player has done, how many cards they hold and whether a
    /// battle is waiting for its result.
    pub fn player_info(e: &Env, player: Address) -> PlayerInfo {
        let record = player_record(e, &player);
        PlayerInfo {
            packs: record.packs,
            battles: record.battles,
            wins: record.wins,
            losses: record.losses,
            draws: record.draws,
            cards: Base::balance(e, &player),
            prizes_won: record.prizes_won,
            battle_open: battle_record(e, &player).is_some_and(|battle| !battle.finished),
        }
    }

    /// Anyone: up to 25 of a player's cards, from place `start` in their
    /// collection (the first is 0).
    pub fn cards_of(e: &Env, player: Address, start: u32, count: u32) -> Vec<CardView> {
        let held = Base::balance(e, &player);
        let mut cards = Vec::new(e);
        let mut at = start;
        let end = start.saturating_add(count.min(MOST_CARDS_PER_READING)).min(held);
        while at < end {
            let id = Enumerable::get_owner_token_id(e, &player, at);
            cards.push_back(CardView { id, kind: kind_of_card(e, id).unwrap_or(0) });
            at += 1;
        }
        cards
    }

    /// Anyone: the kind of the card with this number.
    pub fn card_kind(e: &Env, id: u32) -> Result<u32, Error> {
        kind_of_card(e, id).ok_or(Error::UnknownCard)
    }

    /// Anyone: the last pack a player opened, if any.
    pub fn last_pack(e: &Env, player: Address) -> Option<PackRecord> {
        e.storage().persistent().get(&DataKey::DuelLastPack(player))
    }

    /// Anyone: the player's battle waiting for its result, or else their last
    /// one finished, if any.
    pub fn last_battle(e: &Env, player: Address) -> Option<BattleRecord> {
        battle_record(e, &player)
    }
}

// OpenZeppelin's non-fungible token with each holder's list of cards (the
// enumerable part's lists, without its list of all cards, whose places count
// across the whole shop): who holds which card, sending a card to another
// wallet (its holder signs), and approvals.
// The calls below are OpenZeppelin's own, with short notes of this game's
// (OpenZeppelin's long notes would fill the contract's description); the two
// sends also keep the card's kind alive.
#[contractimpl(contracttrait)]
impl NonFungibleToken for LanternDuel {
    type ContractType = Enumerable;

    /// The holder only, signing this call: sends a card to another wallet.
    fn transfer(e: &Env, from: Address, to: Address, token_id: u32) {
        Enumerable::transfer(e, &from, &to, token_id);
        keep_alive(e, &DataKey::DuelCardKind(token_id));
    }

    /// A wallet the holder approved, signing this call: sends the holder's card.
    fn transfer_from(e: &Env, spender: Address, from: Address, to: Address, token_id: u32) {
        Enumerable::transfer_from(e, &spender, &from, &to, token_id);
        keep_alive(e, &DataKey::DuelCardKind(token_id));
    }

    /// The holder (or a wallet it approved for all), signing this call: lets
    /// `approved` send this one card until `live_until_ledger`.
    fn approve(e: &Env, approver: Address, approved: Address, token_id: u32, live_until_ledger: u32) {
        Self::ContractType::approve(e, &approver, &approved, token_id, live_until_ledger);
    }

    /// The holder only, signing this call: lets `operator` send any of its cards
    /// until `live_until_ledger` (0 takes it back).
    fn approve_for_all(e: &Env, owner: Address, operator: Address, live_until_ledger: u32) {
        Self::ContractType::approve_for_all(e, &owner, &operator, live_until_ledger);
    }
}
