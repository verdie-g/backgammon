/**
 * Notation conversion between our engine and GNU Backgammon (gnubg).
 *
 * Pure functions, no DOM, no engine dependency: unit-tested in Node
 * (test_engine.js) and against the real WASM engine (test_gnubg.js).
 * All formats below were verified against the gnubg source
 * (drawboard.c FIBSBoard/FormatMove/FormatPoint, gnubg.c ParsePosition)
 * and against live engine output.
 *
 * Conventions:
 * - Our engine: points[0..23], positive = white, white moves 23 -> 0;
 *   bar/off are [white, black] counts. Player constants: 0 = white, 1 = black.
 * - gnubg move text and `set board simple` use the ON-ROLL player's point
 *   numbering (their home board is 1-6): pointToGnubg/pointFromGnubg map
 *   between the two. Bar is written "bar", bear-off "off".
 * - The `board:` line (FIBSBoard) is always from player 1's perspective,
 *   regardless of who is on roll.
 */

/** Our absolute index -> gnubg point number for the on-roll player. */
function pointToGnubg(index, player) {
    return player === 0 ? index + 1 : 24 - index;
}

/** Gnubg point number -> our absolute index for the on-roll player. */
function pointFromGnubg(point, player) {
    return player === 0 ? point - 1 : 24 - point;
}

/**
 * Our state -> the 26 integers of `set board simple` (ParsePosition,
 * gnubg.c), from the ON-ROLL player's perspective: int 1 = their checkers
 * on the bar, ints 2..25 = their points 1..24 (positive = their checkers,
 * negative = the opponent's), int 26 = the opponent's bar. Borne-off
 * checkers are not represented: gnubg derives them by conservation
 * (CorrectNumberOfChequers only requires at most 15 on board + bar).
 * `state` needs points and bar ([white, black]).
 */
function boardToSimpleInts(state, player) {
    if (player === 0) return [state.bar[0], ...state.points, state.bar[1]];
    return [state.bar[1], ...state.points.slice().reverse().map(v => -v), state.bar[0]];
}

/**
 * Parse a `board:` line (FIBSBoard, drawboard.c). Fields: 1/2 = player
 * 1/0 names; 6 = -(player 0's bar); 7..30 = the 24 points, positive =
 * player 1's checkers on their point p (field 6+p), negative = player
 * 0's on the mirrored point; 31 = player 1's bar; 32 = turn (1 = player 1
 * on roll, -1 = player 0); 33/34 = dice; 37 = cube value; 45/46 = borne
 * off (player 1, player 0).
 * Returns our orientation: points (white positive, our index order),
 * bar/off as [white, black], onRoll as 0|1.
 */
function parseBoardLine(line) {
    const f = line.split(':');
    const points = new Array(24);
    for (let i = 0; i < 24; i++) points[i] = -parseInt(f[30 - i], 10);
    return {
        points,
        bar: [-parseInt(f[6], 10), parseInt(f[31], 10)],
        off: [parseInt(f[46], 10), parseInt(f[45], 10)],
        onRoll: parseInt(f[32], 10) === 1 ? 1 : 0,
        dice: [parseInt(f[33], 10), parseInt(f[34], 10)],
        cube: parseInt(f[37], 10),
    };
}

/** True when a gnubg board: line matches our engine state (points, bar, off). */
function boardMatches(line, state) {
    const p = parseBoardLine(line);
    return p.points.every((v, i) => v === state.points[i]) &&
        p.bar[0] === state.bar[0] && p.bar[1] === state.bar[1] &&
        p.off[0] === state.off[0] && p.off[1] === state.off[1];
}

const HINT_ROW_RE =
    /^\s*(\d+)\.\s+(?:Cubeful|Cubeless)\s+\S+\s+(.+?)\s+(?:Eq\.|MWC):\s*([-+]?\d*\.?\d+)%?(?:\s*\(\s*([-+]?\d*\.?\d+)%?\s*\))?/;

