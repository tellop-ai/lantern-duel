//! Tests for Lantern Duel.
//!
//! - c01-c05: the card set and the odds, over every input they can get.
//! - e01-e18 (with e16b): the battle rules, turn by turn, with chosen cards, bytes and moves.
//! - p01: properties of 400 battles with random cards, bytes and moves.
//! - t01-t30: the contract's calls: who may call them, what they refuse, what
//!   they change, and that a random result never changes what a call writes.
extern crate std;

use super::*;
use crate::cards::*;
use crate::engine::*;
use soroban_sdk::{
    testutils::EnvTestConfig,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    xdr::{Limits, WriteXdr},
    Env, IntoVal, Map, Symbol, TryFromVal, Val,
};
use std::vec::Vec as StdVec;

/// A test environment that writes no snapshot files.
fn new_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

const XLM: i128 = 10_000_000;

/// The number a test call picks for its new cards (the page picks one at random for each call).
const PICK: u32 = 77;

/// A game with a pack price, on a registered asset contract that stands in
/// for the test money, every signature mocked unless a test says otherwise.
struct Game {
    e: Env,
    id: Address,
    game: LanternDuelClient<'static>,
    money: Address,
    owner: Address,
}

impl Game {
    fn new(price: u32) -> Game {
        let e = new_env();
        let owner = Address::generate(&e);
        let issuer = Address::generate(&e);
        let money = e.register_stellar_asset_contract_v2(issuer).address();
        // Registered first: a constructor that asked for a signature fails here, as at publish.
        let id = e.register(LanternDuel, LanternDuelArgs::__constructor(&owner, &money, &price));
        e.mock_all_auths();
        let game = LanternDuelClient::new(&e, &id);
        Game { e, id, game, money, owner }
    }

    /// A new wallet with `units` of test money (in its smallest units).
    fn wallet(&self, units: i128) -> Address {
        let who = Address::generate(&self.e);
        if units > 0 {
            StellarAssetClient::new(&self.e, &self.money).mint(&who, &units);
        }
        who
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.e, &self.money).balance(who)
    }

    /// Cards of chosen kinds, given straight to `to` without the shop, counted
    /// in `to`'s record as the shop counts them.
    fn give(&self, to: &Address, kinds: &[u32]) -> StdVec<u32> {
        self.e.as_contract(&self.id, || {
            let mut record = player_record(&self.e, to);
            let mut ids = StdVec::new();
            for kind in kinds {
                ids.push(mint_card(&self.e, to, &mut record, PICK, *kind));
            }
            save_player(&self.e, to, &record);
            ids
        })
    }

    /// Sets the test host's random seed, so the next call draws other random
    /// numbers from exactly the same state.
    fn seed(&self, n: u32) {
        let mut seed = [0u8; 32];
        seed[..4].copy_from_slice(&n.to_le_bytes());
        seed[31] = 0x5a;
        self.e.host().set_base_prng_seed(seed).unwrap();
    }

    /// Cards of chosen kinds in groups of five, one call each.
    fn give_many(&self, to: &Address, kinds: &[u32]) -> StdVec<u32> {
        kinds.chunks(5).flat_map(|group| self.give(to, group)).collect()
    }

    /// The events this contract published in the last call, named `name`:
    /// each one's topics and data.
    fn events_named(&self, name: &str) -> StdVec<(StdVec<Val>, Val)> {
        let wanted = Symbol::new(&self.e, name);
        let mut found = StdVec::new();
        for event in self.e.events().all().filter_by_contract(&self.id).events() {
            let soroban_sdk::xdr::ContractEventBody::V0(body) = &event.body;
            let topics: StdVec<Val> = body
                .topics
                .iter()
                .map(|t| Val::try_from_val(&self.e, t).unwrap())
                .collect();
            let first = Symbol::try_from_val(&self.e, &topics[0]);
            if matches!(first, Ok(ref symbol) if *symbol == wanted) {
                found.push((topics, Val::try_from_val(&self.e, &body.data).unwrap()));
            }
        }
        found
    }

    fn field<T: TryFromVal<Env, Val>>(&self, data: &Val, name: &str) -> T {
        let map = Map::<Symbol, Val>::try_from_val(&self.e, data).unwrap();
        T::try_from_val(&self.e, &map.get(Symbol::new(&self.e, name)).unwrap()).unwrap()
    }
}

/* ------------------------------------------------------------------ */
/* The card set and the odds                                          */
/* ------------------------------------------------------------------ */

#[test]
fn c01_the_card_set_has_24_kinds_with_the_stated_rarities_and_fits_the_record() {
    let count = |r: u32| KINDS.iter().filter(|k| k.rarity == r).count();
    assert_eq!(KINDS.len(), 24);
    assert_eq!((count(COMMON), count(RARE), count(EPIC), count(LEGENDARY)), (10, 6, 5, 3));
    for cost in 1..=5 {
        assert_eq!(KINDS.iter().filter(|k| k.cost == cost && k.rarity == COMMON).count(), 2);
    }
    for k in KINDS.iter() {
        assert!((1..=5).contains(&k.cost));
        assert!(k.attack >= 1 && k.health >= 1);
        // The record keeps attack and health in 4 bits: the most attack is
        // the kind's own, 3 boosts and a spark.
        assert!(k.attack + 3 + 2 <= 15 && k.health <= 15);
        assert!(k.ability <= KINDLE);
    }
    assert_eq!(kind_of(0), None);
    assert_eq!(kind_of(25), None);
    assert_eq!(kind_of(1), Some(KINDS[0]));
    assert_eq!(kind_of(24), Some(KINDS[23]));
}

#[test]
fn c02_rarity_odds_are_exactly_164_64_23_5_in_256() {
    let mut counts = [0u32; 4];
    for byte in 0..=255u8 {
        counts[rarity_from(byte) as usize] += 1;
    }
    assert_eq!(counts, [164, 64, 23, 5]);
    // The edges of each band, and one on each side.
    assert_eq!((rarity_from(163), rarity_from(164)), (COMMON, RARE));
    assert_eq!((rarity_from(227), rarity_from(228)), (RARE, EPIC));
    assert_eq!((rarity_from(250), rarity_from(251)), (EPIC, LEGENDARY));
    assert_eq!(rarity_from(255), LEGENDARY);
}

#[test]
fn c03_within_a_rarity_each_kind_is_drawn_almost_equally_often() {
    // One byte from each rarity band.
    for (byte, rarity) in [(0u8, COMMON), (200, RARE), (240, EPIC), (255, LEGENDARY)] {
        let kinds: StdVec<u32> = (1..=24).filter(|k| KINDS[(*k - 1) as usize].rarity == rarity).collect();
        let n = kinds.len() as u32;
        let mut counts = std::collections::BTreeMap::new();
        for pick in 0..65_536u32 {
            let kind = draw_card(byte, pick);
            assert!(kinds.contains(&kind), "kind {kind} is not {rarity}");
            *counts.entry(kind).or_insert(0u32) += 1;
        }
        assert_eq!(counts.len() as u32, n);
        for count in counts.values() {
            assert!(*count == 65_536 / n || *count == 65_536 / n + 1);
        }
    }
    assert_eq!(pair(0, 0), 0);
    assert_eq!(pair(255, 255), 65_535);
    assert_eq!(pair(1, 2), 258);
}

#[test]
fn c04_the_computer_draws_a_card_of_the_cost_asked_whatever_the_bytes() {
    for cost in 1..=5 {
        for byte in 0..=255u8 {
            for pick in [0u32, 1, 2, 3, 4, 5, 65_535] {
                let kind = draw_same_cost(cost, byte, pick);
                let k = kind_of(kind).expect("a kind of the set");
                assert_eq!(k.cost, cost);
                // No legendary at costs 1 and 2: the draw steps down to an epic.
                let wanted = rarity_from(byte);
                if cost <= 2 && wanted == LEGENDARY {
                    assert_eq!(k.rarity, EPIC);
                } else {
                    assert_eq!(k.rarity, wanted);
                }
            }
        }
    }
}

#[test]
fn c05_the_computer_hand_matches_each_card_cost_in_order() {
    let mine = [1, 8, 14, 24];
    let mut rolls = [7u8; BATTLE_BYTES];
    for seed in 0..64u8 {
        for (at, byte) in rolls.iter_mut().enumerate().take(12) {
            *byte = seed.wrapping_mul(31).wrapping_add(at as u8 * 17);
        }
        let theirs = computer_hand(&mine, &rolls);
        for at in 0..LANES {
            assert_eq!(kind_of(theirs[at]).unwrap().cost, kind_of(mine[at]).unwrap().cost);
        }
    }
}

/* ------------------------------------------------------------------ */
/* The battle rules                                                   */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Step {
    kind: u32,
    side: u32,
    lane: u32,
    f: [u32; 5],
    flags: u32,
}

fn decode(x: u32) -> Step {
    Step {
        kind: x & 0xF,
        side: (x >> 4) & 1,
        lane: (x >> 5) & 3,
        f: [(x >> 8) & 0xF, (x >> 12) & 0xF, (x >> 16) & 0xF, (x >> 20) & 0xF, (x >> 24) & 0xF],
        flags: (x >> 28) & 0xF,
    }
}

fn s(kind: u32, side: u32, lane: u32, f: [u32; 5], flags: u32) -> Step {
    Step { kind, side, lane, f, flags }
}

fn steps_of(log: &Log) -> StdVec<Step> {
    log.steps[..log.used].iter().map(|x| decode(*x)).collect()
}

/// Random bytes with no spark, the player taking the first turn.
fn calm() -> [u8; BATTLE_BYTES] {
    let mut rolls = [1u8; BATTLE_BYTES];
    rolls[COIN_BYTE] = 0;
    rolls
}

/// The byte of one strike: `turn` counts both sides' turns from 0.
fn strike(turn: usize, lane: usize, blocker: bool) -> usize {
    SPARK_BYTES + (turn * LANES + lane) * 2 + usize::from(blocker)
}

// Kinds by number, for reading the tests.
const MOTH: u32 = 1; // 1: 1/2
const EMBER: u32 = 3; // 1: 2/2 spark
const BEETLE: u32 = 5; // 2: 2/3 guard
const ARCHER: u32 = 6; // 2: 3/2
const TENDER: u32 = 8; // 2: 2/3 kindle
const TORTOISE: u32 = 9; // 3: 2/5 guard
const WOLF: u32 = 10; // 3: 4/3
const KITE: u32 = 11; // 3: 4/3 swift
const OWL: u32 = 12; // 3: 3/4 spark
const WARDEN: u32 = 13; // 3: 3/5 mend
const OX: u32 = 15; // 4: 4/5
const STAG: u32 = 16; // 4: 5/4 breakthrough
const MOSSBACK: u32 = 20; // 5: 5/6
const KEEPER: u32 = 24; // 5: 7/8 mend

/// A card of `kind` on the board, at full health, ready to strike; 0 is an empty lane.
fn put(kind: u32) -> Card {
    match kind_of(kind) {
        Some(k) => Card { kind, attack: k.attack, health: k.health, full: k.health, ability: k.ability, alive: true, warm: true },
        None => Card { kind: 0, attack: 0, health: 0, full: 0, ability: 0, alive: false, warm: false },
    }
}

/// A battle with these cards on the board, ready to strike, nothing in hand
/// but `hand` for the player, and the player's turn.
fn board(mine: [u32; 4], theirs: [u32; 4], hand: [u32; 4]) -> Battle {
    let mut b = Battle::new(&hand, &[0; 4], true);
    for lane in 0..LANES {
        b.sides[0].lanes[lane] = put(mine[lane]);
        b.sides[1].lanes[lane] = put(theirs[lane]);
    }
    b
}

/// One turn of the side whose turn it is, and its steps.
fn turn(b: &mut Battle, code: u32, rolls: &[u8; BATTLE_BYTES]) -> StdVec<Step> {
    assert!(b.allowed() & (1 << code) != 0, "move {code} is allowed");
    let mut log = Log::new();
    b.take_turn(code, rolls, &mut log);
    steps_of(&log)
}

fn kind_steps(steps: &[Step], kind: u32) -> StdVec<Step> {
    steps.iter().filter(|x| x.kind == kind).copied().collect()
}

#[test]
fn e01_a_swift_card_strikes_first_and_a_card_it_fells_never_strikes_back() {
    let mut b = board([KITE, 0, 0, 0], [WOLF, 0, 0, 0], [0; 4]);
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_CLASH), [s(STEP_CLASH, PLAYER, 0, [4, 0, 0, 3, 0], 4)]);
    assert!(b.sides[0].lanes[0].alive && !b.sides[1].lanes[0].alive);
    // A Swift blocker strikes first too.
    let mut b = board([WOLF, 0, 0, 0], [KITE, 0, 0, 0], [0; 4]);
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_CLASH), [s(STEP_CLASH, PLAYER, 0, [0, 4, 3, 0, 0], 8)]);
    assert!(!b.sides[0].lanes[0].alive && b.sides[1].lanes[0].alive);
    // Two Swift cards strike at once (the sixth review's note M03).
    let mut b = board([KITE, 0, 0, 0], [KITE, 0, 0, 0], [0; 4]);
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_CLASH), [s(STEP_CLASH, PLAYER, 0, [4, 4, 0, 0, 0], 0)]);
}

