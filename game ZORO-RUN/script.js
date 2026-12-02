"use strict";

/* =====================================================================
   ZORO RUN  -  versi diperbaiki & dihaluskan
   Ringkasan peningkatan:
   - Animasi lari: semua frame dinormalisasi (ukuran & titik pijak sama),
     jadi tidak lagi "bergetar", ditambah crossfade antar frame.
   - Gerak berbasis delta-time + sub-step fisika (stabil di 60/120/144 Hz).
   - Kecepatan naik halus (easing), tanah & background tidak lagi "loncat".
   - Koin digambar di canvas (bukan DOM) + berputar, partikel, squash &
     stretch, screen shake, hit-stop, animasi kematian, jeda, suara.
   ===================================================================== */

(() => {

/* ---------------------------------------------------------------------
   ASET & DATA SPRITE
   (Crop dihitung dari area transparan tiap frame, sehingga tidak perlu
    membaca piksel -> aman dijalankan langsung dari file://)
--------------------------------------------------------------------- */
const FRAME_FILES = Array.from({ length: 8 }, (_, i) =>
    encodeURI(`images/karakter/zoro jalan${i + 1}.png`)
);
const FRAME_META = [
    { x: 0, y: 0, w: 379, h: 399, cx: 189.5 },
    { x: 0, y: 0, w: 359, h: 410, cx: 179.5 },
    { x: 0, y: 0, w: 353, h: 407, cx: 176.5 },
    { x: 0, y: 0, w: 372, h: 407, cx: 186.0 },
    { x: 0, y: 0, w: 389, h: 418, cx: 194.5 },
    { x: 0, y: 0, w: 352, h: 419, cx: 176.0 },
    { x: 0, y: 0, w: 379, h: 406, cx: 189.5 },
    { x: 0, y: 0, w: 372, h: 418, cx: 186.0 }
];
const JUMP_FRAME = 7;
const BACKGROUND_FILES = [
    "images/background/bg1.jpg",
    "images/background/bg2.jpg",
    "images/background/bg3.jpg",
    "images/background/bg4.jpg"
];
const ROCK_FILE = "images/rintangan/batu.png";
const ROCK_CROP = { x: 23, y: 72, w: 462, h: 407 };
const ROCK_SCALES = [0.86, 1, 1.14];

/* ---------------------------------------------------------------------
   KONFIGURASI GAMEPLAY
--------------------------------------------------------------------- */
const CFG = {
    baseSpeed: 360,
    gravity: 1900,
    jumpVelocity: 760,
    holdGravity: 1,          // gravitasi naik saat tombol ditahan
    cutGravity: 1.6,         // gravitasi naik saat tombol dilepas (lompat pendek)
    fallGravity: 1.25,       // jatuh sedikit lebih cepat -> terasa "snappy"
    jumpBuffer: 0.13,        // toleransi tekan lompat sedikit sebelum mendarat
    lives: 3,
    invincible: 1.2,
    runFrameTime: 0.075,
    flipDuration: 0.62,
    levelThresholds: [1500, 3600, 6300, 9500],
    bgChangeDistance: 2000,
    bgTransitionStart: 0.78
};

const COIN_PATTERNS = [
    [[-240, 24], [-200, 24], [-160, 24], [-120, 24], [120, 24], [160, 24], [200, 24], [240, 24]],
    [[-220, 22], [-180, 38], [-140, 54], [-100, 68], [100, 68], [140, 54], [180, 38], [220, 22]],
    [[-240, 22], [-200, 46], [-160, 68], [-120, 88], [-80, 104], [-40, 116], [0, 124], [40, 116], [80, 104], [120, 88], [160, 68], [200, 46], [240, 22]],
    [[-220, 26], [-180, 50], [-140, 74], [-100, 96], [100, 96], [140, 74], [180, 50], [220, 26]]
];

const GROUND_THEMES = [
    { top: "#76513c", middle: "#493126", bottom: "#211a19", detail: "#b58b62", accent: "#e1bd85" },
    { top: "#63a84b", middle: "#39743a", bottom: "#244b32", detail: "#9bd66a", accent: "#d0e99b" },
    { top: "#c5a36b", middle: "#92734d", bottom: "#51402f", detail: "#e4c58c", accent: "#f4dda9" },
    { top: "#98704a", middle: "#63452e", bottom: "#38291f", detail: "#c39a6c", accent: "#e3bd8c" }
].map((t) => {
    const out = {};
    for (const key of Object.keys(t)) out[key] = hexToRgb(t[key]);
    return out;
});

/* ---------------------------------------------------------------------
   UTILITAS
--------------------------------------------------------------------- */
function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
    const t = clamp((v - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};
const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));
const rand = (a, b) => a + Math.random() * (b - a);
const hash = (n) => {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
};
const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const rgb = (c, alpha = 1) =>
    `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${alpha})`;

/* ---------------------------------------------------------------------
   ELEMEN DOM
--------------------------------------------------------------------- */
const $ = (id) => document.getElementById(id);
const board = $("board");
const area = $("area");
const bgCanvas = $("background-canvas");
const fgCanvas = $("character-canvas");
const bgCtx = bgCanvas.getContext("2d", { alpha: false });
const ctx = fgCanvas.getContext("2d");

const scoreEl = $("score");
const coinEl = $("coin");
const coinStat = $("coin-stat");
const levelEl = $("level");
const healthDisplay = $("health-display");
const healthCountEl = $("health-count");
const heartEls = Array.from($("health-hearts").children);
const levelNotice = $("level-notice");
const loadingStatus = $("loading-status");
const startScreen = $("start-screen");
const startButton = $("start-button");
const bestMenuEl = $("best-score-menu");
const pauseScreen = $("pause-screen");
const pauseButton = $("pause-button");
const pauseMenuButton = $("pause-menu-button");
const overMenuButton = $("over-menu-button");
const muteButton = $("mute-button");
const gameOverPanel = $("game-over");
const finalScoreEl = $("final_score");
const finalCoinEl = $("final_coin");
const finalLevelEl = $("final_level");
const bestOverEl = $("best-score-over");
const newBestEl = $("new-best");
const retryButton = $("retry-button");
const fadeEl = $("fade");
const bestHud = $("best-hud");
const bestStat = $("best-stat");
const seasonName = $("season-name");
const bankMenuEl = $("bank-menu");
const finalBankEl = $("final_bank");

/* ---------------------------------------------------------------------
   STATE
--------------------------------------------------------------------- */
const G = {
    state: "loading",       // loading | ready | running | paused | dying | gameover
    time: 0,
    distance: 0,
    coins: 0,
    lives: CFG.lives,
    level: 1,
    speed: 0,
    scrollX: 0,
    bgScroll: 0,
    spawnGap: 0,
    invUntil: 0,
    shieldUntil: 0,
    shake: 0,
    flash: 0,
    hitStop: 0,
    dyingT: 0,
    levelNoticeUntil: 0,
    clock: 0,               // jam visual (selalu berjalan)
    overAt: 0,
    seasonShown: -1,
    recordShown: false
};

const P = {
    y: 0, vy: 0, air: false, held: false, buffer: 0,
    squash: 0, squashV: 0, rot: 0, offX: 0, offY: 0, vx: 0,
    animT: 0, dustT: 0, jumpsUsed: 0, flipT: -1
};

const view = {
    w: 0, h: 0, dpr: 1, S: 1,
    groundY: 0, charH: 0, charW: 0, charX: 0
};

const SEASONS = [
    { name: "SPRING", icon: "🌸", tint: [255, 170, 205, 0.07] },
    { name: "SUMMER", icon: "☀️", tint: [255, 205, 80, 0.08] },
    { name: "AUTUMN", icon: "🍂", tint: [255, 120, 30, 0.10] },
    { name: "WINTER", icon: "❄️", tint: [150, 205, 255, 0.13] }
];
const seasonOf = (sceneIndex) => ((sceneIndex % 4) + 4) % 4;
const LEAF_COLORS = [[214, 92, 28], [236, 156, 40], [176, 62, 30], [200, 120, 30]];

let bankCoins = 0;
try { bankCoins = Number(localStorage.getItem("zoroRunTotalCoins")) || 0; } catch (e) { /* abaikan */ }
let bestScore = 0;
let prevBest = 0;
try { bestScore = Number(localStorage.getItem("zoroRunBestScore")) || 0; } catch (e) { /* abaikan */ }
bestMenuEl.textContent = bestScore.toLocaleString("id-ID");
bankMenuEl.textContent = bankCoins.toLocaleString("id-ID");
bestHud.textContent = bestScore.toLocaleString("id-ID");

let rockImage = null;
const frameImages = [];
const bgImages = [];
const bgTiles = [];
let sprites = [];           // frame lari siap-gambar (sudah dinormalisasi)
let rockSprites = [];
let coinFace = null;
const coinRadius = () => 14 * clamp(view.S, 0.8, 1.2);

const hazards = [];
const coins = [];
const powerUps = []; // item hati dan gelembung pelindung
const particles = [];
const motes = [];
const streaks = [];
let scene = { a: 0, b: 0, t: 0 };

/* ---------------------------------------------------------------------
   SUARA (menggunakan file audio dari folder audio/)
--------------------------------------------------------------------- */
const sfx = { muted: false };
const audioFiles = {
    awal: new Audio("audio/audioawal.mp3"),
    full: new Audio("audio/audiofull.mp3"),
    jump: new Audio("audio/audiojump.mp3"),
    coin: new Audio("audio/audiocoin.mp3"),
    boom: new Audio("audio/audioboom.mp3")
};
// Pool kecil agar audio coin bisa terdengar untuk setiap coin, termasuk saat berdekatan.
const coinAudioPool = Array.from({ length: 5 }, () => new Audio("audio/audiocoin.mp3"));
// Pool jump supaya setiap lompatan (termasuk double jump) selalu memicu efek suara.
const jumpAudioPool = Array.from({ length: 4 }, () => new Audio("audio/audiojump.mp3"));
let coinAudioIndex = 0;
let jumpAudioIndex = 0;
audioFiles.awal.loop = true;
audioFiles.full.loop = true;
audioFiles.awal.volume = 0.65;
audioFiles.full.volume = 1.0;
for (const key of ["jump", "coin", "boom"]) audioFiles[key].volume = 1.0;
coinAudioPool.forEach(a => { a.volume = 1.0; });
jumpAudioPool.forEach(a => { a.volume = 1.0; });
try { sfx.muted = localStorage.getItem("zoroRunMuted") === "1"; } catch (e) { /* abaikan */ }

function audioInit() {
    for (const a of Object.values(audioFiles)) a.muted = sfx.muted;
    coinAudioPool.forEach(a => a.muted = sfx.muted);
    jumpAudioPool.forEach(a => a.muted = sfx.muted);
}
function playAudio(key) {
    if (sfx.muted) return;
    const a = audioFiles[key];
    if (!a) return;
    try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) {}
}
function stopAudio(key) {
    const a = audioFiles[key];
    if (a) { a.pause(); try { a.currentTime = 0; } catch (e) {} }
}
function stopAllAudio() {
    Object.values(audioFiles).forEach(a => { a.pause(); try { a.currentTime = 0; } catch (e) {} });
    coinAudioPool.forEach(a => { a.pause(); try { a.currentTime = 0; } catch (e) {} });
    jumpAudioPool.forEach(a => { a.pause(); try { a.currentTime = 0; } catch (e) {} });
}
function menuMusic() {
    stopAllAudio();
    playAudio("awal");
}
function gameMusic() {
    stopAudio("awal");
    stopAudio("full");
    if (!sfx.muted) audioFiles.full.play().catch(() => {});
}
const playJump = () => {
    if (sfx.muted) return;
    const a = jumpAudioPool[jumpAudioIndex++ % jumpAudioPool.length];
    try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) {}
};
const playCoin = () => {
    if (sfx.muted) return;
    const a = coinAudioPool[coinAudioIndex++ % coinAudioPool.length];
    try { a.currentTime = 0; a.play().catch(() => {}); } catch (e) {}
};
const playHit = () => playAudio("boom");
const playLevel = () => {};
const playDouble = () => playJump();
const playRecord = () => {};
const playOver = () => { stopAllAudio(); menuMusic(); };

