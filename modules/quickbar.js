// The quick panel: one icon in #leftSendForm and a panel opened over the page. DOM code only; the
// pure half is quickbar-pure.js.
import { MODULE_NAME, getPersona, findVersion, findSection, TILE_SHAPES, VIEW_MODES, makeId, ADOPT_MODES, textSignature, retireFolderKey, oneLine } from './store.js';
import {
    getState, saveAndCompose, adopt, setAdoptMode, getPreciseApi, showInSillyTavern, getRoot, adoptFor, refresh, KEEP_DESCRIPTION_KINDS, applyAbsorb, logFor,
    writeSetting, autoAbsorbRefused, autoAbsorbAnnounced, activeNow, writableRecord,
} from './state.js';
import { freshContext, saveSettings, settingsSaved, saveChatNow, onChatUnsaved, askAhead } from './ctx.js';
import { tokensOf } from './tokens.js';
import {
    characterKey, characterName, linkedCharacters, linkedVersion, linkCharacter, linkOnly, unlinkCharacter,
    keptChatCombo, keepChatCombo, defaultVersion, namedAmong,
} from './version-link.js';
import { lockStates, locksOf, lockTypesOf, reopenPersona, usualPersona, inGroupChat, lastSender, senderOf, chosenBySillyTavern, asksWhich } from './persona-lock.js';
import { compose, planAbsorb, hasDiverged } from './compose.js';
import { addLog } from './history.js';
import { toggleMember, leaveGroups, sortEntries, SORT_KEYS } from './roster.js';
import {
    pickPersonaCommand, pickApplicable, quoteArg, COMMAND_PARSER_FLAGS, commandSafeKey, commandSafeText, describeSelection, waitFor, schedulerTurn, divergedActions,
    buildRosterView, versionApplicable, versionAlreadyApplied, NAME_LANGUAGES,
    popupVerdict, shouldSelfCorrect, POPUP_STUCK_MS, POPUP_STUCK_CHECKS, rosterVersionLine,
    pickAutoName, autoNameMayApply, nameClash, conversationLanguage, rosterWritable, chatIsOpen, switchPlan, switchLanded,
    planPersonaDelete, namesForQuestion, CREATE_WAIT_TURNS, nextVersionName, keyShadowed,
    applyVersionKeepingCombo, peekCombo, clearCombo, restoreCombo, toastRepeated,
    comboIsOn, comboIsVersion, comboApplicable, completeCombo, comboToKeep, withLeftOut, selectionSaved, rememberCombo, modifiedVersion,
    QUICK_GROUP_KEYS, QUICK_FOOT_KEYS, quickShown,
} from './quickbar-pure.js';
import { STRINGS } from './strings.js';
import {
    missingSignature, addTag, removeTag, tagsAcross, boundAsset, bindingIsExact, pictureSettled,
    renameVersionIn, duplicateVersionIn, overwriteVersionPicks, dropVersionFrom, moveVersion, addVersion,
    armUndo, peekUndo, clearUndo, undoShape, applyUndo, draftsLostTo, dropDraft, setPick, pickOptions, nameApplyUnchanged,
} from './manager-pure.js';
import { applyBoundImage, withToken, pendingImageKey, resetBackupSession } from './assets.js';
import { validCrop, writtenKey } from './framing.js';
import { itemsWithText } from './classify.js';
import { rankOf, matchRanges, srcOf, detectLanguage, pageOf, personaMatch, excerptOf } from './search-pure.js';
import {
    el, runCleanups, blockDrawerClose, isComposingKey, makeRowActivatable, checkMark,
    bannerOf as sharedBanner, frameTask, button, disable, imagePool, selectOf,
    checkRow, newGroupRow, showHost, openHost, closeHost, trackViewport, typingHold, fieldSnapshot,
    restoreField, focusMarked, track, debounced, viewportFit, typingRoom, pressedInside, pressHold, afterGesture, keepingFocus,
    copyText, asCopyIcon, holdPart, isComposingIn, lazyImg, leaveFieldByPress,
} from './dom.js';

// QuickPersona puts its own icon in the same host: ours carries the pm- prefix and is appended,
// never rewriting the host.
const BUTTON_ID = 'pm-quickbar';
const PANEL_ID = 'pm-quickbar-panel';
const BACKDROP_ID = 'pm-quickbar-backdrop';
const HOST_ID = 'pm-quickbar-host';

let mounted = false;
const cleanups = [];
const panelCleanups = [];
// Roster search, filters and page: panel-local, reset on close.
const roster = listUi();
// The avatar the open panel was drawn for. Writes are checked against it (and again in
// saveAndCompose), so a persona switch mid-panel cannot misdirect an edit.
let panelAvatar = null;
let bannerDismissed = false;
// Group edit mode and the row whose group ticks are open; panel-local, reset on open.
let editMode = false;
let expandedAvatar = null;
// Multi select has its own button: a long press on a portrait starts an Android text
// selection or image save.
let selectMode = false;
let selectedAvatars = [];
// What the persona list drew after every filter and the page cut: select-all covers this.
let rosterVisible = [];
// One redraw per frame, and none while the user is typing.
const drawTask = frameTask(() => keepingFocus(document.getElementById(PANEL_ID), drawPanel));
const drawHold = typingHold(scheduleDraw);
const drawPress = pressHold(scheduleDraw);
// The empty-item set last toasted, as a string (see reportCommit).
let lastMissing = null;
// The popup measurement: once per session. Every popup awaits the same promise.
let probePromise = null;
let popupNeedsDrop = false;

/* No handler closes over a context: each calls freshContext() when it runs, and only a
   synchronous draw passes ctx down. notify, the ask* popups and closePanel serve manager.js too. */

// The toasts just shown, so a repeat is not stacked on the one still on screen (toastRepeated).
const shownToasts = new Map();

// toastr is not guaranteed; without it the message still reaches the console.
export function notify(kind, message) {
    // The user's switch covers what merely reports; a failure or a warning is always said.
    if ((kind === 'info' || kind === 'success') && getState()?.settings?.showToasts === false) return;
    if (toastRepeated(shownToasts, kind, String(message), Date.now())) return;
    const t = globalThis.toastr;
    if (t && typeof t[kind] === 'function') { t[kind](message)?.addClass?.('pm-said'); liftToasts(); }
    else console.warn(`[${MODULE_NAME}] ${message}`);
}

// The description SillyTavern keeps for a persona in its archive (persona_descriptions), which is
// what the outside-edit check compares against.
export function archivedDescription(avatar) {
    return freshContext()?.powerUserSettings?.persona_descriptions?.[avatar]?.description ?? '';
}

// Whether the text waiting is the one a settings import left behind (compose.js
// holdImportedAbsorb), not an edit typed since.
export function importHeld(persona, avatar) {
    return typeof persona?.absorbHoldSig === 'string' && persona.absorbHoldSig === textSignature(archivedDescription(avatar));
}

/* The text [설명문 복사] takes. For the persona in use that is the prompt field itself
   (persona_description), which is what gets sent; the archive entry serves any other persona, and
   the persona in use when which one that is cannot be told. */
export function storedDescription(avatar) {
    if (!avatar) return '';
    // Asked live: our state lags a switch under way, and the field is the next persona's by then.
    const { avatar: active, ambiguous } = activeNow();
    const live = freshContext()?.powerUserSettings?.persona_description;
    if (!ambiguous && active === avatar && typeof live === 'string') return live;
    return archivedDescription(avatar);
}

/* Copies and says how it went. No state changes, so no redraw. copyText runs before the first
   await: its fallback needs the tap. */
export async function copyAndSay(text) {
    const value = typeof text === 'string' ? text : '';
    if (!value) notify('info', STRINGS.common.copyEmpty);
    else if (await copyText(value, ourOpenHost())) notify('success', STRINGS.common.copyDone([...value].length));
    else notify('error', STRINGS.common.copyFailed);
}

/* Files in and out, shared by the settings drawer and the manager. */

// How long a downloaded file's object URL is kept after the click.
const DOWNLOAD_URL_LIFE_MS = 10_000;

// Downloads JSON text as a file through a temporary anchor; false, and said, where that cannot work.
export function downloadFile(filename, text) {
    if (typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') {
        notify('error', STRINGS.common.noDownload);
        return false;
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = el('a');
    link.href = url;
    link.download = filename;
    // Blocked, or SillyTavern reads this synthetic click as a tap outside and closes its drawer.
    blockDrawerClose(link);
    // Inside our dialog while one is up: the page under it is inert.
    (ourOpenHost() ?? document.body).append(link);
    link.click();
    link.remove();
    // Revoked well after the click: Chromium starts the download asynchronously, and Firefox and
    // Safari can drop a download whose address is revoked within moments.
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* already gone */ } }, DOWNLOAD_URL_LIFE_MS);
    return true;
}

// The date in a file name: local, the day the user thinks they made it on.
export function fileStamp() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

// A picked file's text, or null once the reason is said.
export async function readPickedFile(file) {
    if (typeof file?.text !== 'function') { notify('error', STRINGS.common.noFileRead); return null; }
    try {
        return await file.text();
    } catch (e) {
        notify('error', STRINGS.common.fileReadFailed(String(e?.message ?? e)));
        return null;
    }
}

/* SillyTavern's toast container hangs off body, which our top-layer dialogs make inert. It is
   borrowed while one of our screens is up and handed back before that host is removed. */
let toastHome = null;

function toastContainer() {
    if (typeof document === 'undefined') return null;
    return document.getElementById('toast-container');
}

function liftToasts() {
    const host = ourOpenHost();
    const box = toastContainer();
    if (!host || !box || box.parentElement === host) return;
    // Over a question of SillyTavern's they stay: pulled out from there, a toast showed behind the question and
    // went with it. SillyTavern moves them down itself when the question closes.
    if (box.closest('dialog[open]:not([id^="pm-"])')) return;
    if (!toastHome) toastHome = box.parentElement ?? document.body;
    host.append(box);
}

// As a screen opens: SillyTavern's own errors (settings not saved) lay under it until one of ours was said. What went well
// before does not come along: on a phone it lay over the screen's first buttons. Another extension's notes do, as one
// can tell of work under way.
export function takeToasts() {
    askAhead();
    if (!toastContainer()) globalThis.toastr?.getContainer?.(undefined, true);
    for (const said of toastContainer()?.querySelectorAll('.toast-success, .toast-info.pm-said') ?? []) said.remove();
    liftToasts();
}

// Before any of our hosts closes; the next notify lifts the container into one still open.
export function releaseToasts() {
    const box = toastContainer();
    if (!box) return;
    const home = toastHome;
    toastHome = null;
    if (home) {
        if (box.parentElement !== home) home.append(box);
        return;
    }
    // No home recorded: SillyTavern's fixToastrForDialogs can move it into our dialog itself.
    if (box.closest?.('dialog[id^="pm-"]')) document.body.append(box);
}

/* Per-avatar cache token, bumped only when that persona's picture is replaced, so addresses stay
   stable and repaints cheap; the long-lived send-box icon still gets a new src.
   getThumbnailUrl's own timestamp argument would refetch every picture on every draw. */
const thumbBumps = new Map();

// Built once, as fillRosterList runs every frame while the user types. No sensitivity: 'base',
// so case and accents still tell names apart.
export const LIST_COLLATOR = new Intl.Collator(undefined, { numeric: true });

// A timestamp, not a counter, so no earlier session's cached address repeats.
function bumpThumbnails(avatarId) {
    if (!avatarId) return;
    const previous = thumbBumps.get(avatarId) ?? 0;
    thumbBumps.set(avatarId, Math.max(Date.now(), previous + 1));
}

/* Tells everything that draws this persona's picture, since an avatar upload emits no
   SillyTavern event; SillyTavern's own <img>s are repointed too. */
export function personaImageChanged(avatarId) {
    if (!avatarId) return;
    bumpThumbnails(avatarId);
    refreshHostImages(freshContext(), avatarId, thumbBumps.get(avatarId));
    document.dispatchEvent(new CustomEvent('pm:changed'));
}

function withoutToken(src) {
    return String(src ?? '').replace(/([?&])pmv=\d+(&|$)/, (_, lead, tail) => (tail ? lead : '')).replace(/[?&]$/, '');
}

// SillyTavern's own images of this persona, matched with our old token stripped so a second
// replacement finds what the first repointed.
function refreshHostImages(ctx, avatarId, token) {
    if (!token) return;
    let thumb = null;
    try { thumb = ctx?.getThumbnailUrl?.('persona', avatarId) ?? null; } catch { thumb = null; }
    const full = `User Avatars/${avatarId}`;
    for (const img of document.querySelectorAll('img')) {
        // Ours are painted from thumbnailUrl, with the new token, on pm:changed.
        if (img.closest('[id^="pm-"], [class*="pm-"]')) continue;
        const src = img.getAttribute('src');
        if (!src) continue;
        const bare = withoutToken(src);
        let decoded = bare;
        try { decoded = decodeURI(bare); } catch { /* compared as written */ }
        // On Firefox SillyTavern's persona list adds a time of its own (personas.js getUserAvatarBlock).
        if (bare.replace(/&t=\d+$/, '') !== thumb && !decoded.endsWith(full)) continue;
        img.setAttribute('src', withToken(bare, token));
    }
}

export function thumbnailUrl(ctx, avatarId) {
    if (!avatarId || typeof ctx?.getThumbnailUrl !== 'function') return null;
    let url;
    try {
        url = ctx.getThumbnailUrl('persona', avatarId);
    } catch { return null; }
    const bump = thumbBumps.get(avatarId);
    if (!url || !bump) return url ?? null;
    return withToken(url, bump);
}

// Every redraw goes through here: one tap fires two or three events, and one frame absorbs them.
function scheduleDraw() {
    drawTask.schedule();
}

function personaNames(ctx) {
    return ctx?.powerUserSettings?.personas ?? {};
}

/* Button */

function buildButton(host) {
    const btn = el('div', 'pm-quickbar interactable');
    btn.id = BUTTON_ID;
    btn.tabIndex = 0;
    btn.setAttribute('role', 'button');
    const img = el('img', 'pm-quickbar-img');
    img.alt = '';
    // Shown without a picture, or the icon would collapse out of the send row; SillyTavern's
    // FontAwesome draws it.
    const fallback = el('span', 'pm-quickbar-fallback fa-solid fa-user');
    fallback.setAttribute('aria-hidden', 'true');
    btn.append(img, fallback);
    host.append(btn);

    // Click only: opening on touchstart lets the synthesized click land on the new panel.
    btn.addEventListener('click', e => { e.stopPropagation(); togglePanel(); });
    btn.addEventListener('keydown', e => {
        if (isComposingKey(e)) return;
        // Stopped: SillyTavern's document keydown turns Enter on an .interactable into a click.
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); togglePanel(); }
    });
    return btn;
}

// The avatar shape as a class on a node; shared by the panel, manager and icon.
export function applyShapeClass(node) {
    if (!node) return;
    // The kept state's settings (the stored object itself): a fresh root read migrated the whole
    // tree on every draw and icon repaint.
    const shape = getState()?.settings.rosterTileShape ?? TILE_SHAPES[0];
    for (const known of TILE_SHAPES) node.classList.toggle(`pm-tileshape-${known}`, known === shape);
}

function paintButton(ctx, btn) {
    const s = getState();
    // Outside both panels, so it cannot inherit --pm-avatar-radius.
    applyShapeClass(btn);
    const img = btn.querySelector('.pm-quickbar-img');
    const avatar = s?.avatar ?? null;
    const url = thumbnailUrl(ctx, avatar);
    // Assigned only when it differs: this repaints on every pm:changed.
    const fallback = btn.querySelector('.pm-quickbar-fallback');
    if (url) {
        if (img.getAttribute('src') !== url) img.src = url;
        img.hidden = false;
        fallback.hidden = true;
    } else {
        img.removeAttribute('src');
        img.hidden = true;
        fallback.hidden = false;
    }
    const status = attentionOf(s);
    const title = describeSelection(s?.persona ?? null);
    // The send row's 28px slot has no room for a label, so the text rides on the tooltip and name,
    // with the reason for the mark (style.css draws it from data-pm-status).
    const spoken = status ? `${title} (${STRINGS.quick.statusNames[status]})` : title;
    btn.title = spoken;
    btn.setAttribute('aria-label', STRINGS.quick.iconAria(spoken));
    if (status) btn.dataset.pmStatus = status;
    else delete btn.dataset.pmStatus;
}

// What the panel would open with a warning about: writes refused (a newer build's data, or two
// personas sharing the active name), or an outside edit waiting, with the automatic pass off or
// refused. An edit the pass is about to take in is not marked.
function attentionOf(s) {
    if (!s) return null;
    if (s.readOnly) return 'readOnly';
    if (s.ambiguous) return 'ambiguous';
    if (s.diverged && (!s.settings.autoAbsorbOutside || autoAbsorbRefused(s.avatar))) return 'diverged';
    return null;
}

function syncButton() {
    const ctx = freshContext();
    const s = getState();
    const existing = document.getElementById(BUTTON_ID);
    if (s && !s.settings.showQuickBar) {
        // Only an open panel: closePanel releases the toast container, even from the manager.
        if (isPanelOpen()) closePanel();
        existing?.remove();
        return;
    }
    const host = document.getElementById('leftSendForm');
    if (!host) return;
    const btn = existing ?? buildButton(host);
    paintButton(ctx, btn);
    if (document.getElementById(PANEL_ID)) scheduleDraw();
}

/* Panel shell */

// Gap to the visible bottom edge; matches style.css, which applies until this runs.
const PANEL_GAP_PX = 12;

// A fixed element sits against the layout viewport, so the panel is lifted by the visible
// bottom's distance from the layout bottom. While typing on a touch screen the keyboard leaves
// little height, so the panel takes all of it (style.css drops the footer too), and the search its results:
// they lay under the keyboard, below what stands above the list.
let searchRaised = false;
const raiseSearch = frameTask(() => document.querySelector(`#${PANEL_ID} .pm-quickbar-rostertop`)?.scrollIntoView?.({ block: 'start' }));
const panelFit = viewportFit(PANEL_ID, (height, vv, panel) => {
    const typing = typingRoom(panel, vv, () => panelFit.schedule());
    const searching = typing && !!document.activeElement?.classList.contains('pm-search-input');
    if (searching && !searchRaised) raiseSearch.schedule();
    searchRaised = searching;
    const style = { 'max-height': `${Math.round(typing ? height - 2 * PANEL_GAP_PX : height * 0.7)}px` };
    if (vv) {
        const layout = document.documentElement?.clientHeight ?? height;
        style.bottom = `${Math.max(PANEL_GAP_PX, Math.round(layout - (vv.offsetTop + height)) + PANEL_GAP_PX)}px`;
    }
    return style;
});

function togglePanel() {
    if (document.getElementById(PANEL_ID)) closePanel();
    else openPanel();
}

// Panel-local state, cleared when the next panel opens and on teardown: a fold opened on unwritable
// data belongs to that panel, and a new panel may repeat the empty-item toast once.
function resetPanelState() {
    drawPress.reset();
    bannerDismissed = false;
    versionFold.reset();
    namesFold.reset();
    picksFold.reset();
    rosterFold.reset();
    editMode = false;
    selectMode = false;
    selectedAvatars = [];
    expandedAvatar = null;
    rosterToolsOpen = false;
    lastMissing = null;
}

// The persona list's modes, selection and search, ended while the list is switched off.
function leaveRosterModes() {
    editMode = false;
    selectMode = false;
    selectedAvatars = [];
    expandedAvatar = null;
    rosterToolsOpen = false;
    focusRosterSearch = false;
    rosterVisible = [];
    if (roster.open) Object.assign(roster, listUi());
}

function openPanel() {
    if (document.getElementById(PANEL_ID)) return;
    // A new panel element has none of the old one's inline geometry.
    panelFit.forget();
    resetPanelState();
    // A hold left from the previous panel would swallow this one's first redraw.
    drawHold.held = false;
    // SillyTavern moves to a persona a server round trip before it says so (personas.js setUserAvatar waits
    // for the greeting): opened in between, the panel showed the one before.
    if (activeNow().avatar !== (getState()?.avatar ?? null)) refresh();
    panelAvatar = getState()?.avatar ?? null;

    const backdrop = el('div', 'pm-quickbar-backdrop');
    backdrop.id = BACKDROP_ID;
    const panel = el('div', 'pm-panel pm-quickbar-panel');
    panel.id = PANEL_ID;
    blockDrawerClose(backdrop);
    blockDrawerClose(panel);
    // blockDrawerClose only stops propagation; this same-node listener still runs.
    // The second click of a double click on the icon lands here, where the panel leaves the icon uncovered
    // (no control, so dom.js isStrayTap lets it through).
    backdrop.addEventListener('click', e => { if (!(e.detail > 1)) closePanel(); });

    openHost(HOST_ID, 'pm-quickbar-host', STRINGS.quick.panelAria, [backdrop, panel], closePanel);
    takeToasts();
    drawPanel();
    panelFit.fit();
    trackViewport(panelCleanups, panelFit.schedule);
    // A field taking or losing focus changes the typing room before the keyboard moves.
    track(panelCleanups, panel, 'focusin', panelFit.schedule);
    track(panelCleanups, panel, 'focusout', panelFit.schedule);
}

/* Search, filters and paging, shared with the manager screen. */

// One list's search state: the search row, its query, the page and the filter chips, with how far their line was pushed
// aside. turned: the pager was tapped, and the page it brings starts at its first row (showPageTop).
export function listUi() {
    return { open: false, query: '', page: 1, lang: null, tags: [], turned: false, chipsLeft: 0 };
}

// Text with its match against `query` marked, drawn in the NFC form matchRanges indexes so
// decomposed names cannot skew it. Text nodes only, never innerHTML.
export function markedText(className, text, query) {
    const span = el('span', className);
    const src = srcOf(text);
    const ranges = query ? matchRanges(text, query) : [];
    if (!ranges.length) { span.textContent = src; return span; }
    let at = 0;
    for (const [from, to] of ranges) {
        if (from > at) span.append(document.createTextNode(src.slice(at, from)));
        span.append(el('mark', 'pm-mark', src.slice(from, to + 1)));
        at = to + 1;
    }
    if (at < src.length) span.append(document.createTextNode(src.slice(at)));
    return span;
}

// The search field over ui.query. Typing repaints only the list (onInput), never this field,
// so an IME composition survives.
export function searchRow(ui, onInput, placeholder = STRINGS.common.search) {
    const row = el('div', 'pm-search-row');
    const input = el('input', 'pm-search-input');
    input.type = 'search';
    input.value = ui.query;
    input.placeholder = placeholder;
    input.setAttribute('aria-label', STRINGS.common.search);
    input.autocapitalize = 'none';
    input.spellcheck = false;
    input.addEventListener('input', () => {
        ui.query = input.value;
        ui.page = 1;
        onInput();
    });
    row.append(input);
    return { row, input };
}

// Items ranked by their best-matching text; items matching nothing are dropped.
export function rankByQuery(items, query, textsOf) {
    const ranked = [];
    for (const item of items) {
        let rank = 0;
        for (const text of textsOf(item)) rank = Math.max(rank, rankOf(text, query));
        if (rank > 0) ranked.push({ item, rank });
    }
    ranked.sort((a, b) => b.rank - a.rank);
    return ranked.map(entry => entry.item);
}

/* The personas of either list a query finds (search-pure.js personaMatch), best first; each entry
   takes along why, for whyLine. */
