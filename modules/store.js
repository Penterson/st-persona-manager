// Data model, defaults, migration and size accounting. Pure: no DOM, no getContext.
import { STRINGS } from './strings.js';
import { validCrop } from './framing.js';
import { SORT_KEYS } from './roster.js';
import { cycleIsSet } from './avatar-cycle.js';

export const MODULE_NAME = 'persona-manager';
/* Bumped whenever an older build would damage the data (older builds treat a newer root as
   read-only). 2: lastComposed became composedSig. 3: heading format 'own'. */
export const SCHEMA_VERSION = 3;

// 32-bit FNV-1a.
export function fnv1a(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

// Fingerprint (length + hash) of what was last given to SillyTavern; only equality is asked of it.
export function textSignature(text) {
    const s = String(text ?? '');
    return `${s.length}:${fnv1a(s).toString(36)}`;
}

// A text's lines, whatever its line endings.
export function linesOf(text) {
    return String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
}

// A name as its title line prints it: on one line, whatever was typed into it.
export function oneLine(text) {
    return linesOf(text).map(line => line.trim()).filter(Boolean).join(' ');
}

// A line as comparisons read it, without its trailing spaces. No pattern: one takes seconds on a
// long run of spaces.
export function lineKey(line) {
    let end = line.length;
    while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
    return line.slice(0, end);
}

// No master "enabled" flag: SillyTavern's extension manager owns that.
export const DEFAULT_SETTINGS = Object.freeze({
    showQuickBar: true,
    // Off hides the info and success toasts; errors and warnings always show (quickbar.js notify).
    showToasts: true,
    // Off keeps the quick panel open after a switch tapped in it (quickbar.js tapSwitch).
    quickCloseOnSwitch: true,
    // Off leaves the edit tab's one-line preview under each item undrawn.
    showItemPreview: true,
    historyPerVariant: 5,
    historyMaxBytes: 262144,
    // 0 = never: a new setting must not delete existing history by appearing.
    historyMaxDays: 0,
    historyCoalesceMinutes: 5,
    injectAssetMacros: true,
    // Acts only on personas with a name registered for the chat's language.
    autoLocalName: true,
    // Edits in SillyTavern's own persona box flow into the items (state.js autoAbsorbOutside).
    autoAbsorbOutside: true,
    // The combination last made in a chat is kept in it and put back when it opens (quickbar.js applyLinkedVersion).
    chatRemember: true,
    defaultHeadingFormat: 'none',
    // How adopt seeds a description (state.js seedDescription); by default whole, into one 전문 item.
    adoptSplitMode: 'whole',
    assetStyle: 'plain',
    assetPromptTemplate: STRINGS.settings.assetPromptDefault,
    warnBytes: 524288,
    sortBy: 'name',
    activeLabelId: null,
    lastUsedCap: 50,
    rosterShowVersionCount: false,
    rosterShowVersionNames: false,
    quickVersionOpen: false,
    quickNamesOpen: false,
    // The quick panel's item selects and its persona list, open until the user folds them.
    quickPicksOpen: true,
    quickRosterOpen: true,
    // What stays of a folded group, on one line, until it is folded once more (quickbar.js foldState).
    quickVersionLine: true,
    quickNamesLine: true,
    quickRosterLine: true,
    // The quick panel's parts, each hidden from the drawer (quickbar-pure.js QUICK_GROUP_KEYS,
    // QUICK_FOOT_KEYS). 관리 시작 and [관리자] have no switch: they always show.
    quickShowCurrent: true,
    quickShowLocks: true,
    quickShowVersion: true,
    quickShowPicks: true,
    quickShowNames: true,
    quickShowRoster: true,
    quickShowGroupChips: true,
    quickFootEdit: true,
    quickFootVersions: true,
    quickFootHistory: true,
    quickFootAssets: true,
    quickFootLabels: true,
    // The manager's picker view; migrate seeds it from rosterViewMode.
    pickerViewMode: 'list',
    // The manager's picker order, its own setting like its view.
    pickerSortBy: 'name',
    rosterViewMode: 'list',
    // 0: automatic columns, or everything on one page.
    rosterTileColumns: 0,
    rosterTileShape: 'circle',
    rosterTileRows: 0,
    pageSizeRoster: 20,
    pageSizeAssets: 20,
    pageSizeVersions: 20,
});

// The items a new persona starts with; existing personas get them only on request.
export const DEFAULT_SECTION_NAMES = Object.freeze([
    '기본 정보', '외모', '배경', '성격', '버릇 & 습관', '능력 & 기술', '관계',
    '숨겨진 욕망', '말투 & 대사', 'NSFW 외모', '성적 취향', 'AI 가이드라인', '캐릭터 노트',
]);

let fallbackCounter = 0;
export function makeId(makeIdFn) {
    if (typeof makeIdFn === 'function') return makeIdFn();
    return `pm-${Date.now().toString(36)}-${(++fallbackCounter).toString(36)}`;
}

export const isPlainObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

// The list, without entries that are no record: every reader asks each for its id or name.
const records = list => (list.every(isPlainObject) ? list : list.filter(isPlainObject));
// The same list when every entry passes, so a read of sound data allocates nothing.
const keepIf = (list, ok) => (list.every(ok) ? list : list.filter(ok));
const isItem = section => isPlainObject(section) && typeof section.id === 'string' && section.id !== '';
const isSnapshot = entry => typeof entry?.text === 'string';

const PERSONA_LISTS = Object.freeze(['sections', 'versions', 'tags', 'log']);
const PERSONA_MAPS = Object.freeze(['variants', 'activePicks', 'history', 'names']);

// Containers every reader iterates, on every read, so no screen needs to check for one. Arrays are
// refused where an object is expected, since JSON.stringify drops an array's named keys.
function backfillContainers(root) {
    if (!isPlainObject(root.settings)) root.settings = {};
    if (!isPlainObject(root.personas)) root.personas = {};
    if (!isPlainObject(root.lastUsed)) root.lastUsed = {};
    root.labels = records(Array.isArray(root.labels) ? root.labels : []);
    for (const label of root.labels) if (!Array.isArray(label.members)) label.members = [];
    for (const persona of Object.values(root.personas)) {
        if (!persona || typeof persona !== 'object') continue;
        for (const key of PERSONA_LISTS) if (!Array.isArray(persona[key])) persona[key] = [];
        for (const key of PERSONA_MAPS) if (!isPlainObject(persona[key])) persona[key] = {};
        persona.versions = records(persona.versions);
        for (const version of persona.versions) {
            if (!Array.isArray(version.tags)) version.tags = [];
            if (!isPlainObject(version.picks)) version.picks = {};
        }
        repairItems(persona);
    }
}

/* Items, choices, snapshots and log lines every save reads by their fields: a hand-edited or
   restored file with a null among them made every save throw. */
function repairItems(persona) {
    persona.sections = keepIf(persona.sections, isItem);
    for (const [sectionId, list] of Object.entries(persona.variants)) {
        const choices = Array.isArray(list) ? keepIf(list, isPlainObject) : [];
        if (choices !== list) persona.variants[sectionId] = choices;
        for (const choice of choices) {
            if (typeof choice.text !== 'string') choice.text = choice.text == null ? '' : String(choice.text);
        }
    }
    for (const [variantId, list] of Object.entries(persona.history)) {
        const snapshots = Array.isArray(list) ? keepIf(list, isSnapshot) : [];
        if (!snapshots.length) delete persona.history[variantId];
        else if (snapshots !== list) persona.history[variantId] = snapshots;
    }
    persona.log = records(persona.log);
}

/* A root written by a newer build is shown, never rewritten: screens read a normalised copy,
   cached per stored object, and every write path refuses on readOnly. */
const futureViews = new WeakMap();

function futureView(stored) {
    const cached = futureViews.get(stored);
    if (cached) return cached;
    let view;
    try { view = structuredClone(stored); } catch { view = JSON.parse(JSON.stringify(stored)); }
    backfillContainers(view);
    // Only in the copy, so a choice this build does not know shows as its default and stays stored.
    normalizeSettings(view.settings);
    view.readOnly = true;
    futureViews.set(stored, view);
    return view;
}

function backfillVersionPicks(persona) {
    for (const version of persona.versions) {
        for (const { id } of persona.sections) {
            if (!Object.hasOwn(version.picks, id) && typeof persona.activePicks[id] === 'string') version.picks[id] = persona.activePicks[id];
        }
    }
}

export function migrate(root) {
    if (!root || typeof root !== 'object' || Array.isArray(root)) root = {};
    if (typeof root.schemaVersion !== 'number') root.schemaVersion = SCHEMA_VERSION;
    if (root.schemaVersion > SCHEMA_VERSION) return futureView(root);
    backfillContainers(root);
    const backfillPicks = root.schemaVersion < 3;
    for (const persona of Object.values(root.personas)) {
        if (!persona || typeof persona !== 'object') continue;
        // Schema 1 to 2: the full copy becomes its fingerprint.
        if ('lastComposed' in persona) {
            if (typeof persona.composedSig !== 'string') {
                persona.composedSig = typeof persona.lastComposed === 'string' ? textSignature(persona.lastComposed) : null;
            }
            delete persona.lastComposed;
        }
        // Schema 2 to 3: versions saved before an item existed get the item's current pick.
        if (backfillPicks) backfillVersionPicks(persona);
        if (persona.avatarWritten !== null && typeof persona.avatarWritten !== 'string') persona.avatarWritten = null;
        const backup = persona.avatarBackup;
        if (backup !== null && (typeof backup !== 'object' || typeof backup?.label !== 'string')) persona.avatarBackup = null;
        for (const version of persona.versions) {
            if ('avatarCrop' in version) version.avatarCrop = validCrop(version.avatarCrop);
            if (version.avatarAsset !== null && typeof version.avatarAsset !== 'string') version.avatarAsset = null;
        }
    }
    root.schemaVersion = SCHEMA_VERSION;
    // Older builds stored readOnly; left in place it would block every write.
    delete root.readOnly;
    // Before the defaults, so a root predating pickerViewMode keeps its view in both places.
    if (!Object.hasOwn(root.settings, 'pickerViewMode') && root.settings.rosterViewMode) {
        root.settings.pickerViewMode = root.settings.rosterViewMode;
    }
    // A template identical to a past default was never edited, so it moves to the current one.
    if (STRINGS.settings.legacyAssetPrompts.includes(root.settings.assetPromptTemplate)) {
        root.settings.assetPromptTemplate = DEFAULT_SETTINGS.assetPromptTemplate;
    }
    // splitOnAdopt shipped on, so its stored value says nothing about the user.
    delete root.settings.splitOnAdopt;
    // 0.3.1's on/off switch, folded into the mode: on meant the shipped names.
    if (Object.hasOwn(root.settings, 'autoSplitOnAdopt')) {
        if (root.settings.autoSplitOnAdopt === true && !Object.hasOwn(root.settings, 'adoptSplitMode')) {
            root.settings.adoptSplitMode = 'defaults';
        }
        delete root.settings.autoSplitOnAdopt;
    }
    // 'own' shipped as the default up to 0.3.9 and was saved into every root, so a stored 'own'
    // without this marker says nothing about the user; it takes the new default once.
    if (root.settings.adoptDefault !== 'whole') {
        if (root.settings.adoptSplitMode === 'own') delete root.settings.adoptSplitMode;
        root.settings.adoptDefault = 'whole';
    }
    // On every read, so a value stored by an older build or by hand is fixed before a screen
    // shows it (and saved with the next save).
    normalizeSettings(root.settings);
    return root;
}

// Offered by the settings drawer and the edit tab; 'own' exists only on personas whose description
// was divided by its own titles (on adoption, or later from the edit tab).
export const HEADING_FORMATS = Object.freeze(['none', 'plain', 'markdown']);
// In the order the choice is offered: the default first.
export const ADOPT_MODES = Object.freeze(['whole', 'own', 'defaults']);
// Validated on read, because the value reaches a class name.
export const TILE_SHAPES = Object.freeze(['circle', 'rounded', 'square']);
// The persona list's views (rosterViewMode, pickerViewMode).
export const VIEW_MODES = Object.freeze(['list', 'tiles', 'tilesNamed']);

/* Setting values. Every stored setting is held to what the screens offer, on each read (migrate)
   and on each write (state.js writeSetting), so a hand-edited import, an older build or a stray
   value cannot leave the drawer showing a blank select or a cap that removes all history.
   From 0.3.17 on this also resets, and saves, a value a newer build allows and this one does not
   (a new sort key, a wider range): a change that must survive older builds bumps SCHEMA_VERSION,
   whose newer roots older builds only read. */

// Shared by the settings screen and clampSetting, so the two cannot disagree.
export const SETTING_RANGES = Object.freeze({
    historyPerVariant: Object.freeze({ min: 0, max: 50, step: 1 }),
    historyMaxBytes: Object.freeze({ min: 65536, max: 2097152, step: 1024 }),
    historyMaxDays: Object.freeze({ min: 0, max: 3650, step: 1 }),
    historyCoalesceMinutes: Object.freeze({ min: 1, max: 30, step: 1 }),
    // 0 means automatic columns, by the panel's width.
    rosterTileColumns: Object.freeze({ min: 0, max: 12, step: 1 }),
    // With rosterTileColumns set, the quick panel's tile page is columns x rows; 0 leaves the
    // per-page count (pageSizeRoster) in charge.
    rosterTileRows: Object.freeze({ min: 0, max: 20, step: 1 }),
    pageSizeRoster: Object.freeze({ min: 0, max: 200, step: 1 }),
    pageSizeAssets: Object.freeze({ min: 0, max: 200, step: 1 }),
    pageSizeVersions: Object.freeze({ min: 0, max: 200, step: 1 }),
    // Not on the drawer but clamped all the same: 0 or less would empty the recent list on
    // every switch, and a string would skip roster.js's trim.
    lastUsedCap: Object.freeze({ min: 10, max: 500, step: 1 }),
    // The stored size past which the drawer warns; not on the drawer either.
    warnBytes: Object.freeze({ min: 65536, max: 67108864, step: 1024 }),
});

// Settings limited to a fixed set, with the choices the drawer and screens offer.
const SETTING_CHOICES = Object.freeze({
    assetStyle: Object.freeze(['plain', 'bordered', 'polaroid']),
    rosterTileShape: TILE_SHAPES,
    defaultHeadingFormat: HEADING_FORMATS,
    adoptSplitMode: ADOPT_MODES,
    sortBy: SORT_KEYS,
    rosterViewMode: VIEW_MODES,
    pickerViewMode: VIEW_MODES,
    pickerSortBy: SORT_KEYS,
});

// Android number inputs accept any paste, and NaN would serialise as null, which readers take
// as no cap at all. Unparseable values become the shipped default instead.
export function clampSetting(key, value) {
    const range = SETTING_RANGES[key];
    if (!range) return value;
    // Number('') is 0, which would turn history off for a user clearing the box to retype,
    // so an empty field is no value.
    const raw = typeof value === 'string' ? value.trim() : value;
    if (raw === '' || raw === null || raw === undefined) return DEFAULT_SETTINGS[key];
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_SETTINGS[key];
    return Math.min(range.max, Math.max(range.min, Math.round(n)));
}

// The value a setting takes: clamped numbers, offered choices, true booleans, text for the
// template, a group id or null for the filter. A key the defaults do not name passes as given.
export function normalizeSetting(key, value) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, key)) return value;
    const fallback = DEFAULT_SETTINGS[key];
    if (Object.hasOwn(SETTING_RANGES, key)) return clampSetting(key, value);
    if (Object.hasOwn(SETTING_CHOICES, key)) return SETTING_CHOICES[key].includes(value) ? value : fallback;
    if (typeof fallback === 'boolean') return typeof value === 'boolean' ? value : fallback;
    if (key === 'assetPromptTemplate') return typeof value === 'string' ? value : fallback;
    if (key === 'activeLabelId') return typeof value === 'string' && value !== '' ? value : null;
    return value;
}

