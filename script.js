'use strict';

document.documentElement.classList.add('js');

/* Configuration générale */
const VALID_SECTIONS = ['about', 'services', 'projects', 'courses', 'planning', 'forum', 'library', 'notifications'];
const navButtons = [...document.querySelectorAll('.nav-btn')];
const pageSections = [...document.querySelectorAll('.page-section')];
const mobileMenu = document.getElementById('nav-menu');
const mobileMenuBtn = document.getElementById('mobile-menu-btn');

let activeProjectCategory = 'all';
let projectSearchTerm = '';
let currentProjectPageTab = 'catalog';
let currentSubjectIndex = 0;
let currentSubjectTab = 'lessons';
let currentExerciseTab = 'exercise_statements';
let toastTimer = null;
let revealObserver = null;
let animationFrameId = null;
let motionReduced = false;

/* Configuration Supabase. La clé publishable peut rester côté client, jamais la service_role. */
const SUPABASE_CONFIG = {
    url: 'https://aoyisuxgvcleocgetfnq.supabase.co',
    publishableKey: 'sb_publishable_GtX79VZzTcrYY4DFazOGpg_C6D7cu68',
    adminEmail: 'leween87220@gmail.com'
};

const STORAGE_BUCKETS = {
    documents: 'course-files',
    assets: 'site-assets'
};

const COURSE_FILE_SIGNED_URL_TTL_SECONDS = 60 * 60;
const courseFileSignedUrlCache = new Map();

function applyPortfolioProfileImage() {
    const url = String(portfolioSettings.profileImageUrl || '').trim();
    document.querySelectorAll('[data-portfolio-profile-image]').forEach(img => {
        if (url) img.src = url;
    });
    const preview = document.getElementById('admin-profile-image-preview');
    if (preview && url) preview.src = url;
}

let supabaseClient = null;
let adminAuthenticated = false;
let adminAccessMode = 'none'; // none | moderator | admin
let adminInfoFilter = 'all';
let adminCache = { subjects: [], documents: [], infos: [], projects: [] };
let adminBusy = false;

/* Bibliothèque personnelle et mode hors connexion */
const SITE_FAVORITE_TYPES = new Set(['document', 'topic', 'info']);
const OFFLINE_DOCUMENT_CACHE = 'tremble-offline-documents-v1';
let siteFavoriteRows = [];
let siteFavoriteKeys = new Set();
let siteFavoriteResolved = new Map();
let personalLibraryTab = 'favorites';
let personalLibraryFilter = 'all';
let personalLibrarySearch = '';
let deferredPwaInstallPrompt = null;
let pwaInstallNoticeTimer = null;
const PWA_INSTALL_NOTICE_DISMISS_KEY = 'portfolio-pwa-install-notice-dismissed-at';
const PWA_INSTALL_NOTICE_COOLDOWN = 7 * 24 * 60 * 60 * 1000;
let lastRemoteContentLoadAt = 0;


/* État en mémoire du contenu public chargé depuis Supabase. */
let myProjects = [];
let generalInfo = [];
let myCourses = [];
let globalResources = [];
let publicContentLoadError = null;
let portfolioSettings = { servicesAvailable: true, servicesStatusText: 'Services disponibles actuellement', profileImageUrl: '', profileImageStoragePath: '' };

let siteUniversityAccess = { user: null, verified: false, admin: false, granted: false, initialized: false };
window.canAccessStudyDocument = () => Boolean(siteUniversityAccess.initialized && siteUniversityAccess.granted);
let protectedStudyContentLoaded = false;
let publicHomeStatus = { availableCount: null, lastSyncedAt: null, studyDocumentCount: null };

const categoryLabels = {
    application: 'Application',
    tool: 'Outil',
    game: 'Jeu'
};

/* Utilitaires */
function escapeHtmlAttribute(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function normalizeText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

let siteDeepLinkOpening = false;
let siteDeepLinkHandledToken = '';
let siteDeepLinkMissingNotice = '';

function isPlainPrimaryActivation(event) {
    return (event?.button ?? 0) === 0
        && !event?.ctrlKey
        && !event?.metaKey
        && !event?.shiftKey
        && !event?.altKey;
}

function buildSiteDeepLink(type, id, asset = '') {
    // Le lien ne reprend jamais les paramètres courants (code d'authentification, OTP, etc.).
    // Il ne transporte que l'identifiant stable nécessaire à la navigation interne.
    const url = new URL(window.location.pathname, window.location.origin);
    const cleanId = String(id || '').trim();
    if (!cleanId) return `${url.pathname}${url.search}${url.hash}`;

    if (type === 'document' || type === 'offline') {
        url.searchParams.set('open', type);
        url.searchParams.set('document', cleanId);
        url.hash = '#courses';
    } else if (type === 'info') {
        url.searchParams.set('open', 'info');
        url.searchParams.set('info', cleanId);
        if (['image', 'attachment'].includes(asset)) url.searchParams.set('asset', asset);
        const info = generalInfo.find(item => String(item._dbId) === cleanId);
        const section = info?.section === 'projects' ? 'projects' : 'studies';
        url.searchParams.set('section', section);
        url.hash = section === 'projects' ? '#projects' : '#courses';
    }
    return `${url.pathname}${url.search}${url.hash}`;
}

function siteDeepLinkToken(deepLink) {
    if (!deepLink) return '';
    return `${deepLink.type}:${deepLink.id}:${deepLink.asset || ''}:${deepLink.sectionHint || ''}`;
}

function readSiteDeepLink() {
    const params = new URLSearchParams(window.location.search);
    const type = String(params.get('open') || '').toLowerCase();
    if (type === 'document' || type === 'offline') {
        const id = String(params.get('document') || '').trim();
        return id ? { type, id } : null;
    }
    if (type === 'info') {
        const id = String(params.get('info') || '').trim();
        const asset = String(params.get('asset') || '').toLowerCase();
        const sectionHint = String(params.get('section') || '').toLowerCase();
        return id ? {
            type,
            id,
            asset: ['image', 'attachment'].includes(asset) ? asset : '',
            sectionHint: ['studies', 'projects'].includes(sectionHint) ? sectionHint : ''
        } : null;
    }
    return null;
}

function requireUniversityResourceAccess() {
    if (!siteUniversityAccess.granted) {
        throw new Error('Vérifiez votre adresse universitaire pour ouvrir cette ressource.');
    }
}

function findStudyDocumentContextById(documentId) {
    const key = String(documentId || '');
    if (!key) return null;
    for (let subjectIndex = 0; subjectIndex < myCourses.length; subjectIndex += 1) {
        const subject = myCourses[subjectIndex];
        for (const type of ['lessons', 'exercise_statements', 'exercise_corrections', 'sheets']) {
            const itemIndex = (subject[type] || []).findIndex(item => String(item._dbId) === key);
            if (itemIndex >= 0) return { item: subject[type][itemIndex], viewer: 'course', subjectIndex, type, itemIndex };
        }
    }
    const resourceIndex = globalResources.findIndex(item => String(item._dbId) === key);
    if (resourceIndex >= 0) return { item: globalResources[resourceIndex], viewer: 'resource', subjectIndex: -1, type: 'resources', itemIndex: resourceIndex };
    return null;
}

function findInfoById(infoId) {
    const key = String(infoId || '');
    return key ? generalInfo.find(item => String(item._dbId) === key) || null : null;
}

function setDeepLinkAccessMessage(message) {
    const status = document.getElementById('courses-access-status');
    if (status) status.textContent = message || '';
}

async function attemptOpenSiteDeepLink() {
    const deepLink = readSiteDeepLink();
    const token = siteDeepLinkToken(deepLink);
    if (!deepLink || siteDeepLinkOpening || siteDeepLinkHandledToken === token) return false;
    siteDeepLinkOpening = true;
    try {
        if (deepLink.type === 'document') {
            activateSection('courses', { updateHash: false, scroll: false });
            if (!siteUniversityAccess.initialized) return false;
            if (!siteUniversityAccess.granted) {
                updateCoursesAccessUi();
                setDeepLinkAccessMessage('Cette ressource est protégée. Vérifiez votre compte étudiant pour l’ouvrir.');
                return false;
            }
            if (!protectedStudyContentLoaded) {
                const loaded = await refreshProtectedStudyContent();
                if (!loaded) return false;
            }
            const context = findStudyDocumentContextById(deepLink.id);
            if (!context) {
                const noticeKey = `document:${deepLink.id}`;
                if (siteDeepLinkMissingNotice !== noticeKey) {
                    siteDeepLinkMissingNotice = noticeKey;
                    showToast('Cette ressource est introuvable ou n’est plus accessible.');
                }
                return false;
            }
            setDeepLinkAccessMessage('');
            if (context.viewer === 'resource') {
                switchMainCourseTab('global-resources-content');
            } else {
                switchMainCourseTab('courses-content');
                const isExercise = ['exercise_statements', 'exercise_corrections'].includes(context.type);
                const tab = isExercise ? 'exercises' : context.type;
                selectSubject(context.subjectIndex, tab, isExercise ? context.type : currentExerciseTab, false);
            }
            await openStudyDocument(context.item, context.viewer);
            siteDeepLinkHandledToken = token;
            return true;
        }

        if (deepLink.type === 'offline') {
            activateSection('courses', { updateHash: false, scroll: false });
            if (!siteUniversityAccess.initialized) return false;
            if (!siteUniversityAccess.granted) {
                updateCoursesAccessUi();
                setDeepLinkAccessMessage('Cette ressource hors connexion reste protégée. Vérifiez votre compte étudiant pour l’ouvrir.');
                return false;
            }
            const opened = await openOfflineEntry(deepLink.id);
            if (opened) siteDeepLinkHandledToken = token;
            return Boolean(opened);
        }

        if (deepLink.type === 'info') {
            let info = findInfoById(deepLink.id);

            // Une information d'études n'est même pas chargée avant validation universitaire.
            // Le hint de section sert uniquement à afficher le bon écran d'accès, jamais à autoriser la ressource.
            if (!info && deepLink.sectionHint === 'studies') {
                activateSection('courses', { updateHash: false, scroll: false });
                if (!siteUniversityAccess.initialized) return false;
                if (!siteUniversityAccess.granted) {
                    updateCoursesAccessUi();
                    setDeepLinkAccessMessage('Cette information est réservée aux comptes étudiants vérifiés.');
                    return false;
                }
                if (!protectedStudyContentLoaded) {
                    const loaded = await refreshProtectedStudyContent();
                    if (!loaded) return false;
                }
                info = findInfoById(deepLink.id);
            }

            if (!info) {
                const noticeKey = `info:${deepLink.id}`;
                if (siteDeepLinkMissingNotice !== noticeKey) {
                    siteDeepLinkMissingNotice = noticeKey;
                    showToast('Cette information est introuvable ou n’est plus accessible.');
                }
                return false;
            }
            if (info.section === 'studies') {
                activateSection('courses', { updateHash: false, scroll: false });
                if (!siteUniversityAccess.initialized) return false;
                if (!siteUniversityAccess.granted) {
                    updateCoursesAccessUi();
                    setDeepLinkAccessMessage('Cette information est réservée aux comptes étudiants vérifiés.');
                    return false;
                }
                switchMainCourseTab('global-info-content');
                renderGeneralInfo();
            } else {
                activateSection('projects', { updateHash: false, scroll: false });
                switchProjectPageTab('infos');
                renderProjectInfo();
            }

            const block = document.querySelector(`.info-block[data-info-id="${CSS.escape(String(info._dbId))}"]`);
            block?.scrollIntoView({ behavior: motionReduced ? 'auto' : 'smooth', block: 'center' });
            if (deepLink.asset === 'image' && info.imageUrl) {
                const image = block?.querySelector('.info-block-img');
                if (image) window.setTimeout(() => openImageLightbox(image), motionReduced ? 0 : 80);
            } else if (deepLink.asset === 'attachment' && info.attachmentUrl) {
                const label = info.attachmentName || info.title || 'Fichier joint';
                window.setTimeout(() => openInfoDocumentPreview(label, info.attachmentUrl), motionReduced ? 0 : 80);
            }
            siteDeepLinkHandledToken = token;
            return true;
        }
        return false;
    } finally {
        siteDeepLinkOpening = false;
    }
}

function safeExternalLink(url) {
    return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

function safeResourceUrl(url) {
    if (typeof url !== 'string') return false;
    const value = url.trim();
    if (!value) return false;
    if (/^https?:\/\//i.test(value)) return true;
    return !/^[a-z][a-z0-9+.-]*:/i.test(value) && !value.startsWith('//');
}


function privateCourseStorageReference(path) {
    const clean = String(path || '').replace(/^\/+/, '');
    return clean ? `storage://${STORAGE_BUCKETS.documents}/${clean}` : '';
}

function studyDocumentDownloadName(item = {}) {
    const preferred = String(item.fileName || item.title || 'document').trim() || 'document';
    const safe = preferred.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document';
    if (/\.[a-z0-9]{1,8}$/i.test(safe)) return safe;
    const source = String(item.storagePath || item.url || '').split('?')[0];
    const extMatch = source.match(/\.([a-z0-9]{1,8})$/i);
    return extMatch ? `${safe}.${extMatch[1].toLowerCase()}` : safe;
}

async function getSignedCourseFileUrl(storagePath, { force = false } = {}) {
    const path = String(storagePath || '').replace(/^\/+/, '');
    if (!path) return '';
    if (!siteUniversityAccess.granted) throw new Error('Vérifiez votre adresse universitaire pour ouvrir ce document.');
    if (!initSupabaseClient()) throw new Error('Supabase est indisponible.');

    const cached = courseFileSignedUrlCache.get(path);
    if (!force && cached && cached.expiresAt > Date.now() + 30_000) return cached.url;

    const { data, error } = await supabaseClient.storage
        .from(STORAGE_BUCKETS.documents)
        .createSignedUrl(path, COURSE_FILE_SIGNED_URL_TTL_SECONDS);
    if (error || !data?.signedUrl) throw error || new Error('Impossible de générer un accès temporaire au document.');
    const url = String(data.signedUrl);
    courseFileSignedUrlCache.set(path, {
        url,
        expiresAt: Date.now() + COURSE_FILE_SIGNED_URL_TTL_SECONDS * 1000
    });
    return url;
}

async function resolveStudyDocumentUrl(item = {}, { force = false } = {}) {
    requireUniversityResourceAccess();
    if (item.storagePath) return getSignedCourseFileUrl(item.storagePath, { force });
    const url = String(item.url || '').trim();
    if (safeResourceUrl(url)) return url;
    throw new Error('Adresse de document indisponible.');
}

function findStudyDocumentById(documentId) {
    const key = String(documentId || '');
    if (!key) return null;
    for (const subject of myCourses) {
        for (const type of ['lessons', 'exercise_statements', 'exercise_corrections', 'sheets']) {
            const found = (subject[type] || []).find(item => String(item._dbId) === key);
            if (found) return found;
        }
    }
    return globalResources.find(item => String(item._dbId) === key) || null;
}

async function forceSiteFileDownload(url, fileName = 'document') {
    if (!safeResourceUrl(url)) throw new Error('Adresse de téléchargement invalide.');
    const response = await fetch(url, { method: 'GET', credentials: 'omit', cache: 'no-store' });
    if (!response.ok) throw new Error(`Téléchargement impossible (${response.status}).`);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = String(fileName || 'document').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'document';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
    return true;
}
window.downloadSiteFile = forceSiteFileDownload;

async function downloadStudyDocument(item = {}) {
    const url = await resolveStudyDocumentUrl(item, { force: Boolean(item.storagePath) });
    await forceSiteFileDownload(url, studyDocumentDownloadName(item));
    if (item._dbId && typeof window.recordSiteDocumentDownload === 'function') {
        window.recordSiteDocumentDownload(item._dbId);
    }
}

async function openStudyDocument(item, viewer = 'course') {
    if (!item) return;
    try {
        const url = await resolveStudyDocumentUrl(item);
        if (viewer === 'resource') openResourcePdf(item.title, url, item._dbId || '', item);
        else openPdf(item.title, url, item._dbId || '', item);
    } catch (error) {
        console.error('Accès document :', error);
        showToast(error?.message || 'Impossible d’ouvrir ce document.');
    }
}

const projectStatusLabels = {
    available: 'Disponible',
    development: 'En développement',
    prototype: 'Prototype',
    archived: 'Archivé'
};

const projectStatusDescriptions = {
    available: 'Une version est disponible au téléchargement.',
    development: 'Projet actuellement en cours de développement.',
    prototype: 'Version expérimentale ou démonstration.',
    archived: 'Projet conservé à titre d’archive.'
};

const PROJECT_DOWNLOAD_PLATFORMS = [
    { key: 'windowsUrl', column: 'app_url', field: 'admin-project-app-url', label: 'Windows', icon: 'fa-brands fa-windows' },
    { key: 'androidUrl', column: 'android_url', field: 'admin-project-android-url', label: 'Android', icon: 'fa-brands fa-android' },
    { key: 'macUrl', column: 'mac_url', field: 'admin-project-mac-url', label: 'Mac', icon: 'fa-brands fa-apple' }
];

function projectDownloadUrl(value) {
    const url = typeof value === 'string' ? value.trim() : '';
    if (!safeExternalLink(url)) return '';
    try { return new URL(url).hostname ? url : ''; }
    catch { return ''; }
}

function projectDownloads(project) {
    return PROJECT_DOWNLOAD_PLATFORMS.flatMap(platform => {
        const url = projectDownloadUrl(project?.[platform.key] ?? (platform.key === 'windowsUrl' ? project?.appUrl : ''));
        return url ? [{ ...platform, url }] : [];
    });
}

function projectPrerequisites(row) {
    const inputs = Array.isArray(row?.prerequisites) ? row.prerequisites
        : [{ name: 'Voir les prérequis', url: row?.prerequisites_url }];
    return inputs.flatMap(input => {
        const name = typeof input?.name === 'string' ? input.name.trim() : '';
        const url = projectDownloadUrl(input?.url);
        return name && url ? [{ name, url }] : [];
    });
}

function renderProjectDownloads(project) {
    const downloads = projectDownloads(project);
    const prerequisites = projectPrerequisites(project);
    if (!downloads.length && !prerequisites.length) return '';
    const links = downloads.map(download =>
        '<a href="' + escapeHtmlAttribute(download.url) + '" class="primary-btn project-download-link" target="_blank" rel="noopener noreferrer" aria-label="' +
        escapeHtmlAttribute('Télécharger ' + (project.name || 'le projet') + ' pour ' + download.label) + '">' +
        '<i class="' + download.icon + '" aria-hidden="true"></i><span>' + download.label + '</span></a>'
    ).join('');
    const required = prerequisites.map(({ name, url }) =>
        '<li><a class="project-prerequisite-link" href="' + escapeHtmlAttribute(url) + '" target="_blank" rel="noopener noreferrer">' +
        '<i class="fa-solid fa-link" aria-hidden="true"></i><span><strong>' + escapeHtmlAttribute(name) +
        '</strong><small>' + escapeHtmlAttribute(new URL(url).hostname) + '</small></span>' +
        '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a></li>'
    ).join('');
    return '<section class="project-downloads" aria-labelledby="project-downloads-title">' +
        '<h3 id="project-downloads-title" tabindex="-1">' + (downloads.length ? 'Téléchargements' : 'Prérequis') + '</h3>' +
        (required ? '<div class="project-prerequisites">' +
            (downloads.length ? '<h4>Prérequis</h4>' : '') +
            '<p>À vérifier avant d’installer ou de lancer l’application.</p><ul>' + required + '</ul></div>' : '') +
        (links ? '<div class="project-platform-downloads">' + (required ? '<h4>Choisir une version</h4>' : '') +
            '<div class="project-download-links">' + links + '</div></div>' : '') + '</section>';
}

function projectPrerequisitePayload(previous) {
    const prerequisites = [];
    for (const [index, row] of [...document.querySelectorAll('#admin-project-prerequisites [data-prerequisite-row]')].entries()) {
        const name = row.querySelector('[data-prerequisite-name]').value.trim();
        const address = row.querySelector('[data-prerequisite-url]').value.trim();
        if (!name && !address) continue;
        const url = projectDownloadUrl(address);
        if (!name || !url) throw new Error('Prérequis ' + (index + 1) + ' : renseignez un nom et un lien http:// ou https:// valide.');
        prerequisites.push({ name, url });
    }
    const columnKnown = (previous && Object.hasOwn(previous, 'prerequisites'))
        || adminCache.projects.some(project => Object.hasOwn(project, 'prerequisites'));
    if (!columnKnown && JSON.stringify(prerequisites) === JSON.stringify(projectPrerequisites(previous))) return {};
    return { prerequisites, prerequisites_url: prerequisites[0]?.url || null };
}

function projectDownloadPayload(previous = null) {
    const payload = {};
    for (const platform of PROJECT_DOWNLOAD_PLATFORMS) {
        const url = document.getElementById(platform.field).value.trim();
        if (url && !projectDownloadUrl(url)) {
            throw new Error('Le lien ' + platform.label + ' doit être une adresse http:// ou https:// valide.');
        }
        // Keep old projects editable until the additional columns are installed.
        const columnKnown = (previous && Object.hasOwn(previous, platform.column))
            || adminCache.projects.some(project => Object.hasOwn(project, platform.column));
        if (platform.column === 'app_url' || url || columnKnown) payload[platform.column] = url || null;
    }
    return { ...payload, ...projectPrerequisitePayload(previous) };
}

function projectStatus(project) {
    if (project && project.status && projectStatusLabels[project.status]) return project.status;
    return projectDownloads(project).length ? 'available' : 'development';
}

function setBodyModalState() {
    const modalOpen = document.querySelector('.modal-overlay.active');
    document.body.classList.toggle('modal-open', Boolean(modalOpen));
    if (modalOpen) stopParticles();
    else if (!motionReduced) startParticles();
}

/* Fermeture des modales */
const modalBackdropPointerStarts = new WeakMap();

document.addEventListener('pointerdown', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const overlay = target.closest('.modal-overlay');
    if (!overlay) return;
    modalBackdropPointerStarts.set(overlay, target === overlay);
}, true);

document.addEventListener('pointercancel', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const overlay = target.closest('.modal-overlay');
    if (overlay) modalBackdropPointerStarts.delete(overlay);
}, true);

function isRealModalBackdropClick(event) {
    if (!event) return true;
    const overlay = event.currentTarget;
    if (!(overlay instanceof Element) || !overlay.classList.contains('modal-overlay')) return false;

    const startedOnBackdrop = modalBackdropPointerStarts.get(overlay) === true;
    modalBackdropPointerStarts.delete(overlay);

    return startedOnBackdrop && event.target === overlay;
}

window.isRealModalBackdropClick = isRealModalBackdropClick;

/* Boîte de confirmation */
let siteConfirmResolver = null;

function closeSiteConfirm(result = false) {
    const modal = document.getElementById('siteConfirmModal');
    if (modal) modal.classList.remove('active');
    setBodyModalState();
    const resolver = siteConfirmResolver;
    siteConfirmResolver = null;
    if (resolver) resolver(Boolean(result));
}

function siteConfirm(options = {}) {
    const modal = document.getElementById('siteConfirmModal');
    if (!modal) return Promise.resolve(window.confirm(typeof options === 'string' ? options : (options.message || 'Confirmer cette action ?')));

    if (typeof options === 'string') options = { message: options };
    if (siteConfirmResolver) closeSiteConfirm(false);

    const title = options.title || 'Confirmer cette action';
    const message = options.message || 'Voulez-vous continuer ?';
    const detail = options.detail || '';
    const confirmLabel = options.confirmLabel || 'Confirmer';
    const cancelLabel = options.cancelLabel || 'Annuler';
    const danger = Boolean(options.danger);
    const icon = options.icon || (danger ? 'fa-solid fa-triangle-exclamation' : 'fa-solid fa-circle-question');

    const titleEl = document.getElementById('site-confirm-title');
    const messageEl = document.getElementById('site-confirm-message');
    const detailEl = document.getElementById('site-confirm-detail');
    const iconEl = document.getElementById('site-confirm-icon');
    const acceptBtn = document.getElementById('site-confirm-accept');
    const cancelBtn = document.getElementById('site-confirm-cancel');

    if (titleEl) titleEl.textContent = title;
    if (messageEl) messageEl.textContent = message;
    if (detailEl) { detailEl.textContent = detail; detailEl.hidden = !detail; }
    if (iconEl) iconEl.className = icon;
    if (acceptBtn) {
        acceptBtn.innerHTML = `<i class="${danger ? 'fa-solid fa-trash-can' : 'fa-solid fa-check'}"></i> ${escapeHtmlAttribute(confirmLabel)}`;
        acceptBtn.classList.toggle('danger-confirm-btn', danger);
    }
    if (cancelBtn) cancelBtn.textContent = cancelLabel;
    modal.classList.toggle('danger', danger);
    modal.classList.add('active');
    setBodyModalState();

    return new Promise(resolve => {
        siteConfirmResolver = resolve;
        requestAnimationFrame(() => acceptBtn?.focus());
    });
}

window.siteConfirm = siteConfirm;
window.closeSiteConfirm = closeSiteConfirm;

document.getElementById('site-confirm-accept')?.addEventListener('click', () => closeSiteConfirm(true));
document.getElementById('site-confirm-cancel')?.addEventListener('click', () => closeSiteConfirm(false));
document.getElementById('site-confirm-close')?.addEventListener('click', () => closeSiteConfirm(false));
document.getElementById('siteConfirmModal')?.addEventListener('click', event => {
    if (isRealModalBackdropClick(event)) closeSiteConfirm(false);
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.getElementById('siteConfirmModal')?.classList.contains('active')) closeSiteConfirm(false);
});

/* Tooltips */
const tooltipElement = document.getElementById('site-tooltip');
let tooltipTarget = null;
let tooltipShowTimer = null;
let tooltipHideTimer = null;

function getTooltipTarget(node) {
    return node instanceof Element ? node.closest('[data-tooltip]') : null;
}

