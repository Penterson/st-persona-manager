// Integration pass of 0.4.0: leftovers of the rework, the pieces that spanned two packages, and
// the release numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { STRINGS } from '../modules/strings.js';

const source = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const moduleNames = readdirSync(new URL('../modules/', import.meta.url)).filter(f => f.endsWith('.js'));
// Every module but the string table, as one text.
const code = ['index.js', ...moduleNames.filter(f => f !== 'strings.js').map(f => `modules/${f}`)].map(source).join('\n');

function leafKeys(node, prefix = [], out = []) {
    for (const [key, value] of Object.entries(node)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) leafKeys(value, [...prefix, key], out);
        else out.push([...prefix, key]);
    }
    return out;
}

test('strings: no key is left behind by a removed screen or button', () => {
    const escape = text => text.replace(/[-$]/g, '\\$&');
    const unused = leafKeys(STRINGS).filter(path => {
        const leaf = escape(path[path.length - 1]);
        const group = escape(path[path.length - 2] ?? '');
        // Read as group.leaf, or looked up by a stored value (a quoted key).
        return !new RegExp(`\\b${group}\\s*\\??\\.\\s*${leaf}\\b`).test(code) && !new RegExp(`['"]${leaf}['"]`).test(code);
    }).map(path => path.join('.'));
    assert.deepEqual(unused, []);
});

test('the module scan actually reads the modules', () => {
    assert.ok(code.includes('STRINGS.quick.divergedBanner'));
    assert.ok(leafKeys(STRINGS).length > 500);
});

test('quickbar.js: a chat-scope rename to the name the list already holds catches name1 up', () => {
    const text = source('modules/quickbar.js');
    const start = text.indexOf('async function applyPersonaNameNow');
    const body = text.slice(start, text.indexOf('\nasync function', start + 10));
    const same = body.indexOf('if (previous === name) {');
    assert.ok(same > 0, 'the early exit is a block now');
    const block = body.slice(same, body.indexOf('// The duplicate-name rule'));
    // Unchanged only when nothing is left to do; otherwise the switch runs with no map write.
    assert.match(block, /!toChat \|\| \(getState\(\)\?\.avatar \?\? null\) !== avatar \|\| ctx\.name1 === name/);
    assert.match(block, /await switchPersona\(avatar, name, \{ closeOnDone, quiet, announce: false \}\)/);
    assert.ok(!block.includes('personas[avatar] ='), 'no map write, so nothing to roll back');
});

test('the import hold has its own banner text in both screens', () => {
    const quick = source('modules/quickbar.js');
    const manager = source('modules/manager.js');
    assert.match(quick, /export function importHeld\(persona, avatar\)/);
    assert.match(quick, /if \(importHeld\(s\?\.persona, s\?\.avatar\)\) return STRINGS\.quick\.divergedBannerImported;/);
    assert.match(manager, /importHeld\(s\.persona, s\.avatar\)\s*\? STRINGS\.quick\.divergedBannerImported/);
    assert.ok(STRINGS.quick.divergedBannerImported.endsWith('불일치'));
});

test('settings drawer: the composited ground is set at each unfold', () => {
    const text = source('modules/settings-ui.js');
    assert.match(text, /if \(!collapsed\) \{ applyGround\(box\); refreshSettings\(\); \}/);
});

test('release numbers agree: manifest, package and the first changelog heading', () => {
    const manifest = JSON.parse(source('manifest.json')).version;
    const pkg = JSON.parse(source('package.json')).version;
    const heading = /^## (\d+\.\d+\.\d+): .+ \((\d{4}-\d{2}-\d{2})\)$/m.exec(source('CHANGELOG.md'));
    assert.equal(manifest, pkg);
    assert.ok(heading, 'the changelog starts with a version heading');
    assert.equal(heading[1], manifest);
});

test('no long dash in the first changelog section or the README', () => {
    const changelog = source('CHANGELOG.md');
    const first = changelog.slice(changelog.indexOf('## '), changelog.indexOf('\n## ', changelog.indexOf('## ') + 3));
    assert.ok(!/[—–]/.test(first));
    assert.ok(!/[—–]/.test(source('README.md')));
});