// Every setting the defaults name: a missing one filled in, a stored one held to its allowed values.
function normalizeSettings(settings) {
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
        settings[key] = Object.hasOwn(settings, key) ? normalizeSetting(key, settings[key]) : fallback;
    }
}

export function makeDefaultPersona(makeIdFn, headingFormat) {
    const p = {
        sections: [], variants: {}, versions: [],
        activeVersionId: null, activePicks: {},
        // 'none' unless the user set another default, so adopting never changes the prompt.
        headingFormat: HEADING_FORMATS.includes(headingFormat) ? headingFormat : 'none',
        history: {}, log: [],
        assetFolderKey: null,
        // Fingerprint of what SillyTavern was last given; null is the empty text.
        composedSig: null,
        tags: [],
        // The asset holding the avatar as it was before our first overwrite. Written once.
        avatarBackup: null,
        // The label last written to the avatar file, read only to skip a no-op write.
        avatarWritten: null,
    };
    for (const name of DEFAULT_SECTION_NAMES) appendSection(p, { name }, makeIdFn, '', 0);
    return p;
}

// Appends an item with one picked choice under the default label.
export function appendSection(persona, section, makeIdFn, text, updatedAt) {
    const sectionId = makeId(makeIdFn);
    const variantId = makeId(makeIdFn);
    persona.sections.push({ id: sectionId, ...section });
    persona.variants[sectionId] = [{ id: variantId, label: STRINGS.manager.defaultChoiceLabel, text, updatedAt }];
    persona.activePicks[sectionId] = variantId;
    return { sectionId, variantId };
}

