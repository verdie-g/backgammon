/**
 * Sound effect playback with a persistent mute toggle (localStorage).
 */

const SOUND_FILES = {
    bearoff: 'assets/audio/bearoff.wav',
    clack: 'assets/audio/clack.wav',
    double: 'assets/audio/double.wav',
    end: 'assets/audio/end.wav',
    gammon: 'assets/audio/gammon.wav',
    hint: 'assets/audio/hint.wav',
    hit: 'assets/audio/hit.wav',
    move: 'assets/audio/move.wav',
    open: 'assets/audio/open.wav',
    settle: 'assets/audio/settle.wav',
    shake: 'assets/audio/shake.wav',
    tap: 'assets/audio/tap.wav',
    turn: 'assets/audio/turn.wav',
    undo: 'assets/audio/undo.wav',
    win: 'assets/audio/win.wav',
    wrong: 'assets/audio/wrong.wav',
};

const SFX_VOLUME = 0.7;
const SOUND_PREF_KEY = 'backgammon-sound';

class AudioManager {
    constructor() {
        this.sounds = {};
        for (const [name, path] of Object.entries(SOUND_FILES)) {
            const audio = new Audio(path);
            audio.preload = 'auto';
            audio.volume = SFX_VOLUME;
            this.sounds[name] = audio;
        }
        this.enabled = this.loadPreference();
    }

    loadPreference() {
        try {
            return localStorage.getItem(SOUND_PREF_KEY) !== 'off';
        } catch (e) {
            return true; // storage unavailable: default to sound on
        }
    }

    setEnabled(enabled) {
        this.enabled = enabled;
        try {
            localStorage.setItem(SOUND_PREF_KEY, enabled ? 'on' : 'off');
        } catch (e) { /* ignore: preference simply won't persist */ }
    }

    play(name) {
        if (!this.enabled) return;
        const sound = this.sounds[name];
        if (!sound) return;
        // Clone so overlapping plays don't cut each other off
        const clone = sound.cloneNode();
        clone.volume = SFX_VOLUME;
        clone.play().catch(() => { /* autoplay blocked before first interaction */ });
    }
}

// Export for Node.js tests
if (typeof module !== 'undefined' && module.exports) {
    module.exports = AudioManager;
}
