// Search (chosung, sparse and typo-tolerant, graded ranking), language detection and list paging.
// Pure.

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const SYL_FIRST = 0xAC00;
const SYL_LAST = 0xD7A3;
const JAMO_RE = /[ㄱ-ㅎ]/;

// Mac-made archives deliver hangul NFD-decomposed, which matches neither typed text
// nor the precomposed-only chosung table.
function nfc(s) {
    try { return s.normalize('NFC'); } catch { return s; }
}

function normalize(s) {
    return nfc(String(s ?? '')).toLowerCase().replace(/\s+/g, '');
}

/* Normalised position -> original position, for highlighting. Lowercasing can grow a
   character (Turkish İ becomes two code units), so only each character's lowercase length
   is used; context-dependent lowercasing (Greek final sigma) preserves length. */
function buildMap(src, normalized) {
    const map = [];
    let j = 0;
    for (let i = 0; i < src.length && j < normalized.length; i++) {
        const ch = src[i];
        if (/\s/.test(ch)) continue;
        const grown = ch.toLowerCase().length;
        for (let k = 0; k < grown && j < normalized.length; k++) { map.push(i); j++; }
    }
    return map;
}

// Precomposed hangul becomes its initial consonant, everything else passes
// through; length stays 1:1 with the input.
export function toChosung(s) {
    let out = '';
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        out += (c >= SYL_FIRST && c <= SYL_LAST) ? CHO[Math.floor((c - SYL_FIRST) / 588)] : s[i];
    }
    return out;
}

// Korean keyboards join two initial consonants typed in a row where a final cluster exists
// (ㄱ then ㅅ is ㄳ), and no syllable starts with a cluster.
const CLUSTERS = Object.freeze({
    ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ',
});

/* What a query's last syllable may still become: the IME shows 간 between 가 and 가나, as the final
   consonant moves on with the next vowel. [final index] -> [the final it keeps, the initial it gives];
   a cluster gives its second half (닭 then ㅏ is 달가), a double final moves whole. */
const JONG_SPLIT = Object.freeze({
    1: [0, 'ㄱ'], 2: [0, 'ㄲ'], 3: [1, 'ㅅ'], 4: [0, 'ㄴ'], 5: [4, 'ㅈ'], 6: [4, 'ㅎ'], 7: [0, 'ㄷ'], 8: [0, 'ㄹ'],
    9: [8, 'ㄱ'], 10: [8, 'ㅁ'], 11: [8, 'ㅂ'], 12: [8, 'ㅅ'], 13: [8, 'ㅌ'], 14: [8, 'ㅍ'], 15: [8, 'ㅎ'], 16: [0, 'ㅁ'],
    17: [0, 'ㅂ'], 18: [17, 'ㅅ'], 19: [0, 'ㅅ'], 20: [0, 'ㅆ'], 21: [0, 'ㅇ'], 22: [0, 'ㅈ'], 23: [0, 'ㅊ'], 24: [0, 'ㅋ'],
    25: [0, 'ㅌ'], 26: [0, 'ㅍ'], 27: [0, 'ㅎ'],
});
const SYL_RE = /[가-힣]/;

/* A query matched place by place, as a list of slots: { eq } a character as typed, { cho } an initial
   against a syllable's initial, { open } a syllable still taking its final (any text syllable with the
   same initial and vowel). Used when the query mixes syllables and initials (김ㅊ), or ends on a
   syllable the IME may still change: 추 on its way to 출, 간 on its way to 가나 (read as 가 then ㄴ).
   null for a query of initials only or of no hangul. */
function mixedPattern(qn) {
    if (!qn || !SYL_RE.test(qn)) return null;
    // Code units, as the text is indexed.
    const slots = [];
    for (const ch of qn.split('')) {
        if (CLUSTERS[ch]) for (const part of CLUSTERS[ch]) slots.push({ cho: part });
        else if (JAMO_RE.test(ch)) slots.push({ cho: ch });
        else slots.push({ eq: ch });
    }
    let mixed = JAMO_RE.test(qn);
    const last = qn.charCodeAt(qn.length - 1);
    if (last >= SYL_FIRST && last <= SYL_LAST) {
        const jong = (last - SYL_FIRST) % 28;
        const split = JONG_SPLIT[jong];
        slots.pop();
        if (split) slots.push({ eq: String.fromCharCode(last - jong + split[0]) }, { cho: split[1] });
        else slots.push({ open: last });
        mixed = true;
    }
    return mixed ? slots : null;
}

