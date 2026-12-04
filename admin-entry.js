(() => {
    'use strict';
    const entry = document.getElementById('admin-entry');
    let generation = 0;
    async function refresh() {
        const version = ++generation; entry.hidden = true;
        if (!window.XworkAuth.isSignedIn()) return;
        try {
            const token = await window.XworkAuth.getToken();
            if (version !== generation) return;
            const response = await fetch(`${String(window.XWORK_IMAGE_API).replace(/\/$/, '')}/api/admin/me`, {
                credentials: 'omit', headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000)
            });
            if (version === generation && window.XworkAuth.isSignedIn()) entry.hidden = !response.ok;
        } catch { /* A missing admin service must not interrupt ordinary tools. */ }
    }
    window.addEventListener('xwork-auth-change', refresh);
    Promise.resolve(window.XworkAuth.ready).then(refresh);
})();