function positionTooltip(target) {
    if (!tooltipElement || !target || tooltipElement.hidden) return;
    const rect = target.getBoundingClientRect();
    const tipRect = tooltipElement.getBoundingClientRect();
    const margin = 10;
    const viewportPadding = 10;

    let placement = target.dataset.tooltipPlacement || 'top';
    let top = rect.top - tipRect.height - margin;
    let left = rect.left + (rect.width - tipRect.width) / 2;

    if (placement === 'bottom' || top < viewportPadding) {
        placement = 'bottom';
        top = rect.bottom + margin;
    }
    if (top + tipRect.height > window.innerHeight - viewportPadding) {
        placement = 'top';
        top = Math.max(viewportPadding, rect.top - tipRect.height - margin);
    }

    left = Math.min(
        Math.max(viewportPadding, left),
        Math.max(viewportPadding, window.innerWidth - tipRect.width - viewportPadding)
    );

    tooltipElement.dataset.placement = placement;
    tooltipElement.style.left = `${Math.round(left)}px`;
    tooltipElement.style.top = `${Math.round(top)}px`;

    const targetCenter = rect.left + rect.width / 2;
    const arrowLeft = Math.min(Math.max(14, targetCenter - left), tipRect.width - 14);
    tooltipElement.style.setProperty('--tooltip-arrow-left', `${Math.round(arrowLeft)}px`);
}

function showTooltip(target, { immediate = false } = {}) {
    if (!tooltipElement || !target) return;
    if (window.matchMedia('(hover: none), (max-width: 880px)').matches) return;
    const text = (target.dataset.tooltip || '').trim();
    if (!text) return;

    window.clearTimeout(tooltipHideTimer);
    window.clearTimeout(tooltipShowTimer);
    tooltipTarget = target;

    const display = () => {
        if (tooltipTarget !== target || !document.documentElement.contains(target)) return;
        tooltipElement.textContent = text;
        tooltipElement.hidden = false;
        tooltipElement.classList.remove('visible');
        positionTooltip(target);
        window.requestAnimationFrame(() => tooltipElement.classList.add('visible'));
        target.setAttribute('aria-describedby', 'site-tooltip');
    };

    if (immediate) display();
    else tooltipShowTimer = window.setTimeout(display, 180);
}

function hideTooltip(target = tooltipTarget, { immediate = false } = {}) {
    if (!tooltipElement) return;
    window.clearTimeout(tooltipShowTimer);
    window.clearTimeout(tooltipHideTimer);

    const hide = () => {
        if (target) target.removeAttribute('aria-describedby');
        tooltipElement.classList.remove('visible');
        window.setTimeout(() => {
            if (!tooltipElement.classList.contains('visible')) tooltipElement.hidden = true;
        }, motionReduced ? 0 : 120);
        if (tooltipTarget === target) tooltipTarget = null;
    };

    if (immediate) hide();
    else tooltipHideTimer = window.setTimeout(hide, 60);
}

document.addEventListener('mouseover', event => {
    const target = getTooltipTarget(event.target);
    if (!target || target === tooltipTarget) return;
    showTooltip(target);
});

document.addEventListener('mouseout', event => {
    const target = getTooltipTarget(event.target);
    if (!target) return;
    if (event.relatedTarget instanceof Node && target.contains(event.relatedTarget)) return;
    hideTooltip(target);
});

document.addEventListener('focusin', event => {
    const target = getTooltipTarget(event.target);
    if (target) showTooltip(target, { immediate: true });
});

document.addEventListener('focusout', event => {
    const target = getTooltipTarget(event.target);
    if (target) hideTooltip(target, { immediate: true });
});

document.addEventListener('pointerdown', () => hideTooltip(tooltipTarget, { immediate: true }), true);
window.addEventListener('scroll', () => hideTooltip(tooltipTarget, { immediate: true }), { passive: true });
window.addEventListener('resize', () => {
    if (tooltipTarget && tooltipElement && !tooltipElement.hidden) positionTooltip(tooltipTarget);
}, { passive: true });

/* Navigation */
function isSectionAvailable(sectionId) {
    return VALID_SECTIONS.includes(sectionId);
}

function activateSection(target, { updateHash = false, scroll = true } = {}) {
    const focusContent = mobileMenu?.classList.contains('open');
    const requestedSection = VALID_SECTIONS.includes(target) ? target : 'about';
    const sectionId = isSectionAvailable(requestedSection) ? requestedSection : 'about';

    navButtons.forEach(btn => {
        const active = btn.dataset.target === sectionId;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-current', active ? 'page' : 'false');
    });

    pageSections.forEach(section => {
        section.classList.toggle('active', section.id === sectionId);
    });

    if (updateHash && window.location.hash !== `#${sectionId}`) {
        history.pushState(null, '', `#${sectionId}`);
    }

    closeMobileMenu();
    if (focusContent) {
        const heading = document.getElementById(sectionId)?.querySelector('h1, h2');
        if (heading) {
            heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
        }
    }
    refreshRevealElements();

    if (scroll) {
        window.scrollTo({ top: 0, behavior: 'instant' });
    }
}

function navigateToSection(target) {
    activateSection(target, { updateHash: true, scroll: true });
    if (['projects', 'courses'].includes(target)) refreshRemoteContentIfStale().catch(console.warn);
    if (target === 'library') renderPersonalLibrary().catch(console.warn);
    if (target === 'notifications') window.refreshNotificationCenter?.();
}

function syncSectionFromHash({ scroll = false } = {}) {
    const target = window.location.hash.replace('#', '');
    activateSection(VALID_SECTIONS.includes(target) ? target : 'about', { updateHash: false, scroll });
}

function closeMobileMenu() {
    if (!mobileMenu || !mobileMenuBtn) return;
    mobileMenu.classList.remove('open');
    document.body.classList.remove('mobile-menu-open');
    themePopover?.classList.remove('open');
    themePickerBtn?.setAttribute('aria-expanded', 'false');
    mobileMenuBtn.setAttribute('aria-expanded', 'false');
    mobileMenuBtn.innerHTML = '<i class="fa-solid fa-bars"></i>';
    mobileMenuBtn.dataset.tooltip = 'Ouvrir le menu';
    mobileMenuBtn.setAttribute('aria-label', 'Ouvrir le menu');
}

navButtons.forEach(button => {
    button.addEventListener('click', () => navigateToSection(button.dataset.target));
});

document.querySelectorAll('[data-go]').forEach(button => {
    button.addEventListener('click', () => navigateToSection(button.dataset.go));
});

document.querySelectorAll('[data-open-contact]').forEach(button => {
    button.addEventListener('click', () => {
        navigateToSection('about');
        const heading = document.getElementById('contact-title');
        if (!heading) return;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ behavior: motionReduced ? 'instant' : 'smooth', block: 'start' });
    });
});
document.getElementById('site-back-to-top')?.addEventListener('click', () => {
    const heading = document.querySelector('.page-section.active h1');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    window.scrollTo({ top: 0, behavior: motionReduced ? 'instant' : 'smooth' });
});

mobileMenuBtn?.addEventListener('click', () => {
    const isOpen = mobileMenu.classList.toggle('open');
    document.body.classList.toggle('mobile-menu-open', isOpen);
    mobileMenuBtn.setAttribute('aria-expanded', String(isOpen));
    mobileMenuBtn.innerHTML = isOpen ? '<i class="fa-solid fa-xmark"></i>' : '<i class="fa-solid fa-bars"></i>';
    mobileMenuBtn.dataset.tooltip = isOpen ? 'Fermer le menu' : 'Ouvrir le menu';
    mobileMenuBtn.setAttribute('aria-label', mobileMenuBtn.dataset.tooltip);
});

document.addEventListener('pointerdown', event => {
    if (mobileMenu?.classList.contains('open') && !event.target.closest('.site-nav')) closeMobileMenu();
});
window.matchMedia('(max-width: 880px)').addEventListener('change', closeMobileMenu);
mobileMenu?.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (themePopover?.classList.contains('open')) {
            themePopover.classList.remove('open');
            themePickerBtn?.setAttribute('aria-expanded', 'false');
            themePickerBtn?.focus({ preventScroll: true });
        } else {
            closeMobileMenu();
            mobileMenuBtn?.focus({ preventScroll: true });
        }
    }
});

window.addEventListener('hashchange', () => syncSectionFromHash({ scroll: false }));
window.addEventListener('popstate', () => syncSectionFromHash({ scroll: false }));

/* Projets */
function renderProjects() {
    const container = document.getElementById('projects-container');
    const emptyState = document.getElementById('projects-empty');
    if (!container) return;

    const term = normalizeText(projectSearchTerm);
    const filtered = myProjects
        .map((project, index) => ({ project, index }))
        .filter(({ project }) => {
            const categoryMatch = activeProjectCategory === 'all' || project.category === activeProjectCategory;
            const searchable = normalizeText([
                project.name,
                project.description,
                project.category,
                ...project.tags,
                ...project.features
            ].join(' '));
            return categoryMatch && (!term || searchable.includes(term));
        });

    const summary = document.getElementById('project-results-summary');
    if (summary) summary.textContent = publicContentLoadError ? '' : filtered.length + ' projet' + (filtered.length > 1 ? 's' : '') + (term || activeProjectCategory !== 'all' ? ' correspondant' + (filtered.length > 1 ? 's' : '') : ' à découvrir');
    document.querySelectorAll('#project-filters .filter-btn').forEach(button => {
        const selected = button.dataset.category === activeProjectCategory;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
    });
    const resetButton = document.getElementById('project-reset-filters');
    if (resetButton) resetButton.textContent = publicContentLoadError ? 'Réessayer le chargement' : 'Effacer les filtres';

    container.innerHTML = filtered.map(({ project, index }) => {
        const status = projectStatus(project);
        const mediaElement = project.logoUrl
            ? `<img src="${escapeHtmlAttribute(project.logoUrl)}" alt="" class="project-logo" loading="lazy">`
            : `<i class="${escapeHtmlAttribute(project.icon)}" aria-hidden="true"></i>`;
        const tags = project.tags.map(tag => `<span class="tech-chip">${escapeHtmlAttribute(tag)}</span>`).join('');
        const hasPlatforms = projectDownloads(project).length > 0;
        const hasPrerequisites = projectPrerequisites(project).length > 0;
        const downloadButton = hasPlatforms || hasPrerequisites
            ? '<button class="primary-btn project-download-button" type="button" data-project-downloads onclick="openProjectModal(' + index + ', true)">' +
                '<i class="fa-solid ' + (hasPlatforms ? 'fa-download' : 'fa-list-check') + '" aria-hidden="true"></i>' +
                (hasPlatforms ? 'Téléchargements' : 'Prérequis') + '</button>'
            : '';
        const source = safeExternalLink(project.devUrl)
            ? `<a href="${escapeHtmlAttribute(project.devUrl)}" class="project-mini-link" target="_blank" rel="noopener" data-tooltip="Voir le code source" aria-label="Code source de ${escapeHtmlAttribute(project.name)}"><i class="fa-solid fa-code"></i></a>`
            : '';

        return `
            <article class="project-card" data-project-id="${escapeHtmlAttribute(project._dbId ?? '')}">
                <div class="project-card-top">
                    <div class="project-media">${mediaElement}</div>
                    <span class="project-status ${status}" data-tooltip="${escapeHtmlAttribute(projectStatusDescriptions[status] || 'Statut du projet')}">${projectStatusLabels[status] || 'Projet'}</span>
                </div>
                <div class="project-card-body">
                    <span class="project-category">${categoryLabels[project.category] || 'Projet'}</span>
                    <h2>${escapeHtmlAttribute(project.name)}</h2>
                    <p class="project-desc">${escapeHtmlAttribute(project.description)}</p>
                    <div class="project-tech">${tags}</div>
                    <p class="project-feature-preview"><i class="fa-solid fa-list-check"></i>${project.features.length} fonctionnalité${project.features.length > 1 ? 's' : ''} présentée${project.features.length > 1 ? 's' : ''}</p>
                    <div class="project-actions">
                        <button class="detail-btn" type="button" onclick="openProjectModal(${index})"><i class="fa-regular fa-eye"></i> Voir le détail</button>
                        ${source}
                        ${downloadButton}
                    </div>
                </div>
            </article>
        `;
    }).join('');

    if (emptyState) {
        emptyState.hidden = filtered.length !== 0;
        const heading = emptyState.querySelector('h2');
        const paragraph = emptyState.querySelector('p');
        if (publicContentLoadError) {
            if (heading) heading.textContent = 'Projets temporairement indisponibles';
            if (paragraph) paragraph.textContent = 'Le contenu n’a pas pu être chargé. Réessayez dans quelques instants.';
        } else {
            if (heading) heading.textContent = 'Aucun projet trouvé';
            if (paragraph) paragraph.textContent = 'Essayez une autre recherche ou une autre catégorie.';
        }
    }
}

let projectModalReturnFocus;

function openProjectModal(index, showDownloads = false) {
    const project = myProjects[index];
    const modal = document.getElementById('projectModal');
    const body = document.getElementById('project-modal-body');
    if (!project || !modal || !body) return;

    const status = projectStatus(project);
    const mediaElement = project.logoUrl
        ? `<img src="${escapeHtmlAttribute(project.logoUrl)}" alt="">`
        : `<i class="${escapeHtmlAttribute(project.icon)}" aria-hidden="true"></i>`;
    const tags = project.tags.map(tag => `<span class="tech-chip">${escapeHtmlAttribute(tag)}</span>`).join('');
    const features = project.features.map(feature => `<li><i class="fa-solid fa-check"></i><span>${escapeHtmlAttribute(feature)}</span></li>`).join('');

    const actions = [];
    const downloads = renderProjectDownloads(project);
    if (safeExternalLink(project.devUrl)) {
        actions.push(`<a href="${escapeHtmlAttribute(project.devUrl)}" class="secondary-btn" target="_blank" rel="noopener"><i class="fa-solid fa-code"></i> Code source</a>`);
    }
    if (!actions.length && !downloads) {
        actions.push('<span class="project-unavailable"><i class="fa-solid fa-clock"></i> Liens non disponibles pour le moment</span>');
    }

    body.innerHTML = `
        <div class="project-modal-header">
            <div class="project-modal-media">${mediaElement}</div>
            <div>
                <span class="project-status ${status}" data-tooltip="${escapeHtmlAttribute(projectStatusDescriptions[status] || 'Statut du projet')}">${projectStatusLabels[status] || 'Projet'}</span>
                <h2 id="project-modal-title">${escapeHtmlAttribute(project.name)}</h2>
                <p>${escapeHtmlAttribute(project.description)}</p>
            </div>
        </div>
        ${downloads}
        <section class="project-modal-section">
            <h3>Catégorie & univers</h3>
            <div class="project-tech"><span class="tech-chip">${categoryLabels[project.category] || 'Projet'}</span>${tags}</div>
        </section>
        <section class="project-modal-section">
            <h3>Fonctionnalités</h3>
            <ul class="project-feature-list">${features}</ul>
        </section>
        ${actions.length ? '<div class="project-modal-actions">' + actions.join('') + '</div>' : ''}
    `;

    if (!modal.classList.contains('active')) projectModalReturnFocus = document.activeElement;
    modal.classList.add('active');
    setBodyModalState();
    const content = modal.querySelector('.project-modal-content');
    if (content) content.scrollTop = 0;
    const heading = showDownloads ? modal.querySelector('#project-downloads-title') : null;
    if (heading) heading.scrollIntoView({ block: 'start' });
    (heading || modal.querySelector('.modal-close-btn'))?.focus({ preventScroll: true });
}

function closeProjectModal(event) {
    if (event && !isRealModalBackdropClick(event)) return;
    const modal = document.getElementById('projectModal');
    if (!modal?.classList.contains('active')) return;
    modal.classList.remove('active');
    setBodyModalState();
    if (projectModalReturnFocus?.isConnected) projectModalReturnFocus.focus({ preventScroll: true });
    projectModalReturnFocus = null;
}

window.openProjectModal = openProjectModal;
window.closeProjectModal = closeProjectModal;

const projectSearch = document.getElementById('project-search');
projectSearch?.addEventListener('input', event => {
    projectSearchTerm = event.target.value;
    renderProjects();
});

document.querySelectorAll('#project-filters .filter-btn').forEach(button => {
    button.addEventListener('click', () => {
        activeProjectCategory = button.dataset.category || 'all';
        document.querySelectorAll('#project-filters .filter-btn').forEach(btn => btn.classList.toggle('active', btn === button));
        renderProjects();
    });
});

document.getElementById('project-reset-filters')?.addEventListener('click', async () => {
    projectSearchTerm = '';
    activeProjectCategory = 'all';
    if (projectSearch) projectSearch.value = '';
    if (publicContentLoadError) await loadRemoteContent();
    renderProjects();
    projectSearch?.focus({ preventScroll: true });
});

/* Informations et abonnements */
function infoSectionLabel(section) {
    return section === 'projects' ? 'Projets' : 'Études';
}

function formatInfoDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
}

function fileIconFromName(name = '') {
    const ext = String(name || '').split('?')[0].split('.').pop().toLowerCase();
    if (ext === 'pdf') return 'fa-solid fa-file-pdf';
    if (['doc', 'docx', 'odt'].includes(ext)) return 'fa-solid fa-file-word';
    if (['xls', 'xlsx', 'csv'].includes(ext)) return 'fa-solid fa-file-excel';
    if (['ppt', 'pptx'].includes(ext)) return 'fa-solid fa-file-powerpoint';
    if (ext === 'zip') return 'fa-solid fa-file-zipper';
    if (['txt', 'md'].includes(ext)) return 'fa-solid fa-file-lines';
    return 'fa-solid fa-paperclip';
}

function renderInfoCollection(containerId, section) {
    const container = document.getElementById(containerId);
    if (!container) return;

    // Les informations d'études appartiennent à la zone universitaire protégée.
    // Ne pas créer leurs images/pièces jointes dans le DOM tant que l'accès n'est pas accordé.
    if (section === 'studies' && !siteUniversityAccess.granted) {
        container.innerHTML = '';
        return;
    }

    // La description reste facultative.
    const publishedInfo = generalInfo.filter(info => info.section === section);

    if (!publishedInfo.length) {
        const loadFailed = Boolean(publicContentLoadError);
        container.innerHTML = `
            <div class="info-block info-block-empty">
                <div class="info-block-icon"><i class="${loadFailed ? 'fa-solid fa-cloud-arrow-down' : 'fa-regular fa-circle-check'}"></i></div>
                <div>
                    <h3 class="info-block-title">${loadFailed ? 'Informations temporairement indisponibles' : 'Rien à signaler'}</h3>
                    <p class="info-block-text">${loadFailed ? 'Le contenu n’a pas pu être chargé. Réessayez dans quelques instants.' : "Aucune information n'est publiée dans cette rubrique pour le moment."}</p>
                </div>
            </div>
        `;
        return;
    }

    container.innerHTML = publishedInfo.map(info => {
        const imageHref = escapeHtmlAttribute(buildSiteDeepLink('info', info._dbId, 'image'));
        const attachmentHref = escapeHtmlAttribute(buildSiteDeepLink('info', info._dbId, 'attachment'));
        const imageHtml = info.imageUrl ? `<a class="info-block-image-link" href="${imageHref}" data-info-id="${escapeHtmlAttribute(info._dbId)}" data-info-asset="image" aria-label="Agrandir l’image"><img src="${escapeHtmlAttribute(info.imageUrl)}" alt="${escapeHtmlAttribute(info.title)}" class="info-block-img" loading="lazy"></a>` : '';
        const attachmentLabel = info.attachmentName || (info.attachmentUrl ? decodeURIComponent(String(info.attachmentUrl).split('/').pop().split('?')[0] || 'Fichier joint') : '');
        const attachmentHtml = info.attachmentUrl ? `
            <a class="info-attachment info-attachment-button" href="${attachmentHref}" data-info-id="${escapeHtmlAttribute(info._dbId)}" data-info-document-url="${escapeHtmlAttribute(info.attachmentUrl)}" data-info-document-title="${escapeHtmlAttribute(attachmentLabel || info.title || 'Fichier joint')}">
                <span class="info-attachment-icon"><i class="${fileIconFromName(attachmentLabel || info.attachmentUrl)}"></i></span>
                <span><strong>${escapeHtmlAttribute(attachmentLabel || 'Fichier joint')}</strong><small>Prévisualiser le document</small></span>
                <i class="fa-solid fa-eye" aria-hidden="true"></i>
            </a>` : '';
        const dateLabel = formatInfoDate(info.publishedAt);
        const favoriteButton = siteFavoriteButtonMarkup('info', info._dbId, 'Enregistrer cette information', 'info-favorite-btn');
        return `
            <article class="info-block" data-info-id="${escapeHtmlAttribute(info._dbId)}" data-info-section="${escapeHtmlAttribute(info.section)}">
                ${favoriteButton}
                <div class="info-block-head">
                    <span class="info-block-icon"><i class="${escapeHtmlAttribute(info.icon)}"></i></span>
                    <div class="info-block-heading-copy">
                        <h3 class="info-block-title">${escapeHtmlAttribute(info.title)}</h3>
                        ${dateLabel ? `<span class="info-block-date"><i class="fa-regular fa-calendar"></i> ${escapeHtmlAttribute(dateLabel)}</span>` : ''}
                    </div>
                </div>
                ${String(info.text || '').trim() ? `<p class="info-block-text">${escapeHtmlAttribute(info.text)}</p>` : ''}
                ${imageHtml}
                ${attachmentHtml}
            </article>
        `;
    }).join('');
    refreshFavoriteButtons(container);
}

function renderGeneralInfo() {
    renderInfoCollection('general-info-container', 'studies');
}

function renderProjectInfo() {
    renderInfoCollection('project-info-container', 'projects');
    const count = generalInfo.filter(info => info.section === 'projects').length;
    const badge = document.getElementById('project-info-tab-count');
    if (badge) badge.textContent = String(count);
    const catalogBadge = document.getElementById('project-catalog-tab-count');
    if (catalogBadge) catalogBadge.textContent = String(myProjects.length);
}

function switchProjectPageTab(tabName = 'catalog') {
    currentProjectPageTab = tabName === 'infos' ? 'infos' : 'catalog';
    const catalog = document.getElementById('project-catalog-content');
    const infos = document.getElementById('project-info-content');
    const catalogBtn = document.getElementById('project-tab-catalog');
    const infoBtn = document.getElementById('project-tab-infos');
    const showingInfo = currentProjectPageTab === 'infos';

    if (catalog) catalog.hidden = showingInfo;
    if (infos) infos.hidden = !showingInfo;
    if (catalogBtn) {
        catalogBtn.classList.toggle('active', !showingInfo);
        catalogBtn.setAttribute('aria-selected', String(!showingInfo));
        catalogBtn.tabIndex = showingInfo ? -1 : 0;
    }
    if (infoBtn) {
        infoBtn.classList.toggle('active', showingInfo);
        infoBtn.setAttribute('aria-selected', String(showingInfo));
        infoBtn.tabIndex = showingInfo ? 0 : -1;
    }

    if (showingInfo) {
        renderProjectInfo();
        refreshInfoSubscriptionButtons().catch(console.warn);
    }
    refreshRevealElements();
}

async function getCurrentSiteUser() {
    if (!initSupabaseClient()) return null;
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) return null;
    return data?.session?.user || null;
}


function formatHomePlanningSync(value) {
    if (!value) return 'Aucune synchronisation disponible';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Synchronisation inconnue';
    return `Dernière synchronisation : ${date.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`;
}

async function loadPublicHomeStatus() {
    if (!initSupabaseClient()) return null;
    try {
        const { data, error } = await supabaseClient.rpc('get_public_planning_status');
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        let lastSyncedAt = row?.last_synced_at || null;

        // Le RPC historique peut contenir une ancienne date globale. Pour un
        // utilisateur connecté ayant accès aux EDT, la source la plus fiable est
        // désormais l'horodatage source ADE. `updated_at` peut être modifié par des
        // opérations techniques et ne doit jamais être présenté comme une vraie synchro.
        try {
            const { data: latestResource, error: latestResourceError } = await supabaseClient
                .from('planning_resources')
                .select('source_updated_at,updated_at')
                .eq('active', true)
                .order('source_updated_at', { ascending: false, nullsFirst: false })
                .limit(1)
                .maybeSingle();
            if (!latestResourceError && latestResource) {
                const resourceSync = latestResource.source_updated_at || latestResource.updated_at || null;
                if (resourceSync) {
                    const rpcTime = Date.parse(lastSyncedAt || '') || 0;
                    const resourceTime = Date.parse(resourceSync) || 0;
                    if (resourceTime >= rpcTime) lastSyncedAt = resourceSync;
                }
            }
        } catch {}

        publicHomeStatus = {
            availableCount: Number(row?.available_count ?? 0),
            lastSyncedAt,
            studyDocumentCount: Number(row?.study_document_count ?? 0)
        };
    } catch (error) {
        console.warn('Statut public du planning indisponible :', error?.message || error);
        publicHomeStatus = { availableCount: null, lastSyncedAt: null, studyDocumentCount: null };
    }
    const count = document.getElementById('home-planning-count');
    const sync = document.getElementById('home-planning-sync');
    if (count) count.textContent = publicHomeStatus.availableCount === null ? '—' : String(publicHomeStatus.availableCount);
    if (sync) sync.innerHTML = `<i class="fa-regular fa-clock"></i> ${escapeHtmlAttribute(publicHomeStatus.lastSyncedAt ? formatHomePlanningSync(publicHomeStatus.lastSyncedAt) : 'Dernière synchronisation : inconnue')}`;
    updateStats();
    return publicHomeStatus;
}

function updateCoursesAccessUi() {
    const panel = document.getElementById('courses-access-panel');
    const protectedContent = document.getElementById('courses-protected-content');
    const title = document.getElementById('courses-access-title');
    const description = document.getElementById('courses-access-description');
    const action = document.getElementById('courses-access-action');
    if (!panel || !protectedContent) return;

    const granted = Boolean(siteUniversityAccess.granted);
    panel.hidden = granted;
    protectedContent.hidden = !granted;

    if (granted) return;
    if (!siteUniversityAccess.user) {
        if (title) title.textContent = 'Activer votre compte';
        if (description) description.textContent = 'Connectez-vous ou créez un compte, puis vérifiez votre adresse universitaire pour consulter les cours et les ressources.';
        if (action) action.innerHTML = '<i class="fa-solid fa-right-to-bracket"></i> Se connecter / créer un compte';
    } else {
        if (title) title.textContent = 'Activer votre accès universitaire';
        if (description) description.textContent = 'Votre compte est connecté. Il reste à vérifier votre adresse universitaire (@etu.unilim.fr ou @unilim.fr) avec un code à usage unique.';
        if (action) action.innerHTML = '<i class="fa-solid fa-envelope-circle-check"></i> Vérifier mon adresse universitaire';
    }
}

