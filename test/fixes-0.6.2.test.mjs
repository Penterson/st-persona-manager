// What 0.6.2 fixed and added in the data layer; the screens' half is in test/browser/smoke.mjs (release062).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personaMatch, textContains, contextLanguage, detectLanguage } from '../modules/search-pure.js';
import {
    completeCombo, comboToKeep, comboApplicable, comboIsOn, peekCombo, clearCombo, rememberCombo, restoreCombo, withLeftOut, LEFT_OUT, nameClash,
} from '../modules/quickbar-pure.js';
import { keepChatCombo, keptChatCombo, linkOnly, linkTargets, linkedCharacters } from '../modules/version-link.js';
import {
    putDraft, peekDraft, dropDraft, clearDrafts, draftKey, storeDrafts, loadDrafts, leaveDrafts, takeFullDrafts, draftSaved, draftsSent, nextChoiceName, versionSummaryLine, differingItems,
    armUndo, peekUndo, clearUndo, undoShape, buildReplaceBlocks, keepOwnName,
} from '../modules/manager-pure.js';
import { takeBackDelete } from '../modules/quickbar.js';
import { setContextProvider, resetState, getRoot, refresh, putOnMatchingVersion, autoAbsorbOutside, onWritten } from '../modules/state.js';
import { compose, markComposed, holdImportedAbsorb, joinedText, planAbsorb, splitFullText } from '../modules/compose.js';
import { planResplit, applyResplit } from '../modules/classify.js';
import { saveChatNow, noteChatKnown, noteChatEvent, doubtChat, onChatUnsaved, askAhead } from '../modules/ctx.js';
import { syncGreetingInContext } from '../modules/greeting.js';
import { senderOf, lastSender, chosenBySillyTavern, usualPersona, asksWhich } from '../modules/persona-lock.js';
import { applyBoundImage, exactSelection, resetAssetProbes, uploadAsset } from '../modules/assets.js';

const AVATAR = 'me.png';
const choice = (id, text, label = id) => ({ id, label, text });

function world(persona, text) {
    resetState();
    if (text === undefined) markComposed(persona, compose(persona).text);
    const held = text ?? compose(persona).text;
    const pu = { personas: { [AVATAR]: 'Me' }, persona_descriptions: { [AVATAR]: { description: held } }, persona_description: held };
    const ctx = {
        name1: 'Me', powerUserSettings: pu, saveSettingsDebounced() {}, eventSource: { emit() {} }, event_types: {},
        extensionSettings: { 'persona-manager': { schemaVersion: 3, personas: { [AVATAR]: persona }, labels: [], settings: {} } },
    };
    setContextProvider(() => ctx);
    refresh();
    return { type(value) { pu.persona_descriptions[AVATAR].description = value; pu.persona_description = value; refresh(); return autoAbsorbOutside(); }, live: () => getRoot().personas[AVATAR] };
}

/* Search */

test('a syllable with an initial is looked for as typed in a long text, not as two initials', () => {
    const prose = '왕국의 기사단에서 가장 어린 부단장. 은빛 갑옷을 입고 장검을 쓰며, 다친 동물을 보면 그냥 지나치지 못한다.';
    // ㄱ then ㅊ stands in the prose (그냥 지나치지 has it apart, 갑옷을 입고 장검 has ㄱㅈ), 김 does not.
    assert.equal(textContains('그 친구', '김ㅊ'), false);
    assert.equal(personaMatch('김ㅊ', { name: 'Rowan', description: `${prose} 그 친구.` }), null);
    assert.equal(personaMatch('김ㅊ', { name: 'Rowan', description: `${prose} 김철수의 친구.` })?.why.field, 'description');
    // Initials alone go on reading an item's text, and a name is still found by syllable and initial.
    assert.equal(textContains('그 친구', 'ㄱㅊ'), true);
    assert.ok(personaMatch('김ㅊ', { name: '김철수' })?.rank > 0);
    // Whatever the place of the syllable in the query, and past places that only look like it.
    assert.equal(textContains('서울 서쪽 서준의 방', '서준'), true);
    assert.equal(textContains('서울 서쪽 방', '서준'), false);
    assert.equal(textContains('나무 아래 최서준', 'ㅊ서준'), true);
});

/* A chat's own combination */

const twoItems = () => ({
    sections: [{ id: 'a', name: '외모' }, { id: 'b', name: '성격' }],
    variants: { a: [choice('a1', '검은 머리')], b: [choice('b1', '조용함'), choice('n', '', '미사용')] },
    activePicks: { a: 'a1', b: 'n' }, activeVersionId: null, versions: [], log: [], history: {}, headingFormat: 'markdown',
});

test('an item left out in a chat stays left out there after its 미사용 choice was written on in another', () => {
    const persona = twoItems();
    const kept = comboToKeep(persona);
    assert.deepEqual(kept.picks, { a: 'a1', b: LEFT_OUT });
    // Opened again with nothing changed: the same choice, and the combination counts as the one on.
    assert.deepEqual(completeCombo(persona, kept).picks, { a: 'a1', b: 'n' });
    assert.ok(comboIsOn(persona, completeCombo(persona, kept)));
    // Written on in another chat, where a version left it out too and got a blank choice of its own.
    Object.assign(persona.variants.b[1], { text: '활발함', label: '새 선택지' });
    persona.variants.b.push(choice('m', '', '미사용'));
    assert.deepEqual(completeCombo(persona, kept).picks, { a: 'a1', b: 'm' });
    // With no blank choice left the mark stays, for the caller to make one.
    persona.variants.b.pop();
    assert.equal(completeCombo(persona, kept).picks.b, LEFT_OUT);
    assert.equal(comboApplicable(persona, completeCombo(persona, kept)), false);
    // As it goes into the chat's file and back.
    const file = {};
    assert.equal(keepChatCombo(file, AVATAR, kept), true);
    assert.deepEqual(keptChatCombo(file, AVATAR), { picks: { a: 'a1', b: LEFT_OUT }, versionId: null });
    assert.equal(keepChatCombo(file, AVATAR, kept), false, 'kept already');
});

test('an edit taken in from the box is told of, so a chat keeps an item typed back in', () => {
    const persona = twoItems();
    const w = world(persona);
    const told = [];
    onWritten((avatar, record) => told.push([avatar, record.activePicks.b, record.variants.b.find(entry => entry.id === record.activePicks.b).text]));
    try {
        assert.equal(w.type('## 외모\n검은 머리\n\n## 성격\n활발함').ok, true);
        assert.deepEqual(told, [[AVATAR, 'n', '활발함']]);
    } finally { onWritten(null); }
});

