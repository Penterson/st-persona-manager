// The manager screen: items, choices, versions, history, assets and groups for one persona, opened
// by pm:open-manager (whose sender reads detail.handled); the pure half is manager-pure.js.
// Handlers outlive their draw, so none closes over a context, a getState() snapshot or a node.
// Writes go to targetAvatar through saveAndComposeFor, which writes SillyTavern's prompt field only
// for the live active persona, so a persona not being played can be edited.
import {
    MODULE_NAME, makeId, appendSection, getPersona, findVersion, findSection, findVariant, liveVariant, ensurePersona,
    HEADING_FORMATS, VIEW_MODES, pickInEveryVersion, linesOf, choiceDetail, keepLeftOut,
} from './store.js';
import {
    CYCLE_MODES, OWN_PICTURE, normalizeCycle, cycleCandidates, chatPick, keptChatKey, keepChatKey,
} from './avatar-cycle.js';
import {
    getState, getRoot, adoptFor, saveAndComposeFor, refreshAssets, KEEP_DESCRIPTION_KINDS, logFor,
    activeNow, ambiguousNow, writeSetting, applyAbsorb, refresh, showInSillyTavern, writableRecord,
} from './state.js';
import { freshContext, saveSettings, saveChatNow } from './ctx.js';
import {
    compose, composePicked, composeFrom, hasDiverged, headingLine, validTemplate,
    readPlacement, writePlacement, splitFullText, fullTextSplittable, joinedText, bareIds, planAbsorb,
} from './compose.js';
import { addLog, snapshot, keepNextSave, capHistory, restore, diffWords } from './history.js';
import { tokensOf, resetTokens } from './tokens.js';
import { characterKey, linkedCharacters, linkedVersion, linkTargets } from './version-link.js';
import { toggleMember, modifiedAt, sortEntries, SORT_KEYS } from './roster.js';
import { itemsWithText, planResplit, applyResplit, splitOwnSections, seedOwnSections, sameText } from './classify.js';
import {
    validCrop, clampView, cropFromView, viewFromCrop, previewBox, cropPixels, MAX_ZOOM as MAX_FRAMING_ZOOM,
} from './framing.js';
import { followTouchSelection, textView } from './touch-select.js';
import {
    isTextEntry, pickApplicable, versionApplicable, commandSafeKey, commandSafeText, keyShadowed, waitFor, nameClash, rosterWritable,
    CREATE_WAIT_TURNS, conversationLanguage, pickPersonaCommand, NAME_LANGUAGES, nextVersionName,
    describeSelection, peekCombo, clearCombo, modifiedVersion, versionAlreadyApplied,
} from './quickbar-pure.js';
import {
    closePanel, notify, askConfirm, askChoice, askChoices, askText, askName,
    thumbnailUrl, markedText, pagerRow, showPageTop, applyShapeClass, listUi, searchRow, rankByQuery, filterChips, searchPersonas, whyLine, titleTag, lockMark, chipButton, LIST_COLLATOR,
    applyPersonaName, personaImageChanged, runBoundImageWrite, notifyBoundImageFailure, notifyBoundImageApplied, adoptModeRow,
    setAutoName, scheduleAutoName, takeBackDelete, asOwnChoice, asBefore, undoWords, downloadFile, fileStamp, readPickedFile, releaseToasts, reportCommit, personaTileOf, takeDropMark, deletePersonas,
    personaDeleteAvailable, personaDeleteRefusal, personaFiles, runCommand, commandArg, copyAndSay, storedDescription,
    archivedDescription, absorbRefusal, switchToPersona, importHeld, versionActions, linkName, questionUp, showOpened, within, takeToasts,
} from './quickbar.js';
import {
    el, track, runCleanups, blockDrawerClose, makeRowActivatable, checkMark, emptyBlock, bannerOf as sharedBanner,
    frameTask, button, disable, imagePool, selectOf, newGroupRow, showHost, openHost, closeHost,
    trackViewport, typingHold, fieldSnapshot, restoreField, focusMarked, lazyImg, bandRow, debounced, viewportFit,
    typingRoom, pressedInside, pressHold, afterGesture, keepingFocus,
    asCopyIcon,
} from './dom.js';
import { rankOf, textContains, excerptOf, detectLanguage, pageOf } from './search-pure.js';
import {
    resolveFolderKey, claimFolderKey, listAssets, uploadAsset, deleteAsset, withoutBackups,
    replacePersonaAvatar, feedPersonaImage, restoreAvatarBackup, findAsset, imageSize, assetClass,
    cropImageFile, cropTypeOf, fileNameOfPath, fetchBlob,
    pinAssetSelections, labelOf, selectedNames, UPLOAD_TIMEOUT_MS,
} from './assets.js';
import {
    canDeleteSection, removeSection, removeSections, moveSection, reorderSection, deleteVariant,
    moveVariant, snapshotAsVariant, nextChoiceName,
    renameLabel, deleteLabel, versionChoices, versionSummaryLine, differingItems, NO_PICK_LABEL,
    putDraft, peekDraft, dropDraft, draftSaved, draftsSent, clearDrafts, draftKey, storeDrafts, loadDrafts, leaveDrafts, takeFullDrafts, choicesBefore, rowKey,
    historyView, keptTexts, changedPart, hasEvictionNotice, previewText,
    shownAssets, chooseAssets, insertTagText, insertAtCursor,
    applyReplacement, buildReplaceBlocks, makeReplaceVersion, replaceVersionUndo, undoReplaceVersion,
    addTag, removeTag, missingDefaultSections, fillDefaultSections, isLeftOut, blankChoice, serializePersona, parsePersonaFile, importPersonaOnto,
    planFullTextSave, readSelectOptions, parseDepth, copyPersonaOnto,
    setLocalName, localName, keepOwnName, countSize,
    boundAsset, bindingIsExact, bindAsset, versionImageState, versionsBindingAsset,
    clearedEntry, undoCleared, lorebookNames, nameApplyUnchanged, writtenNamesAny,
    rowsFor, editorRows, isSaveShortcut,
    latestHistoryVariant, newestKept, shortTime,
    armUndo, peekUndo, clearUndo, undoShape, keepingUndo, withKeptOutside, setPick, pickOptions, BASELINE_KEYS,
} from './manager-pure.js';
import { STRINGS } from './strings.js';

const HOST_ID = 'pm-manager-host';
const PANEL_ID = 'pm-manager-panel';

/* The tabs, every one in the tab row. 0.4.5 took history and groups out of the row, and neither
   could be found afterwards. */
const TAB_KEYS = Object.freeze(['compose', 'versions', 'history', 'assets', 'labels']);

// Lines of the change log to a page.
const LOG_ROWS = 50;

let mounted = false;
const cleanups = [];
const screenCleanups = [];
// Set to the active persona on open; afterwards only the header picker moves it.
let targetAvatar = null;
let managerTab = 'compose';
// The variant open in the body editor, as ids; the object is looked up at write time.
let openVariant = null;
let editorDirty = false;
let closeAsked = false;
// Where each screen (screenKey) was left, restored by drawManager, also after the manager was closed.
let lastScreen = null;
const placeByScreen = new Map();

// What its list shows: the page and the search.
const listShown = scroll => `${scroll.querySelector('[data-pm-page]')?.dataset.pmPage ?? 1} ${scroll.querySelector('.pm-search-input')?.value ?? ''}`;
const rowsOf = scroll => [...scroll.querySelectorAll('[data-pm-row]')];

// How far down, in which list, and the row at the top of the view with how far below that edge it begins.
function placeIn(scroll) {
    const edge = scroll.getBoundingClientRect().top;
    const row = rowsOf(scroll).find(node => node.getBoundingClientRect().bottom > edge + 1);
    return { top: scroll.scrollTop, list: listShown(scroll), row: row ? { key: row.dataset.pmRow, below: row.getBoundingClientRect().top - edge } : null };
}

/* A place kept, on the screen as it is drawn now: closed and opened again its lists are on their first page and its
   folds and rows are shut, and the same offset showed something else. The row is put back where it was; one
   that was open then, and is no longer that tall, at the top. */
function placeAgain(place, scroll) {
    if (!place || place.list !== listShown(scroll)) return 0;
    const row = place.top && place.row ? rowsOf(scroll).find(node => node.dataset.pmRow === place.row.key) : null;
    if (!row) return place.top;
    const { top, height } = row.getBoundingClientRect();
    const below = height + place.row.below > 0 ? place.row.below : 0;
    return Math.max(0, scroll.scrollTop + top - scroll.getBoundingClientRect().top - below);
}

// The place of a screen whose list is still on its way (the asset folder's): taken once the list is drawn.
let placeWaiting = null;
const listOnItsWay = () => !pickerOpen && managerTab === 'assets' && !!targetAvatar && (assetState.avatar !== targetAvatar || assetState.loading);

// The screen a draw shows, for scroll restore: the picker, or a persona's tab with the revise
// screen or the full text open over it, or the choice whose history is read. The body editor opens
// inside its item's row, so it is the tab's own scroll.
function screenKey() {
    if (pickerOpen) return 'picker';
    const over = reviseActive ? ['revise'] : fullTexts ? ['fulltext'] : managerTab === 'history' ? [historyVariant] : [];
    return JSON.stringify([targetAvatar, managerTab, ...over]);
}
const drawTask = frameTask(() => {
    keepingFocus(document.getElementById(PANEL_ID), drawManager);
    keepTyping();
});
const drawHold = typingHold(scheduleDraw);
const drawPress = pressHold(scheduleDraw);
let pickerOpen = false;
// History tab: the choice picked (null: all of them), and the kept text open under its row, the stored object itself.
let historyVariant = null;
let openKept = null;
let historyMode = 'diff';
// The one row showing its other actions, as a rowKey string; cleared once that row is gone.
let expandedRow = null;
// The one item row showing its move, rename and delete drawer ([⋯]); its name only unfolds the
// choices. Always cleared with expandedRow (closeRows).
let menuRow = null;
// The asset listing for targetAvatar (state.js keeps only the active persona's).
let assetState = { avatar: null, list: [], error: null, loading: false };
// The empty-item set already toasted (see reportCommit).
let lastMissing = null;
// Revise screen: reviseBlocks are the original blocks, reviseTexts the working copies. Each
// reviseSteps entry holds the block index and the whole previous string, so undo is one
// assignment. reviseSelection keeps the last drag as offsets, since tapping the popup
// collapses the selection before the click lands.
let reviseActive = false;
let reviseBlocks = null;
let reviseTexts = null;
let reviseSteps = [];
let reviseSelection = null;
let reviseEditing = null;
let revisePopupHide = 0;
let revisePopupSettle = 0;
let revisePopupFrame = 0;
let reviseScrollToBox = false;
// Full-text screen: fullBlocks pins each textarea to the body it was drawn from; fullTexts
// are working copies re-read from the fields on every draw.
let fullActive = false;
let fullBlocks = null;
let fullTexts = null;
// 'items': one box per item. 'raw': the composed text as SillyTavern receives it, editable
// in one box and divided back along its title lines (fullRaw: { text, start }).
let fullView = 'items';
let fullRaw = null;
// The working copies as they were before each clear (all or one item), newest last, for
// undo; kept across a save so a saved clear can still be taken back (and saved again).
let fullUndo = [];
// Item select mode on the compose tab: rows to pick, deleted together.
let itemSelecting = false;
let selectedItems = new Set();
// Folded blocks above the compose tab's item list.
let placementOpen = false;
let toolsOpen = false;
// The edit tab's [설정]: the four setting rows under the top row (also shown while one is open).
let composeSettingsOpen = false;
let headingOpen = false;
let tagsOpen = false;
// What a picker row tap does: 'target' moves this screen's target, 'copy' copies onto it,
// 'select' picks it for a delete (pickerPicked).
let pickerMode = 'target';
// The personas picked in the picker's select mode, and those on screen for its select-all.
const pickerPicked = new Set();
let pickerVisible = [];
// SillyTavern's position and role options, read off its selects; dropped at every draw.
let enumCache = null;
// Search state per searchable list, keyed by the containers' data-pm-list ids.
const lists = {
    picker: listUi(),
    compose: listUi(),
    versions: listUi(),
    history: listUi(),
    assets: listUi(),
    groups: listUi(),
    // Paged only.
    log: listUi(),
};
// What a list's open search asks for, as typed; '' while its search row is closed.
function listQuery(key) {
    return lists[key].open ? lists[key].query : '';
}

// Something just made must show: a search it does not match is closed.
function closeSearchHiding(key, matches) {
    const query = listQuery(key).trim();
    if (query && !matches(query)) Object.assign(lists[key], listUi());
}

// In place: search and pager handlers hold these objects.
function resetLists() {
    for (const ui of Object.values(lists)) Object.assign(ui, listUi());
}

// Every redraw goes through here: at most one per frame, held while a field has focus.
function scheduleDraw() {
    drawTask.schedule();
}

/* Shell */

// The top offset is non-zero when a focused field is panned into view (a pinch zoom keeps the geometry,
// see viewportFit). While
// typing on a touch screen, style.css drops the tabs and the section band to leave the keyboard's leftover
// height to the text.
const panelFit = viewportFit(PANEL_ID, (height, vv, panel) => {
    typingRoom(panel, vv, () => panelFit.schedule());
    // The pinned buttons can take another height with it.
    stickyTask.schedule();
    return {
        height: `${Math.round(height)}px`,
        top: `${Math.max(0, Math.round(vv?.offsetTop ?? 0))}px`,
    };
});

function openManager(wanted) {
    if (document.getElementById(HOST_ID)) {
        // As a tab tap does: the tab drawn next has no field for the typing.
        stashDraft();
        managerTab = wanted;
        if (wanted === 'history') enterHistory();
        scheduleDraw();
        return;
    }
    // Two modal dialogs would leave the user tapping the wrong one, so the panel closes.
    closePanel();

    managerTab = wanted;
    // A new panel element carries none of the inline geometry the old one had.
    panelFit.forget();
    closeAsked = false;
    drawHold.held = false;
    drawPress.reset();
    historyMode = 'diff';
    pickerMode = 'target';
    moveTarget(getState()?.avatar ?? null);
    if (wanted === 'history') enterHistory();
    if (openAtClose?.avatar === targetAvatar && findVariant(targetState()?.persona, openAtClose.sectionId, openAtClose.variantId)) {
        const { avatar, ...body } = openAtClose;
        openVariant = body;
    }

    const panel = el('div', 'pm-panel pm-manager-panel');
    panel.id = PANEL_ID;
    blockDrawerClose(panel);

    // ESC and the Android back gesture ask about unsaved work first (requestClose). One that cannot be held back
    // closes the screen whatever is done here, and is answered by the close below: a question asked here too lay
    // under the screen shown again, and [닫기] waited for its answer.
    const host = openHost(HOST_ID, 'pm-manager-host', STRINGS.manager.screenAria, [panel], e => { if (e?.cancelable === false) keepPlace(); else void requestClose(); });
    /* Chromium's close watcher lets a second back gesture close the dialog natively, so a close
       we did not start runs our teardown (a host left behind blocks reopening). quickbar.js
       dropHost's close, for a non-dialog SillyTavern popup, is not one. */
    host.addEventListener('close', () => {
        if (document.getElementById(HOST_ID) !== host) return;
        // A close quickbar.js dropHost made for a popup: its mark is taken off here, once per
        // drop, so the next close is read for what it is.
        if (takeDropMark(host)) return;
        // Working copies the draft store does not keep: reopen and ask first.
        if (hasWorkingCopies()) {
            showHost(host);
            void requestClose();
            return;
        }
        const kept = stashDraft();
        closeManager();
        if (kept) notify('info', STRINGS.manager.draftKept);
    });
    takeToasts();
    // Its height first: without one the drawn screen has nothing to scroll, and its place was lost.
    panelFit.fit();
    drawManager();
    trackViewport(screenCleanups, panelFit.schedule);
    // A field taking or losing focus changes the typing room before the keyboard moves.
    track(screenCleanups, panel, 'focusin', panelFit.schedule);
    track(screenCleanups, panel, 'focusout', panelFit.schedule);
    // The revise screen's edit popup follows the selection, which has no per-node event.
    track(screenCleanups, document, 'selectionchange', onReviseSelectionChange);
    screenCleanups.push(followTouchSelection(host, '.pm-revise-text, .pm-manager-text'));
    // On the dialog, which has the focus after a control redrawn with the press (dom.js keepingFocus).
    track(screenCleanups, host, 'keydown', onSaveShortcut);
}

// Ctrl+S saves the body editor or the full text; on any other screen the key is left alone.
function onSaveShortcut(e) {
    if (!isSaveShortcut(e) || pickerOpen || managerTab !== 'compose') return;
    const panel = document.getElementById(PANEL_ID);
    if (openVariant && panel?.querySelector('.pm-manager-editor-text')) {
        e.preventDefault();
        const text = readEditorText();
        if (text !== null) saveVariantText(openVariant.sectionId, openVariant.variantId, text);
    } else if (fullActive && panel?.querySelector('.pm-full')) {
        e.preventDefault();
        saveFullText();
    }
}

// One close question at a time; the flag comes down even if the popup throws.
async function askOnce(message) {
    closeAsked = true;
    try { return await askConfirm(message); } finally { closeAsked = false; }
}

// askOnce, answering yes only if the screen is still open afterwards.
async function confirmOpen(message) {
    return (await askOnce(message)) && !!document.getElementById(HOST_ID);
}

// Asks, one question per dirty screen, before revise steps or full-text bodies are dropped, and
// first about a picture picked for this persona and not yet sent (pendingPick); leaving names what
// the move is, a switch unless told it closes, and null skips that question for a step that
// leaves the picture where it is. Answers whether to go on.
async function confirmDropWorking(leaving = STRINGS.manager.framingConfirmSwitch) {
    if (closeAsked) return false;
    if (leaving && pendingPick() && !(await askOnce(leaving))) return false;
    const revising = reviseDirtyCount();
    if (revising > 0 && !(await askOnce(STRINGS.manager.reviseConfirmLeave(revising)))) return false;
    const fullDirty = fullDirtyCount();
    if (fullDirty > 0 && !(await askOnce(STRINGS.manager.fullTextConfirmLeave(fullDirty)))) return false;
    return !!document.getElementById(HOST_ID);
}

// What a close would lose that the draft store does not keep.
function hasWorkingCopies() {
    return reviseDirtyCount() > 0 || fullDirtyCount() > 0 || pendingPick();
}

async function requestClose() {
    if (closeAsked) return;
    // A picked picture not yet sent (closing does not stop an upload).
    if (pendingPick() && !(await confirmOpen(STRINGS.manager.framingConfirmLeave))) return;
    const revising = reviseDirtyCount();
    const fullDirty = fullDirtyCount();
    // The editor's text survives in the draft store, so it is kept and said, never asked about.
    const kept = stashDraft();
    // The working copies are asked about, the current tab's first.
    const asks = [[revising, STRINGS.manager.reviseConfirmLeave], [fullDirty, STRINGS.manager.fullTextConfirmLeave]]
        .filter(([count]) => count > 0);
    if (managerTab !== 'versions') asks.reverse();
    for (const [count, ask] of asks) if (!(await confirmOpen(ask(count)))) return;
    closeManager();
    // After the close: the toast container has gone back to SillyTavern's page by then.
    if (kept) notify('info', STRINGS.manager.draftKept);
}

// A text is edited, tried in the chat and edited again: the place is kept until the page is loaded again. A dialog
// the browser has closed has no layout, and reads as standing at the top.
function keepPlace() {
    const scroll = bodyScroll();
    if (scroll?.clientHeight && lastScreen !== null && !placeWaiting) placeByScreen.set(lastScreen, placeIn(scroll));
}

// The body open as the manager was closed: a text is edited, tried in the chat and edited again.
let openAtClose = null;

// Closes to the chat. It used to step back to the quick panel it was opened from, which then
// took a second tap to close.
function closeManager() {
    keepPlace();
    if (document.getElementById(HOST_ID)) openAtClose = openVariant && { avatar: targetAvatar, ...openVariant };
    runCleanups(screenCleanups);
    // Before the host goes, which may hold SillyTavern's toast container.
    releaseToasts();
    closeHost(HOST_ID);
    // Unlike drafts, which survive a close on purpose, revise steps and full-text copies go
    // (requestClose has asked about them).
    moveTarget(null);
    keepTyping();
    closeAsked = false;
    lastScreen = null;
    placeWaiting = null;
    // Otherwise detached rows, thumbnails and their closures live until the next open.
    rowNodes.clear();
    pickerThumbs.clear();
    gestureHeld = false;
    drawWaitingOnGesture = false;
    drawHold.held = false;
    diffMemo = [];
    languageMemo.clear();
    clearDragState();
    assetState = { avatar: null, list: [], error: null, loading: false };
    pickerMode = 'target';
    focusSearch = null;
    focusEditor = null;
    clearListFrames();
    enumCache = null;
    // A stale frame would make the schedulers skip every later draw.
    drawTask.cancel();
    stickyTask.cancel();
    panelFit.cancel();
}

/* Target and guards */

// What this screen edits, read fresh; use it within one synchronous stretch.
function targetState() {
    const root = getRoot();
    if (!root) return null;
    return {
        root,
        settings: root.settings,
        avatar: targetAvatar,
        persona: targetAvatar ? getPersona(root, targetAvatar) : null,
        readOnly: !!root.readOnly,
        // False once deleted in SillyTavern behind this screen.
        listed: !targetAvatar || Object.hasOwn(freshContext()?.powerUserSettings?.personas ?? {}, targetAvatar),
        // The active persona is unknowable, so saveAndComposeFor refuses (not about the target).
        ambiguous: !!getState()?.ambiguous,
    };
}

/* Whether the screen offers writes on the target: the full draw and a list repaint ask the same
   question, or a search keystroke would bring write buttons back on a persona deleted in
   SillyTavern. */
function targetWritable(s) {
    return !!s && !s.ambiguous && !s.readOnly && s.listed;
}

// Every write starts and resumes here. Across an await the target may move or the entry be pruned,
// so writes pass the avatar they started on. Unlike the quick panel's guard, this never closes the
// screen.
function guardTarget(expected, unmanaged = false) {
    if (expected !== undefined && expected !== targetAvatar) {
        notify('error', STRINGS.manager.targetMovedNotSaved);
        return null;
    }
    const s = targetState();
    if (!s) { notify('error', STRINGS.manager.noSettings); return null; }
    if (!s.persona && !unmanaged) { notify('error', STRINGS.manager.notAdopted); scheduleDraw(); return null; }
    return s;
}

/* guardTarget for a write that ends in a save (commit, or a question then a write): refused
   before anything changes when saveAndComposeFor would refuse the save. A change made first and
   refused after stayed in memory, and the next unrelated save wrote it anyway. unmanaged lets a
   persona with no record through, for a write that makes one. */
function guardWrite(expected, unmanaged = false) {
    const s = guardTarget(expected, unmanaged);
    if (!s) return null;
    // Ambiguity is asked of the live context, as saveAndComposeFor asks it.
    if (!s.readOnly && s.listed && !ambiguousNow()) return s;
    notify('error', refusalMessage(targetAvatar));
    scheduleDraw();
    return null;
}

// Asks, then acts on the target as it stands after the answer, if the screen still edits the
// persona the question was about. A null or false answer cancels.
async function afterAsking(ask, act) {
    const s = guardWrite();
    if (!s) return;
    const answer = await ask(s);
    if (answer === null || answer === false) return;
    const after = guardWrite(s.avatar);
    if (after) return act(after.persona, answer, after);
}

/* Operations that wait on SillyTavern or the server: minting a persona, a rename, an asset upload
   or delete, an image restore. One runs at a time per kind and persona, from the tap to the end,
   so a second tap cannot start it twice; its buttons are disabled meanwhile, and once the
   questions are answered (started) the button that began it says it is running. A tap that still
   gets through is told so. Minting is one lock for every persona: the new persona is found by
   diffing the list, which two mints at once would confuse. A persona delete shares it, as it
   can take the screen's own persona or the one being duplicated. */
const busy = new Map();

// Minting and deleting share one lock: a persona must not be duplicated while it is deleted.
const SHARED_LOCKS = Object.freeze({ mint: 'personas', personaDelete: 'personas' });
// The lock kind takes on the screen's persona.
const busyKey = kind => SHARED_LOCKS[kind] ?? `${kind}:${targetAvatar}`;
const isBusy = kind => busy.has(busyKey(kind));

async function runBusy(kind, detail, task) {
    // Taken at the tap: the screen can move to another persona while the run goes on.
    const key = busyKey(kind);
    if (busy.has(key)) { notify('info', STRINGS.manager.busyAlready); return undefined; }
    const entry = { detail, running: false };
    busy.set(key, entry);
    scheduleDraw();
    try {
        return await task(() => { entry.running = true; scheduleDraw(); });
    } finally {
        if (busy.get(key) === entry) busy.delete(key);
        scheduleDraw();
    }
}

// The label of a button that can start kind on the screen's persona: its running label once
// that run has started.
function busyLabel(kind, detail, idle, running) {
    const entry = busy.get(busyKey(kind));
    return entry?.running && entry.detail === detail ? running : idle;
}

// An error the screen may now draw differently (a row gone, a refusal), so it redraws too.
function fail(message) {
    notify('error', message);
    scheduleDraw();
}

// Whether a write must stop because the data is read-only or the active persona unknowable.
// Ambiguity asked of the live context too, as guardWrite asks it: the cache can lag an event.
function refusedWrite(s) {
    const ambiguous = !!s.ambiguous || ambiguousNow();
    if (!s.readOnly && !ambiguous) return false;
    notify('error', writeReason({ ...s, ambiguous }));
    return true;
}

// saveAndComposeFor answers every refusal with null; this tells the user which one.
function refusalMessage(avatar) {
    const root = getRoot();
    if (!root) return STRINGS.manager.refusalNoRoot;
    if (root.readOnly) return STRINGS.manager.refusalReadOnly;
    if (ambiguousNow()) return STRINGS.manager.refusalAmbiguous;
    const personas = freshContext()?.powerUserSettings?.personas ?? {};
    if (!avatar || !Object.hasOwn(personas, avatar)) return STRINGS.manager.refusalUnknownPersona;
    if (!getPersona(root, avatar)) return STRINGS.manager.notAdopted;
    return STRINGS.common.cannotSaveNow;
}

// The context an asset request needs, or a throw its caller reports.
function needContext() {
    const ctx = freshContext();
    if (!ctx) throw new Error(STRINGS.manager.noContext);
    return ctx;
}

/* Writes */

// Saves the target, after guardWrite. detail is shown to the user, so it carries names, never ids.
// kind is null when the helper already logged; write overrides what the kind implies; version-apply
// forces the write, as in the quick panel.
function commit(kind, detail, { write, outside, force } = {}) {
    const avatar = targetAvatar;
    // Any save moves on from the last delete; a delete arms its own undo after this returns.
    clearUndo(avatar);
    // Read before the save, logged only after it.
    const persona = getPersona(getRoot(), avatar);
    const writes = write ?? !KEEP_DESCRIPTION_KINDS.has(kind);
    const result = saveAndComposeFor(avatar, {
        write: writes,
        outside,
        force: force ?? kind === 'version-apply',
    });
    if (!result) { notify('error', refusalMessage(avatar)); scheduleDraw(); return false; }
    keptBySave = result.keptOutside ?? null;
    // Any other write of the description moves on from the combination a version apply replaced.
    if (kind !== 'version-apply' && writes) clearCombo(avatar);
    lastMissing = reportCommit(persona, kind, detail, result, lastMissing);
    scheduleDraw();
    return true;
}

// The outside text the last commit kept as a choice (state.js keepOutsideText), or null.
let keptBySave = null;

/* Writes: delete undo */

// Taken after the question and right before a delete changes the record.
const undoMark = ({ avatar, persona }) => ({ avatar, before: JSON.stringify(persona) });

// After the delete's commit was accepted: the one-step undo (manager-pure.js).
function armDeleteUndo(mark, kind, label) {
    const persona = getPersona(getRoot(), mark.avatar);
    if (!persona) return;
    armUndo(mark.avatar, label, withKeptOutside(mark.before, persona), undoShape(persona), kind);
}

// A record as it was before all of it was replaced, with the outside text the save put into the new one
// and nothing else of it.
function withKeptOnly(before, kept) {
    return withKeptOutside(before, kept && { sections: [{ id: kept.sectionId }], variants: { [kept.sectionId]: [kept.variant] } });
}

// After the commit of a split, which takes the items apart: the way back a copied-over record has.
function armSplitUndo(mark, label) {
    const persona = getPersona(getRoot(), mark.avatar);
    if (persona) armUndo(mark.avatar, label, withKeptOnly(mark.before, keptBySave), undoShape(persona), 'replace');
}

// The banner's [삭제 취소].
async function undoDelete() {
    const entry = peekUndo(targetAvatar);
    const had = entry && choicesBefore(entry);
    // The full text and the revise screen can be open on choices this takes away: their typing is asked about first.
    if (had && [...(fullBlocks ?? []), ...(reviseBlocks ?? [])].some(block => !had.has(block.variantId))) {
        if (!(await confirmDropWorking(null))) return;
        resetFullText();
        resetRevise();
    }
    const s = guardWrite();
    if (!s) return;
    // Typing in an open body is kept; what would go with a choice of its own is asked about there.
    stashDraft();
    await takeBackDelete(s.avatar, s.persona, (kind, detail, options) => {
        // Screens drawn from the record that was just replaced.
        openVariant = null;
        editorDirty = false;
        closeRows();
        return commit(kind, detail, options);
    }, () => guardWrite(s.avatar));
    scheduleDraw();
}

// The last delete on this persona, or what last took its record's place, with its way back; drawn over
// the tab body.
function undoBox(entry, writable, reason) {
    const words = undoWords(entry);
    const box = bannerOf('pm-manager-undo', words.banner);
    box.append(actionsRow([actionButton(words.button, () => undoDelete(), writable, '', reason)]));
    return spentBySave(box);
}

/* Writes: sections */

function addSection() {
    return afterAsking(() => askName(STRINGS.manager.newItemName, ''), (persona, name) => {
        const { sectionId, variantId } = appendSection(persona, { name }, freshContext()?.uuidv4, '', Date.now());
        pickInEveryVersion(persona, sectionId, variantId);
        if (!commit('section-add', name)) return;
        // A search that the new name does not match would leave it out of the list.
        closeSearchHiding('compose', query => sectionMatchesQuery(persona, findSection(persona, sectionId), query));
        openEditor(sectionId, variantId, true);
    });
}

function renameSection(sectionId, current) {
    return afterAsking(() => askName(STRINGS.manager.itemName, current), (persona, name) => {
        const section = findSection(persona, sectionId);
        if (!section) { fail(STRINGS.manager.itemGone); return; }
        section.name = name;
        // Named by the user, it is an item like the others: its title prints where the format has one.
        delete section.untitled;
        commit('section-rename', name);
    });
}

function shiftSection(sectionId, delta) {
    const s = guardWrite();
    if (!s) return;
    const name = findSection(s.persona, sectionId)?.name ?? '';
    if (!moveSection(s.persona, sectionId, delta)) return;
    commit('section-move', name);
}

function dropSection(sectionId, name) {
    return afterAsking(s => {
        // Checked before the question, so a confirmation never ends in a refusal.
        if (!canDeleteSection(s.persona, sectionId)) { notify('error', STRINGS.manager.lastItemKept); return false; }
        return askConfirm(STRINGS.manager.confirmDropItem(name));
    }, (persona, _, after) => {
        const mark = undoMark(after);
        if (openVariant?.sectionId === sectionId) stashDraft();
        const gone = removeSection(persona, sectionId, Date.now());
        if (!gone) { fail(STRINGS.manager.lastItemKept); return; }
        forgetSection(sectionId, gone.variantIds);
        if (commit(null, '')) armDeleteUndo(mark, 'item', STRINGS.manager.undoLabels.item(gone.name));
    });
}

/* A removed item's editor and history selection. Its drafts stay (the open editor's typing was
   stashed before the delete): [삭제 취소] brings the same ids back, and their editors offer the typing
   again. Ids are never reused, so otherwise nothing reaches them. */
function forgetSection(sectionId, variantIds) {
    if (openVariant?.sectionId === sectionId) { openVariant = null; editorDirty = false; }
    if (variantIds.includes(historyVariant)) historyVariant = null;
}

function resetItemSelect() {
    itemSelecting = false;
    selectedItems = new Set();
}

function dropSelectedSections() {
    return afterAsking(s => {
        const ids = (s.persona.sections ?? []).filter(section => selectedItems.has(section.id)).map(section => section.id);
        if (!ids.length) { notify('info', STRINGS.manager.itemDropNothing); return false; }
        const all = ids.length === (s.persona.sections ?? []).length;
        return askConfirm(all ? STRINGS.manager.confirmDropAllItems(ids.length) : STRINGS.manager.confirmDropItems(ids.length));
    }, (persona, _, after) => {
        const mark = undoMark(after);
        const gone = removeSections(persona, [...selectedItems], freshContext()?.uuidv4, Date.now());
        if (!gone.length) { notify('info', STRINGS.manager.itemDropNothing); scheduleDraw(); return; }
        for (const item of gone) forgetSection(item.id, item.variantIds);
        resetItemSelect();
        if (!commit(null, '')) return;
        armDeleteUndo(mark, 'item', STRINGS.manager.undoLabels.items(gone.length));
        notify('info', STRINGS.manager.itemsDropped(gone.length));
    });
}

function itemSelectButton() {
    const btn = button('pm-manager-btn', STRINGS.manager.itemSelect, () => {
        // Every item is a row to pick: a body open meanwhile is a draft.
        stashDraft();
        openVariant = null;
        editorDirty = false;
        resetItemSelect();
        itemSelecting = true;
        scheduleDraw();
    });
    btn.title = STRINGS.manager.itemSelectTitle;
    return btn;
}

// The items the compose list shows under its current search. The one being edited stays whatever the search says: its
// field holds unsaved typing.
function visibleSections(persona) {
    const query = listQuery('compose').trim();
    return (persona?.sections ?? [])
        .filter(section => !query || section.id === openVariant?.sectionId || sectionMatchesQuery(persona, section, query));
}

const visibleSectionIds = persona => visibleSections(persona).map(section => section.id);

// The bar of this screen's select modes, looking as the quick panel's.
function selectBar(count, buttons, remove, ownLine = false) {
    const bar = el('div', 'pm-manager-selectbar');
    const line = el('div', 'pm-quickbar-bulkrow');
    line.append(el('div', 'pm-quickbar-bulkcount', STRINGS.quick.selectedCount(count)), ...buttons);
    remove.classList.add('pm-manager-danger', 'pm-quickbar-bulkdelete');
    bar.append(line);
    // A whole persona goes for good: there a tap meant for the button beside it must not land on the delete.
    const last = ownLine ? el('div', 'pm-quickbar-bulkrow') : line;
    last.append(remove);
    if (ownLine) bar.append(last);
    return bar;
}

/* Above the list in select mode: select all or none, and delete the checked items. While
   searching, select all means the items on screen. A search keystroke repaints only the list
   (and this row with it), so the handler reads the search again rather than trusting the draw. */
function itemSelectActions(persona, writable, reason) {
    const ids = visibleSectionIds(persona);
    const allPicked = ids.length > 0 && ids.every(id => selectedItems.has(id));
    // Deletion takes every checked item, hidden by the search or not.
    const count = (persona.sections ?? []).filter(section => selectedItems.has(section.id)).length;
    const row = selectBar(count, [
        actionButton(allPicked ? STRINGS.manager.itemSelectNone : STRINGS.manager.itemSelectAll, () => {
            const visible = visibleSectionIds(targetState()?.persona);
            const everyPicked = visible.length > 0 && visible.every(id => selectedItems.has(id));
            // Checks the search hides stay as they are.
            if (everyPicked) for (const id of visible) selectedItems.delete(id);
            else for (const id of visible) selectedItems.add(id);
            scheduleDraw();
        }, true),
        // The way out, here too: the tools row that started the selection is hidden meanwhile.
        actionButton(STRINGS.manager.itemSelectEnd, () => { resetItemSelect(); scheduleDraw(); }, true),
    ], actionButton(STRINGS.common.remove, () => dropSelectedSections(), writable && count > 0, '', reason));
    row.dataset.pmItemSelect = '1';
    return row;
}

/* Writes: variants */

function pickVariant(sectionId, variantId) {
    const s = guardWrite();
    if (!s) return;
    // The native Android picker stays open across a redraw, so a change can come from a
    // detached select; it is dropped silently.
    if (!pickApplicable(s.persona, sectionId, variantId)) return;
    asOwnChoice(s.avatar, () => setPick(s.persona, sectionId, variantId, detail => commit('pick', detail)));
}

