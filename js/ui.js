/**
 * DOM rendering for the backgammon board, including the dice images.
 * No game logic here: functions take state and produce DOM updates.
 * UI text is French. Shared presentation helpers (PLAYER_NAMES,
 * playerLower, playerColor, plural) live here, used by game.js and
 * review.js; barStack/offCounter name the per-player board elements.
 *
 * Depends on WHITE / BLACK from engine.js (loaded first).
 */

const el = id => document.getElementById(id);
const barStack = p => el(p === WHITE ? 'bar-white-checkers' : 'bar-black-checkers');
const offCounter = p => el(p === WHITE ? 'off-white' : 'off-black');

const PLAYER_NAMES = ['Blancs', 'Noirs'];
const playerLower = p => PLAYER_NAMES[p].toLowerCase();
const playerColor = p => (p === WHITE ? 'white' : 'black');
const plural = (n, word) => `${word}${n > 1 ? 's' : ''}`;

/** Open/close a modal overlay (the .active class drives visibility). */
function openModal(id) { el(id).classList.add('active'); }
function closeModal(id) { el(id).classList.remove('active'); }

/**
 * Set a collapsible panel's visibility and its button's aria-expanded state.
 * onOpen runs when the panel becomes visible.
 */
function setDisclosure(panelId, buttonId, open, onOpen) {
    el(panelId).hidden = !open;
    el(buttonId).setAttribute('aria-expanded', String(open));
    if (open && onOpen) onOpen();
}

// Pre-rendered dice images (one PNG per face value under assets/art),
// baked once from the CSS 3D cube: every engine then shows identical
// pixels.
const DIE_IMAGES = {
    1: 'assets/art/dice-1.png',
    2: 'assets/art/dice-2.png',
    3: 'assets/art/dice-3.png',
    4: 'assets/art/dice-4.png',
    5: 'assets/art/dice-5.png',
    6: 'assets/art/dice-6.png',
};
const DIE_SPIN_TICKS = 8;
const DIE_SPIN_MS = 80;

const MAX_VISIBLE_CHECKERS = 5;

// ----- Board -----

function buildBoard(onPointClick) {
    const boardEl = el('board');
    boardEl.innerHTML = '';
    // Top row: indices 12-23 (cases 13-24); bottom row: indices 11-0 (cases 12-1)
    for (let i = 12; i < 24; i++) boardEl.appendChild(createPoint(i, 'top', onPointClick));
    for (let i = 11; i >= 0; i--) boardEl.appendChild(createPoint(i, 'bottom', onPointClick));
}

function createPoint(index, position, onPointClick) {
    const point = document.createElement('div');
    point.className = `point ${position}${index % 2 === 0 ? ' alt' : ''}`;
    point.dataset.index = index;
    point.id = `point-${index}`;
    point.setAttribute('role', 'button');
    point.setAttribute('tabindex', '0');
    point.setAttribute('aria-label', `Case ${index + 1}`);

    const triangle = document.createElement('div');
    triangle.className = 'point-triangle';
    const number = document.createElement('div');
    number.className = 'point-number';
    number.textContent = index + 1;
    const stack = document.createElement('div');
    stack.className = 'checkers-stack';
    stack.id = `stack-${index}`;
    point.append(triangle, number, stack);

    point.addEventListener('click', () => onPointClick(index));
    point.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPointClick(index);
        }
    });
    return point;
}

function renderBoard(engine, selectedPoint) {
    for (let i = 0; i < 24; i++) {
        const stack = el(`stack-${i}`);
        if (!stack) continue;
        stack.innerHTML = '';

        const val = engine.points[i];
        const count = Math.abs(val);
        const isWhite = val > 0;

        const pointEl = el(`point-${i}`);
        if (pointEl) {
            pointEl.style.background = '';
            pointEl.setAttribute('aria-label', pointLabel(i, count, isWhite, selectedPoint === i));
        }

        const visible = Math.min(count, MAX_VISIBLE_CHECKERS);
        for (let c = 0; c < visible; c++) {
            const checker = document.createElement('div');
            checker.className = `checker ${isWhite ? 'white' : 'black'}`;
            if (selectedPoint === i && c === visible - 1) checker.classList.add('selected');
            stack.appendChild(checker);
        }
        if (count > MAX_VISIBLE_CHECKERS) {
            const badge = document.createElement('div');
            badge.className = 'checker-count';
            badge.textContent = count;
            stack.appendChild(badge);
        }
    }
    renderBar(engine);
}

function pointLabel(index, count, isWhite, selected) {
    let label = `Case ${index + 1}`;
    if (count > 0) {
        const color = isWhite ? 'blanc' : 'noir';
        label += `, ${count} pion${count > 1 ? 's' : ''} ${color}${count > 1 ? 's' : ''}`;
    } else {
        label += ', vide';
    }
    return selected ? `${label}, sélectionnée` : label;
}