test('a version put on for a text brought back keeps an unsaved combination within reach', () => {
    clearCombo();
    const persona = {
        ...twoItems(), headingFormat: 'none', sections: [{ id: 'a', name: '전문', untitled: true }],
        variants: { a: [choice('day', '낮'), choice('night', '밤'), choice('own', '내가 고친 글')] },
        versions: [{ id: 'V', name: '낮', picks: { a: 'day' } }, { id: 'W', name: '밤', picks: { a: 'night' } }],
        activeVersionId: 'V', activePicks: { a: 'own' },
    };
    markComposed(persona, '내가 고친 글');
    const w = world(persona, '밤');
    putOnMatchingVersion();
    assert.equal(w.live().activeVersionId, 'W');
    assert.deepEqual(peekCombo(AVATAR)?.picks, { a: 'own' });
    clearCombo();
});

test('[직전 구성 복원] leaves out what was left out in that combination, whatever was written into its choice since', () => {
    clearCombo();
    const persona = twoItems();
    persona.versions = [{ id: 'V', name: '평소', picks: { a: 'a1', b: 'b1' } }];
    rememberCombo(AVATAR, persona);
    assert.deepEqual(peekCombo(AVATAR).picks, { a: 'a1', b: LEFT_OUT });
    Object.assign(persona, { activeVersionId: 'V', activePicks: { a: 'a1', b: 'b1' } });
    // No choice stands for it now: one is made, and only for the item the mark is on.
    Object.assign(persona.variants.b[1], { text: '활발함', label: '새 선택지' });
    assert.equal(restoreCombo(persona, peekCombo(AVATAR), () => true, () => 'made'), true);
    assert.deepEqual(persona.activePicks, { a: 'a1', b: 'made' });
    assert.deepEqual(persona.variants.b.at(-1), { ...persona.variants.b.at(-1), id: 'made', label: '미사용', text: '' });
    assert.equal(compose(persona).text, '## 외모\n검은 머리');
    assert.equal(peekCombo(AVATAR), null);
    assert.equal(persona.variants.a.length, 1);
    // One that stands for it already is taken as it is.
    assert.equal(withLeftOut(persona, { picks: { b: LEFT_OUT } }, () => 'other').picks.b, 'made');
    assert.equal(persona.variants.b.length, 3);
});

test('after a settings import a persona whose text is another version\'s waits for the user, over a switch too', () => {
    const persona = {
        ...twoItems(), headingFormat: 'none', sections: [{ id: 'a', name: '전문', untitled: true }],
        variants: { a: [choice('day', '낮'), choice('night', '밤')] },
        versions: [{ id: 'V', name: '낮', picks: { a: 'day' } }, { id: 'W', name: '밤', picks: { a: 'night' } }],
        activeVersionId: 'W', activePicks: { a: 'night' },
    };
    markComposed(persona, '밤');
    const w = world(persona, '낮');
    assert.equal(holdImportedAbsorb(getRoot(), { [AVATAR]: { description: '낮' } }), 1);
    putOnMatchingVersion();
    assert.equal(w.live().activeVersionId, 'W');
    // Another text is none the import left to settle.
    delete w.live().absorbHoldSig;
    putOnMatchingVersion();
    assert.equal(w.live().activeVersionId, 'V');
});

test('제목별 분류 into the choice of an item left out gives it the name of a written one', () => {
    let made = 0;
    const persona = {
        sections: [{ id: 'all', name: '전문', untitled: true }, { id: 'look', name: '외모' }],
        variants: { all: [choice('t', '조용한 학생\n\n외모:\n검은 머리', '기본')], look: [choice('l1', '짧은 머리', '기본'), choice('l2', '', '미사용')] },
        activePicks: { all: 't', look: 'l2' }, activeVersionId: null, versions: [], history: {}, log: [], headingFormat: 'plain',
    };
    applyResplit(persona, planResplit(persona), () => `m${++made}`, 5, 'plain', () => {});
    assert.deepEqual(persona.variants.look.map(entry => [entry.label, entry.text]), [['기본', '짧은 머리'], ['새 선택지', '검은 머리']]);
});

/* A chat that went on somewhere else */

