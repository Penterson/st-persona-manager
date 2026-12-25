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

// The personas locked to the open character or group.
function connectedHere(ctx) {
    const here = openConnection(ctx);
    const power = ctx?.powerUserSettings;
    if (!here || !power) return [];
    return Object.keys(power.persona_descriptions ?? {})
        .filter(avatar => isListed(power, avatar) && isConnected(power.persona_descriptions[avatar], here));
}

// Whether SillyTavern asks which of them to play a chat with: several, and its several-personas setting on.
export const asksWhich = ctx => !!ctx?.powerUserSettings?.persona_allow_multi_connections && connectedHere(ctx).length > 1;

/* The same for any chat of the open character or group that has no lock of its own. Null too where
   SillyTavern asks (asksWhich). */
export function usualPersona(ctx) {
    const power = ctx?.powerUserSettings;
    if (!openConnection(ctx) || !power || asksWhich(ctx)) return null;
    const [connected] = connectedHere(ctx);
    if (connected) return { avatar: connected, type: 'character' };
    return isListed(power, power.default_persona) ? { avatar: power.default_persona, type: 'default' } : null;
}

// The persona a message was sent as, by the picture SillyTavern stamps on it (sendMessageAsUser: force_avatar), or null:
// its own file, or a message avatar out of its asset folder (avatar-cycle.js). records: root.personas.
export function senderOf(stamp, personas, records) {
    let path;
    let file;
    try {
        const url = new URL(String(stamp ?? ''), 'http://st/');
        path = decodeURIComponent(url.pathname);
        file = url.searchParams.get('type') === 'persona' ? url.searchParams.get('file') : path.match(/\/User Avatars\/(.+)$/)?.[1];
    } catch { return null; }
    const folder = path.match(/\/characters\/([^/]+)\//)?.[1];
    const avatar = file ?? (folder && Object.keys(records ?? {}).find(key => records[key]?.assetFolderKey === folder));
    return avatar && Object.hasOwn(personas ?? {}, avatar) ? avatar : null;
}

// The persona that sent the open chat's last message, or null: nobody has yet, or it is one no longer there.
export function lastSender(ctx, records) {
    const last = Array.isArray(ctx?.chat) ? ctx.chat.findLast(message => message?.is_user) : null;
    return last ? senderOf(last.force_avatar, ctx.powerUserSettings?.personas, records) : null;
}

// Whom SillyTavern itself puts on as a chat opens, and when it chooses anew after a delete: by the chat's locks, or on the
// home screen the default one. Null where it leaves the one in use, or asks.
export function chosenBySillyTavern(ctx) {
    if (openConnection(ctx)) return reopenPersona(ctx)?.avatar ?? null;
    const power = ctx?.powerUserSettings;
    return power && isListed(power, power.default_persona) ? power.default_persona : null;
}

// Everything the screens show about locks, as one comparable value (index.js viewChanged): the persona in
// use, what the chat opens with, and the marks of the lists.
export function lockSignature(ctx, avatar) {
    const marks = Object.keys(ctx?.powerUserSettings?.personas ?? {}).map(key => [key, ...locksOf(ctx, key)]).filter(entry => entry.length > 1);
    return JSON.stringify([lockStates(ctx, avatar), reopenPersona(ctx), marks]);
}