async function requestUniversityActivation(returnHash = '#courses') {
    const status = document.getElementById('courses-access-status');
    if (!siteUniversityAccess.user) {
        if (typeof window.openAccountModal === 'function') window.openAccountModal('login');
        else showToast('Connectez-vous ou créez un compte pour continuer.');
        return;
    }
    if (siteUniversityAccess.granted) return;
    if (status) status.textContent = 'Ouverture de la vérification de l’adresse universitaire…';
    if (window.planilimPlanning?.verifyUniversity) {
        await window.planilimPlanning.verifyUniversity(returnHash);
    } else {
        navigateToSection('planning');
    }
}

async function refreshProtectedStudyContent() {
    if (!siteUniversityAccess.granted) {
        myCourses = [];
        globalResources = [];
        generalInfo = generalInfo.filter(info => info.section !== 'studies');
        protectedStudyContentLoaded = false;
        courseSearchEntries = [];
        siteFavoriteResolved = new Map();
        renderSubjects();
        renderGlobalResources();
        renderGeneralInfo();
        updateStats();
        if (document.getElementById('library')?.classList.contains('active')) await renderPersonalLibrary();
        return false;
    }
    const loaded = await loadRemoteContent();
    if (loaded) refreshDynamicContent();
    return loaded;
}

window.updateSiteUniversityAccess = async detail => {
    const previousGranted = siteUniversityAccess.granted;
    siteUniversityAccess = {
        user: detail?.user || null,
        verified: Boolean(detail?.verified),
        admin: Boolean(detail?.admin),
        granted: Boolean(detail?.user && (detail?.verified || detail?.admin)),
        initialized: true
    };
    updateCoursesAccessUi();
    window.sitePdfReader?.enforceAccess?.();
    if (siteUniversityAccess.granted && (!previousGranted || !protectedStudyContentLoaded)) {
        await refreshProtectedStudyContent();
    } else if (!siteUniversityAccess.granted && previousGranted) {
        await refreshProtectedStudyContent();
    }
    await attemptOpenSiteDeepLink();
};
window.requestUniversityActivation = requestUniversityActivation;


/* Favoris et bibliothèque */
function siteFavoriteKey(type, id) {
    return `${String(type || '')}:${String(id ?? '')}`;
}

function siteFavoriteButtonMarkup(type, id, label = 'Ajouter aux favoris', extraClass = '') {
    if (!SITE_FAVORITE_TYPES.has(type) || id === null || id === undefined || id === '') return '';
    const active = siteFavoriteKeys.has(siteFavoriteKey(type, id));
    const tooltip = active ? 'Retirer des favoris' : label;
    return `<button type="button" class="favorite-toggle-btn ${extraClass} ${active ? 'active' : ''}" data-favorite-type="${escapeHtmlAttribute(type)}" data-favorite-id="${escapeHtmlAttribute(id)}" data-tooltip="${escapeHtmlAttribute(tooltip)}" aria-label="${escapeHtmlAttribute(tooltip)}"><i class="${active ? 'fa-solid' : 'fa-regular'} fa-bookmark"></i></button>`;
}

function refreshFavoriteButtons(root = document) {
    root.querySelectorAll?.('[data-favorite-type][data-favorite-id]').forEach(button => {
        const active = siteFavoriteKeys.has(siteFavoriteKey(button.dataset.favoriteType, button.dataset.favoriteId));
        button.classList.toggle('active', active);
        const icon = button.querySelector('i');
        if (icon) icon.className = `${active ? 'fa-solid' : 'fa-regular'} fa-bookmark`;
        const label = active ? 'Retirer des favoris' : 'Ajouter aux favoris';
        button.dataset.tooltip = label;
        button.setAttribute('aria-label', label);
    });
    const badge = document.getElementById('favorites-badge');
    if (badge) {
        badge.textContent = siteFavoriteRows.length > 99 ? '99+' : String(siteFavoriteRows.length);
        badge.hidden = siteFavoriteRows.length === 0;
    }
    const count = document.getElementById('library-favorite-count');
    if (count) count.textContent = String(siteFavoriteRows.length);
}

async function loadSiteFavorites() {
    const user = await getCurrentSiteUser();
    if (!user) {
        siteFavoriteRows = [];
        siteFavoriteKeys = new Set();
        refreshFavoriteButtons();
        return [];
    }
    const { data, error } = await supabaseClient.from('user_favorites')
        .select('item_type,item_id,created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
    if (error) {
        console.warn('Favoris indisponibles :', error);
        siteFavoriteRows = [];
        siteFavoriteKeys = new Set();
        refreshFavoriteButtons();
        return [];
    }
    siteFavoriteRows = data || [];
    siteFavoriteKeys = new Set(siteFavoriteRows.map(row => siteFavoriteKey(row.item_type, row.item_id)));
    refreshFavoriteButtons();
    return siteFavoriteRows;
}

async function toggleSiteFavorite(type, id) {
    if (!SITE_FAVORITE_TYPES.has(type) || id === null || id === undefined || id === '') return;
    const user = await getCurrentSiteUser();
    if (!user) {
        if (typeof window.openAccountModal === 'function') window.openAccountModal('login');
        else showToast('Connectez-vous pour utiliser les favoris.');
        return;
    }
    const key = siteFavoriteKey(type, id);
    const active = siteFavoriteKeys.has(key);
    try {
        const query = active
            ? supabaseClient.from('user_favorites').delete().eq('user_id', user.id).eq('item_type', type).eq('item_id', String(id))
            : supabaseClient.from('user_favorites').insert({ user_id: user.id, item_type: type, item_id: String(id) });
        const { error } = await query;
        if (error) throw error;
        if (active) {
            siteFavoriteRows = siteFavoriteRows.filter(row => siteFavoriteKey(row.item_type, row.item_id) !== key);
            siteFavoriteKeys.delete(key);
            showToast('Retiré des favoris.');
        } else {
            siteFavoriteRows.unshift({ item_type: type, item_id: String(id), created_at: new Date().toISOString() });
            siteFavoriteKeys.add(key);
            showToast('Ajouté à votre bibliothèque.');
        }
        refreshFavoriteButtons();
        if (document.getElementById('library')?.classList.contains('active')) await renderPersonalLibrary();
    } catch (error) {
        console.error('Favoris :', error);
        showToast(error?.message?.includes('user_favorites') ? 'Exécutez la migration Supabase V2.9.1.' : (error.message || 'Impossible de modifier les favoris.'));
    }
}

function collectRuntimeDocuments() {
    const map = new Map();
    myCourses.forEach((subject, subjectIndex) => {
        const groups = [
            ['lessons', 'Cours'],
            ['sheets', 'Fiche & formulaire'],
            ['exercise_statements', 'Énoncé'],
            ['exercise_corrections', 'Correction']
        ];
        groups.forEach(([type, typeLabel]) => (subject[type] || []).forEach(doc => {
            map.set(String(doc._dbId), { ...doc, subjectIndex, subjectName: subject.name, type, typeLabel, viewer: 'course' });
        }));
    });
    globalResources.forEach(doc => map.set(String(doc._dbId), { ...doc, subjectIndex: -1, subjectName: 'Ressources générales', type: 'resources', typeLabel: 'Ressource', viewer: 'resource' }));
    return map;
}

async function resolveFavoriteItems() {
    const resolved = new Map();
    const docs = collectRuntimeDocuments();
    const infos = new Map(generalInfo.map(info => [String(info._dbId), info]));

    siteFavoriteRows.forEach(row => {
        const key = siteFavoriteKey(row.item_type, row.item_id);
        if (row.item_type === 'document' && docs.has(String(row.item_id))) {
            const doc = docs.get(String(row.item_id));
            resolved.set(key, { key, type: 'document', id: String(row.item_id), title: doc.title, detail: `${doc.typeLabel} · ${doc.subjectName}`, icon: fileIconFromName(doc.fileName || doc.url), createdAt: row.created_at, raw: doc });
        } else if (row.item_type === 'info' && infos.has(String(row.item_id))) {
            const info = infos.get(String(row.item_id));
            resolved.set(key, { key, type: 'info', id: String(row.item_id), title: info.title, detail: info.section === 'projects' ? 'Information · Projets' : 'Information · Études', icon: info.icon || 'fa-solid fa-bullhorn', createdAt: row.created_at, raw: info });
        }
    });

    const topicIds = siteFavoriteRows.filter(row => row.item_type === 'topic').map(row => row.item_id);
    if (topicIds.length && supabaseClient) {
        try {
            const { data, error } = await supabaseClient.from('forum_topic_summaries').select('id,title,category_name,created_at').in('id', topicIds);
            if (error) throw error;
            const topicMap = new Map((data || []).map(topic => [String(topic.id), topic]));
            siteFavoriteRows.filter(row => row.item_type === 'topic').forEach(row => {
                const topic = topicMap.get(String(row.item_id));
                if (topic) resolved.set(siteFavoriteKey('topic', row.item_id), { key: siteFavoriteKey('topic', row.item_id), type: 'topic', id: String(row.item_id), title: topic.title, detail: `Forum · ${topic.category_name || 'Discussion'}`, icon: 'fa-regular fa-comments', createdAt: row.created_at, raw: topic });
            });
        } catch (error) { console.warn('Résolution des sujets favoris :', error); }
    }

    siteFavoriteRows.forEach(row => {
        const key = siteFavoriteKey(row.item_type, row.item_id);
        if (!resolved.has(key)) resolved.set(key, { key, type: row.item_type, id: String(row.item_id), title: 'Contenu indisponible', detail: 'Ce contenu a été supprimé, masqué ou n’est plus accessible.', icon: 'fa-solid fa-link-slash', createdAt: row.created_at, missing: true });
    });
    siteFavoriteResolved = resolved;
    return [...resolved.values()];
}

function favoriteTypeLabel(type) {
    return type === 'document' ? 'Études' : type === 'topic' ? 'Forum' : 'Information';
}

function favoriteOpenControl(item) {
    if (item.missing) return '';
    if (item.type === 'document') {
        return `<a class="secondary-btn compact-btn" href="${escapeHtmlAttribute(buildSiteDeepLink('document', item.id))}" data-library-open="${escapeHtmlAttribute(item.key)}"><i class="fa-solid fa-arrow-up-right-from-square"></i> Ouvrir</a>`;
    }
    if (item.type === 'info') {
        return `<a class="secondary-btn compact-btn" href="${escapeHtmlAttribute(buildSiteDeepLink('info', item.id))}" data-library-open="${escapeHtmlAttribute(item.key)}"><i class="fa-solid fa-arrow-up-right-from-square"></i> Ouvrir</a>`;
    }
    return `<button class="secondary-btn compact-btn" type="button" data-library-open="${escapeHtmlAttribute(item.key)}"><i class="fa-solid fa-arrow-up-right-from-square"></i> Ouvrir</button>`;
}

function renderFavoriteLibraryItems(items) {
    const container = document.getElementById('library-favorites-list');
    if (!container) return;
    const term = normalizeText(personalLibrarySearch);
    const filtered = items.filter(item => (personalLibraryFilter === 'all' || item.type === personalLibraryFilter) && (!term || normalizeText(`${item.title} ${item.detail}`).includes(term)));
    if (!filtered.length) {
        container.innerHTML = `<div class="library-empty"><i class="fa-regular fa-bookmark"></i><h3>Aucun favori</h3><p>${term || personalLibraryFilter !== 'all' ? 'Aucun élément ne correspond à ce filtre.' : 'Utilisez l’icône marque-page sur un cours, une fiche, une information ou un sujet du forum.'}</p></div>`;
        return;
    }
    container.innerHTML = filtered.map(item => `
        <article class="personal-library-item ${item.missing ? 'is-missing' : ''}">
            <span class="personal-library-item-icon"><i class="${escapeHtmlAttribute(item.icon)}"></i></span>
            <div class="personal-library-item-copy"><small>${favoriteTypeLabel(item.type)}</small><strong>${escapeHtmlAttribute(item.title)}</strong><span>${escapeHtmlAttribute(item.detail)}</span></div>
            <div class="personal-library-item-actions">
                ${favoriteOpenControl(item)}
                <button class="icon-btn danger-btn" type="button" data-favorite-type="${escapeHtmlAttribute(item.type)}" data-favorite-id="${escapeHtmlAttribute(item.id)}" data-tooltip="Retirer des favoris" aria-label="Retirer des favoris"><i class="fa-solid fa-bookmark"></i></button>
            </div>
        </article>`).join('');
    refreshFavoriteButtons(container);
}

async function openResolvedFavorite(key) {
    const item = siteFavoriteResolved.get(key);
    if (!item || item.missing) return;
    if (item.type === 'document') {
        const doc = item.raw;
        navigateToSection('courses');
        if (doc.viewer === 'resource') {
            switchMainCourseTab('global-resources-content');
            window.setTimeout(() => openStudyDocument(doc, 'resource'), 60);
        } else {
            switchMainCourseTab('courses-content');
            let tab = doc.type;
            if (['exercise_statements', 'exercise_corrections'].includes(tab)) tab = 'exercises';
            selectSubject(doc.subjectIndex, tab, doc.type);
            window.setTimeout(() => openStudyDocument(doc, 'course'), 60);
        }
        return;
    }
    if (item.type === 'info') {
        const info = item.raw;
        if (info.section === 'projects') { navigateToSection('projects'); switchProjectPageTab('infos'); }
        else { navigateToSection('courses'); switchMainCourseTab('global-info-content'); }
        window.setTimeout(() => document.querySelector(`.info-block[data-info-id="${CSS.escape(String(info._dbId))}"]`)?.scrollIntoView({ behavior: motionReduced ? 'auto' : 'smooth', block: 'center' }), 100);
        return;
    }
    if (item.type === 'topic' && typeof window.openForumTopic === 'function') {
        if (typeof window.goToForum === 'function') window.goToForum(); else navigateToSection('forum');
        await window.openForumTopic(item.id);
    }
}

/* Ressources hors connexion */
function offlineStorageKey(userId) { return `tremble-offline-resources:${userId || 'anonymous'}`; }

function getOfflineEntries(userId) {
    if (!userId) return [];
    try { return JSON.parse(localStorage.getItem(offlineStorageKey(userId)) || '[]').filter(item => item?.id && item?.url); }
    catch { return []; }
}

function setOfflineEntries(userId, entries) {
    if (!userId) return;
    localStorage.setItem(offlineStorageKey(userId), JSON.stringify(entries));
}

async function sendServiceWorkerMessage(message) {
    if (!('serviceWorker' in navigator)) throw new Error('Le mode hors connexion n’est pas pris en charge par ce navigateur.');
    const registration = await navigator.serviceWorker.ready;
    const worker = registration.active || registration.waiting || registration.installing;
    if (!worker) throw new Error('Le service hors connexion n’est pas encore prêt. Rechargez la page puis réessayez.');
    return new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => reject(new Error('Le téléchargement hors connexion a expiré.')), 30000);
        channel.port1.onmessage = event => {
            clearTimeout(timer);
            if (event.data?.ok) resolve(event.data);
            else reject(new Error(event.data?.error || 'Impossible d’enregistrer le fichier hors connexion.'));
        };
        worker.postMessage(message, [channel.port2]);
    });
}

async function refreshOfflineDocumentButtons() {
    const user = await getCurrentSiteUser();
    const saved = new Set(getOfflineEntries(user?.id).map(item => String(item.id)));
    document.querySelectorAll('[data-offline-document-id]').forEach(button => {
        const active = saved.has(String(button.dataset.offlineDocumentId));
        button.classList.toggle('active', active);
        button.innerHTML = `<i class="fa-solid ${active ? 'fa-cloud-arrow-up' : 'fa-cloud-arrow-down'}"></i>`;
        const label = active ? 'Retirer du mode hors connexion' : 'Rendre disponible hors connexion';
        button.dataset.tooltip = label;
        button.setAttribute('aria-label', label);
    });
    const count = document.getElementById('library-offline-count');
    if (count) count.textContent = String(saved.size);
}

async function toggleOfflineDocument(button) {
    const user = await getCurrentSiteUser();
    if (!user) {
        if (typeof window.openAccountModal === 'function') window.openAccountModal('login');
        else showToast('Connectez-vous pour enregistrer une ressource hors connexion.');
        return;
    }
    if (!siteUniversityAccess.granted) {
        showToast('Vérifiez votre adresse universitaire pour enregistrer cette ressource.');
        return;
    }
    const id = String(button.dataset.offlineDocumentId || '');
    const item = findStudyDocumentById(id);
    let url = button.dataset.offlineUrl || '';
    try {
        if (item?.storagePath || button.dataset.offlineStoragePath) {
            url = await getSignedCourseFileUrl(item?.storagePath || button.dataset.offlineStoragePath, { force: true });
        }
    } catch (error) {
        showToast(error?.message || 'Impossible de préparer le document hors connexion.');
        return;
    }
    if (!id || !safeResourceUrl(url)) return;
    let entries = getOfflineEntries(user.id);
    const existing = entries.find(item => String(item.id) === id);
    button.disabled = true;
    try {
        if (existing) {
            await sendServiceWorkerMessage({ type: 'REMOVE_OFFLINE_DOCUMENT', url });
            entries = entries.filter(item => String(item.id) !== id);
            setOfflineEntries(user.id, entries);
            showToast('Ressource retirée du mode hors connexion.');
        } else {
            showToast('Téléchargement pour le mode hors connexion…');
            await sendServiceWorkerMessage({ type: 'CACHE_OFFLINE_DOCUMENT', url });
            entries.unshift({ id, title: button.dataset.offlineTitle || 'Document', url, viewer: button.dataset.offlineViewer || 'course', savedAt: new Date().toISOString() });
            setOfflineEntries(user.id, entries);
            showToast('Ressource disponible hors connexion.');
        }
        await refreshOfflineDocumentButtons();
        if (document.getElementById('library')?.classList.contains('active')) await renderPersonalLibrary();
    } catch (error) {
        console.error(error);
        showToast(error.message || 'Impossible d’enregistrer cette ressource hors connexion.');
    } finally { button.disabled = false; }
}

async function renderOfflineLibrary() {
    const container = document.getElementById('library-offline-list');
    if (!container) return;
    const user = await getCurrentSiteUser();
    if (!user) {
        container.innerHTML = '<div class="library-empty"><i class="fa-solid fa-cloud-arrow-down"></i><h3>Compte requis</h3><p>Connectez-vous pour gérer les ressources enregistrées sur cet appareil.</p></div>';
        return;
    }
    if (!siteUniversityAccess.granted) {
        container.innerHTML = '<div class="library-empty"><i class="fa-solid fa-user-graduate"></i><h3>Accès étudiant requis</h3><p>Vérifiez votre adresse universitaire pour consulter les ressources enregistrées sur cet appareil.</p></div>';
        return;
    }
    const term = normalizeText(personalLibrarySearch);
    const entries = getOfflineEntries(user.id).filter(item => !term || normalizeText(item.title).includes(term));
    if (!entries.length) {
        container.innerHTML = '<div class="library-empty"><i class="fa-solid fa-cloud-arrow-down"></i><h3>Aucune ressource enregistrée</h3><p>Dans la partie Études, utilisez l’icône nuage à côté d’un document pour le conserver sur cet appareil.</p></div>';
        return;
    }
    container.innerHTML = entries.map(item => `
        <article class="personal-library-item">
            <span class="personal-library-item-icon offline"><i class="${fileIconFromName(item.title || item.url)}"></i></span>
            <div class="personal-library-item-copy"><small>Hors connexion</small><strong>${escapeHtmlAttribute(item.title)}</strong><span>Enregistré ${formatInfoDate(item.savedAt) || 'sur cet appareil'}</span></div>
            <div class="personal-library-item-actions">
                <a class="secondary-btn compact-btn" href="${escapeHtmlAttribute(buildSiteDeepLink('offline', item.id))}" data-offline-open-id="${escapeHtmlAttribute(item.id)}"><i class="fa-solid fa-eye"></i> Ouvrir</a>
                <button class="icon-btn danger-btn" type="button" data-offline-remove-id="${escapeHtmlAttribute(item.id)}" data-tooltip="Retirer du mode hors connexion" aria-label="Retirer"><i class="fa-solid fa-trash"></i></button>
            </div>
        </article>`).join('');
}

async function openOfflineEntry(id) {
    const user = await getCurrentSiteUser();
    if (!user || !siteUniversityAccess.granted) {
        showToast('Vérifiez votre compte étudiant pour ouvrir cette ressource.');
        return false;
    }
    const entry = getOfflineEntries(user.id).find(item => String(item.id) === String(id));
    if (!entry) return false;
    navigateToSection('courses');
    if (entry.viewer === 'resource') {
        switchMainCourseTab('global-resources-content');
        window.setTimeout(() => openResourcePdf(entry.title, entry.url, entry.id), 40);
    } else {
        switchMainCourseTab('courses-content');
        window.setTimeout(() => openPdf(entry.title, entry.url, entry.id), 40);
    }
    return true;
}

async function removeOfflineEntry(id) {
    const user = await getCurrentSiteUser();
    if (!user) return;
    let entries = getOfflineEntries(user.id);
    const entry = entries.find(item => String(item.id) === String(id));
    if (!entry) return;
    try { await sendServiceWorkerMessage({ type: 'REMOVE_OFFLINE_DOCUMENT', url: entry.url }); } catch (error) { console.warn(error); }
    entries = entries.filter(item => String(item.id) !== String(id));
    setOfflineEntries(user.id, entries);
    await renderPersonalLibrary();
    await refreshOfflineDocumentButtons();
}

async function renderPersonalLibrary() {
    const user = await getCurrentSiteUser();
    if (user && !siteFavoriteRows.length) await loadSiteFavorites();
    const favoritePanel = document.getElementById('library-favorites-panel');
    const offlinePanel = document.getElementById('library-offline-panel');
    const showingOffline = personalLibraryTab === 'offline';
    if (favoritePanel) favoritePanel.hidden = showingOffline;
    if (offlinePanel) offlinePanel.hidden = !showingOffline;
    document.querySelectorAll('[data-library-tab]').forEach(btn => btn.classList.toggle('active', btn.dataset.libraryTab === personalLibraryTab));
    if (showingOffline) await renderOfflineLibrary();
    else if (!user) {
        const container = document.getElementById('library-favorites-list');
        if (container) container.innerHTML = '<div class="library-empty"><i class="fa-regular fa-user"></i><h3>Connectez-vous</h3><p>Votre bibliothèque personnelle est synchronisée avec votre compte.</p><button type="button" class="primary-btn compact-btn" data-library-login><i class="fa-solid fa-right-to-bracket"></i> Se connecter</button></div>';
    } else renderFavoriteLibraryItems(await resolveFavoriteItems());
    refreshFavoriteButtons();
    await refreshOfflineDocumentButtons();
    updateLibraryNetworkState();
}

async function openPersonalLibrary(tab = 'favorites') {
    personalLibraryTab = tab === 'offline' ? 'offline' : 'favorites';
    navigateToSection('library');
    await renderPersonalLibrary();
}

function updateLibraryNetworkState() {
    const online = navigator.onLine !== false;
    const card = document.getElementById('library-network-card');
    const status = document.getElementById('library-network-status');
    const detail = document.getElementById('library-network-detail');
    if (card) { card.classList.toggle('is-online', online); card.classList.toggle('is-offline', !online); const icon = card.querySelector('i'); if (icon) icon.className = `fa-solid ${online ? 'fa-wifi' : 'fa-plane-up'}`; }
    if (status) status.textContent = online ? 'En ligne' : 'Hors connexion';
    if (detail) detail.textContent = online ? 'Les ressources peuvent être synchronisées.' : 'Les fichiers enregistrés restent accessibles.';
}

/* Effets de survol et progression de page. */
let siteScrollProgressFrame = 0;

function ensureSiteScrollProgress() {
    let bar = document.getElementById('site-scroll-progress');
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = 'site-scroll-progress';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
    return bar;
}

function updateSiteScrollProgress() {
    siteScrollProgressFrame = 0;
    const bar = ensureSiteScrollProgress();
    const root = document.documentElement;
    const maxScroll = Math.max(1, root.scrollHeight - root.clientHeight);
    const ratio = Math.min(1, Math.max(0, (window.scrollY || root.scrollTop || 0) / maxScroll));
    const backToTop = document.getElementById('site-back-to-top');
    if (backToTop) backToTop.hidden = window.scrollY < 600;
    bar.style.transform = `scaleX(${ratio})`;
}

function scheduleSiteScrollProgress() {
    if (siteScrollProgressFrame) return;
    siteScrollProgressFrame = requestAnimationFrame(updateSiteScrollProgress);
}

