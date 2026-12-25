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
   Where a shuffle stands is not in it (nextShuffled): stored there, each message sent saved every setting. */

export const CYCLE_MODES = Object.freeze(['off', 'random', 'shuffle', 'chat']);

// The candidate key of the persona's own picture: no asset label is empty.
export const OWN_PICTURE = '';

// The key under the chat's metadata holding, per persona, its picture (avatarCycle) and its combination (combo,
// version-link.js) in that chat.
export const CHAT_METADATA_KEY = 'persona-manager';

// A stored cycle read back in a known shape, whatever an import or an older build left.
export function normalizeCycle(raw) {
    const mode = CYCLE_MODES.includes(raw?.mode) ? raw.mode : 'off';
    const files = Array.isArray(raw?.files)
        ? [...new Set(raw.files.filter(file => typeof file === 'string' && file))]
        : [];
    return { mode, files, withAvatar: raw?.withAvatar === true };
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

/* The next picture of a shuffle, and the round to go on with: { order, at }, the candidates' keys as shuffled and how
   many of them have been shown. A new round begins when the last one has run out or no longer holds exactly the
   candidates, and never with the picture shown last. */
export function nextShuffled(round, candidates, random = Math.random) {
    const keys = candidates.map(candidate => candidate.key);
    let { order, at } = round ?? { order: [], at: 0 };
    const sameSet = order.length === keys.length && keys.every(key => order.includes(key));
    if (!sameSet || at >= order.length) {
        const last = at > 0 ? order[at - 1] : null;
        order = shuffled(keys, random);
        if (order.length > 1 && order[0] === last) {
            const swap = 1 + Math.floor(random() * (order.length - 1));
            [order[0], order[swap]] = [order[swap], order[0]];
        }
        at = 0;
    }
    return { pick: candidates.find(candidate => candidate.key === order[at]), round: { order, at: at + 1 } };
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
   overwrite the chat's kept picture and the shuffle's round. */
export function cycleAwaitsListing(rawCycle, listed) {
    return !listed && normalizeCycle(rawCycle).files.length > 0;
}

/* The picture a message sent as the persona should show, or null to leave SillyTavern's stamp.
   Answers { url }, with the shuffle's round to go on with, or with chatKey when the chat's picture was
   picked anew. round: the persona's own from the message before. */
export function pictureForMessage(rawCycle, { paths, ownUrl, chatMetadata, avatar, round, random = Math.random } = {}) {
    const cycle = normalizeCycle(rawCycle);
    if (cycle.mode === 'off') return null;
    const candidates = cycleCandidates(cycle, paths, ownUrl);
    if (!candidates.length) return null;
    if (cycle.mode === 'random') return { url: pickRandom(candidates, random).url };
    if (cycle.mode === 'shuffle') {
        const next = nextShuffled(round, candidates, random);
        return { url: next.pick.url, round: next.round };
    }
    const { pick, fresh } = chatPick(keptChatKey(chatMetadata, avatar), candidates, random);
    if (!pick) return null;
    return fresh ? { url: pick.url, chatKey: pick.key } : { url: pick.url };
}
