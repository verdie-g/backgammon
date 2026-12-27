/**
 * Backgammon game controller: game flow, input handling, AI orchestration.
 * DOM rendering lives in ui.js; rules live in engine.js. UI text is French.
 *
 * Depends on globals from engine.js (WHITE, BLACK, Rules), dice.js (Dice),
 * ai.js (BackgammonAI — async, GNU Backgammon WASM via js/gnubg.js),
 * audio.js (AudioManager), stats.js (Stats),
 * review.js (GameReview) and ui.js (el, buildBoard, buildDice, renderBoard,
 * showDice, updateInfoBar, highlightDestinations, captureSourceRect,
 * playMoveAnimation, openModal, closeModal, setDisclosure, PLAYER_NAMES,
 * playerLower, plural).
 */

const ICON_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8 13 8l-8.5 5.2z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor"/></svg>';
const ICON_SOUND_ON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.8a6.5 6.5 0 0 1 0 8.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
const ICON_SOUND_OFF = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor"/><path d="M11 6l4 4M15 6l-4 4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

class BackgammonGame {
    constructor() {
        this.engine = new BackgammonEngine();
        this.dice = new Dice();
        this.ai = new BackgammonAI('medium');
        this.aiReady = this.ai.init().catch(err => {
            this.aiError = err;
            console.error('gnubg init failed', err);
        });
        this.audio = new AudioManager();
        this.stats = new Stats();

        this.selectedPoint = null;
        this.validMoves = [];
        this.currentRoll = null;
        this.remainingDice = [];
        this.moveHistory = [];
        this.turnSeq = 0; // identifies the dice roll each move belongs to (review)
        this.isAITurn = false;
        this.twoPlayerMode = false;
        this.pendingDouble = null;
        this.autoPlay = false;
        this.demoSpeed = 1; // demo pacing multiplier (menu: Démo ×1/×4/×16)
        this.animating = false;
        this.gameToken = 0;
        this.reviewMode = false;
        this.review = null;
        this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        buildBoard(i => this.onPointClick(i));
        this.diceViews = buildDice();
        this.bindEvents();
        this.updateSoundButton();
        this.refresh();
    }

