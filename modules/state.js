// Which persona is active and what its data is; everything the UI needs goes through here.
import {
    MODULE_NAME, migrate, getPersona, ensurePersona, liveVariant, keepLeftOut, findSection, findVersion, usageBytes, textSignature, makeId, ADOPT_MODES,
    appendSection, DEFAULT_SETTINGS, normalizeSetting,
} from './store.js';
import {
    resolveAvatar, findDuplicateNames, loadPreciseApi, freshContext, selectedAvatarFromDom, paintPersonaScreen,
} from './ctx.js';
import { writeDescription, hasDiverged, compose, composePicked, markComposed, composesAsBefore, planAbsorb, saysTheSame } from './compose.js';
import { addLog, snapshot, keepNextSave, capHistory } from './history.js';
import { splitDescription, seedFromSplit, splitOwnSections, seedOwnSections, sameText } from './classify.js';
import { STRINGS } from './strings.js';
import { clearSearchCaches } from './search-pure.js';
import { resolveFolderKey, listAssets, pinAssetSelections } from './assets.js';
import { recordUse } from './roster.js';
import { keepingUndo } from './manager-pure.js';
import { versionApplicable, selectionSaved, rememberCombo } from './quickbar-pure.js';

let preciseApi = null;
let cache = null;

// No exported function takes a context (a kept one goes stale); each asks the provider once.
let provider = freshContext;

// For tests; call with nothing to restore the real provider.
export function setContextProvider(fn) {
    provider = (typeof fn === 'function') ? fn : freshContext;
}

export async function initPrecise() { preciseApi = await loadPreciseApi(); }

// The optional precise api, or null (see loadPreciseApi); callers verify what it says.
export function getPreciseApi() { return preciseApi; }

// After a change of what SillyTavern stores for a persona. A failure there takes nothing back here.
export function showInSillyTavern(ctx, avatarId, activeAvatar) {
    try {
        paintPersonaScreen(globalThis.document, ctx, avatarId, { active: avatarId === activeAvatar, api: preciseApi });
    } catch (e) { console.warn(`[${MODULE_NAME}] persona screen not updated`, e); }
}

export function resetState() {
    // destroy() leaves no module state, or a re-enable serves the previous session's data.
    preciseApi = null;
    cache = null;
    autoRefusal = null;
    autoAbsorbAt.clear();
    filledRun = null;
    clearSearchCaches();
}

function rootOf(ctx) {
    const stored = ctx.extensionSettings[MODULE_NAME];
    // Only a plain object is a root: for anything else migrate returns a fresh copy per call.
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) ctx.extensionSettings[MODULE_NAME] = {};
    return migrate(ctx.extensionSettings[MODULE_NAME]);
}

export function getRoot() {
    const ctx = provider();
    return ctx ? rootOf(ctx) : null;
}

export function getState() { return cache; }

// On demand for the settings screen; in refresh() it would stringify the tree per event.
export function readUsageBytes() {
    const ctx = provider();
    return ctx ? usageBytes(rootOf(ctx)) : 0;
}

// Who is active according to this context; a write re-asks without rebuilding the cache, which
// would hide a disagreement with it.
function resolveActive(ctx) {
    const pu = ctx.powerUserSettings ?? {};
    const preciseAvatar = preciseApi?.user_avatar ?? null;
    // The tile walk (five markers over every tile) only matters when the precise api names no
    // listed persona, since resolveAvatar takes the precise answer first.
    const preciseListed = !!preciseAvatar && Object.hasOwn(pu.personas ?? {}, preciseAvatar);
    return resolveAvatar({
        preciseAvatar,
        // Read per call, like the context: SillyTavern's list moves when the user switches.
        domAvatar: preciseListed || typeof document === 'undefined' ? null : selectedAvatarFromDom(document),
        lockedAvatar: ctx.chatMetadata?.persona ?? null,
        name1: ctx.name1,
        personas: pu.personas,
    });
}

// Who is active right now, asked of the live context as every save asks it (the cache can lag an
// event behind).
export function activeNow() {
    const ctx = provider();
    return ctx ? resolveActive(ctx) : { avatar: null, source: 'none', ambiguous: false };
}

