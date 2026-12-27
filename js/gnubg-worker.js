/**
 * Web Worker hosting the GNU Backgammon WASM engine (engine/, GPL-3.0,
 * see engine/LICENSE-NOTICE.txt). Keeps the ~3 MB engine off the main thread.
 *
 * Protocol: { init: true } -> { ready: true }; { id, cmd } -> { id, lines }
 * or { id, error }. Commands are gnubg CLI commands; output lines are
 * captured from the engine's print callback.
 */
importScripts('../engine/gnubg.js');

const INIT_COMMANDS = [
    'set player 0 human',
    'set player 1 human',
    'set player 0 name white',
    'set player 1 name black',
    'set jacoby off',
    'set beavers 0',
    'set confirm new off',
    'new game',
    'set turn white',
];

let M = null;
let out = [];
let readyPromise = null;

function run(cmd) {
    out = [];
    M.ccall('run_command', null, ['string'], [cmd]);
    return out.slice();
}

onmessage = e => {
    const { id, cmd, init } = e.data;
    if (init) {
        if (!readyPromise) {
            readyPromise = createGnubg({
                print: s => out.push(s),
                printErr: s => out.push(s),
                locateFile: p => '../engine/' + p,
            }).then(mod => {
                M = mod;
                M._start();
                for (const c of INIT_COMMANDS) run(c);
                postMessage({ ready: true });
            });
        }
        return;
    }
    readyPromise.then(() => {
        try {
            postMessage({ id, lines: run(cmd) });
        } catch (err) {
            postMessage({ id, error: String(err) });
        }
    });
};
