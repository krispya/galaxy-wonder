// GitHub Pages does not send the isolation headers needed for shared physics buffers.
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request.url.startsWith(self.registration.scope)) return;
  if (request.destination !== 'document' && request.destination !== 'worker') return;

  event.respondWith(
    fetch(request).then((response) => {
      if (!response.ok) return response;
      const headers = new Headers(response.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
      return new Response(response.body, { status: response.status, headers });
    })
  );
});
