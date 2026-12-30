// Lightweight Zentra floating pill anchored directly onto the active video/image
// on Instagram, TikTok, X/Twitter, Reddit, Vimeo, Facebook, and Pinterest.
// Strictly privacy-safe: hands off only the visible public page/image/video URL
// to the local Zentra app (never reads cookies, passwords, or auth headers).

(() => {
  const PILL_ID = "zentra-social-pill";
  const HOST = window.location.hostname.replace(/^www\./, "").toLowerCase();

  function getActiveVideo() {
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 720;
    const centerY = vh / 2;
    let best = null;
    let bestScore = 0;

    for (const v of document.querySelectorAll("video")) {
      const r = v.getBoundingClientRect();
      if (r.width < 160 || r.height < 160) continue;
      const visibleTop = Math.max(0, r.top);
      const visibleBottom = Math.min(vh, r.bottom);
      const visibleLeft = Math.max(0, r.left);
      const visibleRight = Math.min(vw, r.right);
      const visibleW = Math.max(0, visibleRight - visibleLeft);
      const visibleH = Math.max(0, visibleBottom - visibleTop);
      const visibleArea = visibleW * visibleH;
      if (visibleArea < 30000) continue;

      const vCenterY = (r.top + r.bottom) / 2;
      const centerBonus = 1 - Math.min(1, Math.abs(vCenterY - centerY) / vh);
      const playingBonus = !v.paused ? 1.35 : 1;
      const score = visibleArea * (0.6 + centerBonus * 0.4) * playingBonus;
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function normalizeSocialUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      // Normalize Instagram /reels/<id>/ -> /reel/<id>/ (canonical single-Reel URL)
      const reelsMatch = u.pathname.match(/^\/reels\/([^/]+)/i);
      if (HOST.endsWith("instagram.com") && reelsMatch) {
        return `https://www.instagram.com/reel/${reelsMatch[1]}/`;
      }
      return u.toString();
    } catch {
      return rawUrl;
    }
  }

  function detectMediaTarget() {
    const rawUrl = window.location.href;

    // Pinterest pin page: prefer full-res visible image URL
    if (HOST.endsWith("pinterest.com")) {
      const img =
        document.querySelector('img[src*="i.pinimg.com/originals/"]') ||
        document.querySelector('img[src*="i.pinimg.com/736x/"]') ||
        document.querySelector('div[data-test-id="pin-visual-wrapper"] img') ||
        document.querySelector('main img[src^="https://i.pinimg.com/"]');
      if (img && img.src) {
        return {
          url: img.src,
          isMedia: false,
          category: "pictures",
          ext: "jpg",
          label: "Image",
          anchorEl: img,
        };
      }
      return null;
    }

    // Instagram Reels / Posts (also tries active visible video while scrolling)
    if (HOST.endsWith("instagram.com")) {
      const path = window.location.pathname;
      const activeVideo = getActiveVideo();
      const onMediaRoute =
        path.startsWith("/reel/") ||
        path.startsWith("/reels/") ||
        path.startsWith("/p/");

      if (activeVideo) {
        // On /reels/ or /p/ use normalized page URL; in feed try nearest post link
        let targetUrl = normalizeSocialUrl(rawUrl);
        if (!onMediaRoute) {
          const article = activeVideo.closest("article");
          const postLink = article
            ? article.querySelector('a[href*="/reel/"], a[href*="/p/"]')
            : null;
          if (postLink && postLink.href) {
            targetUrl = normalizeSocialUrl(postLink.href);
          } else {
            return null;
          }
        }
        return {
          url: targetUrl,
          isMedia: true,
          category: "videos",
          ext: "mp4",
          label: "Video",
          anchorEl: activeVideo,
        };
      }

      if (onMediaRoute) {
        return {
          url: normalizeSocialUrl(rawUrl),
          isMedia: path.startsWith("/reel"),
          category: path.startsWith("/reel") ? "videos" : "pictures",
          ext: path.startsWith("/reel") ? "mp4" : "jpg",
          label: path.startsWith("/reel") ? "Video" : "Post",
          anchorEl: null,
        };
      }
      return null;
    }

    // TikTok, X/Twitter, Reddit, Vimeo, Facebook
    if (
      HOST.endsWith("tiktok.com") ||
      HOST.endsWith("x.com") ||
      HOST.endsWith("twitter.com") ||
      HOST.endsWith("vimeo.com") ||
      HOST.endsWith("reddit.com") ||
      HOST.endsWith("facebook.com")
    ) {
      const activeVideo = getActiveVideo();
      if (!activeVideo) return null;
      return {
        url: normalizeSocialUrl(rawUrl),
        isMedia: true,
        category: "videos",
        ext: "mp4",
        label: "Video",
        anchorEl: activeVideo,
      };
    }

    return null;
  }

  function buildTitle(fallbackExt) {
    const raw = (document.title || "zentra-download")
      .replace(/[<>:"/\\|?*]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    return `${raw || "zentra-download"}.${fallbackExt}`;
  }

  function positionPill(pill, anchorEl) {
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 720;
    if (anchorEl && anchorEl.isConnected) {
      const r = anchorEl.getBoundingClientRect();
      if (r.width >= 140 && r.height >= 120 && r.bottom > 40 && r.top < vh - 40) {
        const pillW = pill.offsetWidth || 152;
        const top = Math.min(Math.max(12, r.top + 14), vh - 56);
        const left = Math.min(Math.max(12, r.right - pillW - 14), vw - pillW - 14);
        pill.style.top = `${Math.round(top)}px`;
        pill.style.left = `${Math.round(left)}px`;
        pill.style.right = "auto";
        pill.style.bottom = "auto";
        return;
      }
    }
    // Clean fallback: top-right of viewport (never collides with Instagram Messages at bottom-right)
    pill.style.top = "72px";
    pill.style.right = "20px";
    pill.style.left = "auto";
    pill.style.bottom = "auto";
  }

  function removePill() {
    const el = document.getElementById(PILL_ID);
    if (el) el.remove();
  }

  let latestTarget = null;

  function ensurePill() {
    const target = detectMediaTarget();
    latestTarget = target;
    if (!target) {
      removePill();
      return;
    }

    let pill = document.getElementById(PILL_ID);
    if (!pill) {
      pill = document.createElement("button");
      pill.id = PILL_ID;
      pill.type = "button";
      pill.setAttribute("aria-label", `Download ${target.label} with Zentra`);
      pill.style.cssText = [
        "position:fixed",
        "top:72px",
        "right:20px",
        "z-index:2147483640",
        "display:inline-flex",
        "align-items:center",
        "gap:8px",
        "height:38px",
        "padding:0 14px 0 11px",
        "border-radius:999px",
        "border:1px solid rgba(255,255,255,0.22)",
        "background:rgba(20,20,19,0.92)",
        "backdrop-filter:blur(8px)",
        "-webkit-backdrop-filter:blur(8px)",
        "color:#FFFFFF",
        "font-family:system-ui,-apple-system,Segoe UI,sans-serif",
        "font-size:13px",
        "font-weight:600",
        "line-height:1",
        "white-space:nowrap",
        "cursor:pointer",
        "box-shadow:0 6px 20px rgba(0,0,0,0.35)",
        "transition:transform 160ms cubic-bezier(0.24,1,0.4,1),background 160ms ease,border-color 160ms ease",
      ].join(";");

      pill.innerHTML = `
        <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true" style="display:block;flex-shrink:0;">
          <rect width="48" height="48" rx="12" fill="#059669"/>
          <polygon points="12,12 36,12 12,26" fill="#141413"/>
          <polygon points="36,36 12,36 36,22" fill="#FFFFFF"/>
        </svg>
        <span data-zentra-text>Download ${target.label}</span>
      `;

      pill.addEventListener("mouseenter", () => {
        pill.style.transform = "translateY(-1px)";
        pill.style.background = "#047857";
        pill.style.borderColor = "rgba(255,255,255,0.35)";
      });
      pill.addEventListener("mouseleave", () => {
        pill.style.transform = "translateY(0)";
        pill.style.background = "rgba(20,20,19,0.92)";
        pill.style.borderColor = "rgba(255,255,255,0.22)";
      });

      pill.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const active = detectMediaTarget() || latestTarget || target;
        const textEl = pill.querySelector("[data-zentra-text]");
        if (textEl) textEl.textContent = "Sending…";

        const resetLater = (msg) => {
          if (!textEl) return;
          textEl.textContent = msg;
          window.setTimeout(() => {
            textEl.textContent = `Download ${active.label}`;
            positionPill(pill, active.anchorEl);
          }, 1900);
        };

        if (!active.isMedia && active.category === "pictures") {
          chrome.runtime.sendMessage(
            {
              type: "SEND_URL",
              url: active.url,
              filename: buildTitle(active.ext),
            },
            (res) => resetLater(res && res.ok ? "Sent to Zentra" : "Open Zentra first")
          );
          return;
        }

        chrome.runtime.sendMessage(
          {
            type: "SEND_MEDIA_CONFIRM",
            url: active.url,
            filename: buildTitle(active.ext),
            qualityLabel: "Best available (Auto max)",
            formatId: "bestvideo+bestaudio/best",
            ext: active.ext,
            category: active.category,
            estimatedBytes: null,
          },
          (res) => resetLater(res && res.ok ? "Sent to Zentra" : "Open Zentra first")
        );
      });

      document.documentElement.appendChild(pill);
    }

    const lbl = pill.querySelector("[data-zentra-text]");
    if (lbl && lbl.textContent.startsWith("Download ")) {
      lbl.textContent = `Download ${target.label}`;
    }
    pill.dataset.zentraUrl = target.url;
    positionPill(pill, target.anchorEl);
  }

  let rafId = 0;
  const schedule = () => {
    if (rafId) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      ensurePill();
    });
  };

  ensurePill();
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  const obs = new MutationObserver(schedule);
  obs.observe(document.documentElement, { childList: true, subtree: true });
  window.setInterval(schedule, 1200);
})();
