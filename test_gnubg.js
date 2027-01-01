/**
 * Integration tests for the gnubg-backed AI (js/ai.js) against the real
 * WASM engine (engine/), in Node. Run: node test_gnubg.js
 *
 * The engine glue is a web build, so fetch() is shimmed to serve the
 * .wasm/.data files from disk. A NodeBridge with the same interface as
 * GnubgBridge (js/gnubg.js) is injected into BackgammonAI — the AI code
 * under test is exactly what the browser runs.
 */
const path = require('path');
const fs = require('fs');

// --- fetch shim: serve engine files from disk ---
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
    const p = String(url).replace(/^file:\/\//, '');
    if (p.startsWith('/')) {
        const buf = fs.readFileSync(p);
        const type = p.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
        return new Response(buf, { headers: { 'Content-Type': type } });
    }
    return realFetch(url, opts);
};

// --- globals the browser provides via classic scripts ---
const { BackgammonEngine, Rules, WHITE, BLACK, groupHistory } = require('./js/engine.js');
global.WHITE = WHITE;
global.BLACK = BLACK;
global.Rules = Rules;
global.groupHistory = groupHistory;
const GN = require('./js/gnubg-notation.js');
global.boardToSimpleInts = GN.boardToSimpleInts;
global.boardMatches = GN.boardMatches;
global.parseBoardLine = GN.parseBoardLine;
global.parseHint = GN.parseHint;
global.formatSequenceGnubg = GN.formatSequenceGnubg;
const BackgammonAI = require('./js/ai.js');

// --- NodeBridge: same interface as GnubgBridge, engine in-process ---
class NodeBridge {
    constructor() {
        this.out = [];
        this.M = null;
    }
    async init() {
        const createGnubg = require('./engine/gnubg.js');
        this.M = await createGnubg({
            print: s => this.out.push(s),
            printErr: s => this.out.push(s),
            locateFile: p => path.join(__dirname, 'engine', p),
        });
        this.M._start();
        for (const c of [
            'set player 0 human', 'set player 1 human',
            'set player 0 name white', 'set player 1 name black',
            'set jacoby off', 'set beavers 0', 'set confirm new off',
        ]) this.raw(c);
    }
    raw(cmd) {
        this.out = [];
        this.M.ccall('run_command', null, ['string'], [cmd]);
        return this.out.slice();
    }
    async command(cmd) { return this.raw(cmd); }
    async commands(cmds) {
        const results = [];
        for (const c of cmds) results.push(await this.command(c));
        return results;
    }
    async boardLine() {
        return (await this.command('show board')).find(l => l.startsWith('board:')) || null;
    }
}

// --- tiny test harness ---
let passed = 0;
let failed = 0;
function assert(cond, msg) {
    if (!cond) throw new Error(msg || 'assertion failed');
}
async function test(name, fn) {
    try {
        await fn();
        console.log(`  PASS: ${name}`);
        passed++;
    } catch (e) {
        console.log(`  FAIL: ${name} — ${e.message}`);
        failed++;
    }
}

function fakeRoll(d1, d2) {
    return {
        die1: d1, die2: d2, isDouble: d1 === d2,
        moves: d1 === d2 ? [d1, d1, d1, d1] : [d1, d2],
    };
}

/** Play one full turn in our engine, choosing the first max-dice sequence. */
function playFirstMaxSequence(eng, player, dice) {
    const seqs = eng.generateAllMoveSequences(player, dice);
    if (!seqs.length) return null;
    const max = Math.max(...seqs.map(s => s.length));
    const seq = seqs.find(s => s.length === max);
    for (const m of seq) eng = eng.applyMove(m, player);
    eng.turn = 1 - player;
    return { eng, seq };
}

