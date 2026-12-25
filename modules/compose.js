// Composes items into one description and writes it into SillyTavern. The prompt reads only the
// singular persona_description, so for the active persona both it and the persona_descriptions map
// are written.
import { textSignature, liveVariant, findSection, findVariant, linesOf, lineKey, oneLine } from './store.js';
import { sameText } from './classify.js';

// The fingerprint compared against. A pre-schema-2 lastComposed copy is gone by here (store.js migrate).
export function baselineSignature(persona) {
    if (typeof persona?.composedSig === 'string') return persona.composedSig;
    return textSignature('');
}

export function markComposed(persona, text, composed = compose(persona).text) {
    persona.composedSig = textSignature(text);
    /* A text taken in from SillyTavern's box stays as typed, which can differ from what the items compose to
       (a blank line, a title left standing). composedAs then says what they composed to, or the next
       save, whatever it was, read that difference as a change of theirs. */
    const own = textSignature(composed);
    if (own === persona.composedSig) delete persona.composedAs;
    else persona.composedAs = own;
    // Any write, 가져오기 or 되돌리기 settles what an import left open.
    delete persona.absorbHoldSig;
}

// Whether the items compose to what they did when SillyTavern last had their text.
export function composesAsBefore(persona) {
    const now = textSignature(compose(persona).text);
    return now === baselineSignature(persona) || now === persona?.composedAs;
}

/* A settings import makes records differ from SillyTavern's text without anyone editing its
   box. Each such record keeps that text's signature (absorbHoldSig, stored, so a reload keeps
   it), and the automatic pass leaves the imported bodies alone while the box still holds that
   text (state.js autoAbsorbOutside). The bodies are compared, not the record's own note of what it
   last wrote: a body changed by hand in the file leaves that note as it was. descriptions is
   persona_descriptions; answers how many records are held. */
export function holdImportedAbsorb(root, descriptions) {
    let held = 0;
    for (const [avatarId, persona] of Object.entries(root?.personas ?? {})) {
        if (!persona || typeof persona !== 'object') continue;
        delete persona.absorbHoldSig;
        if (!descriptions || !Object.hasOwn(descriptions, avatarId) || !descriptions[avatarId]) continue;
        const text = descriptions[avatarId].description ?? '';
        if (saysTheSame(persona, text)) { markComposed(persona, text); continue; }
        const sig = textSignature(text);
        // The text counts as an outside edit only while it differs from what was last written.
        if (sig === baselineSignature(persona)) markComposed(persona, compose(persona).text);
        persona.absorbHoldSig = sig;
        held += 1;
    }
    return held;
}

/* The 'own' format keeps an adopted description's title pattern: template.open is the title line
   with {name} (### {name}), template.close an optional closing line. An unreadable template
   prints the markdown title, never nothing. */
export function validTemplate(template) {
    return !!template && typeof template.open === 'string' && template.open.includes('{name}')
        && (template.close === undefined || typeof template.close === 'string');
}

const fill = (pattern, name) => String(pattern ?? '').split('{name}').join(name);

// A name stored with a line break in it (typed before 0.6.1) broke its title in two, and no edit in
// SillyTavern's box could be divided along it.
const titleOf = name => (/[\r\n]/.test(name) ? oneLine(name) : name);

/* Items printed without a title line: an own-format preamble or the whole-text item. Bare only
   while no filled item is printed above (joinBlocks): under another item's title its text would
   read as that item's, and the edit made in SillyTavern's box could not be divided. */
function untitledIds(persona) {
    return new Set((persona?.sections ?? []).filter(section => section?.untitled === true).map(section => section.id));
}

// The title line for a section, or '' when the format adds none. Exported so screens
// showing the composed text share the prompt's rule.
export function headingLine(format, name, template) {
    const title = titleOf(name);
    if (format === 'plain') return `${title}:`;
    if (format === 'markdown') return `## ${title}`;
    if (format === 'own') return validTemplate(template) ? fill(template.open, title) : `## ${title}`;
    return '';
}

// The line that closes a block, for the own format only.
function closingLine(format, name, template) {
    if (format !== 'own' || !validTemplate(template) || !template.close) return '';
    return fill(template.close, titleOf(name));
}

