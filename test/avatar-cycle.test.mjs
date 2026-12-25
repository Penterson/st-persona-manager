// Message avatars: which picture each new message of a persona shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CYCLE_MODES, OWN_PICTURE, CHAT_METADATA_KEY, normalizeCycle, cycleIsSet, cycleCandidates, pickRandom,
    shuffled, nextShuffled, chatPick, keptChatKey, keepChatKey, pictureForMessage,
} from '../modules/avatar-cycle.js';
import { isEmptyPersona } from '../modules/store.js';

// A repeatable random source.
const seeded = seed => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
};
const PATHS = new Map([['walk', '/characters/p/walk.png'], ['sit', '/characters/p/sit.png'], ['run', '/characters/p/run.png']]);
const OWN = '/thumbnail?type=persona&file=a.png';

test('a stored cycle reads back in a known shape', () => {
    assert.deepEqual(normalizeCycle(null), { mode: 'off', files: [], withAvatar: false });
    // deck, deckAt: where a shuffle stood, as builds before 0.6.2 stored it.
    assert.deepEqual(normalizeCycle({ mode: 'spin', files: ['a', 'a', 3, ''], withAvatar: 'yes', deck: ['a', 1], deckAt: 9 }),
        { mode: 'off', files: ['a'], withAvatar: false });
    assert.deepEqual([...CYCLE_MODES], ['off', 'random', 'shuffle', 'chat']);
    assert.equal(cycleIsSet(undefined), false);
    assert.equal(cycleIsSet({ mode: 'off', files: ['walk'] }), true);
    assert.equal(cycleIsSet({ mode: 'random' }), true);
});

test('the candidates are the chosen pictures the folder still lists, then the own picture', () => {
    const cycle = normalizeCycle({ mode: 'random', files: ['sit', 'gone', 'walk'], withAvatar: true });
    assert.deepEqual(cycleCandidates(cycle, PATHS, OWN), [
        { key: 'sit', url: '/characters/p/sit.png' },
        { key: 'walk', url: '/characters/p/walk.png' },
        { key: OWN_PICTURE, url: OWN },
    ]);
    assert.deepEqual(cycleCandidates(normalizeCycle({ files: ['walk'] }), undefined, OWN), []);
});

test('a random pick stays inside the candidates', () => {
    const candidates = cycleCandidates(normalizeCycle({ files: ['walk', 'sit', 'run'] }), PATHS, OWN);
    assert.equal(pickRandom(candidates, () => 0).key, 'walk');
    assert.equal(pickRandom(candidates, () => 0.9999).key, 'run');
    assert.equal(pickRandom([], () => 0), null);
    assert.deepEqual(shuffled(['a', 'b', 'c'], seeded(7)).sort(), ['a', 'b', 'c']);
});

test('a shuffle shows every candidate once per round and never repeats across a round\'s edge', () => {
    const random = seeded(42);
    const candidates = cycleCandidates(normalizeCycle({ mode: 'shuffle', files: ['walk', 'sit', 'run'] }), PATHS, OWN);
    const shown = [];
    let round;
    for (let i = 0; i < 30; i++) {
        const next = nextShuffled(round, candidates, random);
        shown.push(next.pick.key);
        round = next.round;
    }
    for (let nth = 0; nth < 10; nth++) {
        assert.deepEqual(shown.slice(nth * 3, nth * 3 + 3).sort(), ['run', 'sit', 'walk'], `round ${nth}`);
    }
    for (let i = 1; i < shown.length; i++) assert.notEqual(shown[i], shown[i - 1], `message ${i}`);
});

test('a shuffle deals anew when the candidates change', () => {
    const more = cycleCandidates(normalizeCycle({ files: ['walk', 'sit', 'run'] }), PATHS, OWN);
    const { round } = nextShuffled({ order: ['walk', 'sit'], at: 1 }, more, seeded(3));
    assert.deepEqual([...round.order].sort(), ['run', 'sit', 'walk']);
    assert.equal(round.at, 1);
    // The last picture shown (walk) does not open the new round.
    assert.notEqual(round.order[0], 'walk');
});

test('a chat keeps its picture until asked for another', () => {
    const candidates = cycleCandidates(normalizeCycle({ files: ['walk', 'sit'] }), PATHS, OWN);
    assert.deepEqual(chatPick('sit', candidates, () => 0), { pick: candidates[1], fresh: false });
    assert.equal(chatPick('gone', candidates, () => 0).fresh, true);
    // On request a different one, never the one shown.
    for (let i = 0; i < 10; i++) assert.equal(chatPick(undefined, candidates, seeded(i + 1), 'sit').pick.key, 'walk');
    const meta = {};
    assert.equal(keptChatKey(meta, 'a.png'), undefined);
    assert.equal(keepChatKey(meta, 'a.png', 'walk'), true);
    assert.deepEqual(meta, { [CHAT_METADATA_KEY]: { avatarCycle: { 'a.png': 'walk' } } });
    assert.equal(keptChatKey(meta, 'a.png'), 'walk');
    assert.equal(keepChatKey(null, 'a.png', 'walk'), false);
    // A stray value under the key is replaced, not written into.
    const stray = { [CHAT_METADATA_KEY]: 'x' };
    keepChatKey(stray, 'a.png', OWN_PICTURE);
    assert.equal(keptChatKey(stray, 'a.png'), OWN_PICTURE);
});

test('the picture for a message follows the way chosen', () => {
    const base = { paths: PATHS, ownUrl: OWN, avatar: 'a.png' };
    assert.equal(pictureForMessage({ mode: 'off', files: ['walk'] }, base), null);
    assert.equal(pictureForMessage({ mode: 'random', files: ['gone'] }, base), null);
    assert.deepEqual(pictureForMessage({ mode: 'random', files: ['sit'] }, { ...base, random: () => 0 }), { url: '/characters/p/sit.png' });
    const dealt = pictureForMessage({ mode: 'shuffle', files: ['sit', 'walk'] }, { ...base, random: () => 0 });
    assert.equal(dealt.round.at, 1);
    const [first, second] = [dealt.url, pictureForMessage({ mode: 'shuffle', files: ['sit', 'walk'] }, { ...base, round: dealt.round }).url];
    assert.deepEqual([first, second].sort(), ['/characters/p/sit.png', '/characters/p/walk.png']);
    const meta = {};
    const fresh = pictureForMessage({ mode: 'chat', files: ['walk'], withAvatar: true }, { ...base, chatMetadata: meta, random: () => 0.99 });
    assert.deepEqual(fresh, { url: OWN, chatKey: OWN_PICTURE });
    keepChatKey(meta, 'a.png', 'walk');
    assert.deepEqual(pictureForMessage({ mode: 'chat', files: ['walk'], withAvatar: true }, { ...base, chatMetadata: meta }), { url: '/characters/p/walk.png' });
});

test('a persona whose only content is a message avatar setting is not pruned', () => {
    assert.equal(isEmptyPersona({ sections: [], variants: {}, avatarCycle: { mode: 'random' } }), false);
    assert.equal(isEmptyPersona({ sections: [], variants: {}, avatarCycle: { mode: 'off' } }), true);
});
