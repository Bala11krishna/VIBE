/* ================= STATE & HELPERS ================= */
const $ = id => document.getElementById(id);
const DEFAULT_USER = "Bala11krishna";
const DEFAULT_REPOS = ["My-songs", "My-Songs-2"];

let ghToken = localStorage.getItem("vibe_gh_token") || "";
let ghUser = localStorage.getItem("vibe_gh_user") || DEFAULT_USER;
let ghRepos = JSON.parse(localStorage.getItem("vibe_gh_repos") || JSON.stringify(DEFAULT_REPOS))
  .map(r => r.trim().replace(/\s+/g, "-")).filter(Boolean);
let discoveredSongRepos = JSON.parse(localStorage.getItem("vibe_discovered_repos") || JSON.stringify(ghRepos));
let tokenLockPin = localStorage.getItem("vibe_token_pin") || "";

let allSongs = JSON.parse(localStorage.getItem("vibe_songs_cache") || "[]");
let songDetailsMap = JSON.parse(localStorage.getItem("vibe_song_details_map") || "{}");
let repoLyricsMap = JSON.parse(localStorage.getItem("vibe_repo_lyrics_map") || "{}");
let playlists = JSON.parse(localStorage.getItem("vibe_playlists") || '{"Favorites":[]}');
let activeTab = "home", activeRepoFilter = "ALL", activePlaylistFilter = null;
let selectedMenuSongId = null, editingDetailsSongId = null, targetLyricsUploadSong = null, selectedBatchFiles = [];

let currentIndex = -1, currentRawFallbackUrl = "";
var isVideoMode = false;
window.isVideoMode = false;
let isShuffle = false, shuffleHistory = new Set(), isRepeat = false;
let playbackSpeed = 1.0, audioBoostLevel = 1.0, is8DAudio = false, videoLocked = false, videoFitMode = "contain";
let d8SpeedVal = parseFloat(localStorage.getItem("vibe_8d_speed") || "2.0");
let d8DepthVal = parseFloat(localStorage.getItem("vibe_8d_depth") || "80");
let lyricsVisible = false, parsedLyrics = [], currentRawLyricsText = "", lyricsTimeOffset = 0;
let lastSearchResults = [], subtitleCues = [], sleepEndTime = 0, sleepInterval = null, lastTrackHue = -1;
let savedPipVideoTime = 0;
let activeExternalMediaUrl = "";

const audioEl = $("audioPlayer");
const videoEl = $("videoPlayer");
const nextPreloader = $("nextPreloader");
var activeMedia = audioEl;
window.activeMedia = activeMedia;
window.videoPlayer = videoEl;

const sanitizeRepoName = raw => raw.trim().replace(/\s+/g, "-").replace(/[^a-zA-Z0-9._-]/g, "");
const sameRepo = (a, b) => (a || "").toLowerCase() === (b || "").toLowerCase();
const ghHeaders = (json = false) => {
  const h = {};
  if (ghToken) h.Authorization = `token ${ghToken}`;
  if (json) h["Content-Type"] = "application/json";
  return h;
};

function getSongDetails(songObj) {
  if (!songObj) return null;
  const key = `${(songObj.repo || "").toLowerCase()}/${cleanSongDisplayName(songObj.fileName || songObj.name).toLowerCase()}`;
  return songDetailsMap[key] || songDetailsMap[songObj.id.toLowerCase()] || null;
}

function isUploadedFromSyncStudio(repoName, cleanTitle) {
  if (!repoName || !cleanTitle) return false;
  return localStorage.getItem(`vibe_studio_lrc_${repoName.toLowerCase()}_${cleanTitle.toLowerCase()}`) === "1";
}

function updatePlayingSongLycBadge(songObj) {
  const badge = $("playingSongLycBadge");
  if (!badge) return;
  if (!songObj) {
    badge.style.display = "none";
    return;
  }
  const base = cleanSongDisplayName(songObj.fileName || songObj.name);
  badge.style.display = isUploadedFromSyncStudio(songObj.repo, base) ? "inline-block" : "none";
}

function songHasLyricsFile(repoName, cleanTitle) {
  if (!repoName || !cleanTitle) return false;
  const key = `${repoName.toLowerCase()}/${cleanTitle.toLowerCase()}`;
  const localKey = `vibe_custom_lrc_${repoName.toLowerCase()}_${cleanTitle.toLowerCase()}`;
  return !!repoLyricsMap[key] || !!localStorage.getItem(localKey);
}

