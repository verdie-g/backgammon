/**
 * Backgammon rules engine.
 *
 * Board representation:
 *   points[0..23]: positive = white checkers, negative = black checkers
 *   bar[0..1]:     checkers on the bar [white, black]
 *   off[0..1]:     checkers borne off [white, black]
 *
 * White moves toward lower indices (23 -> 0), bears off from indices 0-5.
 * Black moves toward higher indices (0 -> 23), bears off from indices 18-23.
 *
 * Rules is a collection of pure functions over a state ({points, bar, off}).
 * BackgammonEngine wraps them with the full game state (turn, cube, win
 * detection). Move generation never mutates the state it reads.
 */

const WHITE = 0;
const BLACK = 1;

const Rules = {
    // ----- State queries -----

    getCheckers(state, pointIdx, player) {
        const val = state.points[pointIdx];
        return player === WHITE ? Math.max(0, val) : Math.max(0, -val);
    },

    canLand(state, pointIdx, player) {
        // Blocked only by 2+ opponent checkers
        const val = state.points[pointIdx];
        return player === WHITE ? val >= -1 : val <= 1;
    },

    canBearOff(state, player) {
        if (state.bar[player] > 0) return false;
        if (player === WHITE) {
            for (let i = 6; i < 24; i++) if (state.points[i] > 0) return false;
        } else {
            for (let i = 0; i < 18; i++) if (state.points[i] < 0) return false;
        }
        return true;
    },

    // Home board: white bears off from indices 0-5, black from 18-23.
    inHomeBoard(player, pointIdx) {
        return player === WHITE ? pointIdx <= 5 : pointIdx >= 18;
    },

    wouldHit(state, pointIdx, player) {
        const val = state.points[pointIdx];
        return player === WHITE ? val === -1 : val === 1;
    },

    // ----- Move generation -----

    makeMove(from, to, die, dieIndex, extra) {
        return {
            from, to, die, dieIndex,
            isBar: false, isBearOff: false, hits: false,
            ...extra
        };
    },

    generateLegalMoves(state, player, dice) {
        if (state.bar[player] > 0) return Rules.generateBarMoves(state, player, dice);
        return Rules.generatePointMoves(state, player, dice);
    },

    generateBarMoves(state, player, dice) {
        const moves = [];
        for (let d = 0; d < dice.length; d++) {
            if (dice.indexOf(dice[d]) < d) continue; // skip duplicate die values
            const die = dice[d];
            // White enters in black's home board (18-23), black in white's (0-5)
            const targetIdx = player === WHITE ? 24 - die : die - 1;
            if (Rules.canLand(state, targetIdx, player)) {
                moves.push(Rules.makeMove(-1, targetIdx, die, d, {
                    isBar: true,
                    hits: Rules.wouldHit(state, targetIdx, player)
                }));
            }
        }
        return moves;
    },

    generatePointMoves(state, player, dice) {
        const moves = [];
        const bearOff = Rules.canBearOff(state, player);
        for (let from = 0; from < 24; from++) {
            if (Rules.getCheckers(state, from, player) === 0) continue;
            for (let d = 0; d < dice.length; d++) {
                if (dice.indexOf(dice[d]) < d) continue; // skip duplicate die values
                const die = dice[d];
                const to = player === WHITE ? from - die : from + die;
                if (to < 0 || to >= 24) {
                    // Off the board: bear-off is the only option (when legal)
                    if (bearOff) Rules.tryBearOff(state, player, from, die, d, moves);
                } else if (Rules.canLand(state, to, player)) {
                    moves.push(Rules.makeMove(from, to, die, d, {
                        hits: Rules.wouldHit(state, to, player)
                    }));
                }
            }
        }
        return moves;
    },

    tryBearOff(state, player, from, die, dieIndex, moves) {
        const exact = player === WHITE ? from + 1 === die : 24 - from === die;
        if (exact || Rules.isOverRoll(state, player, from, die)) {
            moves.push(Rules.makeMove(from, -2, die, dieIndex, { isBearOff: true }));
        }
    },

    isOverRoll(state, player, from, die) {
        // A higher die than needed bears off only when no checkers sit
        // on higher points of the home board.
        if (player === WHITE) {
            if (die <= from + 1) return false;
            for (let i = from + 1; i < 6; i++) if (state.points[i] > 0) return false;
        } else {
            if (die <= 24 - from) return false;
            for (let i = 18; i < from; i++) if (state.points[i] < 0) return false;
        }
        return true;
    },

    // ----- State transitions -----

    applyMove(state, m, player) {
        const points = [...state.points];
        const bar = [...state.bar];
        const off = [...state.off];
        const sign = player === WHITE ? 1 : -1;

        if (m.isBar) {
            bar[player]--;
        } else {
            points[m.from] -= sign;
        }
        if (m.isBearOff) {
            off[player]++;
        } else {
            if (m.hits) {
                bar[1 - player]++;
                points[m.to] = 0;
            }
            points[m.to] += sign;
        }
        return { points, bar, off };
    },

    generateSequences(state, player, dice) {
        const results = [];
        const walk = (currentState, remainingDice, currentMoves) => {
            const moves = Rules.generateLegalMoves(currentState, player, remainingDice);
            if (moves.length === 0) {
                if (currentMoves.length > 0) results.push(currentMoves);
                return;
            }
            for (const m of moves) {
                const nextDice = [...remainingDice];
                nextDice.splice(m.dieIndex, 1);
                walk(Rules.applyMove(currentState, m, player), nextDice, [...currentMoves, m]);
            }
        };
        walk(state, dice, []);
        return results;
    },

    /** Maximum number of dice playable from this state (standard rule target). */
    maxSequenceLength(state, player, dice) {
        let max = 0;
        for (const seq of Rules.generateSequences(state, player, dice)) {
            if (seq.length > max) max = seq.length;
        }
        return max;
    }
};

