(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const dialog = $('auth-dialog'), form = $('auth-form');
    const email = $('auth-email'), code = $('auth-code');
    const hasDownloadUI = !!$('image-account-label');
    let clientPromise, session = null, access = null, revision = 0, busy = false, sentTo = '', nextSend = 0;
    let downloadAccessUser = '';
    const settings = window.XWORK_AUTH || {};
    const sdkURL = new URL('vendor/supabase-2.120.0.js', document.currentScript.src).href;
    let authHost = '';
    try { const url = new URL(settings.url); if (url.protocol === 'https:' && !url.username && !url.password) authHost = url.hostname; } catch { /* Unconfigured projects keep local tools usable. */ }
    const configured = !!authHost && !!settings.publishableKey;
    const storageKey = configured ? `xwork-auth-${authHost}` : '';
    const errorFor = (message, status = 0, code = '') => Object.assign(new Error(message), { status, code });
    const message = (text, error = false) => {
        $('auth-message').textContent = text;
        $('auth-message').classList.toggle('error', error);
    };
    function quotaText(quota) {
        if (quota.unlimited) return '下载次数不限';
        if (quota.limit === null) return quota.available ? '个人次数不限 · 受全站额度限制' : '今日全站下载额度已用完';
        return `今日剩余 ${quota.remaining} / ${quota.limit} 次${quota.available ? '' : ' · 今日额度已用完'}`;
    }
    function quotaHint() {
        if (!hasDownloadUI) return '已登录，可以继续使用当前账号。';
        return access?.quota?.unlimited ? '当前下载次数不限。' : '额度每天日本时间 00:00 重置，下载失败的请求也计入次数。';
    }
    function canDownload() {
        return !!session && !!access?.quota && !access.error;
    }
    function render() {
        $('auth-open').textContent = session ? '账号' : '登录';
        $('auth-title').textContent = session ? hasDownloadUI ? '账号与额度' : '当前账号' : '登录账号';
        $('auth-email-field').hidden = !!session;
        $('auth-signout').hidden = !session;
        $('auth-signout').disabled = busy;
        $('auth-email').readOnly = !!session;
        $('auth-submit').hidden = !!session;
        $('auth-code-field').hidden = !sentTo || !!session;
        $('auth-resend').hidden = !sentTo || !!session;
        $('auth-account').hidden = !session;
        $('auth-account').textContent = session ? session.user.email + (access?.quota
            ? `\n${quotaText(access.quota)}` : '') : '';
        $('auth-hint').hidden = !!session;
        $('auth-submit').textContent = busy ? '请稍候…' : sentTo ? '验证并登录' : '发送验证码';
        $('auth-submit').disabled = busy;
        $('auth-resend').disabled = busy || Date.now() < nextSend;
        const label = session ? session.user.email : '登录后可下载图片 · 仅限受邀账号';
        if (hasDownloadUI) {
            $('image-account-label').textContent = label;
            $('image-account-quota').textContent = session ? access?.quota
                ? quotaText(access.quota)
                : access?.error || '正在确认下载权限…' : '';
            $('image-account-quota').classList.toggle('error', !!access?.error);
        }
        document.querySelectorAll('[data-requires-login]').forEach(element => { element.hidden = !session; });
        const allowed = canDownload(), userId = allowed ? session.user.id : '';
        document.querySelectorAll('[data-requires-download-access]').forEach(element => { element.hidden = !allowed; });
        if (userId !== downloadAccessUser) {
            downloadAccessUser = userId;
            window.dispatchEvent(new CustomEvent('xwork-download-access-change', { detail: { allowed, userId } }));
        }
    }
    function changed(next) {
        const justSignedIn = !session && !!next;
        const accountChanged = session?.user.id !== next?.user.id;
        if (accountChanged || !next || session?.access_token !== next.access_token) revision++;
        session = next;
        // A routine token refresh keeps the current tool and imported images intact.
        if (accountChanged || !session) access = null;
        if (!session) { sentTo = ''; code.value = ''; }
        render();
        window.dispatchEvent(new CustomEvent('xwork-auth-change', { detail: { signedIn: !!session, justSignedIn } }));
    }
    async function client() {
        if (!configured) throw errorFor('登录功能暂未开放，请联系管理员。其他工具可正常使用。', 503, 'AUTH_NOT_CONFIGURED');
        if (!clientPromise) clientPromise = (async () => {
            if (!window.supabase) await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = sdkURL;
                script.onload = resolve;
                script.onerror = () => { script.remove(); reject(errorFor('登录组件加载失败，请刷新页面重试')); };
                document.head.appendChild(script);
            });
            const sdk = window.supabase.createClient(settings.url, settings.publishableKey, {
                global: { fetch: (input, options = {}) => fetch(input, { ...options,
                    signal: options.signal || AbortSignal.timeout(15000) }) },
                auth: {
                storageKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false
            } });
            sdk.auth.onAuthStateChange((_event, next) => {
                // Do not await SDK methods inside its auth callback (it holds a lock).
                changed(next);
                if (_event !== 'INITIAL_SESSION' && next && hasDownloadUI) setTimeout(() => refreshAccess().catch(() => {}), 0);
            });
            const { data, error } = await sdk.auth.getSession();
            if (error) throw error;
            changed(data.session);
            return sdk;
        })().catch(error => { clientPromise = null; throw error; });
        return clientPromise;
    }
    async function getToken() {
        const sdk = await client();
        const { data, error } = await sdk.auth.getSession();
        if (error || !data.session) throw errorFor('请先登录账号', 401, 'LOGIN_REQUIRED');
        return data.session.access_token;
    }
    let pendingAccess;
    async function refreshAccess() {
        const token = await getToken(), version = revision;
        if (pendingAccess?.version === version) return pendingAccess.request;
        const request = readAccess(token, version);
        pendingAccess = { version, request };
        try { return await request; }
        finally { if (pendingAccess?.request === request) pendingAccess = null; }
    }
    async function readAccess(token, version) {
        const api = String(window.XWORK_IMAGE_API || '').replace(/\/$/, '');
        if (!api) throw errorFor('图片下载服务暂未开放', 503);
        try {
            const response = await fetch(`${api}/api/me`, { headers: { Authorization: `Bearer ${token}` },
                credentials: 'omit', signal: AbortSignal.timeout(12000) });
            const data = await response.json();
            if (version !== revision) throw errorFor('登录状态已改变，请重试', 401);
            if (!response.ok) throw errorFor(data.error || '无法确认下载权限，请稍后重试', response.status, data.code);
            access = data; render(); return data;
        } catch (error) {
            if (version === revision) { access = { error: error.message }; render(); }
            throw error;
        }
    }
    async function open(text = '') {
        if (!dialog.open) dialog.showModal();
        message(text || (session ? quotaHint() : '输入受邀邮箱，使用邮件中的验证码登录。'));
        render();
        if (!configured) { message('登录功能暂未开放，请联系管理员。其他工具可正常使用。', true); $('auth-submit').disabled = true; return; }
        try {
            await client();
            if (session) {
                email.value = session.user.email;
                if (hasDownloadUI) await refreshAccess();
                if (!text) message(quotaHint());
            }
            else email.focus();
        } catch (error) { message(error.message, true); }
    }
    async function requireAccess() {
        try {
            const data = await refreshAccess();
            if (!data.quota.available) throw errorFor('今日下载额度已用完，请明天再试', 429, 'QUOTA_EXCEEDED');
            return true;
        } catch (error) {
            if (error.status === 401 && session) await expire();
            else if ([401, 403].includes(error.status) || error.code === 'AUTH_NOT_CONFIGURED') await open(error.message);
            throw error;
        }
    }
    async function expire() {
        const sdk = await client();
        await sdk.auth.signOut({ scope: 'local' });
        await open('登录已过期，请重新登录。');
    }
    async function sendCode() {
        const sdk = await client();
        const { error } = await sdk.auth.signInWithOtp({ email: email.value.trim(), options: { shouldCreateUser: false } });
        if (error) throw error;
        sentTo = email.value.trim(); nextSend = Date.now() + 60000;
        code.required = true;
        message('验证码已发送，请查看邮箱（包括垃圾邮件）。');
        setTimeout(render, 60000); render(); code.focus();
    }
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (busy) return;
        busy = true; render();
        try {
            if (!sentTo || email.value.trim() !== sentTo) { await sendCode(); return; }
            const sdk = await client();
            const { error } = await sdk.auth.verifyOtp({ email: sentTo, token: code.value.trim(), type: 'email' });
            if (error) { message('验证码无效或已过期，请检查后重试，或重新发送。', true); return; }
            code.value = ''; code.required = false;
            // Authentication succeeds independently of permission to use the image service.
            // Its auth-state listener refreshes download permissions separately.
            message('登录成功。');
            dialog.close();
        } catch (error) {
            message(error.status === 429 ? '验证码发送过于频繁，请稍后重试。' :
                error.code === 'otp_disabled' || error.code === 'signup_disabled' ? '此邮箱尚未获邀，请联系管理员。' :
                error.status && error.status < 500 ? error.message : '登录服务暂时不可用，请稍后重试。', true);
        } finally { busy = false; render(); }
    });
    $('auth-resend').addEventListener('click', async () => {
        if (busy || Date.now() < nextSend) return;
        busy = true; render();
        try { await sendCode(); } catch { message('验证码发送失败，请稍后重试。', true); }
        finally { busy = false; render(); }
    });
    email.addEventListener('input', () => {
        if (email.value.trim() !== sentTo) { sentTo = ''; code.value = ''; code.required = false; render(); }
    });
    $('auth-signout').addEventListener('click', async () => {
        if (busy) return;
        busy = true;
        try {
            const sdk = await client();
            const { error } = await sdk.auth.signOut({ scope: 'local' });
            if (error) throw error;
            message('已退出 Xwork。如在共享设备上使用过聊天，请打开聊天页，在账号菜单中退出 LibreChat。'); email.value = ''; code.required = false;
        } catch { message('退出失败，请检查网络后重试。', true); }
        finally { busy = false; render(); }
    });
    $('auth-open').addEventListener('click', () => open());
    $('image-account-open')?.addEventListener('click', () => open());
    $('auth-close').addEventListener('click', () => dialog.close());
    window.XworkAuth = { open, getToken, requireAccess, refreshAccess, expire, canDownload,
        getClient: client, getUser: () => session?.user || null, isSignedIn: () => !!session, ready: Promise.resolve() };
    render();
    // Load the SDK only for returning users or when the login dialog is opened.
    try {
        if (storageKey && localStorage.getItem(storageKey)) {
            window.XworkAuth.ready = client().then(() => session && hasDownloadUI && refreshAccess()).catch(() => {});
        }
    } catch { /* Storage may be blocked; SDK supports in-memory sessions. */ }
})();
