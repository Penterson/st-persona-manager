// Entry point. Wires events and exposes a destroy hook.
import { MODULE_NAME } from './modules/store.js';
import { initPrecise, refresh, refreshAssets, getState, resetState, autoAbsorbAnnounced, putOnMatchingVersion, onWritten, writableRecord, logFor } from './modules/state.js';
import { freshContext, saveSettings, noteChatEvent, doubtChat } from './modules/ctx.js';
import {
    resolveFolderKey, renderInElement, registerAssetMacros, unregisterAssetMacros,
    listAssets, assetLookup, lookupLabel, resetAssetProbes, assetNameFromPath, assetClass,
} from './modules/assets.js';
import {
    mountQuickbar, unmountQuickbar, notify, personaImageChanged, scheduleAutoName, uiSwitchRunning, applyLinkedVersion, chatIsAnother, noteChatTold, noteLastWritten, followChatRename, runVersionCommand, rememberChatCombo,
    runChoiceCommand, forgetPersona, finishLateDelete, notePersonaArrived, noteDeleteTold,
} from './modules/quickbar.js';
import { STRINGS } from './modules/strings.js';
import { mountManager, unmountManager, followDuplicate, settingsSent } from './modules/manager.js';
import { mountSettings, unmountSettings } from './modules/settings-ui.js';
import { installGestureTracking, resetGestureTracking, debounced, pressedWithin } from './modules/dom.js';
import { syncGreetingInContext } from './modules/greeting.js';
import {
    renameCharacterLinks, forgetCharacterLinks, registerVersionCommand, unregisterVersionCommand, registerChoiceCommand, namedAmong,
} from './modules/version-link.js';
import { changeInUndo, keepOwnName } from './modules/manager-pure.js';
import { lockSignature } from './modules/persona-lock.js';
import { pictureForMessage, keepChatKey, keptChatKey, cycleAwaitsListing, CHAT_METADATA_KEY } from './modules/avatar-cycle.js';

const listeners = [];
let chatObserver = null;
// The observer's queued render frame, cancelled on teardown.
let chatFrame = 0;
// folderKey -> Map(label -> path), for folder-qualified tags naming another persona's folder.
const folders = new Map();

/* How long a persona or chat event may hold SillyTavern while the new persona's asset listing
   finishes: a generation started right after a switch (an STscript /persona-set, then /trigger)
   then reads the new {{persona_assets}}, and a stalled server costs at most this.
   Not held (needsHold): a switch tapped in our own screens or in SillyTavern's own persona
   list, which no generation follows, and a persona whose folder was listed empty this session,
   which has nothing for the macro to say. Every held switch kept SillyTavern's own switch
   waiting for one server round trip.
   Still held: a switch no press in those lists explains (a slash command, a quick reply) and a
   chat open that brings its locked persona, since a script may generate right after either. */
const EVENT_HOLD_MS = 1000;
const emptyFolders = new Set();
// SillyTavern's persona list, and how long after a press there a persona event counts as its own.
const HAND_LIST = '#user_avatar_block';
const HAND_SWITCH_MS = 1500;

function needsHold(avatar) {
    return !uiSwitchRunning() && !emptyFolders.has(avatar) && !pressedWithin(HAND_LIST, HAND_SWITCH_MS);
}

/* Nothing here keeps a context (see freshContext): every handler asks for its own.
   SillyTavern awaits each listener in turn (EventEmitter.emit), so a handler still waiting on the
   network held up SillyTavern and every extension after this one (a persona switch waited up to
   10 s for the asset listing). A listener now holds SillyTavern for at most holdMs; the rest of
   the handler runs on its own, failures logged. place: 'makeFirst' or 'makeLast' among the listeners already there. */
function on(typeName, fn, holdMs = 0, place = 'on') {
    const ctx = freshContext();
    const type = ctx?.event_types?.[typeName];
    if (!type) { console.warn(`[${MODULE_NAME}] event ${typeName} is unavailable on this build`); return; }
    const failed = e => console.error(`[${MODULE_NAME}] ${typeName} handler failed`, e);
    const listener = (...args) => {
        let result;
        try { result = fn(...args); } catch (e) { failed(e); return undefined; }
        if (typeof result?.then !== 'function') return undefined;
        const settled = result.then(undefined, failed);
        if (!holdMs) return undefined;
        let timer = 0;
        const limit = new Promise(resolve => { timer = setTimeout(resolve, holdMs); });
        return Promise.race([settled, limit]).finally(() => clearTimeout(timer));
    };
    if (typeof ctx.eventSource[place] === 'function') ctx.eventSource[place](type, listener);
    else ctx.eventSource.on(type, listener);
    listeners.push([type, listener]);
}

