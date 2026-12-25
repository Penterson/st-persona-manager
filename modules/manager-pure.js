// Pure logic behind the manager screen; the DOM half is manager.js.
import { addLog } from './history.js';
import {
    DEFAULT_SECTION_NAMES, SCHEMA_VERSION, makeId, appendSection, choiceDetail, findSection, findVariant, findVersion, linesOf, liveVariant, migrate, pickInEveryVersion, isPlainObject,
} from './store.js';
import { STRINGS } from './strings.js';
import { validCrop, writtenKey } from './framing.js';
import { findAsset, groupLabelOf, selectedNames, exactSelection } from './assets.js';
import { normalizeTitle } from './classify.js';
import { detectLanguage } from './search-pure.js';

// What a version's slot reads when its pick names nothing that exists. Never substituted
// with a surviving variant: that would show a combination the version does not contain.
export const NO_PICK_LABEL = STRINGS.manager.noPick;

// The last section is never deleted: a persona without sections composes to nothing, and
// this screen has no way back from that.
export function canDeleteSection(persona, sectionId) {
    const sections = persona?.sections ?? [];
    if (sections.length <= 1) return false;
    return sections.some(section => section.id === sectionId);
}

// Removes a section with its variants, their history and its live pick; answers what went, or null
// if refused. Version picks keep the dead key: saved records are never rewritten, and readers skip
// missing sections.
export function removeSection(persona, sectionId, now) {
    if (!canDeleteSection(persona, sectionId)) return null;
    const index = persona.sections.findIndex(section => section.id === sectionId);
    const [section] = persona.sections.splice(index, 1);
    const variants = persona.variants?.[sectionId] ?? [];
    const variantIds = variants.map(variant => variant.id);
    if (persona.history) {
        for (const variantId of variantIds) delete persona.history[variantId];
    }
    if (persona.variants) delete persona.variants[sectionId];
    if (persona.activePicks) delete persona.activePicks[sectionId];
    addLog(persona, 'section-delete', section.name ?? '', now);
    return { id: sectionId, name: section.name ?? '', variantIds };
}

/* Removes several sections at once, each as removeSection does. Removing every one first
   adds an empty section (picked in every version), since a persona keeps at least one.
   Returns the removeSection results. */
export function removeSections(persona, sectionIds, makeIdFn, now) {
    const wanted = new Set(sectionIds ?? []);
    const targets = (persona?.sections ?? []).filter(section => wanted.has(section.id)).map(section => section.id);
    if (targets.length && targets.length === persona.sections.length) {
        const { sectionId, variantId } = appendSection(persona, { name: STRINGS.manager.emptyItemName }, makeIdFn, '', now);
        pickInEveryVersion(persona, sectionId, variantId);
    }
    return targets.map(id => removeSection(persona, id, now)).filter(Boolean);
}

// Moves the entry with this id by delta places. Returns whether it moved: a step past
// either end is a no-op, not an error.
function stepById(list, id, delta) {
    if (!Array.isArray(list)) return false;
    const from = list.findIndex(entry => entry?.id === id);
    if (from === -1) return false;
    const to = from + delta;
    if (to < 0 || to >= list.length) return false;
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    return true;
}

// Section order is prompt order, so this changes content.
export function moveSection(persona, sectionId, delta) {
    return stepById(persona?.sections, sectionId, delta);
}

// A choice's place among its item's choices: the order of the lists and selects, never of the text.
export function moveVariant(persona, sectionId, variantId, delta) {
    return stepById(persona?.variants?.[sectionId], variantId, delta);
}

/* A snapshot kept as a choice of its own, after the one it was taken from: restoring it would
   replace that choice's body. Answers the new choice, or null when the choice or the snapshot is gone. */
export function snapshotAsVariant(persona, sectionId, variantId, entry, label, id, now) {
    const list = persona?.variants?.[sectionId];
    const source = Array.isArray(list) ? list.find(variant => variant?.id === variantId) : null;
    if (!source || !entry || !(persona.history?.[variantId] ?? []).includes(entry)) return null;
    const copy = { id, label, text: entry.text ?? '', updatedAt: now };
    list.splice(list.indexOf(source) + 1, 0, copy);
    return copy;
}

// The name offered for a choice made from another: the lowest '선택지 N' the item does not have yet.
export function nextChoiceName(persona, sectionId) {
    const taken = new Set((persona?.variants?.[sectionId] ?? []).map(variant => String(variant?.label ?? '').trim()));
    let n = 2;
    while (taken.has(STRINGS.manager.choiceNumbered(n))) n += 1;
    return STRINGS.manager.choiceNumbered(n);
}

// Deletes a variant (never a section's last) with its unreachable history. Deleting the active
// one moves the pick to the first remaining variant; version picks keep the dangling id.
export function deleteVariant(persona, sectionId, variantId, now) {
    const list = persona?.variants?.[sectionId];
    if (!Array.isArray(list) || list.length <= 1) return null;
    const index = list.findIndex(variant => variant.id === variantId);
    if (index === -1) return null;
    const [gone] = list.splice(index, 1);
    if (persona.history) delete persona.history[variantId];
    addLog(persona, 'variant-delete', choiceDetail(persona, sectionId, gone.label), now);
    let movedTo = null;
    if (persona.activePicks && persona.activePicks[sectionId] === variantId) {
        movedTo = list[0].id;
        persona.activePicks[sectionId] = movedTo;
        addLog(persona, 'pick-moved', `${gone.label ?? ''} -> ${list[0].label ?? ''}`, now);
    }
    return { label: gone.label ?? '', movedTo };
}

// Empty names are refused (a blank chip is indistinguishable); duplicates are allowed, since
// labels are identified by id.
export function renameLabel(labels, labelId, name) {
    const label = (labels ?? []).find(entry => entry.id === labelId);
    if (!label) return false;
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return false;
    label.name = trimmed;
    return true;
}

// Removes only the label, never its personas. A stale activeLabelId is handled by
// buildRosterView, which falls back to showing everyone.
export function deleteLabel(labels, labelId) {
    if (!Array.isArray(labels)) return false;
    const index = labels.findIndex(entry => entry.id === labelId);
    if (index === -1) return false;
    labels.splice(index, 1);
    return true;
}

// One row per section saying what this version picks there. Unpicked and dead picks both read
// NO_PICK_LABEL; picks for deleted sections stay in the data but get no row.
export function versionSummary(persona, version) {
    const picks = version?.picks ?? {};
    return (persona?.sections ?? []).map(section => {
        const variantId = Object.hasOwn(picks, section.id) ? picks[section.id] : null;
        const variant = variantId
            ? (persona?.variants?.[section.id] ?? []).find(entry => entry.id === variantId)
            : null;
        return {
            sectionId: section.id,
            sectionName: section.name ?? '',
            label: variant ? (variant.label ?? '') : NO_PICK_LABEL,
            dead: !variant,
        };
    });
}

// The rows in which versions can differ: an item with one choice reads the same in every version, and a
// dozen of those pushed the others off the line.
export function versionChoices(persona, version) {
    return versionSummary(persona, version).filter(row => row.dead || (persona?.variants?.[row.sectionId] ?? []).length > 1);
}

// The combination on one line, for the collapsed version row.
export function versionSummaryLine(persona, version) {
    // What few versions share stands first: the line is cut at the screen's edge, and rows beginning with what all of
    // them have read alike.
    const shared = ({ sectionId, dead }) => (dead ? 0
        : (persona?.versions ?? []).filter(other => other?.picks?.[sectionId] === version?.picks?.[sectionId]).length);
    return versionChoices(persona, version).map(row => [shared(row), row]).sort(([a], [b]) => a - b)
        .map(([, row]) => `${row.sectionName}: ${row.label}`)
        .join(STRINGS.common.dotSeparator);
}