function cleanSongDisplayName(raw) {
  return (raw || "").replace(/\.[^/.]+$/, "").replace(/^\d{8,16}[\s_-]*/g, "")
    .replace(/\[.*?\]|\(.*?kbps.*?\)/gi, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

function showToast(msg) {
  const t = $("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), 2800);
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  bytes.forEach(b => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

function fileToBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result.split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

/* ================= NATIVE NOTIFICATION & LOCK SCREEN BRIDGE ================= */
function notifyNativePlaybackState(forcePlaying) {
  try {
    const titleEl = $("songTitle");
    const subEl = $("songSub");
    const title = (titleEl && titleEl.textContent && titleEl.textContent !== "No Song Selected")
      ? titleEl.textContent.trim()
      : "VIBE";
    const sub = (subEl && subEl.textContent) ? subEl.textContent.trim() : "VIBE Media Player";
    const playing = typeof forcePlaying === "boolean"
      ? forcePlaying
      : (!!activeMedia && !activeMedia.paused && !!activeMedia.src);

    if (window.AndroidVibe && typeof window.AndroidVibe.updatePlayback === "function") {
      window.AndroidVibe.updatePlayback(title, sub, playing);
    }
    if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title,
        artist: sub,
        album: "VIBE",
        artwork: [{ src: "logo.png", sizes: "512x512", type: "image/png" }]
      });
      navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    }
  } catch (e) {}
}

/* ================= ANDROID EDGE-SWIPE BACK NAVIGATION ================= */
window.handleNativeBack = function() {
  if (document.body.classList.contains("in-system-pip")) return true;
  if (document.querySelector(".modal-backdrop.open")) { closeAllModals(); return true; }
  if ($("videoBox") && $("videoBox").classList.contains("fullscreen-mode")) { toggleVideoFullscreen(); return true; }
  if ($("lyricsWrapper") && $("lyricsWrapper").classList.contains("immersive")) {
    $("lyricsWrapper").classList.remove("immersive");
    if ($("immersiveBtn")) $("immersiveBtn").classList.remove("on");
    return true;
  }
  if (activeTab !== "home") { switchTab("home", true); return true; }
  if (activeRepoFilter !== "ALL" || activePlaylistFilter) { setRepoFilter("ALL"); return true; }
  return false;
};
window.addEventListener("popstate", () => window.handleNativeBack());
function pushNavHistoryState(tag) { try { history.pushState({ vibeState: tag }, "", "#" + tag); } catch (e) {} }

/* ================= TOKEN-ONLY PIN LOCK & HIDE ================= */
function refreshTokenLockUI(forceLocked) {
  const locked = forceLocked !== undefined ? forceLocked : (!!tokenLockPin && !!ghToken);
  if ($("tokenUnlockedSection")) $("tokenUnlockedSection").style.display = locked ? "none" : "block";
  if ($("tokenLockedSection")) $("tokenLockedSection").style.display = locked ? "block" : "none";
  if (locked) {
    if ($("ghTokenInput")) $("ghTokenInput").value = "";
    if ($("tokenPinUnlockInput")) $("tokenPinUnlockInput").value = "";
  } else {
    if ($("ghTokenInput")) $("ghTokenInput").value = ghToken;
    if ($("tokenPinSetInput")) $("tokenPinSetInput").value = tokenLockPin;
  }
}

function lockAndHideToken() {
  const tok = $("ghTokenInput") ? $("ghTokenInput").value.trim() : "";
  const pin = $("tokenPinSetInput") ? $("tokenPinSetInput").value.trim() : "";
  if (!tok) return showToast("Paste GitHub Token first!");
  if (pin.length < 4) return showToast("Enter a PIN (min 4 digits)");
  ghToken = tok; tokenLockPin = pin;
  localStorage.setItem("vibe_gh_token", ghToken);
  localStorage.setItem("vibe_token_pin", tokenLockPin);
  refreshTokenLockUI(true);
  showToast("🔒 Token Locked & Hidden!");
  discoverSongRepos(true);
}

function unlockAndRevealToken() {
  if ($("tokenPinUnlockInput") && $("tokenPinUnlockInput").value.trim() === tokenLockPin) {
    refreshTokenLockUI(false);
    showToast("🔓 Token Unlocked!");
  } else showToast("❌ Wrong PIN");
}

/* ================= AUTO-DETECT SONGS-ONLY REPOSITORIES ================= */
function isSongRelatedRepo(r) {
  const name = (r.name || "").toLowerCase(), desc = (r.description || "").toLowerCase();
  if (name === "vibe" || name === "vibe-apk" || name === "dox" || name.endsWith("-apk") || name.endsWith(".github.io")) return false;
  return /song|music|audio|track|mp3|playlist|album|media|hit|telugu|hindi|vibe-songs/i.test(name + " " + desc)
    || ghRepos.some(x => sameRepo(x, r.name));
}

async function discoverSongRepos(feedback = false) {
  if (feedback && $("repoChecklistBox")) {
    $("repoChecklistBox").innerHTML = `<div style="color:var(--accent);font-size:12px;text-align:center;padding:10px;">⏳ Scanning GitHub...</div>`;
  }
  const url = ghToken
    ? `https://api.github.com/user/repos?per_page=100&sort=updated&t=${Date.now()}`
    : `https://api.github.com/users/${ghUser}/repos?per_page=100&sort=updated&t=${Date.now()}`;
  try {
    const res = await fetch(url, { headers: ghHeaders(), cache: "no-store" });
    if (res.ok) {
      const list = (await res.json()).filter(r => !r.owner || sameRepo(r.owner.login, ghUser)).filter(isSongRelatedRepo).map(r => r.name);
      if (list.length > 0) {
        discoveredSongRepos = list;
        localStorage.setItem("vibe_discovered_repos", JSON.stringify(list));
        ghRepos = ghRepos.map(sel => discoveredSongRepos.find(d => sameRepo(d, sel)) || sel);
        localStorage.setItem("vibe_gh_repos", JSON.stringify(ghRepos));
      }
    }
  } catch (e) {}
  renderRepoChecklist();
  if (feedback) showToast(`Found ${discoveredSongRepos.length} song repositories`);
}

function renderRepoChecklist() {
  if (!$("repoChecklistBox")) return;
  const union = [...discoveredSongRepos];
  ghRepos.forEach(r => { if (!union.some(u => sameRepo(u, r))) union.push(r); });
  if (!union.length) {
    $("repoChecklistBox").innerHTML = `<div style="color:var(--muted);font-size:12px;text-align:center;padding:10px;">No song repositories found. Create one below!</div>`;
    return;
  }
  $("repoChecklistBox").innerHTML = union.map(repo => {
    const checked = ghRepos.some(r => sameRepo(r, repo)) ? "checked" : "";
    const cnt = allSongs.filter(s => sameRepo(s.repo, repo)).length;
    return `<label class="repo-check-row"><div style="display:flex;align-items:center;gap:10px;"><input type="checkbox" class="repo-cb" value="${repo}" ${checked}/><span>📁 ${repo}</span></div><span style="font-size:11px;color:var(--muted);">${cnt > 0 ? cnt + " songs" : "Ready"}</span></label>`;
  }).join("");
}

function toggleSelectAllRepos() {
  const boxes = Array.from(document.querySelectorAll(".repo-cb"));
  const allOn = boxes.every(b => b.checked);
  boxes.forEach(b => (b.checked = !allOn));
}

async function saveSelectedReposAndSync() {
  if ($("tokenUnlockedSection") && $("tokenUnlockedSection").style.display !== "none" && $("ghTokenInput")) {
    const val = $("ghTokenInput").value.trim();
    if (val) { ghToken = val; localStorage.setItem("vibe_gh_token", ghToken); }
  }
  if ($("ghUserInput")) {
    ghUser = $("ghUserInput").value.trim() || DEFAULT_USER;
    localStorage.setItem("vibe_gh_user", ghUser);
  }
  const checked = Array.from(document.querySelectorAll(".repo-cb:checked")).map(cb => cb.value);
  if (!checked.length) return showToast("Select at least 1 repository!");
  ghRepos = checked;
  localStorage.setItem("vibe_gh_repos", JSON.stringify(ghRepos));
  closeAllModals();
  showToast(`Syncing ${ghRepos.length} repositories...`);
  await syncAllRepositories();
  showToast(`✅ Synced ${allSongs.length} songs!`);
}

/* ================= LOGO, COUPLED 8D & DOTTED RING + FLOATING NOTES ================= */
function getCurrentAccentColor() {
  const val = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  return val || "#00e676";
}

function applySavedLogo() {
  const customSrc = localStorage.getItem("vibe_custom_logo");
  const fixedLogoSrc = customSrc || "logo.png";
  const accentCol = getCurrentAccentColor();

  ["headerLogoImg", "miniPlayerThumb", "discLogoImg"].forEach(id => {
    const el = $(id);
    if (el) {
      el.style.display = "block";
      el.src = fixedLogoSrc;
    }
  });

  const spikes = document.querySelector(".disc-spikes");
  if (spikes) spikes.style.display = "none";

  const spinner = $("discSpinner");
  const logoImg = $("discLogoImg");
  if (!spinner) return;

  spinner.style.width = "224px";
  spinner.style.height = "224px";
  spinner.style.border = "none";
  spinner.style.boxShadow = "none";
  spinner.style.background = "transparent";
  spinner.style.backgroundImage = "none";
  spinner.style.position = "relative";

  if (logoImg) {
    logoImg.style.width = "84px";
    logoImg.style.height = "84px";
    logoImg.style.borderRadius = "50%";
    logoImg.style.border = "2.5px solid #00E676";
    logoImg.style.boxShadow = "0 0 14px rgba(0, 230, 118, 0.45)";
    logoImg.style.position = "relative";
    logoImg.style.zIndex = "3";
  }

  let ringSvg = spinner.querySelector(".vibe-dynamic-ring-svg");
  if (!ringSvg) {
    ringSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    ringSvg.setAttribute("class", "vibe-dynamic-ring-svg");
    ringSvg.setAttribute("viewBox", "0 0 240 240");
    ringSvg.style.position = "absolute";
    ringSvg.style.inset = "0";
    ringSvg.style.width = "100%";
    ringSvg.style.height = "100%";
    ringSvg.style.pointerEvents = "none";
    ringSvg.style.zIndex = "1";
    ringSvg.style.transformOrigin = "50% 50%";
    ringSvg.style.transition = "transform 0.06s linear";
    spinner.insertBefore(ringSvg, logoImg || null);
  }

  let dotsMarkup = "";
  const rings = [
    { r: 62, count: 36, size: 1.7, op: 0.5 },
    { r: 73, count: 42, size: 2.4, op: 0.7 },
    { r: 85, count: 48, size: 3.2, op: 0.88 },
    { r: 97, count: 54, size: 3.8, op: 0.96 },
    { r: 108, count: 58, size: 2.4, op: 0.6 }
  ];
  rings.forEach((ring, ri) => {
    for (let i = 0; i < ring.count; i++) {
      const ang = ((i * 360) / ring.count + ri * 4) * (Math.PI / 180);
      const cx = (120 + ring.r * Math.cos(ang)).toFixed(1);
      const cy = (120 + ring.r * Math.sin(ang)).toFixed(1);
      dotsMarkup += `<circle class="vibe-dot-wave" cx="${cx}" cy="${cy}" r="${ring.size}" fill="${accentCol}" opacity="${ring.op}" style="transform-box: fill-box; transform-origin: center; transition: transform 0.06s linear;"/>`;
    }
  });

  ringSvg.innerHTML =
    dotsMarkup +
    `<text x="114" y="18" fill="${accentCol}" font-size="14" font-weight="bold">♪</text>` +
    `<text x="174" y="34" fill="${accentCol}" font-size="16" font-weight="bold">♫</text>` +
    `<text x="210" y="82" fill="${accentCol}" font-size="14" font-weight="bold">♪</text>` +
    `<text x="214" y="138" fill="${accentCol}" font-size="15" font-weight="bold">♫</text>` +
    `<text x="188" y="190" fill="${accentCol}" font-size="16" font-weight="bold">♪</text>` +
    `<text x="142" y="224" fill="${accentCol}" font-size="17" font-weight="bold">♫</text>` +
    `<text x="82" y="224" fill="${accentCol}" font-size="14" font-weight="bold">♪</text>` +
    `<text x="34" y="194" fill="${accentCol}" font-size="16" font-weight="bold">♫</text>` +
    `<text x="10" y="144" fill="${accentCol}" font-size="15" font-weight="bold">♪</text>` +
    `<text x="10" y="86" fill="${accentCol}" font-size="18" font-weight="bold">𝄞</text>` +
    `<text x="44" y="38" fill="${accentCol}" font-size="14" font-weight="bold">♫</text>`;
}

function changeCustomLogo(e) {
  const file = e.target.files[0];
  if (!file) return;
  const r = new FileReader();
  r.onload = () => { localStorage.setItem("vibe_custom_logo", r.result); applySavedLogo(); showToast("Custom logo updated!"); };
  r.readAsDataURL(file);
}
function resetCustomLogo() { localStorage.removeItem("vibe_custom_logo"); applySavedLogo(); showToast("Reset to default logo.png"); }
applySavedLogo();

function mountFloatingNotes() {
  const wrap = $("discVisual");
  if (!wrap || wrap.querySelector(".floating-note")) return;
  const glyphs = [
    { cls: "n1", sym: "♪" },
    { cls: "n2", sym: "♫" },
    { cls: "n3", sym: "𝄞" },
    { cls: "n4", sym: "♪" },
    { cls: "n5", sym: "♫" }
  ];
  glyphs.forEach(g => {
    const sp = document.createElement("span");
    sp.className = `floating-note ${g.cls}`;
    sp.textContent = g.sym;
    wrap.appendChild(sp);
  });
}
mountFloatingNotes();

let audioCtx = null, gainNode = null, pannerNode = null, analyserNode = null, freqData = null;
let audioSrcDone = false, panTimer = null, panAngle = 0, pulseTimer = null, pulsePhase = 0;

function sync8DInputsUI() {
  if ($("d8SpeedBox")) $("d8SpeedBox").value = d8SpeedVal.toFixed(1);
  if ($("d8DepthBox")) $("d8DepthBox").value = Math.round(d8DepthVal);
  localStorage.setItem("vibe_8d_speed", String(d8SpeedVal));
  localStorage.setItem("vibe_8d_depth", String(d8DepthVal));
}

function on8DDepthInput(raw) {
  const d = Math.max(10, Math.min(100, parseFloat(raw) || 10));
  d8DepthVal = d;
  d8SpeedVal = Math.max(0.4, Math.min(10.0, Math.round(((110 - d) / 100) * 6.0 * 10) / 10));
  if ($("d8SpeedBox")) $("d8SpeedBox").value = d8SpeedVal.toFixed(1);
  localStorage.setItem("vibe_8d_speed", String(d8SpeedVal));
  localStorage.setItem("vibe_8d_depth", String(d8DepthVal));
}

function on8DSpeedInput(raw) {
  const sp = Math.max(0.2, Math.min(10.0, parseFloat(raw) || 0.2));
  d8SpeedVal = sp;
  d8DepthVal = Math.max(15, Math.min(100, Math.round(100 - ((sp - 0.2) / 9.8) * 80)));
  if ($("d8DepthBox")) $("d8DepthBox").value = Math.round(d8DepthVal);
  localStorage.setItem("vibe_8d_speed", String(d8SpeedVal));
  localStorage.setItem("vibe_8d_depth", String(d8DepthVal));
}

function ensureAudioBoost(el, allowCapture = true) {
  if (!allowCapture || el === videoEl) return;
  if (el && el.src && el.src.includes("127.0.0.1")) return;
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
      gainNode = audioCtx.createGain();
      gainNode.gain.value = audioBoostLevel;
      analyserNode = audioCtx.createAnalyser();
      analyserNode.fftSize = 128;
      freqData = new Uint8Array(analyserNode.frequencyBinCount);

      if (typeof audioCtx.createStereoPanner === "function") {
        pannerNode = audioCtx.createStereoPanner();
        pannerNode.pan.value = 0;
        gainNode.connect(pannerNode);
        pannerNode.connect(analyserNode);
      } else {
        gainNode.connect(analyserNode);
      }
      analyserNode.connect(audioCtx.destination);
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    if (el === audioEl && !audioSrcDone) { audioCtx.createMediaElementSource(audioEl).connect(gainNode); audioSrcDone = true; }
  } catch (e) {}
}

function update8DPannerLoop() {
  clearInterval(panTimer);
  if (!is8DAudio) { if (pannerNode) pannerNode.pan.value = 0; return; }
  panTimer = setInterval(() => {
    if (!is8DAudio || !pannerNode || !activeMedia || activeMedia.paused) return;
    panAngle = (panAngle + 0.012 * d8SpeedVal) % (Math.PI * 2);
    pannerNode.pan.value = Math.sin(panAngle) * (d8DepthVal / 100);
  }, 35);
}

function toggle8DAudio() {
  is8DAudio = !is8DAudio;
  ensureAudioBoost(activeMedia, true);
  update8DPannerLoop();
  if ($("audio8dBtn")) $("audio8dBtn").classList.toggle("on", is8DAudio);
  showToast(is8DAudio ? `🎧 8D ON (Speed ${d8SpeedVal.toFixed(1)} • Depth ${Math.round(d8DepthVal)}%)` : "🎧 8D Audio OFF");
}

function startDiscPulseLoop() {
  clearInterval(pulseTimer);
  const root = document.documentElement, wrap = $("discVisual");
  if (!wrap) return;
  pulseTimer = setInterval(() => {
    const playing = !!(activeMedia && !activeMedia.paused && !isVideoMode);
    wrap.classList.toggle("active-beat", playing);
    const ringSvg = $("discSpinner") ? $("discSpinner").querySelector(".vibe-dynamic-ring-svg") : null;
    const dotNodes = ringSvg ? ringSvg.querySelectorAll(".vibe-dot-wave") : null;

    if (!playing) {
      root.style.setProperty("--pulse-scale", "1");
      root.style.setProperty("--pulse-spread", "24px");
      root.style.setProperty("--ring-scale", "1");
      if (ringSvg) ringSvg.style.transform = "scale(1)";
      if (dotNodes) dotNodes.forEach(d => { d.style.transform = "scale(1)"; });
      return;
    }

    let energy = 0;
    if (analyserNode && freqData) {
      try {
        analyserNode.getByteFrequencyData(freqData);
        let sum = 0;
        for (let i = 0; i < 16; i++) sum += freqData[i];
        energy = sum / (16 * 255);
      } catch (e) {}
    }

    pulsePhase = (pulsePhase + 0.16) % (Math.PI * 2);
    const wave = energy > 0.03 ? energy : (0.35 + 0.45 * Math.abs(Math.sin(pulsePhase)));
    const ringScale = (0.95 + wave * 0.14).toFixed(3);

    root.style.setProperty("--pulse-scale", (1 + wave * 0.12).toFixed(3));
    root.style.setProperty("--pulse-spread", Math.round(20 + wave * 26) + "px");
    root.style.setProperty("--ring-scale", ringScale);
    root.style.setProperty("--ring-spin", Math.round((pulsePhase * 120) / Math.PI) + "deg");

    if (ringSvg) {
      ringSvg.style.transform = `scale(${ringScale})`;
    }
    if (dotNodes && dotNodes.length) {
      const total = dotNodes.length;
      for (let i = 0; i < total; i++) {
        const ripple = Math.sin(pulsePhase * 2.2 - (i / total) * Math.PI * 6);
        const dotScale = (0.85 + Math.max(0, ripple) * wave * 0.65).toFixed(2);
        dotNodes[i].style.transform = `scale(${dotScale})`;
      }
    }
  }, 50);
}
startDiscPulseLoop();

function applyDynamicSongColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  let hue = Math.abs(hash * 137.508) % 360;
  if (lastTrackHue >= 0 && Math.abs(hue - lastTrackHue) < 28) hue = (hue + 73) % 360;
  lastTrackHue = hue;
  const r = document.documentElement;
  r.style.setProperty("--accent", `hsl(${hue.toFixed(1)}, 88%, 56%)`);
  r.style.setProperty("--accent-soft", `hsla(${hue.toFixed(1)}, 88%, 56%, 0.15)`);
  r.style.setProperty("--accent-glow", `hsla(${hue.toFixed(1)}, 88%, 56%, 0.38)`);
  r.style.setProperty("--bg", `hsl(${hue.toFixed(1)}, 28%, 5%)`);
  applySavedLogo();
}

/* ================= NAVIGATION, MINI PLAYER & MODALS ================= */
function updateBottomMiniPlayer() {
  if (!$("bottomMiniPlayer")) return;
  const show = (currentIndex >= 0 || !!(activeMedia && activeMedia.src)) && (activeTab !== "home" || window.scrollY > 360) && !document.body.classList.contains("in-system-pip");
  $("bottomMiniPlayer").classList.toggle("show", show);
}

function switchTab(tab, fromPop = false) {
  if (document.body.classList.contains("in-system-pip")) return;
  activeTab = tab;
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
  if ($("view-" + tab)) $("view-" + tab).classList.add("active");
  if ($("nav-" + tab)) $("nav-" + tab).classList.add("active");
  if (!fromPop && tab !== "home") pushNavHistoryState("tab-" + tab);
  if (tab === "library") { renderPlaylists(); refreshRepoStats(false); }
  if (tab === "add" && $("uploadRepoSelect")) $("uploadRepoSelect").innerHTML = ghRepos.map(r => `<option value="${r}">${r}</option>`).join("");
  checkMiniPipVisibility();
  updateBottomMiniPlayer();
}

function openModal(id) {
  if (id === "settingsModal") {
    if ($("ghUserInput")) $("ghUserInput").value = ghUser;
    sync8DInputsUI();
    refreshTokenLockUI();
    renderRepoChecklist();
    discoverSongRepos(false);
  }
  if ($(id)) $(id).classList.add("open");
  pushNavHistoryState("modal-" + id);
}

function closeAllModals() {
  try { syncStudioMedia.pause(); clearInterval(syncStudioTimer); } catch (e) {}
  document.querySelectorAll(".modal-backdrop.open").forEach(m => m.classList.remove("open"));
  if (tokenLockPin && ghToken) refreshTokenLockUI(true);
}

/* ================= CDN, SYNC & STORAGE METER ================= */
const toFastCdnUrl = (user, repo, file, size, raw) =>
  (size && size < 20 * 1024 * 1024) ? `https://cdn.jsdelivr.net/gh/${user}/${repo}@main/${encodeURIComponent(file)}` : raw;

function switchToRawFallback() {
  if (currentRawFallbackUrl && activeMedia && activeMedia.src !== currentRawFallbackUrl) {
    const t = activeMedia.currentTime || 0;
    activeMedia.src = currentRawFallbackUrl;
    activeMedia.currentTime = t;
    activeMedia.play().catch(() => {});
    currentRawFallbackUrl = "";
  }
}