/**
 * Parse `hint` output lines into ranked candidates:
 * [{ rank, text, equity, diff }] — diff is the equity loss vs the best
 * move (0 for rank 1), straight from gnubg's parenthesized value.
 * `text` is gnubg's own move formatting (see formatSequenceGnubg).
 */
function parseHint(lines) {
    const candidates = [];
    for (const line of lines) {
        const m = HINT_ROW_RE.exec(line);
        if (!m) continue;
        candidates.push({
            rank: parseInt(m[1], 10),
            text: m[2].trim(),
            equity: parseFloat(m[3]),
            diff: m[4] !== undefined ? parseFloat(m[4]) : 0,
        });
    }
    return candidates;
}

/**
 * Format one of our move sequences exactly like gnubg's FormatMove
 * (drawboard.c) writes it in `hint` output, so candidate rows can be
 * matched to our legal sequences by string comparison:
 * - hops sorted by source, then destination, both descending;
 * - chained hops of one checker combined into a journey — the
 *   intermediate point is kept (and starred) only when it held an
 *   opponent checker before the turn, otherwise elided (a quiet
 *   24-18-12 chain becomes "24/12", but a hit on 18 gives
 *   "24/18" star "12");
 * - a destination that held an opponent checker before the turn gets a
 *   hit star (unless already starred as an intermediate);
 * - identical journeys merge into "x/y(n)".
 * `stateBefore` is the position the turn starts from (gnubg checks the
 * board before the move for hits). Points are numbered from the on-roll
 * player's perspective; bar = 25, off = 0 (FormatPoint).
 */
function formatSequenceGnubg(sequence, player, stateBefore) {
    const oppCount = idx => player === 0
        ? Math.max(0, -stateBefore.points[idx])
        : Math.max(0, stateBefore.points[idx]);
    const heldByOpponent = point => point > 0 && point < 25 &&
        oppCount(pointFromGnubg(point, player)) > 0;

    const journeys = sequence.map(m => [
        m.isBar ? 25 : pointToGnubg(m.from, player),
        m.isBearOff ? 0 : pointToGnubg(m.to, player),
    ]);
    journeys.sort((a, b) => b[0] - a[0] || b[1] - a[1]);

    // Combine chains: a hop whose source is a journey's current
    // destination extends that journey (FormatMove's combine loop).
    const used = new Array(journeys.length).fill(false);
    for (let i = 0; i < journeys.length; i++) {
        if (used[i]) continue;
        for (let j = i + 1; j < journeys.length; j++) {
            if (used[j]) continue;
            const last = journeys[i][journeys[i].length - 1];
            if (journeys[j][0] !== last) continue;
            if (heldByOpponent(last)) journeys[i].push(journeys[j][1]);
            else journeys[i][journeys[i].length - 1] = journeys[j][1];
            used[j] = true;
        }
    }

    // Merge identical journeys into "(n)" counts, keeping first-seen order.
    const unique = [];
    const counts = [];
    for (let i = 0; i < journeys.length; i++) {
        if (used[i]) continue;
        const dup = unique.findIndex(u => u.length === journeys[i].length &&
            u.every((v, k) => v === journeys[i][k]));
        if (dup >= 0) counts[dup]++;
        else { unique.push(journeys[i]); counts.push(1); }
    }

    const formatPoint = p => p === 0 ? 'off' : p === 25 ? 'bar' : String(p);
    const starred = new Set();
    return unique.map((j, i) => {
        let s = formatPoint(j[0]);
        for (let k = 1; k < j.length - 1; k++) {
            s += `/${formatPoint(j[k])}*`;
            starred.add(j[k]);
        }
        const dest = j[j.length - 1];
        s += `/${formatPoint(dest)}`;
        if (dest !== 0 && heldByOpponent(dest) && !starred.has(dest)) {
            s += '*';
            starred.add(dest);
        }
        if (counts[i] > 1) s += `(${counts[i]})`;
        return s;
    }).join(' ');
}

// Export for Node.js tests
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        pointToGnubg, pointFromGnubg, boardToSimpleInts,
        parseBoardLine, boardMatches, parseHint, formatSequenceGnubg,
    };
}
