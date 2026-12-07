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