async function syncAllRepositories() {
  const bust = `t=${Date.now()}`;
  let fetched = [], repoStats = {}, lrcMap = {}, cloudDetails = {};
  const localSongs = allSongs.filter(s => s.repo === "Local Phone");

  for (let i = 0; i < ghRepos.length; i++) {
    let repo = ghRepos[i];
    try {
      const metaRes = await fetch(`https://api.github.com/repos/${ghUser}/${repo}?${bust}`, { headers: ghHeaders(), cache: "no-store" });
      const meta = metaRes.ok ? await metaRes.json() : {};
      if (meta.name) { repo = meta.name; ghRepos[i] = repo; }
      const apiBytes = (meta.size || 0) * 1024;

      const res = await fetch(`https://api.github.com/repos/${ghUser}/${repo}/contents/?${bust}`, { headers: ghHeaders(), cache: "no-store" });
      if (!res.ok) continue;
      const files = await res.json();
      let count = 0, order = 0, exactBytes = 0;

      for (const f of files) {
        if (f.type !== "file") continue;
        exactBytes += (f.size || 0);
        if (f.name.toLowerCase() === "vibe_song_details.json" && f.download_url) {
          try {
            const dRes = await fetch(`${f.download_url}?${bust}`, { headers: ghHeaders(), cache: "no-store" });
            if (dRes.ok) Object.assign(cloudDetails, await dRes.json());
          } catch (e) {}
        }
        if (/\.(lrc|srt|vtt|txt)$/i.test(f.name) && f.name.toLowerCase() !== "readme.md") {
          lrcMap[`${repo.toLowerCase()}/${cleanSongDisplayName(f.name).toLowerCase()}`] = { fileName: f.name, repo, rawUrl: f.download_url, sha: f.sha };
        }
        if (/\.(mp3|m4a|wav|ogg|aac|flac|mp4|mkv|webm)$/i.test(f.name)) {
          count++; order++;
          const cleanName = cleanSongDisplayName(f.name);
          const ts = f.name.match(/^(\d{10,16})/);
          fetched.push({
            id: `${repo}/${f.name}`, name: cleanName || f.name, fileName: f.name, repo,
            url: toFastCdnUrl(ghUser, repo, f.name, f.size, f.download_url), rawUrl: f.download_url,
            sha: f.sha, size: f.size || 0, addedAt: ts ? parseInt(ts[1], 10) : order,
            isVideo: /\.(mp4|mkv|webm)$/i.test(f.name)
          });
        }
      }
      repoStats[repo.toLowerCase()] = { sizeMB: (Math.max(exactBytes, apiBytes) / 1048576).toFixed(1), count };
    } catch (e) {}
  }

  songDetailsMap = { ...cloudDetails, ...songDetailsMap };
  localStorage.setItem("vibe_song_details_map", JSON.stringify(songDetailsMap));
  repoLyricsMap = { ...repoLyricsMap, ...lrcMap };
  localStorage.setItem("vibe_repo_lyrics_map", JSON.stringify(repoLyricsMap));
  localStorage.setItem("vibe_gh_repos", JSON.stringify(ghRepos));

  if (fetched.length > 0 || localSongs.length > 0) {
    const ids = new Set(fetched.map(s => s.id.toLowerCase()));
    const fresh = allSongs.filter(s => s.justUploaded && !ids.has(s.id.toLowerCase()));
    allSongs = [...localSongs, ...fresh, ...fetched];
    localStorage.setItem("vibe_songs_cache", JSON.stringify(allSongs.filter(s => s.repo !== "Local Phone")));
  }
  localStorage.setItem("vibe_repo_stats", JSON.stringify(repoStats));
  renderRepoChips(); renderSongList(); refreshRepoStats(false);
  if (currentIndex >= 0 && allSongs[currentIndex]) updatePlayingSongLycBadge(allSongs[currentIndex]);
}

async function handleManualRefresh() {
  if ($("refreshStorageBtn")) $("refreshStorageBtn").textContent = "⏳ Syncing...";
  showToast("Refreshing storage & songs...");
  await syncAllRepositories();
  if ($("refreshStorageBtn")) $("refreshStorageBtn").textContent = "🔄 Refresh";
  showToast("✅ Storage & Songs Updated!");
}

function renderRepoChips() {
  if (!$("repoFilterChips")) return;
  let html = `<div class="chip ${activeRepoFilter === 'ALL' && !activePlaylistFilter ? 'active' : ''}" onclick="setRepoFilter('ALL')">All (${allSongs.length})</div>`;
  ghRepos.forEach(r => {
    const cnt = allSongs.filter(s => sameRepo(s.repo, r)).length;
    html += `<div class="chip ${sameRepo(activeRepoFilter, r) ? 'active' : ''}" onclick="setRepoFilter('${r}')">${r} (${cnt})</div>`;
  });
  html += `<div class="chip ${activePlaylistFilter === 'Favorites' ? 'active' : ''}" onclick="setPlaylistFilter('Favorites')">❤️ Favorites (${(playlists.Favorites || []).length})</div>`;
  $("repoFilterChips").innerHTML = html;
  if ($("totalCountBadge")) $("totalCountBadge").textContent = `${allSongs.length} Songs`;
}

function setRepoFilter(repo) {
  activeRepoFilter = repo; activePlaylistFilter = null;
  if ($("listHeaderTitle")) $("listHeaderTitle").textContent = repo === "ALL" ? "Up Next (All Songs)" : `Repo: ${repo}`;
  if (repo !== "ALL") pushNavHistoryState("filter-" + repo);
  renderRepoChips(); renderSongList();
}

function setPlaylistFilter(pl) {
  activePlaylistFilter = pl; activeRepoFilter = "ALL";
  if ($("listHeaderTitle")) $("listHeaderTitle").textContent = `Playlist: ${pl}`;
  pushNavHistoryState("playlist-" + pl);
  renderRepoChips(); renderSongList();
}

async function refreshRepoStats(force) {
  if (force) await syncAllRepositories();
  if (!$("repoStatsContainer")) return;
  const stats = JSON.parse(localStorage.getItem("vibe_repo_stats") || "{}");
  $("repoStatsContainer").innerHTML = ghRepos.map(r => {
    const songs = allSongs.filter(s => sameRepo(s.repo, r));
    const sumMB = songs.reduce((a, s) => a + (s.size || 0), 0) / 1048576;
    const apiMB = parseFloat((stats[r.toLowerCase()] || {}).sizeMB) || 0;
    const used = Math.max(sumMB, apiMB);
    const pct = Math.min(100, (used / 1000) * 100).toFixed(1);
    return `<div style="background:var(--bg);padding:11px;border-radius:12px;border:1px solid var(--border);">
      <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:700;"><span>📁 ${r}</span><span style="color:var(--accent);">${songs.length} Songs</span></div>
      <div style="font-size:11px;color:var(--muted);margin-top:4px;">Used: <b>${used.toFixed(1)} MB</b> / 1000 MB &nbsp;|&nbsp; Balance: <b>${Math.max(0, 1000 - used).toFixed(1)} MB</b></div>
      <div class="meter-bar"><div class="meter-fill" style="width:${pct}%"></div></div>
      <div style="display:flex;gap:8px;margin-top:9px;">
        <button class="tool-chip" style="flex:1;padding:6px;" onclick="renameGitHubRepo('${r}')">✏️ Rename Repo</button>
        <button class="tool-chip" style="flex:1;padding:6px;color:var(--danger);border-color:rgba(255,82,82,0.35);" onclick="deleteGitHubRepo('${r}')">🗑️ Delete Repo</button>
      </div></div>`;
  }).join("");
}

/* ================= REPO RENAME, DELETE & CREATE ================= */
async function renameGitHubRepo(oldName) {
  if (!ghToken) { showToast("Set GitHub Token first!"); return openModal("settingsModal"); }
  const raw = prompt(`Enter new name for "${oldName}":`, oldName);
  const newName = raw ? sanitizeRepoName(raw) : "";
  if (!newName || newName === oldName) return;
  showToast(`Renaming ${oldName} → ${newName}...`);
  try {
    const res = await fetch(`https://api.github.com/repos/${ghUser}/${oldName}`, {
      method: "PATCH", headers: ghHeaders(true), body: JSON.stringify({ name: newName })
    });
    if (!res.ok) return showToast(`❌ Rename failed (${res.status})`);
    ghRepos = ghRepos.map(r => sameRepo(r, oldName) ? newName : r);
    discoveredSongRepos = discoveredSongRepos.map(r => sameRepo(r, oldName) ? newName : r);
    localStorage.setItem("vibe_gh_repos", JSON.stringify(ghRepos));
    localStorage.setItem("vibe_discovered_repos", JSON.stringify(discoveredSongRepos));
    allSongs.forEach(s => {
      if (sameRepo(s.repo, oldName)) {
        s.repo = newName; s.id = `${newName}/${s.fileName}`;
        s.rawUrl = `https://raw.githubusercontent.com/${ghUser}/${newName}/main/${encodeURIComponent(s.fileName)}`;
        s.url = toFastCdnUrl(ghUser, newName, s.fileName, s.size, s.rawUrl);
      }
    });
    localStorage.setItem("vibe_songs_cache", JSON.stringify(allSongs.filter(s => s.repo !== "Local Phone")));
    if (sameRepo(activeRepoFilter, oldName)) activeRepoFilter = newName;
    renderRepoChips(); renderSongList(); refreshRepoStats(false);
    showToast(`✅ Renamed to "${newName}"!`);
  } catch (e) { showToast("❌ Network error"); }
}

async function deleteGitHubRepo(repo) {
  if (!ghToken) { showToast("Set GitHub Token first!"); return openModal("settingsModal"); }
  if (!confirm(`⚠️ Delete "${repo}" permanently from GitHub?`)) return;
  if (prompt(`Type "${repo}" to confirm deletion:`) !== repo) return showToast("Cancelled");
  try {
    const res = await fetch(`https://api.github.com/repos/${ghUser}/${repo}`, { method: "DELETE", headers: ghHeaders() });
    if (res.status === 204 || res.ok) {
      ghRepos = ghRepos.filter(r => !sameRepo(r, repo));
      discoveredSongRepos = discoveredSongRepos.filter(r => !sameRepo(r, repo));
      allSongs = allSongs.filter(s => !sameRepo(s.repo, repo));
      localStorage.setItem("vibe_gh_repos", JSON.stringify(ghRepos));
      localStorage.setItem("vibe_discovered_repos", JSON.stringify(discoveredSongRepos));
      localStorage.setItem("vibe_songs_cache", JSON.stringify(allSongs.filter(s => s.repo !== "Local Phone")));
      if (sameRepo(activeRepoFilter, repo)) activeRepoFilter = "ALL";
      renderRepoChips(); renderSongList(); refreshRepoStats(false);
      showToast(`🗑️ "${repo}" deleted!`);
    } else showToast(res.status === 403 ? "❌ Token needs 'delete_repo' permission!" : `❌ Failed (${res.status})`);
  } catch (e) { showToast("❌ Network error"); }
}

async function createGitHubRepo() {
  const name = sanitizeRepoName($("newRepoNameInput") ? $("newRepoNameInput").value : "");
  if (!ghToken || !name) return showToast("Enter Token & Repo Name");
  const res = await fetch("https://api.github.com/user/repos", {
    method: "POST", headers: ghHeaders(true), body: JSON.stringify({ name, auto_init: true, private: false })
  });
  if (res.ok) {
    if (!ghRepos.some(r => sameRepo(r, name))) ghRepos.push(name);
    if (!discoveredSongRepos.some(r => sameRepo(r, name))) discoveredSongRepos.push(name);
    localStorage.setItem("vibe_gh_repos", JSON.stringify(ghRepos));
    localStorage.setItem("vibe_discovered_repos", JSON.stringify(discoveredSongRepos));
    if ($("newRepoNameInput")) $("newRepoNameInput").value = "";
    renderRepoChecklist(); showToast(`✅ Created repo: ${name}`); syncAllRepositories();
  } else showToast("❌ Failed to create repo");
}

/* ================= SONG LIST, DETAILS MODAL & 3-DOTS MENU ================= */
function renderSongList() {
  if (!$("songList")) return;
  const q = $("searchInput") ? $("searchInput").value.trim().toLowerCase() : "";
  const sortBy = $("sortSelect") ? $("sortSelect").value : "az";
  let list = [...allSongs];
  if (activePlaylistFilter) {
    const ids = new Set(playlists[activePlaylistFilter] || []);
    list = list.filter(s => ids.has(s.id));
  } else if (activeRepoFilter !== "ALL") list = list.filter(s => sameRepo(s.repo, activeRepoFilter));
  if (q) {
    list = list.filter(s => {
      const det = getSongDetails(s);
      const metaStr = det ? `${det.songName || ""} ${det.movie || ""} ${det.singer || ""} ${det.director || ""} ${det.year || ""}`.toLowerCase() : "";
      return s.name.toLowerCase().includes(q) || s.repo.toLowerCase().includes(q) || metaStr.includes(q);
    });
  }

  if (sortBy === "az") list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  else if (sortBy === "za") list.sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true, sensitivity: "base" }));
  else if (sortBy === "newest") list.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  else if (sortBy === "oldest") list.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));

  if (!list.length) { $("songList").innerHTML = `<div style="text-align:center;color:var(--muted);padding:24px;">No songs found</div>`; return; }
  const cur = allSongs[currentIndex], favs = new Set(playlists.Favorites || []);
  $("songList").innerHTML = list.map((s, idx) => {
    const det = getSongDetails(s);
    const title = (det && det.songName) ? det.songName : cleanSongDisplayName(s.fileName || s.name);
    const hasLyc = songHasLyricsFile(s.repo, cleanSongDisplayName(s.fileName || s.name));
    const subParts = [s.isVideo ? '🎬 Video' : '🎵 Audio', s.repo];
    if (det?.movie) subParts.push(det.movie);
    if (det?.singer) subParts.push(det.singer);
    const esc = s.id.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    return `<div class="song-item ${cur && cur.id === s.id ? 'playing' : ''}" onclick="playSongById('${esc}')">
      <div class="song-info">
        <div class="song-name"><span class="song-name-text">${idx + 1}. ${title}</span>${hasLyc ? '<span class="lyc-tag">lyc</span>' : ''}</div>
        <div class="song-sub">${subParts.join(" • ")}</div>
      </div>
      <div class="song-actions">
        <button class="icon-btn" style="width:32px;height:32px;font-size:14px;" onclick="event.stopPropagation();toggleFavorite('${esc}')">${favs.has(s.id) ? '❤️' : '🤍'}</button>
        <button class="icon-btn" style="width:32px;height:32px;font-size:16px;font-weight:900;" onclick="event.stopPropagation();openSongOptions('${esc}')">⋮</button>
      </div></div>`;
  }).join("");
}

