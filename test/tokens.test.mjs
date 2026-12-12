// tokens.js: counts come from the async counter only, one request at a time, and a failed
// text is never asked for again.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { tokensOf, resetTokens } from '../modules/tokens.js';

const turn = () => new Promise(resolve => setTimeout(resolve, 5));
let calls;
let syncCalls;
let fail;

beforeEach(() => {
    resetTokens();
    calls = [];
    syncCalls = 0;
    fail = false;
    globalThis.SillyTavern = {
        getContext: () => ({
            getTokenCount() { syncCalls++; return 0; },
            getTokenCountAsync(text) {
                calls.push(text);
                return fail ? Promise.reject(new Error('down')) : Promise.resolve(text.length);
            },
        }),
    };
});

test('a count is null until it arrives, then kept, and the caller is told once', async () => {
    let told = 0;
    assert.equal(tokensOf('설명문', () => { told++; }), null);
    await turn();
    assert.equal(told, 1);
    assert.equal(tokensOf('설명문', () => { told++; }), 3);
    await turn();
    assert.deepEqual(calls, ['설명문']);
    assert.equal(told, 1);
    assert.equal(syncCalls, 0);
});

test('one request at a time: a second text waits and its caller asks again', async () => {
    const seen = [];
    const ask = text => { const n = tokensOf(text, () => ask(text)); if (n !== null) seen.push([text, n]); };
    ask('aa');
    ask('bbbb');
    // The counter is called a microtask later; the second text is not sent alongside the first.
    await Promise.resolve();
    assert.deepEqual(calls, ['aa']);
    await turn();
    await turn();
    await turn();
    assert.deepEqual(calls, ['aa', 'bbbb']);
    assert.deepEqual(seen.sort(), [['aa', 2], ['bbbb', 4]]);
});

test('a failing counter gives no number and is not called again for that text', async () => {
    fail = true;
    let told = 0;
    assert.equal(tokensOf('본문', () => { told++; }), null);
    await turn();
    assert.equal(told, 1);
    assert.equal(tokensOf('본문', () => { told++; }), null);
    await turn();
    assert.deepEqual(calls, ['본문']);
    assert.equal(told, 1);
});

test('without the async counter nothing is asked and nothing waits', async () => {
    globalThis.SillyTavern = { getContext: () => ({ getTokenCount() { syncCalls++; return 9; } }) };
    let told = 0;
    assert.equal(tokensOf('본문', () => { told++; }), null);
    await turn();
    assert.equal(told, 0);
    assert.equal(syncCalls, 0);
});