test('a page left open does not write its older chat over messages written elsewhere', async () => {
    const real = { fetch: globalThis.fetch, now: Date.now };
    const message = (mes, is_user = false) => ({ mes, name: 'x', is_user });
    let clock = 1000000;
    let stored = [];
    const asked = [];
    let saves = 0;
    let told = 0;
    const ctx = {
        chatId: 'c1', characterId: '0', characters: [{ name: 'Char', avatar: 'char.png', chat: 'c1' }], chat: [message('안녕'), message('하나', true), message('답')],
        isGenerating: () => false, getRequestHeaders: () => ({}), saveMetadata: async () => { saves += 1; }, saveMetadataDebounced() {},
    };
    Date.now = () => clock;
    globalThis.fetch = async (url, options) => { asked.push([url, JSON.parse(options.body).file_name ?? JSON.parse(options.body).id]); return new Response(JSON.stringify([{ chat_metadata: {} }, ...stored]), { status: 200 }); };
    globalThis.SillyTavern = { getContext: () => ({ ...ctx }) };
    onChatUnsaved(why => { assert.equal(why, 'behind'); told += 1; });
    const save = async () => { saveChatNow(globalThis.SillyTavern.getContext()); await new Promise(resolve => setTimeout(resolve, 20)); return [asked.splice(0).length, saves, told]; };
    try {
        // Sent to a moment ago: saved without a question.
        noteChatKnown();
        assert.deepEqual(await save(), [0, 1, 0]);
        // Idle since: the same chat on the server is saved over, one gone on or changed elsewhere is not.
        stored = [...ctx.chat];
        clock += 61000;
        assert.deepEqual(await save(), [1, 2, 0]);
        clock += 61000;
        stored = [...ctx.chat, message('폰에서 보냄')];
        assert.deepEqual(await save(), [1, 2, 1]);
        stored = [message('안녕'), message('하나', true), message('다시 받은 답')];
        assert.deepEqual(await save(), [1, 2, 2]);
        // An earlier message corrected there, and the last ones deleted there with another written since.
        stored = [message('안녕'), message('폰에서 고친 하나', true), message('답')];
        assert.deepEqual(await save(), [1, 2, 3]);
        stored = [message('안녕'), message('폰에서 새로 쓴 글', true)];
        assert.deepEqual(await save(), [1, 2, 4]);
        // The beginning of this page's chat is the page's own to bring up to date, as are greetings changed here.
        stored = [message('안녕'), message('하나', true)];
        assert.deepEqual(await save(), [1, 3, 4]);
        clock += 61000;
        ctx.chat = [message('안녕, 로완'), message('어서 와, 로완')];
        stored = [message('안녕'), message('어서 와')];
        assert.deepEqual(await save(), [1, 4, 4]);
        // A reply taken off to be made anew, and none came: it is still in the file, and stays there, without a word.
        ctx.chat = [message('안녕'), message('하나', true)];
        stored = [...ctx.chat, message('앞의 답')];
        noteChatEvent('MESSAGE_DELETED');
        for (const later of [0, 61000]) {
            clock += later;
            assert.deepEqual(await save(), [1, 4, 4]);
        }
        // Sent on since, the chat is the page's again.
        ctx.chat.push(message('둘', true));
        noteChatEvent('MESSAGE_SENT');
        assert.deepEqual(await save(), [0, 5, 4]);
        // One deleted by hand, which SillyTavern has saved; then the chat goes on elsewhere, and that is said again.
        ctx.chat.pop();
        stored = [...ctx.chat];
        noteChatEvent('MESSAGE_DELETED');
        assert.deepEqual(await save(), [1, 6, 4]);
        clock += 61000;
        stored = [...ctx.chat, message('폰에서 셋', true)];
        assert.deepEqual(await save(), [1, 6, 5]);
        stored = [...ctx.chat];
        // A group's file has an address of its own, and a server that does not answer holds nothing back.
        clock += 61000;
        Object.assign(ctx, { groupId: 'g1', chatId: 'g1 - c' });
        saveChatNow(globalThis.SillyTavern.getContext());
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.deepEqual(asked.splice(0), [['/api/chats/group/get', 'g1 - c']]);
        clock += 61000;
        globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
        assert.deepEqual(await save(), [0, 8, 5]);
    } finally {
        globalThis.fetch = real.fetch;
        Date.now = real.now;
        onChatUnsaved(null);
        noteChatKnown();
        delete globalThis.SillyTavern;
    }
});

test('the question before a chat is saved is asked as a screen opens, and a change left behind in another chat is told', async () => {
    const real = globalThis.fetch;
    const answers = [];
    let asked = 0;
    const saved = [];
    const told = [];
    const ctx = {
        chatId: 'c1', characterId: '0', characters: [{ name: 'Char', avatar: 'char.png' }], chat: [{ mes: '하나', is_user: true }],
        isGenerating: () => false, getRequestHeaders: () => ({}), saveMetadata: async () => { saved.push(ctx.chatId); }, saveMetadataDebounced() {},
    };
    globalThis.fetch = () => { asked += 1; return new Promise(resolve => answers.push(() => resolve(new Response(JSON.stringify([{ mes: '하나' }]), { status: 200 })))); };
    globalThis.SillyTavern = { getContext: () => ({ ...ctx }) };
    onChatUnsaved(why => told.push(why));
    const settle = () => new Promise(resolve => setTimeout(resolve, 20));
    try {
        // Nothing to save yet: only the answer is there when a version is put on.
        doubtChat();
        askAhead();
        askAhead();
        answers.shift()();
        await settle();
        assert.deepEqual([asked, saved.splice(0)], [1, []]);
        saveChatNow(globalThis.SillyTavern.getContext());
        await settle();
        assert.deepEqual([asked, saved.splice(0), told], [1, ['c1'], []]);
        // Changed before the answer: saved with it.
        doubtChat();
        askAhead();
        saveChatNow(globalThis.SillyTavern.getContext());
        answers.shift()();
        await settle();
        assert.deepEqual([asked, saved.splice(0), told], [2, ['c1'], []]);
        // And with another chat open by then: told, and that one's file left alone.
        for (const first of [askAhead, () => {}]) {
            doubtChat();
            first();
            saveChatNow(globalThis.SillyTavern.getContext());
            ctx.chatId = 'c2';
            answers.shift()();
            await settle();
            assert.deepEqual([saved.splice(0), told.splice(0)], [[], ['left']]);
            ctx.chatId = 'c1';
        }
        // Behind, with nothing changed: that is said when something is.
        doubtChat();
        ctx.chat = [{ mes: '둘', is_user: true }];
        askAhead();
        answers.shift()();
        await settle();
        assert.deepEqual(told, []);
        // A chat just heard from is not asked about.
        noteChatKnown();
        askAhead();
        assert.equal(asked, 5);
    } finally {
        globalThis.fetch = real;
        onChatUnsaved(null);
        noteChatKnown();
        delete globalThis.SillyTavern;
    }
});

test('while a reply is on its way the chat is neither compared nor saved, and once after it', async () => {
    const real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout };
    let generating = true;
    let asked = 0;
    let saves = 0;
    const waits = [];
    const ctx = {
        chatId: 'c1', chat: [{ mes: '하나', is_user: true }], isGenerating: () => generating, getRequestHeaders: () => ({}),
        saveMetadata: async () => { saves += 1; }, saveMetadataDebounced() {},
    };
    globalThis.fetch = async () => { asked += 1; return new Response('[]', { status: 200 }); };
    globalThis.SillyTavern = { getContext: () => ({ ...ctx }) };
    const settle = () => new Promise(resolve => real.setTimeout(resolve, 10));
    globalThis.setTimeout = (run, ms) => (ms === 1000 ? waits.push(run) : real.setTimeout(run, ms));
    try {
        doubtChat();
        askAhead();
        saveChatNow(globalThis.SillyTavern.getContext());
        saveChatNow(globalThis.SillyTavern.getContext());
        waits.shift()();
        assert.deepEqual([asked, saves, waits.length], [0, 0, 1]);
        generating = false;
        noteChatKnown();
        waits.shift()();
        await settle();
        assert.deepEqual([asked, saves, waits.length], [0, 1, 0]);
    } finally {
        Object.assign(globalThis, real);
        delete globalThis.SillyTavern;
    }
});

