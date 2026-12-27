import { api } from "./api";

/** Registers the service worker in production builds (in dev it would cache stale code). */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // The app works without it; only install and notifications need it.
    });
  });
}

/** Whether this browser can show push notifications at all. */
export function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function keyBytes(base64url: string) {
  const s = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** This browser's current subscription, if notifications are on. */
export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/**
 * Turns notifications on for this browser: asks permission, subscribes with
 * the server's key, and tells the server. Resolves to a reason when it can't.
 */
export async function enableNotifications(): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!pushSupported()) return { ok: false, reason: "This browser can't show notifications. On iPhone, add Postbox to your Home Screen first." };
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return { ok: false, reason: "Notifications need the installed app or the live site, not the dev server." };
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return { ok: false, reason: "Notifications are blocked for this site in your browser settings." };
  const { publicKey } = await api.pushKey();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
  await api.subscribePush(sub.toJSON());
  return { ok: true };
}

export async function disableNotifications() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api.unsubscribePush(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}

/** The browser's "install app" prompt, saved for when the person clicks Install. */
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let installPrompt: InstallPrompt | null = null;
const listeners = new Set<() => void>();
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e as InstallPrompt;
  listeners.forEach((l) => l());
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  listeners.forEach((l) => l());
});

export function canInstall() {
  return installPrompt !== null;
}

export function onInstallChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function install() {
  if (!installPrompt) return;
  await installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  listeners.forEach((l) => l());
}
