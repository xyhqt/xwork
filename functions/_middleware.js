// Match the requested hostname, never a client-supplied forwarding header.
export function onRequest({ request, next }) {
    const host = new URL(request.url).hostname.replace(/\.$/, '');
    const project = 'xyh-xwork-tools.pages.dev';
    if (host !== project && !host.endsWith('.' + project)) return next();
    return new Response('Forbidden', {
        status: 403,
        headers: {
            'Cache-Control': 'no-store',
            'Content-Type': 'text/plain; charset=utf-8',
            'X-Robots-Tag': 'noindex',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
        },
    });
}
