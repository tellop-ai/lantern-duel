//! The battle, turn by turn: plain numbers on fixed arrays, no storage and no
//! randomness of its own. The contract draws a battle's random bytes from the
//! network once, when the battle starts, and keeps them; every later call hands
//! the same bytes and the player's moves in, so the same cards, bytes and moves
//! always give the same battle, the tests can choose the bytes, and a read call
//! can show the board after any move without anything being signed.
//!
//! The rules, as the app tells them:
//!
//! - Each side has a lantern with 15 light, four cards in hand and four lanes.
//!   A coin decides who takes the first turn; then the sides take turns, at
//!   most 8 each.
//! - On its turn a side has glow: 3 on its first turn, 4 on its second, then
//!   5. It makes one move:
//!   - play a card from its hand into an empty lane. A card that costs more
//!     than the glow takes the rest from its own lantern, which never goes
//!     below 1 this way;
//!   - move one of its cards on the board to another lane (if a card of its own
//!     is there, the two change places);
//!   - or rest.
//! - Then each of its cards that was on the board at the start of the turn and
//!   did not move strikes, lane by lane. A card facing it in that lane blocks
//!   and they clash, both striking at once (a Swift card strikes first, and a
//!   card it fells never strikes back); with nobody facing it, it hits the
//!   other lantern. A card whose health reaches 0 falls, and its lane is free.
//! - Then its Mend cards heal 1.
//! - A lantern at 0 light ends the battle at once: its side loses. A side that
//!   has no card left, in hand or on the board, when its turn comes, loses.
//!   After 8 turns each the brighter lantern wins; equal light is a draw.
//!
//! Glow and the lantern's light mean every turn has a move that changes the
//! board while a side has a card: a card in hand can always be played into an
//! empty lane (on a side's third turn and later the glow pays any cost; before
//! that the lantern can pay the rest), and a card on the board can always move.
//!
//! The computer picks its move by trying every move it may make this turn and
//! scoring the board each one leaves; a stored byte breaks ties.

use crate::cards::{draw_same_cost, kind_of, pair, BREAKTHROUGH, GUARD, KINDLE, MEND, SPARK, SWIFT};

/// Cards in a hand, and lanes on each side.
pub const LANES: usize = 4;
/// The most turns each side takes.
pub const TURNS_EACH: u32 = 8;
/// Each lantern's light at the start.
pub const LANTERN_LIGHT: i32 = 15;
/// A side's glow on its first turn; one more on each turn after, up to `MOST_GLOW`.
pub const FIRST_GLOW: u32 = 3;
pub const MOST_GLOW: u32 = 5;
/// Random bytes one battle keeps.
pub const BATTLE_BYTES: usize = 160;
/// The most steps a battle's record can have: 16 turns of at most 18 steps
/// (a turn, a play with its payment and 3 boosts, 4 clashes each with a hit
/// carried to the lantern, 4 heals), and the end.
pub const MOST_STEPS: usize = 290;

/// Who the record speaks of.
pub const PLAYER: u32 = 0;
pub const COMPUTER: u32 = 1;

/// How a battle ended for the player.
pub const LOST: u32 = 0;
pub const WON: u32 = 1;
pub const DRAW: u32 = 2;

/// Why a battle ended.
pub const END_LANTERN: u32 = 0;
pub const END_NO_CARDS: u32 = 1;
pub const END_TURNS: u32 = 2;

/// The byte whose lowest bit says who takes the first turn: 0 the player, 1 the computer.
pub const COIN_BYTE: usize = 12;
/// The first byte of the spark rolls. Each strike has its own byte, so a test
/// can set one: `SPARK_BYTES + (turn * 4 + lane) * 2 + (0 attacker, 1 blocker)`,
/// `turn` counting both sides' turns from 0.
pub const SPARK_BYTES: usize = 16;
/// The first of the computer's tie-break bytes, one for each of its turns.
pub const CHOICE_BYTES: usize = 144;

/// A move is 5 bits: 0 is no move, then these.
pub const MOVE_BITS: u32 = 5;
/// The most moves a player makes in one battle.
pub const MOST_MOVES: u32 = TURNS_EACH;
pub const REST: u32 = 1;
/// `FIRST_PLAY + 4 * hand place + lane`: play that card into that lane (2 to 17).
pub const FIRST_PLAY: u32 = 2;
/// `FIRST_SHIFT + 3 * from + to` (`to` counted without `from`): move a card (18 to 29).
pub const FIRST_SHIFT: u32 = 18;
pub const LAST_MOVE: u32 = 29;