// A new item is picked in every saved version too, or applying an older version drops its text.
export function pickInEveryVersion(persona, sectionId, variantId) {
    for (const version of persona.versions ?? []) version.picks = { ...(version.picks ?? {}), [sectionId]: variantId };
}

export function getPersona(root, avatarId) {
    return root?.personas?.[avatarId] ?? null;
}

/* What an imported file cannot know about the server, taken from the live root for personas in
   both: the avatar backup's record, the picture folder's key and which picture the avatar file holds.
   The last is never the file's: a version whose picture it names as written would not be written
   again. A persona the file leaves out gets nothing. The folders retired since (assets.js
   resolveFolderKey) join the file's, as their pictures are still on the server: a later persona of
   the same file name would get them back. */
export function carryServerFacts(imported, live) {
    const retired = [imported?.retiredFolderKeys, live?.retiredFolderKeys]
        .flatMap(list => (Array.isArray(list) ? list : []))
        .filter(key => typeof key === 'string');
    if (imported && typeof imported === 'object' && retired.length) imported.retiredFolderKeys = [...new Set(retired)];
    for (const [avatarId, persona] of Object.entries(imported?.personas ?? {})) {
        if (!persona || typeof persona !== 'object') continue;
        const kept = Object.hasOwn(live?.personas ?? {}, avatarId) ? live.personas[avatarId] : null;
        persona.avatarWritten = typeof kept?.avatarWritten === 'string' ? kept.avatarWritten : null;
        if (!kept || typeof kept !== 'object') continue;
        if (!persona.avatarBackup && kept.avatarBackup) persona.avatarBackup = structuredClone(kept.avatarBackup);
        if (!persona.assetFolderKey && kept.assetFolderKey) persona.assetFolderKey = kept.assetFolderKey;
    }
}

