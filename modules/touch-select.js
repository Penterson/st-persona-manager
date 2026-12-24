/* A long text selected with one drag of a selection handle. Chrome for Android moves the selection's end to
   the character under the finger and scrolls nothing, so a drag took in what was in view and no more. While
   that end keeps changing at an edge of the view, the screen goes on under it. A mouse needs none of this:
   the browser scrolls for it. */

// How near the edge the end has to be: two lines, as the finger covers the one after.
const EDGE_PX = 56;
// A finger held still reports nothing, so the scroll goes on this long past the last change, slowing down.
const HOLD_MS = 500;
// In pixels per millisecond: slow enough at first to stop at a line, faster the longer it goes on.
const SLOW = 0.25;
const FAST = 0.9;
const RAMP_MS = 2500;

// What of the screen shows text: the pinned buttons of an editing screen cover its last lines.
export function textView(node) {
    const scroll = node.closest('.pm-scroll');
    const { top, bottom } = scroll.getBoundingClientRect();
    const foot = scroll.querySelector('.pm-manager-editorfoot');
    return { scroll, top, bottom: foot ? Math.min(bottom, foot.getBoundingClientRect().top) : bottom };
}

// Whether the box goes on past the edge of the view in that direction (1 down, -1 up).
function goesOn(box, dir, { top, bottom }) {
    const rect = box.getBoundingClientRect();
    return dir > 0 ? rect.bottom > bottom + 1 : rect.top < top - 1;
}

/* The selection in host as the box it began in and its moving end: an offset in a field, a node and an
   offset elsewhere. null for none. */
function movingEnd(host, boxes, before) {
    const field = document.activeElement;
    if (field?.tagName === 'TEXTAREA' && host.contains(field)) {
        const { selectionStart: from, selectionEnd: to } = field;
        // A field does not say which end moves: the one that is not where it was.
        return from === to ? null : { box: field, from, to, offset: before?.box === field && before.to === to ? from : to };
    }
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed) return null;
    const { anchorNode, focusNode, focusOffset } = selection;
    const box = (anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement)?.closest(boxes);
    return box && host.contains(box) ? { box, node: focusNode, offset: focusOffset } : null;
}

// The edge a field's end is at. Its characters have no place of their own on the page, so the end is
// compared with the characters at the edges.
function fieldEdge({ box, offset }, moved, view) {
    const { left, right } = box.getBoundingClientRect();
    const at = (x, y) => {
        const caret = document.caretPositionFromPoint?.(x, y);
        return caret?.offsetNode === box ? caret.offset : null;
    };
    const low = moved >= 0 ? at(left + 12, view.bottom - EDGE_PX) : null;
    if (low !== null && offset >= low) return 1;
    const high = moved <= 0 ? at(right - 12, view.top + EDGE_PX) : null;
    return high !== null && offset <= high ? -1 : 0;
}

function textEdge({ box, node, offset }, before, view) {
    const range = document.createRange();
    range.selectNodeContents(box);
    // Past the box's own text, over the pinned buttons or the next box.
    const outside = range.comparePoint(node, offset);
    if (outside) return outside;
    range.setStart(node, offset);
    range.collapse(true);
    const moved = before.node.isConnected ? -range.comparePoint(before.node, before.offset) : 0;
    // The character beside the end: a bare position at a line's end has no place in some browsers.
    if (node.nodeType === 3) {
        if (offset > 0) range.setStart(node, offset - 1);
        else range.setEnd(node, Math.min(1, node.length));
    }
    const rect = [...range.getClientRects()].at(-1);
    if (!rect) return 0;
    if (moved >= 0 && rect.bottom > view.bottom - EDGE_PX) return 1;
    return moved <= 0 && rect.top < view.top + EDGE_PX ? -1 : 0;
}

// Follows touch selections in host's text fields and in the boxes the selector names. Answers the way to stop.
export function followTouchSelection(host, boxes) {
    let touch = false;
    let before = null;
    let run = null;

    const stop = () => {
        if (run) cancelAnimationFrame(run.frame);
        run = null;
    };
    const step = now => {
        // Redrawn meanwhile.
        if (!run.box.isConnected) { stop(); return; }
        const view = textView(run.box);
        if (now > run.until || !goesOn(run.box, run.dir, view)) { stop(); return; }
        const speed = Math.min(FAST, SLOW + (FAST - SLOW) * (now - run.since) / RAMP_MS) * (run.until - now) / HOLD_MS;
        run.rest += speed * Math.min(50, Math.max(0, now - run.last));
        run.last = now;
        const whole = Math.trunc(run.rest);
        run.rest -= whole;
        if (whole) view.scroll.scrollTop += run.dir * whole;
        run.frame = requestAnimationFrame(step);
    };
    const onChange = () => {
        const end = touch ? movingEnd(host, boxes, before) : null;
        // The first change of a selection is the word pressed, not a drag.
        const same = !!end && before?.box === end.box;
        const view = same ? textView(end.box) : null;
        const dir = !same ? 0 : end.node ? textEdge(end, before, view) : fieldEdge(end, end.offset - before.offset, view);
        before = end;
        if (!dir || !goesOn(end.box, dir, view)) { stop(); return; }
        const now = performance.now();
        if (run?.box !== end.box || run.dir !== dir) {
            stop();
            run = { box: end.box, dir, since: now, last: now, rest: 0, frame: requestAnimationFrame(step) };
        }
        run.until = now + HOLD_MS;
    };
    // The handles themselves report no press: the last one says what is selecting.
    const onPress = e => { touch = e.pointerType !== 'mouse'; stop(); };

    host.addEventListener('pointerdown', onPress, true);
    document.addEventListener('selectionchange', onChange);
    return () => {
        stop();
        host.removeEventListener('pointerdown', onPress, true);
        document.removeEventListener('selectionchange', onChange);
    };
}