// One part failing to mount must not take the rest down.
function safely(label, fn) {
    try { fn(); } catch (e) { console.error(`[${MODULE_NAME}] ${label} failed to mount`, e); }
}

// The rejection handler for work nobody awaits, so a failure is logged, not left unhandled.
const logFailure = label => e => console.error(`[${MODULE_NAME}] ${label} failed`, e);

// Resolves a {{pimg::}} tag to the path the server listed for it, or null.
function resolveTag({ folderKey, filename }) {
    const s = getState();
    if (!s) return null;
    const own = s.avatar ? resolveFolderKey(s.root, s.avatar) : null;
    // Only paths the server listed: a guessed URL can render as a broken image.
    if (!folderKey || folderKey === own) {
        if (!own) return null;
        return lookupLabel(s.assetPaths, filename);
    }
    const hit = assetLookup(folders, folderKey, filename);
    if (hit.fetch) {
        // Marked before the request so a sweep issues one listing per folder, not per tag.
        folders.set(folderKey, null);
        const ctx = freshContext();
        if (!ctx) { folders.set(folderKey, new Map()); return hit.path; }
        listAssets(ctx, folderKey)
            .then(list => folders.set(folderKey, new Map(list.map(a => [a.label, a.path]))))
            // An unlistable folder stays empty, so its tags stay text and nothing retries in a loop.
            .catch(() => folders.set(folderKey, new Map()))
            // Tags seen while the listing was pending stayed text; the Map stops a new request.
            .then(() => renderAll())
            .catch(logFailure('asset tag render'));
    }
    return hit.path;
}

function render(el) {
    renderInElement(el, resolveTag, getState()?.settings.assetStyle);
}

/* The style picked in the settings drawer, on the pictures already in the chat too: render sets it
   only as it replaces a tag. */
let drawnStyle = null;

function restyleImages() {
    const style = getState()?.settings.assetStyle ?? null;
    if (style === drawnStyle) return;
    drawnStyle = style;
    for (const img of document.querySelectorAll('#chat img.pm-asset')) img.className = assetClass(style);
}

function renderOne(messageIndex) {
    const el = document.querySelector(`#chat [mesid="${messageIndex}"] .mes_text`);
    if (el) render(el);
}

function renderAll() {
    // Per-message events fire only for new messages; this sweep renders the history.
    for (const el of document.querySelectorAll('#chat .mes_text')) render(el);
}

/* Message avatars (avatar-cycle.js). MESSAGE_SENT comes after SillyTavern stamped the message
   with the sender's thumbnail and before it draws it; only that stamp of the persona in use is
   swapped, so a message sent as another persona keeps its own. Synchronous: the asset listing
   is the one already kept for the persona in use, and the saves are debounced. */
// The swap of the message being sent, settled once it is drawn (settleMessageAvatar).
let pendingSwap = null;
// Where each persona's shuffle stands, for this page.
const rounds = new Map();

function cycleMessageAvatar(messageIndex) {
    pendingSwap = null;
    const ctx = freshContext();
    const s = getState();
    if (!ctx || !s?.avatar || !s.persona || s.readOnly || s.ambiguous) return;
    const index = Number(messageIndex);
    const message = ctx.chat?.[index];
    if (!message?.is_user) return;
    const ownUrl = ctx.getThumbnailUrl?.('persona', s.avatar);
    if (!ownUrl || message.force_avatar !== ownUrl) return;
    // SillyTavern's stamp stays for this one message.
    if (cycleAwaitsListing(s.persona.avatarCycle, s.assetsListed)) return;
    const chosen = pictureForMessage(s.persona.avatarCycle, {
        paths: s.assetPaths, ownUrl, chatMetadata: ctx.chatMetadata, avatar: s.avatar, round: rounds.get(s.avatar),
    });
    if (!chosen) return;
    message.force_avatar = chosen.url;
    if (chosen.round) rounds.set(s.avatar, chosen.round);
    if (chosen.chatKey !== undefined) keepChatKey(ctx.chatMetadata, s.avatar, chosen.chatKey);
    pendingSwap = { index, url: chosen.url, stamp: ownUrl, avatar: s.avatar, chatKey: chosen.chatKey, chatId: ctx.chatId };
}