function initInteractiveSurfaceEffects() {
    if (!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;

    const selector = [
        '.stat-card', '.service-card', '.project-card', '.info-block',
        '.personal-library-item', '.notification-center-item',
        '.forum-category-card', '.forum-topic-card', '.forum-topic-row',
        '.community-member-card', '.forum-directory-member'
    ].join(',');

    let spotlightFrame = 0;
    let spotlightPoint = null;
    document.addEventListener('pointermove', event => {
        if (motionReduced || event.pointerType === 'touch') return;
        const card = event.target.closest?.(selector);
        spotlightPoint = card ? { card, x: event.clientX, y: event.clientY } : null;
        if (spotlightFrame) return;
        spotlightFrame = requestAnimationFrame(() => {
            spotlightFrame = 0;
            if (!spotlightPoint || motionReduced) return;
            const { card, x: clientX, y: clientY } = spotlightPoint;
            if (!card.matches(':hover')) return;
            const rect = card.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const x = ((clientX - rect.left) / rect.width) * 100;
            const y = ((clientY - rect.top) / rect.height) * 100;
            card.style.setProperty('--spot-x', `${Math.max(0, Math.min(100, x)).toFixed(1)}%`);
            card.style.setProperty('--spot-y', `${Math.max(0, Math.min(100, y)).toFixed(1)}%`);
            card.classList.add('ui-spotlight-active');
        });
    }, { passive: true });

    document.addEventListener('pointerout', event => {
        const card = event.target.closest?.(selector);
        if (!card || card.contains(event.relatedTarget)) return;
        card.classList.remove('ui-spotlight-active');
    }, { passive: true });
}

function initSiteVisualPolish() {
    ensureSiteScrollProgress();
    updateSiteScrollProgress();
    window.addEventListener('scroll', scheduleSiteScrollProgress, { passive: true });
    window.addEventListener('resize', scheduleSiteScrollProgress, { passive: true });
    initInteractiveSurfaceEffects();
}

/* Installation de la PWA */
async function registerSitePwa() {
    if (!('serviceWorker' in navigator)) { updatePwaInstallUi('unsupported'); return; }
    try {
        await navigator.serviceWorker.register('./service-worker.js', { scope: './' });
        await navigator.serviceWorker.ready;
        updatePwaInstallUi();
    } catch (error) {
        console.warn('Service Worker :', error);
        updatePwaInstallUi('unsupported');
    }
}

function isStandalonePwa() {
    return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function isIosPwaDevice() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function pwaInstallNoticeRecentlyDismissed() {
    const dismissedAt = Number(localStorage.getItem(PWA_INSTALL_NOTICE_DISMISS_KEY) || 0);
    return dismissedAt > 0 && Date.now() - dismissedAt < PWA_INSTALL_NOTICE_COOLDOWN;
}

function clearPwaInstallNoticeTimer() {
    if (!pwaInstallNoticeTimer) return;
    window.clearTimeout(pwaInstallNoticeTimer);
    pwaInstallNoticeTimer = null;
}

function hidePwaInstallNotice(remember = false) {
    clearPwaInstallNoticeTimer();
    if (remember) localStorage.setItem(PWA_INSTALL_NOTICE_DISMISS_KEY, String(Date.now()));
    const notice = document.getElementById('pwa-install-notice');
    if (!notice) return;
    notice.classList.remove('show');
    window.setTimeout(() => {
        if (!notice.classList.contains('show')) notice.hidden = true;
    }, motionReduced ? 0 : 240);
}

function showPwaInstallNotice(force = false) {
    if (isStandalonePwa()) return;
    if (!force && !deferredPwaInstallPrompt && !isIosPwaDevice()) return;
    if (!force && pwaInstallNoticeRecentlyDismissed()) return;
    const notice = document.getElementById('pwa-install-notice');
    if (!notice) return;
    notice.hidden = false;
    requestAnimationFrame(() => notice.classList.add('show'));
}

function schedulePwaInstallNotice(delay = 1300) {
    clearPwaInstallNoticeTimer();
    if (isStandalonePwa() || pwaInstallNoticeRecentlyDismissed()) return;
    pwaInstallNoticeTimer = window.setTimeout(() => {
        pwaInstallNoticeTimer = null;
        showPwaInstallNotice();
    }, motionReduced ? 250 : delay);
}

function updatePwaInstallUi(forcedState = '') {
    const footerButton = document.getElementById('pwa-footer-install-btn');
    const footerStatus = document.getElementById('pwa-footer-install-status');
    const noticeButton = document.getElementById('pwa-install-notice-btn');
    const noticeText = document.getElementById('pwa-install-notice-text');
    const ios = isIosPwaDevice();

    if (isStandalonePwa()) {
        if (footerButton) footerButton.hidden = true;
        hidePwaInstallNotice(false);
        return;
    }

    const nativeInstallAvailable = Boolean(deferredPwaInstallPrompt);
    const manualIosInstall = ios;

    // Garde le bouton disponible quand l’installation native n’est pas proposée.
    if (footerButton) {
        footerButton.hidden = false;
        footerButton.classList.toggle('ios-install', manualIosInstall && !nativeInstallAvailable);
    }

    if (footerStatus) {
        footerStatus.textContent = nativeInstallAvailable
            ? 'Accès rapide, plein écran et ressources hors connexion'
            : manualIosInstall
                ? 'Ajouter à l’écran d’accueil sur iPhone / iPad'
                : 'Installer depuis le navigateur';
    }

    if (noticeButton) {
        noticeButton.innerHTML = nativeInstallAvailable
            ? '<i class="fa-solid fa-download"></i> Installer maintenant'
            : '<i class="fa-solid fa-share-nodes"></i> Voir comment';
    }

    if (noticeText) {
        noticeText.textContent = nativeInstallAvailable
            ? 'Installez l’application pour un accès plus rapide, un affichage plein écran et vos ressources enregistrées hors connexion.'
            : manualIosInstall
                ? 'Sur iPhone ou iPad : touchez Partager, puis « Ajouter à l’écran d’accueil ». Le bouton disparaît lorsque vous ouvrez le site depuis l’application installée.'
                : 'Si la fenêtre d’installation ne s’ouvre pas automatiquement, utilisez l’icône d’installation dans la barre d’adresse ou le menu de votre navigateur, puis choisissez « Installer l’application ».';
    }

    if (forcedState === 'unsupported') hidePwaInstallNotice(false);
}

async function installSitePwa() {
    if (isStandalonePwa()) {
        updatePwaInstallUi();
        return;
    }

    if (deferredPwaInstallPrompt) {
        const prompt = deferredPwaInstallPrompt;
        deferredPwaInstallPrompt = null;
        hidePwaInstallNotice(false);
        prompt.prompt();
        let choice = null;
        try { choice = await prompt.userChoice; } catch {}
        if (choice?.outcome === 'dismissed') localStorage.setItem(PWA_INSTALL_NOTICE_DISMISS_KEY, String(Date.now()));
        updatePwaInstallUi();
        return;
    }

    if (isIosPwaDevice()) {
        showPwaInstallNotice(true);
        showToast('Sur iPhone/iPad : Partager → Ajouter à l’écran d’accueil.');
        return;
    }

    // Repli pour les navigateurs sans beforeinstallprompt.
    showPwaInstallNotice(true);
    showToast('Utilisez l’icône d’installation dans la barre d’adresse ou le menu du navigateur.');
}

window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredPwaInstallPrompt = event;
    updatePwaInstallUi();
    schedulePwaInstallNotice();
});

window.addEventListener('appinstalled', () => {
    deferredPwaInstallPrompt = null;
    localStorage.removeItem(PWA_INSTALL_NOTICE_DISMISS_KEY);
    updatePwaInstallUi();
    hidePwaInstallNotice(false);
    showToast('Application installée.');
});

window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', updatePwaInstallUi);
window.addEventListener('pageshow', () => updatePwaInstallUi());
window.addEventListener('online', updateLibraryNetworkState);
window.addEventListener('offline', updateLibraryNetworkState);

window.siteFavoriteButtonMarkup = siteFavoriteButtonMarkup;
window.refreshSiteFavorites = loadSiteFavorites;
window.refreshFavoriteButtons = refreshFavoriteButtons;
window.openPersonalLibrary = openPersonalLibrary;
window.onSiteAccountChanged = async () => {
    await loadSiteFavorites();
    await refreshOfflineDocumentButtons();
    if (document.getElementById('library')?.classList.contains('active')) await renderPersonalLibrary();
};

function setInfoSubscriptionButton(channel, user, subscribed = false) {
    const button = document.querySelector(`[data-info-subscribe="${channel}"]`);
    if (!button) return;
    const icon = button.querySelector('i');
    const label = button.querySelector('span');
    button.classList.toggle('active', Boolean(user && subscribed));
    button.dataset.subscribed = user && subscribed ? '1' : '0';

    if (!user) {
        if (icon) icon.className = 'fa-regular fa-bell';
        if (label) label.textContent = "S'abonner";
        button.dataset.tooltip = 'Connectez-vous pour recevoir les nouvelles informations';
        return;
    }

    if (icon) icon.className = subscribed ? 'fa-solid fa-bell' : 'fa-regular fa-bell';
    if (label) label.textContent = subscribed ? 'Abonné' : "S'abonner";
    button.dataset.tooltip = subscribed ? `Abonnement actif — ${infoSectionLabel(channel)}` : `Recevoir les nouvelles informations — ${infoSectionLabel(channel)}`;
}

async function refreshInfoSubscriptionButtons() {
    const user = await getCurrentSiteUser();
    if (!user) {
        setInfoSubscriptionButton('studies', null, false);
        setInfoSubscriptionButton('projects', null, false);
        return;
    }

    const { data, error } = await supabaseClient
        .from('site_info_subscriptions')
        .select('section')
        .eq('user_id', user.id);

    if (error) {
        console.warn('Abonnements aux informations indisponibles :', error);
        setInfoSubscriptionButton('studies', user, false);
        setInfoSubscriptionButton('projects', user, false);
        return;
    }

    const sections = new Set((data || []).map(row => row.section));
    setInfoSubscriptionButton('studies', user, sections.has('studies'));
    setInfoSubscriptionButton('projects', user, sections.has('projects'));
}

async function toggleInfoSubscription(channel) {
    if (!['studies', 'projects'].includes(channel)) return;
    const user = await getCurrentSiteUser();
    if (!user) {
        if (typeof window.openAccountModal === 'function') window.openAccountModal('login');
        else showToast('Connectez-vous pour vous abonner.');
        return;
    }

    const button = document.querySelector(`[data-info-subscribe="${channel}"]`);
    const subscribed = button?.dataset.subscribed === '1';
    if (button) button.disabled = true;

    try {
        const query = subscribed
            ? supabaseClient.from('site_info_subscriptions').delete().eq('user_id', user.id).eq('section', channel)
            : supabaseClient.from('site_info_subscriptions').insert({ user_id: user.id, section: channel });
        const { error } = await query;
        if (error) throw error;
        setInfoSubscriptionButton(channel, user, !subscribed);
        showToast(!subscribed
            ? `Abonnement activé pour les informations ${channel === 'projects' ? 'des projets' : "d'études"}.`
            : 'Abonnement retiré.');
    } catch (error) {
        console.error(error);
        showToast(error.message || "Impossible de modifier l'abonnement.");
    } finally {
        if (button) button.disabled = false;
    }
}

async function setInfoSubscriptionPreference(channel, enabled) {
    if (!['studies', 'projects'].includes(channel)) return false;
    const user = await getCurrentSiteUser();
    if (!user) return false;
    const { data: current, error: readError } = await supabaseClient.from('site_info_subscriptions')
        .select('section').eq('user_id', user.id).eq('section', channel).maybeSingle();
    if (readError) throw readError;
    const subscribed = Boolean(current);
    if (Boolean(enabled) === subscribed) return subscribed;
    const query = enabled
        ? supabaseClient.from('site_info_subscriptions').insert({ user_id: user.id, section: channel })
        : supabaseClient.from('site_info_subscriptions').delete().eq('user_id', user.id).eq('section', channel);
    const { error } = await query;
    if (error) throw error;
    await refreshInfoSubscriptionButtons();
    return Boolean(enabled);
}
window.setInfoSubscriptionPreference = setInfoSubscriptionPreference;
window.refreshInfoSubscriptionButtons = refreshInfoSubscriptionButtons;

document.querySelectorAll('[data-project-page-tab]').forEach(button => {
    button.addEventListener('click', () => switchProjectPageTab(button.dataset.projectPageTab));
    button.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const tabs = [...document.querySelectorAll('[data-project-page-tab]')];
        const index = tabs.indexOf(button);
        const target = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1]
            : tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
        switchProjectPageTab(target.dataset.projectPageTab);
        target.focus({ preventScroll: true });
    });
});
document.querySelectorAll('[data-info-subscribe]').forEach(button => {
    button.addEventListener('click', () => toggleInfoSubscription(button.dataset.infoSubscribe));
});

window.switchProjectPageTab = switchProjectPageTab;
window.refreshInfoSubscriptionButtons = refreshInfoSubscriptionButtons;

/* Cours */
function renderSubjects() {
    const subjectList = document.getElementById('subject-list');
    if (!subjectList) return;

    subjectList.innerHTML = myCourses.map((subject, index) => `
        <div class="site-subject-row">
            <button class="subject-btn ${index === currentSubjectIndex ? 'active' : ''}" type="button" data-site-subject="${escapeHtmlAttribute(subject.id)}" onclick="selectSubject(${index}, 'lessons', currentExerciseTab, true)">
                <i class="${escapeHtmlAttribute(subject.icon)}"></i><span>${escapeHtmlAttribute(subject.name)}</span>
            </button>
        </div>
    `).join('');

    const label = document.getElementById('subject-total-label');
    if (label) label.textContent = `${myCourses.length} matière${myCourses.length > 1 ? 's' : ''}`;

    if (!myCourses.length) {
        const title = document.getElementById('current-subject-title');
        if (title) title.textContent = publicContentLoadError ? 'Bibliothèque temporairement indisponible' : 'Aucune matière publiée';
        ['lessons-list', 'exercise-statements-list', 'exercise-corrections-list', 'sheets-list'].forEach(id => {
            const list = document.getElementById(id);
            if (list) list.innerHTML = '<li class="list-empty">Aucun document</li>';
        });
        ['lessons', 'exercises', 'sheets'].forEach(key => {
            const count = document.getElementById(`count-${key}`);
            if (count) count.textContent = '0';
        });
        ['exercise-statements', 'exercise-corrections'].forEach(key => {
            const count = document.getElementById(`count-${key}`);
            if (count) count.textContent = '0';
        });
        closePdf();
        return;
    }

    currentSubjectIndex = Math.min(currentSubjectIndex, myCourses.length - 1);
    selectSubject(currentSubjectIndex, currentSubjectTab, currentExerciseTab);
}

function createDocumentList(items, emptyLabel, viewer = 'course') {
    if (!items.length) return `<li class="list-empty">${emptyLabel}</li>`;

    return items.map(item => {
        const documentId = escapeHtmlAttribute(item._dbId || '');
        const title = escapeHtmlAttribute(item.title);
        const url = escapeHtmlAttribute(item.url);
        const storagePath = escapeHtmlAttribute(item.storagePath || '');
        const fileName = escapeHtmlAttribute(item.fileName || studyDocumentDownloadName(item));
        const deepLink = escapeHtmlAttribute(buildSiteDeepLink('document', item._dbId));
        return `
        <li class="study-document-row">
            <a class="pdf-item" href="${deepLink}" data-tooltip="Prévisualiser le document · clic molette : nouvel onglet" data-tooltip-placement="bottom" data-viewer="${viewer}" data-document-id="${documentId}" data-title="${title}" data-url="${url}" data-storage-path="${storagePath}">
                <span><i class="fa-regular fa-file-lines"></i>${title}</span>
                <i class="fa-solid fa-eye" aria-hidden="true"></i>
            </a>
            <div class="study-document-actions">
                ${siteFavoriteButtonMarkup('document', item._dbId, 'Ajouter aux favoris', 'study-document-action')}
                <button class="study-document-action" type="button" data-study-download-id="${documentId}" data-tooltip="Télécharger le fichier" aria-label="Télécharger le fichier"><i class="fa-solid fa-download"></i></button>
                <button class="study-document-action offline-document-btn" type="button" data-offline-document-id="${documentId}" data-offline-title="${title}" data-offline-url="${url}" data-offline-storage-path="${storagePath}" data-offline-file-name="${fileName}" data-offline-viewer="${viewer}" data-tooltip="Rendre disponible hors connexion" aria-label="Rendre disponible hors connexion"><i class="fa-solid fa-cloud-arrow-down"></i></button>
            </div>
        </li>`;
    }).join('');
}

document.addEventListener('click', async event => {
    const documentButton = event.target.closest('.pdf-item[data-document-id]');
    if (!documentButton || !isPlainPrimaryActivation(event)) return;
    event.preventDefault();
    const item = findStudyDocumentById(documentButton.dataset.documentId);
    if (!item) return showToast('Document introuvable.');
    await openStudyDocument(item, documentButton.dataset.viewer === 'resource' ? 'resource' : 'course');
});

function selectSubject(index, preferredTab = 'lessons', preferredExerciseTab = currentExerciseTab, scrollOnMobile = false) {
    if (!myCourses[index]) return;

    if (preferredTab === 'exercise_statements' || preferredTab === 'exercise_corrections' || preferredTab === 'exercises') {
        preferredExerciseTab = preferredTab === 'exercise_corrections' ? 'exercise_corrections' : 'exercise_statements';
        preferredTab = 'exercises';
    }

    currentSubjectIndex = index;
    currentSubjectTab = preferredTab;
    currentExerciseTab = preferredExerciseTab;
    const subject = myCourses[index];

    document.querySelectorAll('.subject-btn').forEach((btn, idx) => {
        btn.classList.toggle('active', idx === index);
    });

    const title = document.getElementById('current-subject-title');
    if (title) title.textContent = subject.name;

    const lessonsList = document.getElementById('lessons-list');
    const statementsList = document.getElementById('exercise-statements-list');
    const correctionsList = document.getElementById('exercise-corrections-list');
    const sheetsList = document.getElementById('sheets-list');

    if (lessonsList) lessonsList.innerHTML = createDocumentList(subject.lessons, 'Aucun cours enregistré');
    if (statementsList) statementsList.innerHTML = createDocumentList(subject.exercise_statements, 'Aucun énoncé enregistré');
    if (correctionsList) correctionsList.innerHTML = createDocumentList(subject.exercise_corrections, 'Aucune correction enregistrée');
    if (sheetsList) sheetsList.innerHTML = createDocumentList(subject.sheets, 'Aucune fiche enregistrée');

    const exerciseCount = subject.exercise_statements.length + subject.exercise_corrections.length;
    const counts = {
        lessons: subject.lessons.length,
        exercises: exerciseCount,
        sheets: subject.sheets.length,
        'exercise-statements': subject.exercise_statements.length,
        'exercise-corrections': subject.exercise_corrections.length
    };
    Object.entries(counts).forEach(([key, value]) => {
        const element = document.getElementById(`count-${key}`);
        if (element) element.textContent = value;
    });

    closePdf();
    switchSubjectTab(preferredTab);
    if (preferredTab === 'exercises') switchExerciseTab(preferredExerciseTab);
    refreshFavoriteButtons();
    refreshOfflineDocumentButtons();

    if (scrollOnMobile && window.matchMedia?.('(max-width: 880px)').matches) {
        const panel = document.querySelector('#courses-content .course-content-panel');
        if (panel) {
            requestAnimationFrame(() => requestAnimationFrame(() => {
                const navHeight = document.querySelector('.site-nav')?.getBoundingClientRect().height || 66;
                const top = panel.getBoundingClientRect().top + window.scrollY - navHeight - 12;
                window.scrollTo({ top: Math.max(0, top), behavior: motionReduced ? 'auto' : 'smooth' });
                if (!motionReduced) {
                    panel.classList.remove('mobile-subject-focus');
                    void panel.offsetWidth;
                    panel.classList.add('mobile-subject-focus');
                    window.setTimeout(() => panel.classList.remove('mobile-subject-focus'), 850);
                }
            }));
        }
    }
}

function renderGlobalResources() {
    const list = document.getElementById('global-resources-list');
    const count = document.getElementById('global-resources-count');
    if (count) count.textContent = String(globalResources.length);
    if (list) list.innerHTML = createDocumentList(globalResources, 'Aucune ressource générale publiée pour le moment.', 'resource');
    refreshFavoriteButtons();
    refreshOfflineDocumentButtons();
}

function switchMainCourseTab(tabId) {
    const tabs = {
        'courses-content': { panel: document.getElementById('courses-content'), btn: document.getElementById('btn-tab-courses') },
        'global-resources-content': { panel: document.getElementById('global-resources-content'), btn: document.getElementById('btn-tab-global-resources') },
        'global-info-content': { panel: document.getElementById('global-info-content'), btn: document.getElementById('btn-tab-global-info') }
    };
    if (!tabs[tabId]) tabId = 'courses-content';

    Object.entries(tabs).forEach(([key, tab]) => {
        const active = key === tabId;
        if (tab.panel) tab.panel.hidden = !active;
        tab.btn?.classList.toggle('active', active);
    });

    if (tabId !== 'courses-content') closePdf();
    if (tabId !== 'global-resources-content') closeResourcePdf();
}

function switchSubjectTab(tabType) {
    const tabs = {
        lessons: { panel: document.getElementById('subject-tab-lessons'), btn: document.getElementById('btn-tab-lessons') },
        exercises: { panel: document.getElementById('subject-tab-exercises'), btn: document.getElementById('btn-tab-exercises') },
        sheets: { panel: document.getElementById('subject-tab-sheets'), btn: document.getElementById('btn-tab-sheets') }
    };

    if (tabType === 'exercise_statements' || tabType === 'exercise_corrections') {
        currentExerciseTab = tabType;
        tabType = 'exercises';
    }
    if (!tabs[tabType]) tabType = 'lessons';
    currentSubjectTab = tabType;

    Object.entries(tabs).forEach(([key, tab]) => {
        const active = key === tabType;
        if (tab.panel) tab.panel.hidden = !active;
        tab.btn?.classList.toggle('active', active);
    });

    if (tabType === 'exercises') switchExerciseTab(currentExerciseTab);
}

function switchExerciseTab(tabType = 'exercise_statements') {
    const tabs = {
        exercise_statements: { panel: document.getElementById('exercise-panel-statements'), btn: document.getElementById('btn-exercise-statements') },
        exercise_corrections: { panel: document.getElementById('exercise-panel-corrections'), btn: document.getElementById('btn-exercise-corrections') }
    };
    if (!tabs[tabType]) tabType = 'exercise_statements';
    currentExerciseTab = tabType;
    Object.entries(tabs).forEach(([key, tab]) => {
        const active = key === tabType;
        if (tab.panel) tab.panel.hidden = !active;
        tab.btn?.classList.toggle('active', active);
    });
    closePdf();
}

/* Recherche dans les cours */
const courseTypeLabels = {
    lessons: 'Cours',
    exercises: 'Énoncé',
    exercise_statements: 'Énoncé',
    exercise_corrections: 'Correction',
    sheets: 'Fiche',
    resources: 'Ressource générale'
};

const courseTypeIcons = {
    lessons: 'fa-solid fa-book-open',
    exercises: 'fa-solid fa-file-pen',
    exercise_statements: 'fa-solid fa-file-pen',
    exercise_corrections: 'fa-solid fa-circle-check',
    sheets: 'fa-solid fa-file-lines',
    resources: 'fa-solid fa-box-archive'
};

function getCourseSearchEntries() {
    const entries = [];

    myCourses.forEach((subject, subjectIndex) => {
        entries.push({
            kind: 'subject',
            subjectIndex,
            subjectName: subject.name,
            title: subject.name,
            icon: subject.icon,
            searchable: normalizeText(subject.name)
        });

        ['lessons', 'exercise_statements', 'exercise_corrections', 'sheets'].forEach(type => {
            subject[type].forEach((item, itemIndex) => {
                entries.push({
                    kind: 'document',
                    subjectIndex,
                    subjectName: subject.name,
                    type,
                    itemIndex,
                    title: item.title,
                    url: item.url,
                    documentId: item._dbId,
                    icon: courseTypeIcons[type],
                    searchable: normalizeText(`${subject.name} ${item.title} ${courseTypeLabels[type]}`)
                });
            });
        });
    });

    globalResources.forEach((item, itemIndex) => {
        entries.push({
            kind: 'resource',
            subjectIndex: -1,
            subjectName: 'Ressources générales',
            type: 'resources',
            itemIndex,
            title: item.title,
            url: item.url,
            documentId: item._dbId,
            icon: courseTypeIcons.resources,
            searchable: normalizeText(`${item.title} ressource générale document transversal`)
        });
    });

    return entries;
}

let courseSearchEntries = getCourseSearchEntries();

function renderCourseSearchResults(query) {
    const results = document.getElementById('course-search-results');
    if (!results) return;

    const term = normalizeText(query);
    if (!term) {
        results.hidden = true;
        results.innerHTML = '';
        return;
    }

    const matches = courseSearchEntries.filter(entry => entry.searchable.includes(term)).slice(0, 18);
    results.hidden = false;

    if (!matches.length) {
        results.innerHTML = '<div class="search-empty">Aucune ressource trouvée.</div>';
        return;
    }

    results.innerHTML = matches.map(entry => {
        if (entry.kind === 'subject') {
            return `
                <button type="button" class="course-search-item" onclick="openCourseSearchResult(${entry.subjectIndex}, 'lessons', -1)">
                    <i class="${escapeHtmlAttribute(entry.icon)}"></i>
                    <span><strong>${escapeHtmlAttribute(entry.title)}</strong><small>Ouvrir la matière</small></span>
                    <span class="course-search-type">Matière</span>
                </button>
            `;
        }

        const deepLink = escapeHtmlAttribute(buildSiteDeepLink('document', entry.documentId));
        return `
            <a class="course-search-item" href="${deepLink}" data-course-search-document="1" data-subject-index="${entry.subjectIndex}" data-document-type="${escapeHtmlAttribute(entry.type)}" data-item-index="${entry.itemIndex}">
                <i class="${escapeHtmlAttribute(entry.icon)}"></i>
                <span><strong>${escapeHtmlAttribute(entry.title)}</strong><small>${escapeHtmlAttribute(entry.subjectName)}</small></span>
                <span class="course-search-type">${courseTypeLabels[entry.type]}</span>
            </a>
        `;
    }).join('');
}

function openCourseSearchResult(subjectIndex, type, itemIndex) {
    navigateToSection('courses');

    const searchInput = document.getElementById('course-search');
    const results = document.getElementById('course-search-results');
    if (searchInput) searchInput.value = '';
    if (results) {
        results.hidden = true;
        results.innerHTML = '';
    }

    if (type === 'resources') {
        switchMainCourseTab('global-resources-content');
        const item = globalResources[itemIndex];
        if (item) window.setTimeout(() => openStudyDocument(item, 'resource'), motionReduced ? 0 : 120);
        return;
    }

    const subject = myCourses[subjectIndex];
    if (!subject) return;
    switchMainCourseTab('courses-content');
    selectSubject(subjectIndex, type);

    if (itemIndex >= 0 && subject[type]?.[itemIndex]) {
        const item = subject[type][itemIndex];
        window.setTimeout(() => openStudyDocument(item, 'course'), motionReduced ? 0 : 120);
    }
}

