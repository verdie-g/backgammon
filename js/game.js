/**
 * Backgammon game controller: game flow, input handling, AI orchestration.
 * DOM rendering lives in ui.js; rules live in engine.js. UI text is French.
 *
 * Depends on globals from engine.js (WHITE, BLACK, Rules), dice.js (Dice),
 * ai.js (BackgammonAI), audio.js (AudioManager), stats.js (Stats) and ui.js
 * (el, buildBoard, buildDice, renderBoard, showDice, updateInfoBar,
 * highlightDestinations, captureSourceRect, playMoveAnimation, openModal,
 * closeModal, setDisclosure).
 */

const PLAYER_NAMES = ['Blancs', 'Noirs'];
const playerLower = p => PLAYER_NAMES[p].toLowerCase();
const plural = (n, word) => `${word}${n > 1 ? 's' : ''}`;

const ICON_PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 2.8 13 8l-8.5 5.2z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor"/></svg>';
const ICON_SOUND_ON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.8a6.5 6.5 0 0 1 0 8.4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
const ICON_SOUND_OFF = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor"/><path d="M11 6l4 4M15 6l-4 4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

class BackgammonGame {
    constructor() {
        this.engine = new BackgammonEngine();
        this.dice = new Dice();
        this.ai = new BackgammonAI('medium');
        this.audio = new AudioManager();
        this.stats = new Stats();

        this.selectedPoint = null;
        this.validMoves = [];
        this.currentRoll = null;
        this.remainingDice = [];
        this.moveHistory = [];
        this.isAITurn = false;
        this.twoPlayerMode = false;
        this.pendingDouble = null;
        this.autoPlay = false;
        this.animating = false;
        this.gameToken = 0;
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
            if (!this.twoPlayerMode) this.ai.setDifficulty(val);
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

    setMessage(text, type = 'info') {
        const msg = el('message');
        msg.textContent = text;
        msg.className = type;
    }

    // ----- Game flow -----

    newGame() {
        this.gameToken++; // invalidate in-flight animations from the previous game
        this.animating = false;
        this.engine.reset();
        this.clearTurnState();
        this.moveHistory = [];
        this.pendingDouble = null;

        closeModal('game-over-modal');
        el('btn-undo').disabled = true;

        this.setMessage('Nouvelle partie. Tour des blancs.', 'info');
        this.refresh();
        this.audio.play('open');

        if (this.autoPlay) this.scheduleAI(() => this.rollDice(), 500);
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
        this.remainingDice = [...this.currentRoll.moves];
        showDice(this.diceViews, this.currentRoll.die1, this.currentRoll.die2,
            !this.reducedMotion);
        this.updateControls();

        setTimeout(() => this.audio.play('clack'), 650);
        setTimeout(() => this.resolveRoll(), 800);
    }

    resolveRoll() {
        if (!this.currentRoll) return; // game was reset mid-animation

        const player = this.engine.turn;
        const roll = this.currentRoll;
        this.validMoves = this.engine.generateLegalMoves(player, this.remainingDice);

        if (this.validMoves.length === 0) {
            this.setMessage(
                `Les ${playerLower(player)} obtiennent ${roll.die1} + ${roll.die2} — aucun coup possible. Tour passé.`,
                'error'
            );
            this.audio.play('wrong');
            setTimeout(() => this.endTurn(), 1500);
            return;
        }

        const diceStr = roll.isDouble ? `${roll.die1}×4 (double !)` : `${roll.die1} + ${roll.die2}`;
        const suffix = this.isAIPlayer(player) ? '' : ' Sélectionnez un pion à déplacer.';
        this.setMessage(`Les ${playerLower(player)} obtiennent ${diceStr}.${suffix}`, 'highlight');

        if (this.isAIPlayer(player)) {
            this.isAITurn = true;
            this.scheduleAI(() => this.makeAIMove(), 800);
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
            remainingDice: [...this.remainingDice]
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
        this.validMoves = this.engine.generateLegalMoves(player, this.remainingDice);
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
                setTimeout(() => this.endTurn(), 500);
                return 'turnEnd';
            }
            el('btn-undo').disabled = false;
            return 'continue';
        };

        if (!srcRect) return finish();

        this.animating = true;
        await playMoveAnimation(move, player, srcRect);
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
            this.scheduleAI(() => this.rollDice(), 600);
        }
    }

    undoMove() {
        if (this.animating || this.moveHistory.length === 0) return;

        const last = this.moveHistory.pop();
        this.engine = last.state;
        this.remainingDice = last.remainingDice;
        this.selectedPoint = null;
        this.validMoves = this.engine.generateLegalMoves(this.engine.turn, this.remainingDice);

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

    scheduleAI(fn, delay) {
        setTimeout(fn, this.autoPlay ? Math.min(delay, 300) : delay);
    }

    toggleAutoPlay() {
        this.setAutoPlay(!this.autoPlay);
        if (this.autoPlay) {
            this.setMessage("Démo automatique activée. L'IA joue des deux côtés.", 'highlight');
            this.ai.setDifficulty('medium');
            if (!this.currentRoll && !this.engine.gameOver) {
                this.isAITurn = true;
                this.scheduleAI(() => this.rollDice(), 500);
            } else if (this.currentRoll && !this.isAITurn) {
                this.isAITurn = true;
                this.scheduleAI(() => this.makeAIMove(), 500);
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

    makeAIMove() {
        if (!this.currentRoll || this.engine.gameOver) return;

        const player = this.engine.turn;
        const sequence = this.ai.selectMove(this.engine, player, this.remainingDice);

        if (sequence.length === 0) {
            this.setMessage("L'IA n'a aucun coup possible.", 'info');
            setTimeout(() => this.endTurn(), 800);
            return;
        }
        this.executeAIMovesSequentially(sequence, 0);
    }

    async executeAIMovesSequentially(sequence, index) {
        const result = await this.executeMove(sequence[index]);
        if (result !== 'continue') return; // transition already scheduled by executeMove

        if (index + 1 < sequence.length) {
            this.scheduleAI(() => this.executeAIMovesSequentially(sequence, index + 1), 400);
        } else {
            // Sequence exhausted while the turn is still active: no legal
            // moves remain for the leftover dice, so wrap up the turn.
            setTimeout(() => this.endTurn(), 400);
        }
    }

    showHint() {
        if (!this.currentRoll || this.isAITurn) return;

        const player = this.engine.turn;
        const sequence = this.ai.selectMove(this.engine, player, this.remainingDice);
        if (sequence.length === 0) {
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
        openModal('game-over-modal');

        if (this.autoPlay) this.setAutoPlay(false);
        this.updateControls();
    }
}

// Initialize game when DOM is ready
let game;
document.addEventListener('DOMContentLoaded', () => {
    game = new BackgammonGame();
});