/// Step types. A step is one `u32`:
/// bits 0-3 the type, bit 4 the side, bits 5-6 the lane, then five 4-bit
/// fields at bits 8, 12, 16, 20 and 24, and four flags at bits 28-31.
pub const STEP_TURN: u32 = 1; // side; f1 = the side's own turn number; f2 = its glow
pub const STEP_PLAY: u32 = 2; // side, lane; f1 + 16 * f2 = kind; f3 = attack; f4 = health; f5 = light paid
pub const STEP_BOOST: u32 = 3; // side, lane; f1 = the card's attack now
pub const STEP_CLASH: u32 = 4; // side = attacker, lane; f1 dealt to the blocker, f2 dealt to the attacker,
                               // f3 blocker's health after, f4 attacker's health after;
                               // flags: 1 attacker's spark, 2 blocker's spark, 4 attacker struck first, 8 blocker struck first
pub const STEP_LANTERN: u32 = 5; // side = attacker, lane; f1 damage, f2 the other lantern's light after;
                                 // flags: 1 spark, 2 breakthrough
pub const STEP_MEND: u32 = 6; // side, lane; f1 = health after
pub const STEP_END: u32 = 7; // f1 = result for the player, f2 = player's light, f3 = computer's light, f4 = why (END_*)
pub const STEP_SHIFT: u32 = 8; // side, lane = from; f1 = to; flags: 1 the two cards changed places
pub const STEP_REST: u32 = 9; // side
pub const STEP_PAY: u32 = 10; // side; f1 = light paid; f2 = the side's light after

/// A move, read from its code.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Move {
    Rest,
    Play { hand: usize, lane: usize },
    Shift { from: usize, to: usize },
}

/// The code of playing hand card `hand` into `lane`.
pub fn play_code(hand: usize, lane: usize) -> u32 {
    FIRST_PLAY + 4 * hand as u32 + lane as u32
}

/// The code of moving the card in lane `from` to lane `to` (`from != to`).
pub fn shift_code(from: usize, to: usize) -> u32 {
    let to = if to > from { to - 1 } else { to };
    FIRST_SHIFT + 3 * from as u32 + to as u32
}

/// The move a code stands for, or `None` for 0 and codes past `LAST_MOVE`.
pub fn decode_move(code: u32) -> Option<Move> {
    if code == REST {
        Some(Move::Rest)
    } else if (FIRST_PLAY..FIRST_SHIFT).contains(&code) {
        let at = (code - FIRST_PLAY) as usize;
        Some(Move::Play { hand: at / 4, lane: at % 4 })
    } else if (FIRST_SHIFT..=LAST_MOVE).contains(&code) {
        let at = (code - FIRST_SHIFT) as usize;
        let from = at / 3;
        let to = at % 3;
        Some(Move::Shift { from, to: if to >= from { to + 1 } else { to } })
    } else {
        None
    }
}

/// The `at`-th move (from 0) of a packed list.
pub fn move_at(moves: u64, at: u32) -> u32 {
    if at >= MOST_MOVES {
        return 0;
    }
    ((moves >> (MOVE_BITS * at)) & 0x1F) as u32
}

/// Whether a packed list is well formed: nothing past the 8th move, and no
/// move after an empty place.
pub fn well_formed(moves: u64) -> bool {
    if moves >> (MOVE_BITS * MOST_MOVES) != 0 {
        return false;
    }
    let mut ended = false;
    let mut at = 0;
    while at < MOST_MOVES {
        let code = move_at(moves, at);
        if code == 0 {
            ended = true;
        } else if ended {
            return false;
        }
        at += 1;
    }
    true
}

#[derive(Clone, Copy)]
pub struct Card {
    pub kind: u32,
    pub attack: i32,
    pub health: i32,
    pub full: i32,
    pub ability: u32,
    pub alive: bool,
    /// On the board since the start of its side's turn, without moving: it strikes.
    pub warm: bool,
}

const EMPTY: Card = Card { kind: 0, attack: 0, health: 0, full: 0, ability: 0, alive: false, warm: false };

#[derive(Clone, Copy)]
pub struct Side {
    /// The kinds in hand, in the order picked; 0 once played.
    pub hand: [u32; LANES],
    pub lanes: [Card; LANES],
    pub light: i32,
    /// Turns this side has taken.
    pub turns: u32,
}

