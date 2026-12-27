/**
 * Backgammon AI opponent.
 *
 * Heuristic evaluation over well-known backgammon principles: race position
 * (pip count), blot vulnerability, blocking points, home board control,
 * bearing-off efficiency, anchors, and gammon prevention. All weights are
 * named below; difficulty controls randomness and lookahead depth.
 */

// WHITE and BLACK are defined in engine.js (loaded first)

const WEIGHTS = {
    pipDiff: 1.0,        // race position per pip
    checkerOff: 10,      // per checker borne off
    barPenalty: 15,      // per checker on the bar
    blot: 3,             // per hittable blot
    block: 2,            // per point in the longest blocking streak
    homeControl: 1.5,    // per controlled home board point
    stacking: 0.5,       // per checker stacked beyond 5 on one point
    bearOffReady: 20,    // flat bonus for being able to bear off
    bearOffPosition: 2,  // per pip of bear-off positioning
    gammon: 30,          // gammon swing
    anchor: 2,           // per pip of anchor depth
    lookahead: 0.3,      // opponent-response discount
};

const DIFFICULTIES = {
    easy:   { randomness: 0.3, lookahead: 0 },
    medium: { randomness: 0.1, lookahead: 1 },
    hard:   { randomness: 0.0, lookahead: 2 },
};

class BackgammonAI {
    constructor(difficulty = 'medium') {
        this.setDifficulty(difficulty);
    }

    setDifficulty(level) {
        const d = DIFFICULTIES[level] || DIFFICULTIES.medium;
        this.difficulty = level;
        this.randomness = d.randomness;
        this.lookahead = d.lookahead;
    }

    /**
     * Evaluate a position from the player's perspective. Higher is better.
     * Every term is written as (player - opponent) so the sign convention
     * is uniform across the whole function.
     */
    evaluate(state, player) {
        const opponent = 1 - player;
        const W = WEIGHTS;
        let score = 0;

        score += (state.getPipCount(opponent) - state.getPipCount(player)) * W.pipDiff;
        score += (state.off[player] - state.off[opponent]) * W.checkerOff;
        score += (state.bar[opponent] - state.bar[player]) * W.barPenalty;
        score += (this.countBlots(state, opponent) - this.countBlots(state, player)) * W.blot;
        score += (this.countBlockingPoints(state, player) - this.countBlockingPoints(state, opponent)) * W.block;
        score += (this.countHomeBoardPoints(state, player) - this.countHomeBoardPoints(state, opponent)) * W.homeControl;
        score -= this.countStackingPenalty(state, player) * W.stacking;

        if (state.canBearOff(player)) {
            score += W.bearOffReady + this.evaluateBearOffPosition(state, player) * W.bearOffPosition;
        }
        if (state.canBearOff(opponent)) {
            score -= W.bearOffReady;
        }

        if (state.off[opponent] === 0 && state.off[player] > 7) score += W.gammon;
        if (state.off[player] === 0 && state.off[opponent] > 7) score -= W.gammon;

        score += (this.evaluateAnchors(state, player) - this.evaluateAnchors(state, opponent)) * W.anchor;

        return score;
    }

    /**
     * Count the player's single checkers that the opponent can hit with
     * one die roll. White hits from i+die (moves toward lower indices),
     * black from i-die (moves toward higher indices).
     */
    countBlots(state, player) {
        const opponent = 1 - player;
        let blots = 0;
        for (let i = 0; i < 24; i++) {
            if (state.getCheckers(i, player) !== 1) continue;
            for (let die = 1; die <= 6; die++) {
                const fromIdx = opponent === WHITE ? i + die : i - die;
                if (fromIdx >= 0 && fromIdx < 24 && state.getCheckers(fromIdx, opponent) > 0) {
                    blots++;
                    break;
                }
            }
        }
        return blots;
    }

    countBlockingPoints(state, player) {
        let longest = 0;
        let streak = 0;
        for (let i = 0; i < 24; i++) {
            if (state.getCheckers(i, player) >= 2) {
                streak++;
                if (streak > longest) longest = streak;
            } else {
                streak = 0;
            }
        }
        return longest >= 2 ? longest : 0;
    }

