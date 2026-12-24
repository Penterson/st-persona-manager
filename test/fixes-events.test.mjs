// Regression tests for the SillyTavern integration fixes of 0.3.23: greeting guesses limited to
// the persona's own names, hidden user messages, Hangul names inside longer words, the mend-only
// pass for answered greetings, the asset-listing flag, the no-chat auto-name gate and the
// same-persona switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncGreetingUser, syncGreetingInContext, greetingNeedsUserSync } from '../modules/greeting.js';
import { pictureForMessage, cycleAwaitsListing } from '../modules/avatar-cycle.js';
import { setContextProvider, resetState, refresh, refreshAssets, getState } from '../modules/state.js';
import {
    languageContextOf, conversationLanguage, pickAutoName, chatIsOpen, switchPlan, switchLanded,
} from '../modules/quickbar-pure.js';

// A one-to-one chat context around message 0.
function contextOf(message, card, { name1 = '소명', rest = [], groupId } = {}) {
    const ctx = {
        chat: [message, ...rest], name1, name2: '봇', characterId: 0, characters: [card], groupId,
        saves: 0, draws: 0,
        updateMessageBlock() { ctx.draws += 1; },
        saveMetadataDebounced() { ctx.saves += 1; },
    };
    return ctx;
}
const cardOf = (first, ...alternates) => ({ data: { first_mes: first, alternate_greetings: alternates } });
const greeting = (mes, swipes) => ({
    name: '봇', is_user: false, is_system: false, mes,
    ...(swipes ? { swipe_id: 0, swipes: [...swipes] } : {}),
});

// events-1

test('a touched-up greeting keeps a word that is another persona\'s name', () => {
    const cases = [
        ['어서 와, {{user}}.', '하나 둘 셋, 문이 열렸다.', '하나'],
        ['{{user}} opens the door.', 'Mina opens the door for you.', 'Mina'],
    ];
    for (const [template, shown, other] of cases) {
        const message = greeting(shown);
        const ctx = contextOf(message, cardOf(template));
        assert.equal(syncGreetingInContext(ctx, { narrow: ['소명'], broad: ['소명', other] }), false, shown);
        assert.equal(message.mes, shown);
        assert.equal(ctx.saves, 0);
        // The pure function, told which names may be guessed.
        const again = greeting(shown);
        assert.equal(syncGreetingUser(again, [other], '소명', [template], '봇', { narrow: [] }), false);
        assert.equal(again.mes, shown);
    }
});

test('another persona\'s name is still replaced where the card has {{user}} exactly', () => {
    const message = greeting('어서 와, 하나.');
    const ctx = contextOf(message, cardOf('어서 와, {{user}}.'));
    assert.equal(syncGreetingInContext(ctx, { narrow: ['소명'], broad: ['소명', '하나'] }), true);
    assert.equal(message.mes, '어서 와, 소명.');
});

test('a touched-up greeting still follows a name this persona held', () => {
    const message = greeting('어서 와, 유나. 오늘은 늦었네.');
    const ctx = contextOf(message, cardOf('어서 와, {{user}}.'));
    assert.equal(syncGreetingInContext(ctx, { narrow: ['유나', '소명'], broad: ['유나', '소명', '하나'] }), true);
    assert.equal(message.mes, '어서 와, 소명. 오늘은 늦었네.');
});

// events-4

test('a hidden user message still counts as an answer to the greeting', () => {
    const chat = [{ mes: 'hi' }, { is_user: true, is_system: true, mes: 'x' }, { mes: 'reply' }];
    assert.equal(greetingNeedsUserSync(chat), false);
    assert.equal(greetingNeedsUserSync([{ mes: 'hi' }, { is_system: true, mes: 'note' }]), true);
    const message = greeting('어서 와, 유나.');
    const ctx = contextOf(message, cardOf('어서 와, {{user}}.'), { rest: chat.slice(1) });
    assert.equal(syncGreetingInContext(ctx, { narrow: ['유나'], broad: ['유나'] }), false);
    assert.equal(message.mes, '어서 와, 유나.');
});