function refreshMuteButton() {
    muteButton.textContent = sfx.muted ? "🔇" : "🔊";
    muteButton.setAttribute("aria-pressed", String(sfx.muted));
    for (const a of Object.values(audioFiles)) a.muted = sfx.muted;
    coinAudioPool.forEach(a => a.muted = sfx.muted);
    jumpAudioPool.forEach(a => a.muted = sfx.muted);
}
function toggleMute() {
    sfx.muted = !sfx.muted;
    try { localStorage.setItem("zoroRunMuted", sfx.muted ? "1" : "0"); } catch (e) {}
    refreshMuteButton();
    if (!sfx.muted) {
        if (G.state === "ready") menuMusic();
        else if (G.state === "running") gameMusic();
    } else {
        stopAllAudio();
    }
}
refreshMuteButton();

/* ---------------------------------------------------------------------
   MEMUAT ASET
--------------------------------------------------------------------- */
function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`Gagal memuat gambar: ${src}`));
        img.src = src;
    });
}

function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
}

/* Perkecil gambar bertahap (÷2 berulang) agar hasilnya halus, tidak
   berkedip/bergerigi saat bergerak - jauh lebih baik daripada
   drawImage langsung dari 400px ke 100px. */
function downscale(img, sx, sy, sw, sh, dw, dh) {
    let cur = makeCanvas(sw, sh);
    let c = cur.getContext("2d");
    c.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);

    while (cur.width / 2 >= dw && cur.height / 2 >= dh) {
        const next = makeCanvas(Math.ceil(cur.width / 2), Math.ceil(cur.height / 2));
        c = next.getContext("2d");
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = "high";
        c.drawImage(cur, 0, 0, cur.width, cur.height, 0, 0, next.width, next.height);
        cur = next;
    }

    const out = makeCanvas(dw, dh);
    c = out.getContext("2d");
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    c.drawImage(cur, 0, 0, cur.width, cur.height, 0, 0, out.width, out.height);
    return out;
}

/* Sambungan background supaya bisa di-loop tanpa garis (dari kode asli) */
function createSeamlessTile(image) {
    const tile = makeCanvas(image.naturalWidth, image.naturalHeight);
    const c = tile.getContext("2d");
    c.drawImage(image, 0, 0);

    const blendWidth = Math.max(1, Math.floor(tile.width * 0.12));
    const edge = makeCanvas(blendWidth, tile.height);
    const e = edge.getContext("2d");
    e.save();
    e.translate(blendWidth, 0);
    e.scale(-1, 1);
    e.drawImage(image, 0, 0, blendWidth, tile.height, 0, 0, blendWidth, tile.height);
    e.restore();
    e.globalCompositeOperation = "destination-in";
    const mask = e.createLinearGradient(0, 0, blendWidth, 0);
    mask.addColorStop(0, "rgba(0,0,0,0)");
    mask.addColorStop(1, "rgba(0,0,0,1)");
    e.fillStyle = mask;
    e.fillRect(0, 0, blendWidth, tile.height);
    c.drawImage(edge, tile.width - blendWidth, 0);
    return tile;
}

async function loadAssets() {
    const files = [...FRAME_FILES, ROCK_FILE, ...BACKGROUND_FILES];
    const results = await Promise.allSettled(files.map(loadImage));
    const frames = results.slice(0, 8);
    const rock = results[8];
    const bgs = results.slice(9);

    const errors = results
        .map((r, i) => (r.status === "rejected" ? files[i] : null))
        .filter(Boolean);
    if (errors.length) console.error("Sebagian aset gagal dimuat:", errors.join(", "));

    const okFrame = frames.find((r) => r.status === "fulfilled");
    if (!okFrame) {
        throw new Error("Semua frame karakter gagal dimuat. Pastikan folder images/ ada di samping game.html.");
    }
    if (rock.status !== "fulfilled") {
        throw new Error(`Gambar batu gagal dimuat (${ROCK_FILE}).`);
    }

    frames.forEach((r) => frameImages.push(r.status === "fulfilled" ? r.value : okFrame.value));
    rockImage = rock.value;
    bgs.filter((r) => r.status === "fulfilled").forEach((r) => {
        bgImages.push(r.value);
        bgTiles.push(createSeamlessTile(r.value));
    });
}

/* ---------------------------------------------------------------------
   LAYOUT & SPRITE
--------------------------------------------------------------------- */
function layout() {
    view.w = board.clientWidth;
    view.h = board.clientHeight;
    view.dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (view.w < 2 || view.h < 2) return false;

    view.groundY = view.h - clamp(view.h * 0.13, 48, 120);

    // Di HP posisi portrait, ukuran Zoro mengikuti lebar layar
    // supaya karakter tidak terlalu besar atau terpotong.
    const tinggiKarakter = window.innerWidth < 600
        ? Math.min(view.h * 0.22, view.w * 0.30)
        : view.h * 0.24;
    view.charH = clamp(tinggiKarakter, 68, 180);
    view.charW = view.charH * 0.546;
    view.charX = clamp(view.w * 0.045, 12, 56) + view.charW / 2;
    view.S = clamp(view.charH / 150, 0.62, 1.25);

    for (const cv of [bgCanvas, fgCanvas]) {
        cv.width = Math.round(view.w * view.dpr);
        cv.height = Math.round(view.h * view.dpr);
    }
    bgCtx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    return true;
}

function buildSprites() {
    if (!frameImages.length) return;
    const dpr = view.dpr;

    sprites = frameImages.map((img, i) => {
        const m = FRAME_META[i];
        const sc = view.charH / m.h;                    // semua frame -> tinggi sama
        const dw = Math.round(m.w * sc * dpr);
        const dh = Math.round(view.charH * dpr);
        return {
            canvas: downscale(img, m.x, m.y, m.w, m.h, dw, dh),
            w: dw / dpr,
            h: dh / dpr,
            ax: m.cx * sc                              // titik tengah badan
        };
    });

    buildCoinFace();

    rockSprites = ROCK_SCALES.map((v) => {
        const w = Math.round(view.charH * 0.5 * v);
        const h = Math.round(w * ROCK_CROP.h / ROCK_CROP.w);
        return {
            canvas: downscale(rockImage, ROCK_CROP.x, ROCK_CROP.y, ROCK_CROP.w, ROCK_CROP.h,
                Math.round(w * dpr), Math.round(h * dpr)),
            w, h
        };
    });
}


