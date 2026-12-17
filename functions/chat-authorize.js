// Handle the retired URL before Pages looks up a cached static asset.
export function onRequest() {
    return new Response('旧版聊天授权已下线。', {
        status: 410,
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
        },
    });
}