// The one join rule for every renderer and the write. An empty body contributes nothing,
// heading included; an untitled part (text before the first own-format title) prints alone,
// when it is printed first.
function joinBlocks(persona, parts) {
    const format = persona?.headingFormat;
    const template = persona?.headingTemplate;
    const out = [];
    for (const part of parts) {
        const body = (part?.text ?? '').trim();
        if (!body) continue;
        const name = part?.name ?? '';
        const bare = part?.untitled && !out.length;
        const head = bare ? '' : headingLine(format, name, template);
        const close = bare ? '' : closingLine(format, name, template);
        out.push([head, body, close].filter(Boolean).join('\n'));
    }
    return out.join('\n\n');
}

// SillyTavern's prompt placement on persona_descriptions[avatar]. Position is its enum, kept as an
// opaque number: a mismatched label is visible, an invented mapping would silently move the
// description in the prompt.
export function readPlacement(ctx, avatarId) {
    const d = ctx?.powerUserSettings?.persona_descriptions?.[avatarId];
    if (!d) return null;
    return {
        position: d.position ?? null,
        depth: typeof d.depth === 'number' ? d.depth : null,
        role: d.role ?? null,
        lorebook: d.lorebook ?? '',
    };
}

// Writes only the keys given, plus the active persona's singular mirrors. activeAvatar
// comes from state.js (a name lookup can miss); omitted, only the map entry is written.
export function writePlacement(ctx, avatarId, patch, activeAvatar = null) {
    const pu = ctx?.powerUserSettings;
    if (!pu) return false;
    const d = pu.persona_descriptions?.[avatarId];
    if (!d) return false;
    const active = !!avatarId && avatarId === activeAvatar;
    // World info reads the singular lorebook key too, which SillyTavern mirrors the same way.
    for (const key of ['position', 'depth', 'role', 'lorebook']) {
        if (!Object.hasOwn(patch, key)) continue;
        d[key] = patch[key];
        if (active) pu[`persona_description_${key}`] = patch[key];
    }
    return true;
}

export function compose(persona) {
    return composePicked(persona, persona?.activePicks);
}

/* Dividing an edited description back into its items. SillyTavern's own persona box and the
   full-text screen's joined view both come through divide(). */

/* An item as the division sees it. head and close are the lines printed around the body ('' for
   none); filled says the body is printed at all. below: a filled item comes before it, so an
   untitled one has its title too (joinBlocks). */
function divisible(persona, section, text, below = false) {
    const name = section?.name ?? '';
    const untitled = section?.untitled === true && !below;
    const body = String(text ?? '');
    return {
        sectionId: section?.id,
        name,
        text: body,
        filled: !!body.trim(),
        head: untitled ? '' : lineKey(headingLine(persona?.headingFormat, name, persona?.headingTemplate)),
        close: untitled ? '' : lineKey(closingLine(persona?.headingFormat, name, persona?.headingTemplate)),
    };
}

/* What a line counts for when an edited text is lined up with the one it was made from. A title
   counts more than all the lines around it, so it is found wherever its item's lines were moved to.
   The title of an empty item is not printed; it is lined up only where a filled item has the same
   name, to tell the two apart by their order. */
const WEIGHT = Object.freeze({ head: 100_000, close: 5, body: 4, emptyHead: 1 });
// A body's own line that reads like a title, still between the two lines it stood between.
const IN_PLACE = 1000;

// The lines a description is made of, blank ones aside, each with its item and its role there.
function partsOf(items) {
    const printed = new Set(items.filter(item => item.filled).map(item => item.head));
    const parts = [];
    for (const [item, { head, close, text, filled }] of items.entries()) {
        const add = (role, line) => { if (line.trim()) parts.push({ item, role, line: lineKey(line), at: -1 }); };
        if (!filled) {
            if (printed.has(head)) add('emptyHead', head);
            continue;
        }
        add('head', head);
        for (const line of linesOf(text)) add('body', line);
        add('close', close);
    }
    return parts;
}

// The size of the table lineUp may build; over it only the title and closing lines are lined up.
const MAX_CELLS = 4_000_000;

/* Lines the edited text (its lineKeys) up with the one it was made from, as a line diff does: every
   part gets the index of its line (at), or stays -1 when the line is gone. So a body's own line that
   reads like a title keeps its role, whatever was typed around it. */