/* The items whose text two combinations have different: each its name with the choice on both sides, and both
   texts. */
export function differingItems(persona, before, after) {
    return (persona?.sections ?? []).flatMap(section => {
        const [a, b] = [before, after].map(picks => (persona.variants?.[section.id] ?? []).find(variant => variant?.id === picks?.[section.id]) ?? null);
        const [from, to] = [a, b].map(variant => String(variant?.text ?? '').trim());
        return from === to ? [] : [[STRINGS.manager.compareItem(section.name ?? '', a?.label ?? NO_PICK_LABEL, b?.label ?? NO_PICK_LABEL), from, to]];
    });
}

// Version writes shared by the manager and the quick panel. Each takes the persona looked up after
// the screen's await and answers null when the version is gone.

export function renameVersionIn(persona, versionId, name, now) {
    const version = findVersion(persona, versionId);
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!version || !trimmed) return null;
    version.name = trimmed;
    version.updatedAt = now;
    return version;
}

// Inserted right after the original; activeVersionId stays. Tags and the bound picture go
// with the copy.
export function duplicateVersionIn(persona, versionId, makeIdFn, now) {
    const source = findVersion(persona, versionId);
    if (!source) return null;
    const copy = {
        id: makeId(makeIdFn),
        name: STRINGS.common.copySuffix(source.name ?? ''),
        picks: { ...(source.picks ?? {}) },
        assetSelection: Array.isArray(source.assetSelection) ? [...source.assetSelection] : null,
        tags: Array.isArray(source.tags) ? [...source.tags] : [],
        avatarAsset: typeof source.avatarAsset === 'string' ? source.avatarAsset : null,
        avatarCrop: validCrop(source.avatarCrop),
        updatedAt: now,
    };
    // The exactness marks travel with what they describe (assets.js selectedNames, findAsset).
    if (copy.assetSelection && source.assetSelectionExact === true) copy.assetSelectionExact = true;
    if (copy.avatarAsset && source.avatarAssetExact === true) copy.avatarAssetExact = true;
    persona.versions.splice(persona.versions.indexOf(source) + 1, 0, copy);
    return copy;
}

// No snapshot: history covers variant text, and a version holds none of its own.
export function overwriteVersionPicks(persona, versionId, now) {
    const version = findVersion(persona, versionId);
    if (!version) return null;
    version.picks = { ...(persona.activePicks ?? {}) };
    version.updatedAt = now;
    return version;
}

// The live picks belong to the persona, so deleting a version leaves them as they are.
export function dropVersionFrom(persona, versionId) {
    const versions = persona?.versions;
    if (!Array.isArray(versions)) return null;
    const index = versions.findIndex(entry => entry?.id === versionId);
    if (index === -1) return null;
    const [removed] = versions.splice(index, 1);
    if (persona.activeVersionId === versionId) persona.activeVersionId = null;
    if (persona.defaultVersionId === versionId) delete persona.defaultVersionId;
    return removed;
}

// Display order only (no prompt reads it).
export function moveVersion(persona, versionId, delta) {
    return stepById(persona?.versions, versionId, delta);
}

// Moves one item's live pick and asks write(detail) to store it. A refused write takes the pick
// back, or it would go out with the next unrelated save. Answers whether the write was accepted.
export function setPick(persona, sectionId, variantId, write) {
    const previous = persona.activePicks;
    persona.activePicks = { ...(previous ?? {}), [sectionId]: variantId };
    if (write(choiceDetail(persona, sectionId, findVariant(persona, sectionId, variantId)?.label))) return true;
    persona.activePicks = previous;
    return false;
}

/* An item's choices as select options, with its live pick. A pick naming a deleted choice is an option of its own:
   snapping to the first one would show a combination the prompt lacks. */
export function pickOptions(persona, sectionId) {
    const picked = persona.activePicks?.[sectionId] ?? '';
    const options = (persona.variants?.[sectionId] ?? []).map(variant => [variant.id, variant.label ?? '']);
    if (picked && !options.some(([id]) => id === picked)) options.unshift([picked, STRINGS.common.deletedChoiceOption]);
    return { options, picked };
}

/* An item left out of the prompt is one whose live choice has no text: it composes to nothing, title
   included. A choice like any other, so versions, /pm-choice and the quick panel carry it. */
export function isLeftOut(persona, sectionId) {
    const live = liveVariant(persona, { id: sectionId });
    return !!live && isBlank(live.text);
}

// The choice that leaves the item out: the blank one named label, else a new one. A blank choice of another
// name was made to be written, and the version would print it then. Answers { id, created }, or null for an
// item that is gone. The pick itself is the caller's.
export function blankChoice(persona, sectionId, label, makeIdFn, now) {
    const variants = persona?.variants?.[sectionId];
    if (!Array.isArray(variants)) return null;
    const blank = variants.find(variant => variant.label === label && isBlank(variant.text));
    if (blank) return { id: blank.id, created: false };
    const id = makeId(makeIdFn);
    variants.push({ id, label, text: '', updatedAt: now });
    return { id, created: true };
}

// Points the live picks at the version's and asks write() to store them. A refused write puts the
// previous picks back, or the version would show as applied over the old prompt and go out with the
// next save. Answers whether the write was accepted.
export function applyVersionPicks(persona, version, write) {
    const previous = { id: persona.activeVersionId, picks: persona.activePicks };
    persona.activeVersionId = version.id;
    persona.activePicks = { ...(version.picks ?? {}) };
    if (write()) return true;
    persona.activeVersionId = previous.id;
    persona.activePicks = previous.picks;
    return false;
}

// Appends a version of the live picks and makes it the active one. assetSelection null is
// every asset, later uploads included; avatarAsset null leaves the picture alone.
export function addVersion(persona, name, makeIdFn, now) {
    const version = {
        id: makeId(makeIdFn),
        name,
        picks: { ...(persona.activePicks ?? {}) },
        assetSelection: null,
        avatarAsset: null,
        updatedAt: now,
    };
    if (!Array.isArray(persona.versions)) persona.versions = [];
    persona.versions.push(version);
    persona.activeVersionId = version.id;
    return version;
}

/* Row expansion keys */

// The one expanded row is stored as a single key string. JSON, not a joined string: ids come
// from ST or hand-edited settings, so no separator is safe.
export function rowKey(kind, ...parts) {
    // Missing parts stay null, so an absent id and an empty one are different rows.
    return JSON.stringify([String(kind ?? ''), ...parts.map(part => (part == null ? null : String(part)))]);
}

/* Drafts: unsaved editor text */

// Text from an editor taken off screen unsaved, restored when the same body reopens. Strings only,
// so a draft never keeps a persona, context or node alive.
const drafts = new Map();
// Typed on the full-text screen when the page went away, until that screen takes them back (takeFullDrafts). Beside the
// item's own, as the same body can have been typed on in both. One under the persona alone is the whole joined text.
const fullDrafts = new Map();

// JSON: an avatar id is a file name and may contain any separator.
export function draftKey(avatarId, sectionId, variantId) {
    return JSON.stringify([avatarId ?? null, sectionId ?? null, variantId ?? null]);
}

export function putDraft(avatarId, sectionId, variantId, text) {
    const key = draftKey(avatarId, sectionId, variantId);
    // Typed on in the item's editor, the full text's has become the item's own.
    if (!drafts.has(key)) fullDrafts.delete(key);
    drafts.set(key, text);
}

// Reads without consuming, for the draw path: the next redraw must still find it. The item's own first.
export function peekDraft(avatarId, sectionId, variantId) {
    const key = draftKey(avatarId, sectionId, variantId);
    return drafts.get(key) ?? fullDrafts.get(key) ?? null;
}

