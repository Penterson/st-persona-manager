/* Versions put on from outside the two screens: one linked to a character goes on when that character's
   chat opens, and /pm-version puts one on by name. SillyTavern locks a persona to a chat or a
   character, not what the persona says there. The stored shape is version.characters: the characters'
   avatar files, a group as group:<id>. Pure but for registerVersionCommand. */
import { isPlainObject } from './store.js';

const GROUP = 'group:';
const isSet = id => id !== undefined && id !== null && id !== '';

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

// The version a typed name means: as written first, then whatever its case when only one fits.
export function versionNamed(persona, name) {
    const wanted = String(name ?? '').trim();
    const versions = persona?.versions ?? [];
    const exact = versions.find(version => String(version.name ?? '').trim() === wanted);
    if (exact) return exact;
    const loose = versions.filter(version => String(version.name ?? '').trim().toLowerCase() === wanted.toLowerCase());
    return loose.length === 1 ? loose[0] : null;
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
}
