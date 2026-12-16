function escapeScriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export function renderGidkamiIconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#14141d"/>
      <stop offset="100%" stop-color="#09090d"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ff2e55"/>
      <stop offset="100%" stop-color="#ff6b4a"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <circle cx="256" cy="256" r="156" fill="none" stroke="url(#accent)" stroke-width="28"/>
  <path d="M214 176l134 80-134 80V176z" fill="url(#accent)"/>
</svg>`;
}

export function renderWebManifest() {
  return JSON.stringify(
    {
      name: "Gidkami",
      short_name: "Gidkami",
      description: "Short-form social video platform for iOS, macOS, Android, and Web.",
      start_url: "/app",
      scope: "/",
      display: "standalone",
      background_color: "#09090d",
      theme_color: "#fe2c55",
      orientation: "portrait",
      icons: [
        {
          src: "/icon.svg",
          sizes: "any",
          type: "image/svg+xml",
          purpose: "any maskable"
        }
      ]
    },
    null,
    2
  );
}

export function renderGidkamiWebAppHtml({
  supabaseUrl,
  supabaseAnonKey,
  initialVideoId = ""
}) {
  const safeConfig = escapeScriptJson({
    supabaseUrl: String(supabaseUrl || "").trim().replace(/\/+$/, ""),
    supabaseAnonKey: String(supabaseAnonKey || "").trim(),
    initialVideoId: String(initialVideoId || "").trim()
  });

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="Gidkami" />
  <meta name="theme-color" content="#09090d" />
  <title>Gidkami</title>
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="apple-touch-icon" href="/icon.svg" />
  <link rel="icon" href="/icon.svg" type="image/svg+xml" />
  <style>
    :root {
      --bg: #09090d;
      --surface: #14141d;
      --surface-2: #1e1e2b;
      --border: #2a2a3a;
      --red: #fe2c55;
      --red-soft: #ff6b86;
      --text: #f7f7fb;
      --muted: #9e9eb8;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0; padding: 0; height: 100%; background: var(--bg); color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      overscroll-behavior-y: contain;
    }
    .shell {
      max-width: 480px; margin: 0 auto; height: 100dvh; display: flex; flex-direction: column;
      background: var(--bg); position: relative; border-left: 1px solid #161620; border-right: 1px solid #161620;
    }
    .main { flex: 1; overflow-y: auto; position: relative; }
    .hidden { display: none !important; }

    /* Feed */
    .feed-header {
      position: fixed; top: env(safe-area-inset-top, 0px); left: 50%; transform: translateX(-50%);
      width: 100%; max-width: 480px; z-index: 20; display: flex; align-items: center;
      justify-content: space-between; padding: 12px 14px;
      background: linear-gradient(to bottom, rgba(9,9,13,0.86), rgba(9,9,13,0));
    }
    .brand { font-weight: 800; letter-spacing: 1px; color: var(--red); font-size: 15px; }
    .pill-tabs { display: flex; gap: 6px; background: rgba(20,20,29,0.75); padding: 4px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.08); }
    .pill-tab {
      border: 0; background: transparent; color: var(--muted); font-weight: 600; font-size: 13px;
      padding: 6px 12px; border-radius: 999px; cursor: pointer;
    }
    .pill-tab.active { background: var(--red); color: #fff; }
    .feed-scroll {
      height: 100%; overflow-y: scroll; scroll-snap-type: y mandatory;
      scrollbar-width: none;
    }
    .feed-scroll::-webkit-scrollbar { display: none; }
    .video-slide {
      height: calc(100dvh - 64px - env(safe-area-inset-bottom, 0px));
      scroll-snap-align: start; scroll-snap-stop: always;
      position: relative; background: #000; display: flex; align-items: center; justify-content: center;
      overflow: hidden;
    }
    .video-slide video {
      width: 100%; height: 100%; object-fit: cover; background: #000;
    }
    .video-overlay-bottom {
      position: absolute; left: 0; right: 72px; bottom: 0; padding: 18px 14px;
      background: linear-gradient(to top, rgba(0,0,0,0.84), rgba(0,0,0,0));
      pointer-events: auto;
    }
    .creator-row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; flex-wrap: wrap; }
    .creator-handle { font-weight: 700; font-size: 15px; color: #fff; cursor: pointer; background: none; border: 0; padding: 0; }
    .follow-chip {
      border: 1px solid rgba(255,255,255,0.28); background: var(--red); color: #fff;
      font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; cursor: pointer;
    }
    .follow-chip.following { background: rgba(255,255,255,0.14); }
    .caption-text { font-size: 14px; line-height: 1.4; color: #f1f1f7; margin: 0 0 6px; word-break: break-word; }
    .meta-line { font-size: 12px; color: #cfcfe2; display: flex; gap: 10px; flex-wrap: wrap; }
    .action-rail {
      position: absolute; right: 10px; bottom: 18px; display: flex; flex-direction: column;
      align-items: center; gap: 14px; z-index: 10;
    }
    .rail-btn {
      background: rgba(15,15,24,0.62); border: 1px solid rgba(255,255,255,0.12);
      color: #fff; width: 48px; height: 48px; border-radius: 50%; cursor: pointer;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      font-size: 18px; backdrop-filter: blur(8px);
    }
    .rail-btn.active { color: var(--red); border-color: var(--red); }
    .rail-btn.saved { color: #ffd166; border-color: #ffd166; }
    .rail-count { font-size: 11px; color: #eee; margin-top: 2px; font-weight: 600; text-align: center; }

    /* Panels */
    .panel { padding: calc(14px + env(safe-area-inset-top, 0px)) 16px 24px; }
    .panel h2 { margin: 0 0 12px; font-size: 20px; }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 16px;
      padding: 14px; margin-bottom: 12px;
    }
    .input, .select, .textarea {
      width: 100%; background: var(--surface-2); border: 1px solid var(--border);
      color: var(--text); border-radius: 12px; padding: 11px 12px; font-size: 14px;
      margin-bottom: 10px; font-family: inherit;
    }
    .btn {
      background: var(--red); color: #fff; border: 0; border-radius: 999px; padding: 11px 18px;
      font-weight: 700; font-size: 14px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    }
    .btn.secondary { background: var(--surface-2); border: 1px solid var(--border); color: var(--text); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
    .tile {
      aspect-ratio: 9/14; background: var(--surface-2); border-radius: 8px; overflow: hidden;
      position: relative; cursor: pointer; border: 0; padding: 0; color: #fff; text-align: left;
    }
    .tile img, .tile video { width: 100%; height: 100%; object-fit: cover; display: block; }
    .tile-meta {
      position: absolute; left: 6px; bottom: 6px; font-size: 11px; font-weight: 700;
      text-shadow: 0 1px 4px #000;
    }
    .chip-row { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 8px; margin-bottom: 10px; }
    .chip {
      border: 1px solid var(--border); background: var(--surface); color: var(--muted);
      border-radius: 999px; padding: 6px 12px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap;
    }
    .chip.active { background: var(--red); border-color: var(--red); color: #fff; }

    /* Bottom Nav */
    .bottom-nav {
      height: calc(64px + env(safe-area-inset-bottom, 0px));
      padding-bottom: env(safe-area-inset-bottom, 0px);
      background: #0d0d14; border-top: 1px solid var(--border);
      display: grid; grid-template-columns: repeat(5, 1fr); align-items: center; z-index: 30;
    }
    .nav-btn {
      background: none; border: 0; color: var(--muted); display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 3px; font-size: 11px; font-weight: 600;
      cursor: pointer; height: 100%;
    }
    .nav-btn.active { color: #fff; }
    .nav-plus {
      background: linear-gradient(135deg, var(--red), #ff6b4a); color: #fff;
      padding: 6px 14px; border-radius: 10px; font-weight: 800; font-size: 16px;
    }

    /* Drawer / Modal */
    .modal-backdrop {
      position: fixed; inset: 0; background: rgba(0,0,0,0.72); z-index: 50;
      display: flex; align-items: flex-end; justify-content: center;
    }
    .sheet {
      width: 100%; max-width: 480px; max-height: 82dvh; background: var(--surface);
      border-top-left-radius: 22px; border-top-right-radius: 22px; border: 1px solid var(--border);
      padding: 16px; display: flex; flex-direction: column; overflow: hidden;
    }
    .sheet-body { overflow-y: auto; flex: 1; padding: 8px 0; }
    .row-between { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .toast {
      position: fixed; top: calc(56px + env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%);
      background: #1f2030; color: #fff; border: 1px solid var(--border); border-radius: 999px;
      padding: 8px 16px; font-size: 13px; font-weight: 600; z-index: 80; max-width: 90%;
      box-shadow: 0 8px 24px rgba(0,0,0,0.45);
    }
    .muted { color: var(--muted); font-size: 13px; }
    .badge-ios {
      font-size: 11px; color: #ffd166; background: rgba(255,209,102,0.12);
      border: 1px solid rgba(255,209,102,0.3); padding: 3px 8px; border-radius: 999px;
    }
  </style>
</head>
<body>
<div class="shell">
  <div id="toast" class="toast hidden"></div>

  <main class="main">
    <!-- HOME FEED -->
    <section id="view-feed" style="height:100%;">
      <div class="feed-header">
        <span class="brand">GIDKAMI</span>
        <div class="pill-tabs">
          <button class="pill-tab active" data-feed-tab="foryou">For You</button>
          <button class="pill-tab" data-feed-tab="following">Following</button>
        </div>
        <button id="header-auth-btn" class="pill-tab" style="background:rgba(255,255,255,0.1);color:#fff;">Sign In</button>
      </div>
      <div id="feed-scroll" class="feed-scroll"></div>
    </section>

    <!-- EXPLORE -->
    <section id="view-explore" class="panel hidden">
      <div class="row-between">
        <h2>Explore</h2>
        <span class="badge-ios">iOS / Mac / Web</span>
      </div>
      <input id="explore-search" class="input" placeholder="Search captions, #hashtags, or @creators" />
      <div id="explore-cats" class="chip-row"></div>
      <div id="explore-grid" class="grid-3"></div>
    </section>

    <!-- CREATE / UPLOAD -->
    <section id="view-upload" class="panel hidden">
      <h2>Create &amp; Publish</h2>
      <div class="card">
        <p class="muted" style="margin-top:0;">Record with your iPhone/iPad/Mac camera or choose a video from Photos (MP4, MOV, WebM up to 100 MB).</p>
        <input id="upload-file" type="file" accept="video/mp4,video/quicktime,video/webm,.mov,.mp4,.webm" class="input" />
        <video id="upload-preview" controls playsinline class="hidden" style="width:100%;max-height:240px;border-radius:12px;background:#000;margin-bottom:10px;"></video>
        <input id="upload-caption" class="input" maxlength="220" placeholder="Write a catchy caption..." />
        <input id="upload-hashtags" class="input" placeholder="#gidkami #fyp #music" />
        <select id="upload-category" class="select">
          <option value="LIFESTYLE">Lifestyle</option>
          <option value="DANCE">Dance</option>
          <option value="MUSIC">Music</option>
          <option value="COMEDY">Comedy</option>
          <option value="SPORTS">Sports</option>
          <option value="GAMING">Gaming</option>
          <option value="FOOD">Food</option>
        </select>
        <input id="upload-music" class="input" value="Original Sound" placeholder="Soundtrack title" />
        <button id="upload-submit" class="btn" style="width:100%;">Publish to Gidkami</button>
        <p id="upload-status" class="muted" style="margin-bottom:0;"></p>
      </div>
    </section>

    <!-- INBOX -->
    <section id="view-inbox" class="panel hidden">
      <div class="row-between">
        <h2>Inbox</h2>
        <button id="inbox-refresh" class="btn secondary" style="padding:7px 12px;font-size:12px;">Refresh</button>
      </div>
      <div class="chip-row">
        <button class="chip active" data-inbox-tab="notifications">Activity</button>
        <button class="chip" data-inbox-tab="messages">Direct Messages</button>
      </div>
      <div id="inbox-content"></div>
    </section>

    <!-- PROFILE -->
    <section id="view-profile" class="panel hidden">
      <div id="profile-container"></div>
    </section>
  </main>

  <nav class="bottom-nav">
    <button class="nav-btn active" data-nav="feed"><span>&#9654;</span><span>Home</span></button>
    <button class="nav-btn" data-nav="explore"><span>&#128269;</span><span>Explore</span></button>
    <button class="nav-btn" data-nav="upload"><span class="nav-plus">+</span></button>
    <button class="nav-btn" data-nav="inbox"><span>&#128172;</span><span>Inbox</span></button>
    <button class="nav-btn" data-nav="profile"><span>&#128100;</span><span>Profile</span></button>
  </nav>
</div>

<!-- MODAL SHEET -->
<div id="modal-backdrop" class="modal-backdrop hidden">
  <div class="sheet">
    <div class="row-between" style="border-bottom:1px solid var(--border);padding-bottom:10px;">
      <strong id="modal-title">Details</strong>
      <button id="modal-close" class="btn secondary" style="padding:6px 12px;font-size:12px;">Close</button>
    </div>
    <div id="modal-body" class="sheet-body"></div>
  </div>
</div>

<script id="gidkami-config" type="application/json">${safeConfig}</script>
<script>
(function() {
  const CFG = JSON.parse(document.getElementById("gidkami-config").textContent || "{}");
  const SUPABASE_URL = CFG.supabaseUrl || "";
  const SUPABASE_ANON = CFG.supabaseAnonKey || "";
  const STORAGE_KEY = "gidkami_web_session_v1";

  const state = {
    nav: "feed",
    feedTab: "foryou",
    exploreCat: "ALL",
    exploreQuery: "",
    inboxTab: "notifications",
    profileTab: "videos",
    session: loadSession(),
    profile: null,
    videos: [],
    likes: new Set(),
    bookmarks: new Set(),
    following: new Set(),
    blocked: new Set(),
    notifications: [],
    conversations: [],
    viewedThisSession: new Set(),
    muteAll: true
  };

  function loadSession() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }
  function saveSession(sess) {
    state.session = sess;
    try {
      if (sess) localStorage.setItem(STORAGE_KEY, JSON.stringify(sess));
      else localStorage.removeItem(STORAGE_KEY);
    } catch {}
    updateAuthHeader();
  }
  function updateAuthHeader() {
    const btn = document.getElementById("header-auth-btn");
    if (state.session?.user?.id) {
      btn.textContent = state.profile?.username ? "@" + state.profile.username : "Account";
    } else {
      btn.textContent = "Sign In";
    }
  }
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 3200);
  }
  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v !== null && v !== undefined) node.setAttribute(k, String(v));
    });
    (Array.isArray(children) ? children : [children]).forEach((c) => {
      if (c === null || c === undefined) return;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }
  function fmtCount(n) {
    const v = Number(n || 0);
    if (v >= 1000000) return (v / 1000000).toFixed(1).replace(/\\.0$/, "") + "M";
    if (v >= 1000) return (v / 1000).toFixed(1).replace(/\\.0$/, "") + "K";
    return String(v);
  }

  async function sbFetch(path, opts = {}) {
    if (!SUPABASE_URL || !SUPABASE_ANON) throw new Error("Supabase config missing.");
    const headers = {
      apikey: SUPABASE_ANON,
      ...(opts.headers || {})
    };
    if (state.session?.access_token && !headers.Authorization) {
      headers.Authorization = "Bearer " + state.session.access_token;
    }
    let res = await fetch(SUPABASE_URL + path, { ...opts, headers });
    if (res.status === 401 && state.session?.refresh_token) {
      const ref = await fetch(SUPABASE_URL + "/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: { apikey: SUPABASE_ANON, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: state.session.refresh_token })
      });
      if (ref.ok) {
        const nextSess = await ref.json();
        saveSession(nextSess);
        headers.Authorization = "Bearer " + nextSess.access_token;
        res = await fetch(SUPABASE_URL + path, { ...opts, headers });
      } else {
        saveSession(null);
      }
    }
    return res;
  }

  async function apiFetch(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (state.session?.access_token && !headers.Authorization) {
      headers.Authorization = "Bearer " + state.session.access_token;
    }
    return fetch(path, { ...opts, headers });
  }

  async function refreshAll() {
    try {
      const feedRes = await apiFetch("/api/videos?limit=40");
      if (feedRes.ok) {
        const data = await feedRes.json();
        state.videos = Array.isArray(data.videos) ? data.videos : [];
      }
      if (state.session?.user?.id) {
        const uid = state.session.user.id;
        const [pRes, lRes, bRes, fRes, blRes] = await Promise.all([
          sbFetch("/rest/v1/profiles?id=eq." + encodeURIComponent(uid) + "&select=*,creator_stats(followers_count,following_count,total_video_likes,videos_count)"),
          sbFetch("/rest/v1/video_likes?user_id=eq." + encodeURIComponent(uid) + "&select=video_id"),
          sbFetch("/rest/v1/video_bookmarks?user_id=eq." + encodeURIComponent(uid) + "&select=video_id"),
          sbFetch("/rest/v1/follows?follower_id=eq." + encodeURIComponent(uid) + "&select=following_id"),
          sbFetch("/rest/v1/user_blocks?blocker_id=eq." + encodeURIComponent(uid) + "&select=blocked_id")
        ]);
        if (pRes.ok) state.profile = (await pRes.json())[0] || null;
        if (lRes.ok) state.likes = new Set((await lRes.json()).map(x => x.video_id));
        if (bRes.ok) state.bookmarks = new Set((await bRes.json()).map(x => x.video_id));
        if (fRes.ok) state.following = new Set((await fRes.json()).map(x => x.following_id));
        if (blRes.ok) state.blocked = new Set((await blRes.json()).map(x => x.blocked_id));
      } else {
        state.profile = null;
        state.likes.clear();
        state.bookmarks.clear();
        state.following.clear();
        state.blocked.clear();
      }
    } catch (err) {
      showToast(err.message || "Could not load Gidkami feed");
    }
    updateAuthHeader();
    renderCurrentView();
  }

  function visibleVideos() {
    let list = state.videos.filter(v => !state.blocked.has(v.creator_id));
    if (state.feedTab === "following") {
      list = list.filter(v => state.following.has(v.creator_id));
    }
    if (CFG.initialVideoId) {
      const idx = list.findIndex(v => v.id === CFG.initialVideoId);
      if (idx > 0) {
        const [target] = list.splice(idx, 1);
        list.unshift(target);
      }
    }
    return list;
  }

  function renderFeed() {
    const container = document.getElementById("feed-scroll");
    container.innerHTML = "";
    const videos = visibleVideos();
    if (!videos.length) {
      container.appendChild(
        el("div", { class: "panel", style: "padding-top:96px;text-align:center;" }, [
          el("h2", { text: state.feedTab === "following" ? "Follow creators to fill this feed" : "No videos yet" }),
          el("p", { class: "muted", text: "Tap + below to publish the first short video from your device." })
        ])
      );
      return;
    }

    videos.forEach((v) => {
      const creator = v.profiles || {};
      const handle = creator.username || "creator";
      const isLiked = state.likes.has(v.id);
      const isSaved = state.bookmarks.has(v.id);
      const isFollowing = state.following.has(v.creator_id);
      const isMe = state.session?.user?.id === v.creator_id;

      const videoEl = el("video", {
        src: v.playback_url || "",
        poster: v.thumbnail_url || "",
        playsinline: "",
        "webkit-playsinline": "",
        loop: "",
        preload: "metadata"
      });
      videoEl.muted = state.muteAll;
      videoEl.addEventListener("click", () => {
        if (videoEl.paused) {
          videoEl.play().catch(() => {});
        } else {
          videoEl.pause();
        }
      });

      const likeCountEl = el("div", { class: "rail-count", text: fmtCount(v.likes_count) });
      const commentCountEl = el("div", { class: "rail-count", text: fmtCount(v.comments_count) });
      const shareCountEl = el("div", { class: "rail-count", text: fmtCount(v.shares_count) });
      const viewTextEl = el("span", { text: fmtCount(v.views_count) + " views" });

      const likeBtn = el("button", {
        class: "rail-btn" + (isLiked ? " active" : ""),
        text: "♥",
        title: "Like",
        onclick: () => handleLike(v, likeBtn, likeCountEl)
      });
      const saveBtn = el("button", {
        class: "rail-btn" + (isSaved ? " saved" : ""),
        text: "★",
        title: "Save",
        onclick: () => handleBookmark(v, saveBtn)
      });

      const slide = el("div", { class: "video-slide", "data-video-id": v.id }, [
        videoEl,
        el("div", { class: "action-rail" }, [
          el("div", {}, [likeBtn, likeCountEl]),
          el("div", {}, [
            el("button", { class: "rail-btn", text: "💬", title: "Comments", onclick: () => openCommentsModal(v, commentCountEl) }),
            commentCountEl
          ]),
          el("div", {}, [saveBtn, el("div", { class: "rail-count", text: isSaved ? "Saved" : "Save" })]),
          el("div", {}, [
            el("button", { class: "rail-btn", text: "↗", title: "Share", onclick: () => handleShare(v, shareCountEl) }),
            shareCountEl
          ]),
          el("button", {
            class: "rail-btn",
            text: state.muteAll ? "🔇" : "🔊",
            title: "Sound",
            onclick: (e) => {
              state.muteAll = !state.muteAll;
              document.querySelectorAll(".video-slide video").forEach(vd => { vd.muted = state.muteAll; });
              e.currentTarget.textContent = state.muteAll ? "🔇" : "🔊";
            }
          }),
          el("button", { class: "rail-btn", text: "⋯", title: "More", onclick: () => openVideoMoreModal(v) })
        ]),
        el("div", { class: "video-overlay-bottom" }, [
          el("div", { class: "creator-row" }, [
            el("button", {
              class: "creator-handle",
              text: "@" + handle + (creator.is_verified ? " ✓" : ""),
              onclick: () => openCreatorModal(v.creator_id, creator)
            }),
            !isMe ? el("button", {
              class: "follow-chip" + (isFollowing ? " following" : ""),
              text: isFollowing ? "Following" : "+ Follow",
              onclick: (e) => handleFollow(v.creator_id, e.currentTarget)
            }) : null
          ]),
          el("p", { class: "caption-text", text: v.caption || "" }),
          el("div", { class: "meta-line" }, [
            el("span", { text: "♪ " + (v.music_title || "Original Sound") }),
            viewTextEl
          ])
        ])
      ]);

      slide._viewTextEl = viewTextEl;
      slide._videoData = v;
      container.appendChild(slide);
    });

    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const vid = entry.target.querySelector("video");
        const data = entry.target._videoData;
        if (!vid || !data) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
          vid.play().catch(() => {});
          if (!state.viewedThisSession.has(data.id)) {
            state.viewedThisSession.add(data.id);
            sbFetch("/rest/v1/rpc/record_video_view", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ p_video_id: data.id })
            }).then(r => r.ok ? r.json() : null).then(cnt => {
              if (typeof cnt === "number" && cnt > 0) {
                data.views_count = cnt;
                if (entry.target._viewTextEl) entry.target._viewTextEl.textContent = fmtCount(cnt) + " views";
              }
            }).catch(() => {});
          }
        } else {
          vid.pause();
        }
      });
    }, { root: container, threshold: [0.65] });

    container.querySelectorAll(".video-slide").forEach(s => io.observe(s));
  }

  async function requireAuth() {
    if (state.session?.user?.id) return true;
    openAuthModal();
    return false;
  }

  async function handleLike(v, btn, countEl) {
    if (!(await requireAuth())) return;
    const uid = state.session.user.id;
    const liked = state.likes.has(v.id);
    if (liked) {
      state.likes.delete(v.id);
      v.likes_count = Math.max(0, (v.likes_count || 0) - 1);
      btn.classList.remove("active");
      countEl.textContent = fmtCount(v.likes_count);
      await sbFetch("/rest/v1/video_likes?video_id=eq." + encodeURIComponent(v.id) + "&user_id=eq." + encodeURIComponent(uid), { method: "DELETE" });
    } else {
      state.likes.add(v.id);
      v.likes_count = (v.likes_count || 0) + 1;
      btn.classList.add("active");
      countEl.textContent = fmtCount(v.likes_count);
      await sbFetch("/rest/v1/video_likes", {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
        body: JSON.stringify({ video_id: v.id, user_id: uid })
      });
    }
  }

  async function handleBookmark(v, btn) {
    if (!(await requireAuth())) return;
    const uid = state.session.user.id;
    const saved = state.bookmarks.has(v.id);
    if (saved) {
      state.bookmarks.delete(v.id);
      btn.classList.remove("saved");
      await sbFetch("/rest/v1/video_bookmarks?video_id=eq." + encodeURIComponent(v.id) + "&user_id=eq." + encodeURIComponent(uid), { method: "DELETE" });
      showToast("Removed from Saved");
    } else {
      state.bookmarks.add(v.id);
      btn.classList.add("saved");
      await sbFetch("/rest/v1/video_bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
        body: JSON.stringify({ video_id: v.id, user_id: uid })
      });
      showToast("Saved to Profile");
    }
  }

  async function handleFollow(creatorId, btn) {
    if (!(await requireAuth())) return;
    const uid = state.session.user.id;
    if (state.following.has(creatorId)) {
      state.following.delete(creatorId);
      btn.textContent = "+ Follow";
      btn.classList.remove("following");
      await sbFetch("/rest/v1/follows?follower_id=eq." + encodeURIComponent(uid) + "&following_id=eq." + encodeURIComponent(creatorId), { method: "DELETE" });
    } else {
      state.following.add(creatorId);
      btn.textContent = "Following";
      btn.classList.add("following");
      await sbFetch("/rest/v1/follows", {
        method: "POST",
        headers: { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
        body: JSON.stringify({ follower_id: uid, following_id: creatorId })
      });
    }
  }

  async function handleShare(v, countEl) {
    const shareUrl = location.origin + "/v/" + encodeURIComponent(v.id);
    try {
      if (navigator.share) {
        await navigator.share({ title: "Watch on Gidkami", text: v.caption || "Watch this video on Gidkami", url: shareUrl });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
        showToast("Share link copied!");
      }
      const res = await sbFetch("/rest/v1/rpc/record_video_share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ p_video_id: v.id })
      });
      if (res.ok) {
        const cnt = await res.json();
        if (typeof cnt === "number") {
          v.shares_count = cnt;
          countEl.textContent = fmtCount(cnt);
        }
      }
    } catch {}
  }

  function openModal(title, contentNode) {
    document.getElementById("modal-title").textContent = title;
    const body = document.getElementById("modal-body");
    body.innerHTML = "";
    body.appendChild(contentNode);
    document.getElementById("modal-backdrop").classList.remove("hidden");
  }
  function closeModal() {
    document.getElementById("modal-backdrop").classList.add("hidden");
  }
  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("modal-backdrop").addEventListener("click", (e) => {
    if (e.target.id === "modal-backdrop") closeModal();
  });

  function openAuthModal() {
    let mode = "signin";
    const wrap = el("div");
    const emailIn = el("input", { class: "input", type: "email", placeholder: "Email address" });
    const passIn = el("input", { class: "input", type: "password", placeholder: "Password (min 6 chars)" });
    const status = el("p", { class: "muted" });
    const submitBtn = el("button", { class: "btn", style: "width:100%;margin-bottom:8px;", text: "Sign In" });
    const switchBtn = el("button", { class: "btn secondary", style: "width:100%;", text: "Need an account? Sign Up" });

    switchBtn.addEventListener("click", () => {
      mode = mode === "signin" ? "signup" : "signin";
      submitBtn.textContent = mode === "signin" ? "Sign In" : "Create Account";
      switchBtn.textContent = mode === "signin" ? "Need an account? Sign Up" : "Already have an account? Sign In";
      status.textContent = "";
    });

    submitBtn.addEventListener("click", async () => {
      submitBtn.disabled = true;
      status.textContent = "Authenticating...";
      try {
        const path = mode === "signin" ? "/auth/v1/token?grant_type=password" : "/auth/v1/signup";
        const res = await fetch(SUPABASE_URL + path, {
          method: "POST",
          headers: { apikey: SUPABASE_ANON, "Content-Type": "application/json" },
          body: JSON.stringify({ email: emailIn.value.trim(), password: passIn.value })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error_description || data.msg || data.message || "Authentication failed");
        if (data.access_token) {
          saveSession(data);
          closeModal();
          showToast("Signed in!");
          await refreshAll();
        } else {
          status.textContent = "Check your email inbox to confirm your account, then sign in.";
        }
      } catch (e) {
        status.textContent = e.message;
      } finally {
        submitBtn.disabled = false;
      }
    });

    wrap.append(emailIn, passIn, submitBtn, switchBtn, status);
    openModal("Sign In to Gidkami", wrap);
  }

  async function openCommentsModal(v, countEl) {
    const wrap = el("div");
    const listBox = el("div", { text: "Loading comments..." });
    const input = el("input", { class: "input", placeholder: "Add a comment..." });
    const sendBtn = el("button", { class: "btn", text: "Post" });
    wrap.append(listBox, el("div", { class: "row-between", style: "margin-top:8px;" }, [input, sendBtn]));
    openModal("Comments", wrap);

    async function loadComments() {
      const res = await sbFetch("/rest/v1/comments?video_id=eq." + encodeURIComponent(v.id) + "&select=id,body,author_id,created_at,profiles:author_id(username)&order=created_at.asc");
      listBox.innerHTML = "";
      const rows = res.ok ? await res.json() : [];
      if (!rows.length) {
        listBox.appendChild(el("p", { class: "muted", text: "No comments yet. Be the first!" }));
        return;
      }
      rows.forEach((c) => {
        listBox.appendChild(el("div", { class: "card", style: "padding:10px;margin-bottom:8px;" }, [
          el("strong", { text: "@" + (c.profiles?.username || "creator"), style: "font-size:13px;" }),
          el("p", { text: c.body, style: "margin:4px 0 0;font-size:14px;" })
        ]));
      });
    }
    await loadComments();

    sendBtn.addEventListener("click", async () => {
      if (!(await requireAuth())) return;
      const body = input.value.trim();
      if (!body) return;
      sendBtn.disabled = true;
      const res = await sbFetch("/rest/v1/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: v.id, author_id: state.session.user.id, body })
      });
      sendBtn.disabled = false;
      if (res.ok) {
        input.value = "";
        v.comments_count = (v.comments_count || 0) + 1;
        countEl.textContent = fmtCount(v.comments_count);
        await loadComments();
      } else {
        showToast("Could not post comment");
      }
    });
  }

  function openVideoMoreModal(v) {
    const wrap = el("div");
    const isMe = state.session?.user?.id === v.creator_id;
    if (isMe) {
      wrap.appendChild(el("button", {
        class: "btn",
        style: "width:100%;margin-bottom:10px;",
        text: "Delete My Video",
        onclick: async () => {
          const res = await apiFetch("/api/videos/" + encodeURIComponent(v.id), { method: "DELETE" });
          if (res.ok) {
            closeModal();
            showToast("Video deleted");
            await refreshAll();
          } else {
            showToast("Delete failed");
          }
        }
      }));
    } else {
      const reasonSel = el("select", { class: "select" }, [
        "Spam or misleading",
        "Harassment or hate speech",
        "Unsafe or illegal content",
        "Copyright infringement"
      ].map(r => el("option", { value: r, text: r })));
      wrap.append(
        reasonSel,
        el("button", {
          class: "btn",
          style: "width:100%;margin-bottom:10px;",
          text: "Report Video",
          onclick: async () => {
            if (!(await requireAuth())) return;
            const res = await sbFetch("/rest/v1/video_reports", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ video_id: v.id, reporter_id: state.session.user.id, reason: reasonSel.value })
            });
            closeModal();
            showToast(res.ok ? "Report submitted for review" : "Could not submit report");
          }
        }),
        el("button", {
          class: "btn secondary",
          style: "width:100%;",
          text: "Block @" + (v.profiles?.username || "creator"),
          onclick: async () => {
            if (!(await requireAuth())) return;
            const res = await sbFetch("/rest/v1/user_blocks", {
              method: "POST",
              headers: { "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates" },
              body: JSON.stringify({ blocker_id: state.session.user.id, blocked_id: v.creator_id })
            });
            if (res.ok || res.status === 409) {
              state.blocked.add(v.creator_id);
              closeModal();
              showToast("Creator blocked");
              renderFeed();
            }
          }
        })
      );
    }
    openModal("Video Options", wrap);
  }

  function openCreatorModal(creatorId, creator) {
    const wrap = el("div");
    const grid = el("div", { class: "grid-3", style: "margin-top:12px;" });
    state.videos.filter(v => v.creator_id === creatorId).forEach(v => {
      const tile = el("button", {
        class: "tile",
        onclick: () => {
          CFG.initialVideoId = v.id;
          closeModal();
          switchNav("feed");
        }
      }, [
        v.thumbnail_url ? el("img", { src: v.thumbnail_url, alt: v.caption || "" }) : el("video", { src: v.playback_url || "", muted: "", playsinline: "" }),
        el("div", { class: "tile-meta", text: fmtCount(v.views_count) })
      ]);
      grid.appendChild(tile);
    });
    const dmBtn = state.session?.user?.id !== creatorId ? el("button", {
      class: "btn",
      style: "width:100%;margin-top:8px;",
      text: "Message @" + (creator.username || "creator"),
      onclick: async () => {
        if (!(await requireAuth())) return;
        const msg = prompt("Send a direct message to @" + (creator.username || "creator"));
        if (!msg || !msg.trim()) return;
        const res = await sbFetch("/rest/v1/direct_messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sender_id: state.session.user.id, recipient_id: creatorId, body: msg.trim() })
        });
        showToast(res.ok ? "Message sent!" : "Failed to send message");
      }
    }) : null;
    wrap.append(
      el("p", { class: "muted", text: creator.bio || "Gidkami Creator" }),
      dmBtn,
      grid
    );
    openModal("@" + (creator.username || "creator"), wrap);
  }

  function renderExplore() {
    const cats = ["ALL", "LIFESTYLE", "DANCE", "MUSIC", "COMEDY", "SPORTS", "GAMING", "FOOD"];
    const catRow = document.getElementById("explore-cats");
    catRow.innerHTML = "";
    cats.forEach(c => {
      catRow.appendChild(el("button", {
        class: "chip" + (state.exploreCat === c ? " active" : ""),
        text: c,
        onclick: () => { state.exploreCat = c; renderExplore(); }
      }));
    });
    const q = state.exploreQuery.trim().toLowerCase();
    const grid = document.getElementById("explore-grid");
    grid.innerHTML = "";
    state.videos
      .filter(v => !state.blocked.has(v.creator_id))
      .filter(v => state.exploreCat === "ALL" || v.category === state.exploreCat)
      .filter(v => !q || (v.caption || "").toLowerCase().includes(q) || (v.profiles?.username || "").toLowerCase().includes(q) || (v.hashtags || []).some(h => h.toLowerCase().includes(q)))
      .forEach(v => {
        grid.appendChild(el("button", {
          class: "tile",
          onclick: () => { CFG.initialVideoId = v.id; switchNav("feed"); }
        }, [
          v.thumbnail_url ? el("img", { src: v.thumbnail_url, alt: v.caption || "" }) : el("video", { src: v.playback_url || "", muted: "", playsinline: "" }),
          el("div", { class: "tile-meta", text: "@" + (v.profiles?.username || "creator") + " • " + fmtCount(v.views_count) })
        ]));
      });
  }
  document.getElementById("explore-search").addEventListener("input", (e) => {
    state.exploreQuery = e.target.value;
    renderExplore();
  });

  // Upload
  const uploadFileIn = document.getElementById("upload-file");
  const uploadPreview = document.getElementById("upload-preview");
  uploadFileIn.addEventListener("change", () => {
    const f = uploadFileIn.files?.[0];
    if (!f) { uploadPreview.classList.add("hidden"); return; }
    uploadPreview.src = URL.createObjectURL(f);
    uploadPreview.classList.remove("hidden");
  });

  async function extractCoverBlob(videoEl) {
    return new Promise((resolve) => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = videoEl.videoWidth || 720;
        canvas.height = videoEl.videoHeight || 1280;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.82);
      } catch { resolve(null); }
    });
  }

  document.getElementById("upload-submit").addEventListener("click", async () => {
    if (!(await requireAuth())) return;
    const file = uploadFileIn.files?.[0];
    const caption = document.getElementById("upload-caption").value.trim();
    const status = document.getElementById("upload-status");
    const btn = document.getElementById("upload-submit");
    if (!file) { showToast("Choose or record a video first"); return; }
    if (!caption) { showToast("Enter a caption"); return; }

    btn.disabled = true;
    status.textContent = "Preparing upload...";
    try {
      const contentType = file.type || (file.name.toLowerCase().endsWith(".mov") ? "video/quicktime" : "video/mp4");
      const thumbBlob = await extractCoverBlob(uploadPreview);
      const presignRes = await apiFetch("/api/videos/presign-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoContentType: contentType,
          videoSizeBytes: file.size,
          thumbnailContentType: thumbBlob ? "image/jpeg" : null,
          thumbnailSizeBytes: thumbBlob ? thumbBlob.size : null
        })
      });
      const presign = await presignRes.json();
      if (!presignRes.ok) throw new Error(presign.error || "Presign failed");

      status.textContent = "Uploading video to Cloudflare R2...";
      const putVid = await fetch(presign.video.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": presign.video.contentType },
        body: file
      });
      if (!putVid.ok) throw new Error("R2 upload failed (" + putVid.status + ")");

      if (presign.thumbnail && thumbBlob) {
        await fetch(presign.thumbnail.uploadUrl, {
          method: "PUT",
          headers: { "Content-Type": presign.thumbnail.contentType },
          body: thumbBlob
        });
      }

      status.textContent = "Publishing...";
      const tags = document.getElementById("upload-hashtags").value.split(/[\\s,]+/).map(s => s.replace(/^#/, "").trim()).filter(Boolean);
      const completeRes = await apiFetch("/api/videos/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caption,
          hashtags: tags,
          category: document.getElementById("upload-category").value,
          musicTitle: document.getElementById("upload-music").value.trim() || "Original Sound",
          durationSeconds: Math.round(uploadPreview.duration || 0),
          r2ObjectKey: presign.video.objectKey,
          thumbnailObjectKey: presign.thumbnail?.objectKey || null,
          mimeType: presign.video.contentType,
          fileSizeBytes: file.size
        })
      });
      const complete = await completeRes.json();
      if (!completeRes.ok) throw new Error(complete.error || "Publish failed");

      uploadFileIn.value = "";
      uploadPreview.classList.add("hidden");
      document.getElementById("upload-caption").value = "";
      status.textContent = "";
      showToast("Video published!");
      await refreshAll();
      switchNav("feed");
    } catch (e) {
      status.textContent = e.message;
      showToast(e.message);
    } finally {
      btn.disabled = false;
    }
  });

  async function renderInbox() {
    const box = document.getElementById("inbox-content");
    box.innerHTML = "";
    if (!state.session?.user?.id) {
      box.appendChild(el("div", { class: "card" }, [
        el("p", { class: "muted", text: "Sign in to view notifications and direct messages." }),
        el("button", { class: "btn", text: "Sign In", onclick: openAuthModal })
      ]));
      return;
    }
    const uid = state.session.user.id;
    if (state.inboxTab === "notifications") {
      const res = await sbFetch("/rest/v1/notifications?user_id=eq." + encodeURIComponent(uid) + "&select=id,type,message,is_read,created_at,actor:actor_id(username)&order=created_at.desc&limit=40");
      const rows = res.ok ? await res.json() : [];
      if (!rows.length) {
        box.appendChild(el("p", { class: "muted", text: "No notifications yet." }));
        return;
      }
      box.appendChild(el("button", {
        class: "btn secondary",
        style: "margin-bottom:10px;",
        text: "Mark All Read",
        onclick: async () => {
          await sbFetch("/rest/v1/notifications?user_id=eq." + encodeURIComponent(uid), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ is_read: true })
          });
          renderInbox();
        }
      }));
      rows.forEach(n => {
        box.appendChild(el("div", { class: "card" }, [
          el("strong", { text: "@" + (n.actor?.username || "creator") + (n.is_read ? "" : " • New") }),
          el("p", { text: n.message, style: "margin:4px 0 0;" })
        ]));
      });
    } else {
      const res = await sbFetch("/rest/v1/direct_messages?or=(sender_id.eq." + encodeURIComponent(uid) + ",recipient_id.eq." + encodeURIComponent(uid) + ")&select=id,sender_id,recipient_id,body,is_read,created_at,sender:sender_id(username),recipient:recipient_id(username)&order=created_at.desc&limit=60");
      const rows = res.ok ? await res.json() : [];
      if (!rows.length) {
        box.appendChild(el("p", { class: "muted", text: "No direct messages yet. Open any creator profile to message them." }));
        return;
      }
      rows.forEach(m => {
        const isMe = m.sender_id === uid;
        const otherId = isMe ? m.recipient_id : m.sender_id;
        const otherName = isMe ? (m.recipient?.username || "creator") : (m.sender?.username || "creator");
        box.appendChild(el("div", { class: "card" }, [
          el("div", { class: "row-between" }, [
            el("strong", { text: (isMe ? "To @" : "From @") + otherName }),
            el("button", {
              class: "btn secondary",
              style: "padding:5px 10px;font-size:12px;",
              text: "Reply",
              onclick: async () => {
                const reply = prompt("Reply to @" + otherName);
                if (!reply || !reply.trim()) return;
                await sbFetch("/rest/v1/direct_messages", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ sender_id: uid, recipient_id: otherId, body: reply.trim() })
                });
                renderInbox();
              }
            })
          ]),
          el("p", { text: m.body, style: "margin:6px 0 0;" })
        ]));
      });
    }
  }
  document.querySelectorAll("[data-inbox-tab]").forEach(b => b.addEventListener("click", () => {
    state.inboxTab = b.dataset.inboxTab;
    document.querySelectorAll("[data-inbox-tab]").forEach(x => x.classList.toggle("active", x === b));
    renderInbox();
  }));
  document.getElementById("inbox-refresh").addEventListener("click", renderInbox);

  function renderProfile() {
    const box = document.getElementById("profile-container");
    box.innerHTML = "";
    if (!state.session?.user?.id) {
      box.appendChild(el("div", { class: "card" }, [
        el("h2", { text: "Welcome to Gidkami" }),
        el("p", { class: "muted", text: "Sign in or create an account to upload videos, save favorites, and message creators." }),
        el("button", { class: "btn", text: "Sign In / Sign Up", onclick: openAuthModal })
      ]));
      return;
    }
    const uid = state.session.user.id;
    const p = state.profile || { username: "creator", display_name: "Gidkami Creator", bio: "" };
    const own = state.videos.filter(v => v.creator_id === uid);
    const liked = state.videos.filter(v => state.likes.has(v.id));
    const saved = state.videos.filter(v => state.bookmarks.has(v.id));
    const active = state.profileTab === "liked" ? liked : state.profileTab === "saved" ? saved : own;

    const tabs = el("div", { class: "chip-row" }, [
      el("button", { class: "chip" + (state.profileTab === "videos" ? " active" : ""), text: "Videos (" + own.length + ")", onclick: () => { state.profileTab = "videos"; renderProfile(); } }),
      el("button", { class: "chip" + (state.profileTab === "liked" ? " active" : ""), text: "Liked (" + liked.length + ")", onclick: () => { state.profileTab = "liked"; renderProfile(); } }),
      el("button", { class: "chip" + (state.profileTab === "saved" ? " active" : ""), text: "Saved (" + saved.length + ")", onclick: () => { state.profileTab = "saved"; renderProfile(); } })
    ]);

    const grid = el("div", { class: "grid-3" });
    active.forEach(v => {
      grid.appendChild(el("button", {
        class: "tile",
        onclick: () => { CFG.initialVideoId = v.id; switchNav("feed"); }
      }, [
        v.thumbnail_url ? el("img", { src: v.thumbnail_url, alt: v.caption || "" }) : el("video", { src: v.playback_url || "", muted: "", playsinline: "" }),
        el("div", { class: "tile-meta", text: fmtCount(v.views_count) })
      ]));
    });

    box.append(
      el("div", { class: "card" }, [
        el("div", { class: "row-between" }, [
          el("div", {}, [
            el("h2", { text: p.display_name || "Gidkami Creator", style: "margin:0;" }),
            el("div", { class: "muted", text: "@" + (p.username || "creator") })
          ]),
          el("button", {
            class: "btn secondary",
            text: "Sign Out",
            onclick: async () => {
              await sbFetch("/auth/v1/logout", { method: "POST" }).catch(() => {});
              saveSession(null);
              await refreshAll();
            }
          })
        ]),
        el("p", { class: "muted", text: p.bio || "No bio yet." }),
        el("button", {
          class: "btn secondary",
          style: "font-size:12px;padding:6px 12px;color:#ff6b86;",
          text: "Delete Account",
          onclick: async () => {
            if (prompt("Type DELETE to permanently delete your account and videos:") !== "DELETE") return;
            const res = await apiFetch("/api/account", { method: "DELETE" });
            if (res.ok) {
              saveSession(null);
              showToast("Account deleted");
              await refreshAll();
            } else {
              showToast("Account deletion failed");
            }
          }
        })
      ]),
      tabs,
      active.length ? grid : el("p", { class: "muted", text: "Nothing here yet." })
    );
  }

  function renderCurrentView() {
    if (state.nav === "feed") renderFeed();
    else if (state.nav === "explore") renderExplore();
    else if (state.nav === "inbox") renderInbox();
    else if (state.nav === "profile") renderProfile();
  }

  function switchNav(nav) {
    state.nav = nav;
    ["feed", "explore", "upload", "inbox", "profile"].forEach(k => {
      document.getElementById("view-" + k).classList.toggle("hidden", k !== nav);
    });
    document.querySelectorAll("[data-nav]").forEach(b => b.classList.toggle("active", b.dataset.nav === nav));
    renderCurrentView();
  }

  document.querySelectorAll("[data-nav]").forEach(b => b.addEventListener("click", () => switchNav(b.dataset.nav)));
  document.querySelectorAll("[data-feed-tab]").forEach(b => b.addEventListener("click", () => {
    state.feedTab = b.dataset.feedTab;
    document.querySelectorAll("[data-feed-tab]").forEach(x => x.classList.toggle("active", x === b));
    renderFeed();
  }));
  document.getElementById("header-auth-btn").addEventListener("click", () => {
    if (state.session?.user?.id) switchNav("profile");
    else openAuthModal();
  });

  refreshAll();
})();
</script>
</body>
</html>`;
}