// The one peekDraft shows, once its text is stored (saved) or given up, so an already saved edit is never restored.
export function dropDraft(avatarId, sectionId, variantId, saved = null) {
    const key = draftKey(avatarId, sectionId, variantId);
    if (!drafts.delete(key)) fullDrafts.delete(key);
    if (saved !== null) draftSaved(avatarId, sectionId, variantId, saved);
}

export function clearDrafts() { drafts.clear(); fullDrafts.clear(); unsent.clear(); }

// The ids of the choices in the record a way back (armUndo's entry) leads to.
export const choicesBefore = entry => new Set(Object.values(JSON.parse(entry.before).variants ?? {}).flat().map(variant => variant?.id));

// The choices holding text typed and not saved that a way back takes out of the record: made by
// what is taken back, they have no editor after it.
export function draftsLostTo(entry, avatarId, persona) {
    const had = choicesBefore(entry);
    return (persona?.sections ?? []).flatMap(({ id: sectionId }) => (persona.variants?.[sectionId] ?? [])
        .filter(({ id, text }) => {
            const draft = had.has(id) ? null : peekDraft(avatarId, sectionId, id);
            return !!draft?.trim() && draft !== linesOf(text).join('\n');
        })
        .map(({ id }) => ({ sectionId, variantId: id })));
}

/* The same over a page load. A phone's browser drops the page of a tab left for another app, and what was typed
   and not saved went with it. Each text is an entry of its own in the browser's storage, so two open pages do not
   write over each other's. storage: localStorage, or a stand-in in tests; it can refuse (full, blocked). */
const DRAFT_PREFIX = 'persona-manager-draft:';
const DRAFT_KEPT_MS = 30 * 86_400_000;
// An entry's name: the draft's key, with this after it for the full text's.
const FULL_MARK = ':full';
// What this page has in the storage: name -> text.
const stored = new Map();
// The texts that went into the record, by name, with when: kept there until that is on the server (draftsSent). With a save
// SillyTavern could not send, the text was gone with the page.
const unsent = new Map();

// full: from the full-text screen, which gives it back there.
export function draftSaved(avatarId, sectionId, variantId, text, full = false, now = Date.now()) {
    unsent.set(draftKey(avatarId, sectionId, variantId) + (full ? FULL_MARK : ''), { text, at: now });
}

// SillyTavern has saved the settings. It does so a second after a change: told sooner, it was an earlier save.
const SETTINGS_DELAY_MS = 900;
export function draftsSent(now = Date.now()) {
    for (const [name, { at }] of unsent) if (now - at >= SETTINGS_DELAY_MS) unsent.delete(name);
}

const heldText = (storage, name) => JSON.parse(storage?.getItem(DRAFT_PREFIX + name) ?? 'null')?.text;

/* Brings the storage in step with the drafts and with live, what is typed on screen right now:
   [{ key, text, full }], full for the full-text screen's. A blank one is no text to lose. */
export function storeDrafts(storage, live = [], now = Date.now()) {
    const typed = new Map(live.map(({ key, text, full }) => [full ? key + FULL_MARK : key, text]));
    const wanted = new Map([...[...unsent].map(([name, { text }]) => [name, text]), ...drafts, ...[...fullDrafts].map(([key, text]) => [key + FULL_MARK, text]), ...typed]
        .filter(([, text]) => String(text ?? '').trim()));
    try {
        for (const name of stored.keys()) {
            if (wanted.has(name)) continue;
            stored.delete(name);
            storage?.removeItem(DRAFT_PREFIX + name);
        }
        for (const [name, text] of wanted) {
            // What is being typed here is looked up there: a second page typing in the same choice, or saving it, put its own
            // text in that entry or took it away.
            if (stored.get(name) === text && (!typed.has(name) || heldText(storage, name) === text)) continue;
            storage?.setItem(DRAFT_PREFIX + name, JSON.stringify({ at: now, text }));
            stored.set(name, text);
        }
    } catch { /* kept for this page only */ }
}

/* The stored texts as drafts again, for the bodies there still are. One whose body holds that very text was saved
   after all. A body not found stays in the storage until its time is up: another SillyTavern user of the same
   browser may own it. Answers how many came back. */
export function loadDrafts(storage, personas, now = Date.now()) {
    let back = 0;
    try {
        const items = Array.from({ length: storage?.length ?? 0 }, (_, i) => storage.key(i)).filter(item => item?.startsWith(DRAFT_PREFIX));
        for (const item of items) {
            const name = item.slice(DRAFT_PREFIX.length);
            const full = name.endsWith(FULL_MARK);
            const key = full ? name.slice(0, -FULL_MARK.length) : name;
            let entry = null;
            let place = [];
            try { entry = JSON.parse(storage.getItem(item)); place = JSON.parse(key); } catch { /* dropped below */ }
            if (typeof entry?.text !== 'string' || !(now - entry.at < DRAFT_KEPT_MS)) { storage.removeItem(item); continue; }
            const [avatar, sectionId, variantId] = place;
            const persona = Object.hasOwn(personas ?? {}, avatar) ? personas[avatar] : null;
            // A whole joined text belongs to the persona, and is compared where it is opened.
            const variant = sectionId === null ? persona && { text: '' } : findVariant(persona, sectionId, variantId);
            if (!variant) continue;
            if (linesOf(variant.text).join('\n') === linesOf(entry.text).join('\n')) { storage.removeItem(item); continue; }
            (full ? fullDrafts : drafts).set(key, entry.text);
            stored.set(name, entry.text);
            back += 1;
        }
    } catch { /* no storage: nothing to bring back */ }
    return back;
}

// The page is done with the drafts it holds; the storage keeps them for the next one.
export function leaveDrafts() { clearDrafts(); stored.clear(); }

// The full-text screen's own drafts for its blocks, taken out: one per block, null where there is none. An empty block
// stands for the joined text.
export function takeFullDrafts(avatarId, blocks) {
    return (blocks ?? []).map(({ sectionId, variantId }) => {
        const key = draftKey(avatarId, sectionId, variantId);
        const text = fullDrafts.get(key) ?? null;
        fullDrafts.delete(key);
        return text;
    });
}

/* Delete undo: one slot in memory */

/* The last delete of an item, a choice or a version, for one persona: the record as JSON before
   the delete, and its shape right after the save. Strings only, never stored. kind is 'item',
   'choice' or 'version', 'overwrite' for a version written over, or 'replace' where a copy, a file or a split
   took the place of the whole record. */
let undoSlot = null;

// Written behind every save's back (log lines, the server's picture folder and backup, the picture last
// written to the avatar, set when an upload finishes): left out of the comparison and kept as they are on a restore.
const UNDO_LIVE_KEYS = Object.freeze(['log', 'avatarBackup', 'assetFolderKey', 'avatarWritten']);
// What SillyTavern was last given: kept on a restore, or the undo would read as an outside edit.
export const BASELINE_KEYS = Object.freeze(['composedSig', 'composedAs', 'absorbHoldSig']);

// The record as compared: anything else changed since the delete makes the undo stale.
export function undoShape(persona) {
    const copy = { ...(persona ?? {}) };
    for (const key of UNDO_LIVE_KEYS) delete copy[key];
    return JSON.stringify(copy);
}

/* The record before a delete with the choice the delete's own save added: a waiting outside edit is
   copied into an item as a choice (state.js keepOutsideText), and an undo without it would lose that
   text. persona is the record after the save. */
export function withKeptOutside(beforeJson, persona) {
    const before = JSON.parse(beforeJson);
    const known = new Set(Object.values(before.variants ?? {}).flatMap(list => (Array.isArray(list) ? list : []).map(variant => variant?.id)));
    for (const section of persona?.sections ?? []) {
        for (const variant of persona.variants?.[section.id] ?? []) {
            // A new item's own empty choice (every item deleted) is not one.
            if (known.has(variant?.id) || !String(variant?.text ?? '').trim()) continue;
            const home = (before.sections ?? []).some(entry => entry?.id === section.id) ? section.id : before.sections?.[0]?.id;
            if (home === undefined) continue;
            before.variants ??= {};
            if (!Array.isArray(before.variants[home])) before.variants[home] = [];
            before.variants[home].push(variant);
        }
    }
    return JSON.stringify(before);
}

