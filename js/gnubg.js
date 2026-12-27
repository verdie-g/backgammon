/**
 * Main-thread bridge to the gnubg worker (js/gnubg-worker.js).
 * Promise-based command queue: command() resolves with the engine's
 * output lines for one gnubg CLI command. Commands are processed in
 * post order inside the worker, so awaited sequences stay consistent.
 *
 * Depends on js/gnubg-notation.js for parsing helpers (used by callers).
 */
class GnubgBridge {
    constructor(workerUrl = 'js/gnubg-worker.js') {
        this.workerUrl = workerUrl;
        this.worker = null;
        this.nextId = 1;
        this.pending = new Map();
        this.readyPromise = null;
        this.resolveReady = null;
        this.rejectReady = null;
    }

    init() {
        if (this.readyPromise) return this.readyPromise;
        this.readyPromise = new Promise((resolve, reject) => {
            this.resolveReady = resolve;
            this.rejectReady = reject;
        });
        try {
            this.worker = new Worker(this.workerUrl);
        } catch (err) {
            this.rejectReady(err);
            return this.readyPromise;
        }
        this.worker.onmessage = e => {
            const { id, lines, error, ready } = e.data;
            if (ready) {
                this.resolveReady();
                return;
            }
            const p = this.pending.get(id);
            if (!p) return;
            this.pending.delete(id);
            if (error) p.reject(new Error(error));
            else p.resolve(lines);
        };
        this.worker.onerror = e => {
            const err = new Error(e.message || 'gnubg worker failed');
            this.rejectReady(err);
            for (const p of this.pending.values()) p.reject(err);
            this.pending.clear();
        };
        this.worker.postMessage({ init: true });
        return this.readyPromise;
    }

    command(cmd) {
        return this.init().then(() => new Promise((resolve, reject) => {
            const id = this.nextId++;
            this.pending.set(id, { resolve, reject });
            this.worker.postMessage({ id, cmd });
        }));
    }

    /** Run several commands in order, resolving with an array of line arrays. */
    async commands(cmds) {
        const results = [];
        for (const c of cmds) results.push(await this.command(c));
        return results;
    }

    /** First `board:` line of `show board`, or null. */
    async boardLine() {
        const lines = await this.command('show board');
        return lines.find(l => l.startsWith('board:')) || null;
    }

    terminate() {
        if (this.worker) this.worker.terminate();
        this.worker = null;
        this.readyPromise = null;
    }
}

// Export for Node.js tests (class references Worker only inside init()).
if (typeof module !== 'undefined' && module.exports) {
    module.exports = GnubgBridge;
}
