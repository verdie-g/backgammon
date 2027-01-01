/**
 * Post-game review: move-by-move replay and blunder detection, judged by
 * GNU Backgammon (WASM, engine/) at fixed strength via js/ai.js.
 *
 * The pure helpers (buildStates, classifyLoss, formatMove) sit at the top,
 * hold no DOM references and are unit-tested in Node (test_engine.js).
 * The GameReview class at the bottom drives the review-mode UI, following
 * the stats.js precedent of a feature owning its panel; game.js only calls
 * open()/exitReview(). Analysis is async: badges, summary and the viewed
 * turn refresh as judgements land.
 *
 * Depends on globals from engine.js (WHITE, BLACK, groupHistory), ai.js
 * (BackgammonAI — the judge instance) and ui.js (el, renderBoard,
 * updateInfoBar, showDice, captureSourceRect, playMoveAnimation,
 * capturePostMoveRects, playMoveAnimationReverse,
 * PLAYER_NAMES, playerLower, playerColor, plural). UI text is French.
 */

// Loss thresholds in EQUITY points (gnubg's own evaluation): the gap
// between the best candidate and the played move. Calibrated on simulated
// games judged at advanced strength: advanced-AI play lands 100% on best,
// beginner (noisy) play ~64% best with a ~10% blunder tail, uniform random
// play ~52% blunder.
const LOSS_THRESHOLDS = [
    ['best', 0.01],
    ['good', 0.03],
    ['inaccuracy', 0.08],
    ['mistake', 0.20],
    ['blunder', Infinity],
];

// Per-classification metadata in one table: label, message color and
// whether the UI shows the best alternative (board highlight, message
// text, list pill). Best/good turns stay quiet so problems stand out.
const CLASSIFICATIONS = {
    best:       { label: 'Meilleur coup', messageClass: 'success',        showBest: false },
    good:       { label: 'Bon coup',      messageClass: 'info',           showBest: false },
    inaccuracy: { label: 'Imprécision',   messageClass: 'highlight',      showBest: true },
    mistake:    { label: 'Erreur',        messageClass: 'review-mistake', showBest: true },
    blunder:    { label: 'Gaffe',         messageClass: 'error',          showBest: true },
};

function classifyLoss(loss) {
    for (const [name, max] of LOSS_THRESHOLDS) {
        if (loss < max) return name;
    }
    return 'blunder';
}

/**
 * One engine state per review step: states[0] is the position before the
 * first turn, states[i] the position after turn i. Entry states are live
 * snapshots taken before each move, so the state before turn i+1 is the
 * state after turn i; only the final position comes from the live engine.
 * test_engine.js verifies this against a full move-by-move replay.
 */
function buildStates(turns, finalEngine) {
    if (turns.length === 0) return [finalEngine];
    return [...turns.map(t => t.stateBefore), finalEngine];
}

/** Compact notation for one checker move: "8/5", "8/5*" (hit), "barre/20", "6/sortie". */
function formatMove(m) {
    if (m.isBar) return `barre/${m.to + 1}`;
    if (m.isBearOff) return `${m.from + 1}/sortie`;
    return `${m.from + 1}/${m.to + 1}${m.hits ? '*' : ''}`;
}

function formatDice(roll) {
    return roll ? `${roll.die1}-${roll.die2}` : '?';
}

// Press-and-hold on the next button: initial delay before auto-repeat
// starts, then the repeat interval. The queue cap in showStep bounds how
// far the logical step can run ahead of the animation.
const HOLD_DELAY_MS = 350;
const HOLD_REPEAT_MS = 280;

// ----- Review-mode UI -----

/**
 * Drives the post-game review: takes over the main board (no duplicate
 * board DOM) and shows one step per turn plus the initial position.
 * Steps are 0..N: 0 is the initial position, step i shows the position
 * after turn i with that turn's dice, moves and classification.
 */
class GameReview {
    constructor(game) {
        this.game = game;
        this.entries = game.moveHistory;
        this.turns = groupHistory(this.entries);
        this.states = buildStates(this.turns, game.engine);
        this.annotations = new Array(this.turns.length).fill(null);
        // The judge is a separate engine instance at fixed strength,
        // independent of the playing difficulty.
        this.judge = new BackgammonAI('advanced');
        this.step = this.turns.length; // logical target; open on the final position
        this.visualStep = this.turns.length; // step the board currently shows
        this.animating = false;
        this.snapRequested = false;
        this.closed = false;
        this.holdTimer = null;
        this.repeatTimer = null;
        this.holdRepeating = false;
        this.rows = [];
        this.keyHandler = e => this.onKey(e);
    }

    open() {
        this.buildList();
        this.bindBar();
        document.addEventListener('keydown', this.keyHandler);
        this.showStep(this.step);
        this.runAnalysis(); // async: badges and summary fill in progressively
    }

