// Regression tests for 0.3.23: SillyTavern 1.19.1 keeps the card's raw greetings ({{user}} not
// yet resolved) in chat[0].swipes while the chat is fresh, and only chat[0].mes holds a resolved
// name. Up to 0.3.22 a persona called "user" or "char" made the sync rewrite the word inside the
// macro, so the saved swipes read {{<persona name>}}.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncGreetingUser, syncGreetingInContext } from '../modules/greeting.js';

const CARD = {
    data: {
        first_mes: '안녕, {{user}}. 오늘은 어때?',
        alternate_greetings: ['{{user}}, 또 왔네.', '{{char}}가 {{user}}를 본다. <USER>도 {{char}}를 본다.'],
    },
};
const RAW = [CARD.data.first_mes, ...CARD.data.alternate_greetings];
const RESOLVED = name => [`안녕, ${name}. 오늘은 어때?`, `${name}, 또 왔네.`, `봇가 ${name}를 본다. ${name}도 봇를 본다.`];

// SillyTavern 1.19.1 in miniature: showing message 0 resolves the macros into mes; swipes keep
// the raw text while the chat is fresh.
function freshChat(name) {
    const message = {
        name: '봇', is_user: false, is_system: false,
        mes: RAW[0], swipe_id: 0, swipes: [...RAW], swipe_info: RAW.map(() => ({})),
    };
    const ctx = {
        chat: [message], name1: name, name2: '봇', characterId: 0, characters: [CARD],
        saves: 0,
        updateMessageBlock() { show(ctx); },
        saveMetadataDebounced() { ctx.saves += 1; },
    };
    show(ctx);
    return ctx;
}
function show(ctx) {
    const message = ctx.chat[0];
    message.mes = message.mes
        .replace(/\{\{user\}\}|<USER>/gi, ctx.name1)
        .replace(/\{\{char\}\}/gi, ctx.name2);
}
function swipeTo(ctx, id) {
    const message = ctx.chat[0];
    message.swipe_id = id;
    message.mes = message.swipes[id];
    show(ctx);
}

const NAME_LISTS = {
    'a persona called user': { narrow: ['소명'], broad: ['소명', 'user', '지민'] },
    'a persona called USER': { narrow: ['소명'], broad: ['소명', 'USER'] },
    'a persona called char': { narrow: ['소명'], broad: ['소명', 'char', 'Char'] },
    'a name seen this session called user': { narrow: ['user', '소명'], broad: ['user', '소명'] },
    'ordinary names': { narrow: ['소명'], broad: ['소명', '지민', 'Alice'] },
};

for (const [label, names] of Object.entries(NAME_LISTS)) {
    test(`raw greeting swipes keep their macros through repeated swipes: ${label}`, () => {
        const ctx = freshChat('소명');
        // Chat opened, then swiped forward and back twice over every greeting.
        assert.equal(syncGreetingInContext(ctx, names), false);
        for (const id of [1, 2, 0, 1, 0, 2, 1, 0]) {
            swipeTo(ctx, id);
            assert.equal(syncGreetingInContext(ctx, names), false, `swipe ${id} changed something`);
            assert.deepEqual(ctx.chat[0].swipes, RAW);
            assert.equal(ctx.chat[0].mes, RESOLVED('소명')[id]);
        }
        assert.equal(ctx.saves, 0);
    });
}

test('without the card the macros still stay, whatever the personas are called', () => {
    const ctx = freshChat('소명');
    ctx.characters = [];
    assert.equal(syncGreetingInContext(ctx, { narrow: ['user', 'char', 'USER'], broad: [] }), false);
    assert.deepEqual(ctx.chat[0].swipes, RAW);
    assert.equal(ctx.chat[0].mes, RESOLVED('소명')[0]);
});

test('a persona switch renames the shown greeting and leaves the raw swipes alone', () => {
    const ctx = freshChat('소명');
    swipeTo(ctx, 1);
    ctx.name1 = '지민';
    assert.equal(syncGreetingInContext(ctx, { narrow: ['소명'], broad: ['소명', 'user', '지민'] }), true);
    assert.equal(ctx.chat[0].mes, '지민, 또 왔네.');
    assert.deepEqual(ctx.chat[0].swipes, RAW);
});

test('an edited chat with one resolved swipe: that swipe follows the persona, the raw ones stay', () => {
    const message = {
        is_user: false, mes: RESOLVED('소명')[1], swipe_id: 1,
        swipes: [RESOLVED('소명')[0], RESOLVED('소명')[1], RAW[2]],
    };
    assert.equal(syncGreetingUser(message, ['소명', 'user', 'char'], '지민', RAW, '봇'), true);
    assert.equal(message.mes, RESOLVED('지민')[1]);
    assert.deepEqual(message.swipes, [RESOLVED('지민')[0], RESOLVED('지민')[1], RAW[2]]);
});

