/* ===== たまくずし — 画面・入力・ループ =====
   時計・DOM・保存のタイミングはここだけが扱う。 */
(function () {
  "use strict";
  const C = T.Cfg, W = T.World, S = T.Store, A = T.Audio, R = T.Render;
  const $ = (id) => document.getElementById(id);
  const ui = $("ui"), pad = $("game");
  const params = new URLSearchParams(location.search);

  let w = null;
  let screen = "title";          // title | play | menu（menu 中は進まない）
  let aim = null;                // { id, x, y, angle, pts }
  let raf = 0, last = 0, acc = 0, shotTicks = 0, shown = {};

  /* ---------- ループ ----------
     何も動いていないときは止める。考えている時間が長いゲームなので電池に効く。 */
  function wake() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }
  function frame(now) {
    raf = 0;
    if (screen === "title" || !w) return;
    const dt = last ? Math.min(now - last, 100) : 16.7;
    last = now;
    if (screen === "play" && w.phase === "shoot") {
      // 長い手は自動で早送り（5 秒で 2 倍、10 秒で 3 倍、15 秒で 5 倍）
      const speed = Math.max(S.data.settings.speed, shotTicks > 900 ? 5 : shotTicks > 600 ? 3 : shotTicks > 300 ? 2 : 1);
      acc += dt / (1000 / 60) * speed;
      shotTicks += dt / (1000 / 60);
      while (acc >= 1 && w.phase === "shoot") { W.step(w); acc--; }
      if (w.phase !== "shoot") turnEnded();
    }
    drain();
    const busy = R.draw(w, aim && aim.pts, Math.min(1, acc));
    hud();
    if (busy || (screen === "play" && w.phase === "shoot")) raf = requestAnimationFrame(frame);
  }
  function drain() {
    for (const e of w.ev) {
      R.react(e);
      if (e.t === "hit" || e.t === "crit") A.hit(e.n);
      else if (e.t === "break") { if (e.n > 0) A.pop(); }
      else if (e.t === "boom") A.boom();
      else if (e.t === "clear") A.clear();
      else if (e.t === "zap") A.zap();
      else if (e.t === "get") A.get();
    }
    w.ev.length = 0;
  }
  function text(id, v) { if (shown[id] !== v) { shown[id] = v; $(id).textContent = v; } }
  function hud() {
    text("round", w.round);
    text("score", w.score.toLocaleString());
    text("best", S.data.bestRound ? "最高 " + S.data.bestRound + "段" : "");
    text("speed", "速さ×" + S.data.settings.speed);
    pad.classList.toggle("shooting", w.phase === "shoot");
    const ups = Object.keys(w.up).map((k) => k + " " + w.up[k]).join("|");
    if (shown.ups !== ups) {
      shown.ups = ups;
      $("ups").innerHTML = ups ? ups.split("|").map((s) => { const [k, n] = s.split(" "); return `<span role="img" aria-label="${T.Upgrades[k].name} ${n}">${icon(k)}${n}</span>`; }).join("") : "";
    }
  }

  /* ---------- 進行 ---------- */
  function start(ball) {
    const p = +params.get("seed");
    w = W.create(p > 0 ? p : (Math.random() * 4294967296) >>> 0, ball);
    enter();
    keep();
    if (!S.data.seen.howto) { S.data.seen.howto = true; S.save(); howto(play); }
  }
  function resume() {
    w = W.restore(S.data.run);
    if (!w) { S.data.run = null; S.save(); title(); return; }
    enter();
    if (w.phase === "choose") choose();
  }
  function enter() {
    R.setSkin(T.Balls.byId(w.ball));
    R.clear(); acc = 0; aim = null; shown = {};
    play();
    R.resize();
  }
  function play() { screen = "play"; hide(); wake(); }
  function keep() { const s = W.save(w); if (s) { S.data.run = s; S.save(); } }

  function shoot(angle) {
    if (!W.shoot(w, angle)) return;
    acc = 1; shotTicks = 0;
    A.shoot();
    wake();
  }
  function turnEnded() {
    acc = 0;
    R.slideIn();
    if (w.phase === "over") { over(); return; }
    keep();
    if (w.phase === "choose") choose();
  }
  function over() {
    const d = S.data, newBest = w.round > d.bestRound;
    d.bestRound = Math.max(d.bestRound, w.round);
    d.bestScore = Math.max(d.bestScore, w.score);
    d.runs++; d.totalBroken += w.broken; d.run = null;
    const got = T.Balls.grant(d);
    S.save();
    A.over(); if (newBest) A.best();
    menu(`<h2>おしまい</h2><div class="big">${w.round}<small>段</small></div>
      ${newBest ? '<div class="new">最高記録！</div>' : `<p>最高 ${d.bestRound}段</p>`}
      <p>スコア ${w.score.toLocaleString()}　壊した数 ${w.broken}</p>
      ${got.map((b) => ballRow(b, "新しい玉！", "on", "div")).join("")}
      <button class="btn main" data-do="again">もう一回</button>
      <div class="row"><button class="btn" data-do="balls">玉をえらぶ</button><button class="btn" data-do="title">タイトル</button></div>`);
  }
  function choose() {
    menu(`<h2>強化をえらぶ</h2>${w.choices.map((k, i) => {
      const u = T.Upgrades[k], l = w.up[k] || 0;
      return `<button class="pick" data-do="up" data-n="${i}">${icon(k)}<span><b>${u.name}</b><small>${u.desc(l, w)}</small></span>${l ? `<span class="lv">Lv ${l}→${l + 1}</span>` : ""}</button>`;
    }).join("")}<p><button class="btn" data-do="look">盤を見る</button></p>`);
  }

  /* ---------- 画面 ---------- */
  function menu(html, cls) {
    if (screen !== "title") screen = "menu";
    aim = null;
    ui.className = "on " + (cls || "");
    ui.innerHTML = '<div class="panel">' + html + "</div>";
    openedAt = performance.now();
    fit();
    wake();
  }
  function hide() { ui.className = ""; ui.innerHTML = ""; document.body.classList.remove("title-on"); }
  let openedAt = 0, sure = false;

  function title() {
    screen = "title"; w = null; sure = false;
    document.body.classList.add("title-on");
    const d = S.data, marbles = [["#8be3f5", "#1f8fbd"], ["#ffb08f", "#df4f2c"], ["#ffe07a", "#e09a0a"], ["#9fe8c6", "#23a173"], ["#d9bdf7", "#8a59cf"]];
    const run = W.restore(d.run);
    menu(`<h1 class="logo" aria-label="たまくずし">${[..."たまくずし"].map((c, i) =>
        `<span aria-hidden="true" style="--a:${marbles[i][0]};--b:${marbles[i][1]};animation-delay:${i * -.5}s">${c}</span>`).join("")}</h1>
      <p>${d.bestRound ? "最高 <b>" + d.bestRound + "段</b>　スコア <b>" + d.bestScore.toLocaleString() + "</b>" : "狙って、放して、眺める。"}</p>
      ${run ? `<button class="btn main" data-do="resume">つづきから（${run.round}段）</button><button class="btn" data-do="new">はじめから</button>`
        : '<button class="btn main" data-do="new">はじめる</button>'}
      <div class="row"><button class="btn" data-do="balls">玉をえらぶ</button><button class="btn" data-do="settings">設定・遊び方</button></div>`, "title");
  }
  function pause() {
    if (screen !== "play" || !w) return;
    menu(`<h2>ひとやすみ</h2><p>1手ごとに自動で保存しています。<br>いつ閉じても続きから遊べます。</p>
      <button class="btn main" data-do="play">つづける</button>
      <button class="btn" data-do="settings">設定・遊び方</button><button class="btn" data-do="title">タイトルへ</button>`);
  }
  function howto(then) {
    back = then;
    menu(`<h2>遊び方</h2>
      <svg viewBox="0 0 220 130" width="220" height="130" aria-hidden="true"><rect x="122" y="8" width="38" height="34" rx="8" fill="#ff9f4a"/><text x="141" y="32" text-anchor="middle" font-size="18" font-weight="800" fill="#582600">5</text>
      <path d="M96 74L122 38" stroke="#e8443f" stroke-width="5" stroke-dasharray="1 10" stroke-linecap="round"/><circle cx="90" cy="82" r="9" fill="#5cc4e8"/>
      <path d="M84 91L64 118M64 118l1-12M64 118l11-5" stroke="#143a52" stroke-width="4" fill="none" stroke-linecap="round"/><text x="82" y="122" font-size="14" font-weight="700" fill="#143a52">指を引いて、はなす</text></svg>
      <p>画面のどこでも、狙いと<b>反対の方向へ指を引いて</b>放すと発射。数字の回数だけ当てるとブロックが壊れます。</p>
      <p>1手ごとに1段下りてきて、<b>下の点線を越えたら終わり</b>。5段ごとに強化を選べます。</p>
      <p>ブロックを全部消すと<b>全消しボーナス</b>（玉+${C.CLEAR_BALLS}個と得点）！</p>
      <button class="btn main" data-do="back">わかった</button>`);
  }
  let back = title;
  function settings() {
    const s = S.data.settings;
    menu(`<h2>設定</h2>
      <button class="opt" data-do="sound">音<span>${s.sound ? "オン" : "オフ"}</span></button>
      <button class="opt" data-do="aim">狙い方<span>${s.aim === "pull" ? "指を引っぱる" : "指した方向へ"}</span></button>
      <p>音が出ないときは、iPhone の消音モードも確認してください。</p>
      <button class="btn" data-do="howto">遊び方を見る</button><button class="btn main" data-do="back">とじる</button>`);
  }
  function balls() {
    const d = S.data;
    menu(`<h2>玉をえらぶ</h2>${T.Balls.list.map((b) => {
      const own = d.unlocked.indexOf(b.id) >= 0;
      return own ? ballRow(b, d.ball === b.id ? "使用中" : "", d.ball === b.id ? "on" : "", "button")
        : ballRow(b, b.prog(d), "lock", "div");
    }).join("")}<p>次に「はじめる」ときから使います。</p><button class="btn main" data-do="back">とじる</button>`);
  }
  function ballRow(b, note, cls, tag) {
    const locked = cls === "lock", id = "grad-" + b.id;
    return `<${tag} class="pick ${cls}" ${tag === "button" ? `data-do="ball" data-id="${b.id}"` : ""}>
      <svg class="ic" viewBox="0 0 46 46" aria-hidden="true"><defs><radialGradient id="${id}" cx=".36" cy=".32" r=".7"><stop offset="0" stop-color="${b.col[0]}"/><stop offset=".55" stop-color="${b.col[1]}"/><stop offset="1" stop-color="${b.col[2]}"/></radialGradient></defs><circle cx="23" cy="23" r="20" fill="url(#${id})"/><circle cx="16" cy="14" r="4" fill="#fff" opacity=".9"/></svg>
      <span><b>${b.name}</b><small>${locked ? b.need + "で解放" : b.desc + "・" + b.balls + "個"}</small></span><span class="lv">${note}</span></${tag}>`;
  }
  // 強化の絵。文字を読まなくても区別がつくように
  function icon(k) {
    const o = (x, y, r, c) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`;
    const l = (d, c, n) => `<path d="${d}" stroke="${c || "#143a52"}" stroke-width="${n || 4}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    const blue = "#2f9fcc", red = "#e8443f", yel = "#f3b61f";
    return `<svg class="ic" viewBox="0 0 46 46" aria-hidden="true">${{
      balls: o(15, 17, 9, blue) + o(31, 17, 9, "#7fd0ea") + o(23, 32, 9, blue),
      power: l("M23 38V10M11 21L23 9l12 12", red, 7),
      bomb: o(23, 23, 8, red) + l("M23 5v6M23 35v6M5 23h6M35 23h6M10 10l5 5M31 31l5 5M36 10l-5 5M15 31l-5 5", yel, 5),
      pierce: '<rect x="13" y="8" width="20" height="30" rx="5" fill="#ff9f4a"/>' + l("M4 23h36M33 16l8 7-8 7", null, 5),
      crit: `<path d="M23 4l5.6 12.2L42 18l-9.800 9.200L34.700 40.500 23 34 11.300 40.500l2.500-13.300L4 18l13.400-1.800z" fill="${yel}"/>`,
      split: l("M23 42V26L10 10M23 26L36 10", null, 4) + o(10, 10, 6, blue) + o(36, 10, 6, blue) + o(23, 38, 6, blue),
      thunder: `<path d="M27 3L9 26h11l-3 17 19-24H25z" fill="${yel}"/>`,
      bonus: o(23, 23, 18, blue) + l("M23 14v18M14 23h18", "#fff", 5),
      soda: '<rect x="13" y="16" width="20" height="26" rx="6" fill="#2f9fcc"/><rect x="18" y="8" width="10" height="9" fill="#7fd0ea"/>' + o(12, 7, 3, "#7fd0ea") + o(35, 6, 4, "#7fd0ea") + o(20, 28, 3, "#fff") + o(27, 35, 2, "#fff"),
    }[k]}</svg>`;
  }

  const again = () => start(S.data.ball);
  const actions = {
    play, resume, again, pause,
    title() { title(); },
    new() {
      if (S.data.run && !sure) {     // 途中の記録を消す前に一度だけ確かめる
        sure = true;
        const b = ui.querySelector('[data-do="new"]');
        b.textContent = "途中の記録は消えます。もう一度タップで開始";
        return;
      }
      again();
    },
    up(b) {
      // 発射中の連打がそのまま選択にならないよう、出た直後のタップは捨てる
      if (performance.now() - openedAt < 350) return;
      if (!W.choose(w, +b.dataset.n)) return;
      A.choose(); keep(); play();
    },
    look() {
      ui.className = ""; ui.innerHTML = "";
      looking = true;
    },
    ball(b) { S.data.ball = b.dataset.id; S.save(); keepBack(balls); },
    balls() { back = from(); balls(); },
    settings() { back = from(); settings(); },
    howto() { const b = back; howto(() => { back = b; settings(); }); },
    sound() { S.data.settings.sound = !S.data.settings.sound; A.setMuted(!S.data.settings.sound); S.save(); keepBack(settings); },
    aim() { S.data.settings.aim = S.data.settings.aim === "pull" ? "point" : "pull"; S.save(); keepBack(settings); },
    back() { back(); },
  };
  let looking = false;
  function keepBack(f) { const y = ui.firstChild.scrollTop; f(); ui.firstChild.style.animation = "none"; ui.firstChild.scrollTop = y; }
  // 開いた元の画面へ戻る
  function from() {
    if (screen === "title") return title;
    if (w && w.phase === "over") return title;
    return () => { screen = "play"; pause(); };
  }

  ui.addEventListener("click", (e) => {
    const b = e.target.closest("[data-do]");
    if (!b) return;
    A.unlock(); A.ui();
    actions[b.dataset.do](b);
  });

  /* ---------- 狙い ---------- */
  function angleOf(e) {
    if (S.data.settings.aim === "pull") {
      const dx = aim.x - e.clientX, dy = aim.y - e.clientY;
      return dy < 0 && Math.hypot(dx, dy) > 16 ? Math.atan2(dy, dx) : null;
    }
    const [x, y] = R.toBoard(e.clientX, e.clientY);
    const dy = y - (C.H - C.R);
    return dy < -12 ? Math.atan2(dy, x - w.sx) : null;
  }
  function track(e) {
    if (!aim || aim.id !== e.pointerId) return;
    aim.angle = angleOf(e);
    aim.pts = aim.angle === null ? null : W.preview(w, aim.angle, 150);
    wake();
  }
  pad.addEventListener("pointerdown", (e) => {
    A.unlock();
    if (looking) { looking = false; choose(); return; }
    if (e.target.closest("button") || screen !== "play" || !w || w.phase !== "aim" || aim) return;
    e.preventDefault();
    aim = { id: e.pointerId, x: e.clientX, y: e.clientY, angle: null, pts: null };
    try { pad.setPointerCapture(e.pointerId); } catch (err) {}
    track(e);
  });
  pad.addEventListener("pointermove", track);
  pad.addEventListener("pointerup", (e) => {
    if (!aim || aim.id !== e.pointerId) return;
    track(e);
    const a = aim.angle;
    aim = null;
    if (a !== null) shoot(a); else wake();
  });
  const cancel = () => { if (aim) { aim = null; wake(); } };   // 着信やコントロールセンターで勝手に撃たない
  pad.addEventListener("pointercancel", cancel);

  $("pause").addEventListener("click", () => { A.ui(); pause(); });
  $("recall").addEventListener("click", () => {
    if (screen !== "play" || !w || w.phase !== "shoot") return;
    W.recall(w); turnEnded(); wake();
  });
  $("speed").addEventListener("click", () => {
    S.data.settings.speed = S.data.settings.speed % 3 + 1; S.save(); A.ui(); wake();
  });

  // iOS の拡大・引っぱり更新・長押しメニューを止める
  ["gesturestart", "gesturechange", "dblclick", "contextmenu"].forEach((n) =>
    document.addEventListener(n, (e) => e.preventDefault(), { passive: false }));

  /* ページを動かさない。メニューも、中身があふれていて、しかもまだ動ける向きのときだけ通す。
     それ以外を通すと iOS ではページ全体が引っぱられ、見た目とタップ位置がずれたまま残る。 */
  let touchY = 0;
  document.addEventListener("touchstart", (e) => { touchY = e.touches[0].clientY; }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    const p = e.target.closest && e.target.closest(".panel.long");
    const y = e.touches[0].clientY, d = touchY - y;
    touchY = y;
    const room = p && (d > 0 ? p.scrollTop + p.clientHeight < p.scrollHeight - 1 : p.scrollTop > 0);
    if (e.touches.length > 1 || !room) { if (e.cancelable) e.preventDefault(); }
  }, { passive: false });
  function fit() {
    const p = ui.firstChild;
    if (p) p.classList.toggle("long", p.scrollHeight > p.clientHeight + 1);
    settle();
  }
  // それでもずれたとき（URL バーの伸縮、アプリの切り替えなど）は元の位置へ戻す
  function settle() {
    const v = window.visualViewport;
    if (window.scrollX || window.scrollY || document.body.scrollTop || (v && v.scale === 1 && (v.offsetTop || v.offsetLeft))) {
      document.body.scrollTop = 0;
      window.scrollTo(0, 0);
    }
  }
  document.addEventListener("touchend", settle, { passive: true });
  window.addEventListener("scroll", settle, { passive: true });
  window.addEventListener("pageshow", settle);
  if (window.visualViewport) for (const n of ["resize", "scroll"]) window.visualViewport.addEventListener(n, settle);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { cancel(); if (w && w.phase === "shoot") pause(); }
    else { last = 0; settle(); wake(); }
  });
  new ResizeObserver(() => { R.resize(); fit(); wake(); }).observe($("board"));

  /* ---------- 起動 ---------- */
  S.load();
  A.setMuted(!S.data.settings.sound);
  R.init($("canvas"));
  R.setSkin(T.Balls.byId(S.data.ball));
  title();
  if (params.get("debug") === "1") {
    window.__tama = { T, world: () => w, screen: () => screen, set(o) { Object.assign(w, o); wake(); } };
  }
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
})();