#[test]
fn e02_a_plain_clash_is_both_at_once_and_a_blocker_always_strikes_back() {
    let mut b = board([WOLF, 0, 0, 0], [ARCHER, 0, 0, 0], [0; 4]);
    // A blocker that just came out still strikes back.
    b.sides[1].lanes[0].warm = false;
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_CLASH), [s(STEP_CLASH, PLAYER, 0, [4, 3, 0, 0, 0], 0)]);
    assert!(!b.sides[0].lanes[0].alive && !b.sides[1].lanes[0].alive);
    assert_eq!(b.sides[1].light, LANTERN_LIGHT);
}

#[test]
fn e03_guard_takes_one_less_from_each_hit() {
    let mut b = board([WOLF, MOTH, 0, 0], [TORTOISE, BEETLE, 0, 0], [0; 4]);
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(
        kind_steps(&steps, STEP_CLASH),
        [s(STEP_CLASH, PLAYER, 0, [3, 2, 2, 1, 0], 0), s(STEP_CLASH, PLAYER, 1, [0, 2, 3, 0, 0], 0)]
    );
}

#[test]
fn e04_breakthrough_sends_the_damage_past_a_felled_blocker_to_the_lantern() {
    let mut b = board([STAG, WOLF, 0, 0], [ARCHER, ARCHER, 0, 0], [0; 4]);
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_LANTERN), [s(STEP_LANTERN, PLAYER, 0, [3, 12, 0, 0, 0], 2)]);
    // The Wolf without breakthrough felled its blocker too: nothing more reached the lantern.
    assert_eq!(b.sides[1].light, 12);
    // Through a Guard blocker, what is left after the Guard takes its 1 off (the sixth review's note M16):
    // 5 hits a 3-health Beetle as 4, 1 more than it had.
    let mut b = board([STAG, 0, 0, 0], [BEETLE, 0, 0, 0], [0; 4]);
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_LANTERN), [s(STEP_LANTERN, PLAYER, 0, [1, 14, 0, 0, 0], 2)]);
}

#[test]
fn e05_spark_adds_two_only_when_its_own_byte_says_so() {
    for (byte, damage, flags) in [(0u8, 4u32, 1u32), (1, 2, 0), (3, 4, 1), (2, 2, 0)] {
        let mut rolls = calm();
        rolls[strike(0, 0, false)] = byte;
        let mut b = board([EMBER, 0, 0, 0], [0; 4], [0; 4]);
        let steps = turn(&mut b, REST, &rolls);
        assert_eq!(kind_steps(&steps, STEP_LANTERN), [s(STEP_LANTERN, PLAYER, 0, [damage, 15 - damage, 0, 0, 0], flags)]);
    }
    // The byte is the strike's own: another lane's byte changes nothing here.
    let mut rolls = calm();
    rolls[strike(0, 1, false)] = 0;
    rolls[strike(0, 0, true)] = 0;
    let mut b = board([EMBER, 0, 0, 0], [0; 4], [0; 4]);
    turn(&mut b, REST, &rolls);
    assert_eq!(b.sides[1].light, 13);
    // A Spark blocker sparks on its own byte only, and an attacker's on its own (review F15).
    for (attacker_byte, blocker_byte, to_attacker, flags) in [(1u8, 0u8, 5u32, 2u32), (0, 1, 3, 0), (0, 0, 5, 2), (1, 1, 3, 0)] {
        let mut rolls = calm();
        rolls[strike(0, 0, false)] = attacker_byte;
        rolls[strike(0, 0, true)] = blocker_byte;
        let mut b = board([OX, 0, 0, 0], [OWL, 0, 0, 0], [0; 4]);
        let steps = turn(&mut b, REST, &rolls);
        assert_eq!(kind_steps(&steps, STEP_CLASH), [s(STEP_CLASH, PLAYER, 0, [4, to_attacker, 0, 5 - to_attacker.min(5), 0], flags)]);
    }
    for (attacker_byte, blocker_byte, to_blocker, flags) in [(0u8, 1u8, 5u32, 1u32), (1, 0, 3, 0)] {
        let mut rolls = calm();
        rolls[strike(0, 0, false)] = attacker_byte;
        rolls[strike(0, 0, true)] = blocker_byte;
        let mut b = board([OWL, 0, 0, 0], [OX, 0, 0, 0], [0; 4]);
        let steps = turn(&mut b, REST, &rolls);
        assert_eq!(kind_steps(&steps, STEP_CLASH), [s(STEP_CLASH, PLAYER, 0, [to_blocker, 4, 5 - to_blocker, 0, 0], flags)]);
    }
    // On the next turn the strike reads that turn's byte.
    let mut rolls = calm();
    rolls[strike(2, 0, false)] = 0;
    let mut b = board([EMBER, 0, 0, 0], [0; 4], [0; 4]);
    b.sides[1].hand = [MOTH, 0, 0, 0];
    turn(&mut b, REST, &rolls); // turn 0: 2
    turn(&mut b, REST, &rolls); // turn 1: the computer rests
    turn(&mut b, REST, &rolls); // turn 2: 2 + 2
    assert_eq!(b.sides[1].light, 15 - 2 - 4);
}

#[test]
fn e06_mend_heals_one_at_the_end_of_its_own_turn_and_never_past_full_health() {
    let mut b = board([WARDEN, KEEPER, 0, 0], [OX, 0, 0, 0], [0; 4]);
    b.sides[0].lanes[1].health = 8; // full already
    let steps = turn(&mut b, REST, &calm());
    // The Warden clashed with the Ox (5 - 4 = 1 left), then healed 1; the Keeper was full.
    assert_eq!(kind_steps(&steps, STEP_MEND), [s(STEP_MEND, PLAYER, 0, [2, 0, 0, 0, 0], 0)]);
    assert_eq!(b.sides[0].lanes[0].health, 2);
    // On the computer's turn the player's Warden does not heal.
    b.sides[1].hand = [MOTH, 0, 0, 0];
    let steps = turn(&mut b, REST, &calm());
    assert!(kind_steps(&steps, STEP_MEND).is_empty());
}

#[test]
fn e07_kindle_gives_each_other_card_on_its_side_one_attack() {
    let mut b = board([WOLF, 0, OX, 0], [0; 4], [TENDER, 0, 0, 0]);
    let steps = turn(&mut b, play_code(0, 1), &calm());
    assert_eq!(
        kind_steps(&steps, STEP_BOOST),
        [s(STEP_BOOST, PLAYER, 0, [5, 0, 0, 0, 0], 0), s(STEP_BOOST, PLAYER, 2, [5, 0, 0, 0, 0], 0)]
    );
    assert_eq!(b.sides[0].lanes[1].attack, 2);
    // The boosted cards strike with their new attack.
    assert_eq!(b.sides[1].light, 15 - 5 - 5);
}

#[test]
fn e08_a_card_played_or_moved_this_turn_strikes_from_its_next_turn() {
    let mut b = board([0; 4], [0, 0, 0, TORTOISE], [WOLF, 0, 0, 0]);
    let steps = turn(&mut b, play_code(0, 0), &calm());
    assert!(kind_steps(&steps, STEP_LANTERN).is_empty() && kind_steps(&steps, STEP_CLASH).is_empty());
    assert_eq!(b.sides[1].light, LANTERN_LIGHT);
    turn(&mut b, REST, &calm());
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_LANTERN), [s(STEP_LANTERN, PLAYER, 0, [4, 11, 0, 0, 0], 0)]);
    // A card that moves rests this turn, and strikes from its new lane on the next.
    turn(&mut b, REST, &calm());
    let steps = turn(&mut b, shift_code(0, 3), &calm());
    assert_eq!(kind_steps(&steps, STEP_SHIFT), [s(STEP_SHIFT, PLAYER, 0, [3, 0, 0, 0, 0], 0)]);
    assert!(kind_steps(&steps, STEP_CLASH).is_empty() && kind_steps(&steps, STEP_LANTERN).is_empty());
    // The computer's Tortoise strikes into it: 2 to the Wolf, 4 - 1 back.
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_CLASH), [s(STEP_CLASH, COMPUTER, 3, [2, 3, 1, 2, 0], 0)]);
    let steps = turn(&mut b, REST, &calm());
    assert_eq!(kind_steps(&steps, STEP_CLASH), [s(STEP_CLASH, PLAYER, 3, [3, 2, 0, 0, 0], 0)]);
    // Moving onto a card of its own changes their places; both rest.
    let mut b = board([WOLF, OX, 0, 0], [0; 4], [0; 4]);
    let steps = turn(&mut b, shift_code(0, 1), &calm());
    assert_eq!(kind_steps(&steps, STEP_SHIFT), [s(STEP_SHIFT, PLAYER, 0, [1, 0, 0, 0, 0], 1)]);
    assert_eq!((b.sides[0].lanes[0].kind, b.sides[0].lanes[1].kind), (OX, WOLF));
    assert_eq!(b.sides[1].light, LANTERN_LIGHT);
}

#[test]
fn e09_glow_is_3_then_4_then_5_and_the_lantern_pays_the_rest_never_below_1() {
    assert_eq!([glow(0), glow(1), glow(2), glow(3), glow(7), glow(u32::MAX)], [3, 4, 5, 5, 5, 5]);
    let mut b = Battle::new(&[MOSSBACK, MOSSBACK, OX, MOSSBACK], &[MOTH; 4], true);
    let steps = turn(&mut b, play_code(0, 0), &calm());
    assert_eq!(steps[0], s(STEP_TURN, PLAYER, 0, [1, 3, 0, 0, 0], 0));
    assert_eq!(kind_steps(&steps, STEP_PAY), [s(STEP_PAY, PLAYER, 0, [2, 13, 0, 0, 0], 0)]);
    assert_eq!(kind_steps(&steps, STEP_PLAY)[0].f[4], 2);
    turn(&mut b, REST, &calm());
    let steps = turn(&mut b, play_code(1, 1), &calm());
    assert_eq!(steps[0], s(STEP_TURN, PLAYER, 0, [2, 4, 0, 0, 0], 0));
    assert_eq!(kind_steps(&steps, STEP_PAY), [s(STEP_PAY, PLAYER, 0, [1, 12, 0, 0, 0], 0)]);
    turn(&mut b, REST, &calm());
    let steps = turn(&mut b, play_code(3, 3), &calm());
    assert_eq!(steps[0], s(STEP_TURN, PLAYER, 0, [3, 5, 0, 0, 0], 0));
    assert!(kind_steps(&steps, STEP_PAY).is_empty());
    // A play that would leave the lantern at 0 is not allowed; at 1 it is.
    for (light, allowed) in [(1, false), (2, false), (3, true), (15, true)] {
        let mut b = Battle::new(&[MOSSBACK, 0, 0, 0], &[MOTH; 4], true);
        b.sides[0].light = light;
        assert_eq!(b.allowed() & (1 << play_code(0, 0)) != 0, allowed, "light {light}");
        if allowed {
            turn(&mut b, play_code(0, 0), &calm());
            assert_eq!(b.sides[0].light, light - 2);
        }
    }
}

#[test]
fn e10_a_lantern_at_zero_ends_the_battle_at_once_and_at_one_it_goes_on() {
    let mut b = board([WOLF, WOLF, WARDEN, 0], [0; 4], [0; 4]);
    b.sides[0].lanes[2].health = 1;
    b.sides[1].light = 4;
    b.sides[1].hand = [MOTH, 0, 0, 0];
    let steps = turn(&mut b, REST, &calm());
    assert!(b.over);
    assert_eq!((b.result, b.why), (WON, END_LANTERN));
    // The first Wolf put the lantern out: nothing struck after it, nothing healed.
    assert_eq!(kind_steps(&steps, STEP_LANTERN).len(), 1);
    assert!(kind_steps(&steps, STEP_MEND).is_empty());
    assert_eq!(steps.last().unwrap(), &s(STEP_END, 0, 0, [WON, 15, 0, END_LANTERN, 0], 0));
    assert_eq!(b.allowed(), 0);
    let mut b = board([WOLF, 0, 0, 0], [0; 4], [0; 4]);
    b.sides[1].light = 5;
    b.sides[1].hand = [MOTH, 0, 0, 0];
    turn(&mut b, REST, &calm());
    assert!(!b.over);
    assert_eq!(b.sides[1].light, 1);
}

#[test]
fn e11_a_side_with_no_card_left_when_its_turn_comes_loses() {
    // The computer has nothing in hand and nothing on the board.
    let mut b = board([WOLF, 0, 0, 0], [0; 4], [0; 4]);
    let mut log = Log::new();
    b.take_turn(REST, &calm(), &mut log);
    assert!(!b.over);
    assert_eq!(b.run(0, &calm(), &mut log), Ok(0));
    assert!(b.over);
    assert_eq!((b.result, b.why), (WON, END_NO_CARDS));
    // The player with no card left loses.
    let mut b = board([0; 4], [WOLF, 0, 0, 0], [0; 4]);
    let mut log = Log::new();
    assert_eq!(b.run(0, &calm(), &mut log), Ok(0));
    assert_eq!((b.over, b.result, b.why), (true, LOST, END_NO_CARDS));
    assert_eq!(steps_of(&log), [s(STEP_END, 0, 0, [LOST, 15, 15, END_NO_CARDS, 0], 0)]);
}

