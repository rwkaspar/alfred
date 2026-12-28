// Der kleine Helfer der App auf dem Handy (Service Worker): zeigt Alfreds Mitteilungen an, auch wenn die App zu ist, und sagt es
// verständlich, wenn Alfred nicht erreichbar ist. Er speichert nichts von dem, was Alfred schreibt.
"use strict";
const HILFE = `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Alfred</title>
<style>html{background:#080b12;color:#f4eee2;font:17px/1.5 system-ui,sans-serif}body{max-width:24rem;margin:0 auto;padding:28vh 1.5rem 0;text-align:center}
h1{font:400 1.9rem/1.2 Georgia,serif;margin:0 0 .6rem}p{color:#a4a8b5}button{font:inherit;color:#080b12;background:#f2a541;border:0;border-radius:999px;padding:.7rem 1.4rem;margin-top:1rem}</style>
<h1>Ich bin gerade nicht zu erreichen.</h1><p>Bist du unterwegs? Dann schalte Tailscale auf dem Handy ein. Zu Hause genügt das WLAN mit Tailscale ebenso.</p>
<button onclick="location.reload()">Noch einmal</button></html>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => new Response(HILFE, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } })));
});

self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { /* dann ohne Text */ }
  e.waitUntil((async () => {
    // Steht der Chat gerade offen vor einem, steht die Nachricht dort schon
    const offen = await self.clients.matchAll({ type: "window" });
    if (offen.some((c) => c.visibilityState === "visible" && new URL(c.url).pathname === "/chat")) return;
    await self.registration.showNotification(m.titel || "Alfred", { body: m.text || "Ich habe eine Nachricht für dich.", icon: "/bild/app-192.png", badge: "/bild/zeichen-96.png", lang: "de", data: { ziel: "/chat" } });
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const offen = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const da = offen.find((c) => new URL(c.url).pathname === "/chat");
    if (da) return da.focus();
    return self.clients.openWindow((e.notification.data && e.notification.data.ziel) || "/chat");
  })());
});