export function searchPersonas(ctx, root, entries, query) {
    const descriptions = ctx?.powerUserSettings?.persona_descriptions ?? {};
    const found = [];
    for (const entry of entries) {
        const persona = getPersona(root, entry.avatar);
        const match = personaMatch(query, {
            name: entry.name,
            names: Object.entries(persona?.names ?? {}),
            title: descriptions[entry.avatar]?.title,
            tags: persona?.tags,
            versions: persona?.versions?.map(version => version.name),
            description: descriptions[entry.avatar]?.description,
        });
        if (match) found.push({ entry: { ...entry, why: match.why }, rank: match.rank });
    }
    return found.sort((a, b) => b.rank - a.rank).map(({ entry }) => entry);
}

// What a search found a persona by, in words; null for its name, which the row shows.
function whyWord(why) {
    if (!why) return null;
    return why.field === 'names' ? STRINGS.quick.foundName(STRINGS.common.languageNames[why.lang] ?? why.lang) : STRINGS.quick.foundIn[why.field];
}

// The row's second line saying so, the match marked, or null.
export function whyLine(why, query) {
    const word = whyWord(why);
    if (!word) return null;
    const line = el('div', 'pm-quickbar-versionline', `${word}: `);
    line.append(markedText(null, why.field === 'description' ? excerptOf(why.text, query) : why.text, query));
    return line;
}

// The title SillyTavern keeps for a persona beside its name, or null.
export function titleTag(ctx, avatar, query) {
    const title = String(ctx?.powerUserSettings?.persona_descriptions?.[avatar]?.title ?? '').trim();
    return title ? markedText('pm-quickbar-rowtitle', title, query) : null;
}

/* Language and tag chips from everything in list, with filters naming something gone dropped;
   returns it narrowed by the chips that are on. chip(label, active, onClick) draws one. */
export function filterChips(container, ui, list, { langOf, tagsOf, chip, redraw }) {
    const langs = [];
    const tags = [];
    for (const item of list) {
        const lang = langOf(item);
        if (lang && !langs.includes(lang)) langs.push(lang);
        for (const tag of tagsOf(item)) if (!tags.includes(tag)) tags.push(tag);
    }
    if (ui.lang && !langs.includes(ui.lang)) ui.lang = null;
    ui.tags = ui.tags.filter(tag => tags.includes(tag));
    if (langs.length || tags.length) {
        // On one line, as the groups are: with many tags they stood a screen high over the results.
        const row = el('div', 'pm-quickbar-chips pm-filter-chips');
        row.addEventListener('scroll', () => { ui.chipsLeft = row.scrollLeft; }, { passive: true });
        const left = ui.chipsLeft;
        if (left) requestAnimationFrame(() => { row.scrollLeft = left; });
        for (const lang of langs) {
            row.append(chip(STRINGS.common.languageNames[lang] ?? lang, ui.lang === lang, () => {
                ui.lang = ui.lang === lang ? null : lang;
                ui.page = 1;
                redraw();
            }));
        }
        for (const tag of tags) {
            row.append(chip(tag, ui.tags.includes(tag), () => {
                ui.tags = ui.tags.includes(tag) ? ui.tags.filter(t => t !== tag) : [...ui.tags, tag];
                ui.page = 1;
                redraw();
            }));
        }
        container.append(row);
    }
    let out = list;
    if (ui.lang) out = out.filter(item => langOf(item) === ui.lang);
    if (ui.tags.length) {
        out = out.filter(item => {
            const owned = tagsOf(item);
            return ui.tags.every(tag => owned.includes(tag));
        });
    }
    return out;
}

/* The one pager every paged list draws; it steps ui.page and repaints with redraw. While its list is on
   screen it stays at the bottom edge (style.css): it stood after the last row, a scroll of the whole page
   away. 처음 and 마지막 lead to the list's first and last row, from those pages too, so neither is ever off. */
export function pagerRow({ page, pages }, ui, redraw) {
    if (pages <= 1) return null;
    const row = el('div', 'pm-pager');
    row.dataset.pmPage = String(page);
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', STRINGS.common.pagerAria);
    const turn = (label, to, enabled, end = 'top') => button('pm-quickbar-btn', label, () => { ui.page = to(); ui.turned = end; redraw(); }, enabled);
    row.append(
        turn(STRINGS.common.pageFirst, () => 1, true),
        turn(STRINGS.common.pagePrev, () => Math.max(1, ui.page - 1), page > 1),
        el('span', 'pm-pager-count', STRINGS.common.pageOf(page, pages)),
        turn(STRINGS.common.pageNext, () => ui.page + 1, page < pages),
        // Past the end: pageOf holds it to the last page there is by then.
        turn(STRINGS.common.pageLast, () => Number.MAX_SAFE_INTEGER, true, 'end'));
    return row;
}

/* After a page was turned: its first row at the top of the view, clear of what stays there (the list's
   heading, the select mode's bar), or by 마지막 its last one at the bottom. It opened as far down as the page
   before had been scrolled. Nothing moves while the first row is in view. */
export function showPageTop(container, ui) {
    const scroll = ui.turned ? container.closest('.pm-scroll') : null;
    if (!scroll) return;
    const toEnd = ui.turned === 'end';
    ui.turned = false;
    if (toEnd) { container.querySelector('.pm-pager')?.previousElementSibling?.scrollIntoView({ block: 'end' }); return; }
    const stuck = scroll.querySelector('.pm-quickbar-bulk, .pm-manager-selectbar') ?? scroll.querySelector('.pm-quickbar-rostertop');
    const above = scroll.getBoundingClientRect().top + (stuck?.offsetHeight ?? 0) - container.getBoundingClientRect().top;
    if (above > 0) scroll.scrollTop -= above;
}

// Asks manager.js to open a tab (full: the edit tab's whole-description screen). The dispatch is
// synchronous, so a mounted manager has marked it handled by the time this answers; the caller
// words the failure.
export function requestManager(tab, { full = false } = {}) {
    const detail = { tab, full, handled: false };
    document.dispatchEvent(new CustomEvent('pm:open-manager', { detail }));
    return detail.handled;
}

function isPanelOpen() {
    return typeof document !== 'undefined' && !!document.getElementById(PANEL_ID);
}

export function closePanel() {
    runCleanups(panelCleanups);
    releaseToasts();
    closeHost(HOST_ID);
    document.getElementById(PANEL_ID)?.remove();
    document.getElementById(BACKDROP_ID)?.remove();
    panelFit.cancel();
    panelAvatar = null;
    Object.assign(roster, listUi());
    rosterVisible = [];
    versionToolsAt = null;
    // The groups' detached nodes and closures, kept for in-place redraws, go with the panel.
    groupNodes.clear();
    // Removing a focused input does not reliably fire blur, so the hold may never release.
    drawHold.held = false;
    // A stale queued frame would block the next scheduleDraw.
    drawTask.cancel();
    rosterListTask.cancel();
}

/* Writes */

/* Every action starts here: a persona other than the expected one stops it. Across an await,
   callers pass the avatar read before it, since a redraw re-adopts panelAvatar. Asked of the live
   context too, as the save will: writers change the record before commit, whose refusal would
   not undo it, and a persona switch under way has moved SillyTavern before our state. A held draw
   can also leave a button tapped that is disabled by now. */
function guardAvatar(expected = panelAvatar) {
    const s = getState();
    const live = activeNow();
    if (!s || s.avatar !== expected || (!live.ambiguous && live.avatar !== expected)) {
        notify('error', STRINGS.common.personaChanged);
        closePanel();
        return null;
    }
    if (rosterWritable(s) && !live.ambiguous) return s;
    notify('error', s.readOnly ? STRINGS.common.readOnly : STRINGS.quick.ambiguous(s.duplicateNames?.[0] ?? ''));
    scheduleDraw();
    return null;
}

// Asks, then acts on the persona as it stands after the answer, if the panel's persona survived
// the question. A null or false answer cancels.
async function afterAsking(ask, act) {
    const s = guardAvatar();
    if (!s?.persona) return;
    const answer = await ask(s);
    if (answer === null || answer === false) return;
    const after = guardAvatar(s.avatar);
    if (after?.persona) act(after.persona, answer, after);
}

// force defaults on for a version apply: with an outside edit pending, state.js keeps
// SillyTavern's text when the composition is unchanged, but this tap must write it.
function commit(kind, detail, { outside, force, write, avatar = panelAvatar } = {}) {
    // Any save moves on from the last delete; a delete arms its own undo after this returns.
    clearUndo(avatar);
    // Read before the save; the log line is added only once the write is accepted.
    const persona = getState()?.persona ?? null;
    const writes = write ?? !KEEP_DESCRIPTION_KINDS.has(kind);
    const result = saveAndCompose(avatar, {
        write: writes,
        outside,
        force: force ?? kind === 'version-apply',
    });
    if (!result) { notify('error', STRINGS.common.cannotSaveNow); return false; }
    if (result.ok === false) {
        notify('error', STRINGS.common.personaChangedNotSaved);
        closePanel();
        return false;
    }
    // Any other write of the description moves on from the combination a version apply replaced.
    if (kind !== 'version-apply' && writes) clearCombo(avatar);
    lastMissing = reportCommit(persona, kind, detail, result, lastMissing);
    scheduleDraw();
    return true;
}

/* The tail both screens' commits share once a save is accepted: the log line (kind null when the
   caller already logged), then what the result says. Answers the empty-item set to remember, so
   the toast fires only when it changes and an item left empty on purpose stays quiet. */
export function reportCommit(persona, kind, detail, result, lastMissing) {
    if (persona) {
        if (kind) addLog(persona, kind, detail, Date.now());
        // writeDescription already saved, so this line needs a save of its own.
        saveSettings();
    }
    if (result.keptOutside) notify('warning', STRINGS.common.outsideKept(result.keptOutside.section));
    // Only the stored copy was written; the prompt keeps the old text until reselected.
    if (result.activeUnknown) notify('warning', STRINGS.common.savedActiveUnknown);
    // A kept description emits no PERSONA_UPDATED, so the icon hears it from here.
    if (result.kept) document.dispatchEvent(new CustomEvent('pm:changed'));
    const signature = missingSignature(result.missing);
    if (signature !== lastMissing && result.missing?.length) notify('warning', STRINGS.common.emptyItems(result.missing.length));
    return signature;
}

/* SillyTavern popups */

// Our screens are top-layer modal dialogs. A SillyTavern popup drawn as a <dialog> joins the top
// layer above us; one drawn as a div sits inert under our host and its await never settles. So the
// first popup is probed: unless a foreign dialog[open] appears and stays open, our host (told apart
// by its pm- id) is closed while each popup is up.
const POPUP_PROBE_TURNS = 3;

// A sentinel, since a popup may legitimately resolve with undefined or false.
const POPUP_STUCK = Symbol('popup-stuck');

function openDialogs(ours) {
    if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return [];
    const all = [...document.querySelectorAll('dialog[open]')];
    return all.filter(node => String(node.id ?? '').startsWith('pm-') === ours);
}

// Our open host, the quick panel's or the manager's: the manager closes the panel as it opens.
function ourOpenHost() {
    return openDialogs(true).at(-1) ?? null;
}

function dropHost(host) {
    // Closing lifts the top layer's inertness so a div popup can be tapped. Toasts go
    // back to body first, or they would sit in a dialog that is no longer painted.
    releaseToasts();
    if (!host || !host.isConnected || typeof host.close !== 'function') return false;
    // Marked, so the manager's close listener can tell this close from one that
    // means the screen is gone (manager.js). That listener takes the mark off (takeDropMark):
    // the close event is queued as a task of its own, so a popup that fails at once raises the
    // host again before the event arrives, and a mark taken off in raiseHost would be gone by
    // then. A count, since a second drop can come before the first drop's event.
    markDropped(host, 1);
    try { host.close(); return true; } catch { markDropped(host, -1); return false; }
}

function markDropped(host, step) {
    const next = (Number(host.dataset.pmDropped) || 0) + step;
    if (next > 0) host.dataset.pmDropped = String(next);
    else delete host.dataset.pmDropped;
}

// For the manager's close listener: whether this close is one dropHost made, taking its mark.
export function takeDropMark(host) {
    if (!((Number(host?.dataset?.pmDropped) || 0) > 0)) return false;
    markDropped(host, -1);
    return true;
}

function raiseHost(host) {
    // Only if still in the document: the screen may have closed during the popup.
    if (!host || !host.isConnected || host.open || typeof host.showModal !== 'function') return;
    showHost(host);
}

// Waits for a popup believed to need no drop. Unanswered past POPUP_STUCK_MS with
// no foreign dialog open means the verdict was wrong: drop our host once and keep
// waiting. Checked over POPUP_STUCK_CHECKS windows, as a foreign dialog defers it.
async function awaitPopup(pending, host) {
    let timer = 0;
    let dropped = false;
    try {
        for (let check = 0; check < POPUP_STUCK_CHECKS; check++) {
            const stuck = new Promise(resolve => { timer = setTimeout(() => resolve(POPUP_STUCK), POPUP_STUCK_MS); });
            const first = await Promise.race([pending, stuck]);
            clearTimeout(timer);
            timer = 0;
            if (first !== POPUP_STUCK) return first;
            const correct = shouldSelfCorrect({
                needsDrop: popupNeedsDrop,
                foreignOpen: openDialogs(false).length > 0,
            });
            if (correct) {
                // Kept for the session, so later popups drop at once.
                popupNeedsDrop = true;
                dropped = dropHost(host);
                break;
            }
        }
        return await pending;
    } finally {
        if (timer) clearTimeout(timer);
        if (dropped) raiseHost(host);
    }
}

async function withHostDropped(host, run) {
    const dropped = dropHost(host);
    try { return await run(); }
    finally { if (dropped) raiseHost(host); }
}

// The path taken once the build is known.
async function runMeasuredPopup(start) {
    const host = ourOpenHost();
    return popupNeedsDrop ? withHostDropped(host, start) : awaitPopup(start(), host);
}

async function runPopup(start) {
    if (probePromise) {
        await probePromise;
        return runMeasuredPopup(start);
    }

    const host = ourOpenHost();
    // Dialogs already open (another extension's) must not count as the popup.
    const before = new Set(openDialogs(false));
    const pending = start();
    // A popup that fails while the probe below runs is still answered by the await after it;
    // this marks it, and keeps the rejection from being reported as unhandled meanwhile.
    let failed = false;
    Promise.resolve(pending).catch(() => { failed = true; });
    // Published before the first await, so a caller one turn behind waits for this
    // measurement instead of starting a second one.
    let measured;
    probePromise = new Promise(resolve => { measured = resolve; });
    try {
        // Several scheduler turns, so a build that renders its dialog a frame late
        // is not recorded as a div build.
        const during = new Set();
        for (let turn = 0; turn <= POPUP_PROBE_TURNS; turn++) {
            for (const dialog of openDialogs(false)) during.add(dialog);
            if (turn < POPUP_PROBE_TURNS) await new Promise(resolve => schedulerTurn(resolve));
        }
        // A failed popup drew nothing, which says nothing about the build: the next popup
        // measures again.
        if (failed) probePromise = null;
        else popupNeedsDrop = !popupVerdict({ before, during, openAtEnd: new Set(openDialogs(false)) });
    } finally {
        // Released even if the probe throws, or later popups would wait forever.
        measured();
    }

    if (!popupNeedsDrop) return awaitPopup(pending, host);
    // Applied to the popup already in flight too, or the first one would hang.
    return withHostDropped(host, () => pending);
}

// Only without callGenericPopup: a browser that blocks dialogs answers prompt with
// null and confirm with false, indistinguishable from a no, so the user is told.
function fallbackBlocked() {
    notify('info', STRINGS.common.popupBlocked);
}

/* SillyTavern's popup inserts a string with innerHTML (a name holding <...> becomes
   markup) and .popup-content collapses line breaks; a text element keeps both. */
function popupContent(message) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return message;
    const box = document.createElement('div');
    box.style.whiteSpace = 'pre-line';
    box.textContent = String(message ?? '');
    return box;
}

// A popup that throws (a SillyTavern build whose popup fails) is answered as a cancel and said,
// so the caller stops before writing instead of failing halfway.
async function popupAnswer(start) {
    leaveFieldByPress();
    questionsUp++;
    try {
        return await runPopup(start);
    } catch (e) {
        console.warn(`[${MODULE_NAME}] popup failed`, e);
        notify('error', STRINGS.common.popupFailed);
        return undefined;
    } finally { questionsUp--; }
}

// Whether a question of ours waits for its answer: the screen it was asked on must stay until then.
let questionsUp = 0;
export const questionUp = () => questionsUp > 0;

export async function askConfirm(message) {
    // POPUP_TYPE's member names are not guaranteed, so they are checked at runtime.
    const ctx = freshContext();
    if (typeof ctx?.callGenericPopup === 'function' && ctx.POPUP_TYPE?.CONFIRM !== undefined) {
        return !!(await popupAnswer(() => ctx.callGenericPopup(popupContent(message), ctx.POPUP_TYPE.CONFIRM)));
    }
    if (typeof globalThis.confirm !== 'function') { fallbackBlocked(); return false; }
    const answer = globalThis.confirm(message);
    if (!answer) fallbackBlocked();
    return !!answer;
}

// From this many options on, the list has a search field over it.
const CHOICE_SEARCH_FROM = 12;

/* The body of a popup that asks for one of a list, or (many) for any number of them: a row each, with its
   picture and a note where it has them; picked holds the places marked at first. The list scrolls by itself
   (style.css .pm-choices), as SillyTavern cuts a popup's text off at the height of the screen. Answers the
   box and marked(), the places of the rows marked now. */
function choiceBox(message, options, picked, many = false) {
    const box = el('div', 'pm-choices');
    box.append(el('div', 'pm-choices-head', message));
    const list = el('div', 'pm-choices-list');
    list.setAttribute('role', many ? 'group' : 'radiogroup');
    list.setAttribute('aria-label', message);
    const rows = options.map(({ label, image, note }, index) => {
        const row = el('label', 'pm-choices-row');
        // SillyTavern's popup takes Enter on what carries its result-control class as its OK.
        const input = el('input', 'pm-choices-mark result-control');
        input.type = many ? 'checkbox' : 'radio';
        input.name = 'pm-choices';
        input.checked = picked.has(index);
        row.append(input);
        if (image) row.append(lazyImg('pm-choices-img', image));
        const text = el('span', 'pm-choices-name', label);
        if (note) text.append(el('span', 'pm-choices-note', note));
        row.append(text);
        list.append(row);
        return { row, input, label };
    });
    // The one marked at first, or since by the user.
    let chosen = rows.find(({ input }) => input.checked);
    // A click, as a tap on the row a search has marked changes nothing; an arrow key makes one too.
    list.addEventListener('click', e => { chosen = rows.find(({ input }) => input === e.target) ?? chosen; });
    // Where the popup puts the focus as it opens, so the arrow keys move from there.
    const first = chosen ?? rows[0];
    first?.input.setAttribute('autofocus', '');
    const inView = () => rows.filter(({ row }) => !row.hidden);
    const marked = () => rows.flatMap(({ input }, index) => (input.checked ? [index] : []));
    let tell = () => {};
    if (rows.length >= CHOICE_SEARCH_FROM) {
        // Enter takes the row found, but not the ticks made so far. On a phone it is the key that puts the keyboard away:
        // SillyTavern leaves that alone in a text field only, and in a search field took it as OK.
        const search = el('input', `pm-choices-search text_pole${many ? '' : ' result-control'}`);
        search.type = 'text';
        search.enterKeyHint = 'search';
        search.placeholder = STRINGS.common.search;
        search.setAttribute('aria-label', STRINGS.common.search);
        search.addEventListener('keydown', e => {
            if (e.key === 'Enter' && !isComposingKey(e) && globalThis.matchMedia?.('(pointer: coarse)')?.matches) search.blur();
        });
        search.addEventListener('input', () => {
            const query = search.value.trim();
            for (const { row, label } of rows) row.hidden = !!query && !(rankOf(label, query) > 0);
            // OK takes the row marked, so that is one in view: the chosen one, or while a search hides it the first found.
            if (!many) {
                const next = query && (!chosen || chosen.row.hidden) ? inView()[0] : chosen;
                for (const row of rows) row.input.checked = row === next;
            }
            tell();
        });
        box.append(search);
    }
    if (many) {
        // How many are marked, those a search hides included, and all or none of the rows in view.
        const tools = el('div', 'pm-choices-tools');
        const count = el('span', 'pm-choices-count');
        const full = () => inView().length > 0 && inView().every(({ input }) => input.checked);
        const all = button('pm-choices-all menu_button', '', () => {
            const on = !full();
            for (const { input } of inView()) input.checked = on;
            tell();
        });
        tell = () => {
            count.textContent = STRINGS.quick.selectedCount(marked().length);
            all.textContent = full() ? STRINGS.quick.selectNone : STRINGS.quick.selectAll;
        };
        list.addEventListener('change', tell);
        tools.append(count, all);
        box.append(tools);
        tell();
    }
    box.append(list);
    // Once the list has a height: a marked row far down it, and that height kept while a search leaves fewer rows. The
    // popup shrank with them and stood in the middle again, and the field just tapped was somewhere else.
    const reveal = () => {
        list.style.setProperty('--pm-choices-height', `${list.offsetHeight}px`);
        if (first) list.scrollTop = first.row.offsetTop - (list.clientHeight - first.row.offsetHeight) / 2;
    };
    return { box, marked, reveal };
}

const listPopupAvailable = ctx => typeof ctx?.callGenericPopup === 'function' && ctx.POPUP_TYPE?.CONFIRM !== undefined;

// Shows a choiceBox and answers whether it was agreed to.
function agreedTo(ctx, { box, reveal }) {
    return popupAnswer(() => {
        const answer = ctx.callGenericPopup(box, ctx.POPUP_TYPE.CONFIRM, '', { okButton: STRINGS.common.choose, cancelButton: STRINGS.common.cancel });
        requestAnimationFrame(reveal);
        return answer;
    });
}

/* Any number of a known list: { label, image, note, picked } each. Answers the places of the ones marked, or null
   for a cancel. */
export async function askChoices(message, options) {
    const ctx = freshContext();
    if (!listPopupAvailable(ctx)) { fallbackBlocked(); return null; }
    const list = choiceBox(message, options, new Set(options.flatMap((option, index) => (option.picked ? [index] : []))), true);
    return (await agreedTo(ctx, list)) ? list.marked() : null;
}

/* One of a known list, by its row in a popup. options: names, or { label, image }; picked: the one marked at
   first, -1 for none. Answers by position, as two groups may share a name; -1 means cancel. Empty options are
   dropped. Without SillyTavern's popup the names stand numbered in the browser's own prompt, and the number is typed. */
async function askChoiceIndex(message, options, picked = 0) {
    const rows = (options ?? []).map(option => (typeof option === 'string' ? { label: option } : option))
        .filter(option => typeof option?.label === 'string' && option.label.length);
    if (!rows.length) return -1;
    const ctx = freshContext();
    if (listPopupAvailable(ctx)) {
        const shown = choiceBox(message, rows, new Set([picked]));
        if (!(await agreedTo(ctx, shown))) return -1;
        const [at = -1] = shown.marked();
        // Agreed with nothing marked: none was at first, or the search left no row.
        if (at === -1) notify('info', STRINGS.quick.choiceNone);
        return at;
    }
    const list = rows.map(option => option.label);
    const menu = list.map((o, i) => `${i + 1}. ${o}`).join('\n');
    const answer = await askText(`${message}\n${menu}`, picked === -1 ? '' : String(picked + 1));
    if (answer === null) return -1;
    const trimmed = String(answer).trim();
    // The exact name first: a tag literally named 3 must not be read as position 3,
    // and a bulk tag removal has no undo.
    const named = list.indexOf(trimmed);
    if (named !== -1) return named;
    const n = Number(trimmed);
    if (Number.isInteger(n) && n >= 1 && n <= list.length) return n - 1;
    // Neither: without a notice this would look like a cancel to the user.
    notify('info', STRINGS.quick.choiceNoMatch);
    return -1;
}

