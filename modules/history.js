// Edit history: snapshots, per-variant and global caps, restore and the word diff.
import { STRINGS } from './strings.js';
import { choiceDetail } from './store.js';

const LOG_CAP = 200;

// Self-reported kinds that can recur on every save, or on every pause of the typing in SillyTavern's box:
// a repeat only moves the last line's time, so copies cannot push the user's own record out of the cap.
const REPEATING_KINDS = new Set(['compose-missing', 'history-evicted', 'history-expired', 'diverge-auto']);

export function addLog(persona, kind, detail, now) {
    // Hand-edited settings.json can hold any shape, and this runs in the save path.
    if (!Array.isArray(persona.log)) persona.log = [];
    const last = persona.log[persona.log.length - 1];
    if (REPEATING_KINDS.has(kind) && last?.kind === kind && last.detail === detail) {
        last.at = now;
        return;
    }
    persona.log.push({ at: now, kind, detail });
    if (persona.log.length > LOG_CAP) persona.log.splice(0, persona.log.length - LOG_CAP);
}

// force skips only the merge window: a split by title must leave the replaced body in history, as
// its success message promises. run: the body being left is of the same run of writes, so not even
// keepNextSave's mark keeps it.
export function snapshot(persona, variantId, previousText, now, settings, { force = false, run = false } = {}) {
    const cap = settings.historyPerVariant ?? 0;
    if (cap <= 0) return false;

    if (!persona.history) persona.history = {};
    // An unreadable value (hand edit) is replaced, not pushed onto.
    const stored = persona.history[variantId];
    const list = Array.isArray(stored) ? stored : [];
    const last = list[list.length - 1];

    if (last && last.text === previousText) return false;
    const windowMs = (settings.historyCoalesceMinutes ?? 0) * 60_000;
    // A last entry dated later than now (the clock set back, a file imported from a device running
    // ahead) starts no window: taken as one, nothing was kept until that time came.
    const since = last ? now - last.at : -1;
    // Nor does one with the mark of keepNextSave on it.
    if (!force && (run || !last?.restored) && since >= 0 && since < windowMs) return false;

    list.push({ at: now, text: previousText });
    if (list.length > cap) list.splice(0, list.length - cap);
    persona.history[variantId] = list;
    return true;
}

// The body now holds a text that stands nowhere else (brought back by a restore, taken in from
// SillyTavern's box): the next save keeps a copy even inside the merge window.
export function keepNextSave(persona, variantId) {
    const top = persona.history?.[variantId]?.at(-1);
    if (top) top.restored = true;
}

// A snapshot's share of the budget: its text plus a fixed allowance for the record.
const encoder = new TextEncoder();
const entryBytes = entry => encoder.encode(String(entry?.text ?? '')).length + 24;

export function historyBytes(root) {
    let total = 0;
    for (const persona of Object.values(root.personas ?? {})) {
        if (!persona || typeof persona !== 'object') continue;
        for (const list of Object.values(persona.history ?? {})) {
            if (!Array.isArray(list)) continue;
            for (const entry of list) total += entryBytes(entry);
        }
    }
    return total;
}

// Keeps keep(list) of every variant's snapshots and answers how many went. Each persona that lost
// some gets a log line, or the loss reads as data loss.
function pruneHistory(root, keep, kind, detail, now) {
    let dropped = 0;
    for (const persona of Object.values(root?.personas ?? {})) {
        const history = persona?.history;
        if (!history || typeof history !== 'object') continue;
        let lost = 0;
        for (const [variantId, list] of Object.entries(history)) {
            if (!Array.isArray(list)) continue;
            const kept = keep(list);
            if (kept.length === list.length) continue;
            lost += list.length - kept.length;
            if (kept.length) history[variantId] = kept;
            else delete history[variantId];
        }
        if (lost) addLog(persona, kind, detail(lost), now);
        dropped += lost;
    }
    return dropped;
}