export function armUndo(avatar, label, beforeJson, afterJson, kind = 'item') {
    undoSlot = { avatar, label: String(label ?? ''), before: String(beforeJson), after: String(afterJson), kind };
    return undoSlot;
}

// persona, when given: the record the way back is offered on. Anything that changed it since the
// delete, through whatever path, leaves nothing to offer.
export function peekUndo(avatar, persona) {
    if (undoSlot?.avatar !== avatar) return null;
    return persona === undefined || undoShape(persona) === undoSlot.after ? undoSlot : null;
}

// change() is one of ours, made behind the save's back like UNDO_LIVE_KEYS: a way back good before it stays good.
export function keepingUndo(avatar, persona, change) {
    const good = peekUndo(avatar, persona);
    const result = change();
    if (good) good.after = undoShape(persona);
    return result;
}

// A character renamed or deleted in SillyTavern changes every record's links; the record the way back holds
// follows, or a version taken back would be linked to nobody. change(root) works on a root of that record alone.
export function changeInUndo(change) {
    for (const key of undoSlot ? ['before', 'after'] : []) {
        const record = JSON.parse(undoSlot[key]);
        change({ personas: { [undoSlot.avatar]: record } });
        undoSlot[key] = JSON.stringify(record);
    }
}

// No argument empties the slot whoever it belongs to.
export function clearUndo(avatar) {
    if (avatar === undefined || undoSlot?.avatar === avatar) undoSlot = null;
}

/* Puts the record back as it was before the delete, in place (the state cache and open handlers
   hold this object). Refused, changing nothing, when the record no longer is what the delete
   left: something else was changed since, and a restore would drop it. */
export function applyUndo(entry, persona) {
    if (!entry || !persona || typeof persona !== 'object') return false;
    if (undoShape(persona) !== entry.after) return false;
    let before;
    try { before = JSON.parse(entry.before); } catch { return false; }
    if (!before || typeof before !== 'object') return false;
    const kept = {};
    for (const key of [...UNDO_LIVE_KEYS, ...BASELINE_KEYS]) {
        if (Object.hasOwn(persona, key)) kept[key] = persona[key];
        delete before[key];
    }
    for (const key of Object.keys(persona)) delete persona[key];
    Object.assign(persona, before, kept);
    return true;
}

/* History view */

const PREVIEW_CHARS = 40;

// A one-row preview of a snapshot; whitespace is folded so a leading blank line never shows
// as an empty row.
export function previewText(text, max = PREVIEW_CHARS) {
    const source = String(text ?? '');
    /* A whole-description snapshot runs to tens of thousands of characters, and the history tab
       previews every snapshot of a choice per draw, so a long text is folded from its start
       only. That is the same preview whenever the start alone holds more than max characters;
       a start that is mostly blank falls through to the whole text. */
    const room = max * 8 + 256;
    if (source.length > room) {
        // A cut through a surrogate pair would leave half a character.
        const start = source.slice(0, room).replace(/[\uD800-\uDBFF]$/, '');
        const head = [...start.replace(/\s+/g, ' ').trim()];
        if (head.length > max) return head.slice(0, max).join('') + '...';
    }
    const flat = source.replace(/\s+/g, ' ').trim();
    if (!flat) return STRINGS.manager.previewEmpty;
    // By code point: slicing code units can split a surrogate pair.
    const chars = [...flat];
    if (chars.length <= max) return flat;
    return chars.slice(0, max).join('') + '...';
}

// Every choice, item by item, with how many texts are kept of it.
export function historyView(persona) {
    return (persona?.sections ?? []).flatMap(section => (persona?.variants?.[section.id] ?? []).map(variant => (
        { sectionName: section.name ?? '', variantId: variant.id, count: persona.history?.[variant.id]?.length ?? 0, label: variant.label ?? '' })));
}

/* The texts kept of one choice, or of them all (variantId null), newest first, each with the one that took its
   place. entry is the stored object itself: its place in the list moves as texts are added and dropped. */
export function keptTexts(persona, variantId = null) {
    const rows = (persona?.sections ?? []).flatMap(section => (persona?.variants?.[section.id] ?? [])
        .filter(variant => variantId === null || variant.id === variantId)
        .flatMap(variant => (persona.history?.[variant.id] ?? []).map((entry, index, list) => ({
            entry, variantId: variant.id, at: Number(entry?.at) || 0, next: list[index + 1]?.text ?? variant.text ?? '',
            sectionName: section.name ?? '', label: variant.label ?? '',
        })).reverse()));
    return rows.sort((a, b) => b.at - a.at);
}

// How far before the first letter that differs a preview begins.
const CHANGE_LEAD = 10;

/* A kept text from the place where the next one differs: the texts kept of one choice begin alike, and rows showing
   their beginning all read the same. */
export function changedPart(text, next, max = PREVIEW_CHARS) {
    const [a, b] = [String(text ?? ''), String(next ?? '')];
    let at = 0;
    while (at < a.length && at < b.length && a[at] === b[at]) at += 1;
    // From a word's beginning. Its end cut off since, the last of it shows that.
    const lead = a.slice(0, Math.max(0, Math.min(at, a.length - 1) - CHANGE_LEAD));
    const from = Math.max(lead.lastIndexOf(' '), lead.lastIndexOf('\n')) + 1;
    return `${from ? '…' : ''}${previewText(a.slice(from), max)}`;
}

// Whether the history screen should explain why history got shorter (eviction or expiry).
export function hasEvictionNotice(persona) {
    return (persona?.log ?? []).some(entry => entry?.kind === 'history-evicted' || entry?.kind === 'history-expired');
}

// An order-free identity for the set of sections missing from the prompt, so the toast fires
// only when the set changes. JSON, as in draftKey: names are user text.
export function missingSignature(missing) {
    return JSON.stringify([...(missing ?? [])].map(name => String(name ?? '')).sort());
}

/* Settings export and import */

// Indented: one line of hundreds of KB is unreadable in a phone text viewer.
export function serializeRoot(root) {
    return JSON.stringify(root ?? {}, null, 2);
}

function parseJson(text) {
    try {
        return { ok: true, value: JSON.parse(String(text ?? '')) };
    } catch (e) {
        return { ok: false, message: STRINGS.settings.importNotJson(String(e?.message ?? e)) };
    }
}

// The only gate before an imported file replaces everything stored. Writes nothing: returns
// { ok: true, root } to install, or { ok: false, message } with the sentence to show.
export function parseImportedRoot(text) {
    const read = parseJson(text);
    return read.ok ? checkRoot(read.value) : read;
}