#[test]
fn e12_after_8_turns_each_the_brighter_lantern_wins_and_equal_light_is_a_draw() {
    for (mine, theirs, result) in [(7, 6, WON), (6, 7, LOST), (7, 7, DRAW)] {
        let mut b = board([0; 4], [0; 4], [MOTH, 0, 0, 0]);
        b.sides[1].hand = [MOTH, 0, 0, 0];
        b.sides[0].light = mine;
        b.sides[1].light = theirs;
        b.turn = 2 * TURNS_EACH - 1;
        b.sides[0].turns = TURNS_EACH - 1;
        b.sides[1].turns = TURNS_EACH;
        let mut log = Log::new();
        assert_eq!(b.run(REST as u64, &calm(), &mut log), Ok(1));
        assert_eq!((b.over, b.result, b.why), (true, result, END_TURNS));
        let end = *steps_of(&log).last().unwrap();
        assert_eq!(end, s(STEP_END, 0, 0, [result, mine as u32, theirs as u32, END_TURNS, 0], 0));
    }
}

#[test]
fn e13_every_move_code_reads_back_and_a_list_is_well_formed_or_refused() {
    let mut seen = std::collections::BTreeSet::new();
    for hand in 0..4 {
        for lane in 0..4 {
            let code = play_code(hand, lane);
            assert_eq!(decode_move(code), Some(Move::Play { hand, lane }));
            seen.insert(code);
        }
    }
    for from in 0..4 {
        for to in (0..4).filter(|to| *to != from) {
            let code = shift_code(from, to);
            assert_eq!(decode_move(code), Some(Move::Shift { from, to }));
            seen.insert(code);
        }
    }
    assert_eq!(decode_move(REST), Some(Move::Rest));
    seen.insert(REST);
    assert_eq!(seen, (1..=LAST_MOVE).collect());
    for code in [0, 30, 31, 32, u32::MAX] {
        assert_eq!(decode_move(code), None);
    }
    let list = |codes: &[u32]| codes.iter().enumerate().fold(0u64, |acc, (at, code)| acc | (u64::from(*code) << (5 * at)));
    assert!(well_formed(0));
    assert!(well_formed(list(&[1, 2, 3, 4, 5, 6, 7, 8])));
    assert!(well_formed(list(&[29, 29, 29, 29, 29, 29, 29, 29])));
    assert!(!well_formed(list(&[1, 0, 3])));
    assert!(!well_formed(1u64 << 40));
    assert!(!well_formed(1u64 << 63));
    assert_eq!(move_at(list(&[4, 5, 6]), 1), 5);
    assert_eq!(move_at(u64::MAX, 8), 0);
}

/// The moves the rules allow, written out plainly from the rules in
/// `engine.rs`, to compare with `Battle::allowed` (one rule set, said twice).
fn allowed_by_the_rules(b: &Battle) -> u32 {
    if b.over {
        return 0;
    }
    let side = &b.sides[b.next as usize];
    let mut mask = 1 << REST;
    for code in 1..=LAST_MOVE {
        let ok = match decode_move(code).unwrap() {
            Move::Rest => true,
            Move::Play { hand, lane } => {
                let kind = side.hand[hand];
                let lane_free = !side.lanes[lane].alive;
                let pays = kind_of(kind).map(|k| k.cost.saturating_sub(glow(side.turns)) as i32);
                kind != 0 && lane_free && pays.is_some_and(|pay| side.light - pay >= 1)
            }
            Move::Shift { from, to } => side.lanes[from].alive && from != to,
        };
        if ok {
            mask |= 1 << code;
        }
    }
    mask
}

/// A battle with random cards, random bytes and random allowed moves, to its
/// end; each player turn is handed to `check` first.
fn random_battle(dice: &mut Dice, mut check: impl FnMut(&Battle)) -> (Battle, Log, u64) {
    let mut rolls = [0u8; BATTLE_BYTES];
    for byte in rolls.iter_mut() {
        *byte = dice.next() as u8;
    }
    let mut mine = [0u32; LANES];
    for kind in mine.iter_mut() {
        *kind = (dice.next() % 24) as u32 + 1;
    }
    let theirs = computer_hand(&mine, &rolls);
    // Some battles rest often, some never.
    let rest_odds = dice.next() % 4;
    let mut moves = 0u64;
    for at in 0..MOST_MOVES {
        let (b, _, taken) = play(&mine, &theirs, &rolls, moves).unwrap();
        assert_eq!(taken, at);
        if b.over {
            break;
        }
        check(&b);
        let allowed = b.allowed();
        let codes: StdVec<u32> = (1..=LAST_MOVE).filter(|c| allowed & (1 << c) != 0).collect();
        let code = if dice.next() % 4 < rest_odds { REST } else { codes[(dice.next() % codes.len() as u64) as usize] };
        moves |= u64::from(code) << (MOVE_BITS * at);
    }
    let (b, log, _) = play(&mine, &theirs, &rolls, moves).unwrap();
    assert!(b.over, "8 moves always end a battle");
    (b, log, moves)
}

#[test]
fn e14_the_moves_allowed_are_exactly_those_the_rules_allow() {
    let mut dice = Dice(0x2545_F491_4F6C_DD1D);
    let mut turns = 0;
    for _ in 0..300 {
        random_battle(&mut dice, |b| {
            assert_eq!(b.allowed(), allowed_by_the_rules(b));
            turns += 1;
        });
    }
    assert!(turns > 1_000);
    // And at the edges the random battles rarely reach.
    let mut b = Battle::new(&[MOSSBACK, 0, OX, 0], &[MOTH; 4], true);
    for light in [1, 2, 3] {
        b.sides[0].light = light;
        assert_eq!(b.allowed(), allowed_by_the_rules(&b));
    }
    let full = board([WOLF, OX, KITE, MOTH], [0; 4], [MOSSBACK, 0, 0, 0]);
    assert_eq!(full.allowed(), allowed_by_the_rules(&full));
    assert_eq!(full.allowed() & (0xFFFF << FIRST_PLAY), 0, "no lane is free");
}

#[test]
fn e15_every_turn_has_a_move_that_changes_the_board() {
    // On the player's first turn, whatever the 4 cards cost and whoever starts.
    let of_cost = |cost: u32| (1..=24).find(|k| kind_of(*k).unwrap().cost == cost).unwrap();
    let not_rest = !(1u32 << REST);
    let mut hands = 0;
    for a in 1..=5 {
        for b in 1..=5 {
            for c in 1..=5 {
                for d in 1..=5 {
                    let mine = [of_cost(a), of_cost(b), of_cost(c), of_cost(d)];
                    for player_first in [true, false] {
                        let mut rolls = calm();
                        rolls[COIN_BYTE] = if player_first { 0 } else { 1 };
                        let theirs = computer_hand(&mine, &rolls);
                        let (battle, _, _) = play(&mine, &theirs, &rolls, 0).unwrap();
                        assert!(!battle.over);
                        assert_eq!(battle.next, PLAYER);
                        assert!(battle.allowed() & not_rest != 0, "{mine:?}");
                    }
                    hands += 1;
                }
            }
        }
    }
    assert_eq!(hands, 625);
    // And on every turn of 400 random battles.
    let mut dice = Dice(0xD1B5_4A32_D192_ED03);
    for _ in 0..400 {
        random_battle(&mut dice, |b| assert!(b.allowed() & not_rest != 0));
    }
}

#[test]
fn e16_the_computer_answers_a_card_that_would_hit_its_lantern() {
    // The player's Wolf faces an empty lane; the computer blocks it with its Ox.
    let mut b = board([0, 0, WOLF, 0], [0; 4], [MOTH, 0, 0, 0]);
    let mut log = Log::new();
    b.take_turn(REST, &calm(), &mut log);
    b.sides[1].hand = [OX, 0, 0, 0];
    assert_eq!(b.next, COMPUTER);
    assert_eq!(b.computer_move(&calm()), play_code(0, 2));
    // With nothing to fear it plays where it can reach the player's lantern.
    let mut b = board([0; 4], [0; 4], [MOTH, 0, 0, 0]);
    b.next = COMPUTER;
    b.sides[1].hand = [OX, 0, 0, 0];
    let code = b.computer_move(&calm());
    assert!(matches!(decode_move(code), Some(Move::Play { hand: 0, .. })));
    // Its move is always one it is allowed.
    let mut dice = Dice(0x1234_5678_9ABC_DEF1);
    for _ in 0..200 {
        let (_, log, _) = random_battle(&mut dice, |_| {});
        assert!(log.used > 0);
    }
}

