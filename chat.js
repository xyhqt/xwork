(() => {
    'use strict';
    const launch = document.getElementById('chat-launch');
    const status = document.getElementById('chat-status');
    function open() {
        if (!window.XworkAuth.isSignedIn()) return false;
        try {
            const config = window.XworkChatConnection.configuration();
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
    window.addEventListener('xwork-auth-change', render);
    render();
})();