function fits(slot, have) {
    if (slot.eq !== undefined) return have === slot.eq;
    if (slot.cho !== undefined) return toChosung(have ?? '') === slot.cho;
    const code = have?.charCodeAt(0) ?? 0;
    return code >= SYL_FIRST && code <= SYL_LAST && code - ((code - SYL_FIRST) % 28) === slot.open;
}

// Where the slots first fit the text, or -1.
function mixedIndex(t, slots) {
    outer: for (let i = 0; i + slots.length <= t.length; i++) {
        for (let k = 0; k < slots.length; k++) if (!fits(slots[k], t[i + k])) continue outer;
        return i;
    }
    return -1;
}

function isSubsequence(text, q) {
    let i = 0;
    for (let j = 0; j < text.length && i < q.length; j++) if (text[j] === q[i]) i++;
    return i === q.length;
}

// Substring-style edit distance (leading and trailing text free), reusing row buffers.
let dpPrev = [];
let dpCur = [];
function approxDistance(text, q) {
    const n = text.length;
    const m = q.length;
    if (m === 0) return 0;
    if (n === 0) return m;
    if (dpPrev.length < n + 1) { dpPrev = new Array(n + 1); dpCur = new Array(n + 1); }
    let prev = dpPrev;
    let cur = dpCur;
    for (let j = 0; j <= n; j++) prev[j] = 0;
    for (let i = 1; i <= m; i++) {
        cur[0] = i;
        for (let j = 1; j <= n; j++) {
            const cost = q[i - 1] === text[j - 1] ? 0 : 1;
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        }
        const swap = prev; prev = cur; cur = swap;
    }
    let best = prev[0];
    for (let j = 1; j <= n; j++) if (prev[j] < best) best = prev[j];
    return best;
}

/* Per-text cache and a last-query-only cache, which is what a per-keystroke filter re-asks. The
   text cache is cleared past 5000 entries or two million characters: an entry holds its text two
   or three times over, and a whole description can run to tens of thousands of characters. */
const TEXT_CACHE_ENTRIES = 5000;
const CACHE_CHARS = 2000000;
const textCache = new Map();
let textCacheChars = 0;
/* Only the normalised form is built up front; the chosung form and position table wait for first
   use, as body searches rarely need them. */
function prepText(text) {
    let c = textCache.get(text);
    if (!c) {
        if (textCache.size > TEXT_CACHE_ENTRIES || textCacheChars > CACHE_CHARS) {
            textCache.clear();
            textCacheChars = 0;
        }
        const src = nfc(String(text ?? ''));
        // Exactly what normalize() does to the query, in the same order.
        c = { src, t: src.toLowerCase().replace(/\s+/g, ''), map: null, tc: null };
        textCache.set(text, c);
        textCacheChars += src.length;
    }
    return c;
}

function chosungOf(p) {
    if (p.tc === null) p.tc = toChosung(p.t);
    return p.tc;
}

// The position table, needed only by highlights (names, never bodies); built from p.t,
// so the two cannot describe different strings.
function mapOf(p) {
    if (p.map === null) p.map = buildMap(p.src, p.t);
    return p.map;
}

let lastQuery = null;
function prepQuery(term) {
    if (!lastQuery || lastQuery.raw !== term) {
        const qn = normalize(term);
        lastQuery = { raw: term, qn, qc: toChosung(qn).replace(/[ㄳㄵㄶㄺ-ㅀㅄ]/g, ch => CLUSTERS[ch]), mixed: mixedPattern(qn) };
    }
    return lastQuery;
}