#[test]
fn e16b_the_coin_byte_decides_who_starts_and_the_tie_byte_decides_between_equal_moves() {
    for (coin, first) in [(0u8, PLAYER), (1, COMPUTER), (2, PLAYER), (255, COMPUTER)] {
        let mut rolls = calm();
        rolls[COIN_BYTE] = coin;
        assert_eq!(player_first(&rolls), first == PLAYER);
        let (_, log, _) = play(&[MOTH; 4], &[MOTH; 4], &rolls, 0).unwrap();
        assert_eq!(steps_of(&log).first().map(|x| (x.kind, x.side)), if first == PLAYER { None } else { Some((STEP_TURN, COMPUTER)) });
    }
    // Four equal lanes: the computer's first tie byte picks among them.
    let mut lanes = std::collections::BTreeSet::new();
    for tie in 0..=255u8 {
        let mut b = board([0; 4], [0; 4], [MOTH, 0, 0, 0]);
        b.next = COMPUTER;
        b.sides[1].hand = [OX, 0, 0, 0];
        let mut rolls = calm();
        rolls[CHOICE_BYTES] = tie;
        match decode_move(b.computer_move(&rolls)) {
            Some(Move::Play { hand: 0, lane }) => {
                lanes.insert(lane);
            }
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(lanes.len(), 4);
}

#[test]
fn e17_the_same_cards_bytes_and_moves_always_give_the_same_battle() {
    let mut dice = Dice(0xA076_1D64_78BD_642F);
    for _ in 0..50 {
        let mut copy = Dice(dice.0);
        let (first, log, moves) = random_battle(&mut dice, |_| {});
        let (second, again, moves_again) = random_battle(&mut copy, |_| {});
        assert_eq!(moves, moves_again);
        assert_eq!(log.steps[..log.used], again.steps[..again.used]);
        assert_eq!((first.result, first.why, first.turn), (second.result, second.why, second.turn));
    }
}

#[test]
fn e18_the_computer_only_ever_makes_a_move_it_is_allowed() {
    // A state where a move it may not make would score best: its lanes are
    // full, one with a nearly felled Moth, and a strong card waits in hand.
    let mut b = board([0; 4], [MOTH, OX, OX, OX], [MOTH, 0, 0, 0]);
    b.next = COMPUTER;
    b.sides[1].lanes[0].health = 1;
    b.sides[1].hand = [KEEPER, 0, 0, 0];
    b.sides[1].turns = 2; // glow 5: the Keeper would cost no light
    let code = b.computer_move(&calm());
    assert!(b.allowed() & (1 << code) != 0, "{code}");
    assert!(!matches!(decode_move(code), Some(Move::Play { .. })), "no lane is free");
    // And on the computer's turn in states taken from random battles.
    let mut dice = Dice(0x6A09_E667_F3BC_C909);
    let mut checked = 0;
    for _ in 0..200 {
        let mut rolls = [0u8; BATTLE_BYTES];
        for byte in rolls.iter_mut() {
            *byte = dice.next() as u8;
        }
        random_battle(&mut dice, |seen| {
            let mut turned = *seen;
            turned.next = COMPUTER;
            let code = turned.computer_move(&rolls);
            assert!(turned.allowed() & (1 << code) != 0, "{code}");
            checked += 1;
        });
    }
    assert!(checked > 500);
}

/* ------------------------------------------------------------------ */
/* Properties of many battles                                         */
/* ------------------------------------------------------------------ */

struct Dice(u64);

impl Dice {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
}

/// Replays a record the way the page does, from the step values alone, and
/// answers the lights the replay ends with.
fn replay_lights(log: &Log) -> (i32, i32) {
    let mut light = [LANTERN_LIGHT, LANTERN_LIGHT];
    for x in steps_of(log) {
        if x.kind == STEP_LANTERN {
            let other = 1 - x.side as usize;
            light[other] -= x.f[0] as i32;
            assert_eq!(light[other].max(0) as u32, x.f[1]);
        }
        if x.kind == STEP_PAY {
            light[x.side as usize] -= x.f[0] as i32;
            assert_eq!(light[x.side as usize] as u32, x.f[1]);
        }
    }
    (light[0], light[1])
}

#[test]
fn p01_every_battle_keeps_its_record_within_bounds_and_ends_once() {
    let mut dice = Dice(0x9E37_79B9_7F4A_7C15);
    let mut seen = [0u32; 3];
    let mut why = [0u32; 3];
    let mut most = 0;
    for _ in 0..400 {
        let (battle, log, moves) = random_battle(&mut dice, |_| {});
        let all = steps_of(&log);
        most = most.max(log.used);
        assert!(log.used < MOST_STEPS, "{}", log.used);
        assert_eq!(all.iter().filter(|x| x.kind == STEP_END).count(), 1);
        let end = *all.last().unwrap();
        assert_eq!(end.kind, STEP_END);
        assert_eq!((end.f[0], end.f[3]), (battle.result, battle.why));
        // Turns alternate and each side's are numbered 1, 2, ... in order.
        let turns: StdVec<Step> = all.iter().filter(|x| x.kind == STEP_TURN).copied().collect();
        assert!(turns.len() as u32 <= 2 * TURNS_EACH);
        assert_eq!(turns[0].side, if battle.player_first { PLAYER } else { COMPUTER });
        for pair in turns.windows(2) {
            assert_ne!(pair[0].side, pair[1].side);
        }
        for side in [PLAYER, COMPUTER] {
            let numbers: StdVec<u32> = turns.iter().filter(|x| x.side == side).map(|x| x.f[0]).collect();
            assert_eq!(numbers, (1..=numbers.len() as u32).collect::<StdVec<_>>());
        }
        // Each player turn is one of the moves given, in order.
        let player_turns = turns.iter().filter(|x| x.side == PLAYER).count() as u32;
        assert!((0..MOST_MOVES).all(|at| (move_at(moves, at) != 0) == (at < player_turns)));
        // Each card is played once at most, from its side's own hand.
        for (side, hand) in [(PLAYER, battle.sides[0].hand), (COMPUTER, battle.sides[1].hand)] {
            let played = all.iter().filter(|x| x.kind == STEP_PLAY && x.side == side).count() as u32;
            assert_eq!(played + hand.iter().filter(|k| **k != 0).count() as u32, 4);
        }
        // The replay of the lantern steps agrees with the end.
        let (p, c) = replay_lights(&log);
        assert_eq!((p.max(0) as u32, c.max(0) as u32), (end.f[1], end.f[2]));
        match (battle.result, battle.why) {
            (WON, END_LANTERN) => assert!(c <= 0 && p > 0),
            (LOST, END_LANTERN) => assert!(p <= 0 && c > 0),
            (WON, END_TURNS) => assert!(p > c),
            (LOST, END_TURNS) => assert!(p < c),
            (DRAW, END_TURNS) => assert!(p == c),
            (WON, END_NO_CARDS) | (LOST, END_NO_CARDS) => {}
            other => panic!("not a way to end: {other:?}"),
        }
        seen[battle.result as usize] += 1;
        why[battle.why as usize] += 1;
    }
    // Draws are rare with random moves; t10b finds and records one.
    assert!(seen[0] > 0 && seen[1] > 0, "a loss and a win: {seen:?}");
    assert!(why.iter().all(|n| *n > 0), "every way to end: {why:?}");
    assert!(most > 40);
}


/* ------------------------------------------------------------------ */
/* Publishing                                                         */
/* ------------------------------------------------------------------ */

#[test]
fn t01_a_pack_price_of_1_and_of_100_are_accepted() {
    for price in [LOWEST_PACK_PRICE, HIGHEST_PACK_PRICE] {
        let g = Game::new(price);
        assert_eq!(g.game.shop_info().pack_price, price);
    }
}

#[test]
#[should_panic(expected = "Error(Contract, #900)")]
fn t01b_a_pack_price_of_0_is_refused() {
    Game::new(0);
}

#[test]
#[should_panic(expected = "Error(Contract, #900)")]
fn t01c_a_pack_price_of_101_is_refused() {
    Game::new(101);
}

#[test]
#[should_panic(expected = "Error(Contract, #901)")]
fn t02_the_game_cannot_be_its_own_shop_owner() {
    let e = new_env();
    let id = Address::generate(&e);
    let money = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    e.register_at(&id, LanternDuel, LanternDuelArgs::__constructor(&id, &money, &5u32));
}

#[test]
#[should_panic(expected = "Error(Contract, #902)")]
fn t02b_the_game_cannot_be_its_own_money() {
    let e = new_env();
    let id = Address::generate(&e);
    e.register_at(&id, LanternDuel, LanternDuelArgs::__constructor(&Address::generate(&e), &id, &5u32));
}

#[test]
fn t03_publishing_asks_nobody_to_sign_and_sets_the_shop_and_the_collection() {
    // `Game::new` registers before any signature is mocked.
    let g = Game::new(7);
    let shop = g.game.shop_info();
    assert_eq!(shop.shop_owner, g.owner);
    assert_eq!(shop.money_contract, g.money);
    assert_eq!((shop.pack_price, shop.pack_size, shop.cards_made), (7, 5, 0));
    assert_eq!(g.game.name(), String::from_str(&g.e, "Lantern Duel Cards"));
    assert_eq!(g.game.symbol(), String::from_str(&g.e, "LANTERN"));
}

/* ------------------------------------------------------------------ */
/* The shop                                                           */
/* ------------------------------------------------------------------ */

#[test]
fn t04_a_pack_pays_exactly_the_price_to_the_shop_owner_and_gives_five_cards() {
    let g = Game::new(5);
    let buyer = g.wallet(12 * XLM);
    let cards = g.game.buy_pack(&buyer, &PICK);
    let opened = g.events_named("pack_opened");
    assert_eq!(g.balance(&buyer), 7 * XLM);
    assert_eq!(g.balance(&g.owner), 5 * XLM);
    assert_eq!(g.balance(&g.id), 0, "the game keeps no money");
    assert_eq!(cards.len(), 5);
    let held = g.game.cards_of(&buyer, &0, &25);
    assert_eq!(held, cards);
    for card in cards.iter() {
        assert!((1..=24).contains(&card.kind));
        assert_eq!(g.game.owner_of(&card.id), buyer);
        assert_eq!(g.game.card_kind(&card.id), card.kind);
    }
    let last = g.game.last_pack(&buyer).unwrap();
    assert_eq!((last.number, last.cards), (1, cards.clone()));
    let info = g.game.player_info(&buyer);
    assert_eq!((info.packs, info.cards, info.battles), (1, 5, 0));
    assert_eq!(g.game.shop_info().cards_made, 5);
    // One "pack_opened" event: the buyer, the price, the first card, the kinds.
    assert_eq!(opened.len(), 1);
    let (topics, data) = &opened[0];
    assert_eq!(Address::try_from_val(&g.e, &topics[1]).unwrap(), buyer);
    assert_eq!(g.field::<i128>(data, "price"), 5 * XLM);
    assert_eq!(g.field::<u32>(data, "first_card"), cards.get(0).unwrap().id);
    let kinds: soroban_sdk::Vec<u32> = g.field(data, "kinds");
    assert_eq!(kinds.len(), 5);
    // Each card's number comes from the buyer and its own count of cards.
    let expected: StdVec<u32> = g.e.as_contract(&g.id, || (0..5).map(|n| card_number(&g.e, &buyer, n, PICK, 0)).collect());
    assert_eq!(cards.iter().map(|c| c.id).collect::<StdVec<_>>(), expected);
    // A second pack gets five new numbers, and the collection holds all ten in the order they came.
    let again = g.game.buy_pack(&buyer, &PICK);
    let expected: StdVec<u32> = g.e.as_contract(&g.id, || (5..10).map(|n| card_number(&g.e, &buyer, n, PICK, 0)).collect());
    assert_eq!(again.iter().map(|c| c.id).collect::<StdVec<_>>(), expected);
    let mut all: StdVec<u32> = cards.iter().chain(again.iter()).map(|c| c.id).collect();
    let held: StdVec<u32> = g.game.cards_of(&buyer, &0, &25).iter().map(|c| c.id).collect();
    assert_eq!(held, all);
    all.sort();
    all.dedup();
    assert_eq!(all.len(), 10);
    assert_eq!(g.game.last_pack(&buyer).unwrap().number, 2);
    assert_eq!(g.game.shop_info().cards_made, 10);
}

#[test]
fn t05_a_buyer_with_exactly_the_price_buys_and_one_unit_less_is_refused() {
    // These buyers are contract addresses, which keep no reserve. A wallet
    // account must also keep the network's reserve: below it the test money's
    // own contract refuses the payment with its number 10, and the page gives
    // that number the same words as 903 (review F3).
    let g = Game::new(5);
    let exact = g.wallet(5 * XLM);
    g.game.buy_pack(&exact, &PICK);
    assert_eq!(g.balance(&exact), 0);
    assert_eq!(g.game.player_info(&exact).cards, 5);

    let short = g.wallet(5 * XLM - 1);
    assert_eq!(g.game.try_buy_pack(&short, &PICK), Err(Ok(Error::NotEnoughTestMoney)));
    assert_eq!(g.balance(&short), 5 * XLM - 1);
    assert_eq!(g.game.player_info(&short), PlayerInfo {
        packs: 0, battles: 0, wins: 0, losses: 0, draws: 0, cards: 0, prizes_won: 0, battle_open: false,
    });
    assert_eq!(g.game.last_pack(&short), None);
    assert_eq!(g.game.shop_info().cards_made, 5);

    let none = g.wallet(0);
    assert_eq!(g.game.try_buy_pack(&none, &PICK), Err(Ok(Error::NotEnoughTestMoney)));
}

#[test]
fn t06_only_the_buyer_can_buy_a_pack_with_their_money() {
    let e = new_env();
    let owner = Address::generate(&e);
    let issuer = Address::generate(&e);
    let asset = e.register_stellar_asset_contract_v2(issuer);
    let id = e.register(LanternDuel, LanternDuelArgs::__constructor(&owner, &asset.address(), &5u32));
    let game = LanternDuelClient::new(&e, &id);
    let buyer = Address::generate(&e);
    let stranger = Address::generate(&e);
    e.mock_all_auths();
    StellarAssetClient::new(&e, &asset.address()).mint(&buyer, &(10 * XLM));
    e.set_auths(&[]);

    // Nobody signed.
    assert!(game.try_buy_pack(&buyer, &PICK).is_err());
    // A stranger signed a call naming the buyer.
    let by_stranger = MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "buy_pack",
            args: (&buyer, PICK).into_val(&e),
            sub_invokes: &[],
        },
    };
    assert!(game.mock_auths(&[by_stranger]).try_buy_pack(&buyer, &PICK).is_err());
    let token = TokenClient::new(&e, &asset.address());
    assert_eq!(token.balance(&buyer), 10 * XLM);
    assert_eq!(token.balance(&owner), 0);

    // The buyer signs the call, with the payment under it.
    let transfer = MockAuthInvoke {
        contract: &asset.address(),
        fn_name: "transfer",
        args: (&buyer, &owner, 5 * XLM).into_val(&e),
        sub_invokes: &[],
    };
    let by_buyer = MockAuth {
        address: &buyer,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "buy_pack",
            args: (&buyer, PICK).into_val(&e),
            sub_invokes: &[transfer],
        },
    };
    assert_eq!(game.mock_auths(&[by_buyer]).buy_pack(&buyer, &PICK).len(), 5);
    assert_eq!(token.balance(&owner), 5 * XLM);
}

#[test]
fn t07_the_shop_owner_can_buy_a_pack_and_keeps_their_money() {
    let g = Game::new(5);
    StellarAssetClient::new(&g.e, &g.money).mint(&g.owner, &(8 * XLM));
    let cards = g.game.buy_pack(&g.owner, &PICK);
    assert_eq!(cards.len(), 5);
    assert_eq!(g.balance(&g.owner), 8 * XLM);
    assert_eq!(g.game.player_info(&g.owner).cards, 5);
}

/* ------------------------------------------------------------------ */
/* Battles                                                            */
/* ------------------------------------------------------------------ */

fn four_of(list: &soroban_sdk::Vec<u32>) -> [u32; 4] {
    [list.get(0).unwrap(), list.get(1).unwrap(), list.get(2).unwrap(), list.get(3).unwrap()]
}

/// How many moves a packed list holds.
fn count(moves: u64) -> u32 {
    (0..MOST_MOVES).take_while(|at| move_at(moves, *at) != 0).count() as u32
}

/// `moves` with move `at` set to `code`.
fn with_move(moves: u64, at: u32, code: u32) -> u64 {
    (moves & !(0x1Fu64 << (MOVE_BITS * at))) | (u64::from(code) << (MOVE_BITS * at))
}

/// `record`'s battle played to its end, each of the player's moves from `policy`.
fn line(record: &BattleRecord, policy: impl Fn(&Battle) -> u32) -> (u64, Battle) {
    let mine = four_of(&record.my_kinds);
    let theirs = four_of(&record.their_kinds);
    let rolls = record.rolls.to_array();
    let mut moves = 0u64;
    for at in 0..MOST_MOVES {
        let (b, _, _) = play(&mine, &theirs, &rolls, moves).unwrap();
        if b.over {
            return (moves, b);
        }
        moves |= u64::from(policy(&b)) << (MOVE_BITS * at);
    }
    let (b, _, _) = play(&mine, &theirs, &rolls, moves).unwrap();
    assert!(b.over);
    (moves, b)
}

/// Plays its hardest-hitting card it can, into a lane the computer leaves
/// open if there is one; rests with nothing to play.
fn attacker(b: &Battle) -> u32 {
    let allowed = b.allowed();
    let mut best: Option<(i32, u32)> = None;
    for hand in 0..LANES {
        for lane in 0..LANES {
            let code = play_code(hand, lane);
            if allowed & (1 << code) != 0 {
                let k = kind_of(b.sides[0].hand[hand]).unwrap();
                let score = 2 * k.attack + if b.sides[1].lanes[lane].alive { 0 } else { 10 };
                if best.is_none_or(|(s, _)| score > s) {
                    best = Some((score, code));
                }
            }
        }
    }
    best.map_or(REST, |(_, code)| code)
}

/// Rests every turn: a sure loss against any cards.
fn rester(_: &Battle) -> u32 {
    REST
}

