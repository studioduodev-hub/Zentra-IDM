// Lightweight Zentra floating pill + simple dropdown for YouTube.
// ZERO heavy modal injected into YouTube — clicking any option sends the link
// directly to the running Zentra app, which opens its OWN Download dialog.

(() => {
  const ANCHOR_ID = "zentra-yt-overlay-root";

  const PRESET_OPTIONS = [
    { label: "8K (4320p) 60fps", ext: "mp4", formatId: "bestvideo[height<=4320][fps>=50]+bestaudio/best", badge: "8K", isAudio: false },
    { label: "8K (4320p)", ext: "mp4", formatId: "bestvideo[height<=4320]+bestaudio/best", badge: "8K", isAudio: false },
    { label: "4K (2160p) 60fps", ext: "mp4", formatId: "bestvideo[height<=2160][fps>=50]+bestaudio/best", badge: "4K", isAudio: false },
    { label: "4K (2160p)", ext: "mp4", formatId: "bestvideo[height<=2160]+bestaudio/best", badge: "4K", isAudio: false },
    { label: "2K (1440p) 60fps", ext: "mp4", formatId: "bestvideo[height<=1440][fps>=50]+bestaudio/best", badge: "2K", isAudio: false },
    { label: "2K (1440p)", ext: "mp4", formatId: "bestvideo[height<=1440]+bestaudio/best", badge: "2K", isAudio: false },
    { label: "1080p 60fps", ext: "mp4", formatId: "bestvideo[height<=1080][fps>=50]+bestaudio/best", badge: "FHD", isAudio: false },
    { label: "1080p", ext: "mp4", formatId: "bestvideo[height<=1080]+bestaudio/best", badge: "FHD", isAudio: false },
    { label: "720p 60fps", ext: "mp4", formatId: "bestvideo[height<=720][fps>=50]+bestaudio/best", badge: "HD", isAudio: false },
    { label: "720p", ext: "mp4", formatId: "bestvideo[height<=720]+bestaudio/best", badge: "HD", isAudio: false },
    { label: "480p", ext: "mp4", formatId: "bestvideo[height<=480]+bestaudio/best", badge: "SD", isAudio: false },
    { label: "360p", ext: "mp4", formatId: "bestvideo[height<=360]+bestaudio/best", badge: "SD", isAudio: false },
    { label: "240p", ext: "mp4", formatId: "bestvideo[height<=240]+bestaudio/best", badge: "Low", isAudio: false },
    { label: "144p", ext: "mp4", formatId: "bestvideo[height<=144]+bestaudio/best", badge: "Low", isAudio: false },
    { label: "Audio only (MP3 / M4A / Opus / FLAC)", ext: "mp3", formatId: "bestaudio/best", badge: "MP3", isAudio: true },
  ];

  let dismissedForUrl = null;

  function isWatchPage() {
    return window.location.pathname === "/watch" || window.location.pathname.startsWith("/shorts/");
  }

  function getChannelName() {
    const el =
      document.querySelector("#owner #channel-name a") ||
      document.querySelector("ytd-video-owner-renderer #channel-name yt-formatted-string a") ||
      document.querySelector("ytd-channel-name a") ||
      document.querySelector("span[itemprop='author'] link[itemprop='name']");
    const raw = (el && (el.textContent || el.getAttribute("content"))) || "";
    return String(raw)
      .replace(/[<>:"/\\|?*]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
  }

  function getVideoTitle() {
    const h1 =
      document.querySelector("h1.ytd-watch-metadata yt-formatted-string") ||
      document.querySelector("h1.title yt-formatted-string") ||
      document.querySelector("meta[property='og:title']");
    const raw =
      (h1 && (h1.textContent || h1.getAttribute("content"))) ||
      document.title.replace(/^\(\d+\)\s*/, "").replace(/\s*-\s*YouTube$/i, "");
    const title = String(raw || "youtube-video")
      .replace(/^\(\d+\)\s*/, "")
      .replace(/[<>:"/\\|?*]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const channel = getChannelName();
    if (channel && !title.toLowerCase().includes(channel.toLowerCase())) {
      return `${title} - ${channel}`.slice(0, 160);
    }
    return title;
  }

  function removeExisting() {
    const existing = document.getElementById(ANCHOR_ID);
    if (existing) existing.remove();
  }

  function mountOverlay() {
    if (!isWatchPage()) {
      dismissedForUrl = null;
      removeExisting();
      return;
    }
    if (dismissedForUrl === window.location.href) {
      removeExisting();
      return;
    }

    const player =
      document.getElementById("movie_player") ||
      document.querySelector(".html5-video-player");
    if (!player) return;
    if (document.getElementById(ANCHOR_ID)) return;

    removeExisting();

    const anchor = document.createElement("div");
    anchor.id = ANCHOR_ID;
    anchor.className = "zentra-yt-anchor";

    const pillRow = document.createElement("div");
    pillRow.className = "zentra-yt-row";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "zentra-yt-btn";
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-haspopup", "menu");
    btn.innerHTML = `
      <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true" style="display:block;flex-shrink:0;">
        <rect width="48" height="48" rx="12" fill="#059669"/>
        <polygon points="12,12 36,12 12,26" fill="#111613"/>
        <polygon points="36,36 12,36 36,22" fill="#FFFFFF"/>
      </svg>
      <span>Download</span>
      <svg class="zentra-yt-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    `;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "zentra-yt-close";
    closeBtn.setAttribute("aria-label", "Hide Zentra download button");
    closeBtn.title = "Hide for this video";
    closeBtn.innerHTML = `
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
        <line x1="18" y1="6" x2="6" y2="18"></line>
        <line x1="6" y1="6" x2="18" y2="18"></line>
      </svg>
    `;

    let menuEl = null;

    function closeMenu() {
      if (menuEl) {
        menuEl.remove();
        menuEl = null;
      }
      btn.setAttribute("aria-expanded", "false");
    }

    function openMenu() {
      closeMenu();
      menuEl = document.createElement("div");
      menuEl.className = "zt-dd-menu";
      menuEl.setAttribute("role", "menu");

      const head = document.createElement("div");
      head.className = "zt-dd-head";
      head.innerHTML = `<span>Send to Zentra</span><span class="zt-dd-sub">Floating popup</span>`;
      menuEl.appendChild(head);

      const status = document.createElement("div");
      status.className = "zt-dd-foot";
      status.textContent = "Click Best quality for instant download";

      // 1-click Prism-style instant download (no waiting, no popup)
      const bestRow = document.createElement("button");
      bestRow.type = "button";
      bestRow.className = "zt-dd-item";
      bestRow.innerHTML = `
        <span class="zt-dd-left" style="flex-direction:column;align-items:flex-start;gap:1px;">
          <span class="zt-dd-label" style="font-weight:600;">Best quality (Auto max)</span>
          <span style="font-size:11px;opacity:0.68;">Highest available (8K / 4K / 60fps)</span>
        </span>
        <span class="zt-dd-badge">MAX</span>
      `;
      bestRow.addEventListener("click", (e) => {
        e.stopPropagation();
        status.className = "zt-dd-foot";
        status.textContent = "Starting download…";
        const title = getVideoTitle();
        chrome.runtime.sendMessage(
          {
            type: "START_MEDIA_DIRECT",
            url: window.location.href,
            filename: `${title}.mp4`,
            formatId: "bestvideo+bestaudio/best",
            category: "videos",
            estimatedBytes: null,
          },
          (res) => {
            if (res && res.ok) {
              status.className = "zt-dd-foot ok";
              status.textContent = "Sent to Zentra";
              window.setTimeout(closeMenu, 600);
            } else {
              status.className = "zt-dd-foot err";
              status.textContent = (res && res.error) || "Open Zentra app first";
            }
          }
        );
      });
      menuEl.appendChild(bestRow);

      const topDiv = document.createElement("div");
      topDiv.className = "zt-dd-divider";
      menuEl.appendChild(topDiv);

      PRESET_OPTIONS.forEach((opt, idx) => {
        if (opt.isAudio && idx > 0) {
          const div = document.createElement("div");
          div.className = "zt-dd-divider";
          menuEl.appendChild(div);
        }
        const row = document.createElement("button");
        row.type = "button";
        row.className = "zt-dd-item";
        row.innerHTML = `
          <span class="zt-dd-left">
            <span class="zt-dd-badge${opt.isAudio ? " audio" : ""}">${opt.badge}</span>
            <span class="zt-dd-label">${opt.label}</span>
          </span>
        `;
        row.addEventListener("click", (e) => {
          e.stopPropagation();
          status.className = "zt-dd-foot";
          status.textContent = "Opening Zentra app…";
          const title = getVideoTitle();
          chrome.runtime.sendMessage(
            {
              type: "SEND_MEDIA_CONFIRM",
              url: window.location.href,
              filename: `${title}.${opt.ext}`,
              qualityLabel: opt.label,
              formatId: opt.formatId,
              ext: opt.ext,
              category: opt.isAudio ? "music" : "videos",
              estimatedBytes: null,
            },
            (res) => {
              if (res && res.ok) {
                status.className = "zt-dd-foot ok";
                status.textContent = "Sent to Zentra";
                window.setTimeout(closeMenu, 500);
              } else {
                status.className = "zt-dd-foot err";
                status.textContent = (res && res.error) || "Open Zentra app first";
              }
            }
          );
        });
        menuEl.appendChild(row);
      });

      menuEl.appendChild(status);
      anchor.appendChild(menuEl);
      btn.setAttribute("aria-expanded", "true");
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (menuEl) closeMenu();
      else openMenu();
    });

    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      dismissedForUrl = window.location.href;
      closeMenu();
      removeExisting();
    });

    anchor.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", (e) => {
      if (menuEl && !anchor.contains(e.target)) closeMenu();
    });

    pillRow.appendChild(btn);
    pillRow.appendChild(closeBtn);
    anchor.appendChild(pillRow);

    const hostContainer =
      !document.fullscreenElement && window.location.pathname === "/watch"
        ? document.querySelector("#player.ytd-watch-flexy") || player
        : player;
    if (hostContainer !== player) anchor.classList.add("zentra-yt-above");
    if (getComputedStyle(hostContainer).position === "static") {
      hostContainer.style.position = "relative";
    }
    hostContainer.appendChild(anchor);
  }

  mountOverlay();
  window.addEventListener("yt-navigate-finish", () => {
    window.setTimeout(mountOverlay, 250);
  });

  const observer = new MutationObserver(() => {
    if (isWatchPage() && !document.getElementById(ANCHOR_ID)) {
      mountOverlay();
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