// Match grades, 10 apart; rankOf multiplies by 1000 and adds at most 900 of
// bonus, so a bonus can never flip a grade.
const S_HEAD = 100;      // the text starts with the query
const S_MIX_HEAD = 95;   // ...place by place, syllables as typed and initials as initials (mixedPattern)
const S_IN = 90;         // the query sits inside the text as is
const S_MIX_IN = 85;     // ...inside the text, place by place
const S_CHO_HEAD = 80;   // the chosung form starts with the query
const S_CHO_IN = 70;     // the query sits inside the chosung form
const S_CHO_GAP = 60;    // chosung matches sparsely
const S_GAP = 50;        // characters match sparsely
const S_TYPO = 40;       // one or two typos, minus 5 per edit

export function scoreOf(text, term) {
    const p = prepText(text);
    const q = prepQuery(term);
    const t = p.t;
    const qn = q.qn;
    if (!qn) return 0;
    if (t.startsWith(qn)) return S_HEAD;
    if (t.includes(qn)) return S_IN;
    if (q.mixed) {
        const at = mixedIndex(t, q.mixed);
        if (at === 0) return S_MIX_HEAD;
        if (at > 0) return S_MIX_IN;
    }
    if (JAMO_RE.test(qn)) {
        const tc = chosungOf(p);
        const qc = q.qc;
        if (tc.startsWith(qc)) return S_CHO_HEAD;
        if (tc.includes(qc)) return S_CHO_IN;
        if (isSubsequence(tc, qc)) return S_CHO_GAP;
    }
    if (isSubsequence(t, qn)) return S_GAP;
    // No typo tier under three characters: one edit there is half the query.
    const limit = qn.length >= 5 ? 2 : (qn.length >= 3 ? 1 : 0);
    if (limit > 0 && qn.length <= t.length + limit) {
        const d = approxDistance(t, qn);
        if (d <= limit) return S_TYPO - d * 5;
    }
    return 0;
}

// Grade first, then coverage, then earlier position. Sparse matches use their first
// hit; typo matches have no meaningful position.
export function rankOf(text, term) {
    const base = scoreOf(text, term);
    if (base <= 0) return 0;
    const p = prepText(text);
    const q = prepQuery(term);
    const t = p.t;
    const qn = q.qn;
    const cover = Math.min(1, qn.length / Math.max(1, t.length));
    let at = t.indexOf(qn);
    if (at < 0 && q.mixed) at = mixedIndex(t, q.mixed);
    if (at < 0 && JAMO_RE.test(qn)) at = chosungOf(p).indexOf(q.qc);
    if (at < 0 && (base === S_CHO_GAP || base === S_GAP)) {
        at = base === S_CHO_GAP ? chosungOf(p).indexOf(q.qc[0]) : t.indexOf(qn[0]);
    }
    const near = at < 0 ? 0 : 1 - Math.min(1, at / Math.max(1, t.length));
    return base * 1000 + Math.round(cover * 600) + Math.round(near * 300);
}

function spanOf(p, at, len) {
    if (at < 0 || !len) return [];
    const map = mapOf(p);
    const from = map[at];
    const to = map[at + len - 1];
    return (from == null || to == null) ? [] : [[from, to]];
}

function subsequenceHits(text, q) {
    const hits = [];
    let i = 0;
    for (let j = 0; j < text.length && i < q.length; j++) {
        if (text[j] === q[i]) { hits.push(j); i++; }
    }
    return i === q.length ? hits : null;
}

// Groups hit positions into original-string ranges, bridging whitespace-only gaps.
function rangesOf(p, hits) {
    const out = [];
    const map = mapOf(p);
    for (const h of hits) {
        const at = map[h];
        if (at == null) continue;
        const last = out.length ? out[out.length - 1] : null;
        const gap = last ? p.src.slice(last[1] + 1, at) : null;
        if (last && !/\S/.test(gap)) last[1] = at;
        else out.push([at, at]);
    }
    return out;
}

// Inclusive [start, end] ranges over the original string; typo matches get none.
// Callers must render the NFC form the ranges index into (srcOf).
export function matchRanges(text, term) {
    const p = prepText(text);
    const q = prepQuery(term);
    if (!q.qn) return [];
    let at = p.t.indexOf(q.qn);
    if (at >= 0) return spanOf(p, at, q.qn.length);
    if (q.mixed) {
        at = mixedIndex(p.t, q.mixed);
        if (at >= 0) return spanOf(p, at, q.mixed.length);
    }
    const useCho = JAMO_RE.test(q.qn);
    if (useCho) {
        at = chosungOf(p).indexOf(q.qc);
        if (at >= 0) return spanOf(p, at, q.qc.length);
        const hits = subsequenceHits(chosungOf(p), q.qc);
        if (hits) return rangesOf(p, hits);
    }
    const hits = subsequenceHits(p.t, q.qn);
    if (hits) return rangesOf(p, hits);
    return [];
}