// askChoiceIndex answering with the name, or null. current: the name in use, marked at first; one not in the list marks
// none, as OK would put the first in its place.
export async function askChoice(message, options, current) {
    const given = options.filter(option => option.label ?? option);
    const names = given.map(option => option.label ?? option);
    const index = await askChoiceIndex(message, given, current === undefined ? 0 : names.indexOf(current));
    return index === -1 ? null : names[index];
}

// What is typed is a name, a tag or a number: one line. SillyTavern's question is a text box, where Enter
// breaks the line on a phone.
export async function askText(message, initial) {
    const ctx = freshContext();
    if (typeof ctx?.callGenericPopup === 'function' && ctx.POPUP_TYPE?.INPUT !== undefined) {
        // An offered text is marked, so typing takes its place; before, the first word went on from it.
        const value = await popupAnswer(() => ctx.callGenericPopup(popupContent(message), ctx.POPUP_TYPE.INPUT, initial ?? '',
            { onOpen: popup => popup?.mainInput?.select?.() }));
        return typeof value === 'string' ? oneLine(value) : null;
    }
    if (typeof globalThis.prompt !== 'function') { fallbackBlocked(); return null; }
    const value = globalThis.prompt(message, initial ?? '');
    if (value === null) fallbackBlocked();
    return value;
}

// What a linked character or group is called.
export const linkName = key => characterName(freshContext(), key) ?? STRINGS.manager.linkGone;

// A typed name, trimmed, or null when cancelled or blank. Only a blank confirm is told so.
export async function askName(message, initial) {
    const name = await askText(message, initial);
    if (typeof name !== 'string') return null;
    if (name.trim()) return name.trim();
    notify('info', STRINGS.common.nameRequired);
    return null;
}

/* What can be done to a persona's versions, the same on both screens, given the screen's own ways: guard() answers the state with a persona to write to, or says why not and answers nothing;
   ask(question, act) asks, then runs act(persona, answer, state) on the persona as it stands after
   the answer; commit(kind, detail) saves and answers whether the save was accepted; redraw(); wayBackSeen(): the
   way back drawn next names what was done and is in view, so no notice does (it lay over that very button).
   A version is looked up on the persona written to, never carried over: its picks on another
   persona would replace that one's variant ids and empty its text. */
export function versionActions({ guard, ask, commit: save, redraw, wayBackSeen = () => false }) {
    const uuid = () => freshContext()?.uuidv4;
    const nameOf = (persona, id) => findVersion(persona, id)?.name ?? '';
    const gone = () => { notify('error', STRINGS.manager.versionGone); redraw(); };
    return {
        // Answers whether the version went on. Its picture follows only then (the caller's, as each
        // screen knows the folder its own way): otherwise the avatar would show a combination the
        // prompt lacks, and the one pre-overwrite backup would be spent.
        apply(id, held = false) {
            const s = guard();
            if (!s?.persona) return false;
            if (!versionApplicable(s.persona, id)) { notify('error', STRINGS.common.versionNotApplicable); return false; }
            // A repeat tap on the applied version does nothing, also while its picture uploads,
            // unless an outside edit is pending: applying puts the version's text back. A tap retries
            // a picture that was not written; an automatic apply (held) does not, or a picture that
            // cannot be written would repeat the write, the log line and the warning at every chat.
            if (!hasDiverged(freshContext(), s.avatar, s.persona) && versionAlreadyApplied(s.persona, id)
                && (held || pictureSettled(s.persona, id, pendingImageKey(s.avatar)))) return false;
            const version = findVersion(s.persona, id);
            const put = () => applyVersionKeepingCombo(s.avatar, s.persona, version, () => save('version-apply', version.name ?? ''), held);
            return held ? put() : asOwnChoice(s.avatar, put);
        },
        // The unsaved combination the last apply replaced, put back. Written as a version apply,
        // forced, so an outside edit waiting is kept as a choice the same way. The picture stays.
        restorePrevious() {
            const s = guard();
            if (!s?.persona) return;
            const combo = peekCombo(s.avatar);
            if (!combo) { redraw(); return; }
            const result = restoreCombo(s.persona, combo, () => save('version-apply', combo.label), uuid());
            if (result === 'gone') { notify('warning', STRINGS.common.restoreGone); redraw(); }
            else if (result) notify('success', STRINGS.common.restoreDone);
        },
        add() {
            // The combination stays as it is: naming it is no choice of the chat's own, which would keep a version
            // linked later from it for good.
            return ask(s => askName(STRINGS.common.newVersionName, nextVersionName(s.persona)), (persona, name, { avatar }) => {
                asBefore(avatar, () => save('version-create', addVersion(persona, name, uuid(), Date.now()).name));
            });
        },
        rename(id) {
            return ask(s => askName(STRINGS.manager.versionName, nameOf(s.persona, id)), (persona, name) => {
                const version = renameVersionIn(persona, id, name, Date.now());
                if (version) save('version-rename', version.name);
                else gone();
            });
        },
        // Done at once, with a way back instead of a question before it.
        overwrite(id) {
            const s = guard();
            if (!s?.persona) return;
            // A second tap would keep the version as just written for its way back.
            if (comboIsVersion(s.persona, { versionId: id, picks: s.persona.activePicks })) { notify('info', STRINGS.manager.nothingChanged); return; }
            const before = JSON.stringify(s.persona);
            const version = overwriteVersionPicks(s.persona, id, Date.now());
            if (!version) { gone(); return; }
            if (!save('version-overwrite', version.name ?? '')) return;
            armUndo(s.avatar, STRINGS.manager.undoLabels.version(version.name ?? ''), before, undoShape(s.persona), 'overwrite');
            if (!wayBackSeen()) notify('success', STRINGS.manager.overwriteDone(version.name ?? ''));
        },
        // Answers the copy.
        duplicate(id) {
            const s = guard();
            if (!s?.persona) return null;
            const copy = duplicateVersionIn(s.persona, id, uuid(), Date.now());
            if (copy) save('version-duplicate', copy.name);
            else gone();
            return copy;
        },
        // List order only; no prompt reads it.
        move(id, delta) {
            const s = guard();
            if (s?.persona && moveVersion(s.persona, id, delta)) save('version-move', nameOf(s.persona, id));
        },
        // The character (version-link.js characterKey) whose chats put the version on, added or taken off.
        link(id, key, on) {
            const s = guard();
            if (!s?.persona) return;
            const version = findVersion(s.persona, id);
            if (!version) { gone(); return; }
            const name = linkName(key);
            const from = on ? linkCharacter(s.persona, version, key) : unlinkCharacter(s.persona, key);
            const detail = on ? STRINGS.manager.logDetails.linked : STRINGS.manager.logDetails.unlinked;
            if (!save('version-link', detail(version.name ?? '', name))) return;
            if (!on) { notify('info', STRINGS.manager.linkRemoved(name)); return; }
            if (from && from !== version) { notify('success', STRINGS.manager.linkMoved(name, from.name ?? '')); return; }
            // A link is that of the persona the chat opens with, which may be another one, or whichever wrote in it last:
            // the default one gives way to that (backToSender).
            const ctx = freshContext();
            const found = usualPersona(ctx);
            const usual = found?.type === 'default' && s.settings?.chatRemember ? null : found;
            if (usual && usual.avatar !== s.avatar) {
                notify('warning', STRINGS.manager.linkAddedOther(name, personaNames(ctx)[usual.avatar] ?? '', STRINGS.quick.lockReasons[lockKey(ctx, usual.type)]));
            } else notify('success', usual ? STRINGS.manager.linkAdded(name) : STRINGS.manager.linkAddedLoose(name));
        },
        // The same for any number of characters at once: those of keys, and no others.
        linkAll(id, keys) {
            const s = guard();
            if (!s?.persona) return;
            const version = findVersion(s.persona, id);
            if (!version) { gone(); return; }
            if (!linkOnly(s.persona, version, keys)) { notify('info', STRINGS.manager.nothingChanged); return; }
            if (save('version-link', STRINGS.manager.logDetails.linkedCount(version.name ?? '', keys.length))) notify('success', STRINGS.manager.linksSaved(keys.length));
        },
        // The version a chat opening puts on when its character has none linked (applyLinkedVersion).
        setDefault(id, on) {
            const s = guard();
            if (!s?.persona) return;
            const version = findVersion(s.persona, id);
            if (!version) { gone(); return; }
            const name = version.name ?? '';
            if (on) s.persona.defaultVersionId = id;
            else if (s.persona.defaultVersionId === id) delete s.persona.defaultVersionId;
            const said = on ? STRINGS.manager.defaultVersionOn(name) : STRINGS.manager.defaultVersionOff(name);
            if (save('version-default', said)) notify('success', said);
        },
        // A version delete never writes the description, so no outside edit is copied by it, and its
        // undo is always offered.
        remove(id) {
            return ask(s => askConfirm(STRINGS.manager.confirmDropVersion(nameOf(s.persona, id))), (persona, _, s) => {
                const before = JSON.stringify(persona);
                const name = nameOf(persona, id);
                if (!dropVersionFrom(persona, id)) { gone(); return; }
                if (save('version-delete', name)) armUndo(s.avatar, STRINGS.manager.undoLabels.version(name), before, undoShape(persona), 'version');
            });
        },
    };
}

const versions = versionActions({
    guard: () => guardAvatar(),
    ask: afterAsking,
    commit(kind, detail) {
        // The open tools go with their version: taken back, it would return with them open.
        if (kind === 'version-delete') versionToolsAt = null;
        return commit(kind, detail);
    },
    redraw: scheduleDraw,
});

function applyVersion(versionId) {
    const avatar = panelAvatar;
    if (versions.apply(versionId)) void runBoundImageFromPanel(avatar, versionId);
}

/* Versions put on with no screen open (version-link.js), for the persona in use. */

// The state, when the persona in use can be written: the cache and SillyTavern agree on it.
function inUseState() {
    const s = getState();
    const live = activeNow();
    return s?.persona && !s.readOnly && !live.ambiguous && live.avatar === s.avatar ? s : null;
}

const unseenVersions = versionActions({
    guard: inUseState,
    ask: afterAsking,
    commit: (kind, detail) => commit(kind, detail, { avatar: getState()?.avatar }),
    redraw: scheduleDraw,
});

function applyUnseen(avatar, versionId, held) {
    if (!unseenVersions.apply(versionId, held)) return false;
    void runBoundImageFromPanel(avatar, versionId);
    return true;
}

/* The chat last seen open, and the personas already looked up in it: a version picked by hand there
   stays. SillyTavern announces the same chat again on every reload. Per persona, the combination on once the
   opening pass was through: opened, which is no choice made in the chat, or own, the one the chat had kept.
   asked: whether its last sender was looked up (backToSender). on: the persona it is played with. written: the
   user's last message in it. */
let openedChat = null;

/* The chat SillyTavern last told of, its own choice of a persona for it over by then (index.js, on CHAT_CHANGED). Between
   the chat's file and that, long on a slow server, the persona of the chat before is still the one in use: a chat of the
   recent list, opened behind the character's last one, was looked at too early and kept the default persona. */
let toldChat = {};
export function noteChatTold() {
    const ctx = freshContext();
    toldChat = { id: ctx?.chatId, character: characterKey(ctx) };
    // The home screen: a chat opened from there is a new opening, also the one just left.
    if (!toldChat.character) openedChat = null;
}
const isChatTold = ctx => toldChat.id === ctx?.chatId && toldChat.character === characterKey(ctx);

// The number SillyTavern gives a chat's own data, with what tells it from its parent's; null without one.
function chatNumber(ctx) {
    const { integrity, main_chat: parent } = ctx.chatMetadata ?? {};
    return integrity ? JSON.stringify([integrity, parent ?? null, !!inGroupChat(ctx)]) : null;
}

const lastWritten = ctx => {
    const last = ctx?.chat?.findLast(message => message?.is_user);
    return last ? JSON.stringify([last.mes, last.send_date, last.force_avatar]) : '';
};
// With every message (index.js).
export function noteLastWritten() {
    const ctx = freshContext();
    if (openedChat && isChatSeen(ctx)) openedChat.written = lastWritten(ctx);
}

/* The chat seen last, loaded under a new name: followChatRename comes after that or, in older builds, not at all. The
   number alone is no proof: branches made before SillyTavern 1.20.1 share one, and are told apart by what was written. */
const isRenamed = ctx => !!openedChat?.number && openedChat.number === chatNumber(ctx) && openedChat.written === lastWritten(ctx);

// By name and character. As a renamed one only with chatRemember off, where it keeps nothing to open on: an imported copy
// is the same in all but the name.
function isOpenedChat(ctx, character) {
    if (!openedChat) return false;
    if (openedChat.id === ctx.chatId && openedChat.character === character) return true;
    return !getState()?.settings?.chatRemember && isRenamed(ctx);
}

// Brings openedChat up to the chat open now; answers its character, or null on the home screen.
function noteOpenedChat(ctx) {
    const character = characterKey(ctx);
    if (!character) { openedChat = null; return null; }
    const number = chatNumber(ctx);
    const same = isOpenedChat(ctx, character);
    const { seen, opened, own } = same ? openedChat : { seen: new Set(), opened: new Map(), own: new Map() };
    const { asked, on } = same || isRenamed(ctx) ? openedChat : { asked: false, on: null };
    openedChat = { id: ctx.chatId, character, number, written: lastWritten(ctx), seen, opened, own, asked, on };
    return character;
}

/* The persona that came on last (index.js): when, and whether it was chosen, by hand or by a command, and
   not put on by us (sentBack) or by SillyTavern. That chooses one as a chat opens, one renamed too, as it is loaded
   again, and after every delete, which it tells of first. */
let arrived = null;
let sentBack = null;
let deleteTold = 0;
const CHOSEN_ANEW_MS = 5000;
export function noteDeleteTold() { deleteTold = Date.now(); }

export function notePersonaArrived() {
    const ctx = freshContext();
    const { avatar } = activeNow();
    const bySillyTavern = (!isChatTold(ctx) || Date.now() - deleteTold < CHOSEN_ANEW_MS) && avatar === chosenBySillyTavern(ctx);
    arrived = { avatar, at: Date.now(), chosen: avatar !== sentBack && !bySillyTavern };
    sentBack = null;
    // Nobody yet, where the one in use was deleted: SillyTavern's choice is still to come, if it has one.
    if (avatar || bySillyTavern) deleteTold = 0;
    if (!openedChat || (!isChatSeen(ctx) && !isRenamed(ctx))) return;
    // The default one over the persona the chat was played with: a rename, or a delete elsewhere, is no reason for it.
    const played = openedChat.on;
    if (bySillyTavern && reopenPersona(ctx)?.type === 'default' && getState()?.settings?.chatRemember && personaDeleteRunning?.chat !== ctx.chatId
        && played !== avatar && Object.hasOwn(personaNames(ctx), played ?? '')) void bringBack(played);
    else openedChat.on = avatar;
}

const isChatSeen = ctx => openedChat?.id === ctx?.chatId && openedChat?.character === characterKey(ctx);

// The picture files known to be on the server, asked for once a session, and again for one not among them.
const filesSeen = new Set();
async function hasFile(avatar) {
    if (filesSeen.has(avatar)) return true;
    const files = await personaFiles();
    for (const file of files ?? []) filesSeen.add(file);
    return !files || files.includes(avatar);
}

/* The persona a chat is played with goes on again, and that is said. One whose picture is gone (settings restored without
   the pictures) is left: SillyTavern does not keep it, and takes the first there is at the next chat. Answers
   whether it is on. */
async function bringBack(avatar) {
    const chat = freshContext()?.chatId;
    const from = activeNow().avatar;
    const there = await hasFile(avatar);
    // Another chat opened, or another persona put on, while the server answered.
    if (!there || freshContext()?.chatId !== chat || activeNow().avatar !== from) return false;
    const name = personaNames(freshContext())[avatar];
    sentBack = avatar;
    if (!(await switchPersona(avatar, name, { quiet: true }))) return false;
    notify('info', STRINGS.quick.senderBack(name));
    return true;
}

// How long before a chat opens a persona may be chosen to be the one for it: picked first and the chat after, or by a
// script (/persona-set X | /go Y).
const CHOSEN_BEFORE_MS = 15000;

/* Once per opening: the persona that sent the chat's last message goes on. SillyTavern leaves on whichever was used last,
   and an older chat went on as another one's persona without a word. A lock to the chat or the character comes
   first, and so does a persona or a version put on in the chat since it opened, or a persona chosen just before.
   Answers the switch where one was begun, the opening pass behind it. */
function backToSender(ctx, avatar) {
    if (openedChat.asked) return null;
    openedChat.asked = true;
    const usual = reopenPersona(ctx);
    // SillyTavern's own question, with several personas locked to the character, is answered by then.
    if (!getState()?.settings?.chatRemember || openedChat.seen.has(avatar) || (usual ? usual.type !== 'default' : asksWhich(ctx))) return null;
    if (arrived?.avatar === avatar && arrived.chosen && Date.now() - arrived.at < CHOSEN_BEFORE_MS) return null;
    const sender = lastSender(ctx, getRoot()?.personas);
    return !sender || sender === avatar ? null : bringBack(sender).then(applyLinkedVersion);
}

/* Whether the data open now is surely another chat's than the one seen last. The same number under another name is
   that of the chat before: /go and /random name a chat before its file arrives, and a renamed chat is loaded again a
   moment before SillyTavern says so (followChatRename). */
export function chatIsAnother(ctx = freshContext()) {
    const number = chatNumber(ctx);
    return !!number && number !== openedChat?.number;
}

// SillyTavern gave the open chat (key 'id') or its character (key 'character') another name: no new opening.
// It loads the chat again for that, without what was put in its data in the second before.
export function followChatRename(key, before, after) {
    for (const chat of [openedChat, toldChat]) if (chat?.[key] === before) chat[key] = after;
}

/* A version or a choice the user puts on is the chat's own, also in the moment before the opening pass
   looks at the chat (index.js linkSync waits after the event that opened it), which then leaves it. So is one
   put on for another persona (the manager), which that persona is then used with in this chat.
   put() answers whether it is on; when not, the pass still has its turn. */
export function asOwnChoice(avatar, put) {
    noteOpenedChat(freshContext());
    const seen = openedChat?.seen;
    const first = !!seen && !seen.has(avatar);
    seen?.add(avatar);
    const on = put();
    if (first && !on) seen.delete(avatar);
    return on;
}

/* What a chat opening puts on, once per opening and persona: the persona that wrote in it last, then the combination last
   made in that chat (both chatRemember), else the version linked to its character, else the persona's default version.
   Answers the switch, where the rest waits for one. */
export function applyLinkedVersion() {
    const ctx = freshContext();
    // SillyTavern names a chat before its file arrives, and chooses its persona after that. The event that follows asks again.
    if (!isChatTold(ctx)) return;
    const character = noteOpenedChat(ctx);
    if (!character) return;
    const { avatar, ambiguous } = activeNow();
    if (!avatar || ambiguous || getState()?.avatar !== avatar) return;
    const back = backToSender(ctx, avatar);
    if (back) return back;
    openedChat.on = avatar;
    if (openedChat.seen.has(avatar)) {
        // Chosen while the chat's file was still on its way, which took the place of the data the choice was
        // kept in, or before the persona was the one in use (asOwnChoice).
        const persona = getPersona(getRoot(), avatar);
        if (!onKeptCombo(persona, keptHere(ctx, avatar))) rememberChatCombo(avatar, persona);
        return;
    }
    // Seen without a record too: managed later in this chat, it is linked for the next opening.
    openedChat.seen.add(avatar);
    const s = inUseState();
    asNoChoice(avatar, () => { if (s) openChatOn(ctx, s, character); });
    // On its own combination, the chat goes on as right after the choice: one saved as a version since, or its choice
    // deleted and brought back, was not kept, and the next opening put the old one on.
    const persona = getPersona(getRoot(), avatar);
    if (!s || !onKeptCombo(persona, keptHere(ctx, avatar))) return;
    openedChat.opened.delete(avatar);
    openedChat.own.set(avatar, comboToKeep(persona));
}

// The combination the open chat keeps for the persona, or null.
const keptHere = (ctx, avatar) => (getState()?.settings?.chatRemember ? keptChatCombo(ctx.chatMetadata, avatar) : null);

// Whether that one is on. Kept without a version, only the picks count: they make the same text under any version's name.
function onKeptCombo(persona, kept) {
    const combo = kept && completeCombo(persona, kept);
    return !!combo && comboIsOn(persona, { ...combo, versionId: combo.versionId ?? persona.activeVersionId });
}

// Runs put(), whose combination is not the chat's own choice (rememberChatCombo) but what it opened on.
let choosing = true;
function asNoChoice(avatar, put) {
    choosing = false;
    try {
        return put();
    } finally {
        choosing = true;
        openedChat?.opened.set(avatar, comboOf(getPersona(getRoot(), avatar)));
    }
}

// The same for a delete, a record replaced and their way back, which choose nothing: where nothing was
// chosen in the chat, that stays so.
export const asBefore = (avatar, put) => (openedChat?.opened.has(avatar) ? asNoChoice(avatar, put) : put());

const comboOf = persona => ({ picks: { ...persona?.activePicks }, versionId: persona?.activeVersionId ?? null, saved: selectionSaved(persona) });

function openChatOn(ctx, s, character) {
    const remembered = keptHere(ctx, s.avatar);
    const linked = linkedVersion(s.persona, character);
    const version = linked ?? defaultVersion(s.persona);
    if (!remembered && !version) return;
    // An edit waiting in SillyTavern's box is taken in first, where the setting allows; one that cannot be
    // is the user's to settle.
    if (hasDiverged(ctx, s.avatar, s.persona) && autoAbsorbAnnounced()) document.dispatchEvent(new CustomEvent('pm:changed'));
    if (remembered && restoreChatCombo(ctx, s, remembered)) return;
    if (version) applyOpeningVersion(ctx, s, version, linked ? LINK_WORDS : DEFAULT_WORDS);
}

const LINK_WORDS = { applied: name => STRINGS.quick.linkApplied(name), held: name => STRINGS.quick.linkHeld(name), stuck: name => STRINGS.quick.linkNotApplicable(name) };
const DEFAULT_WORDS = { applied: name => STRINGS.quick.defaultApplied(name), held: name => STRINGS.quick.defaultHeld(name), stuck: name => STRINGS.quick.defaultNotApplicable(name) };

function applyOpeningVersion(ctx, s, version, words) {
    const name = version.name ?? '';
    // On already: nothing is held back, and the banner speaks for the outside edit.
    if (versionAlreadyApplied(s.persona, version.id)) return;
    // A pick naming a deleted choice: said with the version's name, here rather than as apply's bare refusal.
    if (!versionApplicable(s.persona, version.id)) { notify('warning', words.stuck(name)); return; }
    if (hasDiverged(ctx, s.avatar, s.persona)) { notify('warning', words.held(name)); return; }
    if (applyUnseen(s.avatar, version.id, true)) notify('info', words.applied(name));
}

/* The chat's kept combination put back. Answers false only when it cannot be (a choice it names was
   deleted since): the link or default version is tried then. A combination that is its version's goes
   on as the version; another is put back as picks, its replaced one kept for 직전 구성 복원. */