// events-5

test('a former Hangul name inside a longer word is left alone when the card does not line up', () => {
    const cases = [
        ['유리창 너머로 유리가 손을 흔든다.', '유리창 너머로 소명가 손을 흔든다.'],
        ['색유리 조각을 든 유리는 웃었다.', '색유리 조각을 든 소명는 웃었다.'],
        ['유리잔, 유리병, 유리컵.', '유리잔, 유리병, 유리컵.'],
        ['유리, 유리의 유리에게 "유리"', '소명, 소명의 소명에게 "소명"'],
    ];
    for (const [before, after] of cases) {
        const message = greeting(before);
        syncGreetingUser(message, ['유리'], '소명', null, '봇');
        assert.equal(message.mes, after);
    }
});

test('kana and Latin names keep their old matching', () => {
    const kana = greeting('こんにちはユリさん。');
    syncGreetingUser(kana, ['ユリ'], 'ソミョン', null, 'Bot');
    assert.equal(kana.mes, 'こんにちはソミョンさん。');
    const latin = greeting('Alice met Alicia.');
    syncGreetingUser(latin, ['Alice'], 'Mina', null, 'Bot');
    assert.equal(latin.mes, 'Mina met Alicia.');
});

// critic-1

const CARD = cardOf('안녕, {{user}}. 오늘은 어때?', '{{user}}, 또 왔네. {{char}}가 웃는다.');
const DAMAGED = ['안녕, {{소명}}. 오늘은 어때?', '{{소명}}, 또 왔네. {{char}}가 웃는다.'];
const ANSWER = [{ name: '소명', is_user: true, mes: '안녕' }, { name: '봇', is_user: false, mes: '그래.' }];
const NAMES = { narrow: ['소명'], broad: ['소명', 'User', '지민'] };

test('an answered greeting damaged by 0.3.22 is mended once asked', () => {
    const message = greeting(DAMAGED[0], DAMAGED);
    const ctx = contextOf(message, CARD, { rest: ANSWER });
    // A persona event does not look at an answered greeting.
    assert.equal(syncGreetingInContext(ctx, NAMES), false);
    assert.deepEqual(message.swipes, DAMAGED);
    // A chat open does.
    assert.equal(syncGreetingInContext(ctx, NAMES, { mend: true }), true);
    assert.deepEqual(message.swipes, [CARD.data.first_mes, CARD.data.alternate_greetings[0]]);
    assert.equal(message.mes, '안녕, 소명. 오늘은 어때?');
    assert.deepEqual([ctx.saves, ctx.draws], [1, 1]);
    assert.equal(syncGreetingInContext(ctx, NAMES, { mend: true }), false);
});

test('the mend never renames an answered greeting', () => {
    // Played as 지민 back then, 소명 now: resolved names stay, the swapped macro gets its name.
    const swipes = ['안녕, 지민. 오늘은 어때?', '{{지민}}, 또 왔네. {{char}}가 웃는다.'];
    const message = { ...greeting('{{지민}}, 또 왔네. 봇가 웃는다.', swipes), swipe_id: 1 };
    const ctx = contextOf(message, CARD, { rest: ANSWER });
    assert.equal(syncGreetingInContext(ctx, NAMES, { mend: true }), true);
    assert.deepEqual(message.swipes, ['안녕, 지민. 오늘은 어때?', CARD.data.alternate_greetings[0]]);
    assert.equal(message.mes, '지민, 또 왔네. 봇가 웃는다.');
    // Nothing swapped: nothing written, whatever names it holds.
    const clean = greeting('안녕, 지민. 오늘은 어때?', ['안녕, 지민. 오늘은 어때?', '지민, 또 왔네. 봇가 웃는다.']);
    const other = contextOf(clean, CARD, { rest: ANSWER });
    assert.equal(syncGreetingInContext(other, NAMES, { mend: true }), false);
    assert.equal(other.saves, 0);
});

