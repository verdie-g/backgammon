/**
 * Backgammon AI — powered by GNU Backgammon (WASM build in engine/,
 * GPL-3.0, see engine/LICENSE-NOTICE.txt) through the worker bridge
 * (js/gnubg.js). All engine decisions are async.
 *
 * Each decision transfers the position into the gnubg shadow game
 * directly (`set board simple`, js/gnubg-notation.js boardToSimpleInts)
 * and verifies the shadow board against ours — no move history is
 * replayed, so undo, dances and new games need no special handling.
 * gnubg only accepts complete turns, so a mid-turn hint is ranked by
 * transferring the turn-start position and looking up the equity of the
 * full turn each of our legal completions would complete.
 * Hint candidates are matched back to our own legal sequences by
 * formatting them exactly like gnubg (formatSequenceGnubg); legality
 * always stays ours.
 *
 * Difficulty maps to gnubg evaluation settings (plies / prune / noise),
 * from beginner to expert (see DIFFICULTY_SETTINGS). The post-game judge
 * (js/review.js) builds its own instance at fixed strength, independent
 * of the playing difficulty.
 *
 * Cube responses stay heuristic (shouldAcceptDouble): gnubg take/pass
 * evaluation is not wired up yet.
 *
 * Depends on globals from engine.js (WHITE, BLACK), js/gnubg.js
 * (GnubgBridge) and js/gnubg-notation.js (boardToSimpleInts, boardMatches,
 * parseBoardLine, parseHint, formatSequenceGnubg).
 */

const DIFFICULTY_SETTINGS = {
    beginner:     { plies: 0, prune: false, noise: 0.10 },
    intermediate: { plies: 1, prune: true,  noise: 0.03 },
    advanced:     { plies: 2, prune: true,  noise: 0 },
    expert:       { plies: 3, prune: true,  noise: 0 },
};

/** Our legal max-dice sequences from a state (standard rule target). */
function maxSequences(state, player, dice) {
    const seqs = state.generateAllMoveSequences(player, dice);
    const max = seqs.reduce((m, s) => Math.max(m, s.length), 0);
    return seqs.filter(s => s.length === max);
}

class BackgammonAI {
    constructor(difficulty = 'intermediate', bridge = null) {
        this.difficulty = DIFFICULTY_SETTINGS[difficulty] ? difficulty : 'intermediate';
        this.bridge = bridge || new GnubgBridge();
    }

    /** Load the engine worker and apply the difficulty settings. */
    async init() {
        await this.bridge.init();
        await this.applySettings();
    }

    async setDifficulty(level) {
        if (!DIFFICULTY_SETTINGS[level]) return;
        this.difficulty = level;
        await this.applySettings();
    }

    async applySettings() {
        const s = DIFFICULTY_SETTINGS[this.difficulty];
        await this.bridge.commands([
            `set evaluation chequerplay evaluation plies ${s.plies}`,
            `set evaluation chequerplay evaluation prune ${s.prune ? 'on' : 'off'}`,
            `set evaluation chequerplay evaluation noise ${s.noise}`,
        ]);
    }

    /**
     * Transfer our position into the shadow game: fresh money game, the
     * decision player on roll, the board, the cube, then the dice.
     * `state` provides points/bar/off plus doublingCube/cubeOwner.
     * Throws when the shadow board does not read back as ours — the
     * shadow can never silently evaluate the wrong position.
     */
    async syncTo(state, player, die1, die2) {
        const b = this.bridge;
        await b.commands([
            'new game',
            `set turn ${player === WHITE ? 'white' : 'black'}`,
            `set board simple ${boardToSimpleInts(state, player).join(' ')}`,
            `set cube value ${state.doublingCube}`,
            state.cubeOwner === -1
                ? 'set cube centre'
                : `set cube owner ${state.cubeOwner === WHITE ? 'white' : 'black'}`,
            `set dice ${die1} ${die2}`,
        ]);
        const line = await b.boardLine();
        const shadow = line ? parseBoardLine(line) : null;
        if (!shadow || shadow.onRoll !== player || !boardMatches(line, state)) {
            throw new Error('gnubg shadow desync');
        }
    }

