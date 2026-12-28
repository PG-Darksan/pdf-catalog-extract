// 入り口。パスワードで data/index.bin を開き、頁を出す。画像と動画は、見る時に必要な分だけ取りに行く。
// 仕組みとパスワードは、ガンプラ画像特定のレポート（同じドメイン）と同じ。端末に覚えたパスワードも同じ場所から読むので、
// 片方を開いた端末では、もう片方も入力無しで開く。
const VERSION = new URL(import.meta.url).search;
const SAVED = "gp_report_last_ok_pw_v1", TAB = "gp_report_pw_v1";
const $ = (id) => document.getElementById(id);
const box = (store) => ({
  get(k) { try { return store().getItem(k); } catch { return null; } },
  set(k, v) { try { v === null ? store().removeItem(k) : store().setItem(k, v); } catch { /* 保存出来ない設定のブラウザ */ } },
});
const device = box(() => localStorage), tab = box(() => sessionStorage);

const unpackJson = (buf) => new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// 「GPEN」形式（反復回数・塩・初期値・本体）を、パスワードで開く
async function openSealed(buf, password) {
  const u8 = new Uint8Array(buf);
  if (String.fromCharCode(...u8.subarray(0, 4)) !== "GPEN") throw new Error("ファイルの形式が違います");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: u8.subarray(8, 24), iterations: new DataView(buf).getUint32(4), hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: u8.subarray(24, 36) }, key, u8.subarray(36));
}

const form = $("unlock-form"), input = $("pw-input"), save = $("save-pw"), button = $("unlock-btn"), status = $("status-msg");
let sealedIndex = null;
const say = (text, bad) => { status.textContent = text; status.className = bad ? "status-msg err" : "status-msg"; };

async function unlock(password, auto) {
  if (!globalThis.crypto?.subtle || !globalThis.DecompressionStream) { say("このブラウザでは開けません。新しい版のブラウザで開いて下さい。", true); return; }
  button.disabled = true;
  say("開いています…");
  try {
    if (!sealedIndex) {
      const res = await fetch("data/index.bin", { cache: "no-cache" });
      if (!res.ok) throw new Error(`取得に失敗しました (HTTP ${res.status})`);
      sealedIndex = await res.arrayBuffer();
    }
    let plain;
    try { plain = await openSealed(sealedIndex, password); } catch {
      // 覚えているパスワードは消さない。ガンプラのレポートでは、まだ使えるかも知れない
      say(auto ? "覚えているパスワードでは開けませんでした。パスワードを入れて下さい。" : "パスワードが違います。大文字・小文字を確認して下さい。", true);
      input.select();
      return;
    }
    tab.set(TAB, password);
    if (!auto && save.checked) device.set(SAVED, password);
    await mount(await unpackJson(plain));
  } catch (e) {
    say(e.message || "開けませんでした。", true);
  } finally {
    button.disabled = false;
    document.documentElement.classList.remove("auto");
  }
}