export function findVersion(persona, versionId) {
    const versions = persona?.versions;
    return Array.isArray(versions) ? versions.find(entry => entry?.id === versionId) ?? null : null;
}

export function findSection(persona, sectionId) {
    return (persona?.sections ?? []).find(entry => entry?.id === sectionId);
}

export function findVariant(persona, sectionId, variantId) {
    return (persona?.variants?.[sectionId] ?? []).find(entry => entry?.id === variantId);
}

// A choice as the change log names it, its item first: the first choice of every item has the same name.
export function choiceDetail(persona, sectionId, label) {
    return `${findSection(persona, sectionId)?.name ?? ''}: ${label ?? ''}`;
}

// The item's live pick, or null.
export function liveVariant(persona, section) {
    const pick = persona?.activePicks?.[section?.id];
    return (persona?.variants?.[section?.id] ?? []).find(entry => entry?.id === pick) ?? null;
}

/* Before text goes into the choice that leaves an item out (미사용, manager-pure.js blankChoice): it becomes a
   choice like any other, under another name, and the versions leaving the item out with it, but for the one it
   is written in, get a blank one again. They printed the text too. */
export function keepLeftOut(persona, sectionId, variant, text, makeIdFn, now) {
    const label = STRINGS.manager.blankChoiceName;
    const written = value => !!String(value ?? '').trim();
    if (variant?.label !== label || written(variant.text) || !written(text)) return;
    variant.label = STRINGS.manager.writtenChoiceLabel;
    const here = persona.activePicks?.[sectionId] === variant.id ? persona.activeVersionId : null;
    const others = (persona.versions ?? []).filter(version => version?.picks?.[sectionId] === variant.id && (here === null || version.id !== here));
    if (!others.length) return;
    const blank = { id: makeId(makeIdFn), label, text: '', updatedAt: now };
    persona.variants[sectionId].push(blank);
    for (const version of others) version.picks = { ...version.picks, [sectionId]: blank.id };
}