function restoreChatCombo(ctx, s, kept) {
    if (onKeptCombo(s.persona, kept)) return true;
    let combo = completeCombo(s.persona, kept);
    if (!combo) return false;
    const label = describeSelection({ ...s.persona, activePicks: combo.picks, activeVersionId: combo.versionId });
    const held = hasDiverged(ctx, s.avatar, s.persona);
    if (!held) combo = withLeftOut(s.persona, combo, ctx.uuidv4, Date.now());
    const asVersion = comboIsVersion(s.persona, combo);
    if (asVersion ? !versionApplicable(s.persona, combo.versionId) : !comboApplicable(s.persona, combo)) return false;
    if (held) { notify('warning', STRINGS.quick.chatHeld(label)); return true; }
    if (asVersion) {
        if (applyUnseen(s.avatar, combo.versionId, true)) notify('info', STRINGS.quick.chatRestored(label));
        return true;
    }
    const before = selectionSaved(s.persona) ? null : { ...s.persona };
    const result = restoreCombo(s.persona, combo, () => commit('version-apply', label, { avatar: s.avatar }), ctx.uuidv4);
    if (result === 'gone') return false;
    if (result) {
        if (before) rememberCombo(s.avatar, before);
        notify('info', STRINGS.quick.chatRestored(label));
        // The picture stays with the version while its choices are changed, so it comes back too.
        if (combo.versionId) void runBoundImageFromPanel(s.avatar, combo.versionId);
    }
    return true;
}

/* After every save (state.js onWritten): the combination on, kept in the open chat for the persona in
   use. Only once the opening pass has looked at this chat for it, so the chat just opened never takes
   the combination of the one before; and only from the first choice made there on, so a link or default
   version changed later still reaches chats where nothing was chosen. */
export function rememberChatCombo(avatar, persona) {
    if (!choosing || !persona || !openedChat) return;
    const ctx = freshContext();
    if (!ctx) return;
    const character = characterKey(ctx);
    if (!character || !isOpenedChat(ctx, character) || !openedChat.seen.has(avatar)) return;
    const live = activeNow();
    if (live.ambiguous || live.avatar !== avatar) return;
    // Noted with the setting off too: a choice made then is kept from the first save with it on.
    const chosen = chosenHere(avatar, persona);
    if (!chosen || !getState()?.settings?.chatRemember) return;
    if (keepChatCombo(ctx.chatMetadata, avatar, comboToKeep(persona))) saveChatNow(ctx);
}

// Whether the combination on is a choice made in the open chat, and not what the chat opened on.
function chosenHere(avatar, persona) {
    const own = openedChat.own.get(avatar);
    if (own) {
        // As the chat kept it: a body or a tag saved is no choice, and one kept without a version would take the name of
        // whichever holds the same. A text written for an item left out is one, as it is in the prompt again.
        const now = comboToKeep(persona);
        if (now.versionId === own.versionId && now.saved === own.saved
            && (own.saved || Object.entries(own.picks).every(([id, pick]) => now.picks[id] === pick || !findSection(persona, id)))) {
            // With an item added since, whose choice counts from here on.
            openedChat.own.set(avatar, now);
            return false;
        }
        openedChat.own.delete(avatar);
        return true;
    }
    if (!openedChat.opened.has(avatar)) return true;
    // An item added or a version deleted since is no choice either: noted as part of what the chat opened on.
    const still = completeCombo(persona, openedChat.opened.get(avatar)) ?? comboOf(persona);
    const chosen = !comboIsOn(persona, still);
    if (chosen) openedChat.opened.delete(avatar);
    else openedChat.opened.set(avatar, still);
    return chosen;
}

// /pm-version: puts the named version on; with no name, only answers. Answers the active version's name.
export function runVersionCommand(name) {
    const active = () => {
        const persona = getState()?.persona;
        return findVersion(persona, persona?.activeVersionId)?.name ?? '';
    };
    if (!name.trim()) return active();
    const s = inUseState();
    if (!s) { notify('error', getState()?.persona ? STRINGS.common.cannotSaveNow : STRINGS.manager.notAdopted); return active(); }
    const version = namedAmong(s.persona.versions ?? [], name, entry => entry?.name);
    if (!version) { notify('error', STRINGS.quick.versionNotFound(name.trim())); return active(); }
    askedByName(s, () => { applyUnseen(s.avatar, version.id); return s.persona.activeVersionId === version.id; });
    return active();
}

/* /pm-choice: one item's choice by name, for the persona in use; with no choice, only answers. Answers
   the item's choice in use, or '' for an item not found. */
export function runChoiceCommand(itemName, choiceName) {
    const persona = getState()?.persona;
    const item = namedAmong(persona?.sections ?? [], itemName, section => section?.name);
    const current = () => {
        const p = getState()?.persona;
        const id = p?.activePicks?.[item?.id];
        return (p?.variants?.[item?.id] ?? []).find(variant => variant.id === id)?.label ?? '';
    };
    if (!item) {
        if (persona) notify('error', STRINGS.quick.itemNotFound(String(itemName ?? '').trim()));
        else notify('error', STRINGS.manager.notAdopted);
        return '';
    }
    if (!String(choiceName ?? '').trim()) return current();
    const s = inUseState();
    if (!s) { notify('error', STRINGS.common.cannotSaveNow); return current(); }
    const variant = namedAmong(s.persona.variants?.[item.id] ?? [], choiceName, choice => choice?.label);
    if (!variant) { notify('error', STRINGS.quick.choiceNotFound(item.name ?? '', String(choiceName).trim())); return current(); }
    askedByName(s, () => {
        if (s.persona.activePicks?.[item.id] !== variant.id) setPick(s.persona, item.id, variant.id, detail => commit('pick', detail, { avatar: s.avatar }));
        return s.persona.activePicks?.[item.id] === variant.id;
    });
    return current();
}

// What a command names is the chat's own choice, also when it was on already and nothing is written.
// putOn answers whether it is on.
function askedByName(s, putOn) {
    if (!asOwnChoice(s.avatar, putOn)) return;
    openedChat?.opened.delete(s.avatar);
    openedChat?.own.delete(s.avatar);
    rememberChatCombo(s.avatar, s.persona);
}

/* The per-version image write, shared by both screens; only the messages live in the
   callers. Everything is re-read after the await: applyBoundImage makes three round
   trips, and a settings import meanwhile installs a whole new root. */
export async function runBoundImageWrite(avatarId, versionId, force, known) {
    const before = getRoot();
    if (!before || before.readOnly) return null;
    const first = getPersona(before, avatarId);
    const version = findVersion(first, versionId);
    const label = boundAsset(version);
    if (!label) return null;
    // The crop goes with the picture: the server cuts it, and avatarWritten
    // records the label and the crop.
    const crop = validCrop(version?.avatarCrop);
    const ctx = freshContext();
    if (!ctx) return null;
    const now = Date.now();
    const live = () => writableRecord(avatarId);
    const result = await applyBoundImage({
        ctx, root: before, persona: first, avatarId, label, exact: bindingIsExact(version), crop, force, known, now,
        // On the server before the original is written over: with the page closed in between, nothing pointed at
        // its backup, and the next session kept the replacement as the original.
        onBackup: async backup => {
            const record = live();
            if (!record) return;
            record.avatarBackup = backup;
            await settingsSaved();
        },
        onWriting: () => {
            const record = live();
            if (record) { record.avatarWritten = null; saveSettings(); }
        },
        // Inside the queue turn, so a write queued behind this one reads what the avatar shows.
        onWritten: () => {
            const record = live();
            if (record) record.avatarWritten = writtenKey(label, crop);
        },
    });
    if (!result.ok) {
        /* A failure after the backup step left that backup on the server, so it is
           recorded or it becomes unreachable, also where a settings import took the record's place. */
        const kept = live();
        if (result.backup && kept) {
            kept.avatarBackup = result.backup;
            addLog(kept, 'image-apply', result.backup.label, Date.now());
            saveSettings();
        }
        return result;
    }
    // The picture changed either way: tell every screen before any early return.
    personaImageChanged(avatarId);
    const persona = live();
    if (!persona) {
        // Written but unrecordable: reported, since a backup may be spent and
        // the next apply will take another.
        return { ...result, unrecorded: true };
    }
    // The backup record stops the next apply taking another, which would hold this
    // replacement instead of the original picture.
    if (result.backup) persona.avatarBackup = result.backup;
    // Stamped when the write finished, so it sorts after edits made meanwhile.
    addLog(persona, 'image-apply', label, Date.now());
    saveSettings();
    return result;
}

// A failed runBoundImageWrite, told to the user the same way from both screens.
export function notifyBoundImageFailure(result) {
    if (result.error === 'missing') notify('warning', STRINGS.manager.imageAssetMissing(result.detail));
    else if (result.error === 'listing') notify('warning', STRINGS.manager.assetListFailed(result.detail));
    else if (result.error === 'backup') notify('error', STRINGS.manager.imageBackupFailed(result.detail));
    else if (result.error === 'decode') notify('error', STRINGS.manager.framingDecodeFailed(result.detail));
    else notify('error', STRINGS.manager.imageApplyFailed(result.detail));
}

// A finished runBoundImageWrite, told the same way from both screens: the tap only moves a
// tick, and the picture lands seconds later.
export function notifyBoundImageApplied(result) {
    if (result.unrecorded) notify('warning', STRINGS.manager.imageAppliedUnrecorded);
    // SillyTavern gave its thumbnail only: the full picture is not kept, which a later restore would show.
    else if (result.backup?.source === 'thumbnail') notify('warning', STRINGS.manager.imageAppliedSmallBackup);
    else notify('success', result.backup ? STRINGS.manager.imageAppliedWithBackup : STRINGS.manager.imageApplied);
}

// The panel's half; the panel stays open on apply, so success is said as well as failure.
async function runBoundImageFromPanel(avatarId, versionId) {
    const result = await runBoundImageWrite(avatarId, versionId, false, null);
    if (!result || result.skipped) return;
    if (!result.ok) notifyBoundImageFailure(result);
    else notifyBoundImageApplied(result);
}

function revertOutsideEdit() {
    const s = guardAvatar();
    if (!s?.persona) return;
    // Rewrites the composed text, which resets the diverged baseline. The outside
    // text is kept first as a choice (state.js keepOutsideText). Forced, as the
    // composition did not change.
    commit('diverge-revert', '', { outside: 'keep', force: true });
}

function absorbOutsideEdit() {
    const s = guardAvatar();
    if (!s?.persona) return;
    const text = archivedDescription(s.avatar);
    // The same mapping the automatic pass uses (compose.js planAbsorb).
    const plan = planAbsorb(s.persona, text);
    if (!plan.ok) {
        notify(plan.reason === 'noItem' ? 'error' : 'warning', absorbRefusal(plan.reason));
        return;
    }
    const changed = applyAbsorb(s.root, s.persona, plan, Date.now(), true);
    commit('diverge-absorb', changed.join(', '), { outside: 'discard' });
}

// Why planAbsorb refused, worded for either screen.
export function absorbRefusal(reason) {
    if (reason === 'noTitles') return STRINGS.quick.absorbNoTitles;
    if (reason === 'noMatch') return STRINGS.quick.absorbNoMatch;
    if (reason === 'doubled') return STRINGS.quick.absorbDoubled;
    return STRINGS.quick.absorbNoItem;
}

/* Label and settings writes are not tied to the panel's persona, so they check only
   rosterWritable. A new order or group filter starts from the first page. */
function setRosterSetting(key, value, firstPage) {
    if (!rosterWritable(getState())) return;
    if (!writeSetting(key, value)) return;
    if (firstPage) roster.page = 1;
    scheduleDraw();
}

function toggleLabelMembership(labelId, avatarId) {
    const s = getState();
    if (!rosterWritable(s)) return;
    const known = personaNames(freshContext());
    const empty = () => !s.root.labels.find(entry => entry.id === labelId)?.members.some(id => Object.hasOwn(known, id));
    const before = empty();
    toggleMember(s.root.labels, labelId, avatarId);
    saveSettings();
    // The checkbox already shows the change; redraw only if the list or the chips can change.
    if (s.settings.activeLabelId !== null || before !== empty()) scheduleDraw();
}

/* Group edit: a row tap opens that persona's group ticks under it, in place. Text in the closing
   editor's new-group field forces a full draw, which drops it unless the same row opens again. */
function toggleEditRow(avatarId) {
    expandedAvatar = expandedAvatar === avatarId ? null : avatarId;
    if (!placeLabelEditor()) scheduleDraw();
}

function placeLabelEditor() {
    if (!inPlaceAllowed()) return false;
    const list = document.getElementById(PANEL_ID)?.querySelector('[data-pm-roster-list]');
    if (!list) return false;
    const old = list.querySelector('.pm-quickbar-labeleditor');
    if (old?.querySelector('.pm-quickbar-newlabel-input')?.value) return false;
    if (expandedAvatar === null) { old?.remove(); return true; }
    const row = [...list.querySelectorAll('.pm-quickbar-row[data-pm-avatar]')]
        .find(node => node.dataset.pmAvatar === expandedAvatar);
    if (!row) return false;
    const s = getState();
    old?.remove();
    const editor = labelEditor(s, expandedAvatar, rosterWritable(s));
    row.after(editor);
    showOpened(row, editor);
    return true;
}

function createLabel(name, avatarId) {
    const s = getState();
    if (!rosterWritable(s)) return;
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return;
    // Made in a row's editor, so it joins that persona at once.
    s.root.labels.push({ id: makeId(freshContext()?.uuidv4), name: trimmed, members: [avatarId] });
    saveSettings();
    scheduleDraw();
}

/* SillyTavern's own commands, run with COMMAND_PARSER_FLAGS whatever the user's parser default,
   so an argument from commandArg reaches the command as typed. */
export function runCommand(text) {
    return freshContext()?.executeSlashCommandsWithOptions(text, { parserFlags: { ...COMMAND_PARSER_FLAGS } });
}

// A quoted argument for runCommand. The macro engine setting is read each time: with the engine
// on, braces are unescaped twice on the way to the command (quoteArg).
export function commandArg(value) {
    const engine = !!freshContext()?.powerUserSettings?.experimental_macro_engine;
    return quoteArg(value, { braceUnescapes: engine ? 2 : 1 });
}

// How long one of SillyTavern's own steps is waited for: what it changed is looked up afterwards anyway.
const COMMAND_WAIT_MS = 5000;

// Bumped by every switchPersona call; an older number means that call was overtaken.
let switchSeq = 0;
// Switches this panel or the manager started and has not finished (index.js reads it: a tap
// here is followed by no generation, so SillyTavern need not wait for the asset listing).
let switchesRunning = 0;
export function uiSwitchRunning() { return switchesRunning > 0; }

/* Also how a rename reaches the chat: name1 ({{user}}) keeps the old name until the persona is
   re-selected or, for the persona in use, the name is set again (switchPlan). quiet silences
   toasts but still returns the result. */
async function switchPersona(avatar, name, { closeFirst = false, quiet = false, announce = !closeFirst } = {}) {
    // The latest call wins: a superseded one stops without retrying, reporting or closing.
    const my = ++switchSeq;
    const current = () => my === switchSeq;
    // A quiet call shows no mark, and the call it overtook no longer owns one.
    switchingAvatar = quiet ? null : avatar;
    markSwitching(switchingAvatar);
    switchesRunning++;
    try {
        return await runSwitch(avatar, name, { closeFirst, quiet, announce }, current);
    } finally {
        switchesRunning--;
        // An overtaken call leaves the mark to the call that overtook it.
        if (current()) { switchingAvatar = null; markSwitching(null); }
    }
}

// The manager's [채팅에 사용]: the same switch with the screen left open, so its result is said.
export function switchToPersona(avatar, name) {
    return switchPersona(avatar, name);
}

// The persona a switch is running for, shown on its row until the switch ends either way.
let switchingAvatar = null;

/* Marks that persona's row or tile in the open panel and holds the rest of the list, or lifts
   both (null). A draw in between redoes the mark itself (personaRow, personaTile, rosterGroup);
   lifting asks for a draw, which puts the check column back. */
function markSwitching(avatar) {
    const panel = typeof document === 'undefined' ? null : document.getElementById(PANEL_ID);
    if (!panel) return;
    let cleared = false;
    for (const node of panel.querySelectorAll('[data-pm-avatar]')) {
        const on = avatar !== null && node.dataset.pmAvatar === avatar;
        const was = node.classList.contains('pm-switching');
        if (!on && was) cleared = true;
        node.classList.toggle('pm-switching', on);
        if (on) node.setAttribute('aria-busy', 'true');
        else node.removeAttribute('aria-busy');
        const check = on || was ? node.querySelector('.pm-check') : null;
        // The draw that puts the check marks back can be held by a field being typed in.
        if (check) check.textContent = on ? STRINGS.quick.switching : '';
    }
    for (const list of panel.querySelectorAll('[data-pm-roster-list], .pm-quickbar-recent')) holdPart(list, avatar !== null);
    // A version, choice or name tapped now would be written to the persona being left, or refused
    // once SillyTavern has moved and the panel not yet.
    for (const { node } of groupNodes.values()) holdPart(node, avatar !== null);
    if (cleared) scheduleDraw();
}

async function runSwitch(avatar, name, { closeFirst, quiet, announce }, current) {
    const say = (kind, message) => { if (!quiet) notify(kind, message); };
    // Read now: the row's name is from its draw, which a rename can outdate.
    const wanted = freshContext()?.powerUserSettings?.personas?.[avatar] ?? name;
    const api = getPreciseApi();
    const before = getState();
    const plan = switchPlan({
        avatar, wanted, name1: freshContext()?.name1, apiAvatar: api?.user_avatar,
        stateAvatar: before?.avatar ?? null, stateSource: before?.source,
    });
    /* A row tapped in the panel (closeFirst): the panel goes at the tap. It used to sit with its
       list held until SillyTavern had finished the switch, which waits for the server and for
       every extension listening, and that read as the screen freezing. A failure is still said. */
    if (closeFirst) closePanel();
    if (plan === 'done') {
        // On already, and tapped again: chosen for the chat opened next (notePersonaArrived hears nothing of it). Not where
        // a rename asks.
        if (!quiet && (closeFirst || announce)) arrived = { avatar, at: Date.now(), chosen: true };
        return true;
    }

    const finish = () => {
        if (!current()) return true;
        // Checked by name only when SillyTavern's own file is unreadable or says otherwise, so
        // only then do duplicate names get a warning.
        if (api?.user_avatar !== avatar && (getState()?.duplicateNames ?? []).includes(wanted)) {
            say('warning', STRINGS.quick.switchAmbiguous(wanted));
        }
        // Where the screen stays the switch is said; a rename words its own result.
        if (announce) say('success', STRINGS.common.switchedTo(wanted));
        return true;
    };

    // Polled: SillyTavern finishes the swap after the command resolves.
    const landed = () => waitFor(() => switchLanded({
        avatar, wanted, name1: freshContext()?.name1, apiAvatar: api?.user_avatar,
    }));
    // Limited: the greeting is loaded anew on the way, and a server gone to sleep answers nothing. The panel's
    // groups and list, held while a switch runs, stayed out of use until the page was loaded again.
    const run = async text => {
        try { await within(COMMAND_WAIT_MS, runCommand(text)); }
        catch (e) { console.warn(`[${MODULE_NAME}] ${text} failed`, e); }
    };
    const command = pickPersonaCommand(freshContext()?.SlashCommandParser?.commands);

    /* The persona is in use and only name1 differs (a list-only rename, a temporary name):
       mode=temp sets the name without the lookup that ends in the ignored re-select. A build
       without that mode falls through to the steps below. */
    if (plan === 'rename' && command && commandSafeText(wanted)) {
        await run(`/${command} mode=temp ${commandArg(wanted)}`);
        if (await landed()) {
            // No persona event follows a name set this way: index.js puts it on the greeting.
            if (current()) {
                refresh();
                document.dispatchEvent(new CustomEvent('pm:chat-name'));
                document.dispatchEvent(new CustomEvent('pm:changed'));
            }
            return finish();
        }
        if (!current()) return false;
    }

    // By file first: the commands below resolve by name, which fails before a rename lands.
    if (api && typeof api.setUserAvatar === 'function') {
        // It then saves the character of a chat not begun yet, for as long as the server takes. Waited for to its end,
        // the panel was held that long, and the persona was put back on over one that had come on meanwhile. Its event
        // comes after that save, and the switch counts as under way until then (uiSwitchRunning).
        switchesRunning++;
        const asked = within(COMMAND_WAIT_MS, Promise.resolve().then(() => api.setUserAvatar(avatar, { toastPersonaNameChange: !quiet }))
            .catch(e => console.warn(`[${MODULE_NAME}] setUserAvatar failed`, e))).finally(() => { switchesRunning--; });
        if (!(await landed())) await asked;
        if (await landed()) {
            // Our screens show the persona now.
            if (current()) {
                refresh();
                document.dispatchEvent(new CustomEvent('pm:changed'));
            }
            return finish();
        }
        // On another one by now: a chat with a persona of its own was opened, or one picked in SillyTavern.
        if (!current() || (typeof api.user_avatar === 'string' && api.user_avatar !== avatar)) return false;
    }

    if (!command) {
        say('error', STRINGS.quick.noSwitchCommand);
        return false;
    }
    // The commands take a name, and a marker in it reaches SillyTavern as another name, which the
    // first command would set as a temporary name.
    if (!commandSafeText(wanted)) {
        say('error', STRINGS.quick.switchFailed(wanted));
        return false;
    }

    // Without a mode the command looks for the persona, and takes the name as a bare one where it finds none.
    await run(`/${command} ${commandArg(wanted)}`);
    if (await landed()) return finish();
    if (!current()) return false;
    await run(`/${command} mode=lookup ${commandArg(wanted)}`);
    if (await landed()) return finish();
    if (!current()) return false;

    // Reported only once both waits have expired.
    say('error', STRINGS.quick.switchFailed(wanted));
    return false;
}

/* Persona names. One rename path for the manager and the automatic rule: the map is what the
   roster and other extensions read, name1 what the chat and {{user}} use. Answers {ok, reason}
   instead of toasting, so each caller words the failure. */
const PERSONA_UPDATE_COMMANDS = Object.freeze(['persona-update']);

// Asked of SillyTavern itself: it moves to a tapped persona a moment before it says so, and a
// rename judging by our state in between selected its own persona again, undoing the tap.
// Where SillyTavern gives neither its file nor a marked tile, a name just written leaves the chat's
// matching nobody, and our state answers.
const inUse = avatar => (activeNow().avatar ?? getState()?.avatar ?? null) === avatar;

// SillyTavern's own rename, so all it does on a rename happens; verified on the map and,
// for the persona being played, on name1. The persona is named by its file: by name, SillyTavern
// takes the persona in use first whenever its name matches, ignoring case and accents. The name
// is the fallback for a file name a command would change. Chat scope only: SillyTavern's rename
// moves name1 as well.
async function renameThroughSillyTavern(avatar, from, to) {
    const ctx = freshContext();
    const command = pickPersonaCommand(ctx?.SlashCommandParser?.commands, PERSONA_UPDATE_COMMANDS);
    if (!command) return { ok: false, reason: 'no-command' };
    const target = commandSafeKey(avatar) ? avatar : from;
    // A word SillyTavern would read as the name of the persona in use (keyShadowed) renames that
    // persona instead: never sent, the map path renames this one.
    const active = activeNow().avatar ?? null;
    if (avatar !== active && keyShadowed(target, ctx?.powerUserSettings?.personas, active)) {
        return { ok: false, reason: 'not-renamed' };
    }
    try {
        // Limited: the renames after this one wait for it, those by language too.
        await within(COMMAND_WAIT_MS, runCommand(`/${command} persona=${commandArg(target)} name=${commandArg(to)}`));
    } catch (e) {
        console.warn(`[${MODULE_NAME}] ${command} failed`, e);
    }
    const renamed = await waitFor(
        () => freshContext()?.powerUserSettings?.personas?.[avatar] === to);
    if (!renamed) return { ok: false, reason: 'not-renamed' };
    // The rename should carry name1 for the persona being played; switch only if not.
    if (await waitFor(() => freshContext()?.name1 === to)) return { ok: true, reason: 'applied' };
    // Only a switch can make the chat follow now, never for a persona the user has since left.
    if (!inUse(avatar)) return { ok: true, reason: 'listed' };
    return (await switchPersona(avatar, to, { announce: false }))
        ? { ok: true, reason: 'applied' }
        : { ok: false, reason: 'switch-failed' };
}

