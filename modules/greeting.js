// Keeps {{user}} in an unanswered greeting on the playing persona. SillyTavern bakes the resolved
// name into chat[0].mes (and, in older builds or an edited chat, into swipes[]), so former user
// names are replaced where the card had {{user}}. Text SillyTavern has not resolved yet still
// holds the card's macros: those are never touched. Pure except syncGreetingInContext.
import { saveChatNow } from './ctx.js';
import { isSet } from './version-link.js';

// {{user}} and <USER> in any case, spelled out so the names sharing the pattern stay case-
// sensitive.
const MACRO_SOURCE = '\\{\\{\\s*[uU][sS][eE][rR]\\s*\\}\\}|<[uU][sS][eE][rR]>';
const MACRO_ONLY = new RegExp(`^(?:${MACRO_SOURCE})$`, 'u');

// Letters that join a Latin name to its neighbours. Hangul and kana names take particles right
// after them, so they get no right-hand boundary.
const JOINING = /[\p{Script=Latin}\p{N}_]/u;
/* Nothing attaches before a Hangul name, so a Hangul letter there makes the hit part of a longer
   word. Kana and Han names get no such guard: their text has no spaces. */
const HANGUL = /\p{Script=Hangul}/u;
/* First syllables of what may follow a Hangul name (particles, honorifics, the copula). A guessed
   hit followed by any other Hangul letter is taken as a compound word and left alone. */
const AFTER_HANGUL_NAME = /[이가은는을를의에와과도만로으야아여님씨랑께들네한처까부보조마뿐같라란며나든하였입인]/u;

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// guessed: for hits outside an exact template match, where a Hangul name needs its right side
// checked as well.
function namePattern(name, guessed = false) {
    const last = name[name.length - 1];
    let left = '';
    if (JOINING.test(name[0])) left = '(?<![\\p{Script=Latin}\\p{N}_])';
    else if (HANGUL.test(name[0])) left = '(?<!\\p{Script=Hangul})';
    let right = '';
    if (JOINING.test(last)) right = '(?![\\p{Script=Latin}\\p{N}_])';
    else if (guessed && HANGUL.test(last)) right = `(?=${AFTER_HANGUL_NAME.source}|\\P{Script=Hangul}|$)`;
    return `${left}${escapeRegExp(name)}${right}`;
}

function cleanNames(names, current) {
    const list = (Array.isArray(names) ? names : [names])
        .map(name => String(name ?? '').trim())
        .filter(name => name && name !== current);
    // Longest first, so "Alice Kim" is matched before "Alice".
    return [...new Set(list)].sort((a, b) => b.length - a.length);
}

// Every place a name occurs, as [start, end]. Names are never empty, so no match is.
function occurrences(text, names, guessed = false) {
    if (!names.length) return [];
    return [...text.matchAll(new RegExp(names.map(name => namePattern(name, guessed)).join('|'), 'gu'))]
        .map(m => [m.index, m.index + m[0].length]);
}

const overlaps = ([start, end], spans) => spans.some(([a, b]) => start < b && end > a);
const inside = ([start, end], spans) => spans.some(([a, b]) => start >= a && end <= b);

/* A card greeting as parts: text, a {{user}} slot, a character-name slot, or another macro. In a
   one-to-one chat (the only kind synced) SillyTavern fills {{char}}, {{charIfNotGroup}},
   {{group}} and the legacy <BOT>, <CHAR>, <GROUP>, <CHARIFNOTGROUP> with the character's name,
   so they are a slot when that name is known; macros with a fixed result are applied first; any
   other macro can print anything, so it is a wildcard. Macros are matched innermost, so
   {{{user}}} is a brace around a slot. */