function openSongOptions(id) {
  const s = allSongs.find(x => x.id === id);
  if (!s) return;
  selectedMenuSongId = id;
  if ($("optSongTitle")) $("optSongTitle").textContent = cleanSongDisplayName(s.fileName || s.name);
  if ($("optSongRepo")) $("optSongRepo").textContent = `${s.isVideo ? 'Video' : 'Audio'} • Repo: ${s.repo}`;
  if ($("optFavBtn")) $("optFavBtn").textContent = (playlists.Favorites || []).includes(id) ? "💔 Remove from Favorites" : "❤️ Add to Favorites";
  openModal("songOptionsModal");
}

function openSongDetailsModal(songId) {
  const s = allSongs.find(x => x.id === songId);
  if (!s) return;
  editingDetailsSongId = songId;
  const det = getSongDetails(s) || {};
  const fallbackTitle = cleanSongDisplayName(s.fileName || s.name);
  if ($("detSongName")) $("detSongName").value = det.songName || fallbackTitle;
  if ($("detMovieName")) $("detMovieName").value = det.movie || "";
  if ($("detSingerName")) $("detSingerName").value = det.singer || "";
  if ($("detDirectorName")) $("detDirectorName").value = det.director || "";
  if ($("detMovieYear")) $("detMovieYear").value = det.year || "";
  openModal("songDetailsModal");
}

async function saveSongDetails() {
  const s = allSongs.find(x => x.id === editingDetailsSongId);
  if (!s) return;
  const det = {
    songName: $("detSongName") ? $("detSongName").value.trim() : "",
    movie: $("detMovieName") ? $("detMovieName").value.trim() : "",
    singer: $("detSingerName") ? $("detSingerName").value.trim() : "",
    director: $("detDirectorName") ? $("detDirectorName").value.trim() : "",
    year: $("detMovieYear") ? $("detMovieYear").value.trim() : ""
  };
  const key = `${s.repo.toLowerCase()}/${cleanSongDisplayName(s.fileName || s.name).toLowerCase()}`;
  songDetailsMap[key] = det;
  localStorage.setItem("vibe_song_details_map", JSON.stringify(songDetailsMap));
  closeAllModals();
  renderSongList();

  if (currentIndex >= 0 && allSongs[currentIndex].id === s.id) {
    const title = det.songName || cleanSongDisplayName(s.fileName || s.name);
    if ($("songTitle")) $("songTitle").textContent = title;
    if ($("songSub")) $("songSub").textContent = [det.movie, det.singer, det.year].filter(Boolean).join(" • ") || `${s.repo}`;
    updatePlayingSongLycBadge(s);
    notifyNativePlaybackState();
    fetchAutoLyrics(title, activeMedia ? (activeMedia.duration || 0) : 0, s);
  }

  if (ghToken && s.repo !== "Local Phone") {
    const repoSubset = {};
    Object.keys(songDetailsMap).forEach(k => { if (k.startsWith(s.repo.toLowerCase() + "/")) repoSubset[k] = songDetailsMap[k]; });
    try {
      const api = `https://api.github.com/repos/${ghUser}/${s.repo}/contents/vibe_song_details.json`;
      let sha = null;
      const chk = await fetch(`${api}?t=${Date.now()}`, { headers: ghHeaders(), cache: "no-store" });
      if (chk.ok) sha = (await chk.json()).sha;
      const body = { message: "Update song details metadata", content: utf8ToBase64(JSON.stringify(repoSubset, null, 2)) };
      if (sha) body.sha = sha;
      await fetch(api, { method: "PUT", headers: ghHeaders(true), body: JSON.stringify(body) });
    } catch (e) {}
  }
  showToast("✅ Song details saved!");
}

function triggerUploadLyricsForCurrentSong() {
  if (currentIndex < 0 || !allSongs[currentIndex]) return showToast("Play a song first!");
  targetLyricsUploadSong = allSongs[currentIndex];
  const inp = $("songLyricsUploadInput");
  if (inp) inp.accept = "*/*";
  inp?.click();
}

async function songMenuAction(act) {
  const s = allSongs.find(x => x.id === selectedMenuSongId);
  closeAllModals();
  if (!s) return;
  if (act === "play") playSongById(s.id);
  else if (act === "details") openSongDetailsModal(s.id);
  else if (act === "upload_lyrics") { targetLyricsUploadSong = s; if ($("songLyricsUploadInput")) $("songLyricsUploadInput").click(); }
  else if (act === "sync_lyrics") { openLyricsSyncStudio(s.id); }
  else if (act === "fav") toggleFavorite(s.id);
  else if (act === "playlist") {
    const names = Object.keys(playlists).filter(n => n !== "Favorites");
    const target = prompt(`Playlist name (Existing: ${names.join(", ") || "None"}):`);
    if (!target || !target.trim()) return;
    const pl = target.trim();
    playlists[pl] = playlists[pl] || [];
    if (!playlists[pl].includes(s.id)) playlists[pl].push(s.id);
    localStorage.setItem("vibe_playlists", JSON.stringify(playlists));
    showToast(`Added to "${pl}"`);
  } else if (act === "offline") {
    try { await (await caches.open("vibe-offline-v1")).add(s.url); showToast("✅ Saved offline!"); } catch (e) { showToast("Cache failed"); }
  } else if (act === "rename") {
    if (!ghToken || s.repo === "Local Phone") return showToast("Requires GitHub Token & cloud song");
    const cur = cleanSongDisplayName(s.fileName || s.name);
    const next = prompt("Enter new song name:", cur);
    if (next && next.trim() && next.trim() !== cur) await renameOrMoveGitHubSong(s, s.repo, next.trim());
  } else if (act === "move") {
    if (!ghToken || s.repo === "Local Phone") return showToast("Requires GitHub Token & cloud song");
    const others = ghRepos.filter(r => !sameRepo(r, s.repo));
    const target = prompt(`Move to repo (${others.join(", ")}):`, others[0] || "");
    if (!target || sameRepo(sanitizeRepoName(target), s.repo)) return;
    const exact = ghRepos.find(r => sameRepo(r, sanitizeRepoName(target))) || sanitizeRepoName(target);
    await renameOrMoveGitHubSong(s, exact, cleanSongDisplayName(s.fileName || s.name));
  } else if (act === "delete") {
    if (s.repo === "Local Phone") { allSongs = allSongs.filter(x => x.id !== s.id); renderRepoChips(); renderSongList(); return; }
    if (!ghToken || !confirm(`Delete "${s.name}" permanently from ${s.repo}?`)) return;
    const res = await fetch(`https://api.github.com/repos/${ghUser}/${s.repo}/contents/${encodeURIComponent(s.fileName)}`, {
      method: "DELETE", headers: ghHeaders(true), body: JSON.stringify({ message: `Delete ${s.fileName}`, sha: s.sha })
    });
    if (res.ok) {
      allSongs = allSongs.filter(x => x.id !== s.id);
      localStorage.setItem("vibe_songs_cache", JSON.stringify(allSongs.filter(x => x.repo !== "Local Phone")));
      renderRepoChips(); renderSongList(); refreshRepoStats(false); showToast("🗑️ Deleted!");
    } else showToast("❌ Delete failed");
  }
}

async function renameOrMoveGitHubSong(s, targetRepo, newTitle) {
  const ext = s.fileName.includes(".") ? s.fileName.substring(s.fileName.lastIndexOf(".")) : ".mp3";
  const newFile = `${newTitle}${ext}`;
  showToast("Updating on GitHub...");
  try {
    const b64 = await fileToBase64(await (await fetch(s.rawUrl || s.url)).blob());
    const put = await fetch(`https://api.github.com/repos/${ghUser}/${targetRepo}/contents/${encodeURIComponent(newFile)}`, {
      method: "PUT", headers: ghHeaders(true), body: JSON.stringify({ message: `Update ${newFile}`, content: b64 })
    });
    if (!put.ok) return showToast("❌ Failed");
    const data = await put.json();
    await fetch(`https://api.github.com/repos/${ghUser}/${s.repo}/contents/${encodeURIComponent(s.fileName)}`, {
      method: "DELETE", headers: ghHeaders(true), body: JSON.stringify({ message: `Remove ${s.fileName}`, sha: s.sha })
    });
    Object.assign(s, {
      id: `${targetRepo}/${newFile}`, name: newTitle, fileName: newFile, repo: targetRepo,
      sha: data.content?.sha || s.sha, rawUrl: data.content?.download_url || s.rawUrl,
      url: toFastCdnUrl(ghUser, targetRepo, newFile, s.size, data.content?.download_url || s.rawUrl), justUploaded: true
    });
    localStorage.setItem("vibe_songs_cache", JSON.stringify(allSongs.filter(x => x.repo !== "Local Phone")));
    renderRepoChips(); renderSongList(); refreshRepoStats(false); showToast("✅ Updated!");
  } catch (e) { showToast("❌ Error updating"); }
}

/* ================= MULTI-SOURCE LYRICS ENGINE ================= */
async function handleSongLyricsGitHubUpload(e) {
  const file = e.target.files[0]; e.target.value = "";
  const s = targetLyricsUploadSong;
  if (!file || !s) return;
  const r = new FileReader();
  r.onload = async () => {
    const base = cleanSongDisplayName(s.fileName || s.name);
    let lrc = r.result || "";
    if (!/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(lrc) && lrc.includes("-->")) {
      const cues = parseSrtOrVtt(lrc);
      if (cues.length) lrc = cues.map(c => `[${String(Math.floor(c.start / 60)).padStart(2, "0")}:${(c.start % 60).toFixed(2).padStart(5, "0")}] ${c.text}`).join("\n");
    }
    localStorage.setItem(`vibe_custom_lrc_${s.repo.toLowerCase()}_${base.toLowerCase()}`, lrc);
    renderSongList();
    if (currentIndex >= 0 && allSongs[currentIndex].id === s.id) {
      renderLyricsContent(lrc, "Uploaded Lyrics");
      if (!lyricsVisible) toggleLyricsView();
    }
    if (ghToken && s.repo !== "Local Phone") await saveLyricsStringToGitHubRepo(s.repo, base, lrc);
    else showToast("✅ Lyrics saved locally!");
  };
  r.readAsText(file);
}

async function saveLyricsStringToGitHubRepo(repo, baseName, lrcText, fromSyncStudio = false) {
  const fileName = `${baseName}.lrc`, api = `https://api.github.com/repos/${ghUser}/${repo}/contents/${encodeURIComponent(fileName)}`;
  showToast(`Saving ${fileName} to GitHub...`);
  try {
    let sha = null;
    const chk = await fetch(`${api}?t=${Date.now()}`, { headers: ghHeaders(), cache: "no-store" });
    if (chk.ok) sha = (await chk.json()).sha;
    const body = { message: `Save ${fileName}`, content: utf8ToBase64(lrcText) };
    if (sha) body.sha = sha;
    const put = await fetch(api, { method: "PUT", headers: ghHeaders(true), body: JSON.stringify(body) });
    if (put.ok) {
      const d = await put.json();
      repoLyricsMap[`${repo.toLowerCase()}/${baseName.toLowerCase()}`] = { fileName, repo, rawUrl: d.content?.download_url, sha: d.content?.sha || "" };
      localStorage.setItem("vibe_repo_lyrics_map", JSON.stringify(repoLyricsMap));
      if (fromSyncStudio) {
        localStorage.setItem(`vibe_studio_lrc_${repo.toLowerCase()}_${baseName.toLowerCase()}`, "1");
        if (currentIndex >= 0 && allSongs[currentIndex] && sameRepo(allSongs[currentIndex].repo, repo) && cleanSongDisplayName(allSongs[currentIndex].fileName || allSongs[currentIndex].name).toLowerCase() === baseName.toLowerCase()) {
          updatePlayingSongLycBadge(allSongs[currentIndex]);
        }
      }
      renderSongList(); showToast(`✅ Lyrics saved to ${repo}!`);
    } else showToast(`❌ GitHub save failed (${put.status})`);
  } catch (e) { showToast("❌ Network error"); }
}

/* ================= LYRICS SYNC STUDIO (DIRECT SONG + GITHUB UPLOAD) ================= */
let syncStudioSong = null;
let syncStudioLines = [];
let syncStudioActiveIdx = 0;
let syncStudioMedia = new Audio();
syncStudioMedia.preload = "metadata";
let syncStudioTimer = null;

function formatSyncStamp(sec) {
  if (sec === null || isNaN(sec) || sec < 0) return "[--:--.--]";
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(Math.floor(sec % 60)).padStart(2, "0");
  const xx = String(Math.floor((sec - Math.floor(sec)) * 100)).padStart(2, "0");
  return `[${mm}:${ss}.${xx}]`;
}

function buildSyncLrcText() {
  if (!syncStudioSong) return "[00:00.00] Synced lyrics preview...";
  const base = cleanSongDisplayName(syncStudioSong.fileName || syncStudioSong.name);
  const timed = syncStudioLines
    .filter(l => l.time !== null)
    .sort((a, b) => a.time - b.time)
    .map(l => `${formatSyncStamp(l.time)} ${l.text}`);
  if (!timed.length) return "[00:00.00] Tap lines to stamp lyrics...";
  return [`[ti:${base}]`, `[by:VIBE LRC Sync Studio]`, "", ...timed].join("\n");
}

function refreshSyncStudioUI() {
  if (!$("lyricsSyncModal")) return;
  const cur = syncStudioMedia.currentTime || 0;
  if ($("syncStudioTimeLabel")) {
    const mm = String(Math.floor(cur / 60)).padStart(2, "0");
    const ss = String(Math.floor(cur % 60)).padStart(2, "0");
    const xx = String(Math.floor((cur - Math.floor(cur)) * 100)).padStart(2, "0");
    $("syncStudioTimeLabel").textContent = `${mm}:${ss}.${xx}`;
  }
  if ($("syncStudioPlayBtn")) {
    $("syncStudioPlayBtn").textContent = syncStudioMedia.paused ? "▶ Play" : "⏸ Pause";
  }
  const doneCnt = syncStudioLines.filter(l => l.time !== null).length;
  const countStr = `${doneCnt}/${syncStudioLines.length}`;
  if ($("syncProgressText")) $("syncProgressText").textContent = countStr;
  if ($("syncStudioLiveCount")) $("syncStudioLiveCount").textContent = countStr;
  if ($("syncLrcPreview")) $("syncLrcPreview").textContent = buildSyncLrcText();
}