/* Wajah koin dirender sekali (bevel, ukiran bintang & huruf B ala Berry) */
function buildCoinFace() {
    const r = coinRadius();
    const D = Math.ceil(r * 2 * view.dpr);
    const c = makeCanvas(D, D);
    const g = c.getContext("2d");
    const k = D / 2;                       // radius dalam piksel kanvas
    g.translate(k, k);

    // cincin luar (emas tua) -> cincin terang -> wajah
    let gr = g.createLinearGradient(-k, -k, k, k);
    gr.addColorStop(0, "#fff1a0");
    gr.addColorStop(0.5, "#e59a12");
    gr.addColorStop(1, "#8a4f06");
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, k, 0, 6.2832); g.fill();

    gr = g.createLinearGradient(k, k, -k, -k);
    gr.addColorStop(0, "#ffe27a");
    gr.addColorStop(1, "#c98308");
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, k * 0.88, 0, 6.2832); g.fill();

    gr = g.createRadialGradient(-k * 0.35, -k * 0.4, k * 0.05, 0, 0, k * 0.78);
    gr.addColorStop(0, "#fffbd0");
    gr.addColorStop(0.4, "#ffd940");
    gr.addColorStop(1, "#f0a417");
    g.fillStyle = gr;
    g.beginPath(); g.arc(0, 0, k * 0.76, 0, 6.2832); g.fill();

    // garis tepi dalam
    g.strokeStyle = "rgba(140,80,6,0.55)";
    g.lineWidth = Math.max(1, k * 0.06);
    g.beginPath(); g.arc(0, 0, k * 0.76, 0, 6.2832); g.stroke();

    // ukiran huruf B dengan dua garis tegak (simbol Berry)
    g.fillStyle = "rgba(150,86,6,0.9)";
    g.font = `bold ${Math.round(k * 1.15)}px Arial, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("B", 0, k * 0.06);
    g.fillRect(-k * 0.09, -k * 0.62, k * 0.07, k * 1.24);
    g.fillRect(k * 0.03, -k * 0.62, k * 0.07, k * 1.24);
    g.fillStyle = "rgba(255,250,200,0.55)";          // sorot ukiran
    g.fillText("B", -k * 0.04, -k * 0.02);

    coinFace = { canvas: c, size: D / view.dpr };
}

function onResize() {
    if (!layout()) return;
    buildSprites();
    initAmbient();
    initWeather();
    render();
}

/* ---------------------------------------------------------------------
   LEVEL / KECEPATAN
--------------------------------------------------------------------- */
function levelForScore(score) {
    let lv = 1;
    for (const t of CFG.levelThresholds) {
        if (score < t) break;
        lv += 1;
    }
    const last = CFG.levelThresholds[CFG.levelThresholds.length - 1];
    if (score >= last) lv += Math.floor((score - last) / 4000);
    return Math.min(lv, 5);
}
const baseSpeedPx = () => CFG.baseSpeed * view.S;
const targetSpeed = () => {
    // Setiap level membuat Zoro berlari lebih cepat, sampai level 5.
    const pengaliKecepatan = [1, 1.12, 1.25, 1.39, 1.55];
    return baseSpeedPx() * pengaliKecepatan[G.level - 1];
};
const idleSpeed = () => baseSpeedPx() * 0.5;

/* ---------------------------------------------------------------------
   PARTIKEL
--------------------------------------------------------------------- */
function addParticle(p) {
    if (particles.length > 260) particles.shift();
    particles.push(p);
}
function dust(x, y, count, power = 1) {
    const th = GROUND_THEMES[scene.a % GROUND_THEMES.length];
    const col = mixRgb(th.accent, [255, 255, 255], 0.35);
    for (let i = 0; i < count; i++) {
        addParticle({
            type: "dust", x: x + rand(-6, 6), y: y - rand(0, 3),
            vx: rand(-90, 40) * power - G.speed * 0.25, vy: -rand(15, 70) * power,
            g: 90, life: rand(0.3, 0.55), max: 0.55, size: rand(2.5, 5.5), col
        });
    }
}
function sparkle(x, y, count, col = [255, 214, 70]) {
    for (let i = 0; i < count; i++) {
        const a = rand(0, Math.PI * 2);
        const s = rand(60, 190);
        addParticle({
            type: "spark", x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40,
            g: 380, life: rand(0.3, 0.55), max: 0.55, size: rand(2, 4), col, rot: rand(0, 6.28)
        });
    }
}
function ring(x, y, col = [255, 200, 60], size = 36, life = 0.4) {
    addParticle({ type: "ring", x, y, vx: 0, vy: 0, g: 0, life, max: life, size, col });
}
function flyCoin(x, y) {
    // koin terbang ke penghitung koin di HUD
    const b = board.getBoundingClientRect();
    const r = coinStat.getBoundingClientRect();
    addParticle({
        type: "fly", x, y, sx: x, sy: y, tx: r.left - b.left + r.width * 0.55, ty: r.top - b.top + r.height * 0.5,
        vx: 0, vy: 0, g: 0, life: 0.55, max: 0.55, size: 15, onEnd: () => bump(coinStat)
    });
}
function floatText(x, y, text, col = [255, 232, 120]) {
    addParticle({ type: "text", x, y, vx: 0, vy: -70, g: 0, life: 0.7, max: 0.7, size: 16, col, text });
}
function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) {
            if (p.onEnd) p.onEnd();
            particles[i] = particles[particles.length - 1];
            particles.pop();
            continue;
        }
        p.vy += p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
    }
}

/* Cuaca musiman: kelopak (semi), kunang-kunang (panas), daun (gugur), salju (dingin) */
const weather = [];
const WEATHER_COUNT = 72;
const currentSeason = () => seasonOf(scene.t > 0.5 ? scene.b : scene.a);

function makeWeather(initial) {
    const season = currentSeason();
    const near = Math.random() < 0.16;
    const m = (near ? 1.7 : 1) * 1.3;
    const p = {
        season, near, phase: rand(0, 6.28), rot: rand(0, 6.28), spin: rand(-3, 3),
        x: initial ? rand(0, view.w) : rand(0, view.w + 200),
        y: initial ? rand(-10, view.groundY) : rand(-30, -8),
        size: 0, vy: 0, col: Math.floor(Math.random() * LEAF_COLORS.length)
    };
    if (season === 0) { p.size = rand(3.5, 6.5) * m; p.vy = rand(30, 62) * m; }
    else if (season === 1) {
        p.size = rand(1.6, 3.2) * (near ? 1.4 : 1); p.vy = 0;
        p.y = rand(90, Math.max(140, view.groundY - 30));
    }
    else if (season === 2) { p.size = rand(5.5, 9) * m; p.vy = rand(46, 92) * m; }
    else { p.size = rand(1.4, 3.6) * m; p.vy = rand(42, 96) * m; }
    return p;
}
function initWeather() {
    weather.length = 0;
    for (let i = 0; i < WEATHER_COUNT; i++) weather.push(makeWeather(true));
}
function updateWeather(dt) {
    if (weather.length < WEATHER_COUNT) weather.push(makeWeather(false));
    for (let i = weather.length - 1; i >= 0; i--) {
        const p = weather[i];
        p.phase += dt * (p.season === 1 ? 1.6 : 2.2);
        p.rot += p.spin * dt;
        const wind = -(G.speed * 0.3 + 18) * (p.near ? 1.5 : 1);
        if (p.season === 1) {
            p.x += (wind * 0.45 + Math.sin(p.phase) * 14) * dt;
            p.y += Math.cos(p.phase * 0.8) * 16 * dt;
        } else {
            const sway = p.season === 3 ? 12 : 30;
            p.x += (wind + Math.sin(p.phase) * sway) * dt;
            p.y += p.vy * dt;
        }
        const gone = p.x < -40 || p.y > view.groundY + 6 || p.y < -60;
        if (gone) weather[i] = makeWeather(false);
    }
}
function drawWeather(nearPass) {
    ctx.save();
    for (const p of weather) {
        if (p.near !== nearPass) continue;
        if (p.season === 0) {                                   // kelopak sakura
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.scale(1, 0.45 + 0.55 * Math.abs(Math.sin(p.phase * 1.3)));
            ctx.fillStyle = "rgba(255,176,206,0.9)";
            ctx.beginPath();
            ctx.ellipse(0, 0, p.size, p.size * 0.62, 0, 0, 6.2832);
            ctx.fill();
            ctx.fillStyle = "rgba(255,225,238,0.8)";
            ctx.beginPath();
            ctx.ellipse(-p.size * 0.2, -p.size * 0.1, p.size * 0.5, p.size * 0.3, 0, 0, 6.2832);
            ctx.fill();
            ctx.restore();
        } else if (p.season === 1) {                            // kunang-kunang / debu emas
            const a = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(p.phase * 2.1));
            const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 5);
            g.addColorStop(0, `rgba(255,240,150,${0.9 * a})`);
            g.addColorStop(0.3, `rgba(255,214,80,${0.35 * a})`);
            g.addColorStop(1, "rgba(255,200,60,0)");
            ctx.fillStyle = g;
            ctx.fillRect(p.x - p.size * 5, p.y - p.size * 5, p.size * 10, p.size * 10);
        } else if (p.season === 2) {                            // daun gugur
            const c = LEAF_COLORS[p.col];
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.scale(1, 0.5 + 0.5 * Math.abs(Math.cos(p.phase * 1.1)));
            ctx.fillStyle = rgb(c, 0.95);
            ctx.beginPath();
            ctx.moveTo(-p.size, 0);
            ctx.quadraticCurveTo(0, -p.size * 0.9, p.size, 0);
            ctx.quadraticCurveTo(0, p.size * 0.9, -p.size, 0);
            ctx.fill();
            ctx.strokeStyle = "rgba(90,40,10,0.55)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(-p.size, 0);
            ctx.lineTo(p.size * 0.8, 0);
            ctx.stroke();
            ctx.restore();
        } else {                                                // salju
            ctx.fillStyle = "rgba(255,255,255,0.92)";
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, 6.2832);
            ctx.fill();
            if (p.size > 2.6) {
                ctx.fillStyle = "rgba(255,255,255,0.25)";
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.size * 1.9, 0, 6.2832);
                ctx.fill();
            }
        }
    }
    ctx.restore();
}
/* Warna suasana + sinar matahari musim panas */
function drawSeasonOverlay() {
    const A = SEASONS[seasonOf(scene.a)].tint;
    const B = SEASONS[seasonOf(scene.b)].tint;
    const t = scene.t;
    const col = mixRgb(A, B, t);
    ctx.fillStyle = `rgba(${Math.round(col[0])},${Math.round(col[1])},${Math.round(col[2])},${lerp(A[3], B[3], t)})`;
    ctx.fillRect(0, 0, view.w, view.h);

    const summer = (seasonOf(scene.a) === 1 ? 1 - t : 0) + (seasonOf(scene.b) === 1 ? t : 0);
    if (summer > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (let i = 0; i < 3; i++) {
            const x0 = view.w * (0.55 + i * 0.17) + Math.sin(G.clock * 0.4 + i) * 12;
            const wBeam = view.w * 0.07;
            const g = ctx.createLinearGradient(x0, 0, x0 - view.h * 0.35, view.h);
            g.addColorStop(0, `rgba(255,236,170,${0.16 * summer})`);
            g.addColorStop(1, "rgba(255,236,170,0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.moveTo(x0, 0);
            ctx.lineTo(x0 + wBeam, 0);
            ctx.lineTo(x0 + wBeam - view.h * 0.35, view.h);
            ctx.lineTo(x0 - view.h * 0.35 - wBeam * 0.4, view.h);
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();
    }
}

/* Partikel suasana: serbuk cahaya + garis kecepatan */
function initAmbient() {
    motes.length = 0;
    for (let i = 0; i < 22; i++) {
        motes.push({
            x: Math.random() * view.w, y: rand(60, Math.max(120, view.groundY - 20)),
            size: rand(1.2, 3), depth: rand(0.15, 0.5), phase: rand(0, 6.28)
        });
    }
}
function updateAmbient(dt) {
    const th = G.speed;
    for (const m of motes) {
        m.x -= (th * m.depth + 14) * dt;
        m.phase += dt * 1.4;
        m.y += Math.sin(m.phase) * 10 * dt;
        if (m.x < -10) {
            m.x = view.w + rand(0, 40);
            m.y = rand(60, Math.max(120, view.groundY - 20));
        }
    }

    const ratio = G.speed / baseSpeedPx();
    if (ratio > 1.04 && G.state === "running" && Math.random() < (ratio - 1) * 14 * dt) {
        streaks.push({
            x: view.w + 20, y: rand(80, view.groundY - 30),
            len: rand(60, 150), v: G.speed * rand(1.4, 2.2), life: 1
        });
    }
    for (let i = streaks.length - 1; i >= 0; i--) {
        const s = streaks[i];
        s.x -= s.v * dt;
        if (s.x + s.len < 0) streaks.splice(i, 1);
    }
}

/* ---------------------------------------------------------------------
   OBSTACLE & KOIN
--------------------------------------------------------------------- */
function createObstaclePattern() {
    const patterns = [
        [{ type: "rock", offset: 0 }],
        [{ type: "rock", offset: 0 }, { type: "rock", offset: 440 }]
    ];
    if (G.level >= 2) {
        patterns.push(
            [{ type: "bomb", offset: 0, altitude: 0 }],
            [{ type: "bomb", offset: 0, altitude: 34 }],
            [{ type: "rock", offset: 0 }, { type: "bomb", offset: 480, altitude: 0 }]
        );
    }
    if (G.level >= 3) {
        patterns.push(
            [{ type: "arrow", offset: 0 }],
            [{ type: "arrow", offset: 0 }, { type: "arrow", offset: 142 }, { type: "arrow", offset: 284 }],
            [{ type: "spike", offset: 0 }],
            [{ type: "barrel", offset: 0 }]
        );
    }
    if (G.level >= 4) {
        patterns.push(
            [{ type: "bomb", offset: 0, altitude: 0 }, { type: "arrow", offset: 520 }],
            [{ type: "arrow", offset: 0 }, { type: "rock", offset: 520 }],
            [{ type: "rock", offset: 0 }, { type: "arrow", offset: 540 }]
        );
    }
    if (G.level >= 5) {
        patterns.push(
            [{ type: "rock", offset: 0 }, { type: "bomb", offset: 480, altitude: 0 }],
            [{ type: "arrow", offset: 0 }, { type: "arrow", offset: 150 }, { type: "rock", offset: 560 }],
            [{ type: "spike", offset: 0 }, { type: "barrel", offset: 500 }],
            [{ type: "barrel", offset: 0 }, { type: "arrow", offset: 500 }]
        );
    }
    return patterns[Math.floor(Math.random() * patterns.length)];
}

function addHazard(type, x, opts) {
    const S = view.S;
    const hz = {
        type, x, w: 0, h: 0, altitude: (opts.altitude || 0) * S, baseAlt: (opts.altitude || 0) * S,
        angle: 0, passed: false, speedMul: 1, phase: rand(0, 6.28), variant: 0
    };
    if (type === "rock") {
        hz.variant = Math.floor(Math.random() * rockSprites.length);
        hz.w = rockSprites[hz.variant].w;
        hz.h = rockSprites[hz.variant].h;
    } else if (type === "bomb") {
        hz.w = hz.h = Math.round(view.charH * 0.25);
    } else if (type === "arrow") {
        hz.w = Math.round(clamp(view.charH * 0.5, 68, 100));
        hz.h = 18 * S;
        hz.altitude = hz.baseAlt = view.charH * (1.01 + Math.random() * 0.12);
        hz.angle = (Math.random() - 0.5) * 0.07;
        hz.speedMul = 1.2;
    } else {
        hz.w = Math.round(view.charH * (type === "barrel" ? 0.42 : 0.48));
        hz.h = Math.round(view.charH * (type === "barrel" ? 0.42 : 0.30));
    }
    hazards.push(hz);
    return hz;
}

function addCoin(cx, height) {
    coins.push({ x: cx, h: height, phase: rand(0, 6.28) });
}

function spawnPattern() {
    const S = view.S;
    const pattern = createObstaclePattern();
    const spawnX = view.w + 180;
    let extent = 0;
    let firstRock = null;

    for (const { type, offset, ...opts } of pattern) {
        const hz = addHazard(type, spawnX + offset * S, opts);
        extent = Math.max(extent, offset * S + hz.w);
        if (type === "rock" && !firstRock) firstRock = hz;
    }

    if (firstRock && Math.random() < 0.65) {
        const cp = COIN_PATTERNS[Math.floor(Math.random() * COIN_PATTERNS.length)];
        const cx = firstRock.x + firstRock.w / 2;
        for (const [ox, h] of cp) addCoin(cx + ox * S, h * S);
    }

    // Sesekali munculkan item tambahan: hati atau gelembung pelindung.
    if (Math.random() < 0.22) {
        powerUps.push({
            type: Math.random() < 0.55 ? "heart" : "shield",
            x: spawnX + extent + 150 * S,
            h: (95 + Math.random() * 75) * S,
            phase: rand(0, 6.28),
            size: 25 * S
        });
    }

    G.spawnGap = extent + (580 + Math.random() * 260) * S;
}

/* ---------------------------------------------------------------------
   KOLISI
--------------------------------------------------------------------- */
const overlaps = (a, b) =>
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

function playerRect() {
    const cx = view.charX + P.offX;
    const hw = view.charH * 0.15;
    const feet = view.groundY - P.y;
    return {
        left: cx - hw, right: cx + hw,
        top: feet - view.charH * 0.84, bottom: feet - view.charH * 0.05
    };
}

function hazardRect(hz) {
    const g = view.groundY;
    if (hz.type === "rock") {
        return { left: hz.x + hz.w * 0.2, right: hz.x + hz.w * 0.8, top: g - hz.h * 0.82, bottom: g - hz.h * 0.05 };
    }
    if (hz.type === "bomb") {
        return {
            left: hz.x + hz.w * 0.18, right: hz.x + hz.w * 0.82,
            top: g - hz.altitude - hz.h * 0.82, bottom: g - hz.altitude - hz.h * 0.12
        };
    }
    if (hz.type === "spike" || hz.type === "barrel") {
        return {
            left: hz.x + hz.w * 0.12, right: hz.x + hz.w * 0.88,
            top: g - hz.h * 0.9, bottom: g - hz.h * 0.05
        };
    }
    return {
        left: hz.x + hz.w * 0.16, right: hz.x + hz.w * 0.9,
        top: g - hz.altitude - hz.h * 0.5, bottom: g - hz.altitude + hz.h * 0.5
    };
}

/* ---------------------------------------------------------------------
   HUD
--------------------------------------------------------------------- */
function bump(el) {
    if (el.animate) {
        el.animate(
            [{ transform: "scale(1)" }, { transform: "scale(1.3)" }, { transform: "scale(1)" }],
            { duration: 240, easing: "ease-out" }
        );
    }
}
function updateHealthDisplay(animateIndex = -1) {
    healthCountEl.textContent = `${G.lives}/${CFG.lives}`;
    healthDisplay.setAttribute("aria-label", `Nyawa ${G.lives} dari ${CFG.lives}`);
    heartEls.forEach((h, i) => h.classList.toggle("is-lost", i >= G.lives));
    if (animateIndex >= 0 && heartEls[animateIndex] && heartEls[animateIndex].animate) {
        heartEls[animateIndex].animate(
            [{ transform: "scale(1.5) rotate(-12deg)" }, { transform: "scale(0.82) rotate(0)" }],
            { duration: 320, easing: "ease-out" }
        );
    }
}
function showLevelNotice(text) {
    levelNotice.textContent = text;
    levelNotice.classList.remove("is-visible");
    void levelNotice.offsetWidth;
    levelNotice.classList.add("is-visible");
}

/* ---------------------------------------------------------------------
   AKSI PEMAIN
--------------------------------------------------------------------- */
function doJump() {
    P.air = true;
    P.y = 0.01;
    P.vy = CFG.jumpVelocity * view.S;
    P.jumpsUsed = 1;
    P.squash = -0.7;             // meregang saat lepas landas
    P.squashV = 0;
    dust(view.charX, view.groundY, 6, 0.9);
    playJump();
}

/* Lompat kedua di udara: dorongan baru + putaran salto */
function doAirJump() {
    P.jumpsUsed = 2;
    P.vy = CFG.jumpVelocity * view.S * 0.92;
    P.squash = -0.6;
    P.squashV = 0;
    P.flipT = 0;
    const fx = view.charX + P.offX;
    const fy = view.groundY - P.y;
    ring(fx, fy, [170, 235, 255], 34, 0.35);
    sparkle(fx, fy, 8, [190, 240, 255]);
    playJump();
}

function pressJump() {
    if (G.state === "ready") { startGame(); return; }
    if (G.state === "paused") { setPaused(false); return; }
    if (G.state !== "running") return;
    P.held = true;
    if (!P.air) doJump();
    else if (P.jumpsUsed < 2) doAirJump();
    else P.buffer = CFG.jumpBuffer;
}
function releaseJump() { P.held = false; }

function takeDamage(hz) {
    if (G.time < G.invUntil || G.lives <= 0) return;

    // Gelembung melindungi Zoro dari satu kali tabrakan.
    if (G.shieldUntil > G.time) {
        G.shieldUntil = 0;
        G.invUntil = G.time + 0.65;
        const hx = hz.x + hz.w / 2;
        const hy = view.groundY - hz.altitude - hz.h / 2;
        ring(view.charX, view.groundY - view.charH * 0.5, [100, 210, 255], 75, 0.7);
        sparkle(view.charX, view.groundY - view.charH * 0.5, 18, [130, 225, 255]);
        floatText(view.charX, view.groundY - view.charH, "SHIELD!", [130, 225, 255]);
        G.shake = Math.max(G.shake, 4);
        return;
    }

    G.lives -= 1;
    G.invUntil = G.time + CFG.invincible;
    updateHealthDisplay(G.lives);
    playHit();

    const hx = hz.x + hz.w / 2;
    const hy = view.groundY - hz.altitude - hz.h / 2;
    ring(hx, hy, [255, 150, 60], 44, 0.45);
    sparkle(hx, hy, 14, [255, 170, 70]);
    G.shake = Math.max(G.shake, G.lives === 0 ? 16 : 9);
    G.flash = 1;
    G.hitStop = 0.07;

    if (G.lives === 0) startDying();
}

function startDying() {
    G.state = "dying";
    G.dyingT = 0;
    P.held = false;
    P.air = true;
    P.vy = 560 * view.S;
    P.vx = -170 * view.S;
    P.squash = 0.5;
    sfxDelay(playOver, 350);
}
const sfxDelay = (fn, ms) => setTimeout(fn, ms);

function finishGame() {
    G.state = "gameover";
    const score = Math.floor(G.distance);
    prevBest = bestScore;
    const isNew = score > bestScore;
    if (isNew) {
        bestScore = score;
        try { localStorage.setItem("zoroRunBestScore", String(bestScore)); } catch (e) { /* abaikan */ }
    }
    finalScoreEl.textContent = score.toLocaleString("id-ID");
    bankCoins += G.coins;
    try { localStorage.setItem("zoroRunTotalCoins", String(bankCoins)); } catch (e) { /* abaikan */ }
    finalCoinEl.textContent = String(G.coins);
    finalBankEl.textContent = bankCoins.toLocaleString("id-ID");
    bankMenuEl.textContent = bankCoins.toLocaleString("id-ID");
    finalLevelEl.textContent = String(G.level);
    bestOverEl.textContent = bestScore.toLocaleString("id-ID");
    bestMenuEl.textContent = bestScore.toLocaleString("id-ID");
    newBestEl.hidden = !isNew;
    G.overAt = performance.now();
    gameOverPanel.hidden = false;
}

/* ---------------------------------------------------------------------
   SIKLUS GAME
--------------------------------------------------------------------- */
function resetRun() {
    hazards.length = 0;
    coins.length = 0;
    powerUps.length = 0;
    particles.length = 0;
    streaks.length = 0;

    G.time = 0; G.distance = 0; G.coins = 0; G.lives = CFG.lives; G.level = 1;
    G.scrollX = 0; G.bgScroll = 0; G.spawnGap = 0;
    G.invUntil = 0; G.shieldUntil = 0; G.shake = 0; G.flash = 0; G.hitStop = 0; G.dyingT = 0;
    G.levelNoticeUntil = 0;
    G.seasonShown = -1;
    G.recordShown = false;
    G.speed = idleSpeed();

    Object.assign(P, {
        y: 0, vy: 0, air: false, held: false, buffer: 0,
        squash: 0, squashV: 0, rot: 0, offX: 0, offY: 0, vx: 0, dustT: 0, jumpsUsed: 0, flipT: -1
    });

    scoreEl.textContent = "0";
    coinEl.textContent = "0";
    levelEl.textContent = "1";
    bestStat.classList.remove("is-record");
    bestHud.textContent = bestScore.toLocaleString("id-ID");
    levelNotice.textContent = "";
    levelNotice.classList.remove("is-visible");
    updateHealthDisplay();
    gameOverPanel.hidden = true;
    pauseScreen.hidden = true;
    G.state = "running";
}

function startGame() {
    if (G.state !== "ready") return;
    audioInit();
    startScreen.classList.add("is-leaving");
    setTimeout(() => { startScreen.hidden = true; startScreen.classList.remove("is-leaving"); }, 380);
    resetRun();
    gameMusic();
    spawnPattern();
}

function retry() {
    if (G.state !== "gameover") return;
    audioInit();
    G.state = "fading";
    const restart = () => { resetRun(); gameMusic(); spawnPattern(); };
    if (fadeEl.animate) {
        fadeEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: "forwards" }).finished
            .then(() => {
                gameOverPanel.hidden = true;
                restart();
                fadeEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, fill: "forwards" });
            });
    } else {
        restart();
    }
}

function backToMainMenu() {
    // Hentikan game dan semua audio sebelum menampilkan menu awal.
    stopAllAudio();
    G.state = "ready";
    G.speed = idleSpeed();
    G.distance = 0;
    G.shake = 0;
    P.held = false;
    P.air = false;
    P.y = 0;
    P.offX = 0;
    P.rot = 0;
    P.flipT = -1;
    pauseScreen.hidden = true;
    gameOverPanel.hidden = true;
    startScreen.hidden = false;
    startScreen.classList.remove("is-leaving");
    if (typeof render === "function") render();
    menuMusic();
}

function setPaused(paused) {
    if (paused && G.state === "running") {
        G.state = "paused";
        pauseScreen.hidden = false;
        P.held = false;
        stopAudio("full");
    } else if (!paused && G.state === "paused") {
        G.state = "running";
        pauseScreen.hidden = true;
        lastTs = 0;
        gameMusic();
    }
}

/* ---------------------------------------------------------------------
   UPDATE
--------------------------------------------------------------------- */
function updateScene() {
    const n = Math.max(1, bgImages.length);
    const d = G.distance;
    const prog = (d % CFG.bgChangeDistance) / CFG.bgChangeDistance;
    const a = Math.floor(d / CFG.bgChangeDistance) % n;
    let t = 0;
    if (prog > CFG.bgTransitionStart) {
        const x = (prog - CFG.bgTransitionStart) / (1 - CFG.bgTransitionStart);
        t = x * x * (3 - 2 * x);
    }
    scene = { a, b: (a + 1) % n, t };
}

function advanceAnimation(dt) {
    P.animT += dt * (G.speed / baseSpeedPx());
}

/* Satu langkah fisika kecil (≤ 1/120 dtk) -> tabrakan akurat walau FPS rendah */
function simulate(dt) {
    const S = view.S;
    const g0 = CFG.gravity * S;

    if (P.air) {
        let g = g0;
        if (P.vy > 0) g *= P.held ? CFG.holdGravity : CFG.cutGravity;
        else g *= CFG.fallGravity;
        P.y += P.vy * dt - 0.5 * g * dt * dt;
        P.vy -= g * dt;

        if (P.y <= 0) {
            const impact = clamp(-P.vy / (CFG.jumpVelocity * S), 0.3, 1.1);
            P.y = 0; P.vy = 0; P.air = false;
            P.jumpsUsed = 0; P.flipT = -1;
            P.squash = impact * 0.75;
            P.squashV = 0;
            dust(view.charX, view.groundY, 8, 1.1);
            if (P.buffer > 0) { P.buffer = 0; doJump(); }
        }
    }
    if (P.buffer > 0) P.buffer -= dt;

    if (P.flipT >= 0) { P.flipT += dt / CFG.flipDuration; if (P.flipT >= 1) P.flipT = -1; }

    // pegas squash & stretch
    P.squashV += (-220 * P.squash - 16 * P.squashV) * dt;
    P.squash += P.squashV * dt;

    // miring badan saat di udara
    const tilt = P.air ? clamp(-P.vy / (CFG.jumpVelocity * S) * 0.14, -0.1, 0.17) : 0;
    P.rot = damp(P.rot, tilt, 14, dt);

    const speed = G.speed;
    const pr = playerRect();

    for (let i = hazards.length - 1; i >= 0; i--) {
        const hz = hazards[i];
        hz.x -= speed * hz.speedMul * dt;
        if (hz.type === "bomb" && hz.baseAlt > 0) {
            hz.altitude = hz.baseAlt + Math.sin(G.clock * 4 + hz.phase) * 5 * S;
        }

        if (overlaps(pr, hazardRect(hz))) {
            takeDamage(hz);
            if (G.state !== "running") return;
        }
        if (!hz.passed && hz.x + hz.w < pr.left) {
            hz.passed = true;
            if (hz.type === "bomb") sparkle(hz.x + hz.w / 2, view.groundY - hz.altitude - hz.h / 2, 5, [255, 210, 90]);
        }
        if (hz.x + hz.w < -40) hazards.splice(i, 1);
    }

    const r = coinRadius();
    for (let i = coins.length - 1; i >= 0; i--) {
        const c = coins[i];
        c.x -= speed * dt;

        // magnet halus: koin dekat Zoro tertarik ke arahnya
        const pcx = view.charX + P.offX;
        const pcy = view.groundY - P.y - view.charH * 0.45;
        const ccy = view.groundY - c.h - r;
        const mdx = pcx - c.x, mdy = pcy - ccy;
        const md = Math.hypot(mdx, mdy);
        const mr = 120 * S;
        if (md < mr && md > 1) {
            const pull = (260 + 900 * (1 - md / mr)) * S * dt;
            c.x += (mdx / md) * pull;
            c.h = Math.max(0, c.h - (mdy / md) * pull);
        }
        const cy = view.groundY - c.h - r;
        const box = { left: c.x - r, right: c.x + r, top: cy - r, bottom: cy + r };
        if (overlaps(pr, box)) {
            G.coins += 1;
            coinEl.textContent = String(G.coins);
            flyCoin(c.x, cy);
            sparkle(c.x, cy, 9);
            floatText(c.x, cy - 10, "+1");
            playCoin();
            coins.splice(i, 1);
        } else if (c.x < -r * 2) {
            coins.splice(i, 1);
        }
    }

    // Periksa apakah Zoro mengambil hati atau gelembung pelindung.
    for (let i = powerUps.length - 1; i >= 0; i--) {
        const item = powerUps[i];
        item.x -= speed * dt;
        const bob = Math.sin(G.clock * 3.5 + item.phase) * 5;
        const size = item.size;
        const itemY = view.groundY - item.h - bob;
        const box = {
            left: item.x - size * 0.55, right: item.x + size * 0.55,
            top: itemY - size * 0.55, bottom: itemY + size * 0.55
        };

        if (overlaps(pr, box)) {
            if (item.type === "heart") {
                if (G.lives < CFG.lives) {
                    G.lives = Math.min(CFG.lives, G.lives + 1);
                    updateHealthDisplay(G.lives - 1);
                    floatText(item.x, itemY - 18, "+1 NYAWA", [255, 110, 155]);
                    sparkle(item.x, itemY, 14, [255, 100, 150]);
                } else {
                    floatText(item.x, itemY - 18, "NYAWA PENUH", [255, 190, 210]);
                }
            } else {
                G.shieldUntil = G.time + 8;
                floatText(item.x, itemY - 18, "PELINDUNG AKTIF", [120, 220, 255]);
                ring(item.x, itemY, [100, 210, 255], 48, 0.65);
                sparkle(item.x, itemY, 12, [130, 225, 255]);
            }
            powerUps.splice(i, 1);
        } else if (item.x < -size * 2) {
            powerUps.splice(i, 1);
        }
    }
}

function updateRunning(dt) {
    if (G.hitStop > 0) { G.hitStop -= dt; return; }   // "hit-stop": jeda singkat saat kena

    G.time += dt;
    G.distance += dt * 50;

    G.speed = damp(G.speed, targetSpeed(), 1.7, dt);
    G.scrollX += G.speed * dt;
    G.bgScroll += (16 * view.S + G.speed * 0.06) * dt;

    const score = Math.floor(G.distance);
    if (scoreEl.textContent !== String(score)) scoreEl.textContent = String(score);

    const nextLevel = levelForScore(score);
    if (nextLevel > G.level) {
        G.level = nextLevel;
        levelEl.textContent = String(G.level);
        showLevelNotice(`LEVEL ${G.level}!`);
        G.levelNoticeUntil = G.time + 1.4;
        G.flash = 0.35;
        ring(view.charX, view.groundY - view.charH / 2, [255, 230, 110], 60, 0.6);
        playLevel();
    }

    // rekor baru & HUD best score
    if (score > bestScore) {
        bestHud.textContent = score.toLocaleString("id-ID");
        if (!bestStat.classList.contains("is-record")) bestStat.classList.add("is-record");
        if (!G.recordShown && bestScore > 0) {
            G.recordShown = true;
            floatText(view.charX, view.groundY - view.charH - 18, "NEW BEST!", [255, 225, 110]);
            ring(view.charX, view.groundY - view.charH / 2, [255, 225, 110], 50, 0.55);
            sparkle(view.charX, view.groundY - view.charH, 14);
            playRecord();
        }
    }

    advanceAnimation(dt);

    // debu saat berlari
    if (!P.air) {
        P.dustT -= dt;
        if (P.dustT <= 0) {
            P.dustT = 0.075;
            dust(view.charX - view.charW * 0.25, view.groundY, 1, 0.6);
        }
    }

    let remaining = dt;
    while (remaining > 1e-6 && G.state === "running") {
        const step = Math.min(remaining, 1 / 120);
        remaining -= step;
        simulate(step);
    }
    if (G.state !== "running") return;

    G.spawnGap -= G.speed * dt;
    if (G.spawnGap <= 0) spawnPattern();
}

function updateDying(dt) {
    G.dyingT += dt;
    const slow = G.dyingT < 0.12 ? 0.25 : 1;          // slow-motion sekejap
    const d = dt * slow;

    G.speed = damp(G.speed, 0, 3.2, d);
    G.scrollX += G.speed * d;
    G.bgScroll += G.speed * 0.06 * d;

    const g = CFG.gravity * view.S * 0.9;
    P.vy -= g * d;
    P.y += P.vy * d;
    P.offX += P.vx * d;
    P.vx = damp(P.vx, 0, 2, d);
    if (P.y <= 0) {
        P.y = 0;
        if (P.vy < -160) { P.vy = -P.vy * 0.3; dust(view.charX + P.offX, view.groundY, 6, 1); }
        else P.vy = 0;
    }
    P.rot = damp(P.rot, -1.35, 4, d);
    P.squashV += (-220 * P.squash - 16 * P.squashV) * d;
    P.squash += P.squashV * d;

    for (const hz of hazards) hz.x -= G.speed * hz.speedMul * d;
    for (const c of coins) c.x -= G.speed * d;

    if (G.dyingT > 1.1) finishGame();
}

function update(dt) {
    G.clock += dt;
    G.shake = Math.max(0, G.shake - dt * 38);
    G.flash = Math.max(0, G.flash - dt * 2.6);

    switch (G.state) {
        case "ready":
            G.speed = damp(G.speed, idleSpeed(), 3, dt);
            G.scrollX += G.speed * dt;
            G.bgScroll += (16 * view.S + G.speed * 0.06) * dt;
            advanceAnimation(dt);
            break;
        case "running":
            updateRunning(dt);
            break;
        case "dying":
            updateDying(dt);
            break;
        case "gameover":
        case "fading":
            G.speed = damp(G.speed, 0, 3, dt);
            G.scrollX += G.speed * dt;
            break;
        default:
            break;
    }

    if (G.state !== "paused") {
        updateParticles(dt);
        updateAmbient(dt);
        updateWeather(dt);
    }
    updateScene();

    const se = currentSeason();
    if (se !== G.seasonShown) {
        const first = G.seasonShown < 0;
        G.seasonShown = se;
        seasonName.textContent = `${SEASONS[se].icon} ${SEASONS[se].name}`;
        if (!first && G.state === "running") showLevelNotice(`${SEASONS[se].icon} ${SEASONS[se].name}`);
    }
}

/* ---------------------------------------------------------------------
   RENDER
--------------------------------------------------------------------- */
function drawBackgroundScene(index, alpha) {
    const tile = bgTiles[index];
    if (!tile || alpha <= 0) return;

    const { w, h, dpr } = view;
    const scale = Math.max(h / tile.height, w / tile.width);
    const tw = Math.ceil(tile.width * scale);
    const th = tile.height * scale;
    const offset = ((G.bgScroll % tw) + tw) % tw;
    const snap = (v) => Math.round(v * dpr) / dpr;          // snap ke piksel -> tanpa garis/jitter

    bgCtx.globalAlpha = alpha;
    for (let x = -snap(offset); x < w; x += tw) {
        bgCtx.drawImage(tile, snap(x), snap((h - th) / 2), tw + 1, th);
    }
    bgCtx.globalAlpha = 1;
}

function renderBackground() {
    const { w, h } = view;
    bgCtx.imageSmoothingEnabled = true;
    bgCtx.imageSmoothingQuality = "high";

    if (!bgTiles.length) {
        const g = bgCtx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, "#75c4e6");
        g.addColorStop(1, "#a5dcf2");
        bgCtx.fillStyle = g;
        bgCtx.fillRect(0, 0, w, h);
        return;
    }
    bgCtx.fillStyle = "#101820";
    bgCtx.fillRect(0, 0, w, h);
    drawBackgroundScene(scene.a, 1);
    if (scene.t > 0) drawBackgroundScene(scene.b, scene.t);
}

function drawAmbient() {
    const th = mixRgb(GROUND_THEMES[scene.a % 4].accent, GROUND_THEMES[scene.b % 4].accent, scene.t);
    ctx.save();
    ctx.fillStyle = rgb(th, 0.5);
    for (const m of motes) {
        ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(m.phase * 1.7));
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.size, 0, 6.2832);
        ctx.fill();
    }
    ctx.restore();

    if (streaks.length) {
        ctx.save();
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (const s of streaks) {
            ctx.moveTo(s.x, s.y);
            ctx.lineTo(s.x + s.len, s.y);
        }
        ctx.stroke();
        ctx.restore();
    }
}

function drawGround() {
    const { w, h, groundY } = view;
    const A = GROUND_THEMES[scene.a % 4];
    const B = GROUND_THEMES[scene.b % 4];
    const th = {
        top: mixRgb(A.top, B.top, scene.t), middle: mixRgb(A.middle, B.middle, scene.t),
        bottom: mixRgb(A.bottom, B.bottom, scene.t), detail: mixRgb(A.detail, B.detail, scene.t),
        accent: mixRgb(A.accent, B.accent, scene.t)
    };
    const kind = (scene.t > 0.5 ? scene.b : scene.a) % 4;     // 1 rumput, 2 pasir, selain itu kayu

    const grad = ctx.createLinearGradient(0, groundY, 0, h);
    grad.addColorStop(0, rgb(th.top));
    grad.addColorStop(0.35, rgb(th.middle));
    grad.addColorStop(1, rgb(th.bottom));

    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, groundY, w, h - groundY);

    ctx.fillStyle = rgb(th.accent);
    ctx.fillRect(0, groundY, w, 3);
    ctx.fillStyle = rgb(th.top);
    ctx.fillRect(0, groundY + 3, w, 5);

    const sx = G.scrollX;
    if (kind === 1) {
        const step = 24;
        const base = Math.floor(sx / step);
        const off = sx - base * step;
        ctx.strokeStyle = rgb(th.detail);
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        for (let k = -1, x = -off - step; x < w + step; k++, x += step) {
            const idx = base + k + 1;
            const x0 = x + hash(idx) * 10;
            const hh = 5 + hash(idx + 9) * 5;
            const sway = Math.sin(G.clock * 2.2 + idx) * 1.6;
            ctx.moveTo(x0, groundY + 3);
            ctx.quadraticCurveTo(x0 - 1, groundY - hh * 0.5, x0 - 4 + sway, groundY - hh);
        }
        ctx.stroke();
    } else if (kind === 2) {
        const step = 35;
        const base = Math.floor(sx / step);
        const off = sx - base * step;
        ctx.fillStyle = rgb(th.detail);
        for (let k = 0, x = -off - step; x < w + step; k++, x += step) {
            const idx = base + k;
            const y = groundY + 18 + hash(idx) * 30;
            ctx.beginPath();
            ctx.arc(x + hash(idx + 3) * 20, y, 1.6 + hash(idx + 7) * 1.8, 0, 6.2832);
            ctx.fill();
        }
    } else {
        ctx.strokeStyle = rgb(th.detail, 0.9);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let y = groundY + 18; y < h; y += 24) {
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
        }
        const step = 100;
        const off = sx % step;
        for (let x = -off; x < w + step; x += step) {
            ctx.moveTo(x, groundY);
            ctx.lineTo(x, h);
        }
        ctx.stroke();
    }

    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(0, groundY + 8, w, 5);
    ctx.restore();
}

function drawCoins() {
    if (!coinFace) return;
    const r = coinRadius();
    const size = coinFace.size;
    for (const c of coins) {
        if (c.x < -r * 3 || c.x > view.w + r * 3) continue;
        const cy = view.groundY - c.h - r + Math.sin(G.clock * 3 + c.phase) * 2;   // melayang halus
        const turn = G.clock * 4.2 + c.phase;
        const sx = Math.max(0.12, Math.abs(Math.cos(turn)));

        ctx.save();
        ctx.translate(c.x, cy);

        // glow lembut
        const glow = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 2);
        glow.addColorStop(0, "rgba(255,214,70,0.35)");
        glow.addColorStop(1, "rgba(255,214,70,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, r * 2, 0, 6.2832);
        ctx.fill();

        // ketebalan koin (sisi) saat berputar
        const thick = r * 0.22 * (1 - sx) + 1;
        ctx.fillStyle = "#a76508";
        ctx.beginPath();
        ctx.ellipse(0, 0, r * sx + thick, r, 0, 0, 6.2832);
        ctx.fill();
        ctx.fillStyle = "#e0951a";
        ctx.beginPath();
        ctx.ellipse(0, 0, r * sx + thick * 0.5, r * 0.97, 0, 0, 6.2832);
        ctx.fill();

        // wajah koin
        ctx.save();
        ctx.scale(sx, 1);
        ctx.drawImage(coinFace.canvas, -r, -r, size, size);

        // kilau yang menyapu permukaan
        if (sx > 0.35) {
            ctx.beginPath();
            ctx.arc(0, 0, r * 0.88, 0, 6.2832);
            ctx.clip();
            const pos = ((G.clock * 0.7 + c.phase) % 2.4) - 0.7;      // -0.7 .. 1.7
            const bx = (pos * 2 - 1) * r * 1.6;
            const band = ctx.createLinearGradient(bx - r * 0.5, -r, bx + r * 0.5, r);
            band.addColorStop(0, "rgba(255,255,255,0)");
            band.addColorStop(0.5, "rgba(255,255,255,0.55)");
            band.addColorStop(1, "rgba(255,255,255,0)");
            ctx.fillStyle = band;
            ctx.fillRect(-r, -r, r * 2, r * 2);
        }
        ctx.restore();

        // kerlip bintang kecil
        const tw = Math.sin(G.clock * 3.2 + c.phase * 2);
        if (tw > 0.7) {
            const a = (tw - 0.7) / 0.3;
            const sz = r * (0.45 + 0.35 * a);
            ctx.translate(r * 0.7, -r * 0.75);
            ctx.fillStyle = `rgba(255,255,235,${a})`;
            ctx.beginPath();
            ctx.moveTo(0, -sz); ctx.lineTo(sz * 0.18, -sz * 0.18); ctx.lineTo(sz, 0);
            ctx.lineTo(sz * 0.18, sz * 0.18); ctx.lineTo(0, sz); ctx.lineTo(-sz * 0.18, sz * 0.18);
            ctx.lineTo(-sz, 0); ctx.lineTo(-sz * 0.18, -sz * 0.18);
            ctx.closePath();
            ctx.fill();
        }
        ctx.restore();
    }
}

function drawPowerUps() {
    for (const item of powerUps) {
        if (item.x < -60 || item.x > view.w + 60) continue;

        const y = view.groundY - item.h + Math.sin(G.clock * 3.5 + item.phase) * 5;
        const size = item.size;
        const isHeart = item.type === "heart";
        const symbol = isHeart ? "❤️" : "🫧";
        const glow = isHeart ? "#ff174f" : "#00d9ff";

        ctx.save();
        ctx.translate(item.x, y);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = `bold ${size * 1.9}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;

        // Cahaya terang dan outline gelap membuat item mudah terlihat di semua background.
        ctx.shadowColor = glow;
        ctx.shadowBlur = 24;
        ctx.lineWidth = Math.max(2, size * 0.12);
        ctx.strokeStyle = "rgba(5, 15, 35, 0.95)";
        ctx.strokeText(symbol, 0, 0);
        ctx.fillText(symbol, 0, 0);

        // Kilau kecil agar item power-up lebih mudah dikenali saat bergerak.
        ctx.shadowBlur = 10;
        ctx.fillStyle = "#ffffff";
        ctx.font = `bold ${Math.max(8, size * 0.34)}px Arial`;
        ctx.fillText("✦", size * 0.48, -size * 0.42);
        ctx.restore();
    }
}

