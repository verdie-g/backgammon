// engine.js declares WHITE/BLACK as globals for browser classic scripts
// (which share the global lexical scope across <script> tags). Node modules
// don't share globals, so the harness injects them before loading ai.js,
// which references them exactly as it does in the browser.
const { BackgammonEngine, Rules, WHITE, BLACK, groupHistory } = require('./js/engine.js');
global.WHITE = WHITE;
global.BLACK = BLACK;
const Dice = require('./js/dice.js');
const GN = require('./js/gnubg-notation.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`  PASS: ${name}`);
        passed++;
    } catch (e) {
        console.log(`  FAIL: ${name} — ${e.message}`);
        failed++;
    }
}

function assert(cond, msg) {
    if (!cond) throw new Error(msg || 'assertion failed');
}

console.log('=== Backgammon Engine Tests ===\n');

test('Initial board has correct checker count', () => {
    const eng = new BackgammonEngine();
    let whiteTotal = eng.bar[WHITE] + eng.off[WHITE];
    let blackTotal = eng.bar[BLACK] + eng.off[BLACK];
    for (let i = 0; i < 24; i++) {
        if (eng.points[i] > 0) whiteTotal += eng.points[i];
        if (eng.points[i] < 0) blackTotal += -eng.points[i];
    }
    assert(whiteTotal === 15, `White has ${whiteTotal} checkers, expected 15`);
    assert(blackTotal === 15, `Black has ${blackTotal} checkers, expected 15`);
});

test('Initial pip count is 167 for both players', () => {
    const eng = new BackgammonEngine();
    assert(eng.getPipCount(WHITE) === 167, `White pips: ${eng.getPipCount(WHITE)}`);
    assert(eng.getPipCount(BLACK) === 167, `Black pips: ${eng.getPipCount(BLACK)}`);
});

test('Opening roll 3-1 generates legal moves for white', () => {
    const eng = new BackgammonEngine();
    const moves = eng.generateLegalMoves(WHITE, [3, 1]);
    assert(moves.length > 0, 'Should have legal moves');
});

test('Doubles allows 4 moves', () => {
    const eng = new BackgammonEngine();
    const sequences = eng.generateAllMoveSequences(WHITE, [4, 4, 4, 4]);
    assert(sequences.length > 0, 'Should have move sequences for doubles');
});

test('No duplicate moves for duplicate dice values', () => {
    const eng = new BackgammonEngine();
    const moves = eng.generateLegalMoves(WHITE, [4, 4, 4, 4]);
    const keys = moves.map(m => `${m.from}->${m.to}`);
    assert(new Set(keys).size === keys.length, 'Duplicate moves generated for doubles');
});

test('Checkers on bar must enter first', () => {
    const eng = new BackgammonEngine();
    eng.bar[WHITE] = 1;
    eng.points[0] = 1;
    const moves = eng.generateLegalMoves(WHITE, [3, 1]);
    const hasBarMove = moves.some(m => m.isBar);
    const hasNonBarMove = moves.some(m => !m.isBar && !m.isBearOff);
    assert(hasBarMove, 'Should have bar entry moves');
    assert(!hasNonBarMove, 'Should NOT have non-bar moves when on bar');
});

test('Can bear off when all checkers in home board', () => {
    const eng = new BackgammonEngine();
    eng.points = new Array(24).fill(0);
    eng.points[0] = 3;
    eng.points[1] = 3;
    eng.points[2] = 3;
    eng.points[3] = 3;
    eng.points[4] = 3;
    eng.bar = [0, 0];
    eng.off = [0, 0];

    assert(eng.canBearOff(WHITE), 'White should be able to bear off');

    const moves = eng.generateLegalMoves(WHITE, [1, 2]);
    const hasBearOff = moves.some(m => m.isBearOff);
    assert(hasBearOff, 'Should have bear-off moves');
});

test('Bear-off moves are not duplicated', () => {
    const eng = new BackgammonEngine();
    eng.points = new Array(24).fill(0);
    eng.points[0] = 15;
    eng.bar = [0, 0];
    eng.off = [0, 0];
    const moves = eng.generateLegalMoves(WHITE, [1, 2]);
    const bearOffs = moves.filter(m => m.isBearOff);
    const keys = bearOffs.map(m => `${m.from}->${m.die}`);
    assert(new Set(keys).size === keys.length, 'Duplicate bear-off moves generated');
});

