// Pure logic behind the quick panel; the DOM half is quickbar.js.
import { findVersion, liveVariant } from './store.js';
import { applyVersionPicks, blankChoice } from './manager-pure.js';
import { livingLabels, filterByLabel, sortEntries } from './roster.js';
import { STRINGS } from './strings.js';
import { chatSources, contextLanguage } from './search-pure.js';
import { isSet } from './version-link.js';

// Persona-switch slash commands in preference order, all taking (unnamed: persona name, named: mode).
const PERSONA_COMMAND_NAMES = Object.freeze(['persona-set', 'persona', 'name']);

// The languages a persona can carry a name for, keyed by detectLanguage's codes.
export const NAME_LANGUAGES = Object.freeze(['ko', 'ja', 'zh', 'en']);

// Scheduler turns a persona switch gets before it counts as failed. The slash command
// resolves before SillyTavern has swapped name1, so checking at once reports false failures.
const SWITCH_WAIT_TURNS = 10;

// Creating a persona writes a file on the server first, so it gets about two seconds
// where a switch (in memory only) gets a third of one.
export const CREATE_WAIT_TURNS = 60;

// One scheduler turn: calls resolve on the next animation frame or after TURN_MS, whichever
// comes first, since requestAnimationFrame never fires in a hidden tab.
const TURN_MS = 32;

export function schedulerTurn(resolve) {
    let done = false;
    const once = () => { if (!done) { done = true; resolve(); } };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(once);
    setTimeout(once, TURN_MS);
}

// Polls predicate once per scheduler turn and returns whether it held in the end.
// schedule(resolve) must call resolve; tests inject their own to drive the turns.
export async function waitFor(predicate, schedule = schedulerTurn, turns = SWITCH_WAIT_TURNS) {
    for (let i = 0; i < turns; i++) {
        if (predicate()) return true;
        await new Promise(resolve => schedule(resolve));
    }
    return !!predicate();
}

// The SillyTavern popup probe's decisions; runPopup in quickbar.js does the measuring.

// A popup unanswered this long may be unreachable: our screens are modal dialogs, so a
// build that draws its popup as a plain div puts it under our host, in the inert page.
export const POPUP_STUCK_MS = 4000;

// Stuck windows a popup is re-checked over. shouldSelfCorrect defers while a foreign
// dialog is open, so this covers one that closes soon after; a longer one is accepted.
export const POPUP_STUCK_CHECKS = 3;

function asSet(value) {
    if (value instanceof Set) return value;
    return new Set(value ?? []);
}

// True when this build draws its popup as a dialog, in the same top layer as our host.
// Only a dialog that is new AND still open at the end counts: another extension's dialog
// flashing past must not fake the verdict, which is never revisited.
export function popupVerdict({ before, during, openAtEnd } = {}) {
    const was = asSet(before);
    const still = asSet(openAtEnd);
    for (const dialog of asSet(during)) {
        if (!was.has(dialog) && still.has(dialog)) return true;
    }
    return false;
}

// Whether a long-unanswered popup means the verdict was wrong. Not if our host is already
// dropped (the user is just reading) or a foreign dialog is open (the question is reachable).
export function shouldSelfCorrect({ needsDrop, foreignOpen } = {}) {
    return !needsDrop && !foreignOpen;
}

// The diverged banner's controls. Revert and absorb mutate settings before state.js can
// refuse the save, and ST's next save would persist that, so read-only disables them. absorbable
// is false when the outside text cannot be divided over the items (planAbsorb refused).
export function divergedActions(writable, absorbable = true) {
    return [
        { key: 'revert', label: STRINGS.quick.divergeRevert, enabled: !!writable },
        { key: 'absorb', label: STRINGS.quick.divergeAbsorb, enabled: !!writable && !!absorbable },
        { key: 'later', label: STRINGS.quick.divergeLater, enabled: true },
    ];
}

// The first of names this build registers. Builds differ, so commands are looked up, never assumed.
export function pickPersonaCommand(commands, names = PERSONA_COMMAND_NAMES) {
    if (!commands || typeof commands !== 'object') return null;
    for (const name of names) {
        // Own properties only: `in` would see Object.prototype.
        if (Object.hasOwn(commands, name) && commands[name]) return name;
    }
    return null;
}