function lineUp(parts, keys) {
    const count = new Map();
    const titles = new Set();
    for (const { line, role } of parts) {
        count.set(line, (count.get(line) ?? 0) + 1);
        if (role !== 'body') titles.add(line);
    }
    const typed = [...keys.entries()].filter(([, key]) => key.trim());
    let right = typed.map(([at, line], i) => ({ line, at, before: typed[i - 1]?.[1], after: typed[i + 1]?.[1] }))
        .filter(entry => count.has(entry.line));
    const inPlace = new Map(parts.map((part, i) => [part, { before: parts[i - 1]?.line, after: parts[i + 1]?.line }]));
    const weigh = (part, entry) => {
        const { before, after } = inPlace.get(part);
        return part.role === 'body' && titles.has(part.line) && before === entry.before && after === entry.after
            ? IN_PLACE : WEIGHT[part.role];
    };
    const present = new Set(right.map(entry => entry.line));
    let left = parts.filter(part => present.has(part.line));
    // The same beginning and end need no table, up to a line that is a title in one place and
    // something else in another.
    const meets = (part, entry) => part.line === entry.line && (count.get(part.line) === 1 || !titles.has(part.line));
    let from = 0;
    while (from < left.length && from < right.length && meets(left[from], right[from])) { left[from].at = right[from].at; from++; }
    let end = 0;
    while (left.length - end > from && right.length - end > from && meets(left.at(-1 - end), right.at(-1 - end))) {
        left.at(-1 - end).at = right.at(-1 - end).at;
        end++;
    }
    left = left.slice(from, left.length - end);
    right = right.slice(from, right.length - end);
    if (left.length * right.length > MAX_CELLS) {
        left = left.filter(part => titles.has(part.line));
        right = right.filter(entry => titles.has(entry.line));
        if (left.length * right.length > MAX_CELLS) return;
    }
    const width = right.length + 1;
    // best[i * width + j]: the most the parts from i and the lines from j can count for together.
    const best = new Uint32Array((left.length + 1) * width);
    for (let i = left.length - 1; i >= 0; i--) {
        for (let j = right.length - 1; j >= 0; j--) {
            const skipped = Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
            best[i * width + j] = left[i].line === right[j].line
                ? Math.max(skipped, weigh(left[i], right[j]) + best[(i + 1) * width + j + 1]) : skipped;
        }
    }
    // Where two ways count the same, the later part gets the earlier line: a title keeps the body
    // under it when a line reading like it was moved past it.
    for (let i = 0, j = 0; i < left.length && j < right.length;) {
        const here = best[i * width + j];
        if (best[(i + 1) * width + j] === here) i++;
        else if (left[i].line === right[j].line && weigh(left[i], right[j]) + best[(i + 1) * width + j + 1] === here) left[i++].at = right[j++].at;
        else j++;
    }
}

/* The edited text divided over its items (divisible), in their order. An item printed before must
   keep its title line; an empty one is filled by typing its title in its place. Answers
   { ok: true, texts, titles }, null for an item whose title is not there and the number of titles
   found, or { ok: false, reason, name }: 'missing', 'moved' or 'doubled' for a title line, 'stray'
   for text above the first one. index says which item a title line refused for is. */