impl Side {
    fn new(hand: &[u32; LANES]) -> Side {
        Side { hand: *hand, lanes: [EMPTY; LANES], light: LANTERN_LIGHT, turns: 0 }
    }

    fn has_cards(&self) -> bool {
        let mut at = 0;
        while at < LANES {
            if self.hand[at] != 0 || self.lanes[at].alive {
                return true;
            }
            at += 1;
        }
        false
    }

    /// How many cards are still in hand.
    pub fn in_hand(&self) -> u32 {
        let mut n = 0;
        let mut at = 0;
        while at < LANES {
            if self.hand[at] != 0 {
                n += 1;
            }
            at += 1;
        }
        n
    }
}

/// A battle at some point: both sides, whose turn it is, and whether it is over.
#[derive(Clone, Copy)]
pub struct Battle {
    pub sides: [Side; 2],
    /// Whose turn it is: `PLAYER` or `COMPUTER`.
    pub next: u32,
    /// Turns both sides have taken, from 0.
    pub turn: u32,
    pub over: bool,
    /// For the player, once over.
    pub result: u32,
    /// Why it ended (`END_*`), once over.
    pub why: u32,
    pub player_first: bool,
}

/// Where the steps of a battle go: a record, or nowhere (the computer trying moves).
pub trait Notes {
    fn note(&mut self, step: u32);
}

/// A battle's steps, in order.
pub struct Log {
    pub steps: [u32; MOST_STEPS],
    pub used: usize,
}

impl Log {
    pub fn new() -> Log {
        Log { steps: [0; MOST_STEPS], used: 0 }
    }
}

impl Default for Log {
    fn default() -> Log {
        Log::new()
    }
}

impl Notes for Log {
    fn note(&mut self, step: u32) {
        if self.used < MOST_STEPS {
            self.steps[self.used] = step;
            self.used += 1;
        }
    }
}

struct Quiet;

impl Notes for Quiet {
    fn note(&mut self, _step: u32) {}
}

/// Why a list of moves is refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// A move the rules do not allow at that point.
    Illegal,
    /// A move after the battle ended.
    AfterEnd,
    /// Something past the 8th move, or a move after an empty place.
    NotWellFormed,
}

/// A value for a 4-bit field: below 0 is 0, above 15 is 15.
fn nib(value: i32) -> u32 {
    value.clamp(0, 15) as u32
}

/// One step, packed.
pub fn step(kind: u32, side: u32, lane: u32, fields: [u32; 5], flags: u32) -> u32 {
    (kind & 0xF)
        | ((side & 1) << 4)
        | ((lane & 3) << 5)
        | ((fields[0] & 0xF) << 8)
        | ((fields[1] & 0xF) << 12)
        | ((fields[2] & 0xF) << 16)
        | ((fields[3] & 0xF) << 20)
        | ((fields[4] & 0xF) << 24)
        | ((flags & 0xF) << 28)
}

/// The computer's hand: for each of the player's cards in turn, a card of the
/// same cost, three bytes each (rarity, then two for the pick).
pub fn computer_hand(mine: &[u32; LANES], rolls: &[u8; BATTLE_BYTES]) -> [u32; LANES] {
    let mut hand = [0u32; LANES];
    let mut at = 0;
    while at < LANES {
        let cost = match kind_of(mine[at]) {
            Some(k) => k.cost,
            None => 1,
        };
        hand[at] = draw_same_cost(cost, rolls[3 * at], pair(rolls[3 * at + 1], rolls[3 * at + 2]));
        at += 1;
    }
    hand
}

/// Who takes the first turn: true for the player.
pub fn player_first(rolls: &[u8; BATTLE_BYTES]) -> bool {
    rolls[COIN_BYTE] & 1 == 0
}

/// A side's glow on a turn, after `turns` turns of its own.
pub fn glow(turns: u32) -> u32 {
    let g = FIRST_GLOW.saturating_add(turns);
    if g > MOST_GLOW {
        MOST_GLOW
    } else {
        g
    }
}

/// The light a side pays to play a card of `cost` with `glow`.
fn shortfall(cost: u32, glow: u32) -> i32 {
    cost.saturating_sub(glow) as i32
}

/// A spark roll: true for 86 of the 256 byte values (a multiple of 3).
fn sparks(byte: u8) -> bool {
    byte % 3 == 0
}