export function ambiguousNow() { return activeNow().ambiguous; }

function refreshWith(ctx) {
    const root = rootOf(ctx);
    const pu = ctx.powerUserSettings ?? {};
    const resolved = resolveActive(ctx);

    const persona = resolved.avatar ? getPersona(root, resolved.avatar) : null;
    // Stale asset data is dropped the moment the persona changes, so no macro injects it.
    const sameAvatar = !!cache && cache.avatar === resolved.avatar;
    // The one place a persona switch is known (so the only recordUse caller); the first
    // refresh records the persona at load. A newer build's root is left alone.
    if (resolved.avatar && !sameAvatar && !root.readOnly) {
        recordUse(root, resolved.avatar, Date.now(), root.settings.lastUsedCap);
        // Saved once per real switch; a load is none.
        if (cache) ctx.saveSettingsDebounced?.();
    }
    cache = {
        root,
        settings: root.settings,
        avatar: resolved.avatar,
        source: resolved.source,
        ambiguous: resolved.ambiguous,
        // The name in use first: that one locks the writes, and the warnings name the first.
        duplicateNames: findDuplicateNames(pu.personas).sort((a, b) => (b === ctx.name1) - (a === ctx.name1)),
        persona,
        diverged: persona ? hasDiverged(ctx, resolved.avatar, persona) : false,
        assetNames: sameAvatar ? cache.assetNames : [],
        assetPaths: sameAvatar ? cache.assetPaths : new Map(),
        assetError: sameAvatar ? cache.assetError : null,
        // Whether assetPaths is the folder's listing; false while one is awaited or after it failed.
        assetsListed: sameAvatar ? cache.assetsListed === true : false,
        readOnly: !!root.readOnly,
    };
    return cache;
}

export function refresh() {
    const ctx = provider();
    // No context: null, not the previous answer passed off as current.
    return ctx ? refreshWith(ctx) : null;
}

/* Seeds a record per settings.adoptSplitMode ('own' keeps the description's own sections only if
   they compose back to the same text); returns items filled, 0 when it went in whole. */
function seedDescription(persona, description, makeIdFn, settings) {
    const mode = settings.adoptSplitMode;
    if (mode === 'own') {
        const own = splitOwnSections(description);
        if (own) {
            // Tried on a copy, kept only if it reproduces the description.
            const trial = structuredClone(persona);
            seedOwnSections(trial, own, makeIdFn);
            if (sameText(compose(trial).text, description)) {
                Object.assign(persona, trial);
                return persona.sections.length;
            }
        }
    }
    const split = mode === 'defaults'
        ? splitDescription(description, persona.sections.map(section => section.name))
        : null;
    if (split) return seedFromSplit(persona, split, makeIdFn, settings.defaultHeadingFormat);
    if (mode !== 'defaults' && String(description ?? '').trim()) {
        // One untitled 전문 item in place of the shipped names, so no heading format prints a title
        // over it: the description stays exactly as written.
        persona.sections = [];
        persona.variants = {};
        persona.activePicks = {};
        appendSection(persona, { name: STRINGS.classify.wholeName, untitled: true }, makeIdFn, description, 0);
        return 0;
    }
    persona.variants[persona.sections[0].id][0].text = description;
    // Whole means exactly: a heading format would prefix a title on the first write.
    if (String(description ?? '').trim()) persona.headingFormat = 'none';
    return 0;
}

