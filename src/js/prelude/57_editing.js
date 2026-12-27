// Writing into a page: what keys, the clipboard, ways to compose letters and `execCommand` do to fields
// and to elements that can be edited.
//
// All of it goes one way. The page hears "beforeinput" and may refuse. Then the change is made where the
// selection is by then, and the page hears "input". What the change did to the tree is kept, so that it
// can be taken back. `tools/debug.js` turns keys into calls of `host.editing`.
(function (host, window) {
"use strict";
const { attr, isHtml, field, parentElement: above } = host;
const { document, Object, Map, Set, String } = window;
const { getOwnPropertyDescriptor, defineProperty } = Object;

// Fields and editors

const isField = (e) => isHtml(e, "textarea") || isHtml(e, "input") && !/^(hidden|submit|image|reset|button|checkbox|radio|file|color|range)$/.test(e.type);
/** The outermost element around `n` that can be edited, `null` if there is none. */
const boxOf = (n) => (n === null ? null : host.editorOf(n)), isPlain = (box) => attr(box, "contenteditable") === "plaintext-only";
const selectionIn = (e) => host.selectionOf(host.ownerOf(e)), make = (box, name) => host.ownerOf(box).createElement(name), rangeIn = (box, a, i, b = a, j = i) => { const r = host.ownerOf(box).createRange(); r.setStart(a, i); r.setEnd(b, j); return r; };
/** What stands in a field. On the way to 1.5 a field for numbers holds "1.", which is no number, and its `value` is empty. */
const textOf = (e) => (isHtml(e, "input") && e.type === "number" && host.VALUE.has(e) ? host.VALUE.get(e) : e.value);
const spanOf = (e) => { const n = textOf(e).length, c = host.caret.get(e); return c ? [Math.min(c[0], n), Math.min(c[1], n)] : [n, n]; };
const indexOf = (n) => [...n.parentNode.childNodes].indexOf(n), sizeOf = (n) => (host.kind(n) === 1 ? n.childNodes.length : n.data.length);
/** The selection, if it is in the box. Where nothing is selected, that is the start of the box. */
const place = (box) => { const s = selectionIn(box); if (s === null) return null; if (s.rangeCount === 0) s.collapse(...startIn(box)); return host.holds(box, s.anchorNode) && host.holds(box, s.focusNode) ? s : null; };
/** An editor that gets the focus has the caret in it, and a field takes the selection away from where it was. */
host.onEditorFocus = (e) => {
  const s = host.selectionOf(host.ownerOf(e)); if (s === null) return; if (isField(e)) { if (e.parentNode !== null) s.collapse(e.parentNode, indexOf(e)); return; }
  const box = boxOf(e); if (box === e && !(s.rangeCount > 0 && host.holds(e, s.anchorNode))) s.collapse(...startIn(e));
};

// Telling the page

const { InputEvent, CompositionEvent, TextEvent, ClipboardEvent, StaticRange, MutationObserver } = window;
{ const P = InputEvent.prototype, { get } = getOwnPropertyDescriptor(P, "targetRanges"); delete P.targetRanges; defineProperty(P, "getTargetRanges", { value: function getTargetRanges() { return [...host.call(get, this)]; }, writable: true, enumerable: true, configurable: true }); }
const say = (e, event) => host.dispatch(e, host.trust(event));
const announce = (e, type, inputType, data, more) => say(e, new InputEvent(type, { bubbles: true, cancelable: type === "beforeinput" && inputType !== "insertCompositionText", composed: true, inputType, data, ...more }));
/** An old way to hear about new text. React still does. */
const announceText = (e, data) => say(e, new TextEvent("textInput", { bubbles: true, cancelable: true, composed: true, data }));
const spansOf = (...ranges) => ranges.map((r) => new StaticRange(r));

// Taking back

const PAST = field(), MOST = 100, WATCHED = { childList: true, characterData: true, characterDataOldValue: true, attributes: true, attributeOldValue: true, subtree: true };
const pastOf = (e) => PAST.get(e) ?? PAST.set(e, { done: [], undone: [], isOpen: false }) ?? PAST.get(e);
const whereIn = (e) => { if (isField(e)) return host.caret.get(e) ?? null; const s = selectionIn(e); return s === null || s.rangeCount === 0 ? null : [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset]; };
const isSame = (a, b) => a === b || a !== null && b !== null && a.every((x, i) => x === b[i]);
const goBackTo = (e, at) => { if (at === null) return; if (isField(e)) { host.caret.set(e, at); return; } const [a, i, b, j] = at; if (host.holds(e, a) && host.holds(e, b)) selectionIn(e).setBaseAndExtent(a, Math.min(i, sizeOf(a)), b, Math.min(j, sizeOf(b))); };
/** Makes a change and keeps what it did. All that is typed in one go is one step. */
const keep = (e, isTyped, act) => {
  const past = pastOf(e), before = whereIn(e), step = { before, isTyped, changes: [] };
  if (isField(e)) { const was = textOf(e); act(); const now = textOf(e); if (was === now) return false; step.changes.push({ was, now }); }
  else { const o = new MutationObserver(() => {}); o.observe(e, WATCHED); act(); for (const r of o.takeRecords()) step.changes.push(r.type === "childList" ? { on: r.target, added: [...r.addedNodes], removed: [...r.removedNodes], prev: r.previousSibling, next: r.nextSibling } : { on: r.target, name: r.attributeName, was: r.oldValue }); o.disconnect(); if (step.changes.length === 0) return false; }
  step.after = whereIn(e); const last = past.done.at(-1);
  if (isTyped && past.isOpen && isSame(last.after, before)) { for (const c of step.changes) { const l = last.changes.at(-1); if (isField(e)) l.now = c.now; else if (!(c.name === null && l.name === null && c.on === l.on)) last.changes.push(c); } last.after = step.after; }
  else { past.done.push(step); if (past.done.length > MOST) past.done.shift(); }
  past.undone.length = 0; past.isOpen = isTyped; return true;
};
/** Undoes a change. What a text or an attribute was changes places with what it is, so that is also how it is done again. */
const flip = (e, c, isBack) => {
  if (isField(e)) { host.VALUE.set(e, isBack ? c.was : c.now); return; }
  if (c.added === undefined) { const { on, name, was } = c; if (name === null) { c.was = on.data; on.data = was; } else { c.was = on.getAttribute(name); if (was === null) on.removeAttribute(name); else on.setAttribute(name, was); } return; }
  for (const n of c.added) if (n.parentNode === c.on) n.remove();
  const next = c.next?.parentNode === c.on ? c.next : c.prev?.parentNode === c.on ? c.prev.nextSibling : c.prev === null ? c.on.firstChild : null; for (const n of c.removed) c.on.insertBefore(n, next);
};
/** What stands in every element that a step has to do with. An element that it made got part of that before it came into the tree, and nobody saw that. */
const listsOf = (step) => { const out = new Map(), add = (n) => { if (host.kind(n) !== 1 || out.has(n)) return; const list = [...n.childNodes]; out.set(n, list); list.forEach(add); }; for (const c of step.changes) if (c.added !== undefined) { if (!out.has(c.on)) out.set(c.on, [...c.on.childNodes]); c.added.forEach(add); } return out; };
const travel = (e, isBack, isQuiet = false) => {
  const past = PAST.get(e), from = isBack ? past?.done : past?.undone; if (from === undefined || from.length === 0 || isLocked(e)) return false;
  const type = isBack ? "historyUndo" : "historyRedo"; if (!isQuiet && !announce(e, "beforeinput", type, null, { targetRanges: rangesNow(e) })) return true;
  const step = from.pop(); if (step === undefined) return true; if (isField(e) && textOf(e) !== step.changes[0][isBack ? "now" : "was"]) { PAST.drop(e); return true; }
  if (isField(e)) flip(e, step.changes[0], isBack); else if (isBack) { step.lists = listsOf(step); for (const c of step.changes.reverse()) flip(e, c, true); step.changes.reverse(); }
  else { for (const c of step.changes) if (c.added === undefined) flip(e, c, false); for (const [on, list] of step.lists) if (list.length !== on.childNodes.length || list.some((n, i) => n !== on.childNodes[i])) on.replaceChildren(...list); }
  goBackTo(e, isBack ? step.before : step.after); (isBack ? past.undone : past.done).push(step); past.isOpen = false; if (isField(e)) host.typed.set(e, true);
  announce(e, "input", type, null); return true;
};

// One change

const isLocked = (e) => isField(e) && (e.readOnly || e.disabled), rangesNow = (e) => { if (isField(e)) return []; const s = place(e); if (s === null) return []; const r = s.getRangeAt(0), n = r.startContainer, before = r.collapsed && r.startOffset === 0 && host.kind(n) === 3 ? textBefore(e, n) : null; return spansOf(before === null ? r : rangeIn(e, before, before.data.length)); };
/**
 * Asks, does it, tells. `how.text` is told as new text, too, `how.spans` is what will be replaced, and with `how.isQuiet`
 * nobody is asked. `act` gets the selection of an editor.
 */
const change = (e, type, data, act, how) => {
  how = { __proto__: null, ...how };
  if (isLocked(e)) return false; const s = isField(e) ? undefined : place(e); if (s === null) return false; const { more } = how;
  if (!how.isQuiet && (!announce(e, "beforeinput", type, data, { ...more, targetRanges: how.spans ?? rangesNow(e) }) || how.text !== undefined && !announceText(e, how.text)) || !host.isInPage(e)) return false;
  if (!isField(e) && place(e) === null) return false; const isDone = keep(e, how.isTyped ?? /^(insertText|insertParagraph|insertLineBreak|delete(Content|Word|SoftLine)(Back|For)ward)$/.test(type), () => { act(s); }); if (!isDone) return false;
  if (isField(e)) host.typed.set(e, true); if (how.tell !== undefined) how.tell(); else announce(e, "input", type, data === "" ? null : data, more); return true;
};
/** Puts text into a field between two places. */
const write = (e, from, to, text) => {
  const v = textOf(e), most = e.maxLength; if (isHtml(e, "input")) text = text.replace(/[\r\n]/g, ""); if (isHtml(e, "input") && e.type === "number") text = text.replace(/[^0-9eE.+-]/g, "");
  if (most >= 0) text = text.slice(0, Math.max(0, most - (v.length - (to - from)))); host.VALUE.set(e, v.slice(0, from) + text + v.slice(to)); const at = from + text.length; host.caret.set(e, [at, at, "none"]);
};

// What typing does to the elements that can be edited. The markup is what Chrome makes of it.

const isBlockIn = (n) => host.kind(n) === 1 && host.isBlockBox(n);
/** The block that a node of `box` is in, `box` itself if there is none in between. */
const blockIn = (box, n) => { while (n !== box && !isBlockIn(n)) n = n.parentNode; return n; };
const isBr = (n) => n != null && isHtml(n, "br"), showsNothing = (e) => e.textContent === "" && e.querySelector("img, input, canvas, svg, video, hr, br, [contenteditable=false]") === null;
/** Whether there is nothing but a line for the caret in it. */
const isBlank = (e) => e.textContent === "" && e.querySelector("img, input, canvas, svg, video, hr, [contenteditable=false]") === null;
/** The cell of a table that a node is in. Keys never make one of two. */
const cellOf = (box, n) => { for (; n !== box; n = n.parentNode) if (isHtml(n, "td", "th", "caption")) return n; return box; };
/** The letter beside a text in its line, "" at an end of the line. */
const beside = (box, n, by) => { for (; ;) { let m = by > 0 ? n.nextSibling : n.previousSibling; if (m === null) { n = n.parentNode; if (n === box || isBlockIn(n)) return ""; continue; } if (host.kind(m) === 1 && (isBlockIn(m) || isBr(m))) return ""; while (m.firstChild !== null) m = by > 0 ? m.firstChild : m.lastChild; if (host.kind(m) === 3 && m.data !== "") return by > 0 ? m.data[0] : m.data.at(-1); if (host.kind(m) === 1 && !isBlank(m)) return "x"; n = m; } };
/** A space at a place where it would not show is made one that does. */
const keepSpaces = (box, n, i) => {
  if (n === null || host.kind(n) !== 3 || !host.collapses(n)) return; const isSpace = (c) => /^[ \t\n\r\f]$/.test(c), next = n.data[i] ?? beside(box, n, 1);
  if (i > 0 && isSpace(n.data[i - 1]) && (next === "" || isSpace(next))) n.replaceData(i - 1, 1, "\u00a0"); if (i < n.data.length && isSpace(n.data[i]) && i === 0 && beside(box, n, -1) === "") n.replaceData(0, 1, "\u00a0");
};
/** A block that shows nothing has no line for the caret. */
const giveLine = (e) => { if (showsNothing(e)) { let n = e; while (n.firstElementChild !== null) n = n.firstElementChild; n.append(make(e, "br")); } };
/** The first place for the caret in a block: not in a comment, a picture, or what cannot be edited. */
const startIn = (n) => { for (; ;) { if (host.kind(n) === 3) return [n, 0]; let i = 0; while (n.childNodes[i] !== undefined && !/^[13]$/.test(host.kind(n.childNodes[i]))) i++; const c = n.childNodes[i]; if (c === undefined) return [n, 0]; if (host.kind(c) === 1 && (isBr(c) || c.getAttribute("contenteditable") === "false" || isHtml(c, "img", "input", "canvas", "video", "hr", "textarea", "select", "button", "iframe"))) return [n, i]; n = c; } };
/** What stands in a line from `n` on, up to a block or behind a break. */
const restOfLine = (n) => { const out = []; for (; n !== null && !isBlockIn(n); n = n.nextSibling) { out.push(n); if (isBr(n)) break; } return out; };
/** Cuts what is around a place, and gives the child of `top` that the rest begins with. */
const cutAt = (top, n, i) => {
  if (n === top) return top.childNodes[i] ?? null;
  for (; ;) { const above_ = n.parentNode, size = host.kind(n) === 3 ? n.data.length : n.childNodes.length; let next; if (i === 0) next = n; else if (i >= size) next = n.nextSibling; else if (host.kind(n) === 3) next = n.splitText(i); else { next = n.cloneNode(false); next.removeAttribute("id"); while (n.childNodes.length > i) next.append(n.childNodes[i]); n.after(next); }
    if (above_ === top) return next; i = next === null ? above_.childNodes.length : [...above_.childNodes].indexOf(next); n = above_; }
};
/** Makes one text of those that stand side by side. */
const meld = (n, i) => { if (host.kind(n) !== 3) return [n, i]; for (const m of [n.previousSibling, n.nextSibling]) if (m !== null && host.kind(m) === 3) { if (m === n.previousSibling) { n.insertData(0, m.data); i += m.data.length; } else n.appendData(m.data); m.remove(); } return [n, i]; };
/** Removes what is selected. Of two blocks what is left becomes one. */
const takeOut = (box, s) => {
  const r = s.getRangeAt(0), a = blockIn(box, r.startContainer), b = blockIn(box, r.endContainer), tail = a === b || cellOf(box, a) !== cellOf(box, b) ? null : host.ownerOf(box).createRange(); if (tail !== null) { tail.setStart(r.endContainer, r.endOffset); tail.collapse(true); }
  let [n, i] = [r.startContainer, r.startOffset]; r.deleteContents(); if (!box.contains(n)) [n, i] = [r.startContainer, r.startOffset];
  if (tail !== null && b.isConnected && a.isConnected) {
    const first = cutAt(b, tail.startContainer, tail.startOffset), rest = b === box || b.contains(a) ? restOfLine(first) : [...b.childNodes].slice(first === null ? b.childNodes.length : [...b.childNodes].indexOf(first));
    if (isBr(a.lastChild) && a !== box) a.lastChild.remove(); if (rest.length === 1 && isBr(rest[0]) && !showsNothing(a)) rest.pop().remove();
    if (a === box || a.contains(b)) { let at = b; while (at.parentNode !== a) at = at.parentNode; at.before(...rest); } else a.append(...rest);
    for (let e = b; e !== box && !e.contains(a) && showsNothing(e);) { const up = e.parentNode; e.remove(); e = up; }
  }
  if (host.kind(n) === 3 && n.data === "") { const p = n.parentNode; i = [...p.childNodes].indexOf(n); n.remove(); n = p; }
  while (n !== box && host.kind(n) === 1 && !isBlockIn(n) && n.firstChild === null) { const p = n.parentNode; i = indexOf(n); n.remove(); n = p; }
  if (host.kind(n) === 1 && host.kind(n.childNodes[i - 1] ?? n) === 3) { n = n.childNodes[i - 1]; i = n.data.length; } else if (host.kind(n) === 1 && host.kind(n.childNodes[i] ?? n) === 3) { n = n.childNodes[i]; i = 0; }
  [n, i] = meld(n, i);
  const block = blockIn(box, n); giveLine(block); keepSpaces(box, n, i); s.collapse(n, Math.min(i, host.kind(n) === 3 ? n.data.length : n.childNodes.length));
};
/** The text before `n` in its line, if nothing but letters is between. */
const textBefore = (box, n) => { for (; ;) { let m = n.previousSibling; if (m === null) { n = n.parentNode; if (n === box || isBlockIn(n)) return null; continue; } if (host.kind(m) === 1 && (isBlockIn(m) || isBr(m) || m.getAttribute("contenteditable") === "false")) return null; while (m.lastChild !== null) m = m.lastChild; if (host.kind(m) === 3 && m.data !== "") return m; if (host.kind(m) === 1 && !isBlank(m)) return null; n = m; } };
/** Between two texts new letters go to the first one, and at the edge of a link they go beside it. */
const typingPlace = (box, n, i) => {
  if (host.kind(n) !== 3) return [n, i]; if (i === 0) { const m = textBefore(box, n); if (m !== null) { n = m; i = m.data.length; } }
  const link = n.parentElement.closest("a"); if (link === null || link === box || !box.contains(link)) return [n, i]; const r = rangeIn(box, n, i); r.setEnd(link, link.childNodes.length); const isEnd = r.toString() === "", isStart = !isEnd && (r.setStart(link, 0), r.setEnd(n, i), r.toString() === ""); if (!isEnd && !isStart) return [n, i];
  const t = host.ownerOf(box).createTextNode(""); if (isEnd) link.after(t); else link.before(t); return [t, 0];
};
const putText = (box, s, text) => {
  let [n, i] = typingPlace(box, s.focusNode, s.focusOffset); if (host.kind(n) !== 3) { const stops = host.stopsIn(box); [n, i] = stops.placeOf(stops.numberOf(n, i)); }
  if (host.kind(n) !== 3) { const next = n.childNodes[i] ?? null, t = host.ownerOf(box).createTextNode(""); n.insertBefore(t, next); if (isBr(next) && next.nextSibling === null) next.remove(); n = t; i = 0; }
  // A space that would not show is one that does not break, until something comes behind it.
  const collapses = host.collapses(n); if (collapses && text === " " && (i === 0 || /\s/.test(n.data[i - 1]) || i === n.data.length || n.data[i] === " ")) text = "\u00a0";
  else if (collapses && i > 1 && n.data[i - 1] === "\u00a0" && /\S/.test(n.data[i - 2]) && /^\S/.test(text)) n.replaceData(i - 1, 1, " ");
  if (collapses && n.data[i] === "\u00a0" && /\S$/.test(text) && /^[^\s]/.test(n.data.slice(i + 1))) n.replaceData(i, 1, " ");
  n.insertData(i, text); s.collapse(n, i + text.length);
};
const breakLine = (box, s) => {
  const [n, i] = [s.focusNode, s.focusOffset], br = make(box, "br"), r = host.ownerOf(box).createRange(); r.setStart(n, i); r.insertNode(br); for (const x of [br.previousSibling, br.nextSibling]) if (x !== null && host.kind(x) === 3 && x.data === "") x.remove();
  let last = br; while (last.nextSibling === null && last.parentNode !== box && !isBlockIn(last.parentNode)) last = last.parentNode; if (last.nextSibling === null || isBlockIn(last.nextSibling)) br.after(make(box, "br"));
  if (br.nextSibling !== null && host.kind(br.nextSibling) === 3) s.collapse(br.nextSibling, 0); else s.collapse(br.parentNode, indexOf(br) + 1);
};
/** An empty entry at the end of what was written in a list: writing goes on behind the list. */
const leaveList = (box, entry) => {
  const list = entry.parentNode, outer = list.parentNode, isInner = isHtml(outer, "li"), next = make(box, isInner ? "li" : "div"), rest = list.cloneNode(false); rest.removeAttribute("id");
  while (entry.nextSibling !== null) rest.append(entry.nextSibling); (isInner ? outer : list).after(next); entry.remove(); if (rest.firstElementChild !== null) if (isInner) next.append(rest); else next.after(rest); if (list.firstElementChild === null) list.remove(); return next;
};
/** `isWhole`: the rest becomes a block even where an empty line before it would do. */
const splitBlock = (box, s, isWhole = false) => {
  const block = blockIn(box, s.focusNode); if (block !== box && isHtml(block, "td", "th", "caption", "pre")) return breakLine(box, s);
  if (block !== box && isHtml(block, "li") && isBlank(block) && isHtml(block.parentNode, "ul", "ol") && block.parentNode !== box) { const next = leaveList(box, block); if (isBlank(next)) giveLine(next); else next.prepend(make(box, "br")); s.collapse(next, 0); return; }
  // At the end of bold text the next block goes on in bold. A link ends.
  const styles = []; for (let n = s.focusNode; n !== block; n = n.parentNode) if (host.kind(n) === 1 && !isHtml(n, "a")) styles.push(n);
  const first = cutAt(block, s.focusNode, s.focusOffset); let next;
  if (!isWhole && block === box && first !== null && first.previousSibling === null && !isBlockIn(first) && !isBr(first)) { next = make(box, "div"); first.before(next); giveLine(next); let at = first; while (at.nextSibling !== null && !/^[13]$/.test(host.kind(at))) at = at.nextSibling; s.collapse(...startIn(at)); return; }
  if (block === box) {
    const rest = restOfLine(first), before = first === null ? box.lastChild : first.previousSibling, mark = host.ownerOf(box).createComment(""); if (first === null) box.append(mark); else first.before(mark); next = make(box, "div"); mark.replaceWith(next); if (isBr(rest.at(-1)) && rest.length > 1) rest.pop().remove(); next.append(...rest);
    if (before === null || isBlockIn(before) || isBr(before)) { const empty = make(box, "div"); next.before(empty); giveLine(empty); }
  } else { next = block.cloneNode(false); next.removeAttribute("id"); while (first !== null && block.lastChild !== first) next.prepend(block.lastChild); if (first !== null) next.prepend(first); if (/^h[1-6]$/.test(host.name(block)) && showsNothing(next)) next = make(box, "div"); block.after(next); giveLine(block); }
  if (first === null && showsNothing(next)) next.append(...styles.reduce((inside, e) => { const copy = e.cloneNode(false); copy.removeAttribute("id"); copy.append(...inside); return [copy]; }, []));
  const end = (n) => { while (n.lastChild !== null) n = n.lastChild; return n; }, before = next.previousSibling; if (before !== null) keepSpaces(box, end(before), end(before).length); keepSpaces(box, startIn(next)[0], 0);
  giveLine(next); s.collapse(...startIn(next));
};
const clear = (box, s) => { if (!s.isCollapsed) takeOut(box, s); };
const putLines = (box, s, text) => { text.split("\n").forEach((line, i) => { if (i > 0) isPlain(box) ? breakLine(box, s) : splitBlock(box, s); if (line !== "") putText(box, s, line); }); };

// Text

const insertText = (e, text, isQuiet = false) => {
  text = text.replace(/\r\n?/g, "\n"); if (text === "") return false;
  if (composed !== null) return finish(text); if (isField(e)) return change(e, "insertText", text, () => { write(e, ...spanOf(e), text); }, { text, isQuiet });
  const lines = text.split("\n"), tell = () => { lines.forEach((l, i) => { if (i > 0) announce(e, "input", "insertText", null); if (l !== "") announce(e, "input", "insertText", l); }); };
  return change(e, "insertText", text, (s) => { const wanted = wantedAt(e, s); clear(e, s); putLines(e, s, text); if (wanted !== null) giveStyles(e, s, lines.at(-1).length, wanted); }, { text, isQuiet, tell });
};
const breakUp = (e, isSoft, isQuiet = false) => {
  if (isField(e)) return isHtml(e, "textarea") && change(e, "insertLineBreak", null, () => { write(e, ...spanOf(e), "\n"); }, { text: "\n", isQuiet });
  isSoft ||= isPlain(e); return change(e, isSoft ? "insertLineBreak" : "insertParagraph", null, (s) => { clear(e, s); if (isSoft) breakLine(e, s); else splitBlock(e, s); }, { text: "\n", isQuiet });
};

/** Made late: V8 cannot keep one in the image that pages start from. */
let segmenter; const lettersOf = (text) => (segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" })).segment(text);
/** Where the caret of a field comes to from `at`. */
const stepFrom = (text, at, by, unit) => {
  const start = (i) => text.lastIndexOf("\n", i - 1) + 1, end = (i) => { const n = text.indexOf("\n", i); return n < 0 ? text.length : n; };
  if (unit === "character") { const from = start(at) === at ? Math.max(0, at - 1) : Math.max(start(at), at - 64); if (by > 0) return at + (lettersOf(text.slice(at, at + 64))[Symbol.iterator]().next().value?.segment.length ?? 0); return at - ([...lettersOf(text.slice(from, at))].at(-1)?.segment.length ?? 0); }
  if (unit === "word") { const isWord = (i) => /[\p{L}\p{N}\p{M}_\ud800-\udfff]/u.test(text[by < 0 ? i - 1 : i]), isIn = (i) => by < 0 ? i > 0 : i < text.length; while (isIn(at) && !isWord(at)) at += by; while (isIn(at) && isWord(at)) at += by; return at; }
  if (unit === "lineboundary") return by < 0 ? start(at) : end(at);
  if (unit === "line") { const along = at - start(at); if (by < 0) return start(at) === 0 ? at : Math.min(start(start(at) - 1) + along, start(at) - 1); return end(at) === text.length ? at : Math.min(end(at) + 1 + along, end(end(at) + 1)); }
  return by < 0 ? 0 : text.length;
};
const DELETES = { character: "Content", word: "Word", lineboundary: "SoftLine" };
/** What a key that deletes will remove: a range from the selection to where the caret would go. */
const reach = (box, s, by, unit) => {
  if (!s.isCollapsed) return s.getRangeAt(0); const [n, i] = [s.focusNode, s.focusOffset], to = [n, i];
  host.moveCaret({ focusNode: n, focusOffset: i, anchorNode: n, anchorOffset: i, isCollapsed: true, extend(m, j) { to[0] = m; to[1] = j; } }, true, by, unit); if (!host.holds(box, to[0]) || cellOf(box, n) !== cellOf(box, to[0])) return rangeIn(box, n, i); return by < 0 ? rangeIn(box, ...to, n, i) : rangeIn(box, n, i, ...to);
};
const erase = (e, by, unit = "character", isQuiet = false) => {
  const way = by < 0 ? "Backward" : "Forward", typeOf = (isCaret) => `delete${isCaret ? DELETES[unit] : "Content"}${way}`;
  if (isField(e)) { const spanNow = () => { let [a, b] = spanOf(e); if (a === b) { if (by < 0) a = stepFrom(textOf(e), a, by, unit); else b = stepFrom(textOf(e), b, by, unit); } return [a, b]; }, [a, b] = spanOf(e); return change(e, typeOf(a === b), null, () => { write(e, ...spanNow(), ""); }, { isQuiet }); }
  const s = place(e); if (s === null) return false; const isCaret = s.isCollapsed;
  return change(e, typeOf(isCaret), null, (s) => { const r = reach(e, s, by, unit); if (r.collapsed) return; s.setBaseAndExtent(r.startContainer, r.startOffset, r.endContainer, r.endOffset); takeOut(e, s); }, { isQuiet, spans: spansOf(reach(e, s, by, unit)) });
};

// Letters that are composed: each stage takes the place of the last one

let composed = null; // { e, range or from, size }
const composedSpan = () => { const { e, range, from, size } = composed; if (isField(e)) return [from, Math.min(from + size, textOf(e).length)]; return range; };
const stage = (text, isLast) => {
  const { e } = composed; say(e, new CompositionEvent("compositionupdate", { bubbles: true, cancelable: true, composed: true, data: text })); if (composed === null || !host.isInPage(e)) { composed = null; return; }
  const more = { isComposing: true }, act = (s) => {
    if (isField(e)) { const [a, b] = composedSpan(); write(e, a, b, text); composed.size = host.caret.get(e)[0] - a; return; }
    const r = composed.range, n = r.startContainer; if (host.isInPage(n) && host.kind(n) === 3 && n === r.endContainer && !r.collapsed) { const from = r.startOffset; n.replaceData(from, r.endOffset - from, text); s.collapse(n, from + text.length); } else { if (host.isInPage(n)) s.setBaseAndExtent(n, r.startOffset, r.endContainer, r.endOffset); clear(e, s); if (text !== "") putText(e, s, text); }
    const m = s.focusNode, i = s.focusOffset; composed.range = rangeIn(e, m, Math.max(0, i - (host.kind(m) === 3 ? text.length : 0)), m, i);
  };
  change(e, "insertCompositionText", text, act, { more, isTyped: true, text: isLast ? text : undefined, spans: isField(e) ? [] : spansOf(composedSpan()) });
  if (isLast) { composed = null; say(e, new CompositionEvent("compositionend", { bubbles: true, cancelable: true, composed: true, data: text })); }
};
const compose = (e, text) => {
  if (composed !== null && (composed.e !== e || !host.isInPage(e))) composed = null;
  if (composed === null) {
    if (text === "" || isLocked(e)) return; let old; const s = isField(e) ? null : place(e); if (s === null && !isField(e)) return; if (isField(e)) { const [a, b] = spanOf(e); old = textOf(e).slice(a, b); composed = { e, from: a, size: b - a }; } else { old = s.toString(); composed = { e, range: s.getRangeAt(0).cloneRange() }; }
    if (!say(e, new CompositionEvent("compositionstart", { bubbles: true, cancelable: true, composed: true, data: old })) || !host.isInPage(e)) { composed = null; return; }
  }
  stage(text, text === "");
};
const finish = (text) => { stage(text, true); return true; };

// Styles of letters

const inlineStyle = (e, name) => host.kind(e) === 1 && e.style?.getPropertyValue(name) || "";
/** `tag` makes a style, and any of `tags` or the property is it. `off` is what undoes it where a rule gives it. */
const STYLES = {
  bold: { type: "formatBold", tag: "b", tags: ["b", "strong"], property: "font-weight", off: "normal", isOn: (c) => c.fontWeight === "bold" || +c.fontWeight >= 600 },
  italic: { type: "formatItalic", tag: "i", tags: ["i", "em"], property: "font-style", off: "normal", isOn: (c) => /^(italic|oblique)/.test(c.fontStyle) },
  underline: { type: "formatUnderline", tag: "u", tags: ["u", "ins"], property: "text-decoration", word: "underline" },
  strikethrough: { type: "formatStrikeThrough", tag: "strike", tags: ["strike", "s", "del"], property: "text-decoration", word: "line-through" },
  subscript: { type: "formatSubscript", tag: "sub", tags: ["sub"] }, superscript: { type: "formatSuperscript", tag: "sup", tags: ["sup"] },
};
const gives = (e, s) => isHtml(e, ...s.tags) || s.property !== undefined && (s.word === undefined ? inlineStyle(e, s.property) !== "" : inlineStyle(e, s.property).includes(s.word) || inlineStyle(e, "text-decoration-line").includes(s.word));
const isStyled = (box, n, s) => { let e = host.kind(n) === 3 ? n.parentNode : n; if (s.isOn !== undefined) return s.isOn(window.getComputedStyle(e)); for (; e !== null; e = e === box ? null : e.parentNode) if (gives(e, s)) return true; return false; };
/** The texts that are selected, cut at both ends. */
const textsIn = (box, s) => {
  const r = s.getRangeAt(0), out = []; let [a, i, b, j] = [r.startContainer, r.startOffset, r.endContainer, r.endOffset]; if (r.collapsed) return out;
  if (host.kind(b) === 3 && j > 0 && j < b.data.length) b.splitText(j); if (host.kind(a) === 3 && i > 0 && i < a.data.length) { const rest = a.splitText(i); if (a === b) { b = rest; j -= i; } a = rest; i = 0; }
  const whole = rangeIn(box, a, i, b, j), walk = host.ownerOf(box).createTreeWalker(box, 4); for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) { if (n.data === "" || n === a && i >= n.data.length || n === b && j === 0) continue; if ((n === a || whole.comparePoint(n, 0) >= 0) && (n === b || whole.comparePoint(n, n.data.length) <= 0) && host.editorOf(n) === box && (/\S/.test(n.data) || !isBlockIn(n.parentNode) || !/\n/.test(n.data))) out.push(n); }
  return out;
};
const selectTexts = (s, texts) => { const isBack = s.direction === "backward", a = texts[0], b = texts.at(-1); if (isBack) s.setBaseAndExtent(b, b.data.length, a, 0); else s.setBaseAndExtent(a, 0, b, b.data.length); };
/** The children first: what happens in an element that is out of the tree is not kept. */
const unwrap = (e) => { e.before(...e.childNodes); e.remove(); };
/** Takes the elements that `isIt` around a text, and only around that. */
const strip = (box, text, isIt, change = (e) => { unwrap(e); }) => {
  for (let e = text.parentNode; e !== box;) { const up = e.parentNode; if (isIt(e)) { if (isBlockIn(e)) { change(e, true); e = up; continue; } cutAt(up, text, text.data.length); const only = cutAt(up, text, 0); change(only, false); } e = up; }
};
/** Puts neighbours into one element each. */
const wrap = (texts, make) => {
  const inside = new Set(texts); for (const t of texts) { if (!inside.has(t)) continue; const e = make(); t.before(e); for (let n = t, next; n !== null; n = next) { next = n.nextSibling; if (inside.has(n)) inside.delete(n); else if (!(isBr(n) && inside.has(next)) && !(host.kind(n) === 3 && n.data === "")) break; e.append(n); }
    if (e.attributes.length === 0) for (const [m, isBefore] of [[e.previousSibling, true], [e.nextSibling, false]]) if (m !== null && host.kind(m) === 1 && host.name(m) === host.name(e) && m.attributes.length === 0) { if (isBefore) e.prepend(...m.childNodes); else e.append(...m.childNodes); m.remove(); }
  }
};
const setStyle = (box, texts, name, isOn) => {
  const s = STYLES[name];
  for (const t of texts) strip(box, t, (e) => gives(e, s), (e, isWhole) => { if (isWhole || !isHtml(e, ...s.tags)) { if (s.property === undefined) return; if (isWhole && isHtml(e, ...s.tags)) return; e.style.removeProperty(s.property); if (e.getAttribute("style") === "") e.removeAttribute("style"); if (isHtml(e, "span") && e.attributes.length === 0) unwrap(e); } else unwrap(e); });
  for (const t of texts) for (let e = t.parentNode; e !== box && !isBlockIn(e); e = e.parentNode) { const m = e.previousSibling; if (m !== null && host.kind(m) === 1 && host.name(m) === host.name(e) && !isHtml(e, "img", "br") && m.cloneNode(false).isEqualNode(e.cloneNode(false))) e.prepend(...m.childNodes), m.remove(); }
  const rest = texts.filter((t) => isStyled(box, t, s) !== isOn); if (rest.length === 0) return; if (isOn) wrap(rest, () => make(box, s.tag)); else if (s.off !== undefined) wrap(rest, () => { const e = make(box, "span"); e.style.setProperty(s.property, s.off); return e; });
};
/** Styles for the next letters: `{ n, i, styles: { bold: true } }`, as long as the caret stays there. */
let wanted = null;
const wantedAt = (box, s) => (wanted !== null && s.isCollapsed && wanted.n === s.focusNode && wanted.i === s.focusOffset ? wanted.styles : null);
const giveStyles = (box, s, size, styles) => { wanted = null; const [n, i] = [s.focusNode, s.focusOffset]; if (host.kind(n) !== 3 || size === 0) return; s.setBaseAndExtent(n, i - size, n, i); const texts = textsIn(box, s); for (const name in styles) setStyle(box, texts, name, styles[name]); const t = texts.at(-1); s.collapse(t, t.data.length); };
const hasStyle = (box, s, name) => { const w = wantedAt(box, s); if (w !== null && name in w) return w[name]; if (s.isCollapsed) return isStyled(box, s.focusNode, STYLES[name]); const texts = selectedTexts(box, s); return texts.length > 0 && texts.every((t) => isStyled(box, t, STYLES[name])); };
/** The same without cutting them. */
const selectedTexts = (box, s) => { const r = s.getRangeAt(0), out = [], walk = host.ownerOf(box).createTreeWalker(box, 4); for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) if (/\S/.test(n.data) && r.intersectsNode(n) && !(n === r.startContainer && r.startOffset >= n.data.length) && !(n === r.endContainer && r.endOffset === 0)) out.push(n); return out; };
const toggle = (box, name, isQuiet = false) => {
  const s = isField(box) ? null : place(box), { type } = STYLES[name]; if (s === null || isPlain(box)) return false; const isOn = !hasStyle(box, s, name);
  if (s.isCollapsed) { if (!isQuiet && !announce(box, "beforeinput", type, null, { targetRanges: rangesNow(box) })) return false; wanted = { n: s.focusNode, i: s.focusOffset, styles: { ...wantedAt(box, s), [name]: isOn } }; return true; }
  return change(box, type, null, (s) => { const texts = textsIn(box, s); if (texts.length === 0) return; setStyle(box, texts, name, isOn); selectTexts(s, texts); }, { isQuiet });
};
const LETTER_TAGS = ["b", "strong", "i", "em", "u", "ins", "s", "strike", "del", "sub", "sup", "span", "font", "big", "small", "code", "mark", "tt", "kbd", "var", "samp", "cite", "dfn", "q"];
const onTexts = (box, act) => (s) => { const texts = textsIn(box, s); if (texts.length === 0) return; act(texts); selectTexts(s, texts); };

// Blocks and lists

/** The blocks that are selected. Lines that stand loose in the box or in an entry become `div`s if `isMade`. */
const blocksIn = (box, s, isMade) => {
  const r = s.getRangeAt(0), nodes = r.collapsed ? [s.focusNode] : [...selectedTexts(box, s)], out = []; if (nodes.length === 0) nodes.push(s.focusNode);
  for (const n of nodes) { let b = blockIn(box, n); if (b === box || isHtml(b, "td", "th", "blockquote") || [...b.childNodes].some(isBlockIn)) { let first = n; if (first === b) first = b.childNodes[Math.min(s.focusOffset, b.childNodes.length - 1)] ?? null; else while (first.parentNode !== b) first = first.parentNode; while (first !== null && first.previousSibling !== null && !isBlockIn(first.previousSibling) && !isBr(first.previousSibling)) first = first.previousSibling; const line = first === null || isBlockIn(first) ? [] : restOfLine(first), made = make(box, "div"); if (line.length === 0) b.append(made); else { line[0].before(made); made.append(...line); if (isBr(made.lastChild) && made.childNodes.length > 1) made.lastChild.remove(); } giveLine(made); b = made; } if (!out.includes(b)) out.push(b); }
  return out;
};
const keepPlace = (box, act) => (s) => { const at = whereIn(box), [n] = at; act(s); if (host.holds(box, n) && host.holds(box, at[2])) goBackTo(box, at); };
const rename = (box, e, name) => { const to = make(box, name); to.append(...e.childNodes); for (const a of [...e.attributes]) if (a.name !== "id") to.setAttribute(a.name, a.value); e.replaceWith(to); return to; };
const listOf = (box, n) => { for (; n !== box; n = n.parentNode) if (isHtml(n, "li") && isHtml(n.parentNode, "ul", "ol") && n.parentNode !== box) return n; return null; };
const setList = (box, name, s) => {
  const { focusNode } = s, now = listOf(box, focusNode), others = selectedTexts(box, s).map((t) => listOf(box, t)); if (others.length === 0) others.push(now);
  if (others.every((e) => e !== null && isHtml(e.parentNode, name))) {
    for (const entry of new Set(others)) {
      const list = entry.parentNode; while (entry.previousSibling !== null && host.kind(entry.previousSibling) !== 1) entry.previousSibling.remove(); let next = null; if (entry.nextElementSibling !== null) { next = list.cloneNode(false); next.removeAttribute("id"); while (entry.nextSibling !== null) next.append(entry.nextSibling); list.after(next); }
      const inside = [...entry.childNodes], isLoose = (n) => n !== null && !isBlockIn(n) && !isBr(n); if (isBr(inside.at(-1)) && inside.length > 1) inside.pop(); list.after(...inside); entry.remove(); if (list.firstElementChild === null) list.remove(); if (isLoose(inside[0]?.previousSibling ?? null) && isLoose(inside[0])) inside[0].before(make(box, "br")); if (isLoose(inside.at(-1)?.nextSibling ?? null) && isLoose(inside.at(-1))) inside.at(-1).after(make(box, "br"));
    }
    return;
  }
  const blocks = blocksIn(box, s); for (const list of new Set(others.filter((e) => e !== null).map((e) => e.parentNode))) if (!isHtml(list, name)) rename(box, list, name);
  let list = null; for (const block of blocks) { if (listOf(box, block) !== null) { list = null; continue; } const entry = make(box, "li"); if (list === null || list.nextSibling !== block) { list = make(box, name); block.before(list); } entry.append(...block.childNodes); list.append(entry); block.remove(); }
  if (list !== null) for (const [m, isBefore] of [[list.previousSibling, true], [list.nextSibling, false]]) if (m !== null && isHtml(m, name)) { if (isBefore) list.prepend(...m.childNodes); else list.append(...m.childNodes); m.remove(); }
};
const BLOCKS = ["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "address"];

// Markup

/** Markup from elsewhere, without what runs. */
const partsOf = (box, html, isClean) => {
  const t = make(box, "template"); t.innerHTML = html; const all = t.content; if (!isClean) return all;
  for (const e of [...all.querySelectorAll("script, style, meta, link, title, base, iframe, object, embed, noscript, template")]) e.remove();
  for (const e of all.querySelectorAll("*")) for (const { name, value } of [...e.attributes]) if (/^on/i.test(name) || /^(href|src|action|formaction|xlink:href)$/i.test(name) && /^javascript:/i.test(value.replace(/[\0-\x20]/g, ""))) e.removeAttribute(name);
  const walk = host.ownerOf(all).createTreeWalker(all, 128), notes = []; for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) notes.push(n); for (const n of notes) n.remove(); return all;
};
const PLAIN = /^(p|div)$/, isBlockName = (n) => host.kind(n) === 1 && /^(address|article|aside|blockquote|dd|details|div|dl|dt|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|ul)$/.test(host.name(n));
const putMarkup = (box, s, parts) => {
  clear(box, s); const doc = host.ownerOf(box); let nodes = [...parts.childNodes]; if (nodes.some(isBlockName)) nodes = nodes.filter((n) => host.kind(n) !== 3 || /\S/.test(n.data)); if (nodes.length === 0) return;
  const endOf = (n) => { while (host.kind(n) === 1 && n.lastChild !== null && !isBr(n.lastChild)) n = n.lastChild; return host.kind(n) === 3 ? [n, n.data.length] : /^(img|input|hr|br|video|canvas|svg|iframe)$/.test(host.name(n)) ? [n.parentNode, indexOf(n) + 1] : [n, 0]; };
  const inline = (list) => { const mark = doc.createTextNode(""); let [n, i] = [s.focusNode, s.focusOffset]; if (host.kind(n) !== 3) { const stops = host.stopsIn(box); [n, i] = stops.placeOf(stops.numberOf(n, i)); } if (host.kind(n) === 3) { if (i === 0) n.before(mark); else { if (i < n.data.length) n.splitText(i); n.after(mark); } } else { const next = n.childNodes[i] ?? null; n.insertBefore(mark, next); if (isBr(next) && next.nextSibling === null) next.remove(); } mark.before(...list); const last = mark.previousSibling; mark.remove(); if (last !== null) s.collapse(...endOf(last)); };
  if (!nodes.some(isBlockName) || isHtml(blockIn(box, s.focusNode), "td", "th", "caption", "pre") || isHtml(blockIn(box, s.focusNode), "li") && isBlank(blockIn(box, s.focusNode))) { inline(nodes); return; }
  // Runs of loose text are blocks of their own.
  const pieces = []; let run = null; for (const n of nodes) if (isBlockName(n)) { pieces.push(n); run = null; } else { if (run === null) pieces.push(run = make(box, "div")); run.append(n); }
  const here = blockIn(box, s.focusNode), isAlone = here !== box && isBlank(here) && !isHtml(here, "li", "td", "th", "caption"), melts = (p) => PLAIN.test(host.name(p)) || host.name(p) === host.name(here); if (pieces.length === 1 && melts(pieces[0]) && !isAlone) { inline([...pieces[0].childNodes]); return; }
  if (isAlone) { here.replaceWith(...pieces); s.collapse(...endOf(pieces.at(-1))); return; }
  if (here === box && isBlank(box)) { box.replaceChildren(...pieces); s.collapse(...endOf(pieces.at(-1))); return; }
  const isAtEnd = beside(box, s.focusNode, 1) === "" && (host.kind(s.focusNode) !== 3 || s.focusOffset === s.focusNode.data.length); splitBlock(box, s, true); const next = blockIn(box, s.focusNode), before = next.previousElementSibling; let last = pieces.at(-1);
  if (pieces.length > 1 && before !== null && melts(pieces[0])) { if (isBlank(before)) before.replaceWith(pieces.shift()); else before.append(...pieces.shift().childNodes); } else if (before !== null && isBlank(before)) before.remove();
  next.before(...pieces); let [n, i] = endOf(last); if (isAtEnd && isBlank(next)) next.remove(); else if (pieces.length > 0 && melts(last)) { const rest = [...next.childNodes]; if (isBr(last.lastChild)) last.lastChild.remove(); last.append(...rest); next.remove(); }
  s.collapse(...meld(n, i));
};
const insertMarkup = (box, html, type, how) => change(box, type, null, (s) => { putMarkup(box, s, partsOf(box, html, how.isClean)); }, how);

// The clipboard. It is the page's own and never that of the machine

const clipboard = host.clipboard = { items: new Map() }; // a type -> its text, or a Blob
const cargo = (mayWrite) => { const d = new window.DataTransfer(); for (const [type, v] of clipboard.items) if (typeof v === "string") d.setData(type, v); else d.items.add(new window.File([v], `image.${type.split("/")[1]}`, { type })); if (!mayWrite) host.sealCargo(d); return d; };
const eventTarget = (e) => { if (isField(e)) return e; const s = selectionIn(e), n = s?.focusNode ?? null; return boxOf(e) ?? (n === null ? e : host.kind(n) === 1 ? n : above(n) ?? e); };
const markupOf = (s) => { const r = s.getRangeAt(0), around = document.createElement("div"); let inside = r.cloneContents(); for (let e = r.commonAncestorContainer; e !== null && !(host.kind(e) === 1 && isBlockIn(e)) && host.kind(e) !== 9; e = e.parentNode) if (host.kind(e) === 1) { const c = e.cloneNode(false); c.append(inside); inside = c; } around.append(inside); return around.innerHTML; };
const copy = (e, isCut) => {
  const target = eventTarget(e), d = new window.DataTransfer(), event = new ClipboardEvent(isCut ? "cut" : "copy", { bubbles: true, cancelable: true, composed: true, clipboardData: d }), isMine = !say(target, event), items = new Map(); host.sealCargo(d);
  if (isMine) { for (const i of d.items) { if (i.kind === "string") items.set(i.type, d.getData(i.type)); else items.set(i.type, i.getAsFile()); } if (items.size > 0) clipboard.items = items; return true; }
  const canCut = isField(target) ? !isLocked(target) : boxOf(target) !== null; if (isField(target)) { const [a, b] = spanOf(target); if (a === b || target.type === "password") return false; items.set("text/plain", textOf(target).slice(a, b)); } else { const s = selectionIn(target); if (s === null || s.isCollapsed) return false; items.set("text/plain", s.toString()); items.set("text/html", markupOf(s)); }
  clipboard.items = items; if (isCut && canCut) change(target, "deleteByCut", null, (s) => { if (s === undefined) write(target, ...spanOf(target), ""); else clear(target, s); }); return true;
};
const paste = (e, isPlainText = false) => {
  const target = eventTarget(e), d = cargo(false); if (!say(target, new ClipboardEvent("paste", { bubbles: true, cancelable: true, composed: true, clipboardData: d }))) return true;
  const text = d.getData("text/plain").replace(/\r\n?/g, "\n"), html = isPlainText ? "" : d.getData("text/html"), type = "insertFromPaste";
  if (isField(target)) { if (text !== "") change(target, type, text, () => { write(target, ...spanOf(target), text); }, { text }); return true; }
  const box = boxOf(target); if (box === null) return false; const more = { dataTransfer: d }; if (html !== "" && !isPlain(box)) insertMarkup(box, html, type, { more, isClean: true, text: "" }); else if (text !== "") change(box, type, null, (s) => { clear(box, s); putLines(box, s, text); }, { more, text }); return true;
};

// Commands of scripts and of the debugger

const selectAll = (e) => {
  if (isField(e)) { const n = textOf(e).length; if (e.type === "number") host.caret.set(e, [0, n, "none"]); else host.span(e, 0, n); return true; } const box = boxOf(e) ?? host.ownerOf(e).body, s = selectionIn(e); if (box === null || s === null) return false; const stops = host.stopsIn(box); s.setBaseAndExtent(...stops.placeOf(0), ...stops.placeOf(stops.all.length)); return true;
};
/** What has the focus, or what the selection is in. */
const inUse = (doc) => { const e = host.focusedElement(); if (e !== null && isField(e) && host.ownerOf(e) === doc) return e; const n = host.selectionOf(doc)?.focusNode ?? null; return n === null ? null : boxOf(n); };
const styled = (name) => ({ run: (e) => toggle(e, name, true), state: (e, s) => hasStyle(e, s, name), isRich: true });
const listed = (name) => ({ run: (e) => change(e, name === "ul" ? "insertUnorderedList" : "insertOrderedList", null, keepPlace(e, (s) => { setList(e, name, s); }), { isQuiet: true }), state: (e, s) => { const l = listOf(e, s.focusNode); return l !== null && isHtml(l.parentNode, name); }, isRich: true });
const COMMANDS = Object.assign(Object.create(null), {
  inserttext: { run: (e, v) => insertText(e, v, true) }, delete: { run: (e) => erase(e, -1, "character", true) }, forwarddelete: { run: (e) => erase(e, 1, "character", true) },
  insertparagraph: { run: (e) => breakUp(e, false, true) }, insertlinebreak: { run: (e) => breakUp(e, true, true) },
  undo: { run: (e) => travel(e, true, true), isReady: (e) => (PAST.get(e)?.done.length ?? 0) > 0 }, redo: { run: (e) => travel(e, false, true), isReady: (e) => (PAST.get(e)?.undone.length ?? 0) > 0 },
  bold: styled("bold"), italic: styled("italic"), underline: styled("underline"), strikethrough: styled("strikethrough"), subscript: styled("subscript"), superscript: styled("superscript"), insertunorderedlist: listed("ul"), insertorderedlist: listed("ol"),
  createlink: { run: (e, v) => v !== "" && change(e, "insertLink", v, onTexts(e, (texts) => { for (const t of texts) strip(e, t, (x) => isHtml(x, "a")); wrap(texts, () => { const a = make(e, "a"); a.setAttribute("href", v); return a; }); }), { isQuiet: true }), isRich: true, isReady: (e, s) => !s.isCollapsed },
  unlink: { run: (e) => change(e, "", null, onTexts(e, (texts) => { for (const t of texts) strip(e, t, (x) => isHtml(x, "a")); }), { isQuiet: true }), isRich: true, isReady: (e, s) => !s.isCollapsed },
  removeformat: { run: (e) => change(e, "formatRemove", null, onTexts(e, (texts) => { for (const t of texts) strip(e, t, (x) => isHtml(x, ...LETTER_TAGS)); }), { isQuiet: true }), isRich: true, isReady: (e, s) => !s.isCollapsed },
  formatblock: { run: (e, v) => { const name = v.replace(/^<|>$/g, "").toLowerCase(); return BLOCKS.includes(name) && change(e, "", null, keepPlace(e, (s) => { for (const b of blocksIn(e, s)) { if (isHtml(b, "li")) { const inner = make(e, name); inner.append(...b.childNodes); b.append(inner); } else rename(e, b, name); } }), { isQuiet: true }); }, value: (e, s) => { for (let n = s.focusNode; n !== e; n = n.parentNode) if (isHtml(n, ...BLOCKS)) return host.name(n); return ""; }, isRich: true },
  inserthtml: { run: (e, v) => insertMarkup(e, v, "", { isQuiet: true }), isRich: true },
  insertimage: { run: (e, v) => v !== "" && change(e, "", null, (s) => { const f = host.ownerOf(e).createDocumentFragment(), i = make(e, "img"); i.setAttribute("src", v); f.append(i); putMarkup(e, s, f); }, { isQuiet: true }), isRich: true },
  inserthorizontalrule: { run: (e) => change(e, "insertHorizontalRule", null, (s) => { const f = host.ownerOf(e).createDocumentFragment(); f.append(make(e, "hr")); putMarkup(e, s, f); }, { isQuiet: true }), isRich: true },
});
const hasSelected = (e) => { if (isField(e)) { const [a, b] = spanOf(e); return a !== b; } return !(selectionIn(e)?.isCollapsed ?? true); };
for (const name in COMMANDS) Object.setPrototypeOf(COMMANDS[name], null); // or a page could add to them
/** These work without an editor. A page may answer "copy" though nothing is selected. */
const FREE = { __proto__: null, selectall: { __proto__: null, run: selectAll, isReady: () => true }, copy: { __proto__: null, run: (e) => copy(e, false), isReady: hasSelected }, cut: { __proto__: null, run: (e) => copy(e, true), isReady: hasSelected } };
const find = (doc, name) => {
  name = String(name).toLowerCase(); const free = FREE[name]; if (Object.hasOwn(FREE, name)) { const e = host.focusedElement(), n = host.selectionOf(doc)?.focusNode ?? null; return { c: free, e: e !== null && isField(e) && host.ownerOf(e) === doc ? e : n === null ? doc.body : host.kind(n) === 1 ? n : above(n) ?? doc.body }; }
  const c = COMMANDS[name], e = c === undefined ? null : inUse(doc); return e === null || isLocked(e) || c.isRich && (isField(e) || isPlain(e)) ? null : { c, e, s: isField(e) ? null : place(e) };
};
let isBusy = false; // a command does not start from what another one tells
Object.assign(host, {
  execCommand(doc, name, value) { const f = isBusy ? null : find(doc, name); if (f === null || f.s === null && !isField(f.e) && f.c.isRich) return false; if (f.s !== undefined && f.c.isReady !== undefined && !f.c.isReady(f.e, f.s)) return false; isBusy = true; try { f.c.run(f.e, value === undefined || value === null ? "" : String(value)); } finally { isBusy = false; } return true; },
  isCommand: (name) => { name = String(name).toLowerCase(); return name in COMMANDS || Object.hasOwn(FREE, name); },
  canCommand: (doc, name) => { const f = find(doc, name); return f !== null && (f.c.isReady === undefined || f.c.isReady(f.e, f.s)); },
  commandState: (doc, name) => { const f = find(doc, name); return f?.s != null && f.c.state !== undefined && f.c.state(f.e, f.s); },
  commandValue: (doc, name) => { const f = find(doc, name); return f?.s == null ? "" : f.c.value !== undefined ? f.c.value(f.e, f.s) : f.c.state !== undefined ? String(f.c.state(f.e, f.s)) : ""; },
});
/** What the names of Chrome's own commands stand for, as a debugger sends them with a key. */
const NATIVE = Object.assign(Object.create(null), {
  selectAll, deleteBackward: (e) => erase(e, -1), deleteForward: (e) => erase(e, 1), deleteWordBackward: (e) => erase(e, -1, "word"), deleteWordForward: (e) => erase(e, 1, "word"), deleteToBeginningOfLine: (e) => erase(e, -1, "lineboundary"), deleteToEndOfLine: (e) => erase(e, 1, "lineboundary"),
  insertNewline: (e) => breakUp(e, false), insertLineBreak: (e) => breakUp(e, true), undo: (e) => travel(e, true), redo: (e) => travel(e, false), copy: (e) => copy(e, false), cut: (e) => copy(e, true), paste: (e) => paste(e), pasteAndMatchStyle: (e) => paste(e, true), toggleBold: (e) => toggle(e, "bold"), toggleItalic: (e) => toggle(e, "italic"), toggleUnderline: (e) => toggle(e, "underline"),
});
/** The field or editor that keys go to when `e` has the focus. An editor gets the focus if only something in it has. */
const targetOf = (e) => { if (e === null || isField(e)) return e; const box = boxOf(e); if (box !== null && host.focusedElement() !== box) box.focus(); return box; };
const FREELY = ["selectAll", "copy", "cut", "paste", "pasteAndMatchStyle"];
host.editing = {
  isField, textOf, spanOf, stepFrom, boxOf, place, targetOf, isComposing: () => composed !== null,
  insertText(e, text) { const t = targetOf(e); if (t !== null) insertText(t, text); }, compose(e, text) { const t = targetOf(e); if (t !== null) compose(t, text); }, stopComposing() { composed = null; },
  breakUp(e, isSoft) { const t = targetOf(e); return t !== null && breakUp(t, isSoft); }, erase(e, by, unit) { const t = targetOf(e); if (t !== null) erase(t, by, unit); }, announceBreak: (e) => announce(e, "beforeinput", "insertLineBreak", null),
  command(e, name) { const f = NATIVE[name]; if (f === undefined) return false; const t = FREELY.includes(name) ? e : targetOf(e); if (t !== null) f(t); return true; },
};
})
