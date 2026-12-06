// 0.3.16 screen and touch regressions that only the stylesheet's text can show: the fallback
// below is for browsers without relative colour syntax, which the smoke browser is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('without relative colour syntax a panel\'s text follows its system-colour ground', () => {
    const at = css.indexOf('@supports not (color: rgb(from white r g b))');
    assert.ok(at !== -1, 'fallback block missing');
    const fallback = css.slice(at);
    assert.match(fallback, /--pm-on-mass:\s*Canvas;/);
    assert.match(fallback, /\.pm-panel\s*\{\s*--pm-ink:\s*CanvasText;\s*\}/);
});

test('controls take the panel ink, never the theme body colour directly', () => {
    // A control that named the theme colour would keep it on the fallback's Canvas ground.
    const direct = css.split('\n').filter(line => /^\s*color:\s*var\(--SmartThemeBodyColor\)/.test(line));
    assert.deepEqual(direct, []);
});

test('dropdown options pair their text with their ground', () => {
    const rule = css.match(/:is\(\.pm-panel, \.pm-settings\) select :is\(option, optgroup\)\s*\{([^}]*)\}/);
    assert.ok(rule, 'option rule missing');
    assert.match(rule[1], /background:\s*var\(--pm-on-mass/);
    assert.match(rule[1], /color:\s*var\(--pm-mass\)/);
});
