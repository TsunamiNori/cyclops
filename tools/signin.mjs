// Signing in, staying signed in, taking over a session, and sending pictures and videos, on a site of
// our own: no account of anybody is needed.
//
//   CYCLOPS=./cyclops node tools/signin.mjs [part of a name]
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, connect, pause, same, start, until } from "./client.mjs";

const only = process.argv[2] ?? "", BIN = process.env.CYCLOPS ?? "./cyclops";
/** Made anew each time, so that finding one of them somewhere means that it got there now. */
const secret = (what) => `${what}-${randomBytes(12).toString("hex")}`, PASSWORD = secret("pass"), SESSION = secret("session"), TOKEN = secret("token"), NOTE = secret("note");
const sum = (bytes) => createHash("sha256").update(bytes).digest("hex");

const FORM = `<!doctype html><title>Sign in</title><form method=post action=/in><input type=hidden name=csrf value=c1><input name=user autocomplete=username><input name=password type=password autocomplete=current-password><label><input type=checkbox name=stay>Stay</label><button>Go</button></form>`;
/** A page of the kind that keeps its token itself. */
const APP = `<!doctype html><title>App</title><p id=who></p><form id=f><input id=user><input id=password type=password><button>Go</button></form><script>
  const show = async () => { const t = localStorage.token; who.textContent = t ? await (await fetch("/me", { headers: { authorization: "Bearer " + t } })).text() : "nobody"; };
  f.addEventListener("submit", async (e) => { e.preventDefault(); const r = await fetch("/api/in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: user.value, password: password.value }) }); if (r.ok) localStorage.token = (await r.json()).token; show(); }); show();
</script>`;
const POST = `<!doctype html><title>Post</title><div id=drop><button id=pick>Add</button><input id=file type=file multiple accept="image/*,video/*" style="display:none"></div><img id=shown><progress id=bar max=1></progress><p id=log></p><script>
  window.seen = [];
  pick.onclick = () => file.click();
  file.onchange = () => { seen.push([...file.files].map((f) => [f.name, f.type, f.size])); shown.src = URL.createObjectURL(file.files[0]); };
  window.sendAll = () => new Promise((d) => { const x = new XMLHttpRequest(), form = new FormData(); form.append("text", "Xin ch\\u00e0o"); for (const f of file.files) form.append("media", f); window.steps = []; x.upload.onprogress = (e) => { steps.push(e.loaded); bar.value = e.loaded / e.total; }; x.onload = () => d(JSON.parse(x.responseText)); x.open("POST", "/upload"); x.send(form); });
  window.sendInParts = async (size) => { const f = file.files[0], { id } = await (await fetch("/parts", { method: "POST" })).json(); for (let at = 0; at < f.size; at += size) await fetch("/parts/" + id, { method: "PUT", headers: { "content-range": "bytes " + at + "-" + (Math.min(at + size, f.size) - 1) + "/" + f.size }, body: f.slice(at, at + size) }); return (await fetch("/parts/" + id)).json(); };
</script>`;
const parts = [];
/** The files in a `multipart/form-data` body: [name of the field, name, type, size, sum]. */
const unpack = (type, body) => {
  const mark = Buffer.from("--" + /boundary=(.+)$/.exec(type)[1]), out = [];
  for (let at = body.indexOf(mark); ;) {
    const next = body.indexOf(mark, at + mark.length); if (next < 0) return out;
    const part = body.subarray(at + mark.length + 2, next - 2), cut = part.indexOf("\r\n\r\n"), head = part.subarray(0, cut).toString(), data = part.subarray(cut + 4), file = /filename="([^"]*)"/.exec(head);
    out.push(file ? [/ name="([^"]*)"/.exec(head)[1], file[1], /Content-Type: (.*)/.exec(head)[1], data.length, sum(data)] : [/ name="([^"]*)"/.exec(head)[1], data.toString()]); at = next;
  }
};
const server = createServer(async (q, r) => {
  const chunks = []; for await (const c of q) chunks.push(c); const body = Buffer.concat(chunks), json = (v) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify(v)); };
  const cookies = Object.fromEntries((q.headers.cookie ?? "").split("; ").map((c) => c.split(/=(.*)/s))), page = (html) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(html); };
  if (q.url === "/in" && q.method === "POST") {
    const f = new URLSearchParams(body.toString()), ok = f.get("user") === "ann@example.com" && f.get("password") === PASSWORD && f.get("csrf") === cookies.csrf && q.headers.origin === `http://${q.headers.host}`;
    r.statusCode = 303; r.setHeader("location", ok ? "/home" : "/in?again"); if (ok) r.setHeader("set-cookie", [`sid=${SESSION}; Path=/; HttpOnly; SameSite=Lax${f.get("stay") ? "; Max-Age=99999" : ""}`, "csrf=; Max-Age=0"]); return r.end();
  }
  if (q.url.startsWith("/in")) { r.setHeader("set-cookie", "csrf=c1; SameSite=Strict"); return page(FORM); }
  if (q.url === "/out") { r.statusCode = 302; r.setHeader("set-cookie", "sid=; Path=/; Max-Age=0"); r.setHeader("location", "/home"); return r.end(); }
  if (q.url === "/home") { if (cookies.sid !== SESSION) { r.statusCode = 302; r.setHeader("location", "/in"); return r.end(); } return page("<!doctype html><title>Home</title><p id=who>Ann</p>"); }
  if (q.url === "/api/in") { const { user, password } = JSON.parse(body); if (user !== "ann" || password !== PASSWORD) { r.statusCode = 401; return json({}); } return json({ token: TOKEN }); }
  if (q.url === "/me") { r.statusCode = q.headers.authorization === `Bearer ${TOKEN}` ? 200 : 401; return r.end(r.statusCode === 200 ? "Ann" : "nobody"); }
  if (q.url === "/upload") return json(unpack(q.headers["content-type"], body));
  if (q.url === "/parts") return json({ id: parts.push([]) - 1 });
  if (q.url.startsWith("/parts/")) { const list = parts[q.url.slice(7)]; if (q.method === "PUT") { list.push(body); return r.end(); } return json([list.length, sum(Buffer.concat(list))]); }
  return page(q.url === "/app" ? APP : q.url === "/post" ? POST : "<!doctype html><title>None</title>");
}).listen(0, "127.0.0.1");
await new Promise((d) => server.on("listening", d));
const host = `127.0.0.1:${server.address().port}`, site = `http://${host}`;