test('a message sent while the chat was being saved goes into its file with a save of its own', async () => {
    const real = { now: globalThis.performance.now };
    let clock = 0;
    let took = 2500;
    let calls = 0;
    const chat = [{ mes: '안녕' }];
    let during = null;
    const ctx = {
        chatId: 'c1', chat, isGenerating: () => false, saveMetadataDebounced() {},
        saveMetadata: async () => { calls += 1; clock += took; during?.(); during = null; },
    };
    globalThis.performance.now = () => clock;
    globalThis.SillyTavern = { getContext: () => ({ ...ctx }) };
    const save = async () => { calls = 0; noteChatKnown(); saveChatNow(globalThis.SillyTavern.getContext()); await new Promise(resolve => setTimeout(resolve, 20)); return calls; };
    try {
        // SillyTavern's own save waits a second for this one and gives up without a word.
        during = () => { chat.push({ mes: '보낸 글', is_user: true }); };
        assert.equal(await save(), 2);
        // Nothing new, or a save quick enough for SillyTavern's to follow it: once.
        assert.equal(await save(), 1);
        took = 400;
        during = () => { chat.push({ mes: '하나 더', is_user: true }); };
        assert.equal(await save(), 1);
    } finally {
        globalThis.performance.now = real.now;
        delete globalThis.SillyTavern;
    }
});

/* Who a chat was last played with */

test('the persona of a chat\'s last message is read off its picture', () => {
    const personas = { '1-a.png': '유리', '2 b&c.png': '하나', 'c.png': '도현' };
    const records = { 'c.png': { assetFolderKey: 'persona_c' } };
    const of = stamp => senderOf(stamp, personas, records);
    assert.equal(of('/thumbnail?type=persona&file=1-a.png'), '1-a.png');
    assert.equal(of('/thumbnail?type=persona&file=2%20b%26c.png&t=5'), '2 b&c.png');
    assert.equal(of('User Avatars/1-a.png'), '1-a.png', 'an older build');
    assert.equal(of('/characters/persona_c/Walk.png?t=1'), 'c.png', 'a message avatar out of its asset folder');
    for (const stamp of ['/thumbnail?type=persona&file=gone.png', '/thumbnail?type=avatar&file=1-a.png', '/characters/other/Walk.png', '', undefined, '%E0%A4%A']) assert.equal(of(stamp), null, String(stamp));
    const chat = [{ is_user: true, force_avatar: '/thumbnail?type=persona&file=1-a.png' }, { mes: '답' }, { is_user: true, force_avatar: '/thumbnail?type=persona&file=c.png' }, { mes: '답' }];
    const ctx = { chat, powerUserSettings: { personas } };
    assert.equal(lastSender(ctx, records), 'c.png');
    // One deleted since is nobody, not the one before it.
    delete personas['c.png'];
    assert.equal(lastSender(ctx, records), null);
    assert.equal(lastSender({ chat: [{ mes: '안녕' }], powerUserSettings: { personas } }, records), null);
});

test('whom SillyTavern puts on by itself: by the chat\'s locks, on the home screen the default one', () => {
    const power = { personas: { 'a.png': 'A', 'b.png': 'B', 'c.png': 'C' }, default_persona: 'a.png', persona_descriptions: { 'b.png': { connections: [{ type: 'character', id: 'char.png' }] } } };
    const chat = { characterId: '0', characters: [{ avatar: 'char.png' }], chatId: 'x', chatMetadata: {}, powerUserSettings: power };
    assert.equal(chosenBySillyTavern(chat), 'b.png');
    assert.equal(chosenBySillyTavern({ ...chat, chatMetadata: { persona: 'c.png' } }), 'c.png');
    assert.equal(chosenBySillyTavern({ powerUserSettings: power, chatMetadata: {} }), 'a.png');
    assert.equal(chosenBySillyTavern({ powerUserSettings: { ...power, default_persona: null }, chatMetadata: {} }), null);
});

test('several personas on one character: SillyTavern asks with its setting on, and takes the first without', () => {
    const connections = [{ type: 'character', id: 'char.png' }];
    const power = { personas: { 'a.png': 'A', 'b.png': 'B' }, persona_descriptions: { 'a.png': { connections }, 'b.png': { connections }, 'gone.png': { connections } }, default_persona: 'b.png' };
    const ctx = { characterId: '0', characters: [{ avatar: 'char.png' }], powerUserSettings: power };
    assert.deepEqual([asksWhich(ctx), usualPersona(ctx)], [false, { avatar: 'a.png', type: 'character' }]);
    power.persona_allow_multi_connections = true;
    assert.deepEqual([asksWhich(ctx), usualPersona(ctx)], [true, null]);
    // One of them left: no question.
    delete power.personas['b.png'];
    assert.deepEqual([asksWhich(ctx), usualPersona(ctx)], [false, { avatar: 'a.png', type: 'character' }]);
});

/* The language of a chat, and a name in use there */

test('what nobody reads in a reply says nothing of its language, and a few Japanese words make no Korean text Japanese', () => {
    const korean = '어서 와. 오늘은 밖이 많이 추웠지? 따뜻한 차를 내올 테니 잠깐 앉아서 기다려.';
    const thought = 'The user is speaking Korean. Haru should greet them warmly, offer tea and keep the reply short and gentle. '.repeat(4);
    const reply = text => contextLanguage({ user: '안녕, 하루.', reply: text, card: 'Haru is a quiet innkeeper who lives by the sea.', name: 'Haru' });
    for (const text of [korean, `<thinking>${thought}</thinking>${korean}`, `<think>${thought}</think>${korean}`, `<!-- ${thought} -->${korean}`, `<style>.box { color: red; }</style>${korean}`]) assert.equal(reply(text), 'ko', text.slice(0, 20));
    // Stopped while still thinking, it says nothing either.
    assert.equal(reply(`<thinking>${thought}`), 'ko');
    assert.equal(detectLanguage(`${korean} おかえり、ちょっと待ってね。`), 'ko');
    assert.equal(detectLanguage('おかえり。今日は寒かったね。温かいお茶をいれるから、少し待っていて。'), 'ja');
});

test('the name a persona goes by is registered as its own language\'s, where that has none', () => {
    const persona = { names: { ko: '로완' } };
    assert.equal(keepOwnName(persona, 'Rowan'), 'en');
    assert.equal(keepOwnName(persona, 'Rowena'), null);
    assert.equal(keepOwnName(persona, '윤서'), null);
    assert.equal(keepOwnName(persona, '1234'), null);
    assert.deepEqual(persona.names, { ko: '로완', en: 'Rowan' });
});