test('Landing on a blot hits the opponent checker', () => {
    const eng = new BackgammonEngine();
    eng.points = new Array(24).fill(0);
    eng.points[5] = 1;
    eng.points[2] = -1;
    eng.bar = [0, 0];
    eng.off = [0, 14];

    const moves = eng.generateLegalMoves(WHITE, [3]);
    const hitMove = moves.find(m => m.from === 5 && m.to === 2);
    assert(hitMove, 'Should have move from 5 to 2');
    assert(hitMove.hits === true, 'Move should be a hit');

    const newState = eng.applyMove(hitMove, WHITE);
    assert(newState.bar[BLACK] === 1, 'Black should have 1 on bar after hit');
    assert(newState.points[2] === 1, 'White checker should be on point 3');
});

test('Cannot land on point with 2+ opponent checkers', () => {
    const eng = new BackgammonEngine();
    eng.points = new Array(24).fill(0);
    eng.points[5] = 1;
    eng.points[2] = -2;
    eng.bar = [0, 0];
    eng.off = [0, 13];

    const moves = eng.generateLegalMoves(WHITE, [3]);
    const blockedMove = moves.find(m => m.from === 5 && m.to === 2);
    assert(!blockedMove, 'Should NOT be able to land on blocked point');
});

test('Game over when all 15 checkers are off', () => {
    const eng = new BackgammonEngine();
    eng.off[WHITE] = 15;
    eng.points = new Array(24).fill(0);
    eng.points[23] = -15;

    assert(eng.checkGameOver() === true, 'Game should be over');
    assert(eng.winner === WHITE, 'White should win');
});

test('Gammon detected when loser has 0 off', () => {
    const eng = new BackgammonEngine();
    eng.off[WHITE] = 15;
    eng.off[BLACK] = 0;
    eng.points = new Array(24).fill(0);
    eng.points[23] = -15;
    eng.bar = [0, 0];

    eng.checkGameOver();
    assert(eng.winType === 'gammon', `Expected gammon, got ${eng.winType}`);
});

test('Backgammon detected when loser has checker in winner home board', () => {
    const eng = new BackgammonEngine();
    eng.off[WHITE] = 15;
    eng.off[BLACK] = 0;
    eng.points = new Array(24).fill(0);
    eng.points[0] = -1;
    eng.points[23] = -14;
    eng.bar = [0, 0];

    eng.checkGameOver();
    assert(eng.winType === 'backgammon', `Expected backgammon, got ${eng.winType}`);
});

test('Cloned state is independent', () => {
    const eng = new BackgammonEngine();
    const clone = eng.clone();
    clone.points[0] = 99;
    assert(eng.points[0] !== 99, 'Original should not be affected by clone changes');
});

test('applyMove does not mutate the original state', () => {
    const eng = new BackgammonEngine();
    const before = [...eng.points];
    const moves = eng.generateLegalMoves(WHITE, [3, 1]);
    eng.applyMove(moves[0], WHITE);
    assert(eng.points.every((v, i) => v === before[i]), 'applyMove mutated the original');
});

console.log('\n=== Dice Tests ===\n');

test('Dice rolls are always 1-6', () => {
    const dice = new Dice();
    for (let i = 0; i < 100; i++) {
        const roll = dice.roll();
        assert(roll.die1 >= 1 && roll.die1 <= 6, `die1=${roll.die1} out of range`);
        assert(roll.die2 >= 1 && roll.die2 <= 6, `die2=${roll.die2} out of range`);
    }
});

test('Doubles correctly detected', () => {
    const dice = new Dice();
    let foundDoubles = false;
    for (let i = 0; i < 200; i++) {
        const roll = dice.roll();
        if (roll.die1 === roll.die2) {
            foundDoubles = true;
            assert(roll.isDouble === true, 'isDouble should be true');
            assert(roll.moves.length === 4, 'Doubles should have 4 moves');
            assert(roll.moves.every(m => m === roll.die1), 'All moves should be same value');
        } else {
            assert(roll.moves.length === 2, 'Non-doubles should have 2 moves');
        }
    }
    assert(foundDoubles, 'Should see at least one double in 200 rolls');
});