// The item's [프롬프트에서 제외]: back in by picking another choice, on this screen or the quick panel.
function leaveOutSection(sectionId) {
    const s = guardWrite();
    if (!s || isLeftOut(s.persona, sectionId)) return;
    const choice = blankChoice(s.persona, sectionId, STRINGS.manager.blankChoiceName, freshContext()?.uuidv4, Date.now());
    if (!choice) { fail(STRINGS.manager.itemGone); return; }
    if (asOwnChoice(s.avatar, () => setPick(s.persona, sectionId, choice.id, detail => commit('pick', detail)))) return;
    if (choice.created) s.persona.variants[sectionId].pop();
}

function addVariant(sectionId) {
    return afterAsking(() => askName(STRINGS.manager.newChoiceName, ''), (persona, label) => {
        if (!Array.isArray(persona.variants[sectionId])) { fail(STRINGS.manager.itemGone); return; }
        const id = makeId(freshContext()?.uuidv4);
        persona.variants[sectionId].push({ id, label, text: '', updatedAt: Date.now() });
        if (commit('variant-add', choiceDetail(persona, sectionId, label))) openEditor(sectionId, id, true);
    });
}

/* The text in the open body as a choice of its own, beside the one it was opened from, which keeps its stored text.
   In use, that one hands over to it: the text goes on being the persona's as it was being written. */
function saveAsNewChoice(sectionId, variantId) {
    const text = readEditorText();
    if (text === null) return undefined;
    return afterAsking(s => askName(STRINGS.manager.newChoiceName, nextChoiceName(s.persona, sectionId)), (persona, label, { avatar }) => {
        const list = persona.variants?.[sectionId] ?? [];
        const at = list.findIndex(variant => variant.id === variantId);
        if (at === -1) { fail(STRINGS.manager.choiceGone); return; }
        const id = makeId(freshContext()?.uuidv4);
        list.splice(at + 1, 0, { id, label, text, updatedAt: Date.now() });
        const inUse = persona.activePicks?.[sectionId] === variantId;
        const save = () => commit('variant-add', choiceDetail(persona, sectionId, label), { write: inUse });
        if (!(inUse ? asOwnChoice(avatar, () => setPick(persona, sectionId, id, save)) : save())) {
            list.splice(at + 1, 1);
            return;
        }
        dropDraft(avatar, sectionId, variantId, text);
        editorDirty = false;
        openVariant = { ...openVariant, sectionId, variantId: id };
        notify('success', STRINGS.manager.bodySaved(findSection(persona, sectionId)?.name ?? '', label));
    });
}

function renameVariant(sectionId, variantId, current) {
    return afterAsking(() => askName(STRINGS.manager.choiceName, current), (persona, label) => {
        const variant = findVariant(persona, sectionId, variantId);
        if (!variant) { fail(STRINGS.manager.choiceGone); return; }
        variant.label = label;
        commit('variant-rename', choiceDetail(persona, sectionId, label));
    });
}

function duplicateVariant(sectionId, variantId) {
    const s = guardWrite();
    if (!s) return;
    const list = s.persona.variants?.[sectionId];
    const source = (list ?? []).find(entry => entry.id === variantId);
    if (!Array.isArray(list) || !source) return;
    // Text only: inherited history would offer to restore text the copy never had.
    const copy = {
        id: makeId(freshContext()?.uuidv4),
        label: STRINGS.common.copySuffix(source.label ?? ''),
        text: source.text ?? '',
        updatedAt: Date.now(),
    };
    list.splice(list.indexOf(source) + 1, 0, copy);
    commit('variant-duplicate', choiceDetail(s.persona, sectionId, copy.label));
}

function shiftVariant(sectionId, variantId, delta) {
    const s = guardWrite();
    if (!s) return;
    const label = findVariant(s.persona, sectionId, variantId)?.label ?? '';
    if (!moveVariant(s.persona, sectionId, variantId, delta)) return;
    commit('variant-move', choiceDetail(s.persona, sectionId, label));
}

function dropVariant(sectionId, variantId, label) {
    return afterAsking(s => {
        if ((s.persona.variants?.[sectionId] ?? []).length <= 1) { notify('error', STRINGS.manager.lastChoiceKept); return false; }
        // Versions pointing at it stop applying until another choice is picked for them (versionApplicable).
        const users = (s.persona.versions ?? []).filter(version => version?.picks?.[sectionId] === variantId).length;
        return askConfirm(users ? STRINGS.manager.confirmDropChoiceUsed(label, users) : STRINGS.manager.confirmDropChoice(label));
    }, (persona, _, after) => {
        const mark = undoMark(after);
        // Kept as the body's draft for [삭제 취소], as an item delete keeps it (forgetSection).
        if (openVariant?.variantId === variantId) stashDraft();
        const result = deleteVariant(persona, sectionId, variantId, Date.now());
        if (!result) { fail(STRINGS.manager.choiceUndeletable); return; }
        if (openVariant?.variantId === variantId) { openVariant = null; editorDirty = false; }
        if (historyVariant === variantId) historyVariant = null;
        // The pick moved without a tap, so say so.
        if (result.movedTo) notify('info', STRINGS.manager.pickMovedToFirst);
        if (asBefore(after.avatar, () => commit(null, ''))) armDeleteUndo(mark, 'choice', STRINGS.manager.undoLabels.choice(result.label));
    });
}

// Ends the draft of a body just replaced from elsewhere: unsaved typing joins the history beside the
// text being left instead of going away. With room for both: at a cap of one it would push out the
// saved text just kept.
function settleDraft(persona, sectionId, variantId, draft, now, settings) {
    if (draft !== null && (settings.historyPerVariant ?? 0) >= 2) {
        // The mark that keeps the next save from merging the live text away (history.js keepNextSave)
        // moves to the new top.
        const restored = persona.history?.[variantId]?.at(-1)?.restored === true;
        if (snapshot(persona, variantId, draft, now, settings, { force: true }) && restored) keepNextSave(persona, variantId);
    }
    dropDraft(targetAvatar, sectionId, variantId, draft);
}

/* Typed on the same body in the full text as well: as the item's own typing is saved or given up, that joins the history, as the
   item's own does when the full text is saved. Shown in the field at once, it was saved or thrown away by a second tap. */
function settleOther(s, sectionId, variant) {
    const other = pendingDraft(sectionId, variant);
    if (other !== null) settleDraft(s.persona, sectionId, variant.id, other, Date.now(), s.settings);
}

// The one path that writes a variant body; the old text goes into history first.
function saveVariantText(sectionId, variantId, text) {
    const s = guardWrite();
    if (!s) return;
    const variant = findVariant(s.persona, sectionId, variantId);
    if (!variant) { notify('error', STRINGS.manager.choiceGone); editorDirty = false; scheduleDraw(); return; }
    const previous = variant.text ?? '';
    if (asField(previous) === text) {
        editorDirty = false;
        dropDraft(s.avatar, sectionId, variantId);
        notify('info', STRINGS.manager.nothingChanged);
        refreshSizeLines();
        scheduleDraw();
        return;
    }
    const now = Date.now();
    snapshot(s.persona, variantId, previous, now, s.settings);
    keepLeftOut(s.persona, sectionId, variant, text, freshContext()?.uuidv4, now);
    variant.text = text;
    variant.updatedAt = now;
    // A snapshot is the only moment the total grows, so the global caps apply here.
    capHistory(s.root, s.settings, now);
    editorDirty = false;
    // A leftover draft would be restored over the saved text on next open.
    dropDraft(s.avatar, sectionId, variantId);
    settleOther(s, sectionId, variant);
    draftSaved(s.avatar, sectionId, variantId, text);
    if (commit('variant-edit', choiceDetail(s.persona, sectionId, variant.label))) {
        // One not in use changes nothing in the prompt, and the message says which is.
        const on = findVariant(s.persona, sectionId, s.persona.activePicks?.[sectionId]);
        notify('success', STRINGS.manager.bodySaved(findSection(s.persona, sectionId)?.name ?? '', variant.label ?? '', on === variant ? '' : on?.label));
        dropSpentOffers();
    }
    // Now: a save by Ctrl+S leaves the focus in the field, which holds the redraw.
    refreshSizeLines();
}

/* What a save of the text ends is taken off the screen at once: 삭제 취소, the outside edit's banner, the note of
   a restored draft. After Ctrl+S the focus stays in the field, which holds the redraw, and pressed they
   did nothing, or said they had. */
function dropSpentOffers() {
    const s = targetState();
    // A save that changes nothing in the prompt leaves an outside edit waiting.
    const waiting = { outside: !!s?.persona && hasDiverged(freshContext(), s.avatar, s.persona) };
    for (const node of document.querySelectorAll(`#${PANEL_ID} [data-pm-spent]`)) if (!waiting[node.dataset.pmSpent]) node.remove();
}

// Marks what the next save of a text ends.
function spentBySave(node, kind = 'offer') {
    node.dataset.pmSpent = kind;
    return node;
}

/* Writes: versions */

// The quick panel's own (quickbar.js versionActions), on the persona this screen edits.
// Their way back stands over the tab.
const versions = versionActions({
    guard: () => guardWrite(), ask: afterAsking, commit, redraw: scheduleDraw, wayBackSeen: () => bodyScroll()?.scrollTop <= TOP_SLACK_PX,
});

function applyVersion(version) {
    const avatar = targetAvatar;
    if (!versions.apply(version.id)) return;
    notify('success', STRINGS.manager.versionApplied(version.name ?? ''));
    // Not awaited: a version whose picture fails to move is still applied.
    void runBoundImage(avatar, version.id, false);
}

// After a duplicate or move the row under the finger is another version's, so its apply
// button ignores taps this long (TOOL_SETTLE_MS in quickbar.js).
const VERSION_TOOL_SETTLE_MS = 500;
let versionToolAt = 0;

/* Points one slot of a version at another choice, from its row (a dead slot shown as empty too). The
   version on as it stands follows, so it stays on: its change is the persona's look now. */
function setVersionPick(versionId, sectionId, variantId) {
    const s = guardWrite();
    if (!s) return;
    // The same stray-event check pickVariant makes, for the same reason.
    if (!pickApplicable(s.persona, sectionId, variantId)) return;
    const version = findVersion(s.persona, versionId);
    if (!version) { fail(STRINGS.manager.versionGone); return; }
    if (version.picks?.[sectionId] === variantId) return;
    const applied = versionAlreadyApplied(s.persona, versionId);
    version.picks = { ...(version.picks ?? {}), [sectionId]: variantId };
    version.updatedAt = Date.now();
    if (applied) s.persona.activePicks = { ...(s.persona.activePicks ?? {}), [sectionId]: variantId };
    commit('version-repick', version.name ?? '', { write: applied });
}

/* Writes: history */

// The snapshot becomes a choice of its own beside the one it was taken from, whose body stays.
function snapshotToChoice(variantId, entry) {
    const s = guardWrite();
    const found = s?.persona?.history?.[variantId]?.includes(entry) ? locateVariant(s.persona, variantId) : null;
    if (!found) { if (s) fail(STRINGS.manager.snapshotGone); return; }
    const copy = snapshotAsVariant(s.persona, found.section.id, variantId, entry,
        STRINGS.manager.historyChoiceName(found.variant.label ?? ''), makeId(freshContext()?.uuidv4), Date.now());
    if (!copy) { fail(STRINGS.manager.snapshotGone); return; }
    if (commit('variant-add', choiceDetail(s.persona, found.section.id, copy.label))) notify('success', STRINGS.manager.historyAsChoiceDone(copy.label));
}

function restoreSnapshot(variantId, entry) {
    return afterAsking(() => askConfirm(STRINGS.manager.confirmRestore), (persona, _, after) => {
        const now = Date.now();
        // Its place now: an automatic pass can add a snapshot and a cap drop the oldest while the question is up.
        const at = (persona.history?.[variantId] ?? []).indexOf(entry);
        if (at === -1) { fail(STRINGS.manager.snapshotGone); return; }
        const found = locateVariant(persona, variantId);
        // Unsaved typing on this body joins the history beside the text being left, as the
        // question promises, instead of going away with the draft below.
        if (openVariant?.variantId === variantId) stashDraft();
        const draft = found ? pendingDraft(found.section.id, found.variant) : null;
        restore(persona, variantId, at, now, after.settings);
        if (found) settleDraft(persona, found.section.id, variantId, draft, now, after.settings);
        // Restoring snapshots the current text, so the caps apply; the row closes, as its text is now the live one.
        capHistory(after.root, after.settings, now);
        openKept = null;
        if (openVariant?.variantId === variantId) { openVariant = null; editorDirty = false; }
        if (!commit(null, '')) return;
        // Its text closes with it, and the screen would stand in the change log.
        const scroll = bodyScroll();
        if (scroll) scroll.scrollTop = 0;
        notify('success', STRINGS.manager.restoreDone);
    });
}

/* Writes: an outside edit */

/* The banner's [관리자 내용 복원]: the composed text goes back into SillyTavern's box, the
   outside text kept first as a choice (state.js). Forced, as the composition did not change.
   No question about working copies: the kept text is a new, unpicked choice and no body changes. */
function revertOutsideTarget() {
    const s = guardWrite();
    if (!s) return;
    if (commit('diverge-revert', '', { outside: 'keep', force: true })) {
        notify('success', STRINGS.manager.divergeReverted);
    }
}

// The banner's [SillyTavern 수정 가져오기]: the outside text divided over the items' live choices, as in
// the quick panel. It replaces bodies an open editor or full-text copy was drawn from, so those
// are asked about and dropped first.
async function absorbOutsideTarget() {
    // A picked picture stays: taking the text in does not touch it.
    if (!(await confirmDropWorking(null))) return;
    const s = guardWrite();
    if (!s) return;
    // Settled since the draw: nothing to take in.
    if (!hasDiverged(freshContext(), s.avatar, s.persona)) { scheduleDraw(); return; }
    // Planned again at the tap: the text may have changed since the draw.
    const plan = planAbsorb(s.persona, archivedDescription(s.avatar));
    if (!plan.ok) {
        notify(plan.reason === 'noItem' ? 'error' : 'warning', absorbRefusal(plan.reason));
        scheduleDraw();
        return;
    }
    // Typing in the open editor is kept as a draft, which the editor offers again on its body.
    stashDraft();
    const changed = applyAbsorb(s.root, s.persona, plan, Date.now(), true);
    openVariant = null;
    editorDirty = false;
    resetFullText();
    resetRevise();
    if (commit('diverge-absorb', changed.join(', '), { outside: 'discard' })) {
        notify('success', STRINGS.manager.divergeAbsorbed);
    }
}

/* Writes: assets */

// Bumped per listing: only the latest publishes, as two listings of one folder can cross.
let assetLoadSeq = 0;

async function loadAssets(avatar) {
    const root = getRoot();
    if (!root || !avatar) return;
    // Read again, the list is kept until the answer: emptied, it took an open search with it.
    const shown = assetState.avatar === avatar ? assetState.list : [];
    assetState = { avatar, list: shown, error: null, loading: true };
    // resolveFolderKey stores nothing, so listing works for a persona not yet adopted.
    const key = resolveFolderKey(root, avatar);
    const seq = ++assetLoadSeq;
    try {
        const list = await listAssets(needContext(), key);
        // The screen may have moved to another persona, or listed again, meanwhile.
        if (seq !== assetLoadSeq || assetState.avatar !== avatar) return;
        assetState = { avatar, list, error: null, loading: false };
        // Older version selections are pinned to their files while the folder is listed.
        const record = writableRecord(avatar);
        if (record && keepingUndo(avatar, record, () => pinAssetSelections(record, list.map(item => item.label)))) saveSettings();
    } catch (e) {
        if (seq !== assetLoadSeq || assetState.avatar !== avatar) return;
        // Shown, not swallowed, or the tab would merely look empty.
        assetState = { avatar, list: [], error: String(e?.message ?? e), loading: false };
    }
    scheduleDraw();
}

// A file replaced or deleted under a label the avatar was written from: the skip check's key
// names the label, not the content, so it is dropped and the next apply writes the picture
// again. The caller's log line saves.
function forgetWritten(avatar, labels) {
    const record = writableRecord(avatar);
    if (record && writtenNamesAny(record.avatarWritten, labels)) record.avatarWritten = null;
}

// Answers how many files went up. expected, when given, is the persona the files are for: a
// screen that moved to another one refuses them. replacing: that a file goes was asked already.
function uploadAssets(files, expected, replacing = false) {
    return runBusy('upload', null, started => uploadAssetsNow(files, started, expected, replacing));
}

/* The names these files would take over: SillyTavern first removes every file of the name, whatever its
   extension (sprites.js), so a second image.jpg took the first one from the versions showing it. In any case
   of letters, as on Windows walk.png is written over Walk.png. */
async function namesTaken(files, root, avatar) {
    let list = listingReady(avatar) ? assetState.list : [];
    if (!listingReady(avatar)) {
        try { list = await listAssets(needContext(), resolveFolderKey(root, avatar)); } catch { /* unknown: nothing to ask about */ }
    }
    // Asked about by the name in the folder.
    const there = new Map(list.map(item => [item.label.toLowerCase(), item.label]));
    const names = files.map(file => labelOf(file?.name ?? ''));
    const keys = names.map(name => name.toLowerCase());
    return [...new Set(names.flatMap((name, index) => (there.has(keys[index]) || keys.indexOf(keys[index]) !== index ? [there.get(keys[index]) ?? name] : [])))];
}

async function uploadAssetsNow(files, started, expected, replacing) {
    let s = guardTarget(expected);
    if (!s || refusedWrite(s)) return 0;
    const startAvatar = targetAvatar;
    if (!replacing) {
        const taken = await namesTaken(files, s.root, startAvatar);
        if (taken.length && !(await askConfirm(STRINGS.manager.confirmReplaceAssets(taken.join(', '))))) return 0;
        // Read again: the screen may have moved on, or the data been replaced.
        s = guardTarget(startAvatar);
        if (!s || refusedWrite(s)) return 0;
    }
    started();
    // Claimed once for the whole batch; guardTarget proved the entry exists.
    const key = claimFolderKey(s.root, startAvatar, saveSettings);
    let ok = 0;
    const sent = [];
    // Shared by this selection's files (see uploadAsset).
    const batch = {};
    for (const file of files) {
        try {
            await uploadAsset(needContext(), key, file, batch);
            ok++;
            sent.push(labelOf(file?.name ?? ''));
        } catch (e) {
            // No answer from the server at all: each file after it waited its own minute for the same. (Chromium before 124
            // ends a request timed out as an AbortError.)
            if (['TimeoutError', 'AbortError'].includes(e?.name) || e instanceof TypeError) {
                notify('error', STRINGS.manager.assetUploadStopped(file?.name ?? STRINGS.manager.assetFileFallback, files.length - files.indexOf(file) - 1));
                break;
            }
            // One toast per file: each failed for its own reason.
            notify('error', STRINGS.manager.assetUploadFailed(file?.name ?? STRINGS.manager.assetFileFallback, String(e?.message ?? e)));
        }
    }
    if (ok) {
        forgetWritten(startAvatar, sent);
        logFor(startAvatar, 'asset-upload', STRINGS.manager.assetUploadedLog(ok));
        notify('success', STRINGS.manager.assetUploaded(ok));
    }
    await refreshAssetViews(startAvatar);
    return ok;
}

function dropAsset(label) {
    return runBusy('assetDelete', label, started => dropAssetNow(label, started));
}

async function dropAssetNow(label, started) {
    const s = guardTarget();
    if (!s || refusedWrite(s)) return;
    const startAvatar = targetAvatar;
    // The question names the versions showing this file, old lowercased labels included.
    const bound = versionsBindingAsset(s.persona, label, listedLabels(startAvatar));
    const boundIds = new Set(bound.map(version => version.id));
    const asked = bound.length
        ? STRINGS.manager.confirmDropAssetBound(label, bound.length)
        : STRINGS.manager.confirmDropAsset(label);
    // Messages already sent with this picture keep its address, which then shows nothing.
    const candidate = normalizeCycle(s.persona.avatarCycle).files.includes(label);
    const question = candidate ? `${asked}\n${STRINGS.manager.confirmDropAssetCycleNote}` : asked;
    if (!(await askConfirm(question))) return;
    if (startAvatar !== targetAvatar) { notify('error', STRINGS.manager.targetMovedNotDeleted); return; }
    const root = getRoot();
    if (!root) { notify('error', refusalMessage(startAvatar)); return; }
    const key = resolveFolderKey(root, startAvatar);
    started();
    try {
        await deleteAsset(needContext(), key, label);
        // A backup record naming a deleted file would keep every later overwrite from backing up.
        const persona = getPersona(getRoot(), startAvatar);
        if (persona?.avatarBackup?.label === label) persona.avatarBackup = null;
        forgetWritten(startAvatar, [label]);
        // Bound versions keep naming the file, now exactly, or a loose match would move on to
        // another file under the same server label (pose.png to pose-1.png).
        for (const version of persona?.versions ?? []) {
            if (!boundIds.has(version.id)) continue;
            version.avatarAsset = label;
            version.avatarAssetExact = true;
        }
    } catch (e) {
        notify('error', STRINGS.manager.assetDeleteFailed(String(e?.message ?? e)));
        return;
    }
    logFor(startAvatar, 'asset-delete', label);
    // Placing the picture that is gone could only fail.
    if (framing?.mode === 'asset' && framing.avatar === startAvatar && framing.label === label) dropFraming();
    await refreshAssetViews(startAvatar);
}

// The persona whose shared listing failure the assets tab last retried (assetsTab).
let sharedRetry = null;

// Ours draws this tab; state.js's feeds the macros and is refetched only for the active persona.
async function refreshAssetViews(avatar) {
    // The screen may have moved on: its listing is left alone, and a kept listing of this
    // persona is dropped so the folder is listed again the next time it is shown.
    if (avatar === targetAvatar) await loadAssets(avatar);
    else if (assetState.avatar === avatar) assetState = { avatar: null, list: [], error: null, loading: false };
    if (getState()?.avatar === avatar) {
        await refreshAssets();
        scheduleDraw();
    }
    // index.js forgets that the folder was listed empty and re-points chat pictures whose file
    // was just replaced.
    document.dispatchEvent(new CustomEvent('pm:assets-changed', { detail: { avatar } }));
}

// Picks the files the version's prompts name.
function pickVersionAssets(versionId) {
    const pictures = visibleAssets();
    const labels = pictures.map(item => item.label);
    return afterAsking(s => {
        const version = findVersion(s.persona, versionId);
        // The full list decides what every file is: never chosen from a listing in flight.
        if (!version || !listingReady(s.avatar)) { scheduleDraw(); return null; }
        const shown = shownAssets(version, labels);
        return askChoices(STRINGS.manager.assetPick(version.name ?? ''),
            pictures.map(({ label, path }) => ({ label, image: path, picked: shown.has(label) })));
    }, (persona, picked) => {
        const version = findVersion(persona, versionId);
        if (!version) { fail(STRINGS.manager.versionGone); return; }
        const before = JSON.stringify(version.assetSelection ?? null);
        if (JSON.stringify(chooseAssets(version, picked.map(at => labels[at]), labels)) === before) return;
        version.updatedAt = Date.now();
        commit('asset-select', version.name ?? '');
    });
}

/* Writes: message avatars (avatar-cycle.js). The cycle is ours alone, so a change leaves
   SillyTavern's description as it is ('avatar-cycle' is a keep kind). */
function updateCycle(change, detail) {
    const s = guardWrite();
    if (!s) return;
    const next = normalizeCycle(s.persona.avatarCycle);
    change(next);
    s.persona.avatarCycle = next;
    if (!commit('avatar-cycle', detail)) return;
    // The send hook reads state.js's listing, fetched only on a persona switch; this tab lists the
    // folder afresh, so a picture added elsewhere and chosen here is listed there too.
    if (getState()?.avatar === s.avatar) void refreshAssets().then(() => scheduleDraw(), () => {});
}

function setCycleMode(mode) {
    if (!CYCLE_MODES.includes(mode)) return;
    updateCycle(cycle => { cycle.mode = mode; }, STRINGS.manager.cycleModes[mode]);
    // Switched on with nothing to show: what to show is the next question.
    const cycle = normalizeCycle(targetState()?.persona?.avatarCycle);
    if (cycle.mode === mode && mode !== 'off' && !cycle.withAvatar && !cycle.files.length) void pickCycleFiles();
}

// The pictures the messages take: the persona's own first, then the folder's.
function pickCycleFiles() {
    const pictures = visibleAssets();
    return afterAsking(s => {
        const cycle = normalizeCycle(s.persona.avatarCycle);
        return askChoices(STRINGS.manager.cyclePick, [
            { label: STRINGS.manager.cycleOwnPicture, image: thumbnailUrl(freshContext(), s.avatar), picked: cycle.withAvatar },
            ...pictures.map(({ label, path }) => ({ label, image: path, picked: cycle.files.includes(label) })),
        ]);
    }, (persona, picked) => updateCycle(cycle => {
        const chosen = pictures.filter((_, at) => picked.includes(at + 1)).map(item => item.label);
        cycle.withAvatar = picked.includes(0);
        // One whose file is gone is a candidate again once it is uploaded again.
        cycle.files = [...chosen, ...cycle.files.filter(file => !pictures.some(item => item.label === file))];
    }, STRINGS.manager.cyclePicked(picked.length)));
}

// The screen persona's listed pictures by label, as the cycle reads them.
function assetPathMap() {
    return new Map(visibleAssets().map(item => [item.label, item.path]));
}

// Another picture for the chat now open; its later messages show that one.
function repickChatPicture() {
    const s = guardWrite();
    if (!s) return;
    const ctx = freshContext();
    if (!ctx?.chatId) { fail(STRINGS.manager.cycleNoChat); return; }
    const candidates = cycleCandidates(normalizeCycle(s.persona.avatarCycle), assetPathMap(), ctx.getThumbnailUrl?.('persona', s.avatar));
    const { pick } = chatPick(undefined, candidates, Math.random, keptChatKey(ctx.chatMetadata, s.avatar) ?? null);
    if (!pick) { fail(STRINGS.manager.cycleNoCandidates); return; }
    if (!keepChatKey(ctx.chatMetadata, s.avatar, pick.key)) { fail(STRINGS.manager.cycleNoChat); return; }
    saveChatNow(ctx);
    notify('info', STRINGS.manager.cycleChatPicked(pick.key === OWN_PICTURE ? STRINGS.manager.cycleOwnPicture : pick.key));
    scheduleDraw();
}

/* Writes: labels */

// Group writes are not about the target persona, so they check rosterWritable. The tab disables
// its buttons by it, but the state can turn under a handler waiting on a popup.
function rosterRefusal() {
    const s = getState();
    if (!s) return STRINGS.manager.groupRefusalNoState;
    if (s.readOnly) return STRINGS.manager.groupRefusalReadOnly;
    if (s.ambiguous) return STRINGS.manager.groupRefusalAmbiguous;
    return STRINGS.manager.groupRefusalOther;
}

function refuseRoster() {
    notify('error', rosterRefusal());
    scheduleDraw();
    return false;
}

async function editLabel(labelId, current) {
    if (!rosterWritable(getState())) return refuseRoster();
    const name = await askText(STRINGS.manager.groupName, current);
    if (!name || !name.trim()) return;
    const after = getState();
    if (!rosterWritable(after)) return refuseRoster();
    if (!renameLabel(after.root.labels, labelId, name)) { fail(STRINGS.manager.groupGone); return; }
    saveSettings();
    scheduleDraw();
}

async function dropLabel(labelId, name) {
    if (!rosterWritable(getState())) return refuseRoster();
    if (!(await askConfirm(STRINGS.manager.confirmDropGroup(name)))) return;
    const after = getState();
    if (!rosterWritable(after)) return refuseRoster();
    if (!deleteLabel(after.root.labels, labelId)) { fail(STRINGS.manager.groupGone); return; }
    saveSettings();
    scheduleDraw();
}

// Made empty: unlike the quick panel's, there is no row here to attach.
function addLabel(name) {
    const s = getState();
    if (!rosterWritable(s)) return refuseRoster();
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return false;
    s.root.labels.push({ id: makeId(freshContext()?.uuidv4), name: trimmed, members: [] });
    saveSettings();
    // A search that the new name does not match would leave the group out of the list.
    closeSearchHiding('groups', query => rankByQuery([{ name: trimmed }], query, label => [label.name]).length > 0);
    scheduleDraw();
    return true;
}

function toggleLabelMembership(labelId, avatarId) {
    const s = getState();
    if (!rosterWritable(s)) return refuseRoster();
    toggleMember(s.root.labels, labelId, avatarId);
    saveSettings();
    // The group's own row carries its count and the attach/detach button.
    if (!redrawRows([rowKey('group', labelId)])) scheduleDraw();
}

/* Target selection */

// The screen state that belongs to one persona, reset for another and on open and close:
// working copies, folds, search and selections.
function moveTarget(avatar) {
    // The framing editor belongs to the persona it opened on: carried over, it would wait
    // invisibly and come back on the next visit (confirmDropWorking has asked about a picked
    // picture). An upload in flight finishes either way.
    if (avatar !== targetAvatar) dropFraming();
    resetFullText();
    resetItemSelect();
    placementOpen = false;
    toolsOpen = false;
    headingOpen = false;
    tagsOpen = false;
    composeSettingsOpen = false;
    personaOpen = false;
    namesOpen = false;
    resetRevise();
    resetLists();
    targetAvatar = avatar;
    openVariant = null;
    editorDirty = false;
    pickerOpen = false;
    historyVariant = null;
    openKept = null;
    closeRows();
    lastMissing = null;
}

// Every open row drawer, the item menu included.
function closeRows() {
    expandedRow = null;
    menuRow = null;
    compareVersion = null;
    versionParts.clear();
}

// The version whose open row shows its text against another ([비교]), and which: another version's id, or null for
// what is in use.
let compareVersion = null;
let compareWith = null;

function toggleCompare(versionId) {
    compareVersion = compareVersion === versionId ? null : versionId;
    compareWith = null;
    if (!redrawRows([rowKey('version', versionId)])) scheduleDraw();
}

/* What the version has other than the text it is read against, drawn like a history diff (struck through is the other's,
   underlined its own): item by item and only those that differ, which in the whole description lay screens apart. Two
   versions could be read against each other only by putting one of them on. */
function versionCompareBlock(persona, version, writable, reason) {
    const box = el('div', 'pm-manager-compare');
    const others = persona.versions.filter(entry => entry.id !== version.id);
    const other = others.find(entry => entry.id === compareWith) ?? null;
    if (others.length) {
        const line = el('div', 'pm-manager-pick');
        const against = selectOf('pm-manager-select', [['', STRINGS.manager.compareCurrent], ...others.map(entry => [entry.id, entry.name ?? ''])], other?.id ?? '', value => {
            compareWith = value || null;
            if (!redrawRows([rowKey('version', version.id)])) scheduleDraw();
        });
        against.setAttribute('aria-label', STRINGS.manager.compareTarget);
        line.append(el('span', 'pm-manager-pickname', STRINGS.manager.compareTarget), against);
        box.append(line);
    }
    // Applying replaces SillyTavern's text, and an outside edit waiting there belongs to no item: read whole then.
    const ctx = freshContext();
    const waiting = !other && !!ctx && hasDiverged(ctx, targetAvatar, persona);
    const parts = waiting ? [[null, archivedDescription(targetAvatar), composePicked(persona, version.picks).text]]
        : differingItems(persona, other ? other.picks : persona.activePicks, version.picks);
    if (!parts.some(([, before, after]) => before !== after)) {
        box.append(noteOf(STRINGS.manager.compareSame));
        return box;
    }
    box.append(noteOf(STRINGS.manager.compareNote));
    for (const [title, before, after] of parts) {
        if (title) box.append(el('div', 'pm-manager-editorhead', title));
        box.append(diffBlock(before, after));
    }
    // Pinned while the text is on screen, as under the other long texts.
    box.append(editorFoot([
        applyButton(persona, version, writable, reason),
        actionButton(STRINGS.manager.compareClose, () => toggleCompare(version.id), true),
    ]));
    return box;
}

// Straight to one choice's history, its newest snapshot open as a diff.
function openHistoryFor(variantId) {
    if (!variantId) return;
    stashDraft();
    closeRows();
    openVariant = null;
    editorDirty = false;
    pickerOpen = false;
    managerTab = 'history';
    historyVariant = variantId;
    Object.assign(lists.history, listUi());
    openKept = newestKept(targetState()?.persona, variantId);
    historyMode = 'diff';
    // From the top: the place kept is one in the text read here before.
    placeByScreen.delete(screenKey());
    scheduleDraw();
}

// Entering the history tab with no choice picked shows the one changed last. Run on entry only,
// never per draw, so a choice the user picked or cleared on the tab stays.
function enterHistory() {
    if (historyVariant !== null) return;
    const persona = targetState()?.persona;
    const variantId = latestHistoryVariant(persona);
    if (!variantId) return;
    historyVariant = variantId;
    openKept = newestKept(persona, variantId);
    historyMode = 'diff';
}

async function selectTarget(avatar) {
    if (avatar === targetAvatar) { pickerOpen = false; scheduleDraw(); return; }
    // Working copies carried over would be saved onto the new persona.
    if (!(await confirmDropWorking())) return;
    if (avatar === targetAvatar) { pickerOpen = false; scheduleDraw(); return; }
    // Before the target moves, so the draft is stored under the persona being left.
    stashDraft();
    moveTarget(avatar);
    if (managerTab === 'history') enterHistory();
    scheduleDraw();
}

// An entry is created only on request, never by viewing a persona.
async function adoptTarget() {
    const avatar = targetAvatar;
    if (!avatar) return;
    const mode = getRoot()?.settings.adoptSplitMode;
    if (!(await askConfirm(STRINGS.manager.confirmAdopt(STRINGS.common.adoptModeResults[mode])))) return;
    if (avatar !== targetAvatar) { notify('error', STRINGS.manager.targetMovedNotAdopted); return; }
    // An existing record's items are not a split to announce.
    const existed = !!getPersona(getRoot(), avatar);
    const persona = adoptFor(avatar);
    if (!persona) { notify('error', refusalMessage(avatar)); return; }
    if (!existed) {
        const count = itemsWithText(persona);
        notify('success', count > 1 ? STRINGS.common.adoptSplit(count) : STRINGS.common.adoptDone);
    }
    // The persona in use is now managed: the quick panel and the send-row icon read the cache,
    // which adoptFor leaves for the next event.
    if (getState()?.avatar === avatar) {
        refresh();
        document.dispatchEvent(new CustomEvent('pm:changed'));
    }
    scheduleDraw();
}

/* Drafts */

// Read from the document, not a captured node: the redraw a blur releases can detach it.
// The open body's field. One still on screen for a body opened before (a draw waiting) is not it.
function openEditorField(panel = document.getElementById(PANEL_ID)) {
    const area = panel?.querySelector('.pm-manager-editor-text');
    return area && area.dataset.pmBody === openVariant?.variantId ? area : null;
}

function readEditorText() {
    const area = openEditorField();
    return area ? area.value : null;
}

// Every path that takes the editor off screen unsaved stashes the text under its body. Answers
// whether a draft was kept.
function stashDraft() {
    if (!editorDirty || !openVariant || !targetAvatar) return false;
    const text = readEditorText();
    const stored = asField(findVariant(getPersona(getRoot(), targetAvatar), openVariant.sectionId, openVariant.variantId)?.text);
    // Not drawn (another tab is shown): the typing was stashed when the tab changed.
    if (text === null) {
        const draft = peekDraft(targetAvatar, openVariant.sectionId, openVariant.variantId);
        return draft !== null && draft !== stored;
    }
    // Typed and taken back: nothing to keep.
    if (text === stored) { dropDraft(targetAvatar, openVariant.sectionId, openVariant.variantId); return false; }
    putDraft(targetAvatar, openVariant.sectionId, openVariant.variantId, text);
    return true;
}

// The browser's storage, where it may be used.
function browserStorage() {
    try { return globalThis.localStorage ?? null; } catch { return null; }
}

/* Unsaved text outlives the page (manager-pure.js storeDrafts): the drafts, and what is being typed. Run at every
   pause of the typing, after every draw, and as the page is hidden, the last thing a phone tells before it
   drops the page. The revise screen's steps are not kept. */
function keepTyping() {
    const live = [];
    const text = editorDirty && openVariant ? readEditorText() : null;
    if (text !== null) live.push({ key: draftKey(targetAvatar, openVariant.sectionId, openVariant.variantId), text });
    if (fullActive && Array.isArray(fullBlocks)) {
        harvestFullTexts();
        // A joined text that cannot be divided just now is kept whole, with the bodies it was made of.
        const split = splitRaw();
        if (!split.ok) live.push({ key: draftKey(targetAvatar), text: JSON.stringify({ text: fullRaw.text, blocks: fullBlocks, of: fullRaw.of ?? fullTexts }), full: true });
        const texts = split.ok ? split.texts : fullTexts;
        fullBlocks.forEach((block, index) => {
            if (texts[index] !== block.text) live.push({ key: draftKey(targetAvatar, block.sectionId, block.variantId), text: texts[index], full: true });
        });
    }
    storeDrafts(browserStorage(), live);
}

const onPageHidden = () => { if (document.visibilityState === 'hidden') keepTyping(); };