/* Renames run one after another, whichever screen or rule asks (the manager, this panel, the
   automatic language rule): two at once would each put back the name they started from when
   SillyTavern's switch for the other one won, undoing it. Each run reads the names afresh. */
let renameQueue = Promise.resolve();

export function applyPersonaName(avatar, name, options) {
    const run = renameQueue.then(async () => {
        const ctx = freshContext();
        // The chat's own name for it too, which a rename of the list alone leaves behind.
        const before = [personaNames(ctx)[avatar], inUse(avatar) ? ctx?.name1 : null, ...Object.values(getPersona(getRoot(), avatar)?.names ?? {})].filter(Boolean);
        const result = await applyPersonaNameNow(avatar, name, options);
        if (result.ok && result.reason === 'applied') renameMessages(avatar, before, name);
        return result;
    });
    renameQueue = run.catch(() => {});
    return run;
}

/* The open chat's messages take the name with the persona that sent them. SillyTavern puts the sender's name before each
   one of another name than {{user}}'s (openai.js names_behavior), so under the old one they reached the model as
   another speaker's. Only those sent as this persona under a name known to be its own: any other was given on purpose. */
function renameMessages(avatar, known, name) {
    const ctx = freshContext();
    const records = getRoot()?.personas;
    let changed = false;
    for (const [index, message] of (ctx?.chat ?? []).entries()) {
        if (!message?.is_user || message.name === name || !known.includes(message.name)) continue;
        if (senderOf(message.force_avatar, personaNames(ctx), records) !== avatar) continue;
        message.name = name;
        changed = true;
        const shown = document.querySelector(`#chat .mes[mesid="${index}"]`);
        shown?.setAttribute('ch_name', name);
        const label = shown?.querySelector('.ch_name .name_text');
        if (label) label.textContent = name;
    }
    if (changed) saveChatNow(ctx);
}

// The map entry back to previous after a rename the chat did not follow: a map that disagrees
// with the chat is worse than no rename.
function putNameBack(avatar, name, previous) {
    const back = freshContext()?.powerUserSettings?.personas;
    if (back && back[avatar] === name) back[avatar] = previous;
    saveSettings();
    showInSillyTavern(freshContext(), avatar, activeNow().avatar);
}

async function applyPersonaNameNow(avatar, name, { toChat = true, quiet = false } = {}) {
    const ctx = freshContext();
    const personas = ctx?.powerUserSettings?.personas;
    if (!personas || !Object.hasOwn(personas, avatar)) return { ok: false, reason: 'unknown' };
    const previous = personas[avatar];
    if (previous === name) {
        // The list scope leaves name1 behind: for the persona in use the chat scope catches it up.
        if (!toChat || !inUse(avatar) || ctx.name1 === name) return { ok: true, reason: 'same' };
        // Nothing was written to the map here, so a failure has nothing to put back.
        const landed = await switchPersona(avatar, name, { quiet, announce: false });
        return landed ? { ok: true, reason: 'applied' } : { ok: false, reason: 'switch-failed' };
    }
    // The duplicate-name rule, checked here too: a button reaches this as well.
    for (const [key, other] of Object.entries(personas)) {
        if (key !== avatar && other === name) return { ok: false, reason: 'taken' };
    }
    // SillyTavern's rename also moves name1, so the list scope writes only the map entry below. A
    // name with a macro marker would be stored as another name, so it takes the map path as well, and so does
    // the automatic rule: the command announces itself, and three notices lay over the chat for one rename.
    let map = personas;
    if (toChat && !quiet && commandSafeText(name)) {
        const own = await renameThroughSillyTavern(avatar, previous, name);
        if (own.ok) return { ...own };
        if (own.reason === 'switch-failed') {
            putNameBack(avatar, name, previous);
            return { ok: false, reason: 'switch-failed' };
        }
        // Read again after the wait: the list may have changed meanwhile.
        map = freshContext()?.powerUserSettings?.personas;
        if (!map || !Object.hasOwn(map, avatar)) return { ok: false, reason: 'unknown' };
        for (const [key, other] of Object.entries(map)) {
            if (key !== avatar && other === name) return { ok: false, reason: 'taken' };
        }
    }

    // List scope, or the fallback when /persona-update did nothing: write the map.
    map[avatar] = name;
    saveSettings();
    const after = freshContext();
    showInSillyTavern(after, avatar, activeNow().avatar);
    const tell = () => after.eventSource.emit(after.event_types.PERSONA_RENAMED, { avatarId: avatar, oldName: previous, newName: name });
    // The list scope stops here: re-selecting would switch the user to this persona.
    if (!toChat) {
        tell();
        return { ok: true, reason: 'listed' };
    }
    // No switch for a persona the user has left.
    if (!inUse(avatar)) return { ok: true, reason: 'listed' };
    const landed = await switchPersona(avatar, name, { quiet, announce: false });
    if (landed) { tell(); return { ok: true, reason: 'applied' }; }
    putNameBack(avatar, name, previous);
    return { ok: false, reason: 'switch-failed' };
}

/* Automatic per-language name (pickAutoName). Debounced: a chat opening brings
   several messages and a persona switch at once, and this ends in a persona switch of its own. */
const autoNameTimer = debounced(() => runAutoName(), 1500);
// Bumped by cancelAutoName. A run holding an older number has been called off.
let autoNameGen = 0;

// Per chat message, so it reads the cache: a persona with no name to switch to costs nothing.
export function scheduleAutoName() {
    const s = getState();
    if (!s?.settings.autoLocalName) return;
    const ctx = freshContext();
    // The home screen is no conversation: its English welcome text would rename the persona.
    if (!chatIsOpen(ctx)) return;
    if (!autoNameMayApply(s.persona, ctx?.powerUserSettings?.personas?.[s.avatar])) return;
    autoNameTimer.schedule();
}

function cancelAutoName() {
    autoNameTimer.cancel();
    autoNameAgain = false;
    // A run already inside its command keeps going, but skips its log line, save and toast.
    autoNameGen += 1;
}

// One run at a time: a racing loser's rollback would undo the winner's write. A trigger that
// lands during a run (a quick chat switch) runs once more after it, rather than being dropped.
let autoNameRunning = false;
let autoNameAgain = false;

async function runAutoName() {
    if (autoNameRunning) { autoNameAgain = true; return; }
    const root = getRoot();
    if (!root || root.readOnly || !root.settings.autoLocalName) return;
    const s = getState();
    // ambiguous: the active persona is unknowable, so any rename would be a guess.
    if (!s || s.ambiguous || !s.avatar || !s.persona) return;
    const ctx = freshContext();
    // The chat may have been closed during the debounce.
    if (!chatIsOpen(ctx)) return;
    // A message sent meanwhile: no rename in the middle of its reply.
    if (ctx.isGenerating?.()) { autoNameTimer.schedule(); return; }
    // Before the chat is read: the language vote walks every message and card.
    if (!autoNameMayApply(s.persona, ctx?.powerUserSettings?.personas?.[s.avatar])) return;
    const lang = conversationLanguage(ctx);
    const name = pickAutoName({
        persona: s.persona,
        lang,
        avatar: s.avatar,
        personas: ctx?.powerUserSettings?.personas,
    });
    if (!name) return;
    // A name the chat already uses: an automatic rule has nobody to ask, so it declines.
    if (nameClash(ctx, name)) return;
    const avatar = s.avatar;
    const gen = autoNameGen;
    autoNameRunning = true;
    let result;
    try {
        result = await applyPersonaName(avatar, name, { quiet: true });
    } finally {
        autoNameRunning = false;
        if (autoNameAgain) { autoNameAgain = false; autoNameTimer.schedule(); }
    }
    if (!result?.ok) return;
    if (gen !== autoNameGen) return;
    // Logged, since nobody asked for this rename.
    logFor(avatar, 'name-auto', `${STRINGS.common.languageNames[lang] ?? lang}: ${name}`);
    // SillyTavern has said the new name where its own notices are on.
    if (!freshContext()?.powerUserSettings?.persona_show_notifications) notify('info', STRINGS.quick.autoNameApplied(name));
}

// Panel content

// A split into several items is announced, since this panel shows no items.
function adoptHere() {
    // A repeat tap finds it managed already: nothing imported or announced.
    const here = guardAvatar();
    if (!here || here.persona) return;
    const s = adopt();
    if (!s?.persona) return;
    const count = itemsWithText(s.persona);
    notify('success', count > 1 ? STRINGS.common.adoptSplit(count) : STRINGS.common.adoptDone);
    // The next step is on the version rows, so they show for this panel whatever the stored fold.
    versionFold.show();
}

// An unmanaged persona's one step, in the place the version and name groups take once managed:
// 관리 시작 and, beside it, how that start takes the description in (settings.adoptSplitMode).
// Without a persona this panel can name (none selected, or two sharing its name) a start would
// do nothing, so the row is disabled; the ambiguous case has its banner, the other its note.
function adoptGroup(s, writable) {
    const box = el('div', 'pm-quickbar-group');
    const startable = writable && !!s.avatar;
    const start = rowOf(STRINGS.quick.adoptRow, startable ? () => { adoptHere(); scheduleDraw(); } : null);
    start.classList.add('pm-quickbar-primary');
    box.append(start);
    if (writable && !s.avatar) box.append(el('div', 'pm-quickbar-note', STRINGS.quick.adoptNeedsPersona));
    // The stored mode is announced by setAdoptMode itself; the draw it brings takes the result line along.
    box.append(adoptModeRow(s, writable, ['pm-row pm-quickbar-adoptmode', 'pm-quickbar-adoptlabel', 'pm-quickbar-sort']));
    // What a start in that mode does to the text, said before the tap.
    box.append(el('div', 'pm-quickbar-note pm-quickbar-adoptresult', STRINGS.common.adoptModeResults[s.settings.adoptSplitMode]));
    return box;
}

// The adopt-mode label and select, in each screen's classes.
export function adoptModeRow(s, writable, [rowClass, labelClass, selectClass]) {
    const row = el('div', rowClass);
    row.append(el('span', labelClass, STRINGS.common.adoptModeLabel));
    const select = selectOf(selectClass, ADOPT_MODES.map(mode => [mode, STRINGS.settings.adoptModeNames[mode]]), s.settings.adoptSplitMode, setAdoptMode);
    select.disabled = !writable;
    select.setAttribute('aria-label', STRINGS.common.adoptModeAria);
    row.append(select);
    return row;
}

function rowOf(text, onClick) {
    const row = el('div', 'pm-row pm-quickbar-row');
    row.append(el('span', 'pm-quickbar-name', text));
    if (onClick) makeRowActivatable(row, onClick);
    else row.classList.add('pm-disabled');
    return row;
}

function bannerOf(message) { return sharedBanner('pm-quickbar', 'pm-quickbar-warn', message); }

// With the automatic pass on, a banner still showing an undividable text means the pass was
// refused: say why. plan is planAbsorb's answer for the text waiting, null with no persona.
function divergedMessage(plan, auto) {
    const s = getState();
    if (importHeld(s?.persona, s?.avatar)) return STRINGS.quick.divergedBannerImported;
    if (!auto || !plan || plan.ok) return STRINGS.quick.divergedBanner;
    return STRINGS.quick.divergedBannerAuto(absorbRefusal(plan.reason));
}

function divergedBanner(writable) {
    const s = getState();
    // The same mapping a tap on absorb would use, worked out before the tap: a text that cannot
    // be divided over the items turns the button off and says why.
    const plan = s?.persona ? planAbsorb(s.persona, archivedDescription(s.avatar)) : null;
    const auto = !!s?.persona && s.settings.autoAbsorbOutside;
    const refused = !!plan && !plan.ok;
    const box = bannerOf(divergedMessage(plan, auto));
    // With the automatic pass on, the message itself carries the reason.
    if (refused && !auto) box.append(el('div', 'pm-quickbar-note', absorbRefusal(plan.reason)));
    const actions = el('div', 'pm-quickbar-actions');
    const handlers = {
        revert: revertOutsideEdit,
        absorb: absorbOutsideEdit,
        later: () => { bannerDismissed = true; scheduleDraw(); },
    };
    // Gated here: absorb overwrites the text before commit, whose refusal would not undo it.
    for (const action of divergedActions(writable, !refused)) {
        actions.append(button('pm-quickbar-btn', action.label, handlers[action.key], action.enabled));
    }
    box.append(actions);
    // What the first button does with the text typed in SillyTavern.
    box.append(el('div', 'pm-quickbar-note', STRINGS.quick.divergeRevertNote));
    return box;
}

function currentGroup(ctx, s) {
    // One solid ink block, like the manager header, and like it the name over its state: on one line a long
    // name pushed out the part that says the combination was changed.
    const box = el('div', 'pm-quickbar-group pm-mass');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', STRINGS.quick.currentAria);
    const name = personaNames(ctx)[s.avatar] ?? ctx?.name1 ?? STRINGS.quick.unknownName;
    // An unmanaged persona has no version to name; it says so instead.
    // With the name doubled which one is on is unknown, and so is its record.
    const tail = s.persona ? describeSelection(s.persona) : s.ambiguous ? STRINGS.quick.stateUnread : STRINGS.manager.notAdoptedTag;
    const row = el('div', 'pm-quickbar-currentrow');
    const current = el('div', 'pm-quickbar-current');
    current.append(el('div', 'pm-quickbar-who', name), el('span', 'pm-sr', STRINGS.common.dotSeparator), el('div', 'pm-quickbar-state', tail));
    row.append(current);
    /* What [설명문 복사] beside it would take, in tokens; absent until the count arrives, and
       for an empty description or a counter that fails. Never the blocking counter (tokens.js). */
    const described = s.avatar ? storedDescription(s.avatar) : '';
    const tokens = described ? tokensOf(described, scheduleDraw) : null;
    if (tokens !== null) row.append(el('span', 'pm-quickbar-tokens', STRINGS.quick.currentTokens(tokens)));
    // Reads only, so it stays on for a read-only root and a doubled name.
    const copy = button('pm-quickbar-btn', STRINGS.common.copyDescription,
        () => { void copyAndSay(storedDescription(panelAvatar)); }, !!s.avatar);
    copy.setAttribute('aria-label', STRINGS.common.copyDescriptionAria);
    row.append(asCopyIcon(copy));
    box.append(row);
    if (s.persona) {
        // A section that fell out of the prompt has to be visible here.
        const missing = compose(s.persona).missing;
        if (missing.length) box.append(el('div', 'pm-quickbar-note', STRINGS.common.emptyItems(missing.length)));
    }
    return box;
}

/* SillyTavern's persona locks for the persona in use. A switch alone lasts until the chat is opened
   again, and with another persona locked there it is taken back without a word, so the group says so.
   Not drawn on a build without the command. The locks are SillyTavern's, so an unmanaged persona and
   read-only data keep them. */
const LOCK_COMMANDS = Object.freeze(['persona-lock']);
let lockRunning = false;
// Tapped while one is being set, each lock to its last tap: a chat's lock waits for the chat file, and the taps were lost.
const lockTaps = new Map();

// The panel's word for a lock: a character lock made in a group chat is the group's.
const lockKey = (ctx, type) => (type === 'character' && inGroupChat(ctx) ? 'group' : type);

function locksGroup(ctx, s) {
    // With the name doubled and no surer source, which persona this is stays unknown.
    const states = s.ambiguous ? null : lockStates(ctx, s.avatar);
    const commands = ctx?.SlashCommandParser?.commands;
    const command = pickPersonaCommand(commands, LOCK_COMMANDS);
    if (!states || !command) return null;
    const box = el('div', 'pm-quickbar-group');
    const line = el('div', 'pm-quickbar-locks');
    line.setAttribute('role', 'group');
    line.setAttribute('aria-label', STRINGS.quick.locksAria);
    line.append(el('span', 'pm-quickbar-lockslabel', STRINGS.quick.headLocks));
    for (const type of lockTypesOf(commands[command])) {
        const on = states[type] === true;
        const key = lockKey(ctx, type);
        const chip = chipButton(STRINGS.quick.lockNames[key], on, () => { void setLock(type, !on); }, states[type] !== null);
        chip.dataset.pmLock = type;
        chip.title = states[type] === null ? STRINGS.quick.lockNeedsChat : STRINGS.quick.lockTitles[key];
        line.append(chip);
    }
    box.append(line);
    const next = reopenPersona(ctx);
    // The default one gives way to whoever wrote in the chat last (backToSender).
    const giving = next?.type === 'default' && s.settings?.chatRemember && lastSender(ctx, s.root?.personas);
    if (next && next.avatar !== s.avatar && !giving) {
        const name = personaNames(ctx)[next.avatar] ?? next.avatar;
        const note = el('div', 'pm-quickbar-note', STRINGS.quick.lockReopens(name, STRINGS.quick.lockReasons[lockKey(ctx, next.type)]));
        // The way back to a persona locked here, which stood only in words and lay down the list. Not for the
        // default one: whoever plays without locks would have the button in every chat.
        if (next.type === 'default') box.append(note);
        else {
            const back = el('div', 'pm-quickbar-lockback');
            const btn = button('pm-quickbar-btn', STRINGS.quick.lockSwitch, () => { void tapSwitch({ avatar: next.avatar, name }); });
            btn.setAttribute('aria-label', STRINGS.quick.lockSwitchAria(name));
            back.append(note, btn);
            box.append(back);
        }
    }
    return box;
}

// The locks a persona of a list holds, in words, or ''.
function lockWords(ctx, avatar) {
    return locksOf(ctx, avatar).map(type => STRINGS.quick.lockReasons[lockKey(ctx, type)]).join(STRINGS.common.dotSeparator);
}

// The same as a mark on its row, or null.
export function lockMark(ctx, avatar) {
    const words = lockWords(ctx, avatar);
    return words ? el('span', 'pm-quickbar-lockmark', words) : null;
}

// The command works on the persona in use, so a tap on a screen drawn for another one is dropped.
// SillyTavern says a change itself; only a failure is said here.
async function setLock(type, on, avatar = panelAvatar) {
    if (lockRunning) { lockTaps.set(type, () => setLock(type, on, avatar)); return; }
    const landed = () => lockStates(freshContext(), avatar)?.[type] === on;
    if (activeNow().avatar !== avatar) { notify('error', STRINGS.common.personaChanged); closePanel(); return; }
    const command = pickPersonaCommand(freshContext()?.SlashCommandParser?.commands, LOCK_COMMANDS);
    // A chip tapped twice before it was drawn anew asks for the same twice.
    if (command && !landed()) {
        lockRunning = true;
        try {
            await within(COMMAND_WAIT_MS, runCommand(`/${command} type=${type} ${on ? 'on' : 'off'}`));
        } catch (e) {
            console.warn(`[${MODULE_NAME}] ${command} failed`, e);
        } finally {
            lockRunning = false;
        }
        if (!landed()) notify('error', STRINGS.quick.lockFailed);
        // SillyTavern saves a chat's lock a second later, and drops it when another chat is opened meanwhile.
        else if (type === 'chat') saveChatNow(freshContext());
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }
    const [waiting] = lockTaps;
    if (waiting) { lockTaps.delete(waiting[0]); await waiting[1](); }
}

/* A folding group whose open state is a stored preference; the override lets a read-only root
   still fold, since folding changes no data. No save of its own: a save posts every extension's
   settings, and the value rides along with the next one.
   With a lineKey the group folds in two steps: to one line of what it holds, then to its title alone. */
function foldState(key, group, lineKey = null) {
    let override = {};
    const isOpen = s => override[key] ?? !!s?.settings[key];
    const hasLine = s => !!lineKey && (override[lineKey] ?? !!s?.settings[lineKey]);
    return {
        isOpen,
        // Whether the line stays while the group is folded.
        hasLine,
        reset() { override = {}; },
        // Open for this panel only; the stored preference is left alone.
        show() { override = { [key]: true }; },
        // line: whether there is anything to put on the line now; without it the step is left out.
        toggle(line = false) {
            const s = getState();
            const next = isOpen(s) ? { [key]: false, ...(line ? { [lineKey]: true } : {}) }
                : line && hasLine(s) ? { [lineKey]: false } : { [key]: true };
            if (rosterWritable(s)) {
                for (const [name, value] of Object.entries(next)) writeSetting(name, value, { quiet: true });
                override = {};
            } else {
                override = { ...override, ...next };
            }
            if (!redrawGroup(group)) scheduleDraw();
        },
    };
}

const versionFold = foldState('quickVersionOpen', 'version', 'quickVersionLine');
const namesFold = foldState('quickNamesOpen', 'names', 'quickNamesLine');
const picksFold = foldState('quickPicksOpen', 'picks');
// Its line is that of the personas used last, at the panel's top (recentGroup).
const rosterFold = foldState('quickRosterOpen', 'roster', 'quickRosterLine');

/* One group or one row, redrawn in place: a fold, a version's [⋯] and a select-mode tick rebuild
   only their own group or row, unless a full draw is queued or held, or the persona changed
   since the draw. */
const groupNodes = new Map();

function liveGroupArgs() {
    const s = getState();
    return [s, rosterWritable(s)];
}

function inPlaceAllowed() {
    if (drawTask.pending() || drawHold.held) return false;
    const s = getState();
    return !!s && s.avatar === panelAvatar;
}

// Controls a keyboard can land on, in document order.
const focusablesIn = node => [...node.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])')];

function redrawGroup(name) {
    if (!inPlaceAllowed()) return false;
    const entry = groupNodes.get(name);
    if (!entry || !entry.node.isConnected) return false;
    // Focus moves to the same control in the new group, or replaceWith would drop it.
    const focused = typeof document !== 'undefined' && entry.node.contains(document.activeElement) ? document.activeElement : null;
    const at = focused ? focusPlace(entry.node, focused) : null;
    const fresh = entry.build();
    // A group with nothing left to show (itemPicksGroup) leaves the place to the full draw.
    if (!fresh) return false;
    entry.node.replaceWith(fresh);
    entry.node = fresh;
    if (at) focusAt(fresh, at)?.focus?.({ preventScroll: true });
    return true;
}

/* Where a control is in a group: its place among the group's controls, and for one on a version's
   row, the version and its place among that version's controls of the same kind. Tools opening or
   closing above move every later control's place, so a version's control is found by its version. */
const versionOwner = node => node.closest?.('[data-pm-version]')?.dataset.pmVersion ?? '';

function focusPlace(group, node) {
    const all = focusablesIn(group);
    const owner = versionOwner(node);
    const kind = node.classList?.[0] ?? '';
    const alike = all.filter(other => versionOwner(other) === owner && (other.classList?.[0] ?? '') === kind);
    return { index: all.indexOf(node), owner, kind, nth: alike.indexOf(node) };
}

function focusAt(group, place) {
    const all = focusablesIn(group);
    if (!place.owner) return all[place.index];
    const alike = all.filter(other => versionOwner(other) === place.owner && (other.classList?.[0] ?? '') === place.kind);
    return alike[place.nth] ?? alike[0] ?? all[place.index];
}

