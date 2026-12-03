(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const status = $('chat-authorization-status'), consent = $('chat-consent');
    const approve = $('chat-approve'), deny = $('chat-deny');
    const authorizationId = new URLSearchParams(location.search).get('authorization_id');
    let generation = 0, ready = null, deciding = false;
    function showMessage(text, error = false) {
        status.textContent = text;
        status.classList.toggle('error', error);
    }
    function reset() {
        consent.hidden = true;
        ready = null;
        approve.disabled = deny.disabled = true;
        $('chat-authorization-login').hidden = true;
    }
    function redirect(value, config) {
        location.replace(window.XworkChatConnection.callbackURL(value, config));
    }
    async function load() {
        const ticket = ++generation;
        reset();
        showMessage('正在确认账号和授权请求…');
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
                    await window.XworkAuth.expire();
                    return;
                }
                throw new Error('暂时无法验证账号，请检查网络后重试。');
            }
            if (!userData?.user) {
                $('chat-authorization-login').hidden = false;
                showMessage('请先使用受邀邮箱登录，随后继续连接聊天。');
                return;
            }
            const { data, error } = await sdk.auth.oauth.getAuthorizationDetails(authorizationId);
            if (ticket !== generation) return;
            if (error || !data) throw new Error('授权请求已过期或无法读取，请回到 Xwork 重新进入聊天。');
            if (!('authorization_id' in data)) { redirect(data.redirect_url, config); return; }
            const scopes = window.XworkChatConnection.authorization(data, config, authorizationId, userData.user.id);
            $('chat-consent-email').textContent = userData.user.email;
            const descriptions = { openid: '识别你的账号', email: '读取邮箱地址', profile: '读取名称和头像（如有）' };
            $('chat-consent-scopes').replaceChildren(...scopes.map(scope => {
                const item = document.createElement('li'); item.textContent = descriptions[scope]; return item;
            }));
            ready = { sdk, config, userId: userData.user.id };
            consent.hidden = false;
            approve.disabled = deny.disabled = deciding;
            showMessage('确认后，将使用当前账号进入聊天，无需另外注册。');
        } catch (error) {
            if (ticket === generation) showMessage(error.message || '暂时无法连接聊天，请稍后重试。', true);
        }
    }
    async function decide(allow) {
        if (!ready || deciding) return;
        const context = ready, ticket = generation;
        deciding = true;
        $('chat-authorization-retry').disabled = true;
        approve.disabled = deny.disabled = true;
        showMessage(allow ? '正在连接聊天…' : '正在取消授权…');
        try {
            const { data, error } = await context.sdk.auth.getUser();
            if (ticket !== generation) return;
            if (error || data?.user?.id !== context.userId) throw new Error('账号状态已改变，请重新进入聊天。');
            // The SDK redirects automatically unless skipBrowserRedirect is explicitly set.
            const method = allow ? 'approveAuthorization' : 'denyAuthorization';
            const result = await context.sdk.auth.oauth[method](authorizationId, { skipBrowserRedirect: true });
            if (ticket !== generation) return;
            if (result.error || !result.data) throw new Error('授权操作未完成，请重试或重新进入聊天。');
            redirect(result.data.redirect_url, context.config);
        } catch (error) {
            if (ticket === generation) showMessage(error.message || '授权操作失败，请稍后重试。', true);
        } finally {
            deciding = false;
            $('chat-authorization-retry').disabled = false;
            if (ready) approve.disabled = deny.disabled = false;
        }
    }
    $('chat-authorization-login').addEventListener('click', () => window.XworkAuth.open());
    $('chat-authorization-retry').addEventListener('click', load);
    approve.addEventListener('click', () => decide(true));
    deny.addEventListener('click', () => decide(false));
    // Initialization emits auth events as it restores the shared Xwork session.
    // Queue the reload outside Supabase's auth-state callback/lock.
    window.addEventListener('xwork-auth-change', () => setTimeout(load, 0));
    load();
})();