// SillyTavern has the settings on the server (index.js): the copies of texts saved with them go.
export function settingsSent() {
    draftsSent();
    keepTyping();
}

/* Content */

// reason explains a disabled button; actionsRow also draws it, as touch screens show no tooltip.
function actionButton(label, onClick, enabled, title, reason) {
    const btn = button('pm-manager-btn', label, onClick, enabled);
    const tip = (!enabled && reason) ? reason : title;
    if (tip) { btn.title = tip; btn.setAttribute('aria-label', `${label}: ${tip}`); }
    if (!enabled && reason) btn.dataset.pmReason = reason;
    return btn;
}

function actionsRow(buttons) {
    const box = el('div', 'pm-manager-actions');
    const reasons = [];
    for (const btn of buttons) {
        box.append(btn);
        const reason = btn.dataset?.pmReason;
        if (reason && !reasons.includes(reason)) reasons.push(reason);
    }
    if (!reasons.length) return box;
    const wrap = el('div', 'pm-manager-actionswrap');
    wrap.append(box);
    for (const reason of reasons) wrap.append(el('div', 'pm-manager-hint', reason));
    return wrap;
}

// The sticky button row under an editing screen (sticky within .pm-scroll).
function editorFoot(buttons) {
    const foot = el('div', 'pm-manager-editorfoot');
    foot.append(actionsRow(buttons));
    return foot;
}

function noteOf(text) {
    return el('div', 'pm-manager-note', text);
}

// Why writes are blocked, in the write path's own wording; empty when nothing blocks.
function writeReason(s) {
    if (!s) return STRINGS.manager.refusalNoRoot;
    if (s.readOnly) return STRINGS.manager.refusalReadOnly;
    if (s.ambiguous) return STRINGS.manager.refusalAmbiguous;
    if (!s.listed) return STRINGS.manager.refusalUnknownPersona;
    return '';
}

/* Rows redrawn in place */

// A rebuilt text box starts at its top: where each one was scrolled to, by the body it shows
// (data-pm-body: the choice's id, or raw for the joined text).
function boxScrolls(panel) {
    return new Map([...(panel?.querySelectorAll('[data-pm-body]') ?? [])].map(area => [area.dataset.pmBody, area.scrollTop]));
}

function putBoxScrolls(panel, scrolls) {
    for (const area of panel?.querySelectorAll('[data-pm-body]') ?? []) {
        const top = scrolls.get(area.dataset.pmBody);
        if (top) area.scrollTop = top;
    }
}

// Each row registers how to rebuild itself, so a toggle rebuilds only the rows it touches (a choice
// through its item). A queued or held draw, a field being typed in or replaced data takes the full
// draw.
const rowNodes = new Map();

// The picker's thumbnails, reused across redraws, as in the quick panel.
const pickerThumbs = imagePool('img.pm-quickbar-rowimg, img.pm-quickbar-tileimg');

function registerRow(key, node, build, { persona = null, parent = null } = {}) {
    // Read by placeIn.
    node.dataset.pmRow = key;
    rowNodes.set(key, { node, build, persona, parent });
}

function redrawRows(keys) {
    if (drawTask.pending() || drawHold.held || gestureHeld || dragSectionId !== null) return false;
    if (pressedInside(document.getElementById(PANEL_ID))) return false;
    const wanted = new Set();
    for (const key of keys) {
        if (key === null || key === undefined) continue;
        const entry = rowNodes.get(key);
        if (!entry) return false;
        wanted.add(entry.parent ?? key);
    }
    const entries = [];
    const persona = targetState()?.persona ?? null;
    for (const key of wanted) {
        const entry = rowNodes.get(key);
        if (!entry || !entry.node.isConnected) return false;
        if (entry.persona && entry.persona !== persona) return false;
        entries.push(entry);
    }
    const active = document.activeElement;
    if (active && isTextEntry(active) && entries.some(entry => entry.node.contains(active))) return false;
    // Outer rows first: an item holds its choices and rebuilds them with itself.
    entries.sort((a, b) => (a.node.contains(b.node) ? -1 : b.node.contains(a.node) ? 1 : 0));
    // The open editor's row may be among them: its typing is carried over.
    let refocus = null;
    keepingEditorTyping(() => {
        for (const entry of entries) {
            if (!entry.node.isConnected) continue;
            const hadFocus = !!active && entry.node.contains(active);
            const old = entry.node;
            // build() registers the new node (and any rows inside it) under the same keys.
            const fresh = entry.build();
            old.replaceWith(fresh);
            if (hadFocus) refocus = fresh;
        }
    });
    // The tapped button went with its row; the keyboard user lands on the new one.
    refocus?.querySelector('.pm-manager-rowname')?.focus?.({ preventScroll: true });
    // The screen is longer or shorter now (paintTabEnd).
    stickyTask.schedule();
    return true;
}

// parent: the row a closing one hands back to (a choice's item, whose choice list stays shown).
function toggleExpanded(key, parent = null) {
    const before = expandedRow;
    expandedRow = expandedRow === key ? parent : key;
    if (!redrawRows([before, expandedRow])) scheduleDraw();
}

// An item's [⋯]: its move, rename and delete drawer, one item at a time.
function toggleMenu(key) {
    const before = menuRow;
    menuRow = menuRow === key ? null : key;
    if (!redrawRows([before, key])) scheduleDraw();
}

// A row's name, as the button that unfolds it. Not a row-level handler, which would also fire
// for the row's primary action. summary is an optional one-line second line.
function rowNameButton(parts, summary, open, onClick) {
    const btn = el('button', 'pm-manager-rowname');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    const top = el('div', 'pm-manager-rowtop');
    top.append(...parts);
    btn.append(top);
    if (summary) {
        const line = el('div', 'pm-manager-rowsummary');
        line.append(summary);
        btn.append(line);
    }
    btn.addEventListener('click', onClick);
    return btn;
}

function rowName(key, parts, summary, parent = null) {
    return rowNameButton(parts, summary, expandedRow === key, () => toggleExpanded(key, parent));
}

// [⋯], a row's tools: filled while they show.
function toolsButton(open, onToggle, name = '') {
    const btn = actionButton('⋯', onToggle, true, STRINGS.common.more);
    if (name) btn.setAttribute('aria-label', STRINGS.manager.moreOf(name));
    btn.classList.add('pm-manager-more');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    return btn;
}

function moreButton(key, parent = null, name = '') {
    return toolsButton(expandedRow === key, () => toggleExpanded(key, parent), name);
}

// A folding block above a tab's list, shaped like a row, with its own open flag: one control the width of the
// line, with the + and − of the quick panel's folds.
function foldBox(className, title, summary, open, onToggle) {
    const box = el('div', `${className}${open ? ' pm-manager-rowopen' : ''}`);
    const head = rowHead();
    const line = rowNameButton([el('span', 'pm-manager-name', title)], summary, open, onToggle);
    const mark = el('span', 'pm-manager-foldmark', open ? '−' : '+');
    mark.setAttribute('aria-hidden', 'true');
    line.append(mark);
    head.append(line);
    box.append(head);
    return box;
}

// One button per line, the reasons of the disabled ones under them (see actionButton).
function buttonStack(buttons, extraClass) {
    const box = el('div', `pm-manager-stack${extraClass ? ` ${extraClass}` : ''}`);
    box.append(...buttons);
    // Each reason once, under the buttons it holds for: between them it broke their line.
    for (const reason of new Set(buttons.map(btn => btn.dataset?.pmReason).filter(Boolean))) box.append(el('div', 'pm-manager-hint pm-manager-hint-left', reason));
    return box;
}

// The drawer under an open row. Destructive buttons go last in a block of their own, so a
// near miss cannot delete.
function expansionOf(buttons, dangerButtons) {
    const box = el('div', 'pm-manager-expand');
    if (buttons?.length) box.append(buttonStack(buttons));
    if (dangerButtons?.length) box.append(buttonStack(dangerButtons, 'pm-manager-danger'));
    return box;
}

function rowHead() {
    return el('div', 'pm-manager-rowhead');
}

function bannerOf(className, message) { return sharedBanner('pm-manager', className, message); }

function pickSelect(persona, section, writable) {
    const { options, picked } = pickOptions(persona, section.id);
    const select = selectOf('pm-manager-select', options, picked);
    select.disabled = !writable;
    select.setAttribute('aria-label', STRINGS.manager.activeChoiceAria(section.name ?? ''));
    select.addEventListener('change', () => pickVariant(section.id, select.value));
    return select;
}

// The unsaved draft worth a badge, or null; the editor applies the same rule.
function pendingDraft(sectionId, variant) {
    const draft = peekDraft(targetAvatar, sectionId, variant.id);
    return (draft !== null && draft !== asField(variant.text)) ? draft : null;
}

// The body the editor is open on, or null if it was deleted meanwhile.
function openBody(persona) {
    if (!openVariant) return null;
    const section = findSection(persona, openVariant.sectionId);
    if (!section) return null;
    const variant = findVariant(persona, section.id, openVariant.variantId);
    return variant ? { section, variant } : null;
}

// How many snapshots the target keeps of a choice; persona, when the caller holds it, saves a
// fresh read of the whole state per row.
function historyCount(variantId, persona = targetState()?.persona) {
    const list = persona?.history?.[variantId];
    return Array.isArray(list) ? list.length : 0;
}

// The body editor, opened inside its item's row. No keydown handler: Enter is a newline.
function variantEditor(section, variant, writable, reason) {
    const sectionId = section.id;
    const box = el('div', 'pm-manager-editorscreen');
    box.append(el('div', 'pm-manager-editorhead',
        STRINGS.manager.editorHeading(section.name ?? '', variant.label ?? '')));
    const stored = asField(variant.text);
    const draft = peekDraft(targetAvatar, sectionId, variant.id);
    if (draft !== null && draft === stored) dropDraft(targetAvatar, sectionId, variant.id);
    const restored = draft !== null && draft !== stored;
    if (restored) {
        // Unsaved text again, so closing asks.
        editorDirty = true;
        box.append(spentBySave(noteOf(STRINGS.manager.editorRestored)));
    }
    const area = el('textarea', 'pm-manager-editor-text');
    area.dataset.pmBody = variant.id;
    area.value = restored ? draft : stored;
    // For browsers without field-sizing (style.css), which keep this height while typing.
    area.rows = editorRows(area.value, document.getElementById(PANEL_ID)?.clientWidth || window.innerWidth);
    area.disabled = !writable;
    area.setAttribute('aria-label', STRINGS.manager.editorAria(variant.label ?? ''));
    const avatar = targetAvatar;
    area.addEventListener('input', () => {
        /* Another body was opened while this field kept its focus, and the draw that replaces the
           field waits for the focus to leave (a tap on a button does not take it on iOS): what is
           typed meanwhile is this body's draft, not typing in the one opened. */
        if (openVariant?.variantId !== variant.id || targetAvatar !== avatar) {
            if (area.value === stored) dropDraft(avatar, sectionId, variant.id);
            else putDraft(avatar, sectionId, variant.id, area.value);
            return;
        }
        // The first keystroke marks the save button at once; the counts follow the debounce.
        if (!editorDirty) { editorDirty = true; refreshSizeLines(); }
        sizeLines.schedule();
    });
    box.append(area);

    const save = actionButton(STRINGS.common.save, () => {
        const text = readEditorText();
        if (text === null) return;
        saveVariantText(sectionId, variant.id, text);
    }, writable, STRINGS.manager.saveShortcutTitle, reason);
    // Read by refreshSizeLines, which paints the unsaved state on it.
    save.dataset.pmSave = '1';
    save.classList.toggle('pm-manager-primary', editorDirty);
    const buttons = [save, actionButton(STRINGS.manager.saveAsNewChoice, () => saveAsNewChoice(sectionId, variant.id), writable,
        STRINGS.manager.saveAsNewChoiceTitle, reason)];
    // Written and tried is one step; the item's select was two more taps.
    if (getPersona(getRoot(), targetAvatar)?.activePicks?.[sectionId] !== variant.id) {
        buttons.splice(1, 0, actionButton(STRINGS.manager.saveAndUse, () => saveAndUse(sectionId, variant.id), writable, '', reason));
    }
    const snapshots = historyCount(variant.id);
    /* Always there, at (0) too: the history screen also holds the change log. Typing goes into the
       draft store on the way (openHistoryFor). */
    buttons.push(actionButton(STRINGS.manager.historyOpen(snapshots), () => openHistoryFor(variant.id), true));
    if (restored) {
        buttons.push(spentBySave(actionButton(STRINGS.manager.editorDiscard, () => {
            dropDraft(targetAvatar, sectionId, variant.id);
            if (writable) { settleOther(targetState(), sectionId, variant); saveSettings(); }
            editorDirty = false;
            scheduleDraw();
        }, true, STRINGS.manager.editorDiscardTitle)));
    }
    buttons.push(actionButton(STRINGS.manager.editorBackToList, () => {
        stashDraft();
        // Opened from the item's list of choices, the list is there again.
        closeRows();
        if (openVariant?.listed) expandedRow = rowKey('section', openVariant.sectionId);
        foldedSection = openVariant?.sectionId ?? null;
        openVariant = null;
        editorDirty = false;
        scheduleDraw();
    }, true, STRINGS.manager.editorCloseTitle));
    // Its size with the pinned buttons: under a field as tall as its text it lay out of view. Updated by
    // sizeLines, never by a redraw, which would pull the field out mid composition.
    const foot = editorFoot(buttons);
    foot.prepend(el('div', 'pm-manager-size pm-size-editor', editorSizeText(area.value)));
    box.append(foot);
    return box;
}

// The open body saved and its choice put on. On first, so what the save says is so.
function saveAndUse(sectionId, variantId) {
    const text = readEditorText();
    const variant = findVariant(targetState()?.persona, sectionId, variantId);
    if (text === null || !variant) return;
    pickVariant(sectionId, variantId);
    if (asField(variant.text) !== text) saveVariantText(sectionId, variantId, text);
    else notify('success', STRINGS.manager.choiceUsed(findSection(targetState()?.persona, sectionId)?.name ?? '', variant.label ?? ''));
}

// Whether the item's choices stand under it: it or one of them is open, or a body opened from there is.
const choicesShown = sectionId => (openVariant?.sectionId === sectionId && openVariant.listed)
    || JSON.parse(expandedRow ?? '[]')[1] === sectionId;

// Opens the body editor on a choice, from its row or from its item's pick line. typing: on one just made, whose
// text comes next.
function openEditor(sectionId, variantId, typing = false) {
    if (!sectionId || !variantId) return;
    // Already open: a redraw would turn the typing into a restored draft and lose the caret.
    if (openVariant?.sectionId === sectionId && openVariant.variantId === variantId && openEditorField()) {
        openEditorField().focus?.({ preventScroll: true });
        return;
    }
    // The editor about to be replaced keeps its typing. Opened from another tab, it ends the picking of items.
    stashDraft();
    resetItemSelect();
    openVariant = { sectionId, variantId, listed: choicesShown(sectionId) };
    editorDirty = false;
    closeRows();
    focusEditor = typing ? 'type' : 'show';
    scheduleDraw();
}

// Set when an editor opens: the draw that shows it brings its item to the top of the list's view.
let focusEditor = null;

function takeEditorFocus(panel) {
    const typing = focusEditor === 'type';
    focusEditor = null;
    try { panel.querySelector('[data-pm-editing]')?.scrollIntoView({ block: 'start' }); } catch { /* best effort */ }
    // On an old text no focus: that would raise the keyboard before the user asked for it.
    if (typing) openEditorField(panel)?.focus?.({ preventScroll: true });
}

// The item whose body was just folded: read to its end, a long one left its row above the view.
let foldedSection = null;

function showFoldedSection(panel) {
    const id = foldedSection;
    foldedSection = null;
    [...panel.querySelectorAll('[data-pm-section]')].find(node => node.dataset.pmSection === id)?.scrollIntoView?.({ block: 'nearest' });
}

/* A rebuild of part of the tab (a row, the searched list) makes the open editor's field anew from
   the stored body; what was typed in it is carried over, as a full draw does. */
function keepingEditorTyping(rebuild) {
    const panel = document.getElementById(PANEL_ID);
    const typed = editorDirty ? fieldSnapshot(openEditorField(panel)) : null;
    const scrolls = boxScrolls(panel);
    const scroll = typed ? bodyScroll() : null;
    const top = scroll?.scrollTop;
    rebuild();
    if (typed) {
        restoreField(panel?.querySelector('.pm-manager-editor-text'), typed);
        refreshSizeLines();
        if (scroll && scroll.scrollTop !== top) scroll.scrollTop = top;
    }
    putBoxScrolls(panel, scrolls);
}

// One choice: its name and the open-body action; the rest waits behind the row tap.
function variantRow(persona, section, variant, writable, reason) {
    const key = rowKey('choice', section.id, variant.id);
    const open = expandedRow === key;
    const row = el('div', `pm-manager-variantrow${open ? ' pm-manager-rowopen' : ''}`);
    const registered = node => {
        registerRow(key, node, () => variantRow(persona, section, variant, writable, reason),
            { persona, parent: rowKey('section', section.id) });
        return node;
    };
    const parts = [
        checkMark(persona.activePicks?.[section.id] === variant.id),
        markedText('pm-manager-name', variant.label ?? '', listQuery('compose')),
    ];
    if (pendingDraft(section.id, variant) !== null) {
        parts.push(el('span', 'pm-manager-count', STRINGS.manager.pendingDraft));
    }
    const head = rowHead();
    const itemKey = rowKey('section', section.id);
    const query = listQuery('compose').trim();
    head.append(rowName(key, parts, query && textContains(variant.text ?? '', query) ? foundLine(variant.text, query) : undefined, itemKey));
    head.append(actionButton(STRINGS.manager.editorOpen, () => openEditor(section.id, variant.id), true));
    head.append(moreButton(key, itemKey, variant.label));
    row.append(head);
    if (!open) return registered(row);

    const siblings = persona.variants?.[section.id] ?? [];
    const last = siblings.length <= 1;
    const place = siblings.indexOf(variant);
    const snapshots = historyCount(variant.id, persona);
    row.append(expansionOf([
        actionButton(STRINGS.manager.historyOpen(snapshots), () => openHistoryFor(variant.id), snapshots > 0,
            '', STRINGS.manager.historyEmpty),
        actionButton(STRINGS.common.rename, () => renameVariant(section.id, variant.id, variant.label ?? ''), writable, '', reason),
        actionButton(STRINGS.common.duplicate, () => duplicateVariant(section.id, variant.id), writable, '', reason),
        actionButton(STRINGS.manager.moveUp, () => shiftVariant(section.id, variant.id, -1), writable && place > 0,
            '', writable ? '' : reason),
        actionButton(STRINGS.manager.moveDown, () => shiftVariant(section.id, variant.id, 1), writable && place < siblings.length - 1,
            '', writable ? '' : reason),
    ], [
        // A section keeps at least one variant: disabled rather than failing after the tap.
        actionButton(STRINGS.common.remove, () => dropVariant(section.id, variant.id, variant.label ?? ''), writable && !last,
            '', last ? STRINGS.manager.lastChoiceKept : reason),
    ]));
    return registered(row);
}

// How many choices of one item a search lists; the item's name unfolds them all.
const FOUND_CHOICES = 5;

// An item in select mode: its name whole, where its other controls left it two letters beside a checkbox.
function selectRow(persona, section, variants) {
    const picked = selectedItems.has(section.id);
    const row = el('div', `pm-manager-section pm-row pm-manager-selectrow${picked ? ' pm-picked' : ''}`);
    row.dataset.pmSection = section.id;
    row.setAttribute('role', 'checkbox');
    row.setAttribute('aria-checked', picked ? 'true' : 'false');
    row.setAttribute('aria-label', section.name ?? '');
    const live = variants.find(variant => variant.id === persona.activePicks?.[section.id]);
    const text = el('div', 'pm-quickbar-rowtext');
    text.append(markedText('pm-manager-name', section.name ?? '', listQuery('compose')),
        el('div', 'pm-quickbar-versionline', live ? previewText(live.text, 60) : STRINGS.manager.editNeedsPick));
    row.append(text, checkMark(picked));
    return makeRowActivatable(row, () => {
        if (!selectedItems.delete(section.id)) selectedItems.add(section.id);
        scheduleDraw();
    });
}

function sectionBlock(persona, section, index, writable, reason) {
    const key = rowKey('section', section.id);
    const open = expandedRow === key;
    const menu = menuRow === key;
    const box = el('div', `pm-manager-section${open || menu ? ' pm-manager-rowopen' : ''}`);
    const variants = persona.variants?.[section.id] ?? [];
    // A closed item shows only its name and live pick; its choices appear when it or one of
    // them is open.
    const choiceOpen = variants.some(variant => expandedRow === rowKey('choice', section.id, variant.id));
    const showChoices = open || choiceOpen;

    if (itemSelecting) return selectRow(persona, section, variants);

    const head = rowHead();
    const headParts = [markedText('pm-manager-name', section.name ?? '', listQuery('compose'))];
    // A closed item hides its choices, so their unsaved-typing mark moves up to it.
    if (!showChoices && variants.some(variant => pendingDraft(section.id, variant) !== null)) {
        headParts.push(el('span', 'pm-manager-count', STRINGS.manager.pendingDraft));
    }
    head.append(rowName(key, headParts));
    /* The live choice on the item's own line: its select only when there is something to pick
       (a second choice, or a pick naming a deleted one), then [편집]. The caption, the choice
       count and a line of their own took a second row per item. */
    const active = variants.find(variant => variant.id === persona.activePicks?.[section.id]) ?? null;
    const edit = () => openEditor(section.id, active?.id);
    const query = listQuery('compose').trim();
    const pick = el('span', 'pm-manager-itempick');
    if (variants.length > 1 || !active) pick.append(pickSelect(persona, section, writable));
    const editBtn = actionButton(STRINGS.manager.editorOpen, edit, !!active, '', STRINGS.manager.editNeedsPick);
    if (active) editBtn.setAttribute('aria-label', STRINGS.manager.editorOpenAria(section.name ?? '', active.label ?? ''));
    pick.append(editBtn);
    head.append(pick);
    head.append(dragHandle(section.id, writable));
    // The name unfolds the choices; move, rename and delete wait behind [⋯] alone.
    head.append(toolsButton(menu, () => toggleMenu(key), section.name));
    box.append(head);
    // Read by dropTargetAt; an id, since a search filters the rendered rows.
    box.dataset.pmSection = section.id;

    const drawer = () => {
        const canDelete = canDeleteSection(persona, section.id);
        const leftOut = isLeftOut(persona, section.id);
        const atTop = index <= 0;
        const atEnd = index >= (persona.sections?.length ?? 0) - 1;
        return expansionOf([
            actionButton(STRINGS.manager.moveUp, () => shiftSection(section.id, -1), writable && !atTop, '', atTop ? '' : reason),
            actionButton(STRINGS.manager.moveDown, () => shiftSection(section.id, 1), writable && !atEnd, '', atEnd ? '' : reason),
            actionButton(STRINGS.common.rename, () => renameSection(section.id, section.name ?? ''), writable, '', reason),
            actionButton(STRINGS.manager.leaveOut, () => leaveOutSection(section.id), writable && !leftOut,
                STRINGS.manager.leaveOutTitle, leftOut ? STRINGS.manager.leftOutAlready : reason),
        ], [
            actionButton(STRINGS.common.remove, () => dropSection(section.id, section.name ?? ''), writable && canDelete,
                '', canDelete ? reason : STRINGS.manager.lastItemKept),
        ]);
    };

    /* The body being edited opens here, under its item's own line, with the list around it: it
       used to replace the whole tab, and the way back was a button of its own. */
    const editing = openVariant?.sectionId === section.id ? findVariant(persona, section.id, openVariant.variantId) : null;
    if (editing) {
        box.dataset.pmEditing = '1';
        box.append(variantEditor(section, editing, writable, reason));
    } else if (getState()?.settings.showItemPreview) {
        // The setting 본문 미리보기 줄 표시. While searching, the place found in it.
        const preview = el('div', `pm-manager-preview${active ? '' : ' pm-disabled'}`);
        preview.append(!active ? STRINGS.manager.editNeedsPick
            : query && textContains(active.text ?? '', query) ? foundLine(active.text, query) : previewText(active.text, 60));
        if (active) {
            makeRowActivatable(preview, edit);
            // [편집] beside the name is the keyboard's.
            preview.tabIndex = -1;
            preview.setAttribute('aria-label', STRINGS.manager.editorOpenAria(section.name ?? '', active.label ?? ''));
        }
        box.append(preview);
    }

    if (menu) box.append(drawer());
    if (showChoices) {
        for (const variant of variants) box.append(variantRow(persona, section, variant, writable, reason));
        box.append(actionsRow([actionButton(STRINGS.manager.addChoice, () => addVariant(section.id), writable, '', reason)]));
    } else if (query) {
        // The choices the search found, but for the one the preview shows. All of an item's stood here, which told
        // nobody where the match was, and with many choices held up every letter typed.
        const previewed = box.querySelector('.pm-manager-preview') && textContains(active?.text ?? '', query) ? active : null;
        const found = variants.filter(variant => variant !== previewed && choiceMatchesQuery(variant, query));
        for (const variant of found.slice(0, FOUND_CHOICES)) box.append(variantRow(persona, section, variant, writable, reason));
        if (found.length > FOUND_CHOICES) box.append(noteOf(STRINGS.common.nameListMore(found.length - FOUND_CHOICES)));
    }
    registerRow(key, box, () => sectionBlock(persona, section, index, writable, reason), { persona });
    return box;
}

/* List search, filters and paging */

// The list whose search field the next draw focuses; consumed once.
let focusSearch = null;

function listSearchButton(key) {
    const ui = lists[key];
    const btn = button('pm-manager-btn', ui.open ? STRINGS.common.searchClose : STRINGS.common.search, () => {
        if (ui.open) Object.assign(ui, listUi());
        else { ui.open = true; focusSearch = key; }
        scheduleDraw();
    });
    btn.setAttribute('aria-pressed', ui.open ? 'true' : 'false');
    return btn;
}

function listSearchRow(key) {
    const { row, input } = searchRow(lists[key], () => redrawManagerList(key), key === 'picker' ? STRINGS.quick.searchPersonas : undefined);
    // Marked, not focused: the node is not in the document yet (see takeSearchFocus).
    if (focusSearch === key) input.dataset.pmFocus = '1';
    return row;
}

// At the end of a draw, once the field has a size.
function takeSearchFocus() {
    focusSearch = null;
    focusMarked(document.getElementById(PANEL_ID));
}

// One rebuild per frame per list, since keystrokes outpace frames.
const listTasks = new Map();

function redrawManagerList(key) {
    if (!listTasks.has(key)) listTasks.set(key, frameTask(() => keepingFocus(document.getElementById(PANEL_ID), () => redrawManagerListNow(key))));
    listTasks.get(key).schedule();
}

// A stale frame would make redrawManagerList skip that list on the next open.
function clearListFrames() {
    for (const task of listTasks.values()) task.cancel();
}

// Repaints one list container in place; a no-op when it is not on screen.
function redrawManagerListNow(key) {
    const panel = document.getElementById(PANEL_ID);
    const container = panel?.querySelector(`[data-pm-list="${key}"]`);
    if (!container) return;
    // As in the quick panel (fillRosterListNow): the row under a press waits for its click.
    if (pressedInside(container)) { afterGesture(() => redrawManagerList(key)); return; }
    const ctx = freshContext();
    if (key === 'picker') {
        fillPickerList(container, ctx);
        // A page or search changes what select-all covers.
        panel.querySelector('[data-pm-picker-select]')?.replaceWith(pickerSelectBox());
        showPageTop(container, lists.picker);
        return;
    }
    const s = targetState();
    if (!s) return;
    const writable = targetWritable(s);
    const reason = writeReason(s);
    if (key === 'versions') fillVersionList(container, s, writable, reason);
    else if (key === 'assets') fillAssetList(container, s, writable, reason);
    else if (key === 'compose') {
        keepingEditorTyping(() => fillComposeList(container, s, writable, reason));
        // The select row above the list counts what the search shows.
        const row = panel.querySelector('[data-pm-item-select]');
        if (row && s.persona) row.replaceWith(itemSelectActions(s.persona, writable, reason));
    } else if (key === 'groups') fillGroupList(container, s);
    else if (key === 'history') fillHistoryList(container, s);
    else if (key === 'log') fillLog(container, s.persona);
    showPageTop(container, lists[key]);
    stickyTask.schedule();
}

// A version's language, from the text its own picks compose. Memoised per version, picks
// (updatedAt) and bodies (stamp: modifiedAt), since search asks on every keystroke.
const languageMemo = new Map();

function versionLanguage(persona, version, stamp) {
    const key = `${version?.id}|${version?.updatedAt}|${stamp}`;
    if (languageMemo.has(key)) return languageMemo.get(key);
    if (languageMemo.size > 500) languageMemo.clear();
    const answer = detectLanguage(composePicked(persona, version?.picks).text);
    languageMemo.set(key, answer);
    return answer;
}

/* Tags */

function addTagTo(kindLabel, getOwner) {
    return afterAsking(() => askName(STRINGS.manager.tagAddPrompt, ''), (persona, tag) => {
        const owner = getOwner(persona);
        if (!owner) { fail(STRINGS.manager.versionGone); return; }
        const stored = addTag(owner, tag);
        if (!stored) { notify('info', STRINGS.manager.tagDuplicate); return; }
        commit('tag-add', kindLabel ? `${kindLabel}: ${stored}` : stored);
    });
}

function removeTagFrom(kindLabel, tag, getOwner) {
    return afterAsking(() => askConfirm(STRINGS.manager.confirmDropTag(tag)), persona => {
        const owner = getOwner(persona);
        if (!owner) { fail(STRINGS.manager.versionGone); return; }
        if (!removeTag(owner, tag)) { notify('info', STRINGS.manager.tagGone); scheduleDraw(); return; }
        commit('tag-remove', kindLabel ? `${kindLabel}: ${tag}` : tag);
    });
}

// getOwner resolves the tag owner from a fresh persona at tap time.
function tagChipsRow(tags, writable, reason, kindLabel, getOwner) {
    const row = el('div', 'pm-quickbar-chips pm-tag-chips');
    for (const tag of tags) {
        // Unlike the chips of a filter, which look the same.
        const chip = button('pm-quickbar-chip', `${tag} ×`, () => removeTagFrom(kindLabel, tag, getOwner), writable);
        chip.setAttribute('aria-label', STRINGS.manager.confirmDropTag(tag));
        row.append(chip);
    }
    row.append(actionButton(STRINGS.manager.tagAdd, () => addTagTo(kindLabel, getOwner), writable, '', reason));
    return row;
}

// Names match through rankOf's full ladder; bodies only by textContains, since the sparse and
// typo tiers match almost any long prose.
const choiceMatchesQuery = (variant, query) => rankOf(variant.label ?? '', query) > 0 || textContains(variant.text ?? '', query);

function sectionMatchesQuery(persona, section, query) {
    return rankOf(section.name ?? '', query) > 0
        || (persona.variants?.[section.id] ?? []).some(variant => choiceMatchesQuery(variant, query));
}

// The part of a body a search found, the match marked.
function foundLine(text, query) {
    return markedText(null, excerptOf(text, query), query);
}

function fillComposeList(container, s, writable, reason) {
    container.replaceChildren();
    const persona = s.persona;
    if (!persona) return;

    const live = new Set();
    for (const section of persona.sections ?? []) {
        live.add(rowKey('section', section.id));
        for (const variant of persona.variants?.[section.id] ?? []) {
            live.add(rowKey('choice', section.id, variant.id));
        }
    }
    if (expandedRow !== null && !live.has(expandedRow)) expandedRow = null;
    if (menuRow !== null && !live.has(menuRow)) menuRow = null;

    if (!(persona.sections ?? []).length) { container.append(emptyBlock(STRINGS.manager.noItems)); return; }

    const sections = visibleSections(persona);
    if (!sections.length) { container.append(emptyBlock(STRINGS.common.searchNoHits)); return; }
    for (const section of sections) {
        // Index in the full list, which [위로 이동] and [아래로 이동] reorder.
        container.append(sectionBlock(persona, section, persona.sections.indexOf(section), writable, reason));
    }
}

function doFillDefaults() {
    return afterAsking(s => {
        const missing = missingDefaultSections(s.persona);
        if (!missing.length) { notify('info', STRINGS.manager.fillDefaultsNothing); return false; }
        return askConfirm(STRINGS.manager.confirmFillDefaults(missing.length));
    }, persona => {
        const added = fillDefaultSections(persona, freshContext()?.uuidv4, Date.now());
        // Filled while the question was up: nothing to save.
        if (!added.length) { notify('info', STRINGS.manager.fillDefaultsNothing); scheduleDraw(); return; }
        if (commit(null, '')) notify('info', STRINGS.manager.fillDefaultsDone(added.length));
    });
}

// Splits are refused over unsaved typing (editor, drafts, revise or full-text copies), which
// would put the old whole text back on top of the split.
function hasUnsavedBody(persona) {
    if (editorDirty) return true;
    if (reviseDirtyCount() > 0 || fullDirtyCount() > 0) return true;
    return persona.sections.some(section =>
        (persona.variants[section.id] ?? []).some(variant => pendingDraft(section.id, variant) !== null));
}

function doResplit() {
    return afterAsking(s => {
        if (hasUnsavedBody(s.persona)) { notify('warning', STRINGS.manager.resplitDraft); return false; }
        const plan = planResplit(s.persona);
        if (!plan) { notify('info', STRINGS.manager.resplitNothing); return false; }
        return askConfirm(STRINGS.manager.confirmResplit(plan.targets, plan.created));
    }, (persona, _, after) => {
        if (hasUnsavedBody(persona)) { notify('warning', STRINGS.manager.resplitDraft); return; }
        // Planned again on the persona as it stands now.
        const fresh = planResplit(persona);
        if (!fresh) { notify('info', STRINGS.manager.resplitNothing); scheduleDraw(); return; }
        const now = Date.now();
        const mark = undoMark(after);
        let kept = false;
        const changed = applyResplit(persona, fresh, freshContext()?.uuidv4, now, after.settings.defaultHeadingFormat,
            (variantId, text) => {
                // Not kept anew when the history ends with that very text.
                kept = snapshot(persona, variantId, text, now, after.settings, { force: true })
                    || persona.history?.[variantId]?.at(-1)?.text === text || kept;
            });
        capHistory(after.root, after.settings, now);
        if (commit('split-headings', STRINGS.manager.logDetails.resplit(changed.length))) {
            armSplitUndo(mark, STRINGS.manager.resplit);
            // History is mentioned only if a snapshot was kept.
            notify('success', kept ? STRINGS.manager.resplitDone(changed.length) : STRINGS.manager.resplitDoneNoHistory(changed.length));
        }
    });
}

// Split by its own titles, for a managed persona whose whole text sits in one item's live
// choice; only when composing the result gives the same text back.
function ownSplitSource(persona) {
    const holders = (persona.sections ?? []).filter(section =>
        (persona.variants?.[section.id] ?? []).some(variant => String(variant?.text ?? '').trim()));
    if (holders.length !== 1) return null;
    const section = holders[0];
    const live = liveVariant(persona, section);
    const others = (persona.variants?.[section.id] ?? []).filter(v => v !== live && String(v?.text ?? '').trim());
    if (!live || others.length) return null;
    return { section, variant: live };
}

function doOwnSplit() {
    let body = '';
    let own = null;
    let names = '';
    return afterAsking(s => {
        if (hasUnsavedBody(s.persona)) { notify('warning', STRINGS.manager.ownSplitDraft); return false; }
        const source = ownSplitSource(s.persona);
        if (!source) { notify('warning', STRINGS.manager.ownSplitNotOnly); return false; }
        body = source.variant.text;
        own = splitOwnSections(body);
        if (!own) { notify('info', STRINGS.manager.ownSplitNothing); return false; }
        const trial = structuredClone(s.persona);
        seedOwnSections(trial, own, freshContext()?.uuidv4);
        if (!sameText(compose(trial).text, body)) { notify('warning', STRINGS.manager.ownSplitNotExact); return false; }
        names = trial.sections.map(section => section.name).join(', ');
        return askConfirm(STRINGS.manager.confirmOwnSplit(trial.sections.length, names));
    }, (persona, _, after) => {
        if (hasUnsavedBody(persona)) { notify('warning', STRINGS.manager.ownSplitDraft); return; }
        const again = ownSplitSource(persona);
        if (!again || again.variant.text !== body) { fail(STRINGS.manager.ownSplitNotOnly); return; }
        const now = Date.now();
        const mark = undoMark(after);
        // A version that printed nothing (a blank choice, or none) goes on printing nothing.
        const blank = new Set(persona.versions.filter(version => !composePicked(persona, version.picks).text));
        const oldVariantId = again.variant.id;
        // Their history would linger under ids nothing can open, still counted against the cap.
        const replaced = Object.values(persona.variants).flat().map(variant => variant?.id);
        seedOwnSections(persona, own, freshContext()?.uuidv4, now);
        // The old body's history moves to the first new item, the whole old body on top.
        const firstId = persona.activePicks[persona.sections[0].id];
        const kept = Array.isArray(persona.history[oldVariantId]) ? persona.history[oldVariantId] : [];
        for (const id of replaced) if (id && id !== firstId) delete persona.history[id];
        if (kept.length) persona.history[firstId] = kept;
        const snapped = snapshot(persona, firstId, body, now, after.settings, { force: true });
        historyVariant = null;
        // Every saved version points at the new items; the old ones are gone.
        const none = {};
        if (blank.size) {
            for (const section of persona.sections) {
                none[section.id] = makeId(freshContext()?.uuidv4);
                persona.variants[section.id].push({ id: none[section.id], label: STRINGS.manager.emptyChoiceLabel, text: '', updatedAt: now });
            }
        }
        for (const version of persona.versions) version.picks = { ...(blank.has(version) ? none : persona.activePicks) };
        capHistory(after.root, after.settings, now);
        openVariant = null;
        closeRows();
        if (commit('split-own', names)) {
            armSplitUndo(mark, STRINGS.manager.ownSplit);
            notify('success', snapped || kept.length
                ? STRINGS.manager.ownSplitDone(persona.sections.length)
                : STRINGS.manager.ownSplitDoneNoHistory(persona.sections.length));
        }
    });
}