// The NFC form matchRanges indexes into; NFD originals would skew every highlight.
export function srcOf(text) {
    return prepText(text).src;
}

// For body-sized text: substring or chosung substring only. The sparse and typo tiers
// match almost any long prose, so a filter would pass everything, slowly.
export function textContains(text, term) {
    const p = prepText(text);
    const q = prepQuery(term);
    if (!q.qn) return false;
    if (p.t.includes(q.qn)) return true;
    if (q.mixed && mixedIndex(p.t, q.mixed) >= 0) return true;
    return JAMO_RE.test(q.qn) && chosungOf(p).includes(q.qc);
}

/* Language detection */

// ko/ja/zh/en by weighted character counts (languageOf), or null. Memoised: filters re-ask
// unchanged bodies per keystroke. Keyed by whole texts, so capped by their length as well as by
// count.
const langCache = new Map();
let langCacheChars = 0;
export function detectLanguage(text) {
    const s = String(text ?? '');
    if (langCache.has(s)) return langCache.get(s);
    const answer = languageOf(scriptCounts(s));
    if (langCache.size > 500 || langCacheChars > CACHE_CHARS) {
        langCache.clear();
        langCacheChars = 0;
    }
    langCache.set(s, answer);
    langCacheChars += s.length;
    return answer;
}

/* Per-speaker scan budget, newest first: enough that one quoted line cannot flip the
   language, small enough that a switch registers within a few turns. */
const CHAT_LANGUAGE_SCAN_CHARS = 800;
const CHAT_LANGUAGE_SCAN_MESSAGES = 6;

/* Context-aware language: each source votes with its weight, scaled by how much text backs it
   (FULL_AT); the top language wins with at least MIN_EVIDENCE. Macros, markup and links never
   vote. */
const LANGUAGE_WEIGHTS = Object.freeze({
    user: 5,
    reply: 3,
    greeting: 1.5,
    card: 1.5,
    name: 1,
    persona: 0.5,
});

// Letters at which a source counts in full. Names are short by nature.
const FULL_AT = Object.freeze({ user: 30, reply: 40, greeting: 60, card: 80, name: 2, persona: 60 });
const MIN_EVIDENCE = 1;

// Only tag shapes go (a letter right after < or </): a bare <[^>]*> would also eat
// prose between a "<3" and a later "->".
export function stripMarkup(text) {
    return String(text ?? '')
        .replace(/\{\{[^{}]*\}\}/g, ' ')
        .replace(/<\/?[a-z][^<>]*>/gi, ' ')
        .replace(/https?:\/\/\S+/g, ' ')
        .replace(/```[\s\S]*?```/g, ' ');
}

// A hangul syllable, kana or kanji carries about what three Latin letters do.
const CJK_LETTER_WEIGHT = 3;

/* Splits a chat into user, reply and greeting (character messages before the user's
   first). System messages, SillyTavern's own text, never count. Each speaker has its own
   budget, so one long reply cannot crowd out the user's messages. */
export function chatSources(chat) {
    const out = { user: [], reply: [], greeting: '' };
    if (!Array.isArray(chat)) return out;
    const firstUser = chat.findIndex(m => m && !m.is_system && m.is_user);
    const budget = { user: { used: 0, total: 0 }, reply: { used: 0, total: 0 } };
    for (let i = chat.length - 1; i >= 0; i--) {
        const message = chat[i];
        if (!message || message.is_system) continue;
        const text = typeof message.mes === 'string' ? message.mes.trim() : '';
        if (!text) continue;
        const beforeUser = firstUser === -1 || i < firstUser;
        if (!message.is_user && beforeUser) {
            // A group chat can open with several greetings.
            out.greeting = out.greeting ? `${text} ${out.greeting}` : text;
            continue;
        }
        const role = message.is_user ? 'user' : 'reply';
        const spent = budget[role];
        if (spent.used >= CHAT_LANGUAGE_SCAN_MESSAGES || spent.total >= CHAT_LANGUAGE_SCAN_CHARS) continue;
        out[role].push(text);
        spent.used++;
        spent.total += text.length;
    }
    return out;
}