const ready = (p, path) => until(() => p.run(`document.readyState === "complete" && location.pathname === ${JSON.stringify(path)}`), path, 5000);
const visit = async (c, path, lands = path) => { const p = await c.page(site + path); await ready(p, lands); return p; };
/** As a person does it: a click into the field, and the keys. */
const click = async (p, selector) => { const [x, y] = await p.run(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`); for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }); };
const type = async (p, selector, text) => { await click(p, selector); for (const key of text) { await p.send("Input.dispatchKeyEvent", { type: "keyDown", key, text: key }); await p.send("Input.dispatchKeyEvent", { type: "keyUp", key }); } };
const enter = async (p) => { await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" }); await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 }); };
const session = async (args, f, env) => { const b = await begin(args, env), c = await connect(b.url); try { return await f(c); } finally { c.raw("Browser.close"); await b.ended; } };
/** `start` with other variables: they are read when the browser starts. */
const begin = (args, env = {}) => { const old = { ...process.env }; for (const k of Object.keys(env)) if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; try { return start(...args); } finally { for (const k of Object.keys(env)) if (k in old) process.env[k] = old[k]; else delete process.env[k]; } };
/** One run of the program to its end. */
const once = async (args, env = {}) => { const child = spawn(BIN, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }); let out = ""; for (const s of [child.stdout, child.stderr]) s.on("data", (x) => (out += x)); const end = setTimeout(() => child.kill(), 8000), code = await new Promise((d) => child.on("close", d)); clearTimeout(end); return { code, out }; };
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
/** Which of the secrets lie in the files of a directory. */
const found = (dir) => { const all = files(dir).map((f) => readFileSync(f)); return Object.entries({ PASSWORD, SESSION, TOKEN, NOTE }).filter(([, v]) => all.some((b) => b.includes(v) || b.includes(Buffer.from(v, "utf16le")))).map(([k]) => k); };
const signIn = async (c, stay) => { const p = await visit(c, "/home", "/in"); await type(p, "[name=user]", "ann@example.com"); await type(p, "[name=password]", PASSWORD); if (stay) await click(p, "[name=stay]"); await enter(p); await ready(p, "/home"); same(await p.run("who.textContent"), "Ann", "who it is"); same(await p.run("document.cookie"), "", "what scripts see"); return p; };
const signInApp = async (c) => { const p = await visit(c, "/app"); await type(p, "#user", "ann"); await type(p, "#password", PASSWORD); await click(p, "#f button"); await until(() => p.run("who.textContent === 'Ann'"), "the app"); return p; };
const KEEP = `new Promise((d) => { const r = indexedDB.open("notes", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => { const t = r.result.transaction("s", "readwrite"); t.objectStore("s").put("${NOTE}", 1); t.oncomplete = () => d(1); }; })`;
const KEPT = `new Promise((d) => { const r = indexedDB.open("notes", 1); r.onsuccess = () => { const g = r.result.transaction("s").objectStore("s").get(1); g.onsuccess = () => d(g.result); }; })`;
const stillIn = async (c) => { same(await (await visit(c, "/home")).run("who.textContent"), "Ann", "with the cookie"); const p = await visit(c, "/app"); await until(() => p.run("who.textContent === 'Ann'"), "the app that keeps a token"); same(await p.run(KEPT), NOTE, "the database"); };

const KEY = { CYCLOPS_PROFILE_KEY: randomBytes(32).toString("hex") }, OTHER = { CYCLOPS_PROFILE_KEY: randomBytes(32).toString("hex") }, NONE = { CYCLOPS_PROFILE_KEY: undefined };
const cases = {
  async "with a name and a password"(dir) {
    await session([], async (c) => {
      const p = await visit(c, "/home", "/in"); await type(p, "[name=user]", "ann@example.com"); await type(p, "[name=password]", "wrong"); await click(p, "button"); await until(() => p.run("location.search === '?again' && document.readyState === 'complete'"), "the form again");
      const q = await signIn(c, false); await q.send("Page.navigate", { url: site + "/out" }); await ready(q, "/in");
    });
  },
  async "staying signed in"(dir) {
    const at = ["--profile-dir", join(dir, "p")];
    await session(at, async (c) => { await signIn(c, true); await signInApp(c).then((p) => p.run(KEEP)); }, NONE);
    await session(at, stillIn, NONE);
    await session(at, async (c) => { const p = await c.page(site + "/out"); await ready(p, "/in"); }, NONE);
    await session(at, (c) => visit(c, "/home", "/in"), NONE);
    // Only for as long as the browser runs, as in Chrome.
    const short = ["--profile-dir", join(dir, "q")]; await session(short, (c) => signIn(c, false), NONE); await session(short, (c) => visit(c, "/home", "/in"), NONE);
  },
  async "a sealed profile"(dir) {
    const p = join(dir, "p"), at = ["--profile-dir", p];
    await session(at, async (c) => { await signIn(c, true); await signInApp(c).then((p) => p.run(KEEP)); }, KEY);
    same(found(p), [], "what can be read"); await session(at, stillIn, KEY); same(found(p), [], "what can be read later");
    const before = files(p).filter((f) => f.endsWith(".log")).map((f) => sum(readFileSync(f)));
    for (const [env, says] of [[NONE, "is sealed"], [OTHER, "another key"], [{ CYCLOPS_PROFILE_KEY: "short" }, "at least 32"], [{ CYCLOPS_PROFILE_KEY: "" }, "at least 32"]]) for (const command of [["serve", "--port", "0"], ["fetch", site + "/home"]]) {
      const { code, out } = await once([...command, ...at], env); check(code === 1 && out.includes(says), `${command[0]} said ${code} ${out}`); check(!Object.values(env).some((v) => v?.length > 5 && out.includes(v)), "it says the key");
    }
    same(files(p).filter((f) => f.endsWith(".log")).map((f) => sum(readFileSync(f))), before, "the files after wrong keys"); await session(at, stillIn, KEY);
  },
  async "a plain profile is sealed once there is a key"(dir) {
    const p = join(dir, "p"), at = ["--profile-dir", p];
    await session(at, async (c) => { await signIn(c, true); await signInApp(c).then((p) => p.run(KEEP)); }, NONE);
    same(found(p), ["SESSION", "TOKEN", "NOTE"], "what can be read in a plain one");
    await session(at, stillIn, KEY); same(found(p), [], "what can be read"); await session(at, stillIn, KEY);
  },
  async "the files of two sites cannot be swapped"(dir) {
    // In a plain profile they can, so this finds what it looks for.
    for (const [name, env, want] of [["plain", NONE, "two"], ["sealed", KEY, "nothing"]]) {
      const p = join(dir, name), at = ["--profile-dir", p], other = site.replace("127.0.0.1", "localhost");
      const set = async (c, base, v) => { const q = await c.page(base + "/none"); await ready(q, "/none"); await q.run(`localStorage.v = ${JSON.stringify(v)}`); };
      await session(at, async (c) => { await set(c, site, "one"); await set(c, other, "two"); }, env);
      const of = (name) => files(p).find((f) => f.endsWith(".log") && readFileSync(f).includes(name)), a = of("127.0.0.1"), b = of("localhost"); check(a && b && a !== b, "there are no two files");
      // The first entry names the site and stays; the rest comes from the other one.
      const x = readFileSync(a), y = readFileSync(b), start = (f) => { for (let i = 0; i < 64; i++) { const n = f.readUInt32LE(i), end = i + 16 + n; if (n > 20 && end + 16 < f.length && end + 16 + f.readUInt32LE(end) <= f.length) return end; } throw new Error("no entry"); };
      writeFileSync(a, Buffer.concat([x.subarray(0, start(x)), y.subarray(start(y))]));
      await session(at, async (c) => { const q = await c.page(site + "/none"); await ready(q, "/none"); same(await q.run("localStorage.v ?? 'nothing'"), want, `what the first site reads in a ${name} profile`); }, env);
    }
  },
  async "a session of another browser"(dir) {
    const text = join(dir, "cookies.txt"), json = join(dir, "state.json"), put = (f, s, mode = 0o600) => writeFileSync(f, s, { mode });
    put(text, `# Netscape HTTP Cookie File\n#HttpOnly_127.0.0.1\tFALSE\t/\tFALSE\t0\tsid\t${SESSION}\n`);
    put(json, JSON.stringify({ cookies: [{ name: "sid", value: SESSION, domain: "127.0.0.1", path: "/", expires: Date.now() / 1000 + 9999, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] }));
    for (const f of [text, json]) await session(["--cookies", f], async (c) => { const p = await visit(c, "/home"); same(await p.run("document.cookie"), "", "what scripts see"); });
    const { code, out } = await once(["fetch", site + "/home", "--text", "--cookies", json]); check(code === 0 && out.trim() === "Ann", `fetch said ${code} ${out.replaceAll(SESSION, "THE VALUE")}`);
    // Into a profile: from then on the file is not needed.
    const at = ["--profile-dir", join(dir, "p")]; await session([...at, "--cookies", json], (c) => visit(c, "/home"), KEY); await session(at, (c) => visit(c, "/home"), KEY);
    // The one that was written later counts: an old file does not bring back what the site has changed, nor delete it.
    const other = join(dir, "other.json"), one = (value, more) => JSON.stringify([{ name: "sid", value, domain: "127.0.0.1", path: "/", expirationDate: Date.now() / 1000 + 9999, ...more }]); put(other, one("old")); utimesSync(other, 1e9, 1e9);
    await session([...at, "--cookies", other], (c) => visit(c, "/home"), KEY); put(other, one("gone", { expirationDate: 1e9 })); await session([...at, "--cookies", text], (c) => visit(c, "/home"), KEY);
    put(other, one("new")); utimesSync(other, Date.now() / 1000 + 5, Date.now() / 1000 + 5); await session([...at, "--cookies", other], (c) => visit(c, "/home", "/in"), KEY);
    // What is refused, and that no message tells more than it has to.
    const open = join(dir, "open.json"), odd = join(dir, "odd.json"); put(open, readFileSync(json), 0o644); put(odd, `[{"name":"sid","value":"${SESSION}"}]`); const link = join(dir, "link"), good = join(dir, "good"); symlinkSync(open, link); symlinkSync(json, good);
    for (const [f, says] of [[open, "chmod 600"], [link, "chmod 600"], [odd, "no cookies"], [join(dir, "none"), "cannot read"]]) { const r = await once(["fetch", site + "/home", "--cookies", f]); check(r.code !== 0 && r.out.includes(says), `${says}: ${r.code}`); check(!r.out.includes(SESSION) && !r.out.includes("sid"), `${says}: it tells too much`); }
    same((await once(["fetch", site + "/home", "--text", "--cookies", good])).out.trim(), "Ann", "through a link");
  },
  async "pictures and a video"(dir) {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==", "base64"), clip = randomBytes(12_000_000), a = join(dir, "\u1ea3nh 1.png"), b = join(dir, "clip.MP4"); writeFileSync(a, png); writeFileSync(b, clip);
    await session(["--files", dir], async (c) => {
      const p = await visit(c, "/post"); await p.send("Page.setInterceptFileChooserDialog", { enabled: true }); await p.send("Network.enable");
      const asked = () => c.events.filter((e) => e.method === "Page.fileChooserOpened").length; await p.run("file.click(); file.showPicker()"); same(asked(), 0, "the questions before anybody pressed something");
      await p.send("Runtime.evaluate", { expression: "file.click()", userGesture: true }); same(asked(), 1, "the questions of a client"); c.events.length = 0; await click(p, "#pick");
      const e = await until(() => c.events.find((e) => e.method === "Page.fileChooserOpened"), "the question for files"); same(e.params.mode, "selectMultiple", "how many");
      await p.send("DOM.setFileInputFiles", { files: [a, b], backendNodeId: e.params.backendNodeId });
      same(await p.run("seen"), [[["\u1ea3nh 1.png", "image/png", png.length], ["clip.MP4", "video/mp4", clip.length]]], "what the page sees"); await until(() => p.run("shown.naturalWidth === 2 && shown.naturalHeight === 3"), "the preview");
      const want = [["text", "Xin ch\u00e0o"], ["media", "\u1ea3nh 1.png", "image/png", png.length, sum(png)], ["media", "clip.MP4", "video/mp4", clip.length, sum(clip)]];
      same(await p.run("sendAll()"), want, "what the site got"); check(await p.run("steps.length > 0 && bar.value === 1"), "no progress was told");
      // A client that listens is not sent the video once more.
      const sent = c.events.filter((e) => e.method === "Network.requestWillBeSent" && e.params.request.url.endsWith("/upload")); same(sent.map((e) => [e.params.request.hasPostData, "postData" in e.params.request]), [[true, false]], "what the client is told");
      const data = await p.send("Network.getRequestPostData", { requestId: sent[0].params.requestId }); check(data.base64Encoded && Buffer.from(data.postData, "base64").includes(png), "the body cannot be asked for");
      await p.send("DOM.setFileInputFiles", { files: [b], backendNodeId: e.params.backendNodeId }); same(await p.run("sendInParts(5_000_000)"), [3, sum(clip)], "in parts");
      const bad = await p.raw("DOM.setFileInputFiles", { files: [a, join(dir, "none.png")], backendNodeId: e.params.backendNodeId }); check(bad.error, "a file that is not there was taken"); same(await p.run("[...file.files].map((f) => f.name)"), ["clip.MP4"], "what is there still");
      // Dropped onto the page, as clients do it.
      await p.run(`drop.addEventListener("dragover", (e) => e.preventDefault()); drop.addEventListener("drop", (e) => { e.preventDefault(); window.dropped = [...e.dataTransfer.items].map((i) => [i.kind, i.getAsFile().name, i.type, i.getAsFile().size]); }); 0`);
      await p.run(`const data = new DataTransfer(); data.items.add(file.files[0]); for (const type of ["dragenter", "dragover", "drop"]) drop.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data })); 0`);
      same(await p.run("window.dropped"), [["file", "clip.MP4", "video/mp4", clip.length]], "what was dropped");
      // A field that is not in the page at all, and nobody who wants to hear of it.
      await p.run(`window.loose = document.createElement("input"); loose.type = "file"; loose.onchange = () => { window.late = loose.files[0].name; }; loose.click()`); const l = await until(() => c.events.filter((e) => e.method === "Page.fileChooserOpened")[1], "the second question"); same(l.params.mode, "selectSingle", "how many now");
      await p.send("DOM.setFileInputFiles", { files: [a], backendNodeId: l.params.backendNodeId }); same(await p.run("window.late"), "\u1ea3nh 1.png", "the loose field");
      await p.send("Page.setInterceptFileChooserDialog", { enabled: false }); await click(p, "#pick"); same(asked(), 2, "the questions at last");
    });
  },
};

let bad = 0;
await Promise.all(Object.entries(cases).filter(([name]) => name.includes(only)).map(async ([name, f]) => {
  const dir = mkdtempSync(join(tmpdir(), "cyclops-signin-"));
  try { await Promise.race([f(dir), pause(40000).then(() => { throw new Error("it hangs"); })]); console.log(`ok   ${name}`); } catch (e) { bad++; console.log(`FAIL ${name}: ${e.message}`); } finally { rmSync(dir, { recursive: true, force: true }); }
}));
server.close(); process.exit(bad ? 1 : 0);
