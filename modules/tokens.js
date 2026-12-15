/* Token counts, shared by the manager's size lines and the quick panel's current block. They
   come from SillyTavern's getTokenCountAsync. Its synchronous getTokenCount posts a blocking
   request for server tokenizers and Chat Completion (jQuery async: false), which froze the whole
   page at every typing pause, so it is never called. A count arrives later, one request at a
   time, and whoever asked meanwhile is told to ask again. */
import { freshContext } from './ctx.js';

const TOKEN_MEMO = 8;
// A count that has not answered by then is given up, or it would hold back every later one.
const TOKEN_TIMEOUT_MS = 15000;
/* text -> tokens, or TOKEN_FAILED. A failed text is not asked again: a failing counter was
   called in a loop, and one that rejected at once looped in microtasks and froze the tab. */
const TOKEN_FAILED = -1;
const counts = new Map();
let pending = null;
// Called once the request in flight settles; each asks again for its own text.
const waiting = new Set();

// What the kept counts were made with: another API, model or tokenizer setting makes them, and the
// failures, stale.
let countedWith = null;

function dropStaleCounts(ctx) {
    let model = '';
    try { model = ctx?.getTokenizerModel?.() ?? ''; } catch { /* the other three tell */ }
    const now = [ctx?.mainApi, ctx?.onlineStatus, ctx?.powerUserSettings?.tokenizer, model].join('|');
    if (now === countedWith) return;
    countedWith = now;
    counts.clear();
    // The request in flight was for the old one; its askers wait for the next.
    pending = null;
}

function remember(text, count) {
    counts.delete(text);
    counts.set(text, count);
    while (counts.size > TOKEN_MEMO) counts.delete(counts.keys().next().value);
}

function request(text) {
    if (pending !== null || counts.has(text)) return;
    const count = freshContext()?.getTokenCountAsync;
    if (typeof count !== 'function') return;
    const mine = { text };
    pending = mine;
    let timer = 0;
    const giveUp = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), TOKEN_TIMEOUT_MS); });
    Promise.race([Promise.resolve().then(() => count(text)), giveUp])
        // A counter that fails drops the number, not the line.
        .then(n => (Number.isFinite(n) && n >= 0 ? Math.round(n) : TOKEN_FAILED), () => TOKEN_FAILED)
        .then(result => {
            clearTimeout(timer);
            // Torn down meanwhile (resetTokens): nothing to show.
            if (pending !== mine) return;
            pending = null;
            // Remembered first, so a caller asks only for another text, never this one again.
            remember(text, result);
            for (const fn of [...waiting]) {
                waiting.delete(fn);
                try { fn(); } catch (e) { console.error('[persona-manager] token count listener', e); }
            }
        });
}

/* The token count of text if it is known, else null, with the count asked for. onReady runs once
   a request settles (this text's or the one ahead of it), so the caller can ask again. */
export function tokensOf(text, onReady) {
    const key = String(text ?? '');
    const ctx = freshContext();
    dropStaleCounts(ctx);
    if (counts.has(key)) {
        const stored = counts.get(key);
        return stored >= 0 ? stored : null;
    }
    if (typeof ctx?.getTokenCountAsync !== 'function') return null;
    if (typeof onReady === 'function') waiting.add(onReady);
    request(key);
    return null;
}

export function resetTokens() {
    counts.clear();
    waiting.clear();
    pending = null;
}