// Letters per script, fullwidth Latin and kana included.
function scriptCounts(text) {
    let hangul = 0;
    let kana = 0;
    let han = 0;
    let latin = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        if ((c >= 0xAC00 && c <= 0xD7A3) || (c >= 0x3130 && c <= 0x318F) || (c >= 0x1100 && c <= 0x11FF)) hangul++;
        else if ((c >= 0x3040 && c <= 0x30FF) || (c >= 0x31F0 && c <= 0x31FF) || (c >= 0xFF66 && c <= 0xFF9D)) kana++;
        else if ((c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF)) han++;
        else if ((c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || (c >= 0xFF21 && c <= 0xFF3A) || (c >= 0xFF41 && c <= 0xFF5A)) latin++;
    }
    return { hangul, kana, han, latin, letters: hangul + kana + han + latin };
}

// The letters a text weighs, CJK at three Latin letters each: the unit confidence is measured in.
const weightedLetters = ({ hangul, kana, han, latin }) => (hangul + kana + han) * CJK_LETTER_WEIGHT + latin;

/* ko/ja/zh/en from scriptCounts, or null, weighing CJK characters as three Latin letters: raw
   counts let a few Latin names outvote a Korean sentence. Kana at a twentieth of the letters
   means Japanese, which is mostly kanji. */
function languageOf({ hangul, kana, han, latin, letters }) {
    if (!letters) return null;
    if (kana > 0 && kana * 20 >= letters) return 'ja';
    const ko = hangul * CJK_LETTER_WEIGHT;
    const zh = han * CJK_LETTER_WEIGHT;
    if (hangul > 0 && ko >= zh && ko >= latin) return 'ko';
    if (han > 0 && zh >= latin) return 'zh';
    if (latin > 0) return 'en';
    return null;
}

/* sources: { user, reply, greeting, card, name, persona }, each a string or array; a
   missing one does not vote. Returns { lang, scores }, lang null on thin evidence. */
export function contextLanguage(sources = {}) {
    const scores = {};
    for (const [key, weight] of Object.entries(LANGUAGE_WEIGHTS)) {
        const raw = sources[key];
        // Per message, so a stray < in one cannot pair with a > in the next.
        const text = (Array.isArray(raw) ? raw : [raw]).map(stripMarkup).join(' ');
        if (!text.trim()) continue;
        const counts = scriptCounts(text);
        const letters = weightedLetters(counts);
        if (!letters) continue;
        const lang = languageOf(counts);
        if (!lang) continue;
        const confidence = Math.min(1, letters / FULL_AT[key]);
        scores[lang] = (scores[lang] ?? 0) + weight * confidence;
    }
    let best = null;
    for (const [lang, score] of Object.entries(scores)) {
        if (!best || score > scores[best]) best = lang;
    }
    return { lang: best && scores[best] >= MIN_EVIDENCE ? best : null, scores };
}

// Both caches hold whole description bodies, so resetState (state.js) clears them:
// no module state outlives teardown.
export function clearSearchCaches() {
    textCache.clear();
    langCache.clear();
    textCacheChars = 0;
    langCacheChars = 0;
    lastQuery = null;
    dpPrev = [];
    dpCur = [];
}

/* List paging */

// One page of a list; size 0 or less means one page. The page is clamped, so a filter
// that shrank the list never strands the user past the end.
export function pageOf(list, page, size) {
    const items = Array.isArray(list) ? list : [];
    const n = Number.isInteger(size) && size > 0 ? size : 0;
    if (!n || items.length <= n) return { slice: items, page: 1, pages: 1 };
    const pages = Math.ceil(items.length / n);
    const clamped = Math.min(Math.max(1, Number.isInteger(page) ? page : 1), pages);
    return { slice: items.slice((clamped - 1) * n, clamped * n), page: clamped, pages };
}