/// A random allowed move, from `dice`.
fn wanderer(dice: &std::cell::RefCell<Dice>) -> impl Fn(&Battle) -> u32 + '_ {
    move |b: &Battle| {
        let allowed = b.allowed();
        let codes: StdVec<u32> = (1..=LAST_MOVE).filter(|c| allowed & (1 << c) != 0).collect();
        codes[(dice.borrow_mut().next() % codes.len() as u64) as usize]
    }
}

/// The strong cards the tests battle with.
const STRONG: [u32; 4] = [14, 19, 24, 24];

impl Game {
    fn start(&self, who: &Address, ids: &[u32]) -> BattleStart {
        self.game.start_battle(who, &ids[0], &ids[1], &ids[2], &ids[3])
    }

    fn try_start(&self, who: &Address, ids: &[u32]) -> Result<BattleStart, Error> {
        match self.game.try_start_battle(who, &ids[0], &ids[1], &ids[2], &ids[3]) {
            Ok(Ok(started)) => Ok(started),
            Err(Ok(error)) => Err(error),
            other => panic!("not a contract answer: {:?}", other.is_ok()),
        }
    }

    fn try_finish(&self, who: &Address, number: u32, moves: u64) -> Result<BattleOutcome, Error> {
        match self.game.try_finish_battle(who, &number, &moves, &PICK) {
            Ok(Ok(outcome)) => Ok(outcome),
            Err(Ok(error)) => Err(error),
            other => panic!("not a contract answer: {:?}", other.is_ok()),
        }
    }

    fn try_board(&self, who: &Address, moves: u64) -> Result<BoardView, Error> {
        match self.game.try_battle_board(who, &moves) {
            Ok(Ok(view)) => Ok(view),
            Err(Ok(error)) => Err(error),
            other => panic!("not a contract answer: {:?}", other.is_ok()),
        }
    }

    fn battle(&self, who: &Address) -> BattleRecord {
        self.game.last_battle(who).unwrap()
    }

    /// Gives the computer these cards in `who`'s battle (the test's own choice,
    /// so that a line wins or loses for sure).
    fn set_theirs(&self, who: &Address, theirs: [u32; 4]) {
        self.e.as_contract(&self.id, || {
            let key = DataKey::DuelBattle(who.clone());
            let mut record: BattleRecord = self.e.storage().persistent().get(&key).unwrap();
            record.their_kinds = soroban_sdk::Vec::from_slice(&self.e, &theirs);
            self.e.storage().persistent().set(&key, &record);
        });
    }

    /// Starts a battle against 4 Moth Couriers, and the moves that win it.
    fn winning_battle(&self, who: &Address, ids: &[u32]) -> (u32, u64) {
        let number = self.start(who, ids).number;
        self.set_theirs(who, [MOTH; 4]);
        let (moves, end) = line(&self.battle(who), attacker);
        assert_eq!(end.result, WON);
        (number, moves)
    }

    fn made(&self, who: &Address) -> u32 {
        self.e.as_contract(&self.id, || player_record(&self.e, who).made)
    }
}

#[test]
fn t08_a_battle_refuses_unknown_cards_someone_elses_cards_and_one_card_twice() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let other = g.wallet(0);
    let mine = g.give(&player, &[MOTH, MOTH, MOTH, MOTH]);
    let theirs = g.give(&other, &[MOTH]);
    for place in 0..4 {
        let mut unknown = [mine[0], mine[1], mine[2], mine[3]];
        unknown[place] = 999;
        assert_eq!(g.try_start(&player, &unknown), Err(Error::UnknownCard));
        let mut not_mine = [mine[0], mine[1], mine[2], mine[3]];
        not_mine[place] = theirs[0];
        assert_eq!(g.try_start(&player, &not_mine), Err(Error::NotYourCard));
    }
    for (a, b) in [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)] {
        let mut ids = [mine[0], mine[1], mine[2], mine[3]];
        ids[b] = ids[a];
        assert_eq!(g.try_start(&player, &ids), Err(Error::SameCardTwice));
    }
    assert_eq!(g.game.player_info(&player).battles, 0);
    assert_eq!(g.game.last_battle(&player), None);
    assert_eq!(g.game.try_card_kind(&999), Err(Ok(Error::UnknownCard)));
}

#[test]
fn t09_only_the_player_can_start_or_finish_their_battle() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    let stranger = Address::generate(&g.e);
    let start_args: soroban_sdk::Vec<Val> = (&player, ids[0], ids[1], ids[2], ids[3]).into_val(&g.e);
    g.e.set_auths(&[]);
    assert!(g.game.try_start_battle(&player, &ids[0], &ids[1], &ids[2], &ids[3]).is_err());
    let by_stranger = MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke { contract: &g.id, fn_name: "start_battle", args: start_args.clone(), sub_invokes: &[] },
    };
    assert!(g.game.mock_auths(&[by_stranger]).try_start_battle(&player, &ids[0], &ids[1], &ids[2], &ids[3]).is_err());
    assert_eq!(g.game.player_info(&player).battles, 0);
    let by_player = MockAuth {
        address: &player,
        invoke: &MockAuthInvoke { contract: &g.id, fn_name: "start_battle", args: start_args, sub_invokes: &[] },
    };
    g.game.mock_auths(&[by_player]).start_battle(&player, &ids[0], &ids[1], &ids[2], &ids[3]);
    assert_eq!(g.game.player_info(&player).battles, 1);

    g.e.mock_all_auths();
    g.set_theirs(&player, [MOTH; 4]);
    let (moves, _) = line(&g.battle(&player), attacker);
    let finish_args: soroban_sdk::Vec<Val> = (&player, 1u32, moves, PICK).into_val(&g.e);
    g.e.set_auths(&[]);
    assert!(g.game.try_finish_battle(&player, &1, &moves, &PICK).is_err());
    let by_stranger = MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke { contract: &g.id, fn_name: "finish_battle", args: finish_args.clone(), sub_invokes: &[] },
    };
    assert!(g.game.mock_auths(&[by_stranger]).try_finish_battle(&player, &1, &moves, &PICK).is_err());
    assert!(!g.battle(&player).finished);
    let by_player = MockAuth {
        address: &player,
        invoke: &MockAuthInvoke { contract: &g.id, fn_name: "finish_battle", args: finish_args, sub_invokes: &[] },
    };
    g.game.mock_auths(&[by_player]).finish_battle(&player, &1, &moves, &PICK);
    assert!(g.battle(&player).finished);
}

#[test]
fn t10_a_won_battle_mints_its_prize_card_at_once_and_a_lost_one_mints_nothing() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    let started = g.start(&player, &ids);
    assert_eq!(started.number, 1);
    assert_eq!(g.events_named("battle_started").len(), 1);
    let record = g.battle(&player);
    assert_eq!((record.number, record.finished, record.moves, record.prize), (1, false, 0, 0));
    assert_eq!(record.player_first, started.player_first);
    assert_eq!(record.my_cards, soroban_sdk::Vec::from_slice(&g.e, &ids));
    assert_eq!(record.my_kinds, soroban_sdk::Vec::from_slice(&g.e, &STRONG));
    for (mine, theirs) in record.my_kinds.iter().zip(record.their_kinds.iter()) {
        assert_eq!(kind_of(mine).unwrap().cost, kind_of(theirs).unwrap().cost);
    }
    let info = g.game.player_info(&player);
    assert_eq!((info.battles, info.wins, info.battle_open, info.cards), (1, 0, true, 4));

    g.set_theirs(&player, [MOTH; 4]);
    let (moves, end) = line(&g.battle(&player), attacker);
    assert_eq!(end.result, WON);
    let expected = g.e.as_contract(&g.id, || card_number(&g.e, &player, 4, PICK, 0));
    let outcome = g.game.finish_battle(&player, &1, &moves, &PICK);
    let finished = g.events_named("battle_finished");
    assert_eq!((outcome.number, outcome.result, outcome.card), (1, WON, expected));
    assert!((1..=24).contains(&outcome.prize));
    assert_eq!(g.game.owner_of(&outcome.card), player);
    assert_eq!(g.game.card_kind(&outcome.card), outcome.prize);
    assert_eq!(finished.len(), 1);
    assert_eq!(g.field::<u32>(&finished[0].1, "card"), outcome.card);
    assert_eq!(g.field::<u32>(&finished[0].1, "prize"), outcome.prize);
    let record = g.battle(&player);
    assert_eq!((record.finished, record.result, record.prize, record.prize_card, record.moves), (true, WON, outcome.prize, outcome.card, moves));
    let info = g.game.player_info(&player);
    assert_eq!((info.wins, info.prizes_won, info.cards, info.battle_open), (1, 1, 5, false));
    assert_eq!(g.made(&player), 5);

    // A lost battle mints nothing and counts a loss.
    assert_eq!(g.start(&player, &ids).number, 2);
    let (moves, end) = line(&g.battle(&player), rester);
    assert_eq!(end.result, LOST);
    let outcome = g.game.finish_battle(&player, &2, &moves, &PICK);
    assert_eq!((outcome.number, outcome.result, outcome.prize, outcome.card), (2, LOST, 0, 0));
    let info = g.game.player_info(&player);
    assert_eq!((info.battles, info.wins, info.losses, info.cards, info.prizes_won), (2, 1, 1, 5, 1));
    assert_eq!(g.game.shop_info().cards_made, 5);
}

#[test]
fn t10b_a_drawn_battle_counts_a_draw_and_mints_nothing() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    let dice = std::cell::RefCell::new(Dice(0x5DEE_CE66_D1CE_4E5B));
    for number in 1..=60 {
        g.start(&player, &ids);
        for _ in 0..300 {
            let (moves, end) = line(&g.battle(&player), wanderer(&dice));
            if end.result == DRAW {
                let outcome = g.game.finish_battle(&player, &number, &moves, &PICK);
                assert_eq!((outcome.result, outcome.prize, outcome.card), (DRAW, 0, 0));
                let info = g.game.player_info(&player);
                assert_eq!((info.draws, info.cards), (1, 4));
                // The battles before, left unfinished, each count a loss.
                assert_eq!(info.losses, number - 1);
                return;
            }
        }
    }
    panic!("no drawn line in 60 battles");
}

#[test]
fn t11_finishing_refuses_a_short_a_long_a_badly_made_or_an_illegal_list_and_a_second_time() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    assert_eq!(g.try_finish(&player, 1, 0), Err(Error::NoBattleOpen));
    let (number, moves) = g.winning_battle(&player, &ids);
    let n = count(moves);
    assert!((1..MOST_MOVES - 1).contains(&n), "{n}");
    let before = (g.game.player_info(&player), g.battle(&player), g.game.shop_info());

    // Every list cut short: the battle is not over.
    for at in 0..n {
        let short = moves & ((1u64 << (MOVE_BITS * at)) - 1);
        assert_eq!(g.try_finish(&player, number, short), Err(Error::BattleNotOver), "{at}");
    }
    // A move after the end, whatever the move.
    for code in 1..=31 {
        assert_eq!(g.try_finish(&player, number, with_move(moves, n, code)), Err(Error::MovesAfterEnd), "{code}");
    }
    // A gap, or anything past the 8th move.
    assert_eq!(g.try_finish(&player, number, with_move(moves, n + 1, REST)), Err(Error::MovesNotWellFormed));
    for bit in 40..64 {
        assert_eq!(g.try_finish(&player, number, moves | (1u64 << bit)), Err(Error::MovesNotWellFormed), "{bit}");
    }
    // Every move the rules do not allow, in place of each of the line's moves.
    let record = g.battle(&player);
    let mut illegal = 0;
    for at in 0..n {
        let before_move = moves & ((1u64 << (MOVE_BITS * at)) - 1);
        let (b, _, _) = play(&four_of(&record.my_kinds), &four_of(&record.their_kinds), &record.rolls.to_array(), before_move).unwrap();
        for code in 1..=31 {
            if b.allowed() & (1u32 << code) == 0 {
                assert_eq!(g.try_finish(&player, number, with_move(moves, at, code)), Err(Error::IllegalMove), "{at} {code}");
                illegal += 1;
            }
        }
    }
    assert!(illegal > 20);
    // Another battle's number.
    for wrong in [0, number + 1, u32::MAX] {
        assert_eq!(g.try_finish(&player, wrong, moves), Err(Error::WrongBattle));
    }
    // None of these changed anything.
    assert_eq!((g.game.player_info(&player), g.battle(&player), g.game.shop_info()), before);

    // The right list records the battle once; a second time is refused.
    g.game.finish_battle(&player, &number, &moves, &PICK);
    let after = (g.game.player_info(&player), g.battle(&player), g.game.shop_info());
    assert_eq!(after.0.cards, 5);
    assert_eq!(g.try_finish(&player, number, moves), Err(Error::NoBattleOpen));
    assert_eq!(g.try_finish(&player, number + 1, moves), Err(Error::NoBattleOpen));
    assert_eq!((g.game.player_info(&player), g.battle(&player), g.game.shop_info()), after);
}