/* The parser flags every command here runs with (SillyTavern's PARSER_FLAG ids, unchanged since
   1.12.0 added the option): 1 STRICT_ESCAPING on, 2 REPLACE_GETVAR off. Without them the user's
   own default applies, and the loose parser cannot carry a backslash just before a closing quote. */
export const COMMAND_PARSER_FLAGS = Object.freeze({ 1: true, 2: false });

/* One quoted argument of a command run with COMMAND_PARSER_FLAGS, written so the command gets
   value as typed. Read against SillyTavern 1.19.1 (SlashCommandParser, SlashCommandClosure,
   macros.js and the macro engine):
   - The strict parser ends the value at the first unescaped ". In a run of backslashes before a ",
     each pair stands for one backslash and an odd last one escapes the quote; any other character,
     a newline or a lone backslash included, is kept as typed. So only a run before a " or before
     the closing quote is doubled.
   - Macro substitution follows. Braces are escaped so {{...}} stays text, and every brace unescape
     drops one backslash before a brace: the closure's own and, with the macro engine on
     (SillyTavern's default since 1.17.0), the engine's. braceUnescapes is how many run.
   Not carried: both macro codes replace the markers in MACRO_MARKER whatever the escaping
   (commandSafeText). */
export function quoteArg(value, { braceUnescapes = 1 } = {}) {
    const text = String(value ?? '');
    let out = '';
    let run = 0;
    for (const ch of text) {
        if (ch === '\\') { run++; continue; }
        if (ch === '"') out += '\\'.repeat(run * 2 + 1) + ch;
        else if (ch === '{' || ch === '}') out += '\\'.repeat(run + braceUnescapes) + ch;
        else out += '\\'.repeat(run) + ch;
        run = 0;
    }
    return `"${out}${'\\'.repeat(run * 2)}"`;
}

// The legacy markers both macro codes replace, case ignored (macros.js, and the macro engine's
// pre-processor, in 1.19.x).
const MACRO_MARKER = /<(user|bot|char|group|charifnotgroup)>/i;

// Whether text reaches a command as typed through quoteArg.
export function commandSafeText(text) {
    return !MACRO_MARKER.test(String(text ?? ''));
}

// Whether an avatar key reaches a command as typed, so the command can name the persona by file.
export function commandSafeKey(key) {
    const text = String(key ?? '');
    return !!text && commandSafeText(text);
}

// SillyTavern's equalsIgnoreCaseAndAccents: NFD, the combining marks U+0300 to U+036F dropped,
// lower case. By code point, since tools have turned backslash-u escapes in this repo into raw bytes.
function looseName(text) {
    let out = '';
    for (const ch of String(text).normalize('NFD')) {
        const code = ch.codePointAt(0);
        if (code < 0x300 || code > 0x36f) out += ch;
    }
    return out.toLowerCase();
}

/* Whether a command naming the persona key would reach the persona in use instead. SillyTavern's
   findPersona tries the persona in use first and takes it whenever its name matches what it was
   given, case and accents ignored, before it looks for the key. */
export function keyShadowed(key, personas, activeAvatar) {
    if (!key || !activeAvatar || activeAvatar === key) return false;
    const name = personas?.[activeAvatar];
    if (typeof name !== 'string' || !name) return false;
    return looseName(name) === looseName(key);
}

/* What a persona delete takes from the picked avatars: those SillyTavern still lists, once each,
   with their names for the question; unsafe holds those a command cannot name (commandSafeKey,
   keyShadowed).
   The persona in use goes last: SillyTavern then moves to its first listed persona, which could
   be a later target. leavesNone refuses a delete that would leave SillyTavern with no persona to
   chat as. The flags say what SillyTavern changes besides: activeIncluded (it switches persona),
   defaultIncluded (its default persona is cleared), lockedIncluded (the chat's lock is cleared). */