test('the mend leaves group chats, edited greetings and cards that no longer line up', () => {
    const group = contextOf(greeting(DAMAGED[0], DAMAGED), CARD, { rest: ANSWER, groupId: 'g1' });
    assert.equal(syncGreetingInContext(group, NAMES, { mend: true }), false);
    assert.deepEqual(group.chat[0].swipes, DAMAGED);
    // Not the card's text any more: {{소명}} may be the user's own writing.
    const edited = '안녕, {{소명}}. 오늘은 어때? 덧붙인 말.';
    const touched = contextOf(greeting(edited, [edited, DAMAGED[1]]), CARD, { rest: ANSWER });
    assert.equal(syncGreetingInContext(touched, NAMES, { mend: true }), true);
    assert.equal(touched.chat[0].mes, edited);
    assert.deepEqual(touched.chat[0].swipes, [edited, CARD.data.alternate_greetings[0]]);
    // Fewer swipes than the card has greetings.
    const short = contextOf(greeting(DAMAGED[0]), CARD, { rest: ANSWER });
    assert.equal(syncGreetingInContext(short, NAMES, { mend: true }), false);
    assert.equal(short.chat[0].mes, DAMAGED[0]);
});

// events-2

const OWN_URL = '/thumbnail?type=persona&file=a.png';
const CHAT_CYCLE = { mode: 'chat', files: ['pic1', 'pic2'], withAvatar: true };

test('a pick waits for the asset listing when files are chosen', () => {
    assert.equal(cycleAwaitsListing(CHAT_CYCLE, false), true);
    assert.equal(cycleAwaitsListing(CHAT_CYCLE, undefined), true);
    assert.equal(cycleAwaitsListing(CHAT_CYCLE, true), false);
    // Only the persona's own picture: nothing to list.
    assert.equal(cycleAwaitsListing({ mode: 'random', files: [], withAvatar: true }, false), false);
    // What the wait prevents: with an empty listing the chat's kept picture is overwritten.
    const metadata = { 'persona-manager': { avatarCycle: { 'a.png': 'pic1' } } };
    const lost = pictureForMessage(CHAT_CYCLE, { paths: new Map(), ownUrl: OWN_URL, chatMetadata: metadata, avatar: 'a.png' });
    assert.deepEqual(lost, { url: OWN_URL, chatKey: '' });
});

test('the state says whether the asset folder has been listed', async () => {
    const realFetch = globalThis.fetch;
    const personas = { 'a.png': 'A', 'b.png': 'B' };
    const ctx = {
        name1: 'A',
        powerUserSettings: { personas, persona_descriptions: {}, persona_description: '' },
        extensionSettings: {},
        saveSettingsDebounced() {},
        getRequestHeaders: () => ({}),
    };
    let fail = false;
    globalThis.fetch = async () => (fail
        ? new Response('down', { status: 500 })
        : new Response(JSON.stringify([{ label: 'pic1', path: '/characters/x/pic1.png' }]), { status: 200 }));
    try {
        resetState();
        setContextProvider(() => ctx);
        refresh();
        assert.equal(getState().assetsListed, false);
        await refreshAssets();
        assert.equal(getState().assetsListed, true);
        // The same persona again keeps the listing; another one starts unlisted.
        refresh();
        assert.equal(getState().assetsListed, true);
        ctx.name1 = 'B';
        refresh();
        assert.equal(getState().avatar, 'b.png');
        assert.equal(getState().assetsListed, false);
        await refreshAssets();
        assert.equal(getState().assetsListed, true);
        fail = true;
        await refreshAssets();
        assert.equal(getState().assetsListed, false);
        // The names stay for the prompt's macros; nothing else takes them for a listing.
        assert.deepEqual(getState().assetNames, ['pic1']);
        assert.equal(getState().assetPaths.size, 1);
        assert.ok(getState().assetError);
    } finally {
        globalThis.fetch = realFetch;
        setContextProvider();
        resetState();
    }
});

// quick-1

const KOREAN_PERSONA = '스물다섯 살의 대학원생이다. 조용하고 차분한 성격이며 책 읽기를 좋아한다. 주말에는 도서관에서 시간을 보낸다.';
const WELCOME = 'Hello there! Welcome to SillyTavern. Connect to an API and pick a character to start chatting. '
    + 'You can also ask me anything about how this application works and I will do my best to help.';