export function ensurePersona(root, avatarId, makeIdFn) {
    if (!root.personas[avatarId]) {
        root.personas[avatarId] = makeDefaultPersona(makeIdFn, root?.settings?.defaultHeadingFormat);
    }
    return root.personas[avatarId];
}

export function isEmptyPersona(p) {
    if (!p) return true;
    if ((p.versions ?? []).length) return false;
    if ((p.log ?? []).length) return false;
    // Tags, names and pictures are user work that lives nowhere else.
    if ((p.tags ?? []).length) return false;
    if (Object.values(p.names ?? {}).some(name => String(name ?? '').trim())) return false;
    if (p.assetFolderKey || p.avatarBackup) return false;
    if (cycleIsSet(p.avatarCycle)) return false;
    for (const list of Object.values(p.history ?? {})) {
        if (Array.isArray(list) && list.length) return false;
    }
    for (const list of Object.values(p.variants ?? {})) {
        // A shape this function cannot read is not proof of emptiness.
        if (!Array.isArray(list)) return false;
        for (const v of list) if (typeof v?.text === 'string' && v.text.trim()) return false;
    }
    /* Structure is content even with every body blank: only the exact makeDefaultPersona shell
       counts as empty. A record with no sections stays prunable. */
    const sections = p.sections ?? [];
    if (sections.length) {
        if (sections.length !== DEFAULT_SECTION_NAMES.length) return false;
        if (sections.some((sec, i) => sec?.name !== DEFAULT_SECTION_NAMES[i])) return false;
        for (const list of Object.values(p.variants ?? {})) {
            if ((list ?? []).length !== 1) return false;
            if (list[0]?.label !== STRINGS.manager.defaultChoiceLabel) return false;
        }
    }
    return true;
}