function checkRoot(parsed) {
    /* Without personas it is some other JSON (a character card, a chat, one persona's file), which
       migrate would fill up to an empty root: the import would then delete every record. */
    if (!isPlainObject(parsed) || !Object.hasOwn(parsed, 'personas')) {
        return { ok: false, message: STRINGS.settings.importNotShape };
    }
    // An array container would take named keys in memory and lose them all on save.
    for (const key of ['personas', 'settings', 'lastUsed']) {
        if (Object.hasOwn(parsed, key) && (!parsed[key] || typeof parsed[key] !== 'object' || Array.isArray(parsed[key]))) {
            return { ok: false, message: STRINGS.settings.importNotShape };
        }
    }
    if (Object.hasOwn(parsed, 'labels') && !Array.isArray(parsed.labels)) {
        return { ok: false, message: STRINGS.settings.importNotShape };
    }
    const version = parsed.schemaVersion;
    // A newer build's root would install read-only, with the user's data already replaced.
    if (typeof version === 'number' && version > SCHEMA_VERSION) {
        return { ok: false, message: STRINGS.settings.importNewer(version, SCHEMA_VERSION) };
    }
    // Every persona entry must be an object: migrate never fixes existing shapes, and a string
    // or null would throw on the first write. Refused, not repaired; nothing is touched yet.
    const malformed = Object.values(parsed.personas ?? {})
        .filter(entry => !entry || typeof entry !== 'object' || Array.isArray(entry)).length;
    if (malformed) return { ok: false, message: STRINGS.settings.importBadPersonas(malformed) };

    // migrate backfills containers and defaults for older or hand-trimmed files, and holds every
    // setting to the values the drawer offers (store.js normalizeSettings): historyMaxBytes 0
    // would make the budget evict every snapshot, and a stray choice would show a blank select.
    // migrate also repairs item shapes (store.js repairItems).
    const root = migrate(parsed);
    const personas = Object.values(root.personas);
    // Groups and versions are found by their id, so one without gets one.
    for (const entry of [...root.labels, ...personas.flatMap(persona => persona.versions)]) {
        if (typeof entry.id !== 'string' || !entry.id) entry.id = makeId();
    }
    return { ok: true, root };
}

/* One persona as a file */

const PERSONA_FILE = 'persona-manager-persona';
// The persona every SillyTavern comes with: its file name says nothing of whose it is.
const EVERYONES_AVATAR = 'user-default.png';
// Left out of the file: old texts and the change log, which are the owner's alone, and what
// describes this server's picture folder and SillyTavern's last write.
const PERSONA_FILE_SKIPS = new Set(['history', 'log', 'assetFolderKey', 'avatarBackup', 'avatarWritten', 'avatarCycle', ...BASELINE_KEYS]);

export function serializePersona(persona, avatar, name) {
    const record = Object.fromEntries(Object.entries(persona ?? {}).filter(([key]) => !PERSONA_FILE_SKIPS.has(key)));
    return serializeRoot({ format: PERSONA_FILE, schemaVersion: SCHEMA_VERSION, name, avatar, persona: record });
}

/* What a file holds for the persona avatar: a file serializePersona wrote, or that persona's record
   in a full settings export. live is the persona's record now, or null. Answers { ok: true, record, name,
   own }, own for a record that came from this same persona, or { ok: false, message }. */
export function parsePersonaFile(text, avatar, live) {
    const read = parseJson(text);
    if (!read.ok) return read;
    const file = read.value;
    const single = isPlainObject(file) && file.format === PERSONA_FILE;
    if (!single && !isPlainObject(file?.personas)) return { ok: false, message: STRINGS.manager.personaFileNotShape };
    if (!single && !Object.hasOwn(file.personas, avatar)) return { ok: false, message: STRINGS.manager.personaFileNotListed };
    const checked = checkRoot({ schemaVersion: file.schemaVersion, personas: { [avatar]: single ? file.persona : file.personas[avatar] } });
    if (!checked.ok) return checked;
    const record = checked.root.personas[avatar];
    if (!record.sections.length) return { ok: false, message: STRINGS.manager.personaFileNoItems };
    const items = new Set((live?.sections ?? []).map(section => section?.id));
    const own = !single || (file.avatar === avatar
        && (avatar !== EVERYONES_AVATAR || record.sections.some(section => items.has(section.id))));
    return { ok: true, record, name: single ? String(file.name ?? '') : '', own };
}

/* Puts a read file in the persona's place. Its own record comes back as it was, ids and the pictures
   bound to its versions included; another persona's is copied as copyPersonaOnto copies one. */
export function importPersonaOnto(root, destAvatar, { record, own }, makeIdFn, now, detail) {
    // Its names by language too, where its record is gone and none are left to keep (putRecord).
    const names = own && !root?.personas?.[destAvatar] && isPlainObject(record?.names) ? { ...record.names } : null;
    const copy = putRecord(root, destAvatar, own ? record : duplicatePersona(record, makeIdFn), 'persona-import', detail, now);
    if (copy && names) copy.names = names;
    return copy;
}

/* Revise into a new version */

// One block per item with a live choice, blank ones included: they are written on the full-text screen, and a
// revised version keeps them blank. variantId pins a save to the body shown.
export function buildReplaceBlocks(persona) {
    return (persona?.sections ?? []).flatMap(section => {
        const variant = liveVariant(persona, section);
        return variant ? [{ sectionId: section.id, sectionName: section.name ?? '', variantId: variant.id, text: (variant.text ?? '').trim() }] : [];
    });
}

// Full-text screen: what saving would write, decided without mutating anything. A block is
// written only while its body exists and is still the active pick; otherwise it is skipped.
export function planFullTextSave(persona, blocks, texts) {
    const writes = [];
    const skipped = [];
    (blocks ?? []).forEach((block, index) => {
        const next = texts?.[index];
        if (typeof next !== 'string') return;
        // Compared with the trimmed text displayed; untouched blocks are never written.
        if (next === (block?.text ?? '')) return;
        const section = findSection(persona, block?.sectionId);
        const variant = findVariant(persona, block?.sectionId, block?.variantId);
        const picked = persona?.activePicks?.[block?.sectionId];
        if (!section || !variant || picked !== block?.variantId) {
            skipped.push(block?.sectionName ?? '');
            return;
        }
        const before = variant.text ?? '';
        // A whitespace-only edit can equal the stored text; writing it would log a false change.
        if (before === next) return;
        writes.push({
            sectionId: block.sectionId,
            variantId: block.variantId,
            before,
            after: next,
        });
    });
    return { writes, skipped };
}

// SillyTavern's position/role enums, read off its own <select> so values and labels cannot be
// mispaired; the numbers are never hard-coded. One malformed option refuses the whole select.
export function readSelectOptions(select) {
    const raw = select?.options;
    if (!raw) return null;
    const options = [];
    const seen = new Set();
    for (const option of Array.from(raw)) {
        const label = String(option?.textContent ?? option?.text ?? '').trim();
        const value = String(option?.value ?? '').trim();
        if (!label) return null;
        if (!/^-?\d+$/.test(value)) return null;
        const number = Number(value);
        if (seen.has(number)) continue;
        seen.add(number);
        options.push({ value: number, label });
    }
    return options.length >= 2 ? options : null;
}

// The typed depth in messages: non-integers are refused, not rounded. No upper bound here;
// the ceiling is SillyTavern's.
export function parseDepth(raw) {
    const text = String(raw ?? '').trim();
    if (!/^\d+$/.test(text)) return null;
    const number = Number(text);
    return Number.isSafeInteger(number) ? number : null;
}

// Copies one persona's composition onto another that ST already lists, replacing our record
// for it. Returns the copy, or null; a copy onto itself is refused as it would only churn ids.
export function copyPersonaOnto(root, sourceAvatar, destAvatar, makeIdFn, now, detail) {
    if (!root || typeof root !== 'object') return null;
    if (!root.personas || typeof root.personas !== 'object') return null;
    if (typeof sourceAvatar !== 'string' || typeof destAvatar !== 'string') return null;
    if (!sourceAvatar || !destAvatar || sourceAvatar === destAvatar) return null;
    const source = root.personas[sourceAvatar];
    if (!source) return null;
    return putRecord(root, destAvatar, duplicatePersona(source, makeIdFn), 'persona-copy', detail, now);
}