function renderSyncStudioLines() {
  const box = $("syncLinesList");
  if (!box) return;
  box.innerHTML = syncStudioLines.map((item, idx) => {
    const activeCls = idx === syncStudioActiveIdx ? "active" : "";
    const disabledAttr = item.time === null ? "disabled style='opacity:0.4'" : "";
    return `<div class="sync-line-card ${activeCls}" id="syncCard_${idx}">
      <div class="sync-line-tap" onclick="stampSyncLineAt(${idx})">
        <span class="sync-line-time">${formatSyncStamp(item.time)}</span>
        <div class="sync-line-text">${idx + 1}. ${item.text}</div>
      </div>
      <div class="sync-line-actions">
        <button type="button" class="sync-adj-btn" ${disabledAttr} onclick="event.stopPropagation();adjustSyncLineTime(${idx}, -0.2)">-0.2s</button>
        <button type="button" class="sync-adj-btn" ${disabledAttr} onclick="event.stopPropagation();adjustSyncLineTime(${idx}, 0.2)">+0.2s</button>
        <button type="button" class="sync-adj-btn" ${disabledAttr} onclick="event.stopPropagation();clearSyncLineTime(${idx})">✕</button>
      </div>
    </div>`;
  }).join("");
  refreshSyncStudioUI();
}

function openLyricsSyncStudio(songId) {
  const s = allSongs.find(x => x.id === songId);
  if (!s) return;
  syncStudioSong = s;
  const base = cleanSongDisplayName(s.fileName || s.name);
  if ($("syncStudioSongLabel")) $("syncStudioSongLabel").textContent = `${base} • ${s.repo}`;

  const existingLrc = localStorage.getItem(`vibe_custom_lrc_${s.repo.toLowerCase()}_${base.toLowerCase()}`) || "";
  if ($("syncLyricsTextarea")) {
    $("syncLyricsTextarea").value = existingLrc || "";
  }

  if ($("syncStudioEditBox")) $("syncStudioEditBox").style.display = "block";
  if ($("syncStudioLinesBox")) $("syncStudioLinesBox").style.display = "none";

  try {
    if (activeMedia) activeMedia.pause();
    setPlayIcons(false);
  } catch (e) {}

  syncStudioMedia.src = s.url || s.rawUrl || "";
  syncStudioMedia.currentTime = 0;
  syncStudioMedia.playbackRate = 1.0;
  syncStudioMedia.load();

  clearInterval(syncStudioTimer);
  syncStudioTimer = setInterval(refreshSyncStudioUI, 100);
  openModal("lyricsSyncModal");
  refreshSyncStudioUI();
}

function syncStudioTogglePlay() {
  if (!syncStudioMedia.src) return showToast("Song audio not available");
  if (syncStudioMedia.paused) syncStudioMedia.play().catch(() => {});
  else syncStudioMedia.pause();
  refreshSyncStudioUI();
}

function syncStudioSeek(deltaSec) {
  if (!syncStudioMedia.src) return;
  syncStudioMedia.currentTime = Math.max(0, Math.min(syncStudioMedia.duration || 0, (syncStudioMedia.currentTime || 0) + deltaSec));
  refreshSyncStudioUI();
}

function syncStudioSetSpeed(sp) {
  syncStudioMedia.playbackRate = sp;
  showToast(`Sync Speed: ${sp}x`);
}

function startSyncLinesFromEditor() {
  const raw = ($("syncLyricsTextarea")?.value || "").split("\n").map(l => l.trim()).filter(Boolean);
  if (!raw.length) return showToast("Paste at least one lyrics line!");
  syncStudioLines = raw.map(line => {
    const m = line.match(/^\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]\s*(.*)$/);
    if (m) {
      return { text: m[3] || "♪", time: parseInt(m[1], 10) * 60 + parseFloat(m[2]) };
    }
    return { text: line, time: null };
  });
  const firstEmpty = syncStudioLines.findIndex(l => l.time === null);
  syncStudioActiveIdx = firstEmpty !== -1 ? firstEmpty : 0;
  if ($("syncStudioEditBox")) $("syncStudioEditBox").style.display = "none";
  if ($("syncStudioLinesBox")) $("syncStudioLinesBox").style.display = "block";
  renderSyncStudioLines();
}

function backToSyncLyricsEditor() {
  if (syncStudioLines.length && $("syncLyricsTextarea")) {
    $("syncLyricsTextarea").value = syncStudioLines
      .map(l => l.time !== null ? `${formatSyncStamp(l.time)} ${l.text}` : l.text)
      .join("\n");
  }
  if ($("syncStudioLinesBox")) $("syncStudioLinesBox").style.display = "none";
  if ($("syncStudioEditBox")) $("syncStudioEditBox").style.display = "block";
}

function stampSyncLineAt(idx) {
  if (!syncStudioLines[idx]) return;
  if (syncStudioMedia.paused) syncStudioMedia.play().catch(() => {});
  syncStudioLines[idx].time = syncStudioMedia.currentTime || 0;
  if (idx + 1 < syncStudioLines.length) {
    syncStudioActiveIdx = idx + 1;
  } else {
    syncStudioActiveIdx = idx;
    showToast("✅ All lines synced!");
  }
  renderSyncStudioLines();
  const card = document.getElementById(`syncCard_${syncStudioActiveIdx}`);
  if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
}

function stampNextSyncLine() {
  if (!syncStudioLines.length) return;
  stampSyncLineAt(syncStudioActiveIdx);
}

function adjustSyncLineTime(idx, delta) {
  if (!syncStudioLines[idx] || syncStudioLines[idx].time === null) return;
  syncStudioLines[idx].time = Math.max(0, Math.round((syncStudioLines[idx].time + delta) * 100) / 100);
  renderSyncStudioLines();
}

function clearSyncLineTime(idx) {
  if (!syncStudioLines[idx]) return;
  syncStudioLines[idx].time = null;
  syncStudioActiveIdx = idx;
  renderSyncStudioLines();
}

function clearSyncTimestamps() {
  syncStudioLines.forEach(l => { l.time = null; });
  syncStudioActiveIdx = 0;
  renderSyncStudioLines();
  showToast("Cleared all timestamps");
}

async function uploadSyncedLyricsDirectToGitHub() {
  if (!syncStudioSong) return;
  const hasAny = syncStudioLines.some(l => l.time !== null);
  if (!hasAny) return showToast("Stamp at least one line first!");
  const lrcText = buildSyncLrcText();
  const base = cleanSongDisplayName(syncStudioSong.fileName || syncStudioSong.name);
  localStorage.setItem(`vibe_custom_lrc_${syncStudioSong.repo.toLowerCase()}_${base.toLowerCase()}`, lrcText);
  localStorage.setItem(`vibe_studio_lrc_${syncStudioSong.repo.toLowerCase()}_${base.toLowerCase()}`, "1");
  renderSongList();

  if (currentIndex >= 0 && allSongs[currentIndex].id === syncStudioSong.id) {
    updatePlayingSongLycBadge(syncStudioSong);
    renderLyricsContent(lrcText, "Sync Studio (.lrc)");
    if (!lyricsVisible) toggleLyricsView();
  }

  if (ghToken && syncStudioSong.repo !== "Local Phone") {
    await saveLyricsStringToGitHubRepo(syncStudioSong.repo, base, lrcText, true);
  } else {
    showToast("✅ Saved locally! (Add GitHub Token for cloud sync)");
  }
}

async function copyGeneratedSyncLrc() {
  if (!syncStudioLines.some(l => l.time !== null)) return showToast("Stamp at least one line first!");
  const txt = buildSyncLrcText();
  try {
    await navigator.clipboard.writeText(txt);
    showToast("📋 Synced .LRC copied!");
  } catch (e) {
    showToast("Copy failed");
  }
}

function downloadGeneratedSyncLrc() {
  if (!syncStudioLines.some(l => l.time !== null) || !syncStudioSong) return showToast("Stamp at least one line first!");
  const base = cleanSongDisplayName(syncStudioSong.fileName || syncStudioSong.name);
  const blob = new Blob([buildSyncLrcText()], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${base}.lrc`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`⬇️ Downloaded ${base}.lrc`);
}

async function savePastedLyricsToGitHub() {
  const txt = $("pasteLyricsArea") ? $("pasteLyricsArea").value.trim() : "";
  if (!txt) return showToast("Paste lyrics text first!");
  const s = currentIndex >= 0 ? allSongs[currentIndex] : null;
  if (!s) return showToast("Play a song first!");
  const base = cleanSongDisplayName(s.fileName || s.name);
  localStorage.setItem(`vibe_custom_lrc_${s.repo.toLowerCase()}_${base.toLowerCase()}`, txt);
  renderLyricsContent(txt, "Custom Pasted Lyrics");
  closeAllModals();
  if (!lyricsVisible) toggleLyricsView();
  if (ghToken && s.repo !== "Local Phone") await saveLyricsStringToGitHubRepo(s.repo, base, txt, false);
  else showToast("✅ Lyrics saved locally!");
}

function openExternalGoogleLyrics() {
  const s = currentIndex >= 0 ? allSongs[currentIndex] : null;
  const det = getSongDetails(s);
  const query = det
    ? `${det.songName || ""} ${det.movie || ""} ${det.singer || ""} lyrics`.trim()
    : `${normalizeLyricQuery($("songTitle") ? $("songTitle").textContent : "")} lyrics`;
  window.open(`https://www.google.com/search?q=${encodeURIComponent(query)}`, "_blank");
}

function syncActiveLyricLine(forceScroll = false) {
  if (!parsedLyrics.length || !activeMedia) return;
  const cur = (activeMedia.currentTime || 0) + lyricsTimeOffset;
  let act = -1;
  for (let i = 0; i < parsedLyrics.length; i++) { if (cur >= parsedLyrics[i].time) act = i; else break; }
  document.querySelectorAll(".lyric-line").forEach((el, i) => {
    if (i === act) {
      const changed = !el.classList.contains("active");
      el.classList.add("active");
      if (changed || forceScroll) el.scrollIntoView({ behavior: "smooth", block: "center" });
    } else el.classList.remove("active");
  });
}

function adjustLyricsOffset(d) {
  lyricsTimeOffset = Math.round((lyricsTimeOffset + d) * 10) / 10;
  const lbl = `${lyricsTimeOffset > 0 ? "+" : ""}${lyricsTimeOffset.toFixed(1)}s`;
  if ($("lyricsOffsetBadge")) $("lyricsOffsetBadge").textContent = lbl;
  if (currentIndex >= 0 && allSongs[currentIndex]) localStorage.setItem("vibe_lyr_offset_" + allSongs[currentIndex].id.toLowerCase(), String(lyricsTimeOffset));
  syncActiveLyricLine(true); showToast(`Lyrics Sync: ${lbl}`);
}

function resetLyricsOffset() {
  lyricsTimeOffset = 0;
  if ($("lyricsOffsetBadge")) $("lyricsOffsetBadge").textContent = "0.0s";
  if (currentIndex >= 0 && allSongs[currentIndex]) localStorage.removeItem("vibe_lyr_offset_" + allSongs[currentIndex].id.toLowerCase());
  syncActiveLyricLine(true); showToast("Lyrics Sync Reset (0.0s)");
}

function toggleLyricsFontSize() { if ($("lyricsBox")) $("lyricsBox").classList.toggle("large-font"); }

async function copyCurrentLyrics() {
  if (!currentRawLyricsText) return showToast("No lyrics to copy");
  try { await navigator.clipboard.writeText(currentRawLyricsText.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/g, "").trim()); showToast("📋 Lyrics copied!"); } catch (e) {}
}

function hideLyricsAndShowDisc() {
  lyricsVisible = false;
  if ($("lyricsWrapper")) { $("lyricsWrapper").classList.remove("immersive"); $("lyricsWrapper").style.display = "none"; }
  if ($("lyricsToggleBtn")) $("lyricsToggleBtn").classList.remove("on");
  if ($("immersiveBtn")) $("immersiveBtn").classList.remove("on");
  if (!isVideoMode && $("discVisual")) { $("discVisual").style.display = "flex"; applySavedLogo(); }
}

function toggleLyricsView() {
  if (lyricsVisible) hideLyricsAndShowDisc();
  else {
    lyricsVisible = true;
    if ($("lyricsToggleBtn")) $("lyricsToggleBtn").classList.add("on");
    if ($("discVisual")) $("discVisual").style.display = "none";
    if ($("lyricsWrapper")) $("lyricsWrapper").style.display = "flex";
    syncActiveLyricLine(true);
  }
}

function toggleImmersiveLyrics() {
  const w = $("lyricsWrapper"), b = $("immersiveBtn");
  if (!w || !b) return;
  if (w.classList.contains("immersive")) { w.classList.remove("immersive"); b.classList.remove("on"); }
  else {
    lyricsVisible = true;
    if ($("lyricsToggleBtn")) $("lyricsToggleBtn").classList.add("on");
    if ($("discVisual")) $("discVisual").style.display = "none";
    w.style.display = "flex"; w.classList.add("immersive"); b.classList.add("on");
    pushNavHistoryState("immersive-lyrics"); syncActiveLyricLine(true);
  }
}

const normalizeLyricQuery = raw => cleanSongDisplayName(raw || "")
  .replace(/\(.*?\)|\[.*?\]/g, " ")
  .replace(/320\s*kbps|128\s*kbps|mp3|full\s*video|video\s*song|lyrical|official|audio|hd|4k|telugu|hindi|tamil|song|from/gi, " ")
  .replace(/\s+/g, " ").trim();