// Creates our record for avatarId, seeded from its existing SillyTavern description. mode, when
// given, replaces settings.adoptSplitMode for this one record.
function createRecord(ctx, root, avatarId, mode) {
    const settings = mode ? { ...root.settings, adoptSplitMode: mode } : root.settings;
    const persona = ensurePersona(root, avatarId, ctx.uuidv4);
    const description = ctx.powerUserSettings?.persona_descriptions?.[avatarId]?.description ?? '';
    const filled = seedDescription(persona, description, ctx.uuidv4, settings);
    // A birth log line keeps the pruner off, as it cannot see renamed or reordered sections.
    const detail = filled ? STRINGS.manager.logDetails.importedSplit(filled) : STRINGS.manager.logDetails.imported;
    addLog(persona, 'import', detail, Date.now());
    /* 'defaults' moves the text under the shipped titles and reorders it (adoptModeResults says
       so). SillyTavern gets that text now: marked as written while still holding the old one, the
       next unrelated save (a tag) rewrote the prompt unannounced, and an edit in SillyTavern's box
       found none of the new titles to split along. */
    const active = settings.adoptSplitMode === 'defaults' ? resolveActive(ctx) : null;
    if (active && !active.ambiguous && !sameText(compose(persona).text, description)) {
        writeDescription(ctx, avatarId, persona, active.avatar);
        showInSillyTavern(ctx, avatarId, active.avatar);
    } else {
        markComposed(persona, description);
        ctx.saveSettingsDebounced();
    }
    tellWritten(avatarId, persona);
    return persona;
}

// The avatar's record for a write, or null. A newer build's root is a copy (store.js futureView): what is written
// there is never stored.
export function writableRecord(avatarId) {
    const root = getRoot();
    return root && !root.readOnly ? getPersona(root, avatarId) : null;
}

// A log line on the avatar's record, if it still has one, saved.
export function logFor(avatarId, kind, detail) {
    const persona = writableRecord(avatarId);
    if (!persona) return;
    addLog(persona, kind, detail, Date.now());
    provider()?.saveSettingsDebounced?.();
}

/* The one way a setting changes. Refused on a read-only root and for a key the defaults do not
   name; held to the values the screens offer (store.js normalizeSetting); saved, and announced
   on pm:changed, so both screens and the settings drawer follow at once. quiet stores a mere
   preference (a fold, the group filter a draw falls back from) without a save of its own: a
   save posts every extension's settings, and the value rides along with the next one. Answers
   whether the stored value changed. */
export function writeSetting(key, value, { quiet = false } = {}) {
    const root = getRoot();
    if (!root || root.readOnly || !Object.hasOwn(DEFAULT_SETTINGS, key)) return false;
    const next = normalizeSetting(key, value);
    if (Object.is(root.settings[key], next)) return false;
    root.settings[key] = next;
    if (quiet) return true;
    provider()?.saveSettingsDebounced?.();
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('pm:changed'));
    return true;
}

// How the next 관리 시작 takes in a description, chosen beside the button or in the drawer. An
// unknown mode is refused rather than turned into the default.
export function setAdoptMode(mode) {
    if (!ADOPT_MODES.includes(mode)) return false;
    return writeSetting('adoptSplitMode', mode);
}

export function adopt() {
    const ctx = provider();
    if (!ctx) return null;
    const s = refreshWith(ctx);
    if (!s.avatar || s.persona) return s;
    // Checked here too: the disabled button misses a tap queued before the redraw.
    if (s.readOnly) return s;
    createRecord(ctx, s.root, s.avatar);
    return refreshWith(ctx);
}

/* Log kinds that cannot change the composed text: they save our record and leave SillyTavern's
   description alone. Exported as a question only, since a frozen Set still answers .add(). */
const KEEP_KINDS = new Set([
    'version-create', 'version-rename', 'version-duplicate', 'version-overwrite',
    'version-repick', 'version-move', 'version-delete', 'version-link', 'version-default',
    'variant-add', 'variant-rename', 'variant-duplicate', 'variant-move',
    'tag-add', 'tag-remove', 'asset-select', 'image-bind', 'image-crop', 'avatar-cycle',
]);
export const KEEP_DESCRIPTION_KINDS = Object.freeze({ has: kind => KEEP_KINDS.has(kind) });

// Same result shape as writeDescription, but SillyTavern's own field is left as it is.
function keepDescription(ctx, persona) {
    const { text, missing } = compose(persona);
    ctx.saveSettingsDebounced();
    return { text, missing, kept: true };
}