class BackgammonEngine {
    constructor() {
        this.reset();
    }

    reset() {
        this.points = new Array(24).fill(0);
        // White: 2 on point 24, 5 on point 13, 3 on point 8, 5 on point 6
        this.points[23] = 2;
        this.points[12] = 5;
        this.points[7] = 3;
        this.points[5] = 5;
        // Black: 2 on point 1, 5 on point 12, 3 on point 17, 5 on point 19
        this.points[0] = -2;
        this.points[11] = -5;
        this.points[16] = -3;
        this.points[18] = -5;
        this.bar = [0, 0];
        this.off = [0, 0];
        this.turn = WHITE;
        this.doublingCube = 1;
        this.cubeOwner = -1; // -1 = centered, 0 = white, 1 = black
        this.gameOver = false;
        this.winner = -1;
        this.winType = ''; // 'single' | 'gammon' | 'backgammon'
    }

    getCheckers(pointIdx, player) { return Rules.getCheckers(this, pointIdx, player); }
    canLandOn(pointIdx, player) { return Rules.canLand(this, pointIdx, player); }
    canBearOff(player) { return Rules.canBearOff(this, player); }
    generateLegalMoves(player, dice) { return Rules.generateLegalMoves(this, player, dice); }
    generateAllMoveSequences(player, dice) { return Rules.generateSequences(this, player, dice); }
    maxSequenceLength(player, dice) { return Rules.maxSequenceLength(this, player, dice); }

    applyMove(m, player) {
        const next = this.clone();
        Object.assign(next, Rules.applyMove(this, m, player));
        return next;
    }

    clone() {
        const copy = Object.create(BackgammonEngine.prototype);
        Object.assign(copy, this);
        copy.points = [...this.points];
        copy.bar = [...this.bar];
        copy.off = [...this.off];
        return copy;
    }

    checkGameOver() {
        if (this.off[WHITE] !== 15 && this.off[BLACK] !== 15) return false;
        this.gameOver = true;
        this.winner = this.off[WHITE] === 15 ? WHITE : BLACK;
        this.winType = this.getWinType(this.winner);
        return true;
    }

    getWinType(winner) {
        const loser = 1 - winner;
        if (this.bar[loser] > 0) return 'backgammon';
        // Loser checker in the winner's home board => backgammon
        const homeStart = winner === WHITE ? 0 : 18;
        for (let i = homeStart; i < homeStart + 6; i++) {
            if (winner === WHITE ? this.points[i] < 0 : this.points[i] > 0) {
                return 'backgammon';
            }
        }
        return this.off[loser] === 0 ? 'gammon' : 'single';
    }

    getPipCount(player) {
        let count = this.bar[player] * 25;
        for (let i = 0; i < 24; i++) {
            count += this.getCheckers(i, player) * (player === WHITE ? i + 1 : 24 - i);
        }
        return count;
    }
}

/**
 * Group flat move-history entries into turns. Entry shape (recorded in
 * game.js executeMove): { state, remainingDice, turn, player, roll, ai,
 * move } — state is the engine clone BEFORE the move, turn identifies the
 * dice roll that produced the move, roll is the immutable roll record
 * ({ die1, die2, isDouble, moves }) and ai flags moves not played by a
 * human. Used by the post-game review (js/review.js).
 */
function groupHistory(entries) {
    const turns = [];
    for (const e of entries) {
        const last = turns[turns.length - 1];
        if (last && last.turn === e.turn) {
            last.moves.push(e.move);
        } else {
            turns.push({
                turn: e.turn,
                player: e.player,
                roll: e.roll,
                ai: e.ai,
                stateBefore: e.state,
                moves: [e.move],
            });
        }
    }
    return turns;
}

// Export for Node.js tests
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { BackgammonEngine, Rules, WHITE, BLACK, groupHistory };
}