#[test]
fn t11b_a_lost_battle_cannot_be_recorded_as_a_win() {
    // There is no result to hand in: the contract plays the moves itself.
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    g.start(&player, &ids);
    let record = g.battle(&player);
    let (losing, end) = line(&record, rester);
    assert_eq!(end.result, LOST);
    // Cut where the player's lantern is still the brighter: refused, the battle goes on.
    let (mine, theirs, rolls) = (four_of(&record.my_kinds), four_of(&record.their_kinds), record.rolls.to_array());
    let mut ahead = 0;
    for at in 1..count(losing) {
        let cut = losing & ((1u64 << (MOVE_BITS * at)) - 1);
        let (b, _, _) = play(&mine, &theirs, &rolls, cut).unwrap();
        assert!(!b.over);
        if b.sides[0].light >= b.sides[1].light {
            ahead += 1;
        }
        assert_eq!(g.try_finish(&player, 1, cut), Err(Error::BattleNotOver));
    }
    assert!(ahead > 0);
    // Another battle's winning moves, handed in for this one, play this battle's own cards.
    let other = g.wallet(0);
    let other_ids = g.give(&other, &STRONG);
    let (_, winning) = g.winning_battle(&other, &other_ids);
    match play(&mine, &theirs, &rolls, winning) {
        Ok((b, _, _)) if b.over => assert_eq!(g.try_finish(&player, 1, winning).map(|o| o.result), Ok(b.result)),
        Ok(_) => assert_eq!(g.try_finish(&player, 1, winning), Err(Error::BattleNotOver)),
        Err(_) => assert!(g.try_finish(&player, 1, winning).is_err()),
    }
    if !g.battle(&player).finished {
        let outcome = g.game.finish_battle(&player, &1, &losing, &PICK);
        assert_eq!((outcome.result, outcome.card), (LOST, 0));
    }
    let info = g.game.player_info(&player);
    assert_eq!(info.wins + info.losses + info.draws, 1);
    assert_eq!(info.cards, 4 + info.wins);
}

#[test]
fn t12_another_wallet_cannot_finish_or_change_a_players_battle() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let other = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    let (number, moves) = g.winning_battle(&player, &ids);
    // The other wallet has no battle of its own: nothing to finish.
    assert_eq!(g.try_finish(&other, number, moves), Err(Error::NoBattleOpen));
    assert_eq!(g.try_board(&other, moves), Err(Error::NoBattleOpen));
    // A battle of its own, played and finished, leaves the player's as it was.
    let other_ids = g.give(&other, &[MOTH, MOTH, MOTH, MOTH]);
    g.start(&other, &other_ids);
    let (losing, _) = line(&g.battle(&other), rester);
    g.game.finish_battle(&other, &1, &losing, &PICK);
    let record = g.battle(&player);
    assert!(!record.finished);
    assert_eq!(record.number, number);
    assert_eq!(g.game.finish_battle(&player, &number, &moves, &PICK).result, WON);
}

/// What one call used of the network, as the network budgets it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Used {
    write_entries: u32,
    write_bytes: u32,
    event_bytes: u32,
    memory_reads: u32,
    disk_reads: u32,
    disk_read_bytes: u32,
}

fn used(e: &Env) -> Used {
    let r = e.cost_estimate().resources();
    Used {
        write_entries: r.write_entries,
        write_bytes: r.write_bytes,
        event_bytes: r.contract_events_size_bytes,
        memory_reads: r.memory_read_entries,
        disk_reads: r.disk_read_entries,
        disk_read_bytes: r.disk_read_bytes,
    }
}

/// How often the last call drew random bytes and how many, as the host meters
/// it: a call's first draw seeds its own generator with 32 bytes.
fn draws(e: &Env) -> (u64, Option<u64>) {
    let t = e.cost_estimate().budget().tracker(soroban_sdk::xdr::ContractCostType::ChaCha20DrawBytes);
    (t.iterations, t.inputs)
}

#[test]
fn t13_a_start_writes_the_same_records_of_the_same_size_whatever_its_random_bytes() {
    // The network budgets a call from a trial run with other random numbers.
    // Seeds run until each of the computer's 4 places has drawn every rarity (review F17).
    for open_before in [false, true] {
        let mut seen: StdVec<(Used, std::collections::BTreeSet<StdVec<u8>>)> = StdVec::new();
        let mut rarities = std::collections::BTreeSet::new();
        let mut seed = 0;
        while rarities.len() < 16 {
            assert!(seed < 3_000, "every rarity in every place: {rarities:?}");
            let g = Game::new(5);
            let player = g.wallet(0);
            let ids = g.give(&player, &STRONG);
            if open_before {
                g.start(&player, &ids);
            }
            let records = ledger(&g);
            g.seed(10_000 + seed);
            g.start(&player, &ids);
            assert_eq!(draws(&g.e), (2, Some(32 + 160)), "the battle's 160 bytes, drawn once");
            let used = used(&g.e);
            for (place, kind) in g.battle(&player).their_kinds.iter().enumerate() {
                rarities.insert((place, kind_of(kind).unwrap().rarity));
            }
            seen.push((used, written_since(&records, &g).into_iter().filter(|key| !is_nonce(key)).collect()));
            seed += 1;
        }
        for (used, keys) in seen.iter() {
            assert_eq!((used, keys), (&seen[0].0, &seen[0].1));
        }
        assert!(seen[0].0.write_entries > 0);
    }
}

/// A drawn battle of `who`'s and its moves: battles started until a random line draws.
fn drawn_battle(g: &Game, who: &Address, ids: &[u32]) -> (u32, u64) {
    let dice = std::cell::RefCell::new(Dice(0x5DEE_CE66_D1CE_4E5B));
    for _ in 0..60 {
        let number = g.start(who, ids).number;
        for _ in 0..300 {
            let (moves, end) = line(&g.battle(who), wanderer(&dice));
            if end.result == DRAW {
                return (number, moves);
            }
        }
    }
    panic!("no drawn line in 60 battles");
}

/// What one finish writes, from one state, with the finish's own seed `seed`,
/// and the random bytes it drew.
fn finish_footprint(result: u32, seed: u32) -> (BattleOutcome, Used, std::collections::BTreeSet<StdVec<u8>>, (u64, Option<u64>)) {
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    g.seed(1);
    let (number, moves) = match result {
        WON => g.winning_battle(&player, &ids),
        LOST => {
            let number = g.start(&player, &ids).number;
            (number, line(&g.battle(&player), rester).0)
        }
        _ => drawn_battle(&g, &player, &ids),
    };
    let records = ledger(&g);
    g.seed(100_000 + seed);
    let outcome = g.game.finish_battle(&player, &number, &moves, &PICK);
    assert_eq!(outcome.result, result);
    let used = used(&g.e);
    let drawn = draws(&g.e);
    (outcome, used, written_since(&records, &g).into_iter().filter(|key| !is_nonce(key)).collect(), drawn)
}

#[test]
fn t13b_a_finish_writes_the_same_records_of_the_same_size_whatever_its_random_bytes() {
    // Its own random bytes give only the prize card's kind. A won finish draws
    // those 3 bytes and no more, and runs until the prize has been every one of
    // the 24 kinds (closing check, F17). A lost and a drawn finish draw no random
    // byte at all, so no random value can change what they write or mint.
    let mut first = None;
    let mut kinds = std::collections::BTreeSet::new();
    let mut seed = 0;
    while kinds.len() < KINDS.len() {
        assert!(seed < 5_000, "every prize kind: {kinds:?}");
        let (outcome, used, keys, drawn) = finish_footprint(WON, seed);
        assert_eq!(drawn, (2, Some(32 + 3)), "seed {seed}: the prize's 3 bytes, drawn once");
        kinds.insert(outcome.prize);
        let now = (outcome.card, used, keys);
        match &first {
            None => first = Some(now),
            Some(first) => assert_eq!(&now, first, "seed {seed}"),
        }
        seed += 1;
    }
    for result in [LOST, DRAW] {
        let first = finish_footprint(result, 0);
        assert_eq!((first.0.prize, first.0.card, first.3), (0, 0, (0, Some(0))), "result {result}");
        for seed in 1..20 {
            let (outcome, used, keys, drawn) = finish_footprint(result, seed);
            assert_eq!((outcome.prize, outcome.card, used, keys, drawn), (0, 0, first.1.clone(), first.2.clone(), (0, Some(0))), "result {result}, seed {seed}");
        }
    }
}


#[test]
fn t14_packs_with_different_cards_write_the_same_records_of_the_same_size() {
    let mut seen: StdVec<(StdVec<u32>, Used)> = StdVec::new();
    // The same state every time; only the random seed changes.
    for seed in 0..6 {
        let g = Game::new(5);
        let buyer = g.wallet(10 * XLM);
        g.seed(seed);
        let cards = g.game.buy_pack(&buyer, &PICK);
        let used = used(&g.e);
        seen.push((cards.iter().map(|c| c.kind).collect(), used));
    }
    assert!(seen.iter().any(|(kinds, _)| *kinds != seen[0].0), "the packs differ");
    for (_, used) in seen.iter() {
        assert_eq!(*used, seen[0].1);
    }
}

/* ------------------------------------------------------------------ */
/* Reading, sending cards, keeping records alive                     */
/* ------------------------------------------------------------------ */

#[test]
fn t15_cards_of_answers_at_most_25_from_the_place_asked() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give_many(&player, &[MOTH; 30]);
    let ids_of = |start: u32, count: u32| -> StdVec<u32> {
        g.game.cards_of(&player, &start, &count).iter().map(|c| c.id).collect()
    };
    assert_eq!(ids_of(0, 25), ids[0..25]);
    assert_eq!(ids_of(0, 26), ids[0..25]);
    assert_eq!(ids_of(0, 24), ids[0..24]);
    assert_eq!(ids_of(25, 25), ids[25..30]);
    assert_eq!(ids_of(29, 1), ids[29..30]);
    assert_eq!(ids_of(30, 1), StdVec::<u32>::new());
    assert_eq!(ids_of(u32::MAX, u32::MAX), StdVec::<u32>::new());
    assert_eq!(ids_of(3, 0), StdVec::<u32>::new());
    assert!(g.game.cards_of(&player, &0, &25).iter().all(|c| c.kind == MOTH));
    assert_eq!(g.game.cards_of(&g.wallet(0), &0, &25).len(), 0);
}

#[test]
fn t16_a_card_sent_away_battles_for_its_new_holder_only_and_its_battle_waits_for_it() {
    let g = Game::new(5);
    let first = g.wallet(0);
    let second = g.wallet(0);
    let a = g.give(&first, &STRONG);
    let b = g.give(&second, &[MOTH, MOTH, MOTH]);
    let (number, moves) = g.winning_battle(&first, &a);
    // Sent away during the battle: the battle cannot be recorded, nor a new one started with it.
    g.game.transfer(&first, &second, &a[0]);
    assert_eq!(g.game.owner_of(&a[0]), second);
    assert_eq!(g.try_finish(&first, number, moves), Err(Error::NotYourCard));
    assert_eq!(g.try_start(&first, &a), Err(Error::NotYourCard));
    // Its new holder battles with it.
    assert!(g.try_start(&second, &[a[0], b[0], b[1], b[2]]).is_ok());
    // Sent back, the first battle can be recorded, and the second holder's cannot.
    g.game.transfer(&second, &first, &a[0]);
    assert_eq!(g.try_finish(&first, number, moves).map(|o| o.result), Ok(WON));
    let (losing, _) = line(&g.battle(&second), rester);
    assert_eq!(g.try_finish(&second, 1, losing), Err(Error::NotYourCard));
    assert_eq!((g.game.player_info(&first).cards, g.game.player_info(&second).cards), (5, 3));
    // Sending a card needs its holder's signature.
    g.e.set_auths(&[]);
    assert!(g.game.try_transfer(&first, &second, &a[1]).is_err());
}

#[test]
fn t16b_a_battle_cannot_be_finished_while_any_of_its_four_cards_is_away() {
    // Review F16: each place in turn, as t08 does for a start.
    for place in 0..4 {
        let g = Game::new(5);
        let player = g.wallet(0);
        let friend = g.wallet(0);
        let ids = g.give(&player, &STRONG);
        let (number, moves) = g.winning_battle(&player, &ids);
        g.game.transfer(&player, &friend, &ids[place]);
        assert_eq!(g.try_finish(&player, number, moves), Err(Error::NotYourCard), "place {place}");
        assert!(!g.battle(&player).finished);
        g.game.transfer(&friend, &player, &ids[place]);
        assert_eq!(g.try_finish(&player, number, moves).map(|o| o.result), Ok(WON), "place {place}");
    }
}

