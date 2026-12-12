/* Message avatars: pictures from a persona's asset folder shown in turn on the messages it sends.
   SillyTavern stamps each user message with force_avatar, the sending persona's thumbnail, and
   draws that instead of the current avatar (sendMessageAsUser, then MESSAGE_SENT before the
   message is drawn, 1.19.1). index.js swaps the stamp for a chosen picture at MESSAGE_SENT, so
   the picture is drawn at once and saved with the chat; the persona's own picture is untouched.
   Pure logic; the stored shape is persona.avatarCycle:
     mode       'off', 'random' (any candidate per message), 'shuffle' (each candidate once per
                round, in a shuffled order), 'chat' (one candidate per chat, kept in its metadata)
     files      asset labels chosen as candidates
     withAvatar whether the persona's own picture is a candidate too
     deck       the shuffle's current order, as candidate keys
     deckAt     how many of the deck have been shown */

export const CYCLE_MODES = Object.freeze(['off', 'random', 'shuffle', 'chat']);

// The candidate key of the persona's own picture: no asset label is empty.
export const OWN_PICTURE = '';

// The key under the chat's metadata holding each persona's picture for that chat.
export const CHAT_METADATA_KEY = 'persona-manager';

// A stored cycle read back in a known shape, whatever an import or an older build left.
export function normalizeCycle(raw) {
    const mode = CYCLE_MODES.includes(raw?.mode) ? raw.mode : 'off';
    const files = Array.isArray(raw?.files)
        ? [...new Set(raw.files.filter(file => typeof file === 'string' && file))]
        : [];
    const deck = Array.isArray(raw?.deck) ? raw.deck.filter(key => typeof key === 'string') : [];
    const deckAt = Number.isInteger(raw?.deckAt) && raw.deckAt >= 0 ? Math.min(raw.deckAt, deck.length) : 0;
    return { mode, files, withAvatar: raw?.withAvatar === true, deck, deckAt };
}

// Whether a cycle holds anything the user set.
export function cycleIsSet(raw) {
    const cycle = normalizeCycle(raw);
    return cycle.mode !== 'off' || cycle.withAvatar || cycle.files.length > 0;
}

/* The pictures a cycle can show now, each { key, url }: the chosen files the folder still lists,
   in the order chosen, then the persona's own picture when chosen. paths maps a label to the path
   the server listed. */
export function cycleCandidates(cycle, paths, ownUrl) {
    const list = [];
    for (const label of cycle.files) {
        const path = paths?.get?.(label);
        if (path) list.push({ key: label, url: path });
    }
    if (cycle.withAvatar && ownUrl) list.push({ key: OWN_PICTURE, url: ownUrl });
    return list;
}

export function pickRandom(candidates, random = Math.random) {
    if (!candidates?.length) return null;
    return candidates[Math.min(candidates.length - 1, Math.floor(random() * candidates.length))];
}

// A Fisher-Yates shuffle into a new array.
export function shuffled(keys, random = Math.random) {
    const out = [...keys];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/* The next picture of a shuffle. The deck is dealt in order; a new one is shuffled when it has run
   out or no longer holds exactly the candidates, and it never starts with the picture shown last.
   Answers the pick and the deck state to store. */
export function nextShuffled(cycle, candidates, random = Math.random) {
    if (!candidates?.length) return { pick: null, deck: [], deckAt: 0 };
    const keys = candidates.map(candidate => candidate.key);
    const sameSet = cycle.deck.length === keys.length && keys.every(key => cycle.deck.includes(key));
    let deck = cycle.deck;
    let at = cycle.deckAt;
    if (!sameSet || at >= deck.length) {
        const last = at > 0 ? cycle.deck[at - 1] : null;
        deck = shuffled(keys, random);
        if (deck.length > 1 && deck[0] === last) {
            const swap = 1 + Math.floor(random() * (deck.length - 1));
            [deck[0], deck[swap]] = [deck[swap], deck[0]];
        }
        at = 0;
    }
    const key = deck[at];
    return { pick: candidates.find(candidate => candidate.key === key) ?? null, deck, deckAt: at + 1 };
}

/* The chat's picture: the one kept for the chat while it is still a candidate, else one picked at
   random, which the caller keeps (fresh). except leaves a picture out of a new pick when another
   is there, for picking a different one on request. */
export function chatPick(keptKey, candidates, random = Math.random, except) {
    if (except === undefined) {
        const kept = candidates?.find(candidate => candidate.key === keptKey);
        if (kept) return { pick: kept, fresh: false };
    }
    const pool = candidates?.length > 1 && except !== undefined
        ? candidates.filter(candidate => candidate.key !== except)
        : candidates;
    return { pick: pickRandom(pool, random), fresh: true };
}

// The persona's picture kept in a chat's metadata, or undefined.
export function keptChatKey(chatMetadata, avatar) {
    const kept = chatMetadata?.[CHAT_METADATA_KEY]?.avatarCycle?.[avatar];
    return typeof kept === 'string' ? kept : undefined;
}

// Keeps a persona's picture in a chat's metadata object, creating the nested objects.
export function keepChatKey(chatMetadata, avatar, key) {
    if (!chatMetadata || typeof chatMetadata !== 'object') return false;
    const own = chatMetadata[CHAT_METADATA_KEY];
    const box = own && typeof own === 'object' && !Array.isArray(own) ? own : (chatMetadata[CHAT_METADATA_KEY] = {});
    const map = box.avatarCycle && typeof box.avatarCycle === 'object' && !Array.isArray(box.avatarCycle)
        ? box.avatarCycle : (box.avatarCycle = {});
    map[avatar] = key;
    return true;
}

/* Whether a pick has to wait for the folder's listing: with files chosen and none listed (the
   listing is in flight or failed) every file drops out of the candidates, and a pick would
   overwrite the chat's kept picture and the shuffle deck. */
export function cycleAwaitsListing(rawCycle, listed) {
    return !listed && normalizeCycle(rawCycle).files.length > 0;
}

/* The picture a message sent as the persona should show, or null to leave SillyTavern's stamp.
   Answers { url, deck } with deck set when the shuffle's state moved, and chatKey set when the
   chat's picture was picked anew. */
export function pictureForMessage(rawCycle, { paths, ownUrl, chatMetadata, avatar, random = Math.random } = {}) {
    const cycle = normalizeCycle(rawCycle);
    if (cycle.mode === 'off') return null;
    const candidates = cycleCandidates(cycle, paths, ownUrl);
    if (!candidates.length) return null;
    if (cycle.mode === 'random') return { url: pickRandom(candidates, random).url };
    if (cycle.mode === 'shuffle') {
        const next = nextShuffled(cycle, candidates, random);
        return next.pick ? { url: next.pick.url, deck: { deck: next.deck, deckAt: next.deckAt } } : null;
    }
    const { pick, fresh } = chatPick(keptChatKey(chatMetadata, avatar), candidates, random);
    if (!pick) return null;
    return fresh ? { url: pick.url, chatKey: pick.key } : { url: pick.url };
}