/* After the draw (USER_MESSAGE_RENDERED). SillyTavern saved the chat before MESSAGE_SENT and saves
   again only after a reply, so a send with no reply (an API error, a plain /send) lost the swap on
   reload; it is saved here. /send at=N reloads the chat from the server between the two events,
   dropping the swap and the chat's pick, which are put back, on the drawn avatar too. */
function settleMessageAvatar(messageIndex) {
    const swap = pendingSwap;
    if (!swap || swap.index !== Number(messageIndex)) return;
    pendingSwap = null;
    const ctx = freshContext();
    if (!ctx || ctx.chatId !== swap.chatId) return;
    const message = ctx.chat?.[swap.index];
    if (!message?.is_user) return;
    if (message.force_avatar === swap.stamp) {
        message.force_avatar = swap.url;
        document.querySelector(`#chat .mes[mesid="${swap.index}"] .avatar img`)?.setAttribute('src', swap.url);
    }
    if (message.force_avatar !== swap.url) return;
    if (swap.chatKey !== undefined && keptChatKey(ctx.chatMetadata, swap.avatar) !== swap.chatKey) {
        keepChatKey(ctx.chatMetadata, swap.avatar, swap.chatKey);
    }
    ctx.saveMetadataDebounced?.();
}

// SillyTavern refills off-screen messages on scroll-back without message events, so this
// observer re-renders {{pimg::}} tags.
function startChatObserver() {
    const chat = document.getElementById('chat');
    if (!chat || chatObserver) return;

    const pending = new Set();

    const flush = () => {
        chatFrame = 0;
        const batch = [...pending];
        pending.clear();
        for (const el of batch) {
            // A rehydration can replace the node again before the frame runs.
            if (el.isConnected) render(el);
        }
    };

    const collect = node => {
        if (!node || node.nodeType !== 1) return;
        // Before closest(), which counts the node itself.
        if (node.matches?.('.mes_text')) { pending.add(node); return; }
        // Inside a .mes_text, the host is collected via record.target below.
        if (node.closest?.('.mes_text')) return;
        for (const found of node.querySelectorAll?.('.mes_text') ?? []) pending.add(found);
    };

    chatObserver = new MutationObserver(records => {
        for (const record of records) {
            for (const node of record.addedNodes) collect(node);
            // A refill that only swaps text nodes reports the .mes_text as the target.
            const host = record.target?.nodeType === 1
                ? record.target.closest?.('.mes_text')
                : record.target?.parentElement?.closest?.('.mes_text');
            if (host) pending.add(host);
        }
        // One pass per frame.
        if (pending.size && !chatFrame) chatFrame = requestAnimationFrame(flush);
    });

    // Scoped to #chat. Loop-safe because renderInElement writes nothing when no tag resolved.
    chatObserver.observe(chat, { childList: true, subtree: true, characterData: true });
}

/* A folder changed in the manager (manager.js refreshAssetViews, detail.avatar): it is no longer
   known to be empty, so the next switch to it waits for its listing again (needsHold). Tags still
   shown as text may name a picture just uploaded, so they are asked again, another persona's
   folder through a new listing. For the persona in use, a picture replaced under the same name:
   rendered <img>s are repointed, dropping the old size. */
function onAssetsChanged({ detail: { avatar } }) {
    emptyFolders.delete(avatar);
    const s = getState();
    if (!s) return;
    folders.delete(resolveFolderKey(s.root, avatar));
    if (avatar === s.avatar) repointImages(s);
    renderAll();
}

function repointImages(s) {
    for (const img of document.querySelectorAll('#chat img.pm-asset')) {
        const src = img.getAttribute('src') ?? '';
        const fresh = lookupLabel(s.assetPaths, assetNameFromPath(src));
        if (!fresh || fresh === src) continue;
        if (fresh.split('?')[0] !== src.split('?')[0]) continue;
        img.removeAttribute('width');
        img.removeAttribute('height');
        img.setAttribute('src', fresh);
    }
}

