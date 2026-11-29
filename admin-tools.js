'use strict';

(() => {
    const byId = id => document.getElementById(id);
    const admin = byId('adminModal');
    const workspace = byId('admin-workspace');
    if (!admin || !workspace) return;
    const sectionSelect = byId('admin-section-select');
    const tabs = [...admin.querySelectorAll('[data-admin-tab]')];
    const editorReturns = new WeakMap();
    const fullAdmin = () => (typeof forumState !== 'undefined' && forumState.isAdmin)
        || (adminAuthenticated && adminAccessMode === 'admin');

    function syncNavigation() {
        sectionSelect.replaceChildren(...tabs.filter(tab => !tab.hidden).map(tab =>
            new Option(tab.textContent.trim(), tab.dataset.adminTab, false, tab.classList.contains('active'))));
        sectionSelect.closest('.admin-mobile-nav').hidden = sectionSelect.options.length <= 1;
    }
    sectionSelect.addEventListener('change', () => {
        tabs.find(tab => tab.dataset.adminTab === sectionSelect.value && !tab.hidden)?.click();
    });
    syncNavigation();

    function showEditor(form) {
        if (!form) return;
        if (form.hidden) editorReturns.set(form, { element: document.activeElement, top: workspace.scrollTop });
        form.hidden = false;
        form.closest('.admin-panel')?.classList.add('is-editing');
        workspace.scrollTop = 0;
        refreshIconFields();
        form.querySelector('.admin-editor-header h4')?.focus({ preventScroll: true });
    }

    function hideEditor(form) {
        if (!form) return;
        form.hidden = true;
        const panel = form.closest('.admin-panel');
        panel?.classList.remove('is-editing');
        const previous = editorReturns.get(form);
        if (previous) workspace.scrollTop = previous.top;
        const fallback = panel?.querySelector('[data-admin-new], #admin-forum-new-category');
        [previous?.element, fallback, sectionSelect, admin.querySelector('.admin-tab.active')]
            .find(element => element?.isConnected && !element.disabled && element.getClientRects().length)
            ?.focus({ preventScroll: true });
        editorReturns.delete(form);
    }
    admin.querySelectorAll('.admin-editor-header h4').forEach(heading => { heading.tabIndex = -1; });
    ['subject-filter', 'type-filter', 'visibility'].forEach(key =>
        byId('admin-document-' + key).addEventListener('change', renderAdminDocuments));
    ['category-filter', 'status-filter', 'visibility'].forEach(key =>
        byId('admin-project-' + key).addEventListener('change', renderAdminProjects));
    byId('admin-subject-search').addEventListener('input', renderAdminSubjects);
    for (const [nameId, identifierId, recordId] of [
        ['admin-subject-name', 'admin-subject-id', 'admin-subject-original-id'],
        ['admin-forum-category-name', 'admin-forum-category-slug', 'admin-forum-category-id']
    ]) {
        const name = byId(nameId);
        const identifier = byId(identifierId);
        let edited = false;
        identifier.addEventListener('input', () => { edited = Boolean(identifier.value.trim()); });
        identifier.form.addEventListener('reset', () => { edited = false; });
        name.addEventListener('input', () => {
            if (edited || byId(recordId).value) return;
            identifier.value = normalizeText(name.value).replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+/, '').slice(0, identifier.maxLength).replace(/-+$/, '');
        });
    }

    const fileFields = new Map();
    const imageInputs = new Set(['admin-info-file', 'admin-project-logo-file', 'admin-profile-image-file']);

    function fileError(input, files) {
        if (files.length !== 1) return 'Sélectionnez un seul fichier.';
        const file = files[0];
        const extension = '.' + file.name.split('.').pop().toLowerCase();
        if (!input.accept.toLowerCase().split(',').includes(extension)) return 'Ce format n’est pas accepté.';
        if (!file.size) return 'Ce fichier est vide.';
        const max = imageInputs.has(input.id) ? 10 : 50;
        return file.size > max * 1024 * 1024 ? 'Le fichier dépasse ' + max + ' Mo.' : '';
    }

    function formatSize(bytes) {
        const inMB = bytes >= 1024 * 1024;
        return new Intl.NumberFormat('fr', { maximumFractionDigits: 1 }).format(bytes / (inMB ? 1024 * 1024 : 1024)) + (inMB ? ' Mo' : ' Ko');
    }

    function renderFile(input, message = '') {
        const field = fileFields.get(input.id);
        const file = input.files[0];
        field.name.textContent = file ? file.name + ' · ' + formatSize(file.size)
            : field.current ? 'Fichier actuel : ' + field.current : 'Aucun fichier sélectionné';
        field.clear.hidden = !file;
        field.error.textContent = message;
        field.error.hidden = !message;
        if (!field.preview) return;
        if (field.previewUrl) URL.revokeObjectURL(field.previewUrl);
        field.previewUrl = file ? URL.createObjectURL(file) : '';
        if (file) field.preview.src = field.previewUrl;
        else field.preview.removeAttribute('src');
        field.preview.hidden = !file;
    }

    function currentFile(id, name) {
        const field = fileFields.get(id);
        if (!field) return;
        field.current = name;
        renderFile(byId(id));
    }

    function acceptDrop(input, files) {
        const message = fileError(input, files);
        if (message) { renderFile(input, message); return false; }
        try {
            const transfer = new DataTransfer();
            transfer.items.add(files[0]);
            input.files = transfer.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
        } catch {
            renderFile(input, 'Le glisser-déposer est indisponible. Utilisez le sélecteur de fichiers.');
            return false;
        }
    }

    const hasFiles = event => Array.from(event.dataTransfer?.types || []).includes('Files');
    function bindDrop(zone, allowed, handle) {
        let depth = 0;
        const clear = () => { depth = 0; zone.classList.remove('is-dragging'); };
        zone.addEventListener('dragenter', event => {
            if (!hasFiles(event) || !allowed()) return;
            event.preventDefault();
            depth += 1;
            zone.classList.add('is-dragging');
        });
        zone.addEventListener('dragover', event => {
            if (!hasFiles(event)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = allowed() ? 'copy' : 'none';
        });
        zone.addEventListener('dragleave', () => { if (--depth <= 0) clear(); });
        zone.addEventListener('drop', event => {
            clear();
            if (!hasFiles(event)) return;
            event.preventDefault();
            event.stopPropagation();
            if (allowed()) handle(event.dataTransfer.files);
        });
    }

    admin.querySelectorAll('input[type="file"]').forEach(input => {
        const label = input.closest('label');
        if (!label) return;
        const field = document.createElement('div');
        field.className = label.className;
        const caption = label.querySelector('span');
        const hint = label.querySelector('small');
        caption.id = input.id + '-caption';
        label.replaceWith(field);
        const zone = document.createElement('div');
        zone.className = 'admin-file-zone';
        zone.innerHTML = '<button class="admin-file-pick" type="button"><i class="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i><span><strong>Choisir un fichier</strong><small>ou le déposer ici</small></span></button>' +
            '<div class="admin-file-selection"><span class="admin-file-name" role="status"></span><button class="icon-btn admin-file-clear" type="button" aria-label="Retirer le fichier sélectionné" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>' +
            '<p class="admin-file-error" role="alert" hidden></p>';
        input.hidden = true;
        zone.append(input);
        field.append(caption, zone);
        if (hint) field.append(hint);
        const entry = {
            current: '', name: zone.querySelector('.admin-file-name'), clear: zone.querySelector('.admin-file-clear'),
            error: zone.querySelector('.admin-file-error'), preview: null, previewUrl: ''
        };
        if (imageInputs.has(input.id)) {
            entry.preview = document.createElement('img');
            entry.preview.className = 'admin-file-preview';
            entry.preview.alt = 'Aperçu du fichier sélectionné';
            zone.prepend(entry.preview);
        }
        fileFields.set(input.id, entry);
        const pick = zone.querySelector('.admin-file-pick');
        pick.setAttribute('aria-describedby', caption.id);
        pick.addEventListener('click', () => input.click());
        entry.clear.addEventListener('click', () => {
            input.value = '';
            input.dispatchEvent(new Event('change', { bubbles: true }));
            pick.focus();
        });
        // Validate selected files before the form's existing preview listeners.
        input.addEventListener('change', () => {
            const error = input.files.length ? fileError(input, input.files) : '';
            if (error) input.value = '';
            renderFile(input, error);
        }, true);
        input.form?.addEventListener('reset', event => {
            entry.current = '';
            queueMicrotask(() => { if (!event.defaultPrevented) renderFile(input); });
        });
        bindDrop(zone, () => !input.disabled && !adminBusy, files => acceptDrop(input, files));
        renderFile(input);
    });

    function startDocument(subject = '', files = null, type = '') {
        if (adminBusy || !adminAuthenticated || adminAccessMode !== 'admin') return;
        const input = byId('admin-doc-file');
        if (files) {
            const error = fileError(input, files);
            if (error) { setAdminStatus(error, 'error'); return; }
        }
        switchAdminTab('documents');
        resetAdminDocumentForm();
        if (type) byId('admin-doc-type').value = type;
        syncAdminDocumentSubjectField();
        if (subject && adminCache.subjects.some(entry => entry.id === subject) && !byId('admin-doc-subject').disabled) {
            byId('admin-doc-subject').value = subject;
        }
        showEditor(byId('admin-document-form'));
        if (files && acceptDrop(input, files)) {
            byId('admin-doc-title').value = files[0].name.replace(/\.[^.]+$/, '').slice(0, 180);
            setAdminStatus('');
        }
    }

    const createFilteredDocument = (files = null) => startDocument(
        byId('admin-document-subject-filter').value, files, byId('admin-document-type-filter').value
    );
    bindDrop(byId('admin-document-list'), () => adminAuthenticated && adminAccessMode === 'admin' && !adminBusy,
        createFilteredDocument);
    for (const type of ['dragover', 'drop']) {
        admin.addEventListener(type, event => { if (hasFiles(event)) event.preventDefault(); });
    }

    const iconFields = new Map();
    const iconSources = {
        'admin-subject-icon': 'admin-subject-name', 'admin-project-icon': 'admin-project-name',
        'admin-info-icon': 'admin-info-title', 'admin-forum-category-icon': 'admin-forum-category-name'
    };
    const styles = { s: ['fa-solid', 'Pleine'], r: ['fa-regular', 'Contour'], b: ['fa-brands', 'Marques'] };
    const recommendations = [
        [/\b(maths?|analyse|calcul|derive|integral|limite|fourier|equation)/, ['square-root-variable','chart-line','wave-square','infinity','superscript']],
        [/\b(algebre|matrice|lineaire|arithmetique|nombre)/, ['shapes','table-cells','hashtag','superscript','calculator']],
        [/\b(geometrie|topologie|espace|repere)/, ['draw-polygon','ruler-combined','compass-drafting','cube','shapes']],
        [/\b(probabilite|statistique|donnee|sondage)/, ['dice','chart-column','chart-pie','chart-simple','table']],
        [/\b(informatique|programmation|code|python|algorithm|developpement)/, ['code','terminal','laptop-code','diagram-project','microchip']],
        [/\b(physique|chimie|mecanique|science)/, ['atom','flask','magnet','bolt','microscope']],
        [/\b(anglais|langue|francais|traduction|litterature)/, ['language','book-open','globe','pen-nib','quote-left']],
        [/\b(histoire|geographie|economie|gestion|droit)/, ['landmark','earth-europe','coins','scale-balanced','map']],
        [/\b(musique|audio|video|image|photo|jeu)/, ['music','headphones','film','camera','gamepad']]
    ];
    const frenchTerms = {
        cours: ['book','book-open','graduation-cap','chalkboard-user','school'],
        dossier: ['folder','folder-open','folder-plus','folder-tree','box-archive'],
        fichier: ['file','file-pdf','file-lines','upload','download'],
        discussion: ['comments','comment','message','users','bullhorn','flag']
    };
    const common = ['book-open','graduation-cap','square-root-variable','calculator','chart-line','shapes','code',
        'laptop-code','folder-open','file-pdf','comments','lightbulb','circle-info','atom','globe','star','gamepad','music'];
    const pageSize = 72;
    const picker = document.createElement('dialog');
    picker.className = 'site-icon-picker';
    picker.setAttribute('aria-labelledby', 'site-icon-picker-title');
    picker.innerHTML = '<header><h2 id="site-icon-picker-title">Bibliothèque d’icônes</h2><button type="button" class="icon-btn" data-icon-close aria-label="Fermer la bibliothèque"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></header>' +
        '<div class="icon-picker-tools"><label>Rechercher<input type="search" data-icon-query placeholder="Maths, dossier, code…" autocomplete="off"></label>' +
        '<label>Style<select data-icon-style><option value="">Tous les styles</option><option value="s">Pleine</option><option value="r">Contour</option><option value="b">Marques</option></select></label></div>' +
        '<div class="icon-picker-body"><div data-icon-count role="status"></div><div class="icon-picker-grid" data-icon-grid></div></div>' +
        '<footer><a href="https://fontawesome.com/license/free" target="_blank" rel="noopener noreferrer">Font Awesome Free</a><div><button type="button" class="icon-btn" data-icon-prev aria-label="Page précédente">‹</button><span data-icon-page></span><button type="button" class="icon-btn" data-icon-next aria-label="Page suivante">›</button></div></footer>';
    document.body.append(picker);
    const query = picker.querySelector('[data-icon-query]');
    const style = picker.querySelector('[data-icon-style]');
    const grid = picker.querySelector('[data-icon-grid]');
    const count = picker.querySelector('[data-icon-count]');
    const previousPage = picker.querySelector('[data-icon-prev]');
    const nextPage = picker.querySelector('[data-icon-next]');
    let catalogPromise;
    let icons = [];
    let iconInput;
    let iconReturn;
    let iconPage = 0;
    let searchFrame = 0;

    function refreshIconFields() {
        iconFields.forEach((preview, input) => {
            const value = input.value.trim();
            preview.className = /^[a-z0-9 -]+$/i.test(value) ? value : 'fa-solid fa-icons';
        });
    }

    function renderIcons() {
        const words = normalizeText(query.value).trim().split(/\s+/).filter(Boolean);
        const subject = normalizeText(byId(iconSources[iconInput.id])?.value || '');
        const matches = text => recommendations.filter(([pattern]) => pattern.test(text)).flatMap(([, names]) => names);
        const rank = new Map([...new Set([...matches(subject), ...common])].map((name, i) => [name, i]));
        const matching = icons.filter(icon => (!style.value || icon.style === style.value) && words.every(word =>
            icon.search.includes(word) || frenchTerms[word]?.includes(icon.name) || matches(word).includes(icon.name)));
        if (!words.length) matching.sort((a, b) => (rank.get(a.name) ?? Infinity) - (rank.get(b.name) ?? Infinity) || a.label.localeCompare(b.label, 'fr'));
        const pages = Math.max(1, Math.ceil(matching.length / pageSize));
        iconPage = Math.min(Math.max(iconPage, 0), pages - 1);
        const fragment = document.createDocumentFragment();
        for (const icon of matching.slice(iconPage * pageSize, (iconPage + 1) * pageSize)) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'icon-picker-choice';
            button.dataset.iconValue = icon.value;
            button.setAttribute('aria-pressed', String(iconInput.value.trim() === icon.value));
            button.setAttribute('aria-label', icon.label + ' · ' + styles[icon.style][1]);
            button.title = icon.label + ' · ' + styles[icon.style][1];
            const symbol = document.createElement('i');
            symbol.className = icon.value;
            symbol.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.textContent = icon.label;
            button.append(symbol, label);
            fragment.append(button);
        }
        grid.replaceChildren(fragment);
        count.textContent = matching.length ? matching.length.toLocaleString('fr') + ' choix' + (!words.length ? ' · suggestions en premier' : '')
            : 'Aucun résultat. Essayez un autre mot.';
        picker.querySelector('[data-icon-page]').textContent = (iconPage + 1) + ' / ' + pages;
        previousPage.disabled = iconPage === 0;
        nextPage.disabled = iconPage >= pages - 1;
        grid.parentElement.scrollTop = 0;
    }

    async function openIcons(input, trigger) {
        iconInput = input;
        iconReturn = trigger;
        query.value = style.value = '';
        iconPage = 0;
        picker.showModal();
        query.focus();
        count.textContent = 'Chargement des icônes…';
        grid.replaceChildren();
        previousPage.disabled = nextPage.disabled = true;
        try {
            catalogPromise ||= fetch('./vendor/fontawesome/catalog.json?v=6.4.0').then(response => {
                if (!response.ok) throw new Error('Catalogue indisponible');
                return response.json();
            }).then(rows => rows.flatMap(([name, label, variants, keywords]) =>
                [...variants].map(style => ({ name, label, style, value: styles[style][0] + ' fa-' + name,
                    search: normalizeText(name + ' ' + label + ' ' + keywords) }))));
            icons = await catalogPromise;
            if (picker.open && iconInput === input) renderIcons();
        } catch {
            catalogPromise = null;
            if (picker.open) count.textContent = 'Bibliothèque indisponible. Fermez puis réessayez, ou saisissez le nom de l’icône.';
        }
    }

    for (const id of Object.keys(iconSources)) {
        const input = byId(id);
        const label = input?.closest('label');
        if (!label) continue;
        const field = document.createElement('div');
        field.className = label.className + ' admin-icon-field';
        const caption = label.querySelector('span');
        caption.textContent = id === 'admin-project-icon' ? 'Icône sans logo' : 'Icône';
        caption.id = id + '-caption';
        input.setAttribute('aria-labelledby', caption.id);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary-btn admin-icon-open';
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-describedby', caption.id);
        button.innerHTML = '<i aria-hidden="true"></i><span>Choisir une icône</span>';
        const advanced = document.createElement('details');
        advanced.innerHTML = '<summary>Nom de l’icône</summary>';
        label.replaceWith(field);
        advanced.append(input);
        field.append(caption, button, advanced);
        iconFields.set(input, button.firstElementChild);
        button.addEventListener('click', () => openIcons(input, button));
        input.addEventListener('input', refreshIconFields);
        input.form?.addEventListener('reset', () => queueMicrotask(refreshIconFields));
    }
    refreshIconFields();
    picker.addEventListener('close', () => { iconReturn?.focus({ preventScroll: true }); iconReturn = null; });
    picker.addEventListener('click', event => {
        if (event.target.closest('[data-icon-close]') || event.target === picker) { picker.close(); return; }
        const choice = event.target.closest('[data-icon-value]');
        if (choice) {
            iconInput.value = choice.dataset.iconValue;
            iconInput.dispatchEvent(new Event('input', { bubbles: true }));
            picker.close();
        } else if (event.target.closest('[data-icon-prev], [data-icon-next]')) {
            iconPage += event.target.closest('[data-icon-next]') ? 1 : -1;
            renderIcons();
            if (document.activeElement.disabled) grid.querySelector('button')?.focus();
        }
    });
    function scheduleIconSearch() {
        cancelAnimationFrame(searchFrame);
        searchFrame = requestAnimationFrame(() => { if (picker.open && icons.length) { iconPage = 0; renderIcons(); } });
    }
    query.addEventListener('input', scheduleIconSearch);
    style.addEventListener('change', scheduleIconSearch);
    window.adminWorkspace = { syncNavigation, showEditor, hideEditor, currentFile, refreshIconFields, createFilteredDocument };

    const rootSelector = [
        '.admin-row', '.admin-v2-forum-row', '.admin-report-card', '.admin-user-row',
        '#admin-forum-category-list .admin-list-item', '.forum-post',
        '.forum-topic-header', '.topic-card[data-forum-topic]', '.study-document-row',
        '.info-block[data-info-id]', '.project-card[data-project-id]', '[data-site-subject]'
    ].join(', ');
    const menu = document.createElement('div');
    menu.className = 'site-context-menu';
    menu.id = 'site-context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Actions disponibles');
    menu.hidden = true;
    document.body.append(menu);
    let activeRoot;
    let menuReturn;
    let activeTrigger;
    const action = (label, icon, run, danger = false) => ({ label, icon, run, danger });
    const adminControls = [
        '.admin-row-actions', '.admin-v2-forum-actions', '.admin-report-actions', '.admin-item-actions', '.admin-user-actions'
    ].map(selector => selector + ' button:not(.site-action-trigger)').join(', ');
    const publicControls = [
        '[data-favorite-type]', '[data-study-download-id]', '[data-offline-document-id]',
        '[data-topic-action]', '[data-v2-reply-post]', '[data-edit-post]', '[data-delete-post]',
        '[data-report-post]', '[data-v2-post-history]'
    ].join(', ');

    function existingActions(root, selector) {
        return [...root.querySelectorAll(selector)].filter(control => {
            if (control.disabled || control.closest('[hidden], [inert]')) return false;
            if (control.matches('[data-favorite-type], [data-offline-document-id]')) {
                return typeof forumState !== 'undefined' && Boolean(forumState.user);
            }
            return !control.matches('[data-admin-report-view=""]');
        }).map(control => action(
            control.getAttribute('aria-label') || control.dataset.tooltip || control.textContent.trim(),
            control.querySelector('i')?.className || 'fa-solid fa-arrow-right',
            () => { if (control.isConnected && !control.disabled) control.click(); },
            control.matches('.danger, .danger-btn, [data-admin-report-hide]')
        )).filter(item => item.label);
    }

    function discussionLink(topicId, postId) {
        const url = new URL(location.pathname, location.origin);
        url.hash = '#forum';
        url.searchParams.set('topic', topicId);
        if (postId) url.searchParams.set('post', postId);
        return url.href;
    }

    function copyLink(url, label = 'Copier le lien') {
        return action(label, 'fa-solid fa-link', () => copyToClipboard(new URL(url, location.href).href, 'Lien copié.'));
    }

    async function openEditorFromSite(section, edit) {
        await openAdminModal();
        if (!adminAuthenticated || (section !== 'infos' && adminAccessMode !== 'admin')) return;
        switchAdminTab(section);
        edit();
    }

    function menuActions(root) {
        if (root.closest('#adminModal')) {
            if (!adminAuthenticated || adminBusy || root.closest('[hidden]')) return [];
            if (adminAccessMode !== 'admin' && !root.closest('#admin-panel-infos')) return [];
            if (root.closest('#admin-panel-forum, #admin-panel-users') && !forumState.isAdmin) return [];
            const actions = existingActions(root, adminControls);
            const subject = root.dataset.adminSubject;
            if (subject) {
                actions.unshift(action('Voir les documents', 'fa-regular fa-folder-open', () => {
                    switchAdminTab('documents');
                    hideEditor(byId('admin-document-form'));
                    byId('admin-document-subject-filter').value = subject;
                    ['admin-document-search', 'admin-document-type-filter', 'admin-document-visibility'].forEach(id => { byId(id).value = ''; });
                    renderAdminDocuments();
                    byId('admin-document-subject-filter').focus();
                }), action('Ajouter un document', 'fa-solid fa-file-circle-plus', () => startDocument(subject)));
            }
            return actions;
        }

        if (root.closest('#courses-protected-content') && !siteUniversityAccess.granted) return [];
        const actions = existingActions(root, publicControls);
        if (root.matches('.study-document-row') && siteUniversityAccess.granted) {
            const link = root.querySelector('.pdf-item');
            if (!link) return actions;
            actions.unshift(action('Prévisualiser', 'fa-regular fa-eye', () => link.click()), copyLink(link.href));
            if (fullAdmin()) actions.push(action('Modifier le document', 'fa-solid fa-pen', () => openEditorFromSite('documents', () => editAdminDocument(link.dataset.documentId))));
        } else if (root.matches('.info-block')) {
            actions.push(copyLink(buildSiteDeepLink('info', root.dataset.infoId)));
            const moderator = (adminAuthenticated && adminAccessMode === 'moderator')
                || (typeof forumState !== 'undefined' && forumState.isModerator);
            if (fullAdmin() || moderator) actions.push(action('Modifier l’information', 'fa-solid fa-pen', () => openEditorFromSite('infos', () => editAdminInfo(root.dataset.infoId))));
        } else if (root.matches('.project-card')) {
            const detail = root.querySelector('.project-actions .detail-btn');
            if (detail) actions.push(action('Voir le détail', 'fa-regular fa-eye', () => detail.click()));
            const downloads = root.querySelector('[data-project-downloads]');
            if (downloads) actions.push(action(downloads.textContent.trim(), downloads.querySelector('i').className, () => downloads.click()));
            actions.push(...existingActions(root, '.project-actions a'));
            if (fullAdmin()) actions.push(action('Modifier l’application', 'fa-solid fa-pen', () => openEditorFromSite('projects', () => editAdminProject(root.dataset.projectId))));
        } else if (root.matches('[data-site-subject]')) {
            if (fullAdmin()) actions.push(action('Modifier la matière', 'fa-solid fa-pen', () => openEditorFromSite('subjects', () => editAdminSubject(root.dataset.siteSubject))));
        } else if (typeof forumState !== 'undefined') {
            const topicId = root.dataset.forumTopic || forumState.currentTopicId;
            if (root.dataset.forumTopic) actions.unshift(action('Ouvrir la discussion', 'fa-regular fa-comments', () => root.click()));
            const postId = root.matches('.forum-post') ? root.id.replace('forum-post-', '') : '';
            if (topicId) actions.push(copyLink(discussionLink(topicId, postId), postId ? 'Copier le lien du message' : 'Copier le lien de la discussion'));
        }
        return actions;
    }

    function closeMenu(restore = false) {
        if (menu.hidden) return;
        menu.hidden = true;
        activeTrigger?.setAttribute('aria-expanded', 'false');
        if (restore && menuReturn?.isConnected) menuReturn.focus({ preventScroll: true });
        activeRoot = activeTrigger = menuReturn = null;
    }

    function openMenu(root, trigger, x, y) {
        const entries = menuActions(root);
        if (!entries.length) return false;
        closeMenu();
        activeRoot = root;
        activeTrigger = trigger;
        menuReturn = trigger || document.activeElement;
        trigger?.setAttribute('aria-expanded', 'true');
        const buttons = entries.map(item => {
            const button = document.createElement('button');
            button.type = 'button';
            button.setAttribute('role', 'menuitem');
            button.tabIndex = -1;
            if (item.danger) button.classList.add('danger');
            const icon = document.createElement('i');
            icon.className = item.icon;
            icon.setAttribute('aria-hidden', 'true');
            button.append(icon, item.label);
            button.addEventListener('click', () => {
                if (!root.isConnected || root.closest('[hidden], [inert]')) { closeMenu(true); return; }
                closeMenu(true);
                item.run();
            });
            return button;
        });
        menu.replaceChildren(...buttons);
        menu.hidden = false;
        const box = menu.getBoundingClientRect();
        menu.style.left = Math.max(8, Math.min(x, document.documentElement.clientWidth - box.width - 8)) + 'px';
        menu.style.top = Math.max(8, Math.min(y, window.innerHeight - box.height - 8)) + 'px';
        buttons[0].focus({ preventScroll: true });
        return true;
    }

    const getTrigger = root => (root.closest('.site-subject-row') || root).querySelector('.site-action-trigger');
    const getMenuRoot = target => target.closest?.(rootSelector)
        || (target.matches?.('.site-action-trigger') && target.closest('.site-subject-row')?.querySelector('[data-site-subject]'));

    function attachMenu(root) {
        if (getTrigger(root)) return;
        const host = root.closest('.site-subject-row')
            || root.querySelector('.admin-row-actions, .admin-v2-forum-actions, .admin-report-actions, .admin-item-actions, .admin-user-actions, .forum-post-actions, .forum-topic-actions, .topic-side, .study-document-actions, .project-actions, .info-block-head');
        if (!host || (root.closest('#adminModal') ? !host.querySelector('button:not(:disabled)') : !menuActions(root).length)) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'icon-btn site-action-trigger';
        button.setAttribute('aria-label', 'Plus d’actions');
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-controls', menu.id);
        button.innerHTML = '<i class="fa-solid fa-ellipsis" aria-hidden="true"></i>';
        button.addEventListener('click', event => {
            event.stopPropagation();
            if (activeTrigger === button) { closeMenu(true); return; }
            const box = button.getBoundingClientRect();
            openMenu(root, button, box.right - 230, box.bottom + 6);
        });
        host.insertBefore(button, host.matches('.project-actions') ? host.querySelector('[data-project-downloads]') : null);
        if (root.closest('#adminModal')) host.classList.add('site-actions-managed');
    }

    document.addEventListener('contextmenu', event => {
        if (event.shiftKey || event.target.closest('input, textarea, select, [contenteditable], video, iframe') || window.getSelection()?.toString()) return;
        const root = getMenuRoot(event.target);
        if (!root || root.closest('[hidden], [inert]')) return;
        const trigger = getTrigger(root);
        const rect = (trigger || root).getBoundingClientRect();
        if (openMenu(root, trigger, event.clientX || rect.left, event.clientY || rect.bottom)) event.preventDefault();
    });
    document.addEventListener('pointerdown', event => {
        if (!menu.hidden && !menu.contains(event.target) && !activeTrigger?.contains(event.target)) closeMenu();
    }, true);
    window.addEventListener('scroll', event => {
        if (!(event.target instanceof Node) || !menu.contains(event.target)) closeMenu();
    }, true);
    window.addEventListener('resize', () => closeMenu());
    window.addEventListener('keydown', event => {
        if (picker.open && event.key === 'Escape') {
            event.preventDefault(); event.stopImmediatePropagation(); picker.close(); return;
        }
        if (menu.hidden && !picker.open && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
            const root = getMenuRoot(event.target);
            if (!root || event.target.closest('input, textarea, select, [contenteditable]')) return;
            const trigger = getTrigger(root);
            const rect = (trigger || root).getBoundingClientRect();
            if (openMenu(root, trigger, rect.right - 215, rect.bottom + 6)) event.preventDefault();
            return;
        }
        if (menu.hidden) return;
        const keys = ['Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
        if (!keys.includes(event.key)) return;
        event.stopImmediatePropagation();
        if (event.key === 'Tab') { closeMenu(true); return; }
        event.preventDefault();
        if (event.key === 'Escape') { closeMenu(true); return; }
        const items = [...menu.children];
        const index = items.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
        items[next]?.focus();
    }, true);

    const observer = new MutationObserver(records => {
        if (activeRoot && (!activeRoot.isConnected || activeRoot.closest('[hidden], [inert]'))) closeMenu();
        const roots = new Set();
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (!(node instanceof Element) || node.closest('.site-context-menu, .site-icon-picker, .site-action-trigger')) continue;
                if (node.matches(rootSelector)) roots.add(node);
                node.querySelectorAll(rootSelector).forEach(root => roots.add(root));
                const ancestor = node.closest(rootSelector);
                if (ancestor) roots.add(ancestor);
            }
        }
        roots.forEach(attachMenu);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelectorAll(rootSelector).forEach(attachMenu);
})();