async function mount({ key, files, packs, videos: list }) {
  const raw = fromBase64(key);
  const ctr = await crypto.subtle.importKey("raw", raw, "AES-CTR", false, ["decrypt"]);
  const gcm = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const pack = (p) => ({ ...p, iv: fromBase64(p.iv) });
  const images = pack(packs.images), page = pack(packs.page);
  const videos = Object.fromEntries(Object.entries(packs.videos).map(([k, v]) => [k, pack(v)]));

  const res = await fetch(page.url);
  if (!res.ok) throw new Error(`取得に失敗しました (HTTP ${res.status})`);
  const p = await unpackJson(await crypto.subtle.decrypt({ name: "AES-GCM", iv: page.iv }, gcm, await res.arrayBuffer()));

  // ---- 画像：近くまで来たら読む
  const table = new Map(files.map(([path, mime, offset, size]) => [path, { mime, offset, size }]));
  const loading = new Map();
  function loadImage(path) {
    if (!loading.has(path)) {
      const f = table.get(path);
      loading.set(path, GPMedia.range(images, ctr, f.offset, f.offset + f.size)
        .then((u8) => URL.createObjectURL(new Blob([u8], { type: f.mime }))).catch((e) => { loading.delete(path); throw e; }));
    }
    return loading.get(path);
  }
  const near = new IntersectionObserver((seen) => {
    for (const { isIntersecting, target } of seen) {
      if (!isIntersecting) continue;
      near.unobserve(target);
      loadImage(target.dataset.encSrc).then((url) => { target.src = url; }, () => {});
    }
  }, { rootMargin: "700px 300px" });

  // ---- 動画：sw.js が使えれば再生しながら読む。使えないブラウザでは全部読んでから再生する
  const sw = navigator.serviceWorker;
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const swReady = Promise.race([wait(5000), (async () => {
    if (!sw) return false;
    sw.addEventListener("message", (e) => { if (e.data?.type === "need-state") e.ports[0].postMessage({ key: ctr, videos }); });
    await sw.register("sw.js");
    const reg = await sw.ready;
    if (!sw.controller) {
      const took = new Promise((done) => sw.addEventListener("controllerchange", done, { once: true }));
      reg.active.postMessage({ type: "claim" });
      await Promise.race([took, wait(3000)]);
    }
    sw.controller?.postMessage({ type: "state", state: { key: ctr, videos } });
    return !!sw.controller;
  })()]).catch(() => false);
  const mb = (n) => (n / 1048576).toFixed(1);
  const whole = (file, onProgress) => GPMedia.range(videos[file], ctr, 0, videos[file].size, (n, all) => onProgress(`読み込み中 ${mb(n)} / ${mb(all)} MB`))
    .then((u8) => new Blob([u8], { type: "video/mp4" }));
  const kept = new Map();
  async function videoUrl(file, onProgress) {
    if (await swReady) return `_video/${file}`;
    if (!kept.has(file)) kept.set(file, whole(file, onProgress).then((b) => URL.createObjectURL(b)).catch((e) => { kept.delete(file); throw e; }));
    return kept.get(file);
  }
  async function saveVideo(video, onProgress) {  // 復号した普通の mp4 として保存する。再生で読んだ分は取り直さない
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(await whole(video.file, onProgress)), download: `${video.title.replace(/[\\/:*?"<>|\s]+/g, "_")}.mp4` });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  GPMedia.tidy([images.url, ...Object.values(videos).map((v) => v.url)]).catch(() => {});

  // ---- 頁を出す
  const { videoPlayer, CSS } = await import(`./viewer.js${VERSION}`);
  $("lock-style").remove();
  document.title = p.title;
  document.head.appendChild(document.createElement("style")).textContent = p.css + CSS;
  document.body.innerHTML = p.body_html;
  document.querySelectorAll("img[data-enc-src]").forEach((img) => near.observe(img));
  for (const slot of document.querySelectorAll("[data-video]")) {
    const v = list.find((x) => x.id === slot.dataset.video);
    if (v) slot.replaceChildren(videoPlayer(v, { videoUrl, saveVideo, size: videos[v.file].size, loadImage }));
  }
  $("lock-btn").addEventListener("click", () => {
    tab.set(TAB, null);
    device.set(SAVED, null);
    sw?.controller?.postMessage({ type: "lock" });
    location.href = location.pathname;
  });
  if (location.hash.length > 1) $(location.hash.slice(1))?.scrollIntoView();
}

$("toggle-pw").addEventListener("click", (e) => {
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  e.target.textContent = show ? "隠す" : "表示";
});
form.addEventListener("submit", (e) => { e.preventDefault(); if (input.value.trim()) unlock(input.value.trim()); });
const known = tab.get(TAB) || device.get(SAVED);
if (known) { input.value = known; unlock(known, true); } else document.documentElement.classList.remove("auto");
