"use client";
// No browser history buffer: guest behavior is never uploaded after login.
export function trackBehavior(dishId: string, mode: "live" | "demo", kind: "view" | "cart") {
  void fetch("/api/personalization/events", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: crypto.randomUUID(), dishId, mode, kind }), keepalive: true })
    .then(r => { if (r.ok) window.dispatchEvent(new Event("personalization-updated")); }).catch(() => {});
}
