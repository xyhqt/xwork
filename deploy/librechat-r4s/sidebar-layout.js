(() => {
    'use strict';
    // Migrate the old full-screen default once. Subsequent explicit choices in
    // the native appearance settings remain under the user's control.
    try {
        const migration = 'xwork-sidebar-layout-v1';
        if (localStorage.getItem(migration) !== '1') {
            localStorage.setItem('mobileDrawerStrip', 'true');
            localStorage.setItem(migration, '1');
        }
    } catch {
        // Storage restrictions must not prevent chat from starting.
    }
})();


// Use the same authenticated client and message route as LibreChat's history view.
(() => {
    const httpAsset = document.currentScript.dataset.httpClient;
    const buttons = new WeakMap();
    function signedURL(value) {
        try {
            const url = new URL(value);
            if (url.protocol === 'https:' && !url.username && !url.password && url.searchParams.has('X-Amz-Signature')) return url;
        } catch { /* A non-storage image has no retry action. */ }
        return null;
    }
    document.addEventListener('error', event => {
        const image = event.target;
        if (!(image instanceof HTMLImageElement)) return;
        const route = location.pathname;
        const conversation = /^\/c\/([a-zA-Z0-9_-]+)\/?$/.exec(route)?.[1];
        const original = signedURL(image.currentSrc || image.src);
        if (!conversation || !original) return;
        const existing = buttons.get(image);
        if (existing?.isConnected) {
            existing.disabled = false;
            existing.textContent = '图片加载失败，重新加载';
            return;
        }
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = '重新加载图片';
        buttons.set(image, retry);
        image.addEventListener('load', () => { retry.remove(); buttons.delete(image); }, { once: true });
        retry.addEventListener('click', async () => {
            if (retry.disabled) return;
            retry.disabled = true;
            retry.textContent = '正在重新加载图片…';
            const src = image.currentSrc || image.src;
            try {
                const exports = await import(httpAsset);
                const client = Object.values(exports).find(value => typeof value?.get === 'function' && value.interceptors);
                const { data } = await client.get('/api/messages/' + conversation, {
                    params: { toolPreviews: '1' }, timeout: 12000,
                });
                if (route !== location.pathname || !image.isConnected || src !== (image.currentSrc || image.src)) {
                    retry.disabled = false;
                    retry.textContent = '重新加载图片';
                    return;
                }
                const target = signedURL(src);
                const files = data.flatMap(message => [...(message.files || []), ...(message.attachments || [])]);
                const fresh = files.map(file => signedURL(file?.filepath)).find(url =>
                    url && url.origin === target?.origin && url.pathname === target.pathname);
                if (!fresh) throw new Error('Image unavailable');
                image.src = fresh.href;
            } catch {
                retry.disabled = false;
                retry.textContent = '暂时无法加载，再试一次';
            }
        });
        (image.closest('button, a') || image).after(retry);
    }, true);
})();