#[test]
fn t17_every_write_keeps_the_game_and_the_records_it_touched_alive() {
    let g = Game::new(5);
    let player = g.wallet(10 * XLM);
    let cards = g.game.buy_pack(&player, &PICK);
    let ids: StdVec<u32> = cards.iter().map(|c| c.id).collect();
    let ttl_of = |key: DataKey| g.e.as_contract(&g.id, || g.e.storage().persistent().get_ttl(&key));
    let instance_ttl = || g.e.as_contract(&g.id, || g.e.storage().instance().get_ttl());
    assert_eq!(instance_ttl(), KEEP_ALIVE);
    assert_eq!(ttl_of(DataKey::DuelPlayer(player.clone())), KEEP_ALIVE);
    assert_eq!(ttl_of(DataKey::DuelLastPack(player.clone())), KEEP_ALIVE);
    assert_eq!(ttl_of(DataKey::DuelCardKind(ids[0])), KEEP_ALIVE);
    // Two days later a start tops the game, the player and its cards up again.
    let two_days = 2 * 17_280;
    g.e.ledger().set_sequence_number(g.e.ledger().sequence() + two_days);
    assert_eq!(ttl_of(DataKey::DuelCardKind(ids[0])), KEEP_ALIVE - two_days);
    g.start(&player, &ids[..4]);
    assert_eq!(instance_ttl(), KEEP_ALIVE);
    assert_eq!(ttl_of(DataKey::DuelPlayer(player.clone())), KEEP_ALIVE);
    assert_eq!(ttl_of(DataKey::DuelBattle(player.clone())), KEEP_ALIVE);
    for id in &ids[..4] {
        assert_eq!(ttl_of(DataKey::DuelCardKind(*id)), KEEP_ALIVE);
    }
    // The card left out of the battle was not touched.
    assert_eq!(ttl_of(DataKey::DuelCardKind(ids[4])), KEEP_ALIVE - two_days);
    // Two days later again, finishing does the same.
    g.e.ledger().set_sequence_number(g.e.ledger().sequence() + two_days);
    let (moves, _) = line(&g.battle(&player), rester);
    g.game.finish_battle(&player, &1, &moves, &PICK);
    assert_eq!(instance_ttl(), KEEP_ALIVE);
    assert_eq!(ttl_of(DataKey::DuelPlayer(player.clone())), KEEP_ALIVE);
    assert_eq!(ttl_of(DataKey::DuelBattle(player.clone())), KEEP_ALIVE);
    for id in &ids[..4] {
        assert_eq!(ttl_of(DataKey::DuelCardKind(*id)), KEEP_ALIVE);
    }
    assert_eq!(ttl_of(DataKey::DuelCardKind(ids[4])), KEEP_ALIVE - 2 * two_days);
}

#[test]
fn t18_the_game_keeps_no_money_and_has_no_call_that_sends_any() {
    let g = Game::new(5);
    let player = g.wallet(20 * XLM);
    let cards = g.game.buy_pack(&player, &PICK);
    let ids: StdVec<u32> = cards.iter().map(|c| c.id).collect();
    g.start(&player, &ids[..4]);
    let (moves, _) = line(&g.battle(&player), rester);
    g.game.finish_battle(&player, &1, &moves, &PICK);
    g.game.buy_pack(&player, &PICK);
    assert_eq!(g.balance(&g.id), 0);
    assert_eq!(g.balance(&g.owner), 10 * XLM);
    assert_eq!(g.balance(&player), 10 * XLM);
}

#[test]
fn t19_the_board_read_is_the_engine_s_own_play_and_writes_nothing() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    g.start(&player, &ids);
    let record = g.battle(&player);
    let (mine, theirs, rolls) = (four_of(&record.my_kinds), four_of(&record.their_kinds), record.rolls.to_array());
    let dice = std::cell::RefCell::new(Dice(0x0BAD_5EED_1234_ABCD));
    let (moves, _) = line(&record, wanderer(&dice));
    for at in 0..=count(moves) {
        let part = if at == MOST_MOVES { moves } else { moves & ((1u64 << (MOVE_BITS * at)) - 1) };
        let records = ledger(&g);
        let view = g.game.battle_board(&player, &part);
        assert!(written_since(&records, &g).is_empty(), "a read writes nothing");
        let (b, log, taken) = play(&mine, &theirs, &rolls, part).unwrap();
        let lanes = |side: usize| -> soroban_sdk::Vec<u32> {
            soroban_sdk::Vec::from_slice(&g.e, &b.sides[side].lanes.map(|card| lane_value(&card)))
        };
        assert_eq!(view.number, 1);
        assert_eq!((view.over, view.moves_taken, view.allowed), (b.over, taken, b.allowed()));
        assert_eq!(view.steps, soroban_sdk::Vec::from_slice(&g.e, &log.steps[..log.used]));
        assert_eq!((view.player_light, view.computer_light), (b.sides[0].light.max(0) as u32, b.sides[1].light.max(0) as u32));
        assert_eq!((view.player_turns, view.computer_turns), (b.sides[0].turns, b.sides[1].turns));
        assert_eq!(view.glow, if b.over { 0 } else { glow(b.sides[0].turns) });
        assert_eq!(view.my_hand, soroban_sdk::Vec::from_slice(&g.e, &b.sides[0].hand));
        assert_eq!(view.their_hand, b.sides[1].in_hand());
        assert_eq!((view.my_lanes, view.their_lanes), (lanes(0), lanes(1)));
        assert_eq!(view.my_cards, record.my_cards);
        assert_eq!(view.player_first, record.player_first);
        if b.over {
            assert_eq!((view.result, view.why), (b.result, b.why));
        } else {
            assert_eq!(b.next, PLAYER);
            assert_eq!((view.result, view.why), (0, 0));
        }
    }
    // A lane's value reads back: kind, attack, health, and whether it strikes next turn.
    let card = Card { kind: 24, attack: 9, health: 8, full: 8, ability: MEND, alive: true, warm: true };
    assert_eq!(lane_value(&card), 24 + 32 * 9 + 1024 * 8 + 32_768);
    // The read refuses what finishing refuses.
    assert_eq!(g.try_board(&player, with_move(moves, count(moves), REST)), Err(Error::MovesAfterEnd));
    assert_eq!(g.try_board(&player, 1u64 << 45), Err(Error::MovesNotWellFormed));
    let first_allowed = g.game.battle_board(&player, &0).allowed;
    let illegal: u32 = (1..32).find(|code| first_allowed & (1u32 << code) == 0).unwrap();
    assert_eq!(g.try_board(&player, u64::from(illegal)), Err(Error::IllegalMove));
    // Once recorded, the read shows the finished battle.
    g.game.finish_battle(&player, &1, &moves, &PICK);
    let view = g.game.battle_board(&player, &moves);
    assert!(view.finished && view.over);
}


#[test]
fn t20_an_approved_wallet_can_send_a_card_and_a_sent_card_keeps_its_kind_alive() {
    let g = Game::new(5);
    let holder = g.wallet(0);
    let helper = g.wallet(0);
    let friend = g.wallet(0);
    let ids = g.give(&holder, &[MOTH, OWL]);
    // Without an approval the helper cannot send the card.
    assert!(g.game.try_transfer_from(&helper, &holder, &friend, &ids[0]).is_err());
    let until = g.e.ledger().sequence() + 100;
    g.game.approve(&holder, &helper, &ids[0], &until);
    assert_eq!(g.game.get_approved(&ids[0]), Some(helper.clone()));
    // Two days later the helper sends it; the card keeps its kind, kept alive again.
    g.e.ledger().set_sequence_number(g.e.ledger().sequence() + 2 * 17_280 - 200);
    let ttl_of = |id: u32| g.e.as_contract(&g.id, || g.e.storage().persistent().get_ttl(&DataKey::DuelCardKind(id)));
    assert!(ttl_of(ids[0]) < KEEP_ALIVE_BELOW);
    // The approval ran out with the time that passed; the holder approves again.
    let until = g.e.ledger().sequence() + 100;
    g.game.approve(&holder, &helper, &ids[0], &until);
    // Each holder's collection, as the page reads it.
    let held = |who: &Address| -> StdVec<u32> { g.game.cards_of(who, &0, &25).iter().map(|c| c.id).collect() };
    g.game.transfer_from(&helper, &holder, &friend, &ids[0]);
    assert_eq!(g.game.owner_of(&ids[0]), friend);
    assert_eq!(g.game.card_kind(&ids[0]), MOTH);
    assert_eq!(ttl_of(ids[0]), KEEP_ALIVE);
    assert_eq!((held(&holder), held(&friend)), (std::vec![ids[1]], std::vec![ids[0]]));
    // A plain send by the holder keeps the kind alive too.
    assert!(ttl_of(ids[1]) < KEEP_ALIVE_BELOW);
    g.game.transfer(&holder, &friend, &ids[1]);
    assert_eq!(ttl_of(ids[1]), KEEP_ALIVE);
    assert_eq!((held(&holder), held(&friend)), (std::vec![], std::vec![ids[0], ids[1]]));
    // Approval for all: the operator can send any card of the holder's.
    let more = g.give(&friend, &[WOLF]);
    let until = g.e.ledger().sequence() + 100;
    g.game.approve_for_all(&friend, &helper, &until);
    assert!(g.game.is_approved_for_all(&friend, &helper));
    g.game.transfer_from(&helper, &friend, &holder, &more[0]);
    assert_eq!(g.game.owner_of(&more[0]), holder);
    assert_eq!((held(&holder), held(&friend)), (std::vec![more[0]], std::vec![ids[0], ids[1]]));
    assert_eq!(g.game.player_info(&friend).cards, 2);
    // A card nobody has cannot be sent: OpenZeppelin's own refusal, 200.
    let missing = ids[0] ^ ids[1] ^ more[0] ^ 1;
    let refused = soroban_sdk::Error::from_contract_error(200);
    assert_eq!(g.game.try_transfer(&holder, &friend, &missing), Err(Ok(refused)));
    assert_eq!(g.game.try_transfer_from(&helper, &friend, &holder, &missing), Err(Ok(refused)));
}

/// A program that calls the game and throws away any pack without a
/// legendary card (review F2): it fails on purpose, which undoes the call.
#[contract]
struct Picky;

#[contractimpl]
impl Picky {
    pub fn keep_only_legendary(e: Env, game: Address, buyer: Address) -> u32 {
        let cards = LanternDuelClient::new(&e, &game).buy_pack(&buyer, &PICK);
        for card in cards.iter() {
            if kind_of(card.kind).unwrap().rarity == LEGENDARY {
                return card.kind;
            }
        }
        panic!("no legendary card");
    }
}

#[test]
fn t21_a_program_can_throw_away_a_pack_but_pays_for_every_pack_it_keeps() {
    // A known limit, not a promise kept: the program keeps only packs it
    // likes. A thrown-away pack moves no money and makes no card; a kept one
    // is paid in full to the shop's owner, and nobody else loses anything.
    let g = Game::new(5);
    let picky = g.e.register(Picky, ());
    let buyer = g.wallet(1_000 * XLM);
    g.e.mock_all_auths_allowing_non_root_auth();
    let client = PickyClient::new(&g.e, &picky);
    let mut kept = 0;
    let mut thrown = 0;
    for _ in 0..60 {
        let before = (g.balance(&buyer), g.game.player_info(&buyer).cards, g.game.shop_info().cards_made);
        if client.try_keep_only_legendary(&g.id, &buyer).is_ok() {
            kept += 1;
            assert_eq!(g.balance(&buyer), before.0 - 5 * XLM);
            assert_eq!(g.game.player_info(&buyer).cards, before.1 + 5);
        } else {
            thrown += 1;
            assert_eq!((g.balance(&buyer), g.game.player_info(&buyer).cards, g.game.shop_info().cards_made), before);
        }
    }
    assert!(kept > 0 && thrown > 0, "kept {kept}, thrown {thrown}");
    assert_eq!(g.balance(&g.owner), i128::from(kept) * 5 * XLM);
    assert_eq!(g.game.player_info(&buyer).packs, kept);
}

/// Two games built the same way, so their wallets have the same addresses.
fn twin_games() -> (Game, Game) {
    (Game::new(5), Game::new(5))
}

/// Every record in the test ledger, by key: its entry and its life, as bytes.
fn ledger(g: &Game) -> std::collections::BTreeMap<StdVec<u8>, StdVec<u8>> {
    g.e.to_ledger_snapshot()
        .ledger_entries
        .iter()
        .map(|(key, (entry, live))| {
            let mut value = entry.to_xdr(Limits::none()).unwrap();
            value.extend_from_slice(&live.unwrap_or(0).to_be_bytes());
            (key.to_xdr(Limits::none()).unwrap(), value)
        })
        .collect()
}

/// The test host's record of an authorization's nonce: written by the mocked
/// signatures, with a number from the random seed. On the network the wallet's
/// own signature as the sender has none.
fn is_nonce(key: &[u8]) -> bool {
    use soroban_sdk::xdr::{LedgerKey, ReadXdr, ScVal};
    matches!(LedgerKey::from_xdr(key, Limits::none()), Ok(LedgerKey::ContractData(data)) if matches!(data.key, ScVal::LedgerKeyNonce(_)))
}

/// The keys of the records the last call wrote, changed the life of, or removed
/// (the third reviewer's probe r6, made a shipped test).
fn written_since(before: &std::collections::BTreeMap<StdVec<u8>, StdVec<u8>>, g: &Game) -> std::collections::BTreeSet<StdVec<u8>> {
    let after = ledger(g);
    let mut keys: std::collections::BTreeSet<StdVec<u8>> =
        after.iter().filter(|(key, value)| before.get(*key) != Some(*value)).map(|(key, _)| key.clone()).collect();
    keys.extend(before.keys().filter(|key| !after.contains_key(*key)).cloned());
    keys
}

/// Whether any of OpenZeppelin's shop-wide records exists: the list of all cards and its counters.
fn shop_wide_records(g: &Game) -> StdVec<std::string::String> {
    use soroban_sdk::xdr::{LedgerEntryData, ScVal};
    let names = ["GlobalTokens", "GlobalTokensIndex", "TotalSupply", "TokenIdCounter"];
    let mut keys = StdVec::new();
    for (key, (entry, _)) in g.e.to_ledger_snapshot().ledger_entries.iter() {
        keys.push(std::format!("{key:?}"));
        // OpenZeppelin keeps its counts (`TotalSupply`, `TokenIdCounter`) inside
        // a contract's instance, not as records of their own (review F14).
        if let LedgerEntryData::ContractData(data) = &entry.data {
            if let ScVal::ContractInstance(instance) = &data.val {
                if let Some(storage) = &instance.storage {
                    keys.extend(storage.iter().map(|item| std::format!("{:?}", item.key)));
                }
            }
        }
    }
    keys.into_iter().filter(|key| names.iter().any(|name| key.contains(name))).collect()
}

