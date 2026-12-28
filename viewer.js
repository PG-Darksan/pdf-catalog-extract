// 動画の枠：表紙、章の釦、保存の釦。ガンプラ画像特定のレポートの物と同じ
export const CSS = `
.vp-frame { position:relative; aspect-ratio:16/9; background:#17306e; border-radius:8px; overflow:hidden; }
.vp-frame > :is(img,video) { display:block; width:100%; height:100%; object-fit:contain; }
.vp-play { position:absolute; inset:0; display:flex; align-items:flex-end; justify-content:center; width:100%; padding:0 12px 4.5%;
  font-family:inherit; font-size:15px; font-weight:700; line-height:1.4; color:#fff; background:none; border:0; cursor:pointer; }
.vp-play span { padding:9px 22px; background:#1d4ed8; border:2px solid #fff; border-radius:24px; }
.vp-play:hover:not(:disabled) span { background:#1e40af; }
.vp-play:disabled { cursor:progress; background:rgba(15,27,45,.5); }
.vp-chapters { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
.vp-chapters button { min-height:34px; padding:4px 10px; font-family:inherit; font-size:13px; font-weight:600; color:#374151; background:#fff;
  border:1px solid #cdc9be; border-radius:17px; cursor:pointer; }
.vp-save { display:block; min-height:40px; margin-top:10px; padding:6px 16px; font-family:inherit; font-size:14px; font-weight:700; color:#1d4ed8;
  background:#fff; border:1px solid #1d4ed8; border-radius:6px; cursor:pointer; font-variant-numeric:tabular-nums; }
.vp-save:hover:not(:disabled) { background:#eef3fe; }
.vp-save:disabled { cursor:progress; opacity:.75; }
.vp-chapters button:hover:not([aria-current=true]) { background:#eef3fe; }
.vp-chapters [aria-current=true] { color:#fff; background:#1d4ed8; border-color:#1d4ed8; }
:is(.vp-play,.vp-save,.vp-chapters button):focus-visible { outline:3px solid #f2b705; outline-offset:2px; }
.vp-play:focus-visible { outline-offset:-4px; }
`;

let playing = null;  // only one video makes sound at a time
export function videoPlayer(video, { videoUrl, saveVideo, size, loadImage }) {
  const root = document.createElement("div");
  const frame = document.createElement("div");
  frame.className = "vp-frame";
  const poster = Object.assign(document.createElement("img"), { alt: `動画: ${video.title}`, loading: "eager" });
  loadImage(video.poster).then((url) => { poster.src = url; }, () => {});
  const play = document.createElement("button");
  play.type = "button";
  play.className = "vp-play";
  const label = play.appendChild(document.createElement("span"));
  label.textContent = `▶ 再生する（${video.length}）`;
  frame.append(poster, play);
  const list = document.createElement("div");
  list.className = "vp-chapters";
  const marks = video.chapters.map(([at, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", () => start(at));
    list.appendChild(b);
    return { at, b };
  });
  const save = document.createElement("button");
  save.type = "button";
  save.className = "vp-save";
  save.setAttribute("aria-live", "polite");
  const saveText = `⬇ 動画をダウンロード（${(size / 1048576).toFixed(0)} MB）`;
  save.textContent = saveText;
  save.addEventListener("click", async () => {
    save.disabled = true;
    save.textContent = "準備しています…";
    try {
      await saveVideo(video, (msg) => { save.textContent = msg; });
      save.textContent = "✓ 保存しました（もう一度保存する）";
    } catch (err) {
      save.textContent = `保存出来ませんでした。もう一度押して下さい。${err?.message || ""}`;
    } finally {
      save.disabled = false;
    }
  });
  root.append(frame, list, save);

  let el = null, startAt = 0, resumeAt = 0;
  const self = { pause: () => el?.pause() };
  async function start(at) {
    if (playing !== self) playing?.pause();
    playing = self;
    startAt = at;
    if (el) { el.currentTime = at; el.play().catch(() => {}); return; }
    if (play.disabled) return;
    play.disabled = true;
    label.textContent = "動画を準備しています…";
    const v = document.createElement("video");
    Object.assign(v, { controls: true, playsInline: true, preload: "auto" });
    v.setAttribute("aria-label", poster.alt);
    loadImage(video.poster).then((url) => { v.poster = url; }, () => {});
    v.load();  // inside the click: lets Safari play with sound even if the address comes a little later
    try {
      const url = await videoUrl(video.file, (msg) => { label.textContent = msg; });
      el = v;
      el.src = url;
      el.addEventListener("error", () => {  // e.g. the connection dropped: offer to continue from here
        if (el !== v) return;
        resumeAt = v.currentTime || startAt;
        el = null;
        play.disabled = false;
        label.textContent = "読み込めませんでした。押すと続きから再生します";
        frame.replaceChildren(poster, play);
      });
      el.addEventListener("loadedmetadata", () => { if (startAt) el.currentTime = startAt; }, { once: true });
      el.addEventListener("timeupdate", () => {
        const now = marks.findLast((m) => el.currentTime >= m.at - 0.05);
        marks.forEach((m) => m.b.setAttribute("aria-current", m === now));
      });
      el.addEventListener("play", () => { if (playing !== self) { playing?.pause(); playing = self; } });
      frame.replaceChildren(el);
      if (playing === self) el.play().catch(() => {});  // not if another one was started, or the viewer closed, meanwhile
    } catch (err) {
      play.disabled = false;
      label.textContent = `再生出来ませんでした。もう一度押して下さい。${err?.message || ""}`;
    }
  }
  play.addEventListener("click", () => start(resumeAt));
  return root;
}
