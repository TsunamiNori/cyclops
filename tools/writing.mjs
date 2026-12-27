// What a page hears while somebody writes in it, and what it holds then: keys, letters that are composed,
// `execCommand` and the clipboard. The answers in writing.json are those of Chrome.
//
//   CYCLOPS=./cyclops node tools/writing.mjs [part of a name]
//   node tools/writing.mjs --record ADDRESS     ask the Chrome whose debugger is at ADDRESS
import { readFileSync, writeFileSync } from "node:fs";
import { connect, start } from "./client.mjs";

const records = process.argv[2] === "--record", part = records ? "" : process.argv[2] ?? "", kept = new URL("writing.json", import.meta.url);
const D = `<div id=d contenteditable>one two</div>`;
/** A Chrome on macOS does not know what the keys mean on Linux, so it is told. */
const cmd = (key, code, modifiers, commands) => ["Input.dispatchKeyEvent", { type: "rawKeyDown", key, windowsVirtualKeyCode: code, modifiers, ...records && { commands } }], ty = (t) => ["Input.dispatchKeyEvent", { type: "keyDown", key: t, text: t, windowsVirtualKeyCode: t.toUpperCase().charCodeAt(0) }];
const nl = (modifiers) => ["Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", text: "\r", windowsVirtualKeyCode: 13, modifiers }], ins = (text) => ["Input.insertText", { text }], comp = (text) => ["Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length }];
/** [name, page, what is run first, steps: a script or a command]. */
const CASES = [
  ["focus", D + `<div id=e contenteditable><p><b>x</b></p></div><p id=q>plain</p>`, "", ["d.focus()", "getSelection().collapse(e.querySelector('b').firstChild,1)", "getSelection().collapse(q.firstChild,2)", "d.focus()", "getSelection().removeAllRanges()", "d.blur()", "d.focus()"]],
  ["typing", D, "d.focus()", [ty("x"), ins("ab"), cmd("Backspace", 8, 0, ["deleteBackward"]), cmd("Backspace", 8, 2, ["deleteWordBackward"]), cmd("Delete", 46, 2, ["deleteWordForward"]), cmd("a", 65, 2, ["selectAll"]), ty("z")]],
  ["compose", D, "d.focus()", [comp("n"), comp("ni"), ins("你"), comp("a"), comp("")]],
  ["compose in a field", `<input id=t value=ab>`, "t.focus();t.setSelectionRange(1,1)", [comp("n"), comp("ni"), ins("你"), ty("x")]],
  ["exec", D, "d.focus()", ["document.execCommand('insertText',false,'hi ')", "getSelection().setBaseAndExtent(d.firstChild,0,d.firstChild,2)", "document.execCommand('bold')", "document.queryCommandState('bold')", "document.execCommand('bold')", "document.execCommand('italic')", "document.execCommand('createLink',false,'http://a.b/')", "document.execCommand('unlink')", "document.execCommand('delete')", "document.execCommand('insertHTML',false,'<i>q</i>r')", "document.execCommand('insertParagraph')", "document.execCommand('insertLineBreak')", "document.execCommand('undo')", "document.execCommand('redo')", "document.execCommand('nonsense')", "document.queryCommandSupported('bold')+' '+document.queryCommandSupported('paste')+' '+document.queryCommandSupported('nonsense')+' '+document.queryCommandEnabled('bold')+' '+document.queryCommandEnabled('copy')", "document.execCommand('selectAll')"]],
  ["exec in a field", `<input id=t value=ab>`, "t.focus();t.setSelectionRange(1,1)", ["document.execCommand('insertText',false,'hi')", "document.execCommand('undo')", "document.execCommand('bold')", "document.queryCommandEnabled('insertText')"]],
  ["bold typed", D, "d.focus()", [cmd("b", 66, 2, ["toggleBold"]), ty("x"), ty("y"), cmd("b", 66, 2, ["toggleBold"]), ty("z"), cmd("i", 73, 2, ["toggleItalic"]), ty("w")]],
  ["undo typed", D, "d.focus()", [ty("x"), ty("y"), cmd("z", 90, 2, ["undo"]), cmd("z", 90, 10, ["redo"]), cmd("ArrowRight", 39, 0, ["moveRight"]), ty("k"), cmd("z", 90, 2, ["undo"]), cmd("z", 90, 2, ["undo"])]],
  ["undo in a field", `<input id=t value=ab>`, "t.focus();t.setSelectionRange(1,1)", [ty("x"), ty("y"), cmd("z", 90, 2, ["undo"]), cmd("z", 90, 10, ["redo"])]],
  ["enter", D, "d.focus()", [nl(0), nl(8)]],
  ["enter in a textarea", `<textarea id=t>ab</textarea>`, "t.focus();t.setSelectionRange(1,1)", [nl(0), nl(8)]],
  ["enter in an input", `<form onsubmit="return false"><input id=t value=ab></form>`, "t.focus()", [nl(0)]],
  ["words in a field", `<input id=t value="one two three">`, "t.focus();t.setSelectionRange(7,7)", [cmd("Backspace",8,2,["deleteWordBackward"]), cmd("Delete",46,2,["deleteWordForward"]), cmd("Backspace",8,4,["deleteToBeginningOfLine"]), "t.value='abc def';t.setSelectionRange(1,4)", cmd("Backspace",8,2,["deleteWordBackward"]), cmd("Delete",46,0,["deleteForward"])]],
  ["nothing to delete", D, "d.focus()", [cmd("Backspace",8,0,["deleteBackward"]), "getSelection().setPosition(d.firstChild,7)", cmd("Delete",46,0,["deleteForward"])]],
  ["nothing to delete in a field", `<input id=t value="">`, "t.focus()", [cmd("Backspace",8,0,["deleteBackward"]), cmd("z",90,2,["undo"])]],
  ["selected and deleted", `<div id=d contenteditable><p>one</p><p>two <b>x</b></p></div>`, "d.focus();getSelection().setBaseAndExtent(d.lastChild.firstChild,1,d.firstChild.firstChild,1)", [cmd("Backspace",8,2,["deleteWordBackward"]), comp("k"), comp("ko"), ins("ko")]],
  ["composed over a selection", D, "d.focus();getSelection().setBaseAndExtent(d.firstChild,0,d.firstChild,3)", [comp("k"), ty("x")]],
  ["no selection", D+"<p id=q>plain</p>", "d.focus();getSelection().removeAllRanges()", [ty("x"), "getSelection().setPosition(q.firstChild,1)", ty("y")]],
  ["refused", D, "d.focus();addEventListener('textInput',e=>e.preventDefault())", [ty("x"), comp("n"), ins("n"), nl(0)]],
  ["format a selection", D, "d.focus();getSelection().setBaseAndExtent(d.firstChild,0,d.firstChild,3)", [cmd("b",66,2,["toggleBold"]), cmd("u",85,2,["toggleUnderline"]), cmd("z",90,2,["undo"])]],
  ["lines", D, "d.focus()", [ins("a\nb"), "document.execCommand('insertText',false,'c\\nd')"]],
  ["html", `<div id=d contenteditable><p>one</p></div>`, "d.focus();getSelection().setPosition(d.firstChild.firstChild,1)", ["document.execCommand('insertHTML',false,'<p>a</p><p>b</p>')", "document.execCommand('insertHTML',false,'<h2>t</h2>')"]],
  ["one line lists", D, "d.focus()", ["document.execCommand('insertUnorderedList')", ty("x"), "document.execCommand('insertUnorderedList')", "document.execCommand('formatBlock',false,'h1')"]],
  ["bold words", `<div id=d contenteditable>a <b>bold</b> c</div>`, "d.focus();getSelection().setBaseAndExtent(d.childNodes[1].firstChild,1,d.childNodes[1].firstChild,3)", ["document.execCommand('bold')", "document.execCommand('selectAll');document.execCommand('bold')", "document.execCommand('underline')", "document.execCommand('strikeThrough')"]],
  ["behind a link", `<div id=d contenteditable>a <a href=x>link</a></div>`, "d.focus();getSelection().setPosition(d.querySelector('a').firstChild,4)", [ty("z"), ty("y")]],
  ["behind a link in a paragraph", `<div id=d contenteditable><p>a <a href=x>link</a></p><p>q</p></div>`, "d.focus();getSelection().setPosition(d.querySelector('a').firstChild,4)", [ty("z"), ty("y")]],
  ["behind a link, before text", `<div id=d contenteditable>a <a href=x>link</a> b</div>`, "d.focus();getSelection().setPosition(d.querySelector('a').firstChild,4)", [ty("z"), ty("y")]],
  ["before a link", `<div id=d contenteditable>a <a href=x>link</a> b</div>`, "d.focus();getSelection().setPosition(d.querySelector('a').firstChild,0)", [ty("z"), ty("y")]],
  ["before a link that begins a line", `<div id=d contenteditable><a href=x>link</a> b</div>`, "d.focus();getSelection().setPosition(d.querySelector('a').firstChild,0)", [ty("z"), ty("y")]],
  ["a link alone", `<div id=d contenteditable><a href=x>link</a></div>`, "d.focus();getSelection().setPosition(d.querySelector('a').firstChild,4)", [ty("z"), ty("y")]],
  ["bold end", `<div id=d contenteditable>a <b>bold</b> c</div>`, "d.focus();getSelection().setPosition(d.querySelector('b').firstChild,4)", [ty("z")]],
  ["bold start", `<div id=d contenteditable>a <b>bold</b> c</div>`, "d.focus();getSelection().setPosition(d.querySelector('b').firstChild,0)", [ty("z")]],
  ["behind bold", `<div id=d contenteditable>a <b>bold</b> c</div>`, "d.focus();getSelection().setPosition(d.lastChild,0)", [ty("z")]],
];
/** Chrome is not asked about these. Its clipboard is that of the machine, and a list it makes of paragraphs stands in one that is not allowed to hold it. */
const OURS = [
  ["a list of paragraphs", `<div id=d contenteditable><p>one</p><p>two</p></div>`, "d.focus();document.execCommand('selectAll')", ["document.execCommand('insertUnorderedList')", "document.execCommand('insertOrderedList')"], "<ol><li>one</li><li>two</li></ol>"],
  ["headings", `<div id=d contenteditable><p>one</p><p>two</p></div>`, "d.focus();document.execCommand('selectAll')", ["document.execCommand('formatBlock',false,'h2')"], "<h2>one</h2><h2>two</h2>"],
  ["and back", `<div id=d contenteditable><ol><li>one</li><li>two</li></ol></div>`, "d.focus();document.execCommand('selectAll')", ["document.execCommand('insertOrderedList')"], "one<br>two"],
  ["copied in a field", `<input id=t value="one two"><div id=d contenteditable></div>`, "t.focus();t.setSelectionRange(0,3)", [cmd("c", 67, 2), "d.focus()", cmd("v", 86, 2)], "oneone two"],
  ["cut and pasted with its styles", `<div id=d contenteditable>a <b>bold</b> c</div>`, "d.focus();getSelection().selectAllChildren(d.querySelector('b'))", [cmd("x", 88, 2), "getSelection().setPosition(d,0)", cmd("v", 86, 2)], "<b>bold</b>a~ c"],
  ["pasted without them", `<div id=d contenteditable>a <b>bold</b> c</div>`, "d.focus();getSelection().selectAllChildren(d.querySelector('b'))", [cmd("c", 67, 2), "getSelection().setPosition(d.lastChild,2)", cmd("v", 86, 10)], "a <b>bold</b> cbold"],
  ["what a page puts there", `<div id=d contenteditable></div>`, "addEventListener('copy',e=>{e.clipboardData.setData('text/plain','mine');e.preventDefault()});d.focus()", ["document.execCommand('copy')", cmd("v", 86, 2)], "mine"],
  ["a password is not copied", `<input id=t type=password value=secret><div id=d contenteditable></div>`, "t.focus();t.select()", [cmd("c", 67, 2), "d.focus()", cmd("v", 86, 2)], "secret"],
  ["markup that would run", `<div id=d contenteditable></div>`, "navigator.clipboard.write([new ClipboardItem({'text/html':'<img src=x onerror=alert(1)><a href=\" javascript:alert(1)\">k</a><script>alert(1)</scr'+'ipt>'})]);d.focus()", [cmd("v", 86, 2)], '<img src="x"><a>k</a>'],
  ["a link that would run, with a line break in the word", `<div id=d contenteditable></div>`, "navigator.clipboard.write([new ClipboardItem({'text/html':'<a href=\"ja&#10;va&#9;script:alert(1)\">k</a>'})]);d.focus()", [cmd("v", 86, 2)], '<a>k</a>'],
  ["undo after a script has changed the field", `<input id=t>`, "t.focus();window.wrong=0;addEventListener('error',()=>wrong++)", [ty("a"), ty("b"), "t.value='x';0", cmd("z", 90, 2), "document.execCommand('undo');t.value+=wrong;0"], "x0"],
  ["what a page adds to every object is not taken for a part of a command", `<div id=d contenteditable>a</div>`, "Object.prototype.isReady=()=>{throw 1};Object.prototype.isQuiet=true;window.n=0;d.addEventListener('beforeinput',()=>n++);d.focus()", [ty("b"), "document.execCommand('insertText',false,'c');d.append(n);0"], "bca1"],
  ["a picture is a file", `<div id=d contenteditable></div>`, "addEventListener('paste',e=>{const f=e.clipboardData.files[0];d.textContent=f.name+' '+f.type+' '+f.size+' '+e.clipboardData.types;e.preventDefault()});navigator.clipboard.write([new ClipboardItem({'image/png':new Blob([new Uint8Array(5)],{type:'image/png'})})]);d.focus()", [cmd("v", 86, 2)], "image.png image/png 5 Files"],
];
const TELL = `log = []; const at = () => { const s = getSelection(); if (!s.rangeCount) return "none"; const n = s.focusNode; return (n.nodeType === 3 ? JSON.stringify(n.data) : n.nodeName) + s.focusOffset + (s.isCollapsed ? "" : "~" + s.anchorOffset); };
const tell = (e) => { const r = e.getTargetRanges?.() ?? []; log.push(e.type + (e.inputType ? ":" + e.inputType : "") + (e.data != null ? "=" + JSON.stringify(e.data) : "") + (e.isComposing ? "*" : "") + (r.length ? "[" + r.map((x) => x.startContainer.nodeName + x.startOffset + "-" + x.endContainer.nodeName + x.endOffset) + "]" : "") + "@" + (e.target.id || e.target.nodeName) + (e.type === "focus" ? " " + at() : "")); };
for (const t of ["keydown", "keypress", "beforeinput", "textInput", "input", "compositionstart", "compositionupdate", "compositionend", "focus", "blur"]) document.addEventListener(t, tell, true);`;
const HOLDS = `(document.querySelector("#d")?.innerHTML ?? "").replaceAll("&nbsp;", "~") + (document.querySelector("#t")?.value ?? "")`;
const b = records ? null : await start(), c = await connect(b?.url ?? process.argv[3]), answers = records ? {} : JSON.parse(readFileSync(kept, "utf8")); let all = 0, bad = 0, last = "";
if (b !== null) { b.child.stderr.on("data", (x) => { last = (last + x).slice(0, 4000); }); b.ended.then((how) => { console.log(`the browser ended: ${how}\n${last}`); process.exit(1); }); }
const go = async ([, html, first, steps]) => {
  const p = await c.page(); await p.send("Page.setDocumentContent", { frameId: p.targetId, html: `<body style="font:16px Arial">${html}<script>${TELL}</script>` }); const out = [];
  for (const s of [first, ...steps]) {
    let r; if (typeof s === "string") r = await p.run(s); else await p.send(...s); await p.run("new Promise((d) => setTimeout(d, 5))");
    out.push(await p.run(`(() => { const l = log.join(" "); log.length = 0; return l + " | " + at() + " | " + (document.activeElement.id || document.activeElement.nodeName) + " | " + ${HOLDS}; })()`) + (typeof r === "boolean" || typeof r === "string" ? ` = ${r}` : ""));
  }
  const holds = await p.run(HOLDS); await c.send("Target.closeTarget", { targetId: p.targetId }); return { out, holds };
};
const fail = (name, got, want) => { bad++; console.log(`BAD  ${name}\n     got  ${got}\n     want ${want}`); };
// In Chrome only one page has the focus.
const LANES = records ? 1 : 4;
await Promise.all(Array.from({ length: LANES }, async (_, k) => { for (const one of CASES.filter((_, i) => i % LANES === k)) {
  if (!one[0].includes(part)) continue; all++; const { out } = await go(one); if (records) { answers[one[0]] = out; continue; }
  const i = out.findIndex((x, i) => x !== answers[one[0]][i]); if (i >= 0) fail(`${one[0]}, step ${i}: ${JSON.stringify([one[2], ...one[3]][i])}`, out[i], answers[one[0]][i]);
} }));
if (records) writeFileSync(kept, "{\n" + CASES.map(([n]) => `${JSON.stringify(n)}: [\n${answers[n].map((x) => "  " + JSON.stringify(x)).join(",\n")}\n]`).join(",\n") + "\n}\n");
else for (const one of OURS) if (one[0].includes(part)) { all++; const { holds } = await go(one); if (holds !== one[4]) fail(one[0], holds, one[4]); }
console.log(`${all - bad} of ${all}`); process.on("exit", () => b?.child.kill()); process.exit(bad ? 1 : 0);
