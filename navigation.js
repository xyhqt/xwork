(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const nav = document.querySelector('.tool-nav');
    const tools = new Map([...nav.querySelectorAll('[data-tool-id]')].map(button => [button.dataset.toolId, button]));
    const storageKey = 'xwork-navigation-v1', legacyKey = 'xwork-tool-order-v1';
    const orderVersion = 2, preferredOrder = ['ai-chat', 'image-downloader'];
    const mobile = window.matchMedia('(max-width: 800px)');
    const screen = $('all-tools-screen'), dialog = $('folder-dialog'), flyout = $('folder-flyout');
    let state = { roots: [], sidebarCollapsed: false }, editing = false, editingFolder = null, dialogOpener = null;
    let openFolderId = null, flyoutAnchor = null;
    let initialized = false, initialSelectionPending = true;

    const newId = () => `folder-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
    const toolName = id => tools.get(id).querySelector('span').textContent;
    const folderById = id => state.roots.find(item => item.type === 'folder' && item.id === id);
    const orderedTools = () => state.roots.flatMap(item => item.type === 'folder' ? item.items : [item.id]);
    const visibleTools = folder => folder.items.filter(id => !tools.get(id).hidden);
    const firstVisibleTool = () => orderedTools().map(id => tools.get(id)).find(button => !button.hidden);
    const announce = message => { $('navigation-status').textContent = message; };
    function noteInteraction() { initialSelectionPending = false; }

    function read(key) {
        try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
    }
    function normalize(raw) {
        const seen = new Set(), folderIds = new Set(), roots = [];
        const take = id => {
            if (!tools.has(id) || seen.has(id)) return false;
            seen.add(id); return true;
        };
        for (const entry of Array.isArray(raw?.roots) ? raw.roots : []) {
            if (entry?.type === 'tool' && take(entry.id)) roots.push({ type: 'tool', id: entry.id });
            else if (entry?.type === 'folder' && typeof entry.name === 'string' && entry.name.trim()) {
                let id = typeof entry.id === 'string' && /^folder-[a-z0-9-]+$/i.test(entry.id) ? entry.id : newId();
                if (folderIds.has(id)) id = newId();
                folderIds.add(id);
                roots.push({ type: 'folder', id, name: entry.name.trim().slice(0, 30),
                    collapsed: entry.collapsed === true, items: (Array.isArray(entry.items) ? entry.items : []).filter(take) });
            }
        }
        tools.forEach((_, id) => { if (take(id)) roots.push({ type: 'tool', id }); });
        if (raw?.orderVersion !== orderVersion) {
            const remaining = roots.filter(entry => entry.type !== 'tool' || !preferredOrder.includes(entry.id));
            for (const entry of remaining) {
                if (entry.type === 'folder') entry.items = entry.items.filter(id => !preferredOrder.includes(id));
            }
            roots.splice(0, roots.length, ...preferredOrder.map(id => ({ type: 'tool', id })), ...remaining);
        }
        return { roots, sidebarCollapsed: raw?.sidebarCollapsed === true, orderVersion };
    }
    function syncNav() {
        orderedTools().forEach(id => nav.appendChild(tools.get(id)));
    }
    function persist() {
        try {
            localStorage.setItem(storageKey, JSON.stringify(state));
            localStorage.setItem(legacyKey, JSON.stringify(orderedTools()));
            return true;
        } catch { announce('浏览器无法保存设置，本次调整仍可使用。'); return false; }
    }
    function changed(message = '') {
        noteInteraction();
        const key = document.activeElement?.dataset.focusKey;
        const owner = document.activeElement?.closest('#desktop-feature-list, #mobile-feature-list')?.id;
        syncNav();
        const saved = persist();
        render();
        if (saved && message) announce(message);
        if (key && owner) [...$(owner).querySelectorAll('[data-focus-key]')].find(button => button.dataset.focusKey === key && !button.disabled)?.focus({ preventScroll: true });
    }
    function icon(className) {
        const element = document.createElement('i');
        element.className = className; element.setAttribute('aria-hidden', 'true');
        return element;
    }
    function toolIcon(id) {
        const existing = tools.get(id).querySelector('.fa');
        const element = existing ? existing.cloneNode(true) : icon('fa fa-cube');
        element.classList.remove('mr-2'); element.setAttribute('aria-hidden', 'true');
        return element;
    }
    function iconButton(label, className, action) {
        const button = document.createElement('button');
        button.type = 'button'; button.title = label; button.setAttribute('aria-label', label);
        button.appendChild(icon(`fa fa-${className}`)); button.addEventListener('click', action);
        return button;
    }
    function moveEntry(list, entry, action) {
        const index = list.indexOf(entry);
        const destination = action === 'top' ? 0 : index + (action === 'up' ? -1 : 1);
        if (index < 0 || destination < 0 || destination >= list.length || destination === index) return;
        list.splice(index, 1); list.splice(destination, 0, entry);
        changed('顺序已更新。');
    }
    function orderControls(list, entry, id, name) {
        const controls = document.createElement('div'); controls.className = 'feature-order-controls';
        const index = list.indexOf(entry);
        for (const [action, label, fa, disabled] of [['up', '上移', 'arrow-up', index === 0], ['down', '下移', 'arrow-down', index === list.length - 1], ['top', '置顶', 'thumb-tack', index === 0]]) {
            const button = iconButton(`${name}${label}`, fa, () => moveEntry(list, entry, action));
            button.disabled = disabled; button.dataset.focusKey = `${id}-${action}`;
            controls.appendChild(button);
        }
        return controls;
    }
    function moveTool(id, destinationId) {
        const destination = destinationId ? folderById(destinationId) : null;
        if (destinationId && !destination) return;
        for (const entry of state.roots) if (entry.type === 'folder') entry.items = entry.items.filter(tool => tool !== id);
        state.roots = state.roots.filter(entry => entry.type !== 'tool' || entry.id !== id);
        if (destination) { destination.items.push(id); destination.collapsed = false; }
        else state.roots.push({ type: 'tool', id });
        changed(`${toolName(id)}已移至${destination?.name || '主目录'}。`);
    }
    function chooseTool(id, onMobile) {
        closeFlyout(false);
        window.switchTab(id, tools.get(id), true);
        if (onMobile) closeAllTools();
        window.scrollTo({ top: 0, behavior: 'instant' });
        requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    }
    function toolRow(id, list, entry, parentId, onMobile, forceNormal = false) {
        const row = document.createElement('div'); row.className = 'feature-row'; row.dataset.tool = id;
        const name = toolName(id);
        if (editing && !forceNormal) {
            row.classList.add('is-editing');
            const label = document.createElement('div'); label.className = 'feature-edit-label';
            const text = document.createElement('span'); text.className = 'feature-name'; text.textContent = name; text.title = name;
            label.append(toolIcon(id), text);
            const select = document.createElement('select'); select.className = 'feature-move';
            select.setAttribute('aria-label', `将${name}移动到`); select.dataset.focusKey = `${id}-move`;
            for (const folder of [{ id: '', name: '主目录' }, ...state.roots.filter(item => item.type === 'folder' && (!item.items.length || visibleTools(item).length))]) {
                const option = document.createElement('option'); option.value = folder.id; option.textContent = folder.name;
                select.appendChild(option);
            }
            select.value = parentId || '';
            select.addEventListener('change', () => moveTool(id, select.value));
            row.append(label, orderControls(list, entry, id, name), select);
        } else {
            const button = document.createElement('button'); button.type = 'button'; button.className = 'feature-select';
            button.title = name; button.setAttribute('aria-label', name);
            const active = document.querySelector('.tab-content.active')?.id === id;
            button.classList.toggle('active', active);
            if (active) button.setAttribute('aria-current', 'page');
            const text = document.createElement('span'); text.className = 'feature-name'; text.textContent = name;
            button.append(toolIcon(id), text); button.addEventListener('click', () => chooseTool(id, onMobile));
            row.appendChild(button);
        }
        return row;
    }
    function deleteFolder(folder) {
        const index = state.roots.indexOf(folder);
        state.roots.splice(index, 1, ...folder.items.map(id => ({ type: 'tool', id })));
        changed('文件夹已删除，其中的功能已移回主目录。');
    }
    function folderRow(folder, onMobile, listId) {
        const group = document.createElement('section'); group.className = 'feature-folder';
        const compact = state.sidebarCollapsed && !onMobile;
        const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'folder-toggle';
        toggle.id = `${listId}-${folder.id}`; toggle.title = folder.name;
        toggle.setAttribute('aria-label', `${folder.name}文件夹`);
        toggle.setAttribute('aria-expanded', String(compact ? openFolderId === folder.id : !folder.collapsed));
        toggle.classList.toggle('contains-active', folder.items.includes(document.querySelector('.tab-content.active')?.id));
        const text = document.createElement('span'); text.className = 'feature-name'; text.textContent = folder.name;
        const available = visibleTools(folder);
        const count = document.createElement('span'); count.className = 'folder-count'; count.textContent = available.length;
        const chevron = icon(`fa fa-angle-${folder.collapsed ? 'right' : 'down'} folder-chevron`);
        toggle.append(icon(`fa fa-folder${!compact && !folder.collapsed ? '-open' : ''}-o`), text, count, chevron);
        const children = document.createElement('div'); children.className = 'folder-tools'; children.id = `${toggle.id}-items`;
        children.hidden = folder.collapsed || compact;
        toggle.setAttribute('aria-controls', compact ? 'folder-flyout' : children.id);
        if (compact) toggle.setAttribute('aria-haspopup', 'dialog');
        toggle.addEventListener('click', () => {
            if (compact) openFlyout(folder, toggle);
            else { folder.collapsed = !folder.collapsed; changed(); $(toggle.id)?.focus({ preventScroll: true }); }
        });
        group.appendChild(toggle);
        if (editing) {
            const actions = document.createElement('div'); actions.className = 'folder-edit-actions';
            const rename = iconButton(`重命名${folder.name}文件夹`, 'pencil', () => openFolderDialog(folder)); rename.className = 'header-icon';
            const remove = iconButton(`删除${folder.name}文件夹`, 'trash-o', () => deleteFolder(folder)); remove.className = 'header-icon';
            actions.append(orderControls(state.roots, folder, folder.id, folder.name), rename, remove);
            group.appendChild(actions);
        }
        available.forEach(id => children.appendChild(toolRow(id, folder.items, id, folder.id, onMobile)));
        if (!available.length) {
            const empty = document.createElement('p'); empty.className = 'folder-empty'; empty.textContent = '暂无功能，可在编辑状态下移入。';
            children.appendChild(empty);
        }
        group.appendChild(children);
        return group;
    }
    function applySidebar() {
        document.documentElement.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
        const toggle = $('sidebar-toggle');
        const label = state.sidebarCollapsed ? '展开功能栏' : '收起功能栏';
        toggle.setAttribute('aria-label', label); toggle.title = label;
        toggle.setAttribute('aria-expanded', String(!state.sidebarCollapsed));
        toggle.replaceChildren(icon(`fa fa-${state.sidebarCollapsed ? 'indent' : 'outdent'}`));
    }
    function render() {
        applySidebar();
        for (const [listId, onMobile] of [['desktop-feature-list', false], ['mobile-feature-list', true]]) {
            const list = $(listId); list.replaceChildren();
            for (const entry of state.roots) {
                if (entry.type === 'tool' && tools.get(entry.id).hidden) continue;
                if (entry.type === 'folder' && entry.items.length && !visibleTools(entry).length) continue;
                list.appendChild(entry.type === 'folder' ? folderRow(entry, onMobile, listId) : toolRow(entry.id, state.roots, entry, '', onMobile));
            }
        }
        $('desktop-feature-edit').querySelector('span').textContent = editing ? '完成' : '编辑';
        $('desktop-feature-edit').setAttribute('aria-label', editing ? '完成编辑' : '编辑功能');
        $('desktop-feature-edit').title = editing ? '完成编辑' : '编辑功能';
        $('mobile-feature-edit').textContent = editing ? '完成' : '编辑顺序';
        for (const id of ['desktop-feature-edit', 'mobile-feature-edit']) $(id).setAttribute('aria-pressed', String(editing));
    }
    function setEditing(value) {
        closeFlyout(false); editing = value;
        if (value && !mobile.matches && state.sidebarCollapsed) { state.sidebarCollapsed = false; persist(); }
        render();
    }
    function closeAllTools({ returnFocus = true } = {}) {
        screen.hidden = true;
        $('all-tools-open').setAttribute('aria-expanded', 'false');
        setEditing(false);
        if (returnFocus && mobile.matches) $('all-tools-open').focus({ preventScroll: true });
    }
    function openFolderDialog(folder = null) {
        closeFlyout(false); editingFolder = folder?.id || null; dialogOpener = document.activeElement;
        $('folder-dialog-title').textContent = folder ? '重命名文件夹' : '新建文件夹';
        $('folder-submit').textContent = folder ? '保存名称' : '创建文件夹';
        $('folder-name').value = folder?.name || ''; $('folder-error').hidden = true;
        dialog.showModal(); $('folder-name').focus();
    }
    function closeFlyout(returnFocus = true) {
        const anchor = flyoutAnchor;
        if (anchor?.isConnected) anchor.setAttribute('aria-expanded', 'false');
        flyout.hidden = true; openFolderId = null; flyoutAnchor = null;
        if (returnFocus && anchor?.isConnected) anchor.focus({ preventScroll: true });
    }
    function openFlyout(folder, anchor) {
        if (openFolderId === folder.id) { closeFlyout(); return; }
        closeFlyout(false); openFolderId = folder.id; flyoutAnchor = anchor;
        $('folder-flyout-title').textContent = folder.name;
        const list = $('folder-flyout-items'); list.replaceChildren();
        const available = visibleTools(folder);
        available.forEach(id => list.appendChild(toolRow(id, folder.items, id, folder.id, false, true)));
        if (!available.length) {
            const empty = document.createElement('p'); empty.className = 'folder-empty'; empty.textContent = '文件夹内暂无功能';
            const edit = document.createElement('button'); edit.className = 'feature-select'; edit.textContent = '展开侧栏并编辑';
            edit.addEventListener('click', () => { closeFlyout(false); folder.collapsed = false; setEditing(true); changed(); });
            list.append(empty, edit);
        }
        flyout.hidden = false; anchor.setAttribute('aria-expanded', 'true');
        const bounds = anchor.getBoundingClientRect();
        flyout.style.left = `${Math.min(bounds.right + 12, innerWidth - flyout.offsetWidth - 12)}px`;
        flyout.style.top = `${Math.max(12, Math.min(bounds.top, innerHeight - flyout.offsetHeight - 12))}px`;
        (list.querySelector('button') || $('folder-flyout-close')).focus({ preventScroll: true });
    }
    function syncActiveNav() {
        const active = nav.querySelector('.tab-button.active');
        if (active && nav.clientWidth) nav.scrollLeft = active.offsetLeft - nav.offsetLeft - (nav.clientWidth - active.clientWidth) / 2;
    }
    function restore() {
        closeFlyout(false);
        let saved = read(storageKey);
        if (!Array.isArray(saved?.roots)) {
            const legacy = read(legacyKey);
            saved = { roots: (Array.isArray(legacy) ? legacy : [...tools.keys()]).map(id => ({ type: 'tool', id })) };
        }
        const needsOrderMigration = saved?.orderVersion !== orderVersion;
        state = normalize(saved); syncNav(); render();
        if (needsOrderMigration) persist();
    }
    function selectFirstTool() {
        const first = firstVisibleTool();
        if (first) window.switchTab(first.dataset.toolId, first);
    }
    function initialize() {
        restore(); initialized = true;
        selectFirstTool();
        const finish = () => {
            if (initialSelectionPending) selectFirstTool();
            initialSelectionPending = false;
        };
        // Login and download permissions restore asynchronously after the page loads.
        Promise.resolve(window.XworkAuth?.ready).then(finish, finish);
    }

    $('sidebar-toggle').addEventListener('click', () => {
        closeFlyout(false); editing = false; state.sidebarCollapsed = !state.sidebarCollapsed; changed();
    });
    $('desktop-feature-edit').addEventListener('click', () => setEditing(!editing));
    $('mobile-feature-edit').addEventListener('click', () => setEditing(!editing));
    $('desktop-folder-add').addEventListener('click', () => openFolderDialog());
    $('mobile-folder-add').addEventListener('click', () => openFolderDialog());
    $('folder-dialog-close').addEventListener('click', () => dialog.close());
    $('folder-cancel').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        const opener = dialogOpener?.isConnected ? dialogOpener : $(mobile.matches ? 'mobile-folder-add' : 'desktop-folder-add');
        opener.focus({ preventScroll: true });
    });
    $('folder-name').addEventListener('input', () => { $('folder-error').hidden = true; });
    $('folder-form').addEventListener('submit', event => {
        event.preventDefault();
        const name = $('folder-name').value.trim();
        const duplicate = state.roots.some(item => item.type === 'folder' && item.id !== editingFolder && item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
        if (!name || duplicate) {
            $('folder-error').textContent = !name ? '请输入文件夹名称。' : '已经有同名文件夹，请换个名称。';
            $('folder-error').hidden = false; $('folder-name').focus(); return;
        }
        if (editingFolder) { const folder = folderById(editingFolder); if (folder) folder.name = name; }
        else state.roots.push({ type: 'folder', id: newId(), name, collapsed: false, items: [] });
        changed(editingFolder ? '文件夹名称已保存。' : '文件夹已创建，可在编辑状态下移入功能。'); dialog.close();
    });
    $('all-tools-open').addEventListener('click', () => {
        if (!screen.hidden) { closeAllTools(); return; }
        closeFlyout(false); screen.hidden = false;
        $('all-tools-open').setAttribute('aria-expanded', 'true');
        $('all-tools-back').focus();
    });
    $('all-tools-back').addEventListener('click', closeAllTools);
    $('folder-flyout-close').addEventListener('click', () => closeFlyout());
    document.addEventListener('pointerdown', event => {
        if (!screen.hidden && !dialog.open && !screen.contains(event.target) && !$('all-tools-open').contains(event.target)) {
            closeAllTools({ returnFocus: false });
        }
        if (!flyout.hidden && !flyout.contains(event.target) && !flyoutAnchor?.contains(event.target)) closeFlyout(false);
    });
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || dialog.open) return;
        if (!flyout.hidden) { closeFlyout(); event.preventDefault(); }
        else if (!screen.hidden) { closeAllTools(); event.preventDefault(); }
    });
    document.addEventListener('input', event => {
        if (event.target.closest('.workspace-layout')) noteInteraction();
    });
    mobile.addEventListener?.('change', event => {
        closeFlyout(false);
        if (!event.matches && !screen.hidden) closeAllTools();
        setEditing(false); syncActiveNav();
    });
    window.addEventListener('resize', () => { closeFlyout(false); syncActiveNav(); });
    window.addEventListener('storage', event => { if (event.key === storageKey) { editing = false; restore(); syncActiveNav(); } });
    function refreshVisibleTools() {
        if (!initialized) return;
        closeFlyout(false);
        if (initialSelectionPending || document.querySelector('.tab-content.active')?.hidden) selectFirstTool();
        else render();
        syncActiveNav();
    }
    window.addEventListener('xwork-download-access-change', refreshVisibleTools);
    window.addEventListener('xwork-auth-change', refreshVisibleTools);
    window.XworkNavigation = { initialize, restore, render, syncActiveNav, noteInteraction };
})();