test('a name is taken in a group by a member who has not spoken yet', () => {
    const ctx = { groupId: 'g1', groups: [{ id: 'g1', members: ['h.png'] }], characters: [{ avatar: 'h.png', name: 'Haru' }, { avatar: 's.png', name: 'Seraphine' }], name2: 'Group', chat: [] };
    assert.equal(nameClash(ctx, 'Haru'), 'Haru');
    assert.equal(nameClash(ctx, 'Seraphine'), null, 'no member');
    assert.equal(nameClash({ characterId: '1', characters: ctx.characters, name2: 'Seraphine', chat: [] }, 'Seraphine'), 'Seraphine');
});

test('a choice that is only yet to be written is kept by its id, and only 미사용 as left out', () => {
    const persona = { ...twoItems(), variants: { a: [choice('a1', '')], b: [choice('b1', '조용함'), choice('b2', '', '미사용')] }, activePicks: { a: 'a1', b: 'b2' }, versions: [], activeVersionId: null };
    assert.deepEqual(comboToKeep(persona).picks, { a: 'a1', b: LEFT_OUT });
    assert.equal(comboIsOn(persona, completeCombo(persona, comboToKeep(persona))), true);
});

/* The name in a greeting */

const greetingCtx = (card, mes, name1, more = {}) => ({
    name1, name2: 'Seraphine', characterId: '0', characters: [{ avatar: 's.png', first_mes: card }], chat: [{ mes }],
    updateMessageBlock() {}, saveMetadataDebounced() {}, ...more,
});

test('a greeting keeps up with a name nobody knows any more, and with one that begins like the new one', () => {
    // Renamed in an earlier session: in no list, but all else in the text is the card's.
    const old = greetingCtx('Hello, {{user}}. Come in, {{user}}.', 'Hello, Rowan. Come in, Rowan.', '로완');
    assert.equal(syncGreetingInContext(old, { narrow: [], broad: ['로완'] }), true);
    assert.equal(old.chat[0].mes, 'Hello, 로완. Come in, 로완.');
    // Not a name in both places, more than one line, or a text of the user's own: left alone.
    for (const mes of ['Hello, Rowan. Come in, stranger.', 'Hello, Rowan\nLee. Come in, Rowan\nLee.', 'Hi, Rowan. Come in, Rowan.']) {
        const own = greetingCtx('Hello, {{user}}. Come in, {{user}}.', mes, '로완');
        assert.equal(syncGreetingInContext(own, { narrow: [], broad: ['로완'] }), false, mes);
        assert.equal(own.chat[0].mes, mes);
    }
    // A word of the user's own in the name's place: SillyTavern marks a chat edited, and there only known names are followed.
    const own = greetingCtx('안녕, {{user}}.', '안녕, 선생님.', '로완', { chatMetadata: { tainted: true } });
    assert.equal(syncGreetingInContext(own, { narrow: [], broad: ['Rowan', '로완'] }), false);
    assert.equal(own.chat[0].mes, '안녕, 선생님.');
    own.chat[0].mes = '안녕, Rowan.';
    assert.equal(syncGreetingInContext(own, { narrow: [], broad: ['Rowan', '로완'] }), true);
    assert.equal(own.chat[0].mes, '안녕, 로완.');
    // Edited by hand, so a guess: the former name has the new one in it.
    const longer = greetingCtx('안녕, {{user}}.', '안녕, 윤서연. 오늘은 일찍 왔네.', '윤서');
    assert.equal(syncGreetingInContext(longer, { narrow: ['윤서연'], broad: ['윤서연', '윤서'] }), true);
    assert.equal(longer.chat[0].mes, '안녕, 윤서. 오늘은 일찍 왔네.');
});

test('an unanswered group chat greets the persona in use, each member by its own card', () => {
    const characters = [{ avatar: 's.png', first_mes: 'Hello, {{user}}.' }, { avatar: 'h.png', data: { first_mes: '안녕, {{user}}.', alternate_greetings: ['{{user}} 왔구나.'] } }];
    const chat = [
        { name: 'Seraphine', original_avatar: 's.png', mes: 'Hello, Extra.' }, { name: 'Haru', original_avatar: 'h.png', mes: 'Extra 왔구나.' },
        { name: 'Haru', original_avatar: 'gone.png', mes: '안녕, Extra.' },
    ];
    const ctx = { ...greetingCtx('', '', 'Rowan'), groupId: 'g1', characters, chat };
    assert.equal(syncGreetingInContext(ctx, { narrow: ['Extra'], broad: ['Extra', 'Rowan'] }), true);
    assert.deepEqual(chat.map(message => message.mes), ['Hello, Rowan.', 'Rowan 왔구나.', '안녕, Extra.']);
    // Answered, nothing is touched.
    chat.push({ is_user: true, mes: '왔어' });
    assert.equal(syncGreetingInContext({ ...ctx, name1: 'Extra' }, { narrow: [], broad: ['Rowan', 'Extra'] }), false);
});

/* Pictures and a server that does not do as asked */

const imageServer = answers => async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith('/api/sprites/get')) return new Response(JSON.stringify([{ label: 'a', path: '/characters/f/a.png' }]), { status: 200 });
    for (const [part, answer] of Object.entries(answers)) if (u.includes(part)) return answer(options);
    return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 });
};
const applyOnce = () => {
    const persona = { avatarBackup: null, avatarWritten: null, versions: [] };
    const ctx = { getRequestHeaders: () => ({}), getThumbnailUrl: () => '/thumbnail?type=persona&file=p.png', powerUserSettings: {} };
    return applyBoundImage({ ctx, root: { personas: { 'p.png': persona }, settings: {} }, persona, avatarId: 'p.png', label: 'a', crop: null, force: false, known: null, now: 3 });
};

