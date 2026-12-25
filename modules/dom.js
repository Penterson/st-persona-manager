// DOM helpers shared by the three screens (quick panel, manager, settings). None keeps a context, a
// state snapshot or a node past the call that made it.
import { MODULE_NAME } from './store.js';
import { isTextEntry } from './quickbar-pure.js';

/* Element construction */

export function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

// A type=button button that runs onClick, or is drawn disabled (pm-disabled).
export function button(className, label, onClick, enabled = true) {
    const btn = el('button', className, label);
    btn.type = 'button';
    if (enabled) btn.addEventListener('click', onClick);
    else disable(btn);
    return btn;
}

/* Turns a labelled copy button into a quiet icon button (SillyTavern's own persona and message rows use
   icon buttons for copy, rename and the like). The label stays as the accessible name, the
   tooltip and hidden text; the glyph is drawn here, so it needs no icon font. */
const COPY_ICON = 'M9 3h9a2 2 0 0 1 2 2v11h-2V5H9V3zM6 7h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm0 2v10h8V9H6z';
export function asCopyIcon(btn) {
    const label = btn.textContent;
    btn.textContent = '';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', COPY_ICON);
    svg.append(path);
    btn.append(svg, el('span', 'pm-sr', label));
    btn.classList.add('pm-iconbtn');
    if (!btn.title) btn.title = label;
    if (!btn.getAttribute('aria-label')) btn.setAttribute('aria-label', label);
    return btn;
}

export function disable(node) {
    node.disabled = true;
    node.classList.add('pm-disabled');
}

// A part of a screen out of use while something runs, for the keyboard and a screen reader as well. The one with
// the focus takes no taps, but keeps the focus: inert would throw it out to the page.
export function holdPart(node, on) {
    node.classList.toggle('pm-disabled', on);
    node.inert = on && !node.contains(document.activeElement);
}

// A native select over [value, label] pairs: Android's picker beats a custom list.
export function selectOf(className, options, value, onChange) {
    const select = el('select', className);
    for (const [optionValue, label] of options) {
        const option = el('option', null, label);
        option.value = String(optionValue);
        select.append(option);
    }
    if (value !== undefined) select.value = value;
    if (onChange) select.addEventListener('change', () => onChange(select.value));
    return select;
}

// A label row holding a checkbox and its name: the whole row is the target.
export function checkRow(name, checked, enabled, onChange) {
    const row = el('label', 'pm-quickbar-labelrow');
    const checkbox = el('input', 'pm-checkbox');
    checkbox.type = 'checkbox';
    checkbox.checked = checked;
    checkbox.disabled = !enabled;
    checkbox.addEventListener('change', onChange);
    row.append(checkbox, el('span', 'pm-quickbar-labelname', name));
    return row;
}

/* A new-group field and its button. onSubmit answers false to keep the text; otherwise the field
   empties and blurs, ending the typing session a held redraw waits on. */