/* Keeps {{user}} in an unanswered greeting on the playing persona (greeting.js says why).
   seenUserNames: every name1 seen this session, what a baked greeting can hold. */
const seenUserNames = new Set();

function noteUserName() {
    const name = freshContext()?.name1;
    if (typeof name === 'string' && name.trim()) seenUserNames.add(name.trim());
}

function greetingNames(ctx) {
    const s = getState();
    const own = new Set(seenUserNames);
    for (const name of Object.values(s?.persona?.names ?? {})) if (typeof name === 'string') own.add(name);
    const mapped = ctx?.powerUserSettings?.personas?.[s?.avatar];
    if (typeof mapped === 'string') own.add(mapped);
    const broad = new Set(own);
    for (const name of Object.values(ctx?.powerUserSettings?.personas ?? {})) if (typeof name === 'string') broad.add(name);
    for (const persona of Object.values(s?.root?.personas ?? {})) {
        for (const name of Object.values(persona?.names ?? {})) if (typeof name === 'string') broad.add(name);
    }
    return { narrow: [...own], broad: [...broad] };
}

// Set by a chat open: the one time an answered greeting is looked at, to mend what 0.3.22 left.
let mendGreeting = false;

/* The sync held back while message 0 is open in SillyTavern's editor runs once the edit box is
   gone. A confirmed edit also announces MESSAGE_UPDATED; a cancelled one announces nothing, and
   the greeting kept the old name until the next swipe or chat open. greetingHeld: a sync is
   waiting for the box. An edit with nothing held is the user's own text: the name guesses
   (greeting.js) are not run over it, as they would replace a former persona name typed on
   purpose. */
let editorWatch = null;
let greetingHeld = false;

function stopEditorWatch() {
    editorWatch?.disconnect();
    editorWatch = null;
}

function watchEditor(box) {
    const chat = document.getElementById('chat');
    if (editorWatch || !chat || typeof MutationObserver !== 'function') return;
    editorWatch = new MutationObserver(() => {
        if (box.isConnected) return;
        stopEditorWatch();
        greetingSync.schedule();
    });
    editorWatch.observe(chat, { childList: true, subtree: true });
}

function syncGreeting() {
    const ctx = freshContext();
    if (!ctx) return;
    /* Message 0 open in SillyTavern's editor: a redraw would delete the edit box with the typed
       text, and confirming the edit overwrites the message anyway. Asked again once the box is
       gone (watchEditor) and on MESSAGE_UPDATED. */
    const box = document.querySelector('#chat .mes[mesid="0"] .edit_textarea');
    if (box) { greetingHeld = true; watchEditor(box); return; }
    greetingHeld = false;
    const mend = mendGreeting;
    mendGreeting = false;
    syncGreetingInContext(ctx, greetingNames(ctx), { mend });
    noteUserName();
}

// After SillyTavern's own reaction to a persona event, so this acts on the result.
const greetingSync = debounced(() => syncGreeting(), 120);

/* The version linked to the opened chat's character (quickbar.js). After a pause: SillyTavern switches to
   the persona locked to the chat on the same event, and the link is that persona's. Behind a chat opened the pause
   begins once every extension is through with it, or after a while where one never is. */
const linkSync = debounced(() => applyLinkedVersion(), 250);
const CHAT_HELD_MS = 3000;

// The chat took a name no persona event tells of (quickbar.js runSwitch).
const onChatName = () => greetingSync.schedule();

/* A persona picture changed by SillyTavern itself: which picture the avatar file holds is no longer
   known, so the next version writes its own again. */
function forgetWrittenPicture(avatar) {
    const persona = writableRecord(avatar);
    if (!persona?.avatarWritten) return;
    persona.avatarWritten = null;
    saveSettings();
}

/* What an avatar file shows is known for this session's own writes only: a page closed in the middle of one, or
   another device, changed it unseen, and a tap on the version it was said to show did nothing. */
