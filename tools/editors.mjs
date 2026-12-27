// Writes in five editors that sites use (Draft.js, Lexical, ProseMirror, Slate, Quill) and asks each of them
// what it holds then. The answers in editors/answers.json are those of Chrome.
//
//   CYCLOPS=./cyclops node tools/editors.mjs FOLDER [part of a name]
//   node tools/editors.mjs FOLDER --record ADDRESS     ask the Chrome whose debugger is at ADDRESS
//
// The editors are not in here. FOLDER is any folder where `npm install` has been run with the
// tools/editors/package.json in it; they are bundled there the first time.
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { join } from "node:path";
import { connect, start, until } from "./client.mjs";

const here = new URL("editors/", import.meta.url).pathname, [folder, ...more] = process.argv.slice(2), records = more[0] === "--record", part = records ? "" : more[0] ?? "", kept = here + "answers.json";
if (!folder || !existsSync(join(folder, "node_modules/esbuild"))) { console.error("usage: node tools/editors.mjs FOLDER. In FOLDER: cp tools/editors/package.json . && npm install"); process.exit(2); }
const bundle = join(folder, "editors.js"); if (!existsSync(bundle) || statSync(bundle).mtimeMs < statSync(here + "pages.mjs").mtimeMs) {
  copyFileSync(here + "pages.mjs", join(folder, "pages.mjs")); execFileSync(join(folder, "node_modules/.bin/esbuild"), ["pages.mjs", "--bundle", "--minify", "--format=iife", '--define:process.env.NODE_ENV="production"', "--define:global=window", "--outfile=editors.js"], { cwd: folder, stdio: "ignore" });
}
const EDITORS = ["draft", "lexical", "prosemirror", "slate", "quill"], paste = (text, html) => ({ paste: { "text/plain": text, ...html && { "text/html": html } } }), insert = (text) => ({ insert: text }), compose = (...texts) => ({ compose: texts }), keys = (text) => text.split(" ").map((key) => ({ key }));
/** What is done, step by step. A string is typed letter by letter. */
const CASES = {
  "two paragraphs": ["Hello world", ...keys("Enter"), "second"],
  "a break in a paragraph": ["one", ...keys("Shift+Enter"), "two"],
  "spaces": ["a  b ", ...keys("Enter"), " c"],
  "joined by Backspace": ["ab", ...keys("Enter"), "cd", ...keys("Home Backspace"), "x"],
  "joined by Delete": ["ab", ...keys("Enter"), "cd", ...keys("ArrowUp End Delete"), "x"],
  "in the middle": ["abcdef", ...keys("ArrowLeft ArrowLeft ArrowLeft"), "X", ...keys("Backspace Backspace"), "Y"],
  "split": ["abcdef", ...keys("ArrowLeft ArrowLeft Enter"), "x"],
  "a word back": ["one two three", ...keys("Ctrl+Backspace"), "x"],
  "emoji": ["hi ", insert("👋🏽"), " there ", insert("👨‍👩‍👧"), ...keys("Backspace"), "!"],
  "letters with marks": [insert("tiếng Việt"), " ok"],
  "composed": ["a ", compose("n", "ni", "你"), " b"],
  "replaced": ["old text", ...keys("Ctrl+a"), "new"],
  "all gone": ["one", ...keys("Enter"), "two", ...keys("Ctrl+a Backspace"), "z"],
  "over two paragraphs": ["abc", ...keys("Enter"), "def", ...keys("ArrowLeft ArrowLeft Shift+ArrowUp"), "x"],
  "bold": ["a ", ...keys("Ctrl+b"), "bold", ...keys("Ctrl+b"), " b"],
  "undone": ["one", { wait: 600 }, " two", ...keys("Ctrl+z")],
  "a mention": ["hi @jo", ...keys("Shift+ArrowLeft Shift+ArrowLeft Shift+ArrowLeft"), insert("@john "), "ok"],
  "pasted": ["a", paste("X Y"), "b"],
  "pasted lines": ["a", paste("one\ntwo"), "b"],
  "pasted markup": ["a ", paste("bold and link", "<p><b>bold</b> and <a href=\"https://example.com/\">link</a></p>"), " b"],
  "a list": ["- one", ...keys("Enter"), "two", ...keys("Enter Enter"), "after"],
};
const KEYS = { Enter: 13, Backspace: 8, Delete: 46, Home: 36, End: 35, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }, LOOSE = { Ctrl: 2, Shift: 8 };
const server = createServer((q, r) => { if (q.url === "/editors.js") { r.setHeader("content-type", "text/javascript"); r.end(readFileSync(bundle)); } else if (q.url === "/quill.css") { r.setHeader("content-type", "text/css"); r.end(readFileSync(join(folder, "node_modules/quill/dist/quill.snow.css"))); } else { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(`<!doctype html><link rel=stylesheet href=/quill.css><style>body { font: 16px/20px Arial; width: 600px } .ProseMirror { white-space: pre-wrap }</style><script>errors = []; onerror = (m) => { errors.push(String(m)); }; onunhandledrejection = (e) => { errors.push(String(e.reason)); };</script><div id=place></div><script src=/editors.js></script>`); } }).listen(0, "127.0.0.1");
await new Promise((d) => server.on("listening", d));
const b = records ? null : await start(), c = await connect(b?.url ?? more[1]), answers = records ? {} : JSON.parse(readFileSync(kept, "utf8")); let bad = 0, all = 0, last = ""; const off = {};
if (b !== null) { b.child.stderr.on("data", (x) => { last = (last + x).slice(0, 4000); }); b.ended.then((how) => { console.log(`the browser ended: ${how}\n${last}`); process.exit(1); }); }
const one = async (editor, name) => {
  const p = await c.page(); await p.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", platform: "Linux x86_64" });
  await p.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` }); await until(() => p.run("typeof editors === 'object' && document.readyState === 'complete'"), editor, 8000);
  const calm = () => p.run("new Promise((d) => requestAnimationFrame(() => setTimeout(d, 5)))"), box = "document.querySelector('[contenteditable=true]')";
  await p.run(`says = editors.${editor}(place); void 0`); await until(() => p.run(`${box} !== null`), "the box"); await calm(); await p.run(`${box}.focus()`); await calm();
  // A Chrome on macOS does not know what these mean on Linux.
  const NATIVE = { "2a": ["selectAll"], "2Backspace": ["deleteWordBackward"] };
  const press = async (key, code, text, modifiers = 0) => { await p.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : key, windowsVirtualKeyCode: code, text, modifiers, ...records && { commands: NATIVE[modifiers + key] } }); await p.send("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code, modifiers }); };
  for (const step of CASES[name]) {
    if (typeof step === "string") for (const l of step) await press(l, l.toUpperCase().charCodeAt(0), l);
    else if (step.key) { const names = step.key.split("+"), key = names.pop(), modifiers = names.reduce((n, m) => n | LOOSE[m], 0); await press(key, KEYS[key] ?? key.toUpperCase().charCodeAt(0), key === "Enter" ? "\r" : undefined, modifiers); }
    else if (step.insert) await p.send("Input.insertText", { text: step.insert });
    else if (step.compose) { for (const t of step.compose) await p.send("Input.imeSetComposition", { text: t, selectionStart: t.length, selectionEnd: t.length }); await p.send("Input.insertText", { text: step.compose.at(-1) }); }
    else if (step.wait) await new Promise((d) => setTimeout(d, step.wait));
    else await p.run(`(() => { const d = new DataTransfer(), t = ${JSON.stringify(step.paste)}; for (const k in t) d.setData(k, t[k]); document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true, composed: true })); })()`);
    await calm();
  }
  const got = await p.run(`JSON.parse(JSON.stringify({ holds: says(), shows: ${box}.innerText.replace(/[\\u200b\\ufeff]/g, "").replace(/\\u00a0/g, " ").trimEnd(), errors }))`); await c.send("Target.closeTarget", { targetId: p.targetId }); return got;
};
await Promise.all(EDITORS.map(async (editor) => { for (const name of Object.keys(CASES)) {
  const id = `${editor}: ${name}`; if (!id.includes(part)) continue; all++; let got; try { got = await one(editor, name); } catch (e) { got = String(e.message ?? e); }
  if (records) answers[id] = got; else if (JSON.stringify(got) !== JSON.stringify(answers[id])) { bad++; off[id] = got; }
} }));
if (records) writeFileSync(kept, "{\n" + EDITORS.flatMap((e) => Object.keys(CASES).map((n) => `${JSON.stringify(`${e}: ${n}`)}: ${JSON.stringify(answers[`${e}: ${n}`])}`)).join(",\n") + "\n}\n");
for (const id in off) console.log(`BAD  ${id}\n     got  ${JSON.stringify(off[id])}\n     want ${JSON.stringify(answers[id])}`);
console.log(`${all - bad} of ${all}`); process.exitCode = bad ? 1 : 0; process.on("exit", () => b?.child.kill()); process.exit();