const courseSearch = document.getElementById('course-search');
courseSearch?.addEventListener('input', event => renderCourseSearchResults(event.target.value));
courseSearch?.addEventListener('focus', event => renderCourseSearchResults(event.target.value));

document.addEventListener('click', event => {
    const resultLink = event.target.closest('.course-search-item[data-course-search-document]');
    if (!resultLink || !isPlainPrimaryActivation(event)) return;
    event.preventDefault();
    openCourseSearchResult(
        Number(resultLink.dataset.subjectIndex),
        resultLink.dataset.documentType || 'lessons',
        Number(resultLink.dataset.itemIndex)
    );
});

document.addEventListener('click', event => {
    const searchPanel = document.querySelector('.course-search-panel');
    if (searchPanel && !searchPanel.contains(event.target)) {
        const results = document.getElementById('course-search-results');
        if (results) results.hidden = true;
    }
});

/* Aperçu des documents joints aux informations */
function closeInfoDocumentPreview() {
    const modal = document.getElementById('info-document-modal');
    const frame = document.getElementById('info-document-frame');
    const image = document.getElementById('info-document-image');
    if (modal) modal.hidden = true;
    if (frame) { frame.src = ''; frame.hidden = true; }
    if (image) { image.src = ''; image.hidden = true; }
    document.body.classList.remove('info-document-modal-open');
}
function openInfoDocumentPreview(title, url) {
    if (!safeResourceUrl(url)) { showToast('Adresse de document invalide.'); return; }
    const modal = document.getElementById('info-document-modal');
    const frame = document.getElementById('info-document-frame');
    const image = document.getElementById('info-document-image');
    const fallback = document.getElementById('info-document-fallback');
    const label = document.getElementById('info-document-title');
    const external = document.getElementById('info-document-external');
    if (!modal || !frame || !image || !fallback) return;
    if (label) label.textContent = title || 'Document';
    if (external) external.href = url;
    frame.hidden = true; image.hidden = true; fallback.hidden = true;
    frame.src = ''; image.src = '';
    const clean = String(url).split('?')[0].toLowerCase();
    const ext = clean.includes('.') ? clean.split('.').pop() : '';
    if (['png','jpg','jpeg','gif','webp','svg'].includes(ext)) {
        window.openImageLightbox({ src: url, alt: title || 'Document' });
        return;
    } else if (ext === 'pdf') {
        window.sitePdfReader?.open({ title: title || 'Document', url });
        return;
    } else {
        fallback.hidden = false;
    }
    modal.hidden = false;
    document.body.classList.add('info-document-modal-open');
}

/* Visionneuse de documents */
function getDocumentViewer(prefix = '') {
    return {
        viewerContainer: document.getElementById(`${prefix}viewer-container`),
        pdfFrame: document.getElementById(`${prefix}pdf-frame`),
        imgViewer: document.getElementById(`${prefix}img-viewer`),
        odtViewer: document.getElementById(`${prefix}odt-viewer`),
        pdfFileName: document.getElementById(`${prefix}pdf-file-name`),
        pdfExternalLink: document.getElementById(`${prefix}pdf-external-link`),
        odtDownloadLink: document.getElementById(`${prefix}odt-download-link`)
    };
}

function openDocumentViewer(title, url, documentId = '', prefix = '', item = null) {
    const { viewerContainer, pdfFrame, imgViewer, odtViewer, pdfFileName, pdfExternalLink, odtDownloadLink } = getDocumentViewer(prefix);
    if (!viewerContainer || !pdfFrame || !imgViewer || !odtViewer) return;
    if (!safeResourceUrl(url)) {
        showToast('Adresse de document invalide.');
        return;
    }

    if (pdfFileName) pdfFileName.innerHTML = `<i class="fa-solid fa-file"></i> ${escapeHtmlAttribute(title)}`;
    if (pdfExternalLink) {
        pdfExternalLink.href = url;
        pdfExternalLink.dataset.documentId = String(documentId || '');
        pdfExternalLink.dataset.downloadName = studyDocumentDownloadName(item || { title, url });
        pdfExternalLink.innerHTML = '<i class="fa-solid fa-download"></i> Télécharger';
        pdfExternalLink.removeAttribute('target');
    }

    pdfFrame.hidden = true;
    imgViewer.hidden = true;
    odtViewer.hidden = true;
    pdfFrame.src = '';
    imgViewer.src = '';

    const cleanUrl = url.split('?')[0];
    const ext = cleanUrl.includes('.') ? cleanUrl.split('.').pop().toLowerCase() : '';

    if (ext === 'pdf') {
        window.sitePdfReader?.open({ title: title || 'Document', url, documentId, fileName: studyDocumentDownloadName(item || { title, url }) });
        return;
    }

    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) {
        window.openImageLightbox({ src: url, alt: title || 'Image' });
        return;
    } else {
        if (odtDownloadLink) {
            odtDownloadLink.href = url;
            odtDownloadLink.dataset.documentId = String(documentId || '');
            odtDownloadLink.dataset.downloadName = studyDocumentDownloadName(item || { title, url });
        }
        odtViewer.hidden = false;
    }

    viewerContainer.hidden = false;
    viewerContainer.scrollIntoView({ behavior: motionReduced ? 'auto' : 'smooth', block: 'nearest' });
}

function closeDocumentViewer(prefix = '') {
    const { viewerContainer, pdfFrame, imgViewer } = getDocumentViewer(prefix);
    if (viewerContainer) viewerContainer.hidden = true;
    if (pdfFrame) pdfFrame.src = '';
    if (imgViewer) imgViewer.src = '';
}

function openPdf(title, url, documentId = '', item = null) {
    if (!siteUniversityAccess.granted) { showToast('Vérifiez votre compte étudiant pour ouvrir cette ressource.'); return; }
    openDocumentViewer(title, url, documentId, '', item);
}
function closePdf() { closeDocumentViewer(''); }
function openResourcePdf(title, url, documentId = '', item = null) {
    if (!siteUniversityAccess.granted) { showToast('Vérifiez votre compte étudiant pour ouvrir cette ressource.'); return; }
    openDocumentViewer(title, url, documentId, 'resource-', item);
}
function closeResourcePdf() { closeDocumentViewer('resource-'); }

window.selectSubject = selectSubject;
window.switchMainCourseTab = switchMainCourseTab;
window.switchSubjectTab = switchSubjectTab;
window.switchExerciseTab = switchExerciseTab;
window.openCourseSearchResult = openCourseSearchResult;
window.openPdf = openPdf;
window.closePdf = closePdf;
window.openResourcePdf = openResourcePdf;
window.closeResourcePdf = closeResourcePdf;

/* Contacts et notifications */
async function copyToClipboard(text, message = 'Copié dans le presse-papiers !') {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
        } else {
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            document.body.appendChild(textarea);
            textarea.focus();
            textarea.select();
            document.execCommand('copy');
            textarea.remove();
        }
        showToast(message);
    } catch (error) {
        console.error('Erreur lors de la copie :', error);
        showToast('Impossible de copier automatiquement');
    }
}

function showToast(message) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    const label = toast.querySelector('span');
    if (label) label.textContent = message;
    toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('show'), 2400);
}
window.showToast = showToast;

window.copyToClipboard = copyToClipboard;

/* Profil */
function openProfileModal() {
    const modal = document.getElementById('profileModal');
    if (!modal) return;
    modal.classList.add('active');
    setBodyModalState();
    modal.querySelector('.modal-close-btn')?.focus();
}

function closeProfileModal(event) {
    if (event && !isRealModalBackdropClick(event)) return;
    document.getElementById('profileModal')?.classList.remove('active');
    setBodyModalState();
}

window.openProfileModal = openProfileModal;
window.closeProfileModal = closeProfileModal;

/* Statistiques */
function updateStats() {
    const lessonCount = myCourses.reduce((sum, subject) => sum + subject.lessons.length, 0);
    const statementCount = myCourses.reduce((sum, subject) => sum + subject.exercise_statements.length, 0);
    const correctionCount = myCourses.reduce((sum, subject) => sum + subject.exercise_corrections.length, 0);
    const exerciseCount = statementCount + correctionCount;
    const sheetCount = myCourses.reduce((sum, subject) => sum + subject.sheets.length, 0);
    const resourceCount = globalResources.length;
    const protectedDocumentCount = lessonCount + exerciseCount + sheetCount + resourceCount;
    const documentCount = siteUniversityAccess.granted ? protectedDocumentCount : (publicHomeStatus.studyDocumentCount ?? protectedDocumentCount);
    const projectCounts = myProjects.reduce((counts, project) => {
        const status = projectStatus(project);
        counts[status] = (counts[status] || 0) + 1;
        counts.total += 1;
        return counts;
    }, { total: 0, available: 0, development: 0, prototype: 0, archived: 0 });
    const availableCount = projectCounts.available;
    const developmentCount = projectCounts.development;
    const prototypeCount = projectCounts.prototype;
    const archivedCount = projectCounts.archived;

    const values = {
        'stat-projects': lastRemoteContentLoadAt > 0 ? projectCounts.total : '—',
        'stat-documents': siteUniversityAccess.granted || publicHomeStatus.studyDocumentCount !== null ? documentCount : '—',
        'study-subject-count': myCourses.length,
        'study-lesson-count': lessonCount,
        'study-exercise-count': exerciseCount,
        'study-statement-count': statementCount,
        'study-correction-count': correctionCount,
        'study-sheet-count': sheetCount,
        'study-resource-count': resourceCount
    };

    Object.entries(values).forEach(([id, value]) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    });

    const availableInline = document.getElementById('stat-available-inline');
    const developmentInline = document.getElementById('stat-development-inline');
    const prototypeInline = document.getElementById('stat-prototype-inline');
    const archivedInline = document.getElementById('stat-archived-inline');
    const prototypeBadge = document.getElementById('stat-prototype-badge');
    const archivedBadge = document.getElementById('stat-archived-badge');
    if (availableInline) availableInline.textContent = `${availableCount} disponible${availableCount === 1 ? '' : 's'}`;
    if (developmentInline) developmentInline.textContent = `${developmentCount} en développement`;
    if (prototypeInline) prototypeInline.textContent = `${prototypeCount} prototype${prototypeCount === 1 ? '' : 's'}`;
    if (archivedInline) archivedInline.textContent = `${archivedCount} archivé${archivedCount === 1 ? '' : 's'}`;
    if (prototypeBadge) prototypeBadge.hidden = prototypeCount === 0;
    if (archivedBadge) archivedBadge.hidden = archivedCount === 0;
    const details = document.querySelector('.project-stat-details');
    if (details) details.hidden = lastRemoteContentLoadAt === 0;
    renderServiceAvailabilityStat();
}

/* Texte rotatif du hero */
const rotatingMessages = [
    'Explorer de nouvelles idées',
    "Apprendre en créant",
    "Donner vie à des projets",
    'Expérimenter pour progresser'
];

function startRotatingText() {
    const current = document.getElementById('rotating-text');
    const next = document.getElementById('rotating-text-next');
    const shell = current?.closest('.rotating-text-shell');
    if (!current || !next || !shell) return;
    let index = 0;
    let animating = false;
    current.textContent = rotatingMessages[index];
    window.setInterval(() => {
        if (motionReduced || animating || document.hidden || !document.getElementById('about')?.classList.contains('active')) return;
        animating = true;
        const nextIndex = (index + 1) % rotatingMessages.length;
        next.textContent = rotatingMessages[nextIndex];
        shell.classList.add('changing');
        window.setTimeout(() => {
            index = nextIndex;
            current.textContent = rotatingMessages[index];
            shell.classList.remove('changing');
            next.textContent = '';
            animating = false;
        }, 360);
    }, 5200);
}

/* Personnalisation des couleurs */
const themePresets = {
    blue: { color: '#3b82f6', hover: '#2563eb' },
    indigo: { color: '#6366f1', hover: '#4f46e5' },
    violet: { color: '#8b5cf6', hover: '#7c3aed' },
    pink: { color: '#ec4899', hover: '#db2777' },
    red: { color: '#ef4444', hover: '#dc2626' },
    orange: { color: '#f97316', hover: '#ea580c' },
    amber: { color: '#eab308', hover: '#ca8a04' },
    green: { color: '#22c55e', hover: '#16a34a' },
    teal: { color: '#14b8a6', hover: '#0f766e' },
    cyan: { color: '#06b6d4', hover: '#0891b2' }
};

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function normalizeHexColor(value, fallback = '#3b82f6') {
    const raw = String(value || '').trim();
    const short = /^#([0-9a-f]{3})$/i.exec(raw);
    if (short) return `#${[...short[1]].map(char => char + char).join('')}`.toLowerCase();
    return /^#[0-9a-f]{6}$/i.test(raw) ? raw.toLowerCase() : fallback;
}

function hexToRgb(hex) {
    const value = normalizeHexColor(hex).slice(1);
    return {
        r: Number.parseInt(value.slice(0, 2), 16),
        g: Number.parseInt(value.slice(2, 4), 16),
        b: Number.parseInt(value.slice(4, 6), 16)
    };
}

function rgbToHex({ r, g, b }) {
    return `#${[r, g, b].map(value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('')}`;
}

function rgbToHsl({ r, g, b }) {
    const red = r / 255;
    const green = g / 255;
    const blue = b / 255;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    let h = 0;

    if (delta) {
        if (max === red) h = 60 * (((green - blue) / delta) % 6);
        else if (max === green) h = 60 * (((blue - red) / delta) + 2);
        else h = 60 * (((red - green) / delta) + 4);
    }

    const l = (max + min) / 2;
    const s = delta ? delta / (1 - Math.abs(2 * l - 1)) : 0;
    return { h: (h + 360) % 360, s: s * 100, l: l * 100 };
}

function hslToRgb({ h, s, l }) {
    const hue = ((h % 360) + 360) % 360;
    const saturation = clamp(s, 0, 100) / 100;
    const lightness = clamp(l, 0, 100) / 100;
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = lightness - chroma / 2;
    let rgb = [0, 0, 0];

    if (hue < 60) rgb = [chroma, x, 0];
    else if (hue < 120) rgb = [x, chroma, 0];
    else if (hue < 180) rgb = [0, chroma, x];
    else if (hue < 240) rgb = [0, x, chroma];
    else if (hue < 300) rgb = [x, 0, chroma];
    else rgb = [chroma, 0, x];

    return { r: (rgb[0] + m) * 255, g: (rgb[1] + m) * 255, b: (rgb[2] + m) * 255 };
}

function hslColor(hsl) {
    return rgbToHex(hslToRgb(hsl));
}

function buildAccentPalette(color, hover = '') {
    const primary = normalizeHexColor(color);
    const rgb = hexToRgb(primary);
    const hsl = rgbToHsl(rgb);
    const secondary = hslColor({ h: hsl.h + 34, s: hsl.s < 8 ? hsl.s : clamp(hsl.s + 4, 55, 92), l: clamp(hsl.l + 5, 48, 66) });
    const tertiary = hslColor({ h: hsl.h + 72, s: hsl.s < 8 ? hsl.s : clamp(hsl.s + 2, 55, 90), l: clamp(hsl.l + 7, 50, 68) });
    const light = hslColor({ h: hsl.h, s: clamp(hsl.s * .72, 0, 85), l: 76 });
    const pale = hslColor({ h: hsl.h, s: clamp(hsl.s * .55, 0, 78), l: 90 });
    const secondaryHsl = rgbToHsl(hexToRgb(secondary));
    const tertiaryHsl = rgbToHsl(hexToRgb(tertiary));

    // Décline la teinte sélectionnée jusque dans les surfaces sombres du site.
    // La saturation reste volontairement contenue pour conserver contraste et lisibilité.
    const darkSaturation = clamp(hsl.s * .24, 0, 27);
    const bg = hslColor({ h: hsl.h, s: darkSaturation, l: 6.4 });
    const bgMid = hslColor({ h: hsl.h, s: clamp(darkSaturation + 2, 0, 52), l: 9.8 });
    const bgHigh = hslColor({ h: hsl.h, s: clamp(darkSaturation + 4, 0, 54), l: 12.9 });
    const elevated = hslColor({ h: hsl.h, s: clamp(darkSaturation + 3, 0, 54), l: 11.8 });
    const strong = hslColor({ h: hsl.h, s: clamp(darkSaturation + 5, 0, 56), l: 15.2 });

    return {
        primary,
        hover: hover || hslColor({ h: hsl.h, s: hsl.s, l: clamp(hsl.l - 9, 30, 58) }),
        rgb,
        bg,
        bgRgb: hexToRgb(bg),
        bgMid,
        bgHigh,
        elevated,
        elevatedRgb: hexToRgb(elevated),
        strong,
        strongRgb: hexToRgb(strong),
        secondary,
        secondaryRgb: hexToRgb(secondary),
        tertiary,
        tertiaryRgb: hexToRgb(tertiary),
        light,
        pale,
        secondaryLight: hslColor({ h: secondaryHsl.h, s: secondaryHsl.s * .7, l: 78 }),
        secondaryPale: hslColor({ h: secondaryHsl.h, s: secondaryHsl.s * .55, l: 90 }),
        tertiaryLight: hslColor({ h: tertiaryHsl.h, s: tertiaryHsl.s * .7, l: 78 }),
        tertiaryPale: hslColor({ h: tertiaryHsl.h, s: tertiaryHsl.s * .55, l: 90 })
    };
}

function rgbValue({ r, g, b }) {
    return `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`;
}

function buildFallbackAvatarDataUri(accentColor) {
    const accent = normalizeHexColor(accentColor);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect width="256" height="256" rx="128" fill="#111b30"/><circle cx="128" cy="96" r="44" fill="${accent}" fill-opacity=".22"/><path d="M53 221c10-45 36-68 75-68s65 23 75 68" fill="${accent}" fill-opacity=".22"/><text x="128" y="140" text-anchor="middle" font-size="58" font-family="Arial,sans-serif" font-weight="700" fill="#e2e8f0">LC</text></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function updateThemeFallbackAvatars(accentColor) {
    const fallbackSrc = buildFallbackAvatarDataUri(accentColor);
    document.querySelectorAll('[data-theme-fallback-avatar]').forEach(img => {
        const source = img.getAttribute('src') || '';
        if (source.startsWith('data:image/svg+xml')) img.src = fallbackSrc;
    });
}

function applyTheme(name, persist = true, customColor = '') {
    const isCustom = name === 'custom';
    const savedCustom = localStorage.getItem('portfolio-custom-accent') || '#3b82f6';
    const themeName = isCustom ? 'custom' : (themePresets[name] ? name : 'blue');
    const base = isCustom
        ? { color: normalizeHexColor(customColor || savedCustom), hover: '' }
        : themePresets[themeName];
    const palette = buildAccentPalette(base.color, base.hover);
    particleAccentRgb = rgbValue(palette.rgb);
    const root = document.documentElement;

    const contrastColor = color => {
        const channels = Object.values(hexToRgb(color)).map(value => {
            const c = value / 255;
            return c <= .04045 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4);
        });
        const luminance = .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
        return (luminance + .05) / .055 > 1.05 / (luminance + .05) ? '#081018' : '#ffffff';
    };
    root.style.setProperty('--accent-contrast', contrastColor(palette.primary));
    root.style.setProperty('--accent-hover-contrast', contrastColor(palette.hover));
    root.style.setProperty('--accent-color', palette.primary);
    root.style.setProperty('--accent-hover', palette.hover);
    root.style.setProperty('--accent-rgb', rgbValue(palette.rgb));
    root.style.setProperty('--accent-soft', `rgba(${rgbValue(palette.rgb)}, 0.14)`);
    root.style.setProperty('--accent-secondary', palette.secondary);
    root.style.setProperty('--accent-secondary-rgb', rgbValue(palette.secondaryRgb));
    root.style.setProperty('--accent-tertiary', palette.tertiary);
    root.style.setProperty('--accent-tertiary-rgb', rgbValue(palette.tertiaryRgb));
    root.style.setProperty('--accent-light', palette.light);
    root.style.setProperty('--accent-pale', palette.pale);
    root.style.setProperty('--accent-secondary-light', palette.secondaryLight);
    root.style.setProperty('--accent-secondary-pale', palette.secondaryPale);
    root.style.setProperty('--accent-tertiary-light', palette.tertiaryLight);
    root.style.setProperty('--accent-tertiary-pale', palette.tertiaryPale);

    // Le thème colore désormais aussi le fond, les panneaux et les bordures.
    root.style.setProperty('--accent', palette.primary);
    root.style.setProperty('--bg-color', palette.bg);
    root.style.setProperty('--bg-elevated', palette.elevated);
    root.style.setProperty('--theme-bg-rgb', rgbValue(palette.bgRgb));
    root.style.setProperty('--theme-elevated-rgb', rgbValue(palette.elevatedRgb));
    root.style.setProperty('--theme-strong-rgb', rgbValue(palette.strongRgb));
    root.style.setProperty('--theme-bg-mid', palette.bgMid);
    root.style.setProperty('--theme-bg-high', palette.bgHigh);
    root.style.setProperty('--glass-bg', `rgba(${rgbValue(palette.elevatedRgb)}, 0.78)`);
    root.style.setProperty('--glass-strong', `rgba(${rgbValue(palette.strongRgb)}, 0.95)`);
    root.style.setProperty('--glass-border', `rgba(${rgbValue(hexToRgb(palette.light))}, 0.16)`);
    root.style.setProperty('--card-bg', `rgba(${rgbValue(palette.rgb)}, 0.065)`);
    root.style.setProperty('--panel-bg', palette.bgHigh);
    root.style.setProperty('--panel-bg-strong', palette.elevated);
    root.style.setProperty('--input-bg', `rgba(${rgbValue(palette.elevatedRgb)}, 0.8)`);
    root.style.setProperty('--input-bg-strong', `rgba(${rgbValue(palette.strongRgb)}, 0.94)`);
    root.style.setProperty('--surface-accent', `rgba(${rgbValue(palette.rgb)}, 0.08)`);
    root.style.setProperty('--shadow-card', `0 12px 30px rgba(0, 0, 0, 0.18), 0 16px 48px rgba(${rgbValue(palette.rgb)}, 0.065)`);
    root.style.setProperty('--shadow-lg', `0 24px 70px rgba(0, 0, 0, 0.30), 0 22px 72px rgba(${rgbValue(palette.rgb)}, 0.07)`);
    root.dataset.accentTheme = themeName;

    document.querySelectorAll('.theme-swatch').forEach(swatch => {
        swatch.classList.toggle('active', swatch.dataset.theme === themeName);
        swatch.setAttribute('aria-pressed', String(swatch.dataset.theme === themeName));
    });

    const customPicker = document.getElementById('custom-theme-color');
    if (customPicker) customPicker.value = palette.primary;

    updateThemeFallbackAvatars(palette.primary);
    const browserTheme = document.querySelector('meta[name="theme-color"]');
    if (browserTheme) {
        const baseHsl = rgbToHsl(palette.rgb);
        browserTheme.content = hslColor({ h: baseHsl.h, s: clamp(baseHsl.s * .55, 30, 70), l: 11 });
    }

    if (persist) {
        localStorage.setItem('portfolio-accent-theme', themeName);
        if (isCustom) localStorage.setItem('portfolio-custom-accent', palette.primary);
    }
    if (motionReduced) drawStaticParticles();
}

const themePickerBtn = document.getElementById('theme-picker-btn');
const themePopover = document.getElementById('theme-popover');
const customThemeColor = document.getElementById('custom-theme-color');

themePickerBtn?.addEventListener('click', event => {
    event.stopPropagation();
    const open = themePopover?.classList.toggle('open') || false;
    themePickerBtn.setAttribute('aria-expanded', String(open));
});

document.querySelectorAll('.theme-swatch').forEach(swatch => {
    swatch.addEventListener('click', () => {
        applyTheme(swatch.dataset.theme);
        themePopover?.classList.remove('open');
        themePickerBtn?.setAttribute('aria-expanded', 'false');
        themePickerBtn?.focus({ preventScroll: true });
    });
});

customThemeColor?.addEventListener('input', () => applyTheme('custom', true, customThemeColor.value));
customThemeColor?.addEventListener('change', () => applyTheme('custom', true, customThemeColor.value));

document.addEventListener('click', event => {
    if (!event.target.closest('.theme-wrapper')) {
        themePopover?.classList.remove('open');
        themePickerBtn?.setAttribute('aria-expanded', 'false');
    }
});

/* Animations et accessibilité */
function setMotionReduced(reduced, persist = true) {
    motionReduced = Boolean(reduced);
    document.body.classList.toggle('reduce-motion', motionReduced);
    document.documentElement.dataset.motion = motionReduced ? 'reduced' : 'full';
    document.documentElement.style.scrollBehavior = motionReduced ? 'auto' : '';

    const button = document.getElementById('motion-toggle');
    if (button) {
        button.innerHTML = motionReduced
            ? '<i class="fa-solid fa-play"></i>'
            : '<i class="fa-solid fa-wand-magic-sparkles"></i>';
        button.dataset.tooltip = motionReduced ? 'Réactiver les animations' : 'Réduire les animations';
        button.setAttribute('aria-label', button.dataset.tooltip);
        button.setAttribute('aria-pressed', String(motionReduced));
    }

    if (persist) localStorage.setItem('portfolio-reduced-motion', motionReduced ? '1' : '0');

    if (motionReduced) {
        stopParticles();
        drawStaticParticles();
    } else {
        startParticles();
    }

    refreshRevealElements();
}

document.getElementById('motion-toggle')?.addEventListener('click', () => setMotionReduced(!motionReduced));
window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
    if (localStorage.getItem('portfolio-reduced-motion') === null) setMotionReduced(event.matches, false);
});

function initRevealObserver() {
    revealObserver?.disconnect();

    if (motionReduced || !('IntersectionObserver' in window)) {
        document.querySelectorAll('.reveal').forEach(el => el.classList.add('is-visible'));
        return;
    }

    revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('is-visible');
                revealObserver.unobserve(entry.target);
            }
        });
    }, { threshold: 0.08, rootMargin: '0px 0px -20px 0px' });

    document.querySelectorAll('.page-section.active .reveal').forEach(element => {
        if (!element.classList.contains('is-visible')) revealObserver.observe(element);
    });
}