test('Dice distribution passes chi-square test over 6000 rolls', () => {
    // Statistical verification lives here in the test suite, not in
    // production code. chi-square critical value (5 DOF, p=0.05) = 11.07.
    const dice = new Dice();
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 };
    for (let i = 0; i < 6000; i++) {
        const roll = dice.roll();
        counts[roll.die1]++;
        counts[roll.die2]++;
    }
    const total = 12000;
    const expected = total / 6;
    const chiSquare = Object.values(counts).reduce(
        (sum, observed) => sum + Math.pow(observed - expected, 2) / expected, 0
    );
    console.log(`    counts: ${JSON.stringify(counts)}`);
    console.log(`    chi2 = ${chiSquare.toFixed(3)} (critical: 11.07)`);
    assert(chiSquare < 11.07, `Chi-square too high: ${chiSquare}`);
});

test('Rules.inHomeBoard matches the bear-off zones', () => {
    assert(Rules.inHomeBoard(WHITE, 0) && Rules.inHomeBoard(WHITE, 5), 'White home board is 0-5');
    assert(!Rules.inHomeBoard(WHITE, 6), 'White index 6 is outside the home board');
    assert(Rules.inHomeBoard(BLACK, 18) && Rules.inHomeBoard(BLACK, 23), 'Black home board is 18-23');
    assert(!Rules.inHomeBoard(BLACK, 17), 'Black index 17 is outside the home board');
});