function drawBomb(hz) {
    const cx = hz.x + hz.w / 2;
    const cy = view.groundY - hz.altitude - hz.h / 2;
    const r = hz.w * 0.42;
    const flick = 0.6 + 0.4 * Math.sin(G.clock * 28 + hz.phase);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.sin(G.clock * 3 + hz.phase) * 0.08);

    // bayangan merah berdenyut
    ctx.globalAlpha = 0.18 + 0.12 * flick;
    ctx.fillStyle = "#ff5a3c";
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.5, 0, 6.2832);
    ctx.fill();
    ctx.globalAlpha = 1;

    const gr = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r);
    gr.addColorStop(0, "#777");
    gr.addColorStop(0.42, "#292d35");
    gr.addColorStop(1, "#080a0e");
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 6.2832);
    ctx.fill();

    ctx.strokeStyle = "#b8bec7";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(r * 0.4, -r * 0.7);
    ctx.quadraticCurveTo(r * 0.95, -r * 1.35, r * 1.12, -r * 1.05);
    ctx.stroke();

    // percikan sumbu
    ctx.fillStyle = flick > 0.75 ? "#fff3b0" : "#ffc84a";
    ctx.beginPath();
    ctx.arc(r * 1.12, -r * 1.05, 2.5 + flick * 2.2, 0, 6.2832);
    ctx.fill();
    ctx.restore();
}

