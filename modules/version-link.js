/* Versions put on from outside the two screens: one linked to a character goes on when that character's
   chat opens, and /pm-version puts one on by name. SillyTavern locks a persona to a chat or a
   character, not what the persona says there. The stored shape is version.characters: the characters'
   avatar files, a group as group:<id>. Pure but for the commands' registration. */
import { isPlainObject, findVersion } from './store.js';
import { CHAT_METADATA_KEY } from './avatar-cycle.js';

const GROUP = 'group:';
export const isSet = id => id !== undefined && id !== null && id !== '';

// The open chat's character or group, or null on the home screen.
export function characterKey(ctx) {
    if (isSet(ctx?.groupId)) return GROUP + ctx.groupId;
    if (!isSet(ctx?.characterId)) return null;
    const avatar = ctx.characters?.[Number(ctx.characterId)]?.avatar;
    return typeof avatar === 'string' && avatar ? avatar : null;
}

// The name SillyTavern has for a key now, or null for one deleted since.
export function characterName(ctx, key) {
    const found = key.startsWith(GROUP)
        ? (ctx?.groups ?? []).find(group => GROUP + group?.id === key)
        : (ctx?.characters ?? []).find(character => character?.avatar === key);
    return found ? String(found.name ?? '') : null;
}

export function linkedCharacters(version) {
    return Array.isArray(version?.characters) ? version.characters.filter(key => typeof key === 'string' && key) : [];
}

export function linkedVersion(persona, key) {
    return (persona?.versions ?? []).find(version => linkedCharacters(version).includes(key)) ?? null;
}

function setLinks(version, keys) {
    if (keys.length) version.characters = keys;
    else delete version.characters;
}

// Takes the character off whatever version holds it. Answers that version, or null.
export function unlinkCharacter(persona, key) {
    const from = linkedVersion(persona, key);
    if (from) setLinks(from, linkedCharacters(from).filter(entry => entry !== key));
    return from;
}

// A character has one version per persona, so a link moves. Answers the version it moved from, or null.
export function linkCharacter(persona, version, key) {
    const from = unlinkCharacter(persona, key);
    setLinks(version, [...linkedCharacters(version), key]);
    return from;
}

// Links these characters to the version and no others; one held by another version moves. Answers whether
// anything changed.
export function linkOnly(persona, version, keys) {
    const links = () => JSON.stringify(persona.versions.map(entry => linkedCharacters(entry).sort()));
    const before = links();
    for (const key of keys) unlinkCharacter(persona, key);
    setLinks(version, [...new Set(keys)]);
    return links() !== before;
}

/* Everyone a version can be linked to: { key, name, image, group }, the open chat's first, then the rest by
   name. image is the character's thumbnail, null for a group. */
export function linkTargets(ctx) {
    const here = characterKey(ctx);
    const picture = file => { try { return ctx.getThumbnailUrl?.('avatar', file) ?? null; } catch { return null; } };
    const targets = [
        ...(ctx?.characters ?? []).filter(character => character?.avatar)
            .map(character => ({ key: character.avatar, name: String(character.name ?? ''), image: picture(character.avatar), group: false })),
        ...(ctx?.groups ?? []).filter(group => isSet(group?.id))
            .map(group => ({ key: GROUP + group.id, name: String(group.name ?? ''), image: null, group: true })),
    ];
    return targets.sort((a, b) => (b.key === here) - (a.key === here) || a.name.localeCompare(b.name));
}

// SillyTavern renames a character's file with the character. Answers how many links followed.
export function renameCharacterLinks(root, before, after) {
    let moved = 0;
    for (const persona of Object.values(root?.personas ?? {})) {
        for (const version of isPlainObject(persona) ? persona.versions : []) {
            const keys = linkedCharacters(version);
            if (!keys.includes(before)) continue;
            setLinks(version, [...new Set(keys.map(key => (key === before ? after : key)))]);
            moved += 1;
        }
    }
    return moved;
}

// A deleted character's file name is free for the next character of that name. Answers how many links went.
export function forgetCharacterLinks(root, key) {
    let dropped = 0;
    if (typeof key !== 'string' || !key) return dropped;
    for (const persona of Object.values(root?.personas ?? {})) {
        for (const version of isPlainObject(persona) && Array.isArray(persona.versions) ? persona.versions : []) {
            const keys = linkedCharacters(version);
            if (!keys.includes(key)) continue;
            setLinks(version, keys.filter(entry => entry !== key));
            dropped += 1;
        }
    }
    return dropped;
}

/* The combination last made in a chat, per persona, in the chat's own metadata (as avatar-cycle.js
   keeps the chat's picture): { picks, versionId, saved }. saved: the version as it stood, no choice
   changed, so the chat follows what is saved into that version later (quickbar-pure.js completeCombo).
   null when none is kept or it is unreadable. */