    countHomeBoardPoints(state, player) {
        const start = player === WHITE ? 0 : 18;
        let count = 0;
        for (let i = start; i < start + 6; i++) {
            if (state.getCheckers(i, player) >= 2) count++;
        }
        return count;
    }

    countStackingPenalty(state, player) {
        let penalty = 0;
        for (let i = 0; i < 24; i++) {
            const n = state.getCheckers(i, player);
            if (n > 5) penalty += n - 5;
        }
        return penalty;
    }

    evaluateBearOffPosition(state, player) {
        // Reward checkers sitting close to the bear-off edge
        let score = 0;
        for (let i = 0; i < 24; i++) {
            const n = state.getCheckers(i, player);
            if (n === 0) continue;
            if (player === WHITE && i <= 5) score += n * (6 - i);
            if (player === BLACK && i >= 18) score += n * (i - 17);
        }
        return score;
    }

    evaluateAnchors(state, player) {
        // Reward 2+ checker points held deep in the opponent's home board
        let score = 0;
        for (let i = 0; i < 24; i++) {
            if (state.getCheckers(i, player) < 2) continue;
            if (player === WHITE && i >= 18) score += i - 17;
            if (player === BLACK && i <= 5) score += 6 - i;
        }
        return score;
    }

    /**
     * Select the best move sequence for the given dice. Sequences that use
     * fewer dice than the maximum possible are discarded (standard rule:
     * play as many dice as you can).
     */
    selectMove(state, player, dice) {
        const sequences = state.generateAllMoveSequences(player, dice);
        if (sequences.length === 0) return [];

        const maxDice = Math.max(...sequences.map(s => s.length));
        const candidates = sequences.filter(s => s.length === maxDice);

        if (candidates.length > 1 && Math.random() < this.randomness) {
            return candidates[Math.floor(Math.random() * candidates.length)];
        }

        let bestSeq = candidates[0];
        let bestScore = -Infinity;
        for (const seq of candidates) {
            let finalState = state;
            for (const m of seq) finalState = finalState.applyMove(m, player);

            let score = this.evaluate(finalState, player);
            if (this.lookahead > 0 && !finalState.gameOver) {
                score -= this.evaluateOpponentResponse(finalState, player);
            }
            if (score > bestScore) {
                bestScore = score;
                bestSeq = seq;
            }
        }
        return bestSeq;
    }

    /**
     * Expected value of the opponent's best reply, averaged over all 21
     * distinct dice rolls. Returns a penalty to subtract from our score.
     */
    evaluateOpponentResponse(state, player) {
        const opponent = 1 - player;
        let expected = 0;

        for (let d1 = 1; d1 <= 6; d1++) {
            for (let d2 = d1; d2 <= 6; d2++) {
                const dice = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
                const sequences = state.generateAllMoveSequences(opponent, dice);
                if (sequences.length === 0) continue;

                const maxDice = Math.max(...sequences.map(s => s.length));
                let best = -Infinity;
                for (const seq of sequences) {
                    if (seq.length !== maxDice) continue;
                    let s = state;
                    for (const m of seq) s = s.applyMove(m, opponent);
                    const score = this.evaluate(s, opponent);
                    if (score > best) best = score;
                }
                expected += best * (d1 === d2 ? 1 / 36 : 2 / 36);
            }
        }
        return expected * WEIGHTS.lookahead;
    }

    /**
     * Decide whether to accept a doubling offer, based on the pip race
     * and checkers borne off.
     */
    shouldAcceptDouble(state, player, cubeValue) {
        const pipDiff = state.getPipCount(1 - player) - state.getPipCount(player);
        const offDiff = state.off[player] - state.off[1 - player];

        if (pipDiff < -50) return false; // too far behind in the race
        if (pipDiff > -20) return true;  // close enough
        return offDiff > 3;              // behind, but ahead on checkers off
    }
}

// Export for Node.js tests
if (typeof module !== 'undefined' && module.exports) {
    module.exports = BackgammonAI;
}
