// Asks the pages in tools/answers what `answer()` says in them: sizes, lines and computed styles, one page for
// each part of CSS. What Chrome says is kept beside them, in a file with the name of the page.
//
//   CYCLOPS=./cyclops node tools/answers.mjs [PAGE]     compare, more than a pixel off is a mistake
//   node tools/answers.mjs --record FOLDER CHROME       write the answers anew. FOLDER has puppeteer-core
import { createServer } from "node:http";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
const dir = new URL("answers/", import.meta.url).pathname, args = process.argv.slice(2), records = args[0] === "--record";
const pages = readdirSync(dir).filter((f) => f.endsWith(".html") && (records || args.length === 0 || f === args[0] + ".html"));
const server = createServer((q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(pages.includes(q.url.slice(1)) ? readFileSync(dir + q.url) : ""); }).listen(0, "127.0.0.1");
await new Promise((done) => server.on("listening", done));
const at = (page) => `http://127.0.0.1:${server.address().port}/${page}`, kept = (page) => dir + page.replace(".html", ".json");
if (records) {
  const chrome = await createRequire(args[1] + "/x.js")("puppeteer-core").launch({ executablePath: args[2], headless: true });
  for (const page of pages) { const p = await chrome.newPage(); await p.setViewport({ width: 1280, height: 720 }); await p.goto(at(page)); writeFileSync(kept(page), "[\n" + (await p.evaluate("answer()")).map((x) => JSON.stringify(x)).join(",\n") + "\n]\n"); }
  await chrome.close(); process.exit(0);
}
/** Every value in an answer with the way to it. Lengths in texts count as numbers. */
const flat = (v, way = "", out = []) => { if (v !== null && typeof v === "object") for (const k in v) flat(v[k], `${way}.${k}`, out); else out.push([way, v]); return out; };
const number = (v) => typeof v === "number" ? v : /^-?[\d.]+px$/.test(v) ? parseFloat(v) : NaN;
let bad = 0;
await Promise.all(pages.map(async (page) => {
  const said = await new Promise((done) => execFile(process.env.CYCLOPS ?? "./cyclops", ["fetch", at(page), "--eval", "JSON.stringify(answer())"], { timeout: 20000 }, (e, out, err) => done(e ? String(err || e) : out)));
  const want = flat(JSON.parse(readFileSync(kept(page), "utf8"))); let got; try { got = new Map(flat(JSON.parse(said))); } catch { got = new Map(); console.log(`${page} says ${said.slice(0, 200)}`); }
  const off = want.filter(([way, v]) => { const g = got.get(way); return g !== v && !(Math.abs(number(v) - number(g)) <= 1); });
  console.log(off.length ? "BAD " : "ok  ", page, `${want.length - off.length} of ${want.length} answers`);
  for (const [way, v] of off.slice(0, 8)) console.log(`     ${way}: wanted ${JSON.stringify(v)}, got ${JSON.stringify(got.get(way))}`);
  if (off.length) bad++;
}));
process.exit(bad ? 1 : 0);