/* A keep kind claims the text did not change, so it is checked: a changed composition is
   written unless an outside edit is pending. A text taken in from SillyTavern's box may hold its
   titles differently (an emptied item's title left standing, a line typed above the title); while
   its bodies are the items' it stays as typed, until an item itself changes. */
function mustWrite(ctx, avatarId, persona, write) {
    if (write) return true;
    if (composesAsBefore(persona)) return false;
    if (hasDiverged(ctx, avatarId, persona)) return false;
    return !saysTheSame(persona, ctx.powerUserSettings?.persona_descriptions?.[avatarId]?.description ?? '');
}

/* While an outside edit is pending, a write that would only restore what SillyTavern was last
   given is skipped. Applying a version passes force. */
function leaveOutsideEdit(ctx, avatarId, persona, outside, force) {
    return outside === 'keep' && !force && composesAsBefore(persona) && hasDiverged(ctx, avatarId, persona);
}

/* An outside edit is never overwritten without a copy: it is kept, unpicked, as a new choice in
   the item holding the text (or the first item). */
function keepOutsideText(ctx, avatarId, persona) {
    const text = ctx.powerUserSettings?.persona_descriptions?.[avatarId]?.description;
    if (typeof text !== 'string' || !text.trim()) return null;
    const sections = Array.isArray(persona.sections) ? persona.sections : [];
    if (!sections.length) return null;
    const filled = sections.filter(section => (liveVariant(persona, section)?.text ?? '').trim());
    const section = filled.length === 1 ? filled[0] : sections[0];
    if (!Array.isArray(persona.variants[section.id])) persona.variants[section.id] = [];
    const now = Date.now();
    const variant = { id: makeId(ctx.uuidv4), label: STRINGS.common.outsideKeptLabel(now), text, updatedAt: now };
    persona.variants[section.id].push(variant);
    addLog(persona, 'diverge-kept', `${section.name ?? ''} / ${variant.label}`, now);
    return { section: section.name ?? '', sectionId: section.id, variant };
}

/* Told of every save of a record, kept text or written (quickbar.js rememberChatCombo): each comes through
   writeOrKeep, but for a new record's first one (createRecord) and an edit taken in from SillyTavern's box
   (autoAbsorbOutside), which tell of themselves. One listener, set at boot. */
let written = null;
export function onWritten(fn) { written = typeof fn === 'function' ? fn : null; }

function tellWritten(avatarId, persona) {
    try { written?.(avatarId, persona); } catch (e) { console.error(`[${MODULE_NAME}] after save`, e); }
}

// The shared tail of both saves: keep SillyTavern's text when the write would change
// nothing or clobber a pending outside edit, otherwise write it (copying any outside edit).
function writeOrKeep(ctx, avatarId, persona, activeAvatar, { write, outside, force }) {
    if (leaveOutsideEdit(ctx, avatarId, persona, outside, force) || !mustWrite(ctx, avatarId, persona, write)) {
        const kept = keepDescription(ctx, persona);
        refreshWith(ctx);
        tellWritten(avatarId, persona);
        return kept;
    }
    const keptOutside = outside === 'keep' && hasDiverged(ctx, avatarId, persona)
        ? keepOutsideText(ctx, avatarId, persona) : null;
    const result = writeDescription(ctx, avatarId, persona, activeAvatar);
    showInSillyTavern(ctx, avatarId, activeAvatar);
    if (result.missing.length) {
        // A section that vanished from the prompt must leave a trace.
        addLog(persona, 'compose-missing', result.missing.join(', '), Date.now());
        ctx.saveSettingsDebounced();
    }
    refreshWith(ctx);
    tellWritten(avatarId, persona);
    return keptOutside ? { ...result, keptOutside } : result;
}