test('the home screen is no conversation for the automatic name', () => {
    const home = {
        // welcome-screen.js: a non-system message from the neutral assistant.
        chat: [{ name: 'Assistant', is_user: false, is_system: false, mes: WELCOME }],
        characters: [{ name: 'Seraphina', description: 'A forest guardian.' }],
        characterId: undefined, name2: 'Assistant',
        powerUserSettings: { persona_description: KOREAN_PERSONA, personas: { 'a.png': '소명' } },
    };
    assert.equal(chatIsOpen(home), false);
    assert.equal(conversationLanguage(home), null);
    assert.deepEqual(languageContextOf(home), { user: '', reply: '', greeting: '', card: '', name: '', persona: '' });
    const persona = { names: { ko: '소명', en: 'Somyeong' } };
    assert.equal(pickAutoName({
        persona, lang: conversationLanguage(home), avatar: 'a.png', personas: home.powerUserSettings.personas,
    }), null);
    for (const name2 of ['SillyTavern System', 'Assistant']) {
        assert.equal(conversationLanguage({ ...home, chat: [], name2 }), null);
        assert.equal(conversationLanguage({ ...home, characterId: null, name2 }), null);
    }
    // The same text under an open character does vote.
    assert.equal(chatIsOpen({ ...home, characterId: 0 }), true);
    assert.equal(conversationLanguage({ ...home, characterId: 0 }), 'en');
    assert.equal(chatIsOpen({ groupId: 'g1' }), true);
    assert.equal(chatIsOpen({ groupId: '', characterId: 0 }), true);
});

// quick-2, quick-3

test('re-selecting the persona in use sets its name instead of switching', () => {
    const base = { avatar: 'a.png', wanted: '소명' };
    assert.equal(switchPlan({ ...base, name1: '소명', stateAvatar: 'a.png', stateSource: 'precise' }), 'done');
    // A list-only rename or a temporary name: the file is in use, name1 is not the list name.
    assert.equal(switchPlan({ ...base, name1: 'Foo', apiAvatar: 'a.png', stateAvatar: 'a.png', stateSource: 'precise' }), 'rename');
    assert.equal(switchPlan({ ...base, name1: 'Foo', stateAvatar: 'a.png', stateSource: 'dom' }), 'rename');
    // Known by name only: a guess, so the persona is selected as before.
    assert.equal(switchPlan({ ...base, name1: 'Foo', stateAvatar: 'a.png', stateSource: 'name' }), 'switch');
    assert.equal(switchPlan({ ...base, name1: 'Foo', stateAvatar: 'a.png', stateSource: 'lock' }), 'switch');
    // SillyTavern's own value wins over a stale state.
    assert.equal(switchPlan({ ...base, name1: 'B', apiAvatar: 'b.png', stateAvatar: 'a.png', stateSource: 'precise' }), 'switch');
    assert.equal(switchPlan({ ...base, name1: 'B', apiAvatar: 'b.png', stateAvatar: 'b.png', stateSource: 'precise' }), 'switch');
    // Two personas sharing the name: the other one is in use.
    assert.equal(switchPlan({ ...base, name1: '소명', apiAvatar: 'b.png', stateAvatar: 'b.png', stateSource: 'precise' }), 'switch');
});

test('a switch is checked by file when SillyTavern says which one is in use', () => {
    const base = { avatar: 'a.png', wanted: '소명' };
    assert.equal(switchLanded({ ...base, name1: '소명', apiAvatar: 'a.png' }), true);
    // The other persona of the same name is still the one in use.
    assert.equal(switchLanded({ ...base, name1: '소명', apiAvatar: 'b.png' }), false);
    assert.equal(switchLanded({ ...base, name1: 'Foo', apiAvatar: 'a.png' }), false);
    // No readable file: by name, as before.
    assert.equal(switchLanded({ ...base, name1: '소명' }), true);
    assert.equal(switchLanded({ ...base, name1: 'Foo' }), false);
});