fn strike_byte(turn: u32, lane: usize, blocker: bool) -> usize {
    SPARK_BYTES + ((turn as usize) * LANES + lane) * 2 + if blocker { 1 } else { 0 }
}

/// The damage a card deals in one strike, and whether its spark went off.
fn hit(card: &Card, byte: u8) -> (i32, bool) {
    if card.ability == SPARK && sparks(byte) {
        (card.attack + 2, true)
    } else {
        (card.attack, false)
    }
}

/// The damage a card takes from a hit of `damage`.
fn taken(card: &Card, damage: i32) -> i32 {
    if card.ability == GUARD {
        if damage > 1 {
            damage - 1
        } else {
            0
        }
    } else {
        damage
    }
}

impl Battle {
    /// A battle about to begin: nobody has moved.
    pub fn new(mine: &[u32; LANES], theirs: &[u32; LANES], player_first: bool) -> Battle {
        Battle {
            sides: [Side::new(mine), Side::new(theirs)],
            next: if player_first { PLAYER } else { COMPUTER },
            turn: 0,
            over: false,
            result: DRAW,
            why: END_TURNS,
            player_first,
        }
    }

    /// The moves the side whose turn it is may make: bit `code` for each.
    pub fn allowed(&self) -> u32 {
        if self.over {
            return 0;
        }
        let side = &self.sides[self.next as usize];
        let g = glow(side.turns);
        let mut mask = 1u32 << REST;
        let mut hand = 0;
        while hand < LANES {
            if let Some(k) = kind_of(side.hand[hand]) {
                if shortfall(k.cost, g) < side.light {
                    let mut lane = 0;
                    while lane < LANES {
                        if !side.lanes[lane].alive {
                            mask |= 1 << play_code(hand, lane);
                        }
                        lane += 1;
                    }
                }
            }
            hand += 1;
        }
        let mut from = 0;
        while from < LANES {
            if side.lanes[from].alive {
                let mut to = 0;
                while to < LANES {
                    if to != from {
                        mask |= 1 << shift_code(from, to);
                    }
                    to += 1;
                }
            }
            from += 1;
        }
        mask
    }

    fn end(&mut self, result: u32, why: u32, notes: &mut impl Notes) {
        self.over = true;
        self.result = result;
        self.why = why;
        notes.note(step(
            STEP_END,
            0,
            0,
            [
                result,
                nib(self.sides[PLAYER as usize].light),
                nib(self.sides[COMPUTER as usize].light),
                why,
                0,
            ],
            0,
        ));
    }

    /// Ends the battle if it is over before the next turn: 8 turns each, or a
    /// side with no card left. Answers whether it ended.
    fn ends_before_turn(&mut self, notes: &mut impl Notes) -> bool {
        if self.over {
            return true;
        }
        if self.turn >= 2 * TURNS_EACH {
            let mine = self.sides[PLAYER as usize].light;
            let theirs = self.sides[COMPUTER as usize].light;
            let result = if mine > theirs {
                WON
            } else if mine < theirs {
                LOST
            } else {
                DRAW
            };
            self.end(result, END_TURNS, notes);
            return true;
        }
        if !self.sides[self.next as usize].has_cards() {
            self.end(if self.next == PLAYER { LOST } else { WON }, END_NO_CARDS, notes);
            return true;
        }
        false
    }