function forgetPictures() {
    const root = getState()?.root;
    if (!root || root.readOnly) return;
    for (const persona of Object.values(root.personas)) if (persona?.avatarWritten) persona.avatarWritten = null;
}

/* A persona deleted on SillyTavern's own screen keeps its record, for a restore from SillyTavern's backup, which
   tells nobody. One created under the same file name afterwards (a character converted again) is another
   persona: it came with the old versions, and the old default one replaced its text. The mark says the delete
   was seen, as a record that came with imported settings waits for its persona too. */
function markDeleted(avatar) {
    const persona = writableRecord(avatar);
    if (!persona) return;
    persona.deletedAt = Date.now();
    // Its picture file went with it: restored, the persona comes back with another one.
    persona.avatarWritten = null;
    saveSettings();
}

/* A new name given by hand, here or in SillyTavern, is that of the language whose name it had: with the former one kept
   there, the automatic rule put it back with the next reply. A name registered already is that rule's own rename, or a
   choice among them, and the one left behind is kept for its own language. */
function followRename({ avatarId, oldName, newName } = {}) {
    const root = getState()?.root;
    const persona = root && !root.readOnly ? root.personas?.[avatarId] : null;
    const names = persona?.names ?? {};
    const [from, to] = [oldName, newName].map(name => String(name ?? '').trim());
    const languagesOf = name => Object.keys(names).filter(lang => String(names[lang]).trim() === name);
    if (!from || !to) return;
    const was = languagesOf(from);
    if (languagesOf(to).length) {
        const own = was.length ? null : keepOwnName(persona, from);
        if (own) logFor(avatarId, 'name-local', `${STRINGS.common.languageNames[own] ?? own}: ${from}`);
        return;
    }
    if (!was.length) return;
    for (const lang of was) names[lang] = to;
    saveSettings();
}

// Listed again without having been created: restored.
function unmarkRestored() {
    const root = getState()?.root;
    if (!root || root.readOnly) return;
    const listed = freshContext()?.powerUserSettings?.personas ?? {};
    for (const [avatar, persona] of Object.entries(root.personas)) if (persona?.deletedAt && Object.hasOwn(listed, avatar)) delete persona.deletedAt;
}

// Its own picture control sends no event of the change (personas.js changeUserAvatar), but clears its form
// once the picture is on the server.
let pickedPicture = null;
const onPicturePicked = event => {
    if (event.target?.id !== 'avatar_upload_file' || !event.target.files?.length) return;
    pickedPicture = document.getElementById('avatar_upload_overwrite')?.value || null;
    forgetWrittenPicture(pickedPicture);
};
const onPictureSent = event => {
    if (event.target?.id !== 'form_upload_avatar' || !pickedPicture) return;
    personaImageChanged(pickedPicture);
    pickedPicture = null;
};

/* SillyTavern's persona box saves and emits PERSONA_UPDATED on every keystroke
   (onPersonaDescriptionInput), so an edit there is taken in after a pause, not per key. */
const absorb = debounced(() => {
    // A refusal begun or ended is announced too: the panel's banner says why and the send-row
    // icon is marked.
    if (autoAbsorbAnnounced()) document.dispatchEvent(new CustomEvent('pm:changed'));
}, 700);

function absorbIfDiverged() {
    const s = getState();
    if (s?.diverged && s.settings.autoAbsorbOutside) absorb.schedule();
}

function stopChatObserver() {
    chatObserver?.disconnect();
    chatObserver = null;
    if (chatFrame) cancelAnimationFrame(chatFrame);
    chatFrame = 0;
}