export function keptChatCombo(chatMetadata, avatar) {
    const kept = chatMetadata?.[CHAT_METADATA_KEY]?.combo?.[avatar];
    if (!isPlainObject(kept) || !isPlainObject(kept.picks)) return null;
    const picks = Object.fromEntries(Object.entries(kept.picks).filter(([, id]) => typeof id === 'string' && id));
    const versionId = typeof kept.versionId === 'string' && kept.versionId ? kept.versionId : null;
    return versionId && kept.saved === true ? { picks, versionId, saved: true } : { picks, versionId };
}

const samePicks = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => a[key] === b[key]);

// Keeps it, creating the nested objects. Answers whether anything changed, so an unchanged
// combination never rewrites the chat file.
export function keepChatCombo(chatMetadata, avatar, combo) {
    if (!isPlainObject(chatMetadata) || typeof avatar !== 'string' || !avatar) return false;
    const next = {
        picks: Object.fromEntries(Object.entries(combo?.picks ?? {}).filter(([, id]) => typeof id === 'string' && id)),
        versionId: typeof combo?.versionId === 'string' && combo.versionId ? combo.versionId : null,
    };
    if (next.versionId && combo.saved) next.saved = true;
    const before = keptChatCombo(chatMetadata, avatar);
    if (before && before.versionId === next.versionId && !!before.saved === !!next.saved && samePicks(before.picks, next.picks)) return false;
    const own = isPlainObject(chatMetadata[CHAT_METADATA_KEY]) ? chatMetadata[CHAT_METADATA_KEY] : (chatMetadata[CHAT_METADATA_KEY] = {});
    const map = isPlainObject(own.combo) ? own.combo : (own.combo = {});
    map[avatar] = next;
    return true;
}

// The persona's default version: put on when a chat opens whose character has no version linked.
export function defaultVersion(persona) {
    const id = persona?.defaultVersionId;
    return typeof id === 'string' && id ? findVersion(persona, id) : null;
}

const COMMAND = 'pm-version';

/* run(name) puts the version on and answers the active version's name. names() lists what the command's
   completion offers. A build without the command classes (before 1.12.0) goes without. */
export function registerVersionCommand(ctx, { run, names, help, argument }) {
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, SlashCommandEnumValue } = ctx;
    if (typeof SlashCommandParser?.addCommandObject !== 'function' || !SlashCommand?.fromProps || !SlashCommandArgument?.fromProps) return false;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: COMMAND,
        callback: (_, value) => run(String(value ?? '')),
        returns: argument,
        unnamedArgumentList: [SlashCommandArgument.fromProps({
            description: argument,
            enumProvider: () => (typeof SlashCommandEnumValue === 'function' ? names().map(name => new SlashCommandEnumValue(name)) : []),
        })],
        helpString: help,
    }));
    return true;
}

export function unregisterVersionCommand(ctx) {
    delete ctx.SlashCommandParser?.commands?.[COMMAND];
    delete ctx.SlashCommandParser?.commands?.[CHOICE_COMMAND];
}

// What a typed name means among named things: as written first, then whatever its case when only one fits.
export function namedAmong(list, name, nameOf) {
    const wanted = String(name ?? '').trim();
    if (!wanted) return null;
    const exact = list.find(entry => String(nameOf(entry) ?? '').trim() === wanted);
    if (exact) return exact;
    const loose = list.filter(entry => String(nameOf(entry) ?? '').trim().toLowerCase() === wanted.toLowerCase());
    return loose.length === 1 ? loose[0] : null;
}

const CHOICE_COMMAND = 'pm-choice';

/* /pm-choice item=<item> <choice>: run(item, choice) sets one item's choice and answers the choice in
   use; with no choice it only answers. items() and choices(item) list what completion offers. */
export function registerChoiceCommand(ctx, { run, items, choices, help, itemArgument, choiceArgument }) {
    const { SlashCommandParser, SlashCommand, SlashCommandArgument, SlashCommandNamedArgument, SlashCommandEnumValue } = ctx;
    if (typeof SlashCommandParser?.addCommandObject !== 'function' || !SlashCommand?.fromProps
        || !SlashCommandArgument?.fromProps || !SlashCommandNamedArgument?.fromProps) return false;
    const values = list => (typeof SlashCommandEnumValue === 'function' ? list.map(name => new SlashCommandEnumValue(name)) : []);
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: CHOICE_COMMAND,
        callback: (named, value) => run(String(named?.item ?? ''), String(value ?? '')),
        returns: choiceArgument,
        namedArgumentList: [SlashCommandNamedArgument.fromProps({
            name: 'item',
            description: itemArgument,
            isRequired: true,
            enumProvider: () => values(items()),
        })],
        unnamedArgumentList: [SlashCommandArgument.fromProps({
            description: choiceArgument,
            // The item typed before it, where the parser has read it already.
            enumProvider: executor => values(choices(String(executor?.namedArgumentList?.find(arg => arg?.name === 'item')?.value ?? ''))),
        })],
        helpString: help,
    }));
    return true;
}
