// What keys do in an element that can be edited, and in fields. The answers are those of Chrome.
//
//   CYCLOPS=./cyclops node tools/keys.mjs
//   node tools/keys.mjs --record ADDRESS      ask the Chrome whose debugger is at ADDRESS, and keep what it says
//
// A case is a piece of a page, what is pressed in it, and what is there afterwards. In capitals: End, Home,
// Left, Right, Up, Down, Backspace, F for Delete. `|` is Enter, `^` Shift and Enter, `s` holds Shift.
import { readFileSync, writeFileSync } from "node:fs";
import { connect, start } from "./client.mjs";

const file = new URL("keys.json", import.meta.url), cases = JSON.parse(readFileSync(file, "utf8")), records = process.argv[2] === "--record";
const b = records ? null : await start(), c = await connect(b?.url ?? process.argv[3]), p = await c.page(); await p.send("Page.enable"); await p.send("Runtime.enable");
const run = async (expression) => { const r = await p.send("Runtime.evaluate", { expression, returnByValue: true }); return r.exceptionDetails ? "ERR " + r.exceptionDetails.exception?.description : r.result.value; };
const KEYS = { E: ["End", 35], H: ["Home", 36], L: ["ArrowLeft", 37], R: ["ArrowRight", 39], U: ["ArrowUp", 38], D: ["ArrowDown", 40], B: ["Backspace", 8], F: ["Delete", 46], "|": ["Enter", 13, "\r"] };
const press = async (key, code, text, modifiers = 0) => { await p.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key, windowsVirtualKeyCode: code, text, modifiers }); await p.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code, modifiers }); };
await p.send("Page.setDocumentContent", { frameId: p.targetId, html: `<body style="margin:9px;font:16px Arial"><div id=d contenteditable style="width:300px"></div><textarea id=t style="width:300px;height:90px"></textarea>` });
let bad = 0;
for (const one of cases) {
  const [html, keys, want] = one, inField = html.startsWith("text:");
  await run(inField ? `d.innerHTML = ""; t.value = ${JSON.stringify(html.slice(5))}; t.focus(); t.setSelectionRange(0, 0)` : `(() => { t.value = ""; d.innerHTML = ${JSON.stringify(html)}; d.focus(); let n = d; while (n.firstChild) n = n.firstChild; getSelection().collapse(n.nodeName === "BR" ? n.parentNode : n, 0); })()`);
  let shift = 0; for (const k of keys.replaceAll(" ", "")) { if (k === "s") shift = 8; else if (k === "^") await press("Enter", 13, "\r", 8); else { await (KEYS[k] ? press(...KEYS[k].slice(0, 2), KEYS[k][2], shift) : press(k === "_" ? " " : k, (k === "_" ? " " : k).toUpperCase().charCodeAt(0), k === "_" ? " " : k)); shift = 0; } }
  const got = await run(inField ? `t.value + " @" + [t.selectionStart, t.selectionEnd]` : `(() => { const s = getSelection(), r = document.createRange(); r.selectNodeContents(d); r.setEnd(s.focusNode, s.focusOffset); return d.innerHTML.replaceAll("&nbsp;", "~") + " @" + r.toString().length; })()`);
  if (records) one[2] = got; else if (got !== want) { bad++; console.log(`BAD  ${JSON.stringify(html)}, ${keys}\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`); }
}
if (records) writeFileSync(file, "[\n" + cases.map((x) => JSON.stringify(x)).join(",\n") + "\n]\n");
console.log(`${cases.length - bad} of ${cases.length}`); b?.child.kill(); process.exit(bad ? 1 : 0);