    /** Max-dice sequences keyed by their gnubg-formatted text. */
    legalByText(state, player, dice) {
        return new Map(maxSequences(state, player, dice)
            .map(s => [formatSequenceGnubg(s, player, state), s]));
    }

    /**
     * Best continuation for the remaining dice. `turn` is null at turn
     * start; mid-turn it carries { stateBefore, roll, moves } — the
     * position and dice the turn started with and the moves already
     * played — because gnubg only hints complete turns: each of our
     * legal completions is ranked by the equity of the full turn it
     * completes. Returns our engine move objects (the continuation),
     * or [] when no legal move exists.
     */
    async selectMove(state, player, dice, turn = null) {
        const startState = turn ? turn.stateBefore : state;
        const die1 = turn ? turn.roll.die1 : dice[0];
        const die2 = turn ? turn.roll.die2 : dice[1];
        await this.syncTo(startState, player, die1, die2);
        const candidates = parseHint(await this.bridge.command('hint 50'));
        if (!candidates.length) return [];
        const equityByText = new Map(candidates.map(c => [c.text, c.equity]));

        let best = null;
        let bestEquity = -Infinity;
        let first = null;
        for (const seq of maxSequences(state, player, dice)) {
            if (!first) first = seq;
            const text = turn
                ? formatSequenceGnubg([...turn.moves, ...seq], player, startState)
                : formatSequenceGnubg(seq, player, state);
            const equity = equityByText.get(text);
            if (equity !== undefined && equity > bestEquity) {
                bestEquity = equity;
                best = seq;
            }
        }
        // No candidate matched (move filter pruned the list): fall back
        // to an arbitrary legal move rather than no move at all.
        return best || first || [];
    }

    /**
     * Judge one recorded turn: transfer the turn-start position, hint
     * the candidates, and compare the played sequence against the best.
     * Returns { loss, best: { seq, equity }, playedEquity } (loss in
     * equity points, from gnubg's own evaluation), or null when the
     * played sequence is not among the hinted candidates.
     */
    async judgeTurn(stateBefore, player, dice, playedSequence) {
        await this.syncTo(stateBefore, player, dice[0], dice[1]);
        const candidates = parseHint(await this.bridge.command('hint 200'));
        if (!candidates.length) return null;
        const playedText = formatSequenceGnubg(playedSequence, player, stateBefore);
        const played = candidates.find(c => c.text === playedText);
        const legal = this.legalByText(stateBefore, player, dice);
        const bestSeq = legal.get(candidates[0].text) || null;
        if (!played || !bestSeq) return null;
        return {
            loss: Math.max(0, candidates[0].equity - played.equity),
            best: { seq: bestSeq, equity: candidates[0].equity },
            playedEquity: played.equity,
        };
    }

    /**
     * Decide whether to accept a doubling offer, based on the pip race
     * and checkers borne off. Heuristic — gnubg cube evaluation is not
     * wired up yet.
     */
    shouldAcceptDouble(state, player, cubeValue) {
        const pipDiff = state.getPipCount(1 - player) - state.getPipCount(player);
        const offDiff = state.off[player] - state.off[1 - player];

        if (pipDiff < -50) return false; // too far behind in the race
        if (pipDiff > -20) return true;  // close enough
        return offDiff > 3;              // behind, but ahead on checkers off
    }
}

// Export for Node.js tests (globals from engine.js / gnubg-notation.js
// must be injected by the harness, as in test_engine.js). The settings
// table rides along so tests enumerate levels without duplicating them.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = BackgammonAI;
    module.exports.DIFFICULTY_SETTINGS = DIFFICULTY_SETTINGS;
}
