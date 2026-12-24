/* SillyTavern's own persona locks: to the open chat, to its character or group, and as the default.
   They decide which persona a chat opens with, so a switch made without one lasts until the chat is
   opened again. Read here from the context; quickbar.js sets them with SillyTavern's /persona-lock,
   and nothing about them is stored in this extension's data. Pure. */
import { characterKey, isSet } from './version-link.js';

// In the order SillyTavern looks when a chat opens (personas.js loadPersonaForCurrentChat).
export const LOCK_TYPES = Object.freeze(['chat', 'character', 'default']);

// The locks a build's /persona-lock can set. One without the type argument (from before a persona could be
// locked to a character) locks to the chat, whichever is asked for.
export function lockTypesOf(command) {
    const named = Array.isArray(command?.namedArgumentList) ? command.namedArgumentList : [];
    return named.some(argument => argument?.name === 'type') ? LOCK_TYPES : LOCK_TYPES.slice(0, 1);
}

// Whether the open chat is a group's, whose lock the panel names differently.
export const inGroupChat = ctx => isSet(ctx?.groupId);

// What a character lock is stored against: the open group, or the open character's file.
function openConnection(ctx) {
    if (inGroupChat(ctx)) return { type: 'group', id: ctx.groupId };
    const avatar = characterKey(ctx);
    return avatar ? { type: 'character', id: avatar } : null;
}

const isConnected = (descriptor, here) => Array.isArray(descriptor?.connections)
    && descriptor.connections.some(entry => entry?.type === here.type && entry?.id === here.id);

/* { chat, character, default } for one persona: true, false, or null with no chat open to lock to.
   Null altogether with no persona to ask about. */
export function lockStates(ctx, avatar) {
    const power = ctx?.powerUserSettings;
    if (!power || !avatar) return null;
    const here = openConnection(ctx);
    return {
        chat: here ? ctx.chatMetadata?.persona === avatar : null,
        character: here ? isConnected(power.persona_descriptions?.[avatar], here) : null,
        default: power.default_persona === avatar,
    };
}

// The locks holding a persona now.
export function locksOf(ctx, avatar) {
    const states = lockStates(ctx, avatar);
    return states ? LOCK_TYPES.filter(type => states[type] === true) : [];
}

const isListed = (power, avatar) => !!avatar && Object.hasOwn(power.personas ?? {}, avatar);

/* The persona SillyTavern puts on when the open chat is opened again, with the lock that decides it,
   or null when none does and the one in use stays. */
export function reopenPersona(ctx) {
    const power = ctx?.powerUserSettings;
    if (!openConnection(ctx) || !power) return null;
    if (isListed(power, ctx.chatMetadata?.persona)) return { avatar: ctx.chatMetadata.persona, type: 'chat' };
    return usualPersona(ctx);
}

/* The same for any chat of the open character or group that has no lock of its own. Null too where
   SillyTavern asks: several personas on the character with its several-personas setting on. */
export function usualPersona(ctx) {
    const here = openConnection(ctx);
    const power = ctx?.powerUserSettings;
    if (!here || !power) return null;
    const listed = avatar => isListed(power, avatar);
    const connected = Object.keys(power.persona_descriptions ?? {})
        .filter(avatar => listed(avatar) && isConnected(power.persona_descriptions[avatar], here));
    if (connected.length > 1 && power.persona_allow_multi_connections) return null;
    if (connected.length) return { avatar: connected[0], type: 'character' };
    return listed(power.default_persona) ? { avatar: power.default_persona, type: 'default' } : null;
}

// Everything the screens show about locks, as one comparable value (index.js viewChanged): the persona in
// use, what the chat opens with, and the marks of the lists.
export function lockSignature(ctx, avatar) {
    const marks = Object.keys(ctx?.powerUserSettings?.personas ?? {}).map(key => [key, ...locksOf(ctx, key)]).filter(entry => entry.length > 1);
    return JSON.stringify([lockStates(ctx, avatar), reopenPersona(ctx), marks]);
}