export function planPersonaDelete(picked, personas, activeAvatar, { defaultAvatar = null, lockedAvatar = null } = {}) {
    const listed = personas && typeof personas === 'object' ? personas : {};
    const unique = [...new Set(Array.isArray(picked) ? picked : [])]
        .filter(avatar => typeof avatar === 'string' && Object.hasOwn(listed, avatar));
    const nameable = avatar => commandSafeKey(avatar) && !keyShadowed(avatar, listed, activeAvatar);
    const safe = unique.filter(nameable);
    const targets = [...safe.filter(avatar => avatar !== activeAvatar), ...safe.filter(avatar => avatar === activeAvatar)];
    return {
        targets,
        unsafe: unique.filter(avatar => !nameable(avatar)),
        names: targets.map(avatar => String(listed[avatar] ?? '') || avatar),
        leavesNone: unique.length > 0 && unique.length >= Object.keys(listed).length,
        activeIncluded: !!activeAvatar && targets.includes(activeAvatar),
        defaultIncluded: !!defaultAvatar && targets.includes(defaultAvatar),
        lockedIncluded: !!lockedAvatar && targets.includes(lockedAvatar),
    };
}

// Names for a question, quoted, the first few in full and the rest counted.
export function namesForQuestion(names, shown, more) {
    const list = (names ?? []).map(name => `"${name}"`);
    if (list.length <= shown) return list.join(', ');
    return `${list.slice(0, shown).join(', ')} ${more(list.length - shown)}`;
}

/* Whether a toast repeats one shown at most TOAST_REPEAT_MS ago, of the same kind and text: repeats
   stacked up and covered the manager's top row. shown (kind and text -> when) is the caller's;
   an entry lasts from the toast that was shown, so a steady repeat shows one per window. */
export const TOAST_REPEAT_MS = 2000;

export function toastRepeated(shown, kind, message, now) {
    for (const [key, at] of shown) if (now - at >= TOAST_REPEAT_MS || now < at) shown.delete(key);
    const key = `${kind}\n${message}`;
    if (shown.has(key)) return true;
    shown.set(key, now);
    return false;
}

// Whether our data may be written at all: not while the active persona is ambiguous or the root is
// a newer build's. Writes not tied to one persona (labels, settings) check only this.
export function rosterWritable(s) {
    return !!s && !s.ambiguous && !s.readOnly;
}

// A node the user may be typing into, where a redraw must wait: replacing it discards a
// hangul composition in progress. Not every <input>: Chromium focuses a tapped checkbox,
// and deferring on that would drop redraws while nobody is typing.
export function isTextEntry(node) {
    const tag = node?.tagName;
    if (tag === 'TEXTAREA') return true;
    if (tag !== 'INPUT') return false;
    // .type is always a lowercase string; search boxes compose hangul too.
    return node.type === 'text' || node.type === 'search';
}

// Whether this persona has the section and variant: a native picker left open across a
// redraw can resolve after the active persona moved, and a foreign pick would never match
// a version, leaving the icon marked modified for good.
export function pickApplicable(persona, sectionId, variantId) {
    if (!persona || !sectionId || !variantId) return false;
    if (!(persona.sections ?? []).some(section => section.id === sectionId)) return false;
    return (persona.variants?.[sectionId] ?? []).some(variant => variant.id === variantId);
}

// Whether the version applies to this persona as it stands; re-run after any await, since
// the active persona can move during a popup. A pick of a deleted variant fails; a pick of a
// deleted section is skipped (removeSection leaves those keys and compose ignores them).
export function versionApplicable(persona, versionId) {
    const version = findVersion(persona, versionId);
    if (!version) return false;
    const living = new Set((persona.sections ?? []).map(section => section?.id));
    for (const [sectionId, variantId] of Object.entries(version.picks ?? {})) {
        if (!living.has(sectionId)) continue;
        if (!pickApplicable(persona, sectionId, variantId)) return false;
    }
    return true;
}

// Active and unchanged: re-applying (say, a double tap) would repeat the write, log line
// and picture upload.
export function versionAlreadyApplied(persona, versionId) {
    if (!persona || persona.activeVersionId !== versionId) return false;
    const version = findVersion(persona, versionId);
    return !!version && picksEqual(persona.activePicks, version.picks, livingSections(persona));
}

function livingSections(persona) {
    return (Array.isArray(persona?.sections) ? persona.sections : []).map(section => section?.id).filter(Boolean);
}