test('an original that could not be read just now is not written over', async () => {
    const real = globalThis.fetch;
    const page = () => new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    const wrote = [];
    const upload = () => { wrote.push('avatar'); return new Response('{}', { status: 200 }); };
    try {
        for (const failing of [() => new Response('', { status: 500 }), () => { throw new TypeError('cut'); }, page]) {
            resetAssetProbes();
            globalThis.fetch = imageServer({ 'User%20Avatars': failing, 'User Avatars': failing, '/api/sprites/upload': () => new Response('{}', { status: 200 }), '/api/avatars/upload': upload });
            assert.equal((await applyOnce()).error, 'backup');
        }
        assert.deepEqual(wrote, []);
        // A file the server does not have: its thumbnail stands in, as before.
        resetAssetProbes();
        const none = () => new Response('', { status: 404 });
        globalThis.fetch = imageServer({ 'User%20Avatars': none, 'User Avatars': none, '/api/sprites/upload': () => new Response('{}', { status: 200 }), '/api/avatars/upload': upload });
        const result = await applyOnce();
        assert.deepEqual([result.ok, result.backup?.source, wrote], [true, 'thumbnail', ['avatar']]);
        // A login page in place of the answer took nothing.
        resetAssetProbes();
        globalThis.fetch = imageServer({ '/api/sprites/upload': () => new Response('{}', { status: 200 }), '/api/avatars/upload': page });
        assert.equal((await applyOnce()).error, 'upload');
        globalThis.fetch = imageServer({ '/api/sprites/upload': page });
        await assert.rejects(uploadAsset({ getRequestHeaders: () => ({}) }, 'f', new File(['x'], 'a.png')));
        // Before 1.13.2 SillyTavern said OK in a word.
        globalThis.fetch = imageServer({ '/api/sprites/upload': () => new Response('OK', { status: 200 }) });
        await uploadAsset({ getRequestHeaders: () => ({}) }, 'f', new File(['x'], 'a.png'));
    } finally {
        globalThis.fetch = real;
        resetAssetProbes();
    }
});

test('a selection made exact keeps the names no file answers to, and only those', () => {
    const all = ['Smile.png', 'smile-1', 'walk', 'walk-2'];
    assert.deepEqual(exactSelection(['walk', 'gone', 'SMILE-1'], all), ['smile-1', 'walk', 'gone']);
    assert.deepEqual(exactSelection(['walk'], ['walk-1', 'walk-2']), ['walk-1', 'walk-2']);
    assert.deepEqual(exactSelection(['walk'], ['walk-1', 'walk-2'], true), ['walk']);
});

/* Versions side by side */

test('a version\'s line begins with what few versions share, and two are compared by the items that differ', () => {
    const persona = {
        sections: [{ id: 'a', name: '외모' }, { id: 'b', name: '성격' }, { id: 'c', name: '배경' }],
        variants: {
            a: [choice('a1', '교복', '교복'), choice('a2', '운동복', '운동복')], b: [choice('b1', '조용함', '차분'), choice('b2', '', '미사용')],
            c: [choice('c1', '현대', '현대'), choice('c2', '현대', '도시')],
        },
        versions: [
            { id: 'v', name: '학교', picks: { a: 'a1', b: 'b1', c: 'c1' } }, { id: 'w', name: '체육', picks: { a: 'a1', b: 'b2', c: 'c1' } },
            { id: 'x', name: '도시', picks: { a: 'a1', b: 'b1', c: 'c2' } }, { id: 'y', name: '끊김', picks: { a: 'a1', b: 'gone', c: 'c1' } },
        ],
        activePicks: { a: 'a2', b: 'b1', c: 'c1' }, activeVersionId: 'v',
    };
    const [v, w, x, y] = persona.versions;
    assert.equal(versionSummaryLine(persona, w), '성격: 미사용 · 배경: 현대 · 외모: 교복');
    assert.equal(versionSummaryLine(persona, x), '배경: 도시 · 성격: 차분 · 외모: 교복');
    assert.match(versionSummaryLine(persona, y), /^성격: /, 'a choice deleted since comes first');
    // Against the combination in use, and against another version; the same text under another choice is no difference.
    assert.deepEqual(differingItems(persona, persona.activePicks, w.picks), [['외모: 운동복 → 교복', '운동복', '교복'], ['성격: 차분 → 미사용', '조용함', '']]);
    assert.deepEqual(differingItems(persona, v.picks, w.picks), [['성격: 차분 → 미사용', '조용함', '']]);
    assert.deepEqual(differingItems(persona, v.picks, x.picks), []);
});

/* Characters linked all at once */

test('a version is linked to exactly the characters chosen, and one held by another version moves', () => {
    const persona = { versions: [{ id: 'V', characters: ['a.png', 'b.png'] }, { id: 'W' }] };
    const [v, w] = persona.versions;
    assert.equal(linkOnly(persona, w, ['b.png', 'group:7']), true);
    assert.deepEqual([linkedCharacters(v), linkedCharacters(w)], [['a.png'], ['b.png', 'group:7']]);
    assert.equal(linkOnly(persona, w, ['group:7', 'b.png']), false, 'the same ones');
    assert.equal(linkOnly(persona, w, []), true);
    assert.equal(Object.hasOwn(w, 'characters'), false);
});

test('the characters to link stand by name after the open chat\'s, the groups among them', () => {
    const ctx = {
        characterId: '1', characters: [{ avatar: 'z.png', name: '하루' }, { avatar: 'm.png', name: '미카' }, { avatar: 'a.png', name: '가람' }],
        groups: [{ id: 7, name: '나들이' }], getThumbnailUrl: (type, file) => `${type}/${file}`,
    };
    assert.deepEqual(linkTargets(ctx).map(target => [target.key, target.group]), [['m.png', false], ['a.png', false], ['group:7', true], ['z.png', false]]);
    assert.equal(linkTargets(ctx)[0].image, 'avatar/m.png');
    assert.deepEqual(linkTargets({}), []);
});

/* Typing kept over a page load */

const fakeStorage = () => {
    const kept = new Map();
    return {
        kept, get length() { return kept.size; }, key: i => [...kept.keys()][i] ?? null,
        getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)); }, removeItem: key => { kept.delete(key); },
    };
};
const people = () => ({ [AVATAR]: { sections: [{ id: 's', name: '외모' }], variants: { s: [choice('v', '저장된 글'), choice('w', '다른 글')] } } });

test('a draft and what is being typed outlive the page, and only what is still unsaved comes back', () => {
    leaveDrafts();
    const storage = fakeStorage();
    putDraft(AVATAR, 's', 'v', '접어 둔 글');
    storeDrafts(storage, [{ key: draftKey(AVATAR, 's', 'w'), text: '치던 글' }], 1000);
    assert.equal(storage.length, 2);
    // The page goes; the next one reads them.
    leaveDrafts();
    assert.equal(peekDraft(AVATAR, 's', 'v'), null);
    assert.equal(loadDrafts(storage, people(), 2000), 2);
    assert.equal(peekDraft(AVATAR, 's', 'v'), '접어 둔 글');
    assert.equal(peekDraft(AVATAR, 's', 'w'), '치던 글');
    // Saved: the entry goes with the draft.
    dropDraft(AVATAR, 's', 'w');
    storeDrafts(storage, [], 3000);
    assert.deepEqual([...storage.kept.values()].map(value => JSON.parse(value).text), ['접어 둔 글']);
    // Saved on another page meanwhile, line ends aside: nothing to bring back.
    leaveDrafts();
    const saved = people();
    saved[AVATAR].variants.s[0].text = '접어 둔 글';
    assert.equal(loadDrafts(storage, saved, 4000), 0);
    assert.equal(storage.length, 0);
});