// Age-based expiry, run before the byte budget so that has less to evict. 0 (default) never
// expires; snapshots without a usable timestamp are kept.
export function expireOldHistory(root, settings, now = Date.now()) {
    const days = Number(settings?.historyMaxDays ?? 0);
    if (!Number.isFinite(days) || days <= 0) return 0;
    const cutoff = now - days * 86400000;
    return pruneHistory(root, list => list.filter(entry => {
        const at = Number(entry?.at);
        return !Number.isFinite(at) || at >= cutoff;
    }), 'history-expired', STRINGS.manager.logDetails.expired, now);
}

// A lowered per-variant cap applied to stored history, oldest first (snapshot enforces it only on
// the variant it writes).
export function trimPerVariant(root, settings, now = Date.now()) {
    const cap = Number(settings?.historyPerVariant ?? 0);
    if (!Number.isFinite(cap) || cap < 0) return 0;
    return pruneHistory(root, list => (list.length > cap ? list.slice(list.length - cap) : list),
        'history-evicted', STRINGS.manager.logDetails.trimmed, now);
}

// Both global caps, as every snapshot write applies them; answers how many entries went.
export function capHistory(root, settings, now) {
    return expireOldHistory(root, settings, now) + enforceGlobalBudget(root, settings, now);
}

export function enforceGlobalBudget(root, settings, now = Date.now()) {
    const limit = settings.historyMaxBytes ?? Infinity;
    // Measured once, then a running total: rescanning per eviction freezes the UI.
    let total = historyBytes(root);
    if (total <= limit) return 0;

    // Every snapshot with its location, to evict the globally oldest first.
    const all = [];
    for (const persona of Object.values(root.personas ?? {})) {
        if (!persona || typeof persona !== 'object') continue;
        for (const [variantId, list] of Object.entries(persona.history ?? {})) {
            if (!Array.isArray(list)) continue;
            list.forEach(entry => all.push({ persona, variantId, at: entry?.at }));
        }
    }
    all.sort((a, b) => a.at - b.at);

    // Per persona, so each log line reports its own loss.
    const lost = new Map();
    let evicted = 0;
    for (const item of all) {
        if (total <= limit) break;
        const list = item.persona.history[item.variantId];
        if (!list || !list.length) continue;
        const [gone] = list.splice(0, 1);
        total -= entryBytes(gone);
        evicted++;
        lost.set(item.persona, (lost.get(item.persona) ?? 0) + 1);
        if (!list.length) delete item.persona.history[item.variantId];
    }
    for (const [persona, count] of lost) {
        addLog(persona, 'history-evicted', STRINGS.manager.logDetails.evicted(count), now);
    }
    return evicted;
}

export function restore(persona, variantId, index, now, settings) {
    const list = persona.history?.[variantId] ?? [];
    if (index < 0 || index >= list.length) throw new RangeError(`history index ${index} out of range`);
    const wanted = list[index].text;

    // Restoring is not destructive: the text being left becomes a snapshot too.
    const section = (persona.sections ?? []).find(s => (persona.variants[s.id] ?? []).some(v => v.id === variantId));
    const variant = section ? persona.variants[section.id].find(v => v.id === variantId) : null;
    if (variant) {
        snapshot(persona, variantId, variant.text ?? '', now, settings, { force: true });
        // At the cap that push drops the oldest entry, which can be the very one brought back.
        keepNextSave(persona, variantId);
        variant.text = wanted;
        variant.updatedAt = now;
    }
    addLog(persona, 'restore', choiceDetail(persona, section?.id, variant?.label), now);
    return wanted;
}

// Word tokens keep their whitespace, so joining the same and del parts reproduces the original
// exactly.
function tokenize(text) {
    return (text ?? '').match(/\s+|[^\s]+/g) ?? [];
}

// Line tokens for the fallback keep their newline, for the same round trip.
function tokenizeLines(text) {
    return String(text ?? '').match(/[^\n]*\n|[^\n]+/g) ?? [];
}

// Cells in the (a+1)*(b+1) Uint32 LCS table: a transient 16MB ceiling, roughly 4000 Korean
// characters a side.
const MAX_DIFF_CELLS = 4000000;

