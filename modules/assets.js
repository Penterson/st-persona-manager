// Persona image assets on top of SillyTavern's sprites API.
import { findVersion, fnv1a } from './store.js';
import { validCrop, cropPixels, writtenKey, cropFromView, viewFromCrop } from './framing.js';
import { STRINGS } from './strings.js';

const PREFIX = 'persona_';
// sanitize-filename truncates to 255 bytes, counted over the whole key, prefix included.
const MAX_KEY_BYTES = 255;

function truncateBytes(text, maxBytes) {
    const bytes = new TextEncoder().encode(text);
    if (bytes.length <= maxBytes) return text;
    // Back to a UTF-8 boundary: a split character would decode to U+FFFD, which the server
    // sanitizes differently.
    let end = maxBytes;
    while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
    return new TextDecoder().decode(bytes.subarray(0, end));
}

// Mirrors the server's sanitize-filename, never looser: otherwise two avatars share a folder
// and deleting one's assets wipes both.
export function sanitizeKey(avatarId) {
    const cleaned = labelOf(avatarId)
        .replace(/[/\\?%*:|"<>]/g, '')
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
        // Trailing dots and spaces go, as on the server; leading whitespace stays.
        .replace(/[. ]+$/, '');
    return truncateBytes(PREFIX + (cleaned || 'unnamed'), MAX_KEY_BYTES);
}

export function resolveFolderKey(root, avatarId) {
    const persona = root?.personas?.[avatarId];
    if (persona?.assetFolderKey) return persona.assetFolderKey;

    const base = sanitizeKey(avatarId);
    const taken = new Set();
    for (const [id, p] of Object.entries(root?.personas ?? {})) {
        if (id !== avatarId && p?.assetFolderKey) taken.add(p.assetFolderKey);
    }
    // A deleted persona's folder keeps its pictures on the server, so a later persona with the
    // same file name gets a folder of its own (quickbar.js forgetPersona).
    for (const key of Array.isArray(root?.retiredFolderKeys) ? root.retiredFolderKeys : []) {
        if (typeof key === 'string') taken.add(key);
    }
    // Two different avatars can sanitize to the same string, and a file name deleted and made again
    // can meet its own retired folders, so the first free one of base, base-hash, base-hash-2, ...
    if (!taken.has(base)) return base;
    // The suffix goes inside the byte limit: past it, the server's truncation cut it off again and
    // a long name's base-hash was base, the folder of the other persona.
    const withSuffix = suffix => truncateBytes(base, MAX_KEY_BYTES - new TextEncoder().encode(suffix).length) + suffix;
    const hash = fnv1a(avatarId).toString(36).slice(0, 6);
    const hashed = withSuffix(`-${hash}`);
    if (!taken.has(hashed)) return hashed;
    let n = 2;
    while (taken.has(withSuffix(`-${hash}-${n}`))) n++;
    return withSuffix(`-${hash}-${n}`);
}

// The only place a key is assigned; persisted at once and never recomputed, because
// resolveFolderKey can only avoid keys it sees stored.
export function claimFolderKey(root, avatarId, saveFn) {
    const persona = root?.personas?.[avatarId];
    if (!persona) throw new Error(`claimFolderKey needs an existing persona entry for ${avatarId}`);
    if (persona.assetFolderKey) return persona.assetFolderKey;
    const key = resolveFolderKey(root, avatarId);
    persona.assetFolderKey = key;
    if (typeof saveFn === 'function') saveFn();
    return key;
}

export function parseTag(raw) {
    const value = String(raw ?? '').trim();
    if (!value) return null;
    const parts = value.split('/');
    if (parts.length > 2) return null;
    const filename = parts[parts.length - 1];
    const folderKey = parts.length === 2 ? parts[0] : null;
    if (!filename || filename === '.' || filename === '..') return null;
    if (folderKey !== null && (!folderKey || folderKey === '.' || folderKey === '..')) return null;
    return { folderKey, filename };
}

export function labelOf(filename) {
    return String(filename ?? '').replace(/\.[^.]*$/, '');
}

/* One name in the address of a user's file. SillyTavern decodes these addresses twice (src/users.js
   createRouteHandler), so a name's own % is encoded twice: asked for 100% Mia, it answered with an error. */
const inAddress = name => encodeURIComponent(name.replace(/%/g, '%25'));

// The file name an address ends in (a listing's encoded path, an <img> src); null without one.
export function fileNameOfPath(path) {
    const raw = String(path ?? '').split('?')[0];
    const file = raw.slice(raw.lastIndexOf('/') + 1);
    if (!file) return null;
    try { return decodeURIComponent(file).replace(/%25/g, '%'); } catch { return file; }
}

/* The asset's real name: the file name without extension, from an address. The server's own label is
   lowercased and cut at the first dash or dot (grouping for the expressions extension), so it is no
   identity. */
export function assetNameFromPath(path) {
    return labelOf(fileNameOfPath(path)) || null;
}

// SillyTavern's grouping of a file name, for names that 0.2.0 and earlier saved under it.
export function groupLabelOf(name) {
    const lower = String(name ?? '').toLowerCase();
    return lower.match(/^(.+?)(?:[-.].*?)?$/)?.[1] ?? lower;
}

/* The files of allNames a stored selection covers. Case-insensitive, because 0.2.0 and
   earlier stored the server's label, which can name a group (pose for pose-1.png and
   pose-2.png); a group match applies only when no file has that name, and never to a
   selection marked exact (exactOnly), whose names are files: a deleted pose must not
   start covering pose-blush. */
export function selectedNames(selection, allNames, exactOnly = false) {
    const names = (Array.isArray(allNames) ? allNames : []).filter(name => typeof name === 'string');
    const exact = new Set(names.map(name => name.toLowerCase()));
    const out = new Set();
    for (const entry of Array.isArray(selection) ? selection : []) {
        const wanted = String(entry ?? '').toLowerCase();
        const covers = exactOnly && names.includes(entry)
            // As written, where a file has just that name: Smile.png and smile.png are two on a server that tells them apart.
            ? name => name === entry
            : exactOnly || exact.has(wanted)
                ? name => name.toLowerCase() === wanted
                : name => groupLabelOf(name) === wanted;
        for (const name of names) if (covers(name)) out.add(name);
    }
    return out;
}

/* A stored selection as file names: the listed files it covers, in folder order, then the
   names that match none (kept, so a re-upload is selected again). */
export function exactSelection(selection, allNames, exactOnly = false) {
    const all = (Array.isArray(allNames) ? allNames : []).filter(name => typeof name === 'string');
    const raw = Array.isArray(selection) ? selection : [];
    const covered = selectedNames(raw, all, exactOnly);
    const known = new Set([...all.map(name => name.toLowerCase()), ...(exactOnly ? [] : all.map(groupLabelOf))]);
    const orphans = raw.filter(entry => typeof entry === 'string' && !known.has(entry.toLowerCase()));
    return [...all.filter(name => covered.has(name)), ...orphans];
}

/* Selections saved before 0.3.14 carry no exactness mark, so a name whose file is gone fell back
   to its group. While the folder is listed, each is pinned to the files it covers now and
   marked; answers how many changed. An empty listing proves nothing, so it pins nothing. */
export function pinAssetSelections(persona, allNames) {
    if (!Array.isArray(allNames) || !allNames.length) return 0;
    let changed = 0;
    for (const version of Array.isArray(persona?.versions) ? persona.versions : []) {
        if (!version || typeof version !== 'object') continue;
        if (!Array.isArray(version.assetSelection) || version.assetSelectionExact === true) continue;
        version.assetSelection = exactSelection(version.assetSelection, allNames);
        version.assetSelectionExact = true;
        changed += 1;
    }
    return changed;
}

/* Exact name first; then, for bindings from 0.2.0 and earlier, case-insensitive, then by
   server label. An ambiguous match means none. exactOnly (bindings from 0.3.3 on) skips both
   fallbacks. */
export function findAsset(list, label, exactOnly = false) {
    if (!Array.isArray(list) || !label) return null;
    const wanted = String(label);
    const exact = list.find(asset => asset?.label === wanted);
    if (exact || exactOnly) return exact ?? null;
    const lower = wanted.toLowerCase();
    const folded = list.filter(asset => String(asset?.label ?? '').toLowerCase() === lower);
    if (folded.length === 1) return folded[0];
    const grouped = list.filter(asset => asset?.serverLabel === lower);
    return grouped.length === 1 ? grouped[0] : null;
}

/* Resolves a {{pimg::}} name in a label-keyed listing: as written first (labels may contain
   dots), then without extension, then one match apart from case and Unicode form. */
export function lookupLabel(map, filename) {
    if (!map || typeof map.get !== 'function') return null;
    const raw = String(filename ?? '');
    const direct = map.get(raw) ?? map.get(labelOf(raw));
    if (direct) return direct;
    // A file named on a Mac can hold each Hangul syllable as separate letters, never typed that way.
    const plain = text => String(text).normalize('NFC').toLowerCase();
    const wanted = [plain(raw), plain(labelOf(raw))];
    let found = null;
    for (const [label, path] of map) {
        if (!wanted.includes(plain(label))) continue;
        if (found) return null;
        found = path;
    }
    return found;
}

/* Avatar backups share the sprite folder with the user's pictures, so everything that shows
   the folder or sends it to the model filters this prefix (ASCII, so sanitizing keeps it). */
const BACKUP_PREFIX = 'pm-backup-';
// The change log's lines a record begins with (applyBoundImage).
const RECORD_STARTS = new Set(['import', 'persona-import', 'persona-copy', 'persona-create']);
// Written by 0.1.12 to 0.1.14.
const LEGACY_BACKUP_PREFIX = 'pm-원본-';

// Its name ends in the time it was made.
const backupTime = label => Number(/\d+$/.exec(label)?.[0] ?? 0);

function isBackupLabel(label) {
    const name = String(label ?? '');
    return name.startsWith(BACKUP_PREFIX) || name.startsWith(LEGACY_BACKUP_PREFIX);
}

// The folder as the user and the model should see it.
export function withoutBackups(list) {
    return (list ?? []).filter(item => !isBackupLabel(typeof item === 'string' ? item : item?.label));
}

// What a folder-qualified tag can do now, given the listings so far. An unseen key is worth
// one listing request; a key present without a listing is in flight or failed.
export function assetLookup(folders, folderKey, filename) {
    const listing = folders?.get(folderKey);
    if (listing instanceof Map) return { path: lookupLabel(listing, filename), fetch: false };
    return { path: null, fetch: !(folders?.has(folderKey) ?? false) };
}

// FormData sets its own Content-Type, with the multipart boundary.
function formHeaders(ctx) {
    const headers = { ...ctx.getRequestHeaders() };
    delete headers['Content-Type'];
    delete headers['content-type'];
    return headers;
}

// Image tags wait on the listing after a chat or persona change, so it gets the shortest limit.
const LISTING_TIMEOUT_MS = 10000;

/* Per folder, when this session last wrote into it: a cache-busting token for pictures
   replaced under the same name. A timestamp, so no earlier session's address repeats. */
const folderStamps = new Map();

export function markFolderChanged(folderKey) {
    if (folderKey) folderStamps.set(folderKey, Date.now());
}

// Our cache-busting query parameter, put first in the address: SillyTavern takes the file of a tapped
// avatar from what follows the last = (script.js, the .mes .avatar click), and opened a broken picture
// while the token stood there.
export function withToken(url, token) {
    const at = url.indexOf('?');
    return at < 0 ? `${url}?pmv=${token}` : `${url.slice(0, at)}?pmv=${token}&${url.slice(at + 1)}`;
}

export function normalizeListing(data, folderKey) {
    if (!Array.isArray(data)) return [];
    const stamp = folderStamps.get(folderKey);
    const out = [];
    for (const entry of data) {
        if (!entry || typeof entry.path !== 'string' || !entry.path) continue;
        const serverLabel = String(entry.label ?? '').toLowerCase();
        /* The server's path is not encoded, but for # and ? from 1.20 on. A name holding %23 itself
           shows it in the server's label. The address is encoded per segment here, so 'a #2.png' is
           not cut at a fragment and '50%.png' is no malformed escape. */
        const cut = entry.path.indexOf('?');
        const sent = cut < 0 ? entry.path : entry.path.slice(0, cut);
        const bare = /%23|%3f/.test(serverLabel) ? sent : sent.replace(/%23/g, '#').replace(/%3F/g, '?');
        const query = cut < 0 ? '' : entry.path.slice(cut);
        const label = labelOf(bare.slice(bare.lastIndexOf('/') + 1)) || (entry.label ? String(entry.label) : null);
        if (!label) continue;
        const address = bare.split('/').map(inAddress).join('/') + query;
        out.push({ label, serverLabel, path: stamp ? withToken(address, stamp) : address });
    }
    return out;
}

/* Every request has a time limit: fetch has none, and picture writes go one at a time, so one
   stalled request (Termux paused by Android, say) held every later write and kept the framing
   editor's buttons locked for good. An upload gets longer, for big files on a slow link. */
export const UPLOAD_TIMEOUT_MS = 60000;
const REQUEST_TIMEOUT_MS = 20000;

function timeLimit(ms) {
    const timeout = globalThis.AbortSignal?.timeout;
    return typeof timeout === 'function' ? timeout.call(globalThis.AbortSignal, ms) : undefined;
}

// SillyTavern answers a picture it took with JSON, before 1.13.2 with the word OK. A page in its place (a login, a proxy)
// took nothing.
const tookIt = async res => !/^\s*</.test(await res.text().catch(() => '<'));

export async function listAssets(ctx, folderKey) {
    const res = await fetch(`/api/sprites/get?name=${encodeURIComponent(folderKey)}`, {
        headers: ctx.getRequestHeaders(),
        signal: timeLimit(LISTING_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`sprites/get ${res.status}`);
    const data = await res.json();
    return normalizeListing(data, folderKey);
}

/* SillyTavern (1.12 to 1.19.1) reads the upload from the field 'avatar'; the others are tried
   in turn for forks (a rejected attempt writes nothing) and the one that works is kept for the
   session. */
const SPRITE_FILE_FIELDS = Object.freeze(['avatar', 'file', 'spriteFile', 'image']);
let spriteFileField = null;

function spriteBody(field, folderKey, file) {
    const body = new FormData();
    body.append('name', folderKey);
    body.append('label', labelOf(file.name));
    body.append(field, file);
    return body;
}

/* batch is shared by the files of one selection: after one file exhausts every field name,
   the rest try once. Not set when the loop broke early: a 401 says nothing about fields. */
export async function uploadAsset(ctx, folderKey, file, batch = {}) {
    const fields = spriteFileField ? [spriteFileField]
        : batch.exhausted ? [SPRITE_FILE_FIELDS[0]]
            : SPRITE_FILE_FIELDS;
    let lastStatus = 0;
    let ranOut = true;
    for (const field of fields) {
        const res = await fetch('/api/sprites/upload', {
            method: 'POST',
            headers: formHeaders(ctx),
            body: spriteBody(field, folderKey, file),
            signal: timeLimit(UPLOAD_TIMEOUT_MS),
        });
        if (res.ok && await tookIt(res)) {
            spriteFileField = field;
            batch.exhausted = false;
            markFolderChanged(folderKey);
            return field;
        }
        lastStatus = res.status;
        // Only 400, 422 and 5xx may be about the field name.
        if (res.ok || (res.status !== 400 && res.status !== 422 && res.status < 500)) { ranOut = false; break; }
    }
    // Forgotten, so the next call probes again.
    spriteFileField = null;
    if (ranOut && fields.length > 1) batch.exhausted = true;
    throw new Error(`sprites/upload ${lastStatus} [fields=${fields.length}, folder=${folderKey}]`);
}

// Teardown leaves nothing behind, including what was learned about the server.
export function resetAssetProbes() {
    backedUpThisSession.clear();
    spriteFileField = null;
    shownSizes.clear();
    folderStamps.clear();
}

export async function deleteAsset(ctx, folderKey, label) {
    const res = await fetch('/api/sprites/delete', {
        method: 'POST',
        headers: ctx.getRequestHeaders(),
        body: JSON.stringify({ name: folderKey, spriteName: label }),
        signal: timeLimit(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`sprites/delete ${res.status}`);
    markFolderChanged(folderKey);
}

const TAG_RE = /\{\{pimg::(.*?)\}\}/gi;

export function findTags(text) {
    const hits = [];
    for (const m of String(text ?? '').matchAll(TAG_RE)) {
        const parsed = parseTag(m[1]);
        if (parsed) hits.push({ start: m.index, end: m.index + m[0].length, parsed });
    }
    return hits;
}

export function assetClass(style) {
    return `pm-asset pm-asset-${String(style || 'plain').replace(/[^a-z]/gi, '')}`;
}

// For the regex export's replaceString, which SillyTavern splices as HTML; hence the escaping.
export function buildImgHtml(path, style) {
    const safe = String(path).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<img class="${assetClass(style)}" src="${safe}" loading="lazy" alt="" />`;
}

// What one text node should become, DOM-free. resolved 0 means: leave the node alone. hits, when
// the caller has them, are findTags(text) already.
export function planRender(text, resolvePath, hits) {
    const source = String(text ?? '');
    const parts = [];
    let cursor = 0;
    let resolved = 0;
    for (const hit of hits ?? findTags(source)) {
        const path = typeof resolvePath === 'function' ? resolvePath(hit.parsed) : null;
        // An unresolved tag stays in the literal text.
        if (!path) continue;
        parts.push({ type: 'text', text: source.slice(cursor, hit.start) });
        parts.push({ type: 'image', path });
        cursor = hit.end;
        resolved++;
    }
    parts.push({ type: 'text', text: source.slice(cursor) });
    return { parts, resolved };
}

/* Loaded size per path. SillyTavern refills messages on scroll, so a known size is set on
   rebuilt <img>s to keep the text from jumping. */
const shownSizes = new Map();

function rememberSize(img, path) {
    img.onload = () => {
        img.onload = null;
        if (img.naturalWidth > 0) shownSizes.set(path, [img.naturalWidth, img.naturalHeight]);
    };
}

// No "already processed" flag: SillyTavern replaces .mes_text innerHTML on edit, bringing raw
// tags back on the same element, and a rendered tag no longer matches.
export function renderInElement(el, resolvePath, style) {
    if (!el) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const targets = [];
    while (walker.nextNode()) {
        const text = walker.currentNode.nodeValue;
        if (!text.includes('{{')) continue;
        // Scanned once: the plan below takes these hits.
        const hits = findTags(text);
        if (hits.length) targets.push({ node: walker.currentNode, hits });
    }

    for (const { node, hits } of targets) {
        const plan = planRender(node.nodeValue, resolvePath, hits);
        // A rewrite with nothing resolved would still be a mutation, and the #chat observer in
        // index.js would render again at frame rate, forever.
        if (!plan.resolved) continue;
        const frag = document.createDocumentFragment();
        for (const part of plan.parts) {
            if (part.type === 'text') {
                if (part.text) frag.append(part.text);
                continue;
            }
            // The server-listed path goes into a property, never into markup.
            const img = document.createElement('img');
            img.className = assetClass(style);
            const known = shownSizes.get(part.path);
            if (known) { img.width = known[0]; img.height = known[1]; }
            else rememberSize(img, part.path);
            // Before the address, as in dom.js lazyImg.
            img.loading = 'lazy';
            img.alt = '';
            img.src = part.path;
            frag.append(img);
        }
        node.replaceWith(frag);
    }
}

/* Per-version persona images: bytes between our sprite folder and SillyTavern's avatar file.
   Nothing here talks to the user; callers decide what to say. */

// A picture's bytes past the browser cache, or null when the server has none to give.
export async function fetchBlob(url) {
    // A picture download gets an upload's limit: the signal covers reading the body too.
    const res = await fetch(url, { cache: 'no-store', signal: timeLimit(UPLOAD_TIMEOUT_MS) });
    return res.ok ? res.blob() : null;
}

// The persona's full-size file and, where the build has one, its thumbnail address.
function avatarUrls(ctx, avatarId) {
    let thumb = null;
    try { thumb = ctx?.getThumbnailUrl?.('persona', avatarId) ?? null; } catch { /* the file alone */ }
    // raw: the address SillyTavern draws the picture from (getUserAvatar), unencoded, whose cache
    // entry differs from full's for names with characters such as & + , = @ $ ; :.
    return { full: `User Avatars/${inAddress(avatarId)}`, raw: `User Avatars/${avatarId}`, thumb };
}

// A served sprite turned back into a File, so it can be posted as an avatar.
async function fetchAssetFile(path, label) {
    if (!path) return null;
    try {
        const blob = await fetchBlob(path);
        if (!blob) return null;
        const name = /\.[a-z0-9]+$/i.test(label ?? '') ? label : `${label || 'image'}.png`;
        return new File([blob], name, { type: blob.type || 'image/png' });
    } catch { return null; }
}

/* The avatar's current picture, for the backup: the original file first, the resized
   thumbnail as fallback. Stamped, so a second backup cannot replace the first. */
async function captureAvatarFile(ctx, avatarId, stamp) {
    const { full, thumb } = avatarUrls(ctx, avatarId);
    const urls = [{ url: full, source: 'original' }];
    if (thumb) urls.push({ url: thumb, source: 'thumbnail' });
    const label = `${BACKUP_PREFIX}${stamp}`;
    for (const { url, source } of urls) {
        const res = await fetch(url, { cache: 'no-store', signal: timeLimit(UPLOAD_TIMEOUT_MS) }).catch(() => null);
        // The thumbnail stands in for a file the server does not have. One it could not give just now is not written
        // over: the thumbnail would be all that is left of it.
        if (res?.status === 404) continue;
        const blob = res?.ok ? await res.blob().catch(() => null) : null;
        // A page in its place is not a picture.
        if (!blob?.size || (blob.type && !blob.type.startsWith('image/'))) return null;
        return { file: new File([blob], `${label}.png`, { type: blob.type || 'image/png' }), label, source };
    }
    return null;
}

/* Avatars backed up this session. The caller records persona.avatarBackup only after its
   await, so without this two quick taps would both back up. */
const backedUpThisSession = new Set();

// A settings import can leave a record without its backup: the session mark goes with it, or
// no backup would be taken (or recorded) before the next reload.
export function resetBackupSession(avatarId) {
    backedUpThisSession.delete(avatarId);
}

// One picture write at a time, so a burst of version taps ends with the last one winning.
let imageChain = Promise.resolve();
function queueImageWrite(job) {
    const run = imageChain.then(job, job);
    // Never rejects, so one failure cannot poison every later write.
    imageChain = run.then(() => undefined, () => undefined);
    return run;
}

/* The latest picture asked for per avatar while writes wait in the queue: a version picture's
   writtenKey, or OTHER_PICTURE for a replaced file or a restored backup. A tap matching the
   latest request is the same write however long the upload takes. A version write is skipped
   when a later version write is waiting (that one decides the picture); a replace or a restore
   never skips one, so if it fails the version picture is still there. */
export const OTHER_PICTURE = '\u0000other';
const latestAny = new Map();
const latestVersion = new Map();

function claimWrite(avatarId, key) {
    const ticket = { key };
    latestAny.set(avatarId, ticket);
    if (key !== OTHER_PICTURE) latestVersion.set(avatarId, ticket);
    return ticket;
}

function releaseWrite(avatarId, ticket) {
    if (latestAny.get(avatarId) === ticket) latestAny.delete(avatarId);
    if (latestVersion.get(avatarId) === ticket) latestVersion.delete(avatarId);
}

// What the avatar will show next while writes wait: a version picture's writtenKey,
// OTHER_PICTURE for a replace or restore, or null with nothing queued.
export function pendingImageKey(avatarId) {
    return latestAny.get(avatarId)?.key ?? null;
}

/* The picked picture onto the avatar, crop optional. onWriting, here and below, runs inside the queue turn right
   before the avatar's file is written, to drop the record of what it shows: a page closed in the middle left one
   that was not true, and the version it named was never put on again. */
export function replacePersonaAvatar(ctx, avatarId, file, crop, onWriting) {
    const ticket = claimWrite(avatarId, OTHER_PICTURE);
    return queueImageWrite(async () => {
        try {
            onWriting?.();
            return await uploadPersonaAvatar(ctx, avatarId, file, crop);
        } finally {
            releaseWrite(avatarId, ticket);
        }
    });
}

// The backed-up original onto the avatar.
export async function restoreAvatarBackup({ ctx, root, avatarId, label, onWriting }) {
    if (!label) return { error: 'missing', detail: '' };
    const ticket = claimWrite(avatarId, OTHER_PICTURE);
    return queueImageWrite(async () => {
        try {
            const key = resolveFolderKey(root, avatarId);
            let list;
            try { list = await listAssets(ctx, key); } catch (e) {
                return { error: 'listing', detail: String(e?.message ?? e) };
            }
            const hit = findAsset(list, label);
            if (!hit) return { error: 'missing', detail: label };
            const file = await fetchAssetFile(hit.path, label);
            if (!file) return { error: 'fetch', detail: label };
            onWriting?.();
            const wrote = await uploadPersonaAvatar(ctx, avatarId, file);
            return wrote.ok ? { ok: true } : { error: 'upload', detail: wrote.detail };
        } catch (e) {
            return { error: 'upload', detail: String(e?.message ?? e) };
        } finally {
            releaseWrite(avatarId, ticket);
        }
    });
}

// The formats a canvas writes back as they came, by file extension; null for any other.
const CROP_TYPES = Object.freeze({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' });

export function cropTypeOf(name) {
    const ext = /\.([a-z0-9]+)$/i.exec(String(name ?? ''))?.[1]?.toLowerCase();
    return (ext && Object.hasOwn(CROP_TYPES, ext)) ? CROP_TYPES[ext] : null;
}

/* A picture cut to crop ({ x, y, width, height } in its own pixels), as a file of the same name
   and format: the sprite endpoint has no crop of its own. The whole picture is read and the part drawn
   from it: asked of createImageBitmap itself, the part of a photo a phone stored turned (EXIF) came from
   that place in the file, not in the picture shown. Null when the browser cannot. */
export async function cropImageFile(source, crop, name, type) {
    if (!source || !crop || typeof document === 'undefined' || typeof globalThis.createImageBitmap !== 'function') return null;
    const bitmap = await globalThis.createImageBitmap(source);
    const canvas = document.createElement('canvas');
    canvas.width = crop.width;
    canvas.height = crop.height;
    const pen = canvas.getContext('2d');
    if (!pen) { bitmap.close?.(); return null; }
    pen.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
    bitmap.close?.();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.92));
    return blob ? new File([blob], name, { type }) : null;
}

// Pixel size read from the file, or null if undecodable.
export async function imageSize(file) {
    try {
        if (typeof globalThis.createImageBitmap === 'function') {
            const bitmap = await globalThis.createImageBitmap(file);
            const size = { width: bitmap.width, height: bitmap.height };
            bitmap.close?.();
            if (size.width > 0 && size.height > 0) return size;
        }
    } catch { /* falls through to the element */ }
    if (typeof globalThis.Image !== 'function' || typeof URL?.createObjectURL !== 'function') return null;
    const url = URL.createObjectURL(file);
    try {
        return await new Promise(resolve => {
            const img = new globalThis.Image();
            img.onload = () => resolve(img.naturalWidth > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null);
            img.onerror = () => resolve(null);
            img.src = url;
        });
    } finally { URL.revokeObjectURL(url); }
}

/* Puts a version's bound asset onto the avatar file. Never throws (callers run it with void), so
   a picture that fails to move cannot undo a version apply. Answers skipped, an error code or
   ok; every answer past the backup step carries backup. onBackup is waited for: the original's backup is on
   record before its file is written over. onWritten runs inside the queue turn, right after the upload, so
   the next queued write already reads the new avatarWritten. */
export async function applyBoundImage({ ctx, root, persona, avatarId, label, exact = false, crop, force, known, now, onBackup, onWriting, onWritten }) {
    if (!label) return { skipped: 'none' };
    // Keyed on label and crop: the same picture framed anew is written again. The latest request
    // is asked first: a second tap while this picture uploads is the same write.
    const wanted = writtenKey(label, crop);
    const pending = latestAny.get(avatarId);
    if (!force && (pending ? pending.key === wanted : persona?.avatarWritten === wanted)) return { skipped: 'same' };
    const ticket = claimWrite(avatarId, wanted);
    return queueImageWrite(async () => {
        let backup = null;
        try {
            // A later version write came in while this one waited, so it decides the picture.
            if (latestVersion.get(avatarId) !== ticket) return { skipped: 'superseded' };
            // Read at its turn, not at the tap: a quick back-and-forth ends where it started.
            if (!force && persona?.avatarWritten === wanted) return { skipped: 'same' };
            const key = resolveFolderKey(root, avatarId);
            // known: the manager's listing when current, saving a round trip.
            let list = Array.isArray(known) ? known : null;
            if (!list) {
                try { list = await listAssets(ctx, key); } catch (e) {
                    return { error: 'listing', detail: String(e?.message ?? e) };
                }
            }
            const hit = findAsset(list, label, exact);
            if (!hit) return { error: 'missing', detail: label };

            /* Back up the current picture once, before the first overwrite, refusing the write
               if that fails. The record is returned for the caller, which owns the root. A record whose
               file is not in this folder came with another server's settings: nothing is kept here yet, unless
               the picture shown is one of ours already. */
            const recorded = persona?.avatarBackup;
            const kept = !!recorded && (!!persona.avatarWritten || !!findAsset(list, recorded.label, true));
            if (!kept && !backedUpThisSession.has(avatarId)) {
                backedUpThisSession.add(avatarId);
                /* A backup in the folder that is on no record: its save never landed, or another device made it. The
                   first of them holds the original, and the picture shown now is one put on since. The screen's
                   listing can be older than such a file. One from before this record began belongs to a record deleted
                   since: the picture shown now may be the user's own, which is written over with no copy left. So
                   too where the change log no longer tells when it began. */
                const fresh = known ? await listAssets(ctx, key).catch(() => list) : list;
                const begun = persona?.log?.find(line => RECORD_STARTS.has(line?.kind))?.at ?? Infinity;
                const left = fresh.map(item => item.label).filter(label => isBackupLabel(label) && backupTime(label) >= begun)
                    .sort((a, b) => backupTime(a) - backupTime(b))[0];
                if (left) {
                    backup = { label: left, source: 'original' };
                } else {
                    const captured = await captureAvatarFile(ctx, avatarId, now);
                    if (!captured) { backedUpThisSession.delete(avatarId); return { error: 'backup', detail: STRINGS.manager.framingLoadFailed }; }
                    try {
                        // Saved at once, so the claimed key survives a later failure on this path.
                        const folder = claimFolderKey(root, avatarId, ctx?.saveSettingsDebounced);
                        await uploadAsset(ctx, folder, captured.file);
                    } catch (e) {
                        backedUpThisSession.delete(avatarId);
                        return { error: 'backup', detail: String(e?.message ?? e) };
                    }
                    backup = { label: captured.label, source: captured.source };
                }
                await onBackup?.(backup);
            }

            // From here the backup is on the server and must be recorded whatever happens.
            const file = await fetchAssetFile(hit.path, label);
            if (!file) return { error: 'fetch', detail: label, backup };
            // A framed picture that cannot be measured is not written whole instead.
            let cropPx = null;
            if (validCrop(crop)) {
                const size = await imageSize(file);
                // Refit to this file: a same-name replacement of another shape keeps centre and zoom.
                const fitted = size ? cropFromView(size.width, size.height, viewFromCrop(size.width, size.height, crop)) : null;
                cropPx = fitted ? cropPixels(fitted, size.width, size.height) : null;
                if (!cropPx) return { error: 'decode', detail: label, backup };
            }
            onWriting?.();
            const wrote = await uploadPersonaAvatar(ctx, avatarId, file, cropPx);
            if (!wrote.ok) return { error: 'upload', detail: wrote.detail, backup };
            onWritten?.();
            return { ok: true, backup };
        } catch (e) {
            // A backup already on the server is reported even here, or it would go unrecorded.
            return { error: 'upload', detail: String(e?.message ?? e), backup };
        } finally {
            releaseWrite(avatarId, ticket);
        }
    });
}

const MACROS = ['persona_assets', 'persona_asset_prompt'];

// The active version's selection of the folder (null = all files). Both macros read this; a
// throw here would happen inside SillyTavern's prompt building.
function activeAssetNames(s) {
    const names = withoutBackups(s.assetNames);
    const version = findVersion(s.persona, s.persona?.activeVersionId);
    const selection = version?.assetSelection;
    if (!Array.isArray(selection)) return names;
    const chosen = selectedNames(selection, s.assetNames, version.assetSelectionExact === true);
    return names.filter(name => chosen.has(name));
}

// What {{persona_assets}} prints for this state.
function assetListText(s) {
    return s?.settings.injectAssetMacros ? activeAssetNames(s).join(', ') : '';
}

export function registerAssetMacros(ctx, getState) {
    let filling = false;
    if (typeof ctx.registerMacro !== 'function') return;
    // Registered even when injection is off, so raw macro text never reaches a prompt.
    ctx.registerMacro('persona_assets', () => assetListText(getState()));
    ctx.registerMacro('persona_asset_prompt', () => {
        // Asked for again by the filling below, which reads every card field, one holding this macro too.
        if (filling) return '';
        const s = getState();
        const names = assetListText(s);
        // A version excluding every file gets no block, not a template with an empty list.
        if (!names) return '';
        // A macro's result is not read for macros again, so {{user}} and the like are filled in here.
        let text = s.settings.assetPromptTemplate;
        filling = true;
        try { text = String(ctx.substituteParams?.(text) ?? text); } finally { filling = false; }
        // A function replacement keeps $ sequences literal.
        return text.replace(/\{\{persona_assets\}\}/g, () => names);
    });
}

export function unregisterAssetMacros(ctx) {
    if (typeof ctx.unregisterMacro !== 'function') return;
    for (const name of MACROS) ctx.unregisterMacro(name);
}

// Persona avatars: SillyTavern's own persona picture, drawn everywhere for the persona.

/* Drops the browser's cached copy, as SillyTavern does after its own upload; bounded, so a slow
   server cannot hold up the repaint. */
const BUST_TIMEOUT_MS = 3000;

async function bustPersonaImage(ctx, avatarId) {
    const { full, raw, thumb } = avatarUrls(ctx, avatarId);
    const urls = [...new Set([thumb, full, raw].filter(Boolean))];
    const reloads = urls.map(url => {
        try { return fetch(url, { cache: 'reload' }).catch(() => undefined); } catch { return Promise.resolve(); }
    });
    await Promise.race([
        Promise.all(reloads),
        new Promise(resolve => setTimeout(resolve, BUST_TIMEOUT_MS)),
    ]);
}

/* Posts to the endpoint SillyTavern's persona screen uses. crop is the query its crop dialog
   sends: whole pixels, with want_resize following never_resize_avatars. */
async function uploadPersonaAvatar(ctx, avatarId, file, crop) {
    // Deleted while the picture was being prepared: the upload would make the file again, and
    // SillyTavern list it as a persona without a name.
    const personas = ctx?.powerUserSettings?.personas;
    if (personas && !Object.hasOwn(personas, avatarId)) {
        return { ok: false, detail: STRINGS.manager.refusalUnknownPersona };
    }
    const body = new FormData();
    // An empty overwrite_name would create a persona instead of replacing one.
    body.append('avatar', file);
    body.append('overwrite_name', avatarId);
    let res;
    try {
        const query = crop
            ? `?crop=${encodeURIComponent(JSON.stringify({ ...crop, want_resize: !ctx?.powerUserSettings?.never_resize_avatars }))}`
            : '';
        res = await fetch(`/api/avatars/upload${query}`, {
            method: 'POST',
            headers: formHeaders(ctx),
            cache: 'no-cache',
            body,
            signal: timeLimit(UPLOAD_TIMEOUT_MS),
        });
    } catch (e) {
        return { ok: false, detail: String(e?.message ?? e) };
    }
    if (!res.ok || !await tookIt(res)) return { ok: false, status: res.status, detail: `HTTP ${res.status}` };
    await bustPersonaImage(ctx, avatarId);
    return { ok: true };
}

// Hands the file to SillyTavern's own uploader. Returns the id of whatever is missing, or null.
export function feedPersonaImage(doc, avatarId, file) {
    const overwrite = doc?.getElementById?.('avatar_upload_overwrite');
    const input = doc?.getElementById?.('avatar_upload_file');
    if (!overwrite) return 'avatar_upload_overwrite';
    if (!input) return 'avatar_upload_file';
    if (typeof DataTransfer !== 'function') return 'DataTransfer';
    overwrite.value = avatarId;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return null;
}