async function fetchAutoLyrics(rawTitle, dur = 0, songObj = null) {
  parsedLyrics = []; currentRawLyricsText = "";
  const off = songObj ? parseFloat(localStorage.getItem("vibe_lyr_offset_" + songObj.id.toLowerCase()) || "0") : 0;
  lyricsTimeOffset = isNaN(off) ? 0 : off;
  if ($("lyricsOffsetBadge")) $("lyricsOffsetBadge").textContent = `${lyricsTimeOffset > 0 ? "+" : ""}${lyricsTimeOffset.toFixed(1)}s`;

  const cleanFull = cleanSongDisplayName(songObj?.fileName || rawTitle), repo = songObj?.repo || "";
  const det = getSongDetails(songObj);

  if (repo) {
    const locKey = `vibe_custom_lrc_${repo.toLowerCase()}_${cleanFull.toLowerCase()}`;
    const loc = localStorage.getItem(locKey);
    if (loc) return renderLyricsContent(loc, "Saved Custom Lyrics");
    const gitMeta = repoLyricsMap[`${repo.toLowerCase()}/${cleanFull.toLowerCase()}`];
    if (gitMeta?.rawUrl) {
      if ($("lyricsBox")) $("lyricsBox").innerHTML = `<div style="color:var(--accent);padding-top:42px;">☁️ Loading GitHub lyrics...</div>`;
      try {
        const res = await fetch(`${gitMeta.rawUrl}?t=${Date.now()}`, { headers: ghHeaders(), cache: "no-store" });
        if (res.ok) { const txt = await res.text(); localStorage.setItem(locKey, txt); return renderLyricsContent(txt, `GitHub (${gitMeta.fileName})`); }
      } catch (e) {}
    }
  }

  const baseQuery = det ? `${det.songName || cleanFull} ${det.movie || ""}`.trim() : normalizeLyricQuery(rawTitle);
  const pick = localStorage.getItem("vibe_lyr_pick_" + baseQuery.toLowerCase());
  if (pick) { const p = JSON.parse(pick); return renderLyricsContent(p.syncedLyrics || p.plainLyrics || "", "Saved Pick"); }

  if ($("lyricsBox")) $("lyricsBox").innerHTML = `<div style="color:var(--muted);padding-top:42px;">🔍 Searching LRCLIB & Lyrics.ovh for "${baseQuery}"...</div>`;
  const tries = [];
  if (det?.songName && det?.movie) tries.push(`${det.songName} ${det.movie}`);
  if (det?.songName && det?.singer) tries.push(`${det.songName} ${det.singer}`);
  if (det?.songName) tries.push(det.songName);
  const norm = normalizeLyricQuery(rawTitle);
  if (!tries.includes(norm)) tries.push(norm);
  const words = norm.split(" ").filter(Boolean);
  if (words.length >= 3) tries.push(words.slice(0, 2).join(" "));

  try {
    let cands = [];
    for (const qt of tries) {
      const r = await (await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(qt)}`)).json();
      if (Array.isArray(r) && r.length) { cands = r; break; }
    }
    if (cands.length) {
      lastSearchResults = cands;
      const qWords = `${baseQuery} ${det?.singer || ""}`.toLowerCase().split(" ").filter(Boolean);
      let best = cands[0], bestSc = -999;
      for (const c of cands) {
        let sc = c.syncedLyrics ? 40 : 0;
        const hay = `${c.trackName || ""} ${c.albumName || ""} ${c.artistName || ""}`.toLowerCase();
        let hits = 0;
        qWords.forEach(w => { if (w.length >= 2 && hay.includes(w)) { hits++; sc += 18; } });
        if (qWords.length && !hits) sc -= 50;
        if (dur > 0 && c.duration) { const diff = Math.abs(c.duration - dur); sc += diff <= 4 ? 35 : (diff <= 9 ? 20 : (diff > 20 ? -25 : 0)); }
        if (sc > bestSc) { bestSc = sc; best = c; }
      }
      if (bestSc >= 0) {
        return renderLyricsContent(best.syncedLyrics || best.plainLyrics || "", `LRCLIB • ${best.trackName || baseQuery}`);
      }
    }

    const artistParam = det?.singer || det?.movie || words[words.length - 1] || "";
    const titleParam = det?.songName || words.slice(0, 2).join(" ") || norm;
    if (artistParam && titleParam) {
      const ovhRes = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(artistParam)}/${encodeURIComponent(titleParam)}`);
      if (ovhRes.ok) {
        const ovhJson = await ovhRes.json();
        if (ovhJson.lyrics && ovhJson.lyrics.trim()) {
          return renderLyricsContent(ovhJson.lyrics.trim(), `Lyrics.ovh • ${titleParam}`);
        }
      }
    }

    if ($("lyricsBox")) {
      $("lyricsBox").innerHTML = `<div style="padding-top:26px;color:var(--muted);font-size:13px;">
        Lyrics not found in APIs for "${baseQuery}"<br/>
        <span style="font-size:11px;">Add <b>ℹ️ Details</b> or tap <b>🔍 Find</b> to Google & Paste</span>
      </div>`;
    }
  } catch (e) {
    if ($("lyricsBox")) $("lyricsBox").innerHTML = `<div style="padding-top:42px;color:var(--muted);">Offline — tap ⬆️ .LRC below</div>`;
  }
}

function renderLyricsContent(txt, badge = "") {
  parsedLyrics = []; currentRawLyricsText = txt || "";
  if (!$("lyricsBox")) return;
  const timed = txt.split("\n").map(l => {
    const m = l.match(/\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\](.*)/);
    return m ? { time: parseInt(m[1], 10) * 60 + parseFloat(m[2]), text: m[3].trim() } : null;
  }).filter(Boolean);
  const head = badge ? `<div style="font-size:10px;color:var(--muted);margin-bottom:6px;">Source: ${badge}</div>` : "";
  if (timed.length) {
    parsedLyrics = timed;
    $("lyricsBox").innerHTML = head + timed.map(l => `<div class="lyric-line" onclick="if(activeMedia){activeMedia.currentTime=Math.max(0, ${l.time} - lyricsTimeOffset);syncActiveLyricLine(true);}">${l.text || "♪"}</div>`).join("");
    syncActiveLyricLine(true);
  } else if (txt.trim()) {
    $("lyricsBox").innerHTML = head + `<div style="white-space:pre-line;font-size:14px;line-height:1.7;color:var(--text);">${txt}</div>`;
  }
}

function openLyricsSearchModal() {
  const s = currentIndex >= 0 ? allSongs[currentIndex] : null;
  const det = getSongDetails(s);
  const cur = $("songTitle") ? $("songTitle").textContent : "";
  if ($("pasteLyricsArea")) $("pasteLyricsArea").value = "";
  if ($("manualLyricsInput")) $("manualLyricsInput").value = det ? `${det.songName || ""} ${det.movie || ""}`.trim() : (cur !== "No Song Selected" ? normalizeLyricQuery(cur) : "");
  openModal("lyricsSearchModal");
  if ($("manualLyricsInput") && $("manualLyricsInput").value) executeManualLyricsSearch();
}

