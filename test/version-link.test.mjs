// Versions linked to characters, and the version a typed name means.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    characterKey, characterName, linkedCharacters, linkedVersion, linkCharacter, unlinkCharacter, renameCharacterLinks,
    namedAmong, registerVersionCommand, unregisterVersionCommand,
} from '../modules/version-link.js';
import { duplicatePersona, duplicateVersionIn } from '../modules/manager-pure.js';

const persona = () => ({ sections: [], variants: {}, activePicks: {}, versions: [{ id: 'v1', name: 'Day', picks: {} }, { id: 'v2', name: 'Night', picks: {} }] });
const CTX = { characterId: '1', characters: [{ avatar: 'a.png', name: 'A' }, { avatar: 'b.png', name: 'B' }], groups: [{ id: 7, name: 'Trio' }] };

test('the open chat is its character, its group, or nobody', () => {
    assert.equal(characterKey(CTX), 'b.png');
    assert.equal(characterKey({ ...CTX, groupId: 7 }), 'group:7');
    assert.equal(characterKey({ ...CTX, characterId: undefined }), null);
    assert.equal(characterKey({ ...CTX, characterId: 9 }), null);
    assert.equal(characterKey(null), null);
    assert.deepEqual(['b.png', 'group:7', 'gone.png', 'group:8'].map(key => characterName(CTX, key)), ['B', 'Trio', null, null]);
});

test('a character has one version: a link moves, and an emptied list leaves nothing behind', () => {
    const p = persona();
    const [day, night] = p.versions;
    assert.equal(linkCharacter(p, day, 'a.png'), null);
    linkCharacter(p, day, 'b.png');
    assert.equal(linkCharacter(p, night, 'a.png'), day);
    assert.deepEqual([day.characters, night.characters], [['b.png'], ['a.png']]);
    assert.equal(linkedVersion(p, 'a.png'), night);
    assert.equal(unlinkCharacter(p, 'a.png'), night);
    assert.equal('characters' in night, false);
    assert.equal(unlinkCharacter(p, 'a.png'), null);
    // Linked twice to the same version: still once.
    linkCharacter(p, day, 'b.png');
    assert.deepEqual(day.characters, ['b.png']);
});

test('a hand-edited list is read without its strays', () => {
    assert.deepEqual(linkedCharacters({ characters: ['a.png', 3, '', null] }), ['a.png']);
    assert.deepEqual(linkedCharacters({ characters: 'a.png' }), []);
    assert.equal(linkedVersion(null, 'a.png'), null);
});

test('links follow a renamed character file in every persona', () => {
    const root = { personas: { x: persona(), y: persona(), z: null } };
    linkCharacter(root.personas.x, root.personas.x.versions[0], 'a.png');
    linkCharacter(root.personas.y, root.personas.y.versions[1], 'a.png');
    assert.equal(renameCharacterLinks(root, 'a.png', 'a2.png'), 2);
    assert.deepEqual(root.personas.y.versions[1].characters, ['a2.png']);
    assert.equal(renameCharacterLinks(root, 'a.png', 'a3.png'), 0);
});

test('a duplicated version is not linked; a duplicated persona keeps links of its own', () => {
    const p = persona();
    linkCharacter(p, p.versions[0], 'a.png');
    assert.equal(linkedCharacters(duplicateVersionIn(p, 'v1', undefined, 1)).length, 0);
    const copy = duplicatePersona(p);
    unlinkCharacter(copy, 'a.png');
    assert.deepEqual(p.versions[0].characters, ['a.png']);
});

test('a typed name: exact first, then any case when only one fits', () => {
    const p = persona();
    const versionNamed = (of, name) => namedAmong(of.versions, name, version => version.name);
    assert.equal(versionNamed(p, ' Night ').id, 'v2');
    assert.equal(versionNamed(p, 'day').id, 'v1');
    p.versions.push({ id: 'v3', name: 'DAY' });
    assert.equal(versionNamed(p, 'day'), null);
    assert.equal(versionNamed(p, 'DAY').id, 'v3');
    assert.equal(versionNamed(p, 'none'), null);
});

test('the command registers where SillyTavern has the classes, and goes on teardown', async () => {
    const commands = {};
    const of = { fromProps: props => props };
    const ctx = { SlashCommandParser: { commands, addCommandObject: command => { commands[command.name] = command; } }, SlashCommand: of, SlashCommandArgument: of };
    const ran = [];
    assert.equal(registerVersionCommand(ctx, { run: name => { ran.push(name); return 'Day'; }, names: () => [], help: 'h', argument: 'a' }), true);
    assert.equal(await commands['pm-version'].callback({}, 'Day'), 'Day');
    commands['pm-version'].callback({}, undefined);
    assert.deepEqual(ran, ['Day', '']);
    unregisterVersionCommand(ctx);
    assert.deepEqual(Object.keys(commands), []);
    assert.equal(registerVersionCommand({}, {}), false);
});