    /// The side whose turn it is makes the move `code` (one it is allowed),
    /// strikes and mends.
    pub(crate) fn take_turn(&mut self, code: u32, rolls: &[u8; BATTLE_BYTES], notes: &mut impl Notes) {
        let who = self.next;
        let me = who as usize;
        let them = 1 - me;
        let g = glow(self.sides[me].turns);
        notes.note(step(STEP_TURN, who, 0, [self.sides[me].turns + 1, g, 0, 0, 0], 0));
        match decode_move(code) {
            Some(Move::Play { hand, lane }) => {
                let kind = self.sides[me].hand[hand];
                if let Some(k) = kind_of(kind) {
                    let paid = shortfall(k.cost, g);
                    let side = &mut self.sides[me];
                    if paid > 0 {
                        side.light -= paid;
                        notes.note(step(STEP_PAY, who, 0, [nib(paid), nib(side.light), 0, 0, 0], 0));
                    }
                    side.hand[hand] = 0;
                    side.lanes[lane] = Card {
                        kind,
                        attack: k.attack,
                        health: k.health,
                        full: k.health,
                        ability: k.ability,
                        alive: true,
                        warm: false,
                    };
                    notes.note(step(
                        STEP_PLAY,
                        who,
                        lane as u32,
                        [kind & 0xF, kind >> 4, nib(k.attack), nib(k.health), nib(paid)],
                        0,
                    ));
                    if k.ability == KINDLE {
                        let mut other = 0;
                        while other < LANES {
                            if other != lane && side.lanes[other].alive {
                                side.lanes[other].attack += 1;
                                notes.note(step(
                                    STEP_BOOST,
                                    who,
                                    other as u32,
                                    [nib(side.lanes[other].attack), 0, 0, 0, 0],
                                    0,
                                ));
                            }
                            other += 1;
                        }
                    }
                }
            }
            Some(Move::Shift { from, to }) => {
                let side = &mut self.sides[me];
                let swapped = side.lanes[to].alive;
                let moving = side.lanes[from];
                side.lanes[from] = side.lanes[to];
                side.lanes[to] = moving;
                side.lanes[from].warm = false;
                side.lanes[to].warm = false;
                notes.note(step(STEP_SHIFT, who, from as u32, [to as u32, 0, 0, 0, 0], if swapped { 1 } else { 0 }));
            }
            _ => notes.note(step(STEP_REST, who, 0, [0; 5], 0)),
        }

        let mut lane = 0;
        while lane < LANES {
            if self.sides[me].lanes[lane].alive && self.sides[me].lanes[lane].warm {
                self.strike(me, them, lane, rolls, notes);
                if self.sides[them].light <= 0 {
                    self.end(if who == PLAYER { WON } else { LOST }, END_LANTERN, notes);
                    return;
                }
            }
            lane += 1;
        }

        let mut lane = 0;
        while lane < LANES {
            let card = &mut self.sides[me].lanes[lane];
            if card.alive && card.ability == MEND && card.health < card.full {
                card.health += 1;
                notes.note(step(STEP_MEND, who, lane as u32, [nib(card.health), 0, 0, 0, 0], 0));
            }
            lane += 1;
        }
        let mut lane = 0;
        while lane < LANES {
            let card = &mut self.sides[me].lanes[lane];
            card.warm = card.alive;
            lane += 1;
        }
        self.sides[me].turns += 1;
        self.turn += 1;
        self.next = them as u32;
    }

    /// The card in `lane` on side `me` strikes.
    fn strike(&mut self, me: usize, them: usize, lane: usize, rolls: &[u8; BATTLE_BYTES], notes: &mut impl Notes) {
        let who = me as u32;
        let mut a = self.sides[me].lanes[lane];
        let (a_damage, a_spark) = hit(&a, rolls[strike_byte(self.turn, lane, false)]);
        if self.sides[them].lanes[lane].alive {
            let mut b = self.sides[them].lanes[lane];
            let (b_damage, b_spark) = hit(&b, rolls[strike_byte(self.turn, lane, true)]);
            let to_b = taken(&b, a_damage);
            let to_a = taken(&a, b_damage);
            let a_first = a.ability == SWIFT && b.ability != SWIFT;
            let b_first = b.ability == SWIFT && a.ability != SWIFT;
            let before = b.health;
            let mut dealt_to_a = 0;
            let mut dealt_to_b = 0;
            if a_first {
                b.health -= to_b;
                dealt_to_b = to_b;
                if b.health > 0 {
                    a.health -= to_a;
                    dealt_to_a = to_a;
                }
            } else if b_first {
                a.health -= to_a;
                dealt_to_a = to_a;
                if a.health > 0 {
                    b.health -= to_b;
                    dealt_to_b = to_b;
                }
            } else {
                a.health -= to_a;
                b.health -= to_b;
                dealt_to_a = to_a;
                dealt_to_b = to_b;
            }
            let a_struck = !(b_first && a.health <= 0);
            let b_struck = !(a_first && b.health <= 0);
            let mut flags = 0;
            if a_spark && a_struck {
                flags |= 1;
            }
            if b_spark && b_struck {
                flags |= 2;
            }
            if a_first {
                flags |= 4;
            }
            if b_first {
                flags |= 8;
            }
            notes.note(step(
                STEP_CLASH,
                who,
                lane as u32,
                [nib(dealt_to_b), nib(dealt_to_a), nib(b.health), nib(a.health), 0],
                flags,
            ));
            if b.health <= 0 {
                b.alive = false;
                b.warm = false;
                if a.ability == BREAKTHROUGH && dealt_to_b > before {
                    let over = dealt_to_b - before;
                    self.sides[them].light -= over;
                    notes.note(step(
                        STEP_LANTERN,
                        who,
                        lane as u32,
                        [nib(over), nib(self.sides[them].light), 0, 0, 0],
                        2,
                    ));
                }
            }
            if a.health <= 0 {
                a.alive = false;
                a.warm = false;
            }
            self.sides[them].lanes[lane] = b;
            self.sides[me].lanes[lane] = a;
        } else {
            self.sides[them].light -= a_damage;
            notes.note(step(
                STEP_LANTERN,
                who,
                lane as u32,
                [nib(a_damage), nib(self.sides[them].light), 0, 0, 0],
                if a_spark { 1 } else { 0 },
            ));
        }
    }