// Compared over living sections only: a deleted section leaves the live picks but stays
// in saved versions, and must not mark the active version modified.
function picksEqual(a, b, living) {
    const left = a ?? {};
    const right = b ?? {};
    for (const id of living) {
        const l = Object.hasOwn(left, id) ? left[id] : undefined;
        const r = Object.hasOwn(right, id) ? right[id] : undefined;
        if (l !== r) return false;
    }
    return true;
}

// The icon label: no version, the active version's name, or that name marked modified,
// so a changed combination never passes for the saved one.
export function describeSelection(persona) {
    const version = findVersion(persona, persona?.activeVersionId);
    if (!version) return STRINGS.quick.iconNoVersion;
    const name = version.name ?? '';
    // A pick of a since-deleted variant needs no special case here; compose().missing
    // reports the section it drops.
    return selectionSaved(persona) ? name : name + STRINGS.quick.iconModifiedSuffix;
}

// Whether the live picks are a saved version's as they stand: the active version, unmodified.
export function selectionSaved(persona) {
    if (!persona) return false;
    const version = findVersion(persona, persona.activeVersionId);
    return !!version && picksEqual(version.picks, persona.activePicks, livingSections(persona));
}

// The active version while the live picks have moved off it (describeSelection's "수정 있음"), else null.
export function modifiedVersion(persona) {
    const version = findVersion(persona, persona?.activeVersionId);
    return version && !selectionSaved(persona) ? version : null;
}

/* The combination a version apply replaced, kept so one tap brings it back. Memory only, one
   entry, shared by both screens; only an unsaved combination is worth keeping, since a saved one
   has its own version row. The version's picture is not part of it. */
let lastCombo = null;

// persona: the record, or a copy of it, as it stood before the apply.
export function rememberCombo(avatar, persona) {
    if (!avatar || !persona) return null;
    lastCombo = {
        avatar,
        versionId: persona.activeVersionId ?? null,
        picks: comboToKeep(persona).picks,
        label: describeSelection(persona),
    };
    return lastCombo;
}

export function peekCombo(avatar) {
    return lastCombo && lastCombo.avatar === avatar ? lastCombo : null;
}

// No argument empties the slot whoever it belongs to.
export function clearCombo(avatar) {
    if (avatar === undefined || lastCombo?.avatar === avatar) lastCombo = null;
}

// A version put on (applyVersionPicks), the combination it replaces kept when no version holds it:
// a saved one has its own version row to tap, an unsaved one would be gone. held: nobody asked for
// this apply (a linked version), so a combination already kept stays.
export function applyVersionKeepingCombo(avatar, persona, version, write, held = false) {
    const before = selectionSaved(persona) ? null : { ...persona };
    if (!applyVersionPicks(persona, version, write)) return false;
    if (before) rememberCombo(avatar, before);
    else if (!held) clearCombo(avatar);
    return true;
}

// Whether a kept combination ({ picks, versionId }) is the one on: same version, same picks over living items.
export function comboIsOn(persona, combo) {
    if (!persona || !combo) return false;
    return (persona.activeVersionId ?? null) === (combo.versionId ?? null)
        && picksEqual(persona.activePicks, combo.picks, livingSections(persona));
}

// Whether a kept combination's version still holds exactly its picks, so putting the version on
// (with its picture) is putting the combination back.
export function comboIsVersion(persona, combo) {
    const version = findVersion(persona, combo?.versionId);
    return !!version && picksEqual(version.picks, combo.picks, livingSections(persona));
}

/* In a kept combination, the pick of an item left out of the prompt then. By its id, the 미사용 choice brought back
   whatever was written into it since. */
export const LEFT_OUT = '-';

// The same marks as choices to put on: the item's 미사용, made where it has none now.
export function withLeftOut(persona, combo, makeIdFn, now) {
    const picks = { ...combo?.picks };
    for (const id of livingSections(persona)) {
        if (picks[id] === LEFT_OUT) picks[id] = blankChoice(persona, id, STRINGS.manager.blankChoiceName, makeIdFn, now)?.id;
    }
    return { ...combo, picks };
}

