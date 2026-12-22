/* SillyTavern's own persona locks: to the open chat, to its character or group, and as the default.
   They decide which persona a chat opens with, so a switch made without one lasts until the chat is
   opened again. Read here from the context; quickbar.js sets them with SillyTavern's /persona-lock,
   and nothing about them is stored in this extension's data. Pure. */

// In the order SillyTavern looks when a chat opens (personas.js loadPersonaForCurrentChat).
export const LOCK_TYPES = Object.freeze(['chat', 'character', 'default']);

const isSet = id => id !== undefined && id !== null && id !== '';

// What a character lock is stored against: the open group, or the open character's file.
function openConnection(ctx) {
    if (isSet(ctx?.groupId)) return { type: 'group', id: ctx.groupId };
    const avatar = isSet(ctx?.characterId) ? ctx.characters?.[Number(ctx.characterId)]?.avatar : null;
    return avatar ? { type: 'character', id: avatar } : null;
}

const isConnected = (descriptor, here) => Array.isArray(descriptor?.connections)
    && descriptor.connections.some(entry => entry?.type === here.type && entry?.id === here.id);

// Whether the open chat is a group's, whose lock the panel names differently.
export const inGroupChat = ctx => isSet(ctx?.groupId);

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

/* The persona SillyTavern puts on when the open chat is opened again, with the lock that decides it,
   or null when none does and the one in use stays. Null too where SillyTavern asks: several personas
   on the character with its several-personas setting on. */
export function reopenPersona(ctx) {
    const here = openConnection(ctx);
    const power = ctx?.powerUserSettings;
    if (!here || !power) return null;
    const listed = avatar => !!avatar && Object.hasOwn(power.personas ?? {}, avatar);
    if (listed(ctx.chatMetadata?.persona)) return { avatar: ctx.chatMetadata.persona, type: 'chat' };
    const connected = Object.keys(power.persona_descriptions ?? {})
        .filter(avatar => listed(avatar) && isConnected(power.persona_descriptions[avatar], here));
    if (connected.length > 1 && power.persona_allow_multi_connections) return null;
    if (connected.length) return { avatar: connected[0], type: 'character' };
    return listed(power.default_persona) ? { avatar: power.default_persona, type: 'default' } : null;
}

// Everything the panel shows about locks, as one comparable value (index.js viewChanged).
export function lockSignature(ctx, avatar) {
    return JSON.stringify([lockStates(ctx, avatar), reopenPersona(ctx)]);
}
