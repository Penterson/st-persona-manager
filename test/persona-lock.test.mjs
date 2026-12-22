// SillyTavern's persona locks (채팅, 캐릭터, 기본) as the quick panel reads and sets them. The rules
// mirror personas.js of SillyTavern 1.20.1 (isPersonaLocked, loadPersonaForCurrentChat). The panel
// half is in test/browser/smoke.mjs (release060).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCK_TYPES, lockStates, reopenPersona, lockSignature } from '../modules/persona-lock.js';

const A = 'a.png';
const B = 'b.png';
const C = 'c.png';

function ctxOf({ lock, defaults, connections = {}, group = null, home = false, multi = false } = {}) {
    return {
        chatMetadata: lock ? { persona: lock } : {},
        characterId: home || group ? undefined : 0,
        groupId: group,
        characters: [{ avatar: 'char.png', name: 'Char' }],
        powerUserSettings: {
            personas: { [A]: 'A', [B]: 'B', [C]: 'C' },
            default_persona: defaults ?? null,
            persona_allow_multi_connections: multi,
            persona_descriptions: Object.fromEntries([A, B, C].map(id => [id, { description: '', connections: connections[id] }])),
        },
    };
}
const char = id => ({ type: 'character', id });

test('each lock reads as SillyTavern reads it', () => {
    assert.deepEqual(LOCK_TYPES, ['chat', 'character', 'default']);
    const none = lockStates(ctxOf(), A);
    assert.deepEqual(none, { chat: false, character: false, default: false });
    assert.equal(lockStates(ctxOf({ lock: A }), A).chat, true);
    assert.equal(lockStates(ctxOf({ lock: B }), A).chat, false, 'another persona holds the chat');
    assert.equal(lockStates(ctxOf({ defaults: A }), A).default, true);
    assert.equal(lockStates(ctxOf({ connections: { [A]: [char('char.png')] } }), A).character, true);
    assert.equal(lockStates(ctxOf({ connections: { [A]: [char('other.png')] } }), A).character, false);
    // A group's id never matches a character's lock, and the other way round.
    const group = [{ type: 'group', id: '17' }];
    assert.equal(lockStates(ctxOf({ connections: { [A]: group }, group: '17' }), A).character, true);
    assert.equal(lockStates(ctxOf({ connections: { [A]: [char('17')] }, group: '17' }), A).character, false);
});

test('with no chat open the chat and character locks are null: there is nothing to lock to', () => {
    assert.deepEqual(lockStates(ctxOf({ home: true, defaults: A }), A), { chat: null, character: null, default: true });
    assert.equal(lockStates(null, A), null);
    assert.equal(lockStates(ctxOf(), null), null);
});

test('the persona a chat opens with: its own lock, then the character, then the default', () => {
    const all = { lock: A, defaults: C, connections: { [B]: [char('char.png')] } };
    assert.deepEqual(reopenPersona(ctxOf(all)), { avatar: A, type: 'chat' });
    assert.deepEqual(reopenPersona(ctxOf({ ...all, lock: null })), { avatar: B, type: 'character' });
    assert.deepEqual(reopenPersona(ctxOf({ defaults: C })), { avatar: C, type: 'default' });
    assert.equal(reopenPersona(ctxOf()), null, 'nothing set: the persona in use stays');
    assert.equal(reopenPersona(ctxOf({ home: true, defaults: C })), null, 'no chat to open again');
});

test('a lock on a persona SillyTavern no longer has is passed over, as SillyTavern clears it', () => {
    assert.deepEqual(reopenPersona(ctxOf({ lock: 'gone.png', defaults: C })), { avatar: C, type: 'default' });
    assert.equal(reopenPersona(ctxOf({ defaults: 'gone.png' })), null);
});

test('several personas on one character: the first, or SillyTavern asks when it allows several', () => {
    const connections = { [A]: [char('char.png')], [B]: [char('char.png')] };
    assert.deepEqual(reopenPersona(ctxOf({ connections })), { avatar: A, type: 'character' });
    assert.equal(reopenPersona(ctxOf({ connections, multi: true, defaults: C })), null, 'the answer is not known beforehand');
});

test('the signature changes with any lock the panel shows, and with nothing else', () => {
    const base = lockSignature(ctxOf(), A);
    assert.equal(lockSignature(ctxOf(), A), base);
    for (const change of [{ lock: A }, { lock: B }, { defaults: C }, { connections: { [A]: [char('char.png')] } }, { connections: { [B]: [char('char.png')] } }]) {
        assert.notEqual(lockSignature(ctxOf(change), A), base, JSON.stringify(change));
    }
    assert.equal(lockSignature(ctxOf({ connections: { [A]: [char('other.png')] } }), A), base);
});