/* Size. Tokens come from tokens.js (SillyTavern's getTokenCountAsync, never the blocking
   counter): a count arrives later and is shown only while the line still measures that text. */
function sizeTextOf(text) {
    // Asks only for a text typed meanwhile, never one already counted or failed.
    const tokens = tokensOf(text, refreshSizeLines);
    const { chars, bytes } = countSize(text);
    return tokens === null
        ? STRINGS.manager.sizeLine(chars, bytes)
        : STRINGS.manager.sizeLineTokens(chars, bytes, tokens);
}

// Trailing, so a sentence typed at speed costs one count of the whole body.
// The save button takes on a count with it, and in large type a second line: stickyTask gives the pinned row its room.
const sizeLines = debounced(() => { noteEditorTyping(); refreshSizeLines(); stickyTask.schedule(); keepTyping(); }, 500);

function refreshSizeLines() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const editorLine = panel.querySelector('.pm-size-editor');
    const editorField = panel.querySelector('.pm-manager-editor-text');
    // Only these sibling nodes change: touching the field would break a Hangul composition.
    if (editorLine && editorField) editorLine.textContent = editorSizeText(editorField.value);
    panel.querySelector('[data-pm-save]')?.classList.toggle('pm-manager-primary', editorDirty);
    const fullLine = panel.querySelector('.pm-size-full');
    if (!fullLine || !fullActive) return;
    harvestFullTexts();
    const s = targetState();
    if (s?.persona) fullLine.textContent = fullSizeText(s.persona);
    paintFullSave(panel.querySelector('[data-pm-full-save]'));
}

/* The full text's save, pinned at the bottom, filled and counting while there is something to save, as the
   body editor's is: the line saying so is at the top, out of view from the second box on. */
function paintFullSave(btn) {
    if (!btn) return;
    const count = fullDirtyCount();
    const label = count ? STRINGS.manager.fullTextSaveCount(count) : STRINGS.manager.fullTextSave;
    btn.classList.toggle('pm-manager-primary', count > 0);
    if (btn.textContent === label) return;
    btn.textContent = label;
    if (btn.title) btn.setAttribute('aria-label', `${label}: ${btn.title}`);
}

function fullSaveButton(enabled, title, reason) {
    const btn = actionButton(STRINGS.manager.fullTextSave, () => saveFullText(), enabled, title, reason);
    btn.dataset.pmFullSave = '1';
    paintFullSave(btn);
    return btn;
}

/* Typed and taken back is no edit: the mark goes, and a draft kept earlier with it. Only after typing
   (sizeLines), and only ever takes the mark off: a body replaced from elsewhere under the field is no
   typing. Until the next draw the field can still be the body's that was open before. */
function noteEditorTyping() {
    const field = document.getElementById(PANEL_ID)?.querySelector('.pm-manager-editor-text');
    const { sectionId, variantId } = openVariant ?? {};
    if (!field || field.dataset.pmBody !== variantId) return;
    const variant = findVariant(getPersona(getRoot(), targetAvatar), sectionId, variantId);
    if (!variant || field.value !== asField(variant.text)) return;
    editorDirty = false;
    dropDraft(targetAvatar, sectionId, variantId);
}

// The editor's size line, with the unsaved mark while the text differs from the stored body.
function editorSizeText(text) {
    return sizeTextOf(text) + (editorDirty ? STRINGS.manager.dirtyMark : '');
}

// The full text's size line. The joined view holds its typing in fullRaw.
function fullSizeText(persona) {
    const dirty = fullDirtyCount();
    return sizeTextOf(fullRaw ? fullRaw.text : composeFrom(persona, fullBlocks ?? [], fullTexts))
        + (dirty > 0 ? STRINGS.manager.fullDirtyMark(dirty) : '');
}

/* Full text: the whole description in prompt order, each body editable in place. Unlike the
   revise screen it overwrites bodies, so each is snapshotted into history first. */

function resetFullText() {
    fullActive = false;
    fullView = 'items';
    fullRaw = null;
    fullUndo = [];
    fullBlocks = null;
    fullTexts = null;
    jumped = null;
    sizeLines.cancel();
}

// Live fields into the working copies, before every draw and every read.
function harvestFullTexts() {
    if (!fullActive || !Array.isArray(fullTexts)) return;
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const raw = panel.querySelector('.pm-full-raw-text');
    if (raw && fullRaw) fullRaw.text = typedInto(raw, fullRaw.text);
    for (const area of panel.querySelectorAll('.pm-full-text')) {
        const index = Number(area.dataset.pmBlock);
        if (Number.isInteger(index) && index >= 0 && index < fullTexts.length) fullTexts[index] = typedInto(area, fullTexts[index]);
    }
}

// A text as a field gives it back: CRLF line ends (an imported description's) come out as LF, which is
// no edit.
const asField = text => linesOf(text).join('\n');

// What a field holds now, or the text it was given while nothing was typed.
const typedInto = (field, given) => (asField(given) === field.value ? given : field.value);

// Bodies that leaving would discard, measured against what the screen opened with.
function fullDirtyCount() {
    if (!fullActive || !Array.isArray(fullBlocks)) return 0;
    harvestFullTexts();
    const split = splitRaw();
    // An undividable joined text still holds typing that leaving would lose.
    if (!split.ok) return Math.max(1, countChanged(fullTexts));
    return countChanged(split.texts);
}

function countChanged(texts) {
    let count = 0;
    fullBlocks.forEach((block, index) => {
        if ((texts?.[index] ?? block.text) !== block.text) count++;
    });
    return count;
}

// The joined view's text divided back into the working copies, or why it cannot be.
function splitRaw() {
    if (!fullRaw || fullRaw.text === fullRaw.start) return { ok: true, texts: fullTexts };
    const s = targetState();
    if (!s?.persona) return { ok: false, reason: 'stray', name: '' };
    // Taken up again after a page load: a body it has as it was then is the body as it is now.
    const { of } = fullRaw;
    const split = splitFullText(s.persona, fullBlocks, fullRaw.text, of ?? fullTexts);
    return split.ok && of ? { ok: true, texts: split.texts.map((text, index) => (text === of[index] ? fullTexts[index] : text)) } : split;
}

function rawRefusal(split) {
    if (split.reason === 'missing') return STRINGS.manager.fullRawMissing(split.name);
    if (split.reason === 'stray') return STRINGS.manager.fullRawStray;
    return STRINGS.manager.fullRawOrder(split.name);
}

// Leaves the joined view only when its text divides; otherwise the typing stays on screen.
function takeRaw() {
    harvestFullTexts();
    const split = splitRaw();
    if (!split.ok) { notify('warning', rawRefusal(split)); return false; }
    fullTexts = split.texts;
    fullRaw = null;
    return true;
}

// The joined text kept whole (keepTyping), with the choices it was made of and what they held then; null without one.
function keptJoined(avatar) {
    try {
        const kept = JSON.parse(peekDraft(avatar) ?? 'null');
        return Array.isArray(kept?.blocks) && Array.isArray(kept.of) ? kept : null;
    } catch { return null; }
}

function openFullText() {
    const s = guardTarget();
    if (!s) return;
    // Empty items too: this is where they get written.
    const blocks = buildReplaceBlocks(s.persona);
    // Only when the persona has no items at all.
    if (!blocks.length) { notify('info', STRINGS.manager.fullTextNoSections); return; }
    // The top row stays in reach while a body is open in the list: its typing is kept as a draft.
    stashDraft();
    openVariant = null;
    editorDirty = false;
    // Typed here and not saved when the page went away: on the screen again, a joined text over the choices it was made of,
    // which are not those of a version put on since.
    const kept = keptJoined(s.avatar);
    const joined = kept && fullTextSplittable(s.persona, kept.blocks, kept.of) ? kept : null;
    showBlocks(joined?.blocks.map(block => ({ ...block, text: (findVariant(s.persona, block.sectionId, block.variantId)?.text ?? block.text).trim() })) ?? blocks);
    const back = takeFullDrafts(s.avatar, joined ? [...fullBlocks, {}] : fullBlocks);
    fullTexts = fullTexts.map((text, index) => back[index] ?? text);
    if (joined) {
        fullView = 'raw';
        fullRaw = { text: joined.text, start: joinedText(s.persona, fullBlocks, fullTexts), of: joined.of };
    }
    const count = joined ? 1 : back.filter(text => text !== null).length;
    if (count) notify('info', STRINGS.manager.fullTextBack(count));
    closeRows();
    scheduleDraw();
}

function showBlocks(blocks) {
    resetFullText();
    fullActive = true;
    fullBlocks = blocks;
    fullTexts = blocks.map(block => block.text);
}

const blocksShape = blocks => JSON.stringify(blocks.map(block => [block.sectionId, block.sectionName, block.variantId, block.text.trim()]));

/* Another tab, or an edit taken in from SillyTavern, can change the bodies while the screen is open.
   With nothing typed it shows them as they are now; typing keeps the bodies it was made on
   (planFullTextSave skips those no longer picked), and so does a clear not saved yet, whose way back went
   with the bodies it was made on. */
function followBodies(persona) {
    const now = buildReplaceBlocks(persona);
    if (!now.length || blocksShape(now) === blocksShape(fullBlocks)) return;
    if (fullDirtyCount() > 0 || fullUndo.some(entry => !entry.saved)) { followStored(now); return; }
    const view = fullView;
    showBlocks(now);
    fullView = view;
    if (view === 'raw') openRaw(persona);
}

/* Those bodies then, item by item: a box nothing was typed in shows its body as it is stored now, and one typed in is
   measured from it. Emptied, or typed back to what the screen had opened with, such a box read as unchanged, and
   the save left the other text in. Not in the joined view, whose one box holds them all. */
function followStored(now) {
    if (fullRaw) return;
    for (const { sectionId, variantId, text } of now) {
        const index = fullBlocks.findIndex(block => block.sectionId === sectionId && block.variantId === variantId);
        const before = fullBlocks[index]?.text;
        if (before === undefined || before.trim() === text.trim()) continue;
        const follow = value => (value === before ? text : value);
        fullTexts[index] = follow(fullTexts[index]);
        for (const entry of fullUndo) {
            if (entry.index === index) entry.text = follow(entry.text);
            else if (entry.all) entry.all[index] = follow(entry.all[index]);
        }
        fullBlocks[index] = { ...fullBlocks[index], text };
    }
}

// The joined view's box, where its text can be divided back.
function openRaw(persona) {
    if (!fullTextSplittable(persona, fullBlocks, fullTexts)) return;
    const text = joinedText(persona, fullBlocks, fullTexts);
    fullRaw = { text, start: text };
}

// Leaves an editing screen, asking first when that would discard working copies.
async function leaveWorking(dirtyCount, question, reset) {
    if (closeAsked) return;
    const dirty = dirtyCount();
    if (dirty > 0 && !(await confirmOpen(question(dirty)))) return;
    reset();
    scheduleDraw();
}

function leaveFullText() {
    return leaveWorking(fullDirtyCount, STRINGS.manager.fullTextConfirmLeave, resetFullText);
}

function saveFullText() {
    // Left a moment ago, with the draw that takes the button away still to come.
    if (!fullActive) return;
    const s = guardWrite();
    if (!s) return;
    const inRaw = !!fullRaw;
    if (!takeRaw()) return;
    // The plan skips bodies that are no longer the ones the screen drew.
    const plan = planFullTextSave(s.persona, fullBlocks, fullTexts);
    if (plan.skipped.length) notify('warning', STRINGS.manager.fullTextSkipped(plan.skipped.join(', ')));
    // The joined view stays open, redrawn from the working copies. While its box is typed in (Ctrl+S)
    // the text stays as typed, blanks at a body's end included: a new value would send the caret to
    // the end, and the next words into the last item.
    const reopenRaw = () => {
        if (!inRaw) return;
        const area = document.getElementById(PANEL_ID)?.querySelector('.pm-full-raw-text');
        const text = area && document.activeElement === area ? area.value : joinedText(s.persona, fullBlocks, fullTexts);
        fullRaw = { text, start: text };
        // The next draw harvests the box first, so the box takes the new text now.
        if (area && area.value !== text) area.value = text;
    };
    // Outer blanks typed back as they are stored: no write, and no edit to ask about either.
    fullBlocks = fullBlocks.map((block, index) => (fullTexts[index] === findVariant(s.persona, block.sectionId, block.variantId)?.text
        ? { ...block, text: fullTexts[index] } : block));
    if (!plan.writes.length) { reopenRaw(); refreshSizeLines(); notify('info', STRINGS.manager.nothingChanged); return; }
    const now = Date.now();
    for (const write of plan.writes) {
        const variant = findVariant(s.persona, write.sectionId, write.variantId);
        if (!variant) continue;
        keepLeftOut(s.persona, write.sectionId, variant, write.after, freshContext()?.uuidv4, now);
        const draft = pendingDraft(write.sectionId, variant);
        snapshot(s.persona, write.variantId, write.before, now, s.settings);
        variant.text = write.after;
        variant.updatedAt = now;
        addLog(s.persona, 'variant-edit', choiceDetail(s.persona, write.sectionId, variant.label), now);
        settleDraft(s.persona, write.sectionId, write.variantId, draft === write.after ? null : draft, now, s.settings);
    }
    capHistory(s.root, s.settings, now);
    if (!commit(null, '')) { reopenRaw(); return; }
    fullTextsSaved();
    notify('info', STRINGS.manager.fullTextSaved(plan.writes.length));
    for (const entry of fullUndo) entry.saved = true;
    dropSpentOffers();
    // The written bodies become the new baseline. Each block keeps the choice it was drawn
    // from, or typing could land in the choice active now.
    const written = new Map(plan.writes.map(write => [write.variantId, write.after]));
    if (written.size) {
        fullBlocks = fullBlocks.map(block => (written.has(block.variantId)
            ? { ...block, text: written.get(block.variantId) }
            : block));
        fullTexts = fullBlocks.map((block, index) => (written.has(block.variantId)
            ? block.text
            : (fullTexts?.[index] ?? block.text)));
    }
    reopenRaw();
    refreshSizeLines();
    scheduleDraw();
}

// What this screen saved: the browser's copies wait for the server (manager-pure.js draftSaved).
const fullTextsSaved = () => fullBlocks.forEach(({ sectionId, variantId, text }, index) => {
    if (fullTexts[index] !== text) draftSaved(targetAvatar, sectionId, variantId, fullTexts[index], true);
});

/* The texts as they stand in the boxes, as a version of its own: each body changed becomes a new choice of its item
   named after the version (manager-pure.js makeReplaceVersion), and nothing stored is written over. The joined text is
   taken apart after the answer: with the question cancelled its box went on taking typing that counted for nothing. */
function saveFullAsVersion() {
    return afterAsking(s => {
        harvestFullTexts();
        const split = splitRaw();
        if (split.ok) return askName(STRINGS.common.newVersionName, nextVersionName(s.persona));
        notify('warning', rawRefusal(split));
        return null;
    }, (persona, name, { avatar }) => {
        const inRaw = !!fullRaw;
        if (!fullActive || !takeRaw()) return;
        const made = saveTextsAsVersion(avatar, persona, fullBlocks, fullTexts, name);
        if (!made) { if (inRaw) openRaw(persona); return; }
        fullTextsSaved();
        const view = fullView;
        showBlocks(buildReplaceBlocks(persona));
        fullView = view;
        if (inRaw) openRaw(persona);
        pushFullToFields();
        refreshSizeLines();
        notify('success', STRINGS.manager.fullVersionSaved(name, made.changed.length));
    });
}

// A version made of texts: from here and from the revise screen. Answers what was made, or null with nothing changed.
function saveTextsAsVersion(avatar, persona, blocks, texts, name) {
    const undo = replaceVersionUndo(persona);
    const result = makeReplaceVersion(persona, blocks, texts, name, freshContext()?.uuidv4, Date.now());
    if (!result) return null;
    if (result.skipped.length) notify('warning', STRINGS.manager.reviseSkipped(result.skipped.join(', ')));
    // Every item changed is gone: a version without the changes is not what was asked for, and leaving the screen
    // would drop them. write: the changed items' picks move to their new choices.
    const lost = result.skipped.length > 0 && !result.changed.length;
    if (!lost && asOwnChoice(avatar, () => commit('version-create', result.version.name, { write: true }))) return result;
    undoReplaceVersion(persona, result, undo);
    return null;
}

// Working copies back into the fields on screen: a draw harvests the fields first, so state
// changed from code must reach them or the draw would read the old text back.
function pushFullToFields() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    const raw = panel.querySelector('.pm-full-raw-text');
    if (raw && fullRaw) raw.value = fullRaw.text;
    for (const area of panel.querySelectorAll('.pm-full-text')) {
        const index = Number(area.dataset.pmBlock);
        if (Number.isInteger(index) && typeof fullTexts?.[index] === 'string') area.value = fullTexts[index];
    }
}

// Empties every body on the screen at once, without asking: undoFullClear takes it back.
// Nothing is written until the save.
function clearFullText() {
    if (!fullActive || !Array.isArray(fullTexts)) return;
    harvestFullTexts();
    const rawText = fullRaw ? fullRaw.text : null;
    if (!fullTexts.some(text => String(text ?? '').trim()) && !(rawText ?? '').trim()) {
        notify('info', STRINGS.manager.fullClearNothing);
        return;
    }
    fullUndo.push(clearedEntry(fullTexts, null, rawText));
    fullTexts = fullTexts.map(() => '');
    // start too: it is what the working copies compose to, and the old text put back by hand would
    // read as untouched and be saved as empty.
    if (fullRaw) fullRaw = { text: '', start: '' };
    pushFullToFields();
    notify('info', STRINGS.manager.fullCleared);
    scheduleDraw();
}

// One item's body, emptied in place; undone like clear-all.
function clearFullItem(index) {
    if (!fullActive || !Array.isArray(fullTexts) || !(index >= 0 && index < fullTexts.length)) return;
    harvestFullTexts();
    const name = fullBlocks?.[index]?.sectionName ?? '';
    if (!String(fullTexts[index] ?? '').trim()) { notify('info', STRINGS.manager.fullClearNothing); return; }
    fullUndo.push(clearedEntry(fullTexts, index));
    fullTexts[index] = '';
    pushFullToFields();
    notify('info', STRINGS.manager.fullItemCleared(name));
    scheduleDraw();
}

// Takes back the newest clear only; earlier ones stay for the next press. Only what that clear
// removed returns (undoCleared), so typing done in other boxes since is kept.
function undoFullClear() {
    if (!fullUndo.length || !Array.isArray(fullTexts)) return;
    harvestFullTexts();
    const s = targetState();
    if (!s?.persona) return;
    // The joined box's typing since the clear goes into the working copies first, or the text
    // composed below would overwrite it.
    const split = splitRaw();
    if (!split.ok) { notify('warning', rawRefusal(split)); return; }
    const plan = undoCleared(split.texts, fullUndo.pop(), {
        joined: !!fullRaw,
        divide: (raw, fallback) => splitFullText(s.persona, fullBlocks, raw, fallback),
        join: texts => joinedText(s.persona, fullBlocks, texts),
    });
    fullTexts = plan.texts;
    // start is what the working copies compose to, so a text typed in the box still divides
    // against them and counts as unsaved.
    const composed = joinedText(s.persona, fullBlocks, fullTexts);
    if (plan.raw !== null) {
        fullRaw = { text: plan.raw, start: composed };
        fullView = 'raw';
    } else if (fullRaw) {
        fullRaw = { text: composed, start: composed };
    }
    pushFullToFields();
    notify('info', STRINGS.manager.fullClearUndone);
    scheduleDraw();
}

// Each body under the heading it is printed with, or a caption naming the item and choice.
function fullTextScreen(s, writable, reason) {
    const wrap = el('div', 'pm-full');
    const persona = s.persona;
    const blocks = fullBlocks ?? [];
    const toggles = el('div', 'pm-manager-actions pm-full-views');
    toggles.append(el('span', 'pm-manager-picklabel', STRINGS.manager.fullViewCaption));
    for (const [key, text] of [['items', STRINGS.manager.fullViewItems], ['raw', STRINGS.manager.fullViewRaw]]) {
        const active = fullView === key;
        const btn = button(`pm-manager-btn${active ? ' pm-manager-primary' : ''}`, text, () => {
            if (fullView === key) return;
            // The boxes leave the screen; their typing lives on in the working copies.
            harvestFullTexts();
            if (fullView === 'raw' && !takeRaw()) return;
            if (key === 'raw') openRaw(persona);
            fullView = key;
            scheduleDraw();
        });
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        toggles.append(btn);
    }
    const undoButton = () => actionButton(STRINGS.manager.fullClearUndo(fullUndo.length), () => undoFullClear(), writable, '', reason);
    // Clear-all sits alone under the last box, away from the view switch and the save.
    const clearAll = () => buttonStack(
        [actionButton(STRINGS.manager.fullClear, () => clearFullText(), writable, STRINGS.manager.fullClearTitle, reason)],
        'pm-manager-danger pm-full-clearall');
    // The items by name, on the view's own line, which stays at the top: thirteen boxes run to eight screens. It names
    // the one in view.
    if (fullView === 'items' && blocks.length > 2) {
        const go = selectOf('pm-manager-select pm-full-goto', blocks.map((block, index) => [index, block.sectionName]), undefined, value => goToFullItem(Number(value)));
        go.setAttribute('aria-label', STRINGS.manager.fullGoTo);
        toggles.append(go);
    }
    // Save, the undo (pinned, so it is on screen wherever the clear was) and back.
    const fullFoot = () => editorFoot([
        fullSaveButton(writable, STRINGS.manager.saveShortcutTitle, reason),
        actionButton(STRINGS.manager.fullSaveVersion, () => saveFullAsVersion(), writable, STRINGS.manager.fullSaveVersionTitle, reason),
        ...(fullUndo.length ? [undoButton()] : []),
        actionButton(STRINGS.manager.screenBackToList, () => leaveFullText(), true),
    ]);
    wrap.append(toggles, el('div', 'pm-manager-size pm-size-full', fullSizeText(persona)));
    const format = persona.headingFormat;
    if (fullView === 'raw' && fullRaw) {
        // Editable: saving divides the text back along the title lines (splitFullText).
        wrap.append(noteOf(STRINGS.manager.fullViewRawGuide));
        const area = el('textarea', 'pm-full-text pm-full-raw-text');
        area.dataset.pmBody = 'raw';
        area.value = fullRaw.text;
        area.rows = rowsFor(fullRaw.text, 8, 30);
        area.disabled = !writable;
        area.setAttribute('aria-label', STRINGS.manager.fullRawAria);
        area.addEventListener('input', () => sizeLines.schedule());
        wrap.append(area);
        wrap.append(clearAll());
        wrap.append(fullFoot());
        return wrap;
    }
    if (fullView === 'raw') {
        // Read only: with no title lines the joined text cannot tell which item an edit belongs to.
        const bare = blocks.slice(1).find(block => bareIds(persona, blocks, fullTexts).has(block.sectionId));
        wrap.append(noteOf(bare && headingLine(format, 'x', persona.headingTemplate)
            ? STRINGS.manager.fullViewRawBare(bare.sectionName) : STRINGS.manager.fullViewRawLocked));
        const box = textBox('pm-full-raw');
        box.textContent = composeFrom(persona, blocks, fullTexts) || STRINGS.manager.previewEmpty;
        wrap.append(box);
        wrap.append(clearAll());
        wrap.append(editorFoot([
            fullSaveButton(writable && fullDirtyCount() > 0, '', fullDirtyCount() > 0 ? reason : STRINGS.manager.nothingChanged),
            ...(fullUndo.length ? [undoButton()] : []),
            actionButton(STRINGS.manager.screenBackToList, () => leaveFullText(), true),
        ]));
        return wrap;
    }
    const bare = bareIds(persona, blocks, fullTexts);
    blocks.forEach((block, index) => {
        const head = bare.has(block.sectionId) ? '' : headingLine(format, block.sectionName, persona.headingTemplate);
        const variant = findVariant(persona, block.sectionId, block.variantId);
        const caption = head || STRINGS.manager.editorHeading(block.sectionName, variant?.label ?? '');
        const line = el('div', 'pm-full-itemline');
        line.append(el('div', `pm-revise-caption pm-full-itemhead${head ? ' pm-full-heading' : ''}`, caption));
        const area = el('textarea', 'pm-full-text');
        area.dataset.pmBody = block.variantId;
        area.dataset.pmBlock = String(index);
        const value = fullTexts?.[index] ?? block.text;
        area.value = value;
        area.rows = rowsFor(value, 4, 20);
        area.disabled = !writable;
        area.setAttribute('aria-label', STRINGS.manager.fullTextAria(block.sectionName));
        area.addEventListener('input', () => sizeLines.schedule());
        // At the end of the item's line, clear of the taps that put the cursor in its box. Framed and on a line of its own
        // under each box, it was the heaviest thing in view.
        const clear = actionButton(STRINGS.manager.fullItemClear, () => clearFullItem(index), writable, '', reason);
        clear.setAttribute('aria-label', STRINGS.manager.fullItemClearAria(block.sectionName));
        clear.classList.add('pm-full-clear');
        line.append(clear);
        wrap.append(line, area);
    });
    wrap.append(clearAll());
    wrap.append(fullFoot());
    return wrap;
}

/* Prompt placement: SillyTavern's own descriptor fields. Position and role are its enums, so
   options come from its own selects, never hardcoded numbers. */
const PLACEMENT_SELECTS = Object.freeze({
    position: { ids: ['persona_description_position'], match: /position/i },
    role: { ids: ['persona_depth_role', 'persona_description_role'], match: /role/i },
});

// Only the option list: the select's value belongs to SillyTavern's selected persona, not
// necessarily this target. Cached per draw.
function enumOptions(field) {
    if (enumCache && Object.hasOwn(enumCache, field)) return enumCache[field];
    const answer = readEnumOptions(field);
    if (!enumCache) enumCache = {};
    enumCache[field] = answer;
    return answer;
}

function readEnumOptions(field) {
    if (typeof document === 'undefined') return null;
    const spec = PLACEMENT_SELECTS[field];
    if (!spec) return null;
    for (const id of spec.ids) {
        const byId = readSelectOptions(document.getElementById(id));
        if (byId) return byId;
    }
    // A renamed id must not silently remove the control.
    for (const select of document.querySelectorAll('select[id*="persona"]')) {
        if (!spec.match.test(select.id ?? '')) continue;
        const options = readSelectOptions(select);
        if (options) return options;
    }
    return null;
}

function placementLabel(field, value) {
    if (value === null || value === undefined || value === '') return STRINGS.manager.placementUnset;
    const found = (enumOptions(field) ?? []).find(option => option.value === value);
    return found ? found.label : STRINGS.manager.placementRaw(value);
}

// Every placement write. Not commit(): these are SillyTavern's fields, and the description
// must not be rewritten.
function applyPlacement(patch, kind, detail) {
    const s = guardTarget();
    if (!s || refusedWrite(s)) return false;
    const ctx = freshContext();
    if (!ctx) { notify('error', STRINGS.manager.noContext); return false; }
    // SillyTavern's singular prompt keys belong to the active persona, not the target. Asked live: the
    // state lags a switch under way, and the persona left would get the new one's keys.
    const active = activeNow().avatar;
    if (!writePlacement(ctx, s.avatar, patch, active)) {
        notify('error', STRINGS.manager.placementFailed);
        scheduleDraw();
        return false;
    }
    addLog(s.persona, kind, detail, Date.now());
    ctx.saveSettingsDebounced();
    // As SillyTavern does after the same change on its own screen or by /persona-update.
    showInSillyTavern(ctx, s.avatar, active);
    ctx.eventSource.emit(ctx.event_types.PERSONA_UPDATED, s.avatar);
    scheduleDraw();
    return true;
}

function pickPlacementEnum(field, raw) {
    const value = Number(raw);
    // '' is the entry of a value never set.
    if (raw === '' || !Number.isInteger(value)) return;
    const label = placementLabel(field, value);
    const head = field === 'position' ? STRINGS.manager.placementPosition : STRINGS.manager.placementRole;
    if (applyPlacement({ [field]: value }, 'placement', `${head}: ${label}`)) {
        notify('info', STRINGS.manager.placementSaved);
    }
}

// SillyTavern's own depth input's max, or no ceiling.
function measuredDepthMax() {
    const input = typeof document === 'undefined' ? null : document.getElementById('persona_depth_value');
    const max = Number(input?.max);
    return Number.isSafeInteger(max) && max > 0 ? max : null;
}

async function editDepth(current) {
    const s = guardTarget();
    if (!s) return;
    const startAvatar = targetAvatar;
    const answer = await askText(STRINGS.manager.placementDepthPrompt, current === null ? '' : String(current));
    if (answer === null) return;
    const depth = parseDepth(answer);
    if (depth === null) { notify('error', STRINGS.manager.placementDepthInvalid); return; }
    const max = measuredDepthMax();
    if (max !== null && depth > max) { notify('error', STRINGS.manager.placementDepthOver(max)); return; }
    if (!guardTarget(startAvatar)) return;
    if (applyPlacement({ depth }, 'placement', `${STRINGS.manager.placementDepth}: ${depth}`)) {
        notify('info', STRINGS.manager.placementSaved);
    }
}

const WORLD_SELECT_IDS = ['world_editor_select', 'world_info'];

// The world info book names, if readable; null falls back to typing the name.
function worldNames() {
    let fromContext;
    try { fromContext = freshContext()?.getWorldInfoNames?.(); } catch { /* read the selects instead */ }
    if (Array.isArray(fromContext) || typeof document === 'undefined') return lorebookNames(fromContext);
    // A build without getWorldInfoNames: SillyTavern's two book selects, by id. Any select with
    // "world" in its id would also take the entry sort order list.
    const selects = WORLD_SELECT_IDS.map(id => document.getElementById(id))
        .filter(select => select?.tagName === 'SELECT')
        .map(select => [...select.options].map(option => ({ value: option.value, text: option.textContent })));
    return lorebookNames(undefined, selects);
}

async function editLorebook(current) {
    const s = guardTarget();
    if (!s) return;
    const startAvatar = targetAvatar;
    const names = worldNames();
    let answer;
    if (names) {
        const chosen = await askChoice(STRINGS.manager.lorebookChoose,
            [STRINGS.manager.lorebookDetachOption, ...names], current || STRINGS.manager.lorebookDetachOption);
        if (chosen === null) return;
        answer = chosen === STRINGS.manager.lorebookDetachOption ? '' : chosen;
    } else {
        answer = await askText(STRINGS.manager.lorebookPrompt, current ?? '');
        if (answer === null) return;
    }
    if (!guardTarget(startAvatar)) return;
    const lorebook = String(answer).trim();
    if (lorebook === (current ?? '')) { notify('info', STRINGS.manager.nothingChanged); return; }
    if (applyPlacement({ lorebook }, 'lorebook', lorebook || STRINGS.manager.lorebookDetachOption)) {
        notify('info', lorebook ? STRINGS.manager.lorebookSaved : STRINGS.manager.lorebookDetached);
    }
}

// Label, value and edit button on one line, for the placement fields that are not enums.
function valueRow(label, value, buttonLabel, onClick, enabled, reason) {
    const row = el('div', 'pm-row pm-manager-valuerow pm-manager-tightrow');
    row.append(el('span', 'pm-manager-picklabel', label));
    row.append(el('span', 'pm-manager-value', value));
    row.append(actionButton(buttonLabel, onClick, enabled, '', reason));
    return row;
}

function enumRow(field, label, aria, current, writable) {
    const options = enumOptions(field);
    if (!options) {
        // No readable list: show the current value and say why it cannot be changed.
        const row = el('div', 'pm-row pm-manager-valuerow');
        row.append(el('span', 'pm-manager-picklabel', label));
        row.append(el('span', 'pm-manager-value', placementLabel(field, current)));
        const box = el('div', 'pm-manager-fieldbox');
        box.append(row);
        box.append(el('div', 'pm-manager-hint', STRINGS.manager.placementUnknownList));
        return box;
    }
    const row = el('div', 'pm-row pm-manager-valuerow');
    row.append(el('span', 'pm-manager-picklabel', label));
    const entries = options.map(option => [option.value, option.label]);
    // A value the list does not know, or none set yet, keeps its own entry: the select would
    // otherwise snap to the first or stand blank.
    if (!options.some(option => option.value === current)) entries.unshift([current ?? '', placementLabel(field, current)]);
    const select = selectOf('pm-manager-select', entries, String(current ?? ''), value => pickPlacementEnum(field, value));
    select.disabled = !writable;
    select.setAttribute('aria-label', aria);
    row.append(select);
    return row;
}

function placementBox(s, writable, reason) {
    const ctx = freshContext();
    const placement = ctx ? readPlacement(ctx, s.avatar) : null;
    const summary = placement
        ? [
            placementLabel('position', placement.position),
            placement.depth === null ? null : `${STRINGS.manager.placementDepth} ${placement.depth}`,
            placement.lorebook || null,
        ].filter(Boolean).join(STRINGS.common.dotSeparator)
        : STRINGS.manager.placementNoRecord;
    const box = foldBox('pm-manager-fold', STRINGS.manager.placementHead, summary, placementOpen,
        () => { placementOpen = !placementOpen; scheduleDraw(); });
    if (!placementOpen) return box;
    if (!placement) {
        box.append(noteOf(STRINGS.manager.placementNoRecord));
        return box;
    }
    box.append(enumRow('position', STRINGS.manager.placementPosition, STRINGS.manager.placementPositionAria,
        placement.position, writable));
    box.append(valueRow(STRINGS.manager.placementDepth,
        placement.depth === null ? STRINGS.manager.placementUnset : String(placement.depth),
        STRINGS.manager.editValue, () => editDepth(placement.depth), writable, reason));
    box.append(enumRow('role', STRINGS.manager.placementRole, STRINGS.manager.placementRoleAria,
        placement.role, writable));
    box.append(valueRow(STRINGS.manager.placementLorebook,
        placement.lorebook || STRINGS.manager.placementUnset,
        STRINGS.manager.connectValue, () => editLorebook(placement.lorebook), writable, reason));
    box.append(noteOf(STRINGS.manager.placementHint));
    if (enumOptions('position')) box.append(noteOf(STRINGS.manager.placementSource));
    // The reason once for the block: value rows do not draw it.
    if (!writable && reason) box.append(el('div', 'pm-manager-hint', reason));
    return box;
}

/* Names per language. They live on our record only: SillyTavern identifies personas by its
   personas map, so writing there renames the persona everywhere. */

function editLocalName(lang) {
    const langName = STRINGS.common.languageNames[lang] ?? lang;
    // An empty answer deletes the name.
    return afterAsking(s => askText(STRINGS.manager.localNamePrompt(langName), localName(s.persona, lang)), (persona, answer) => {
        if (!setLocalName(persona, lang, answer)) {
            notify('info', STRINGS.manager.nothingChanged);
            return;
        }
        const stored = localName(persona, lang);
        addLog(persona, 'name-local', `${langName}: ${stored || STRINGS.manager.placementUnset}`, Date.now());
        const base = String(freshContext()?.powerUserSettings?.personas?.[targetAvatar] ?? '').trim();
        const own = stored ? keepOwnName(persona, base) : null;
        if (own) addLog(persona, 'name-local', `${STRINGS.common.languageNames[own] ?? own}: ${base}`, Date.now());
        saveSettings();
        if (inUseAvatar() === targetAvatar) scheduleAutoName();
        notify('info', stored ? STRINGS.manager.localNameSaved : STRINGS.manager.localNameRemoved);
        scheduleDraw();
    });
}

// Which scope button of which row began a rename, for its running label.
const nameBusyKey = (row, toChat) => `${row}:${toChat ? 'chat' : 'list'}`;