function renderBar(engine) {
    renderBarSide(el('bar-white-checkers'), engine.bar[WHITE], 'white');
    renderBarSide(el('bar-black-checkers'), engine.bar[BLACK], 'black');
}

function renderBarSide(container, count, color) {
    container.innerHTML = '';
    for (let i = 0; i < count; i++) {
        const c = document.createElement('div');
        c.className = `checker ${color}`;
        container.appendChild(c);
    }
}

function highlightDestinations(fromIdx, validMoves) {
    for (const m of validMoves) {
        if (m.from !== fromIdx || m.to < 0 || m.to >= 24) continue;
        const pointEl = el(`point-${m.to}`);
        if (pointEl) pointEl.style.background = 'rgba(212, 167, 76, 0.15)';
    }
}

// ----- Move animations (FLIP) -----

function lastChecker(container) {
    if (!container) return null;
    const checkers = container.querySelectorAll('.checker');
    return checkers.length ? checkers[checkers.length - 1] : null;
}

/**
 * Capture the screen rect of the checker being moved, BEFORE the board
 * re-renders. Returns null when the source cannot be located.
 */
function captureSourceRect(move, player) {
    let source = null;
    if (move.isBar) {
        source = lastChecker(barStack(player));
    } else {
        source = lastChecker(el(`stack-${move.from}`));
    }
    if (source) return source.getBoundingClientRect();
    const pointEl = move.isBar ? null : el(`point-${move.from}`);
    return pointEl ? pointEl.getBoundingClientRect() : null;
}

/**
 * Fly a ghost checker from one rect to another using the Web Animations API.
 * Returns a promise resolved when the ghost is removed.
 */