function drawArrow(hz) {
    const cy = view.groundY - hz.altitude - hz.h / 2;
    ctx.save();
    ctx.translate(hz.x + hz.w, cy);
    ctx.rotate(hz.angle);

    // jejak angin di belakang anak panah
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
        const y = (i - 1) * 6;
        ctx.moveTo(-hz.w + 20, y);
        ctx.lineTo(-hz.w + 46 + i * 10, y);
    }
    ctx.stroke();

    ctx.fillStyle = "#f0d7a2";
    ctx.strokeStyle = "#542f20";
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(-hz.w, 0);
    ctx.lineTo(-hz.w + 13, -7);
    ctx.lineTo(-hz.w + 11, -2);
    ctx.lineTo(0, -2);
    ctx.lineTo(0, 2);
    ctx.lineTo(-hz.w + 11, 2);
    ctx.lineTo(-hz.w + 13, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
}

function drawHazards() {
    for (const hz of hazards) {
        if (hz.x > view.w + 120 || hz.x + hz.w < -60) continue;
        if (hz.type === "rock") {
            const s = rockSprites[hz.variant];
            // bayangan kontak
            ctx.fillStyle = "rgba(0,0,0,0.22)";
            ctx.beginPath();
            ctx.ellipse(hz.x + hz.w / 2, view.groundY + 3, hz.w * 0.55, 4, 0, 0, 6.2832);
            ctx.fill();
            ctx.drawImage(s.canvas, hz.x, view.groundY - hz.h + 3, s.w, s.h);
        } else if (hz.type === "bomb") {
            drawBomb(hz);
        } else if (hz.type === "arrow") {
            drawArrow(hz);
        } else if (hz.type === "spike") {
            const x = hz.x, y = view.groundY, w = hz.w, h = hz.h;
            ctx.fillStyle = "#cbd5e1";
            ctx.strokeStyle = "#334155";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x, y); ctx.lineTo(x + w * 0.5, y - h); ctx.lineTo(x + w, y);
            ctx.closePath(); ctx.fill(); ctx.stroke();
            ctx.fillStyle = "rgba(255,255,255,.55)";
            ctx.beginPath(); ctx.moveTo(x + w * .5, y - h); ctx.lineTo(x + w * .62, y - h * .15); ctx.lineTo(x + w * .38, y - h * .15); ctx.fill();
        } else if (hz.type === "barrel") {
            const x = hz.x, y = view.groundY, w = hz.w, h = hz.h;
            ctx.fillStyle = "#8b4b24"; ctx.strokeStyle = "#3b2418"; ctx.lineWidth = 3;
            ctx.beginPath(); ctx.roundRect(x, y - h, w, h, 7); ctx.fill(); ctx.stroke();
            ctx.fillStyle = "#d5a253"; ctx.fillRect(x + 2, y - h * .72, w - 4, 5);
            ctx.fillRect(x + 2, y - h * .28, w - 4, 5);
            ctx.strokeStyle = "#f0c078"; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(x + w * .5, y - h + 4); ctx.lineTo(x + w * .5, y - 4); ctx.stroke();
        }
    }
}