// Applying renames the persona in SillyTavern: the roster and other extensions know it by that name.
async function applyLocalName(lang, toChat) {
    const name = localName(guardTarget()?.persona, lang);
    if (!name) { notify('info', STRINGS.manager.localNameNone); return; }
    await runBusy('name', nameBusyKey(lang, toChat),
        started => applyNameWithScope(name, toChat, `${STRINGS.common.languageNames[lang] ?? lang}: ${name}`, started));
}

// The one rename write. toChat false writes only SillyTavern's personas map; true also carries
// the name into name1 ({{user}}, new messages, and the name on this persona's messages in the open chat). What was
// written is never changed. started marks the rename as running once it is asked and confirmed (runBusy).
// typed: the name was just typed in answer to a question, which is not asked again.
async function applyNameWithScope(name, toChat, detail, started, typed = false) {
    const s = guardTarget();
    if (!s || refusedWrite(s)) return;
    const startAvatar = targetAvatar;
    // Whether the persona is active can change across the await, so the scope is re-checked
    // (rule at identifiedDirectly).
    const scopeIsLegal = () => {
        const isActive = (getState()?.avatar ?? null) === startAvatar;
        if (toChat && !isActive) { notify('error', STRINGS.manager.applyChatOnlyActive); scheduleDraw(); return false; }
        if (!toChat && isActive && !identifiedDirectly()) {
            notify('error', STRINGS.manager.applyListOnlyActive); scheduleDraw(); return false;
        }
        return true;
    };
    if (!scopeIsLegal()) return;
    const ctx = freshContext();
    const personas = ctx?.powerUserSettings?.personas ?? {};
    if (!Object.hasOwn(personas, startAvatar)) { notify('error', STRINGS.manager.refusalUnknownPersona); return; }
    const current = personas[startAvatar] ?? '';
    // The list scope leaves name1 behind, so the chat scope still has work when the list
    // already holds the name.
    if (nameApplyUnchanged(current, ctx?.name1, name, toChat)) { notify('info', STRINGS.manager.nothingChanged); return; }
    // What the question shows as the old name: for that catch-up it is the chat's.
    const from = toChat && current === name ? String(ctx?.name1 ?? '') : current;
    // A shared name makes the active persona unknowable and every write refuse.
    if (Object.entries(personas).some(([avatar, other]) => avatar !== startAvatar && other === name)) {
        notify('error', STRINGS.manager.localNameTaken);
        return;
    }
    // Chat scope only: a chat already using this name is warned about, not refused.
    const clash = toChat ? nameClash(ctx, name) : null;
    const question = !toChat
        ? STRINGS.manager.confirmApplyNameList(current, name)
        : (clash
            ? STRINGS.manager.confirmApplyNameClash(name)
            : STRINGS.manager.confirmApplyNameChat(from, name));
    if ((!typed || clash) && !(await askConfirm(question))) return;
    const after = guardTarget(startAvatar);
    if (!after) return;
    if (!scopeIsLegal()) return;
    started();
    const result = await applyPersonaName(startAvatar, name, { toChat });
    // 'same' means nothing was written; for the chat scope it is a success only once name1
    // holds the name.
    const stale = result.ok && result.reason === 'same' && toChat && freshContext()?.name1 !== name;
    if (!result.ok || stale) {
        notify('error', result.reason === 'taken'
            ? STRINGS.manager.localNameTaken
            : (result.reason === 'unknown' ? STRINGS.manager.refusalUnknownPersona : STRINGS.manager.localNameApplyFailed));
        scheduleDraw();
        return;
    }
    const persona = getPersona(getRoot(), startAvatar);
    if (persona) addLog(persona, 'name-apply', detail, Date.now());
    saveSettings();
    notify('info', toChat
        ? STRINGS.manager.localNameApplied(name)
        : STRINGS.manager.listNameApplied(name));
    scheduleDraw();
}

// The same rename with a typed name instead of one from the language list.
function renameTargetPersona(toChat) {
    return runBusy('name', nameBusyKey('persona', toChat), started => renameTargetPersonaNow(toChat, started));
}

async function renameTargetPersonaNow(toChat, started) {
    const s = guardTarget();
    if (!s || refusedWrite(s)) return;
    const startAvatar = targetAvatar;
    const personas = freshContext()?.powerUserSettings?.personas ?? {};
    if (!Object.hasOwn(personas, startAvatar)) { notify('error', STRINGS.manager.refusalUnknownPersona); return; }
    const answer = await askText(STRINGS.manager.renamePersonaPrompt, personas[startAvatar] ?? '');
    if (answer === null) return;
    const name = String(answer).trim();
    if (!name) { notify('info', STRINGS.manager.nothingChanged); return; }
    if (!guardTarget(startAvatar)) return;
    await applyNameWithScope(name, toChat, name, started, true);
}

/* The persona itself: name, picture, and new personas made from it. All write SillyTavern's
   record, so each asks first. Name scopes: the list (SillyTavern's personas map) or the chat
   (also name1). Chat needs the persona active, or it would switch to it; list-only on the active
   persona needs it identified directly, as otherwise ctx.js matches personas[avatar] === name1
   and a mismatch makes every write refuse. */
function identifiedDirectly() {
    const source = getState()?.source;
    return source === 'precise' || source === 'dom';
}

// row names the row for a running rename's label (nameBusyKey); every scope button waits while
// one rename runs.
function nameScopeButtons(name, writable, reason, onList, onChat, row) {
    const isActive = (getState()?.avatar ?? null) === targetAvatar;
    const has = !!name;
    const free = !isBusy('name');
    const listAllowed = !isActive || identifiedDirectly();
    const list = actionButton(busyLabel('name', nameBusyKey(row, false), STRINGS.manager.applyToList, STRINGS.manager.applyBusy), onList,
        writable && has && listAllowed && free, '',
        listAllowed ? reason : STRINGS.manager.applyListOnlyActive);
    const chat = actionButton(busyLabel('name', nameBusyKey(row, true), STRINGS.manager.applyToChat, STRINGS.manager.applyBusy), onChat,
        writable && has && isActive && free, '', isActive ? reason : STRINGS.manager.applyChatOnlyActive);
    return [list, chat];
}

// The list and chat buttons in one box, so a wrapping row cannot split the pair.
function scopePair(buttons) {
    const box = el('div', 'pm-manager-namescope');
    for (const button of buttons) box.append(button);
    return box;
}

/* 페르소나 and 언어별 이름 are always in the edit tab, each as its folded title line (name and
   summary), opened by a tap: they used to wait behind [설정] with the four rarer rows.
   pm-manager-pinned marks the two apart from those four. */
let personaOpen = false;
let namesOpen = false;

/* A hidden file input for a button to open. It lives in the tree, so it is disabled with everything else.
   The files are for the persona it was drawn for: a chooser stays open over a redraw, and a persona made
   meanwhile takes the screen (landAfterMint), whose folder or picture then got them. */
function filePicker(accept, label, enabled, onFiles, multiple = false) {
    const input = el('input', 'pm-manager-file pm-hidden');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.disabled = !enabled;
    input.setAttribute('aria-label', label);
    const avatar = targetAvatar;
    input.addEventListener('change', () => {
        const files = [...(input.files ?? [])];
        // Cleared so the same file can be picked again: an unchanged choice fires no change.
        input.value = '';
        if (files.length && guardTarget(avatar, true)) onFiles(files);
    });
    return input;
}

// [파일에서 가져오기] and the input it opens.
function personaImport(writable, reason) {
    const input = filePicker('.json,application/json', STRINGS.manager.personaImportAria, writable, ([file]) => importTarget(file));
    return [actionButton(STRINGS.manager.personaImport, () => input.click(), writable, STRINGS.manager.personaImportTitle, reason), input];
}

function personaBox(ctx, s, writable, reason) {
    const name = ctx?.powerUserSettings?.personas?.[s.avatar] ?? s.avatar ?? '';
    const box = foldBox('pm-manager-fold pm-manager-pinned', STRINGS.manager.personaHead, name, personaOpen,
        () => { personaOpen = !personaOpen; scheduleDraw(); });
    if (!personaOpen) return box;

    const nameRow = el('div', 'pm-row pm-manager-valuerow pm-manager-tightrow');
    nameRow.append(el('span', 'pm-manager-picklabel', STRINGS.manager.renamePersona));
    nameRow.append(el('span', 'pm-manager-value', name));
    nameRow.append(scopePair(nameScopeButtons(name, writable, reason,
        () => renameTargetPersona(false), () => renameTargetPersona(true), 'persona')));
    box.append(nameRow);

    const imageRow = el('div', 'pm-row pm-manager-valuerow');
    const input = filePicker('image/*', STRINGS.manager.changeImageAria, writable, ([file]) => changeTargetImage(file));
    const minting = isBusy('mint');
    const restoring = isBusy('restore');
    imageRow.append(el('span', 'pm-manager-picklabel', STRINGS.manager.imageLabel));
    const url = thumbnailUrl(ctx, s.avatar);
    if (url) imageRow.append(lazyImg('pm-manager-targetimg', url));
    imageRow.append(el('span', 'pm-manager-value', ''));
    imageRow.append(actionButton(STRINGS.manager.imageButton, () => input.click(), writable,
        STRINGS.manager.changeImage, reason));
    const kept = s.persona?.avatarBackup?.label ?? null;
    imageRow.append(actionButton(busyLabel('restore', null, STRINGS.manager.imageRestore, STRINGS.manager.imageRestoreBusy),
        () => restoreTargetImage(), writable && !!kept && !restoring, '', kept ? reason : STRINGS.manager.imageNoBackup));
    box.append(imageRow, input);
    if (framing?.mode === 'upload' && framing.avatar === s.avatar) box.append(framingEditor(writable, reason));

    box.append(actionsRow([
        actionButton(busyLabel('mint', 'create', STRINGS.manager.createPersona, STRINGS.manager.createPersonaBusy),
            () => createTargetPersona(), writable && !minting, '', reason),
        actionButton(busyLabel('mint', 'duplicate', STRINGS.manager.duplicatePersona, STRINGS.manager.duplicatePersonaBusy),
            () => duplicateTargetPersona(), writable && !minting, '', reason),
        actionButton(STRINGS.manager.copyOpen, () => openCopyPicker(), writable, '', reason),
    ]));
    // One persona as a file: out needs no write, so it stays on for read-only data.
    const [importButton, importInput] = personaImport(writable, reason);
    box.append(actionsRow([
        actionButton(STRINGS.manager.personaExport, () => exportTarget(), true, STRINGS.manager.personaExportTitle),
        importButton,
    ]), importInput);
    // Its own row, apart from the buttons that make personas.
    const remove = actionButton(busyLabel('personaDelete', 'current', STRINGS.manager.deletePersona, STRINGS.manager.deletePersonaBusy),
        () => deleteTargetPersona(), writable && !isBusy('personaDelete') && personaDeleteAvailable(), '',
        personaDeleteAvailable() ? reason : STRINGS.common.personaDeleteNoCommand);
    remove.classList.add('pm-manager-danger');
    box.append(actionsRow([remove]));
    box.append(noteOf(STRINGS.manager.applyScopeHint));
    if (!writable && reason) box.append(el('div', 'pm-manager-hint', reason));
    return box;
}

function toggleAutoName() {
    const root = getRoot();
    if (!root || root.readOnly) { notify('error', STRINGS.manager.refusalReadOnly); return; }
    setAutoName(!root.settings.autoLocalName);
}

function localNamesBox(ctx, s, writable, reason) {
    const persona = s.persona;
    const stored = persona.names ?? {};
    const parts = NAME_LANGUAGES
        .filter(lang => stored[lang])
        .map(lang => `${STRINGS.common.languageNames[lang]} ${stored[lang]}`);
    const summary = parts.length ? parts.join(STRINGS.common.dotSeparator) : STRINGS.manager.localNamesEmpty;
    const box = foldBox('pm-manager-fold pm-manager-pinned', STRINGS.manager.localNamesHead, summary, namesOpen,
        () => { namesOpen = !namesOpen; scheduleDraw(); });
    if (!namesOpen) return box;
    const base = ctx?.powerUserSettings?.personas?.[s.avatar] ?? '';
    if (base) box.append(noteOf(STRINGS.manager.localNameBase(base)));
    // The check marks the name in effect (SillyTavern's), trimmed as the quick panel does.
    const appliedName = String(base).trim();
    const isApplied = lang => {
        const name = String(stored[lang] ?? '').trim();
        return !!name && name === appliedName;
    };
    const current = conversationLanguage(freshContext());
    for (const lang of NAME_LANGUAGES) {
        const row = el('div', 'pm-row pm-manager-valuerow pm-manager-tightrow');
        row.append(checkMark(isApplied(lang)));
        // Language and name are one button: a third would not fit, and a row role would nest
        // the row's other buttons.
        const edit = el('button', 'pm-manager-rowname pm-manager-nameedit');
        edit.type = 'button';
        edit.disabled = !writable;
        const language = STRINGS.common.languageNames[lang] ?? lang;
        edit.setAttribute('aria-label', [language, stored[lang], STRINGS.manager.localNameEdit].filter(Boolean).join(STRINGS.common.dotSeparator));
        const top = el('div', 'pm-manager-rowtop');
        top.append(el('span', 'pm-manager-picklabel', language));
        // In a frame, as a field is; with none yet, what a tap does.
        top.append(el('span', `pm-manager-value${stored[lang] ? '' : ' pm-manager-namenone'}`, stored[lang] || STRINGS.manager.localNameAdd));
        edit.append(top);
        if (writable) edit.addEventListener('click', () => editLocalName(lang));
        row.append(edit);
        // Nothing to apply where there is no name.
        if (stored[lang]) {
            row.append(scopePair(nameScopeButtons(stored[lang], writable, reason,
                () => applyLocalName(lang, false), () => applyLocalName(lang, true), lang)));
        }
        box.append(row);
    }
    box.append(noteOf(STRINGS.manager.localNameAppliedHint));
    // Always drawn: without it, an automatic rule that did not fire looks broken.
    box.append(noteOf(`${STRINGS.manager.localNameCurrent}: ${current
        ? (STRINGS.common.languageNames[current] ?? current)
        : STRINGS.manager.localNameNoChat}`));
    const auto = s.settings.autoLocalName;
    const autoRow = el('div', 'pm-row pm-manager-valuerow');
    // A check mark, as on/off words would break the copy rules (test/wording.test.mjs).
    autoRow.append(checkMark(auto));
    autoRow.append(el('span', 'pm-manager-picklabel', STRINGS.manager.autoNameRow));
    autoRow.append(el('span', 'pm-manager-value', ''));
    const turn = actionButton(auto ? STRINGS.manager.autoNameTurnOff : STRINGS.manager.autoNameTurnOn, () => toggleAutoName(), writable, '', reason);
    turn.setAttribute('aria-pressed', auto ? 'true' : 'false');
    autoRow.append(turn);
    box.append(autoRow);
    // Why the automatic rule is idle: its name is already someone else's in this chat.
    const wanted = current ? String(stored[current] ?? '').trim() : '';
    const clash = wanted && wanted !== appliedName ? nameClash(ctx, wanted) : null;
    if (clash) box.append(noteOf(STRINGS.manager.autoNameClashSkipped(wanted)));
    box.append(noteOf(STRINGS.manager.autoNameHint));
    box.append(noteOf(STRINGS.manager.applyScopeHint));
    // One reason for the block, as in placementBox.
    if (!writable && reason) box.append(el('div', 'pm-manager-hint', reason));
    return box;
}

/* Persona image: SillyTavern's own avatar file, not one of our assets. */
// Puts back the picture kept before the first bound version overwrote the avatar. The record
// stays: a later apply must not back up the restored original a second time.
function restoreTargetImage() {
    return runBusy('restore', null, started => restoreTargetImageNow(started));
}

// avatarWritten names the asset on the avatar: cleared inside the write queue when another picture goes on, for a
// version apply queued behind it.
function clearWritten(avatar) {
    const record = writableRecord(avatar);
    if (!record || record.avatarWritten === null) return;
    record.avatarWritten = null;
    saveSettings();
}

function restoreTargetImageNow(started) {
    let label = null;
    return afterAsking(s => {
        label = s.persona.avatarBackup?.label;
        if (!label) { notify('info', STRINGS.manager.imageNoBackup); return false; }
        return askConfirm(STRINGS.manager.confirmRestoreImage);
    }, async (_persona, _, { avatar: startAvatar }) => {
        started();
        const root = getRoot();
        const ctx = freshContext();
        if (!root || !ctx) { notify('error', STRINGS.manager.noContext); return; }
        const result = await restoreAvatarBackup({ ctx, root, avatarId: startAvatar, label, onWriting: () => clearWritten(startAvatar) });
        if (result.ok) personaImageChanged(startAvatar);
        scheduleDraw();
        if (!result.ok) {
            if (result.error === 'missing') { notify('error', STRINGS.manager.imageAssetMissing(result.detail)); return; }
            notify('error', STRINGS.manager.imageApplyFailed(result.detail));
            return;
        }
        const live = getPersona(getRoot(), startAvatar);
        if (live) {
            addLog(live, 'image-restore', label, Date.now());
            saveSettings();
        }
        notify('info', STRINGS.manager.imageRestored);
    });
}

// The picked file opens in the framing editor first; one the browser cannot measure goes up
// whole after a confirmation.
async function changeTargetImage(file) {
    const s = guardTarget();
    if (!s || refusedWrite(s)) return;
    if (framingBusy) { notify('info', STRINGS.manager.framingUploading); return; }
    const startAvatar = targetAvatar;
    const size = await imageSize(file);
    if (!guardTarget(startAvatar)) return;
    if (!(await mayReplacePick(startAvatar))) return;
    if (!size) {
        const personas = freshContext()?.powerUserSettings?.personas ?? {};
        if (!(await askConfirm(STRINGS.manager.confirmChangeImage(personas[startAvatar] ?? startAvatar)))) return;
        if (!guardTarget(startAvatar)) return;
        // The picked picture the user agreed to drop (mayReplacePick) goes now, as below.
        if (pendingPick()) dropFraming();
        await uploadTargetImage(startAvatar, file, null);
        scheduleDraw();
        return;
    }
    dropFraming();
    framing = {
        mode: 'upload',
        avatar: startAvatar,
        file,
        path: URL.createObjectURL(file),
        nw: size.width,
        nh: size.height,
        view: viewFromCrop(size.width, size.height, null),
    };
    personaOpen = true;
    scheduleDraw();
    revealFraming();
}

// crop is in pixels, as the endpoint takes it, or null for the whole picture.
async function uploadTargetImage(startAvatar, file, crop) {
    const result = await replacePersonaAvatar(freshContext(), startAvatar, file, crop, () => clearWritten(startAvatar));
    if (result.ok) {
        personaImageChanged(startAvatar);
        // Logged like a version's picture: the change log otherwise said nothing of it.
        logFor(startAvatar, 'image-apply', file?.name ?? '');
        notify('success', STRINGS.manager.changeImageDone);
        return true;
    }
    scheduleDraw();
    // Without that endpoint, SillyTavern's own file input and crop dialog finish the job.
    if (result.status === 404) {
        const missing = feedPersonaImage(document, startAvatar, file);
        if (missing) { notify('error', STRINGS.manager.changeImageNoControl(missing)); return false; }
        notify('info', STRINGS.manager.changeImageHandedOver);
        return false;
    }
    notify('error', STRINGS.manager.changeImageFailed(result.detail));
    return false;
}

/* Per-version persona image. A failed picture never rolls back the applied version. */
// loadAssets sets the avatar before it awaits, so readers of the list ask this first.
function listingReady(avatarId) {
    return assetState.avatar === avatarId && !assetState.error && !assetState.loading;
}

// The folder's labels while the screen's listing is this persona's and has landed; else null, and
// versionsBindingAsset goes by the bound names as stored.
const listedLabels = avatarId => (listingReady(avatarId) ? assetLabels() : null);

async function runBoundImage(avatarId, versionId, force) {
    // This screen's listing when ready, saving a round trip.
    const known = listingReady(avatarId) ? assetState.list : null;
    const result = await runBoundImageWrite(avatarId, versionId, force, known);
    if (!result || result.skipped) return;
    // The shared writer redraws only the quick panel.
    scheduleDraw();
    if (result.ok) notifyBoundImageApplied(result);
    else notifyBoundImageFailure(result);
}

async function pickBoundAsset(versionId) {
    const s = guardWrite();
    if (!s) return;
    const startAvatar = targetAvatar;
    if (!listingReady(startAvatar)) {
        if (!(assetState.avatar === startAvatar && assetState.loading)) await loadAssets(startAvatar);
        else { notify('info', STRINGS.manager.assetLoading); return; }
        if (targetAvatar !== startAvatar) return;
        // A newer listing of the folder took over meanwhile and is still loading.
        if (assetState.loading) { notify('info', STRINGS.manager.assetLoading); return; }
    }
    if (assetState.error) { notify('warning', STRINGS.manager.assetListFailed(assetState.error)); return; }
    const pictures = visibleAssets().map(({ label, path }) => ({ label, image: path }));
    if (!pictures.length) { notify('info', STRINGS.manager.assetNoneForPersona); return; }
    const bound = findVersion(s.persona, versionId);
    const now = findAsset(assetState.list, boundAsset(bound), bindingIsExact(bound))?.label;
    const choice = await askChoice(STRINGS.manager.versionImagePick, pictures, now ?? '');
    if (!choice) return;
    const after = guardWrite(startAvatar);
    if (!after) return;
    const version = findVersion(after.persona, versionId);
    if (!version) { fail(STRINGS.manager.versionGone); return; }
    if (!bindAsset(version, choice, Date.now()) || !commit('image-bind', `${version.name ?? ''} / ${choice}`)) return;
    // On already, the version would not bring its picture until it was put on again.
    if (versionAlreadyApplied(after.persona, versionId)) void runBoundImage(startAvatar, versionId, false);
}

function clearBoundAsset(versionId) {
    const s = guardWrite();
    if (!s) return;
    const version = findVersion(s.persona, versionId);
    if (!version) { fail(STRINGS.manager.versionGone); return; }
    if (bindAsset(version, null, Date.now())) commit('image-bind', version.name ?? '');
}

// The picture block on an open version row (at most one is open).
function versionImageBlock(version, writable, reason) {
    const box = el('div', 'pm-manager-assetsel');
    const listingOk = listingReady(targetAvatar);
    const view = versionImageState(version, assetLabels(), listingOk);
    const framed = !!validCrop(version.avatarCrop);
    // The fold's own line has said which it is, unless there is more to say of it.
    const more = view.state === 'unknown' ? STRINGS.manager.versionImageUnknown(view.label) : view.state === 'ok' && framed ? STRINGS.manager.versionImageFramed(view.label) : '';
    if (more) box.append(el('div', 'pm-manager-value', more));
    const editing = framing?.mode === 'version' && framing.avatar === targetAvatar
        && framing.versionId === version.id && framing.label === boundAsset(version);
    if (view.state === 'ok' && editing) {
        box.append(framingEditor(writable, reason));
        return box;
    }
    if (view.state === 'ok') {
        const path = findAsset(assetState.list, view.label)?.path;
        if (path) box.append(lazyImg('pm-manager-targetimg', path));
    }
    // Why the picture buttons are disabled; a failed listing must not read as loading.
    const listingError = assetState.avatar === targetAvatar ? assetState.error : null;
    const deadReason = view.state === 'ok' ? reason
        : view.state === 'missing' ? STRINGS.manager.versionImageMissing(view.label)
            : listingError ? STRINGS.manager.assetListFailed(listingError)
                : STRINGS.manager.assetLoading;
    const pick = actionButton(STRINGS.manager.versionImagePickButton, () => pickBoundAsset(version.id), writable, '', reason);
    if (view.state === 'none') { box.append(actionsRow([pick])); return box; }
    box.append(actionsRow([
        pick,
        actionButton(STRINGS.manager.versionImageNow, () => runBoundImage(targetAvatar, version.id, true),
            writable && view.state === 'ok', '', deadReason),
        actionButton(STRINGS.manager.versionImageClear, () => clearBoundAsset(version.id), writable, '', reason),
        actionButton(STRINGS.manager.versionImageFrame, () => openFraming(version.id),
            writable && view.state === 'ok', '', deadReason),
    ]));
    return box;
}

/* Framing editor. 'version' mode stores a crop on a version's bound asset; 'upload' mode writes
   a just-picked file to the avatar with it. Module state, so a redraw rebuilds the editor where
   it was; dropFraming revokes the object URL. */
const FRAME_WIDTH = 240;
let framing = null;
// True while the editor's upload is in flight, so a second tap cannot send it twice.
let framingBusy = false;

function dropFraming() {
    // A picked file is shown through an object URL of its own.
    if (framing?.file) URL.revokeObjectURL(framing.path);
    framing = null;
}

// A picture picked for the screen's persona and not yet sent: the persona image or an asset
// upload. Dropped only after a question; an upload already sent carries on.
function pendingPick() {
    return !!framing?.file && framing.avatar === targetAvatar && !framingBusy;
}

// Asked before the editor is replaced by another picture; answers whether to go on with avatar
// still on screen.
async function mayReplacePick(avatar) {
    if (!pendingPick()) return true;
    return (await confirmOpen(STRINGS.manager.framingConfirmReplace)) && targetAvatar === avatar;
}