function markSelection(avatarId) {
    if (!inPlaceAllowed()) return false;
    const panel = document.getElementById(PANEL_ID);
    const nodes = [...(panel?.querySelectorAll('[data-pm-roster-list] [data-pm-avatar]') ?? [])].filter(node => node.dataset.pmAvatar === avatarId);
    if (!nodes.length) return false;
    const picked = selectedAvatars.includes(avatarId);
    for (const node of nodes) {
        node.classList.toggle('pm-picked', picked);
        node.setAttribute('aria-checked', picked ? 'true' : 'false');
    }
    const count = panel.querySelector('.pm-quickbar-bulkcount');
    if (count) count.textContent = STRINGS.quick.selectedCount(selectedAvatars.length);
    // The bar's actions need a pick; each button carries whether the root was writable at its draw.
    for (const btn of panel.querySelectorAll('[data-pm-bulkact]')) {
        const on = btn.dataset.pmWritable === '1' && selectedAvatars.length > 0;
        btn.disabled = !on;
        btn.classList.toggle('pm-disabled', !on);
    }
    // The select-all / clear label follows what is picked on screen.
    publishVisible(rosterVisible);
    return true;
}

/* The head itself is the control: a button around the title pushed it out of line with the
   roster head's. The mark is + and −. Closed,
   the head says what is inside (summary). */
// line: folded, with its line still there. The mark says what the next tap does: − folds a step more, + opens.
function foldHead(title, open, onToggle, summary, line = false) {
    const head = el('div', 'pm-quickbar-head pm-quickbar-foldhead');
    head.append(el('span', 'pm-quickbar-headlabel', title));
    if (!open && summary) head.append(el('span', 'pm-quickbar-foldsummary', summary));
    head.append(foldMark('pm-quickbar-foldmark', open || line));
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    // Its text changes with the fold (the summary), so a second tap is told by this name (dom.js isStrayTap).
    head.dataset.pmTap = title;
    return makeRowActivatable(head, onToggle);
}

// Seen only: aria-expanded says it.
function foldMark(className, folds) {
    const mark = el('span', className, folds ? '−' : '+');
    mark.setAttribute('aria-hidden', 'true');
    return mark;
}

// The heading of a group with buttons at its right end: the word folds the group, its mark right after it.
function headWithTools(title, open, summary, onToggle, tools, line = false) {
    const head = el('div', 'pm-quickbar-head pm-quickbar-toolhead');
    const fold = el('span', 'pm-quickbar-toolfold');
    fold.append(el('span', 'pm-quickbar-headlabel', title));
    if (!open) fold.append(el('span', 'pm-quickbar-foldsummary', summary));
    fold.append(foldMark('pm-quickbar-toolfoldmark', open || line));
    fold.setAttribute('aria-expanded', open ? 'true' : 'false');
    fold.dataset.pmTap = title;
    const right = el('div', 'pm-quickbar-headtools');
    right.append(...tools);
    head.append(makeRowActivatable(fold, onToggle), right);
    return head;
}

/* What can be done with the combination at this moment, for the version group's heading line, one case at a time and
   the one that goes soonest first: a version deleted or written over is brought back only until the next save; a
   combination changed off its version is saved over it or as a new one; the unsaved one the last version replaced
   comes back; and the version linked to the open chat's character goes on, when a link was held back by an outside
   edit, made in this chat, or left by hand since. Each: its word, what it says in full, what it does, its name. */
function versionActs(s, character) {
    const gone = peekUndo(s.avatar, s.persona);
    if (gone?.kind === 'version' || gone?.kind === 'overwrite') return [[undoWords(gone).button, undoWords(gone).row, () => undoFromPanel(), 'undo']];
    const modified = modifiedVersion(s.persona);
    const asNew = [STRINGS.quick.newVersion, STRINGS.quick.newVersionAria, () => versions.add(), 'new'];
    if (modified) return [[STRINGS.manager.overwrite, STRINGS.common.saveToVersion(modified.name ?? ''), () => versions.overwrite(modified.id), 'overwrite'], asNew];
    const combo = peekCombo(s.avatar);
    if (combo) return [[STRINGS.quick.restoreShort, STRINGS.common.restorePrevious(combo.label), () => versions.restorePrevious(), 'restore']];
    const due = character ? linkedVersion(s.persona, character) : null;
    if (due && !versionAlreadyApplied(s.persona, due.id) && versionApplicable(s.persona, due.id)) {
        return [[STRINGS.quick.linkShort, STRINGS.quick.linkApply(due.name ?? ''), () => applyVersion(due.id), 'link']];
    }
    return [];
}

function versionGroup(s, writable) {
    const box = el('div', 'pm-quickbar-group');
    const open = versionFold.isOpen(s);
    const list = s.persona.versions;
    const count = list.length;
    const lined = !open && !!count && versionFold.hasLine(s);
    const character = characterKey(freshContext());
    /* In the heading's own line, which is as tall without them: as rows of their own over the versions they pushed the
       choices below down from under the finger that had just changed one. */
    const tools = versionActs(s, character).map(([word, spoken, act, name]) => {
        const btn = button('pm-quickbar-btn', word, act, writable);
        btn.setAttribute('aria-label', spoken);
        btn.title = spoken;
        btn.dataset.pmAct = name;
        return btn;
    });
    box.append(headWithTools(STRINGS.quick.headVersion, open, count ? STRINGS.quick.foldCount(count) : STRINGS.common.none, () => versionFold.toggle(!!count), tools, lined));
    /* Folded: the versions on one line, a tap applying one, so the most used action needs no
       unfolding. The rows, with their tools and the save row, are the unfolded group. */
    if (!open) {
        if (!lined) return box;
        const line = el('div', 'pm-quickbar-chips pm-quickbar-vchips');
        for (const version of list) {
            // Filled only while the combination in use is this version's: once a choice moved
            // off it, a tap puts the version back.
            const applied = versionAlreadyApplied(s.persona, version.id);
            const chip = chipButton(version.name ?? '', applied, () => applyVersion(version.id), writable);
            chip.dataset.pmVersion = version.id;
            line.append(chip);
        }
        box.append(line);
        return box;
    }
    if (!count) box.append(el('div', 'pm-quickbar-note', STRINGS.quick.noVersions));
    list.forEach((version, index) => {
        const open = versionToolsOpen(s, version.id);
        // Siblings: nested, a keypress on [⋯] would bubble into the row and apply the version.
        const line = el('div', `pm-quickbar-vrow${open ? ' pm-quickbar-vrow-open' : ''}`);
        line.dataset.pmVersion = version.id;
        const row = rowOf(version.name ?? '', writable ? () => { if (!rowTapTooSoon()) applyVersion(version.id); } : null);
        const linked = !!character && linkedCharacters(version).includes(character);
        if (linked) row.append(el('span', 'pm-quickbar-vlink', STRINGS.manager.linkHead));
        if (s.persona.defaultVersionId === version.id) row.append(el('span', 'pm-quickbar-vlink', STRINGS.manager.defaultVersionMark));
        row.append(checkMark(version.id === s.persona.activeVersionId));
        line.append(row);
        line.append(versionMoreButton(version, open, writable));
        box.append(line);
        if (open) box.append(versionTools(version, index, count, writable, character, linked));
    });
    box.append(rowOf(STRINGS.quick.saveCurrentAsVersion, writable ? () => versions.add() : null));
    return box;
}

/* Items with more than one choice, each with its choice in a select: changing a single item's
   choice took a trip into the manager's edit tab. An item with one choice has nothing to pick,
   so a persona without such items gets no group at all. */
function itemPicksGroup(s, writable) {
    const persona = s.persona;
    const items = (persona?.sections ?? []).filter(section => section && (persona.variants?.[section.id] ?? []).length > 1);
    if (!items.length) return null;
    // Folds like the version and name groups, open unless the user shut it.
    const box = el('div', 'pm-quickbar-group');
    const open = picksFold.isOpen(s);
    box.append(foldHead(STRINGS.quick.headItems, open, () => picksFold.toggle(), STRINGS.quick.foldCount(items.length)));
    if (!open) return box;
    const grid = el('div', 'pm-quickbar-picks');
    for (const section of items) {
        const { options, picked } = pickOptions(persona, section.id);
        const select = rosterSelect(options, picked, STRINGS.manager.activeChoiceAria(section.name ?? ''), writable,
            value => pickFromPanel(section.id, value));
        select.dataset.pmPickSection = section.id;
        const cell = el('label', 'pm-quickbar-pickcell');
        cell.append(el('span', 'pm-quickbar-pickname', section.name ?? ''), select);
        grid.append(cell);
    }
    box.append(grid);
    return box;
}

function pickFromPanel(sectionId, variantId) {
    const s = guardAvatar();
    if (!s?.persona) return;
    // A native picker left open across a redraw can answer for a persona no longer shown.
    if (!pickApplicable(s.persona, sectionId, variantId)) { scheduleDraw(); return; }
    if (s.persona.activePicks?.[sectionId] === variantId) return;
    if (!asOwnChoice(s.avatar, () => setPick(s.persona, sectionId, variantId, detail => commit('pick', detail)))) scheduleDraw();
}

/* Version tools: [⋯] opens a row's tools in place, one row at a time, on the persona it was
   opened for. */
let versionToolsAt = null;

/* Duplicate and move put another version's row under the finger, so a row tap this soon after
   a tool is the tool's double tap (Android's double-tap timeout is 300ms). */
const TOOL_SETTLE_MS = 500;
let toolTappedAt = 0;

function rowTapTooSoon() {
    return Date.now() - toolTappedAt < TOOL_SETTLE_MS;
}

function versionToolsOpen(s, versionId) {
    return versionToolsAt !== null && versionToolsAt.avatar === s?.avatar && versionToolsAt.id === versionId;
}

function toggleVersionTools(versionId) {
    const s = getState();
    versionToolsAt = versionToolsOpen(s, versionId) ? null : { avatar: s?.avatar ?? null, id: versionId };
    if (!redrawGroup('version')) { scheduleDraw(); return; }
    const tools = document.querySelector(`#${PANEL_ID} .pm-quickbar-vtools`);
    if (tools) showOpened(tools.previousElementSibling, tools);
}

// What a tap opened under its row, brought into view where that was the lowest one, but never so far that a tall
// one takes the row out of it.
export function showOpened(row, opened) {
    opened.scrollIntoView?.({ block: 'nearest' });
    row?.scrollIntoView?.({ block: 'nearest' });
}

function versionMoreButton(version, open, writable) {
    const btn = button('pm-quickbar-btn pm-quickbar-vmore', '⋯', () => toggleVersionTools(version.id), writable);
    btn.setAttribute('aria-label', STRINGS.quick.versionToolsAria(version.name ?? ''));
    btn.title = STRINGS.quick.versionToolsAria(version.name ?? '');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    return btn;
}

// character: the open chat's, or null; linked says whether the version is linked to it.
function versionTools(version, index, count, writable, character, linked) {
    const bar = el('div', 'pm-manager-actions pm-quickbar-vtools');
    const atTop = index === 0;
    const atEnd = index === count - 1;
    for (const [label, action, enabled, danger] of [
        [STRINGS.common.rename, () => versions.rename(version.id), true, false],
        [STRINGS.manager.overwrite, () => versions.overwrite(version.id), true, false],
        [STRINGS.common.duplicate, () => duplicateVersion(version.id), true, false],
        [STRINGS.manager.moveUp, () => versions.move(version.id, -1), !atTop, false],
        [STRINGS.manager.moveDown, () => versions.move(version.id, 1), !atEnd, false],
        ...(character ? [[linked ? STRINGS.quick.unlinkHere : STRINGS.quick.linkHere,
            () => versions.link(version.id, character, !linked), true, false]] : []),
        [STRINGS.common.remove, () => versions.remove(version.id), true, true],
    ]) {
        const run = () => { toolTappedAt = Date.now(); action(); };
        const btn = button(`pm-quickbar-btn${danger ? ' pm-manager-danger' : ''}`, label, run, writable && enabled);
        if (label === STRINGS.quick.linkHere || label === STRINGS.quick.unlinkHere) btn.dataset.pmFocus = 'link';
        bar.append(btn);
    }
    return bar;
}

function duplicateVersion(versionId) {
    const copy = versions.duplicate(versionId);
    // The tools move to the copy, which is usually renamed or changed next.
    if (copy) versionToolsAt = { avatar: panelAvatar, id: copy.id };
}

// The version group's [삭제 취소] and [덮어쓰기 취소], as the manager's banner: refused once anything else
// changed the record since.
function undoFromPanel() {
    const s = guardAvatar();
    if (!s?.persona) return;
    void takeBackDelete(s.avatar, s.persona, commit, () => guardAvatar()).then(scheduleDraw);
}

// What a way back says, by what it is from (manager-pure.js armUndo): over the manager's tab, on its button, in full
// for the quick panel's, once taken, and when it cannot be.
export function undoWords({ kind, label }) {
    if (kind === 'replace') {
        return {
            banner: STRINGS.manager.replacedBanner(label), button: STRINGS.manager.replacedButton,
            done: STRINGS.manager.replacedDone, stale: STRINGS.manager.replacedStale,
        };
    }
    if (kind === 'overwrite') {
        return {
            banner: STRINGS.manager.overwriteBanner(label), button: STRINGS.manager.overwriteBack, row: STRINGS.quick.overwriteBackRow(label),
            done: STRINGS.manager.overwriteBackDone, stale: STRINGS.manager.overwriteBackStale,
        };
    }
    return {
        banner: STRINGS.manager.undoBanner(label), button: STRINGS.manager.undoButton, row: STRINGS.quick.undoRow(label),
        done: STRINGS.manager.undoDone, stale: STRINGS.manager.undoStale,
    };
}

// The way back of both screens: the record goes back to what it was before the delete, or before a copy
// or a file took its place, unless anything else changed it since. write(kind, detail, options) is
// the screen's commit, guard() its own check that a save would be taken, asked again after a question.
export async function takeBackDelete(avatar, persona, write, guard) {
    const entry = peekUndo(avatar);
    if (!entry) return;
    const words = undoWords(entry);
    const lost = draftsLostTo(entry, avatar, persona);
    if (lost.length) {
        if (!await askConfirm(STRINGS.manager.confirmUndoDraft(words.button))) return;
        // Saved, taken back or replaced while the question was up, or no longer to be written.
        if (guard()?.persona !== persona || peekUndo(avatar) !== entry) return;
    }
    clearUndo(avatar);
    if (!applyUndo(entry, persona)) { notify('warning', words.stale); return; }
    for (const { sectionId, variantId } of lost) dropDraft(avatar, sectionId, variantId);
    // Neither a version's delete nor an overwrite changed the description, so taking them back does not claim to.
    const kind = { replace: 'undo-replace', overwrite: 'undo-overwrite' }[entry.kind] ?? 'undo-delete';
    const put = () => write(kind, entry.label, entry.kind === 'version' || entry.kind === 'overwrite' ? { write: false } : {});
    if (asBefore(avatar, put)) notify('success', words.done);
}

/* Per-language names. No scope choice, unlike the manager: this panel shows the persona being
   played, and renaming just its list entry would break personas[avatar] === name1, which
   identifies it. */

function toggleAutoName() {
    const s = getState();
    if (!rosterWritable(s)) { notify('error', STRINGS.quick.namesNeedWritable); return; }
    setAutoName(!s.root.settings.autoLocalName);
}

// The same setting as the settings drawer's checkbox; writeSetting announces it, so every screen
// follows. On acts on the current chat right away; off cancels whatever was queued.
export function setAutoName(on) {
    if (!writeSetting('autoLocalName', on)) return;
    if (on) scheduleAutoName();
    else cancelAutoName();
}

/* One tap applies (logged; another language's tap undoes it); only a name the chat already uses
   asks first. One at a time, the question's await included. */
let nameApplyRunning = false;

async function applyLocalName(lang, name) {
    if (nameApplyRunning) return;
    nameApplyRunning = true;
    try { await applyLocalNameNow(lang, name); } finally { nameApplyRunning = false; }
}

async function applyLocalNameNow(lang, name) {
    const s = guardAvatar();
    if (!s?.avatar) return;
    const startAvatar = s.avatar;
    const ctx = freshContext();
    // The list name alone says nothing of the chat: the manager's [목록] scope leaves name1 behind,
    // and a tap here catches it up.
    if (nameApplyUnchanged(ctx?.powerUserSettings?.personas?.[startAvatar], ctx?.name1, name, true)) {
        notify('info', STRINGS.manager.nothingChanged);
        return;
    }
    if (nameClash(ctx, name) && !(await askConfirm(STRINGS.quick.confirmNameClash(name)))) return;
    // The persona being played may have changed during the question.
    if (!inUse(startAvatar)) {
        notify('error', STRINGS.common.personaChanged);
        return;
    }
    const result = await applyPersonaName(startAvatar, name);
    if (!result?.ok) {
        notify('error', result?.reason === 'taken'
            ? STRINGS.manager.localNameTaken
            : STRINGS.manager.localNameApplyFailed);
        scheduleDraw();
        return;
    }
    logFor(startAvatar, 'name-apply', `${STRINGS.common.languageNames[lang] ?? lang}: ${name}`);
    notify('info', STRINGS.manager.localNameApplied(name));
    scheduleDraw();
}

function namesGroup(s, writable) {
    const box = el('div', 'pm-quickbar-group');
    const open = namesFold.isOpen(s);
    const names = s.persona?.names ?? {};
    const listed = NAME_LANGUAGES
        .map(lang => ({ lang, name: String(names[lang] ?? '').trim() }))
        .filter(entry => entry.name);
    // Automatic naming has nothing to act on without a registered name.
    const summary = listed.length
        ? STRINGS.quick.foldCount(listed.length) + (s.settings.autoLocalName ? STRINGS.common.dotSeparator + STRINGS.quick.foldAuto : '')
        : STRINGS.common.none;
    const lined = !open && !!listed.length && namesFold.hasLine(s);
    box.append(foldHead(STRINGS.quick.headNames, open, () => namesFold.toggle(!!listed.length), summary, lined));
    // Trimmed like the registered names it is compared with.
    const current = String(freshContext()?.powerUserSettings?.personas?.[s.avatar] ?? '').trim();
    // Folded like the versions: the names on one line, a tap applying one. A name two languages share stands once.
    if (!open) {
        if (!lined) return box;
        const line = el('div', 'pm-quickbar-chips pm-quickbar-nchips');
        for (const name of new Set(listed.map(entry => entry.name))) {
            const langs = listed.filter(entry => entry.name === name).map(entry => entry.lang);
            const chip = chipButton(name, name === current, () => applyLocalName(langs[0], name), writable);
            chip.title = `${langs.map(lang => STRINGS.common.languageNames[lang] ?? lang).join(', ')}: ${name}`;
            chip.setAttribute('aria-label', chip.title);
            line.append(chip);
        }
        box.append(line);
        return box;
    }
    if (!listed.length) {
        box.append(el('div', 'pm-quickbar-note', STRINGS.quick.noLocalNames));
        box.append(rowOf(STRINGS.quick.localNamesElsewhere, () => {
            if (!requestManager('compose')) notify('error', STRINGS.common.openManagerFailed);
        }));
        return box;
    }
    for (const entry of listed) {
        const row = el('div', 'pm-row pm-quickbar-row pm-quickbar-namerow');
        row.append(el('span', 'pm-quickbar-lang', STRINGS.common.languageNames[entry.lang] ?? entry.lang));
        row.append(el('span', 'pm-quickbar-name', entry.name));
        row.append(checkMark(entry.name === current));
        if (writable) makeRowActivatable(row, () => applyLocalName(entry.lang, entry.name));
        else row.classList.add('pm-disabled');
        box.append(row);
    }
    const auto = rowOf(STRINGS.quick.autoNameRow, writable ? () => toggleAutoName() : null);
    auto.append(checkMark(s.settings.autoLocalName));
    box.append(auto);
    return box;
}

// The sort and view controls and the item choices, each with its caption as the aria label.
function rosterSelect(options, value, caption, writable, onChange) {
    const select = selectOf('pm-quickbar-sort', options, value, onChange);
    select.disabled = !writable;
    select.setAttribute('aria-label', caption);
    return select;
}

export function chipButton(label, active, onClick, writable = true) {
    const chip = button('pm-quickbar-chip' + (active ? ' pm-quickbar-chip-active' : ''), label, onClick, writable);
    chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    return chip;
}

function chipsRow(view, writable) {
    if (!view.chips.length) return null;
    const row = el('div', 'pm-quickbar-chips');
    row.append(chipButton(STRINGS.quick.chipAll, view.activeLabelId == null, () => setRosterSetting('activeLabelId', null, true), writable));
    // A group with no living members is shown but not tappable: the view would fall
    // back to everyone, so the tap would only cost two saves.
    for (const label of view.chips) {
        row.append(chipButton(label.name ?? '', label.id === view.activeLabelId, () => setRosterSetting('activeLabelId', label.id, true),
            writable && label.members.length > 0));
    }
    return row;
}

// Bulk actions read the selection and the root when they run, never from the draw.
function selectedPersonas(root) {
    const out = [];
    for (const avatar of selectedAvatars) {
        const persona = getPersona(root, avatar);
        if (persona) out.push(persona);
    }
    return out;
}

function bulkWritableRoot() {
    const root = getRoot();
    if (!root) { notify('error', STRINGS.manager.refusalNoRoot); return null; }
    if (root.readOnly) { notify('error', STRINGS.common.readOnly); return null; }
    if (!selectedAvatars.length) { notify('info', STRINGS.quick.bulkNothing); return null; }
    return root;
}

function bulkSave() {
    saveSettings();
    // refresh() first: pm:changed redraws from getState(), which could hold a deleted persona.
    refresh();
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('pm:changed'));
    scheduleDraw();
}

async function bulkAddTag() {
    const root = bulkWritableRoot();
    if (!root) return;
    const tag = await askText(STRINGS.quick.bulkTagPrompt, '');
    if (!tag || !tag.trim()) return;
    const after = getRoot();
    if (!after || after.readOnly) return;
    // adoptFor seeds from the existing text: an empty entry would look diverged, and revert
    // would write '' over the real description. Whole, whatever the adopt mode: a tag is no
    // reason to retitle and reorder descriptions nobody asked to split.
    const targets = [];
    for (const avatar of selectedAvatars) {
        const persona = adoptFor(avatar, { mode: 'whole' });
        if (persona) targets.push(persona);
    }
    const trimmed = tag.trim();
    let n = 0;
    for (const persona of targets) {
        // addTag's own answer, so personas that already had the tag are not logged.
        if (addTag(persona, trimmed)) {
            n++;
            addLog(persona, 'tag-add', trimmed, Date.now());
        }
    }
    notify('info', n ? STRINGS.quick.bulkTagAdded(n) : STRINGS.quick.bulkTagNoChange);
    bulkSave();
}

async function bulkRemoveTag() {
    const root = bulkWritableRoot();
    if (!root) return;
    const present = tagsAcross(selectedPersonas(root));
    if (!present.length) { notify('info', STRINGS.quick.bulkTagNone); return; }
    const tag = await askChoice(STRINGS.quick.bulkTagRemovePrompt, present);
    if (!tag) return;
    const after = getRoot();
    if (!after || after.readOnly) return;
    let n = 0;
    for (const persona of selectedPersonas(after)) {
        if (removeTag(persona, tag)) { n++; addLog(persona, 'tag-remove', tag, Date.now()); }
    }
    notify('info', n ? STRINGS.quick.bulkTagRemoved(n) : STRINGS.quick.bulkTagNoChange);
    bulkSave();
}