function drawPlayer() {
    if (!sprites.length) return;

    // Lingkaran gelembung menandakan Zoro sedang terlindungi.
    if (G.shieldUntil > G.time) {
        const cx = view.charX + P.offX;
        const cy = view.groundY - P.y - view.charH * 0.48;
        const radius = view.charH * 0.62;
        const pulse = 1 + Math.sin(G.clock * 5) * 0.035;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(pulse, pulse);
        ctx.strokeStyle = "rgba(115,220,255,0.9)";
        ctx.lineWidth = 3;
        ctx.fillStyle = "rgba(90,195,255,0.12)";
        ctx.shadowColor = "#65dfff";
        ctx.shadowBlur = 20;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }
    const feetX = view.charX + P.offX;
    const feetY = view.groundY - P.y;
    const dying = G.state === "dying" || G.state === "gameover";

    // bayangan di tanah (mengecil saat melompat)
    const lift = clamp(P.y / (150 * view.S), 0, 1);
    ctx.save();
    ctx.globalAlpha = 0.38 - lift * 0.22;
    ctx.fillStyle = "#101010";
    ctx.beginPath();
    ctx.ellipse(feetX, view.groundY + 3, view.charW * (0.36 - lift * 0.12), 5 - lift * 2, 0, 0, 6.2832);
    ctx.fill();
    ctx.restore();

    // Pilih frame. Saat lari dan salto, frame tetap berganti agar gerak
    // tangan-kaki silang tidak membeku; saat lompat biasa gunakan pose lompat.
    let a, b = -1, blend = 0;
    if (dying || (P.air && P.flipT < 0)) {
        a = JUMP_FRAME;
    } else {
        const f = P.animT / CFG.runFrameTime;
        const phase = f - Math.floor(f);
        a = Math.floor(f) % sprites.length;
        b = (a + 1) % sprites.length;
        // Crossfade seimbang (alpha total tetap 1), bukan menumpuk dua frame.
        blend = smooth(0.08, 0.92, phase);
    }

    // kedip saat kebal (halus, bukan on/off)
    let alpha = 1;
    if (G.state === "running" && G.time < G.invUntil) {
        alpha = 0.62 + 0.3 * Math.sin(G.time * 32);
    }

    const sq = P.squash;
    ctx.save();
    ctx.translate(feetX, feetY);
    ctx.scale(1 + sq * 0.16, 1 - sq * 0.2);
    ctx.translate(0, -view.charH * 0.5);
    const flip = P.flipT >= 0 ? clamp(P.flipT, 0, 1) * 6.2832 : 0;
    ctx.rotate(P.rot + flip);
    ctx.translate(0, view.charH * 0.5);

    const draw = (s, al) => {
        ctx.globalAlpha = al;
        ctx.drawImage(s.canvas, -s.ax, -s.h, s.w, s.h);
    };
    if (b >= 0) {
        draw(sprites[a], alpha * (1 - blend));
        draw(sprites[b], alpha * blend);
    } else {
        draw(sprites[a], alpha);
    }
    ctx.restore();
}

