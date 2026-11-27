const CACHE = "manara-shell-v33";
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const response = await fetch("/", { cache: "reload" });
      if (!response.ok) throw new Error("Unable to load app shell");
      const html = await response.clone().text();
      const assets = [
        ...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
      ].map((match) => match[1]);
      if (!assets.length)
        throw new Error(
          "Build the production app before registering the worker",
        );
      const fonts = [];
      for (const asset of assets.filter((path) => path.endsWith(".css"))) {
        const css = await (await fetch(asset)).text();
        fonts.push(
          ...[...css.matchAll(/url\((\/assets\/[^)]+\.woff2)\)/g)].map(
            (match) => match[1],
          ),
        );
      }
      await cache.addAll([
        ...new Set([...assets, ...fonts]),
        "/manifest.webmanifest",
        "/logo.png",
        "/mark.png",
        "/mark-512.png",
        "/manara-scene.jpg",
        "/manara-rain.svg",
        "/manara-rain2.svg",
      ]);
      await cache.put("/", response);
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith("manara-shell-") && key !== CACHE)
          await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  )
    return;
  if (request.mode === "navigate") {
    // Network first so a new deploy is visible immediately; offline falls back to the shell.
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put("/", copy));
          }
          return response;
        })
        .catch(() => caches.match("/", { cacheName: CACHE })),
    );
  } else if (
    url.pathname.startsWith("/assets/") ||
    ["/manifest.webmanifest", "/logo.png", "/mark.png", "/mark-512.png", "/manara-scene.jpg", "/manara-rain.svg", "/manara-rain2.svg"].includes(
      url.pathname,
    )
  ) {
    // Hashed filenames are immutable; cache them, but learn new ones from the network.
    event.respondWith(
      caches.match(request, { cacheName: CACHE, ignoreVary: true }).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});