async function bulkGroup() {
    const root = bulkWritableRoot();
    if (!root) return;
    // By index, as two groups may share a name; unnamed ones go first, since askChoiceIndex
    // drops empty strings and would shift the indexes.
    const named = root.labels.filter(label => typeof label.name === 'string' && label.name);
    if (!named.length) { notify('info', STRINGS.manager.groupsEmpty); return; }
    const picked = await askChoiceIndex(STRINGS.quick.bulkGroupPrompt, named.map(label => label.name));
    if (picked < 0) return;
    const after = getRoot();
    if (!after || after.readOnly) return;
    const label = after.labels.find(entry => entry.id === named[picked].id);
    if (!label) return;
    const added = selectedAvatars.filter(avatar => !label.members.includes(avatar));
    label.members.push(...added);
    notify('info', added.length ? STRINGS.quick.bulkGrouped(label.name ?? '', added.length) : STRINGS.quick.bulkTagNoChange);
    bulkSave();
}

/* Deleting SillyTavern personas, from either screen. SillyTavern owns them, so its own
   /persona-delete does the work: by avatar key, which names one persona even when names repeat,
   and silent, since this asks first and SillyTavern's own popup could sit under our modal screen.
   One at a time, each checked against the persona list after. Our record of each deleted persona
   goes as soon as SillyTavern's entry is gone (its items, versions and history describe a persona
   that no longer exists); the asset folder's pictures stay on the server, where a chat can still
   show them by folder name, and the folder is retired so a later persona with the same file name
   gets its own. One delete runs at a time, whichever screen asks. Answers { deleted }, or null
   when nothing ran. */
const DELETE_COMMANDS = Object.freeze(['persona-delete']);
// How long one command is waited for: with several chat connections SillyTavern asks which
// persona to use next, in a popup that can sit under our screen. The entry is gone by then.
const DELETE_COMMAND_WAIT_MS = 15000;
const FILES_WAIT_MS = 5000;

// What a promise answers, or undefined once the time is up: a server gone to sleep answers nothing.
export async function within(ms, promise) {
    let timer = 0;
    try {
        return await Promise.race([promise, new Promise(resolve => { timer = setTimeout(resolve, ms); })]);
    } finally {
        clearTimeout(timer);
    }
}
// { chat }: the one open as the deletes began, whose persona deletePersonasNow sees to.
let personaDeleteRunning = null;
// Deletes SillyTavern was asked for and had not answered when the wait ended.
const lateDeletes = new Set();

const listedPersonas = () => personaNames(freshContext());

/* With several personas connected to the character SillyTavern asks which one to use, after every delete
   too, in a popup of its own under our screen. From 1.20.0 on it asks its listeners first
   (PERSONA_SELECTION_REQUESTED): the one in use (used()) while it is among them, else none, and no answer for
   another chat than the one given. Answers the way to stop, or null on a build without the event. */
function answerPersonaRequests(used, chat) {
    const { eventSource, event_types: types } = freshContext() ?? {};
    if (!types?.PERSONA_SELECTION_REQUESTED) return null;
    const answer = request => {
        if (freshContext()?.chatId === chat) request.selected = request.personas?.includes(used()) ? used() : null;
    };
    eventSource.on(types.PERSONA_SELECTION_REQUESTED, answer);
    return () => eventSource.removeListener(types.PERSONA_SELECTION_REQUESTED, answer);
}

export function personaDeleteAvailable() {
    return !!pickPersonaCommand(freshContext()?.SlashCommandParser?.commands, DELETE_COMMANDS);
}

function planDeleteNow(picked) {
    const ctx = freshContext();
    return planPersonaDelete(picked, ctx?.powerUserSettings?.personas, getState()?.avatar ?? null, {
        defaultAvatar: ctx?.powerUserSettings?.default_persona ?? null,
        lockedAvatar: ctx?.chatMetadata?.persona ?? null,
    });
}

/* Why a delete of the picked personas cannot run, or null: checked before any question, here
   and by the manager before it asks about working copies. */
export function personaDeleteRefusal(picked) {
    if (!personaDeleteAvailable()) return { level: 'error', message: STRINGS.common.personaDeleteNoCommand };
    const root = getRoot();
    if (!root || root.readOnly) return { level: 'error', message: STRINGS.common.personaDeleteReadOnly };
    const plan = planDeleteNow(picked);
    if (plan.leavesNone) return { level: 'error', message: STRINGS.common.personaDeleteKeepOne };
    if (!plan.targets.length && !plan.unsafe.length) return { level: 'info', message: STRINGS.common.personaDeleteNothing };
    return null;
}

// onStart runs once the question is answered yes, as the deletes begin.
export async function deletePersonas(picked, { onStart } = {}) {
    if (personaDeleteRunning) { notify('info', STRINGS.manager.busyAlready); return null; }
    personaDeleteRunning = { chat: freshContext()?.chatId };
    try {
        return await deletePersonasNow(picked, onStart);
    } finally {
        personaDeleteRunning = null;
        // SillyTavern was through with its choice each time: whoever comes on from here is not that.
        deleteTold = 0;
    }
}

// Our record of a persona, with what this session keeps about it.
function dropRecord(root, avatar) {
    delete root.personas[avatar];
    forgetSession(avatar);
}

// The ways back into a record that is gone, which a later 관리 시작 would offer again, and the mark that
// its picture is backed up, which would leave the next picture written over it without a backup.
export function forgetSession(avatar) {
    clearUndo(avatar);
    clearCombo(avatar);
    resetBackupSession(avatar);
}

// SillyTavern says a persona is gone (index.js). True for one of our own deletes that came in late: its record goes too.
export function finishLateDelete(avatar) {
    if (!lateDeletes.delete(avatar)) return false;
    forgetPersona(avatar);
    notify('success', STRINGS.common.personaDeleted(1));
    return true;
}

// Our record, lastUsed entry and group places of a persona SillyTavern no longer lists.
export function forgetPersona(avatar) {
    const root = getRoot();
    if (!root || root.readOnly) return;
    retireFolderKey(root, root.personas?.[avatar]);
    delete root.lastUsed[avatar];
    dropRecord(root, avatar);
    leaveGroups(root.labels, [avatar]);
    selectedAvatars = selectedAvatars.filter(id => id !== avatar);
    saveSettings();
}

// The persona pictures on the server, or null where that cannot be told.
export async function personaFiles() {
    const files = await within(FILES_WAIT_MS, Promise.resolve(getPreciseApi()?.getUserAvatars?.(false)).catch(() => null));
    return Array.isArray(files) && files.length ? files : null;
}

/* An entry whose picture file is gone already, as after a delete the page was reloaded in, before SillyTavern's
   save: SillyTavern does not show such a persona and refuses to delete it, so the entry goes here. */
async function dropFileless(avatar) {
    const files = await personaFiles();
    const ctx = freshContext();
    const pu = ctx?.powerUserSettings;
    if (!files || files.includes(avatar) || !pu?.personas) return false;
    // With its locks, as SillyTavern's own delete does.
    delete pu.personas[avatar];
    delete pu.persona_descriptions?.[avatar];
    if (pu.default_persona === avatar) pu.default_persona = null;
    if (ctx.chatMetadata?.persona === avatar) {
        delete ctx.chatMetadata.persona;
        saveChatNow(ctx);
    }
    return true;
}

async function deletePersonasNow(picked, onStart) {
    const refusal = personaDeleteRefusal(picked);
    if (refusal) { notify(refusal.level, refusal.message); return null; }
    const plan = planDeleteNow(picked);
    if (plan.unsafe.length) notify('warning', STRINGS.common.personaDeleteUnsafe(plan.unsafe.length));
    if (!plan.targets.length) return null;
    const list = namesForQuestion(plan.names, 3, STRINGS.common.nameListMore);
    const notes = [
        plan.activeIncluded && STRINGS.common.personaDeleteActiveNote,
        plan.defaultIncluded && STRINGS.common.personaDeleteDefaultNote,
        plan.lockedIncluded && STRINGS.common.personaDeleteLockedNote,
    ].filter(Boolean).join('\n');
    if (!(await askConfirm(STRINGS.common.confirmPersonaDelete(plan.targets.length, list, notes)))) return null;
    // Checked again after the question: the list can change meanwhile.
    const again = personaDeleteRefusal(picked);
    if (again) { notify(again.level, again.message); return null; }
    const command = pickPersonaCommand(freshContext()?.SlashCommandParser?.commands, DELETE_COMMANDS);
    const targets = planDeleteNow(picked).targets;
    if (!targets.length) return null;
    onStart?.();
    const deleted = [];
    const failed = [];
    const chat = freshContext()?.chatId;
    /* used: the persona to go on with. on: the one on by now, as SillyTavern chooses the chat's persona anew after each delete
       (personas.js deletePersona). Another one than it would choose, put on while the one before is still there, is the
       user's own pick: for one deleted it takes the first there is. */
    let used = activeNow().avatar;
    let on = used;
    const noteOwnPick = () => {
        const now = activeNow().avatar;
        if (!now || now === on) return;
        const ctx = freshContext();
        if (![chosenBySillyTavern(ctx), ctx?.powerUserSettings?.default_persona].includes(now) && Object.hasOwn(listedPersonas(), on ?? '')) used = now;
        on = now;
    };
    const { eventSource, event_types: types } = freshContext() ?? {};
    const told = [types?.PERSONA_DELETED, types?.PERSONA_CHANGED].filter(Boolean);
    for (const type of told) eventSource.on(type, noteOwnPick);
    const answering = answerPersonaRequests(() => used, chat);
    for (const avatar of targets) {
        const before = Object.keys(listedPersonas());
        // 'done', 'refused', or undefined where no answer came in time.
        const answer = await within(DELETE_COMMAND_WAIT_MS, Promise.resolve().then(() => runCommand(`/${command} persona=${commandArg(avatar)} silent=true`))
            .then(() => 'done', e => { console.warn(`[${MODULE_NAME}] ${command} failed`, e); return 'refused'; }));
        let gone = await waitFor(() => !Object.hasOwn(listedPersonas(), avatar), undefined, CREATE_WAIT_TURNS);
        if (!gone && answer === 'done') gone = await dropFileless(avatar);
        if (gone) { deleted.push(avatar); forgetPersona(avatar); } else failed.push(avatar);
        if (!gone && !answer) lateDeletes.add(avatar);
        noteOwnPick();
        // Before 1.20 SillyTavern asked the user which of the connected ones to go on with: that is the answer.
        if (!answering && asksWhich(freshContext())) used = on;
        // Only picked personas may leave the list: any other means the command read another
        // persona, and no further delete is sent.
        const now = listedPersonas();
        if (before.some(key => !targets.includes(key) && !Object.hasOwn(now, key))) {
            notify('error', STRINGS.common.personaDeleteStopped);
            break;
        }
    }
    answering?.();
    for (const type of told) eventSource.removeListener(type, noteOwnPick);
    noteOwnPick();
    // A picked persona that left the list without its own turn (a stop, or SillyTavern taking it
    // early) is gone all the same, and its record goes with it.
    for (const avatar of targets) {
        if (deleted.includes(avatar) || Object.hasOwn(listedPersonas(), avatar)) continue;
        // Answered late: given up on, it went a moment after.
        if (failed.includes(avatar)) failed.splice(failed.indexOf(avatar), 1);
        lateDeletes.delete(avatar);
        deleted.push(avatar);
        forgetPersona(avatar);
    }
    // A persona put on by hand gave way to the locked or default one with SillyTavern's choice: it goes back on. Deleted
    // itself, it leaves the choice to SillyTavern, which goes on with one deleted without it (dropFileless): the
    // default one takes over then, or the first there is. Another chat, open by now, has a persona of its own.
    const listed = listedPersonas();
    const next = [used, activeNow().avatar, freshContext()?.powerUserSettings?.default_persona, ...Object.keys(listed)].find(avatar => Object.hasOwn(listed, avatar ?? ''));
    if (deleted.length && next && freshContext()?.chatId === chat && activeNow().avatar !== next) {
        sentBack = next;
        await switchPersona(next, listed[next], { quiet: true });
    }
    if (deleted.length) bulkSave();
    if (deleted.length) notify('success', STRINGS.common.personaDeleted(deleted.length));
    if (failed.length) notify('error', STRINGS.common.personaDeleteFailed(failed.length));
    return { deleted };
}

// The quick panel's half: the picked personas, then select mode ends once none is picked. The
// deleted ones left the picks in forgetPersona; those refused stay for another try, and so do any
// picked while the run was on.
async function bulkDeletePersonas() {
    if (!bulkWritableRoot()) return;
    const result = await deletePersonas([...selectedAvatars]);
    if (!result) return;
    if (!selectedAvatars.length) selectMode = false;
    scheduleDraw();
}

async function bulkDelete() {
    const root = bulkWritableRoot();
    if (!root) return;
    const count = selectedAvatars.filter(a => getPersona(root, a)).length;
    // Selected, but none has managed data: the usual state for most of a roster.
    if (!count) { notify('info', STRINGS.quick.bulkNoManaged(selectedAvatars.length)); return; }
    if (!await askConfirm(STRINGS.quick.confirmBulkDelete(count))) return;
    const after = getRoot();
    if (!after || after.readOnly) return;
    const deleted = [];
    for (const avatar of selectedAvatars) {
        if (!after.personas?.[avatar]) continue;
        dropRecord(after, avatar);
        deleted.push(avatar);
    }
    // Unmanaged ones can be grouped too and stay.
    leaveGroups(after.labels, deleted);
    selectedAvatars = [];
    selectMode = false;
    notify('info', STRINGS.quick.bulkDeleted(deleted.length));
    bulkSave();
}

// Shared by the select-all label and its action, so the two never disagree.
function everyVisiblePicked() {
    return rosterVisible.length > 0 && rosterVisible.every(a => selectedAvatars.includes(a));
}

/* The bulk bar's one [삭제]: which delete is meant is asked first, since the two differ in what
   is lost. Each delete then asks its own confirmation, one popup after the other. */
async function bulkDeleteChoice() {
    if (!bulkWritableRoot()) return;
    const options = [STRINGS.quick.bulkDeleteScopeData];
    // Off on a SillyTavern build without /persona-delete.
    if (personaDeleteAvailable()) options.push(STRINGS.quick.bulkDeleteScopePersona);
    const picked = await askChoiceIndex(STRINGS.quick.bulkDeleteScopePrompt(selectedAvatars.length), options);
    if (picked === 0) await bulkDelete();
    else if (picked === 1) await bulkDeletePersonas();
}

/* Two fixed lines that stay in view while the list scrolls under them: the count with select-all
   and the way out, then the actions, the delete set apart at the right. */
function bulkBar(writable) {
    const bar = el('div', 'pm-quickbar-bulk');
    const top = el('div', 'pm-quickbar-bulkrow');
    top.append(el('div', 'pm-quickbar-bulkcount', STRINGS.quick.selectedCount(selectedAvatars.length)));
    const row = el('div', 'pm-quickbar-bulkrow');
    const pickAll = el('button', 'pm-quickbar-btn',
        everyVisiblePicked() ? STRINGS.quick.selectNone : STRINGS.quick.selectAll);
    pickAll.type = 'button';
    pickAll.dataset.pmPickall = '1';
    pickAll.dataset.pmTap = STRINGS.quick.selectAll;
    // Nothing on screen means nothing to select.
    if (!rosterVisible.length) disable(pickAll);
    pickAll.addEventListener('click', () => {
        // A union or a difference with what is on screen, so picks on other pages survive.
        if (!rosterVisible.length) return;
        selectedAvatars = everyVisiblePicked()
            ? selectedAvatars.filter(avatar => !rosterVisible.includes(avatar))
            : [...new Set([...selectedAvatars, ...rosterVisible])];
        scheduleDraw();
    });
    top.append(pickAll);
    top.append(button('pm-quickbar-btn', STRINGS.quick.selectModeEnd, () => {
        selectMode = false;
        selectedAvatars = [];
        scheduleDraw();
    }));
    // Always given their handlers: markSelection turns them on and off as picks change, without
    // a draw. Each handler checks the selection and the root again when it runs.
    const active = writable && selectedAvatars.length > 0;
    for (const [label, action, danger] of [
        [STRINGS.quick.bulkTagAdd, () => bulkAddTag(), false],
        [STRINGS.quick.bulkTagRemove, () => bulkRemoveTag(), false],
        [STRINGS.quick.bulkGroup, () => bulkGroup(), false],
        [STRINGS.common.remove, () => bulkDeleteChoice(), true],
    ]) {
        const btn = button(`pm-quickbar-btn${danger ? ' pm-manager-danger pm-quickbar-bulkdelete' : ''}`, label, action);
        btn.dataset.pmBulkact = '1';
        btn.dataset.pmWritable = writable ? '1' : '0';
        if (!active) disable(btn);
        row.append(btn);
    }
    bar.append(top, row);
    return bar;
}

function selectToggleButton(writable) {
    // State shows in fill and aria-pressed, not a longer label. Leaving drops the selection.
    const btn = button(`pm-quickbar-btn${selectMode ? ' pm-manager-primary' : ''}`, STRINGS.quick.selectToggle, () => {
        selectMode = !selectMode;
        if (!selectMode) selectedAvatars = [];
        else { editMode = false; expandedAvatar = null; }
        scheduleDraw();
    }, writable);
    btn.setAttribute('aria-pressed', selectMode ? 'true' : 'false');
    return btn;
}

function toggleSelected(avatarId) {
    const i = selectedAvatars.indexOf(avatarId);
    if (i === -1) selectedAvatars.push(avatarId);
    else selectedAvatars.splice(i, 1);
    if (!markSelection(avatarId)) scheduleDraw();
}

function editToggleButton(writable) {
    const btn = button('pm-quickbar-btn', STRINGS.quick.groupEditToggle, () => {
        editMode = !editMode;
        if (!editMode) expandedAvatar = null;
        // The modes exclude each other: a row tap answers select mode first.
        else if (selectMode) { selectMode = false; selectedAvatars = []; }
        scheduleDraw();
    }, writable);
    btn.setAttribute('aria-pressed', editMode ? 'true' : 'false');
    return btn;
}

// Under the controls while group edit is on: what a row tap does now, and the way out. Select
// mode has the bulk bar for this.
function modeLine() {
    const line = el('div', 'pm-quickbar-modeline');
    line.append(el('span', 'pm-quickbar-note', STRINGS.quick.editModeHint));
    line.append(button('pm-quickbar-btn', STRINGS.quick.editModeEnd, () => {
        editMode = false;
        expandedAvatar = null;
        scheduleDraw();
    }));
    return line;
}

// Opened by edit mode plus a row tap, never by a long press.
function labelEditor(s, avatarId, writable) {
    const box = el('div', 'pm-quickbar-labeleditor');
    // Whose editor it is, so typed text follows its own persona (typedGroupName).
    box.dataset.pmLabelFor = avatarId;
    for (const label of s.root.labels) {
        box.append(checkRow(label.name ?? '', label.members.includes(avatarId), writable, () => toggleLabelMembership(label.id, avatarId)));
    }
    box.append(newGroupRow({
        placeholder: STRINGS.quick.newGroupPlaceholder, buttonClass: 'pm-quickbar-btn', buttonLabel: STRINGS.common.add,
        enabled: writable, onSubmit: value => createLabel(value, avatarId),
    }));
    return box;
}

const rosterQuery = () => (roster.open ? roster.query : '');

// In select mode a row or tile is a checkbox, filled while picked.
function markPickable(node, avatar) {
    node.dataset.pmAvatar = avatar;
    if (!selectMode) return;
    const picked = selectedAvatars.includes(avatar);
    if (picked) node.classList.add('pm-picked');
    node.setAttribute('role', 'checkbox');
    node.setAttribute('aria-checked', picked ? 'true' : 'false');
}

// The setting 전환 후 패널 닫기, read at the tap. On: the panel closes at the tap. Off: it stays,
// its row marked until the switch ends, and the switch is said.
function tapSwitch(entry) {
    return switchPersona(entry.avatar, entry.name, { closeFirst: getState()?.settings.quickCloseOnSwitch });
}

// version is rosterVersionLine's answer, null for a persona with no data here.
function personaRow(ctx, entry, s, version) {
    // The mode is read at the tap, as the tile reads it: a draw held by a focused field can leave the
    // row drawn for the mode before. Enabled even when ambiguous: switching is the way out and writes none of our data.
    const onClick = () => {
        if (selectMode) toggleSelected(entry.avatar);
        else if (editMode) toggleEditRow(entry.avatar);
        else { listTapAt = Date.now(); tapSwitch(entry); }
    };
    const row = el('div', 'pm-row pm-quickbar-row');
    row.dataset.pmTap = entry.name ?? '';
    markPickable(row, entry.avatar);
    // Every row carries the thumbnail: names cannot tell same-named personas apart.
    const url = thumbnailUrl(ctx, entry.avatar);
    if (url) row.append(thumbPool.take('pm-quickbar-rowimg', url));
    const text = el('div', 'pm-quickbar-rowtext');
    const top = el('div', 'pm-quickbar-rowtop');
    top.append(markedText('pm-quickbar-name', entry.name ?? '', rosterQuery()));
    // Found by it, it is on the line under the name: beside a long name it was cut to nothing.
    const title = entry.why?.field === 'title' ? null : titleTag(ctx, entry.avatar, rosterQuery());
    if (title) top.append(title);
    if (version?.badge) top.append(el('span', 'pm-quickbar-versionbadge', version.badge));
    text.append(top);
    // One line, ellipsised by CSS, so rows do not grow with the version count.
    const why = whyLine(entry.why, rosterQuery());
    if (why) text.append(why);
    else if (version?.line) text.append(el('div', 'pm-quickbar-versionline', version.line));
    row.append(text);
    const locked = quickShown(s.settings, QUICK_GROUP_KEYS.locks) ? lockMark(ctx, entry.avatar) : null;
    if (locked) row.append(locked);
    const check = checkMark(entry.avatar === s.avatar);
    // A draw during a switch keeps the mark markSwitching put on.
    if (entry.avatar === switchingAvatar) {
        row.classList.add('pm-switching');
        row.setAttribute('aria-busy', 'true');
        check.textContent = STRINGS.quick.switching;
    }
    row.append(check);
    if (entry.avatar === s.avatar) row.setAttribute('aria-current', 'true');
    // makeRowActivatable keeps the checkbox role set in select mode.
    return makeRowActivatable(row, onClick);
}

/* A persona tile, shared with the manager's picker: the picture layered over the name (a picture
   that fails to load leaves the name), plus a name strip in the named view. The current one is
   marked by the accent ring, not a check glyph. */
export function personaTileOf(ctx, { avatar, name, query, named, active, pool, why }) {
    const tile = el('button', `pm-quickbar-tile${active ? ' pm-quickbar-tile-active' : ''}`);
    tile.type = 'button';
    // No room on a tile for what a search found it by, or for its locks: said, and shown on hover.
    const word = whyWord(why);
    const found = word && `${word}: ${why.field === 'description' ? excerptOf(why.text, query) : why.text}`;
    const spoken = [name, found, lockWords(ctx, avatar)].filter(Boolean).join(STRINGS.common.dotSeparator);
    tile.setAttribute('aria-label', spoken);
    if (spoken !== name) tile.title = spoken;
    if (active) tile.setAttribute('aria-current', 'true');
    const imgbox = el('div', 'pm-quickbar-tileimgbox');
    imgbox.append(markedText('pm-quickbar-tilename', name, query));
    const url = thumbnailUrl(ctx, avatar);
    if (url) imgbox.append(pool.take('pm-quickbar-tileimg', url));
    tile.append(imgbox);
    if (named) tile.append(markedText('pm-quickbar-tilelabel', name, query));
    return tile;
}

// Tapping switches, as the row does, and stays enabled when ambiguous.
function personaTile(ctx, entry, s, named) {
    const tile = personaTileOf(ctx, {
        avatar: entry.avatar, name: entry.name ?? '', query: rosterQuery(), named, active: entry.avatar === s.avatar, pool: thumbPool, why: entry.why,
    });
    markPickable(tile, entry.avatar);
    if (entry.avatar === switchingAvatar) {
        tile.classList.add('pm-switching');
        tile.setAttribute('aria-busy', 'true');
    }
    tile.addEventListener('click', () => {
        if (selectMode) { toggleSelected(entry.avatar); return; }
        listTapAt = Date.now();
        tapSwitch(entry);
    });
    return tile;
}