// The editor can open far from the tap, so it is scrolled into view once drawn.
function revealFraming() {
    if (typeof requestAnimationFrame !== 'function') return;
    requestAnimationFrame(() => requestAnimationFrame(() => {
        document.querySelector(`#${PANEL_ID} .pm-framing`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }));
}

function closeFraming() {
    dropFraming();
    gestureHeld = false;
    scheduleDraw();
}

async function openFraming(versionId) {
    if (closeAsked || !guardTarget()) return;
    const avatar = targetAvatar;
    // A picture picked for this persona and not yet sent would be dropped below; asked like every
    // other way of leaving it.
    if (!(await mayReplacePick(avatar))) return;
    const s = guardTarget();
    if (!s) return;
    const version = findVersion(s.persona, versionId);
    const label = boundAsset(version);
    const path = findAsset(assetState.list, label, bindingIsExact(version))?.path;
    if (!version || !label || !path) { fail(STRINGS.manager.versionGone); return; }
    frameListed({ mode: 'version', avatar, versionId, label, path }, version.avatarCrop);
}

// Opens the editor on a picture of the folder, measured fresh: the path carries the listing's
// freshness token.
function frameListed(opening, crop) {
    const probe = new Image();
    // An editor opened while the picture loaded is not replaced by it.
    const opened = framing;
    probe.onload = () => {
        const { naturalWidth: nw, naturalHeight: nh } = probe;
        if (targetAvatar !== opening.avatar || !nw || framing !== opened) return;
        dropFraming();
        framing = { ...opening, nw, nh, view: viewFromCrop(nw, nh, crop) };
        // The row it was opened from closes; a version's holds the editor.
        if (opening.mode === 'asset') closeRows();
        scheduleDraw();
        revealFraming();
    };
    probe.onerror = () => notify('error', STRINGS.manager.framingLoadFailed);
    probe.src = opening.path;
}

function framingEditor(writable, reason) {
    const state = framing;
    const box = el('div', 'pm-framing');
    if (state.mode === 'upload') box.append(el('div', 'pm-manager-picklabel', STRINGS.manager.framingUploadHead));
    if (state.mode.startsWith('asset')) box.append(el('div', 'pm-manager-picklabel', STRINGS.manager.framingAssetHead(state.name)));
    const frame = el('div', 'pm-framing-frame');
    frame.style.width = `${FRAME_WIDTH}px`;
    const img = el('img', 'pm-framing-img');
    img.src = state.path;
    img.alt = '';
    img.draggable = false;
    const square = el('div', 'pm-framing-square');
    square.setAttribute('aria-hidden', 'true');
    frame.append(img, square);

    const zoom = el('input', 'pm-framing-zoom');
    zoom.type = 'range';
    zoom.min = '1';
    zoom.max = String(MAX_FRAMING_ZOOM);
    zoom.step = '0.01';
    zoom.setAttribute('aria-label', STRINGS.manager.framingZoom);

    let frameRequest = 0;
    const paint = () => {
        frameRequest = 0;
        const placed = previewBox(state.nw, state.nh, state.view, FRAME_WIDTH);
        if (!placed) return;
        img.style.width = `${placed.width}px`;
        img.style.height = `${placed.height}px`;
        img.style.transform = `translate(${placed.left}px, ${placed.top}px)`;
        // Written even while the slider has focus, or a wheel zoom leaves it stale.
        zoom.value = String(state.view.zoom);
    };
    // Pointer moves arrive faster than frames on a phone; one style write per frame.
    const schedulePaint = () => { if (!frameRequest) frameRequest = requestAnimationFrame(paint); };
    const setView = next => {
        state.view = clampView(state.nw, state.nh, next) ?? state.view;
        schedulePaint();
    };
    paint();

    zoom.addEventListener('input', () => setView({ ...state.view, zoom: Number(zoom.value) }));

    // One finger drags, two pinch, a wheel zooms, in the picture's own fractions.
    const pointers = new Map();
    const spread = () => {
        const [a, b] = [...pointers.values()];
        return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const middle = () => {
        const all = [...pointers.values()];
        return { x: all.reduce((n, p) => n + p.x, 0) / all.length, y: all.reduce((n, p) => n + p.y, 0) / all.length };
    };
    let last = null;
    if (writable) {
        frame.addEventListener('pointerdown', e => {
            gestureHeld = true;
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            // Keeps moves coming outside the frame; throws for a pointer no longer down.
            try { frame.setPointerCapture?.(e.pointerId); } catch { /* moves still arrive inside the frame */ }
            last = { mid: middle(), spread: pointers.size > 1 ? spread() : 0 };
            e.preventDefault();
        });
        frame.addEventListener('pointermove', e => {
            if (!pointers.has(e.pointerId) || !last) return;
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const mid = middle();
            const placed = previewBox(state.nw, state.nh, state.view, FRAME_WIDTH);
            if (!placed) return;
            const next = { ...state.view };
            // Picture pixels per screen pixel, so the picture follows the finger at any zoom.
            next.cx -= (mid.x - last.mid.x) / placed.scale / state.nw;
            next.cy -= (mid.y - last.mid.y) / placed.scale / state.nh;
            if (pointers.size > 1) {
                const now = spread();
                if (last.spread > 0 && now > 0) next.zoom *= now / last.spread;
                last.spread = now;
            }
            last.mid = mid;
            setView(next);
        });
        const lift = e => {
            pointers.delete(e.pointerId);
            last = pointers.size ? { mid: middle(), spread: pointers.size > 1 ? spread() : 0 } : null;
            if (!pointers.size) { gestureHeld = false; releaseGestureDraw(); }
        };
        frame.addEventListener('pointerup', lift);
        frame.addEventListener('pointercancel', lift);
        // A frame taken out of the document loses its capture and hears no up.
        frame.addEventListener('lostpointercapture', lift);
        // In proportion to deltaY, since a touchpad sends many small deltas.
        frame.addEventListener('wheel', e => {
            e.preventDefault();
            setView({ ...state.view, zoom: state.view.zoom * Math.exp(-e.deltaY * 0.002) });
        }, { passive: false });
    } else {
        zoom.disabled = true;
    }

    box.append(frame, zoom);
    box.append(el('div', 'pm-manager-hint', STRINGS.manager.framingHint));
    box.append(el('div', 'pm-manager-hint', STRINGS.manager.framingGuide));
    const reset = actionButton(STRINGS.manager.framingReset, () => setView({ zoom: 1, cx: 0.5, cy: 0.5 }), writable, '', reason);
    // Not while uploading: closing does not stop the upload.
    const cancel = actionButton(STRINGS.common.cancel, () => closeFraming(), !framingBusy, '',
        framingBusy ? STRINGS.manager.framingUploading : '');
    if (state.mode === 'version') {
        box.append(actionsRow([actionButton(STRINGS.common.save, () => saveFraming(), writable, '', reason), reset, cancel]));
        return box;
    }
    const send = state.mode === 'upload' ? saveUploadFraming : saveAssetFraming;
    const sendButton = (label, cropped) => actionButton(label, () => send(cropped), writable && !framingBusy, '',
        framingBusy ? STRINGS.manager.framingUploading : reason);
    box.append(actionsRow([
        sendButton(STRINGS.manager.framingApply, true),
        // Whole only for a picked file: one already in the folder is whole as it is.
        ...(state.file ? [sendButton(STRINGS.manager.framingWhole, false)] : []),
        reset, cancel,
    ]));
    return box;
}

/* Asset pictures, placed like the persona's own. The sprite endpoint takes no crop, so the cut
   is made here on a canvas and the result goes up under the file's own name. A new upload can
   also go up whole; a picture already in the folder is replaced by its cut, after a question,
   as the original is not kept. Formats a canvas cannot write back (GIF and others) go up whole. */
async function frameAssetUpload(file) {
    const s = guardTarget();
    if (!s || refusedWrite(s)) return;
    if (framingBusy) { notify('info', STRINGS.manager.framingUploading); return; }
    const startAvatar = targetAvatar;
    const type = cropTypeOf(file?.name);
    const size = type ? await imageSize(file) : null;
    if (!guardTarget(startAvatar)) return;
    if (!size) { uploadAssets([file]); return; }
    if (!(await mayReplacePick(startAvatar))) return;
    dropFraming();
    framing = {
        mode: 'asset-upload', avatar: startAvatar, file, name: file.name, type,
        path: URL.createObjectURL(file),
        nw: size.width, nh: size.height, view: viewFromCrop(size.width, size.height, null),
    };
    scheduleDraw();
    revealFraming();
}

async function openAssetFraming(item) {
    if (closeAsked || !guardTarget()) return;
    const avatar = targetAvatar;
    const name = fileNameOfPath(item.path);
    const type = cropTypeOf(name);
    if (!name || !type) { notify('info', STRINGS.manager.framingTypeUnsupported); return; }
    if (!(await mayReplacePick(avatar))) return;
    frameListed({ mode: 'asset', avatar, label: item.label, name, type, path: item.path }, null);
}

async function saveAssetFraming(cropped) {
    const state = framing;
    if (!state || !state.mode.startsWith('asset') || framingBusy) return;
    if (!guardTarget(state.avatar)) return;
    if (state.mode === 'asset') {
        if (!(await askConfirm(STRINGS.manager.confirmCropAsset(state.label)))) return;
        if (framing !== state || !guardTarget(state.avatar)) return;
    }
    framingBusy = true;
    scheduleDraw();
    try {
        let file = state.file ?? null;
        if (cropped || !file) {
            const source = file ?? await fetchBlob(state.path);
            const crop = cropPixels(cropFromView(state.nw, state.nh, state.view), state.nw, state.nh);
            file = await cropImageFile(source, crop, state.name, state.type);
        }
        if (!file) { notify('error', STRINGS.manager.framingCropFailed); return; }
        // Says its own result and lists the folder again. Into this editor's persona only: the
        // screen may have moved on while the picture was cut. Nothing sent (a run already going,
        // the file refused) keeps the editor and its placement.
        const sent = await uploadAssets([file], state.avatar, state.mode === 'asset');
        if (sent && cropped) dropCropsOn(state.avatar, labelOf(state.name));
        if (sent && framing === state) dropFraming();
    } catch (e) {
        console.warn(`[${MODULE_NAME}] asset crop failed`, e);
        notify('error', STRINGS.manager.framingCropFailed);
    } finally {
        framingBusy = false;
        gestureHeld = false;
        scheduleDraw();
    }
}

/* A file replaced by a cut: the versions placing their picture on it held fractions of the old
   picture, and the next apply would cut the new one again. */
function dropCropsOn(avatar, label) {
    const persona = writableRecord(avatar);
    const placed = versionsBindingAsset(persona, label, listedLabels(avatar)).filter(version => version.avatarCrop);
    if (!placed.length) return;
    for (const version of placed) version.avatarCrop = null;
    saveSettings();
}

// Stores the crop on the version; rewrites the avatar now only if that version is active.
function saveFraming() {
    const state = framing;
    if (state?.mode !== 'version') return;
    const s = guardWrite(state.avatar);
    if (!s) return;
    const version = findVersion(s.persona, state.versionId);
    if (!version || boundAsset(version) !== state.label) { notify('error', STRINGS.manager.versionGone); closeFraming(); return; }
    version.avatarCrop = cropFromView(state.nw, state.nh, state.view);
    version.updatedAt = Date.now();
    dropFraming();
    if (!commit('image-crop', version.name ?? '')) return;
    if (s.persona.activeVersionId === version.id) void runBoundImage(state.avatar, version.id, false);
    else notify('info', STRINGS.manager.framingSavedLater);
}

// Uploads the picked file, cropped or whole; the editor stays open until the server answers.
async function saveUploadFraming(cropped) {
    const state = framing;
    if (state?.mode !== 'upload' || framingBusy) return;
    if (!guardTarget(state.avatar)) return;
    const crop = cropped ? cropPixels(cropFromView(state.nw, state.nh, state.view), state.nw, state.nh) : null;
    framingBusy = true;
    scheduleDraw();
    let ok = false;
    try {
        ok = await uploadTargetImage(state.avatar, state.file, crop);
    } finally {
        framingBusy = false;
    }
    if (ok && framing === state) closeFraming();
    else scheduleDraw();
}

/* Duplicate as a new persona. SillyTavern owns persona creation, so the command runs and the
   result is found by diffing the personas map: exactly one new key is the copy. */
const DUPLICATE_COMMANDS = Object.freeze(['persona-duplicate']);

// The screen reset that duplicate, create and copy all end on.
function landOnPersona(avatar) {
    pickerMode = 'target';
    // Before the target moves: the draft belongs to the persona being left.
    stashDraft();
    dropFraming();
    moveTarget(avatar);
    if (managerTab === 'history') enterHistory();
}

// The working copies readyToMint asked about go as the mint begins, so any there when it ends were
// begun meanwhile (landAfterMint).
function dropAgreedWork() {
    if (!hasWorkingCopies()) return;
    dropFraming();
    resetRevise();
    resetFullText();
}

// Onto the persona just made, which the user will edit next, unless the screen moved on during the
// mint, work begun meanwhile is kept nowhere else, a question waits for its answer, or a text field is
// being typed in: what is typed, answered or tapped there belongs to the persona it shows. After
// a press under way, whose tap belongs to that screen as well.
function landAfterMint(startAvatar, destAvatar) {
    afterGesture(() => {
        const field = document.activeElement;
        const typing = !!field && isTextEntry(field) && !!document.getElementById(PANEL_ID)?.contains(field);
        if (targetAvatar !== startAvatar || typing || questionUp() || hasWorkingCopies()) return;
        landOnPersona(destAvatar);
        scheduleDraw();
    });
}

// Runs a command that makes a persona (a duplicate or a create, given whole) and answers the one
// new personas key, or null after saying why.
async function mintPersona(commandText, manyFoundMessage) {
    const before = new Set(Object.keys(freshContext()?.powerUserSettings?.personas ?? {}));
    // As long as an upload may take: the picture goes up on the way, and a refusal can come late.
    let done = false;
    try {
        done = !!await within(UPLOAD_TIMEOUT_MS, Promise.resolve(runCommand(commandText)).then(() => true));
    } catch (e) {
        console.warn(`[${MODULE_NAME}] ${commandText.split(' ')[0]} failed`, e);
    }
    // Polled: SillyTavern finishes after the command resolves.
    const added = [];
    await waitFor(() => {
        added.length = 0;
        for (const key of Object.keys(freshContext()?.powerUserSettings?.personas ?? {})) {
            if (!before.has(key)) added.push(key);
        }
        return added.length > 0;
    }, undefined, CREATE_WAIT_TURNS);
    if (!added.length) { notify('error', STRINGS.manager.duplicateNotFound); scheduleDraw(); return null; }
    if (added.length > 1) { notify('warning', manyFoundMessage); scheduleDraw(); return null; }
    // Cut off after the picture was stored, all of it is there.
    if (!done && !(await personaFiles())?.includes(added[0])) {
        /* SillyTavern puts the persona in its list first and stores its picture after (personas.js
           duplicatePersona, createPersonaCallback). With the picture refused, by the server or for a #
           in the source's file name, what is left is a name without a file, which SillyTavern neither
           shows nor can delete. */
        const power = freshContext().powerUserSettings;
        delete power.personas[added[0]];
        delete power.persona_descriptions?.[added[0]];
        saveSettings();
        notify('error', STRINGS.manager.mintPictureFailed);
        scheduleDraw();
        return null;
    }
    return added[0];
}

// The checks both ways of minting a persona start with; answers the source, the first command
// found trying lists in order, and the list it came from.
async function readyToMint(noCommandMessage, ...lists) {
    if (!(await confirmDropWorking())) return null;
    const s = guardTarget();
    if (!s || refusedWrite(s)) return null;
    const commands = freshContext()?.SlashCommandParser?.commands;
    for (const list of lists) {
        const command = pickPersonaCommand(commands, list);
        if (command) return { startAvatar: targetAvatar, command, list };
    }
    notify('error', noCommandMessage);
    return null;
}

// The command copying avatar's persona, or null. SillyTavern's /persona-duplicate (1.18.0 and
// later) copies the persona in use unless persona= names another, and has no other way to name
// it. A file name a command cannot name (commandSafeKey, keyShadowed) is copied only while in use.
function duplicateCommandFor(command, avatar) {
    const active = getState()?.avatar ?? null;
    const personas = freshContext()?.powerUserSettings?.personas ?? {};
    if (commandSafeKey(avatar) && !keyShadowed(avatar, personas, active)) return `/${command} persona=${commandArg(avatar)}`;
    return active === avatar ? `/${command}` : null;
}

// Says so and answers true when a persona has the name already.
function nameTaken(name) {
    const taken = Object.values(freshContext()?.powerUserSettings?.personas ?? {}).includes(name);
    if (taken) notify('error', STRINGS.manager.createNameTaken(name));
    return taken;
}

function duplicateTargetPersona() {
    return runBusy('mint', 'duplicate', started => duplicateTargetPersonaNow(started));
}

/* A persona duplicated by SillyTavern itself, in its persona panel or by command (index.js, PERSONA_CREATED
   names the source): it takes a copy of the source's record, as a duplicate made here does. Without one it
   had only the flat description, its items and versions left behind. Not while this screen makes a
   persona, which copies on its own, and never over a record. SillyTavern copied the description as it
   stood, so the copy's text is as far from its items as the source's. */
export function followDuplicate(created) {
    const source = created?.duplicatedFromAvatarId;
    const dest = created?.avatarId;
    if (typeof source !== 'string' || typeof dest !== 'string' || isBusy('mint')) return;
    const ctx = freshContext();
    const root = getRoot();
    const personas = ctx?.powerUserSettings?.personas ?? {};
    if (!root || root.readOnly || !Object.hasOwn(personas, dest) || getPersona(root, dest)) return;
    const from = getPersona(root, source);
    const copy = from ? copyPersonaOnto(root, source, dest, ctx.uuidv4, Date.now(), STRINGS.manager.copyLogDetail(personas[source] ?? source)) : null;
    if (!copy) return;
    if (archivedDescription(dest) === archivedDescription(source)) {
        for (const key of BASELINE_KEYS) if (typeof from[key] === 'string') copy[key] = from[key];
    }
    saveSettings();
    notify('info', STRINGS.manager.duplicateFollowed(personas[dest] ?? dest));
}

async function duplicateTargetPersonaNow(started) {
    const ready = await readyToMint(STRINGS.manager.duplicateNoCommand, DUPLICATE_COMMANDS);
    if (!ready) return;
    const { startAvatar, command } = ready;
    if (!duplicateCommandFor(command, startAvatar)) { notify('error', STRINGS.manager.duplicateUnsafeKey); return; }
    const personas = freshContext()?.powerUserSettings?.personas ?? {};
    const label = personas[startAvatar] ?? startAvatar;
    // The name is the question: a copy came with its source's name, to be found and renamed, and until then no save of
    // either was possible.
    const taken = Object.values(personas);
    let offered = STRINGS.common.copySuffix(label);
    for (let n = 2; taken.includes(offered); n += 1) offered = `${STRINGS.common.copySuffix(label)} ${n}`;
    const name = await askName(STRINGS.manager.duplicateNamePrompt(label), offered);
    if (!name || !guardTarget(startAvatar)) return;
    if (nameTaken(name)) return;
    // Again after the question: whether the persona is in use can change meanwhile.
    const commandText = duplicateCommandFor(command, startAvatar);
    if (!commandText) { notify('error', STRINGS.manager.duplicateUnsafeKey); return; }
    dropAgreedWork();
    started();
    const destAvatar = await mintPersona(commandText, STRINGS.manager.duplicateManyFound);
    if (!destAvatar) return;
    // Before the save below, which is refused while two personas share a name.
    const named = await applyPersonaName(destAvatar, name, { toChat: false });
    // SillyTavern made the persona; the composition is ours, via the picker's copy. Not
    // guardTarget: the copy exists whatever the screen moved to meanwhile, and left without a
    // record it would keep only SillyTavern's flat description.
    const root = getRoot();
    const copy = root && !root.readOnly ? copyPersonaOnto(root, startAvatar, destAvatar,
        freshContext()?.uuidv4, Date.now(), STRINGS.manager.copyLogDetail(label)) : null;
    // A refusal is reported, not rolled back: the persona exists either way. outside 'discard':
    // SillyTavern's copied description is no outside edit to keep.
    const composed = copy ? saveAndComposeFor(destAvatar, { outside: 'discard' }) : null;
    saveSettings();
    const newName = freshContext()?.powerUserSettings?.personas?.[destAvatar] ?? destAvatar;
    landAfterMint(startAvatar, destAvatar);
    if (copy && !composed) notify('warning', refusalMessage(destAvatar));
    else if (!named?.ok) notify('warning', STRINGS.manager.createRenameFailed(newName));
    else notify('info', STRINGS.manager.duplicateDone(newName));
    scheduleDraw();
}

/* New persona: SillyTavern's /persona-create (1.18.0 and later) makes it under its name with the
   default picture and an empty description, without switching to it. A build with only the
   duplicate command mints it by duplicating the screen's persona instead, renamed first
   (saveAndComposeFor refuses while two personas share a name) and keeping that persona's picture,
   which its question says. Either way it gets a blank default composition. */
const CREATE_COMMANDS = Object.freeze(['persona-create']);

function createTargetPersona() {
    return runBusy('mint', 'create', started => createTargetPersonaNow(started));
}

async function createTargetPersonaNow(started) {
    const ready = await readyToMint(STRINGS.manager.createNoCommand, CREATE_COMMANDS, DUPLICATE_COMMANDS);
    if (!ready) return;
    const { startAvatar } = ready;
    const create = ready.list === CREATE_COMMANDS ? ready.command : null;
    const duplicate = create ? null : ready.command;
    // The name typed is the answer: what is made says so over the box.
    const name = await askName(create ? STRINGS.manager.createNamePrompt : STRINGS.manager.createNamePromptCopied, '');
    if (!name || !guardTarget(startAvatar)) return;
    // Checked before anything is minted.
    if (nameTaken(name)) return;
    // The create command would store another name; a duplicate is renamed without a command.
    if (create && !commandSafeText(name)) { notify('error', STRINGS.manager.createNameMacro); return; }
    const commandText = create ? `/${create} name=${commandArg(name)} select=false` : duplicateCommandFor(duplicate, startAvatar);
    if (!commandText) { notify('error', STRINGS.manager.createUnsafeKey); return; }
    dropAgreedWork();
    started();
    const destAvatar = await mintPersona(commandText, STRINGS.manager.createManyFound);
    if (!destAvatar) return;
    // A created persona has its name already. A duplicate is renamed, list scope only; a refusal
    // is not rolled back, and the toast names what the persona got.
    const renamed = create ? { ok: true } : await applyPersonaName(destAvatar, name, { toChat: false });
    // Not guardTarget: the new persona exists, whatever happened to the source meanwhile.
    const root = getRoot();
    const seeded = !!root && !root.readOnly;
    let composed = null;
    if (seeded) {
        // The birth log line keeps the pruner off this all-empty entry.
        const persona = ensurePersona(root, destAvatar, freshContext()?.uuidv4);
        addLog(persona, 'persona-create', name, Date.now());
        composed = saveAndComposeFor(destAvatar, { outside: 'discard' });
    }
    saveSettings();
    landAfterMint(startAvatar, destAvatar);
    if (!seeded || !composed) {
        // The persona exists but still carries the copied description.
        notify('warning', refusalMessage(destAvatar));
    } else if (renamed?.ok) {
        notify('info', STRINGS.manager.createDone(name));
    } else {
        const stName = freshContext()?.powerUserSettings?.personas?.[destAvatar] ?? destAvatar;
        notify('warning', STRINGS.manager.createRenameFailed(stName));
    }
    scheduleDraw();
}

// Copy onto a persona SillyTavern already lists, chosen in the picker; our record for it is replaced.
function openCopyPicker() {
    const s = guardTarget();
    if (!s || refusedWrite(s)) return;
    stashDraft();
    pickerMode = 'copy';
    pickerOpen = true;
    showPickerSearch();
    closeRows();
    scheduleDraw();
}

function closeCopyPicker() {
    pickerMode = 'target';
    pickerOpen = false;
    scheduleDraw();
}

async function copyOnto(destAvatar) {
    if (!(await confirmDropWorking())) return;
    const s = guardTarget();
    if (!s || refusedWrite(s)) return;
    const startAvatar = targetAvatar;
    if (destAvatar === startAvatar) { notify('info', STRINGS.manager.copySameTarget); return; }
    const personas = freshContext()?.powerUserSettings?.personas ?? {};
    if (!Object.hasOwn(personas, destAvatar)) { notify('error', STRINGS.manager.refusalUnknownPersona); return; }
    const fromName = personas[startAvatar] ?? startAvatar;
    const toName = personas[destAvatar] ?? destAvatar;
    if (!(await askConfirm(STRINGS.manager.copyConfirm(fromName, toName)))) return;
    const after = guardTarget(startAvatar);
    if (!after) return;
    replaceRecord(after.root, destAvatar, STRINGS.manager.copyOpen, STRINGS.manager.copyDone(toName),
        () => copyPersonaOnto(after.root, startAvatar, destAvatar, freshContext()?.uuidv4, Date.now(), STRINGS.manager.copyLogDetail(fromName)));
}

/* A copy of another persona, or a file's record, in the place of destAvatar's. put() installs the new
   record and answers it; the one replaced can be brought back until anything else is saved. */
function replaceRecord(root, destAvatar, label, done, put) {
    // Kept to put the destination back if saveAndComposeFor refuses.
    const previous = root.personas?.[destAvatar] ?? null;
    const before = previous ? JSON.stringify(previous) : null;
    const copy = put();
    if (!copy) { fail(STRINGS.manager.copyFailed); return; }
    const edited = (!previous || hasDiverged(freshContext(), destAvatar, previous))
        && !sameText(compose(copy).text, archivedDescription(destAvatar));
    // The question named the destination's data as replaced, so its text goes too. One no record of ours
    // held (a persona not managed, an edit made in SillyTavern and not yet taken in) is kept as a choice.
    const result = asBefore(destAvatar, () => {
        const saved = saveAndComposeFor(destAvatar, { outside: edited ? 'keep' : 'discard', force: true });
        if (!saved) {
            if (previous) root.personas[destAvatar] = previous;
            else delete root.personas[destAvatar];
        }
        return saved;
    });
    if (!result) {
        notify('error', refusalMessage(destAvatar));
        scheduleDraw();
        return;
    }
    // Of the record just replaced, whose items are gone.
    clearCombo(destAvatar);
    clearUndo(destAvatar);
    saveSettings();
    landOnPersona(destAvatar);
    const kept = result.keptOutside;
    if (before) armUndo(destAvatar, label, withKeptOnly(before, kept), undoShape(copy), 'replace');
    if (kept) notify('warning', STRINGS.common.outsideKept(kept.section));
    notify('info', done);
    // The active persona's screens outside this one, and the state they read.
    refresh();
    document.dispatchEvent(new CustomEvent('pm:changed'));
    scheduleDraw();
}

function exportTarget() {
    const s = targetState();
    if (!s?.persona) return;
    const name = freshContext()?.powerUserSettings?.personas?.[s.avatar] ?? '';
    // A file name keeps no character a file system refuses.
    const file = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'persona';
    if (downloadFile(`persona-${file}-${fileStamp()}.json`, serializePersona(s.persona, s.avatar, name))) {
        notify('info', STRINGS.manager.personaExported);
    }
}

async function importTarget(file) {
    const avatar = targetAvatar;
    const text = await readPickedFile(file);
    if (text === null) return;
    // Read before the question, so a confirmation never ends in a refusal.
    const read = parsePersonaFile(text, avatar, getPersona(getRoot(), avatar));
    if (!read.ok) { notify('error', read.message); return; }
    if (targetAvatar !== avatar || !(await confirmDropWorking(STRINGS.manager.framingConfirmImport))) return;
    const name = freshContext()?.powerUserSettings?.personas?.[avatar] ?? avatar;
    const managed = !!getPersona(getRoot(), avatar);
    if (!(await askConfirm(managed ? STRINGS.manager.personaImportConfirm(name) : STRINGS.manager.personaImportFresh(name)))) return;
    const s = guardWrite(avatar, true);
    if (!s) return;
    // Unsaved typing stays a draft (landOnPersona): the persona's own file brings back the choice it is for, and
    // the item says so.
    replaceRecord(s.root, avatar, STRINGS.manager.personaImport, STRINGS.manager.personaImported(name),
        () => importPersonaOnto(s.root, avatar, read, freshContext()?.uuidv4, Date.now(), read.name));
}

function composeTab(s, writable, reason) {
    const box = el('div', 'pm-manager-tabbody');
    const persona = s.persona;
    if (!persona) return box;

    if (fullActive) {
        followBodies(persona);
        box.append(fullTextScreen(s, writable, reason));
        return box;
    }

    // The body editor opens inside its item's row (sectionBlock); a body that is gone closes it.
    if (openVariant && !openBody(persona)) {
        openVariant = null;
        editorDirty = false;
    }

    /* Everything that acts on the whole list sits in the top row, so no number of items pushes
       it out of reach. [설정] shows the persona's setting rows right under the row; they also
       show while one of them is open. */
    const settingsShown = composeSettingsOpen || toolsOpen || headingOpen || tagsOpen || placementOpen;
    const settingsButton = actionButton(STRINGS.manager.composeSettings, () => {
        composeSettingsOpen = !settingsShown;
        if (settingsShown) {
            toolsOpen = false;
            headingOpen = false;
            tagsOpen = false;
            placementOpen = false;
        }
        scheduleDraw();
    }, true);
    // Filled while on, as the manager's other toggles are: the label stays the same.
    settingsButton.setAttribute('aria-pressed', settingsShown ? 'true' : 'false');
    settingsButton.classList.toggle('pm-manager-primary', settingsShown);
    settingsButton.setAttribute('aria-label', STRINGS.manager.composeSettingsAria);
    box.append(actionsRow(itemSelecting ? [listSearchButton('compose')] : [
        listSearchButton('compose'),
        actionButton(STRINGS.manager.fullTextOpen, () => openFullText(), true),
        actionButton(STRINGS.manager.addItem, () => addSection(), writable, '', reason),
        settingsButton,
    ]));
    // A joined text is no item's, so no row below carries its mark.
    if (peekDraft(targetAvatar) !== null) box.append(noteOf(STRINGS.manager.fullTextWaiting));
    if (lists.compose.open) box.append(listSearchRow('compose'));
    // Not while items are being picked: the select bar and the list take the place under the row.
    if (settingsShown && !itemSelecting) {
        box.append(itemToolsBox(writable, reason));
        box.append(headingFormatBox(persona, writable, reason));
        box.append(tagsBox(persona, writable, reason));
        box.append(placementBox(s, writable, reason));
    }
    // Always there, each as its folded title line: the persona's own name and picture, and its
    // names by language.
    // Nor over a search, whose results come first.
    if (!itemSelecting && !lists.compose.open) {
        const live = freshContext();
        box.append(personaBox(live, s, writable, reason));
        box.append(localNamesBox(live, s, writable, reason));
    }
    if (itemSelecting) box.append(itemSelectActions(persona, writable, reason));

    const list = el('div');
    list.dataset.pmList = 'compose';
    fillComposeList(list, s, writable, reason);
    box.append(list);
    return box;
}

// One-off tools for the item list, each with what it does written under it (a touch screen shows
// no tooltip).
function itemToolsBox(writable, reason) {
    const box = foldBox('pm-manager-fold pm-manager-foldfirst', STRINGS.manager.itemToolsHead, STRINGS.manager.itemToolsSummary, toolsOpen,
        () => { toolsOpen = !toolsOpen; scheduleDraw(); });
    if (!toolsOpen) return box;
    const tools = el('div', 'pm-manager-stack pm-manager-tools');
    const add = (btn, note) => {
        tools.append(btn, el('div', 'pm-manager-hint pm-manager-hint-left', note));
    };
    add(actionButton(STRINGS.manager.fillDefaults, () => doFillDefaults(), writable), STRINGS.manager.fillDefaultsTitle);
    add(actionButton(STRINGS.manager.resplit, () => doResplit(), writable), STRINGS.manager.resplitTitle);
    add(actionButton(STRINGS.manager.ownSplit, () => doOwnSplit(), writable), STRINGS.manager.ownSplitTitle);
    add(itemSelectButton(), STRINGS.manager.itemSelectTitle);
    box.append(tools);
    // The reason once for the block.
    if (!writable && reason) box.append(el('div', 'pm-manager-hint', reason));
    return box;
}

// The title format, folded: the closed line names the format in use.
function headingFormatBox(persona, writable, reason) {
    const current = persona.headingFormat === 'own' && validTemplate(persona.headingTemplate)
        ? STRINGS.manager.headingFormatOwn(persona.headingTemplate.open)
        : (STRINGS.manager.headingFormatNames[persona.headingFormat] ?? STRINGS.manager.headingFormatNames.none);
    const box = foldBox('pm-manager-fold', STRINGS.manager.headingFormatLabel, current, headingOpen,
        () => { headingOpen = !headingOpen; scheduleDraw(); });
    if (headingOpen) box.append(headingFormatRow(persona, writable, reason));
    return box;
}

function tagsBox(persona, writable, reason) {
    const { tags } = persona;
    const box = foldBox('pm-manager-fold', STRINGS.manager.personaTagsHead,
        tags.length ? tags.join(', ') : STRINGS.common.none, tagsOpen,
        () => { tagsOpen = !tagsOpen; scheduleDraw(); });
    if (tagsOpen) box.append(tagChipsRow(tags, writable, reason, '', p => p));
    return box;
}

// Changing this rewrites the prompt, so it goes through commit.
function headingFormatRow(persona, writable, reason) {
    const row = el('div', 'pm-row pm-manager-headingrow');
    // The description's own title style is offered only to a persona that has one.
    const formats = validTemplate(persona.headingTemplate) ? [...HEADING_FORMATS, 'own'] : [...HEADING_FORMATS];
    const formatName = key => (key === 'own'
        ? STRINGS.manager.headingFormatOwn(persona.headingTemplate.open)
        : STRINGS.manager.headingFormatNames[key]);
    const select = selectOf('pm-manager-select', formats.map(key => [key, formatName(key)]),
        formats.includes(persona.headingFormat) ? persona.headingFormat : 'none', wanted => {
            if (!formats.includes(wanted)) return;
            const after = guardWrite();
            if (!after) return;
            after.persona.headingFormat = wanted;
            commit('heading-format', formatName(wanted));
        });
    select.disabled = !writable;
    select.setAttribute('aria-label', STRINGS.manager.headingFormatAria);
    row.append(select);
    const box = el('div', 'pm-manager-headingfold');
    box.append(row);
    box.append(noteOf(STRINGS.manager.headingFormatHint));
    if (!writable && reason) box.append(el('div', 'pm-manager-hint', reason));
    return box;
}

/* Versions tab */

// Repairs a dead slot where it is reported; the no-pick option stays selected, as that is the
// slot's real state.
function deadPickSelect(persona, version, row, writable) {
    const options = [['', NO_PICK_LABEL], ...(persona.variants?.[row.sectionId] ?? []).map(variant => [variant.id, variant.label ?? ''])];
    const select = selectOf('pm-manager-select', options, '', value => {
        if (value) setVersionPick(version.id, row.sectionId, value);
    });
    select.disabled = !writable;
    select.setAttribute('aria-label', STRINGS.manager.pickChoiceAria(row.sectionName));
    return select;
}

// A slot's choice, changed in place (setVersionPick); offered where the item has another to pick.
function versionPickSelect(persona, version, row, writable) {
    const variants = persona.variants?.[row.sectionId] ?? [];
    const current = version.picks?.[row.sectionId] ?? '';
    const select = selectOf('pm-manager-select', variants.map(variant => [variant.id, variant.label ?? '']), current, value => {
        if (value && value !== current) setVersionPick(version.id, row.sectionId, value);
    });
    select.disabled = !writable;
    select.setAttribute('aria-label', STRINGS.manager.pickChoiceAria(row.sectionName));
    return select;
}

// Picks naming something deleted would drop that item, so the button points at the repair.
function applyButton(persona, version, writable, reason) {
    const applicable = versionApplicable(persona, version.id);
    return actionButton(STRINGS.common.apply, () => {
        if (Date.now() - versionToolAt >= VERSION_TOOL_SETTLE_MS) applyVersion(version);
    }, writable && applicable, '', applicable ? reason : STRINGS.manager.versionNotApplicableReason);
}

// Name, combination summary and apply; details, repairs and other actions open below.
function versionRow(persona, version, writable, reason) {
    const key = rowKey('version', version.id);
    const open = expandedRow === key;
    const box = el('div', `pm-manager-version${open ? ' pm-manager-rowopen' : ''}`);
    box.dataset.pmVersion = version.id;
    registerRow(key, box, () => versionRow(persona, version, writable, reason), { persona });
    // Ends of the whole list, not the filtered page.
    const atTop = persona.versions[0] === version;
    const atEnd = persona.versions.at(-1) === version;
    const tool = run => () => { versionToolAt = Date.now(); run(); };

    const head = rowHead();
    // In words, not a thumbnail, so a page of rows fetches no pictures.
    const marks = [
        boundAsset(version) && STRINGS.manager.versionImageMark,
        persona.defaultVersionId === version.id && STRINGS.manager.defaultVersionMark,
        linkedCharacters(version).length > 0 && STRINGS.manager.linkHead,
    ].filter(Boolean).join(STRINGS.common.dotSeparator);
    head.append(rowName(key, [
        markedText('pm-manager-name', version.name ?? '', listQuery('versions')),
        ...(version.id === persona.activeVersionId ? [checkMark(true)] : []),
        ...(marks ? [el('span', 'pm-manager-count', marks)] : []),
    ], versionSummaryLine(persona, version)));
    head.append(actionsRow([applyButton(persona, version, writable, reason)]));
    head.append(moreButton(key));
    box.append(head);
    if (!open) return box;

    const picks = el('div', 'pm-manager-picks');
    for (const row of versionChoices(persona, version)) {
        const line = el('div', `pm-manager-pick${row.dead ? ' pm-manager-dead' : ''}`);
        line.append(el('span', 'pm-manager-pickname', row.sectionName));
        if (row.dead) line.append(deadPickSelect(persona, version, row, writable));
        else line.append(versionPickSelect(persona, version, row, writable));
        picks.append(line);
    }
    if (!persona.sections.length) picks.append(noteOf(STRINGS.manager.noItemsInVersion));
    /* The buttons used on a version sit right under its name; its picture, assets and tags, set
       once and rarely again, are a line each until opened; the delete stays last, apart. The row
       used to run about 700px with the buttons at its end. */
    // Reads only, so it stays on for a read-only root.
    const comparing = compareVersion === version.id;
    const compareButton = actionButton(STRINGS.manager.compareOpen, () => toggleCompare(version.id), true);
    compareButton.setAttribute('aria-pressed', comparing ? 'true' : 'false');
    compareButton.classList.toggle('pm-manager-primary', comparing);
    const drawer = expansionOf([
        actionButton(STRINGS.common.rename, () => versions.rename(version.id), writable, '', reason),
        actionButton(STRINGS.common.duplicate, tool(() => versions.duplicate(version.id)), writable, '', reason),
        actionButton(STRINGS.manager.overwrite, () => versions.overwrite(version.id), writable, STRINGS.manager.overwriteTitle, reason),
        actionButton(STRINGS.manager.moveUp, tool(() => versions.move(version.id, -1)), writable && !atTop, '', atTop ? '' : reason),
        actionButton(STRINGS.manager.moveDown, tool(() => versions.move(version.id, 1)), writable && !atEnd, '', atEnd ? '' : reason),
        compareButton,
    ]);
    // Right under its button.
    if (comparing) drawer.append(versionCompareBlock(persona, version, writable, reason));
    box.append(drawer);
    if (picks.childElementCount) box.append(picks);

    const imageState = versionImageState(version, assetLabels(), listingReady(targetAvatar));
    // A picture being placed keeps its block open, on versionImageBlock's own terms for drawing
    // the editor: a binding changed or a file gone meanwhile leaves the block free to fold.
    const placing = imageState.state === 'ok' && framing?.mode === 'version' && framing.avatar === targetAvatar
        && framing.versionId === version.id && framing.label === boundAsset(version);
    const imageSummary = { none: STRINGS.manager.versionImageNone, missing: STRINGS.manager.versionImageMissing(imageState.label) }[imageState.state]
        ?? imageState.label;
    box.append(versionPart(version, 'image', STRINGS.manager.versionImageHead, imageSummary,
        () => versionImageBlock(version, writable, reason), placing));
    box.append(versionPart(version, 'assets', STRINGS.manager.tabs.assets, assetSelectionCount(version),
        () => versionAssetBlock(version, writable, reason)));
    const { tags } = version;
    box.append(versionPart(version, 'tags', STRINGS.manager.personaTagsHead,
        tags.length ? tags.join(', ') : STRINGS.common.none,
        () => tagChipsRow(tags, writable, reason, version.name ?? '', p => findVersion(p, version.id))));
    const linkSummary = [
        ...(persona.defaultVersionId === version.id ? [STRINGS.manager.defaultVersionMark] : []),
        ...linkedCharacters(version).map(linkName),
    ].join(', ');
    box.append(versionPart(version, 'link', STRINGS.manager.linkHead, linkSummary || STRINGS.common.none,
        () => versionLinkBlock(version, writable, reason)));

    box.append(expansionOf(null, [
        actionButton(STRINGS.common.remove, () => versions.remove(version.id), writable, '', reason),
    ]));
    return box;
}

// Any of SillyTavern's characters and groups, linked to this version or taken off it.
function pickLinkedCharacters(versionId) {
    const ctx = freshContext();
    const here = characterKey(ctx);
    let targets = [];
    return afterAsking(s => {
        const version = findVersion(s.persona, versionId);
        if (!version) { fail(STRINGS.manager.versionGone); return null; }
        const linked = linkedCharacters(version);
        targets = linkTargets(ctx);
        // Deleted since: in the list only to be taken off.
        for (const key of linked) if (!targets.some(target => target.key === key)) targets.push({ key, name: STRINGS.manager.linkGone, image: null });
        if (!targets.length) { notify('info', STRINGS.manager.linkNobody); return null; }
        return askChoices(STRINGS.manager.linkPick(version.name ?? ''), targets.map(({ key, name, image, group }) => {
            const other = linkedVersion(s.persona, key);
            const notes = [
                key === here && STRINGS.manager.linkPickHere,
                group && STRINGS.manager.linkPickGroup,
                other && other !== version && STRINGS.manager.linkPickOther(other.name ?? ''),
            ].filter(Boolean);
            return { label: name || key, image, note: notes.join(STRINGS.common.dotSeparator), picked: linked.includes(key) };
        }));
    }, (persona, picked) => versions.linkAll(versionId, picked.map(at => targets[at].key)));
}

// The characters whose chats put this version on (quickbar.js applyLinkedVersion): the open chat's in one tap, any
// others from their list.
function versionLinkBlock(version, writable, reason) {
    const box = el('div', 'pm-manager-fieldbox');
    const isDefault = targetState()?.persona?.defaultVersionId === version.id;
    box.append(valueRow(STRINGS.manager.defaultVersionMark, isDefault ? STRINGS.manager.defaultVersionYes : STRINGS.common.none,
        isDefault ? STRINGS.manager.defaultVersionUnset : STRINGS.manager.defaultVersionSet,
        () => versions.setDefault(version.id, !isDefault), writable, reason));
    box.append(noteOf(STRINGS.manager.defaultVersionNote));
    const linked = linkedCharacters(version);
    const current = characterKey(freshContext());
    if (current) {
        const on = linked.includes(current);
        box.append(valueRow(STRINGS.manager.linkCurrent, linkName(current), on ? STRINGS.manager.linkRemove : STRINGS.manager.linkAdd,
            () => versions.link(version.id, current, !on), writable, reason));
    }
    box.append(valueRow(STRINGS.manager.linkedLabel, linked.map(linkName).join(', ') || STRINGS.common.none, STRINGS.manager.linkPickButton,
        () => pickLinkedCharacters(version.id), writable, reason));
    box.append(noteOf(STRINGS.manager.linkHint));
    if (!writable && reason) box.append(el('div', 'pm-manager-hint', reason));
    return box;
}

// The parts of open version rows that are unfolded, as "versionId:part"; shut when every row is (closeRows).
const versionParts = new Set();

// One part of an open version row: a line naming it and what it holds, its controls under it once
// opened (forced open while something in it is under way).
function versionPart(version, part, title, summary, build, forced = false) {
    const key = `${version.id}:${part}`;
    const open = forced || versionParts.has(key);
    const box = foldBox('pm-manager-fold pm-manager-vpart', title, summary, open, () => {
        if (versionParts.has(key)) versionParts.delete(key);
        else versionParts.add(key);
        if (!redrawRows([rowKey('version', version.id)])) scheduleDraw();
    });
    box.dataset.pmVersionPart = part;
    if (open) box.append(build());
    return box;
}

/* Revise as a new version */

function resetRevise() {
    reviseActive = false;
    reviseBlocks = null;
    reviseTexts = null;
    reviseSteps = [];
    reviseSelection = null;
    reviseEditing = null;
    reviseScrollToBox = false;
    if (revisePopupHide) { clearTimeout(revisePopupHide); revisePopupHide = 0; }
    if (revisePopupFrame) cancelAnimationFrame(revisePopupFrame);
    revisePopupFrame = 0;
}

// Unsaved revisions leaving would discard: applied steps, plus an open edit box that changed
// (read live, as typing since the last draw exists nowhere else).
function reviseDirtyCount() {
    if (!reviseActive) return 0;
    let count = reviseSteps.length;
    if (reviseEditing) {
        const input = document.getElementById(PANEL_ID)?.querySelector('.pm-revise-input');
        const current = input ? input.value : (reviseEditing.typed ?? reviseEditing.original);
        if (asField(current) !== asField(reviseEditing.original)) count++;
    }
    return count;
}

function openRevise() {
    const s = guardTarget();
    if (!s) return;
    // Blank items too, though the screen leaves them out: the version keeps them blank.
    const blocks = buildReplaceBlocks(s.persona);
    if (!blocks.some(block => block.text)) { notify('info', STRINGS.manager.reviseNothing); return; }
    reviseFrom(blocks);
    closeRows();
    scheduleDraw();
}

function reviseFrom(blocks) {
    resetRevise();
    reviseActive = true;
    reviseBlocks = blocks;
    reviseTexts = blocks.map(block => block.text);
}

/* The bodies can change elsewhere while this screen is open (followBodies). With nothing revised it
   starts over from them; with something revised only the items left alone take their choice's new
   text, as the version will hold that text. A revised item keeps what it was revised from. */
function followRevise(persona) {
    if (!reviseDirtyCount()) {
        const now = buildReplaceBlocks(persona);
        if (blocksShape(now) === blocksShape(reviseBlocks)) return;
        if (now.some(block => block.text)) reviseFrom(now);
        else resetRevise();
        return;
    }
    reviseBlocks.forEach((block, index) => {
        if (reviseEditing?.block === index || reviseSteps.some(step => step.block === index)) return;
        const variant = findVariant(persona, block.sectionId, block.variantId);
        if (variant) block.text = reviseTexts[index] = (variant.text ?? '').trim();
    });
}

function leaveRevise() {
    return leaveWorking(reviseDirtyCount, STRINGS.manager.reviseConfirmLeave, resetRevise);
}

/* The drag as offsets into one item's text. Past that item's edge it ends at the edge: over the next item or
   the pinned buttons, a drag to the last word lost its [수정]. */
function readReviseSelection() {
    const sel = document.getSelection?.();
    if (!sel || sel.rangeCount !== 1 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const touched = [...document.querySelectorAll(`#${PANEL_ID} .pm-revise-text`)].filter(body => range.intersectsNode(body));
    // The item the drag began in. Android's 전체 선택 begins before them all: the one last picked from.
    const body = touched.find(node => node.contains(sel.anchorNode))
        ?? touched.find(node => Number(node.dataset.pmBlock) === reviseSelection?.block)
        ?? (touched.length === 1 ? touched[0] : null);
    const text = body?.firstChild;
    if (!text) return null;
    // On the element itself an offset counts children: 0 is before the text, more is after.
    const offsetIn = (node, offset, outside) => (node === text ? offset : node !== body ? outside : offset ? text.length : 0);
    const start = offsetIn(range.startContainer, range.startOffset, 0);
    const end = offsetIn(range.endContainer, range.endOffset, text.length);
    if (start >= end) return null;
    // A range of our own: the one read above is the selection itself, and moving it ended a drag to the left.
    const own = document.createRange();
    own.setStart(text, start);
    own.setEnd(text, end);
    return { block: Number(body.dataset.pmBlock), start, end, rect: own.getBoundingClientRect() };
}

/* Absolute inside .pm-revise, so it scrolls with the text. Below the selection, as Android's selection
   toolbar sits above it, over the pinned buttons too where the last lines end at them; above it where that is out
   of view, and at the bottom of the view over a selection that fills it. */
function positionRevisePopup(rect) {
    const panel = document.getElementById(PANEL_ID);
    const wrap = panel?.querySelector('.pm-revise');
    const popup = panel?.querySelector('.pm-revise-popup');
    if (!wrap || !popup) return;
    popup.classList.remove('pm-hidden');
    const wrapRect = wrap.getBoundingClientRect();
    const view = textView(wrap);
    const room = popup.offsetHeight + 6;
    const top = rect.bottom + room <= wrap.closest('.pm-scroll').getBoundingClientRect().bottom && rect.bottom <= view.bottom ? rect.bottom + 6
        : rect.top - room >= view.top ? rect.top - room
            : view.bottom - room;
    const left = Math.min(
        Math.max(0, rect.left - wrapRect.left),
        Math.max(0, wrap.clientWidth - popup.offsetWidth),
    );
    popup.style.top = `${Math.round(top - wrapRect.top)}px`;
    popup.style.left = `${Math.round(left)}px`;
}

function hideRevisePopup() {
    document.getElementById(PANEL_ID)?.querySelector('.pm-revise-popup')?.classList.add('pm-hidden');
}

// One position write per frame; the frame re-reads the live selection.
function followRevisePopup() {
    if (revisePopupFrame) return;
    revisePopupFrame = requestAnimationFrame(() => {
        revisePopupFrame = 0;
        const live = readReviseSelection();
        if (!live) return;
        reviseSelection = { block: live.block, start: live.start, end: live.end };
        positionRevisePopup(live.rect);
    });
}

function onReviseSelectionChange() {
    if (!reviseActive || reviseEditing) return;
    const info = readReviseSelection();
    if (info) {
        if (revisePopupHide) { clearTimeout(revisePopupHide); revisePopupHide = 0; }
        reviseSelection = { block: info.block, start: info.start, end: info.end };
        // Under a drag going down, the button took the drag's end from the text it covered.
        const popup = document.querySelector(`#${PANEL_ID} .pm-revise-popup`);
        popup?.classList.add('pm-passive');
        clearTimeout(revisePopupSettle);
        revisePopupSettle = setTimeout(() => popup?.classList.remove('pm-passive'), 200);
        followRevisePopup();
        return;
    }
    // Hidden after a grace period: on Android, tapping the popup collapses the selection first.
    if (revisePopupHide) return;
    revisePopupHide = setTimeout(() => {
        revisePopupHide = 0;
        hideRevisePopup();
    }, 300);
}

function openReviseBox() {
    if (!reviseActive || !reviseSelection) return;
    const text = reviseTexts?.[reviseSelection.block];
    if (typeof text !== 'string') return;
    // Clamped: a redraw since the selection can leave the offsets stale.
    const start = Math.max(0, Math.min(reviseSelection.start, text.length));
    const end = Math.max(start, Math.min(reviseSelection.end, text.length));
    if (start === end) return;
    reviseEditing = { block: reviseSelection.block, start, end, original: text.slice(start, end) };
    reviseSelection = null;
    // The box opens below the whole block, possibly a screen away.
    reviseScrollToBox = true;
    try { document.getSelection()?.removeAllRanges(); } catch { /* best effort */ }
    hideRevisePopup();
    scheduleDraw();
}

function applyReviseBox() {
    if (!reviseEditing) return;
    const input = document.getElementById(PANEL_ID)?.querySelector('.pm-revise-input');
    if (!input) return;
    const { block, start, end, original } = reviseEditing;
    // Unchanged text is a cancel, not a no-op step.
    if (input.value === asField(original)) { reviseEditing = null; scheduleDraw(); return; }
    const prev = reviseTexts[block];
    reviseTexts[block] = applyReplacement(prev, start, end, input.value);
    reviseSteps.push({ block, prevText: prev, from: original, to: input.value });
    reviseEditing = null;
    // The stored drag's offsets described the old text.
    reviseSelection = null;
    scheduleDraw();
}

function undoRevise() {
    const step = reviseSteps.pop();
    if (!step) return;
    reviseTexts[step.block] = step.prevText;
    reviseSelection = null;
    scheduleDraw();
}

function saveRevise() {
    return afterAsking(s => askName(STRINGS.common.newVersionName, nextVersionName(s.persona)), (persona, name, { avatar }) => {
        if (saveTextsAsVersion(avatar, persona, reviseBlocks, reviseTexts, name)) resetRevise();
    });
}

function reviseBox() {
    const box = el('div', 'pm-revise-box');
    const area = el('textarea', 'pm-revise-input');
    area.rows = 4;
    // typed first: a draw while the box was off screen parked the typing there.
    area.value = reviseEditing?.typed ?? reviseEditing?.original ?? '';
    area.setAttribute('aria-label', STRINGS.manager.reviseBoxAria);
    box.append(area);
    return box;
}

function reviseScreen(writable, reason) {
    const wrap = el('div', 'pm-revise');
    wrap.append(noteOf(STRINGS.manager.reviseGuide));
    const blocks = reviseBlocks ?? [];
    const several = blocks.filter(block => block.text).length > 1;
    if (several) wrap.append(noteOf(STRINGS.manager.reviseOneItemOnly));
    blocks.forEach((block, index) => {
        if (!block.text) return;
        if (several) wrap.append(el('div', 'pm-revise-caption', block.sectionName));
        const body = el('div', 'pm-revise-text');
        body.dataset.pmBlock = String(index);
        body.textContent = reviseTexts?.[index] ?? '';
        wrap.append(body);
        if (reviseEditing && reviseEditing.block === index) wrap.append(reviseBox());
    });
    if (reviseSteps.length) {
        const list = el('div');
        list.append(el('div', 'pm-revise-stepshead', STRINGS.manager.reviseListHead));
        for (const step of reviseSteps) {
            const to = step.to === '' ? STRINGS.manager.reviseDeleted : previewText(step.to);
            list.append(el('div', 'pm-revise-step', STRINGS.manager.reviseRow(previewText(step.from), to)));
        }
        wrap.append(list);
    }
    // Hidden until a selection positions it.
    wrap.append(button('pm-revise-popup pm-hidden', STRINGS.manager.revisePopup, () => openReviseBox()));
    // In the order of the other editing screens: save, filled once there is something to save, undo, back. While
    // the box is open its own two stand here: under a long text they lay a screen below the view.
    const tools = reviseEditing ? [
        actionButton(STRINGS.common.apply, () => applyReviseBox(), true),
        actionButton(STRINGS.common.cancel, () => { reviseEditing = null; scheduleDraw(); }, true),
    ] : [
        actionButton(STRINGS.manager.reviseSaveVersion, () => saveRevise(), writable, '', reason),
        actionButton(STRINGS.manager.reviseUndo, () => undoRevise(), reviseSteps.length > 0),
    ];
    tools[0].classList.toggle('pm-manager-primary', !!reviseEditing || reviseSteps.length > 0);
    wrap.append(editorFoot([...tools, actionButton(STRINGS.manager.screenBackToList, () => leaveRevise(), true)]));
    return wrap;
}

function fillVersionList(container, s, writable, reason) {
    container.replaceChildren();
    const persona = s.persona;
    if (!persona) return;
    let list = persona.versions;
    const live = new Set(list.map(version => rowKey('version', version.id)));
    if (expandedRow !== null && !live.has(expandedRow)) expandedRow = null;
    if (!list.length) { container.append(emptyBlock(STRINGS.manager.noVersionsHere)); return; }

    const ui = lists.versions;
    if (ui.open) {
        const stamp = modifiedAt(persona);
        const langOf = version => versionLanguage(persona, version, stamp);
        const tagsOf = version => version.tags;
        list = filterChips(container, ui, list, { langOf, tagsOf, chip: chipButton, redraw: scheduleDraw });
        const query = ui.query.trim();
        if (query) list = rankByQuery(list, query, version => [version.name ?? '', ...tagsOf(version)]);
        if (!list.length) { container.append(emptyBlock(STRINGS.common.searchNoHits)); return; }
    }

    const paged = pageOf(list, ui.page, s.settings.pageSizeVersions);
    ui.page = paged.page;
    // Bindings are described from the asset listing, which this tab loads itself (once:
    // loadAssets sets assetState.avatar before its await).
    if (assetState.avatar !== targetAvatar && !assetState.loading) void loadAssets(targetAvatar);
    for (const version of paged.slice) container.append(versionRow(persona, version, writable, reason));
    const pager = pagerRow(paged, ui, () => redrawManagerList('versions'));
    if (pager) container.append(pager);
}

function versionsTab(s, writable, reason) {
    const persona = s.persona;
    // Revise state lives in module variables, so coming back to the tab resumes it.
    if (reviseActive) return reviseScreen(writable, reason);
    const box = el('div', 'pm-manager-tabbody');
    if (!persona) return box;
    // Saving comes first, always on screen above the list.
    const save = actionButton(STRINGS.manager.saveCurrentAsVersion, () => versions.add(), writable, '', reason);
    save.classList.add('pm-manager-primary');
    box.append(actionsRow([save, listSearchButton('versions')]));
    // The quick panel's icon label, from the same function, so the two screens agree. At its end what can be done with
    // the combination, as in the quick panel's 버전 heading (versionActs), the line as high without it: saved over the
    // version it was changed from, or the unsaved one the last apply replaced brought back.
    const applied = el('div', 'pm-manager-appliedline');
    applied.append(noteOf(STRINGS.manager.appliedVersion(describeSelection(persona))));
    const modified = modifiedVersion(persona);
    const combo = peekCombo(targetAvatar);
    const act = modified ? [STRINGS.manager.overwrite, STRINGS.common.saveToVersion(modified.name ?? ''), () => versions.overwrite(modified.id)]
        : combo ? [STRINGS.quick.restoreShort, STRINGS.common.restorePrevious(combo.label), () => versions.restorePrevious()] : null;
    if (act) {
        const btn = actionButton(act[0], act[2], writable, act[1], reason);
        if (writable) btn.setAttribute('aria-label', act[1]);
        applied.append(btn);
    }
    box.append(applied);
    // What it does is its title: the line that said so under it cost a row on every visit.
    box.append(actionsRow([actionButton(STRINGS.manager.reviseOpen, () => openRevise(), writable, STRINGS.manager.reviseOpenNote, reason)]));
    if (lists.versions.open) box.append(listSearchRow('versions'));
    const list = el('div');
    list.dataset.pmList = 'versions';
    fillVersionList(list, s, writable, reason);
    box.append(list);
    return box;
}

/* History tab */

// Clears the change log. Nothing is logged afterwards: the user asked for an empty list.
function clearLog() {
    return afterAsking(s => {
        const count = s.persona.log.length;
        if (!count) { notify('info', STRINGS.manager.logEmpty); return false; }
        return askConfirm(STRINGS.manager.confirmClearLog(count));
    }, persona => {
        // Counted again: a save may have added lines while the question was up.
        const cleared = persona.log.length;
        persona.log = [];
        saveSettings();
        notify('info', STRINGS.manager.logCleared(cleared));
        scheduleDraw();
    });
}

// A choice by id alone, with the item holding it.
function locateVariant(persona, variantId) {
    for (const section of persona?.sections ?? []) {
        const variant = findVariant(persona, section.id, variantId);
        if (variant) return { section, variant };
    }
    return null;
}

function historyVariantSelect(persona) {
    const select = el('select', 'pm-manager-select');
    const views = historyView(persona);
    const whole = el('option', null, STRINGS.manager.historyWhole(views.reduce((sum, entry) => sum + entry.count, 0)));
    whole.value = '';
    select.append(whole);
    // The item in the option itself: as a group heading it showed only in the open list, and the closed select
    // read 기본 (1) whatever item it was. Only choices with something kept, and the one on screen.
    for (const entry of views) {
        if (!entry.count && entry.variantId !== historyVariant) continue;
        const option = el('option', null, `${STRINGS.manager.editorHeading(entry.sectionName, entry.label)} (${entry.count})`);
        option.value = entry.variantId;
        select.append(option);
    }
    // A search looks in them all.
    select.value = lists.history.open ? '' : historyVariant ?? '';
    select.setAttribute('aria-label', STRINGS.manager.historyChoiceAria);
    select.addEventListener('change', () => {
        historyVariant = select.value || null;
        openKept = null;
        Object.assign(lists.history, listUi());
        // From the top: the place kept is one in the text read here before.
        placeByScreen.delete(screenKey());
        scheduleDraw();
    });
    return select;
}

// A text to read, as tall as it is: inside a box that scrolled, a selection ended at the box's edge.
function textBox(extraClass) {
    return el('div', `pm-manager-text${extraClass ? ` ${extraClass}` : ''}`);
}

// diffWords' LCS table is costly on long bodies (see history.js), and every redraw would rebuild it: the pairs shown
// last, as a compared version shows one for each item that differs.
const DIFFS_KEPT = 60;
let diffMemo = [];

function diffPartsFor(before, after) {
    let made = diffMemo.find(entry => entry.before === before && entry.after === after);
    if (!made) {
        made = { before, after, parts: diffWords(before, after) };
        diffMemo = [...diffMemo, made].slice(-DIFFS_KEPT);
    }
    return made.parts;
}

function diffBlock(before, after) {
    const parts = diffPartsFor(before, after);
    const box = textBox();
    for (const part of parts) {
        // One text for another: each on lines of its own.
        if (parts.length === 2 && part === parts[1] && parts[0].type === 'del' && part.type === 'add') box.append(document.createTextNode('\n'));
        // Unchanged runs stay plain text nodes; a span each would add hundreds of elements.
        if (part.type === 'del' || part.type === 'add') {
            box.append(el('span', part.type === 'del' ? 'pm-diff-del' : 'pm-diff-add', part.text));
        } else {
            box.append(document.createTextNode(part.text));
        }
    }
    if (!parts.truncated) return box;
    // Says when the diff fell back to lines or the whole text, which would otherwise
    // look like a body that really was replaced.
    const wrap = el('div');
    wrap.append(
        noteOf(parts.truncated === 'line'
            ? STRINGS.manager.diffLineOnly
            : STRINGS.manager.diffWholeOnly),
        box,
    );
    return wrap;
}

function historyDetail(persona, variantId, entry, writable, reason) {
    const box = el('div', 'pm-manager-historydetail');
    const snapshotText = entry.text ?? '';
    const current = locateVariant(persona, variantId)?.variant?.text ?? '';

    const toggles = el('div', 'pm-manager-actions');
    for (const [key, label] of [
        ['before', STRINGS.manager.historyModeBefore],
        ['now', STRINGS.manager.historyModeNow],
        ['diff', STRINGS.manager.historyModeDiff],
    ]) {
        const active = historyMode === key;
        // pm-manager-primary, not pm-manager-tab-active: the later button rule in style.css resets
        // that fill, and the pressed toggle's text vanished.
        const btn = button(`pm-manager-btn${active ? ' pm-manager-primary' : ''}`, label, () => { historyMode = key; scheduleDraw(); });
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        toggles.append(btn);
    }
    box.append(toggles);

    if (historyMode === 'before' || historyMode === 'now') {
        const plain = textBox();
        plain.textContent = historyMode === 'before' ? snapshotText : current;
        box.append(plain);
    } else {
        box.append(diffBlock(snapshotText, current));
    }

    box.append(noteOf(STRINGS.manager.historyRestoreNote));
    // Pinned while the text is on screen, as under the other long texts.
    box.append(editorFoot([
        actionButton(STRINGS.manager.historyRestore, () => restoreSnapshot(variantId, entry), writable, '', reason),
        actionButton(STRINGS.manager.historyAsChoice, () => snapshotToChoice(variantId, entry), writable, '', reason),
    ]));
    return box;
}

/* The kept texts of the choice picked, or of all of them, which is also where a search looks: one written over in some
   item had to be looked for choice by choice, each of its texts opened in turn. The one tapped opens under its row. */
function fillHistoryList(container, s) {
    container.replaceChildren();
    const { persona } = s;
    if (!persona) return;
    const now = Date.now();
    const query = listQuery('history').trim();
    const whole = lists.history.open || !historyVariant;
    const rows = keptTexts(persona, whole ? null : historyVariant)
        .filter(({ entry, sectionName, label }) => !query || [entry?.text, sectionName, label].some(text => textContains(text ?? '', query)));
    if (!rows.length) { container.append(emptyBlock(query ? STRINGS.common.searchNoHits : STRINGS.manager.historyEmpty)); return; }
    const paged = pageOf(rows, lists.history.page, s.settings.pageSizeVersions);
    lists.history.page = paged.page;
    for (const { entry, variantId, at, next, sectionName, label } of paged.slice) {
        const open = openKept === entry;
        const row = el('div', 'pm-row pm-manager-historyrow');
        const text = el('span', 'pm-manager-name');
        if (whole) text.append(markedText('pm-manager-count', STRINGS.manager.editorHeading(sectionName, label), query));
        text.append(query && textContains(entry.text ?? '', query) ? foundLine(entry.text, query) : changedPart(entry.text, next));
        row.append(el('span', 'pm-manager-historytime', shortTime(at, now)), text, checkMark(open));
        container.append(makeRowActivatable(row, () => {
            openKept = open ? null : entry;
            keepingFocus(document.getElementById(PANEL_ID), () => fillHistoryList(container, targetState() ?? s));
            const detail = container.querySelector('.pm-manager-historydetail');
            if (detail) showOpened(detail.previousElementSibling, detail);
        }));
        if (open) container.append(historyDetail(persona, variantId, entry, targetWritable(s), writeReason(s)));
    }
    const pager = pagerRow(paged, lists.history, () => redrawManagerList('history'));
    if (pager) container.append(pager);
}

function historyTab(s, writable, reason) {
    const box = el('div', 'pm-manager-tabbody');
    const persona = s.persona;
    if (!persona) return box;

    if (hasEvictionNotice(persona)) {
        box.append(bannerOf('pm-manager-warn', STRINGS.manager.evictionNotice));
    }

    const any = !!historyVariant || (persona.sections ?? []).some(section => (persona.variants?.[section.id] ?? []).some(variant => historyCount(variant.id, persona)));
    if (any) {
        const picker = el('div', 'pm-manager-pickrow');
        picker.append(el('span', 'pm-manager-picklabel', STRINGS.manager.historyChoiceLabel));
        picker.append(historyVariantSelect(persona), listSearchButton('history'));
        box.append(picker);
        if (lists.history.open) box.append(listSearchRow('history'));
        const list = el('div');
        list.dataset.pmList = 'history';
        fillHistoryList(list, s);
        box.append(list);
    } else box.append(emptyBlock(STRINGS.manager.historyNone));

    const logBox = el('div', 'pm-manager-logbox');
    const logHead = rowHead();
    logHead.append(el('div', 'pm-manager-head pm-manager-loghead', STRINGS.manager.logHead));
    const logged = persona.log.length > 0;
    logHead.append(actionButton(STRINGS.manager.logClear, () => clearLog(), writable && logged, '', logged ? reason : ''));
    const log = el('div');
    log.dataset.pmList = 'log';
    fillLog(log, persona);
    logBox.append(logHead, log);
    box.append(logBox);
    return box;
}

// The change log, newest first, a page at a time.
function fillLog(container, persona) {
    container.replaceChildren();
    if (!persona) return;
    if (!persona.log.length) { container.append(noteOf(STRINGS.manager.logEmpty)); return; }
    const now = Date.now();
    const paged = pageOf([...persona.log].reverse(), lists.log.page, LOG_ROWS);
    lists.log.page = paged.page;
    for (const line of paged.slice) {
        const row = el('div', 'pm-manager-logrow');
        row.append(el('span', 'pm-manager-historytime', shortTime(line.at, now)));
        // Unknown kinds (a newer build's) show raw. Own properties only, so a kind like
        // 'constructor' from a hand-edited settings.json cannot hit an inherited member.
        row.append(el('span', 'pm-manager-logkind',
            Object.hasOwn(STRINGS.manager.logKinds, line.kind) ? STRINGS.manager.logKinds[line.kind] : String(line.kind ?? '')));
        row.append(el('span', 'pm-manager-name', line.detail ? previewText(line.detail, 30) : ''));
        container.append(row);
    }
    const pager = pagerRow(paged, lists.log, () => redrawManagerList('log'));
    if (pager) container.append(pager);
}

/* Assets tab */

// The folder without our avatar backups, which share it. Every screen reads assets
// through here or assetLabels, so a backup is only reachable through image restore.
function visibleAssets() {
    return withoutBackups(assetState.list);
}

function assetLabels() {
    return visibleAssets().map(item => item.label);
}

// Insert, then close. The modal makes the send box inert, so the value is built from
// the caret it kept from before this screen opened, and focus waits until we close.
async function insertIntoSendBox(text) {
    const boxEl = document.getElementById('send_textarea');
    if (!boxEl) { notify('error', STRINGS.manager.sendBoxMissing); return; }
    if (!(await confirmDropWorking(STRINGS.manager.framingConfirmLeave))) return;
    const next = insertAtCursor(boxEl.value, boxEl.selectionStart, boxEl.selectionEnd, text);
    boxEl.value = next.value;
    // Closed directly, not via requestClose: the editor's text is stashed, and the
    // working copies were asked about above.
    const kept = stashDraft();
    closeManager();
    // Only now: focus on an inert element is dropped.
    try { boxEl.focus(); } catch { /* focus is best effort */ }
    if (typeof boxEl.setSelectionRange === 'function') {
        try { boxEl.setSelectionRange(next.caret, next.caret); } catch { /* best effort */ }
    }
    // SillyTavern's auto resize and draft keeping listen for input, which a scripted
    // value assignment does not fire.
    boxEl.dispatchEvent(new Event('input', { bubbles: true }));
    notify('success', STRINGS.manager.sendBoxInserted);
    if (kept) notify('info', STRINGS.manager.draftKept);
}

// styleClass is resolved once per repaint by the caller, not per row.
function assetRow(item, key, writable, reason, styleClass) {
    const rowId = rowKey('asset', item.label);
    const open = expandedRow === rowId;
    const row = el('div', `pm-manager-assetrow${open ? ' pm-manager-rowopen' : ''}`);
    registerRow(rowId, row, () => assetRow(item, key, writable, reason, styleClass));
    const head = rowHead();
    // An element rather than buildImgHtml's HTML string, which would need DOMPurify:
    // the path is assigned as a property, so there is nothing to sanitise.
    head.append(lazyImg(styleClass, item.path));
    head.append(rowName(rowId, [markedText('pm-manager-name', item.label, listQuery('assets'))]));
    head.append(actionButton(STRINGS.manager.assetInsert, () => insertIntoSendBox(insertTagText(key, item.label)), true,
        STRINGS.manager.assetInsertTitle));
    head.append(moreButton(rowId));
    row.append(head);
    if (open) {
        // The tag [입력창에 넣기] inserts, to read and to copy without closing the screen.
        const tag = insertTagText(key, item.label);
        const drawer = expansionOf([
            actionButton(STRINGS.manager.versionImageFrame, () => openAssetFraming(item), writable && !framingBusy, '', reason),
        ], [
            actionButton(busyLabel('assetDelete', item.label, STRINGS.common.remove, STRINGS.manager.assetDeleteBusy),
                () => dropAsset(item.label), writable && !isBusy('assetDelete'), '', reason),
        ]);
        drawer.prepend(noteOf(STRINGS.manager.assetTagNote(tag)));
        row.append(drawer);
    }
    return row;
}

// How many files a version's selection covers: names of deleted files are not counted once the
// folder is listed (assets.js selectedNames, as {{persona_assets}} reads them).
function selectedCount(version) {
    if (!Array.isArray(version.assetSelection)) return null;
    return listingReady(targetAvatar)
        ? selectedNames(version.assetSelection, assetLabels(), version.assetSelectionExact === true).size
        : version.assetSelection.length;
}

function assetSelectionCount(version) {
    const count = selectedCount(version);
    return count === null ? STRINGS.quick.chipAll : STRINGS.quick.foldCount(count);
}

// The files a version's prompts name; null in the record means all of them.
function versionAssetBlock(version, writable, reason) {
    const box = el('div', 'pm-manager-assetsel');
    const labels = assetLabels();
    // The versions tab loads the listing, so only failure and loading are left to explain.
    if (assetState.avatar === targetAvatar && assetState.error) {
        box.append(noteOf(STRINGS.manager.assetListFailed(assetState.error)));
        return box;
    }
    // Still loading is not an empty folder.
    if (assetState.avatar !== targetAvatar || assetState.loading) {
        box.append(noteOf(STRINGS.manager.assetLoading));
        return box;
    }
    if (!labels.length) {
        box.append(noteOf(STRINGS.manager.assetNoneForPersona));
        return box;
    }
    // Asked once: file by file among 300 pictures it took over a second.
    const shown = shownAssets(version, labels);
    const names = Array.isArray(version.assetSelection) && shown.size ? previewText(labels.filter(label => shown.has(label)).join(', '), 80) : '';
    box.append(valueRow(assetSelectionCount(version), names, STRINGS.manager.assetPickButton,
        () => pickVersionAssets(version.id), writable, reason));
    return box;
}

// Message avatars: how the persona's new messages take pictures from this folder. The choices
// show once a way is picked; the chat way names the picture of the chat now open.
function avatarCycleBlock(s, writable, reason) {
    const box = el('div', 'pm-manager-assetsel');
    const cycle = normalizeCycle(s.persona.avatarCycle);
    const row = el('div', 'pm-row pm-manager-valuerow');
    row.append(el('span', 'pm-manager-picklabel', STRINGS.manager.cycleLabel));
    const select = selectOf('pm-manager-select', CYCLE_MODES.map(mode => [mode, STRINGS.manager.cycleModes[mode]]), cycle.mode, setCycleMode);
    select.disabled = !writable;
    select.setAttribute('aria-label', STRINGS.manager.cycleAria);
    row.append(select);
    box.append(row);
    if (cycle.mode === 'off') {
        if (!writable && reason) box.append(el('div', 'pm-manager-hint', reason));
        return box;
    }
    const ctx = freshContext();
    const candidates = cycleCandidates(cycle, assetPathMap(), ctx?.getThumbnailUrl?.('persona', targetAvatar));
    box.append(valueRow(STRINGS.manager.cycleCandidates, candidates.length ? STRINGS.quick.foldCount(candidates.length) : STRINGS.common.none,
        STRINGS.manager.cyclePickButton, () => pickCycleFiles(), writable, reason));
    if (cycle.mode === 'chat') {
        if (!ctx?.chatId) {
            box.append(noteOf(STRINGS.manager.cycleNoChat));
        } else {
            // As the next message takes it (chatPick): a picture no longer among the candidates is none.
            const stored = keptChatKey(ctx.chatMetadata, targetAvatar);
            const kept = candidates.some(candidate => candidate.key === stored) ? stored : undefined;
            const name = kept === undefined ? null : (kept === OWN_PICTURE ? STRINGS.manager.cycleOwnPicture : kept);
            box.append(noteOf(name === null ? STRINGS.manager.cycleChatNone : STRINGS.manager.cycleChatPick(name)));
            const canPick = candidates.length > 1 || (candidates.length === 1 && kept === undefined);
            box.append(actionsRow([actionButton(STRINGS.manager.cycleChatRepick, repickChatPicture, writable && canPick, '', reason)]));
        }
    }
    box.append(noteOf(STRINGS.manager.cycleHint));
    if (!writable && reason) box.append(el('div', 'pm-manager-hint', reason));
    return box;
}

// Our button over a hidden file input: a phone draws a bare input as a second control
// with a label of the browser's choosing.
function uploadRow(writable, reason, more = []) {
    const row = el('div', 'pm-manager-upload');
    const uploading = isBusy('upload');
    const input = filePicker('image/*', STRINGS.manager.assetUploadAria, writable && !uploading, files => {
        // One picture is placed first, as the persona's own picture is; several go up as they are.
        if (files.length === 1) void frameAssetUpload(files[0]);
        else uploadAssets(files);
    }, true);
    // Upload, search and refresh share the tab's one top row.
    row.append(actionsRow([actionButton(busyLabel('upload', null, STRINGS.manager.assetUpload, STRINGS.manager.assetUploadBusy),
        () => input.click(), writable && !uploading, '', reason), ...more]), input);
    return row;
}

function assetsTab(s, writable, reason) {
    const box = el('div', 'pm-manager-tabbody');
    const persona = s.persona;
    if (!persona) return box;

    // loadAssets sets its avatar before awaiting, so this fires once; a listing still in
    // flight for another persona then publishes nothing.
    if (assetState.avatar !== targetAvatar) {
        loadAssets(targetAvatar);
        box.append(noteOf(STRINGS.manager.assetLoading));
        return box;
    }
    // The list read before stays up while the folder is read again (loadAssets), and with it the scroll.
    if (assetState.loading && !assetState.list.length) { box.append(noteOf(STRINGS.manager.assetLoading)); return box; }

    const shared = getState();
    const sharedError = (shared?.avatar === targetAvatar) ? shared.assetError : null;
    // The screen's own listing landed here, so the folder answers: a failure of state.js's listing
    // (a timeout while a chat loaded) is retried once, quietly, for the macros.
    if (!assetState.error && sharedError && sharedRetry !== targetAvatar) {
        sharedRetry = targetAvatar;
        void refreshAssets().then(() => scheduleDraw(), () => {});
    }
    const error = assetState.error;
    if (error) {
        box.append(bannerOf('pm-manager-warn', STRINGS.manager.assetListFailed(error)));
        // refreshAssetViews, not loadAssets: state.js's own listing likely failed with it.
        box.append(actionsRow([actionButton(STRINGS.manager.assetRetry, () => refreshAssetViews(targetAvatar), true)]));
        return box;
    }

    const key = resolveFolderKey(s.root, targetAvatar);
    const any = visibleAssets().length > 0;
    // One top row: upload, search (with something to search) and refresh.
    box.append(uploadRow(writable, reason, [
        ...(any ? [listSearchButton('assets')] : []),
        actionButton(STRINGS.manager.assetRefresh, () => refreshAssetViews(targetAvatar), true),
    ]));
    if (any && lists.assets.open) box.append(listSearchRow('assets'));
    // A picture being placed (a new upload, or one of the rows) opens right under the row.
    if (framing && framing.mode.startsWith('asset') && framing.avatar === targetAvatar) box.append(framingEditor(writable, reason));
    if (!any) box.append(emptyBlock(STRINGS.manager.assetNone));
    if (any) box.append(avatarCycleBlock(s, writable, reason));
    const list = el('div');
    list.dataset.pmList = 'assets';
    fillAssetList(list, s, writable, reason);
    box.append(list);
    box.append(noteOf(STRINGS.manager.assetFolder(key)));
    box.append(noteOf(STRINGS.manager.assetVersionNote));
    return box;
}

function fillAssetList(container, s, writable, reason) {
    container.replaceChildren();
    const live = new Set(visibleAssets().map(item => rowKey('asset', item.label)));
    if (expandedRow !== null && !live.has(expandedRow)) expandedRow = null;
    const folderKey = resolveFolderKey(s.root, targetAvatar);
    const ui = lists.assets;
    // An empty listing hides the search controls, so it also resets the search.
    if (!visibleAssets().length) { Object.assign(ui, listUi()); return; }
    let list = visibleAssets();
    const query = ui.open ? ui.query.trim() : '';
    if (query) {
        list = rankByQuery(list, query, item => [item.label ?? '']);
        if (!list.length) { container.append(emptyBlock(STRINGS.common.searchNoHits)); return; }
    }
    const paged = pageOf(list, ui.page, s.settings.pageSizeAssets);
    ui.page = paged.page;
    const styleClass = assetClass(s.settings.assetStyle);
    for (const item of paged.slice) container.append(assetRow(item, folderKey, writable, reason, styleClass));
    const pager = pagerRow(paged, ui, () => redrawManagerList('assets'));
    if (pager) container.append(pager);
}

/* Labels tab */

// The new-group field's typing, taken before a draw (drawManager) for the field it builds.
let typedGroup = null;

function labelsTab(s) {
    const box = el('div', 'pm-manager-tabbody');
    box.append(actionsRow([listSearchButton('groups')]));
    if (lists.groups.open) box.append(listSearchRow('groups'));
    const list = el('div');
    list.dataset.pmList = 'groups';
    fillGroupList(list, s);
    box.append(list);
    // addLabel answers false on a refusal, which keeps the typed name.
    const adding = newGroupRow({
        placeholder: STRINGS.manager.newGroupPlaceholder, aria: STRINGS.manager.newGroupAria,
        buttonClass: 'pm-manager-btn', buttonLabel: STRINGS.common.create,
        enabled: rosterWritable(getState()), onSubmit: value => addLabel(value),
    });
    restoreField(adding.querySelector('input'), typedGroup);
    box.append(adding);
    return box;
}

function fillGroupList(container, s) {
    container.replaceChildren();
    // Gated by rosterWritable(getState()), exactly what the label handlers check: the
    // screen-wide flag reads getRoot() and can disagree, leaving live buttons that refuse.
    const writable = rosterWritable(getState());
    const { labels } = s.root;
    // Members whose persona SillyTavern no longer has are left out of groupRow's count
    // but never deleted: a persona removed by mistake is sometimes restored.
    const live = new Set(labels.map(label => rowKey('group', label.id)));
    if (expandedRow !== null && !live.has(expandedRow)) expandedRow = null;
    if (!labels.length) { container.append(emptyBlock(STRINGS.manager.groupsEmpty)); return; }
    let list = labels;
    const query = listQuery('groups').trim();
    if (query) {
        list = rankByQuery(labels, query, label => [label.name ?? '']);
        if (!list.length) { container.append(emptyBlock(STRINGS.common.searchNoHits)); return; }
    }
    for (const label of list) container.append(groupRow(label, query, writable));
}

// One group row, rebuilt alone on open or membership change; the count is computed
// here so a rebuild never shows the count from before the tick.
function groupRow(label, query, writable) {
    const key = rowKey('group', label.id);
    const open = expandedRow === key;
    const block = el('div', `pm-manager-grouprow${open ? ' pm-manager-rowopen' : ''}`);
    registerRow(key, block, () => groupRow(label, query, writable));
    const known = freshContext()?.powerUserSettings?.personas ?? {};
    const count = label.members.filter(id => Object.hasOwn(known, id)).length;
    const head = rowHead();
    head.append(rowName(key, [
        markedText('pm-manager-name', label.name ?? '', query),
        el('span', 'pm-manager-count', STRINGS.manager.groupMemberCount(count)),
    ]));
    const member = label.members.includes(targetAvatar);
    // The tab is drawn only with a persona on screen (drawManager), so there is one to attach.
    const reason = writable ? '' : rosterRefusal();
    head.append(actionsRow([
        actionButton(member ? STRINGS.manager.groupDetach : STRINGS.manager.groupAttach,
            () => toggleLabelMembership(label.id, targetAvatar), writable,
            STRINGS.manager.groupAttachTitle, reason),
    ]));
    head.append(moreButton(key));
    block.append(head);
    if (open) {
        block.append(expansionOf([
            actionButton(STRINGS.common.rename, () => editLabel(label.id, label.name ?? ''), writable,
                '', reason),
        ], [
            actionButton(STRINGS.common.remove, () => dropLabel(label.id, label.name ?? ''), writable, '', reason),
        ]));
    }
    return block;
}

/* Header and persona picker */

// The persona the chat uses, or null when it is unknown or cannot be told apart.
function inUseAvatar() {
    const live = getState();
    return live && !live.ambiguous ? (live.avatar ?? null) : null;
}

function personaNameOf(ctx, avatar) {
    return String(ctx?.powerUserSettings?.personas?.[avatar] ?? avatar ?? '');
}

// From nine personas on the picker opens with its search field showing, unfocused, so no
// keyboard comes up.
const PICKER_SEARCH_FROM = 9;

function showPickerSearch() {
    const count = Object.keys(freshContext()?.powerUserSettings?.personas ?? {}).length;
    if (count >= PICKER_SEARCH_FROM) lists.picker.open = true;
}

function personaPickerButton(ctx) {
    const btn = el('button', 'pm-manager-target');
    btn.type = 'button';
    const url = thumbnailUrl(ctx, targetAvatar);
    if (url) btn.append(lazyImg('pm-manager-targetimg', url));
    const name = (targetAvatar && ctx?.powerUserSettings?.personas?.[targetAvatar]) || targetAvatar || STRINGS.manager.noPersona;
    const text = el('span', 'pm-manager-targettext');
    text.append(el('span', 'pm-manager-name', name));
    // Whether the chat uses the persona on screen; nothing when which one it uses is unknown.
    const used = inUseAvatar();
    if (targetAvatar && used) {
        text.append(el('span', 'pm-manager-targetsub', used === targetAvatar
            ? STRINGS.manager.inUse : STRINGS.manager.editOnly(personaNameOf(ctx, used))));
    }
    btn.append(text);
    btn.append(el('span', 'pm-manager-caret', pickerOpen ? '▲' : '▼'));
    btn.title = STRINGS.manager.pickerTitle;
    btn.setAttribute('aria-expanded', pickerOpen ? 'true' : 'false');
    btn.addEventListener('click', () => {
        // The picker replaces the whole body, editor included.
        stashDraft();
        pickerOpen = !pickerOpen;
        if (pickerOpen) showPickerSearch();
        // Always target mode from this button: a leftover copy mode would make the next row
        // tap overwrite a persona.
        pickerMode = 'target';
        closeRows();
        scheduleDraw();
    });
    return btn;
}

// The picker's order: its own setting, like its view.
function pickerSortSelect() {
    const select = selectOf('pm-manager-select', SORT_KEYS.map(key => [key, STRINGS.quick.sortNames[key]]),
        getRoot()?.settings.pickerSortBy, value => {
            writeSetting('pickerSortBy', value);
            lists.picker.page = 1;
            scheduleDraw();
        });
    select.setAttribute('aria-label', STRINGS.quick.sortCaption);
    return select;
}

// The picker's view mode: its own setting, separate from the quick panel's.
function pickerViewSelect() {
    const select = selectOf('pm-manager-select', VIEW_MODES.map(key => [key, STRINGS.quick.viewNames[key]]),
        getRoot()?.settings.pickerViewMode, value => {
            // Refused on a read-only root rather than written and lost; a refusal redraws the
            // select back to the stored view.
            writeSetting('pickerViewMode', value);
            scheduleDraw();
        });
    select.setAttribute('aria-label', STRINGS.quick.viewCaption);
    return select;
}

// A picker tap: copy onto the persona in copy mode, pick it in select mode, otherwise make it
// the target.
function pickPersona(avatar) {
    if (pickerMode === 'copy') copyOnto(avatar);
    else if (pickerMode === 'select') togglePickerPicked(avatar);
    else selectTarget(avatar);
}

// The list and the select box only (redrawManagerListNow): a pick changes nothing else on screen.
function togglePickerPicked(avatar) {
    if (pickerPicked.has(avatar)) pickerPicked.delete(avatar);
    else pickerPicked.add(avatar);
    redrawManagerList('picker');
}

// In select mode a row or tile reads as a checkbox, filled when picked.
function markPickerPick(node, avatar) {
    if (pickerMode !== 'select') return;
    const picked = pickerPicked.has(avatar);
    node.classList.toggle('pm-picked', picked);
    node.setAttribute('role', 'checkbox');
    node.setAttribute('aria-checked', picked ? 'true' : 'false');
}

function pickerTile(ctx, { avatar, name, why }, query, named) {
    const tile = personaTileOf(ctx, { avatar, name, query, named, active: avatar === targetAvatar, pool: pickerThumbs, why });
    if (avatar === inUseAvatar()) {
        // On the tile: the picture's box clips to the avatar shape, and a circle cut the mark off.
        tile.append(el('span', 'pm-manager-tileuse', STRINGS.manager.inUse));
        tile.setAttribute('aria-label', `${tile.getAttribute('aria-label')} (${STRINGS.manager.inUse})`);
    }
    markPickerPick(tile, avatar);
    tile.addEventListener('click', () => pickPersona(avatar));
    return tile;
}

// Select mode for deleting personas: on enters it with nothing picked, off leaves it.
function togglePickerSelect() {
    pickerMode = pickerMode === 'select' ? 'target' : 'select';
    pickerPicked.clear();
    scheduleDraw();
}

// The picked personas, deleted from SillyTavern with our records of them. One that is this
// screen's own persona takes its working copies with it, so those are asked about first, and the
// screen then moves to the persona SillyTavern uses.
function deletePickedPersonas() {
    const picked = [...pickerPicked];
    // Refusals first, so no question about working copies comes before a refusal.
    const refusal = personaDeleteRefusal(picked);
    if (refusal) { notify(refusal.level, refusal.message); return undefined; }
    return runBusy('personaDelete', 'picker', async started => {
        if (picked.includes(targetAvatar) && !(await confirmDropWorking())) return;
        const result = await deletePersonas(picked, { onStart: started });
        if (!result?.deleted.length) return;
        for (const avatar of result.deleted) pickerPicked.delete(avatar);
        // Those refused stay picked for another try, as in the quick panel. A manager closed meanwhile has
        // left select mode, and stays out of it.
        const mode = pickerPicked.size ? pickerMode : 'target';
        if (result.deleted.includes(targetAvatar)) leaveDeletedPersona();
        pickerMode = mode;
        scheduleDraw();
    });
}

// Off the persona just deleted. The list open meanwhile stays open, with its search: the next one is being picked in it.
function leaveDeletedPersona() {
    const picking = pickerOpen && { ...lists.picker };
    landOnPersona(getState()?.avatar ?? null);
    if (picking) { pickerOpen = true; Object.assign(lists.picker, picking); }
}

// The persona on screen, deleted the same way; the screen moves to the persona SillyTavern uses.
function deleteTargetPersona() {
    const avatar = targetAvatar;
    if (!avatar) return undefined;
    const refusal = personaDeleteRefusal([avatar]);
    if (refusal) { notify(refusal.level, refusal.message); return undefined; }
    return runBusy('personaDelete', 'current', async started => {
        if (!(await confirmDropWorking())) return;
        if (avatar !== targetAvatar) return;
        const result = await deletePersonas([avatar], { onStart: started });
        if (!result?.deleted.includes(avatar)) return;
        // Only if the screen is still on it: moved on meanwhile, it keeps the user's place and work.
        if (targetAvatar === avatar) leaveDeletedPersona();
        scheduleDraw();
    });
}

// The select toggle and, in select mode, the count, select-all over the personas on screen and
// the delete. Built after the list is filled (pickerVisible), and again with every list repaint.
function pickerSelectBox() {
    const box = el('div');
    box.dataset.pmPickerSelect = '1';
    box.append(...pickerSelectRows());
    return box;
}

function pickerSelectRows() {
    const root = getRoot();
    // Off on a SillyTavern build without /persona-delete: select mode exists only to delete.
    const writable = !!root && !root.readOnly && personaDeleteAvailable();
    const selecting = pickerMode === 'select';
    // Named for the one thing the mode does.
    const toggle = actionButton(STRINGS.manager.pickerDeleteToggle, () => togglePickerSelect(), writable && !isBusy('personaDelete'));
    toggle.setAttribute('aria-pressed', selecting ? 'true' : 'false');
    if (selecting) toggle.classList.add('pm-manager-primary');
    const rows = [actionsRow([listSearchButton('picker'), toggle])];
    if (!selecting) return rows;
    const everyPicked = () => pickerVisible.length > 0 && pickerVisible.every(avatar => pickerPicked.has(avatar));
    const pickAll = actionButton(everyPicked() ? STRINGS.quick.selectNone : STRINGS.quick.selectAll, () => {
        // Decided at the tap, over what is on screen then, as a union or a difference, so picks
        // on other pages survive.
        const all = everyPicked();
        for (const avatar of pickerVisible) {
            if (all) pickerPicked.delete(avatar);
            else pickerPicked.add(avatar);
        }
        redrawManagerList('picker');
    }, pickerVisible.length > 0);
    const remove = actionButton(busyLabel('personaDelete', 'picker', STRINGS.quick.bulkPersonaDelete, STRINGS.manager.deletePersonaBusy),
        () => deletePickedPersonas(), writable && pickerPicked.size > 0 && !isBusy('personaDelete'));
    const leave = actionButton(STRINGS.manager.itemSelectEnd, () => togglePickerSelect(), !isBusy('personaDelete'));
    return [selectBar(pickerPicked.size, [pickAll, leave], remove, true)];
}

function personaPicker(ctx) {
    const box = el('div', 'pm-manager-picker');
    // Copy mode announces itself before the tap, with its own way out.
    if (pickerMode === 'copy') {
        box.append(bannerOf('pm-manager-warn', STRINGS.manager.copyHead));
        box.append(noteOf(STRINGS.manager.copyGuide));
        box.append(actionsRow([actionButton(STRINGS.manager.copyCancel, () => closeCopyPicker(), true)]));
    }
    // Filled first: the select bar reads which personas it shows.
    const list = el('div');
    list.dataset.pmList = 'picker';
    fillPickerList(list, ctx);
    // Select mode is for deleting, so copy mode, which writes onto a persona, has no toggle.
    if (pickerMode === 'copy') box.append(actionsRow([listSearchButton('picker')]));
    else box.append(pickerSelectBox());
    if (lists.picker.open) box.append(listSearchRow('picker'));
    // Order and view on one line, each its own setting, apart from the quick panel's.
    const viewRow = el('div', 'pm-manager-pickrow pm-manager-pickerorder');
    viewRow.append(pickerSortSelect());
    viewRow.append(pickerViewSelect());
    box.append(viewRow);
    box.append(list);
    return box;
}

function fillPickerList(container, ctx) {
    pickerThumbs.harvest(container);
    container.replaceChildren();
    // Before the early returns: select-all acts on this, and an empty list shows no persona.
    pickerVisible = [];
    const personas = Object.entries(ctx?.powerUserSettings?.personas ?? {});
    if (!personas.length) {
        container.append(noteOf(STRINGS.manager.personasUnavailable));
        return;
    }
    const root = getRoot();
    const { pageSizeRoster, pickerSortBy, pickerViewMode: viewMode, rosterTileColumns: columns, rosterTileRows: rows } = root.settings;
    // The picker's own order (pickerSortBy), by the measures the quick panel's list sorts on;
    // the avatar id breaks ties so same-named personas keep their order between draws.
    let entries = sortEntries(personas.map(([avatar, name]) => ({ avatar, name: String(name ?? '') })), pickerSortBy, {
        personas: root.personas,
        lastUsed: root.lastUsed,
        descriptions: ctx.powerUserSettings.persona_descriptions,
        collator: LIST_COLLATOR,
    });
    const ui = lists.picker;
    const query = ui.open ? ui.query.trim() : '';
    if (query) {
        entries = searchPersonas(ctx, root, entries, query);
        if (!entries.length) { container.append(emptyBlock(STRINGS.common.searchNoHits)); return; }
    }
    // The picker shares the roster's page size: columns times rows for tiles (quickbar.js fillRosterList).
    const paged = pageOf(entries, ui.page, viewMode !== 'list' && columns && rows ? columns * rows : pageSizeRoster);
    ui.page = paged.page;
    pickerVisible = paged.slice.map(({ avatar }) => avatar);
    const used = inUseAvatar();
    if (viewMode !== 'list') {
        const grid = el('div', 'pm-quickbar-tiles');
        // A chosen column count wins; otherwise the CSS auto fill decides.
        if (columns) grid.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
        for (const entry of paged.slice) grid.append(pickerTile(ctx, entry, query, viewMode === 'tilesNamed'));
        container.append(grid);
    } else {
        for (const { avatar, name, why } of paged.slice) {
            const row = el('div', 'pm-row pm-manager-personarow');
            const url = thumbnailUrl(ctx, avatar);
            if (url) row.append(pickerThumbs.take('pm-quickbar-rowimg', url));
            const text = el('div', 'pm-quickbar-rowtext');
            const top = el('div', 'pm-quickbar-rowtop');
            top.append(markedText('pm-manager-name', name, query));
            // Found by it, it is on the line under the name, as in the quick panel.
            const title = why?.field === 'title' ? null : titleTag(ctx, avatar, query);
            if (title) top.append(title);
            text.append(top);
            const found = whyLine(why, query);
            if (found) text.append(found);
            row.append(text);
            const locked = lockMark(ctx, avatar);
            if (locked) row.append(locked);
            if (avatar === used) row.append(el('span', 'pm-manager-count', STRINGS.manager.inUse));
            // getPersona only reads: listing must not create entries.
            if (!getPersona(root, avatar)) row.append(el('span', 'pm-manager-count', STRINGS.manager.notAdoptedTag));
            // The tick marks the target, or in select mode the pick.
            row.append(checkMark(pickerMode === 'select' ? pickerPicked.has(avatar) : avatar === targetAvatar));
            markPickerPick(row, avatar);
            makeRowActivatable(row, () => pickPersona(avatar));
            container.append(row);
        }
    }
    const pager = pagerRow(paged, ui, () => redrawManagerList('picker'));
    if (pager) container.append(pager);
}

/* Drag to reorder items. Pointer events, since dragstart never fires for touch on
   Android Chromium. Armed by a handle only, so a scroll starting on a row is still a
   scroll. State is an id and numbers; every frame re-queries nodes by id. */
// A finger on the framing picture or a drag handle. A redraw would replace the node
// under it and kill the gesture, so draws wait for the finger, then run once.
let gestureHeld = false;
let drawWaitingOnGesture = false;

function releaseGestureDraw() {
    if (gestureHeld || dragSectionId !== null || !drawWaitingOnGesture) return;
    drawWaitingOnGesture = false;
    scheduleDraw();
}

let dragSectionId = null;
let dragOverSection = null;
let dragAutoScroll = 0;

// Also called on every teardown: a redraw destroys the capturing handle, which then
// never fires pointerup, leaving the drag armed, the auto-scroll running, and a later
// tap on any handle moving a section to the stale target.
function clearDragState() {
    dragSectionId = null;
    dragOverSection = null;
    if (dragAutoScroll) { cancelAnimationFrame(dragAutoScroll); dragAutoScroll = 0; }
    const host = document.getElementById(PANEL_ID);
    for (const node of host?.querySelectorAll('.pm-dragging, .pm-dragover, .pm-dragover-after') ?? []) {
        node.classList.remove('pm-dragging', 'pm-dragover', 'pm-dragover-after');
    }
    releaseGestureDraw();
}

// The row under the pointer, measured from row rects (the capture sends every move to
// the handle). Answers a section id, since a search filters the rendered rows, and
// after: true below the last row's midpoint, the only way to reach the end.
function dropTargetAt(clientY) {
    const host = document.getElementById(PANEL_ID);
    const rows = [...(host?.querySelectorAll('[data-pm-section]') ?? [])];
    if (!rows.length) return null;
    for (const row of rows) {
        const r = row.getBoundingClientRect();
        if (clientY < r.top + r.height / 2) return { sectionId: row.dataset.pmSection ?? null, after: false };
    }
    return { sectionId: rows[rows.length - 1].dataset.pmSection ?? null, after: true };
}

// The rule is drawn on the edge the drop lands against: above the row, or below it
// for after.
function paintDragOver(target) {
    const host = document.getElementById(PANEL_ID);
    for (const row of host?.querySelectorAll('[data-pm-section]') ?? []) {
        const hit = dragSectionId !== null && !!target && row.dataset.pmSection === target.sectionId;
        row.classList.toggle('pm-dragover', hit && !target.after);
        row.classList.toggle('pm-dragover-after', hit && !!target.after);
    }
}

// Scrolls while the finger is near the scroller's edge. One geometry pass per frame,
// reads before writes; pointermove only records the finger, and the frame also
// tracks the target while the list scrolls under a still finger.
function startAutoScroll(getY) {
    if (dragAutoScroll) return;
    const step = () => {
        const host = document.getElementById(PANEL_ID);
        const scroller = host?.querySelector('.pm-scroll');
        if (!scroller || dragSectionId === null) { dragAutoScroll = 0; return; }
        const y = getY();
        // Reads first: every row rect, then the scroller's own box.
        dragOverSection = dropTargetAt(y);
        const r = scroller.getBoundingClientRect();
        // Writes after: the highlight classes, then the scroll position.
        paintDragOver(dragOverSection);
        const margin = 48;
        if (y < r.top + margin) scroller.scrollTop -= Math.ceil((r.top + margin - y) / 4);
        else if (y > r.bottom - margin) scroller.scrollTop += Math.ceil((y - (r.bottom - margin)) / 4);
        dragAutoScroll = requestAnimationFrame(step);
    };
    dragAutoScroll = requestAnimationFrame(step);
}

function dragHandle(sectionId, writable) {
    const handle = el('button', 'pm-manager-btn pm-draghandle', '⠿');
    handle.type = 'button';
    // Dragged only: with the keyboard an item moves by [위로 이동] and [아래로 이동] in its [⋯].
    handle.tabIndex = -1;
    handle.setAttribute('aria-label', STRINGS.manager.dragHandle);
    handle.title = STRINGS.manager.dragHandle;
    if (!writable) {
        disable(handle);
        return handle;
    }
    let lastY = 0;
    // Whether any pointermove fired: the frame loop finds a target even under a still
    // finger, so a plain tap would otherwise redraw the panel for nothing.
    let moved = false;
    handle.addEventListener('pointerdown', e => {
        // Left button or touch only; the capture keeps later moves on this handle.
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        // A tap fires no pointermove, so a stale target from an interrupted drag must go.
        dragOverSection = null;
        dragSectionId = sectionId;
        moved = false;
        lastY = e.clientY;
        handle.setPointerCapture?.(e.pointerId);
        handle.closest('[data-pm-section]')?.classList.add('pm-dragging');
        startAutoScroll(() => lastY);
    });
    handle.addEventListener('pointermove', e => {
        if (dragSectionId === null) return;
        e.preventDefault();
        // Only the finger position; startAutoScroll's frame does the layout work.
        moved = true;
        lastY = e.clientY;
    });
    const finish = () => {
        if (dragSectionId === null) return;
        const id = dragSectionId;
        // Measured at release: the frame loop's target can be a frame behind, or missing if
        // the release beats the first frame. A drag that never moved drops nothing.
        const onto = moved ? dropTargetAt(lastY) : null;
        clearDragState();
        if (onto) dropSectionAt(id, onto);
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', () => clearDragState());
    // The capture is dropped when the node leaves the document, with no pointerup.
    handle.addEventListener('lostpointercapture', () => clearDragState());
    return handle;
}

function dropSectionAt(sectionId, target) {
    const after = guardWrite();
    if (!after) return;
    const { persona } = after;
    // Indices resolved against the data now; a section deleted mid-drag has none and
    // nothing moves.
    const { sections } = persona;
    const onto = sections.findIndex(sec => sec.id === target?.sectionId);
    const from = sections.findIndex(sec => sec.id === sectionId);
    // Dropping an item on itself is a tap that travelled a few pixels, not a move.
    if (onto === -1 || from === -1 || onto === from) { scheduleDraw(); return; }
    // reorderSection splices the item out first, shifting later indices down by one, so
    // a downward drag needs one less.
    const adjusted = onto > from ? onto - 1 : onto;
    const toIndex = target?.after ? adjusted + 1 : adjusted;
    if (!reorderSection(persona, sectionId, toIndex)) { scheduleDraw(); return; }
    // The handle's press leaves the focus where it was, and a focused field holds every redraw: the
    // list would keep the old order under the next drag.
    const field = document.activeElement;
    if (field && isTextEntry(field) && document.getElementById(PANEL_ID)?.contains(field)) field.blur();
    commit('section-move', findSection(persona, sectionId)?.name ?? '');
}

function headerRow(ctx) {
    const head = el('div', 'pm-manager-header pm-mass');
    head.append(personaPickerButton(ctx));
    // The fixed header: one tap from every tab, the editor and the picker. Reads only, so an
    // unmanaged or read-only persona copies too.
    const copy = actionButton(STRINGS.common.copyDescription,
        () => { void copyAndSay(storedDescription(targetAvatar)); }, !!targetAvatar);
    copy.setAttribute('aria-label', STRINGS.common.copyDescriptionAria);
    head.append(asCopyIcon(copy));
    head.append(actionButton(STRINGS.common.close, () => requestClose(), true));
    return head;
}

/* The active tab tapped again goes to the top of its screen, and from the top to the end. The tabs are under
   the thumb, and no edge of the body is free for a button of its own: every row ends in tools. An arrow
   after the word (style.css, data-pm-end) says where the tap goes; none where all of it is in view. */
const END_SLACK_PX = 24;
const TOP_SLACK_PX = 40;
// A tap this soon after a tab opened or a jump is its double tap, and would undo it.
const TAB_SETTLE_MS = 500;
let tabTappedAt = 0;

const bodyScroll = () => document.querySelector(`#${PANEL_ID} > .pm-scroll`);

function endOf(scroll) {
    if (!scroll || scroll.scrollHeight - scroll.clientHeight <= END_SLACK_PX) return null;
    return scroll.scrollTop > TOP_SLACK_PX ? 'up' : 'down';
}

// From the middle a tap goes to the top, and a second one right after it on to the end. The second tap of a double tap
// on any other jump, or on a tab just opened, is dropped.
let lastJump = null;
function jumpToEnd() {
    const scroll = bodyScroll();
    const end = endOf(scroll);
    if (!end || (Date.now() - tabTappedAt < TAB_SETTLE_MS && lastJump !== 'up')) return;
    tabTappedAt = Date.now();
    lastJump = end;
    scroll.scrollTop = end === 'up' ? 0 : scroll.scrollHeight;
    paintTabEnd();
}

function paintTabEnd() {
    const tab = document.querySelector(`#${PANEL_ID} .pm-manager-tab-active`);
    if (!tab) return;
    const end = endOf(bodyScroll());
    if ((tab.dataset.pmEnd ?? null) === end) return;
    if (end) tab.dataset.pmEnd = end;
    else delete tab.dataset.pmEnd;
    tab.title = end ? STRINGS.manager.tabEnds[end] : '';
}

// The height the full text's view line covers at the top of the view.
const fullBar = scroll => scroll.querySelector('.pm-full-views')?.offsetHeight ?? 0;
const fullHeads = () => document.querySelectorAll(`#${PANEL_ID} .pm-full-itemhead`);

// The box of one item, brought to the top of the view. The last ones do not get that far, so what was jumped to is
// remembered with where the view stood then.
let jumped = null;
function goToFullItem(index) {
    const scroll = bodyScroll();
    const head = fullHeads()[index];
    if (!scroll || !head) return;
    scroll.scrollTop += head.getBoundingClientRect().top - scroll.getBoundingClientRect().top - fullBar(scroll);
    jumped = { index, top: scroll.scrollTop };
}

// The item in view, on the select that leads to them: one that names another item cannot lead to it.
function paintFullGoTo() {
    const go = document.querySelector(`#${PANEL_ID} .pm-full-goto`);
    if (!go) return;
    const scroll = bodyScroll();
    const line = scroll.getBoundingClientRect().top + fullBar(scroll) + 40;
    let at = 0;
    if (jumped?.top === scroll.scrollTop) at = jumped.index;
    else fullHeads().forEach((head, index) => { if (head.getBoundingClientRect().top <= line) at = index; });
    if (go.value !== String(at)) go.value = String(at);
}

function onBodyScroll() {
    paintTabEnd();
    paintFullGoTo();
    // [수정] of a selection longer than the view stays in view.
    if (document.querySelector(`#${PANEL_ID} .pm-revise-popup:not(.pm-hidden)`)) followRevisePopup();
}

// current: the tab shown as selected, null while the picker covers the tab body.
function tabsRow(current) {
    const row = el('div', 'pm-manager-tabs');
    row.setAttribute('role', 'tablist');
    for (const key of TAB_KEYS) {
        const active = key === current;
        const btn = el('button', `pm-manager-tab${active ? ' pm-manager-tab-active' : ''}`, STRINGS.manager.tabs[key]);
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        btn.addEventListener('click', () => {
            // The picker's way back to the tab it covers is that tab's own button.
            if (managerTab === key && !pickerOpen) { jumpToEnd(); return; }
            tabTappedAt = Date.now();
            lastJump = null;
            stashDraft();
            // The picker covers the tab body, so a tab tap closes it, copy mode included.
            pickerOpen = false;
            pickerMode = 'target';
            managerTab = key;
            if (key === 'history') enterHistory();
            closeRows();
            scheduleDraw();
        });
        row.append(btn);
    }
    return row;
}

/* The outside-edit banner with its two ways out, as in the quick panel. Absorb is off, with the
   reason under it, when the text cannot be divided over the items: it overwrites bodies before
   commit could refuse. */
function divergedBox(s, writable, reason) {
    const box = bannerOf('pm-manager-warn', importHeld(s.persona, s.avatar)
        ? STRINGS.quick.divergedBannerImported : STRINGS.manager.divergedBanner);
    const plan = planAbsorb(s.persona, archivedDescription(s.avatar));
    box.append(actionsRow([
        actionButton(STRINGS.quick.divergeAbsorb, () => absorbOutsideTarget(), writable && plan.ok,
            '', plan.ok ? reason : absorbRefusal(plan.reason)),
        actionButton(STRINGS.quick.divergeRevert, () => revertOutsideTarget(), writable, '', reason),
    ]));
    return spentBySave(box, 'outside');
}

// The screen edits a persona the chat does not use: said once, with the two ways to line them up.
function notInUseBox() {
    const box = bannerOf('pm-manager-inuse', STRINGS.manager.notInUseBanner);
    const switching = isBusy('switch');
    box.append(actionsRow([
        actionButton(busyLabel('switch', targetAvatar, STRINGS.manager.useInChat, STRINGS.quick.switching),
            () => useTargetInChat(), !switching),
        actionButton(STRINGS.manager.goToInUse, () => { const used = inUseAvatar(); if (used) selectTarget(used); }, true),
    ]));
    return box;
}

// One switch at a time (runBusy): the persona event it raises redraws this screen and may run
// the automatic name, and a second tap in between would start it again.
function useTargetInChat() {
    const avatar = targetAvatar;
    if (!avatar) return undefined;
    const name = personaNameOf(freshContext(), avatar);
    return runBusy('switch', avatar, started => { started(); return switchToPersona(avatar, name); });
}

// Where the sticky rows end on screen, for the toast offset in style.css, and how much the pinned row at the bottom
// covers; measured after the draw.
const stickyTask = frameTask(() => {
    const host = document.getElementById(HOST_ID);
    // Where the scrolling body starts: under the header, and under the tab row where that is on top.
    const scroll = host?.querySelector('.pm-manager-panel > .pm-scroll');
    if (!scroll) return;
    host.style.setProperty('--pm-sticky-h', `${Math.max(0, Math.round(scroll.getBoundingClientRect().top))}px`);
    // What gets the focus, and the line being typed, stop above it: an editing screen's buttons, which take two lines
    // on a narrow phone or in large type, or a list's pages.
    const pinned = Math.max(0, ...[...scroll.querySelectorAll('.pm-manager-editorfoot, .pm-pager')].map(row => row.offsetHeight));
    scroll.style.scrollPaddingBottom = pinned ? `${pinned + 10}px` : '';
    paintTabEnd();
});

function drawManager() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    enumCache = null;
    applyShapeClass(panel);
    if (gestureHeld || dragSectionId !== null) { drawWaitingOnGesture = true; return; }
    if (drawPress.wait(panel)) return;
    drawWaitingOnGesture = false;
    rowNodes.clear();
    clearDragState();
    if (drawHold.wait(panel)) return;

    // One read for the whole draw; drawing is synchronous and no handler keeps either.
    const ctx = freshContext();
    const s = targetState();

    // .pm-scroll scrolls inside the clipped panel and emptying it clamps scrollTop to 0, so each
    // screen's offset is saved and restored, as is editor typing: the draw a blur releases would
    // otherwise rebuild the textarea from the stored text.
    const oldScroll = panel.querySelector('.pm-scroll');
    // First, as it can end the revise screen: with every body blank there is nothing to revise.
    if (reviseActive && s?.persona) followRevise(s.persona);
    const screen = screenKey();
    const same = screen === lastScreen;
    const before = oldScroll ? placeIn(oldScroll) : null;
    if (lastScreen !== null && before && !placeWaiting) placeByScreen.set(lastScreen, before);
    // Once all of it is drawn.
    const putBack = () => {
        if (!same) placeWaiting = placeByScreen.get(screen) ?? null;
        const top = placeWaiting ? placeAgain(placeWaiting, scroll) : same ? (before?.top ?? 0) : 0;
        if (!listOnItsWay()) placeWaiting = null;
        if (scroll.scrollTop !== top) scroll.scrollTop = top;
        // In this very frame: a frame later the tab's word moved aside and back with every draw.
        paintTabEnd();
        paintFullGoTo();
    };
    const scrolls = same ? boxScrolls(panel) : new Map();
    lastScreen = screen;
    const typed = editorDirty ? fieldSnapshot(openEditorField(panel)) : null;
    // The revise edit box too, also parked in module state: the restore below only bridges
    // draws that both show the box.
    const reviseField = panel.querySelector('.pm-revise-input');
    const reviseTyped = fieldSnapshot(reviseField);
    if (reviseEditing && reviseField) reviseEditing.typed = reviseField.value;
    typedGroup = fieldSnapshot(panel.querySelector('.pm-quickbar-newlabel-input'));
    // Full-text typing is parked on the working copies, which the rebuild draws from.
    harvestFullTexts();

    // The scroll box itself is kept: a new one per draw would stop a fling dead.
    const keepScroll = !!oldScroll && oldScroll.parentNode === panel;
    pickerThumbs.clear();
    pickerThumbs.harvest(oldScroll);
    if (keepScroll) {
        for (const child of [...panel.children]) if (child !== oldScroll) child.remove();
        oldScroll.replaceChildren();
    } else {
        panel.replaceChildren();
    }
    // Header, tabs and band stay outside .pm-scroll: as a sticky bar inside it, content
    // showed through the theme's translucent tint.
    const sticky = el('div', 'pm-manager-sticky');
    // The band names the screen in front: the picker or an editing screen over a tab.
    const bandWord = pickerOpen ? STRINGS.manager.pickerTitle
        : (managerTab === 'compose' && fullActive) ? STRINGS.manager.fullTextOpen
            : (managerTab === 'versions' && reviseActive) ? STRINGS.manager.reviseOpen
                : STRINGS.manager.tabs[managerTab];
    sticky.append(headerRow(ctx));
    /* The tab row and the band are the panel's own children, placed by style.css: under the
       header on a mouse screen, and the tab row under the scrolling body on a phone, where the
       thumb reaches it. */
    const tabs = tabsRow(pickerOpen ? null : managerTab);
    const band = bandRow(bandWord);
    const scroll = keepScroll ? oldScroll : el('div', 'pm-scroll');
    if (!keepScroll) scroll.addEventListener('scroll', onBodyScroll, { passive: true });
    // In the order a mouse screen shows them, which the keyboard follows.
    if (!keepScroll) panel.append(scroll);
    scroll.before(sticky, tabs, band);

    const body = el('div', 'pm-manager-body');
    scroll.append(body);
    // Toasts are lifted into this host (quickbar.js liftToasts); style.css starts them under the
    // sticky rows, which hold the close, copy and picker buttons.
    stickyTask.schedule();

    if (pickerOpen) {
        body.append(personaPicker(ctx));
        putBack();
        // Returns before the tail below, so the search focus is taken here too.
        if (focusSearch) takeSearchFocus();
        return;
    }

    if (!s) {
        body.append(noteOf(STRINGS.manager.stateUnread));
        return;
    }
    // readOnly means a newer build owns this data (ambiguous: see targetState); every
    // writing control is disabled, with the reason on screen.
    const writable = targetWritable(s);
    const reason = writeReason(s);
    if (s.ambiguous) body.append(bannerOf('pm-manager-warn', STRINGS.manager.ambiguous));
    if (s.readOnly) body.append(bannerOf('pm-manager-warn', STRINGS.common.readOnly));

    if (!s.avatar) {
        body.append(noteOf(STRINGS.manager.pickPersonaHere));
        return;
    }
    // The full text or the revise screen covers the tab; the body editor opens inside its item's row.
    const overTab = (managerTab === 'compose' && fullActive) || (managerTab === 'versions' && reviseActive);
    if (!Object.hasOwn(ctx?.powerUserSettings?.personas ?? {}, s.avatar)) {
        body.append(bannerOf('pm-manager-warn', STRINGS.manager.personaGone));
    } else {
        // Edits here reach the chat only once the persona is the one in use. Left off while a text
        // is edited, when the header's second line says it and the text needs the height.
        const used = inUseAvatar();
        const editing = overTab || (managerTab === 'compose' && openVariant);
        if (used && used !== s.avatar && !editing) body.append(notInUseBox());
    }

    // Labels are shared and read nothing of this persona, so the tab works before adoption.
    if (!s.persona && managerTab === 'labels') {
        // No heading: the tab strip and the band already name the tab.
        const group = el('div', 'pm-manager-group');
        group.append(labelsTab(s));
        body.append(group);
        putBack();
        // Returns before the tail too.
        if (focusSearch) takeSearchFocus();
        return;
    }

    if (!s.persona) {
        body.append(noteOf(STRINGS.manager.notAdopted));
        // A persona just made is where a file mostly goes, so it needs no 관리 시작 first.
        const [importButton, importInput] = personaImport(writable, reason);
        body.append(actionsRow([actionButton(STRINGS.manager.adoptButton, () => adoptTarget(), writable, '', reason), importButton]), importInput);
        // Beside 관리 시작: how adopting takes the description in (the drawer's same setting).
        body.append(adoptModeRow(s, writable, ['pm-row pm-manager-headingrow', 'pm-manager-name', 'pm-manager-select']));
        return;
    }

    if (ctx && hasDiverged(ctx, s.avatar, s.persona)) body.append(divergedBox(s, writable, reason));

    const missing = compose(s.persona).missing;
    if (missing.length) {
        body.append(bannerOf('pm-manager-warn', STRINGS.manager.missingBanner(missing.length, missing.join(', '))));
    }

    // The last delete can be taken back until anything else is saved. Left off the screens over
    // the tab: their working copies are not part of the undo.
    const undo = peekUndo(s.avatar, s.persona);
    if (undo && !overTab) body.append(undoBox(undo, writable, reason));

    const group = el('div', 'pm-manager-group');
    if (managerTab === 'versions') group.append(versionsTab(s, writable, reason));
    else if (managerTab === 'history') group.append(historyTab(s, writable, reason));
    else if (managerTab === 'assets') group.append(assetsTab(s, writable, reason));
    else if (managerTab === 'labels') group.append(labelsTab(s));
    else group.append(composeTab(s, writable, reason));
    body.append(group);

    // A text field does not get its focus back: it would reopen the keyboard the user just closed. Other
    // controls do (dom.js keepingFocus).
    if (typed) {
        restoreField(panel.querySelector('.pm-manager-editor-text'), typed);
        // The editor printed the stored body's size before the typing came back.
        refreshSizeLines();
    }
    if (reviseTyped) restoreField(panel.querySelector('.pm-revise-input'), reviseTyped);
    // With what was typed back in its field, which is as tall as its text.
    putBack();
    putBoxScrolls(panel, scrolls);
    if (reviseScrollToBox) {
        reviseScrollToBox = false;
        try { panel.querySelector('.pm-revise-box')?.scrollIntoView({ block: 'nearest' }); } catch { /* best effort */ }
    }
    // Last, so it moves the finished panel rather than one still being built.
    if (focusSearch) takeSearchFocus();
    if (focusEditor) takeEditorFocus(panel);
    if (foldedSection) showFoldedSection(panel);
}

/* Lifecycle */

function onOpenRequest(e) {
    const detail = e?.detail;
    if (!detail || !TAB_KEYS.includes(detail.tab)) return;
    // First: the dispatch is synchronous and the quick panel reads this right after it.
    detail.handled = true;
    openManager(detail.tab);
    // The quick panel's [편집]: straight to the whole description in its boxes.
    if (detail.full && detail.tab === 'compose' && targetState()?.persona) openFullText();
}

// Called by the settings screen after an import replaces the root: the listing and the drafts
// describe the old tree, and drafts would resurface old text over imported bodies that reuse ids.
// The modal hides the import button; the redraw is a safeguard.
export function invalidateManagerCaches() {
    assetState = { avatar: null, list: [], error: null, loading: false };
    // languageMemo is keyed on ids the imported tree can reuse.
    diffMemo = [];
    languageMemo.clear();
    placeByScreen.clear();
    openAtClose = null;
    clearDrafts();
    storeDrafts(browserStorage());
    // Both hold parts of the replaced tree.
    clearUndo();
    clearCombo();
    if (typeof document !== 'undefined' && document.getElementById(HOST_ID)) scheduleDraw();
}

export function mountManager() {
    if (mounted || typeof document === 'undefined') return;
    mounted = true;
    const back = loadDrafts(browserStorage(), getRoot()?.personas);
    if (back) notify('info', STRINGS.manager.draftsBack(back));
    track(cleanups, document, 'visibilitychange', onPageHidden);
    track(cleanups, document, 'pm:open-manager', onOpenRequest);
    // Redraws on every state change, since writability and the data can change under it
    // (the target itself does not follow the active persona).
    track(cleanups, document, 'pm:changed', () => {
        if (document.getElementById(HOST_ID)) scheduleDraw();
    });
}

export function unmountManager() {
    // What is typed stays in the browser's storage for the next start.
    keepTyping();
    leaveDrafts();
    closeManager();
    runCleanups(cleanups);
    placeByScreen.clear();
    openAtClose = null;
    clearUndo();
    clearCombo();
    resetTokens();
    mounted = false;
    managerTab = 'compose';
    historyMode = 'diff';
}