/// What `who`'s next pack writes, as the network would see it: the cards'
/// numbers, their places in `who`'s collection, the written entries and bytes,
/// and the keys of the records it wrote.
fn pack_footprint(g: &Game, who: &Address, seed: u32) -> (StdVec<u32>, StdVec<u32>, u32, u32, std::collections::BTreeSet<StdVec<u8>>) {
    let before = g.game.player_info(who).cards;
    let records = ledger(g);
    g.seed(seed);
    let pack = g.game.buy_pack(who, &PICK);
    let used = used(&g.e);
    let keys = written_since(&records, g);
    let ids: StdVec<u32> = pack.iter().map(|c| c.id).collect();
    let held: StdVec<u32> = g.game.cards_of(who, &0, &25).iter().map(|c| c.id).collect();
    let places = ids.iter().map(|id| held.iter().position(|h| h == id).unwrap() as u32).collect();
    assert!(places == (before..before + 5).collect::<StdVec<u32>>());
    (ids, places, used.write_entries, used.write_bytes, keys)
}

#[test]
fn t22_another_wallet_s_new_cards_never_change_what_a_pack_or_a_prize_writes() {
    // Review F1 and F10: the page's trial run and the real run must write the
    // same records. Between them, other wallets buy packs and win prize cards;
    // the buyer's pack and the player's prize still write exactly the same
    // records, compared by key, and no shop-wide record ever exists.
    let (quiet, busy) = twin_games();
    let mut packs = StdVec::new();
    let mut prizes = StdVec::new();
    for g in [&quiet, &busy] {
        let first = g.wallet(100 * XLM);
        let player = g.wallet(0);
        let others = [g.wallet(100 * XLM), g.wallet(100 * XLM)];
        g.game.buy_pack(&first, &PICK);
        let hand = g.give(&player, &STRONG);
        g.seed(4_242);
        let (number, moves) = g.winning_battle(&player, &hand);
        if std::ptr::eq(g, &busy) {
            for other in others.iter() {
                g.game.buy_pack(other, &PICK);
                let hand = g.give(other, &STRONG);
                let (n, m) = g.winning_battle(other, &hand);
                assert_ne!(g.game.finish_battle(other, &n, &m, &PICK).card, 0);
            }
        }
        packs.push(pack_footprint(g, &first, 7));
        let records = ledger(g);
        g.seed(11);
        let outcome = g.game.finish_battle(&player, &number, &moves, &PICK);
        prizes.push((outcome.card, written_since(&records, g)));
        assert_eq!(shop_wide_records(g), StdVec::<std::string::String>::new());
    }
    assert!(busy.game.shop_info().cards_made > quiet.game.shop_info().cards_made + 10);
    assert!(!packs[0].4.is_empty() && !prizes[0].1.is_empty());
    assert_eq!(packs[0], packs[1]);
    assert_eq!(prizes[0], prizes[1]);
}

#[test]
fn t27_starting_again_counts_an_unfinished_battle_as_a_loss_and_it_can_no_longer_be_recorded() {
    let g = Game::new(5);
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    let (first, moves) = g.winning_battle(&player, &ids);
    let info = g.game.player_info(&player);
    assert_eq!((info.battles, info.losses, info.battle_open), (1, 0, true));
    // Walking away records nothing until the next start.
    assert_eq!(g.start(&player, &ids).number, 2);
    let info = g.game.player_info(&player);
    assert_eq!((info.battles, info.losses, info.wins, info.battle_open), (2, 1, 0, true));
    assert_eq!(g.try_finish(&player, first, moves), Err(Error::WrongBattle));
    // A battle finished before the next start is not counted again.
    let (losing, _) = line(&g.battle(&player), rester);
    g.game.finish_battle(&player, &2, &losing, &PICK);
    assert_eq!(g.game.player_info(&player).losses, 2);
    assert_eq!(g.start(&player, &ids).number, 3);
    let info = g.game.player_info(&player);
    assert_eq!((info.battles, info.losses, info.battle_open, info.cards), (3, 2, true, 4));
}

#[test]
fn t29_a_prize_card_s_number_comes_from_the_wallet_its_count_and_every_byte_of_the_pick() {
    // Review F12 for prizes: the same wallet, the same count, picks that differ
    // in one high bit of any byte, five different numbers.
    let mut numbers = StdVec::new();
    for pick in [PICK, PICK ^ (1 << 7), PICK ^ (1 << 15), PICK ^ (1 << 23), PICK ^ (1 << 31)] {
        let g = Game::new(5);
        let player = g.wallet(0);
        let ids = g.give(&player, &STRONG);
        let (number, moves) = g.winning_battle(&player, &ids);
        let outcome = g.game.finish_battle(&player, &number, &moves, &pick);
        assert_eq!(outcome.card, g.e.as_contract(&g.id, || card_number(&g.e, &player, 4, pick, 0)));
        numbers.push(outcome.card);
    }
    let distinct: std::collections::BTreeSet<u32> = numbers.iter().copied().collect();
    assert_eq!(distinct.len(), 5);
}

/// A program that records the player's battle and throws away any result
/// without a legendary prize card: it fails on purpose, which undoes the call.
#[contract]
struct Choosy;

#[contractimpl]
impl Choosy {
    pub fn keep_only_a_legendary_prize(e: Env, game: Address, player: Address, number: u32, moves: u64) -> u32 {
        let outcome = LanternDuelClient::new(&e, &game).finish_battle(&player, &number, &moves, &PICK);
        if kind_of(outcome.prize).map(|k| k.rarity) == Some(LEGENDARY) {
            return outcome.prize;
        }
        panic!("not a legendary prize");
    }
}

#[test]
fn t30_a_program_can_throw_away_a_prize_but_a_battle_is_recorded_once() {
    // A known limit, not a promise kept: a program can undo a finish whose
    // prize card it does not like and try again, paying the network's fee
    // each time. An undone call changes nothing; the battle is recorded once.
    let g = Game::new(5);
    let choosy = g.e.register(Choosy, ());
    let player = g.wallet(0);
    let ids = g.give(&player, &STRONG);
    let (number, moves) = g.winning_battle(&player, &ids);
    g.e.mock_all_auths_allowing_non_root_auth();
    let client = ChoosyClient::new(&g.e, &choosy);
    let mut thrown = 0;
    let mut kept = None;
    for seed in 0..2_000 {
        g.seed(seed);
        let before = (g.game.player_info(&player), g.battle(&player), g.game.shop_info());
        match client.try_keep_only_a_legendary_prize(&g.id, &player, &number, &moves) {
            Ok(Ok(prize)) => {
                kept = Some(prize);
                break;
            }
            _ => {
                thrown += 1;
                assert_eq!((g.game.player_info(&player), g.battle(&player), g.game.shop_info()), before);
            }
        }
    }
    let prize = kept.expect("a legendary prize in 2,000 tries");
    assert!(thrown > 0);
    assert_eq!(kind_of(prize).unwrap().rarity, LEGENDARY);
    let info = g.game.player_info(&player);
    assert_eq!((info.wins, info.prizes_won, info.cards), (1, 1, 5));
    assert_eq!(client.try_keep_only_a_legendary_prize(&g.id, &player, &number, &moves).is_err(), true);
}

#[test]
fn t25_numbers_taken_in_advance_cannot_block_a_wallet() {
    // Review F9: a wallet's next card numbers depend on the number its call
    // picks, so cards placed in advance on the numbers of one pick are passed
    // over by a call with another pick: it writes what it writes in a quiet game.
    let (quiet, blocked) = twin_games();
    let mut found = StdVec::new();
    let mut buyers = StdVec::new();
    for g in [&quiet, &blocked] {
        let buyer = g.wallet(100 * XLM);
        let other = g.wallet(0);
        g.game.buy_pack(&buyer, &PICK);
        if std::ptr::eq(g, &blocked) {
            // Someone took the buyer's next 12 numbers for the pick PICK + 1.
            g.e.as_contract(&g.id, || {
                for attempt in 0..12 {
                    let id = card_number(&g.e, &buyer, 5, PICK + 1, attempt);
                    Base::mint(&g.e, &other, id);
                    Enumerable::add_to_owner_enumeration(&g.e, &other, id);
                    g.e.storage().persistent().set(&DataKey::DuelCardKind(id), &WOLF);
                }
            });
        }
        found.push(pack_footprint(g, &buyer, 9));
        buyers.push(buyer);
    }
    assert_eq!(found[0], found[1]);
    // The taken numbers are real: with the pick they were taken for, the
    // buyer's next card would pass over all 12.
    let g = &blocked;
    let (first_free, thirteenth) = g.e.as_contract(&g.id, || {
        (
            free_card_number(&g.e, &buyers[1], 10, PICK + 1, |id| kind_of_card(&g.e, id).is_some()),
            card_number(&g.e, &buyers[1], 10, PICK + 1, 0),
        )
    });
    let taken_first = g.e.as_contract(&g.id, || card_number(&g.e, &buyers[1], 5, PICK + 1, 0));
    assert_eq!(g.game.card_kind(&taken_first), WOLF);
    assert_eq!(first_free, thirteenth, "count 10 is not taken");
    let passed = g.e.as_contract(&g.id, || free_card_number(&g.e, &buyers[1], 5, PICK + 1, |id| kind_of_card(&g.e, id).is_some()));
    assert_eq!(passed, g.e.as_contract(&g.id, || card_number(&g.e, &buyers[1], 5, PICK + 1, 12)));
}

#[test]
fn t23_a_card_sent_to_a_buyer_moves_the_places_its_next_pack_writes() {
    // A known limit, not a promise kept: a wallet's collection is a list, so a
    // card someone sends it between its trial run and its real run moves the
    // places the pack writes (the numbers stay), and the network refuses the
    // pack. The page then says something changed and to try again.
    let (quiet, busy) = twin_games();
    let mut found = StdVec::new();
    for g in [&quiet, &busy] {
        let first = g.wallet(100 * XLM);
        let friend = g.wallet(0);
        let gift = g.give(&friend, &[MOTH]);
        g.game.buy_pack(&first, &PICK);
        if std::ptr::eq(g, &busy) {
            g.game.transfer(&friend, &first, &gift[0]);
        }
        found.push(pack_footprint(g, &first, 7));
    }
    assert_eq!(found[0].0, found[1].0, "the numbers stay");
    assert_ne!(found[0].1, found[1].1, "the places move");
}

#[test]
fn t24_a_number_another_card_has_is_never_given_again() {
    // Two wallets' numbers can meet (a 32-bit number from each wallet). Here
    // another card already has the buyer's first number: the buyer's card takes
    // the next one, and the other card keeps its holder and kind.
    let g = Game::new(5);
    let buyer = g.wallet(10 * XLM);
    let other = g.wallet(0);
    let (first, second) = g.e.as_contract(&g.id, || (card_number(&g.e, &buyer, 0, PICK, 0), card_number(&g.e, &buyer, 0, PICK, 1)));
    assert_ne!(first, second);
    g.e.as_contract(&g.id, || {
        Base::mint(&g.e, &other, first);
        Enumerable::add_to_owner_enumeration(&g.e, &other, first);
        g.e.storage().persistent().set(&DataKey::DuelCardKind(first), &WOLF);
    });
    let pack = g.game.buy_pack(&buyer, &PICK);
    assert_eq!(pack.get(0).unwrap().id, second);
    assert_eq!((g.game.owner_of(&first), g.game.card_kind(&first)), (other.clone(), WOLF));
    let ids: StdVec<u32> = pack.iter().map(|c| c.id).collect();
    assert!(!ids.contains(&first));
    // The search itself: a number taken is passed over, in order.
    let picked = g.e.as_contract(&g.id, || free_card_number(&g.e, &buyer, 3, PICK, |id| id == card_number(&g.e, &buyer, 3, PICK, 0) || id == card_number(&g.e, &buyer, 3, PICK, 1)));
    assert_eq!(picked, g.e.as_contract(&g.id, || card_number(&g.e, &buyer, 3, PICK, 2)));
}

#[test]
fn t26_every_byte_of_the_pick_counts() {
    // Review F12: cards placed in advance on a wallet's next numbers for a pick
    // that differs from the call's own in one high bit of any byte are passed
    // over too. A contract that read only part of the pick would make those
    // numbers the call's own, and the pack would write other records.
    for bit in [7, 15, 23, 31] {
        let blocking = PICK ^ (1u32 << bit);
        let (quiet, blocked) = twin_games();
        let mut found = StdVec::new();
        for g in [&quiet, &blocked] {
            let buyer = g.wallet(100 * XLM);
            let other = g.wallet(0);
            g.game.buy_pack(&buyer, &PICK);
            if std::ptr::eq(g, &blocked) {
                g.e.as_contract(&g.id, || {
                    for attempt in 0..12 {
                        let id = card_number(&g.e, &buyer, 5, blocking, attempt);
                        Base::mint(&g.e, &other, id);
                        Enumerable::add_to_owner_enumeration(&g.e, &other, id);
                        g.e.storage().persistent().set(&DataKey::DuelCardKind(id), &WOLF);
                    }
                });
            }
            found.push(pack_footprint(g, &buyer, 9));
        }
        assert_eq!(found[0], found[1], "bit {bit}");
    }
}