test('swipes damaged by 0.3.22 get their macros back, and the shown text gets the name', () => {
    const damaged = ['안녕, {{소명}}. 오늘은 어때?', '{{소명}}, 또 왔네.', '{{char}}가 {{소명}}를 본다. <소명>도 {{char}}를 본다.'];
    const message = { is_user: false, mes: damaged[1], swipe_id: 1, swipes: [...damaged] };
    assert.equal(syncGreetingUser(message, ['user', '지민'], '소명', RAW, '봇'), true);
    assert.deepEqual(message.swipes, RAW);
    assert.equal(message.mes, '소명, 또 왔네.');
    // A name from before a later persona switch is mended the same way.
    const older = { is_user: false, mes: '안녕, {{지민}}. 오늘은 어때?', swipe_id: 0, swipes: ['안녕, {{지민}}. 오늘은 어때?'] };
    assert.equal(syncGreetingUser(older, ['지민'], '소명', [RAW[0]], '봇'), true);
    assert.equal(older.mes, '안녕, 소명. 오늘은 어때?');
    assert.deepEqual(older.swipes, [RAW[0]]);
});

test('a {{char}} macro swapped by 0.3.22 gets its macro back', () => {
    const message = { is_user: false, mes: '{{소명}}가 소명를 본다. 소명도 {{소명}}를 본다.', swipe_id: 0, swipes: ['{{소명}}가 {{user}}를 본다. <USER>도 {{소명}}를 본다.'] };
    assert.equal(syncGreetingUser(message, ['char'], '소명', [RAW[2]], '봇'), true);
    assert.deepEqual(message.swipes, [RAW[2]]);
    assert.equal(message.mes, '봇가 소명를 본다. 소명도 봇를 본다.');
});

test('braces the card did not write are not taken for a damaged macro', () => {
    // The card says {{user}}; a text with other braces around a name is not that template.
    const message = { is_user: false, mes: 'Hi {소명}!', swipe_id: 0, swipes: ['Hi {소명}!'] };
    assert.equal(syncGreetingUser(message, ['지민'], '소명', ['Hi {{user}}!'], '봇'), false);
    assert.equal(message.mes, 'Hi {소명}!');
    // Without a template nothing inside a macro is renamed either.
    const loose = { is_user: false, mes: 'Hi {{지민}} and 지민!', swipe_id: 0, swipes: ['Hi {{지민}} and 지민!'] };
    assert.equal(syncGreetingUser(loose, ['지민'], '소명'), true);
    assert.equal(loose.mes, 'Hi {{지민}} and 소명!');
});

test('a name with replacement characters is written as it is', () => {
    const message = { is_user: false, mes: 'Hi Alice!', swipe_id: 0, swipes: ['Hi Alice!'] };
    assert.equal(syncGreetingUser(message, ['Alice'], '$& $1 \\', ['Hi {{user}}!'], '봇'), true);
    assert.equal(message.mes, 'Hi $& $1 \\!');
});

test('a raw swipe that no longer lines up with the card keeps its own words', () => {
    const ctx = freshChat('Bo');
    ctx.chat[0].swipes = ["Hi {{user}}, I'm with Alice.", 'Yo {{user}}. Alice waves.', RAW[2]];
    const before = [...ctx.chat[0].swipes];
    syncGreetingInContext(ctx, { narrow: ['Alice'], broad: ['Alice'] });
    assert.deepEqual(ctx.chat[0].swipes, before);
});

test('a raw swipe keeps its own words when the card gained a greeting', () => {
    const ctx = freshChat('Bo');
    ctx.chat[0].swipes = ["Hi {{user}}, I'm with Alice."];
    ctx.chat[0].swipe_info = [{}];
    syncGreetingInContext(ctx, { narrow: ['Alice'], broad: ['Alice'] });
    assert.deepEqual(ctx.chat[0].swipes, ["Hi {{user}}, I'm with Alice."]);
});

test('the home screen message is not a greeting', () => {
    for (const characterId of [undefined, null, '']) {
        const message = { name: 'Assistant', is_user: false, is_system: false, mes: 'Ask me anything, user guide included.' };
        const ctx = { chat: [message], name1: 'Bo', name2: 'Assistant', characterId, characters: [CARD], saves: 0, saveMetadataDebounced() { ctx.saves += 1; } };
        assert.equal(syncGreetingInContext(ctx, { narrow: ['user'], broad: ['user'] }), false);
        assert.equal(message.mes, 'Ask me anything, user guide included.');
        assert.equal(ctx.saves, 0);
    }
});

test('a Hangul name inside a longer word is never a slot, whatever the order of old names', () => {
    for (const names of [['소명'], ['가나다라', '소명']]) {
        const message = { mes: '소명!! 소명감을 가져.' };
        syncGreetingUser(message, names, '지민', ['{{user}}, 소명감을 가져.'], '봇');
        assert.equal(message.mes, '지민!! 소명감을 가져.');
    }
});