// The shared end of a copy and a file import: copy becomes destAvatar's record, and is answered.
function putRecord(root, destAvatar, copy, kind, detail, now) {
    if (!copy) return null;
    // The destination keeps what describes its own pictures (folder, avatar backup, written
    // asset, message avatars from that folder): the copy replaces the text, not the images.
    const dest = root.personas[destAvatar];
    // Never the file's: a picture it names as written would not be written again (store.js carryServerFacts).
    copy.avatarWritten = typeof dest?.avatarWritten === 'string' ? dest.avatarWritten : null;
    if (dest && typeof dest === 'object') {
        if (dest.assetFolderKey) copy.assetFolderKey = dest.assetFolderKey;
        if (dest.avatarBackup) copy.avatarBackup = dest.avatarBackup;
        delete copy.avatarCycle;
        if (dest.avatarCycle && typeof dest.avatarCycle === 'object') copy.avatarCycle = structuredClone(dest.avatarCycle);
    }
    // And its per-language names: copied, auto naming would rename it to the source's name, which
    // the source could never take back (names are unique).
    copy.names = dest && typeof dest === 'object' && dest.names && typeof dest.names === 'object'
        ? { ...dest.names } : {};
    // Its change log goes on, with this as the next line: nothing happened to the source.
    copy.log = Array.isArray(dest?.log) ? [...dest.log] : [];
    addLog(copy, kind, detail ?? '', now);
    root.personas[destAvatar] = copy;
    return copy;
}

// Applies one replacement to a block's text; offsets (from a DOM selection) are clamped. A
// deletion of whole words also takes the following whitespace (the preceding run at the end of the
// text), but stops at a newline unless the span starts a line, so paragraphs never fuse. A word's
// end deleted on its own (a particle, a comma) leaves the space after it.
export function applyReplacement(text, start, end, replacement) {
    const source = String(text ?? '');
    const from = Number.isInteger(start) ? Math.max(0, Math.min(start, source.length)) : 0;
    const to = Number.isInteger(end) ? Math.max(from, Math.min(end, source.length)) : from;
    const insert = String(replacement ?? '');
    if (insert !== '') return source.slice(0, from) + insert + source.slice(to);
    let cutFrom = from;
    let cutTo = to;
    if (cutTo < source.length && /\s/.test(source[cutTo])) {
        if (from > 0 && !/\s/.test(source[from - 1])) return source.slice(0, from) + source.slice(to);
        const wholeLine = from === 0 || source[from - 1] === '\n';
        while (cutTo < source.length && /\s/.test(source[cutTo])) {
            if (!wholeLine && source[cutTo] === '\n') break;
            cutTo++;
        }
    } else if (cutTo >= source.length) {
        while (cutFrom > 0 && /\s/.test(source[cutFrom - 1])) cutFrom--;
    }
    return source.slice(0, cutFrom) + source.slice(cutTo);
}

// Saves the revise screen as a new version: each changed section gets a new choice named after the
// version and picked; nothing is overwritten. An item left as it was takes the choice the screen
// showed, whatever was picked for it meanwhile. Logs variant-add only (the caller logs version-create). Answers { version, changed, skipped }, or null for no name.
export function makeReplaceVersion(persona, blocks, workingTexts, name, makeIdFn, now) {
    const trimmed = String(name ?? '').trim();
    if (!persona || !trimmed) return null;
    const changed = [];
    const skipped = [];
    if (!persona.activePicks) persona.activePicks = {};
    (blocks ?? []).forEach((block, index) => {
        // A missing working text means unchanged, never a deletion.
        const working = String(workingTexts?.[index] ?? block.text);
        if (working === block.text) {
            if (findVariant(persona, block.sectionId, block.variantId)) persona.activePicks[block.sectionId] = block.variantId;
            return;
        }
        const list = persona.variants?.[block.sectionId];
        if (!Array.isArray(list) || !persona.sections?.some(section => section.id === block.sectionId)) {
            skipped.push(block.sectionName);
            return;
        }
        const variantId = makeId(makeIdFn);
        list.push({ id: variantId, label: trimmed, text: working, updatedAt: now });
        persona.activePicks[block.sectionId] = variantId;
        addLog(persona, 'variant-add', choiceDetail(persona, block.sectionId, trimmed), now);
        changed.push({ sectionId: block.sectionId, variantId });
    });
    return { version: addVersion(persona, trimmed, makeIdFn, now), changed, skipped };
}

// Captured before makeReplaceVersion, so a refused save is fully undone rather than duplicated by a
// retry.
export function replaceVersionUndo(persona) {
    return {
        // A copy: makeReplaceVersion writes into the picks object in place.
        activePicks: persona?.activePicks ? { ...persona.activePicks } : persona?.activePicks,
        activeVersionId: persona?.activeVersionId ?? null,
        log: Array.isArray(persona?.log) ? persona.log.slice() : persona?.log,
    };
}

export function undoReplaceVersion(persona, result, undo) {
    if (!persona || !result) return;
    const versions = Array.isArray(persona.versions) ? persona.versions : [];
    const at = versions.indexOf(result.version);
    if (at !== -1) versions.splice(at, 1);
    for (const { sectionId, variantId } of result.changed ?? []) {
        const list = persona.variants?.[sectionId];
        if (!Array.isArray(list)) continue;
        const index = list.findIndex(variant => variant?.id === variantId);
        if (index !== -1) list.splice(index, 1);
    }
    persona.activePicks = undo.activePicks;
    persona.activeVersionId = undo.activeVersionId;
    persona.log = undo.log;
}

// Per-version persona picture: the asset that becomes the avatar when the version is applied.
// Always read through here, since a hand-edited settings.json can hold anything.
export function boundAsset(version) {
    const label = version?.avatarAsset;
    return typeof label === 'string' && label ? label : null;
}

// Whether the binding is an exact file name (set since 0.3.3). Older ones may hold 0.2.0's
// lowercased server label and keep findAsset's loose match; exact ones must not, or a deleted
// pose.png would resolve to pose-1.png.
export function bindingIsExact(version) {
    return version?.avatarAssetExact === true;
}

// Returns whether anything changed; an empty label clears the binding.
export function bindAsset(version, label, now) {
    if (!version || typeof version !== 'object') return false;
    const next = typeof label === 'string' && label.trim() ? label.trim() : null;
    if (boundAsset(version) === next) return false;
    version.avatarAsset = next;
    if (next) version.avatarAssetExact = true;
    else delete version.avatarAssetExact;
    // A crop belongs to the picture it was made on.
    version.avatarCrop = null;
    version.updatedAt = now;
    return true;
}

/* Whether the avatar file already shows the version's picture (or none is bound). Re-applying
   the active version is skipped only then, so a failed picture write can be retried. pendingKey
   (assets.js pendingImageKey) is the picture waiting in the write queue, which the avatar will
   show next: a tap while this very picture uploads is settled, one while another waits is not. */
export function pictureSettled(persona, versionId, pendingKey = null) {
    const version = findVersion(persona, versionId);
    const label = boundAsset(version);
    if (!label) return true;
    const key = writtenKey(label, validCrop(version?.avatarCrop));
    return pendingKey !== null ? pendingKey === key : persona?.avatarWritten === key;
}

// The binding's state for the screen. 'unknown' while the asset listing is not loaded:
// an unread listing is no proof that the asset is gone.
export function versionImageState(version, assetLabels, listingOk) {
    const label = boundAsset(version);
    if (!label) return { label: null, state: 'none' };
    if (!listingOk) return { label, state: 'unknown' };
    // Matched as the write matches it (findAsset), so screen and write agree on old labels.
    const hit = resolveBinding(label, assetLabels, bindingIsExact(version));
    return hit ? { label: hit.label, state: 'ok' } : { label, state: 'missing' };
}

const resolveBinding = (label, assetLabels, exact) =>
    findAsset((assetLabels ?? []).map(name => ({ label: name, serverLabel: groupLabelOf(name) })), label, exact);

