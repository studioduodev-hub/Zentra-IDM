const statusPill = document.getElementById("status-pill");
const statusNote = document.getElementById("status-note");
const autoCapture = document.getElementById("auto-capture");
const sendForm = document.getElementById("send-form");
const manualUrl = document.getElementById("manual-url");
const checkBtn = document.getElementById("check-btn");

function setPill(label, tone) {
  statusPill.textContent = label;
  statusPill.className = "pill" + (tone ? " " + tone : "");
}

function checkConnection() {
  setPill("Checking", "");
  chrome.runtime.sendMessage({ type: "PING_HOST" }, (res) => {
    if (res && res.ok) {
      setPill("Connected", "ok");
      statusNote.textContent = "Zentra desktop bridge ready";
    } else {
      setPill("Bridge Off", "warn");
      statusNote.textContent = "Native host not registered yet";
    }
  });
}

chrome.storage.local.get(
  { autoCapture: true, lastStatus: "Ready to capture downloads" },
  (prefs) => {
    autoCapture.checked = Boolean(prefs.autoCapture);
    statusNote.textContent = prefs.lastStatus || "Ready";
  }
);

autoCapture.addEventListener("change", () => {
  chrome.storage.local.set({ autoCapture: autoCapture.checked });
  statusNote.textContent = autoCapture.checked
    ? "Auto-capture enabled"
    : "Auto-capture paused";
});

sendForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const url = manualUrl.value.trim();
  if (!url) return;
  statusNote.textContent = "Sending URL…";
  chrome.runtime.sendMessage({ type: "SEND_URL", url }, (res) => {
    if (res && res.ok) {
      setPill("Connected", "ok");
      statusNote.textContent = "Sent to Zentra";
      manualUrl.value = "";
    } else {
      setPill("Bridge Off", "warn");
      statusNote.textContent =
        (res && res.error) || "Register native host to receive links";
    }
  });
});

checkBtn.addEventListener("click", checkConnection);
checkConnection();