test('Every sound played in game.js/review.js exists in audio.js SOUND_FILES', () => {
    // audio.play() silently no-ops on unknown names, so enforce the
    // invariant statically instead of discovering typos at runtime.
    const fs = require('fs');
    const gameSrc = fs.readFileSync('js/game.js', 'utf8') +
        fs.readFileSync('js/review.js', 'utf8');
    const audioSrc = fs.readFileSync('js/audio.js', 'utf8');
    const played = [...gameSrc.matchAll(/audio\.play\('([a-z]+)'\)/g)].map(m => m[1]);
    const defined = [...audioSrc.matchAll(/^ {4}([a-z]+): 'assets\/audio\//gm)].map(m => m[1]);
    assert(played.length > 0, 'no play() calls found — regex broken?');
    for (const name of new Set(played)) {
        assert(defined.includes(name), `play('${name}') has no entry in SOUND_FILES`);
    }
});

console.log('\n=== History & Rules Helpers ===\n');

test('groupHistory groups entries by turn sequence', () => {
    const eng = new BackgammonEngine();
    const roll = { die1: 3, die2: 1, isDouble: false, moves: [3, 1] };
    const m1 = { from: 12, to: 9, die: 3, dieIndex: 0, isBar: false, isBearOff: false, hits: false };
    const m2 = { from: 9, to: 8, die: 1, dieIndex: 1, isBar: false, isBearOff: false, hits: false };
    const entries = [
        { state: eng, turn: 1, player: WHITE, roll, ai: false, move: m1 },
        { state: eng, turn: 1, player: WHITE, roll, ai: false, move: m2 },
        { state: eng, turn: 2, player: BLACK, roll, ai: true, move: m1 },
    ];
    const turns = groupHistory(entries);
    assert(turns.length === 2, `expected 2 turns, got ${turns.length}`);
    assert(turns[0].moves.length === 2, 'first turn should group 2 moves');
    assert(turns[0].stateBefore === eng, 'stateBefore should be the first entry state');
    assert(turns[1].ai === true, 'ai flag should carry over');
    assert(turns[1].player === BLACK, 'player should carry over');
});

test('maxSequenceLength returns the maximum dice playable', () => {
    const eng = new BackgammonEngine();
    assert(Rules.maxSequenceLength(eng, WHITE, [3, 1]) === 2, '3-1 should play 2 dice');
    assert(Rules.maxSequenceLength(eng, WHITE, [4, 4, 4, 4]) === 4, 'doubles should play 4 dice');
    // White on the bar; black blocks on our index 18 (entry point for a 6)
    // and index 17 (where the entered checker would land with a 6).
    const bar = new BackgammonEngine();
    bar.points = new Array(24).fill(0);
    bar.points[0] = 1;
    bar.points[17] = -2;
    bar.points[18] = -2;
    bar.bar = [1, 0];
    bar.off = [13, 11];
    assert(Rules.maxSequenceLength(bar, WHITE, [6, 1]) === 1,
        'only the 1 can enter (6 blocked), then the 6 has no landing');
    assert(Rules.maxSequenceLength(bar, WHITE, [1, 1]) === 2,
        'enter with 1, then move the entered checker with the second 1');
});

console.log('\n=== gnubg Notation Tests ===\n');

test('pointToGnubg/pointFromGnubg round-trip for both players', () => {
    for (let i = 0; i < 24; i++) {
        assert(GN.pointFromGnubg(GN.pointToGnubg(i, WHITE), WHITE) === i, `white idx ${i}`);
        assert(GN.pointFromGnubg(GN.pointToGnubg(i, BLACK), BLACK) === i, `black idx ${i}`);
    }
    assert(GN.pointToGnubg(0, WHITE) === 1 && GN.pointToGnubg(23, WHITE) === 24,
        'white perspective');
    assert(GN.pointToGnubg(0, BLACK) === 24 && GN.pointToGnubg(23, BLACK) === 1,
        'black perspective');
});

test('boardToSimpleInts encodes from the on-roll player perspective', () => {
    const eng = new BackgammonEngine();
    // Initial position, white on roll: bar, points as-is, bar.
    assert(GN.boardToSimpleInts(eng, WHITE).join(' ') ===
        '0 -2 0 0 0 0 5 0 3 0 0 0 -5 5 0 0 0 -3 0 -5 0 0 0 0 2 0',
        GN.boardToSimpleInts(eng, WHITE).join(' '));
    // Asymmetric state with bars: black on roll mirrors and negates.
    const st = { points: new Array(24).fill(0), bar: [1, 2], off: [9, 8] };
    st.points[0] = 3;
    st.points[23] = -2;
    assert(GN.boardToSimpleInts(st, WHITE).join(' ') ===
        '1 3 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -2 2',
        GN.boardToSimpleInts(st, WHITE).join(' '));
    assert(GN.boardToSimpleInts(st, BLACK).join(' ') ===
        '2 2 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -3 1',
        GN.boardToSimpleInts(st, BLACK).join(' '));
});

test('formatSequenceGnubg renders plain moves, sorted like gnubg', () => {
    const eng = new BackgammonEngine();
    const mk = (from, to) =>
        ({ from, to, die: 1, dieIndex: 0, isBar: false, isBearOff: false, hits: false });
    // 8/5 6/5 given out of order: sorted by source descending.
    assert(GN.formatSequenceGnubg([mk(5, 4), mk(7, 4)], WHITE, eng) === '8/5 6/5',
        GN.formatSequenceGnubg([mk(5, 4), mk(7, 4)], WHITE, eng));
    // Black perspective: our index 0 -> 4 is black's 24 -> 20.
    assert(GN.formatSequenceGnubg([mk(0, 4)], BLACK, eng) === '24/20',
        GN.formatSequenceGnubg([mk(0, 4)], BLACK, eng));
});

test('formatSequenceGnubg merges duplicate journeys into (n)', () => {
    const eng = new BackgammonEngine();
    const mk = (from, to) =>
        ({ from, to, die: 6, dieIndex: 0, isBar: false, isBearOff: false, hits: false });
    const seq = [mk(23, 17), mk(23, 17), mk(12, 6), mk(12, 6)];
    assert(GN.formatSequenceGnubg(seq, WHITE, eng) === '24/18(2) 13/7(2)',
        GN.formatSequenceGnubg(seq, WHITE, eng));
});

test('formatSequenceGnubg elides chain intermediates unless they held a blot', () => {
    const mk = (from, to) =>
        ({ from, to, die: 6, dieIndex: 0, isBar: false, isBearOff: false, hits: false });
    // Chain 24 -> 18 -> 12 with an empty intermediate: elided to 24/12.
    const empty = { points: new Array(24).fill(0) };
    empty.points[23] = 1;
    assert(GN.formatSequenceGnubg([mk(23, 17), mk(17, 11)], WHITE, empty) === '24/12',
        GN.formatSequenceGnubg([mk(23, 17), mk(17, 11)], WHITE, empty));
    // Same chain with an opponent blot on the intermediate: kept and starred.
    const blot = { points: new Array(24).fill(0) };
    blot.points[23] = 1;
    blot.points[17] = -1;
    assert(GN.formatSequenceGnubg([mk(23, 17), mk(17, 11)], WHITE, blot) === '24/18*/12',
        GN.formatSequenceGnubg([mk(23, 17), mk(17, 11)], WHITE, blot));
    // Black perspective chain: our 0 -> 4 -> 6 is black's 24 -> 20 -> 18.
    const b = { points: new Array(24).fill(0) };
    b.points[0] = -1;
    assert(GN.formatSequenceGnubg([mk(0, 4), mk(4, 6)], BLACK, b) === '24/18',
        GN.formatSequenceGnubg([mk(0, 4), mk(4, 6)], BLACK, b));
});

test('formatSequenceGnubg renders bar, bear-off and hit stars', () => {
    const eng = new BackgammonEngine();
    const bar = { from: -1, to: 19, die: 1, dieIndex: 0, isBar: true, isBearOff: false, hits: false };
    assert(GN.formatSequenceGnubg([bar], WHITE, eng) === 'bar/20');
    const off = { from: 5, to: -2, die: 6, dieIndex: 0, isBar: false, isBearOff: true, hits: false };
    assert(GN.formatSequenceGnubg([off], WHITE, eng) === '6/off');
    // Destination held by an opponent blot before the turn: hit star.
    const blot = { points: new Array(24).fill(0) };
    blot.points[12] = 1;
    blot.points[6] = -1;
    const hit = { from: 12, to: 6, die: 6, dieIndex: 0, isBar: false, isBearOff: false, hits: true };
    assert(GN.formatSequenceGnubg([hit], WHITE, blot) === '13/7*',
        GN.formatSequenceGnubg([hit], WHITE, blot));
});

test('parseHint reads ranked candidates with equity and diff', () => {
    const lines = [
        '    1. Cubeful 0-ply    8/5 6/5                      Eq.:  +0.218',
        '       0.551 0.174 0.013 - 0.449 0.124 0.005',
        '    2. Cubeful 0-ply    24/23 13/10                  Eq.:  -0.012 ( -0.230)',
    ];
    const c = GN.parseHint(lines);
    assert(c.length === 2, `expected 2 candidates, got ${c.length}`);
    assert(c[0].rank === 1 && c[0].text === '8/5 6/5' && c[0].equity === 0.218 && c[0].diff === 0,
        'rank 1 row');
    assert(c[1].rank === 2 && c[1].text === '24/23 13/10'
        && Math.abs(c[1].equity + 0.012) < 1e-9 && Math.abs(c[1].diff + 0.230) < 1e-9,
        'rank 2 row with diff');
});

test('parseBoardLine decodes the fixed player-1 perspective', () => {
    // Real capture: initial position, white (player 0) on roll, dice 6-4.
    const line = 'board:black:white:0:0:0:0:-2:0:0:0:0:5:0:3:0:0:0:-5:5:0:0:0:-3:0:-5:0:0:0:0:2:0:-1:6:4:6:4:1:1:1:0:1:-1:0:25:0:0:0:0:0:0:0:0';
    const eng = new BackgammonEngine();
    const p = GN.parseBoardLine(line);
    assert(p.points.join() === eng.points.join(), 'points mismatch');
    assert(p.bar.join() === '0,0' && p.off.join() === '0,0', 'bar/off mismatch');
    assert(p.onRoll === WHITE, `onRoll ${p.onRoll}`);
    assert(p.dice.join() === '6,4' && p.cube === 1, 'dice/cube mismatch');
    assert(GN.boardMatches(line, eng), 'boardMatches should accept');
    assert(!GN.boardMatches(line, new BackgammonEngine().applyMove(
        { from: 7, to: 4, die: 3, dieIndex: 0, isBar: false, isBearOff: false, hits: false }, WHITE)),
        'boardMatches should reject a different position');

    // Real capture with a white checker on the bar (white on roll).
    const barLine = 'board:black:white:0:0:0:-1:-1:0:2:-1:0:4:2:2:0:0:1:-5:3:0:0:0:0:1:-3:-2:-2:0:0:0:0:-1:0:0:0:0:1:1:1:0:1:-1:0:25:0:0:0:0:0:0:0:0';
    const pb = GN.parseBoardLine(barLine);
    assert(pb.points.join() === '0,0,0,2,2,3,-1,0,0,0,0,-3,5,-1,0,0,-2,-2,-4,0,1,-2,0,1',
        `bar position points: ${pb.points.join()}`);
    assert(pb.bar.join() === '1,0', `bar ${pb.bar.join()}`);
    assert(pb.onRoll === WHITE, `onRoll ${pb.onRoll}`);
});

console.log('\n=== Review Tests ===\n');

const { buildStates, classifyLoss, formatMove, LOSS_THRESHOLDS } = require('./js/review.js');

function fakeRoll(d1, d2) {
    return {
        die1: d1, die2: d2, isDouble: d1 === d2,
        moves: d1 === d2 ? [d1, d1, d1, d1] : [d1, d2],
    };
}

test('classifyLoss follows the threshold table', () => {
    for (let i = 0; i < LOSS_THRESHOLDS.length; i++) {
        const [name, max] = LOSS_THRESHOLDS[i];
        if (max === Infinity) {
            assert(classifyLoss(1e9) === name, 'top bucket');
            continue;
        }
        assert(classifyLoss(max - 1e-9) === name, `${name} upper bound`);
        assert(classifyLoss(max) === LOSS_THRESHOLDS[i + 1][0], `boundary ${max}`);
    }
    assert(classifyLoss(0) === LOSS_THRESHOLDS[0][0], 'zero loss is best');
});

test('buildStates maps one state per step plus the final position', () => {
    const eng = new BackgammonEngine();
    const roll = fakeRoll(3, 1);
    const seq = eng.generateAllMoveSequences(WHITE, [3, 1])[0];
    const entries = seq.map(m => ({ state: eng, turn: 1, player: WHITE, roll, ai: false, move: m }));
    const turns = groupHistory(entries);
    const finalEng = eng.applyMove(seq[0], WHITE);
    const states = buildStates(turns, finalEng);
    assert(states.length === turns.length + 1, `expected ${turns.length + 1} states, got ${states.length}`);
    assert(states[0] === eng, 'step 0 should be the first entry state');
    assert(states[states.length - 1] === finalEng, 'last step should be the final engine');
});

test('recorded snapshots match a full move-by-move replay', () => {
    // Invariant behind buildStates: entry states form a contiguous prefix
    // of play, so replaying every move from the first snapshot must
    // reproduce the final position.
    let eng = new BackgammonEngine();
    const entries = [];
    let turnSeq = 0;
    for (let guard = 0; guard < 400 && !eng.gameOver; guard++) {
        const player = eng.turn;
        const roll = fakeRoll(1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6));
        turnSeq++;
        const seqs = eng.generateAllMoveSequences(player, roll.moves);
        if (seqs.length === 0) { eng.turn = 1 - player; continue; }
        const maxDice = Math.max(...seqs.map(s => s.length));
        const seq = seqs.filter(s => s.length === maxDice)[0];
        for (const m of seq) {
            entries.push({ state: eng.clone(), turn: turnSeq, player, roll, ai: false, move: m });
            eng = eng.applyMove(m, player);
            if (eng.checkGameOver()) break;
        }
        if (!eng.gameOver) eng.turn = 1 - player;
    }
    const turns = groupHistory(entries);
    const states = buildStates(turns, eng);
    let replayed = states[0];
    for (const t of turns) for (const m of t.moves) replayed = replayed.applyMove(m, t.player);
    assert(replayed.points.join() === eng.points.join(), 'replay diverges from recorded snapshots');
    assert(replayed.bar.join() === eng.bar.join() && replayed.off.join() === eng.off.join(),
        'bar/off diverge between replay and snapshots');
});

test('formatMove renders compact notation', () => {
    assert(formatMove({ from: 7, to: 4, hits: false }) === '8/5');
    assert(formatMove({ from: 7, to: 4, hits: true }) === '8/5*');
    assert(formatMove({ isBar: true, to: 19 }) === 'barre/20');
    assert(formatMove({ isBearOff: true, from: 5 }) === '6/sortie');
});

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