function drawParticles() {
    for (const p of particles) {
        const k = clamp(p.life / p.max, 0, 1);       // 1 -> 0
        if (p.type === "dust") {
            ctx.fillStyle = rgb(p.col, 0.5 * k);
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * (1.6 - k * 0.6), 0, 6.2832);
            ctx.fill();
        } else if (p.type === "spark") {
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot + p.life * 10);
            ctx.fillStyle = rgb(p.col, k);
            ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
            ctx.restore();
        } else if (p.type === "ring") {
            const t = 1 - k;
            ctx.strokeStyle = rgb(p.col, k);
            ctx.lineWidth = Math.max(1, 5 * k);
            ctx.beginPath();
            ctx.arc(p.x, p.y, 8 + t * p.size, 0, 6.2832);
            ctx.stroke();
        } else if (p.type === "fly") {
            const t = 1 - k;
            const e = t * t * (3 - 2 * t);
            const x = lerp(p.sx, p.tx, e);
            const y = lerp(p.sy, p.ty, e) - Math.sin(t * Math.PI) * 50;
            const sz = p.size * (1 - t * 0.35);
            if (coinFace) ctx.drawImage(coinFace.canvas, x - sz / 2, y - sz / 2, sz, sz);
        } else if (p.type === "text") {
            ctx.save();
            ctx.globalAlpha = Math.min(1, k * 2);
            ctx.font = `${p.size}px Bungee, sans-serif`;
            ctx.textAlign = "center";
            ctx.lineWidth = 3;
            ctx.strokeStyle = "rgba(0,0,0,0.75)";
            ctx.strokeText(p.text, p.x, p.y);
            ctx.fillStyle = rgb(p.col);
            ctx.fillText(p.text, p.x, p.y);
            ctx.restore();
        }
    }
}