    /// How good the board is for the computer, after its own move.
    fn worth_to_computer(&self) -> i32 {
        if self.over {
            return match self.result {
                LOST => 1_000_000,
                WON => -1_000_000,
                _ => 0,
            };
        }
        let c = &self.sides[COMPUTER as usize];
        let p = &self.sides[PLAYER as usize];
        let mut score = 12 * (c.light - p.light);
        let mut lane = 0;
        while lane < LANES {
            let mine = &c.lanes[lane];
            let theirs = &p.lanes[lane];
            if mine.alive {
                score += 2 * mine.attack + mine.health;
                if !theirs.alive {
                    score += 3 * mine.attack;
                }
            }
            if theirs.alive {
                score -= 2 * theirs.attack + theirs.health;
                if !mine.alive {
                    score -= 4 * theirs.attack;
                }
            }
            lane += 1;
        }
        score
    }

    /// The computer's move: the allowed move whose board scores best, a
    /// stored byte breaking ties.
    pub fn computer_move(&self, rolls: &[u8; BATTLE_BYTES]) -> u32 {
        let allowed = self.allowed();
        let index = CHOICE_BYTES + self.sides[COMPUTER as usize].turns as usize;
        let tie = if index < BATTLE_BYTES { rolls[index] as i64 } else { 0 };
        let mut best_code = REST;
        let mut best = i64::MIN;
        let mut code = REST;
        while code <= LAST_MOVE {
            if allowed & (1 << code) != 0 {
                let mut trial = *self;
                trial.take_turn(code, rolls, &mut Quiet);
                let score = (trial.worth_to_computer() as i64) * 64 + ((code as i64) * 7 + tie) % 64;
                if score > best {
                    best = score;
                    best_code = code;
                }
            }
            code += 1;
        }
        best_code
    }

    /// Runs the battle on with the player's `moves`, the computer answering
    /// each one, until it ends or waits for the player's next move. Answers how
    /// many of the moves it took.
    pub fn run(&mut self, moves: u64, rolls: &[u8; BATTLE_BYTES], notes: &mut impl Notes) -> Result<u32, Refusal> {
        if !well_formed(moves) {
            return Err(Refusal::NotWellFormed);
        }
        let mut taken = 0;
        loop {
            if self.ends_before_turn(notes) {
                break;
            }
            if self.next == PLAYER {
                let code = move_at(moves, taken);
                if code == 0 {
                    break;
                }
                if self.allowed() & (1u32 << code) == 0 {
                    return Err(Refusal::Illegal);
                }
                taken += 1;
                self.take_turn(code, rolls, notes);
            } else {
                let code = self.computer_move(rolls);
                self.take_turn(code, rolls, notes);
            }
        }
        if move_at(moves, taken) != 0 {
            return Err(Refusal::AfterEnd);
        }
        Ok(taken)
    }
}

/// A battle's cards and bytes played with `moves`: the battle where it stands,
/// its steps, and how many moves it took.
pub fn play(
    mine: &[u32; LANES],
    theirs: &[u32; LANES],
    rolls: &[u8; BATTLE_BYTES],
    moves: u64,
) -> Result<(Battle, Log, u32), Refusal> {
    let mut battle = Battle::new(mine, theirs, player_first(rolls));
    let mut log = Log::new();
    let taken = battle.run(moves, rolls, &mut log)?;
    Ok((battle, log, taken))
}