function refreshRevealElements() {
    window.requestAnimationFrame(initRevealObserver);
}

/* Particules */
const canvas = document.getElementById('particles-canvas');
const ctx = canvas?.getContext('2d');
let particlesArray = [];
let particleAccentRgb = '59, 130, 246';
let particleLastFrame = 0;
const compactParticleMedia = window.matchMedia('(max-width: 880px), (pointer: coarse)');

class Particle {
    constructor() {
        this.reset(true);
    }

    reset(randomY = false) {
        this.x = Math.random() * window.innerWidth;
        this.y = randomY ? Math.random() * window.innerHeight : window.innerHeight + 5;
        this.size = Math.random() * 1.7 + 0.45;
        this.speedX = Math.random() * 0.45 - 0.225;
        this.speedY = Math.random() * 0.45 - 0.225;
    }

    update() {
        this.x += this.speedX;
        this.y += this.speedY;
        if (this.x > window.innerWidth + 10) this.x = -10;
        if (this.x < -10) this.x = window.innerWidth + 10;
        if (this.y > window.innerHeight + 10) this.y = -10;
        if (this.y < -10) this.y = window.innerHeight + 10;
    }

    draw() {
        if (!ctx) return;
        const rgb = particleAccentRgb;
        ctx.fillStyle = `rgba(${rgb}, 0.38)`;
        ctx.beginPath();
        ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
        ctx.fill();
    }
}

function resizeCanvas() {
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    initParticles();
    if (motionReduced) drawStaticParticles();
}

function initParticles() {
    if (!canvas) return;
    const area = window.innerWidth * window.innerHeight;
    const count = compactParticleMedia.matches ? 18 : Math.max(22, Math.min(55, Math.round(area / 27000)));
    particlesArray = Array.from({ length: count }, () => new Particle());
}

function drawConnections() {
    if (!ctx) return;
    const rgb = particleAccentRgb;

    for (let i = 0; i < particlesArray.length; i++) {
        for (let j = i + 1; j < particlesArray.length; j++) {
            const dx = particlesArray[i].x - particlesArray[j].x;
            const dy = particlesArray[i].y - particlesArray[j].y;
            const distanceSquared = dx * dx + dy * dy;

            if (distanceSquared < 9000) {
                const distance = Math.sqrt(distanceSquared);
                const alpha = Math.max(0, 0.13 - distance / 900);
                ctx.beginPath();
                ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
                ctx.lineWidth = 0.55;
                ctx.moveTo(particlesArray[i].x, particlesArray[i].y);
                ctx.lineTo(particlesArray[j].x, particlesArray[j].y);
                ctx.stroke();
            }
        }
    }
}

function drawStaticParticles() {
    if (!ctx || !canvas) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    particlesArray.forEach(particle => particle.draw());
}

function animateParticles(timestamp) {
    animationFrameId = null;
    if (!ctx || !canvas || motionReduced || document.hidden) return;
    if (timestamp - particleLastFrame < 1000 / 30) {
        animationFrameId = requestAnimationFrame(animateParticles);
        return;
    }
    particleLastFrame = timestamp;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    particlesArray.forEach(particle => {
        particle.update();
        particle.draw();
    });
    if (!compactParticleMedia.matches) drawConnections();
    animationFrameId = window.requestAnimationFrame(animateParticles);
}

function startParticles() {
    if (!ctx || motionReduced || document.hidden || animationFrameId !== null || document.body.classList.contains('modal-open') || document.body.classList.contains('image-lightbox-open')) return;
    animationFrameId = window.requestAnimationFrame(animateParticles);
}

function stopParticles() {
    if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
        animationFrameId = null;
    }
}

let canvasResizeFrame = 0;
window.addEventListener('resize', () => {
    if (canvasResizeFrame) return;
    canvasResizeFrame = requestAnimationFrame(() => {
        canvasResizeFrame = 0;
        resizeCanvas();
    });
}, { passive: true });
document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopParticles();
    else if (!motionReduced) startParticles();
});


/* Chargement des données Supabase */
function isSupabaseConfigured() {
    return Boolean(
        SUPABASE_CONFIG.url &&
        SUPABASE_CONFIG.publishableKey &&
        SUPABASE_CONFIG.adminEmail &&
        !SUPABASE_CONFIG.url.startsWith('VOTRE_') &&
        !SUPABASE_CONFIG.publishableKey.startsWith('VOTRE_') &&
        !SUPABASE_CONFIG.adminEmail.startsWith('VOTRE_')
    );
}

function initSupabaseClient() {
    if (!isSupabaseConfigured() || !window.supabase?.createClient) return false;
    if (!supabaseClient) {
        supabaseClient = window.supabase.createClient(
            SUPABASE_CONFIG.url,
            SUPABASE_CONFIG.publishableKey,
            {
                auth: {
                    persistSession: true,
                    autoRefreshToken: true,
                    detectSessionInUrl: true
                }
            }
        );
    }
    return true;
}

// API partagée avec les modules du forum et des comptes.
window.getSiteSupabase = () => {
    initSupabaseClient();
    return supabaseClient;
};

async function fetchContentTables({ publishedOnly = false, includeStudies = false } = {}) {
    if (!supabaseClient) throw new Error('Client Supabase indisponible.');

    let infosQuery = supabaseClient.from('info_blocks').select('*');
    let projectsQuery = supabaseClient.from('projects').select('*');
    if (publishedOnly) {
        infosQuery = infosQuery.eq('is_published', true);
        projectsQuery = projectsQuery.eq('is_published', true);
    }
    // Les informations de la section Études suivent la même barrière d'accès que les documents.
    // Sans accès universitaire, seule la section Projets est demandée au client.
    if (!includeStudies) infosQuery = infosQuery.eq('section', 'projects');

    const publicPromises = [
        infosQuery.order('sort_order').order('id'),
        projectsQuery.order('sort_order').order('name')
    ];
    const [infos, projects] = await Promise.all(publicPromises);
    const publicError = [infos, projects].find(result => result.error)?.error;
    if (publicError) throw publicError;

    let subjects = { data: [], error: null };
    let documents = { data: [], error: null };
    if (includeStudies) {
        let subjectsQuery = supabaseClient.from('subjects').select('*');
        let documentsQuery = supabaseClient.from('documents').select('*');
        if (publishedOnly) {
            subjectsQuery = subjectsQuery.eq('is_published', true);
            documentsQuery = documentsQuery.eq('is_published', true);
        }
        [subjects, documents] = await Promise.all([
            subjectsQuery.order('sort_order').order('name'),
            documentsQuery.order('sort_order').order('title')
        ]);
        const studyError = [subjects, documents].find(result => result.error)?.error;
        if (studyError) throw studyError;
    }

    return {
        subjects: subjects.data || [],
        documents: documents.data || [],
        infos: infos.data || [],
        projects: projects.data || []
    };
}

async function saveDbRecord(table, payload, id = null) {
    if (!supabaseClient) throw new Error('Client Supabase indisponible.');
    const result = id !== null && id !== undefined && id !== ''
        ? await supabaseClient.from(table).update(payload).eq('id', id)
        : await supabaseClient.from(table).insert(payload);
    if (result.error) throw result.error;
    return result.data;
}

async function deleteDbRecord(table, id) {
    if (!supabaseClient) throw new Error('Client Supabase indisponible.');
    const { error } = await supabaseClient.from(table).delete().eq('id', id);
    if (error) throw error;
}

function clearRuntimeContent() {
    myProjects = [];
    generalInfo = [];
    myCourses = [];
    globalResources = [];
}

function mapProjectRow(row) {
    return {
        _dbId: row.id,
        name: row.name || '',
        logoUrl: row.logo_url || '',
        logoStoragePath: row.logo_storage_path || '',
        icon: row.icon || 'fa-solid fa-laptop-code',
        category: row.category || 'application',
        status: row.status || '',
        tags: Array.isArray(row.tags) ? row.tags : [],
        description: row.description || '',
        features: Array.isArray(row.features) ? row.features : [],
        windowsUrl: row.app_url || '',
        androidUrl: row.android_url || '',
        macUrl: row.mac_url || '',
        prerequisites: projectPrerequisites(row),
        devUrl: row.dev_url || '',
        sortOrder: Number(row.sort_order || 0)
    };
}

function mapInfoRow(row) {
    return {
        _dbId: row.id,
        section: row.section === 'projects' ? 'projects' : 'studies',
        icon: row.icon || 'fa-solid fa-circle-info',
        title: row.title || '',
        text: row.text || '',
        imageUrl: row.image_url || '',
        imageStoragePath: row.image_storage_path || '',
        attachmentUrl: row.attachment_url || '',
        attachmentStoragePath: row.attachment_storage_path || '',
        attachmentName: row.attachment_name || '',
        attachmentMime: row.attachment_mime || '',
        publishAt: row.publish_at || '',
        sortOrder: Number(row.sort_order || 0),
        isPublished: row.is_published !== false,
        createdAt: row.created_at || '',
        publishedAt: row.first_published_at || row.publish_at || row.created_at || ''
    };
}

function mapStudyDocument(row) {
    return {
        _dbId: row.id,
        title: row.title || 'Document',
        // Pour un fichier géré par Supabase, l'URL publique historique n'est jamais utilisée.
        // Une URL signée courte durée est générée uniquement quand l'utilisateur ouvre/télécharge le fichier.
        url: row.storage_path ? '' : (row.url || ''),
        storagePath: row.storage_path || '',
        fileName: row.file_name || '',
        type: normalizeStudyDocumentType(row.type || 'lessons'),
        subjectId: row.subject_id || '',
        sortOrder: Number(row.sort_order || 0)
    };
}

function normalizeStudyDocumentType(type) {
    return type === 'exercises' ? 'exercise_statements' : type;
}

function buildCoursesFromRows(subjectRows, documentRows) {
    return subjectRows.map(subject => {
        const course = {
            _dbId: subject.id,
            id: subject.id,
            name: subject.name || subject.id,
            icon: subject.icon || 'fa-solid fa-book',
            sortOrder: Number(subject.sort_order || 0),
            lessons: [],
            exercise_statements: [],
            exercise_corrections: [],
            sheets: []
        };

        documentRows
            .filter(doc => doc.subject_id === subject.id && normalizeStudyDocumentType(doc.type) !== 'resources')
            .forEach(doc => {
                const type = normalizeStudyDocumentType(doc.type);
                const validType = ['lessons', 'exercise_statements', 'exercise_corrections', 'sheets'].includes(type) ? type : 'lessons';
                course[validType].push(mapStudyDocument(doc));
            });

        ['lessons', 'exercise_statements', 'exercise_corrections', 'sheets'].forEach(type => {
            course[type].sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title, 'fr'));
        });
        return course;
    });
}

function buildGlobalResources(documentRows) {
    return documentRows
        .filter(doc => normalizeStudyDocumentType(doc.type) === 'resources')
        .map(mapStudyDocument)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title, 'fr'));
}

async function loadPortfolioSettings() {
    if (!supabaseClient) return portfolioSettings;
    try {
        const { data, error } = await supabaseClient.from('portfolio_settings')
            .select('services_available,services_status_text,profile_image_url,profile_image_storage_path')
            .eq('id', 1)
            .maybeSingle();
        if (error) throw error;
        if (data) {
            portfolioSettings = {
                servicesAvailable: data.services_available !== false,
                servicesStatusText: String(data.services_status_text || '').trim() || (data.services_available === false ? 'Services indisponibles temporairement' : 'Services disponibles actuellement'),
                profileImageUrl: String(data.profile_image_url || '').trim(),
                profileImageStoragePath: String(data.profile_image_storage_path || '').trim()
            };
            applyPortfolioProfileImage();
        }
    } catch (error) {
        console.warn('Paramètres du portfolio indisponibles :', error?.message || error);
    }
    return portfolioSettings;
}

function renderServiceAvailabilityStat() {
    const card = document.getElementById('stat-services');
    const status = document.getElementById('stat-services-status');
    const note = document.getElementById('stat-services-note');
    const available = portfolioSettings.servicesAvailable !== false;
    if (card) {
        card.classList.toggle('is-available', available);
        card.classList.toggle('is-unavailable', !available);
    }
    if (status) status.textContent = available ? 'Services disponibles' : 'Services indisponibles';
    if (note) note.textContent = portfolioSettings.servicesStatusText || (available ? 'Services disponibles actuellement' : 'Services indisponibles temporairement');
}

async function processDueSiteInfoPublications() {
    if (!supabaseClient) return 0;
    try {
        const { data, error } = await supabaseClient.rpc('process_due_site_info_publications');
        if (error) {
            if (!String(error.message || '').includes('process_due_site_info_publications')) console.warn('Publications programmées :', error);
            return 0;
        }
        return Number(data || 0);
    } catch (error) {
        console.warn('Publications programmées :', error);
        return 0;
    }
}

async function refreshRemoteContentIfStale(maxAgeMs = 60000) {
    if (Date.now() - lastRemoteContentLoadAt < maxAgeMs) return false;
    const loaded = await loadRemoteContent();
    if (loaded) refreshDynamicContent();
    return loaded;
}

async function loadRemoteContent() {
    publicContentLoadError = null;
    const hasPreviousContent = myProjects.length > 0 || generalInfo.length > 0 || myCourses.length > 0 || globalResources.length > 0;

    if (!initSupabaseClient()) {
        if (!hasPreviousContent) clearRuntimeContent();
        publicContentLoadError = new Error('Supabase n’est pas configuré.');
        return false;
    }

    try {
        await processDueSiteInfoPublications();
        const content = await fetchContentTables({ publishedOnly: true, includeStudies: siteUniversityAccess.granted });
        myCourses = siteUniversityAccess.granted ? buildCoursesFromRows(content.subjects, content.documents) : [];
        globalResources = siteUniversityAccess.granted ? buildGlobalResources(content.documents) : [];
        protectedStudyContentLoaded = siteUniversityAccess.granted;
        generalInfo = content.infos.map(mapInfoRow);
        myProjects = content.projects.map(mapProjectRow);
        currentSubjectIndex = Math.min(currentSubjectIndex, Math.max(0, myCourses.length - 1));
        lastRemoteContentLoadAt = Date.now();
        return true;
    } catch (error) {
        console.error('Impossible de charger le contenu Supabase :', error);
        if (!hasPreviousContent) clearRuntimeContent();
        publicContentLoadError = error;
        return false;
    }
}

function refreshDynamicContent() {
    courseSearchEntries = getCourseSearchEntries();
    renderProjects();
    renderProjectInfo();
    renderGeneralInfo();
    renderSubjects();
    renderGlobalResources();
    updateStats();
    refreshInfoSubscriptionButtons().catch(console.warn);
}

/* Administration */
const adminModal = document.getElementById('adminModal');
const adminLoginView = document.getElementById('admin-login-view');
const adminDashboard = document.getElementById('admin-dashboard');

function setAdminStatus(message = '', type = '') {
    const element = document.getElementById('admin-operation-status');
    if (!element) return;
    element.textContent = message;
    element.className = `admin-operation-status ${type}`.trim();
}

function setAdminBusy(isBusy, message = '') {
    adminBusy = isBusy;
    if (isBusy) {
        document.querySelectorAll('#adminModal :is(button, input, select, textarea):enabled').forEach(element => {
            if (element.id === 'admin-close-btn') return;
            element.dataset.adminBusyDisabled = '';
            element.disabled = true;
        });
    } else {
        document.querySelectorAll('#adminModal [data-admin-busy-disabled]').forEach(element => {
            element.disabled = false;
            delete element.dataset.adminBusyDisabled;
        });
        syncAdminDocumentSubjectField();
    }
    if (message) setAdminStatus(message, 'working');
}

async function verifyAdminAccessMode() {
    if (!supabaseClient) return 'none';
    const [{ data: isAdmin, error: adminError }, { data: isModerator, error: moderatorError }] = await Promise.all([
        supabaseClient.rpc('is_site_admin'),
        supabaseClient.rpc('is_forum_moderator')
    ]);
    if (adminError) console.warn('Vérification administrateur :', adminError);
    if (moderatorError) console.warn('Vérification modérateur :', moderatorError);
    if (isAdmin === true) return 'admin';
    if (isModerator === true) return 'moderator';
    return 'none';
}

function applyAdminAccessMode() {
    const moderatorOnly = adminAccessMode === 'moderator';
    document.querySelectorAll('.admin-tab').forEach(button => {
        button.hidden = moderatorOnly && button.dataset.adminTab !== 'infos';
    });
    const logoutButton = document.getElementById('admin-logout-btn');
    if (logoutButton) logoutButton.hidden = moderatorOnly;

    if (moderatorOnly) {
        switchAdminTab('infos');
    } else {
        const active = document.querySelector('.admin-tab.active:not([hidden])');
        if (!active) switchAdminTab('documents');
    }
    window.adminWorkspace?.syncNavigation();
}

async function openAdminModal() {
    if (!adminModal) return;
    adminModal.classList.add('active');
    setBodyModalState();
    const configured = isSupabaseConfigured();
    const warning = document.getElementById('admin-config-warning');
    if (warning) warning.hidden = configured;

    if (initSupabaseClient()) {
        try {
            const { data } = await supabaseClient.auth.getSession();
            const mode = data?.session ? await verifyAdminAccessMode() : 'none';

            if (mode === 'none') {
                adminAuthenticated = false;
                adminAccessMode = 'none';
                adminCache = { subjects: [], documents: [], infos: [], projects: [] };
            } else {
                const accessChanged = !adminAuthenticated || adminAccessMode !== mode;
                adminAccessMode = mode;
                adminAuthenticated = true;
                if (accessChanged || !adminCache.infos.length) await loadAdminCache();
            }
        } catch (error) {
            adminAuthenticated = false;
            adminAccessMode = 'none';
            console.warn('Vérification de la session de gestion impossible :', error);
        }
    }

    if (adminAuthenticated) showAdminDashboard();
    else {
        adminModal?.setAttribute('aria-labelledby', 'admin-modal-title');
        adminLoginView.hidden = false;
        adminDashboard.hidden = true;
        window.setTimeout(() => document.getElementById('admin-password')?.focus(), 50);
    }
}

function closeAdminModal(event) {
    if (event && !isRealModalBackdropClick(event)) return;
    adminModal?.classList.remove('active');
    setBodyModalState();
}

function showAdminDashboard() {
    adminLoginView.hidden = true;
    adminDashboard.hidden = false;
    const label = document.getElementById('admin-session-label');
    if (label) {
        label.textContent = adminAccessMode === 'moderator'
            ? 'Modération des informations'
            : 'Session administrateur';
    }
    adminModal.setAttribute('aria-labelledby', 'admin-dashboard-title');
    applyAdminAccessMode();
    renderAdminAll();
}

async function verifyAdminRole() {
    return (await verifyAdminAccessMode()) === 'admin';
}

async function handleAdminLogin(event) {
    event.preventDefault();
    const errorLabel = document.getElementById('admin-login-error');
    const password = document.getElementById('admin-password')?.value || '';
    if (errorLabel) errorLabel.hidden = true;

    if (!initSupabaseClient()) {
        if (errorLabel) {
            errorLabel.textContent = 'Configurez d’abord Supabase dans script.js.';
            errorLabel.hidden = false;
        }
        return;
    }

    try {
        setAdminBusy(true, 'Connexion sécurisée…');
        const { error } = await supabaseClient.auth.signInWithPassword({
            email: SUPABASE_CONFIG.adminEmail,
            password
        });
        if (error) throw error;

        const isAdmin = await verifyAdminRole();
        if (!isAdmin) {
            await supabaseClient.auth.signOut();
            throw new Error('Ce compte n’est pas autorisé à administrer ce site.');
        }

        adminAccessMode = 'admin';
        adminAuthenticated = true;
        document.getElementById('admin-password').value = '';
        await loadAdminCache();
        showAdminDashboard();
        setAdminStatus('Connexion réussie.', 'success');
    } catch (error) {
        console.error(error);
        if (errorLabel) {
            errorLabel.textContent = error?.message?.includes('Invalid login credentials')
                ? 'Mot de passe incorrect.'
                : (error?.message || 'Connexion impossible.');
            errorLabel.hidden = false;
        }
    } finally {
        setAdminBusy(false);
    }
}

async function logoutAdmin() {
    if (supabaseClient) await supabaseClient.auth.signOut();
    adminAuthenticated = false;
    adminAccessMode = 'none';
    adminCache = { subjects: [], documents: [], infos: [], projects: [] };
    document.querySelectorAll('.admin-tab').forEach(button => button.hidden = false);
    const logoutButton = document.getElementById('admin-logout-btn');
    if (logoutButton) logoutButton.hidden = false;
    adminDashboard.hidden = true;
    adminModal?.setAttribute('aria-labelledby', 'admin-modal-title');
    adminLoginView.hidden = false;
    setAdminStatus('');
    document.getElementById('admin-password')?.focus();
}

function switchAdminTab(tabName) {
    if (adminAccessMode === 'moderator' && tabName !== 'infos') tabName = 'infos';
    document.querySelectorAll('.admin-tab').forEach(button => {
        const active = button.dataset.adminTab === tabName;
        button.classList.toggle('active', active);
        if (active) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
    });
    document.querySelectorAll('.admin-panel').forEach(panel => {
        const active = panel.id === `admin-panel-${tabName}`;
        panel.hidden = !active;
        panel.classList.toggle('active', active);
    });
    document.getElementById('admin-workspace')?.scrollTo(0, 0);
    window.adminWorkspace?.syncNavigation();
}

async function loadAdminCache() {
    if (!adminAuthenticated || !supabaseClient) return;

    if (adminAccessMode === 'moderator') {
        const { data, error } = await supabaseClient.from('info_blocks').select('*').order('sort_order').order('id');
        if (error) throw error;
        adminCache = { subjects: [], documents: [], infos: data || [], projects: [] };
        return;
    }

    const [content] = await Promise.all([
        fetchContentTables({ publishedOnly: false, includeStudies: true }),
        loadPortfolioSettings()
    ]);
    adminCache = content;
}

function renderAdminAll() {
    if (!adminAuthenticated) return;
    if (adminAccessMode === 'moderator') {
        renderAdminInfos();
        return;
    }
    populateAdminSubjectSelect();
    renderAdminSubjects();
    renderAdminDocuments();
    renderAdminInfos();
    renderAdminProjects();
    renderAdminServices();
    renderAdminStorage();
}

function setAdminListCount(id, visible, total, label) {
    const element = document.getElementById(id);
    if (element) element.textContent = visible + ' sur ' + total + ' ' + label;
}

function adminPublishedBadge(published) {
    return published !== false
        ? '<span class="admin-badge published" data-tooltip="Visible par les visiteurs"><i class="fa-solid fa-eye"></i> Visible</span>'
        : '<span class="admin-badge draft" data-tooltip="Masqué aux visiteurs"><i class="fa-solid fa-eye-slash"></i> Masqué</span>';
}

function adminInfoPublicationBadge(info) {
    if (info?.is_published === false) return adminPublishedBadge(false);
    const publishAt = info?.publish_at ? new Date(info.publish_at) : null;
    if (publishAt && Number.isFinite(publishAt.getTime()) && publishAt.getTime() > Date.now()) {
        return `<span class="admin-badge scheduled" data-tooltip="Publication programmée"><i class="fa-regular fa-clock"></i> ${escapeHtmlAttribute(publishAt.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }))}</span>`;
    }
    return adminPublishedBadge(true);
}

function populateAdminSubjectSelect() {
    const select = document.getElementById('admin-doc-subject');
    if (!select) return;
    const current = select.value;
    select.innerHTML = `<option value="">Aucune matière — ressource générale</option>` + adminCache.subjects.map(subject => `<option value="${escapeHtmlAttribute(subject.id)}">${escapeHtmlAttribute(subject.name)}</option>`).join('');
    if (current === '' || adminCache.subjects.some(subject => subject.id === current)) select.value = current;
    const filter = document.getElementById('admin-document-subject-filter');
    if (filter) {
        const selected = filter.value;
        filter.innerHTML = '<option value="">Toutes les matières</option>' + adminCache.subjects.map(subject =>
            '<option value="' + escapeHtmlAttribute(subject.id) + '">' + escapeHtmlAttribute(subject.name) + '</option>'
        ).join('');
        filter.value = adminCache.subjects.some(subject => subject.id === selected) ? selected : '';
    }
}

function syncAdminDocumentSubjectField() {
    const type = normalizeStudyDocumentType(document.getElementById('admin-doc-type')?.value || 'lessons');
    const select = document.getElementById('admin-doc-subject');
    if (!select) return;
    const field = select.closest('.field');
    const isGlobalResource = type === 'resources';

    if (isGlobalResource) {
        select.value = '';
        select.disabled = true;
        select.required = false;
        field?.classList.add('field-muted');
    } else {
        select.disabled = false;
        select.required = true;
        field?.classList.remove('field-muted');
        if (!select.value && adminCache.subjects[0]) select.value = adminCache.subjects[0].id;
    }
}