const ANY_MACRO = /\{\{(?!\{)(?:(?!\{\{|\}\})[\s\S])*\}\}|<(?:USER|BOT|CHAR|GROUP|CHARIFNOTGROUP)>/giu;
const CHAR_MACRO = /^(?:\{\{\s*(?:char|charIfNotGroup|group)\s*\}\}|<(?:BOT|CHAR|GROUP|CHARIFNOTGROUP)>)$/iu;
// In SillyTavern's order: comments go, {{newline}} breaks, {{trim}} eats the breaks around it.
const FIXED_MACROS = [
    [/\{\{\/\/[\s\S]*?\}\}/gu, ''],
    [/\{\{newline\}\}/giu, '\n'],
    [/(?:\r?\n)*\{\{trim\}\}(?:\r?\n)*/giu, ''],
    [/\{\{noop\}\}/giu, ''],
];

// Where text still holds a macro. A name found there is part of the macro's own spelling (a
// persona called "user" inside {{user}}), never a baked name.
function macroSpans(text) {
    return [...text.matchAll(ANY_MACRO)].map(m => [m.index, m.index + m[0].length]);
}

// occurrences outside macros: the only places a baked name can stand. Always a guess.
function plainOccurrences(text, names) {
    const hits = occurrences(text, names, true);
    if (!hits.length) return hits;
    const macros = macroSpans(text);
    return macros.length ? hits.filter(hit => !overlaps(hit, macros)) : hits;
}

function templateParts(source, charName) {
    const template = FIXED_MACROS.reduce((text, [pattern, value]) => text.replace(pattern, value), source);
    const parts = [];
    const push = (kind, value = '', raw = '') => {
        const last = parts[parts.length - 1];
        // Neighbouring texts join; neighbouring wildcards match nothing one alone would not.
        if (kind === 'text' && last?.kind === 'text') { last.value += value; return; }
        if (kind === 'any' && last?.kind === 'any') return;
        parts.push({ kind, value, raw });
    };
    let cursor = 0;
    for (const m of template.matchAll(ANY_MACRO)) {
        if (m.index > cursor) push('text', template.slice(cursor, m.index));
        if (MACRO_ONLY.test(m[0])) push('user', '', m[0]);
        else if (charName && CHAR_MACRO.test(m[0])) push('char', charName, m[0]);
        else push('any');
        cursor = m.index + m[0].length;
    }
    if (cursor < template.length) push('text', template.slice(cursor));
    return parts;
}

/* A macro with its word swapped for a name: {{user}} as {{Alice}}, <USER> as <Alice>. Versions
   up to 0.3.22 wrote these into the saved swipes when a persona was called "user" or "char";
   an exact template match puts the macro back. */
function swappedMacro(raw, name) {
    const edge = raw.startsWith('{{') ? 2 : 1;
    return raw.slice(0, edge) + name + raw.slice(raw.length - edge);
}

/* What a slot may hold, as [literal, replacement or null to keep]: its own macro when the text
   is unresolved, a name, or a swapped macro. Mending writes the macro back (mendRaw: swipes,
   which SillyTavern resolves when shown) or the name itself (the shown text). mendOnly (an
   answered greeting) renames nothing: a name stays, and a swapped macro in shown text becomes
   the name it was swapped for, the one the chat was played with. */
function slotOptions(part, names, current, mendRaw, mendOnly) {
    const options = [[part.raw, null]];
    if (part.kind === 'user') {
        for (const name of names) options.push([name, mendOnly || name === current ? null : current]);
    } else {
        options.push([part.value, null]);
    }
    for (const name of names) {
        const swapped = swappedMacro(part.raw, name);
        if (swapped === part.raw) continue;
        if (mendRaw) options.push([swapped, part.raw]);
        else if (part.kind === 'user') options.push([swapped, mendOnly ? name : current]);
        else options.push([swapped, part.value]);
    }
    return options;
}

// Walk steps one greeting may take; past it, the greeting is left as it is.
const MATCH_BUDGET = 200000;

/* What to rewrite, when text is the template with its macros filled in (or still unresolved):
   text matches itself, a slot one of its options, a wildcard any run (shortest first). Answers
   [start, end, replacement] for the slots that need one, or null when text is not that
   template. names holds every candidate, the current name included. */
function slotSpans(text, parts, names, current, mendRaw, mendOnly) {
    const failed = new Set();
    const width = text.length + 1;
    const spans = [];
    const options = parts.map(part => (part.kind === 'user' || part.kind === 'char'
        ? slotOptions(part, names, current, mendRaw, mendOnly) : null));
    let budget = MATCH_BUDGET;
    const walk = (index, at) => {
        if (--budget < 0) return false;
        if (index === parts.length) return at === text.length;
        const key = index * width + at;
        if (failed.has(key)) return false;
        const part = parts[index];
        let ok = false;
        if (part.kind === 'text') {
            ok = text.startsWith(part.value, at) && walk(index + 1, at + part.value.length);
        } else if (part.kind === 'any') {
            for (let end = at; end <= text.length && !ok; end++) ok = walk(index + 1, end);
        } else {
            for (const [literal, replacement] of options[index]) {
                if (!literal || !text.startsWith(literal, at)) continue;
                const end = at + literal.length;
                if (replacement !== null) spans.push([at, end, replacement]);
                if (walk(index + 1, end)) { ok = true; break; }
                if (replacement !== null) spans.pop();
            }
        }
        if (!ok) failed.add(key);
        return ok;
    };
    return walk(0, 0) && budget >= 0 ? spans : null;
}

/* The old-name hits in text standing where template had {{user}}: one to one when the counts
   agree, else all hits if the template has no literal old name. */
function countedPositions(text, template, names) {
    const hits = plainOccurrences(text, names);
    if (!hits.length) return [];
    const tokens = [...template.matchAll(new RegExp(`${MACRO_SOURCE}|${names.map(name => namePattern(name, true)).join('|')}`, 'gu'))]
        .map(m => (MACRO_ONLY.test(m[0]) ? 'macro' : 'literal'));
    if (!tokens.includes('macro')) return [];
    if (tokens.length === hits.length) return hits.filter((_, i) => tokens[i] === 'macro');
    return tokens.includes('literal') ? [] : hits;
}

/* The stale names to replace, and whether they are exact slots. With a template: the slots of an
   exact match, else (the card was touched up, or a regex script edited the text) the counted
   alignment, but only when no wildcard macro could have printed a name. Without one: every hit
   that is not part of the character's name. Outside an exact match, nothing inside a macro is
   ever a hit. names (every persona's) serve the exact match only: the two guesses take narrow,
   the names this persona can have baked, since any word of the text may be another persona's
   name. mendOnly stops after the exact match. touched: the user may have written a word of their own in the
   name's place, so only a known name is taken for one. */
function stalePositions(text, template, names, current, charName, mendRaw, narrow, mendOnly, touched) {
    if (typeof template !== 'string') {
        if (mendOnly) return { spans: [], exact: false };
        const inName = charName ? occurrences(text, [charName]) : [];
        return { spans: plainOccurrences(text, narrow).filter(hit => !inside(hit, inName)), exact: false };
    }
    const parts = templateParts(template, charName);
    if (!parts.some(part => part.kind === 'user' || part.kind === 'char')) return { spans: [], exact: true };
    const held = touched && !mendOnly ? null : nameHeld(text, parts);
    const candidates = [...new Set([...names, ...(held ? [held] : []), current])].sort((a, b) => b.length - a.length);
    const spans = slotSpans(text, parts, candidates, current, mendRaw, mendOnly);
    if (spans) return { spans, exact: true };
    if (mendOnly || !narrow.length) return { spans: [], exact: true };
    if (!parts.some(part => part.kind === 'user')) return { spans: [], exact: true };
    if (parts.some(part => part.kind === 'any' || (part.kind === 'text' && part.value.includes('{{')))) {
        return { spans: [], exact: true };
    }
    const filled = parts.map(part => (part.kind === 'user' ? '{{user}}' : part.value)).join('');
    return { spans: countedPositions(text, filled, narrow), exact: false };
}

/* The name standing in the card's {{user}} places when all else in the text is the card's: a persona renamed in an
   earlier session, or deleted since, is in no list of names. One line, the same in every place. */
function nameHeld(text, parts) {
    if (!parts.some(part => part.kind === 'user') || !parts.some(part => part.kind === 'text') || parts.some(part => part.kind === 'any')) return null;
    let first = true;
    const source = parts.map(part => {
        if (part.kind !== 'user') return escapeRegExp(part.value);
        const place = first ? '([^\\n{}<>.!?,。！？…]{1,60}?)' : '\\1';
        first = false;
        return place;
    }).join('');
    return new RegExp(`^${source}$`, 'u').exec(text)?.[1]?.trim() || null;
}

// options.narrow: the names the guesses may use (oldNames when not given); options.mendOnly:
// only put swapped macros back; options.touched: see stalePositions.
function replaceUserName(text, oldNames, newName, template, charName, mendRaw = false, options = {}) {
    const source = String(text ?? '');
    const current = String(newName ?? '').trim();
    if (!source || !current) return source;
    const names = cleanNames(oldNames, current);
    const narrow = options.narrow === undefined ? names : cleanNames(options.narrow, current);
    const mendOnly = options.mendOnly === true;
    const character = String(charName ?? '').trim();
    // Without a former name only a swapped macro can need work, and that takes a template.
    if (!names.length && typeof template !== 'string') return source;
    const { spans, exact } = stalePositions(source, template, names, current, character, mendRaw, narrow, mendOnly, options.touched === true);
    // A found name inside the current one ("Al" in "Alice") is not stale; an exact slot holds a
    // whole name, so it is replaced even when it contains the current one ("Ann Lee" to "Ann").
    // A saved swipe that still holds the raw macro was never resolved, so it has no baked name:
    // outside an exact match its words are the card's own.
    if (mendRaw && !exact && new RegExp(MACRO_SOURCE, 'u').test(source)) return source;
    const keep = exact ? [] : occurrences(source, [current]);
    // Within it only: a former name that begins with it ("Ann Lee", now "Ann") stayed.
    const targets = spans.filter(span => !inside(span, keep));
    if (!targets.length) return source;
    let out = '';
    let cursor = 0;
    for (const [start, end, replacement] of targets) {
        out += source.slice(cursor, start) + (replacement ?? current);
        cursor = end;
    }
    return out + source.slice(cursor);
}

// Whether the chat's first message is a greeting the user has not answered yet.
export function greetingNeedsUserSync(chat) {
    const first = Array.isArray(chat) ? chat[0] : null;
    if (!first || first.is_user || first.is_system) return false;
    // A hidden user message (/hide sets is_system, keeps is_user) is an answer all the same.
    return !chat.some(message => message && message.is_user);
}

/* replaceUserName over the greeting and its swipes; templates are the card's greetings in swipe
   order, charName the character's name. options.narrow: the names a guess may replace (oldNames
   when not given); options.mendOnly: rename nothing, only put swapped macros back on an exact
   template match; options.touched: see stalePositions. Answers whether anything changed. */
export function syncGreetingUser(message, oldNames, newName, templates, charName, options = {}) {
    if (!message || typeof message !== 'object') return false;
    const aligned = Array.isArray(templates);
    // Swipes past the card's greetings were generated, so nothing says where {{user}} stood in
    // them.
    const skip = i => aligned && i >= templates.length;
    const pick = i => (aligned ? templates[i] : undefined);
    let changed = false;
    if (Array.isArray(message.swipes)) {
        message.swipes = message.swipes.map((swipe, i) => {
            if (typeof swipe !== 'string' || skip(i)) return swipe;
            const next = replaceUserName(swipe, oldNames, newName, pick(i), charName, true, options);
            if (next !== swipe) changed = true;
            return next;
        });
    }
    if (typeof message.mes === 'string') {
        const index = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
        if (!skip(index)) {
            const next = replaceUserName(message.mes, oldNames, newName, pick(index), charName, false, options);
            if (next !== message.mes) { message.mes = next; changed = true; }
        }
    }
    return changed;
}

/* The card's greetings in swipe order (first_mes unless empty, then the alternates), or null
   when the message has fewer swipes (card edited since). More is fine: swiping appends generated
   ones. */
export function cardGreetings(card, message) {
    const first = card?.data?.first_mes ?? card?.first_mes;
    const alternates = card?.data?.alternate_greetings;
    const list = [typeof first === 'string' ? first : ''];
    if (Array.isArray(alternates)) list.push(...alternates.filter(text => typeof text === 'string'));
    if (!list[0] && list.length > 1) list.shift();
    const count = Array.isArray(message?.swipes) ? message.swipes.length : 1;
    return count >= list.length ? list : null;
}

// SillyTavern's mark of a chat something was written, edited or deleted in; a switch, a rename and a swipe leave it off.
const isTouched = ctx => !!ctx.chatMetadata?.tainted;

/* An unanswered group chat: on a persona change SillyTavern reads it from its file again, with the greetings as they
   were written. Only an exact match with one of the member's own greetings is touched. */
function syncGroupGreetings(ctx, names) {
    const { chat } = ctx;
    const current = typeof ctx.name1 === 'string' ? ctx.name1 : '';
    if (!current || !chat.length || chat.some(message => message?.is_user)) return false;
    let changed = false;
    chat.forEach((message, index) => {
        const card = (ctx.characters ?? []).find(character => character?.avatar === message?.original_avatar);
        const own = card ? [card.data?.first_mes ?? card.first_mes, ...(card.data?.alternate_greetings ?? [])].filter(text => typeof text === 'string' && text) : [];
        if (!own.some(text => syncGreetingUser(message, names.broad ?? [], current, [text.trim()], message.name ?? '', { narrow: [], touched: isTouched(ctx) }))) return;
        changed = true;
        try { ctx.updateMessageBlock?.(index, message); } catch { /* the data is right; the next draw shows it */ }
    });
    if (changed) saveChatNow(ctx);
    return changed;
}

/* The side-effecting entry point: rewrites, redraws and saves the greeting, in a group each member's. names.broad (every persona name) needs
   the card's templates and an exact match with one; a guess takes only names.narrow, the names
   it can hold. An answered greeting is never renamed; with mend (asked once per chat open) the
   macros 0.3.22 swapped in its saved text are put back. */
export function syncGreetingInContext(ctx, names = {}, { mend = false } = {}) {
    const chat = ctx?.chat;
    if (!Array.isArray(chat)) return false;
    if (isSet(ctx.groupId)) return syncGroupGreetings(ctx, names);
    // No character open (the home screen's assistant message is not a greeting).
    if (!isSet(ctx.characterId)) return false;
    const message = chat[0];
    if (!message || message.is_user || message.is_system) return false;
    const mendOnly = !greetingNeedsUserSync(chat);
    if (mendOnly && !mend) return false;
    const current = typeof ctx.name1 === 'string' ? ctx.name1 : '';
    if (!current) return false;
    const card = Array.isArray(ctx.characters) ? ctx.characters[Number(ctx.characterId)] : null;
    const templates = card ? cardGreetings(card, message) : null;
    if (mendOnly && !templates) return false;
    const narrow = names.narrow ?? [];
    const oldNames = templates ? (names.broad ?? []) : narrow;
    const charName = typeof ctx.name2 === 'string' ? ctx.name2 : '';
    if (!syncGreetingUser(message, oldNames, current, templates, charName, { narrow, mendOnly, touched: isTouched(ctx) })) return false;
    try { ctx.updateMessageBlock?.(0, message); } catch { /* the data is right; the next draw shows it */ }
    saveChatNow(ctx);
    return true;
}
