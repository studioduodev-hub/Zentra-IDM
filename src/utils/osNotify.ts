// Native OS desktop notifications (pops up OUTSIDE Zentra / browser window
// when the app is minimized or running in the background).

export function isOsNotificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export async function requestOsNotificationPermission(): Promise<NotificationPermission> {
  if (!isOsNotificationSupported()) return "denied";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  try {
    return await Notification.requestPermission();
  } catch {
    return "denied";
  }
}

export function showOsNotification(
  title: string,
  body: string,
  tag: string,
  onClick?: () => void
): boolean {
  if (!isOsNotificationSupported()) return false;
  if (Notification.permission !== "granted") return false;
  try {
    const n = new Notification(title, {
      body,
      tag,
      silent: false,
    });
    if (onClick) {
      n.onclick = () => {
        try {
          window.focus();
        } catch {
          // ignore focus restrictions
        }
        onClick();
        n.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}
