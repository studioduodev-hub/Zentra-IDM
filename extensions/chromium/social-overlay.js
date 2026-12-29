// Lightweight Zentra floating pill for Instagram, TikTok, X/Twitter, Reddit,
// Vimeo, Facebook, and Pinterest.
// Strictly privacy-safe: hands off only the visible public page/image/video URL
// to the local Zentra app (never reads cookies, passwords, or auth headers).

(() => {
  const PILL_ID = "zentra-social-pill";
  const HOST = window.location.hostname.replace(/^www\./, "").toLowerCase();

  function detectMediaTarget() {
    const url = window.location.href;
    // Pinterest pin page: prefer full-res visible image URL when available
    if (HOST.endsWith("pinterest.com")) {
      const img =
        document.querySelector('img[src*="i.pinimg.com/originals/"]') ||
        document.querySelector('img[src*="i.pinimg.com/736x/"]') ||
        document.querySelector('div[data-test-id="pin-visual-wrapper"] img') ||
        document.querySelector('main img[src^="https://i.pinimg.com/"]');
      if (img && img.src) {
        return { url: img.src, isMedia: false, category: "pictures", ext: "jpg", label: "Image" };
      }
      return null;
    }

    // Instagram Reels / Posts / Stories
    if (HOST.endsWith("instagram.com")) {
      const path = window.location.pathname;
      if (path.startsWith("/reel/") || path.startsWith("/reels/") || path.startsWith("/p/")) {
        const hasVideo = Boolean(document.querySelector("video"));
        return {
          url,
          isMedia: hasVideo,
          category: hasVideo ? "videos" : "pictures",
          ext: hasVideo ? "mp4" : "jpg",
          label: hasVideo ? "Video" : "Post",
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
      const hasVideo = Boolean(document.querySelector("video"));
      if (!hasVideo) return null;
      return { url, isMedia: true, category: "videos", ext: "mp4", label: "Video" };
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

  function removePill() {
    const el = document.getElementById(PILL_ID);
    if (el) el.remove();
  }

  function ensurePill() {
    const target = detectMediaTarget();
    if (!target) {
      removePill();
      return;
    }

    const existing = document.getElementById(PILL_ID);
    if (existing) {
      existing.dataset.zentraUrl = target.url;
      existing.dataset.zentraLabel = target.label;
      const lbl = existing.querySelector("[data-zentra-text]");
      if (lbl) lbl.textContent = `Download ${target.label}`;
      return;
    }

    const pill = document.createElement("button");
    pill.id = PILL_ID;
    pill.type = "button";
    pill.dataset.zentraUrl = target.url;
    pill.dataset.zentraLabel = target.label;
    pill.setAttribute("aria-label", `Download ${target.label} with Zentra`);
    pill.style.cssText = [
      "position:fixed",
      "right:20px",
      "bottom:24px",
      "z-index:2147483640",
      "display:inline-flex",
      "align-items:center",
      "gap:8px",
      "height:40px",
      "padding:0 14px",
      "border-radius:999px",
      "border:1px solid rgba(4,120,87,0.35)",
      "background:#141413",
      "color:#FFFFFF",
      "font-family:system-ui,-apple-system,Segoe UI,sans-serif",
      "font-size:13px",
      "font-weight:600",
      "cursor:pointer",
      "box-shadow:0 8px 24px rgba(0,0,0,0.28)",
      "transition:transform 160ms cubic-bezier(0.24,1,0.4,1),background 160ms ease",
    ].join(";");

    pill.innerHTML = `
      <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true" style="display:block;flex-shrink:0;">
        <rect width="48" height="48" rx="12" fill="#047857"/>
        <polygon points="12,12 36,12 12,26" fill="#141413"/>
        <polygon points="36,36 12,36 36,22" fill="#FFFFFF"/>
      </svg>
      <span data-zentra-text>Download ${target.label}</span>
    `;

    pill.addEventListener("mouseenter", () => {
      pill.style.transform = "translateY(-1px)";
      pill.style.background = "#047857";
    });
    pill.addEventListener("mouseleave", () => {
      pill.style.transform = "translateY(0)";
      pill.style.background = "#141413";
    });

    pill.addEventListener("click", (e) => {
      e.stopPropagation();
      const latest = detectMediaTarget() || target;
      const textEl = pill.querySelector("[data-zentra-text]");
      if (textEl) textEl.textContent = "Sending…";

      if (!latest.isMedia && latest.category === "pictures") {
        chrome.runtime.sendMessage(
          {
            type: "SEND_URL",
            url: latest.url,
            filename: buildTitle(latest.ext),
          },
          (res) => {
            if (textEl) {
              textEl.textContent = res && res.ok ? "Sent to Zentra" : "Open Zentra first";
              window.setTimeout(() => {
                textEl.textContent = `Download ${latest.label}`;
              }, 1800);
            }
          }
        );
        return;
      }

      chrome.runtime.sendMessage(
        {
          type: "SEND_MEDIA_CONFIRM",
          url: latest.url,
          filename: buildTitle(latest.ext),
          qualityLabel: "Best Available",
          formatId: "",
          ext: latest.ext,
          category: latest.category,
          estimatedBytes: null,
        },
        (res) => {
          if (textEl) {
            textEl.textContent = res && res.ok ? "Sent to Zentra" : "Open Zentra first";
            window.setTimeout(() => {
              textEl.textContent = `Download ${latest.label}`;
            }, 1800);
          }
        }
      );
    });

    document.documentElement.appendChild(pill);
  }

  let timer = null;
  const schedule = () => {
    if (timer) return;
    timer = window.setTimeout(() => {
      timer = null;
      ensurePill();
    }, 350);
  };

  ensurePill();
  const obs = new MutationObserver(schedule);
  obs.observe(document.documentElement, { childList: true, subtree: true });
})();