async function executeManualLyricsSearch() {
  const q = $("manualLyricsInput") ? $("manualLyricsInput").value.trim() : "";
  if (!q || !$("lyricsCandidateList")) return;
  $("lyricsCandidateList").innerHTML = `<div style="color:var(--muted);font-size:12px;padding:10px;">Searching "${q}"...</div>`;
  try {
    const res = await (await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`)).json();
    if (!Array.isArray(res) || !res.length) { $("lyricsCandidateList").innerHTML = `<div style="color:var(--muted);font-size:12px;padding:10px;">No API results. Use <b>🌐 Google Lyrics</b> above and paste into the box!</div>`; return; }
    lastSearchResults = res;
    $("lyricsCandidateList").innerHTML = res.slice(0, 15).map((r, i) => `<div class="lyr-candidate" onclick="selectLyricCandidate(${i})"><div style="font-weight:700;font-size:13px;">${r.trackName || q}</div><div style="font-size:11px;color:var(--muted);margin-top:2px;">${r.artistName || "Unknown"} ${r.albumName ? "• " + r.albumName : ""} • ${formatTime(r.duration)} • ${r.syncedLyrics ? "⚡ Synced" : "📄 Plain"}</div></div>`).join("");
  } catch (e) { $("lyricsCandidateList").innerHTML = `<div style="color:var(--danger);font-size:12px;padding:10px;">Network error</div>`; }
}

async function selectLyricCandidate(i) {
  const p = lastSearchResults[i];
  if (!p) return;
  const q = normalizeLyricQuery($("songTitle") ? $("songTitle").textContent : "");
  if (q) localStorage.setItem("vibe_lyr_pick_" + q.toLowerCase(), JSON.stringify(p));
  const txt = p.syncedLyrics || p.plainLyrics || "";
  renderLyricsContent(txt, p.trackName || "Selected");
  closeAllModals();
  if (!lyricsVisible) toggleLyricsView();
  const s = currentIndex >= 0 ? allSongs[currentIndex] : null;
  if (s && ghToken && s.repo !== "Local Phone") await saveLyricsStringToGitHubRepo(s.repo, cleanSongDisplayName(s.fileName || s.name), txt, false);
  else showToast("Lyrics applied!");
}

/* ================= PLAYBACK, VIDEO, PIP & EXTERNAL STREAM ================= */
let videoHudAutoHideTimer = null;

function setNativeStatusBarForVideo(hideBar) {
  try {
    if (window.AndroidVibe && typeof window.AndroidVibe.setVideoHudVisible === "function") {
      window.AndroidVibe.setVideoHudVisible(!!hideBar);
    }
  } catch (e) {}
}

function showVideoHudTemporarily(autoHideMs = 5000) {
  const vb = $("videoBox");
  if (!vb) return;
  clearTimeout(videoHudAutoHideTimer);
  vb.classList.remove("hud-hidden");
  setNativeStatusBarForVideo(true);

  if (videoLocked) return;

  const isFs = vb.classList.contains("fullscreen-mode");
  if (isFs || (videoEl && !videoEl.paused && isVideoMode)) {
    videoHudAutoHideTimer = setTimeout(() => {
      if (videoLocked) return;
      vb.classList.add("hud-hidden");
      if (!vb.classList.contains("fullscreen-mode")) {
        setNativeStatusBarForVideo(false);
      }
    }, autoHideMs);
  }
}

function hideVideoHudNow() {
  const vb = $("videoBox");
  if (!vb || videoLocked) return;
  clearTimeout(videoHudAutoHideTimer);
  vb.classList.add("hud-hidden");
  if (!vb.classList.contains("fullscreen-mode")) {
    setNativeStatusBarForVideo(false);
  }
}

function applyVideoLockVisualState() {
  const vb = $("videoBox");
  if (!vb) return;
  vb.classList.toggle("video-locked", !!videoLocked);
  if ($("vLockBtn")) {
    $("vLockBtn").textContent = videoLocked ? "🔒 Unlock" : "🔓 Lock";
  }
  if (videoLocked) {
    clearTimeout(videoHudAutoHideTimer);
    vb.classList.remove("hud-hidden");
    if (videoEl) videoEl.controls = false;
    setNativeStatusBarForVideo(true);
  } else {
    if (videoEl) videoEl.controls = false;
    showVideoHudTemporarily(5000);
  }
}

function playSongById(id) { const i = allSongs.findIndex(s => s.id === id); if (i !== -1) playAtIndex(i); }

async function playAtIndex(idx, startSec = 0) {
  if (idx < 0 || idx >= allSongs.length) return;
  activeExternalMediaUrl = "";
  currentIndex = idx; shuffleHistory.add(idx);
  const s = allSongs[idx], det = getSongDetails(s);
  const title = (det && det.songName) ? det.songName : cleanSongDisplayName(s.fileName || s.name);
  const sub = det ? ([det.movie, det.singer, det.year].filter(Boolean).join(" • ") || `${s.isVideo ? 'Video' : 'Audio'} • ${s.repo}`) : `${s.isVideo ? 'Video' : 'Audio'} • ${s.repo}`;
  currentRawFallbackUrl = s.rawUrl || "";
  applyDynamicSongColor(title + s.id);
  if ($("songTitle")) $("songTitle").textContent = title;
  if ($("songSub")) $("songSub").textContent = sub;
  updatePlayingSongLycBadge(s);
  if ($("miniPlayerTitle")) $("miniPlayerTitle").textContent = title;
  if ($("miniPlayerSub")) $("miniPlayerSub").textContent = sub;
  notifyNativePlaybackState(true);

  if (!s.isVideo && audioEl) {
    try { audioEl.crossOrigin = "anonymous"; } catch (e) {}
  }

  let url = s.url;
  try { const hit = await (await caches.open("vibe-offline-v1")).match(s.url); if (hit) url = URL.createObjectURL(await hit.blob()); } catch (e) {}
  setupMediaMode(s.isVideo, url, title, startSec, s, !s.isVideo);
  renderSongList(); updateBottomMiniPlayer();
  if (allSongs.length > 1) { const nx = allSongs[(idx + 1) % allSongs.length]; if (nx && !nx.isVideo && nextPreloader) nextPreloader.src = nx.url; }
}

function setupMediaMode(isVid, url, title, startSec = 0, songObj = null, allowAudioGraph = true, keepExistingSrc = false) {
  if (!keepExistingSrc) {
    try { if (audioEl) audioEl.pause(); } catch (e) {}
    try { if (videoEl) videoEl.pause(); } catch (e) {}
  }
  window.isVideoMode = isVid;
  isVideoMode = isVid;
  if ($("videoSubText")) $("videoSubText").textContent = "";
  if ($("audioSubText")) $("audioSubText").textContent = "";

  if (isVid) {
    videoLocked = false;
    if ($("videoBox") && videoEl && !$("videoBox").contains(videoEl)) $("videoBox").prepend(videoEl);
    if ($("discVisual")) $("discVisual").style.display = "none";
    if ($("lyricsWrapper")) { $("lyricsWrapper").style.display = "none"; $("lyricsWrapper").classList.remove("immersive"); }
    if ($("videoBox")) $("videoBox").style.display = "block";
    window.activeMedia = videoEl;
    activeMedia = videoEl;
    if (videoEl) { videoEl.muted = false; videoEl.volume = 1.0; videoEl.controls = false; }
    applyVideoLockVisualState();
    showVideoHudTemporarily(5000);
  } else {
    videoLocked = false;
    clearTimeout(videoHudAutoHideTimer);
    if ($("videoBox")) $("videoBox").classList.remove("video-locked", "hud-hidden");
    setNativeStatusBarForVideo(false);
    if ($("videoBox")) $("videoBox").style.display = "none";
    if ($("discVisual")) $("discVisual").style.display = lyricsVisible ? "none" : "flex";
    if ($("lyricsWrapper")) $("lyricsWrapper").style.display = lyricsVisible ? "flex" : "none";
    window.activeMedia = audioEl;
    activeMedia = audioEl;
    if (audioEl) { audioEl.muted = false; audioEl.volume = 1.0; }
  }

  if (keepExistingSrc && activeMedia && activeMedia.src) {
    if (isVid && videoEl) { videoEl.muted = false; videoEl.volume = 1.0; }
    if (activeMedia.paused) {
      activeMedia.play()?.then(() => setPlayIcons(true)).catch(() => {});
    }
    return;
  }

  savedPipVideoTime = startSec || 0;
  if ($("bufferBadge")) $("bufferBadge").classList.add("show");
  if (!activeMedia) return;
  activeMedia.src = url;
  activeMedia.load();
  activeMedia.playbackRate = playbackSpeed;
  if (allowAudioGraph && !isVid) ensureAudioBoost(activeMedia, true);

  let lyrDone = false;
  const loadLyr = d => { if (!lyrDone && !isVid) { lyrDone = true; fetchAutoLyrics(title, d, songObj); } };
  activeMedia.onloadedmetadata = () => {
    if (startSec > 0 && startSec < activeMedia.duration - 2) activeMedia.currentTime = startSec;
    if (isVid && videoEl) { videoEl.muted = false; videoEl.volume = 1.0; }
    updateTimeUI(); loadLyr(activeMedia.duration || 0);
  };
  activeMedia.play()?.then(() => {
    if (isVid && videoEl) { videoEl.muted = false; videoEl.volume = 1.0; showVideoHudTemporarily(5000); }
    setPlayIcons(true); loadLyr(activeMedia.duration || 0);
  }).catch(e => { if (e?.name !== "AbortError") setPlayIcons(false); });
}

window.playExternalStream = function(url, name, mime) {
  if (!url) return;
  if (!$("songTitle") || !videoEl) {
    window.__pendingExternalMedia = [url, name, mime];
    return;
  }
  if (activeExternalMediaUrl === url && videoEl.src === url && !videoEl.paused) {
    return;
  }
  activeExternalMediaUrl = url;
  const isVid = (mime && mime.toLowerCase().startsWith("video/")) || /\.(mp4|mkv|webm|mov|avi|3gp|m4v)$/i.test(name || url);
  const title = cleanSongDisplayName(name || "External Media");
  currentRawFallbackUrl = "";
  applyDynamicSongColor(title + Date.now());
  if (activeTab !== "home") {
    activeTab = "home";
    document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
    document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
    if ($("view-home")) $("view-home").classList.add("active");
    if ($("nav-home")) $("nav-home").classList.add("active");
  }
  if ($("songTitle")) $("songTitle").textContent = title;
  if ($("songSub")) $("songSub").textContent = `${isVid ? 'Video' : 'Audio'} • File Manager`;
  updatePlayingSongLycBadge(null);
  if ($("miniPlayerTitle")) $("miniPlayerTitle").textContent = title;
  if ($("miniPlayerSub")) $("miniPlayerSub").textContent = "File Manager";
  notifyNativePlaybackState(true);
  if (!isVid && audioEl) {
    try { audioEl.removeAttribute("crossorigin"); audioEl.crossOrigin = null; } catch (e) {}
  }
  setupMediaMode(isVid, url, title, 0, { name: title, fileName: name || title, repo: "Local Phone" }, false, false);
  if (isVid) {
    videoEl.muted = false;
    videoEl.volume = 1.0;
  }
  updateBottomMiniPlayer();
};

function togglePlay() {
  if (!activeMedia || !activeMedia.src) return allSongs.length ? playAtIndex(0) : null;
  if (activeMedia.paused) {
    if (!isVideoMode) ensureAudioBoost(activeMedia, true);
    if (isVideoMode && videoEl) { videoEl.muted = false; videoEl.volume = 1.0; showVideoHudTemporarily(5000); }
    activeMedia.play().catch(() => {});
    setPlayIcons(true);
  } else {
    activeMedia.pause();
    setPlayIcons(false);
  }
}

function setPlayIcons(p) {
  if ($("playBtn")) $("playBtn").textContent = p ? "⏸" : "▶";
  if ($("miniPlayBtn")) $("miniPlayBtn").textContent = p ? "⏸" : "▶";
  if ($("discSpinner")) $("discSpinner").classList.toggle("playing", p);
  if ($("discVisual")) $("discVisual").classList.toggle("active-beat", p && !isVideoMode);
  if ($("miniPlayerThumb")) $("miniPlayerThumb").classList.toggle("playing", p);
  notifyNativePlaybackState(!!p);
}

function nextSong() {
  if (!allSongs.length) return;
  if (isShuffle) {
    if (shuffleHistory.size >= allSongs.length) shuffleHistory.clear();
    const unplayed = allSongs.map((_, i) => i).filter(i => !shuffleHistory.has(i));
    return playAtIndex(unplayed[Math.floor(Math.random() * unplayed.length)]);
  }
  playAtIndex((currentIndex + 1) % allSongs.length);
}

function prevSong() {
  if (!allSongs.length) return;
  if (activeMedia && activeMedia.currentTime > 4) { activeMedia.currentTime = 0; return; }
  playAtIndex((currentIndex - 1 + allSongs.length) % allSongs.length);
}

function toggleShuffle() {
  isShuffle = !isShuffle; shuffleHistory.clear();
  if (currentIndex >= 0) shuffleHistory.add(currentIndex);
  if ($("shuffleBtn")) $("shuffleBtn").classList.toggle("active", isShuffle);
  showToast(isShuffle ? "Smart Shuffle ON" : "Shuffle OFF");
}

function toggleRepeat() {
  isRepeat = !isRepeat;
  if ($("repeatBtn")) $("repeatBtn").classList.toggle("active", isRepeat);
  showToast(isRepeat ? "Repeat One ON" : "Repeat OFF");
}
function seekMedia(pct) { if (activeMedia && activeMedia.duration) { activeMedia.currentTime = (pct / 100) * activeMedia.duration; syncActiveLyricLine(true); } }
function formatTime(sec) { if (!sec || isNaN(sec)) return "0:00"; return `${Math.floor(sec / 60)}:${Math.floor(sec % 60) < 10 ? "0" : ""}${Math.floor(sec % 60)}`; }

function updateTimeUI() {
  const cur = activeMedia ? (activeMedia.currentTime || 0) : 0;
  const dur = activeMedia ? (activeMedia.duration || 0) : 0;
  if ($("curTime")) $("curTime").textContent = formatTime(cur);
  if ($("durTime")) $("durTime").textContent = formatTime(dur);
  if (dur > 0 && $("seekBar")) $("seekBar").value = (cur / dur) * 100;
  if (isVideoMode && cur > 0.2) savedPipVideoTime = cur;
  if (parsedLyrics.length && lyricsVisible) syncActiveLyricLine(false);
  if (subtitleCues.length) {
    const cue = subtitleCues.find(c => cur >= c.start && cur <= c.end);
    if ($("videoSubText")) $("videoSubText").textContent = isVideoMode && cue ? cue.text : "";
    if ($("audioSubText")) $("audioSubText").textContent = !isVideoMode && cue ? cue.text : "";
  }
  if (currentIndex >= 0 && Math.floor(cur) % 3 === 0 && cur > 2) {
    localStorage.setItem("vibe_resume_state", JSON.stringify({ id: allSongs[currentIndex].id, time: cur }));
  }
}

[audioEl, videoEl].forEach(el => {
  if (!el) return;
  el.addEventListener("waiting", () => { if ($("bufferBadge")) $("bufferBadge").classList.add("show"); });
  el.addEventListener("playing", () => {
    if ($("bufferBadge")) $("bufferBadge").classList.remove("show");
    if (el === videoEl) { videoEl.muted = false; videoEl.volume = 1.0; showVideoHudTemporarily(5000); }
    setPlayIcons(true);
  });
  el.addEventListener("pause", () => {
    if (!document.body.classList.contains("in-system-pip")) setPlayIcons(false);
  });
  el.addEventListener("canplay", () => { if ($("bufferBadge")) $("bufferBadge").classList.remove("show"); });
  el.addEventListener("error", () => switchToRawFallback());
  el.addEventListener("timeupdate", updateTimeUI);
  el.addEventListener("ended", () => {
    if (el === videoEl) setNativeStatusBarForVideo(false);
    isRepeat ? (el.currentTime = 0, el.play()) : nextSong();
  });
});

function setSleepTimer(min) {
  clearInterval(sleepInterval); closeAllModals();
  if (min <= 0) {
    sleepEndTime = 0;
    if ($("sleepCountdownLabel")) $("sleepCountdownLabel").textContent = "";
    if ($("sleepTopBtn")) $("sleepTopBtn").classList.remove("active");
    return showToast("Sleep Timer Off");
  }
  sleepEndTime = Date.now() + min * 60000;
  if ($("sleepTopBtn")) $("sleepTopBtn").classList.add("active");
  showToast(`Sleep Timer: ${min} min`);
  sleepInterval = setInterval(() => {
    const rem = sleepEndTime - Date.now();
    if (rem <= 0) {
      clearInterval(sleepInterval);
      if (activeMedia) activeMedia.pause();
      setPlayIcons(false);
      if ($("sleepCountdownLabel")) $("sleepCountdownLabel").textContent = "";
      if ($("sleepTopBtn")) $("sleepTopBtn").classList.remove("active");
      showToast("😴 Sleep Timer stopped playback");
    } else if ($("sleepCountdownLabel")) {
      $("sleepCountdownLabel").textContent = `⏱️ ${Math.floor(rem / 60000)}:${Math.floor((rem % 60000) / 1000) < 10 ? "0" : ""}${Math.floor((rem % 60000) / 1000)}`;
    }
  }, 1000);
}

function cyclePlaybackSpeed() {
  const s = [0.75, 1.0, 1.25, 1.5, 2.0];
  playbackSpeed = s[(s.indexOf(playbackSpeed) + 1) % s.length];
  if (activeMedia) activeMedia.playbackRate = playbackSpeed;
  if ($("speedBtn")) { $("speedBtn").textContent = `⚡ ${playbackSpeed}x`; $("speedBtn").classList.toggle("on", playbackSpeed !== 1.0); }
}

function cycleAudioBoost() {
  const l = [1.0, 1.5, 2.0];
  audioBoostLevel = l[(l.indexOf(audioBoostLevel) + 1) % l.length];
  ensureAudioBoost(activeMedia, true); if (gainNode) gainNode.gain.value = audioBoostLevel;
  if ($("boostBtn")) { $("boostBtn").textContent = `🔊 ${Math.round(audioBoostLevel * 100)}%`; $("boostBtn").classList.toggle("on", audioBoostLevel > 1.0); }
  showToast(`Audio Boost: ${Math.round(audioBoostLevel * 100)}%`);
}

let lastTapTime = 0;
if ($("videoBox")) {
  $("videoBox").addEventListener("click", e => {
    if (e.target.closest(".video-overlay-bar")) return;
    if (videoLocked) return;

    const vb = $("videoBox");
    const isCurrentlyHidden = vb.classList.contains("hud-hidden");

    const now = Date.now();
    if (now - lastTapTime < 300) {
      const rect = e.currentTarget.getBoundingClientRect();
      const fwd = (e.clientX - rect.left) > rect.width / 2;
      if (videoEl) {
        videoEl.currentTime = fwd ? Math.min(videoEl.duration || 0, videoEl.currentTime + 10) : Math.max(0, videoEl.currentTime - 10);
      }
      showGestureFlash(fwd ? "⏩ +10s" : "⏪ -10s");
      showVideoHudTemporarily(5000);
    } else {
      if (isCurrentlyHidden) {
        showVideoHudTemporarily(5000);
      } else {
        hideVideoHudNow();
      }
    }
    lastTapTime = now;
  });
}
function showGestureFlash(t) { const f = $("gestureFlash"); if (!f) return; f.textContent = t; f.classList.add("show"); clearTimeout(f._t); f._t = setTimeout(() => f.classList.remove("show"), 650); }
function toggleVideoLock() {
  videoLocked = !videoLocked;
  applyVideoLockVisualState();
}
function cycleVideoFit() {
  if (videoLocked || !videoEl) return;
  const m = ["contain", "cover", "fill"], lbl = { contain: "⛶ Fit", cover: "⛶ Zoom", fill: "⛶ Stretch" };
  videoFitMode = m[(m.indexOf(videoFitMode) + 1) % m.length];
  videoEl.style.objectFit = videoFitMode;
  if ($("vFitBtn")) $("vFitBtn").textContent = lbl[videoFitMode];
  showVideoHudTemporarily(5000);
}
async function toggleVideoFullscreen() {
  if (videoLocked) return;
  const v = $("videoBox");
  if (!v) return;
  const enter = !v.classList.contains("fullscreen-mode");
  v.classList.toggle("fullscreen-mode", enter);
  if ($("vFullBtn")) $("vFullBtn").textContent = enter ? "✕ Exit" : "⛶ Full";
  setNativeStatusBarForVideo(enter || isVideoMode);
  showVideoHudTemporarily(5000);
  if (enter) pushNavHistoryState("fullscreen-video");
  try {
    if (enter) { await v.requestFullscreen?.(); await screen.orientation?.lock?.("landscape"); }
    else { if (document.fullscreenElement) await document.exitFullscreen(); screen.orientation?.unlock?.(); }
  } catch (e) {}
}

window.onNativePiPChanged = p => {
  document.body.classList.toggle("in-system-pip", !!p);
  if (p) setNativeStatusBarForVideo(false);
  if (p && (window.isVideoMode || isVideoMode) && videoEl && videoEl.currentTime > 0) {
    savedPipVideoTime = videoEl.currentTime;
  }
  if (window.isVideoMode || isVideoMode) {
    if (activeTab !== "home") {
      activeTab = "home";
      document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
      document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
      if ($("view-home")) $("view-home").classList.add("active");
      if ($("nav-home")) $("nav-home").classList.add("active");
    }
    if ($("videoBox") && videoEl && !$("videoBox").contains(videoEl)) $("videoBox").prepend(videoEl);
    if ($("videoBox")) $("videoBox").style.display = "block";
    if ($("discVisual")) $("discVisual").style.display = "none";
    window.activeMedia = videoEl;
    activeMedia = videoEl;
    if (videoEl) {
      videoEl.muted = false;
      videoEl.volume = 1.0;
      if (!p && savedPipVideoTime > 0 && Math.abs((videoEl.currentTime || 0) - savedPipVideoTime) > 1.2) {
        try { videoEl.currentTime = savedPipVideoTime; } catch (e) {}
      }
      if (videoEl.src && videoEl.paused) {
        videoEl.play().then(() => setPlayIcons(true)).catch(() => {});
      }
    }
  }
  updateBottomMiniPlayer();
};

function triggerSystemPiP() {
  if ((window.isVideoMode || isVideoMode) && videoEl && videoEl.currentTime > 0) {
    savedPipVideoTime = videoEl.currentTime;
  }
  if (window.AndroidVibe?.enterPiP) window.AndroidVibe.enterPiP();
  else if (videoEl) videoEl.requestPictureInPicture?.().catch(() => {});
}

function checkMiniPipVisibility() {
  if (!$("miniPipBox") || !videoEl) return;
  const show = isVideoMode && !videoEl.paused && !$("videoBox")?.classList.contains("fullscreen-mode") && !document.body.classList.contains("in-system-pip") && (window.scrollY > 260 || activeTab !== "home");
  $("miniPipBox").style.display = show ? "block" : "none";
  if (show && $("miniPipSlot") && !$("miniPipSlot").contains(videoEl)) $("miniPipSlot").appendChild(videoEl);
  else if (!show && $("videoBox") && !$("videoBox").contains(videoEl)) $("videoBox").prepend(videoEl);
}
window.addEventListener("scroll", () => { checkMiniPipVisibility(); updateBottomMiniPlayer(); });
function closeMiniPip() { try { videoEl.pause(); } catch (e) {} setNativeStatusBarForVideo(false); setPlayIcons(false); if ($("miniPipBox")) $("miniPipBox").style.display = "none"; }

function handleSubtitleUpload(e) {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => { subtitleCues = parseSrtOrVtt(r.result); showToast(`Loaded ${subtitleCues.length} subtitle lines`); };
  r.readAsText(f);
}
function parseSrtOrVtt(raw) {
  const toSec = ts => { const p = ts.replace(",", ".").split(":").map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : (p.length === 2 ? p[0] * 60 + p[1] : 0); };
  return raw.replace(/\r/g, "").split("\n\n").map(b => {
    const lines = b.split("\n").filter(Boolean), tl = lines.find(l => l.includes("-->"));
    if (!tl) return null;
    const [s, e] = tl.split("-->").map(x => toSec(x.trim()));
    return { start: s, end: e, text: lines.slice(lines.indexOf(tl) + 1).join(" ").replace(/<[^>]+>/g, "") };
  }).filter(Boolean);
}

/* ================= CUMULATIVE BATCH UPLOAD & LOCAL FILES ================= */
function renderBatchQueuePreview() {
  const lbl = $("batchPickLabel"), prev = $("batchSelectedPreview");
  if (!lbl || !prev) return;
  if (!selectedBatchFiles.length) { lbl.textContent = "Tap to add songs to upload queue"; lbl.style.color = "var(--muted)"; prev.style.display = "none"; return; }
  lbl.textContent = `✅ ${selectedBatchFiles.length} file(s) in queue (Tap to add more)`; lbl.style.color = "var(--accent)";
  prev.style.display = "block";
  prev.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px;border-bottom:1px solid rgba(255,255,255,0.1);padding-bottom:4px;"><b>Upload Queue (${selectedBatchFiles.length})</b><span onclick="selectedBatchFiles=[];renderBatchQueuePreview()" style="color:var(--danger);cursor:pointer;font-weight:800;">🗑️ Clear</span></div>` +
    selectedBatchFiles.map((f, i) => `<div style="display:flex;justify-content:space-between;padding:3px 0;"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-right:8px;">${i + 1}. ${cleanSongDisplayName(f.name)}</span><span onclick="selectedBatchFiles.splice(${i},1);renderBatchQueuePreview()" style="color:var(--danger);cursor:pointer;font-weight:800;">✕</span></div>`).join("");
}
function onBatchFilesSelected(e) {
  Array.from(e.target.files || []).forEach(f => { if (!selectedBatchFiles.some(x => x.name === f.name && x.size === f.size)) selectedBatchFiles.push(f); });
  e.target.value = ""; renderBatchQueuePreview();
}
async function startBatchGitHubUpload() {
  const files = [...selectedBatchFiles], repo = $("uploadRepoSelect") ? $("uploadRepoSelect").value : "", status = $("uploadStatusText");
  if (!ghToken) { showToast("Set GitHub Token first!"); return openModal("settingsModal"); }
  if (!files.length) return showToast("Select files first");
  if ($("batchUploadBtn")) $("batchUploadBtn").disabled = true;
  let ok = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i], ext = f.name.includes(".") ? f.name.substring(f.name.lastIndexOf(".")) : ".mp3";
    const title = cleanSongDisplayName(f.name) || `Song_${i + 1}`, fileName = `${title}${ext}`;
    if (status) status.textContent = `⏳ Uploading (${i + 1}/${files.length}): ${fileName}...`;
    try {
      const api = `https://api.github.com/repos/${ghUser}/${repo}/contents/${encodeURIComponent(fileName)}`;
      let sha = null;
      const chk = await fetch(`${api}?t=${Date.now()}`, { headers: ghHeaders(), cache: "no-store" });
      if (chk.ok) sha = (await chk.json()).sha;
      const body = { message: `Add ${fileName}`, content: await fileToBase64(f) };
      if (sha) body.sha = sha;
      const res = await fetch(api, { method: "PUT", headers: ghHeaders(true), body: JSON.stringify(body) });
      if (res.ok) {
        const d = await res.json(); ok++;
        const raw = d.content?.download_url || `https://raw.githubusercontent.com/${ghUser}/${repo}/main/${encodeURIComponent(fileName)}`;
        const obj = { id: `${repo}/${fileName}`, name: title, fileName, repo, url: toFastCdnUrl(ghUser, repo, fileName, f.size, raw), rawUrl: raw, sha: d.content?.sha || "", size: f.size || 0, addedAt: Date.now() + i, isVideo: /\.(mp4|mkv|webm)$/i.test(fileName), justUploaded: true };
        const idx = allSongs.findIndex(x => x.id.toLowerCase() === obj.id.toLowerCase());
        if (idx !== -1) allSongs[idx] = obj; else allSongs.unshift(obj);
        localStorage.setItem("vibe_songs_cache", JSON.stringify(allSongs.filter(x => x.repo !== "Local Phone")));
        renderRepoChips(); renderSongList(); refreshRepoStats(false);
      }
    } catch (e) {}
  }
  if ($("batchUploadBtn")) $("batchUploadBtn").disabled = false;
  if (ok > 0) {
    if (status) status.textContent = `✅ Uploaded ${ok}/${files.length} files!`;
    showToast(`✅ ${ok} files added!`); selectedBatchFiles = []; renderBatchQueuePreview(); await syncAllRepositories();
  }
}