function renderAdminDocuments() {
    const container = document.getElementById('admin-document-list');
    if (!container) return;
    const term = normalizeText(document.getElementById('admin-document-search')?.value || '');
    const subjectsById = Object.fromEntries(adminCache.subjects.map(subject => [subject.id, subject.name]));
    const subject = document.getElementById('admin-document-subject-filter')?.value || '';
    const type = document.getElementById('admin-document-type-filter')?.value || '';
    const visibility = document.getElementById('admin-document-visibility')?.value || '';
    const rows = adminCache.documents.filter(doc => {
        if (subject && doc.subject_id !== subject) return false;
        if (type && normalizeStudyDocumentType(doc.type) !== type) return false;
        if (visibility && (doc.is_published !== false) !== (visibility === 'published')) return false;
        return !term || normalizeText([doc.title, doc.file_name, subjectsById[doc.subject_id], courseTypeLabels[doc.type]].join(' ')).includes(term);
    });
    setAdminListCount('admin-document-count', rows.length, adminCache.documents.length, 'documents');
    if (!rows.length) {
        container.innerHTML = '<div class="admin-empty"><i class="fa-regular fa-folder-open"></i><p>Aucun document.</p></div>';
        return;
    }
    container.innerHTML = rows.map(doc => `
        <article class="admin-row">
            <div class="admin-row-icon"><i class="fa-regular fa-file-lines"></i></div>
            <div class="admin-row-main"><strong>${escapeHtmlAttribute(doc.title)}</strong><span>${escapeHtmlAttribute(doc.type === 'resources' ? 'Ressources générales' : (subjectsById[doc.subject_id] || doc.subject_id || 'Sans matière'))} · ${courseTypeLabels[doc.type] || 'Document'}</span></div>
            ${adminPublishedBadge(doc.is_published)}
            <div class="admin-row-actions"><button type="button" class="icon-btn" onclick="editAdminDocument(${doc.id})" data-tooltip="Modifier" aria-label="Modifier"><i class="fa-solid fa-pen"></i></button><button type="button" class="icon-btn danger-btn" onclick="deleteAdminDocument(${doc.id})" data-tooltip="Supprimer" aria-label="Supprimer"><i class="fa-solid fa-trash"></i></button></div>
        </article>`).join('');
}

function renderAdminSubjects() {
    const container = document.getElementById('admin-subject-list');
    if (!container) return;
    const term = normalizeText(document.getElementById('admin-subject-search')?.value || '');
    const rows = adminCache.subjects.filter(subject => normalizeText(subject.name + ' ' + subject.id).includes(term));
    setAdminListCount('admin-subject-count', rows.length, adminCache.subjects.length, 'matières');
    if (!rows.length) {
        container.innerHTML = '<div class="admin-empty"><i class="fa-solid fa-layer-group"></i><p>Aucune matière.</p></div>';
        return;
    }
    container.innerHTML = rows.map(subject => {
        const count = adminCache.documents.filter(doc => doc.subject_id === subject.id).length;
        return `
        <article class="admin-row" data-admin-subject="${escapeHtmlAttribute(subject.id)}">
            <div class="admin-row-icon"><i class="${escapeHtmlAttribute(subject.icon || 'fa-solid fa-book')}"></i></div>
            <div class="admin-row-main"><strong>${escapeHtmlAttribute(subject.name)}</strong><span>${count} document${count > 1 ? 's' : ''} · identifiant : ${escapeHtmlAttribute(subject.id)}</span></div>
            ${adminPublishedBadge(subject.is_published)}
            <div class="admin-row-actions"><button type="button" class="icon-btn" onclick="editAdminSubject('${escapeHtmlAttribute(subject.id)}')" data-tooltip="Modifier" aria-label="Modifier"><i class="fa-solid fa-pen"></i></button><button type="button" class="icon-btn danger-btn" onclick="deleteAdminSubject('${escapeHtmlAttribute(subject.id)}')" data-tooltip="Supprimer" aria-label="Supprimer"><i class="fa-solid fa-trash"></i></button></div>
        </article>`;
    }).join('');
}

function renderAdminInfos() {
    const container = document.getElementById('admin-info-list');
    if (!container) return;

    const rows = adminCache.infos.filter(info => adminInfoFilter === 'all' || (info.section || 'studies') === adminInfoFilter);
    if (!rows.length) {
        container.innerHTML = '<div class="admin-empty"><i class="fa-regular fa-message"></i><p>Aucune information dans cette rubrique.</p></div>';
        return;
    }

    container.innerHTML = rows.map(info => {
        const section = info.section === 'projects' ? 'projects' : 'studies';
        const sectionLabel = section === 'projects' ? 'Projets' : 'Études';
        const sectionIcon = section === 'projects' ? 'fa-solid fa-laptop-code' : 'fa-solid fa-graduation-cap';
        return `
        <article class="admin-row">
            <div class="admin-row-icon"><i class="${escapeHtmlAttribute(info.icon || 'fa-solid fa-circle-info')}"></i></div>
            <div class="admin-row-main">
                <strong>${escapeHtmlAttribute(info.title)}</strong>
                <span>${escapeHtmlAttribute((info.text || '').slice(0, 120))}${(info.text || '').length > 120 ? '…' : ''}</span>
            </div>
            <span class="admin-info-scope-badge ${section}"><i class="${sectionIcon}"></i> ${sectionLabel}</span>
            ${adminInfoPublicationBadge(info)}
            <div class="admin-row-actions"><button type="button" class="icon-btn" onclick="editAdminInfo(${info.id})" data-tooltip="Modifier" aria-label="Modifier"><i class="fa-solid fa-pen"></i></button><button type="button" class="icon-btn danger-btn" onclick="deleteAdminInfo(${info.id})" data-tooltip="Supprimer" aria-label="Supprimer"><i class="fa-solid fa-trash"></i></button></div>
        </article>`;
    }).join('');
}

function renderAdminProjects() {
    const container = document.getElementById('admin-project-list');
    if (!container) return;
    const term = normalizeText(document.getElementById('admin-project-search')?.value || '');
    const category = document.getElementById('admin-project-category-filter')?.value || '';
    const status = document.getElementById('admin-project-status-filter')?.value || '';
    const visibility = document.getElementById('admin-project-visibility')?.value || '';
    const rows = adminCache.projects.filter(project => {
        if (category && project.category !== category) return false;
        if (status && projectStatus(mapProjectRow(project)) !== status) return false;
        if (visibility && (project.is_published !== false) !== (visibility === 'published')) return false;
        return !term || normalizeText([project.name, project.description, ...(project.tags || [])].join(' ')).includes(term);
    });
    setAdminListCount('admin-project-count', rows.length, adminCache.projects.length, 'applications');
    if (!rows.length) {
        container.innerHTML = '<div class="admin-empty"><i class="fa-solid fa-laptop-code"></i><p>Aucune application.</p></div>';
        return;
    }
    container.innerHTML = rows.map(project => {
        const logo = project.logo_url ? `<img src="${escapeHtmlAttribute(project.logo_url)}" alt="">` : `<i class="${escapeHtmlAttribute(project.icon || 'fa-solid fa-laptop-code')}"></i>`;
        return `
        <article class="admin-row">
            <div class="admin-row-icon project-icon">${logo}</div>
            <div class="admin-row-main"><strong>${escapeHtmlAttribute(project.name)}</strong><span>${categoryLabels[project.category] || 'Projet'} · ${projectStatusLabels[project.status] || 'Projet'}</span></div>
            ${adminPublishedBadge(project.is_published)}
            <div class="admin-row-actions"><button type="button" class="icon-btn" onclick="editAdminProject(${project.id})" data-tooltip="Modifier" aria-label="Modifier"><i class="fa-solid fa-pen"></i></button><button type="button" class="icon-btn danger-btn" onclick="deleteAdminProject(${project.id})" data-tooltip="Supprimer" aria-label="Supprimer"><i class="fa-solid fa-trash"></i></button></div>
        </article>`;
    }).join('');
}

function renderAdminServices() {
    const select = document.getElementById('admin-services-available');
    const input = document.getElementById('admin-services-status-text');
    const preview = document.getElementById('admin-services-preview');
    const previewTitle = document.getElementById('admin-services-preview-title');
    const previewText = document.getElementById('admin-services-preview-text');
    if (!select || !input) return;
    const available = portfolioSettings.servicesAvailable !== false;
    select.value = available ? 'true' : 'false';
    input.value = portfolioSettings.servicesStatusText || '';
    if (preview) {
        preview.classList.toggle('is-available', available);
        preview.classList.toggle('is-unavailable', !available);
    }
    if (previewTitle) previewTitle.textContent = available ? 'Service disponible' : 'Service indisponible';
    if (previewText) previewText.textContent = input.value || (available ? 'Services disponibles actuellement' : 'Services indisponibles temporairement');
}

function renderAdminStorage() {
    const preview = document.getElementById('admin-profile-image-preview');
    if (preview && portfolioSettings.profileImageUrl) preview.src = portfolioSettings.profileImageUrl;
}

async function saveAdminProfileImage() {
    if (!adminAuthenticated || adminAccessMode !== 'admin' || !supabaseClient || adminBusy) return;
    const input = document.getElementById('admin-profile-image-file');
    const file = input?.files?.[0];
    if (!file) return setAdminStatus('Choisissez une image à envoyer.', 'error');
    if (!isAllowedImageFile(file)) return setAdminStatus('Image invalide ou supérieure à 10 Mo.', 'error');

    let uploaded = null;
    let committed = false;
    try {
        setAdminBusy(true, 'Envoi de la photo vers Supabase…');
        uploaded = await uploadAdminFile(STORAGE_BUCKETS.assets, 'site/profile', file);
        const oldPath = portfolioSettings.profileImageStoragePath || '';
        const { error } = await supabaseClient.from('portfolio_settings').upsert({
            id: 1,
            services_available: portfolioSettings.servicesAvailable !== false,
            services_status_text: portfolioSettings.servicesStatusText || 'Services disponibles actuellement',
            profile_image_url: uploaded.url,
            profile_image_storage_path: uploaded.path,
            updated_at: new Date().toISOString()
        }, { onConflict: 'id' });
        if (error) throw error;
        committed = true;
        portfolioSettings.profileImageUrl = uploaded.url;
        portfolioSettings.profileImageStoragePath = uploaded.path;
        applyPortfolioProfileImage();
        renderAdminStorage();
        input.value = '';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        if (oldPath && oldPath !== uploaded.path) await removeStorageFile(STORAGE_BUCKETS.assets, oldPath);
        setAdminStatus('Photo du portfolio enregistrée.', 'success');
    } catch (error) {
        if (!committed && uploaded?.path) await removeStorageFile(STORAGE_BUCKETS.assets, uploaded.path);
        setAdminStatus(committed ? 'Photo enregistrée. Actualisez la page pour afficher le changement.'
            : error.message || 'Impossible d’envoyer la photo.', committed ? 'success' : 'error');
    } finally {
        setAdminBusy(false);
    }
}

function previewAdminServices() {
    const select = document.getElementById('admin-services-available');
    const input = document.getElementById('admin-services-status-text');
    const preview = document.getElementById('admin-services-preview');
    const title = document.getElementById('admin-services-preview-title');
    const text = document.getElementById('admin-services-preview-text');
    if (!select || !input || !preview) return;
    const available = select.value !== 'false';
    preview.classList.toggle('is-available', available);
    preview.classList.toggle('is-unavailable', !available);
    if (title) title.textContent = available ? 'Service disponible' : 'Service indisponible';
    if (text) text.textContent = input.value.trim() || (available ? 'Services disponibles actuellement' : 'Services indisponibles temporairement');
}

async function handleAdminServicesSave(event) {
    event.preventDefault();
    if (!adminAuthenticated || !supabaseClient) return;
    const available = document.getElementById('admin-services-available')?.value !== 'false';
    const text = document.getElementById('admin-services-status-text')?.value.trim() || (available ? 'Services disponibles actuellement' : 'Services indisponibles temporairement');
    try {
        setAdminBusy(true, 'Mise à jour de la disponibilité…');
        const { error } = await supabaseClient.from('portfolio_settings').upsert({
            id: 1,
            services_available: available,
            services_status_text: text,
            profile_image_url: portfolioSettings.profileImageUrl || null,
            profile_image_storage_path: portfolioSettings.profileImageStoragePath || null,
            updated_at: new Date().toISOString()
        }, { onConflict: 'id' });
        if (error) throw error;
        portfolioSettings = { ...portfolioSettings, servicesAvailable: available, servicesStatusText: text };
        renderAdminServices();
        renderServiceAvailabilityStat();
        setAdminStatus('Disponibilité des services mise à jour.', 'success');
    } catch (error) {
        setAdminStatus(error.message || 'Impossible de modifier la disponibilité.', 'error');
    } finally {
        setAdminBusy(false);
    }
}

function showAdminEditor(kind) {
    const form = document.getElementById('admin-' + kind + '-form');
    if (!form) return;
    if (window.adminWorkspace) window.adminWorkspace.showEditor(form);
    else form.hidden = false;
}

function hideAdminEditor(kind) {
    const form = document.getElementById('admin-' + kind + '-form');
    if (window.adminWorkspace) window.adminWorkspace.hideEditor(form);
    else if (form) form.hidden = true;
}

function resetAdminDocumentForm() {
    const form = document.getElementById('admin-document-form');
    form?.reset();
    document.getElementById('admin-doc-id').value = '';
    document.getElementById('admin-doc-storage-path').value = '';
    document.getElementById('admin-doc-order').value = '0';
    document.getElementById('admin-doc-type').value = 'lessons';
    document.getElementById('admin-doc-published').checked = true;
    document.getElementById('admin-document-form-title').textContent = 'Ajouter un document';
    populateAdminSubjectSelect();
    syncAdminDocumentSubjectField();
}

function editAdminDocument(id) {
    const doc = adminCache.documents.find(item => Number(item.id) === Number(id));
    if (!doc) return;
    resetAdminDocumentForm();
    document.getElementById('admin-doc-id').value = doc.id;
    document.getElementById('admin-doc-storage-path').value = doc.storage_path || '';
    document.getElementById('admin-doc-title').value = doc.title || '';
    document.getElementById('admin-doc-subject').value = doc.subject_id || '';
    document.getElementById('admin-doc-type').value = normalizeStudyDocumentType(doc.type || 'lessons');
    document.getElementById('admin-doc-url').value = doc.storage_path ? '' : (doc.url || '');
    document.getElementById('admin-doc-order').value = doc.sort_order || 0;
    document.getElementById('admin-doc-published').checked = doc.is_published !== false;
    document.getElementById('admin-document-form-title').textContent = 'Modifier le document';
    syncAdminDocumentSubjectField();
    window.adminWorkspace?.currentFile('admin-doc-file', doc.file_name || (doc.storage_path ? doc.title : ''));
    showAdminEditor('document', true);
}

function resetAdminSubjectForm() {
    document.getElementById('admin-subject-form')?.reset();
    document.getElementById('admin-subject-original-id').value = '';
    const idInput = document.getElementById('admin-subject-id');
    idInput.value = '';
    idInput.disabled = false;
    document.getElementById('admin-subject-icon').value = 'fa-solid fa-book';
    document.getElementById('admin-subject-order').value = '0';
    document.getElementById('admin-subject-published').checked = true;
    document.getElementById('admin-subject-form-title').textContent = 'Ajouter une matière';
}

function editAdminSubject(id) {
    const subject = adminCache.subjects.find(item => item.id === id);
    if (!subject) return;
    resetAdminSubjectForm();
    document.getElementById('admin-subject-original-id').value = subject.id;
    document.getElementById('admin-subject-id').value = subject.id;
    document.getElementById('admin-subject-id').disabled = true;
    document.getElementById('admin-subject-name').value = subject.name || '';
    document.getElementById('admin-subject-icon').value = subject.icon || 'fa-solid fa-book';
    document.getElementById('admin-subject-order').value = subject.sort_order || 0;
    document.getElementById('admin-subject-published').checked = subject.is_published !== false;
    document.getElementById('admin-subject-form-title').textContent = 'Modifier la matière';
    showAdminEditor('subject', true);
}

let adminInfoPreviewImageObjectUrl = '';
function previewAdminInfo() {
    const card = document.getElementById('admin-info-live-preview-card');
    if (!card) return;
    const title = document.getElementById('admin-info-title')?.value.trim() || 'Titre de l’information';
    const icon = document.getElementById('admin-info-icon')?.value.trim() || 'fa-solid fa-circle-info';
    const text = document.getElementById('admin-info-text')?.value.trim() || 'La description apparaîtra ici si vous en ajoutez une.';
    const imageFile = document.getElementById('admin-info-file')?.files?.[0] || null;
    const imageUrlInput = document.getElementById('admin-info-image-url')?.value.trim() || '';
    const attachmentFile = document.getElementById('admin-info-attachment-file')?.files?.[0] || null;
    const attachmentUrl = document.getElementById('admin-info-attachment-url')?.value.trim() || '';
    const attachmentNameInput = document.getElementById('admin-info-attachment-name')?.value.trim() || '';
    if (adminInfoPreviewImageObjectUrl) { URL.revokeObjectURL(adminInfoPreviewImageObjectUrl); adminInfoPreviewImageObjectUrl = ''; }
    let imageUrl = imageUrlInput;
    if (imageFile) { adminInfoPreviewImageObjectUrl = URL.createObjectURL(imageFile); imageUrl = adminInfoPreviewImageObjectUrl; }
    const attachmentName = attachmentNameInput || attachmentFile?.name || (attachmentUrl ? decodeURIComponent(String(attachmentUrl).split('/').pop().split('?')[0] || 'Fichier joint') : '');
    const imageHtml = imageUrl ? `<img src="${escapeHtmlAttribute(imageUrl)}" alt="" class="info-block-img">` : '';
    const attachmentHtml = attachmentName || attachmentUrl ? `<div class="info-attachment"><span class="info-attachment-icon"><i class="${fileIconFromName(attachmentName || attachmentUrl)}"></i></span><span><strong>${escapeHtmlAttribute(attachmentName || 'Fichier joint')}</strong><small>Ouvrir ou télécharger le document</small></span><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></div>` : '';
    card.innerHTML = `<div class="info-block-head"><span class="info-block-icon"><i class="${escapeHtmlAttribute(icon)}"></i></span><div class="info-block-heading-copy"><h3 class="info-block-title">${escapeHtmlAttribute(title)}</h3></div></div><p class="info-block-text">${escapeHtmlAttribute(text)}</p>${imageHtml}${attachmentHtml}`;
}

function resetAdminInfoForm() {
    document.getElementById('admin-info-form')?.reset();
    document.getElementById('admin-info-id').value = '';
    document.getElementById('admin-info-storage-path').value = '';
    document.getElementById('admin-info-attachment-storage-path').value = '';
    document.getElementById('admin-info-icon').value = 'fa-solid fa-circle-info';
    document.getElementById('admin-info-section').value = adminInfoFilter === 'projects' ? 'projects' : 'studies';
    document.getElementById('admin-info-order').value = '0';
    document.getElementById('admin-info-publish-at').value = '';
    document.getElementById('admin-info-published').checked = true;
    document.getElementById('admin-info-form-title').textContent = 'Nouvelle information';
    previewAdminInfo();
}


function toDatetimeLocalValue(value) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
}

function editAdminInfo(id) {
    const info = adminCache.infos.find(item => Number(item.id) === Number(id));
    if (!info) return;
    resetAdminInfoForm();
    document.getElementById('admin-info-id').value = info.id;
    document.getElementById('admin-info-storage-path').value = info.image_storage_path || '';
    document.getElementById('admin-info-attachment-storage-path').value = info.attachment_storage_path || '';
    document.getElementById('admin-info-title').value = info.title || '';
    document.getElementById('admin-info-section').value = info.section === 'projects' ? 'projects' : 'studies';
    document.getElementById('admin-info-icon').value = info.icon || 'fa-solid fa-circle-info';
    document.getElementById('admin-info-text').value = info.text || '';
    document.getElementById('admin-info-image-url').value = info.image_url || '';
    document.getElementById('admin-info-attachment-url').value = info.attachment_url || '';
    document.getElementById('admin-info-attachment-name').value = info.attachment_name || '';
    document.getElementById('admin-info-publish-at').value = toDatetimeLocalValue(info.publish_at);
    document.getElementById('admin-info-order').value = info.sort_order || 0;
    document.getElementById('admin-info-published').checked = info.is_published !== false;
    document.getElementById('admin-info-form-title').textContent = 'Modifier l’information';
    previewAdminInfo();
    window.adminWorkspace?.currentFile('admin-info-file', info.image_url ? 'Image actuelle' : '');
    window.adminWorkspace?.currentFile('admin-info-attachment-file', info.attachment_url ? info.attachment_name || 'Pièce jointe actuelle' : '');
    showAdminEditor('info', true);
}

function appendAdminProjectPrerequisite(prerequisite = null) {
    const row = document.getElementById('admin-project-prerequisite-template').content.firstElementChild.cloneNode(true);
    const name = row.querySelector('[data-prerequisite-name]');
    name.value = prerequisite?.name || '';
    row.querySelector('[data-prerequisite-url]').value = prerequisite?.url || '';
    document.getElementById('admin-project-prerequisites').append(row);
    return name;
}

function resetAdminProjectForm() {
    document.getElementById('admin-project-form')?.reset();
    document.getElementById('admin-project-prerequisites').replaceChildren();
    document.getElementById('admin-project-id').value = '';
    document.getElementById('admin-project-storage-path').value = '';
    document.getElementById('admin-project-icon').value = 'fa-solid fa-laptop-code';
    document.getElementById('admin-project-status').value = 'development';
    document.getElementById('admin-project-category').value = 'application';
    document.getElementById('admin-project-order').value = '0';
    document.getElementById('admin-project-published').checked = true;
    document.getElementById('admin-project-form-title').textContent = 'Ajouter une application';
}

function editAdminProject(id) {
    const project = adminCache.projects.find(item => Number(item.id) === Number(id));
    if (!project) return;
    resetAdminProjectForm();
    document.getElementById('admin-project-id').value = project.id;
    document.getElementById('admin-project-storage-path').value = project.logo_storage_path || '';
    document.getElementById('admin-project-name').value = project.name || '';
    document.getElementById('admin-project-category').value = project.category || 'application';
    document.getElementById('admin-project-status').value = project.status || 'development';
    document.getElementById('admin-project-icon').value = project.icon || 'fa-solid fa-laptop-code';
    document.getElementById('admin-project-description').value = project.description || '';
    document.getElementById('admin-project-tags').value = (project.tags || []).join(', ');
    document.getElementById('admin-project-features').value = (project.features || []).join('\n');
    document.getElementById('admin-project-logo-url').value = project.logo_url || '';
    PROJECT_DOWNLOAD_PLATFORMS.forEach(platform => {
        document.getElementById(platform.field).value = project[platform.column] || '';
    });
    projectPrerequisites(project).forEach(appendAdminProjectPrerequisite);
    document.getElementById('admin-project-dev-url').value = project.dev_url || '';
    document.getElementById('admin-project-order').value = project.sort_order || 0;
    document.getElementById('admin-project-published').checked = project.is_published !== false;
    document.getElementById('admin-project-form-title').textContent = 'Modifier l’application';
    window.adminWorkspace?.currentFile('admin-project-logo-file', project.logo_url ? 'Logo actuel' : '');
    showAdminEditor('project', true);
}

function sanitizeStorageName(name) {
    const parts = String(name || 'fichier').split('.');
    const ext = parts.length > 1 ? `.${parts.pop().toLowerCase().replace(/[^a-z0-9]/g, '')}` : '';
    const base = parts.join('.')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80) || 'fichier';
    return `${base}${ext}`;
}

function uniqueStoragePath(folder, fileName) {
    const random = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return `${folder}/${random}-${sanitizeStorageName(fileName)}`;
}

function isAllowedDocumentFile(file) {
    const allowed = ['pdf', 'doc', 'docx', 'odt', 'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'txt', 'zip', 'png', 'jpg', 'jpeg', 'gif', 'webp'];
    const ext = String(file?.name || '').split('.').pop().toLowerCase();
    return allowed.includes(ext) && file.size <= 50 * 1024 * 1024;
}

function isAllowedImageFile(file) {
    const allowed = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'];
    const ext = String(file?.name || '').split('.').pop().toLowerCase();
    return allowed.includes(ext) && file.size <= 10 * 1024 * 1024;
}

async function uploadAdminFile(bucket, folder, file) {
    const path = uniqueStoragePath(folder, file.name);
    const { error } = await supabaseClient.storage.from(bucket).upload(path, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type || undefined
    });
    if (error) throw error;
    if (bucket === STORAGE_BUCKETS.documents) {
        return { path, url: privateCourseStorageReference(path) };
    }
    const { data } = supabaseClient.storage.from(bucket).getPublicUrl(path);
    return { path, url: data.publicUrl };
}

async function removeStorageFile(bucket, path) {
    if (!path) return;
    try {
        const { error } = await supabaseClient.storage.from(bucket).remove([path]);
        if (error) throw error;
    } catch (error) {
        console.warn('Fichier non supprimé du stockage :', error);
    }
}

async function afterAdminMutation(message) {
    try {
        await loadAdminCache();
        await loadRemoteContent();
        refreshDynamicContent();
        renderAdminAll();
        setAdminStatus(message, 'success');
    } catch (error) {
        console.warn('Actualisation de l’administration :', error);
        setAdminStatus(message + ' Actualisez la page pour afficher les changements.', 'success');
    }
}

