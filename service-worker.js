"use strict";

const release = 26;
const cacheName = "saegwerk-offline-v" + release;
const assets = ["index.html", "style.css", "solver.js", "app.js", "schnittware.js", "manifest.webmanifest",
    "icon-180.png", "icon-192.png", "icon-512.png", "docs/SaegWerk-Betriebsanleitung.pdf"];
const scope = self.registration.scope;

function assetUrl(path)
{
    const url = new URL(path, scope);
    url.searchParams.set("v", release);
    return url.href;
}

self.addEventListener("install", (event) =>
{
    event.waitUntil((async () =>
    {
        const files = await Promise.all(assets.map(async (path) =>
        {
            const url = assetUrl(path);
            const response = await fetch(url, {cache: "no-store"});
            if (!response.ok)
            {
                throw new Error("SägWerk-Datei fehlt: " + path);
            }
            if (path === "index.html" || path.endsWith(".js") || path.endsWith(".css"))
            {
                const marker = path === "index.html"
                    ? '<meta name="saegwerk-release" content="' + release + '">'
                    : "saegwerk-release: " + release + "\n";
                if (!(await response.clone().text()).replace(/\r\n/g, "\n").includes(marker))
                {
                    throw new Error("SägWerk-Dateien aus unterschiedlichen Versionen: " + path);
                }
            }
            return [url, response];
        }));
        const upgradingFromV4 = await caches.has("saegwerk-offline-v4") &&
            !(await caches.has("saegwerk-offline-v5"));
        const cache = await caches.open(cacheName);
        await Promise.all(files.map(([url, response]) => cache.put(url, response)));
        // Version 4 has no update controls. Promote a version with an update button
        // once its full offline set is ready, so a regular reload is enough to reach it.
        if (upgradingFromV4)
        {
            await self.skipWaiting();
        }
    })());
});

self.addEventListener("activate", (event) =>
{
    event.waitUntil((async () =>
    {
        for (const key of await caches.keys())
        {
            // Keep one prior set so a tab already displaying it can finish loading.
            if (/^saegwerk-offline-v\d+$/.test(key) && Number(key.slice("saegwerk-offline-v".length)) < release - 1)
            {
                await caches.delete(key);
            }
        }
        await self.clients.claim();
    })());
});

self.addEventListener("message", (event) =>
{
    if (event.data?.type === "SÄGWERK_VERSION")
    {
        event.ports[0]?.postMessage(release);
    }
    if (event.data?.type === "SÄGWERK_ACTIVATE" && event.data.release === release)
    {
        event.waitUntil(self.skipWaiting());
    }
});

self.addEventListener("fetch", (event) =>
{
    if (event.request.method !== "GET" || !event.request.url.startsWith(scope))
    {
        return;
    }
    const url = new URL(event.request.url);
    const path = url.pathname.slice(new URL(scope).pathname.length);
    if (event.request.mode === "navigate" && (path === "" || path === "index.html"))
    {
        event.respondWith((async () =>
        {
            const cache = await caches.open(cacheName);
            return (await cache.match(assetUrl("index.html"))) || fetch(event.request);
        })());
        return;
    }
    if (assets.includes(path) && url.searchParams.has("v"))
    {
        event.respondWith((async () =>
        {
            const version = url.searchParams.get("v");
            const options = {cacheName: "saegwerk-offline-v" + version};
            return (await caches.match(event.request, options)) || fetch(event.request);
        })());
    }
});