// The combination on, as it is kept.
export function comboToKeep(persona) {
    const picks = { ...persona?.activePicks };
    for (const id of livingSections(persona)) if (isUnused(liveVariant(persona, { id }))) picks[id] = LEFT_OUT;
    return { picks, versionId: persona?.activeVersionId ?? null, saved: selectionSaved(persona) };
}

// An item's 미사용 choice. Any other without a text (기본) is only yet to be written, and keeps its id.
const isUnused = variant => variant?.label === STRINGS.manager.blankChoiceName && !String(variant.text ?? '').trim();
const leftOutChoice = (persona, sectionId) => (persona?.variants?.[sectionId] ?? []).find(isUnused)?.id ?? null;

/* A kept combination as it stands for the persona now. A version kept as it stood (saved) is what the
   version holds now: put back by its old choices, a version changed since came back marked modified, and
   after a split by title with another version's text in it. An item added since takes the choice its
   version has for it (store.js pickInEveryVersion), else the one on, or putting the combination back
   would drop the item's text; a version deleted since is none. null with nothing of it left. */
export function completeCombo(persona, combo) {
    const version = findVersion(persona, combo?.versionId);
    if (version && combo.saved) return { picks: { ...version.picks }, versionId: version.id, saved: true };
    const living = livingSections(persona);
    if (!version && !living.some(id => combo?.picks?.[id])) return null;
    const picks = { ...combo.picks };
    for (const id of living) {
        // Without a 미사용 choice to name, the mark stays (withLeftOut makes one).
        if (picks[id] === LEFT_OUT) picks[id] = leftOutChoice(persona, id) ?? LEFT_OUT;
        if (picks[id]) continue;
        const pick = [version?.picks?.[id], persona.activePicks?.[id]].find(choice => pickApplicable(persona, id, choice));
        if (pick) picks[id] = pick;
    }
    return { picks, versionId: version?.id ?? null };
}

// Whether a kept combination can go back: it names a living item, and no choice deleted since.
export function comboApplicable(persona, combo) {
    const living = new Set(livingSections(persona));
    const picks = Object.entries(combo?.picks ?? {}).filter(([sectionId]) => living.has(sectionId));
    return picks.length > 0 && picks.every(([sectionId, variantId]) => pickApplicable(persona, sectionId, variantId));
}

/* Puts a remembered combination back, as applyVersionPicks puts a version on: true once write()
   accepts it, false (and the picks as they were) when it does not, 'gone' with nothing touched
   when a pick names a choice deleted since, or every item it names is gone. Picks of deleted
   items are carried as they are, as in versionApplicable. Used up either way, unless refused. */
export function restoreCombo(persona, combo, write, makeIdFn) {
    const kept = withLeftOut(persona, combo, makeIdFn, Date.now());
    const whole = comboApplicable(persona, kept) ? completeCombo(persona, kept) : null;
    const result = whole ? applyVersionPicks(persona, { id: whole.versionId, picks: whole.picks }, write) : 'gone';
    if (result && combo === lastCombo) lastCombo = null;
    return result;
}

// The choices changed off the version on, by name: what a new version is mostly saved for. '' for more than three, or
// where a name says nothing (기본, 미사용).
function changedChoices(persona) {
    const version = modifiedVersion(persona);
    const changed = version ? livingSections(persona).filter(id => persona.activePicks?.[id] !== version.picks?.[id]) : [];
    const names = changed.map(id => (persona.variants?.[id] ?? []).find(variant => variant?.id === persona.activePicks?.[id])?.label?.trim())
        .filter(name => name && name !== STRINGS.manager.defaultChoiceLabel && name !== STRINGS.manager.blankChoiceName);
    const name = names.join(STRINGS.common.dotSeparator);
    return names.length === changed.length && names.length <= 3 && name.length <= 30 ? name : '';
}

// The name offered for a new version: what was changed, else the lowest '버전 N' no version of the persona carries.
export function nextVersionName(persona) {
    const taken = new Set();
    for (const version of Array.isArray(persona?.versions) ? persona.versions : []) {
        if (typeof version?.name === 'string') taken.add(version.name.trim());
    }
    const changed = changedChoices(persona);
    if (changed && !taken.has(changed)) return changed;
    let n = 1;
    while (taken.has(STRINGS.quick.versionBadge(n))) n += 1;
    return STRINGS.quick.versionBadge(n);
}

