// Keeps {{user}} in an unanswered greeting on the playing persona. SillyTavern bakes the resolved
// name into chat[0].mes and swipes[], so former user names are replaced where the card had
// {{user}}. Pure except syncGreetingInContext.

// {{user}} and <USER> in any case, spelled out so the names sharing the pattern stay case-
// sensitive.
const MACRO_SOURCE = '\\{\\{[uU][sS][eE][rR]\\}\\}|<[uU][sS][eE][rR]>';
const MACRO_ONLY = new RegExp(`^(?:${MACRO_SOURCE})$`, 'u');

// Letters that join a Latin name to its neighbours. Hangul and kana names take particles right
// after them, so they get no boundary guard.
const JOINING = /[\p{Script=Latin}\p{N}_]/u;

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function namePattern(name) {
    const left = JOINING.test(name[0]) ? '(?<![\\p{Script=Latin}\\p{N}_])' : '';
    const right = JOINING.test(name[name.length - 1]) ? '(?![\\p{Script=Latin}\\p{N}_])' : '';
    return `${left}${escapeRegExp(name)}${right}`;
}

function cleanNames(names, current) {
    const list = (Array.isArray(names) ? names : [names])
        .map(name => String(name ?? '').trim())
        .filter(name => name && name !== current);
    // Longest first, so "Alice Kim" is matched before "Alice".
    return [...new Set(list)].sort((a, b) => b.length - a.length);
}

// Every place a name occurs, as [start, end, name]. Names are never empty, so no match is.
function occurrences(text, names) {
    if (!names.length) return [];
    return [...text.matchAll(new RegExp(names.map(namePattern).join('|'), 'gu'))]
        .map(m => [m.index, m.index + m[0].length, m[0]]);
}

const overlaps = ([start, end], spans) => spans.some(([a, b]) => start < b && end > a);
const inside = ([start, end], spans) => spans.some(([a, b]) => start >= a && end <= b);

/* A card greeting as parts: text, a {{user}} slot, or another macro. In a one-to-one chat
   (the only kind synced) SillyTavern fills {{char}}, <BOT>, <CHAR>, {{charIfNotGroup}} and
   {{group}} with the character's name, so they are text when that name is known; macros with
   a fixed result are applied first; any other macro can print anything, so it is a wildcard.
   Macros are matched innermost, so {{{user}}} is a brace around a slot. */
const ANY_MACRO = /\{\{(?!\{)(?:(?!\{\{|\}\})[\s\S])*\}\}|<(?:USER|BOT|CHAR)>/giu;
const CHAR_MACRO = /^(?:\{\{(?:char|charIfNotGroup|group)\}\}|<(?:BOT|CHAR)>)$/iu;
// In SillyTavern's order: comments go, {{newline}} breaks, {{trim}} eats the breaks around it.
const FIXED_MACROS = [
    [/\{\{\/\/[\s\S]*?\}\}/gu, ''],
    [/\{\{newline\}\}/giu, '\n'],
    [/(?:\r?\n)*\{\{trim\}\}(?:\r?\n)*/giu, ''],
    [/\{\{noop\}\}/giu, ''],
];

function templateParts(source, charName) {
    const template = FIXED_MACROS.reduce((text, [pattern, value]) => text.replace(pattern, value), source);
    const parts = [];
    const push = (kind, value = '') => {
        const last = parts[parts.length - 1];
        // Neighbouring texts join; neighbouring wildcards match nothing one alone would not.
        if (kind === 'text' && last?.kind === 'text') { last.value += value; return; }
        if (kind === 'any' && last?.kind === 'any') return;
        parts.push({ kind, value });
    };
    let cursor = 0;
    for (const m of template.matchAll(ANY_MACRO)) {
        if (m.index > cursor) push('text', template.slice(cursor, m.index));
        if (MACRO_ONLY.test(m[0])) push('user');
        else if (charName && CHAR_MACRO.test(m[0])) push('text', charName);
        else push('any');
        cursor = m.index + m[0].length;
    }
    if (cursor < template.length) push('text', template.slice(cursor));
    return parts;
}

// Walk steps one greeting may take; past it, the greeting is left as it is.
const MATCH_BUDGET = 200000;

/* Where each {{user}} stood, when text is the template with every macro filled in: a slot
   holds one of names, text matches itself, a wildcard any run (shortest first). Answers the
   slots' [start, end] or null when text is not that template filled in. */
function slotSpans(text, parts, names) {
    const failed = new Set();
    const width = text.length + 1;
    const spans = [];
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
        } else if (part.kind === 'user') {
            for (const name of names) {
                if (!text.startsWith(name, at)) continue;
                spans.push([at, at + name.length]);
                if (walk(index + 1, at + name.length)) { ok = true; break; }
                spans.pop();
            }
        } else {
            for (let end = at; end <= text.length && !ok; end++) ok = walk(index + 1, end);
        }
        if (!ok) failed.add(key);
        return ok;
    };
    return walk(0, 0) && budget >= 0 ? spans : null;
}