function flyGhost(fromRect, toRect, color, options = {}) {
    const ghost = document.createElement('div');
    ghost.className = `checker ${color}`;
    ghost.style.cssText =
        `position:fixed;left:${fromRect.left}px;top:${fromRect.top}px;` +
        `width:${fromRect.width}px;height:${fromRect.height}px;` +
        `margin:0;z-index:50;pointer-events:none;`;
    document.body.appendChild(ghost);

    const dx = toRect.left - fromRect.left;
    const dy = toRect.top - fromRect.top;
    const duration = options.duration || 260;
    const delay = options.delay || 0;

    const keyframes = options.fade ? [
        { transform: 'translate(0, 0) scale(1)', opacity: 1, offset: 0 },
        { transform: `translate(${dx * 0.75}px, ${dy * 0.75}px) scale(1)`, opacity: 1, offset: 0.75 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.3)`, opacity: 0, offset: 1 }
    ] : [
        { transform: 'translate(0, 0)', width: `${fromRect.width}px`, height: `${fromRect.height}px` },
        { transform: `translate(${dx}px, ${dy}px)`, width: `${toRect.width}px`, height: `${toRect.height}px` }
    ];

    const animation = ghost.animate(keyframes, {
        duration, delay, easing: 'ease-in-out', fill: 'forwards'
    });
    return animation.finished
        .then(() => ghost.remove())
        .catch(() => ghost.remove());
}

/**
 * Fly the gathered ghosts and resolve once the real checkers they
 * replaced are visible again.
 */
function settleFlights(flights, reveals) {
    if (flights.length === 0) {
        reveals.forEach(r => { r.style.visibility = ''; });
        return Promise.resolve();
    }
    return Promise.all(flights).then(() => {
        reveals.forEach(r => { r.style.visibility = ''; });
    });
}

/**
 * Animate a move AFTER the board has re-rendered (FLIP): the destination
 * checker is hidden, a ghost flies from the old source position to the new
 * destination position, then the real checker is revealed. Hits additionally
 * fly the opponent's checker from the destination point to the bar.
 * `speed` divides all flight durations/delays (demo fast-forward); the
 * review keeps the default. Returns a promise resolved when all flights
 * complete.
 */
function playMoveAnimation(move, player, srcRect, speed = 1) {
    if (!srcRect) return Promise.resolve();

    const color = playerColor(player);
    const oppColor = playerColor(1 - player);
    const reveals = [];
    const flights = [];
    let destRect = null;

    if (move.isBearOff) {
        const counter = offCounter(player);
        if (counter) {
            destRect = counter.getBoundingClientRect();
            flights.push(flyGhost(srcRect, destRect, color, { fade: true, duration: 320 / speed }));
        }
    } else {
        const destChecker = lastChecker(el(`stack-${move.to}`));
        if (destChecker) {
            destRect = destChecker.getBoundingClientRect();
            destChecker.style.visibility = 'hidden';
            reveals.push(destChecker);
            flights.push(flyGhost(srcRect, destRect, color, { duration: 260 / speed }));
        }
    }

    if (move.hits && destRect) {
        const barChecker = lastChecker(barStack(1 - player));
        if (barChecker) {
            const barRect = barChecker.getBoundingClientRect();
            barChecker.style.visibility = 'hidden';
            reveals.push(barChecker);
            flights.push(flyGhost(destRect, barRect, oppColor,
                { delay: 180 / speed, duration: 240 / speed }));
        }
    }

    return settleFlights(flights, reveals);
}

/**
 * Review rewind, mirroring captureSourceRect: where a move's checkers
 * sit on the POST-move board, captured before the pre-move state is
 * rendered. src is the moved checker (top of the destination stack, or
 * the off counter for a bear-off); hitBar is the bar rect of a hit
 * opponent checker that must fly back to the point.
 */
function capturePostMoveRects(move, player) {
    const rectOf = node => (node ? node.getBoundingClientRect() : null);
    let src = null;
    if (move.isBearOff) {
        src = rectOf(offCounter(player));
    } else {
        src = rectOf(lastChecker(el(`stack-${move.to}`))) || rectOf(el(`point-${move.to}`));
    }
    let hitBar = null;
    if (move.hits) {
        hitBar = rectOf(lastChecker(barStack(1 - player)));
    }
    return { src, hitBar };
}

/**
 * Reverse of playMoveAnimation for review rewind: call after rendering
 * the pre-move state, with rects from capturePostMoveRects. The moved
 * checker flies back to its source (the bar for a bar move, the source
 * point otherwise, growing out of the off counter for a bear-off); a
 * hit opponent checker flies from the bar back to the point.
 */
function playMoveAnimationReverse(move, player, rects, speed = 1) {
    if (!rects || !rects.src) return Promise.resolve();

    const color = playerColor(player);
    const oppColor = playerColor(1 - player);
    const reveals = [];
    const flights = [];
    let destRect = null;

    if (move.isBar) {
        // Forward: bar -> point. Reverse: point -> bar.
        const barChecker = lastChecker(barStack(player));
        if (barChecker) {
            destRect = barChecker.getBoundingClientRect();
            barChecker.style.visibility = 'hidden';
            reveals.push(barChecker);
            flights.push(flyGhost(rects.src, destRect, color, { duration: 260 / speed }));
        }
    } else {
        const destChecker = lastChecker(el(`stack-${move.from}`));
        if (destChecker) {
            destRect = destChecker.getBoundingClientRect();
            destChecker.style.visibility = 'hidden';
            reveals.push(destChecker);
            flights.push(flyGhost(rects.src, destRect, color, { duration: 260 / speed }));
        }
    }

    if (move.hits && rects.hitBar && destRect) {
        // Forward: opponent flew point -> bar. Reverse: bar -> point.
        const backChecker = lastChecker(el(`stack-${move.to}`));
        if (backChecker) {
            const backRect = backChecker.getBoundingClientRect();
            backChecker.style.visibility = 'hidden';
            reveals.push(backChecker);
            flights.push(flyGhost(rects.hitBar, backRect, oppColor,
                { delay: 180 / speed, duration: 240 / speed }));
        }
    }

    return settleFlights(flights, reveals);
}

function updateInfoBar(engine, playerNames) {
    const turn = engine.turn;
    const indicator = el('turn-indicator');
    indicator.className =
        `turn-indicator ${playerColor(turn)} active`;
    indicator.setAttribute('aria-label', `Tour des ${playerNames[turn].toLowerCase()}`);
    el('pips-white').textContent = engine.getPipCount(WHITE);
    el('pips-black').textContent = engine.getPipCount(BLACK);
    el('off-white').textContent = engine.off[WHITE];
    el('off-black').textContent = engine.off[BLACK];
    el('bar-white').textContent = engine.bar[WHITE];
    el('bar-black').textContent = engine.bar[BLACK];
    el('cube-value').textContent = engine.doublingCube;
}

// ----- Dice -----

/**
 * Build the two dice images inside their slots and return the img elements.
 */
function buildDice() {
    return ['die1', 'die2'].map(id => {
        const slot = el(id);
        slot.classList.add('dice-slot');
        const img = document.createElement('img');
        img.className = 'dice-img';
        img.src = DIE_IMAGES[1];
        img.alt = '';
        img.draggable = false;
        slot.appendChild(img);
        return img;
    });
}

/**
 * Show a roll result. With animate, cycle through the faces while the CSS
 * tumble runs, then settle on the result; without, set it directly
 * (reduced motion). The cycle is deterministic: game randomness stays in
 * dice.js only.
 */
function showDice(views, d1, d2, animate) {
    views.forEach((img, i) => {
        const value = i === 0 ? d1 : d2;
        if (!animate) {
            img.src = DIE_IMAGES[value];
            return;
        }
        img.classList.add('rolling');
        let tick = 0;
        const spin = setInterval(() => {
            img.src = DIE_IMAGES[(tick % 6) + 1];
            if (++tick >= DIE_SPIN_TICKS) {
                clearInterval(spin);
                img.src = DIE_IMAGES[value];
                img.classList.remove('rolling');
            }
        }, DIE_SPIN_MS);
    });
}