    close() {
        this.closed = true; // abort any in-flight animation loop
        this.stopHold();
        this.holdRepeating = false;
        document.removeEventListener('keydown', this.keyHandler);
        this.clearMarks();
        el('review-list-body').innerHTML = '';
        el('review-progress').textContent = '';
        this.rows = [];
    }

    // Handler assignment (not addEventListener): the bar is static markup,
    // so re-opening the review replaces the handlers instead of stacking.
    bindBar() {
        el('review-first').onclick = () => this.showStep(0);
        el('review-prev').onclick = () => this.showStep(this.step - 1, true);
        el('review-last').onclick = () => this.showStep(this.turns.length);
        el('review-quit').onclick = () => this.game.exitReview();
        el('review-slider').oninput = e => this.showStep(Number(e.target.value));
        this.bindNextHold();
    }

    /**
     * Next button: a click advances one turn; press-and-hold auto-repeats
     * after a short delay so quick taps stay single steps. The click that
     * ends a hold is swallowed. Timers live on the instance so close()
     * can stop them; a fresh pointerdown re-arms the swallow flag.
     */
    bindNextHold() {
        const next = el('review-next');
        next.onclick = () => {
            if (this.holdRepeating) { // click ending a hold: swallow it
                this.holdRepeating = false;
                return;
            }
            this.showStep(this.step + 1, true);
        };
        next.onpointerdown = () => {
            this.holdRepeating = false;
            this.stopHold();
            this.holdTimer = setTimeout(() => {
                this.holdRepeating = true;
                this.repeatTimer = setInterval(
                    () => this.showStep(this.step + 1, true), HOLD_REPEAT_MS);
            }, HOLD_DELAY_MS);
        };
        next.onpointerup = () => this.stopHold();
        next.onpointercancel = () => this.stopHold();
        next.onpointerleave = () => this.stopHold();
    }

    stopHold() {
        clearTimeout(this.holdTimer);
        clearInterval(this.repeatTimer);
        this.holdTimer = this.repeatTimer = null;
    }

