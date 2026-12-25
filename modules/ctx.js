// Which persona is active. getContext() has no user_avatar, so this is a fallback chain.
import { MODULE_NAME } from './store.js';

// The only getContext() caller. Its result copies name1, chat and characterId by value and its
// chatMetadata is replaced on chat change, so call at the point of use and never keep it.
export function freshContext() {
    return globalThis.SillyTavern?.getContext?.() ?? null;
}

export function saveSettings() {
    freshContext()?.saveSettingsDebounced?.();
}

// Saves and waits until SillyTavern says the settings are on the server, three seconds at most.
const SETTINGS_WAIT_MS = 3000;
export function settingsSaved() {
    const ctx = freshContext();
    const type = ctx?.event_types?.SETTINGS_UPDATED;
    saveSettings();
    if (!type || typeof ctx.eventSource?.removeListener !== 'function') return Promise.resolve();
    return new Promise(resolve => {
        const done = () => {
            clearTimeout(timer);
            ctx.eventSource.removeListener(type, done);
            resolve();
        };
        const timer = setTimeout(done, SETTINGS_WAIT_MS);
        ctx.eventSource.on(type, done);
    });
}

/* A chat's file as the server has it now, in messages, or null where that cannot be told. */
const CHAT_READ_WAIT_MS = 5000;
async function storedChat(ctx) {
    const character = ctx.characters?.[Number(ctx.characterId)];
    const [url, body] = ctx.groupId ? ['/api/chats/group/get', { id: ctx.chatId }]
        : ['/api/chats/get', { ch_name: character?.name, file_name: ctx.chatId, avatar_url: character?.avatar }];
    try {
        const res = await fetch(url, {
            method: 'POST', cache: 'no-cache', headers: ctx.getRequestHeaders(), body: JSON.stringify(body),
            signal: globalThis.AbortSignal?.timeout?.(CHAT_READ_WAIT_MS),
        });
        const lines = res.ok ? await res.json() : null;
        return Array.isArray(lines) ? lines.filter(line => typeof line?.mes === 'string') : null;
    } catch { return null; }
}

/* A page left open while the chat went on somewhere else, a phone say, still shows it as it was, and SillyTavern's
   save writes the whole chat: a version tapped there took the messages written since out of the file, and put back
   what was deleted or corrected. A file that only ends sooner than the page's chat lacks what is yet to be saved. */
async function wentOnElsewhere(ctx) {
    const stored = await storedChat(ctx);
    const now = freshContext();
    // Another chat opened meanwhile: SillyTavern keeps them all in one array.
    const chat = now?.chatId === ctx.chatId ? now.chat : null;
    if (!stored?.length || !chat) return false;
    // Before the user's first message stand greetings, which are changed here too (greeting.js).
    const begun = chat.findIndex(message => message?.is_user);
    return stored.length > chat.length || (begun !== -1 && stored.some((line, at) => at >= begun && line.mes !== chat[at]?.mes));
}

// When the open chat was last loaded, sent to or saved on this page (index.js). Asked about after some seconds without,
// and always once the page was left and looked at again: a phone is picked up and put down in that time.
const CHAT_KNOWN_MS = 5000;
let chatKnownAt = 0;
export function noteChatKnown() { chatKnownAt = Date.now(); removed = false; }
export function doubtChat() { chatKnownAt = 0; }

// Tells the user why a change is not in the chat's file (quickbar.js, which has the toasts): the page is 'behind', or the
// chat was 'left' before the server answered.
let tellUnsaved = null;
export function onChatUnsaved(tell) { tellUnsaved = tell; }

/* What SillyTavern saves the chat for (index.js): the page has it as the server does. But a reply it takes off the page to
   make anew stays in the file until the new one is there. With that refused, or stopped before its first word, it comes
   back as the chat is opened again, and a save of ours took it away. So with a message gone from the page (removed) the
   server is asked, and what was changed goes with SillyTavern's next save. */
let removed = false;
export function noteChatEvent(event) {
    noteChatKnown();
    if (event !== 'MESSAGE_DELETED') return;
    removed = true;
    doubtChat();
}

// The messages of the open chat, as far as a save can miss some.
const messagesNow = ctx => JSON.stringify([ctx?.chatId ?? null, ctx?.chat?.length ?? 0, ctx?.chat?.at?.(-1)?.mes ?? '']);

/* The open chat's file saved at once: SillyTavern drops a save still waiting when another chat is opened, and a
   version put on in the second before was not kept. One at a time, as it also gives up on a save that waits
   for another over a second: what changes meanwhile goes with the next one. Behind a save of its own it gives up
   without a word, so one that took just that second is asked for again, a few times. The other way round its save of a
   message sent behind ours gives up the same way, and the message was in no file: with more in the chat than was saved, it
   is saved again. A save can hang (a chat that failed to load), so the wait for it ends. */