/* The quick panel's parts a user can hide, by the setting that shows each, in drawing order:
   the groups, then the buttons of the bottom row. 관리 시작 (an unmanaged persona's one step) and
   [관리자] have no switch, so the panel always keeps a way on. */
export const QUICK_GROUP_KEYS = Object.freeze({
    current: 'quickShowCurrent',
    locks: 'quickShowLocks',
    version: 'quickShowVersion',
    picks: 'quickShowPicks',
    names: 'quickShowNames',
    roster: 'quickShowRoster',
    chips: 'quickShowGroupChips',
});
export const QUICK_FOOT_KEYS = Object.freeze({
    edit: 'quickFootEdit',
    versions: 'quickFootVersions',
    history: 'quickFootHistory',
    assets: 'quickFootAssets',
    labels: 'quickFootLabels',
});

// Shown unless switched off: a setting missing from older data keeps its part.
export const quickShown = (settings, key) => settings?.[key] !== false;

// The chip row and persona list. personas is ST's avatar -> name map; root is only read, so
// this never creates an entry. A missing or memberless active label falls back to showing
// all; the caller persists that, since only it knows whether writing is allowed. With the chip
// row hidden (QUICK_GROUP_KEYS.chips), nothing could show or clear the filter, so the list
// shows everyone; the stored filter is kept for when the row comes back.
export function buildRosterView({ personas, descriptions } = {}, root, collator) {
    const stPersonas = personas ?? {};
    const settings = root?.settings ?? {};
    const chips = livingLabels(root?.labels, stPersonas);
    const allEntries = Object.entries(stPersonas).map(([avatar, name]) => ({ avatar, name: name ?? '' }));

    let activeLabelId = settings.activeLabelId ?? null;
    if (activeLabelId != null) {
        const active = chips.find(label => label.id === activeLabelId);
        if (!active || !active.members.length) activeLabelId = null;
    }

    const filtering = quickShown(settings, QUICK_GROUP_KEYS.chips) ? activeLabelId : null;
    const filtered = filterByLabel(allEntries, chips, filtering);
    const entries = sortEntries(filtered, settings.sortBy, {
        personas: root?.personas,
        lastUsed: root?.lastUsed,
        descriptions,
        collator,
    });

    return { chips, entries, activeLabelId, total: allEntries.length };
}

// A roster row's version info: badge (count beside the name) and line (names below), each
// null when off. Personas without versions get neither, so ST's other personas stay clean.
export function rosterVersionLine(persona, { count, names } = {}) {
    const versions = persona?.versions;
    if (!Array.isArray(versions) || versions.length === 0) return { badge: null, line: null };
    const badge = count ? STRINGS.quick.versionBadge(versions.length) : null;
    const printable = names
        ? versions.map(version => String(version?.name ?? '').trim()).filter(name => name !== '')
        : [];
    const line = printable.length ? printable.join(STRINGS.common.dotSeparator) : null;
    return { badge, line };
}

/* Whether auto-naming could change anything: some per-language name is registered and differs
   from the name in use. Asked first, so a persona without such a name never has its chat read. */
export function autoNameMayApply(persona, currentName) {
    const names = persona?.names;
    if (!names || typeof names !== 'object') return false;
    return Object.values(names).some(name => typeof name === 'string' && name.trim() !== '' && name.trim() !== currentName);
}

// The name this persona should carry in the chat's language, or null to leave it. Never one
// another persona has: duplicate names make the active persona unknowable and block every
// write. The current name is read from personas by avatar, never from a possibly stale caller.
export function pickAutoName({ persona, lang, avatar, personas } = {}) {
    if (!lang || !avatar) return null;
    const wanted = persona?.names?.[lang];
    if (typeof wanted !== 'string') return null;
    const name = wanted.trim();
    if (!name) return null;
    const map = personas ?? {};
    if (!Object.hasOwn(map, avatar)) return null;
    if (map[avatar] === name) return null;
    for (const [key, other] of Object.entries(map)) {
        if (key !== avatar && other === name) return null;
    }
    return name;
}