export function newGroupRow({ placeholder, aria, buttonClass, buttonLabel, enabled, onSubmit }) {
    const row = el('div', 'pm-quickbar-newlabel');
    const input = el('input', 'pm-quickbar-newlabel-input');
    input.type = 'text';
    input.placeholder = placeholder;
    input.disabled = !enabled;
    if (aria) input.setAttribute('aria-label', aria);
    const submit = () => {
        // Nothing to name yet: the button points at the field.
        if (!input.value.trim()) { input.focus(); return; }
        if (onSubmit(input.value) === false) return;
        input.value = '';
        input.blur();
    };
    // An Enter that commits a hangul composition must not submit.
    input.addEventListener('keydown', e => {
        if (isComposingKey(e)) return;
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    const addBtn = el('button', buttonClass, buttonLabel);
    addBtn.type = 'button';
    addBtn.disabled = !enabled;
    if (enabled) addBtn.addEventListener('click', submit);
    row.append(input, addBtn);
    return row;
}

/* Listener bookkeeping */

// Registers a listener with its removal, so teardown is one loop.
export function track(list, target, type, fn) {
    target.addEventListener(type, fn);
    list.push(() => target.removeEventListener(type, fn));
}

export function runCleanups(list) {
    for (const off of list.splice(0)) {
        try { off(); } catch (e) { console.warn(`[${MODULE_NAME}] cleanup failed`, e); }
    }
}

/* Clipboard */

/* Copies text; answers a promise of whether it landed. Call it straight from the tap handler, with
   no await before it: the fallback needs the gesture. On an insecure origin (a phone opening
   SillyTavern over a LAN http address) navigator.clipboard does not exist, so the textarea path is
   the main one there. host is the open pm dialog: under showModal body is inert and a field on it
   cannot take the selection. env stands in for the globals in tests. */
export function copyText(text, host, env = globalThis) {
    const value = String(text ?? '');
    const viaField = () => {
        try { return copyViaField(value, host, env.document); } catch { return false; }
    };
    try {
        const clip = env.isSecureContext ? env.navigator?.clipboard : null;
        if (clip && typeof clip.writeText === 'function') {
            return Promise.resolve(clip.writeText(value)).then(() => true, viaField);
        }
    } catch { /* falls through to the field */ }
    return Promise.resolve(viaField());
}

function copyViaField(value, host, doc) {
    if (!doc || typeof doc.execCommand !== 'function') return false;
    const parent = host?.isConnected ? host : doc.body;
    if (!parent) return false;
    const field = doc.createElement('textarea');
    field.value = value;
    // Read-only and inputmode none: the selection is taken without raising the keyboard.
    field.readOnly = true;
    field.setAttribute('inputmode', 'none');
    field.setAttribute('aria-hidden', 'true');
    field.tabIndex = -1;
    // 16px, or the browser zooms into a focused field.
    field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;';
    const before = doc.activeElement;
    parent.append(field);
    try {
        field.focus({ preventScroll: true });
        field.select();
        field.setSelectionRange(0, value.length);
        return doc.execCommand('copy') === true;
    } finally {
        field.remove();
        try { before?.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ }
    }
}

/* The panel ground. style.css takes the theme's blur tint at full alpha as the ground and the body
   colour as the ink. A translucent light tint over a dark page (or the reverse) then gives a ground
   the ink cannot be read on, so that case is composited here and set inline. */

const GROUND_CONTRAST = 4.5;

// An rgb()/rgba()/color(srgb)/hex colour as { r, g, b, a } (channels 0..255), or null.
export function parseColor(text) {
    const source = String(text ?? '').trim().toLowerCase();
    const hex = /^#([0-9a-f]{3,8})$/.exec(source)?.[1];
    if (hex && [3, 4, 6, 8].includes(hex.length)) {
        const wide = hex.length <= 4 ? [...hex].map(digit => digit + digit).join('') : hex;
        const at = index => parseInt(wide.slice(index * 2, index * 2 + 2), 16);
        return { r: at(0), g: at(1), b: at(2), a: wide.length === 8 ? at(3) / 255 : 1 };
    }
    const fn = /^(rgba?|color)\(([^()]*)\)$/.exec(source);
    if (!fn) return null;
    const unit = fn[1] === 'color';
    const parts = fn[2].replace(/[,/]/g, ' ').split(/\s+/).filter(Boolean);
    if (unit && parts.shift() !== 'srgb') return null;
    if (parts.length !== 3 && parts.length !== 4) return null;
    const number = (part, percentOf) => (part.endsWith('%') ? parseFloat(part) / 100 * percentOf : parseFloat(part));
    const [r, g, b] = parts.slice(0, 3).map(part => number(part, 255) * (unit && !part.endsWith('%') ? 255 : 1));
    const a = parts.length === 4 ? number(parts[3], 1) : 1;
    if (![r, g, b, a].every(Number.isFinite)) return null;
    const clamp = (value, max) => Math.min(max, Math.max(0, value));
    return { r: clamp(r, 255), g: clamp(g, 255), b: clamp(b, 255), a: clamp(a, 1) };
}

function luminance({ r, g, b }) {
    const linear = value => {
        const c = value / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

// WCAG contrast ratio of two opaque colours.
export function contrastOf(one, other) {
    const [low, high] = [luminance(one), luminance(other)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
}

/* The opaque ground for a tint and an ink (CSS colour texts), or null to keep style.css's own: an
   opaque tint, one whose colour at full alpha already reads against the ink (every stock theme),
   or a colour that does not parse. Otherwise the tint over black or white, whichever the ink reads
   on, and that base itself when even the mix falls short. */
export function opaqueGround(tintText, inkText) {
    const tint = parseColor(tintText);
    const ink = parseColor(inkText);
    if (!tint || !ink || tint.a >= 1) return null;
    if (contrastOf(tint, ink) >= GROUND_CONTRAST) return null;
    const black = { r: 0, g: 0, b: 0 };
    const white = { r: 255, g: 255, b: 255 };
    const base = contrastOf(black, ink) >= contrastOf(white, ink) ? black : white;
    const over = channel => Math.round(tint[channel] * tint.a + base[channel] * (1 - tint.a));
    const mixed = { r: over('r'), g: over('g'), b: over('b') };
    const ground = contrastOf(mixed, ink) >= GROUND_CONTRAST ? mixed : base;
    return `rgb(${ground.r}, ${ground.g}, ${ground.b})`;
}

// Sets (or clears) the composited ground on a .pm-panel or .pm-settings node already in the page.
// Not without relative colour syntax: style.css then pairs the system's own ground and text, and a
// ground chosen for the theme's text would not go with them.
export function applyGround(node) {
    if (!node?.style || typeof getComputedStyle !== 'function') return;
    if (!globalThis.CSS?.supports?.('color', 'rgb(from white r g b)')) return;
    const theme = getComputedStyle(node);
    const ground = opaqueGround(theme.getPropertyValue('--SmartThemeBlurTintColor'), theme.getPropertyValue('--SmartThemeBodyColor'));
    if (ground) node.style.setProperty('--pm-on-mass', ground);
    else node.style.removeProperty('--pm-on-mass');
}

/* Modal hosts. Every screen rides a top-layer <dialog>: some themes transform an ancestor,
   which breaks position: fixed, and the top layer ignores ancestor transforms. */

// Shows a host as a modal, or (no showModal, or it threw) as a plain open dialog; answers which.
export function showHost(host) {
    try { host.showModal(); return true; } catch { host.setAttribute('open', ''); return false; }
}

/* Builds, shows and focuses a host. ESC and Android back fire cancel, routed to onCancel;
   without showModal there is no cancel, so an ESC pressed inside stands in. */
export function openHost(id, className, label, children, onCancel) {
    const host = document.createElement('dialog');
    host.id = id;
    host.className = className;
    // On the dialog itself, which takes the focus: a screen reader read it out nameless.
    host.setAttribute('aria-label', label);
    host.tabIndex = -1;
    blockDrawerClose(host);
    blockHotkeys(host);
    host.addEventListener('cancel', e => {
        // A file picker backed out of fires a bubbling cancel on its input, which is inside.
        if (e.target !== host) return;
        e.preventDefault();
        onCancel(e);
    });
    host.append(...children);
    document.body.append(host);
    holdStrayKeys(host);
    scrollByKeys(host);
    // Per open, so a theme change is picked up.
    for (const child of children) if (child?.classList?.contains('pm-panel')) applyGround(child);
    const modal = showHost(host);
    // Focus starts neutral, not on the first control.
    try { host.focus(); } catch { /* focus is best effort */ }
    if (!modal) host.addEventListener('keydown', e => { if (!isComposingKey(e) && e.key === 'Escape') onCancel(); });
    return host;
}

export function closeHost(id) {
    const host = document.getElementById(id);
    if (!host) return;
    // Closed by a tap: a second tap of the same double tap would land on SillyTavern under the screen. Counted
    // from when the tap was handled, which a page busy with a long chat does late.
    if (lastTap && performance.now() - lastTap.handled < 250) lastTap.closed = true;
    try { if (typeof host.close === 'function') host.close(); } catch { /* already closed */ }
    host.remove();
    strayKeys.get(host)?.();
}

// Android fires scroll, not resize, when it pans a focused field into view.
export function trackViewport(cleanups, onChange) {
    if (!globalThis.visualViewport) return;
    track(cleanups, globalThis.visualViewport, 'resize', onChange);
    track(cleanups, globalThis.visualViewport, 'scroll', onChange);
}

/* Focus across a redraw. A rebuilt control takes the focus with it and leaves it on the page
   behind the screen, where Tab starts over and a key reaches SillyTavern's hotkeys. The control that
   reads the same (or is marked the same, data-pm-focus, where its words change with its press) gets it back
   when it was held by keyboard; otherwise the dialog itself, which shows nothing and opens no keyboard.
   Text fields keep their own rules (typingHold). */
export function keepingFocus(panel, rebuild) {
    const held = document.activeElement;
    const inside = !!held && held !== panel && !!panel?.contains(held);
    const like = inside ? `${held.tagName.toLowerCase()}${held.classList[0] ? `.${held.classList[0]}` : ''}` : '';
    const nameOf = node => node.dataset.pmFocus ?? controlName(node);
    const name = inside ? nameOf(held) : '';
    const same = () => [...panel.querySelectorAll(like)].filter(node => nameOf(node) === name);
    const nth = inside && held.matches(':focus-visible') && !isTextEntry(held) ? same().indexOf(held) : -1;
    rebuild();
    if (inside && !held.isConnected && document.activeElement === document.body) {
        const again = nth === -1 ? null : same();
        const target = again?.[nth] ?? again?.at(-1) ?? null;
        // A part put on hold gives the focus no place (holdPart).
        const part = target?.closest('[inert]');
        if (part) part.inert = false;
        (target && !target.disabled ? target : panel.closest('dialog'))?.focus?.({ preventScroll: true });
    }
}

/* Images carried across a redraw */

// Thumbnails kept by class and address, so a redraw neither decodes a picture again nor shows it
// empty. harvest() collects a subtree's, take() reuses one or makes a lazy <img>, clear() drops
// whatever no new row claimed.
export function imagePool(selector) {
    const pool = new Map();
    return {
        harvest(node) {
            for (const img of node?.querySelectorAll?.(selector) ?? []) {
                const key = `${img.className}|${img.getAttribute('src')}`;
                if (!pool.has(key)) pool.set(key, img);
            }
        },
        take(className, url) {
            const key = `${className}|${url}`;
            const kept = pool.get(key);
            if (kept) { pool.delete(key); return kept; }
            return lazyImg(className, url);
        },
        clear: () => pool.clear(),
    };
}

/* Frame scheduling */

// Runs fn once on the next animation frame however often it is scheduled (at once without
// requestAnimationFrame); pending() tells whether a run is queued.
export function frameTask(fn) {
    let frame = 0;
    return {
        schedule() {
            if (frame) return;
            if (typeof requestAnimationFrame !== 'function') { fn(); return; }
            frame = requestAnimationFrame(() => { frame = 0; fn(); });
        },
        cancel() {
            if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
            frame = 0;
        },
        pending: () => frame !== 0,
    };
}

// Runs fn once, ms after the last schedule(); cancel() drops a pending run.
export function debounced(fn, ms) {
    let timer = 0;
    return {
        schedule(wait = ms) {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => { timer = 0; fn(); }, wait);
        },
        cancel() {
            if (timer) clearTimeout(timer);
            timer = 0;
        },
        // Now, where a run is waited for. Answers what it answers.
        flush() {
            if (!timer) return undefined;
            this.cancel();
            return fn();
        },
    };
}

/* Sizes a panel to visualViewport, which tracks the on-screen keyboard (vh does not), at most
   once per frame. measure(height, vv, panel) answers style properties, each written only when
   it changed: every write invalidates layout.
   While the page is pinch zoomed the panel is measured on the view as it would be at scale 1: the
   visible height times the scale, at the offset of the last fit at scale 1. A pinch then magnifies
   the panel like the rest of the page and a pan moves over it; fitted to the zoomed view, it shrank
   with every zoom step and moved under the finger with every pan, so taps landed on the wrong
   control. A keyboard or a rotation changes that height, so the panel still follows them. */
const ZOOMED_SCALE = 1.01;
let restOffset = { top: 0, left: 0 };

function unzoomedView(vv) {
    const scale = vv.scale || 1;
    return { height: vv.height * scale, width: vv.width * scale, offsetTop: restOffset.top, offsetLeft: restOffset.left, scale: 1 };
}

export function viewportFit(panelId, measure) {
    const written = new Map();
    const fit = () => {
        const panel = document.getElementById(panelId);
        const live = globalThis.visualViewport;
        const zoomed = (live?.scale ?? 1) > ZOOMED_SCALE;
        if (live && !zoomed) restOffset = { top: live.offsetTop ?? 0, left: live.offsetLeft ?? 0 };
        const vv = zoomed ? unzoomedView(live) : live;
        const height = vv?.height ?? globalThis.innerHeight ?? 0;
        if (!panel || !height) return;
        for (const [prop, value] of Object.entries(measure(height, vv, panel))) {
            if (written.get(prop) === value) continue;
            written.set(prop, value);
            panel.style.setProperty(prop, value);
        }
    };
    const task = frameTask(fit);
    return { fit, schedule: () => task.schedule(), cancel: () => task.cancel(), forget: () => written.clear() };
}

/* Typing room. On a touch screen the keyboard leaves a panel little height, so while it is up for
   a field in the panel, the panel carries pm-typing (style.css drops the parts that can wait).
   The keyboard counts as up when the visible height is a fifth under the tallest seen at that
   width: a field keeps its focus after the keyboard is put away, and the dropped parts come back.
   Both are measured unzoomed (times the pinch scale), so a pinch zoom is not taken for the
   keyboard. Called from a fit; a change waits out a press under way, or the control under the
   finger would move before its click lands, and refit runs once the press ends. */
const tallestAt = new Map();

function keyboardUp(vv) {
    const scale = vv?.scale || 1;
    const height = (vv?.height ?? 0) * scale;
    const width = Math.round((vv?.width ?? 0) * scale);
    if (!height || !width) return false;
    if (!tallestAt.has(width) && tallestAt.size >= 8) tallestAt.clear();
    const tallest = Math.max(tallestAt.get(width) ?? 0, height);
    tallestAt.set(width, tallest);
    return height < tallest * 0.8;
}

export function typingRoom(panel, vv, refit) {
    const keyboard = keyboardUp(vv);
    const coarse = !!globalThis.matchMedia?.('(pointer: coarse)')?.matches;
    const active = document.activeElement;
    const typing = keyboard && coarse && !!active && panel.contains(active) && isTextEntry(active);
    const was = panel.classList.contains('pm-typing');
    if (typing === was) return typing;
    if (pressedInside(panel)) {
        afterGesture(refit);
        return was;
    }
    panel.classList.toggle('pm-typing', typing);
    return typing;
}

// Whether a select in the panel has its list of choices on screen. A browser that cannot say answers no.
function choicesShown(panel) {
    const node = document.activeElement;
    if (node?.tagName !== 'SELECT' || !panel.contains(node)) return false;
    try { return node.matches(':open'); } catch { return false; }
}

// How long until a draw held by an open list asks again: closing one without a choice says nothing.
const CHOICES_ASK_MS = 250;

/* Redraws held while the user types: rebuilding a focused field drops a hangul composition in
   progress, so a draw waits for the blur, then for the gesture that caused it. */
export function typingHold(scheduleDraw) {
    let asking = false;
    let field = null;
    return {
        held: false,
        // Whether the draw must wait; arms one release on the field's blur.
        wait(panel) {
            // A list of choices closes with its select: a picture or a token count arriving shut it.
            if (choicesShown(panel)) {
                if (!asking) { asking = true; setTimeout(() => { asking = false; scheduleDraw(); }, CHOICES_ASK_MS); }
                return true;
            }
            let active = document.activeElement;
            // iOS keeps the focus in a field when a button is tapped, which held every draw until the
            // keyboard was put away: a button pressed in the panel leaves the field, as a mouse does.
            if (active && panel.contains(active) && isTextEntry(active) && leftByPress(panel, active)) {
                active.blur();
                // Read again: a wait armed on a field already left would never end.
                active = document.activeElement;
            }
            // The field went with a list rebuilt in place, which Safari and Firefox tell nobody: the wait for its
            // blur never ended, and the screen stood still until it was closed.
            if (this.held && field && !field.isConnected) this.held = false;
            if (this.held) return true;
            if (!active || !panel.contains(active) || !isTextEntry(active)) return false;
            this.held = true;
            field = active;
            active.addEventListener('blur', () => afterGesture(() => { this.held = false; scheduleDraw(); }), { once: true });
            return true;
        },
    };
}

// A control other than a text field pressed in the panel a moment ago, while the field kept the focus.
function leftByPress(panel, field) {
    const target = lastPress?.target;
    // Pressed after the field took the focus: a press that put the focus there (the search button
    // whose draw focuses the field) is not one that left it.
    if (!target || lastPress.seq < focusSeq || Date.now() - lastPress.at > 1500 || !panel.contains(target) || field.contains(target)) return false;
    const control = target.closest?.(PRESSABLE);
    return !!control && panel.contains(control) && !isTextEntry(control) && control.tagName !== 'LABEL';
}

/* The same as a question comes up: its popup gives the focus back to the field as it closes, and the draw showing what
   the answer did waited for the keyboard to be put away, over a text no longer the one in use. Asked by a key
   (Escape on a PC), the field keeps the caret. */
export function leaveFieldByPress() {
    const field = globalThis.document?.activeElement;
    const panel = field?.closest?.('.pm-panel');
    if (panel && isTextEntry(field) && leftByPress(panel, field)) field.blur();
}

// A field's text and selection, carried across a rebuild.
export function fieldSnapshot(input) {
    return input ? { value: input.value, start: input.selectionStart, end: input.selectionEnd } : null;
}

export function restoreField(input, snap) {
    if (!input || !snap) return;
    input.value = snap.value;
    if (snap.start != null && snap.end != null && typeof input.setSelectionRange === 'function') {
        input.setSelectionRange(snap.start, snap.end);
    }
}

// Focuses the field marked data-pm-focus once a draw is done, centred: merely scrolled into view,
// it can sit behind a sticky header or footer.
export function focusMarked(panel) {
    const input = panel?.querySelector('input[data-pm-focus]');
    if (!input) return;
    delete input.dataset.pmFocus;
    input.scrollIntoView?.({ block: 'center' });
    input.focus?.({ preventScroll: true });
}

/* SillyTavern interaction rules */

// SillyTavern closes its drawers on pointer events outside them, and a panel on body counts as
// outside. Nothing is prevented, so the touch and mouse listeners are passive.
export function blockDrawerClose(node) {
    for (const type of ['touchstart', 'mousedown', 'click']) {
        node.addEventListener(type, e => e.stopPropagation(), { passive: type !== 'click' });
    }
}

/* SillyTavern's hotkeys listen on the document (1.19.1: RossAscends-mods.js processHotkeys, script.js)
   and stand back only for a popup of its own. Pressed in a screen of ours, Ctrl+Enter sent the
   message being typed or wrote the last reply anew, Alt+Enter continued it, an arrow key on a
   select swiped it, and the Escape that closes the screen also stopped a reply being written. */
function blockHotkeys(node) {
    for (const type of ['keydown', 'keyup']) node.addEventListener(type, e => e.stopPropagation());
}

/* The focus starts on the dialog itself (openHost), outside the box that scrolls, so the keys that move
   through a page moved nothing until something in the box had been clicked. */
const LINE_PX = 40;

function scrollByKeys(host) {
    host.addEventListener('keydown', e => {
        // With Shift the keys draw out a selection made by dragging; only the space bar turns round.
        if (e.ctrlKey || e.altKey || e.metaKey || (e.shiftKey && e.key !== ' ')) return;
        const scroll = host.querySelector('.pm-scroll');
        // A control outside the box that scrolls (a tab, a header button) has no use for these keys but Space.
        const idle = e.target === host || (!scroll?.contains(e.target) && !isTextEntry(e.target) && e.target.tagName !== 'SELECT' && e.key !== ' ');
        if (!scroll || !idle) return;
        const page = scroll.clientHeight * 0.9;
        const by = { Home: -Infinity, End: Infinity, PageUp: -page, PageDown: page, ' ': e.shiftKey ? -page : page, ArrowUp: -LINE_PX, ArrowDown: LINE_PX }[e.key];
        if (by === undefined) return;
        e.preventDefault();
        scroll.scrollTop = Math.min(scroll.scrollHeight, Math.max(0, scroll.scrollTop + by));
    });
}

/* The focus also leaves an open screen without a tap elsewhere: a field put away with Enter, a control
   a redraw replaced under a question. It is then on the page behind, where blockHotkeys hears nothing: an
   arrow key swiped the reply, Ctrl+Enter wrote it anew. Such a key goes no further, and the focus comes back
   to the screen. A key inside any other open dialog (SillyTavern's popup) is that dialog's. */
const strayKeys = new WeakMap();

function holdStrayKeys(host) {
    const hold = e => {
        // Put aside for a popup drawn as a plain div (quickbar.js dropHost), the screen has no say.
        if (!host.open || (e.target !== document.body && e.target !== document.documentElement)) return;
        e.stopPropagation();
        if (e.type === 'keydown') host.focus?.({ preventScroll: true });
    };
    for (const type of ['keydown', 'keyup']) globalThis.addEventListener?.(type, hold, true);
    strayKeys.set(host, () => {
        strayKeys.delete(host);
        for (const type of ['keydown', 'keyup']) globalThis.removeEventListener?.(type, hold, true);
    });
}

// A hangul composition commits with an Enter whose keyCode is 229.
export function isComposingKey(e) {
    return e.isComposing || e.keyCode === 229;
}

/* Gives a div row what a button has: tab order, a role (unless the caller set one, e.g.
   checkbox in select mode), and Enter/Space. Space is prevented, or it scrolls the panel. */
export function makeRowActivatable(node, onActivate) {
    if (!node || typeof onActivate !== 'function') return node;
    if (!node.hasAttribute('role')) node.setAttribute('role', 'button');
    node.tabIndex = 0;
    node.addEventListener('click', onActivate);
    node.addEventListener('keydown', e => {
        if (isComposingKey(e)) return;
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onActivate(e);
    });
    return node;
}

/* Small shared pieces of markup */

// Always drawn (hover means nothing on touch); only its content changes.
export function checkMark(active) {
    return el('span', 'pm-check', active ? '✓' : '');
}

// One quiet line where a list has nothing to show.
export function emptyBlock(text) {
    const box = el('div', 'pm-empty');
    box.append(el('div', 'pm-empty-text', text));
    return box;
}

export function lazyImg(className, src) {
    const img = el('img', className);
    // Before the address: set after it, a browser may have begun the load already.
    img.loading = 'lazy';
    img.alt = '';
    img.src = src;
    return img;
}

// The band under a screen's head: one word, set large.
export function bandRow(word) {
    const band = el('div', 'pm-band');
    band.append(el('span', 'pm-band-word', word));
    return band;
}

// pm-mass marks a filled ink block, which the inverted control colours are scoped to. prefix: 'pm-
// quickbar' or 'pm-manager'.
export function bannerOf(prefix, className, message) {
    const box = el('div', `${prefix}-banner pm-mass ${className}`);
    box.append(el('div', `${prefix}-banner-text`, message));
    return box;
}

/* Gesture-safe redraws. Rebuilding a control between its pointerdown and its click sends the
   click nowhere: a redraw that lands mid-press (a held one released by the blur a button's own
   mousedown raises, or one a background update asks for) waits for the release and its click. */
let press = null;
let trackerInstalled = false;
const pending = [];
let releaseTimer = 0;
let limitTimer = 0;

// How long a release waits for its click. A mouse click comes with the release; a tap's click is
// an input event of its own, up to about 300ms later where a browser still waits to rule out a
// double tap. A press that ends without a click waits it out, unless it moved like a drag (past
// TAP_SLOP_PX), which never clicks.
const CLICK_WAIT_MS = 100;
const TAP_CLICK_WAIT_MS = 400;
const TAP_SLOP_PX = 15;
// The longest a press holds redraws. A release that never reaches the page (a native select's
// popup can take it) would otherwise freeze the screen until the next tap.
const PRESS_LIMIT_MS = 1500;
// What a press can be aimed at. The dialog host's tabindex -1 is not a control.
const PRESSABLE = 'button, a[href], label, select, input, textarea, summary, [role="button"], [role="checkbox"], [role="tab"], [tabindex]:not([tabindex="-1"])';

function flushPending() {
    if (releaseTimer) clearTimeout(releaseTimer);
    releaseTimer = 0;
    // A new press began while this one's click was awaited: its own release takes the queue.
    if (press && !press.released) return;
    press = null;
    // Each on its own: one failing must not drop the redraws queued behind it.
    for (const fn of pending.splice(0)) {
        try { fn(); } catch (e) { console.error(`[${MODULE_NAME}] deferred redraw failed`, e); }
    }
}

// Order of presses and of a text field taking the focus (leftByPress).
let eventSeq = 0;
let focusSeq = 0;

function onFocusIn(e) {
    if (isTextEntry(e?.target)) focusSeq = ++eventSeq;
}

// The field a Hangul (or other) composition is under way in.
let composingIn = null;
function onCompose(e) { composingIn = e?.type === 'compositionstart' ? e.target : null; }
export const isComposingIn = field => !!field && composingIn === field;

function onPointerDown(e) {
    lastPress = { target: e?.target ?? null, at: Date.now(), seq: ++eventSeq, type: e?.pointerType ?? '' };
    if (releaseTimer) clearTimeout(releaseTimer);
    releaseTimer = 0;
    press = {
        id: e?.pointerId, target: e?.target ?? null, released: false, clicked: false,
        x: e?.clientX ?? 0, y: e?.clientY ?? 0, tap: !!e?.pointerType && e.pointerType !== 'mouse',
    };
    if (limitTimer) clearTimeout(limitTimer);
    limitTimer = setTimeout(() => {
        limitTimer = 0;
        if (press && !press.released) press.released = true;
        flushPending();
    }, PRESS_LIMIT_MS);
}

function onPointerUp(e) {
    // An earlier finger lifting while the last one is still down.
    if (press && e?.pointerId !== press.id) return;
    if (limitTimer) clearTimeout(limitTimer);
    limitTimer = 0;
    if (!press) return;
    press.released = true;
    if (releaseTimer) clearTimeout(releaseTimer);
    // A cancelled pointer and a drag send no click.
    const moved = Math.hypot((e?.clientX ?? press.x) - press.x, (e?.clientY ?? press.y) - press.y) > TAP_SLOP_PX;
    const wait = e?.type === 'pointercancel' || moved ? 0 : press.tap ? TAP_CLICK_WAIT_MS : CLICK_WAIT_MS;
    releaseTimer = setTimeout(flushPending, wait);
}

/* The second tap of a double tap lands where the redraw of the first one put something else: two
   quick taps on a version's chip applied the version and then pressed the restore row that had taken
   its place, and on a group chip renamed the persona. Such a tap is dropped. The same control tapped
   again is meant (an undo, a page), though a count or a check mark in its label changed. A mouse says
   itself which click is the second (detail): one on a persona's row pressed what lay under the panel
   that had closed, one on the send row's icon opened the manager. The click a label passes on to its
   checkbox, at the same moment, belongs to the label's tap. */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 24;
let lastTap = null;

// What a control reads, letters only.
const controlName = node => (node ? `${node.tagName} ${node.classList[0] ?? ''} ${(node.dataset?.pmTap || node.getAttribute('aria-label') || node.textContent || '').replace(/[^\p{L}]+/gu, '')}` : '');

function isStrayTap(e, type) {
    const control = e.target?.closest?.(PRESSABLE) ?? null;
    const before = lastTap;
    if (before?.control?.tagName === 'LABEL' && before.control !== control && before.control.contains(control)) return false;
    // Rows of one kind read alike (버전 1, 버전 2): whose row it is tells them apart.
    const owned = control?.closest('[data-pm-version], [data-pm-avatar]')?.dataset;
    const owner = owned?.pmVersion ?? owned?.pmAvatar ?? '';
    const tap = { at: e.timeStamp, x: e.clientX, y: e.clientY, control, name: control ? `${controlName(control)} ${owner}` : '', handled: performance.now(), ours: !!control?.closest('.pm-panel') };
    const doubled = !!before && (type === 'mouse' ? e.detail > 1
        : tap.at - before.at < DOUBLE_TAP_MS && Math.hypot(tap.x - before.x, tap.y - before.y) < DOUBLE_TAP_PX);
    // The tap before closed one of our screens: this one is its double tap, wherever it lands
    // (a swipe arrow, a Quick Reply, the send button). Or it asked a question: whatever of the popup has come up under the
    // finger, its OK too.
    const stray = doubled && (!!before.closed || (!!before.name && before.name !== tap.name
        && (tap.ours || (before.ours && !!e.target?.closest?.('.popup')))));
    // A third tap is compared with the one that counted: with the dropped one, it passed.
    if (stray) Object.assign(before, { at: tap.at, x: tap.x, y: tap.y });
    else lastTap = tap;
    return stray;
}

// One task after the click, so its own handlers run on the controls it was aimed at. From here
// the press holds nothing: the click is delivered, and its handlers may redraw what it hit. A
// click from a script (element.click()) is no release.
function onClick(e) {
    // The press says what it was: Safari calls a tap's click a mouse's, or says nothing.
    const type = (e?.isTrusted && lastPress?.type) || e?.pointerType;
    if ((type === 'touch' || type === 'mouse') && isStrayTap(e, type)) {
        e.preventDefault();
        e.stopImmediatePropagation();
    }
    if (!press?.released || e?.isTrusted === false) return;
    press.clicked = true;
    if (releaseTimer) clearTimeout(releaseTimer);
    releaseTimer = setTimeout(flushPending, 0);
}

// A desktop select opens its list on the press, and the list takes the release: the choice it
// sends ends the press instead.
function onChange(e) {
    if (!press || press.released || e?.target?.tagName !== 'SELECT') return;
    if (limitTimer) clearTimeout(limitTimer);
    limitTimer = 0;
    press.released = true;
    if (releaseTimer) clearTimeout(releaseTimer);
    releaseTimer = setTimeout(flushPending, 0);
}

// Installed at boot (index.js): installed lazily, it would miss the pointerdown of the gesture
// whose blur first needs it.
export function installGestureTracking() {
    if (trackerInstalled || typeof document === 'undefined') return;
    trackerInstalled = true;
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerUp, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('change', onChange, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('compositionstart', onCompose, true);
    document.addEventListener('compositionend', onCompose, true);
}

// Not installing the tracker itself: boot does (index.js), and a call arriving after teardown
// would put back listeners nothing removes.
export function afterGesture(fn) {
    if (press) { pending.push(fn); return; }
    setTimeout(fn, 0);
}

// Whether a press on a control inside node is under way, or released with its click still to
// come: a redraw of node now would replace the control the click is aimed at.
export function pressedInside(node) {
    if (!press || press.clicked) return false;
    const target = press.target;
    if (!target || !node?.contains?.(target)) return false;
    const control = target.closest?.(PRESSABLE);
    return !!control && node.contains(control);
}

/* A draw replaces every control on its screen, so one asked for while a control there is pressed waits for the
   release and its click. One such draw is queued, however many are asked for. */
export function pressHold(scheduleDraw) {
    let queued = false;
    return {
        wait(panel) {
            if (!pressedInside(panel)) return false;
            if (!queued) { queued = true; afterGesture(() => { queued = false; scheduleDraw(); }); }
            return true;
        },
        // On open: a draw queued behind a press that teardown dropped would otherwise block the next one.
        reset() { queued = false; },
    };
}

// Where and when the last press began; kept after the press ends (pressedWithin).
let lastPress = null;

/* Whether the last press began inside selector at most ms ago. index.js asks it of SillyTavern's
   own persona list: a persona event right after a finger went down there is a switch made by
   hand, which no script follows. A click from a script (element.click()) is no press. */
export function pressedWithin(selector, ms) {
    if (!lastPress || Date.now() - lastPress.at > ms) return false;
    return !!lastPress.target?.closest?.(selector);
}

// Teardown: listeners and timers off, and callbacks queued behind a press that never ended
// dropped.
export function resetGestureTracking() {
    if (trackerInstalled && typeof document !== 'undefined') {
        document.removeEventListener('pointerdown', onPointerDown, true);
        document.removeEventListener('pointerup', onPointerUp, true);
        document.removeEventListener('pointercancel', onPointerUp, true);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('change', onChange, true);
        document.removeEventListener('focusin', onFocusIn, true);
        document.removeEventListener('compositionstart', onCompose, true);
        document.removeEventListener('compositionend', onCompose, true);
    }
    composingIn = null;
    if (releaseTimer) clearTimeout(releaseTimer);
    if (limitTimer) clearTimeout(limitTimer);
    releaseTimer = 0;
    limitTimer = 0;
    trackerInstalled = false;
    press = null;
    lastPress = null;
    pending.length = 0;
}