function lcsTable(a, b) {
    const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
        }
    }
    return table;
}

/* The table covers only the changed middle: shared ends belong to every LCS, so the result stays
   optimal. */
function commonEnds(a, b) {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    return { start, endA, endB };
}

function fitsTable(a, b) {
    const { start, endA, endB } = commonEnds(a, b);
    return (endA - start + 1) * (endB - start + 1) <= MAX_DIFF_CELLS;
}

function lcsParts(a, b) {
    const { start, endA, endB } = commonEnds(a, b);
    const ma = a.slice(start, endA);
    const mb = b.slice(start, endB);
    const table = lcsTable(ma, mb);

    const parts = [];
    const push = (type, text) => {
        const last = parts[parts.length - 1];
        if (last && last.type === type) last.text += text;
        else parts.push({ type, text });
    };

    for (let k = 0; k < start; k++) push('same', a[k]);
    let i = 0;
    let j = 0;
    while (i < ma.length && j < mb.length) {
        if (ma[i] === mb[j]) { push('same', ma[i]); i++; j++; }
        else if (table[i + 1][j] >= table[i][j + 1]) { push('del', ma[i]); i++; }
        else { push('add', mb[j]); j++; }
    }
    while (i < ma.length) push('del', ma[i++]);
    while (j < mb.length) push('add', mb[j++]);
    for (let k = endA; k < a.length; k++) push('same', a[k]);
    return parts;
}

// parts.truncated: false for a word diff, 'line' for the line fallback, 'whole' for one
// replacement. Not enumerable, so the array still compares and iterates as plain parts.
function withLevel(parts, truncated) {
    Object.defineProperty(parts, 'truncated', { value: truncated, enumerable: false });
    return parts;
}

export function diffWords(before, after) {
    const a = tokenize(before);
    const b = tokenize(after);
    if (fitsTable(a, b)) {
        const parts = joinRuns(lcsParts(a, b));
        return withLevel(readsAsOne(parts) ? parts : wholeParts(a, b), false);
    }

    // Too many words: lines are far fewer and still show which paragraphs changed.
    const la = tokenizeLines(before);
    const lb = tokenizeLines(after);
    if (fitsTable(la, lb)) {
        const parts = lcsParts(la, lb);
        // With nothing shared it looks exactly like the whole tier, so it is labelled that (as is a
        // single-line body too long for words).
        return withLevel(parts, parts.some(part => part.type === 'same') ? 'line' : 'whole');
    }

    // Even the lines do not fit.
    return withLevel(wholeParts(a, b), 'whole');
}

// One text out, the other in; the joined tokens still reproduce both sides.
function wholeParts(a, b) {
    return [['del', a], ['add', b]].filter(([, tokens]) => tokens.length).map(([type, tokens]) => ({ type, text: tokens.join('') }));
}

/* The space between two words is the same as any other, so a sentence put in another's place came out woven word by word
   with the old one. With changes on both sides it goes to both of them; a line break keeps two paragraphs apart. */
function joinRuns(parts) {
    const out = [];
    const run = { del: '', add: '' };
    const flush = () => {
        for (const type of ['del', 'add']) if (run[type]) out.push({ type, text: run[type] });
        run.del = run.add = '';
    };
    parts.forEach((part, index) => {
        if (part.type !== 'same') { run[part.type] += part.text; return; }
        const next = parts[index + 1];
        if ((run.del || run.add) && next && next.type !== 'same' && /^[^\S\n]+$/.test(part.text)) { run.del += part.text; run.add += part.text; return; }
        flush();
        out.push(part);
    });
    flush();
    return out;
}

/* Whether word by word is a help: two texts written apart share a word here and there, and struck and new words by turns
   could be read as neither. */
const SHARED_ENOUGH = 0.25;
function readsAsOne(parts) {
    const letters = { same: 0, del: 0, add: 0 };
    for (const { type, text } of parts) letters[type] += text.replace(/\s+/g, '').length;
    return !letters.del || !letters.add || letters.same >= SHARED_ENOUGH * (letters.same + Math.min(letters.del, letters.add));
}