function loadLocalFiles(e) {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  if ($("localPickLabel")) $("localPickLabel").textContent = `✅ ${files.length} local file(s) loaded`;
  files.forEach((f, i) => allSongs.unshift({ id: `local_${Date.now()}_${i}`, name: cleanSongDisplayName(f.name), fileName: f.name, repo: "Local Phone", url: URL.createObjectURL(f), addedAt: Date.now() + i, isVideo: f.type.startsWith("video/") || /\.(mp4|mkv|webm)$/i.test(f.name) }));
  renderRepoChips(); renderSongList(); playAtIndex(0); switchTab("home", true);
}

function toggleFavorite(id) {
  playlists.Favorites = playlists.Favorites || [];
  const i = playlists.Favorites.indexOf(id);
  if (i === -1) { playlists.Favorites.push(id); showToast("Added to ❤️ Favorites"); }
  else { playlists.Favorites.splice(i, 1); showToast("Removed from Favorites"); }
  localStorage.setItem("vibe_playlists", JSON.stringify(playlists)); renderRepoChips(); renderSongList();
}
function createNewPlaylist() { const n = prompt("New Playlist Name:"); if (n?.trim()) { playlists[n.trim()] = []; localStorage.setItem("vibe_playlists", JSON.stringify(playlists)); renderPlaylists(); } }
function renderPlaylists() {
  if (!$("playlistContainer")) return;
  $("playlistContainer").innerHTML = Object.keys(playlists).map(n => `<div style="display:flex;justify-content:space-between;align-items:center;background:var(--bg);padding:10px 12px;border-radius:12px;border:1px solid var(--border);"><div onclick="setPlaylistFilter('${n}');switchTab('home',true)" style="cursor:pointer;"><div style="font-weight:700;font-size:14px;">🎵 ${n}</div><div style="font-size:11px;color:var(--muted);">${(playlists[n] || []).length} songs</div></div><button class="tool-chip on" onclick="downloadPlaylistOffline('${n}')">⬇️ Offline All</button></div>`).join("");
}
async function downloadPlaylistOffline(pl) {
  const targets = allSongs.filter(s => (playlists[pl] || []).includes(s.id));
  if (!targets.length) return showToast("Playlist is empty");
  showToast(`Caching ${targets.length} songs...`);
  const cache = await caches.open("vibe-offline-v1");
  let done = 0;
  for (const s of targets) { try { await cache.add(s.url); done++; } catch (e) {} }
  showToast(`✅ ${done}/${targets.length} saved offline!`);
}

function scanDuplicates() {
  if (!$("duplicateResults")) return;
  const seen = new Map(), dupes = [];
  allSongs.forEach(s => { const k = cleanSongDisplayName(s.fileName || s.name).toLowerCase().replace(/[^a-z0-9]/g, ""); seen.has(k) ? dupes.push({ a: seen.get(k), b: s }) : seen.set(k, s); });
  $("duplicateResults").innerHTML = !dupes.length ? `<div style="color:var(--accent);font-size:13px;">✅ No duplicates!</div>` :
    dupes.map(d => `<div style="background:var(--bg);padding:9px;border-radius:10px;border:1px solid var(--border);margin-top:6px;font-size:12px;"><b>${cleanSongDisplayName(d.b.fileName || d.b.name)}</b><br/><span style="color:var(--muted);">In <b>${d.a.repo}</b> & <b>${d.b.repo}</b></span></div>`).join("");
}

async function autoRenameMessySongs() {
  if (!ghToken) { showToast("Set GitHub Token first!"); return openModal("settingsModal"); }
  const messy = allSongs.filter(s => s.fileName && (/^\d{8,16}[\s_-]*/.test(s.fileName) || /\[.*?\]|320kbps|128kbps|pagalworld|naasongs/i.test(s.fileName)));
  if (!messy.length) return showToast("✅ All filenames already clean!");
  showToast(`Cleaning ${messy.length} filenames...`);
  for (const s of messy) {
    const base = cleanSongDisplayName(s.fileName).replace(/pagalworld|naasongs/gi, "").replace(/\s+/g, " ").trim();
    if (base) await renameOrMoveGitHubSong(s, s.repo, base);
  }
  await syncAllRepositories();
}

/* ================= BOOT & RESUME ================= */
(async function init() {
  try {
    sync8DInputsUI();
    renderRepoChips();
    renderSongList();
    if (Array.isArray(window.__pendingExternalMedia)) {
      const q = window.__pendingExternalMedia;
      window.__pendingExternalMedia = null;
      window.playExternalStream(q[0], q[1], q[2]);
    }
    await discoverSongRepos(false);
    await syncAllRepositories();
    if (!window.isVideoMode && (!activeMedia || !activeMedia.src)) {
      const saved = JSON.parse(localStorage.getItem("vibe_resume_state") || "null");
      if (saved?.id) {
        const idx = allSongs.findIndex(s => s.id.toLowerCase() === saved.id.toLowerCase());
        if (idx !== -1) {
          currentIndex = idx;
          const s = allSongs[idx], det = getSongDetails(s);
          const title = (det && det.songName) ? det.songName : cleanSongDisplayName(s.fileName || s.name);
          applyDynamicSongColor(title + s.id);
          if ($("songTitle")) $("songTitle").textContent = title;
          if ($("songSub")) $("songSub").textContent = `Resume from ${formatTime(saved.time)} • ${s.repo}`;
          updatePlayingSongLycBadge(s);
          if ($("miniPlayerTitle")) $("miniPlayerTitle").textContent = title;
          if ($("miniPlayerSub")) $("miniPlayerSub").textContent = s.repo;
          notifyNativePlaybackState(false);
          activeMedia = s.isVideo ? videoEl : audioEl;
          if (activeMedia) {
            activeMedia.src = s.url;
            activeMedia.onloadedmetadata = () => { if (saved.time < activeMedia.duration) activeMedia.currentTime = saved.time; updateTimeUI(); fetchAutoLyrics(title, activeMedia.duration || 0, s); };
          }
          renderSongList(); updateBottomMiniPlayer();
        }
      }
    }
  } catch (e) {}
})();
