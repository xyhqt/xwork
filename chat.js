(() => {
    'use strict';
    const launch = document.getElementById('chat-launch');
    const status = document.getElementById('chat-status');
    function render() {
        launch.hidden = true;
        launch.removeAttribute('href');
        if (!window.XworkAuth.isSignedIn()) return;
        try {
            const config = window.XworkChatConnection.configuration();
            launch.href = config.loginURL;
            launch.hidden = false;
            status.textContent = '使用当前账号进入聊天。首次进入时，请确认账号授权。';
        } catch (error) { status.textContent = error.message; }
    }
    window.addEventListener('xwork-auth-change', render);
    render();
})();