// Versions bound to an asset, counted by the delete confirmation. Given the listing, bindings
// resolve as the write resolves them, so old lowercased labels count too.
export function versionsBindingAsset(persona, label, assetLabels = null) {
    if (!label) return [];
    const points = Array.isArray(assetLabels)
        ? version => resolveBinding(boundAsset(version), assetLabels, bindingIsExact(version))?.label === label
        : version => boundAsset(version) === label;
    return (persona?.versions ?? []).filter(version => version && points(version));
}

/* Drag reorder */

// Moves a section to toIndex, its position after the move (what a drop target means).
export function reorderSection(persona, sectionId, toIndex) {
    const sections = persona?.sections;
    if (!Array.isArray(sections)) return false;
    const from = sections.findIndex(section => section.id === sectionId);
    if (from === -1) return false;
    const to = Math.max(0, Math.min(sections.length - 1, Math.trunc(Number(toIndex))));
    if (!Number.isFinite(to) || to === from) return false;
    const [moved] = sections.splice(from, 1);
    sections.splice(to, 0, moved);
    return true;
}

// Every tag in use, in locale-independent order so runs agree.
export function tagsAcross(personas) {
    const seen = new Set();
    for (const persona of personas ?? []) {
        for (const tag of persona?.tags ?? []) seen.add(tag);
    }
    return [...seen].sort();
}

// Per-language names, kept on our record and keyed by detectLanguage's codes. ST's personas
// map changes only on an explicit apply, since ST identifies personas by it everywhere.
export function setLocalName(persona, lang, name) {
    if (!persona || typeof persona !== 'object') return false;
    const code = String(lang ?? '').trim();
    if (!code) return false;
    if (!persona.names || typeof persona.names !== 'object') persona.names = {};
    const trimmed = String(name ?? '').trim();
    if (!trimmed) {
        if (!Object.hasOwn(persona.names, code)) return false;
        delete persona.names[code];
        return true;
    }
    if (persona.names[code] === trimmed) return false;
    persona.names[code] = trimmed;
    return true;
}

// The name registered for a language, or ''.
export function localName(persona, lang) {
    const stored = persona?.names?.[lang];
    return (typeof stored === 'string' && stored.trim()) ? stored : '';
}

/* The name a persona goes by, registered as its own language's where that has none: in no list, it was lost with the first
   rename to another language's. Answers that language, or null. */
export function keepOwnName(persona, name) {
    const lang = detectLanguage(name);
    return lang && !localName(persona, lang) && setLocalName(persona, lang, name) ? lang : null;
}

// Size of a text in characters (code points: .length would count an emoji as two) and bytes. Its
// tokens are SillyTavern's to count (tokens.js): a guessed tokenizer would be confidently wrong.
export function countSize(text) {
    const body = String(text ?? '');
    return { chars: [...body].length, bytes: new TextEncoder().encode(body).length };
}

// Copies our record of a persona with fresh ids, so the two never share section or variant ids
// that version picks could cross-match. History is not copied: it belongs to the source.
export function duplicatePersona(source, makeIdFn) {
    if (!source || typeof source !== 'object') return null;
    const idMap = new Map();
    const fresh = id => {
        if (!idMap.has(id)) idMap.set(id, makeId(makeIdFn));
        return idMap.get(id);
    };
    const copy = {
        sections: (source.sections ?? []).map(sec => ({ ...sec, id: fresh(sec.id) })),
        variants: {},
        versions: [],
        activeVersionId: null,
        activePicks: {},
        headingFormat: source.headingFormat ?? 'none',
        // The own format's title pattern, or the copy would print every title as markdown.
        ...(source.headingTemplate ? { headingTemplate: { ...source.headingTemplate } } : {}),
        history: {},
        log: [],
        assetFolderKey: null,
        composedSig: null,
        tags: [...(source.tags ?? [])],
        names: { ...(source.names ?? {}) },
    };
    for (const [sectionId, list] of Object.entries(source.variants ?? {})) {
        copy.variants[fresh(sectionId)] = (list ?? []).map(v => ({ ...v, id: fresh(v.id) }));
    }
    for (const [sectionId, variantId] of Object.entries(source.activePicks ?? {})) {
        copy.activePicks[fresh(sectionId)] = fresh(variantId);
    }
    for (const version of source.versions ?? []) {
        const picks = {};
        for (const [sectionId, variantId] of Object.entries(version.picks ?? {})) {
            picks[fresh(sectionId)] = fresh(variantId);
        }
        const next = { ...version, id: makeId(makeIdFn), picks, tags: [...(version.tags ?? [])] };
        if (Array.isArray(version.characters)) next.characters = [...version.characters];
        // Asset selections name files in a folder the copy does not own yet.
        next.assetSelection = null;
        delete next.assetSelectionExact;
        // So does the bound picture, which the spread copied, with its placement.
        next.avatarAsset = null;
        delete next.avatarAssetExact;
        delete next.avatarCrop;
        copy.versions.push(next);
        if (source.activeVersionId === version.id) copy.activeVersionId = next.id;
        if (source.defaultVersionId === version.id) copy.defaultVersionId = next.id;
    }
    return copy;
}

/* Tags */

// Adds a trimmed, non-empty, not yet present tag to a persona or version; returns it or null.
export function addTag(owner, tag) {
    if (!owner || typeof owner !== 'object') return null;
    const trimmed = String(tag ?? '').trim();
    if (!trimmed) return null;
    if (!Array.isArray(owner.tags)) owner.tags = [];
    if (owner.tags.includes(trimmed)) return null;
    owner.tags.push(trimmed);
    return trimmed;
}

export function removeTag(owner, tag) {
    if (!Array.isArray(owner?.tags)) return false;
    const index = owner.tags.indexOf(tag);
    if (index === -1) return false;
    owner.tags.splice(index, 1);
    return true;
}

/* Fill in default sections */

// Name identity as the title split sees it (classify.js normalizeTitle: spaces, case and joining
// marks ignored, so 능력/기술 is 능력 & 기술), with the old default spelling 외형 read as 외모, so
// filling never adds a renamed default next to its old spelling.
const SECTION_NAME_ALIASES = Object.freeze({ [normalizeTitle('외형')]: normalizeTitle('외모') });

function sectionNameKey(name) {
    const key = normalizeTitle(name);
    // Own keys only, so prototype names never match.
    return Object.hasOwn(SECTION_NAME_ALIASES, key) ? SECTION_NAME_ALIASES[key] : key;
}

// The default sections fillDefaultSections would add, for the confirmation's count.
export function missingDefaultSections(persona) {
    const have = new Set((persona?.sections ?? []).map(section => sectionNameKey(section.name)));
    return DEFAULT_SECTION_NAMES.filter(name => !have.has(sectionNameKey(name)));
}

// Appends the missing default sections, each with one empty choice picked, and returns their
// names. compose skips empty bodies, so the prompt is unchanged until text is written.
export function fillDefaultSections(persona, makeIdFn, now) {
    if (!persona) return [];
    const added = [];
    for (const name of missingDefaultSections(persona)) {
        if (!Array.isArray(persona.sections)) persona.sections = [];
        if (!persona.variants) persona.variants = {};
        if (!persona.activePicks) persona.activePicks = {};
        const { sectionId, variantId } = appendSection(persona, { name }, makeIdFn, '', now);
        pickInEveryVersion(persona, sectionId, variantId);
        addLog(persona, 'section-add', name, now);
        added.push(name);
    }
    return added;
}

/* Per version asset selection */

// The files a version shows. assetSelection null means every asset, future uploads included; a list exists only
// while something is excluded. Names resolve as {{persona_assets}} does (selectedNames), since selections
// up to 0.2.0 hold ST's lowercased labels.
export function shownAssets(version, filenames) {
    const selection = version?.assetSelection;
    return Array.isArray(selection) ? selectedNames(selection, filenames, version.assetSelectionExact === true) : new Set(filenames);
}

