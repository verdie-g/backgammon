/**
 * Persistent match statistics, stored in localStorage so they survive
 * reloads and work fully offline (no server needed).
 * Owns its panel rendering; game.js only calls record().
 * UI text is French.
 *
 * Depends on WHITE / BLACK from engine.js and el() from ui.js (loaded first).
 */

const STATS_KEY = 'backgammon-stats-v1';

const emptyStats = () => ({
    games: 0,
    white: { wins: 0, gammon: 0, backgammon: 0 },
    black: { wins: 0, gammon: 0, backgammon: 0 },
});

class Stats {
    constructor() {
        this.data = this.load();
    }

    load() {
        try {
            const raw = localStorage.getItem(STATS_KEY);
            if (raw) {
                // Merge over defaults so partial or older payloads cannot
                // leave undefined counters (which would render as NaN).
                const parsed = JSON.parse(raw);
                const base = emptyStats();
                return {
                    games: parsed.games || 0,
                    white: Object.assign(base.white, parsed.white),
                    black: Object.assign(base.black, parsed.black),
                };
            }
        } catch (e) { /* storage unavailable: private mode, file:// restrictions */ }
        return emptyStats();
    }

    save() {
        try {
            localStorage.setItem(STATS_KEY, JSON.stringify(this.data));
        } catch (e) { /* ignore: stats simply won't persist */ }
    }

    record(winner, winType) {
        const side = winner === WHITE ? 'white' : 'black';
        this.data.games++;
        this.data[side].wins++;
        if (winType === 'gammon') this.data[side].gammon++;
        if (winType === 'backgammon') this.data[side].backgammon++;
        this.save();
    }

    reset() {
        this.data = emptyStats();
        this.save();
    }

    render() {
        const d = this.data;
        const body = el('stats-body');
        if (d.games === 0) {
            body.innerHTML = '<p class="stats-empty">Aucune partie terminée pour l\'instant.</p>';
            return;
        }
        const pct = s => Math.round((s.wins / d.games) * 100);
        const row = (label, s, cls) =>
            `<div class="stats-row">` +
            `<span class="stats-dot ${cls}"></span>` +
            `<span class="stats-name">${label}</span>` +
            `<span class="stats-wins">${s.wins} victoire${s.wins > 1 ? 's' : ''}</span>` +
            `<span class="stats-pct">${pct(s)} %</span>` +
            `</div>`;
        const extras = [];
        const gammon = d.white.gammon + d.black.gammon;
        const backgammon = d.white.backgammon + d.black.backgammon;
        if (gammon) extras.push(`${gammon} gammon${gammon > 1 ? 's' : ''}`);
        if (backgammon) extras.push(`${backgammon} backgammon${backgammon > 1 ? 's' : ''}`);
        body.innerHTML =
            `<div class="stats-games">Parties jouées : <strong>${d.games}</strong></div>` +
            row('Blancs', d.white, 'white') +
            row('Noirs', d.black, 'black') +
            `<div class="stats-bar" role="img" aria-label="Répartition des victoires : ` +
            `${pct(d.white)} % blancs, ${pct(d.black)} % noirs">` +
            `<div class="stats-bar-white" style="width:${pct(d.white)}%"></div>` +
            `<div class="stats-bar-black" style="width:${pct(d.black)}%"></div>` +
            `</div>` +
            (extras.length ? `<div class="stats-detail">dont ${extras.join(' · ')}</div>` : '');
    }
}
