// The image service stays in its original Cloudflare account.
export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/health' && !url.pathname.startsWith('/api/')) {
      return new Response('Not found', { status: 404 });
    }
    const upstream = new URL('https://xwork-image-api.xwork-image-api.workers.dev');
    upstream.pathname = url.pathname;
    upstream.search = url.search;
    const headers = new Headers();
    for (const key of ['Origin', 'Content-Type', 'Authorization', 'Accept', 'Access-Control-Request-Method', 'Access-Control-Request-Headers']) {
      if (request.headers.has(key)) headers.set(key, request.headers.get(key));
    }
    const result = await fetch(upstream, {
      method: request.method, headers, body: request.body, redirect: 'manual',
      cache: 'no-store'
    });
    const response = new Response(result.body, result);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.delete('Set-Cookie');
    return response;
  }
};