export function saveAndCompose(expectedAvatar, { write = true, outside = 'keep', force = false } = {}) {
    const ctx = provider();
    if (!ctx) return null;
    const s = getState();
    if (!s?.persona || !s.avatar || s.readOnly) return null;
    // Who is active per the live context, not the cache, which may lag.
    const active = resolveActive(ctx);
    // Same named personas without a precise path are not guessed at.
    if (active.ambiguous) return null;
    // The editor may have been opened on one persona and saved after a switch.
    if (expectedAvatar !== undefined && expectedAvatar !== null && expectedAvatar !== s.avatar) {
        return { ok: false, reason: 'persona-changed' };
    }
    // The cache itself may have fallen behind, unnoticed upstream.
    if (active.avatar !== s.avatar) {
        return { ok: false, reason: 'persona-changed' };
    }
    return writeOrKeep(ctx, s.avatar, s.persona, active.avatar, { write, outside, force });
}

// The writable root, for an avatar SillyTavern lists (never one it does not), or null.
function writableRootFor(ctx, avatarId) {
    const root = getRoot();
    if (!root || root.readOnly) return null;
    return Object.hasOwn(ctx.powerUserSettings?.personas ?? {}, avatarId) ? root : null;
}

// adopt() for any persona SillyTavern knows, not only the active one (the manager picker). mode
// overrides the stored adopt mode for a record made on the way to something else (a bulk tag).
export function adoptFor(avatarId, { mode } = {}) {
    const ctx = provider();
    const root = ctx ? writableRootFor(ctx, avatarId) : null;
    if (!root) return null;
    return getPersona(root, avatarId) || createRecord(ctx, root, avatarId, mode);
}

// Composes and stores any persona, pinned by argument; SillyTavern's prompt field is written
// only if it is the live active one.
export function saveAndComposeFor(avatarId, { write = true, outside = 'keep', force = false } = {}) {
    const ctx = provider();
    const root = ctx ? writableRootFor(ctx, avatarId) : null;
    if (!root) return null;
    const persona = getPersona(root, avatarId);
    if (!persona) return null;
    const active = resolveActive(ctx);
    // Duplicate names and no precise path: whether to write the singular field is unknowable.
    if (active.ambiguous) return null;
    const result = writeOrKeep(ctx, avatarId, persona, active.avatar, { write, outside, force });
    // No persona confirmed active: only the stored copy was written, which the caller reports.
    return !result.kept && !active.avatar ? { ...result, activeUnknown: true } : result;
}

// Writes planAbsorb's bodies into the live choices, old text into history first; answers the
// changed items' names. The banner's 가져오기 forces the snapshots (inside the merge window a plain one
// is skipped).
export function applyAbsorb(root, persona, plan, now, force = false) {
    const changed = [];
    let grew = false;
    for (const write of plan.writes) {
        const section = findSection(persona, write.sectionId);
        const variant = section ? liveVariant(persona, section) : null;
        if (!variant || (variant.text ?? '') === write.text) continue;
        keepLeftOut(persona, section.id, variant, write.text, provider()?.uuidv4, now);
        // A function decides per changed choice (the automatic pass, false within a typing run).
        const forced = typeof force === 'function' ? !!force(variant, write.text) : force;
        if (snapshot(persona, variant.id, variant.text ?? '', now, root.settings, { force: forced, run: !forced })) grew = true;
        variant.text = write.text;
        variant.updatedAt = now;
        // Saved over in the manager minutes later (a draft kept from before), it was gone for good.
        keepNextSave(persona, variant.id);
        changed.push(section.name ?? '');
    }
    // The caps measure every persona's history: run only when it grew, not on every typing pause
    // the automatic pass takes in.
    if (grew) capHistory(root, root.settings, now);
    return changed;
}

/* The outside edit the automatic pass last refused: the persona and the refused text's signature.
   The send-row icon marks it (quickbar.js), as nothing else shows the refusal before the panel
   opens. It holds only while that text is still the one in SillyTavern's box: a revert or a new
   edit ends it before the next pass runs. */
let autoRefusal = null;
// Per choice, when the automatic pass last wrote into it and what: the typing run in SillyTavern's box.
const autoAbsorbAt = new Map();
/* A title typed halfway: an item's name and a colon alone on a line give that empty item the text under
   it, and the line finished as a fact (name: text) is no title any more, which alone reads as a title
   removed and would have this and every later edit refused. So the bodies from before a pass filled an empty
   item are kept while only this pass writes them, and the text is divided from those again. after:
   the bodies that pass left, as JSON. */
