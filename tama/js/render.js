/* ===== たまくずし — 描画 =====
   ブロックと玉は resize のときに画像へ焼いておき、毎フレームは貼るだけにする。
   shadowBlur / filter は Safari で遅いので使わない。 */

T.Render = (function () {
  const C = T.Cfg, TAU = Math.PI * 2;
  let cv, g, dpr = 1, vw = 0, vh = 0, k = 1, ox = 0, oy = 0;
  let sprites = {}, ballImg = null, skin = null, calm = false;
  let parts = [], slide = 0, shake = 0;

  // 駄菓子の色。[明, 地, 影, 文字]。数字が大きいほど後ろの色になる
  const CANDY = [
    ["#bff3dc", "#5fd3a6", "#2f9c74", "#0d4a37"], ["#fff0ae", "#ffd143", "#d79c10", "#5c3d00"],
    ["#ffd3a8", "#ff9f4a", "#d3701a", "#582600"], ["#ffc4cf", "#f7758c", "#c83f5a", "#5c0c1e"],
    ["#dfcdfb", "#ab86e8", "#7750b8", "#2a1058"],
  ];
  const HARD = ["#d5e0e6", "#8fa5b2", "#5c7482", "#142a37"], BOMB = ["#7a8794", "#33404d", "#141c25", "#ffffff"];
  const FX = { break: 9, boom: 1, hit: 0 };

  function canvas(w, h) { const c = document.createElement("canvas"); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; }
  function rr(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function block(col, kind) {
    const s = C.S * k * dpr, c = canvas(s, s), q = c.getContext("2d");
    q.scale(s / 50, s / 50);
    rr(q, 1.5, 3, 47, 46, 10); q.fillStyle = col[2]; q.fill();
    rr(q, 1.5, 1.5, 47, 43, 10); q.fillStyle = col[1]; q.fill();
    rr(q, 5, 4, 40, 13, 6.5); q.globalAlpha = .75; q.fillStyle = col[0]; q.fill(); q.globalAlpha = 1;
    if (kind === "hard") {                       // 四隅のびょう
      q.fillStyle = col[2];
      for (const [x, y] of [[8, 10], [42, 10], [8, 38], [42, 38]]) { q.beginPath(); q.arc(x, y, 2.4, 0, TAU); q.fill(); }
    }
    if (kind === "bomb") {                       // 危険のしま
      q.save(); rr(q, 1.5, 1.5, 47, 43, 10); q.clip(); q.fillStyle = "#ff6a3d";
      for (let i = -1; i < 6; i++) { q.beginPath(); q.moveTo(i * 12, 45); q.lineTo(i * 12 + 6, 45); q.lineTo(i * 12 + 12, 36); q.lineTo(i * 12 + 6, 36); q.fill(); }
      q.restore();
    }
    return c;
  }
  function marble(q, x, y, r, col) {
    const a = q.createRadialGradient(x - r * .3, y - r * .35, r * .1, x, y, r);
    a.addColorStop(0, col[0]); a.addColorStop(.55, col[1]); a.addColorStop(1, col[2]);
    q.fillStyle = a; q.beginPath(); q.arc(x, y, r, 0, TAU); q.fill();
    q.fillStyle = "rgba(255,255,255,.9)"; q.beginPath(); q.arc(x - r * .34, y - r * .4, r * .2, 0, TAU); q.fill();
  }
  function bake() {
    CANDY.forEach((c, i) => { sprites["c" + i] = block(c, ""); });
    sprites.hard = block(HARD, "hard"); sprites.bomb = block(BOMB, "bomb");
    const s = Math.ceil(C.R * 2 * k * dpr);
    ballImg = canvas(s, s);
    marble(ballImg.getContext("2d"), s / 2, s / 2, s / 2, skin.col);
  }

  function resize() {
    const box = cv.parentElement.getBoundingClientRect();
    const d = Math.min(window.devicePixelRatio || 1, 3);
    if (!box.width || !box.height || (box.width === vw && box.height === vh && d === dpr)) return;
    vw = box.width; vh = box.height; dpr = d;
    cv.width = Math.round(vw * dpr); cv.height = Math.round(vh * dpr);
    k = Math.min((vw - 12) / C.W, (vh - 8) / C.H);
    ox = (vw - C.W * k) / 2; oy = (vh - C.H * k) / 2;
    bake();
  }

  const colorOf = (b, w) => {
    if (b.k !== "block") return b.k;
    const r = b.hp / T.World.baseHp(w.round);
    return "c" + (r > .8 ? 4 : r > .55 ? 3 : r > .32 ? 2 : r > .12 ? 1 : 0);
  };
  const inkOf = (key) => (key === "hard" ? HARD : key === "bomb" ? BOMB : CANDY[+key[1]])[3];
  const short = (n) => (n < 10000 ? String(n) : n < 1e6 ? (n / 1000).toFixed(n < 1e5 ? 1 : 0) + "K" : (n / 1e6).toFixed(1) + "M");

  function spark(x, y, n, col, sp) {
    if (calm) n = Math.min(n, 2);
    for (let i = 0; i < n && parts.length < 260; i++) {
      const a = Math.random() * TAU, v = sp * (.4 + Math.random() * .8);
      parts.push({ t: "p", x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: 1, d: .03 + Math.random() * .02, r: 2 + Math.random() * 3.5, col });
    }
  }
  function react(e) {
    if (e.t === "break") spark(e.x, e.y, FX.break, CANDY[(e.x / 50 | 0) % 5][1], 3);
    else if (e.t === "crit") spark(e.x, e.y, 4, "#ffd143", 3);
    else if (e.t === "boom") { parts.push({ t: "ring", x: e.x, y: e.y, life: 1, d: .06, r: 75, col: "#fff" }); spark(e.x, e.y, 6, "#ff6a3d", 5); shake = Math.min(6, shake + 2.5 * e.n); }
    else if (e.t === "clear") {
      for (let i = 0; i < 5; i++) spark(C.W * (i + .5) / 5, e.y + (i % 2 ? 40 : -10), 12, CANDY[i][1], 6);
      parts.push({ t: "text", x: e.x, y: e.y, life: 1, d: .009, s: "全消し！", col: "#e8443f", big: 58 });
      parts.push({ t: "text", x: e.x, y: e.y + 48, life: 1, d: .009, s: "玉 +" + C.CLEAR_BALLS + "　" + e.n.toLocaleString() + "点", col: "#143a52", big: 24 });
    }
    else if (e.t === "zap") parts.push({ t: "bolt", x: e.x, y: e.y, life: 1, d: .08, r: Math.random(), col: "#f08a00" });
    else if (e.t === "get") { spark(e.x, e.y, 5, "#ffffff", 2.4); parts.push({ t: "text", x: e.x, y: e.y, life: 1, d: .022, s: "+" + e.n, col: "#143a52" }); }
  }

  function fx() {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= p.d;
      if (p.life <= 0) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      g.globalAlpha = Math.min(1, p.life * 1.6);
      if (p.t === "p") {
        p.x += p.vx; p.y += p.vy; p.vy += .14;
        g.fillStyle = p.col; g.beginPath(); g.arc(p.x, p.y, p.r * p.life, 0, TAU); g.fill();
      } else if (p.t === "ring") {
        g.strokeStyle = p.col; g.lineWidth = 9 * p.life; g.beginPath(); g.arc(p.x, p.y, p.r * (1 - p.life * p.life), 0, TAU); g.stroke();
      } else if (p.t === "bolt") {
        g.strokeStyle = p.col; g.lineWidth = 5 * p.life; g.lineJoin = "round"; g.beginPath(); g.moveTo(p.x + 40 * (p.r - .5), 0);
        for (let j = 1; j <= 5; j++) g.lineTo(p.x + (j === 5 ? 0 : (j % 2 ? 1 : -1) * (8 + p.r * 8)), p.y * j / 5);
        g.stroke();
      } else {
        p.y -= p.big ? .25 : .7;
        g.font = "800 " + (p.big || 20) + "px system-ui, sans-serif";
        if (p.big) { g.lineJoin = "round"; g.lineWidth = 8; g.strokeStyle = "#fff"; g.strokeText(p.s, p.x, p.y); }
        g.fillStyle = p.col; g.fillText(p.s, p.x, p.y);
      }
    }
    g.globalAlpha = 1;
  }

  /* 盤を 1 枚描く。aim = { pts, ok } | null、a = 直前の位置との補間。
     まだ動いているものがあれば true（無ければ呼び出し側がループを止めて電池を節約する）。 */
  function draw(w, aim, a) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, vw, vh);
    let sx = 0, sy = 0;
    if (shake > .3 && !calm) { sx = (Math.random() - .5) * shake; sy = (Math.random() - .5) * shake; shake *= .85; } else shake = 0;
    const z = dpr * k;
    g.setTransform(z, 0, 0, z, (ox + sx) * dpr, (oy + sy) * dpr);

    // 盤：ラムネびんのガラス
    rr(g, -4, -4, C.W + 8, C.H + 8, 16); g.fillStyle = "#e6f9fd"; g.fill();
    g.fillStyle = "rgba(87,187,216,.16)";
    for (let c = 0; c < C.COLS; c += 2) g.fillRect(c * 50, 0, 50, C.H);
    let danger = false;
    for (let c = 0; c < C.COLS; c++) { const b = w.cells[(C.LAST - 1) * C.COLS + c]; if (b && b.k !== "ball") danger = true; }
    if (danger) { g.fillStyle = "rgba(232,68,63,.2)"; g.fillRect(0, C.LAST * 50, C.W, 50); }
    g.strokeStyle = danger ? "#e8443f" : "rgba(20,58,82,.3)"; g.lineWidth = 2; g.setLineDash([7, 7]);
    g.beginPath(); g.moveTo(0, C.LAST * 50); g.lineTo(C.W, C.LAST * 50); g.stroke(); g.setLineDash([]);

    // ブロック。段が下りるときは 1 マス上から滑らせる
    const off = -50 * slide * slide;
    g.textAlign = "center"; g.textBaseline = "middle";
    for (let i = 0; i < w.cells.length; i++) {
      const b = w.cells[i];
      if (!b) continue;
      const x = i % C.COLS * 50, y = (i / C.COLS | 0) * 50 + off;
      if (b.k === "ball") {
        g.drawImage(ballImg, x + 16, y + 16, 18, 18);
        g.strokeStyle = "#143a52"; g.lineWidth = 2; g.beginPath(); g.arc(x + 25, y + 25, 13, 0, TAU); g.stroke();
        continue;
      }
      const hot = w.phase === "shoot" && b.hitAt !== undefined && w.t - b.hitAt < 4;
      const key = colorOf(b, w), s = short(b.hp);
      g.drawImage(sprites[key], x + (hot ? 1.5 : 0), y + (hot ? 1.5 : 0), hot ? 47 : 50, hot ? 47 : 50);
      g.fillStyle = inkOf(key);
      g.font = "800 " + (s.length < 3 ? 21 : s.length < 4 ? 18 : 14) + "px system-ui, sans-serif";
      g.fillText(s, x + 25, y + 25);
    }

    // 狙いの点線
    if (aim) {
      g.fillStyle = "#e8443f";
      for (let i = 0; i < aim.length; i += 2) {
        g.globalAlpha = 1 - .7 * i / aim.length;
        g.beginPath(); g.arc(aim[i], aim[i + 1], 3.4, 0, TAU); g.fill();
      }
      g.globalAlpha = 1;
    }

    const D = C.R * 2;
    for (const b of w.live) g.drawImage(ballImg, b.px + (b.x - b.px) * a - C.R, b.py + (b.y - b.py) * a - C.R, D, D);

    // 発射台：残りの玉と個数
    const n = w.phase === "shoot" ? w.left : w.balls;
    if (n > 0) label(w.sx, "×" + n);
    if (w.phase === "shoot" && w.nextX >= 0) g.drawImage(ballImg, w.nextX - C.R, C.H - D, D, D);
    if (w.phase === "aim" && w.up.pierce) { g.strokeStyle = "#e8443f"; g.lineWidth = 1.5; g.beginPath(); g.arc(w.sx, C.H - C.R, C.R + 2, 0, TAU); g.stroke(); }

    fx();
    if (slide > 0) slide = Math.max(0, slide - .08);
    return parts.length > 0 || slide > 0 || shake > 0;
  }
  function label(x, s) {
    g.drawImage(ballImg, x - C.R, C.H - C.R * 2, C.R * 2, C.R * 2);
    g.fillStyle = "#143a52"; g.font = "800 15px system-ui, sans-serif";
    g.fillText(s, T.clamp(x, 18, C.W - 18), C.H - 25);
  }

  return {
    init(el) { cv = el; g = cv.getContext("2d"); calm = matchMedia("(prefers-reduced-motion: reduce)").matches; },
    setSkin(b) { skin = b; if (vw) bake(); },
    resize, react, draw, marble,
    slideIn() { slide = calm ? 0 : 1; },
    clear() { parts.length = 0; slide = 0; shake = 0; },
    scale: () => k,
    // 画面座標 → 盤の座標
    toBoard(x, y) { const b = cv.getBoundingClientRect(); return [(x - b.left - ox) / k, (y - b.top - oy) / k]; },
  };
})();
