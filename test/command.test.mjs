// Command arguments read the way SillyTavern reads them (test/browser/st-command.js, a port of
// 1.19.1): every name reaches the command as typed, with the macro engine on or off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
    quoteArg, COMMAND_PARSER_FLAGS, commandSafeKey, commandSafeText, keyShadowed, planPersonaDelete,
} from '../modules/quickbar-pure.js';

vm.runInThisContext(readFileSync(new URL('./browser/st-command.js', import.meta.url), 'utf8'));
const st = globalThis.__stCommand;

// What a command run by this extension receives as name=, and as its unnamed argument.
const ENGINES = [true, false];
const passes = engine => (engine ? 2 : 1);
const named = (value, engine) => {
    const [cmd] = st.parse(`/persona-update persona="k.png" name=${quoteArg(value, { braceUnescapes: passes(engine) })}`, COMMAND_PARSER_FLAGS);
    return st.deliver(cmd.named.name, { engine });
};
const unnamed = (value, engine) => {
    const [cmd] = st.parse(`/persona-set mode=lookup ${quoteArg(value, { braceUnescapes: passes(engine) })}`, COMMAND_PARSER_FLAGS);
    return st.deliverUnnamed(cmd.unnamed, { engine });
};
const arrivesAsTyped = (values, label) => {
    for (const engine of ENGINES) {
        for (const value of values) {
            assert.equal(named(value, engine), value, `${label} name= ${JSON.stringify(value)} engine=${engine}`);
            assert.equal(unnamed(value, engine), value, `${label} unnamed ${JSON.stringify(value)} engine=${engine}`);
        }
    }
};

test('the port reads SillyTavern\'s own examples of strict escaping', () => {
    // From the comment on SlashCommandParser.testSymbol: what each line shows as toasts.
    const toasts = line => st.parse(line, COMMAND_PARSER_FLAGS).map(cmd => st.deliverUnnamed(cmd.unnamed));
    assert.deepEqual(toasts('/echo abc | /echo def'), ['abc', 'def']);
    assert.deepEqual(toasts('/echo abc \\| /echo def'), ['abc | /echo def']);
    assert.deepEqual(toasts('/echo abc \\\\| /echo def'), ['abc \\', 'def']);
    assert.deepEqual(toasts('/echo abc \\\\\\| /echo def'), ['abc \\| /echo def']);
    assert.deepEqual(toasts('/echo abc \\\\\\\\| /echo def'), ['abc \\\\', 'def']);
});

test('names with backslashes, quotes, pipes and braces reach the command as typed', () => {
    arrivesAsTyped([
        'Alice', '¯\\_(ツ)_/¯', 'end\\', '\\', '\\\\', 'a\\"b', 'a\\\\"b', '"quoted"', 'a"', '"',
        'a|b', 'a\\|b', '{x}', '\\{x\\}', 'c\\{d}', '{{user}}', 'x}}', '{{', '}{', '\\}\\{',
        'C:\\Users\\', '한글 이름\\', '  spaced  ', '{:', ':}', 'a\\\\\\"b\\\\',
    ], 'typed');
});

test('control characters and macro text other than the markers reach the command as typed', () => {
    // The strict parser keeps a newline inside quotes, and escaped braces never form a macro, so
    // the macro engine's {{trim}} step finds none.
    arrivesAsTyped(['a\nb', 'tab\tx', 'cr\r', '{{trim}}', 'x\n{{trim}}\ny', '{{pipe}}', '{{var::x}}', '{{getvar::x}}'], 'macro text');
    assert.equal(quoteArg('a\nb'), '"a\nb"');
});

test('every short string over the escaping characters goes through unchanged', () => {
    const alphabet = ['\\', '"', '{', '}', '|', 'a', ' ', '\n'];
    let level = [''];
    const all = [''];
    for (let length = 1; length <= 5; length++) {
        level = level.flatMap(prefix => alphabet.map(ch => prefix + ch));
        all.push(...level);
    }
    for (const engine of ENGINES) {
        for (const value of all) {
            const quoted = quoteArg(value, { braceUnescapes: passes(engine) });
            assert.ok(!quoted.includes('{{') && !quoted.includes('}}'), `opens a macro: ${quoted}`);
            assert.equal(named(value, engine), value, `name= ${JSON.stringify(value)} engine=${engine}`);
            assert.equal(unnamed(value, engine), value, `unnamed ${JSON.stringify(value)} engine=${engine}`);
        }
    }
});

test('the commands run with strict escaping: the loose parser loses a backslash before the quote', () => {
    assert.deepEqual({ ...COMMAND_PARSER_FLAGS }, { 1: true, 2: false });
    const line = `/persona-update persona="k.png" name=${quoteArg('end\\')}`;
    assert.equal(st.deliver(st.parse(line, COMMAND_PARSER_FLAGS)[0].named.name), 'end\\');
    assert.throws(() => st.parse(line, {}), st.ParserError);
});

test('only the legacy markers, which no escaping keeps, are kept out of commands', () => {
    for (const text of ['Alice', 'a\\b', '{{trim}}', '<b>', 'x<user', 'tab\there']) assert.equal(commandSafeText(text), true, text);
    for (const text of ['<USER>', 'me<user>', '<Bot>', '<char> fan', '<GROUP>', 'it<CharIfNotGroup>']) assert.equal(commandSafeText(text), false, text);
    for (const key of ['a\\b.png', 'end\\.png', 'a"b|c{d}.png', 'x{{trim}}.png', 'tab\there.png', '1700000000001-bob.png']) {
        assert.equal(commandSafeKey(key), true, key);
    }
    for (const key of ['me<USER>.png', '']) assert.equal(commandSafeKey(key), false, key);
});

test('a key the persona in use answers to by name cannot be named by a command', () => {
    // findPersona takes the persona in use when its name matches, case and accents ignored.
    const personas = { 'in-use.png': 'Bob.PNG', 'bob.png': 'Bob', 'other.png': 'Ève', 'eve.png': 'Eve' };
    assert.equal(keyShadowed('bob.png', personas, 'in-use.png'), true);
    assert.equal(keyShadowed('in-use.png', personas, 'in-use.png'), false);
    assert.equal(keyShadowed('eve.png', personas, 'in-use.png'), false);
    assert.equal(keyShadowed('eve', { 'x.png': 'Ève' }, 'x.png'), true);
    assert.equal(keyShadowed('bob.png', personas, null), false);
    const plan = planPersonaDelete(['bob.png', 'other.png'], personas, 'in-use.png');
    assert.deepEqual(plan.targets, ['other.png']);
    assert.deepEqual(plan.unsafe, ['bob.png']);
});