let filledRun = null;
const liveBodies = persona => (persona.sections ?? []).map(section => [section.id, liveVariant(persona, section)?.text ?? null]);

function planFromBefore(persona, before, text) {
    const bodies = new Map(before);
    const variants = Object.fromEntries((persona.sections ?? []).map(section => {
        const variant = liveVariant(persona, section);
        return [section.id, variant ? [{ ...variant, text: bodies.get(section.id) ?? '' }] : []];
    }));
    const plan = planAbsorb({ ...persona, variants }, text);
    if (!plan.ok) return plan;
    const written = new Map(plan.writes.map(write => [write.sectionId, write.text]));
    return { ok: true, writes: before.filter(([, body]) => body !== null).map(([sectionId, body]) => ({ sectionId, text: written.get(sectionId) ?? body })) };
}

/* A persona just put on whose text in SillyTavern is, whole, that of another of its versions: brought back from
   SillyTavern's own backup, made while that version was on. The version goes on. Taken in as an edit, the text
   replaced the choices in use, and two versions read the same. */
export function putOnMatchingVersion() {
    const ctx = provider();
    const root = getRoot();
    const active = ctx ? resolveActive(ctx) : null;
    const persona = root && !root.readOnly && !active?.ambiguous && active?.avatar ? getPersona(root, active.avatar) : null;
    if (!persona || !hasDiverged(ctx, active.avatar, persona)) return;
    const text = ctx.powerUserSettings?.persona_descriptions?.[active.avatar]?.description ?? '';
    if (!text.trim() || sameText(compose(persona).text, text)) return;
    // Left for the user to settle since a settings import (compose.js holdImportedAbsorb), another version's text too.
    if (persona.absorbHoldSig === textSignature(text)) return;
    // Of two that read the same, the one whose combination was changed.
    const on = findVersion(persona, persona.activeVersionId);
    const version = [on, ...(persona.versions ?? [])].find(entry => entry && versionApplicable(persona, entry.id)
        && sameText(composePicked(persona, entry.picks).text, text));
    if (!version) return;
    // As with a version put on by hand, a combination no version holds has a way back.
    if (!selectionSaved(persona)) rememberCombo(active.avatar, persona);
    persona.activeVersionId = version.id;
    persona.activePicks = { ...version.picks };
    markComposed(persona, text, compose(persona).text);
    addLog(persona, 'version-apply', version.name ?? '', Date.now());
    ctx.saveSettingsDebounced?.();
    refreshWith(ctx);
}

const refusalKey = refusal => (refusal ? `${refusal.avatar}\u0000${refusal.sig}` : '');

export function autoAbsorbRefused(avatar) {
    if (!avatar || autoRefusal?.avatar !== avatar) return false;
    const text = provider()?.powerUserSettings?.persona_descriptions?.[avatar]?.description ?? '';
    return textSignature(text) === autoRefusal.sig;
}

// The automatic pass, answering whether the screens must hear of it: an edit taken in, or a
// refusal begun, changed or ended. The same refusal again (every save echo runs the pass while it
// waits) changes nothing on screen, so it is not announced.
export function autoAbsorbAnnounced() {
    const before = refusalKey(autoRefusal);
    const result = autoAbsorbOutside();
    return !!result?.ok || refusalKey(autoRefusal) !== before;
}

/* An edit in SillyTavern's own persona box, taken into the active persona's items as it happens
   (settings.autoAbsorbOutside). The typed text becomes the new baseline, so nothing is written
   back into the box mid-typing, and after a run's first (forced) snapshot the unforced ones keep
   one history entry per merge window.
   Answers null with nothing to do, else planAbsorb's refusal or { ok, changed }. */