    bindEvents() {
        // Simple click actions as a table, so the wiring stays scannable.
        const clickActions = {
            'btn-undo': () => this.undoMove(),
            'btn-hint': () => this.showHint(),
            'btn-double': () => this.offerDouble(),
            'btn-new': () => this.newGame(),
            'btn-auto': () => this.toggleAutoPlay(),
            'btn-sound': () => this.toggleSound(),
            'btn-play-again': () => this.newGame(),
            'btn-review': () => this.openReview(),
            'btn-accept-double': () => this.respondToDouble(true),
            'btn-decline-double': () => this.respondToDouble(false),
            // Destructive action: always ask for confirmation first.
            'btn-reset-stats': () => openModal('reset-stats-modal'),
            'btn-confirm-reset': () => {
                this.stats.reset();
                this.stats.render();
                closeModal('reset-stats-modal');
            },
            'btn-cancel-reset': () => closeModal('reset-stats-modal'),
        };
        for (const [id, action] of Object.entries(clickActions)) {
            el(id).addEventListener('click', action);
        }

        el('difficulty').addEventListener('change', e => {
            const val = e.target.value;
            this.twoPlayerMode = val === 'human';
            if (!this.twoPlayerMode) {
                this.ai.setDifficulty(val).catch(err => console.error('setDifficulty failed', err));
            }
        });
        el('demo-speed').addEventListener('input', e => {
            this.demoSpeed = Number(e.target.value);
            el('demo-speed-value').textContent = `×${this.demoSpeed}`;
        });

        // Clicking the dice rolls, when the game state allows it.
        const rollFromDice = () => {
            if (this.canRoll()) this.rollDice();
        };
        el('dice-area').addEventListener('click', rollFromDice);
        el('dice-area').addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                rollFromDice();
            }
        });

        // Collapsible menu for secondary actions. composedPath() is captured
        // at dispatch time: unlike e.target.closest(), it still finds the
        // button when a handler (e.g. setAutoPlay) replaced the button's
        // innerHTML mid-click, orphaning the original target node.
        el('btn-menu').addEventListener('click', () =>
            setDisclosure('menu-panel', 'btn-menu', el('menu-panel').hidden));
        el('menu-panel').addEventListener('click', e => {
            const btn = e.composedPath().find(n => n instanceof HTMLButtonElement);
            if (btn && btn.id !== 'btn-stats' && btn.id !== 'btn-reset-stats') {
                setDisclosure('menu-panel', 'btn-menu', false);
            }
        });
        el('btn-stats').addEventListener('click', () =>
            setDisclosure('stats-panel', 'btn-stats', el('stats-panel').hidden,
                () => this.stats.render()));
        el('reset-stats-modal').addEventListener('click', e => {
            if (e.target === el('reset-stats-modal')) closeModal('reset-stats-modal');
        });
    }

    // ----- Rendering -----

    refresh() {
        renderBoard(this.engine, this.selectedPoint);
        updateInfoBar(this.engine, PLAYER_NAMES);
        this.updateControls();
    }

    updateControls() {
        const turn = this.engine.turn;
        const isHumanTurn = !this.isAIPlayer(turn) && !this.engine.gameOver;
        el('btn-double').disabled =
            this.engine.cubeOwner === turn || this.engine.gameOver || !isHumanTurn;
        // The dice are the roll control: highlight them when a roll is possible.
        const rollable = this.canRoll();
        el('dice-area').classList.toggle('rollable', rollable);
        el('dice-area').setAttribute('aria-disabled', String(!rollable));
    }

    canRoll() {
        return !this.currentRoll && !this.engine.gameOver && !this.animating &&
            !this.isAIPlayer(this.engine.turn);
    }

    /**
     * Legal moves that keep the turn on a maximum-dice path (standard rule:
     * play as many dice as possible). A move that would strand dice when a
     * longer sequence was achievable is not offered. Besides being rules-
     * correct, this keeps every recorded turn judgeable: gnubg's hint
     * only lists max-dice moves, so a sub-max turn would match no
     * candidate in the post-game review (js/review.js).
     */
    maxPreservingMoves(player) {
        const moves = this.engine.generateLegalMoves(player, this.remainingDice);
        if (moves.length <= 1) return moves;
        const currentMax = Rules.maxSequenceLength(this.engine, player, this.remainingDice);
        return moves.filter(m => {
            const next = this.engine.applyMove(m, player);
            const remaining = [...this.remainingDice];
            remaining.splice(remaining.indexOf(m.die), 1);
            return Rules.maxSequenceLength(next, player, remaining) === currentMax - 1;
        });
    }

    setMessage(text, type = 'info') {
        const msg = el('message');
        msg.textContent = text;
        msg.className = type;
    }

    // ----- Game flow -----

    newGame() {
        if (this.reviewMode) return; // exit the review first
        this.gameToken++; // invalidate in-flight animations from the previous game
        this.animating = false;
        this.engine.reset();
        this.clearTurnState();
        this.moveHistory = [];
        this.turnSeq = 0;
        this.pendingDouble = null;

        closeModal('game-over-modal');
        el('btn-undo').disabled = true;

        this.setMessage('Nouvelle partie. Tour des blancs.', 'info');
        this.refresh();
        this.audio.play('open');

        if (this.autoPlay) this.later(() => this.rollDice(), 500);
    }

    clearTurnState() {
        this.currentRoll = null;
        this.remainingDice = [];
        this.selectedPoint = null;
        this.validMoves = [];
        this.isAITurn = false;
    }

    rollDice() {
        if (this.currentRoll || this.engine.gameOver || this.animating) return;

        this.audio.play('shake');
        // Roll immediately so the dice lock at once; the images tumble
        // toward the result while the turn resolves after them.
        this.currentRoll = this.dice.roll();
        this.turnSeq++; // one id per dice roll; groups a turn's moves in the review
        this.remainingDice = [...this.currentRoll.moves];
        // Dice tumble only at normal demo speed: faster demos resolve
        // before the spin would finish.
        showDice(this.diceViews, this.currentRoll.die1, this.currentRoll.die2,
            !this.reducedMotion && !(this.autoPlay && this.demoSpeed > 1));
        this.updateControls();

        this.later(() => this.audio.play('clack'), 650);
        this.later(() => this.resolveRoll(), 800);
    }

    resolveRoll() {
        if (!this.currentRoll) return; // game was reset mid-animation

        const player = this.engine.turn;
        const roll = this.currentRoll;
        this.validMoves = this.maxPreservingMoves(player);

        if (this.validMoves.length === 0) {
            this.setMessage(
                `Les ${playerLower(player)} obtiennent ${roll.die1} + ${roll.die2} — aucun coup possible. Tour passé.`,
                'error'
            );
            this.audio.play('wrong');
            this.later(() => this.endTurn(), 1500);
            return;
        }

        const diceStr = roll.isDouble ? `${roll.die1}×4 (double !)` : `${roll.die1} + ${roll.die2}`;
        const suffix = this.isAIPlayer(player) ? '' : ' Sélectionnez un pion à déplacer.';
        this.setMessage(`Les ${playerLower(player)} obtiennent ${diceStr}.${suffix}`, 'highlight');

        if (this.isAIPlayer(player)) {
            this.isAITurn = true;
            this.later(() => this.makeAIMove(), 800);
        }
    }

    onPointClick(index) {
        if (this.isAITurn || this.engine.gameOver || !this.currentRoll || this.animating) return;
        const player = this.engine.turn;
        if (this.isAIPlayer(player)) return;

        // Clicking a destination for the selected checker
        if (this.selectedPoint !== null) {
            const move = this.validMoves.find(m =>
                m.from === this.selectedPoint && m.to === index
            );
            if (move) {
                this.executeMove(move);
                return;
            }
            const bearOffMove = this.validMoves.find(m =>
                m.from === this.selectedPoint && m.isBearOff
            );
            if (bearOffMove && Rules.inHomeBoard(player, index)) {
                this.executeMove(bearOffMove);
                return;
            }
        }

        // Clicking a destination for a checker entering from the bar
        if (this.engine.bar[player] > 0) {
            const barMove = this.validMoves.find(m => m.isBar && m.to === index);
            if (barMove) {
                this.executeMove(barMove);
                return;
            }
        }

        // Selecting a checker
        if (this.engine.getCheckers(index, player) > 0) {
            if (this.validMoves.some(m => m.from === index)) {
                this.selectedPoint = index;
                this.audio.play('tap');
                renderBoard(this.engine, this.selectedPoint);
                highlightDestinations(index, this.validMoves);
            } else {
                this.audio.play('wrong');
                this.setMessage('Aucun coup possible pour ce pion avec ces dés.', 'error');
            }
        } else {
            this.selectedPoint = null;
            renderBoard(this.engine, null);
        }
    }

    /**
     * Apply a move and drive the turn forward.
     * Returns a promise of 'continue' | 'turnEnd' | 'gameOver' | 'aborted'
     * so callers (notably the AI sequencer) never schedule a second,
     * conflicting endTurn. The checker flight animation runs before the
     * turn transition is scheduled.
     */
    async executeMove(move) {
        const player = this.engine.turn;
        const token = this.gameToken;

        this.moveHistory.push({
            state: this.engine.clone(),
            remainingDice: [...this.remainingDice],
            // Review data (consumed by js/review.js at game over): turn
            // groups the moves of one dice roll, roll is the immutable
            // roll record, ai flags moves not played by a human.
            turn: this.turnSeq,
            player,
            roll: this.currentRoll,
            ai: this.isAIPlayer(player),
            move,
        });

        const srcRect = this.reducedMotion ? null : captureSourceRect(move, player);

        this.engine = this.engine.applyMove(move, player);

        const dieIdx = this.remainingDice.indexOf(move.die);
        if (dieIdx > -1) this.remainingDice.splice(dieIdx, 1);

        if (move.hits) {
            this.audio.play('hit');
            this.setMessage('Touché ! Un pion adverse est envoyé sur la barre.', 'highlight');
        } else if (move.isBearOff) {
            this.audio.play('bearoff');
        } else {
            this.audio.play('move');
            if (move.isBar) this.setMessage('Entrée depuis la barre.', 'info');
        }

        this.selectedPoint = null;
        this.validMoves = this.maxPreservingMoves(player);
        this.refresh();

        const finish = () => {
            this.animating = false;
            if (token !== this.gameToken) return 'aborted';
            if (this.engine.checkGameOver()) {
                this.handleGameOver();
                return 'gameOver';
            }
            if (this.remainingDice.length === 0 || this.validMoves.length === 0) {
                if (this.remainingDice.length > 0) {
                    this.setMessage('Plus aucun coup possible. Fin du tour.', 'info');
                }
                this.later(() => this.endTurn(), 500);
                return 'turnEnd';
            }
            el('btn-undo').disabled = false;
            return 'continue';
        };

        if (!srcRect) return finish();

        this.animating = true;
        await playMoveAnimation(move, player, srcRect,
            this.autoPlay ? this.demoSpeed : 1);
        return finish();
    }

    endTurn() {
        this.engine.turn = 1 - this.engine.turn;
        this.clearTurnState();

        el('btn-undo').disabled = true;
        this.refresh();

        const nextPlayer = this.engine.turn;
        this.setMessage(`Tour des ${playerLower(nextPlayer)}.`, 'info');
        this.audio.play('turn');

        if (this.isAIPlayer(nextPlayer)) {
            this.isAITurn = true;
            this.later(() => this.rollDice(), 600);
        }
    }

    undoMove() {
        if (this.animating || this.moveHistory.length === 0) return;

        const last = this.moveHistory.pop();
        this.engine = last.state;
        this.remainingDice = last.remainingDice;
        this.selectedPoint = null;
        this.validMoves = this.maxPreservingMoves(this.engine.turn);

        this.audio.play('undo');
        this.refresh();

        if (this.moveHistory.length === 0) el('btn-undo').disabled = true;
    }

    // ----- AI -----

    isAIPlayer(player) {
        if (this.autoPlay) return true;
        if (this.twoPlayerMode) return false;
        return player === BLACK;
    }

    /**
     * Flow timing helper. Outside demo mode the delay is used as-is; in
     * demo mode it is capped at 300 ms and divided by the demo speed, so
     * ×4/×16 fast-forward a game while human games keep their pacing.
     */
    later(fn, ms) {
        setTimeout(fn, this.autoPlay ? Math.max(10, Math.min(ms, 300) / this.demoSpeed) : ms);
    }

    toggleAutoPlay() {
        this.setAutoPlay(!this.autoPlay);
        if (this.autoPlay) {
            this.setMessage("Démo automatique activée. L'IA joue des deux côtés.", 'highlight');
            this.ai.setDifficulty('medium');
            if (!this.currentRoll && !this.engine.gameOver) {
                this.isAITurn = true;
                this.later(() => this.rollDice(), 500);
            } else if (this.currentRoll && !this.isAITurn) {
                this.isAITurn = true;
                this.later(() => this.makeAIMove(), 500);
            }
        } else {
            this.setMessage('Démo automatique désactivée.', 'info');
            this.isAITurn = false;
        }
        this.updateControls();
    }

    setAutoPlay(enabled) {
        this.autoPlay = enabled;
        const btn = el('btn-auto');
        btn.innerHTML = enabled
            ? `${ICON_STOP}<span>Arrêter</span>`
            : `${ICON_PLAY}<span>Démo auto</span>`;
        btn.classList.toggle('btn-danger', enabled);
        btn.classList.toggle('btn-secondary', !enabled);
        // The speed slider only makes sense while a demo runs.
        el('demo-speed-row').hidden = !enabled;
    }

    toggleSound() {
        this.audio.setEnabled(!this.audio.enabled);
        this.updateSoundButton();
    }

    updateSoundButton() {
        const btn = el('btn-sound');
        const on = this.audio.enabled;
        btn.innerHTML = on
            ? `${ICON_SOUND_ON}<span>Son activé</span>`
            : `${ICON_SOUND_OFF}<span>Son coupé</span>`;
        btn.setAttribute('aria-pressed', String(on));
    }

    async makeAIMove() {
        if (!this.currentRoll || this.engine.gameOver) return;

        const token = this.gameToken;
        const player = this.engine.turn;
        this.setMessage("L'IA réfléchit…", 'info');
        let sequence;
        try {
            await this.aiReady;
            if (this.aiError) throw this.aiError;
            sequence = await this.ai.selectMove(
                this.engine, player, this.remainingDice);
        } catch (err) {
            if (token !== this.gameToken) return;
            console.error('AI move failed', err);
            this.setMessage("Le moteur d'IA est indisponible.", 'error');
            this.later(() => this.endTurn(), 800);
            return;
        }
        if (token !== this.gameToken || !this.currentRoll || this.engine.gameOver) return;

        if (!sequence || sequence.length === 0) {
            this.setMessage("L'IA n'a aucun coup possible.", 'info');
            this.later(() => this.endTurn(), 800);
            return;
        }
        this.executeAIMovesSequentially(sequence, 0);
    }

    async executeAIMovesSequentially(sequence, index) {
        const result = await this.executeMove(sequence[index]);
        if (result !== 'continue') return; // transition already scheduled by executeMove

        if (index + 1 < sequence.length) {
            this.later(() => this.executeAIMovesSequentially(sequence, index + 1), 400);
        } else {
            // Sequence exhausted while the turn is still active: no legal
            // moves remain for the leftover dice, so wrap up the turn.
            this.later(() => this.endTurn(), 400);
        }
    }

    async showHint() {
        if (!this.currentRoll || this.isAITurn) return;

        const token = this.gameToken;
        const player = this.engine.turn;
        // Mid-turn, gnubg only hints complete turns: pass the turn-start
        // position and the moves already played so the AI can rank our
        // legal completions by the full turn they complete (js/ai.js).
        const played = this.moveHistory.filter(e => e.turn === this.turnSeq);
        const turn = played.length ? {
            stateBefore: played[0].state,
            roll: this.currentRoll,
            moves: played.map(e => e.move),
        } : null;
        let sequence;
        try {
            await this.aiReady;
            if (this.aiError) throw this.aiError;
            sequence = await this.ai.selectMove(
                this.engine, player, this.remainingDice, turn);
        } catch (err) {
            console.error('hint failed', err);
            this.setMessage('Indice indisponible.', 'error');
            return;
        }
        if (token !== this.gameToken || !this.currentRoll || this.isAITurn) return;
        if (!sequence || sequence.length === 0) {
            this.setMessage('Aucun coup possible.', 'error');
            return;
        }

        this.audio.play('hint');

        const firstMove = sequence[0];
        if (firstMove.from >= 0) {
            const checker = el(`stack-${firstMove.from}`)?.querySelector('.checker');
            if (checker) {
                checker.classList.add('hint');
                setTimeout(() => checker.classList.remove('hint'), 2000);
            }
        }
        this.setMessage(`Indice : ${this.describeMove(firstMove)}`, 'highlight');
    }

    describeMove(move) {
        if (move.isBar) return `entrer de la barre en case ${move.to + 1}`;
        if (move.isBearOff) return `sortir de la case ${move.from + 1}`;
        return `de la case ${move.from + 1} vers la case ${move.to + 1}${move.hits ? ' (touché !)' : ''}`;
    }

    // ----- Doubling cube -----

    offerDouble() {
        if (this.animating) return;
        if (this.engine.cubeOwner === this.engine.turn) {
            this.setMessage('Vous possédez déjà le cube.', 'error');
            return;
        }

        this.audio.play('double');
        const newValue = this.engine.doublingCube * 2;
        const player = this.engine.turn;
        const opponent = 1 - player;

        if (this.isAIPlayer(opponent)) {
            if (this.ai.shouldAcceptDouble(this.engine, opponent, newValue)) {
                this.engine.doublingCube = newValue;
                this.engine.cubeOwner = opponent;
                this.setMessage(`L'IA accepte le doublement. Le cube passe à ${newValue}.`, 'highlight');
                this.audio.play('settle');
            } else {
                this.setMessage(
                    `L'IA refuse le doublement. Les ${playerLower(player)} gagnent ${this.engine.doublingCube} ${plural(this.engine.doublingCube, 'point')} !`,
                    'highlight'
                );
                this.engine.gameOver = true;
                this.engine.winner = player;
                this.handleGameOver();
                return;
            }
        } else {
            this.pendingDouble = { offeredBy: player, newValue };
            el('double-value').textContent = newValue;
            openModal('double-modal');
            return;
        }

        el('btn-double').disabled = true;
        this.refresh();
    }

    respondToDouble(accept) {
        closeModal('double-modal');
        if (!this.pendingDouble) return;

        const { offeredBy, newValue } = this.pendingDouble;
        this.pendingDouble = null;

        if (accept) {
            this.engine.doublingCube = newValue;
            this.engine.cubeOwner = this.engine.turn;
            this.setMessage(`Doublement accepté. Le cube passe à ${newValue}.`, 'highlight');
            this.audio.play('settle');
        } else {
            this.setMessage(
                `Doublement refusé. Les ${playerLower(offeredBy)} gagnent ${this.engine.doublingCube} ${plural(this.engine.doublingCube, 'point')} !`,
                'highlight'
            );
            this.engine.gameOver = true;
            this.engine.winner = offeredBy;
            this.handleGameOver();
            return;
        }

        el('btn-double').disabled = true;
        this.refresh();
    }

    // ----- Game over -----

    handleGameOver() {
        const winner = this.engine.winner;
        const winType = this.engine.winType || 'single';
        const wasDemo = this.autoPlay; // demo games don't count in stats

        if (!wasDemo) this.stats.record(winner, winType);

        let points = this.engine.doublingCube;
        if (winType === 'gammon') points *= 2;
        if (winType === 'backgammon') points *= 3;

        let title;
        if (winner === WHITE) {
            title = this.isAIPlayer(BLACK) ? 'Victoire !' : 'Victoire des blancs !';
            this.audio.play('win');
        } else {
            title = this.isAIPlayer(BLACK) ? "L'IA gagne" : 'Victoire des noirs !';
            this.audio.play('end');
        }

        let text;
        if (winType === 'gammon') {
            text = `Gammon ! Les ${playerLower(winner)} gagnent ${points} points.`;
            this.audio.play('gammon');
        } else if (winType === 'backgammon') {
            text = `Backgammon ! Les ${playerLower(winner)} gagnent ${points} points !`;
            this.audio.play('gammon');
        } else {
            text = `Les ${playerLower(winner)} gagnent ${points} ${plural(points, 'point')}.`;
        }

        el('game-over-title').textContent = title;
        el('game-over-text').textContent = text;
        // The review needs at least one recorded move; demo games are
        // analyzable too (every turn is judged, AI moves included).
        el('btn-review').disabled = this.moveHistory.length === 0;
        openModal('game-over-modal');

        if (this.autoPlay) this.setAutoPlay(false);
        this.updateControls();
    }

    // ----- Post-game review -----

    openReview() {
        if (this.reviewMode || !this.engine.gameOver || this.moveHistory.length === 0) return;
        this.reviewMode = true;
        document.body.classList.add('review-mode');
        closeModal('game-over-modal');
        this.audio.play('open');
        this.review = new GameReview(this);
        this.review.open();
    }

    exitReview() {
        if (!this.reviewMode) return;
        this.reviewMode = false;
        document.body.classList.remove('review-mode');
        if (this.review) {
            this.review.close();
            this.review = null;
        }
        this.diceViews.forEach(v => { v.style.visibility = ''; });
        if (this.currentRoll) {
            showDice(this.diceViews, this.currentRoll.die1, this.currentRoll.die2, false);
        }
        this.refresh();
        this.setMessage('Partie terminée.', 'info');
        openModal('game-over-modal');
    }
}

// Initialize game when DOM is ready
let game;
document.addEventListener('DOMContentLoaded', () => {
    game = new BackgammonGame();
});