    buildList() {
        const body = el('review-list-body');
        body.innerHTML = '';
        this.rows = this.turns.map((t, i) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'review-row' + (t.ai ? ' ai' : '');
            // Notation is generated from numbers only: no user input here.
            row.innerHTML =
                `<span class="review-row-num">${i + 1}</span>` +
                `<span class="stats-dot ${playerColor(t.player)}"></span>` +
                `<span class="review-row-dice">${formatDice(t.roll)}</span>` +
                `<span class="review-row-moves">${t.moves.map(formatMove).join(' ')}</span>` +
                `<span class="review-row-pill"></span>`;
            row.addEventListener('click', () => this.showStep(i + 1));
            body.appendChild(row);
            return row;
        });
        el('review-slider').max = String(this.turns.length);
    }

    /**
     * Navigate to a step. Single steps in either direction (next/prev
     * buttons, ArrowRight/ArrowLeft) animate the turn like a real turn,
     * forward or in reverse; jumps render instantly. Requests made during
     * a flight are queued: further next clicks walk on turn by turn,
     * anything else snaps when it lands.
     */
    showStep(i, animate = false) {
        if (this.closed) return;
        const next = Math.max(0, Math.min(i, this.turns.length));
        if (this.animating) {
            if (animate && next === this.step + 1) {
                // Queue one more turn, but never more than one ahead of
                // the animation: excess hold-repeat ticks are dropped.
                if (this.step - this.visualStep < 2) this.step = next;
            } else {
                this.step = next;
                this.snapRequested = true;
            }
            return;
        }
        this.step = next;
        if (animate && Math.abs(next - this.visualStep) === 1 && !this.game.reducedMotion) {
            this.drain();
            return;
        }
        if (next !== this.visualStep) this.game.audio.play('tap');
        this.renderStep(next);
    }

    /**
     * Drain queued single steps one turn at a time, animating each in
     * the needed direction. A jump request (snapRequested) ends the walk
     * and the target is rendered instantly instead.
     */
    async drain() {
        this.animating = true;
        while (!this.closed && !this.snapRequested && this.visualStep !== this.step) {
            if (this.step > this.visualStep) await this.animateTurn(this.visualStep + 1);
            else await this.animateTurnBackward(this.visualStep);
        }
        this.animating = false;
        this.snapRequested = false;
        if (!this.closed) this.renderStep(this.step);
    }

    /**
     * Animate one turn from states[i-1] to states[i]: the dice land, then
     * each checker move flies with the live FLIP animation and its sound,
     * over intermediate states replayed from the recorded snapshots.
     */
    async animateTurn(i) {
        const turn = this.turns[i - 1];
        const views = this.game.diceViews;
        views.forEach(v => { v.style.visibility = ''; });
        if (turn.roll) {
            showDice(views, turn.roll.die1, turn.roll.die2, false);
            this.game.audio.play('clack');
        }
        let s = this.states[i - 1];
        for (const m of turn.moves) {
            const srcRect = captureSourceRect(m, turn.player);
            s = s.applyMove(m, turn.player);
            renderBoard(s, null);
            if (m.hits) this.game.audio.play('hit');
            else if (m.isBearOff) this.game.audio.play('bearoff');
            else this.game.audio.play('move');
            await playMoveAnimation(m, turn.player, srcRect);
            if (this.closed) return;
        }
        this.visualStep = i;
    }

    /**
     * Animate one turn in reverse, from states[i] back to states[i-1]:
     * each checker flies from its post-move location to its pre-move
     * one, in reverse move order; hits return from the bar and
     * bear-offs grow out of the off counter. Per-move intermediate
     * states are rebuilt from the turn's recorded moves (states only
     * keeps turn boundaries).
     */
    async animateTurnBackward(i) {
        const turn = this.turns[i - 1];
        const snaps = [this.states[i - 1]];
        let s = this.states[i - 1];
        for (const m of turn.moves) {
            s = s.applyMove(m, turn.player);
            snaps.push(s);
        }
        this.game.audio.play('tap');
        for (let k = turn.moves.length; k >= 1; k--) {
            const m = turn.moves[k - 1];
            const rects = capturePostMoveRects(m, turn.player);
            renderBoard(snaps[k - 1], null);
            await playMoveAnimationReverse(m, turn.player, rects);
            if (this.closed) return;
        }
        this.visualStep = i - 1;
    }

    /** Instant render of a step: board, info bar, dice, marks, message. */
    renderStep(i) {
        this.visualStep = i;
        this.clearMarks();
        const state = this.states[i];
        renderBoard(state, null);
        updateInfoBar(state, PLAYER_NAMES);

        const views = this.game.diceViews;
        if (i === 0) {
            views.forEach(v => { v.style.visibility = 'hidden'; });
        } else {
            const t = this.turns[i - 1];
            views.forEach(v => { v.style.visibility = ''; });
            if (t.roll) showDice(views, t.roll.die1, t.roll.die2, false);
            // States keep the pre-flip turn: show the player who played
            // the viewed turn in the indicator (class and aria-label).
            const indicator = el('turn-indicator');
            indicator.className =
                `turn-indicator ${playerColor(t.player)} active`;
            indicator.setAttribute('aria-label', `Tour des ${playerLower(t.player)}`);
            this.markTurn(t, this.annotations[i - 1]);
        }
        this.renderMessage();
        this.updateBar();
    }

    markTurn(turn, annotation) {
        // Best alternative first: played marks win where they overlap
        // (source order in review.css).
        if (annotation && CLASSIFICATIONS[annotation.classification].showBest) {
            for (const m of annotation.best.seq) this.markMove(m, 'review-best');
        }
        const severity = annotation ? annotation.classification : null;
        for (const m of turn.moves) this.markMove(m, 'review-played', severity);
    }

    markMove(m, kind, severity) {
        const marks = [];
        if (!m.isBar && m.from >= 0 && m.from < 24) marks.push([m.from, 'from']);
        if (!m.isBearOff && m.to >= 0 && m.to < 24) marks.push([m.to, 'to']);
        for (const [idx, role] of marks) {
            const point = el(`point-${idx}`);
            if (!point) continue;
            point.classList.add(`${kind}-${role}`);
            if (severity) point.classList.add(`sev-${severity}`);
        }
    }

    clearMarks() {
        for (let i = 0; i < 24; i++) {
            const point = el(`point-${i}`);
            if (!point) continue;
            point.classList.remove(
                'review-played-from', 'review-played-to',
                'review-best-from', 'review-best-to',
                'sev-best', 'sev-good', 'sev-inaccuracy', 'sev-mistake', 'sev-blunder'
            );
        }
    }

    renderMessage() {
        const msg = el('message');
        if (this.step === 0) {
            msg.textContent = 'Position initiale.';
            msg.className = 'info';
            return;
        }
        const t = this.turns[this.step - 1];
        const a = this.annotations[this.step - 1];
        const dice = t.roll
            ? (t.roll.isDouble ? `${t.roll.die1}×4 (double)` : `${t.roll.die1} + ${t.roll.die2}`)
            : '';
        let text = `Coup ${this.step} · ${PLAYER_NAMES[t.player]} · ${dice} : ` +
            t.moves.map(formatMove).join(', ');
        let cls = 'info';
        if (a) {
            const meta = CLASSIFICATIONS[a.classification];
            text += ` — ${meta.label}`;
            if (meta.showBest) {
                text += ` (meilleur : ${a.best.seq.map(formatMove).join(', ')})`;
            }
            cls = meta.messageClass;
        } else if (t.ai) {
            text += " — coup de l'IA";
        }
        msg.textContent = text;
        msg.className = cls;
    }

    updateBar() {
        const max = this.turns.length;
        el('review-slider').value = String(this.step);
        el('review-count').textContent = `${this.step} / ${max}`;
        el('review-first').disabled = this.step === 0;
        el('review-prev').disabled = this.step === 0;
        el('review-next').disabled = this.step === max;
        el('review-last').disabled = this.step === max;
        this.rows.forEach((row, i) => {
            const current = i === this.step - 1;
            row.classList.toggle('current', current);
            if (current) row.scrollIntoView({ block: 'nearest' });
        });
    }

    /**
     * Judge every turn with the fixed-strength engine, walking the
     * game in order — human and AI moves alike, so demo games are
     * analyzable too. Async: badges, the summary and the viewed turn
     * refresh as judgements land; the board stays navigable throughout.
     */
    async runAnalysis() {
        const progress = el('review-progress');
        const total = this.turns.filter(t => t.roll && t.moves.length).length;
        if (total === 0) {
            progress.textContent = 'Aucun coup à analyser.';
            return;
        }
        let analyzed = 0;
        try {
            await this.judge.init();
            for (let i = 0; i < this.turns.length; i++) {
                if (this.closed) return;
                const t = this.turns[i];
                if (!t.roll || !t.moves.length) continue;
                const result = await this.judge.judgeTurn(
                    t.stateBefore, t.player, t.roll.moves, t.moves);
                if (this.closed) return;
                this.annotations[i] = result ? {
                    classification: classifyLoss(result.loss),
                    best: { seq: result.best.seq },
                } : null;
                analyzed++;
                this.updateRowBadge(i);
                progress.textContent = `Analyse en cours… ${analyzed}/${total}`;
                if (analyzed % 2 === 0) {
                    await new Promise(r => setTimeout(r, 0)); // yield to the UI
                }
            }
            progress.textContent = this.summary().join('\n');
        } catch (err) {
            console.error('analysis failed', err);
            progress.textContent = 'Analyse interrompue.';
        }
        if (!this.closed) this.showStep(this.step);
    }

    updateRowBadge(i) {
        const a = this.annotations[i];
        const pill = this.rows[i].querySelector('.review-row-pill');
        pill.textContent = '';
        pill.className = 'review-row-pill';
        if (a && CLASSIFICATIONS[a.classification].showBest) {
            pill.textContent = CLASSIFICATIONS[a.classification].label;
            pill.classList.add(`pill-${a.classification}`);
        }
        // Refresh the viewed turn once its judgement lands (unless the
        // user is mid-animation, where showStep would queue a snap).
        if (i === this.step - 1 && !this.animating && !this.closed) {
            this.showStep(this.step);
        }
    }

    /**
     * One summary line per player. Only human-played turns count: in a
     * game vs the AI the opponent's moves would just be noise here (they
     * still get badges in the list). A demo has no human turns, so both
     * sides are shown, split per player.
     */
    summary() {
        const humans = [WHITE, BLACK].filter(p =>
            this.turns.some(t => t.player === p && !t.ai));
        const demo = humans.length === 0;
        return (demo ? [WHITE, BLACK] : humans).map(p => {
            const parts = [];
            for (const [name, meta] of Object.entries(CLASSIFICATIONS)) {
                if (!meta.showBest) continue;
                const n = this.annotations.filter((a, i) =>
                    a && a.classification === name &&
                    this.turns[i].player === p &&
                    (demo || !this.turns[i].ai)).length;
                if (n) parts.push(`${n} ${plural(n, meta.label.toLowerCase())}`);
            }
            return `${PLAYER_NAMES[p]} : ${parts.length ? parts.join(' · ') : 'aucun coup fautif'}`;
        });
    }

    onKey(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            this.game.exitReview();
            return;
        }
        if (e.target === el('review-slider')) return; // native slider handling
        switch (e.key) {
            case 'ArrowLeft':
                e.preventDefault();
                this.showStep(this.step - 1, true);
                break;
            case 'ArrowRight':
                e.preventDefault();
                this.showStep(this.step + 1, true);
                break;
            case 'Home':
                e.preventDefault();
                this.showStep(0);
                break;
            case 'End':
                e.preventDefault();
                this.showStep(this.turns.length);
                break;
        }
    }
}

// Export for Node.js tests (the GameReview class references DOM globals
// only inside its methods, so requiring this file in Node is safe).
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        buildStates, classifyLoss, formatMove, formatDice,
        LOSS_THRESHOLDS, CLASSIFICATIONS,
    };
}