test('the full text keeps its typing beside the item\'s own, and a joined text that cannot be divided whole', () => {
    leaveDrafts();
    const storage = fakeStorage();
    const key = draftKey(AVATAR, 's', 'v');
    putDraft(AVATAR, 's', 'v', '항목에서 길게 쓴 글');
    storeDrafts(storage, [{ key, text: '전문에서 쓴 글', full: true }, { key: draftKey(AVATAR), text: '제목 줄이 없는 글', full: true }], 1);
    assert.equal(storage.length, 3);
    // Emptied there, the item's own stays.
    storeDrafts(storage, [{ key, text: '', full: true }, { key: draftKey(AVATAR), text: '제목 줄이 없는 글', full: true }], 2);
    assert.equal(storage.length, 2);
    storeDrafts(storage, [{ key, text: '전문에서 쓴 글', full: true }, { key: draftKey(AVATAR), text: '제목 줄이 없는 글', full: true }], 3);
    leaveDrafts();
    assert.equal(loadDrafts(storage, people(), 4), 3);
    assert.equal(peekDraft(AVATAR, 's', 'v'), '항목에서 길게 쓴 글');
    assert.equal(peekDraft(AVATAR), '제목 줄이 없는 글');
    // Saved, the item's own gives way to the full text's.
    dropDraft(AVATAR, 's', 'v');
    assert.equal(peekDraft(AVATAR, 's', 'v'), '전문에서 쓴 글');
    assert.deepEqual(takeFullDrafts(AVATAR, [{}, { sectionId: 's', variantId: 'v' }]), ['제목 줄이 없는 글', '전문에서 쓴 글']);
    // Typed on in the item's editor, the full text's is the item's own from there on.
    leaveDrafts();
    loadDrafts(storage, people(), 5);
    dropDraft(AVATAR, 's', 'v');
    putDraft(AVATAR, 's', 'v', '전문에서 쓴 글에 덧붙임');
    assert.deepEqual(takeFullDrafts(AVATAR, [{ sectionId: 's', variantId: 'v' }]), [null]);
    // A joined text of a persona not here waits like any other.
    leaveDrafts();
    assert.equal(loadDrafts(storage, {}, 6), 0);
    leaveDrafts();
});

test('the entry of a text just saved stays until the settings are on the server, one given up goes at once', () => {
    leaveDrafts();
    const storage = fakeStorage();
    const key = draftKey(AVATAR, 's', 'v');
    const kept = () => [...storage.kept.values()].map(value => JSON.parse(value).text);
    storeDrafts(storage, [{ key, text: '새로 쓴 글' }], 1000);
    // Typed on after the last pause, and saved at once: the text saved is the one kept.
    draftSaved(AVATAR, 's', 'v', '새로 쓴 글과 그 뒤', false, 2000);
    storeDrafts(storage, [], 2010);
    assert.deepEqual(kept(), ['새로 쓴 글과 그 뒤']);
    // Something else typed since and given up is not.
    storeDrafts(storage, [{ key, text: '시험 삼아 친 글' }], 2020);
    storeDrafts(storage, [], 2030);
    assert.deepEqual(kept(), ['새로 쓴 글과 그 뒤']);
    draftSaved(AVATAR, 's', 'v', '새로 쓴 글', false, 2040);
    storeDrafts(storage, [], 2050);
    // The page goes with the save not sent: the text comes back.
    leaveDrafts();
    assert.equal(loadDrafts(storage, people(), 2500), 1);
    assert.equal(peekDraft(AVATAR, 's', 'v'), '새로 쓴 글');
    dropDraft(AVATAR, 's', 'v', '새로 쓴 글');
    storeDrafts(storage, [], 3000);
    // An earlier save's answer is not this one's.
    draftsSent(Date.now() + 100);
    storeDrafts(storage, [], 3100);
    assert.deepEqual(kept(), ['새로 쓴 글']);
    draftsSent(Date.now() + 1200);
    storeDrafts(storage, [], 4300);
    assert.deepEqual(kept(), []);
    // Taken back or thrown away.
    storeDrafts(storage, [{ key, text: '버릴 글' }], 5000);
    dropDraft(AVATAR, 's', 'v');
    storeDrafts(storage, [], 5100);
    assert.deepEqual(kept(), []);
    leaveDrafts();
});

test('what is being typed is stored again after a second page took its entry along', () => {
    leaveDrafts();
    const storage = fakeStorage();
    const live = [{ key: draftKey(AVATAR, 's', 'v'), text: '첫 화면에서 치던 글' }];
    const entry = `persona-manager-draft:${live[0].key}`;
    storeDrafts(storage, live, 1);
    storage.kept.clear();
    storeDrafts(storage, live, 2);
    assert.equal(JSON.parse(storage.getItem(entry)).text, live[0].text);
    storage.setItem(entry, JSON.stringify({ at: 3, text: '둘째 화면의 글' }));
    storeDrafts(storage, live, 4);
    assert.equal(JSON.parse(storage.getItem(entry)).text, live[0].text);
    leaveDrafts();
});

test('a stored draft whose body is not here waits, an old or unreadable one goes, blanks are not kept', () => {
    leaveDrafts();
    const storage = fakeStorage();
    storage.setItem('someone-else', 'x');
    const entry = (key, value) => storage.setItem(`persona-manager-draft:${key}`, value);
    const DAY = 86_400_000;
    entry(draftKey('other.png', 's', 'v'), JSON.stringify({ at: 5 * DAY, text: '남의 글' }));
    entry(draftKey(AVATAR, 's', 'v'), JSON.stringify({ at: 0, text: '오래된 글' }));
    entry('not json', '{');
    assert.equal(loadDrafts(storage, people(), 31 * DAY), 0);
    assert.deepEqual([...storage.kept.keys()], ['someone-else', `persona-manager-draft:${draftKey('other.png', 's', 'v')}`]);
    storeDrafts(storage, [{ key: draftKey(AVATAR, 's', 'v'), text: '  \n' }], 1);
    assert.equal(storage.length, 2, 'a cleared body is no text to lose');
    // A storage that refuses, or none, costs nothing but the keeping.
    putDraft(AVATAR, 's', 'v', '글');
    storeDrafts({ length: 0, setItem() { throw new Error('full'); }, removeItem() {} });
    storeDrafts(null);
    assert.equal(loadDrafts(null, people()), 0);
    assert.equal(peekDraft(AVATAR, 's', 'v'), '글');
    leaveDrafts();
});