/* How switchPersona should bring the chat onto a persona.
     'done'    the persona is in use under the wanted name
     'rename'  the persona is in use (known by file: apiAvatar, or a state read from a direct
               source) but name1 is out of step; SillyTavern 1.19.1 ignores a re-select of the
               avatar in use, so only the name is set
     'switch'  select the persona */
export function switchPlan({ avatar, wanted, name1, apiAvatar, stateAvatar, stateSource } = {}) {
    if (name1 === wanted && (stateAvatar ?? null) === avatar) return 'done';
    const direct = stateSource === 'precise' || stateSource === 'dom';
    const active = typeof apiAvatar === 'string' ? apiAvatar : (direct ? stateAvatar : null);
    return active === avatar ? 'rename' : 'switch';
}

// Whether a switch landed: the name, and the file too when SillyTavern's own value can be read
// (two personas may share the name).
export function switchLanded({ avatar, wanted, name1, apiAvatar } = {}) {
    return name1 === wanted && (typeof apiAvatar !== 'string' || apiAvatar === avatar);
}

/* Whether a character or group chat is open. On the home screen SillyTavern still fills name2
   ("Assistant", "SillyTavern System") and the chat (its English welcome message), which are no
   conversation to follow. */
export function chatIsOpen(ctx) {
    return isSet(ctx?.groupId) || isSet(ctx?.characterId);
}

// The open character's card, or every member's of the open group.
function openCards(ctx) {
    const characters = Array.isArray(ctx?.characters) ? ctx.characters : [];
    if (!isSet(ctx?.groupId)) return [characters[Number(ctx?.characterId)]].filter(Boolean);
    const group = (Array.isArray(ctx?.groups) ? ctx.groups : []).find(g => g?.id == ctx.groupId);
    const members = Array.isArray(group?.members) ? group.members : [];
    return characters.filter(card => card && members.includes(card.avatar));
}

function cardField(card, key) {
    const value = card?.data?.[key] ?? card?.[key];
    return typeof value === 'string' ? value : '';
}

// What search-pure.js contextLanguage votes on, read from a SillyTavern context. In a group
// chat every member's card counts; a shallow-loaded card (no description yet) votes by name.
// With no chat open nothing votes.
export function languageContextOf(ctx) {
    if (!chatIsOpen(ctx)) return { user: '', reply: '', greeting: '', card: '', name: '', persona: '' };
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const { user, reply, greeting } = chatSources(chat);
    const cards = openCards(ctx);
    const names = cards.map(card => cardField(card, 'name')).filter(Boolean);
    if (!names.length && typeof ctx?.name2 === 'string') names.push(ctx.name2);
    return {
        user,
        reply,
        greeting,
        card: cards.map(card => ['description', 'personality', 'scenario'].map(key => cardField(card, key)).join(' ')).join(' '),
        name: names.join(' '),
        persona: typeof ctx?.powerUserSettings?.persona_description === 'string'
            ? ctx.powerUserSettings.persona_description : '',
    };
}

// The language the persona's name should follow right now, or null.
export function conversationLanguage(ctx) {
    return contextLanguage(languageContextOf(ctx));
}

// How many of the latest messages nameCollides reads.
const COLLISION_SCAN = 40;

// The chat name a rename of the active persona would collide with, or null: {{user}} would match one of
// others or a recent speaker. Reports only; chat text is never rewritten.
export function nameCollides({ name, others = [], chat } = {}) {
    const wanted = String(name ?? '').trim();
    if (!wanted) return null;
    if (others.some(other => String(other ?? '').trim() === wanted)) return wanted;
    if (!Array.isArray(chat)) return null;
    for (let i = chat.length - 1, seen = 0; i >= 0 && seen < COLLISION_SCAN; i--, seen++) {
        const message = chat[i];
        if (!message || message.is_system) continue;
        // The user's own past messages carry the persona's older names; not a collision.
        if (message.is_user) continue;
        const sender = String(message.name ?? '').trim();
        if (sender && sender === wanted) return sender;
    }
    return null;
}

// The same asked of the open chat: a group's members count before they have spoken.
export const nameClash = (ctx, name) => nameCollides({ name, others: [ctx?.name2, ...openCards(ctx).map(card => cardField(card, 'name'))], chat: ctx?.chat });
