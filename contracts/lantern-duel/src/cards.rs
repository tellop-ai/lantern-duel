//! The card set and the odds: plain numbers, no storage, no randomness of its
//! own. Every random choice takes bytes the caller drew from the network's
//! randomness, so each mapping can be checked over every input it can get.
//!
//! The names of the cards live in the app's own words; here a card kind is a
//! number from 1 to 24.

/// How many card kinds the set has. Kinds are numbered 1 to 24; 0 is "none".
pub const KIND_COUNT: u32 = 24;

/// Rarities, from most to least common.
pub const COMMON: u32 = 0;
pub const RARE: u32 = 1;
pub const EPIC: u32 = 2;
pub const LEGENDARY: u32 = 3;

/// Abilities. A kind has at most one.
pub const NO_ABILITY: u32 = 0;
/// Takes 1 less damage from each hit.
pub const GUARD: u32 = 1;
/// Strikes first in a clash; a blocker or attacker it fells never strikes back.
pub const SWIFT: u32 = 2;
/// Heals 1 at the end of each round, up to its full health.
pub const MEND: u32 = 3;
/// When it attacks and fells its blocker, the damage left over hits the lantern.
pub const BREAKTHROUGH: u32 = 4;
/// Each strike has an 86 in 256 chance (about 1 in 3) to deal 2 more damage.
pub const SPARK: u32 = 5;
/// When it is played, every other card already on its side gains 1 attack.
pub const KINDLE: u32 = 6;

/// One card kind: what it costs to play, how hard it hits, how much it takes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Kind {
    pub cost: u32,
    pub attack: i32,
    pub health: i32,
    pub rarity: u32,
    pub ability: u32,
}

const fn kind(cost: u32, attack: i32, health: i32, rarity: u32, ability: u32) -> Kind {
    Kind { cost, attack, health, rarity, ability }
}

/// The whole set, kind 1 first. 10 common, 6 rare, 5 epic, 3 legendary;
/// every cost from 1 to 5 has two common kinds.
pub const KINDS: [Kind; KIND_COUNT as usize] = [
    kind(1, 1, 2, COMMON, NO_ABILITY),   // 1 Moth Courier
    kind(1, 2, 1, COMMON, SWIFT),        // 2 Reed Sprite
    kind(1, 2, 2, RARE, SPARK),          // 3 Ember Pup
    kind(1, 1, 3, EPIC, MEND),           // 4 Dewdrop Healer
    kind(2, 2, 3, COMMON, GUARD),        // 5 Copper Beetle
    kind(2, 3, 2, COMMON, NO_ABILITY),   // 6 Marsh Archer
    kind(2, 3, 3, RARE, SWIFT),          // 7 Fog Heron
    kind(2, 2, 3, EPIC, KINDLE),         // 8 Wick Tender
    kind(3, 2, 5, COMMON, GUARD),        // 9 Stone Tortoise
    kind(3, 4, 3, COMMON, NO_ABILITY),   // 10 Ash Wolf
    kind(3, 4, 3, RARE, SWIFT),          // 11 Kite Rider
    kind(3, 3, 4, RARE, SPARK),          // 12 Glass Owl
    kind(3, 3, 5, EPIC, MEND),           // 13 Bog Warden
    kind(3, 4, 5, LEGENDARY, KINDLE),    // 14 The Wick Queen
    kind(4, 4, 5, COMMON, NO_ABILITY),   // 15 Iron Ox
    kind(4, 5, 4, COMMON, BREAKTHROUGH), // 16 Thorn Stag
    kind(4, 5, 4, RARE, SWIFT),          // 17 Storm Kestrel
    kind(4, 4, 7, EPIC, GUARD),          // 18 Tide Golem
    kind(4, 6, 5, LEGENDARY, BREAKTHROUGH), // 19 Cinder Drake
    kind(5, 5, 6, COMMON, NO_ABILITY),   // 20 Old Mossback
    kind(5, 6, 5, COMMON, BREAKTHROUGH), // 21 Bramble Giant
    kind(5, 5, 7, RARE, GUARD),          // 22 Bell Tower Sentinel
    kind(5, 7, 6, EPIC, SPARK),          // 23 Starfall Wyrm
    kind(5, 7, 8, LEGENDARY, MEND),      // 24 Elder Lanternkeeper
];

/// The kind numbered `kind` (1 to 24), or `None`.
pub fn kind_of(kind: u32) -> Option<Kind> {
    if kind == 0 || kind > KIND_COUNT {
        return None;
    }
    Some(KINDS[(kind - 1) as usize])
}

/// The rarity one random byte gives: 164 in 256 common, 64 rare, 23 epic,
/// 5 legendary (about 64%, 25%, 9% and 2%).
pub fn rarity_from(byte: u8) -> u32 {
    match byte {
        0..=163 => COMMON,
        164..=227 => RARE,
        228..=250 => EPIC,
        _ => LEGENDARY,
    }
}

/// Two random bytes as one number from 0 to 65535.
pub fn pair(high: u8, low: u8) -> u32 {
    ((high as u32) << 8) | (low as u32)
}

/// How many kinds have this rarity, and, when `cost` is above 0, this cost.
fn count_where(rarity: u32, cost: u32) -> u32 {
    let mut n = 0;
    let mut at = 0;
    while at < KINDS.len() {
        let k = KINDS[at];
        if k.rarity == rarity && (cost == 0 || k.cost == cost) {
            n += 1;
        }
        at += 1;
    }
    n
}

/// The `index`-th kind (from 0) with this rarity and, when `cost` is above 0,
/// this cost, in kind order.
fn nth_where(rarity: u32, cost: u32, index: u32) -> u32 {
    let mut seen = 0;
    let mut at = 0;
    while at < KINDS.len() {
        let k = KINDS[at];
        if k.rarity == rarity && (cost == 0 || k.cost == cost) {
            if seen == index {
                return at as u32 + 1;
            }
            seen += 1;
        }
        at += 1;
    }
    0
}

/// A card for a pack or a prize: the rarity from `rarity_byte`, then one kind
/// of that rarity from `pick` (0 to 65535) modulo how many there are.
pub fn draw_card(rarity_byte: u8, pick: u32) -> u32 {
    let rarity = rarity_from(rarity_byte);
    let n = count_where(rarity, 0);
    nth_where(rarity, 0, pick % n)
}

/// The computer's card for one of the player's cards: the same cost, the
/// rarity from `rarity_byte` by the pack odds, one step rarer-to-commoner
/// until that cost has a kind of it (every cost has commons).
pub fn draw_same_cost(cost: u32, rarity_byte: u8, pick: u32) -> u32 {
    let mut rarity = rarity_from(rarity_byte);
    loop {
        let n = count_where(rarity, cost);
        if n > 0 {
            return nth_where(rarity, cost, pick % n);
        }
        if rarity == COMMON {
            return 0;
        }
        rarity -= 1;
    }
}