function render() {
    if (!view.w) return;
    renderBackground();

    ctx.clearRect(0, 0, view.w, view.h);
    if (!sprites.length) return;

    ctx.save();
    if (G.shake > 0.2 && !reduceMotion) {
        ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);
    }
    drawAmbient();
    drawWeather(false);
    drawGround();
    drawCoins();
    drawPowerUps();
    drawHazards();
    drawPlayer();
    drawParticles();
    drawWeather(true);
    ctx.restore();
    drawSeasonOverlay();

    if (G.flash > 0.01) {
        ctx.fillStyle = `rgba(255, 70, 50, ${G.flash * 0.28})`;
        ctx.fillRect(0, 0, view.w, view.h);
    }
}

/* ---------------------------------------------------------------------
   LOOP UTAMA
--------------------------------------------------------------------- */
let lastTs = 0;
function frame(ts) {
    requestAnimationFrame(frame);
    if (!lastTs) lastTs = ts;
    const dt = clamp((ts - lastTs) / 1000, 0, 0.05);
    lastTs = ts;

    if (G.state === "loading") return;
    if (G.state !== "paused") update(dt);
    else updateScene();
    render();
}

/* ---------------------------------------------------------------------
   INPUT
--------------------------------------------------------------------- */
const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

window.addEventListener("keydown", (e) => {
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        if (e.repeat) return;
        if (G.state === "gameover") {
            if (performance.now() - G.overAt > 500) retry();
            return;
        }
        pressJump();
    } else if (e.code === "Enter") {
        if (G.state === "ready") startGame();
        else if (G.state === "gameover" && performance.now() - G.overAt > 500) retry();
    } else if (e.code === "KeyP" || e.code === "Escape") {
        setPaused(G.state === "running");
    } else if (e.code === "KeyM") {
        toggleMute();
    }
});
window.addEventListener("keyup", (e) => {
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") releaseJump();
});

area.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    audioInit();
    pressJump();
});
window.addEventListener("pointerup", releaseJump);
window.addEventListener("pointercancel", releaseJump);

pauseScreen.addEventListener("pointerdown", (e) => {
    if (e.target.closest("#pause-menu-button")) return;
    setPaused(false);
});
pauseMenuButton.addEventListener("pointerdown", (e) => e.stopPropagation());
overMenuButton.addEventListener("pointerdown", (e) => e.stopPropagation());
pauseButton.addEventListener("click", () => { setPaused(G.state === "running"); pauseButton.blur(); });
pauseMenuButton.addEventListener("click", backToMainMenu);
overMenuButton.addEventListener("click", backToMainMenu);
muteButton.addEventListener("click", () => { audioInit(); toggleMute(); muteButton.blur(); });
startButton.addEventListener("click", startGame);
retryButton.addEventListener("click", retry);

window.addEventListener("resize", onResize);
window.addEventListener("orientationchange", () => {
    setTimeout(onResize, 120);
});
if ("ResizeObserver" in window) {
    const boardObserver = new ResizeObserver(() => onResize());
    boardObserver.observe(board);
}
document.addEventListener("visibilitychange", () => {
    if (document.hidden) setPaused(true);
    lastTs = 0;
});
window.addEventListener("blur", () => setPaused(true));

/* ---------------------------------------------------------------------
   MULAI
--------------------------------------------------------------------- */
requestAnimationFrame(frame);

loadAssets()
    .then(() => {
        if (!ctx) throw new Error("Browser ini tidak mendukung Canvas 2D.");
        layout();
        buildSprites();
        initAmbient();
        initWeather();
        loadingStatus.hidden = true;
        G.speed = idleSpeed();
        G.state = "ready";
        startScreen.hidden = false;
        audioInit();
        menuMusic();
        startButton.focus({ preventScroll: true });
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(render);
    })
    .catch((error) => {
        loadingStatus.textContent = `Game tidak dapat dimulai: ${error.message}`;
        loadingStatus.classList.add("is-error");
    });

})();
