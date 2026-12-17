// A name another module exports, used without being imported, throws only when its line runs: opening a
// version row failed that way while every other test passed (0.5.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const files = ['../index.js', ...readdirSync(new URL('../modules/', import.meta.url)).filter(name => name.endsWith('.js')).map(name => `../modules/${name}`)];
const sources = new Map(files.map(file => [file, read(file)]));
const exported = new Set([...sources.values()].flatMap(source => [...source.matchAll(/^export (?:async )?(?:function|const|let|class) (\w+)/gm)].map(match => match[1])));

// Comments and plain strings aside; template strings stay, as they hold code.
const codeOf = source => source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|\s)\/\/.*$/gm, '$1')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''").replace(/"(?:[^"\\\n]|\\.)*"/g, '""');

function unbound(source) {
    const code = codeOf(source);
    const imports = [...code.matchAll(/^import \{([\s\S]*?)\} from/gm)].flatMap(match => match[1].split(',').map(name => name.trim().split(/\s+as\s+/).at(-1)));
    const body = code.replace(/^import [\s\S]*?;$/gm, '');
    return [...exported].filter(name => !imports.includes(name)
        // Called or passed on as a value; a property, a key or a name declared here is none of it.
        && new RegExp(`(?<![.\\w$])${name}\\s*\\(|[(,]\\s*${name}\\s*[),]`).test(body)
        && !new RegExp(`(?:function|const|let|class)\\s+${name}\\b|function\\s*\\w*\\([^)]*\\b${name}\\b|\\b${name}\\s*=>|\\([^()]*\\b${name}\\b[^()]*\\)\\s*=>|(?:const|let) [{[][^;=]*\\b${name}\\b[^;=]*[}\\]] =`).test(body));
}

test('every module imports what it uses of the others', () => {
    assert.ok(exported.has('linkName') && exported.size > 100);
    for (const [file, source] of sources) assert.deepEqual(unbound(source), [], file);
    // The check sees the import that was missing.
    assert.deepEqual(unbound(sources.get('../modules/manager.js').replace(' linkName,', '')), ['linkName']);
});