function divide(items, text) {
    // Without a title only the first item can be told apart: it holds the text above every title.
    const refused = (reason, index) => ({ ok: false, reason, name: items[index]?.name ?? '', index });
    const headless = items.findIndex((item, index) => index > 0 && item.filled && !item.head);
    if (headless !== -1) return refused('missing', headless);
    const lines = linesOf(text);
    const keys = lines.map(lineKey);
    const parts = partsOf(items);
    lineUp(parts, keys);
    const starts = items.map(() => -1);
    // The lines that were in a body already, each with its item.
    const owners = new Map();
    for (const { item, role, at } of parts) {
        if (at === -1) continue;
        if (role === 'body') owners.set(at, item);
        else if (role !== 'close') starts[item] = at;
    }
    const free = at => !owners.has(at) && !starts.includes(at);
    const spare = head => keys.some((key, at) => key === head && free(at));
    const lost = items.findIndex((item, index) => item.filled && item.head && starts[index] === -1);
    if (lost !== -1) return refused(spare(items[lost].head) ? 'moved' : 'missing', lost);
    // The titles of empty items, typed where the item has its place.
    for (const [at, key] of keys.entries()) {
        const index = key ? items.findIndex((item, i) => item.head === key && starts[i] === -1
            && starts.every((start, other) => start === -1 || (other < i) === (start < at))) : -1;
        if (index !== -1 && free(at)) starts[index] = at;
    }
    // More lines reading like a title than there were: which of them is the title is unsure. A body's
    // own line moved elsewhere leaves their number as it was.
    for (const [index, { head }] of items.entries()) {
        if (!head || !spare(head)) continue;
        const printed = parts.filter(part => part.line === head && part.role !== 'emptyHead').length;
        const typed = items.filter((item, i) => !item.filled && item.head === head && starts[i] !== -1).length;
        if (keys.filter(key => key === head).length > printed + typed) return refused(starts[index] === -1 ? 'moved' : 'doubled', index);
    }
    const first = starts.find(at => at !== -1) ?? lines.length;
    const above = lines.slice(0, first).join('\n').trim();
    if (above && items[0]?.head) return refused('stray');
    const texts = items.map((item, index) => {
        const isOwn = at => owners.get(at) === index;
        if (index === 0 && !item.head) return bodyOf(item, lines, 0, first, isOwn);
        if (starts[index] === -1) return null;
        const next = starts.slice(index + 1).find(at => at !== -1) ?? lines.length;
        return bodyOf(item, lines, starts[index] + 1, next, isOwn);
    });
    return { ok: true, texts, titles: starts.filter(at => at !== -1).length };
}

/* An item's body among the lines from one index to another, without its closing line: the last one
   reading so that is not the body's own. Text typed after the closing line belongs to the item as
   well, and so does text typed on it: a tap below the last line puts the cursor right behind the tag, which
   went into the body and was printed twice from then on.
   A body that came back unchanged keeps its stored text, outer blanks included. */
function bodyOf(item, lines, from, to, isOwn) {
    const close = item.close.trim();
    const kept = lines.slice(from, to);
    const last = test => (close ? kept.findLastIndex((line, at) => !isOwn(from + at) && test(line)) : -1);
    const whole = last(line => line.trim() === close);
    const on = whole === -1 ? last(line => line.includes(close)) : whole;
    if (on !== -1) {
        const at = kept[on].lastIndexOf(close);
        kept.splice(on, 1, ...[kept[on].slice(0, at), kept[on].slice(at + close.length)].map(part => part.trim()).filter(Boolean));
    }
    const body = kept.join('\n').trim();
    return linesOf(item.text).join('\n').trim() === body ? item.text : body;
}

// The text without the item's own title line, or null when another item's title stands above it: the
// text under the two would read as one item's.
function withoutTitle(item, items, text) {
    const lines = linesOf(text);
    const keys = lines.map(lineKey);
    const parts = partsOf([item]);
    lineUp(parts, keys);
    const ownLines = new Set(parts.filter(part => part.role === 'body').map(part => part.at));
    const title = item.head ? keys.findIndex((key, at) => key === item.head && !ownLines.has(at)) : -1;
    const others = new Set(items.map(entry => entry.head).filter(Boolean));
    if (keys.some((key, at) => at < title && others.has(key))) return null;
    return lines.filter((_, at) => at !== title).join('\n');
}

/* An outside edit (SillyTavern's own persona box) mapped back onto the items without changing
   anything: { ok: true, writes: [{ sectionId, text }] } or { ok: false, reason }. The text is
   divided along the title lines, those of empty items included: an item emptied in the box keeps its
   title there, and what is typed under it next is its own. With several filled items a division
   that fails is refused: 'doubled' when a line reading like a title was added, 'noTitles' when none
   are printed, else 'noMatch'. With one filled item or none nothing is refused: what stands under no
   other title goes to that item, or to the first; all of it does where dividing would leave a text
   the next edit could not be divided from. */