const CHAT_SAVE_WAIT_MS = 15000;
const GAVE_UP_MS = [1000, 1300];
const CHAT_SAVE_TRIES = 3;
const REPLY_LOOK_MS = 1000;
let chatSaving = false;
// Which chat a save was asked for meanwhile ({ chatId }), or null.
let chatChanged = null;

/* Only on builds that refuse a save asked for another chat or while one loads: 1.20 on, the ones with
   ctx.isGenerating. Before, a save asked for just before another chat was opened wrote that one's file empty. */
const savesAtOnce = ctx => typeof ctx?.saveMetadata === 'function' && typeof ctx.isGenerating === 'function';
const chatDoubted = () => Date.now() - chatKnownAt > CHAT_KNOWN_MS;

export function saveChatNow(ctx, tries = CHAT_SAVE_TRIES) {
    if (!savesAtOnce(ctx)) { ctx.saveMetadataDebounced?.(); return; }
    if (chatSaving) { chatChanged = { chatId: ctx.chatId }; return; }
    chatSaving = true;
    // While a reply is on its way the page's chat is not the file's (one made anew, one growing). SillyTavern opens no
    // other chat until it is there, and then writes this one, with what was changed here.
    if (ctx.isGenerating()) { setTimeout(() => endTurn(ctx, tries), REPLY_LOOK_MS); return; }
    if (chatDoubted()) { askServer(ctx, tries); return; }
    const asked = performance.now();
    const held = messagesNow(ctx);
    const saved = Promise.resolve(ctx.saveMetadata()).then(() => { if (!removed) noteChatKnown(); }).catch(e => console.warn(`[${MODULE_NAME}] chat save failed`, e));
    void Promise.race([saved, new Promise(resolve => setTimeout(resolve, CHAT_SAVE_WAIT_MS))]).then(() => {
        const took = performance.now() - asked;
        const grown = took >= GAVE_UP_MS[0] && messagesNow(freshContext()) !== held;
        endTurn(ctx, grown ? CHAT_SAVE_TRIES : took >= GAVE_UP_MS[0] && took < GAVE_UP_MS[1] ? tries - 1 : 0);
    });
}

// What one save, or the wait before it, leaves to do: the chat it was for again (tries over 0), or the one asked for meanwhile.
function endTurn(ctx, tries) {
    const changed = chatChanged;
    chatSaving = false;
    chatChanged = null;
    const now = freshContext();
    if (!now) return;
    if (changed && changed.chatId === now.chatId) saveChatNow(now);
    else if (tries > 0 && now.chatId === ctx.chatId) saveChatNow(now, tries);
}

// tries: 0 where nothing is to be saved yet (askAhead), and then nothing is said either.
function askServer(ctx, tries) {
    const gone = removed;
    void wentOnElsewhere(ctx).then(behind => {
        const open = freshContext()?.chatId;
        const due = [tries > 0 ? ctx : null, chatChanged].filter(Boolean);
        if (behind) { chatSaving = false; chatChanged = null; } else { noteChatKnown(); endTurn(ctx, tries); }
        if (behind ? due.length && !gone && !removed : due.some(was => was.chatId !== open)) tellUnsaved?.(behind ? 'behind' : 'left');
    });
}

/* As a screen of ours opens, so the answer is there before a change is made: with the question still under way, another
   chat opened right after the change left it out of the file. */
export function askAhead() {
    const ctx = freshContext();
    if (!ctx?.chatId || chatSaving || !savesAtOnce(ctx) || ctx.isGenerating() || !chatDoubted()) return;
    chatSaving = true;
    askServer(ctx, 0);
}

// A direct source need only name a persona SillyTavern has: its list name may differ from name1 on
// purpose.
function namesAKnownPersona(candidate, personas) {
    return !!candidate && Object.hasOwn(personas ?? {}, candidate);
}

// SillyTavern fills name1 from the active persona, so a candidate registered under another name is
// not it.
function satisfiesInvariant(candidate, name1, personas) {
    return namesAKnownPersona(candidate, personas) && personas[candidate] === name1;
}

// The sources that name an avatar directly instead of deducing it from name1.
const DIRECT = new Set(['precise', 'dom']);

export function findDuplicateNames(personas) {
    // A Set, not a truthiness test, so duplicate empty names are reported too.
    const seen = new Set();
    const dupes = new Set();
    for (const name of Object.values(personas ?? {})) {
        if (seen.has(name)) dupes.add(name); else seen.add(name);
    }
    return [...dupes];
}