async function handleDocumentSave(event) {
    event.preventDefault();
    if (!adminAuthenticated || adminBusy) return;
    const id = Number(document.getElementById('admin-doc-id').value || 0);
    const old = id ? adminCache.documents.find(item => Number(item.id) === id) : null;
    const file = document.getElementById('admin-doc-file').files?.[0];
    const typedExternalUrl = document.getElementById('admin-doc-url').value.trim();
    let url = typedExternalUrl;
    let storagePath = document.getElementById('admin-doc-storage-path').value || '';
    let uploaded = null;
    let committed = false;
    const previousStoragePath = old?.storage_path || '';

    try {
        setAdminBusy(true, 'Enregistrement du document…');
        if (file) {
            if (!isAllowedDocumentFile(file)) throw new Error('Format non accepté ou fichier supérieur à 50 Mo.');
            const selectedType = normalizeStudyDocumentType(document.getElementById('admin-doc-type').value);
            const selectedSubject = document.getElementById('admin-doc-subject').value;
            const storageFolder = selectedType === 'resources' ? 'documents/resources' : `documents/${selectedSubject || 'sans-matiere'}`;
            uploaded = await uploadAdminFile(STORAGE_BUCKETS.documents, storageFolder, file);
            url = uploaded.url;
            storagePath = uploaded.path;
        }
        if (!file && typedExternalUrl) {
            if (!safeExternalLink(typedExternalUrl)) throw new Error('Utilisez une URL https:// externe ou importez le fichier dans Supabase.');
            url = typedExternalUrl;
            storagePath = '';
        } else if (!file && storagePath) {
            url = privateCourseStorageReference(storagePath);
        }
        if (!url) throw new Error('Choisissez un fichier ou renseignez une URL.');

        const selectedType = normalizeStudyDocumentType(document.getElementById('admin-doc-type').value);
        const selectedSubject = document.getElementById('admin-doc-subject').value;
        if (selectedType !== 'resources' && !selectedSubject) throw new Error('Choisissez une matière pour ce type de document.');

        const payload = {
            title: document.getElementById('admin-doc-title').value.trim(),
            subject_id: selectedType === 'resources' ? null : selectedSubject,
            type: selectedType,
            url,
            storage_path: storagePath || null,
            file_name: file?.name || old?.file_name || null,
            sort_order: Number(document.getElementById('admin-doc-order').value || 0),
            is_published: document.getElementById('admin-doc-published').checked
        };

        await saveDbRecord('documents', payload, id || null);
        committed = true;

        if (uploaded && previousStoragePath && previousStoragePath !== uploaded.path) {
            await removeStorageFile(STORAGE_BUCKETS.documents, previousStoragePath);
        } else if (!uploaded && previousStoragePath && !storagePath) {
            await removeStorageFile(STORAGE_BUCKETS.documents, previousStoragePath);
        }
        resetAdminDocumentForm();
        hideAdminEditor('document');
        await afterAdminMutation(id ? 'Document modifié.' : 'Document ajouté.');
    } catch (error) {
        if (!committed && uploaded?.path) await removeStorageFile(STORAGE_BUCKETS.documents, uploaded.path);
        setAdminStatus(committed ? 'Document enregistré. Actualisez la page pour afficher les changements.'
            : error.message || 'Erreur lors de l’enregistrement.', committed ? 'success' : 'error');
    } finally {
        setAdminBusy(false);
        syncAdminDocumentSubjectField();
    }
}

async function handleSubjectSave(event) {
    event.preventDefault();
    if (!adminAuthenticated || adminBusy) return;
    const originalId = document.getElementById('admin-subject-original-id').value;
    let id = document.getElementById('admin-subject-id').value.trim();
    id = id.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (!id) return setAdminStatus('L’identifiant de la matière est invalide.', 'error');

    const payload = {
        name: document.getElementById('admin-subject-name').value.trim(),
        icon: document.getElementById('admin-subject-icon').value.trim() || 'fa-solid fa-book',
        sort_order: Number(document.getElementById('admin-subject-order').value || 0),
        is_published: document.getElementById('admin-subject-published').checked
    };
    try {
        setAdminBusy(true, 'Enregistrement de la matière…');
        if (originalId) await saveDbRecord('subjects', payload, originalId);
        else await saveDbRecord('subjects', { id, ...payload });
        resetAdminSubjectForm();
        hideAdminEditor('subject');
        await afterAdminMutation(originalId ? 'Matière modifiée.' : 'Matière ajoutée.');
    } catch (error) {
        setAdminStatus(error.message || 'Erreur lors de l’enregistrement.', 'error');
    } finally {
        setAdminBusy(false);
    }
}

async function handleInfoSave(event) {
    event.preventDefault();
    if (!adminAuthenticated || adminBusy) return;
    const id = Number(document.getElementById('admin-info-id').value || 0);
    const old = id ? adminCache.infos.find(item => Number(item.id) === id) : null;

    const imageFile = document.getElementById('admin-info-file').files?.[0];
    const attachmentFile = document.getElementById('admin-info-attachment-file').files?.[0];
    let imageUrl = document.getElementById('admin-info-image-url').value.trim();
    let imageStoragePath = document.getElementById('admin-info-storage-path').value || '';
    let attachmentUrl = document.getElementById('admin-info-attachment-url').value.trim();
    let attachmentStoragePath = document.getElementById('admin-info-attachment-storage-path').value || '';
    let attachmentName = document.getElementById('admin-info-attachment-name').value.trim();
    let uploadedImage = null;
    let uploadedAttachment = null;
    let committed = false;

    try {
        setAdminBusy(true, 'Enregistrement de l’information…');

        if (imageUrl && !safeExternalLink(imageUrl)) throw new Error('L’URL de l’image doit commencer par http:// ou https://.');
        if (attachmentUrl && !safeExternalLink(attachmentUrl)) throw new Error('L’URL du fichier doit commencer par http:// ou https://.');

        if (imageFile) {
            if (!isAllowedImageFile(imageFile)) throw new Error('Format d’image non accepté ou image supérieure à 10 Mo.');
            uploadedImage = await uploadAdminFile(STORAGE_BUCKETS.assets, 'informations/images', imageFile);
            imageUrl = uploadedImage.url;
            imageStoragePath = uploadedImage.path;
        }

        if (attachmentFile) {
            if (!isAllowedDocumentFile(attachmentFile)) throw new Error('Format de fichier non accepté ou fichier supérieur à 50 Mo.');
            uploadedAttachment = await uploadAdminFile(STORAGE_BUCKETS.assets, 'informations/files', attachmentFile);
            attachmentUrl = uploadedAttachment.url;
            attachmentStoragePath = uploadedAttachment.path;
            if (!attachmentName) attachmentName = attachmentFile.name;
        }

        const publishLocal = document.getElementById('admin-info-publish-at').value;
        const publishAt = publishLocal ? new Date(publishLocal) : null;
        if (publishAt && !Number.isFinite(publishAt.getTime())) throw new Error('La date de publication est invalide.');

        const isPublished = document.getElementById('admin-info-published').checked;
        const payload = {
            section: document.getElementById('admin-info-section').value === 'projects' ? 'projects' : 'studies',
            title: document.getElementById('admin-info-title').value.trim(),
            icon: document.getElementById('admin-info-icon').value.trim() || 'fa-solid fa-circle-info',
            text: document.getElementById('admin-info-text').value.trim(),
            image_url: imageUrl || null,
            image_storage_path: imageStoragePath || null,
            attachment_url: attachmentUrl || null,
            attachment_storage_path: attachmentStoragePath || null,
            attachment_name: attachmentName || null,
            attachment_mime: attachmentFile?.type || old?.attachment_mime || null,
            publish_at: publishAt ? publishAt.toISOString() : null,
            sort_order: Number(document.getElementById('admin-info-order').value || 0),
            is_published: isPublished
        };

        await saveDbRecord('info_blocks', payload, id || null);
        committed = true;

        if (uploadedImage && old?.image_storage_path && old.image_storage_path !== uploadedImage.path) {
            await removeStorageFile(STORAGE_BUCKETS.assets, old.image_storage_path);
        }
        if (uploadedAttachment && old?.attachment_storage_path && old.attachment_storage_path !== uploadedAttachment.path) {
            await removeStorageFile(STORAGE_BUCKETS.assets, old.attachment_storage_path);
        }

        resetAdminInfoForm();
        hideAdminEditor('info');
        const scheduled = isPublished && publishAt && publishAt.getTime() > Date.now();
        await afterAdminMutation(id ? (scheduled ? 'Information modifiée et reprogrammée.' : 'Information modifiée.') : (scheduled ? 'Information programmée.' : (isPublished ? 'Information publiée.' : 'Information enregistrée en brouillon.')));
    } catch (error) {
        if (!committed && uploadedImage?.path) await removeStorageFile(STORAGE_BUCKETS.assets, uploadedImage.path);
        if (!committed && uploadedAttachment?.path) await removeStorageFile(STORAGE_BUCKETS.assets, uploadedAttachment.path);
        setAdminStatus(committed ? 'Information enregistrée. Actualisez la page pour afficher les changements.'
            : error.message || 'Erreur lors de l’enregistrement.', committed ? 'success' : 'error');
    } finally {
        setAdminBusy(false);
    }
}

async function handleProjectSave(event) {
    event.preventDefault();
    if (!adminAuthenticated || adminBusy) return;
    const id = Number(document.getElementById('admin-project-id').value || 0);
    const old = id ? adminCache.projects.find(item => Number(item.id) === id) : null;
    const file = document.getElementById('admin-project-logo-file').files?.[0];
    let logoUrl = document.getElementById('admin-project-logo-url').value.trim();
    let storagePath = document.getElementById('admin-project-storage-path').value || '';
    let uploaded = null;
    let committed = false;
    try {
        const downloadPayload = projectDownloadPayload(old);
        setAdminBusy(true, 'Enregistrement de l’application…');
        if (logoUrl && !safeExternalLink(logoUrl)) throw new Error('Les chemins locaux GitHub ne sont plus acceptés pour les logos. Importez le logo dans Supabase ou utilisez une URL https:// externe.');
        if (file) {
            if (!isAllowedImageFile(file)) throw new Error('Format de logo non accepté ou fichier supérieur à 10 Mo.');
            uploaded = await uploadAdminFile(STORAGE_BUCKETS.assets, 'projets', file);
            logoUrl = uploaded.url;
            storagePath = uploaded.path;
        }
        const tags = document.getElementById('admin-project-tags').value.split(',').map(value => value.trim()).filter(Boolean);
        const features = document.getElementById('admin-project-features').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
        const payload = {
            name: document.getElementById('admin-project-name').value.trim(),
            category: document.getElementById('admin-project-category').value,
            status: document.getElementById('admin-project-status').value,
            icon: document.getElementById('admin-project-icon').value.trim() || 'fa-solid fa-laptop-code',
            description: document.getElementById('admin-project-description').value.trim(),
            tags,
            features,
            logo_url: logoUrl || null,
            logo_storage_path: storagePath || null,
            ...downloadPayload,
            dev_url: document.getElementById('admin-project-dev-url').value.trim() || null,
            sort_order: Number(document.getElementById('admin-project-order').value || 0),
            is_published: document.getElementById('admin-project-published').checked
        };
        await saveDbRecord('projects', payload, id || null);
        committed = true;
        if (uploaded && old?.logo_storage_path && old.logo_storage_path !== uploaded.path) {
            await removeStorageFile(STORAGE_BUCKETS.assets, old.logo_storage_path);
        }
        resetAdminProjectForm();
        hideAdminEditor('project');
        await afterAdminMutation(id ? 'Application modifiée.' : 'Application ajoutée.');
    } catch (error) {
        if (!committed && uploaded?.path) await removeStorageFile(STORAGE_BUCKETS.assets, uploaded.path);
        const missingDownloadColumns = ['PGRST204', '42703'].includes(error.code)
            && /android_url|mac_url/i.test(error.message || '');
        const missingPrerequisiteColumn = ['PGRST204', '42703'].includes(error.code)
            && /prerequisites/i.test(error.message || '');
        const message = missingDownloadColumns
            ? 'Les nouveaux liens de téléchargement doivent être activés dans la base avant leur enregistrement.'
            : missingPrerequisiteColumn
                ? 'Activez la liste des prérequis dans la base avant de l’enregistrer.'
                : error.message || 'Erreur lors de l’enregistrement.';
        setAdminStatus(committed ? 'Application enregistrée. Actualisez la page pour afficher les changements.'
            : message, committed ? 'success' : 'error');
    } finally {
        setAdminBusy(false);
    }
}

async function deleteAdminDocument(id) {
    const doc = adminCache.documents.find(item => Number(item.id) === Number(id));
    if (!doc || !(await siteConfirm({ title: 'Supprimer ce document ?', message: `« ${doc.title} » sera retiré de la bibliothèque.`, detail: 'Le fichier associé sera également supprimé du stockage lorsqu’il est hébergé par le site.', confirmLabel: 'Supprimer', danger: true }))) return;
    try {
        setAdminBusy(true, 'Suppression du document…');
        await deleteDbRecord('documents', id);
        await removeStorageFile(STORAGE_BUCKETS.documents, doc.storage_path);
        await afterAdminMutation('Document supprimé.');
    } catch (error) { setAdminStatus(error.message || 'Suppression impossible.', 'error'); }
    finally { setAdminBusy(false); }
}

async function deleteAdminSubject(id) {
    const subject = adminCache.subjects.find(item => item.id === id);
    if (!subject) return;
    const docs = adminCache.documents.filter(doc => doc.subject_id === id);
    if (docs.length) {
        setAdminStatus(`Cette matière contient ${docs.length} document${docs.length > 1 ? 's' : ''}. Supprimez ou déplacez-les d’abord.`, 'error');
        return;
    }
    if (!(await siteConfirm({ title: 'Supprimer cette matière ?', message: `Supprimer « ${subject.name} » ?`, detail: 'Cette action est définitive.', confirmLabel: 'Supprimer', danger: true }))) return;
    try {
        setAdminBusy(true, 'Suppression de la matière…');
        await deleteDbRecord('subjects', id);
        await afterAdminMutation('Matière supprimée.');
    } catch (error) { setAdminStatus(error.message || 'Suppression impossible.', 'error'); }
    finally { setAdminBusy(false); }
}

async function deleteAdminInfo(id) {
    const info = adminCache.infos.find(item => Number(item.id) === Number(id));
    if (!info || !(await siteConfirm({ title: 'Supprimer cette information ?', message: `Supprimer « ${info.title} » ?`, confirmLabel: 'Supprimer', danger: true }))) return;
    try {
        setAdminBusy(true, 'Suppression de l’information…');
        await deleteDbRecord('info_blocks', id);
        await removeStorageFile(STORAGE_BUCKETS.assets, info.image_storage_path);
        await removeStorageFile(STORAGE_BUCKETS.assets, info.attachment_storage_path);
        await afterAdminMutation('Information supprimée.');
    } catch (error) { setAdminStatus(error.message || 'Suppression impossible.', 'error'); }
    finally { setAdminBusy(false); }
}

async function deleteAdminProject(id) {
    const project = adminCache.projects.find(item => Number(item.id) === Number(id));
    if (!project || !(await siteConfirm({ title: 'Supprimer cette application ?', message: `Supprimer « ${project.name} » ?`, detail: 'Cette action est définitive.', confirmLabel: 'Supprimer', danger: true }))) return;
    try {
        setAdminBusy(true, 'Suppression de l’application…');
        await deleteDbRecord('projects', id);
        await removeStorageFile(STORAGE_BUCKETS.assets, project.logo_storage_path);
        await afterAdminMutation('Application supprimée.');
    } catch (error) { setAdminStatus(error.message || 'Suppression impossible.', 'error'); }
    finally { setAdminBusy(false); }
}

// Branche les événements de l’administration.
adminModal?.addEventListener('click', closeAdminModal);
document.getElementById('admin-open-btn')?.addEventListener('click', openAdminModal);
document.getElementById('admin-close-btn')?.addEventListener('click', () => closeAdminModal());
document.getElementById('admin-login-form')?.addEventListener('submit', handleAdminLogin);
document.getElementById('admin-logout-btn')?.addEventListener('click', logoutAdmin);
document.getElementById('admin-password-toggle')?.addEventListener('click', () => {
    const input = document.getElementById('admin-password');
    const button = document.getElementById('admin-password-toggle');
    if (!input || !button) return;
    input.type = input.type === 'password' ? 'text' : 'password';
    const hidden = input.type === 'password';
    button.innerHTML = hidden ? '<i class="fa-regular fa-eye"></i>' : '<i class="fa-regular fa-eye-slash"></i>';
    button.dataset.tooltip = hidden ? 'Afficher le mot de passe' : 'Masquer le mot de passe';
    button.setAttribute('aria-label', button.dataset.tooltip);
});
document.querySelectorAll('.admin-tab').forEach(button => button.addEventListener('click', () => switchAdminTab(button.dataset.adminTab)));
document.querySelectorAll('[data-admin-new]').forEach(button => button.addEventListener('click', () => {
    const kind = button.dataset.adminNew;
    if (kind === 'document' && window.adminWorkspace) return window.adminWorkspace.createFilteredDocument();
    if (kind === 'document') resetAdminDocumentForm();
    if (kind === 'subject') resetAdminSubjectForm();
    if (kind === 'info') resetAdminInfoForm();
    if (kind === 'project') resetAdminProjectForm();
    showAdminEditor(kind);
}));
document.querySelectorAll('[data-admin-info-filter]').forEach(button => button.addEventListener('click', () => {
    adminInfoFilter = button.dataset.adminInfoFilter || 'all';
    document.querySelectorAll('[data-admin-info-filter]').forEach(item => item.classList.toggle('active', item === button));
    renderAdminInfos();
}));
document.querySelectorAll('[data-admin-cancel]').forEach(button => button.addEventListener('click', () => hideAdminEditor(button.dataset.adminCancel)));
document.getElementById('admin-document-form')?.addEventListener('submit', handleDocumentSave);
document.getElementById('admin-doc-type')?.addEventListener('change', syncAdminDocumentSubjectField);
document.getElementById('admin-subject-form')?.addEventListener('submit', handleSubjectSave);
document.getElementById('admin-info-form')?.addEventListener('submit', handleInfoSave);
['admin-info-title','admin-info-icon','admin-info-text','admin-info-image-url','admin-info-attachment-name','admin-info-attachment-url'].forEach(id => document.getElementById(id)?.addEventListener('input', previewAdminInfo));
['admin-info-file','admin-info-attachment-file'].forEach(id => document.getElementById(id)?.addEventListener('change', previewAdminInfo));
document.getElementById('admin-project-form')?.addEventListener('submit', handleProjectSave);
document.getElementById('admin-project-add-prerequisite').addEventListener('click', () => appendAdminProjectPrerequisite()?.focus());
document.getElementById('admin-project-prerequisites').addEventListener('click', event => {
    if (!event.target.closest('[data-prerequisite-remove]')) return;
    const row = event.target.closest('[data-prerequisite-row]');
    const sibling = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    (sibling?.querySelector('[data-prerequisite-name]') || document.getElementById('admin-project-add-prerequisite')).focus();
});
document.getElementById('admin-services-form')?.addEventListener('submit', handleAdminServicesSave);
document.getElementById('admin-services-available')?.addEventListener('change', previewAdminServices);
document.getElementById('admin-services-status-text')?.addEventListener('input', previewAdminServices);
document.getElementById('admin-profile-image-save')?.addEventListener('click', saveAdminProfileImage);
document.getElementById('admin-document-search')?.addEventListener('input', renderAdminDocuments);
document.getElementById('admin-project-search')?.addEventListener('input', renderAdminProjects);

window.editAdminDocument = editAdminDocument;
window.deleteAdminDocument = deleteAdminDocument;
window.editAdminSubject = editAdminSubject;
window.deleteAdminSubject = deleteAdminSubject;
window.editAdminInfo = editAdminInfo;
window.deleteAdminInfo = deleteAdminInfo;
window.editAdminProject = editAdminProject;
window.deleteAdminProject = deleteAdminProject;
window.openAdminModal = openAdminModal;

document.addEventListener('click', event => {
    const attachment = event.target.closest('[data-info-document-url]');
    if (attachment) {
        if (!isPlainPrimaryActivation(event)) return;
        event.preventDefault();
        const info = findInfoById(attachment.dataset.infoId);
        if (info?.section === 'studies' && !siteUniversityAccess.granted) {
            showToast('Vérifiez votre compte étudiant pour ouvrir cette ressource.');
            return;
        }
        openInfoDocumentPreview(attachment.dataset.infoDocumentTitle || 'Document', attachment.dataset.infoDocumentUrl || '');
        return;
    }
    if (event.target.id === 'info-document-close' || event.target.closest('#info-document-close') || event.target.classList.contains('info-document-backdrop')) closeInfoDocumentPreview();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !document.getElementById('info-document-modal')?.hidden) closeInfoDocumentPreview(); });

/* La visionneuse commune est définie dans image-viewer.js. */

/* Raccourcis clavier */
document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        closeImageLightbox();
        document.getElementById('profileModal')?.classList.remove('active');
        closeProjectModal();
        document.getElementById('adminModal')?.classList.remove('active');
        themePopover?.classList.remove('open');
        closeMobileMenu();
        setBodyModalState();
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        navigateToSection('courses');
        window.setTimeout(() => document.getElementById('course-search')?.focus(), motionReduced ? 0 : 180);
    }
});

/* Événements de la bibliothèque et de la PWA */
document.getElementById('courses-access-action')?.addEventListener('click', () => requestUniversityActivation('#courses'));
document.getElementById('favorites-btn')?.addEventListener('click', () => openPersonalLibrary('favorites'));
document.getElementById('pwa-footer-install-btn')?.addEventListener('click', installSitePwa);
document.getElementById('pwa-install-notice-btn')?.addEventListener('click', installSitePwa);
document.getElementById('pwa-install-notice-later')?.addEventListener('click', () => hidePwaInstallNotice(true));
document.getElementById('pwa-install-notice-close')?.addEventListener('click', () => hidePwaInstallNotice(true));
document.getElementById('library-search')?.addEventListener('input', event => {
    personalLibrarySearch = event.target.value.trim();
    renderPersonalLibrary().catch(console.warn);
});
document.querySelectorAll('[data-library-tab]').forEach(button => button.addEventListener('click', () => {
    personalLibraryTab = button.dataset.libraryTab === 'offline' ? 'offline' : 'favorites';
    renderPersonalLibrary().catch(console.warn);
}));
document.querySelectorAll('[data-favorite-filter]').forEach(button => button.addEventListener('click', () => {
    personalLibraryFilter = button.dataset.favoriteFilter || 'all';
    document.querySelectorAll('[data-favorite-filter]').forEach(item => item.classList.toggle('active', item === button));
    renderPersonalLibrary().catch(console.warn);
}));

document.addEventListener('click', async event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const directDownload = target.closest('[data-study-download-id]');
    if (directDownload) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const item = findStudyDocumentById(directDownload.dataset.studyDownloadId);
        if (!item) return showToast('Document introuvable.');
        directDownload.disabled = true;
        try {
            showToast('Préparation du téléchargement…');
            await downloadStudyDocument(item);
        } catch (error) {
            console.error('Téléchargement document :', error);
            showToast(error?.message || 'Téléchargement impossible.');
        } finally { directDownload.disabled = false; }
        return;
    }

    const viewerDownload = target.closest('#pdf-external-link, #resource-pdf-external-link, #odt-download-link, #resource-odt-download-link');
    if (viewerDownload?.href && viewerDownload.dataset.downloadName) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!siteUniversityAccess.granted) {
            showToast('Vérifiez votre compte étudiant pour télécharger cette ressource.');
            return;
        }
        try {
            showToast('Téléchargement…');
            await forceSiteFileDownload(viewerDownload.href, viewerDownload.dataset.downloadName);
        } catch (error) {
            console.error('Téléchargement viewer :', error);
            showToast(error?.message || 'Téléchargement impossible.');
        }
        return;
    }

    const favorite = target.closest('[data-favorite-type][data-favorite-id]');
    if (favorite) {
        event.preventDefault();
        event.stopImmediatePropagation();
        await toggleSiteFavorite(favorite.dataset.favoriteType, favorite.dataset.favoriteId);
        return;
    }

    const offlineButton = target.closest('[data-offline-document-id]');
    if (offlineButton) {
        event.preventDefault();
        event.stopImmediatePropagation();
        await toggleOfflineDocument(offlineButton);
        return;
    }

    const favoriteOpen = target.closest('[data-library-open]');
    if (favoriteOpen) {
        if (favoriteOpen.matches('a[href]') && !isPlainPrimaryActivation(event)) return;
        if (favoriteOpen.matches('a[href]')) event.preventDefault();
        await openResolvedFavorite(favoriteOpen.dataset.libraryOpen);
        return;
    }

    const offlineOpen = target.closest('[data-offline-open-id]');
    if (offlineOpen) {
        if (offlineOpen.matches('a[href]') && !isPlainPrimaryActivation(event)) return;
        if (offlineOpen.matches('a[href]')) event.preventDefault();
        await openOfflineEntry(offlineOpen.dataset.offlineOpenId);
        return;
    }

    const offlineRemove = target.closest('[data-offline-remove-id]');
    if (offlineRemove) { await removeOfflineEntry(offlineRemove.dataset.offlineRemoveId); return; }

    if (target.closest('[data-library-login]')) {
        if (typeof window.openAccountModal === 'function') window.openAccountModal('login');
    }
});

/* Initialisation */
document.addEventListener('DOMContentLoaded', async () => {
    const savedTheme = localStorage.getItem('portfolio-accent-theme') || 'blue';
    const savedCustomColor = localStorage.getItem('portfolio-custom-accent') || '';
    applyTheme(savedTheme, false, savedCustomColor);

    const savedMotion = localStorage.getItem('portfolio-reduced-motion');
    const systemPrefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    motionReduced = savedMotion === null ? systemPrefersReduced : savedMotion === '1';

    resizeCanvas();
    setMotionReduced(motionReduced, false);
    startRotatingText();
    const initialHash = window.location.hash.replace('#', '');
    activateSection(VALID_SECTIONS.includes(initialHash) ? initialHash : 'about', { updateHash: false, scroll: false });
    document.getElementById('current-year').textContent = String(new Date().getFullYear());

    initSupabaseClient();
    registerSitePwa().catch(console.warn);
    updateCoursesAccessUi();
    await Promise.all([loadRemoteContent(), loadPortfolioSettings(), loadPublicHomeStatus()]);
    applyPortfolioProfileImage();
    await loadSiteFavorites();
    courseSearchEntries = getCourseSearchEntries();

    renderProjects();
    renderProjectInfo();
    renderGeneralInfo();
    renderSubjects();
    updateStats();
    refreshInfoSubscriptionButtons().catch(console.warn);
    refreshFavoriteButtons();
    refreshOfflineDocumentButtons().catch(console.warn);
    updateLibraryNetworkState();
    updatePwaInstallUi();
    if (isIosPwaDevice() && !isStandalonePwa()) schedulePwaInstallNotice(1700);

    if (initialHash === 'library') renderPersonalLibrary().catch(console.warn);
    if (initialHash === 'notifications') window.refreshNotificationCenter?.();
    refreshRevealElements();
    await attemptOpenSiteDeepLink();

    window.setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        if (document.getElementById('projects')?.classList.contains('active') || document.getElementById('courses')?.classList.contains('active')) {
            refreshRemoteContentIfStale(55000).catch(console.warn);
        }
    }, 60000);

    window.setInterval(() => {
        if (document.visibilityState !== 'visible' || !document.getElementById('about')?.classList.contains('active')) return;
        loadPublicHomeStatus().catch(console.warn);
    }, 60000);
});


document.addEventListener('DOMContentLoaded', initSiteVisualPolish);