// A record's picture folder keeps its pictures on the server when the record goes, so a later persona of
// the same file name is given another (assets.js resolveFolderKey).
export function retireFolderKey(root, record) {
    const key = record?.assetFolderKey;
    if (typeof key !== 'string' || !key) return;
    const retired = Array.isArray(root.retiredFolderKeys) ? root.retiredFolderKeys : [];
    if (!retired.includes(key)) root.retiredFolderKeys = [...retired, key];
}

export function pruneEmpty(root) {
    const removed = [];
    for (const [avatarId, p] of Object.entries(root.personas ?? {})) {
        if (isEmptyPersona(p)) { delete root.personas[avatarId]; removed.push(avatarId); }
    }
    return removed;
}

/* Our records of personas SillyTavern no longer lists (deleted in its own persona panel), with what
   points at them: their place in the recent list and in groups. Never with an empty or unread list,
   which would read as every persona deleted. Answers the avatars removed. */
export function pruneUnlisted(root, listed) {
    const names = listed && typeof listed === 'object' ? Object.keys(listed) : [];
    if (!names.length) return [];
    const known = new Set(names);
    const removed = Object.keys(root.personas ?? {}).filter(avatarId => !known.has(avatarId));
    for (const avatarId of removed) {
        retireFolderKey(root, root.personas[avatarId]);
        delete root.personas[avatarId];
        if (root.lastUsed) delete root.lastUsed[avatarId];
    }
    if (removed.length) {
        const gone = new Set(removed);
        for (const label of Array.isArray(root.labels) ? root.labels : []) {
            if (Array.isArray(label.members)) label.members = label.members.filter(member => !gone.has(member));
        }
    }
    return removed;
}

export function unlistedCount(root, listed) {
    const names = listed && typeof listed === 'object' ? Object.keys(listed) : [];
    if (!names.length) return 0;
    const known = new Set(names);
    return Object.keys(root?.personas ?? {}).filter(avatarId => !known.has(avatarId)).length;
}

export function usageBytes(root) {
    return new TextEncoder().encode(JSON.stringify(root ?? {})).length;
}