export function resolveAvatar({ preciseAvatar, domAvatar, lockedAvatar, name1, personas }) {
    const p = personas ?? {};
    const matches = Object.keys(p).filter(k => p[k] === name1);
    // While name1 is duplicated only a direct source can tell the personas apart; the rest stay
    // ambiguous, which blocks writes rather than guessing.
    const duplicated = matches.length > 1;
    const settle = (avatar, source) => ({ avatar, source, ambiguous: duplicated && !DIRECT.has(source) });

    if (namesAKnownPersona(preciseAvatar, p)) return settle(preciseAvatar, 'precise');
    if (namesAKnownPersona(domAvatar, p)) return settle(domAvatar, 'dom');
    if (satisfiesInvariant(lockedAvatar, name1, p)) return settle(lockedAvatar, 'lock');

    if (matches.length === 1) return settle(matches[0], 'name');
    return settle(null, 'none');
}

/* personas.js exports user_avatar (the active persona's file). Its path relative to this module
   differs between builds, so each candidate is tried. */
const PRECISE_PATHS = Object.freeze([
    '../../../../personas.js',
    '../../../personas.js',
    '../../../../../personas.js',
]);

// Which path answered, for the settings diagnostics.
let precisePath = null;

export function getPrecisePath() { return precisePath; }

export async function loadPreciseApi() {
    // Never load-bearing: SillyTavern internals can change at any time, so callers cope with null
    // and resolveAvatar falls back to names.
    for (const path of PRECISE_PATHS) {
        try {
            const mod = await import(/* webpackIgnore: true */ path);
            if (mod && typeof mod.user_avatar === 'string') {
                precisePath = path;
                return mod;
            }
        } catch { /* the next candidate */ }
    }
    precisePath = null;
    return null;
}

/* The import-free route: the tile SillyTavern marks current in #user_avatar_block. The class has
   changed between versions, so a marker counts only when it matches exactly one persona. */
const SELECTED_MARKERS = Object.freeze([
    '.selected', '.is-selected', '.active', '[data-selected="true"]', '[aria-selected="true"]',
]);

// SillyTavern's persona tiles, or null when the list is not on the page. A tile and the picture in it
// both carry the persona's file name.
function avatarTiles(doc) {
    const block = doc?.getElementById?.('user_avatar_block');
    if (!block?.querySelectorAll) return null;
    try { return [...block.querySelectorAll('[data-avatar-id]')]; } catch { return []; }
}

export function selectedAvatarFromDom(doc) {
    const items = avatarTiles(doc);
    if (!items?.length) return null;
    for (const marker of SELECTED_MARKERS) {
        let hits;
        try {
            // The mark can sit on the tile itself or on something wrapping it.
            hits = items.filter(node => node.matches?.(marker) || node.closest?.(marker));
        } catch { continue; }
        const ids = new Set(hits.map(avatarIdOf));
        const [id] = ids;
        if (ids.size === 1 && id) return id;
    }
    return null;
}

const avatarIdOf = node => node.getAttribute?.('data-avatar-id') ?? '';

/* SillyTavern redraws its persona screen for changes made there and on a switch, so a change of ours is
   shown on it here: for the persona in use the description box and the controls under it (api: its
   personas.js, see loadPreciseApi), and the persona's own tile in the list. */
export function paintPersonaScreen(doc, ctx, avatarId, { active, api }) {
    const pu = ctx?.powerUserSettings;
    if (!pu || !doc) return;
    if (active) {
        const box = doc.getElementById?.('persona_description');
        if (box) box.value = pu.persona_description ?? '';
        if (typeof api?.setPersonaDescription === 'function') api.setPersonaDescription();
    }
    const tile = avatarTiles(doc)?.find(node => avatarIdOf(node) === avatarId && node.querySelector?.('.ch_name'));
    if (!tile) return;
    tile.querySelector('.ch_name').textContent = pu.personas?.[avatarId] ?? '';
    const text = pu.persona_descriptions?.[avatarId]?.description ?? '';
    const line = tile.querySelector('.ch_description');
    if (!line) return;
    line.textContent = text || (doc.getElementById('user_avatar_block').getAttribute('no_desc_text') ?? '');
    line.classList.toggle('text_muted', !text);
}

/* Settings diagnostics (phones have no console): the tiles' class names show which marker
   SELECTED_MARKERS misses. */
export function avatarBlockReport(doc) {
    const items = avatarTiles(doc);
    if (!items) return { found: false, count: 0, classes: [] };
    const classes = [];
    for (const node of items) {
        const name = String(node.className ?? '').trim();
        if (name && !classes.includes(name)) classes.push(name);
    }
    return { found: true, count: new Set(items.map(avatarIdOf)).size, classes };
}