/* The old-name hits in text standing where template had {{user}}: one to one when the counts
   agree, else all hits if the template has no literal old name. */
function countedPositions(text, template, names) {
    const hits = occurrences(text, names);
    if (!hits.length) return [];
    const tokens = [...template.matchAll(new RegExp(`${MACRO_SOURCE}|${names.map(namePattern).join('|')}`, 'gu'))]
        .map(m => (MACRO_ONLY.test(m[0]) ? 'macro' : 'literal'));
    if (!tokens.includes('macro')) return [];
    if (tokens.length === hits.length) return hits.filter((_, i) => tokens[i] === 'macro');
    return tokens.includes('literal') ? [] : hits;
}

/* The stale names to replace, and whether they are exact slots. With a template: the slots of an
   exact match, else (the card was touched up, or a regex script edited the text) the counted
   alignment, but only when no wildcard macro could have printed a name. Without one: every hit
   that is not part of the character's name. */
function stalePositions(text, template, names, current, charName) {
    if (typeof template !== 'string') {
        const inName = charName ? occurrences(text, [charName]) : [];
        return { spans: occurrences(text, names).filter(hit => !inside(hit, inName)), exact: false };
    }
    const parts = templateParts(template, charName);
    if (!parts.some(part => part.kind === 'user')) return { spans: [], exact: true };
    const candidates = [...names, current].sort((a, b) => b.length - a.length);
    const spans = slotSpans(text, parts, candidates);
    if (spans) return { spans: spans.filter(([start, end]) => text.slice(start, end) !== current), exact: true };
    if (parts.some(part => part.kind === 'any' || (part.kind === 'text' && part.value.includes('{{')))) {
        return { spans: [], exact: true };
    }
    const filled = parts.map(part => (part.kind === 'user' ? '{{user}}' : part.value)).join('');
    return { spans: countedPositions(text, filled, names), exact: false };
}

function replaceUserName(text, oldNames, newName, template, charName) {
    const source = String(text ?? '');
    const current = String(newName ?? '').trim();
    if (!source || !current) return source;
    const names = cleanNames(oldNames, current);
    if (!names.length) return source;
    const character = String(charName ?? '').trim();
    const { spans, exact } = stalePositions(source, template, names, current, character);
    // A found name inside the current one ("Al" in "Alice") is not stale; an exact slot holds a
    // whole name, so it is replaced even when it contains the current one ("Ann Lee" to "Ann").
    const keep = exact ? [] : occurrences(source, [current]);
    const targets = spans.filter(span => !overlaps(span, keep));
    if (!targets.length) return source;
    let out = '';
    let cursor = 0;
    for (const [start, end] of targets) {
        out += source.slice(cursor, start) + current;
        cursor = end;
    }
    return out + source.slice(cursor);
}

// Whether message `index` is a greeting the user has not answered yet.
export function greetingNeedsUserSync(chat, index) {
    if (!Array.isArray(chat) || Number(index) !== 0) return false;
    const first = chat[0];
    if (!first || first.is_user || first.is_system) return false;
    return !chat.some(message => message && message.is_user && !message.is_system);
}

// replaceUserName over the greeting and its swipes; templates are the card's greetings in swipe
// order, charName the character's name. Answers whether anything changed.
export function syncGreetingUser(message, oldNames, newName, templates, charName) {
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
            const next = replaceUserName(swipe, oldNames, newName, pick(i), charName);
            if (next !== swipe) changed = true;
            return next;
        });
    }
    if (typeof message.mes === 'string') {
        const index = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
        if (!skip(index)) {
            const next = replaceUserName(message.mes, oldNames, newName, pick(index), charName);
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

/* The side-effecting entry point: rewrites, redraws and saves the greeting. Group chats are left
   to SillyTavern, which reloads them on a persona change. names.broad (every persona name) needs
   the card's templates; without them only names.narrow, the names it can hold. */
export function syncGreetingInContext(ctx, names = {}) {
    const chat = ctx?.chat;
    if (!greetingNeedsUserSync(chat, 0)) return false;
    if (ctx.groupId !== undefined && ctx.groupId !== null && ctx.groupId !== '') return false;
    const current = typeof ctx.name1 === 'string' ? ctx.name1 : '';
    if (!current) return false;
    const card = Array.isArray(ctx.characters) ? ctx.characters[Number(ctx.characterId)] : null;
    const message = chat[0];
    const templates = card ? cardGreetings(card, message) : null;
    const oldNames = templates ? (names.broad ?? []) : (names.narrow ?? []);
    const charName = typeof ctx.name2 === 'string' ? ctx.name2 : '';
    if (!syncGreetingUser(message, oldNames, current, templates, charName)) return false;
    try { ctx.updateMessageBlock?.(0, message); } catch { /* the data is right; the next draw shows it */ }
    // saveChat is async, so its rejection needs a catch of its own.
    try {
        Promise.resolve(ctx.saveChat?.()).catch(() => { /* saved with the next message */ });
    } catch { /* saved with the next message */ }
    return true;
}