export function planAbsorb(persona, text) {
    const typed = linesOf(text).map(lineKey);
    const count = (keys, head) => keys.filter(key => key === head).length;
    const items = [];
    for (const section of persona?.sections ?? []) {
        const variant = liveVariant(persona, section);
        if (!variant) continue;
        // An untitled item was printed with its title under a filled one, and the title stays in SillyTavern's
        // box when that one is emptied there: what is typed next above it is not this item's.
        const titled = divisible(persona, section, variant.text, true);
        const stands = section.untitled === true && items.length > 0 && !!titled.head
            && count(typed, titled.head) > count(linesOf(variant.text).map(lineKey), titled.head);
        items.push(stands || items.some(item => item.filled) ? titled : divisible(persona, section, variant.text));
    }
    if (!items.length) return { ok: false, reason: 'noItem' };
    const writesOf = (list, texts) => ({
        ok: true,
        writes: list.flatMap((item, index) => (texts[index] === null ? [] : [{ sectionId: item.sectionId, text: texts[index] }])),
    });
    const filled = items.filter(item => item.filled);
    // Text without a title comes first, so no empty item can stand above it. In a text that begins with the title
    // of one and holds no line of it any more, that item was taken out whole.
    if (filled.length && !filled[0].head) {
        const at = items.indexOf(filled[0]);
        const first = typed.find(key => key.trim());
        const own = new Set(linesOf(filled[0].text).map(lineKey).filter(key => key.trim()));
        const gone = filled.length === 1 || !typed.some(key => own.has(key));
        if (gone && items.slice(0, at).some(item => item.head && item.head === first)) {
            const { ok, texts } = divide(items.map((item, i) => (i === at ? { ...item, filled: false } : item)), text);
            if (ok) return writesOf(items, texts.map((body, i) => body ?? (i === at ? '' : null)));
        }
        items.splice(0, at);
    }
    if (filled.length > 1 && !headingLine(persona.headingFormat, 'x', persona.headingTemplate)) return { ok: false, reason: 'noTitles' };
    if (filled.length > 1) {
        let list = items;
        for (;;) {
            const { ok, texts, reason, index } = divide(list, text);
            if (ok) return writesOf(list, texts);
            if (list.length === filled.length) return { ok: false, reason: reason === 'doubled' ? 'doubled' : 'noMatch' };
            // An empty item's title typed out of its place is body text of the item above it.
            list = index !== undefined && !list[index].filled ? list.filter((_, i) => i !== index) : filled;
        }
    }
    // A text taken whole, title lines and all, is still that item's.
    const all = linesOf(text).join('\n').trim();
    if (filled[0]?.head && linesOf(filled[0].text).join('\n').trim() === all) return writesOf(filled, [filled[0].text]);
    const split = divide(items, text);
    if (split.ok) return writesOf(items, split.texts);
    const empty = items.map(item => ({ ...item, filled: false }));
    if (split.reason === 'missing') {
        // The one printed item removed, title and all, and other items' titles typed instead.
        const anew = divide(empty, text);
        if (anew.titles) return writesOf(items, anew.texts.map((body, index) => body ?? (items[index].filled ? '' : null)));
    }
    // Text above the title, or no title any more: the item takes it as one without a title would.
    const at = filled.length ? items.indexOf(filled[0]) : 0;
    const loose = withoutTitle(items[at], items, text);
    if (loose === null) return writesOf([items[at]], [all]);
    const bare = { ...items[at], head: '' };
    const list = [bare, ...empty.slice(at + 1)];
    const below = divide(list, loose);
    // With a second item filled, the title missing above the first would have every later edit refused.
    const again = below.ok && items.map((item, index) => {
        const body = below.texts[index - at] ?? item.text;
        return { ...item, text: body, filled: !!body.trim() };
    });
    if (again && (again.filter(item => item.filled).length < 2 || divide(again, text).ok)) return writesOf(list, below.texts);
    return writesOf([bare], divide([bare], loose).texts);
}

/* Whether a text in SillyTavern's box says what the live choices say, titles and blank lines aside:
   taking it in would change no body. */
export function saysTheSame(persona, text) {
    if (sameText(compose(persona).text, text)) return true;
    const plan = planAbsorb(persona, text);
    return plan.ok && plan.writes.every(write => {
        return (liveVariant(persona, findSection(persona, write.sectionId))?.text ?? '') === write.text;
    });
}

/* Whether the full-text screen's joined view can be divided back: every block after the first
   needs a title line to be found by. texts as in bareIds. */
export function fullTextSplittable(persona, blocks, texts) {
    const bare = bareIds(persona, blocks, texts);
    return (blocks ?? []).every((block, index) => index === 0
        || (!bare.has(block?.sectionId) && !!headingLine(persona?.headingFormat, block?.sectionName ?? '', persona?.headingTemplate)));
}

/* The blocks printed without a title line by joinBlocks' rule: untitled, with no filled block above.
   texts: working copies index-aligned with blocks (missing = the block's own text). */