// The files a version uses, set to the chosen ones of the folder's (allFilenames). Answers what is stored.
export function chooseAssets(version, chosen, allFilenames) {
    if (!version) return null;
    const all = [...new Set(allFilenames)];
    const wanted = new Set(chosen);
    // Every file chosen: null (all, later uploads included) rather than freezing today's folder contents;
    // null covers a kept name's re-upload too.
    if (all.length && all.every(name => wanted.has(name))) {
        version.assetSelection = null;
        delete version.assetSelectionExact;
        return null;
    }
    // Stored names of no file in the folder are kept, last, so a re-upload is selected again.
    const kept = Array.isArray(version.assetSelection)
        ? exactSelection(version.assetSelection, all, version.assetSelectionExact === true).filter(name => !all.includes(name)) : [];
    version.assetSelection = [...all.filter(name => wanted.has(name)), ...kept];
    // Every name written here is a file's, so no group fallback applies to it any more.
    version.assetSelectionExact = true;
    return version.assetSelection;
}

/* Asset tags */

// Always folder-qualified: a bare tag resolves against whoever is active at render time.
export function insertTagText(folderKey, filename) {
    return `{{pimg::${String(folderKey ?? '')}/${String(filename ?? '')}}}`;
}

// The textarea value and caret after inserting text at the caret, replacing any selection;
// with no usable caret the text goes at the end, not at position zero.
export function insertAtCursor(value, start, end, text) {
    const source = String(value ?? '');
    const insert = String(text ?? '');
    const from = Number.isInteger(start) && start >= 0 ? Math.min(start, source.length) : source.length;
    const to = Number.isInteger(end) && end >= from ? Math.min(end, source.length) : from;
    return { value: source.slice(0, from) + insert + source.slice(to), caret: from + insert.length };
}

/* Full text: a clear and its undo */

const isBlank = text => !String(text ?? '').trim();

// What a clear removed: one body (an index), or every body plus the joined box's text when that
// view was open, since its typing lives there and not in the working copies.
export function clearedEntry(texts, index, raw = null) {
    if (Number.isInteger(index)) return { index, text: texts[index] ?? '' };
    return { all: [...texts], raw: typeof raw === 'string' ? raw : null };
}

/* The working copies once a clear is taken back. Only what the clear removed returns: the one
   body, or for a clear-all the bodies still blank, so typing done since the clear stays. texts
   are the current copies (an open joined box already divided into them), joined whether that
   box is open, divide(raw, fallback) splits a joined text into bodies ({ ok, texts }) and
   join(texts) composes one. Answers { texts, raw }: raw is a text the joined box must show as it
   was typed (the caller reopens that view), or null when the bodies say it all. */
export function undoCleared(texts, entry, { joined = false, divide, join } = {}) {
    const now = [...texts];
    if (Number.isInteger(entry.index)) {
        if (entry.index >= 0 && entry.index < now.length) now[entry.index] = entry.text;
        return { texts: now, raw: null };
    }
    // With every body the clear emptied typed into since, nothing is left to fill: they all return then, as one item's
    // own does. What was blank before the clear is not its to give back.
    const refill = before => {
        const left = now.some((text, index) => isBlank(text) && !isBlank(before[index]));
        return now.map((text, index) => (!isBlank(before[index]) && (!left || isBlank(text)) ? before[index] : text));
    };
    if (typeof entry.raw !== 'string') return { texts: refill(entry.all), raw: null };
    // Cleared in the joined view: what it held is entry.raw, not entry.all.
    const typedSince = now.some(text => !isBlank(text));
    const split = divide(entry.raw, entry.all);
    if (!typedSince && (joined || !split.ok)) return { texts: [...entry.all], raw: entry.raw };
    if (split.ok) return { texts: refill(split.texts), raw: null };
    // It never divided and more was typed since: nothing merges by item, so the box takes both.
    return { texts: [...entry.all], raw: [entry.raw, join(now)].filter(part => !isBlank(part)).join('\n\n') };
}

/* Lorebook names */

/* The book names for the lorebook menu, or null to type the name instead. fromContext is
   getWorldInfoNames()'s answer and, when it is a list, the only source; selects are the option
   lists ({ value, text }) of SillyTavern's own book selects for a build without that function,
   the first with a book winning. Rows without a value and '---' rows are placeholders. */
export function lorebookNames(fromContext, selects = []) {
    if (Array.isArray(fromContext)) {
        const names = fromContext.filter(name => typeof name === 'string' && name.trim());
        return names.length ? names : null;
    }
    for (const options of selects) {
        const names = (options ?? [])
            .filter(option => String(option?.value ?? '').trim() !== '')
            .map(option => String(option?.text ?? '').trim())
            .filter(name => name && !name.startsWith('---'));
        if (names.length) return names;
    }
    return null;
}

/* Renames and the avatar skip check */

// A rename with nothing to do: the list already holds the name and, for the chat scope, so does
// name1 (the list scope alone leaves name1 behind).
export function nameApplyUnchanged(listName, chatName, name, toChat) {
    return listName === name && (!toChat || chatName === name);
}

// Whether avatarWritten (a writtenKey: the label, or label#crop=...) names one of these files.
// Case is ignored: a Windows server keeps Pose.png and pose.png as one file.
export function writtenNamesAny(avatarWritten, labels) {
    if (typeof avatarWritten !== 'string' || !avatarWritten) return false;
    const key = avatarWritten.toLowerCase();
    return (labels ?? []).some(label => {
        const wanted = String(label ?? '').toLowerCase();
        return !!wanted && (key === wanted || key.startsWith(`${wanted}#crop=`));
    });
}

/* Editing screens */

// A text box tall enough for its text (a line per 44 characters), within min and max.
export function rowsFor(text, min, max) {
    const source = String(text ?? '');
    return Math.min(max, Math.max(min, source.split('\n').length + Math.floor(source.length / 44)));
}

// The body editor's height where the browser has no field-sizing: a phone-width panel stops at 16 rows, so the
// box never fills the whole screen and leaves the panel nothing to scroll by.
export const NARROW_WIDTH = 480;
export function editorRows(text, width) {
    return rowsFor(text, 12, width < NARROW_WIDTH ? 16 : 30);
}

/* Ctrl+S or Cmd+S. Inside an IME composition too, where the key reads 'Process' and only the code
   says which key it was: left alone there, the browser's own save dialog opened over the unsaved
   text. The field already holds the syllable being composed. */
export function isSaveShortcut(e) {
    if (!e || !(e.ctrlKey || e.metaKey) || e.altKey) return false;
    return String(e.key ?? '').toLowerCase() === 's' || e.code === 'KeyS';
}

/* History tab */

// The living choice whose newest snapshot is the most recent, or null with no history: what the
// history tab opens on. A deleted choice's history is not counted.
export function latestHistoryVariant(persona) {
    return keptTexts(persona)[0]?.variantId ?? null;
}

// The text kept last of a choice, which the history tab opens on; null without one.
export function newestKept(persona, variantId) {
    return keptTexts(persona, variantId)[0]?.entry ?? null;
}

// A snapshot's time on one short line: '12-07 01:36', with the year in front when it is not
// now's. No seconds; '' for no time or an unreadable one.
export function shortTime(at, now) {
    const stamp = Number(at);
    if (!at || !Number.isFinite(stamp)) return '';
    const d = new Date(stamp);
    if (Number.isNaN(d.getTime())) return '';
    const two = n => String(n).padStart(2, '0');
    const day = `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
    const current = new Date(Number(now));
    const sameYear = !Number.isNaN(current.getTime()) && current.getFullYear() === d.getFullYear();
    return sameYear ? day : `${d.getFullYear()}-${day}`;
}
