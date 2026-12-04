(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const status = $('chat-authorization-status');
    const login = $('chat-authorization-login'), retry = $('chat-authorization-retry');
    const panel = $('chat-authorization-panel'), progress = $('chat-connection-progress');
    const authorizationId = new URLSearchParams(location.search).get('authorization_id');
    let generation = 0, connecting = false, reloadPending = false;
    function showMessage(text, error = false) {
        status.textContent = text;
        status.classList.toggle('error', error);
    }
    function showPanel() {
        progress.hidden = true;
        panel.hidden = false;
    }
    function failed(error) {
        showMessage(error.message || '暂时无法连接聊天，请稍后重试。', true);
        retry.hidden = false;
        showPanel();
    }
    function redirect(value, config) {
        location.replace(window.XworkChatConnection.callbackURL(value, config));
    }
    async function load() {
        // Auth changes invalidate in-flight work without submitting twice.
        if (connecting) { generation++; reloadPending = true; return; }
        const ticket = ++generation;
        login.hidden = retry.hidden = true;
        panel.hidden = true;
        progress.hidden = false;
        showMessage('正在连接聊天…');
        try {
            const config = window.XworkChatConnection.configuration();
            if (!authorizationId || !/^[a-zA-Z0-9_-]{8,200}$/.test(authorizationId)) {
                throw new Error('授权链接无效，请回到 Xwork 重新进入聊天。');
            }
            const sdk = await window.XworkAuth.getClient();
            const { data: userData, error: userError } = await sdk.auth.getUser();
            if (ticket !== generation) return;
            if (userError && window.XworkAuth.isSignedIn()) {
                if ([401, 403].includes(userError.status)) {
                    login.hidden = false;
                    showMessage('登录已过期，请重新登录后继续聊天。');
                    showPanel();
                    await window.XworkAuth.expire();
                    return;
                }
                throw new Error('暂时无法验证账号，请检查网络后重试。');
            }
            if (!userData?.user) {
                login.hidden = false;
                showMessage('请先使用受邀邮箱登录，随后继续连接聊天。');
                showPanel();
                return;
            }
            const { data, error } = await sdk.auth.oauth.getAuthorizationDetails(authorizationId);
            if (ticket !== generation) return;
            if (error || !data) throw new Error('授权请求已过期或无法读取，请回到 Xwork 重新进入聊天。');
            if (!('authorization_id' in data)) { redirect(data.redirect_url, config); return; }
            // Only the configured first-party chat client and identity scopes may connect automatically.
            window.XworkChatConnection.authorization(data, config, authorizationId, userData.user.id);
            await connect(sdk, config, userData.user.id, ticket);
        } catch (error) {
            if (ticket === generation) failed(error);
        }
    }
    async function connect(sdk, config, userId, ticket) {
        connecting = true;
        try {
            const { data, error } = await sdk.auth.getUser();
            if (ticket !== generation) return;
            if (error || data?.user?.id !== userId) throw new Error('账号状态已改变，请重新进入聊天。');
            // The SDK redirects automatically unless skipBrowserRedirect is explicitly set.
            const result = await sdk.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true });
            if (ticket !== generation) return;
            if (result.error || !result.data) throw new Error('授权操作未完成，请重试或重新进入聊天。');
            redirect(result.data.redirect_url, config);
        } catch (error) {
            if (ticket === generation) failed(error);
        } finally {
            connecting = false;
            if (reloadPending) { reloadPending = false; setTimeout(load, 0); }
        }
    }
    login.addEventListener('click', () => window.XworkAuth.open());
    retry.addEventListener('click', load);
    // Initialization emits auth events as it restores the shared Xwork session.
    // Queue the reload outside Supabase's auth-state callback/lock.
    window.addEventListener('xwork-auth-change', () => setTimeout(load, 0));
    load();
})();
