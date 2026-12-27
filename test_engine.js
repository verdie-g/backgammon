// engine.js declares WHITE/BLACK as globals for browser classic scripts
// (which share the global lexical scope across <script> tags). Node modules
// don't share globals, so the harness injects them before loading ai.js,
// which references them exactly as it does in the browser.
const { BackgammonEngine, Rules, WHITE, BLACK } = require('./js/engine.js');
global.WHITE = WHITE;
global.BLACK = BLACK;
const Dice = require('./js/dice.js');
const BackgammonAI = require('./js/ai.js');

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

console.log('\n=== AI Tests ===\n');

test('AI selects valid move sequence', () => {
    const eng = new BackgammonEngine();
    const ai = new BackgammonAI('medium');
    const seq = ai.selectMove(eng, WHITE, [3, 1]);
    assert(seq.length > 0, 'AI should return moves');
    assert(seq.length <= 2, 'Should not use more than 2 dice');
});

test('AI handles doubles rolls', () => {
    const eng = new BackgammonEngine();
    const ai = new BackgammonAI('easy');
    const seq = ai.selectMove(eng, WHITE, [6, 6, 6, 6]);
    assert(seq.length > 0, 'AI should return moves for doubles');
});

test('AI evaluation is consistent', () => {
    const eng = new BackgammonEngine();
    const ai = new BackgammonAI('hard');
    const score1 = ai.evaluate(eng, WHITE);
    const score2 = ai.evaluate(eng, WHITE);
    assert(score1 === score2, 'Evaluation should be deterministic');
});

test('AI evaluation rewards checkers off', () => {
    const eng1 = new BackgammonEngine();
    const eng2 = new BackgammonEngine();
    eng2.points = [...eng1.points];
    eng2.points[0] = 0;
    eng2.points[1] = 0;
    eng2.off[WHITE] = 5;

    const ai = new BackgammonAI('medium');
    const score1 = ai.evaluate(eng1, WHITE);
    const score2 = ai.evaluate(eng2, WHITE);
    assert(score2 > score1, `Position with 5 off (${score2}) should score higher than start (${score1})`);
});

test('AI counts hittable blots in the correct direction', () => {
    // White blot at index 10; black checker at index 5 can hit it with a 5
    // (black moves toward higher indices: 5 + 5 = 10).
    const eng = new BackgammonEngine();
    eng.points = new Array(24).fill(0);
    eng.points[10] = 1;  // white blot
    eng.points[5] = -1;  // black checker within hitting range
    eng.bar = [0, 0];
    eng.off = [0, 0];

    const ai = new BackgammonAI('medium');
    assert(ai.countBlots(eng, WHITE) === 1, 'White blot at 10 should be hittable by black at 5');

    // Mirror: black blot at index 10, white checker at index 15 hits with a 5
    // (white moves toward lower indices: 15 - 5 = 10).
    const eng2 = new BackgammonEngine();
    eng2.points = new Array(24).fill(0);
    eng2.points[10] = -1; // black blot
    eng2.points[15] = 1;  // white checker within hitting range
    eng2.bar = [0, 0];
    eng2.off = [0, 0];

    assert(ai.countBlots(eng2, BLACK) === 1, 'Black blot at 10 should be hittable by white at 15');
});

test('AI does not count safe blots as hittable', () => {
    // White blot at index 10; black checker at index 16 canNOT hit it
    // (black moves up: 16 + die never reaches 10).
    const eng = new BackgammonEngine();
    eng.points = new Array(24).fill(0);
    eng.points[10] = 1;
    eng.points[16] = -2;
    eng.bar = [0, 0];
    eng.off = [0, 0];

    const ai = new BackgammonAI('medium');
    assert(ai.countBlots(eng, WHITE) === 0, 'Blot at 10 should be safe from black at 16');
});

test('Rules.inHomeBoard matches the bear-off zones', () => {
    assert(Rules.inHomeBoard(WHITE, 0) && Rules.inHomeBoard(WHITE, 5), 'White home board is 0-5');
    assert(!Rules.inHomeBoard(WHITE, 6), 'White index 6 is outside the home board');
    assert(Rules.inHomeBoard(BLACK, 18) && Rules.inHomeBoard(BLACK, 23), 'Black home board is 18-23');
    assert(!Rules.inHomeBoard(BLACK, 17), 'Black index 17 is outside the home board');
});

test('Every sound played in game.js exists in audio.js SOUND_FILES', () => {
    // audio.play() silently no-ops on unknown names, so enforce the
    // invariant statically instead of discovering typos at runtime.
    const fs = require('fs');
    const gameSrc = fs.readFileSync('js/game.js', 'utf8');
    const audioSrc = fs.readFileSync('js/audio.js', 'utf8');
    const played = [...gameSrc.matchAll(/audio\.play\('([a-z]+)'\)/g)].map(m => m[1]);
    const defined = [...audioSrc.matchAll(/^ {4}([a-z]+): 'assets\/audio\//gm)].map(m => m[1]);
    assert(played.length > 0, 'no play() calls found — regex broken?');
    for (const name of new Set(played)) {
        assert(defined.includes(name), `play('${name}') has no entry in SOUND_FILES`);
    }
});

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