async function main() {
    console.log('=== gnubg Integration Tests ===\n');
    const bridge = new NodeBridge();
    const ai = new BackgammonAI('advanced', bridge);
    await ai.init();

    await test('hint on the initial position ranks 8/5 6/5 first for 3-1', async () => {
        const eng = new BackgammonEngine();
        await ai.syncTo(eng, WHITE, 3, 1);
        const candidates = GN.parseHint(await bridge.command('hint 5'));
        assert(candidates.length > 0, 'no candidates');
        assert(candidates[0].text === '8/5 6/5', `top was ${candidates[0].text}`);
    });

    await test('every hint candidate matches one of our legal sequences', async () => {
        // Validates formatSequenceGnubg against real gnubg output on
        // diverse positions: initial, mid-game, bar, bear-off, doubles.
        const positions = [];
        const eng0 = new BackgammonEngine();
        positions.push({ state: eng0, player: WHITE, dice: [3, 1] });
        positions.push({ state: eng0, player: WHITE, dice: [6, 6, 6, 6] });
        // mid-game after scripted turns
        let eng = new BackgammonEngine();
        for (const [player, dice] of [[WHITE, [3, 1]], [BLACK, [6, 6, 6, 6]], [WHITE, [4, 2]], [BLACK, [5, 3]]]) {
            const r = playFirstMaxSequence(eng, player, dice);
          if (r) eng = r.eng;
        }
        positions.push({ state: eng, player: eng.turn, dice: [2, 1] });
        // white on the bar
        const bar = new BackgammonEngine();
        bar.points = new Array(24).fill(0);
        bar.points[23] = 2; bar.points[12] = 5; bar.points[7] = 3; bar.points[5] = 4;
        bar.points[0] = -2; bar.points[11] = -5; bar.points[16] = -3; bar.points[18] = -5;
        bar.bar = [1, 0]; bar.off = [0, 0];
        positions.push({ state: bar, player: WHITE, dice: [6, 2] });
        // bear-off
        const off = new BackgammonEngine();
        off.points = new Array(24).fill(0);
        off.points[0] = 3; off.points[1] = 2; off.points[2] = 1;
        off.points[18] = -2; off.points[19] = -3; off.points[20] = -1;
        off.bar = [0, 0]; off.off = [9, 9];
        positions.push({ state: off, player: WHITE, dice: [6, 5] });

        for (const { state, player, dice } of positions) {
            await ai.syncTo(state, player, dice[0], dice[1]);
            const candidates = GN.parseHint(await bridge.command('hint 50'));
            assert(candidates.length > 0, 'no candidates');
            const legal = ai.legalByText(state, player, dice);
            for (const c of candidates) {
                assert(legal.has(c.text),
                    `candidate "${c.text}" matches no legal sequence (player ${player}, dice ${dice})`);
            }
        }
    });

    await test('selectMove returns the hint top as one of our legal sequences', async () => {
        const eng = new BackgammonEngine();
        const seq = await ai.selectMove(eng, WHITE, [3, 1]);
        assert(seq && seq.length === 2, `expected 2 moves, got ${seq && seq.length}`);
        const legal = eng.generateAllMoveSequences(WHITE, [3, 1]);
        assert(legal.some(s => GN.formatSequenceGnubg(s, WHITE, eng) === GN.formatSequenceGnubg(seq, WHITE, eng)),
            'sequence not in our legal set');
        // and it must be the hint top
        await ai.syncTo(eng, WHITE, 3, 1);
        const top = GN.parseHint(await bridge.command('hint 1'))[0];
        assert(GN.formatSequenceGnubg(seq, WHITE, eng) === top.text,
            `got ${GN.formatSequenceGnubg(seq, WHITE, eng)} vs hint ${top.text}`);
    });

    await test('selectMove works for black on a transferred mid-game position', async () => {
        let eng = new BackgammonEngine();
        for (const [player, dice] of [[WHITE, [3, 1]], [BLACK, [6, 6, 6, 6]]]) {
            const r = playFirstMaxSequence(eng, player, dice);
            if (r) eng = r.eng;
        }
        const player = eng.turn;
        const seq = await ai.selectMove(eng, player, [2, 1]);
        assert(seq && seq.length === 2, 'black should get a 2-move sequence');
        const legal = eng.generateAllMoveSequences(player, [2, 1]);
        assert(legal.some(s => GN.formatSequenceGnubg(s, player, eng) === GN.formatSequenceGnubg(seq, player, eng)),
            'black sequence not in our legal set');
    });

    await test('selectMove mid-turn ranks completions by the full turn', async () => {
        // White opens 3-1 and plays 8/5 (die 3); hint the completion for
        // the remaining 1. The best full turn is the known best opening.
        let eng = new BackgammonEngine();
        const stateBefore = eng.clone();
        const first = { from: 7, to: 4, die: 3, dieIndex: 0, isBar: false, isBearOff: false, hits: false };
        eng = eng.applyMove(first, WHITE);
        const turn = { stateBefore, roll: fakeRoll(3, 1), moves: [first] };
        const completion = await ai.selectMove(eng, WHITE, [1], turn);
        assert(completion && completion.length === 1,
            `expected a 1-move completion, got ${completion && completion.length}`);
        // the completion must be legal from the mid-turn state
        const legal = eng.generateAllMoveSequences(WHITE, [1]);
        assert(legal.some(s => GN.formatSequenceGnubg(s, WHITE, eng) ===
            GN.formatSequenceGnubg(completion, WHITE, eng)),
            'completion not in our legal set');
        // the full turn must be the hint top (8/5 6/5)
        const fullText = GN.formatSequenceGnubg([first, ...completion], WHITE, stateBefore);
        await ai.syncTo(stateBefore, WHITE, 3, 1);
        const top = GN.parseHint(await bridge.command('hint 1'))[0];
        assert(fullText === top.text, `full turn "${fullText}" vs hint top "${top.text}"`);
    });

    await test('judgeTurn gives ~zero loss for the best move', async () => {
        const eng = new BackgammonEngine();
        const best = eng.generateAllMoveSequences(WHITE, [3, 1])
            .find(s => GN.formatSequenceGnubg(s, WHITE, eng) === '8/5 6/5');
        const result = await ai.judgeTurn(eng, WHITE, [3, 1], best);
        assert(result, 'no result');
        assert(result.loss < 0.01, `loss ${result.loss} should be ~0`);
        assert(GN.formatSequenceGnubg(result.best.seq, WHITE, eng) === '8/5 6/5',
            'best seq mismatch');
    });

    await test('judgeTurn gives positive loss for a worse move', async () => {
        const eng = new BackgammonEngine();
        const worse = eng.generateAllMoveSequences(WHITE, [3, 1])
            .find(s => GN.formatSequenceGnubg(s, WHITE, eng) === '24/23 13/10');
        assert(worse, 'expected 24/23 13/10 among legal sequences');
        const result = await ai.judgeTurn(eng, WHITE, [3, 1], worse);
        assert(result, 'no result');
        assert(result.loss > 0.05, `loss ${result.loss} should be clearly positive`);
    });

    await test('judgeTurn works mid-game without any history replay', async () => {
        let eng = new BackgammonEngine();
        for (const [player, dice] of [[WHITE, [3, 1]], [BLACK, [2, 1]], [WHITE, [6, 5]], [BLACK, [4, 4, 4, 4]]]) {
            const r = playFirstMaxSequence(eng, player, dice);
            if (r) eng = r.eng;
        }
        const player = eng.turn;
        const dice = [5, 3];
        const seqs = eng.generateAllMoveSequences(player, dice);
        const max = Math.max(...seqs.map(s => s.length));
        const played = seqs.find(s => s.length === max);
        const result = await ai.judgeTurn(eng, player, dice, played);
        assert(result, 'no result mid-game');
        assert(result.loss >= 0, 'loss should be non-negative');
    });

    await test('cube state transfers with the position', async () => {
        const eng = new BackgammonEngine();
        eng.doublingCube = 4;
        eng.cubeOwner = BLACK;
        await ai.syncTo(eng, WHITE, 3, 1);
        const line = await bridge.boardLine();
        const shadow = GN.parseBoardLine(line);
        assert(shadow.cube === 4, `cube ${shadow.cube}`);
        const candidates = GN.parseHint(await bridge.command('hint 1'));
        assert(candidates.length === 1, 'hint should still work with cube 4');
    });

    await test('a full game plays out with selectMove for both sides', async () => {
        let eng = new BackgammonEngine();
        let turns = 0;
        let dances = 0;
        while (!eng.checkGameOver() && turns < 300) {
            const player = eng.turn;
            const d1 = 1 + Math.floor(Math.random() * 6);
            const d2 = 1 + Math.floor(Math.random() * 6);
            const dice = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
            const seq = await ai.selectMove(eng, player, dice);
            turns++;
            if (!seq || !seq.length) { dances++; eng.turn = 1 - player; continue; }
            // legality stays ours
            const legal = eng.generateAllMoveSequences(player, dice);
            const max = Math.max(...legal.map(s => s.length));
            assert(seq.length === max, `turn ${turns}: sequence uses ${seq.length} dice, max is ${max}`);
            assert(legal.some(s => GN.formatSequenceGnubg(s, player, eng) === GN.formatSequenceGnubg(seq, player, eng)),
                `turn ${turns}: sequence not in our legal set`);
            for (const m of seq) eng = eng.applyMove(m, player);
            eng.turn = 1 - player;
        }
        assert(eng.checkGameOver(), `game did not finish in ${turns} turns`);
        console.log(`    (full game: ${turns} turns, ${dances} dances, winner ${eng.winner === WHITE ? 'white' : 'black'})`);
    });

    await test('difficulty settings are accepted by the engine', async () => {
        for (const level of Object.keys(BackgammonAI.DIFFICULTY_SETTINGS)) {
            await ai.setDifficulty(level);
            const eng = new BackgammonEngine();
            const seq = await ai.selectMove(eng, WHITE, [3, 1]);
            assert(seq && seq.length === 2, `${level}: expected a 2-move sequence`);
        }
    });

    console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`);
    process.exit(failed > 0 ? 1 : 0);
}

main().catch(e => { console.error('HARNESS FAIL:', e); process.exit(1); });