export function bareIds(persona, blocks, texts) {
    const untitled = untitledIds(persona);
    const out = new Set();
    let printed = false;
    (blocks ?? []).forEach((block, index) => {
        if (!printed && untitled.has(block?.sectionId)) out.add(block.sectionId);
        const text = typeof texts?.[index] === 'string' ? texts[index] : block?.text;
        if (String(text ?? '').trim()) printed = true;
    });
    return out;
}

/* The text the joined view is typed in. An untitled item below others has its title here whatever is
   filled above it: those bodies are emptied and typed back in the same box, and the item stays its
   own only by that line. The prompt still leaves it out (joinBlocks). */
export function joinedText(persona, blocks, texts) {
    return joinBlocks(persona, joinedParts(persona, blocks, texts, 1));
}

/* The joined view, edited, divided back into its blocks (buildReplaceBlocks', empty bodies
   included). current holds the working texts the view was joined from. Untouched blocks keep their
   text. Answers { ok: true, texts } or { ok: false, reason, name } (divide). */
export function splitFullText(persona, blocks, text, current) {
    const items = joinedParts(persona, blocks, current, 1).map(part => divisible(persona, part, part.text));
    // Everything cleared, titles included: every item is emptied.
    if (!String(text ?? '').trim()) return { ok: true, texts: items.map(() => '') };
    const { ok, texts, reason, name } = divide(items, text);
    return ok ? { ok, texts: texts.map((body, index) => body ?? items[index].text) } : { ok, reason, name };
}

// Composition over any pick set, e.g. a version's own picks rather than the live ones.
export function composePicked(persona, picks) {
    const parts = [];
    const missing = [];
    for (const section of persona?.sections ?? []) {
        const variant = findVariant(persona, section.id, picks?.[section.id]);
        if (!variant) { missing.push(section.name); continue; }
        parts.push({ name: section.name, text: variant.text ?? '', untitled: section.untitled === true });
    }
    return { text: joinBlocks(persona, parts), missing };
}

// Composition over an editing screen's unsaved working copies: blocks from
// buildReplaceBlocks, texts index-aligned (missing = stored text).
export function composeFrom(persona, blocks, texts) {
    return joinBlocks(persona, joinedParts(persona, blocks, texts));
}

// bareWithin: how many of the first blocks may be without a title.
function joinedParts(persona, blocks, texts, bareWithin = Infinity) {
    const untitled = untitledIds(persona);
    return (blocks ?? []).map((block, index) => ({
        id: block?.sectionId,
        name: block?.sectionName ?? '',
        text: typeof texts?.[index] === 'string' ? texts[index] : (block?.text ?? ''),
        untitled: index < bareWithin && untitled.has(block?.sectionId),
    }));
}

function ensureDescriptor(pu, avatarId, activeAvatar) {
    if (!pu.persona_descriptions) pu.persona_descriptions = {};
    let descriptor = pu.persona_descriptions[avatarId];
    if (!descriptor) {
        // No invented values: SillyTavern falls back to its defaults for missing position, depth
        // and role. The singular settings are the persona's in use, so only that one takes them.
        descriptor = { description: '', lorebook: '', title: '' };
        for (const key of avatarId === activeAvatar ? ['position', 'depth', 'role'] : []) {
            if (pu[`persona_description_${key}`] !== undefined) descriptor[key] = pu[`persona_description_${key}`];
        }
        pu.persona_descriptions[avatarId] = descriptor;
    }
    return descriptor;
}

export function writeDescription(ctx, avatarId, persona, activeAvatar) {
    const result = compose(persona);
    const pu = ctx.powerUserSettings;

    const descriptor = ensureDescriptor(pu, avatarId, activeAvatar);
    descriptor.description = result.text;

    if (avatarId === activeAvatar) pu.persona_description = result.text;

    // Baseline before emitting, so our own event cannot read as an outside edit.
    markComposed(persona, result.text, result.text);

    ctx.saveSettingsDebounced();
    ctx.eventSource.emit(ctx.event_types.PERSONA_UPDATED, avatarId);

    return result;
}

export function hasDiverged(ctx, avatarId, persona) {
    const descriptor = ctx.powerUserSettings?.persona_descriptions?.[avatarId];
    if (!descriptor) return false;
    return textSignature(descriptor.description ?? '') !== baselineSignature(persona);
}