// The personas used last on one line, right under the one in use, which is left out: going back to the one before took
// a scroll down the whole list. A tap switches, as on a row.
const RECENT_SHOWN = 12;

const usedBefore = (ctx, s) => Object.entries(personaNames(ctx)).filter(([avatar]) => avatar !== s.avatar && Object.hasOwn(s.root.lastUsed, avatar));

function recentGroup(ctx, s) {
    const listed = usedBefore(ctx, s);
    // Gone with the list's second fold.
    if (!listed.length || !(rosterFold.isOpen(s) || rosterFold.hasLine(s))) return null;
    const box = el('div', 'pm-quickbar-group');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', STRINGS.quick.recentAria);
    const recent = sortEntries(listed.map(([avatar, name]) => ({ avatar, name: name ?? '' })), 'recent', { lastUsed: s.root.lastUsed, collator: LIST_COLLATOR });
    const line = el('div', 'pm-quickbar-chips pm-quickbar-recent');
    for (const entry of recent.slice(0, RECENT_SHOWN)) {
        const chip = button('pm-quickbar-chip pm-quickbar-personachip', undefined, () => { void tapSwitch(entry); });
        const url = thumbnailUrl(ctx, entry.avatar);
        if (url) chip.append(thumbPool.take('pm-quickbar-chipimg', url));
        chip.append(el('span', 'pm-quickbar-chipname', entry.name));
        chip.title = entry.name;
        chip.dataset.pmAvatar = entry.avatar;
        // As on a row: a draw during a switch keeps the mark markSwitching put on.
        if (entry.avatar === switchingAvatar) {
            chip.classList.add('pm-switching');
            chip.setAttribute('aria-busy', 'true');
        }
        line.append(chip);
    }
    if (switchingAvatar !== null) holdPart(line, true);
    box.append(line);
    return box;
}

// The list's [⋯]: its sort, view, select and group-assignment row, shut again with the panel. Over a
// folded list it opens the list too, for this panel.
let rosterToolsOpen = false;

// Shutting the row also ends a mode that is on, whose toggle would go out of reach with it.
function rosterToolsButton(shown) {
    const btn = button('pm-quickbar-btn pm-quickbar-rostermore', '⋯', () => {
        rosterFold.show();
        rosterToolsOpen = !shown;
        if (shown) {
            editMode = false;
            expandedAvatar = null;
            selectMode = false;
            selectedAvatars = [];
        }
        scheduleDraw();
    });
    btn.setAttribute('aria-label', STRINGS.quick.rosterToolsAria);
    btn.setAttribute('aria-expanded', shown ? 'true' : 'false');
    return btn;
}

// Set when the roster's search opens, cleared by the draw that focuses the field.
let focusRosterSearch = false;

// Closing search clears the query, filters and page. Searching writes nothing, so this stays
// enabled on a read-only root.
function searchToggleButton() {
    const btn = button('pm-quickbar-btn', STRINGS.common.search, () => {
        if (roster.open) Object.assign(roster, listUi());
        else { roster.open = true; focusRosterSearch = true; rosterFold.show(); }
        scheduleDraw();
    });
    btn.setAttribute('aria-pressed', roster.open ? 'true' : 'false');
    return btn;
}

// Repaints only the list container, at most once per frame. The search field lives outside it.
const rosterListTask = frameTask(() => keepingFocus(document.getElementById(PANEL_ID), fillRosterListNow));

function redrawRosterList() {
    rosterListTask.schedule();
}

function fillRosterListNow() {
    const panel = document.getElementById(PANEL_ID);
    const container = panel?.querySelector('[data-pm-roster-list]');
    if (!container) return;
    // A press on a row can end a hangul composition in the search field, which Firefox and Safari tell as
    // more typing: rebuilt at once, the row was gone before its click.
    if (pressedInside(container)) { afterGesture(redrawRosterList); return; }
    // A group name typed in a row's editor survives the rebuild.
    const typed = typedGroupName(container);
    thumbPool.harvest(container);
    fillRosterList(container);
    thumbPool.clear();
    restoreTypedGroupName(container, typed);
    showPageTop(container, roster);
}

// The new-group field's text and selection, if any, carried across a rebuild of node, with the
// persona whose editor held it.
function typedGroupName(node) {
    const input = node.querySelector('.pm-quickbar-newlabel-input');
    if (!input?.value) return null;
    return { field: fieldSnapshot(input), avatar: input.closest('.pm-quickbar-labeleditor')?.dataset.pmLabelFor ?? null };
}

// Back into the same persona's editor only: another row's editor never takes text typed for this one.
function restoreTypedGroupName(node, typed) {
    if (!typed || typed.avatar !== expandedAvatar) return;
    restoreField(node.querySelector('.pm-quickbar-newlabel-input'), typed.field);
}

// Persona thumbnails reused across redraws; a replaced picture's new address gets a fresh one.
const thumbPool = imagePool('img.pm-quickbar-rowimg, img.pm-quickbar-tileimg, img.pm-quickbar-chipimg');

// A persona's language from its composed text, memoized per record by composedSig.
const languageMemo = new WeakMap();

function personaLanguage(root, avatar) {
    const persona = getPersona(root, avatar);
    if (!persona) return null;
    const sig = persona.composedSig ?? null;
    const memo = languageMemo.get(persona);
    if (memo && memo.sig === sig) return memo.language;
    const language = detectLanguage(compose(persona).text);
    languageMemo.set(persona, { sig, language });
    return language;
}

// Publishes what the list drew and brings select-all in step: a list repaint skips the bar.
function publishVisible(avatars) {
    rosterVisible = avatars;
    const pickAll = document.getElementById(PANEL_ID)?.querySelector('[data-pm-pickall]');
    if (!pickAll) return;
    pickAll.textContent = everyVisiblePicked() ? STRINGS.quick.selectNone : STRINGS.quick.selectAll;
    pickAll.disabled = !rosterVisible.length;
    pickAll.classList.toggle('pm-disabled', !rosterVisible.length);
}

// Whom the list holds. A search looks through everyone: under a group picked before, a name typed was not found, and
// nothing said why.
function rosterView(ctx, root) {
    const from = roster.open ? { ...root, settings: { ...root.settings, activeLabelId: null } } : root;
    return buildRosterView({ personas: personaNames(ctx), descriptions: ctx?.powerUserSettings?.persona_descriptions }, from, LIST_COLLATOR);
}

// Everything below the search row, in its own container so search can repaint it alone; prebuilt is
// rosterGroup's view from the same draw.
function fillRosterList(container, prebuilt) {
    const ctx = freshContext();
    const s = getState();
    container.replaceChildren();
    publishVisible([]);
    if (!s) return;
    const writable = rosterWritable(s);
    const view = prebuilt ?? rosterView(ctx, s.root);

    // An editor whose row is filtered out closes for good, not to spring back later.
    if (expandedAvatar != null && !view.entries.some(entry => entry.avatar === expandedAvatar)) {
        expandedAvatar = null;
    }

    if (!view.entries.length) {
        container.append(el('div', 'pm-quickbar-note', STRINGS.quick.rosterUnavailable));
        return;
    }

    let entries = view.entries;

    // Language and tag filter chips, only while search is open.
    if (roster.open) {
        const langOf = ({ avatar }) => personaLanguage(s.root, avatar);
        const tagsOf = ({ avatar }) => getPersona(s.root, avatar)?.tags ?? [];
        entries = filterChips(container, roster, entries, { langOf, tagsOf, chip: chipButton, redraw: redrawRosterList });
        if (roster.query.trim()) entries = searchPersonas(ctx, s.root, entries, roster.query);
    }

    if (!entries.length) {
        container.append(el('div', 'pm-quickbar-note', STRINGS.common.searchNoHits));
        return;
    }

    // A tile page is columns x rows only when both are set (automatic columns depend on the panel
    // width); otherwise the per-page count applies.
    const { rosterViewMode: viewMode, rosterTileColumns: cols, rosterTileRows: rows, pageSizeRoster } = s.settings;
    const perPage = viewMode !== 'list' && cols && rows ? cols * rows : pageSizeRoster;
    const paged = pageOf(entries, roster.page, perPage);
    roster.page = paged.page;

    // Every filter and the page cut are applied now: this is what select-all covers.
    publishVisible(paged.slice.map(entry => entry.avatar));

    // Same for an editor whose row the query or the page cut hides.
    if (expandedAvatar != null && !paged.slice.some(entry => entry.avatar === expandedAvatar)) {
        expandedAvatar = null;
    }

    // Edit mode uses the list layout: the editor unfolds under a full-width row.
    if (viewMode !== 'list' && !editMode) {
        const grid = el('div', 'pm-quickbar-tiles');
        if (cols) grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
        for (const entry of paged.slice) grid.append(personaTile(ctx, entry, s, viewMode === 'tilesNamed'));
        container.append(grid);
    } else {
        const mode = { count: s.settings.rosterShowVersionCount, names: s.settings.rosterShowVersionNames };
        for (const entry of paged.slice) {
            // getPersona only reads, so drawing never adopts a persona.
            const version = (mode.count || mode.names)
                ? rosterVersionLine(getPersona(s.root, entry.avatar), mode)
                : null;
            container.append(personaRow(ctx, entry, s, version));
            if (editMode && expandedAvatar === entry.avatar) container.append(labelEditor(s, entry.avatar, writable));
        }
    }

    const pager = pagerRow(paged, roster, redrawRosterList);
    if (pager) container.append(pager);
}


// Set by a tap that opens the list: the draw brings it up, as it opened under the lower edge of the view.
let raiseRoster = false;

// Whether the list's heading stands at the panel's top over a list scrolled on under it (style.css).
function headStuck(scroll) {
    const group = scroll?.querySelector('.pm-quickbar-rostertop')?.parentElement;
    return !!group && group.getBoundingClientRect().top < scroll.getBoundingClientRect().top - 4;
}

// Its mark then is an arrow, and a tap leads back up, as the manager's tabs do.
function paintRosterHead(scroll) {
    const fold = scroll.querySelector('.pm-quickbar-rostertop .pm-quickbar-toolfold');
    const mark = fold?.querySelector('.pm-quickbar-toolfoldmark');
    if (!mark || fold.getAttribute('aria-expanded') !== 'true') return;
    const word = headStuck(scroll) ? '↑' : '−';
    if (mark.textContent === word) return;
    mark.textContent = word;
    fold.title = word === '↑' ? STRINGS.quick.toTop : '';
}

function rosterGroup(ctx, s, writable) {
    // Edit and select modes end when the root turns unwritable, so no hidden selection is
    // acted on later.
    if (!writable && editMode) { editMode = false; expandedAvatar = null; }
    if (!writable && selectMode) { selectMode = false; selectedAvatars = []; }

    const view = rosterView(ctx, s.root);

    // A dead group filter falls back to everyone; stored only when writable.
    // Quiet, as with folds: no save of its own, and no announcement from inside a draw.
    if (writable && !roster.open && view.activeLabelId !== s.settings.activeLabelId) {
        writeSetting('activeLabelId', view.activeLabelId, { quiet: true });
    }

    const box = el('div', 'pm-quickbar-group');
    const open = rosterFold.isOpen(s);
    const recent = usedBefore(ctx, s).length > 0;
    const lined = !open && recent && rosterFold.hasLine(s);
    /* The heading line carries what the list is used with every time: search, and [⋯] for the
       rest (sort, view, select, group assignment), which sat above the list at all times. It stays at
       the top while the list scrolls under it (style.css). */
    const top = el('div', 'pm-quickbar-rostertop');
    // A mode that is on keeps its toggle in reach.
    const toolsShown = rosterToolsOpen || selectMode || editMode;
    top.append(headWithTools(STRINGS.quick.headPersona, open, STRINGS.quick.foldCount(view.total), () => {
        const scroll = document.querySelector(`#${PANEL_ID} > .pm-scroll`);
        if (open && headStuck(scroll)) { scroll.scrollTop = 0; return; }
        // Folding ends what runs on the list, as shutting [⋯] does.
        if (open) leaveRosterModes();
        else if (!lined) raiseRoster = true;
        rosterFold.toggle(recent);
    }, [searchToggleButton(), rosterToolsButton(toolsShown)], lined));
    box.append(top);
    if (!open) return box;
    if (toolsShown) {
        const controls = el('div', 'pm-quickbar-rosterhead-controls');
        controls.append(rosterSelect(SORT_KEYS.map(key => [key, STRINGS.quick.sortNames[key]]), s.settings.sortBy,
            STRINGS.quick.sortCaption, writable, value => setRosterSetting('sortBy', value, true)));
        controls.append(rosterSelect(VIEW_MODES.map(key => [key, STRINGS.quick.viewNames[key]]), s.settings.rosterViewMode,
            STRINGS.quick.viewCaption, writable, value => setRosterSetting('rosterViewMode', value, false)));
        controls.append(selectToggleButton(writable));
        controls.append(editToggleButton(writable));
        top.append(controls);
    }
    if (editMode) box.append(modeLine());
    // The bulk bar is built after the list, which works out what select-all covers.
    const bulkSlot = selectMode ? el('div') : null;
    if (bulkSlot) box.append(bulkSlot);

    const chips = !roster.open && quickShown(s.settings, QUICK_GROUP_KEYS.chips) ? chipsRow(view, writable) : null;
    if (chips) box.append(chips);

    // Outside the repainted list; full draws restore its value.
    if (roster.open) {
        const { row, input } = searchRow(roster, redrawRosterList, STRINGS.quick.searchPersonas);
        // The list filters as the user types, so Enter just puts the keyboard away.
        input.addEventListener('keydown', e => {
            if (isComposingKey(e) || e.key !== 'Enter') return;
            e.preventDefault();
            input.blur();
        });
        // Focused once the panel is assembled: a detached input cannot take focus.
        if (focusRosterSearch) input.dataset.pmFocus = '1';
        box.append(row);
    }

    const container = el('div');
    container.dataset.pmRosterList = '1';
    // Held while a switch runs (markSwitching).
    if (switchingAvatar !== null) holdPart(container, true);
    box.append(container);
    fillRosterList(container, view);
    if (bulkSlot) bulkSlot.replaceWith(bulkBar(writable));
    return box;
}

/* The ways into the manager, in one row pinned to the panel's bottom edge, where a thumb
   reaches them: each named for where it lands. [편집] (a managed persona only) opens the whole
   description in its boxes, ready to type in; 버전, 이력, 에셋 and 그룹 open those tabs; [관리자]
   the edit tab. */
function footer(s) {
    const box = el('div', 'pm-quickbar-footer');
    const shown = key => quickShown(s.settings, QUICK_FOOT_KEYS[key]);
    const tab = key => [STRINGS.manager.tabs[key], STRINGS.quick.footerAria(STRINGS.manager.tabs[key]), '', () => requestManager(key)];
    // Each but [관리자] can be switched off in the drawer (빠른 패널 구성).
    const cells = [
        ...(s.persona && shown('edit') ? [[STRINGS.quick.footerEdit, STRINGS.quick.openFullTextAria, 'pm-quickbar-fulltext', () => requestManager('compose', { full: true })]] : []),
        ...['versions', 'history', 'assets', 'labels'].filter(shown).map(tab),
        [STRINGS.quick.openManager, STRINGS.quick.openManagerAria, 'pm-quickbar-manage', () => requestManager('compose')],
    ];
    for (const [label, aria, extra, open] of cells) {
        const btn = button(`pm-quickbar-btn${extra ? ` ${extra}` : ''}`, label, () => {
            if (!open()) notify('error', STRINGS.common.openManagerFailed);
        });
        btn.setAttribute('aria-label', aria);
        box.append(btn);
    }
    return box;
}

// How long ago the tap may be whose switch a draw shows: SillyTavern and the extensions after it take their time.
const LIST_TAP_MS = 5000;
let listTapAt = 0;

function drawPanel() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    applyShapeClass(panel);
    if (drawPress.wait(panel)) return;
    const s = getState();
    const switched = (s?.avatar ?? null) !== panelAvatar;
    if (drawHold.wait(panel)) {
        // A search being typed holds the draws, but not one for another persona: the panel went on showing the
        // one before, whose versions it refused to put on. The field gets the focus back below.
        const field = document.activeElement;
        if (!switched || !field?.classList.contains('pm-search-input') || !panel.contains(field) || isComposingIn(field)) return;
        focusRosterSearch = true;
        field.blur();
    }

    // One context for this whole synchronous draw; no handler keeps it.
    const ctx = freshContext();
    // The banner put off and the empty items already told were the previous persona's.
    if (switched) { bannerDismissed = false; lastMissing = null; }
    // Taps are now checked against the persona drawn; saveAndCompose makes the real check.
    panelAvatar = s?.avatar ?? null;

    // .pm-scroll scrolls inside the clipped panel, and emptying it clamps scrollTop to 0, so
    // positions are read first.
    const oldScroll = panel.querySelector('.pm-scroll');
    const scrollTop = oldScroll?.scrollTop ?? 0;
    const listTop = () => panel.querySelector('[data-pm-roster-list]')?.getBoundingClientRect().top;
    // For a persona tapped in the list alone: from the top of the panel, its own buttons stay in view.
    const listAt = switched && scrollTop && Date.now() - listTapAt < LIST_TAP_MS ? listTop() : undefined;
    const GROUP_CHIPS = '.pm-quickbar-chips:not(.pm-quickbar-vchips, .pm-quickbar-nchips, .pm-quickbar-recent, .pm-filter-chips)';
    const chipsLeft = panel.querySelector(GROUP_CHIPS)?.scrollLeft ?? 0;
    const versionsLeft = panel.querySelector('.pm-quickbar-vchips')?.scrollLeft ?? 0;
    const namesLeft = panel.querySelector('.pm-quickbar-nchips')?.scrollLeft ?? 0;
    const recentLeft = switched ? 0 : (panel.querySelector('.pm-quickbar-recent')?.scrollLeft ?? 0);
    // Typed text too: a tap on Add blurs the field, and the released redraw can rebuild it empty
    // before the click submits it.
    const typed = typedGroupName(panel);
    // The scrolling box itself is kept, so a fling in progress survives the redraw.
    const scroll = oldScroll ?? el('div', 'pm-scroll');
    if (!oldScroll) scroll.addEventListener('scroll', () => paintRosterHead(scroll), { passive: true });
    thumbPool.harvest(oldScroll);
    if (oldScroll) scroll.replaceChildren();
    else panel.replaceChildren(scroll);

    if (!s) {
        scroll.append(el('div', 'pm-quickbar-note', STRINGS.quick.stateUnread));
    } else {
        const writable = rosterWritable(s);
        if (s.ambiguous) scroll.append(bannerOf(STRINGS.quick.ambiguous(s.duplicateNames?.[0] ?? '')));
        if (s.readOnly) scroll.append(bannerOf(STRINGS.common.readOnly));
        if (s.diverged && !bannerDismissed) scroll.append(divergedBanner(writable));

        // Each group is built on its own, so one malformed record cannot blank the whole panel.
        // An unmanaged persona has one step, 관리 시작, where the version and name groups go.
        groupNodes.clear();
        // Groups switched off in the drawer (빠른 패널 구성) are not built; 관리 시작 always is.
        const shown = name => quickShown(s.settings, QUICK_GROUP_KEYS[name]);
        // A hidden list leaves no mode, selection or search running out of sight.
        if (!shown('roster')) leaveRosterModes();
        // Held while a switch is under way, as markSwitching holds the groups already drawn.
        const held = node => { if (node && switchingAvatar !== null) holdPart(node, true); return node; };
        const kept = (name, build) => () => {
            const node = held(build(s, writable));
            if (node) groupNodes.set(name, { node, build: () => held(build(...liveGroupArgs())) });
            return node;
        };
        const middle = s.persona
            ? Object.entries({ version: versionGroup, picks: itemPicksGroup, names: namesGroup }).filter(([name]) => shown(name)).map(([name, build]) => kept(name, build))
            : s.ambiguous ? [] : [kept('adopt', adoptGroup)];
        const builds = [
            ...(shown('current') ? [() => currentGroup(ctx, s)] : []),
            ...(shown('roster') ? [() => recentGroup(ctx, s)] : []),
            ...(shown('locks') ? [kept('locks', state => locksGroup(freshContext(), state))] : []),
            ...middle,
            ...(shown('roster') ? [() => rosterGroup(ctx, s, writable)] : []),
            () => footer(s),
        ];
        for (const build of builds) {
            try {
                const node = build();
                // A group with nothing to show (no item has a second choice) is left out.
                if (node) scroll.append(node);
            } catch (e) { console.error(`[${MODULE_NAME}] quick panel group`, e); }
        }
    }

    // Written only when it moved: the write forces a layout and stops a fling.
    if (scrollTop && scroll.scrollTop !== scrollTop) scroll.scrollTop = scrollTop;
    // An unmanaged persona has fewer groups over the list: the row tapped jumped away, another one under the finger.
    if (listAt !== undefined) scroll.scrollTop += (listTop() ?? listAt) - listAt;
    paintRosterHead(scroll);
    // Whatever was not claimed belongs to rows that are gone.
    thumbPool.clear();
    const chips = panel.querySelector(GROUP_CHIPS);
    if (chips) chips.scrollLeft = chipsLeft;
    const versionLine = panel.querySelector('.pm-quickbar-vchips');
    if (versionLine && versionsLeft) versionLine.scrollLeft = versionsLeft;
    const nameLine = panel.querySelector('.pm-quickbar-nchips');
    if (nameLine && namesLeft) nameLine.scrollLeft = namesLeft;
    // Not after a switch: the line begins anew with the persona left.
    const recent = panel.querySelector('.pm-quickbar-recent');
    if (recent && recentLeft) recent.scrollLeft = recentLeft;
    // A text field does not get its focus back: it would reopen the keyboard the user just closed. Other
    // controls do (dom.js keepingFocus).
    restoreTypedGroupName(panel, typed);
    // The one field this panel focuses by itself: the user just asked for the search keyboard.
    if (focusRosterSearch) {
        focusRosterSearch = false;
        focusMarked(panel);
    }
    if (raiseRoster) {
        raiseRoster = false;
        panel.querySelector('.pm-quickbar-rostertop')?.scrollIntoView?.({ block: 'start' });
    }
}

/* Lifecycle */

export function mountQuickbar() {
    if (mounted || typeof document === 'undefined') return;
    mounted = true;
    onChatUnsaved(why => notify('warning', why === 'left' ? STRINGS.common.chatLeft : STRINGS.common.chatBehind));
    // Told of before this page's listeners were there: the home screen, or a chat whose file has arrived.
    const ctx = freshContext();
    if (!characterKey(ctx) || ctx.chat?.length || ctx.chatMetadata?.integrity) noteChatTold();
    // showQuickBar can change and SillyTavern can rebuild the send form.
    track(cleanups, document, 'pm:changed', () => syncButton());
    syncButton();
}

export function unmountQuickbar() {
    // closePanel also drops the panel-local state and every queued frame.
    closePanel();
    // A queued rename must not fire after teardown.
    cancelAutoName();
    onChatUnsaved(null);
    runCleanups(cleanups);
    if (typeof document !== 'undefined') document.getElementById(BUTTON_ID)?.remove();
    mounted = false;
    // No module state survives teardown; the popup is measured again on re-enable.
    resetPanelState();
    probePromise = null;
    focusRosterSearch = false;
    shownToasts.clear();
    popupNeedsDrop = false;
    thumbBumps.clear();
    openedChat = null;
    toldChat = {};
}
