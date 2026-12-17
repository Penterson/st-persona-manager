// Persona delete: what a delete takes from the picked avatars, and how the question names them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planPersonaDelete, namesForQuestion, commandSafeKey } from '../modules/quickbar-pure.js';
import { resolveFolderKey, sanitizeKey } from '../modules/assets.js';

const PERSONAS = { 'a.png': 'Alice', 'b.png': 'Bob', 'c.png': 'Carol' };

test('a delete takes the picked personas SillyTavern still lists, once each', () => {
    const plan = planPersonaDelete(['b.png', 'gone.png', 'b.png', 'c.png'], PERSONAS, 'a.png');
    assert.deepEqual(plan.targets, ['b.png', 'c.png']);
    assert.deepEqual(plan.names, ['Bob', 'Carol']);
    assert.equal(plan.leavesNone, false);
    assert.equal(plan.activeIncluded, false);
});

test('a delete that would leave no persona is refused, and the active persona is flagged', () => {
    assert.equal(planPersonaDelete(['a.png', 'b.png', 'c.png'], PERSONAS, 'a.png').leavesNone, true);
    const one = planPersonaDelete(['a.png'], PERSONAS, 'a.png');
    assert.equal(one.leavesNone, false);
    assert.equal(one.activeIncluded, true);
    // Nothing picked is nothing to refuse.
    assert.equal(planPersonaDelete([], PERSONAS, 'a.png').leavesNone, false);
    assert.deepEqual(planPersonaDelete(null, null, null).targets, []);
});

test('a persona without a name is shown by its avatar key', () => {
    assert.deepEqual(planPersonaDelete(['x.png'], { 'x.png': '' }, null).names, ['x.png']);
});

test('the persona in use is deleted last, and SillyTavern\'s other changes are flagged', () => {
    const plan = planPersonaDelete(['a.png', 'b.png'], PERSONAS, 'a.png', { defaultAvatar: 'b.png', lockedAvatar: 'a.png' });
    assert.deepEqual(plan.targets, ['b.png', 'a.png']);
    assert.equal(plan.activeIncluded, true);
    assert.equal(plan.defaultIncluded, true);
    assert.equal(plan.lockedIncluded, true);
    assert.equal(planPersonaDelete(['b.png'], PERSONAS, 'a.png', { defaultAvatar: 'c.png' }).defaultIncluded, false);
});

test('a key the command parser would change is kept out of a delete', () => {
    assert.equal(commandSafeKey('1700000000001-bob.png'), true);
    assert.equal(commandSafeKey('Bob (Persona).png'), true);
    assert.equal(commandSafeKey('a"b|c{d}.png'), true);
    // Quoted for SillyTavern's strict parser, backslashes, braces and controls go through
    // (command.test.mjs); the legacy macro markers do not.
    for (const key of ['a\\b.png', 'x{{trim}}.png', 'tab\there.png']) assert.equal(commandSafeKey(key), true, key);
    for (const key of ['me<USER>.png', '']) assert.equal(commandSafeKey(key), false, key);
    const plan = planPersonaDelete(['b.png', 'me<USER>.png'], { ...PERSONAS, 'me<USER>.png': 'X' }, 'a.png');
    assert.deepEqual(plan.targets, ['b.png']);
    assert.deepEqual(plan.unsafe, ['me<USER>.png']);
});

test('a deleted persona\'s asset folder is not handed to a later persona with the same file name', () => {
    const root = { personas: {}, retiredFolderKeys: [sanitizeKey('Bob (Persona).png')] };
    assert.notEqual(resolveFolderKey(root, 'Bob (Persona).png'), sanitizeKey('Bob (Persona).png'));
    // Without the retired key the same name maps to the same folder.
    assert.equal(resolveFolderKey({ personas: {} }, 'Bob (Persona).png'), sanitizeKey('Bob (Persona).png'));
    // Deleted and made again twice: the hashed folder is retired too, so a third one is used.
    const once = resolveFolderKey(root, 'Bob (Persona).png');
    const twice = resolveFolderKey({ personas: {}, retiredFolderKeys: [...root.retiredFolderKeys, once] }, 'Bob (Persona).png');
    assert.equal(twice, `${once}-2`);
    // A stray value is not read as a list.
    assert.equal(resolveFolderKey({ personas: {}, retiredFolderKeys: 'persona_x' }, 'x.png'), sanitizeKey('x.png'));
});

test('the question names the first few personas and counts the rest', () => {
    assert.equal(namesForQuestion(['A', 'B'], 3), '"A", "B"');
    assert.equal(namesForQuestion(['A', 'B', 'C', 'D', 'E'], 3, n => `외 ${n}개`), '"A", "B", "C" 외 2개');
});