test('text typed into an item made since goes with a way back only when that is agreed to', async () => {
    clearDrafts();
    clearUndo();
    const persona = { ...twoItems(), headingFormat: 'none' };
    const before = JSON.stringify(persona);
    // Everything deleted: an empty item is left, which the record going back does not have.
    Object.assign(persona, { sections: [{ id: 'n', name: '본문' }], variants: { n: [choice('n1', '')] }, activePicks: { n: 'n1' }, versions: [], activeVersionId: null });
    const w = world(persona);
    armUndo(AVATAR, '항목 2개', before, undoShape(w.live()));
    const asked = [];
    let answer = false;
    globalThis.SillyTavern = { getContext: () => ({ POPUP_TYPE: { CONFIRM: 1, INPUT: 2 }, callGenericPopup: async message => { asked.push(message); return answer; } }) };
    try {
        putDraft(AVATAR, 'n', 'n1', '새로 붙여 넣은 글');
        const guard = () => ({ persona: w.live() });
        await takeBackDelete(AVATAR, w.live(), () => assert.fail('nothing to write'), guard);
        assert.equal(asked.length, 1);
        assert.ok(peekUndo(AVATAR, w.live()), 'declined: the way back is still there');
        assert.equal(peekDraft(AVATAR, 'n', 'n1'), '새로 붙여 넣은 글');
        answer = true;
        // Not to be written any more by the time of the answer: the record stays whole.
        await takeBackDelete(AVATAR, w.live(), () => assert.fail('nothing to write'), () => null);
        assert.deepEqual(w.live().sections.map(section => section.id), ['n']);
        await takeBackDelete(AVATAR, w.live(), () => true, guard);
        assert.deepEqual(w.live().sections.map(section => section.name), twoItems().sections.map(section => section.name));
        assert.equal(peekDraft(AVATAR, 'n', 'n1'), null);
        // Nothing typed there: no question.
        Object.assign(w.live(), { sections: [{ id: 'n', name: '본문' }], variants: { n: [choice('n1', '')] }, activePicks: { n: 'n1' }, versions: [], activeVersionId: null });
        armUndo(AVATAR, '항목 2개', before, undoShape(w.live()));
        await takeBackDelete(AVATAR, w.live(), () => true, guard);
        assert.equal(asked.length, 3);
    } finally {
        delete globalThis.SillyTavern;
        clearDrafts();
        clearUndo();
    }
});

/* A closing line typed on */

test('text typed on a closing line is the item\'s, and the tag is printed once', () => {
    const persona = {
        ...twoItems(), headingFormat: 'own', headingTemplate: { open: '<{name}>', close: '</{name}>' },
        variants: { a: [choice('a1', '검은 머리')], b: [choice('b1', '조용함\n  - 들여쓴 줄')] }, activePicks: { a: 'a1', b: 'b1' },
    };
    const blocks = buildReplaceBlocks(persona);
    const texts = blocks.map(block => block.text);
    const shown = joinedText(persona, blocks, texts);
    const both = typed => {
        const split = splitFullText(persona, blocks, typed, texts);
        assert.equal(split.ok, true);
        const plan = planAbsorb(persona, typed);
        assert.equal(plan.ok, true);
        const boxed = blocks.map((block, i) => plan.writes.find(write => write.sectionId === block.sectionId)?.text ?? texts[i]);
        assert.deepEqual(split.texts, boxed);
        return split.texts;
    };
    // Behind the last tag, where a tap below the text puts the cursor.
    assert.deepEqual(both(`${shown}첫 번째로 덧붙인 글`), ['검은 머리', '조용함\n  - 들여쓴 줄\n첫 번째로 덧붙인 글']);
    // Before it, on its line; and the line break before it gone, with text on both its sides.
    assert.deepEqual(both(shown.replace('</외모>', '긴 앞머리</외모>')), ['검은 머리\n긴 앞머리', texts[1]]);
    assert.deepEqual(both(shown.replace('머리\n</외모>', '머</외모>안경')), ['검은 머\n안경', texts[1]]);
    // Its own line stays in the body where the tag has one too, and a text that names the tag keeps it.
    assert.deepEqual(both(shown.replace('\n</외모>', '\n\n</외모>')), ['검은 머리', texts[1]]);
    persona.variants.a[0].text = '제목은 </외모> 앞까지';
    const named = buildReplaceBlocks(persona).map(block => block.text);
    assert.deepEqual(splitFullText(persona, buildReplaceBlocks(persona), joinedText(persona, buildReplaceBlocks(persona), named), named).texts, named);
});

test('what was typed on the full-text screen goes back to it, once', () => {
    leaveDrafts();
    const storage = fakeStorage();
    storeDrafts(storage, [{ key: draftKey(AVATAR, 's', 'v'), text: '전문에서 고친 글', full: true }], 1);
    leaveDrafts();
    loadDrafts(storage, people(), 2);
    putDraft(AVATAR, 's', 'w', '항목에서 고친 글');
    const blocks = [{ sectionId: 's', variantId: 'v' }, { sectionId: 's', variantId: 'w' }];
    assert.deepEqual(takeFullDrafts(AVATAR, blocks), ['전문에서 고친 글', null]);
    assert.equal(peekDraft(AVATAR, 's', 'v'), null);
    assert.equal(peekDraft(AVATAR, 's', 'w'), '항목에서 고친 글', 'the item\'s own draft stays the item\'s');
    assert.deepEqual(takeFullDrafts(AVATAR, blocks), [null, null]);
    clearDrafts();
    leaveDrafts();
});

test('the name offered for a choice made from another is the first free number', () => {
    const persona = { variants: { s: [choice('a', '', '기본'), choice('b', '', '선택지 2'), choice('c', '', '선택지 4')] } };
    assert.equal(nextChoiceName(persona, 's'), '선택지 3');
    assert.equal(nextChoiceName(persona, 'none'), '선택지 2');
});