async function init() {
    // Every save of the persona in use is kept in the open chat (chatRemember).
    onWritten(rememberChatCombo);
    if (!freshContext()) { console.warn(`[${MODULE_NAME}] getContext unavailable, extension disabled`); return; }

    refresh();
    forgetPictures();
    noteUserName();
    // Before any screen mounts, so the first tap is already tracked (see afterGesture in dom.js).
    installGestureTracking();
    // UI mounts before the awaits, none of which it needs: late UI looks broken.
    safely('quickbar', mountQuickbar);
    safely('manager', mountManager);
    safely('settings', mountSettings);
    // Before the awaits too: the macro callbacks read getState when called, and a prompt built
    // meanwhile must not get the raw macro text.
    const early = freshContext();
    if (early) {
        // registerAssetMacros returns quietly without registerMacro, so the warning is here.
        if (typeof early.registerMacro !== 'function') notify('warning', STRINGS.common.noRegisterMacro);
        safely('macros', () => registerAssetMacros(early, getState));
        safely('command', () => registerVersionCommand(early, {
            run: runVersionCommand,
            names: () => (getState()?.persona?.versions ?? []).map(version => version.name ?? ''),
            help: STRINGS.quick.versionCommandHelp,
            argument: STRINGS.quick.versionCommandName,
        }));
        safely('command', () => registerChoiceCommand(early, {
            run: runChoiceCommand,
            items: () => (getState()?.persona?.sections ?? []).map(section => section.name ?? ''),
            choices: item => {
                const persona = getState()?.persona;
                const section = namedAmong(persona?.sections ?? [], item, entry => entry?.name);
                return (persona?.variants?.[section?.id] ?? []).map(variant => variant.label ?? '');
            },
            help: STRINGS.quick.choiceCommandHelp,
            itemArgument: STRINGS.quick.choiceCommandItem,
            choiceArgument: STRINGS.quick.choiceCommandChoice,
        }));
    }

    // Assets are refetched only on an avatar change; reseeded below, before the first listing.
    let lastAvatar = getState()?.avatar ?? null;
    /* SETTINGS_UPDATED echoes every save a second later, and a redraw replaces the scroll box
       mid-gesture, so an echo that changes nothing shown (view) is dropped. */
    let lastView = null;
    const viewChanged = () => {
        const ctx = freshContext();
        const pu = ctx?.powerUserSettings ?? {};
        const s = getState();
        const view = [s?.avatar ?? null, s?.source ?? null, !!s?.ambiguous, !!s?.readOnly,
            s?.persona ?? null, s?.root ?? null, ctx?.name1, pu.persona_description, lockSignature(ctx, s?.avatar)];
        const descriptors = pu.persona_descriptions ?? {};
        for (const [avatar, name] of Object.entries(pu.personas ?? {})) {
            const d = descriptors[avatar];
            view.push(avatar, name, d?.description, d?.lorebook, d?.position, d?.depth, d?.role, d?.title);
        }
        const same = lastView !== null && lastView.length === view.length
            && view.every((value, i) => Object.is(value, lastView[i]));
        lastView = view;
        return !same;
    };
    // The listing under way for lastAvatar.
    let listingNow = null;
    const onPersona = async origin => {
        refresh();
        const avatar = getState()?.avatar ?? null;
        const moved = avatar !== lastAvatar;
        // Before the pass below: what SillyTavern holds for a persona just put on, or for one just made anew
        // from its character, is not being typed.
        if (moved || origin === 'created') putOnMatchingVersion();
        absorbIfDiverged();
        // SillyTavern before 1.17 tells of a switch in no other way.
        if (moved || origin !== 'settings') { greetingSync.schedule(); linkSync.schedule(); }
        unmarkRestored();
        if (moved) {
            if (lastAvatar !== null) notePersonaArrived();
            lastAvatar = avatar;
            // The persona switched to inside an open chat has its own name in the chat's language.
            scheduleAutoName();
            // Repaint first: the listing is a slow round trip nothing on pm:changed reads.
            document.dispatchEvent(new CustomEvent('pm:changed'));
            const listing = refreshAssets().then(() => {
                const s = getState();
                if (s?.avatar === avatar && s.assetsListed) {
                    if (s.assetPaths.size) emptyFolders.delete(avatar);
                    else emptyFolders.add(avatar);
                }
                // Tags unresolved under the previous persona may resolve now.
                renderAll();
            }).finally(() => { if (listingNow === listing) listingNow = null; });
            listingNow = listing;
            if (needsHold(avatar)) await listing;
            else {
                // The screens show the listing when it lands.
                void listing.then(() => document.dispatchEvent(new CustomEvent('pm:changed')),
                    e => console.error(`[${MODULE_NAME}] asset listing failed`, e));
            }
        // With SillyTavern's auto-lock on, the lock is told before the switch it belongs to, and that event
        // held nothing: the next prompt had no picture names.
        } else if (listingNow && origin !== 'settings' && needsHold(avatar)) await listingNow;
        if (!viewChanged() && origin === 'settings') return;
        document.dispatchEvent(new CustomEvent('pm:changed'));
    };
    // Per-language auto-naming (debounced, a no-op unless enabled). Not on USER_MESSAGE_RENDERED,
    // which fires as generation begins; the reply carries the same signal.
    const onChatText = () => scheduleAutoName();
    /* Subscribed before the awaits: SillyTavern no longer waits for this handler (see on), so a
       chat it opens while the listing below is in flight must already reach these. */
    on('PERSONA_CHANGED', onPersona, EVENT_HOLD_MS);
    on('SETTINGS_UPDATED', () => { settingsSent(); return onPersona('settings'); });
    on('PERSONA_UPDATED', onPersona, EVENT_HOLD_MS);
    on('PERSONA_RENAMED', async renamed => {
        followRename(renamed);
        await onPersona();
    }, EVENT_HOLD_MS);
    on('PERSONA_CREATED', async created => {
        if (getState()?.root?.personas?.[created?.avatarId]?.deletedAt) {
            forgetPersona(created.avatarId);
            notify('info', STRINGS.common.recordRetired(created.name ?? ''));
        }
        // A character turned into a persona again overwrites the picture of the one it made before.
        forgetWrittenPicture(created?.avatarId);
        followDuplicate(created);
        await onPersona('created');
    }, EVENT_HOLD_MS);
    on('PERSONA_DELETED', async gone => {
        noteDeleteTold();
        if (!finishLateDelete(gone?.avatarId)) markDeleted(gone?.avatarId);
        await onPersona();
    }, EVENT_HOLD_MS);
    // Newer builds only. Without it the next SETTINGS_UPDATED shows a character or default lock.
    if (early?.event_types?.PERSONA_LOCK_CHANGED) on('PERSONA_LOCK_CHANGED', () => onPersona('settings'));
    on('CHAT_CHANGED', async () => {
        // Outside any render loop, so failed listings (cached as empty) are retried here.
        folders.clear();
        mendGreeting = true;
        const through = onPersona();
        noteChatTold();
        // SillyTavern waits for this listener and has put on the chat's persona by now: a message sent as a chat begins
        // (from its home screen) goes out with the version. One used before waits (linkSync): on the way to a new chat,
        // or to one of its recent list, SillyTavern opens the character's last one, whose persona and version are not
        // for the chat meant. So does one that may only have been renamed, for the event that says so.
        const { chat, chatMetadata } = freshContext();
        if (chatIsAnother() && !chat.some(message => message?.is_user) && !chatMetadata[CHAT_METADATA_KEY]) applyLinkedVersion();
        linkSync.schedule(CHAT_HELD_MS);
        await through;
        // Our own folder too: onPersona refetches only when the persona changed.
        if (getState()?.assetError) await refreshAssets();
        renderAll();
        onChatText();
    }, EVENT_HOLD_MS);
    on('CHAT_CHANGED', () => linkSync.schedule(), 0, 'makeLast');
    on('CHARACTER_RENAMED', (before, after) => {
        const root = getState()?.root;
        if (root && !root.readOnly && renameCharacterLinks(root, before, after)) saveSettings();
        changeInUndo(held => renameCharacterLinks(held, before, after));
        followChatRename('character', before, after);
    });
    // Newer builds only. It comes once the renamed chat is loaded again, with file names.
    if (early?.event_types?.CHAT_RENAMED) {
        on('CHAT_RENAMED', renamed => followChatRename('id', String(renamed?.oldFileName ?? '').replace(/\.jsonl$/, ''), freshContext()?.chatId));
    }
    on('CHARACTER_DELETED', deleted => {
        const root = getState()?.root;
        const key = deleted?.character?.avatar;
        if (root && !root.readOnly && forgetCharacterLinks(root, key)) saveSettings();
        changeInUndo(held => forgetCharacterLinks(held, key));
    });
    // A script that opens a chat and asks for a reply (/go, then /trigger) is faster than the wait. SillyTavern counts a
    // prompt's tokens by a run without a reply too (dryRun).
    on('GENERATION_STARTED', (type, options, dryRun) => (dryRun ? undefined : linkSync.flush()), EVENT_HOLD_MS);
    for (const event of ['CHAT_CHANGED', 'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED']) on(event, () => { noteChatEvent(event); noteLastWritten(); });
    on('MESSAGE_SENT', i => cycleMessageAvatar(i));
    on('USER_MESSAGE_RENDERED', i => { settleMessageAvatar(i); renderOne(i); });
    on('CHARACTER_MESSAGE_RENDERED', i => { renderOne(i); onChatText(); });
    // The greeting's editor has closed: the sync it held back (syncGreeting) runs now.
    on('MESSAGE_UPDATED', i => { renderOne(i); if (Number(i) === 0 && greetingHeld) greetingSync.schedule(); });
    // A greeting swipe shows an alternate that may carry an old user name (message 0 only).
    on('MESSAGE_SWIPED', i => {
        if (Number(i) !== 0) return;
        syncGreeting();
        renderOne(0);
        onChatText();
    });
    document.addEventListener('pm:assets-changed', onAssetsChanged);
    document.addEventListener('pm:chat-name', onChatName);
    document.addEventListener('change', onPicturePicked, true);
    document.addEventListener('reset', onPictureSent, true);
    document.addEventListener('visibilitychange', doubtChat);
    window.addEventListener('focus', doubtChat);
    document.addEventListener('pm:changed', restyleImages);

    await initPrecise();
    // Torn down while waiting: stop (destroy() has removed the listeners above).
    if (!alive) return;
    // Again, now that the precise api can tell same-named personas apart.
    refresh();
    // Edited in SillyTavern while the extension was off.
    absorbIfDiverged();
    // Read before the fetch, whose listing is for this persona.
    lastAvatar = getState()?.avatar ?? null;
    await refreshAssets();
    if (!alive) return;

    renderAll();
    startChatObserver();
    // Repaints the icon and catches a persona switch made during the awaits.
    mendGreeting = true;
    onPersona().catch(logFailure('persona refresh'));
    // The chat open at load gets its language check too, not only the next reply.
    onChatText();
}