export function autoAbsorbOutside() {
    const ctx = provider();
    if (!ctx) return null;
    const root = getRoot();
    if (!root || root.readOnly || !root.settings.autoAbsorbOutside) return null;
    const active = resolveActive(ctx);
    if (active.ambiguous || !active.avatar) return null;
    const persona = getPersona(root, active.avatar);
    if (!persona || !hasDiverged(ctx, active.avatar, persona)) { autoRefusal = null; return null; }
    const text = ctx.powerUserSettings?.persona_descriptions?.[active.avatar]?.description ?? '';
    /* A settings import, not an edit in the box, made the difference (compose.js
       holdImportedAbsorb): the imported bodies stay and the banner lets the user choose a side.
       A box text changed since then is an edit again. */
    if (typeof persona.absorbHoldSig === 'string') {
        if (persona.absorbHoldSig === textSignature(text)) {
            autoRefusal = { avatar: active.avatar, sig: persona.absorbHoldSig };
            return { ok: false, reason: 'imported' };
        }
        delete persona.absorbHoldSig;
    }
    const bodies = liveBodies(persona);
    const run = filledRun?.avatar === active.avatar && filledRun.after === JSON.stringify(bodies) ? filledRun : null;
    let plan = planAbsorb(persona, text);
    let before = run?.before ?? null;
    if (!plan.ok && run) {
        const again = planFromBefore(persona, run.before, text);
        if (again.ok) plan = again;
    }
    if (!plan.ok) { autoRefusal = { avatar: active.avatar, sig: textSignature(text) }; return plan; }
    autoRefusal = null;
    const blank = new Set(bodies.filter(([, body]) => !(body ?? '').trim()).map(([sectionId]) => sectionId));
    if (!before && plan.writes.some(write => blank.has(write.sectionId) && write.text.trim())) before = bodies;
    const now = Date.now();
    /* The first absorb of a typing run forces the snapshot: the merge window counts from the last
       snapshot of any origin, so a body saved in the manager minutes ago would be replaced with
       no copy kept. Later ones in the run merge as before. */
    const windowMs = root.settings.historyCoalesceMinutes * 60_000;
    const changed = applyAbsorb(root, persona, plan, now, (variant, next) => {
        // A body this pass did not write itself was saved elsewhere since: that ends the run.
        const last = autoAbsorbAt.get(variant.id);
        const running = !!last && now - last.at < windowMs && last.text === variant.text;
        autoAbsorbAt.set(variant.id, { at: now, text: next });
        return !running;
    });
    filledRun = before ? { avatar: active.avatar, before, after: JSON.stringify(liveBodies(persona)) } : null;
    if (changed.length) addLog(persona, 'diverge-auto', changed.join(', '), now);
    markComposed(persona, text);
    ctx.saveSettingsDebounced?.();
    refreshWith(ctx);
    // An item left out is in again once its text is typed.
    tellWritten(active.avatar, persona);
    return { ok: true, changed };
}

// Bumped per listing, so only the latest one publishes: two overlapping listings of the same
// folder (an upload during a chat-change refetch) can answer out of order.
let listingSeq = 0;

export async function refreshAssets() {
    const ctx = provider();
    if (!ctx) return;
    const before = getState();
    if (!before?.avatar) return;
    const avatar = before.avatar;
    const key = resolveFolderKey(before.root, avatar);
    const seq = ++listingSeq;
    try {
        const list = await listAssets(ctx, key);
        if (seq !== listingSeq) return;
        // Published only if the (replaced) cache is still on this listing's persona.
        const after = getState();
        if (!after || after.avatar !== avatar) return;
        after.assetNames = list.map(a => a.label);
        after.assetPaths = new Map(list.map(a => [a.label, a.path]));
        after.assetError = null;
        after.assetsListed = true;
        // Older version selections are pinned to their files while the folder is listed.
        if (!after.root.readOnly && after.persona
            && keepingUndo(avatar, after.persona, () => pinAssetSelections(after.persona, after.assetNames))) {
            provider()?.saveSettingsDebounced?.();
        }
    } catch (e) {
        const after = getState();
        if (seq === listingSeq && after && after.avatar === avatar) {
            // The last listing stays: emptied, one failed request left the next prompt without the
            // picture names.
            after.assetsListed = false;
            // The asset tab, whose own listing says what went wrong, and the next chat ask again.
            after.assetError = String(e?.message ?? e);
        }
    }
}

