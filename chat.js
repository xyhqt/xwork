(() => {
    'use strict';
    const launch = document.getElementById('chat-launch');
    const status = document.getElementById('chat-status');
    let entering = false;
    async function enter(config, userId) {
        let leaving = false;
        try {
            const token = await window.XworkAuth.getToken();
            if (!window.XworkAuth.isSignedIn() || window.XworkAuth.getUser()?.id !== userId) return;
            const headers = { Authorization: `Bearer ${token}` };
            if (new URL(config.entryURL).hostname.endsWith('.ngrok-free.dev')) headers['ngrok-skip-browser-warning'] = '1';
            const response = await fetch(config.entryURL, { method: 'POST', credentials: 'omit', mode: 'cors',
                redirect: 'error', headers, signal: AbortSignal.timeout(10000) });
            if (!response.ok) throw new Error('Entry verification unavailable');
            const data = await response.json();
            if (!window.XworkAuth.isSignedIn() || window.XworkAuth.getUser()?.id !== userId) return;
            const target = new URL(data.entryURL);
            if (target.origin !== config.origin || target.pathname !== '/xwork/entry/continue' ||
                target.username || target.password || target.hash || target.searchParams.size !== 1 || !target.searchParams.has('state') ||
                !/^[a-zA-Z0-9_-]{24,64}$/.test(target.searchParams.get('state') || '')) throw new Error('Invalid entry destination');
            window.location.assign(target.href);
            leaving = true;
        } catch {
            if (window.XworkAuth.isSignedIn() && window.XworkAuth.getUser()?.id === userId) {
                window.location.assign(config.loginURL);
                leaving = true;
            }
        } finally { if (!leaving) entering = false; }
    }
    function open() {
        if (!window.XworkAuth.isSignedIn()) return false;
        if (entering) return true;
        try {
            const config = window.XworkChatConnection.configuration();
            if (config.fastEntry) {
                entering = true;
                void enter(config, window.XworkAuth.getUser()?.id);
                return true;
            }
            window.location.assign(config.loginURL);
            return true;
        } catch (error) {
            status.textContent = error.message;
            status.classList.add('error');
            return false;
        }
    }
    function render() {
        launch.hidden = true;
        launch.removeAttribute('href');
        status.classList.remove('error');
        if (!window.XworkAuth.isSignedIn()) return;
        try {
            const config = window.XworkChatConnection.configuration();
            launch.href = config.loginURL;
            launch.hidden = false;
            status.textContent = '使用当前账号自动连接聊天，无需再次确认。';
        } catch (error) { status.textContent = error.message; status.classList.add('error'); }
    }
    window.XworkChat = { open };
    launch.addEventListener('click', event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        if (open()) event.preventDefault();
    });
    window.addEventListener('xwork-auth-change', render);
    window.addEventListener('pageshow', () => { entering = false; render(); });
    render();
})();