// False once destroy() has run, so an init still waiting on its awaits stops.
let alive = true;

function destroy() {
    alive = false;
    stopChatObserver();
    document.removeEventListener('pm:assets-changed', onAssetsChanged);
    document.removeEventListener('pm:chat-name', onChatName);
    document.removeEventListener('change', onPicturePicked, true);
    document.removeEventListener('reset', onPictureSent, true);
    document.removeEventListener('visibilitychange', doubtChat);
    window.removeEventListener('focus', doubtChat);
    document.removeEventListener('pm:changed', restyleImages);
    unmountQuickbar();
    unmountManager();
    // The id sweep at the end also catches a panel built by a previous load of this file.
    unmountSettings();
    const ctx = freshContext();
    if (ctx) {
        for (const [type, fn] of listeners) ctx.eventSource.removeListener(type, fn);
        unregisterAssetMacros(ctx);
        unregisterVersionCommand(ctx);
    }
    listeners.length = 0;
    folders.clear();
    emptyFolders.clear();
    rounds.clear();
    greetingSync.cancel();
    linkSync.cancel();
    onWritten(null);
    stopEditorWatch();
    mendGreeting = false;
    greetingHeld = false;
    absorb.cancel();
    seenUserNames.clear();
    resetAssetProbes();
    resetGestureTracking();
    resetState();
    document.getElementById(`${MODULE_NAME}_settings`)?.remove();
    if (globalThis.__personaManagerDestroy === destroy) delete globalThis.__personaManagerDestroy;
}

function boot() {
    // An extension reload tears down the previous instance first. Published before init, so an
    // instance awaiting APP_READY is reachable.
    const previous = globalThis.__personaManagerDestroy;
    if (typeof previous === 'function') {
        try { previous(); } catch (e) { console.warn(`[${MODULE_NAME}] previous instance teardown`, e); }
    }
    globalThis.__personaManagerDestroy = destroy;
    // Through on() so destroy() can remove it. First: Quick Reply runs its startup scripts on the same event,
    // and one with /pm-version in it was refused whole, as the command came after.
    if (freshContext()?.event_types?.APP_READY) on('APP_READY', init, 0, 'makeFirst');
    else init().catch(logFailure('init'));
}

boot();
