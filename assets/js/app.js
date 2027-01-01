/*
 * Omnira — lecteur radio international (JavaScript natif, sans dépendance).
 * Le catalogue est lu depuis window.STATIONS (assets/js/stations.js) + flux personnalisés (localStorage).
 * Toutes les données de station sont affichées via textContent : aucune injection HTML.
 */
(() => {
  'use strict';

  const KEYS = {
    favorites: 'radio.favorites',
    last: 'radio.lastStation',
    volume: 'radio.volume',
    muted: 'radio.muted',
    history: 'radio.history',
    theme: 'radio.theme',
    custom: 'radio.customStations',
    worldSaved: 'radio.worldSaved',
    worldCountriesCache: 'radio.worldCountriesCache',
    worldStatsCache: 'radio.worldStatsCache',
    adConsent: 'radio.adConsent',
    sort: 'radio.sort',
    autoFailover: 'radio.autoFailover',
    dataSaver: 'radio.dataSaver',
    worldLastCache: 'radio.worldLastCache',
    eqPreset: 'radio.eqPreset',
    visualizerMode: 'radio.visualizerMode',
    collections: 'radio.collections',
    podcastAutoPlay: 'radio.podcastAutoPlayNext',
    byokPrefix: 'radio.byok.gemini.'
  };
  const MAX_COLLECTIONS = 24;
  const MAX_COLLECTION_STATIONS = 100;
  const MAX_PLAY_QUEUE = 40;
  const WORLD_COUNTRIES_TTL_MS = 12 * 60 * 60 * 1000;
  const WORLD_STATS_TTL_MS = 60 * 60 * 1000;
  const WORLD_PAGE_SIZE = 36;
  const CONNECT_TIMEOUT_MS = 10000;
  const RECONNECT_DELAYS_MS = [1000, 2200, 4500];
  const STALL_THRESHOLD_MS = 12000;
  const NOW_PLAYING_POLL_MS = 25000;
  const NOW_PLAYING_STALE_MS = NOW_PLAYING_POLL_MS * 3;
  const MAX_AUTO_FAILOVERS = 2;
  const ALL = '';
  const UNSPECIFIED = '__unspecified__';
  const HISTORY_MAX = 12;
  const LIVE_REFRESH_MS = 15000;
  const THEME_COLOR = { dark: '#090c10', light: '#f4f6f9' };

  /* ---------- Equalizer presets (5-band Web Audio EQ) ---------- */
  const EQ_BANDS = [
    { freq: 60, type: 'lowshelf', q: 1 },
    { freq: 230, type: 'peaking', q: 1 },
    { freq: 910, type: 'peaking', q: 1 },
    { freq: 3600, type: 'peaking', q: 1 },
    { freq: 14000, type: 'highshelf', q: 1 }
  ];
  const EQ_PRESETS = {
    flat: [0, 0, 0, 0, 0],
    rock: [4.5, 2.5, -1, 3, 4],
    pop: [-1.5, 2, 4, 2, -1],
    classical: [3, 1.5, -1, 2, 3.5],
    vocal: [-2.5, -1, 4, 3.5, 0.5],
    jazz: [2.5, 1, 1.5, 2, 2.5],
    bass: [6, 4, 0, -1, -0.5]
  };

  /* ---------- Activities (themes) and genre families ---------- */
  const THEMES = [
    { id: 'focus', icon: 'bi-code-slash',
      match: 'ambient|concentration|lo-?fi|chillhop|chillsynth|synthwave|spacesynth|idm|glitch|programm|coding|informatique|drone' },
    { id: 'work', icon: 'bi-briefcase',
      match: 'classical|classique|orchestr|film score|jazz|instrumental|lo-?fi|chill|downtempo|ambient' },
    { id: 'sport', icon: 'bi-lightning-charge-fill',
      match: 'fitness|workout|energetic|energique|\\bdance\\b|club|running|house|techno|hip-?hop|\\brap\\b|metal' },
    { id: 'relax', icon: 'bi-cup-hot',
      match: 'relax|detente|chill|downtempo|lounge|mellow|acoustic|soul|tarab|andalou|classical|classique|orchestr|baroque|jazz|ambient' },
    { id: 'sleep', icon: 'bi-moon-stars',
      match: 'sleep|sommeil|calm|ambient|drone|deep space' },
    { id: 'drive', icon: 'bi-car-front-fill',
      match: '\\bpop\\b|\\brock\\b|hits|top 40|road|route|voyage|conduite|synthwave|outrun|retrowave|\\bdance\\b|eclectic|eclectique|variety|variete|soul|funk|new wave|americana|electronic' },
    { id: 'discover', icon: 'bi-compass',
      match: 'eclectic|eclectique|discovery|decouverte|world|monde|tarab|andalou|oriental|vaporwave|idm|indie|alternative|folk|traditional|reggae' },
    { id: 'news', icon: 'bi-newspaper',
      match: 'news|information|actualit|current affairs|journal|general interest|generaliste|culture|science|philosoph|ideas|idees|debat|talk|analysis|documentar' }
  ];

  const FAMILIES = [
    { id: 'pop', icon: 'bi-stars', match: '\\bpop\\b|hits|top 40|variety|variete|popular' },
    { id: 'rock', icon: 'bi-speaker', match: '\\brock\\b|metal|indie|alternative' },
    { id: 'electro', icon: 'bi-soundwave',
      match: 'electro|synthwave|spacesynth|chillsynth|idm|vaporwave|techno|house|edm|glitch|space disco|cyberpunk|\\bdance\\b|club' },
    { id: 'hiphop', icon: 'bi-mic', match: 'hip-?hop|\\brap\\b|r&b|rnb' },
    { id: 'soul', icon: 'bi-vinyl', match: 'soul|funk|blues|motown|disco|groove' },
    { id: 'lofi', icon: 'bi-headphones', match: 'lo-?fi|chillhop' },
    { id: 'ambient', icon: 'bi-cloud-haze2', match: 'ambient|drone' },
    { id: 'classique', icon: 'bi-music-note-list', match: 'classical|classique|orchestr|symphon|opera|baroque|film score|soundtrack' },
    { id: 'jazz', icon: 'bi-music-note', match: 'jazz' },
    { id: 'monde', icon: 'bi-globe-europe-africa',
      match: 'world|monde|tarab|arab|andalou|oriental|morocc|maghreb|chaabi|flamenco|gnawa|reggae|\\bdub\\b|latin|afro|celtic|celtique|folk|americana|traditional' },
    { id: 'eclectic', icon: 'bi-shuffle', match: 'eclectic|eclectique|music discovery|new releases' },
    { id: 'instru', icon: 'bi-feather', match: 'instrumental|relax|detente|downtempo|lounge|sleep|sommeil|calm' },
    { id: 'news', icon: 'bi-newspaper', match: 'news|information|actualit|current affairs|debat|talk|analysis|general interest|generaliste' },
    { id: 'culture', icon: 'bi-book-half', match: 'culture|arts\\b|science|philosoph|ideas|idees|documentar' },
    { id: 'spiritual', icon: 'bi-moon', match: 'quran|coran|religio|gospel|spiritual|prayer|sacred' }
  ];
  THEMES.forEach((t) => { t.re = new RegExp(t.match); });
  FAMILIES.forEach((f) => { f.re = new RegExp(f.match); });
  const THEME_TAGS = {
    focus: 'ambient', work: 'classical', sport: 'workout', relax: 'chillout',
    sleep: 'sleep', drive: 'hits', discover: 'eclectic', news: 'news'
  };
  const FAMILY_TAGS = {
    pop: 'pop', rock: 'rock', electro: 'electronic', hiphop: 'hiphop',
    soul: 'soul', lofi: 'lofi', ambient: 'ambient', classique: 'classical',
    jazz: 'jazz', monde: 'world', eclectic: 'eclectic', instru: 'instrumental',
    news: 'news', culture: 'culture', spiritual: 'spiritual'
  };
  const INSTRUMENTAL_KEY = 'instrumental';
  const POPULAR_IDS = new Map([
    'bbc-world-service', 'france-inter', 'fip-france', 'kexp-seattle', 'radio-paradise',
    'somafm-groovesalad', 'classic-fm-uk', 'tsf-jazz', 'france-culture', 'franceinfo',
    'nightride-fm', 'wnyc-fm', 'rtl-france', 'nrj-france', 'radio-nova',
    'radio-swiss-jazz', 'deutschlandfunk', 'nhk-world-jp', 'capital-fm-uk', 'los40-es',
    'sveriges-radio-p1', 'nrk-p1-no', 'radio-classique', 'ouifm', 'dublab',
    'fip-jazz', 'somafm-dronezone'
  ].map((id, i, arr) => [id, 500 + (arr.length - i) * 10]));

  /* ---------- Stockage local ---------- */
  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
    },
    available() {
      try {
        localStorage.setItem('radio.probe', '1');
        localStorage.removeItem('radio.probe');
        return true;
      } catch (e) { return false; }
    }
  };

  /* ---------- Utilitaires ---------- */
  const $ = (id) => document.getElementById(id);
  const normalize = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

  const tr = (key, params) => I18N.t(key, params);
  const trn = (key, n, params) => I18N.tn(key, n, params);
  const loc = () => I18N.getLanguage();
  const shown = (value) => (value === UNSPECIFIED ? tr('data.unspecified') : value);
  const LANGUAGE_CODES = new Map([
    ['albanian', 'sq'], ['arabic', 'ar'], ['armenian', 'hy'], ['azerbaijani', 'az'],
    ['catalan', 'ca'], ['dutch', 'nl'], ['english', 'en'], ['french', 'fr'],
    ['german', 'de'], ['greek', 'el'], ['italian', 'it'], ['japanese', 'ja'],
    ['norwegian', 'no'], ['polish', 'pl'], ['portuguese', 'pt'], ['russian', 'ru'],
    ['spanish', 'es'], ['swedish', 'sv'], ['turkish', 'tr']
  ]);
  const languageDisplayNames = new Map();

  function langLabel(key) {
    if (key === INSTRUMENTAL_KEY) return tr('lang.instrumental');
    const code = LANGUAGE_CODES.get(key);
    if (!code) return state.langLabels.get(key) || key;
    const locale = loc();
    let names = languageDisplayNames.get(locale);
    if (!names) {
      try { names = new Intl.DisplayNames([locale], { type: 'language' }); }
      catch (e) { names = null; }
      languageDisplayNames.set(locale, names);
    }
    try {
      const label = names ? names.of(code) : '';
      if (label) return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
    } catch (e) { /* fallback sur le libellé du catalogue */ }
    return state.langLabels.get(key) || key;
  }

  function isHttpUrl(value) {
    try {
      const u = new URL(value);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (e) { return false; }
  }

  function isSafePodcastAudioUrl(value) {
    try {
      const u = new URL(String(value || ''), location.href);
      if (u.protocol === 'http:' || u.protocol === 'https:') return true;
      return u.protocol === 'blob:' && u.origin === location.origin;
    } catch (e) { return false; }
  }

  function resolveLogoUrl(value) {
    if (!value) return '';
    try {
      const u = new URL(String(value).trim(), location.href);
      if (u.origin === location.origin) return u.href;
      return u.protocol === 'https:' ? u.href : '';
    } catch (e) { return ''; }
  }

  const isHls = (url) => /\.m3u8(\?|#|$)/i.test(url);
  const isPlaylistFile = (url) => /\.(m3u|pls)(\?|#|$)/i.test(url);

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function normalizeStation(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim();
    const name = String(raw.name || '').trim();
    const streamUrl = String(raw.streamUrl || '').trim();
    if (!id || !name || !isHttpUrl(streamUrl)) {
      console.warn('Station skipped (invalid id, name or http(s) streamUrl):', raw);
      return null;
    }
    const text = (v, d) => (String(v || '').trim() || d);
    const countryCode = /^[A-Za-z]{2}$/.test(String(raw.countryCode || '').trim())
      ? String(raw.countryCode).trim().toUpperCase()
      : '';
    return {
      id, name, streamUrl,
      country: text(raw.country, UNSPECIFIED),
      countryCode,
      language: text(raw.language, UNSPECIFIED),
      genre: text(raw.genre, UNSPECIFIED),
      logoUrl: resolveLogoUrl(raw.logoUrl),
      website: isHttpUrl(raw.website) ? String(raw.website).trim() : '',
      themes: Array.isArray(raw.themes) ? raw.themes.map(String) : null,
      custom: raw.custom === true,
      world: raw.world === true || id.startsWith('rb:'),
      bitrate: Number.isFinite(Number(raw.bitrate)) ? Math.max(0, Math.round(Number(raw.bitrate))) : 0,
      codec: String(raw.codec || '').trim(),
      votes: Number.isFinite(Number(raw.votes)) ? Math.max(0, Math.round(Number(raw.votes))) : 0,
      hls: raw.hls === true || isHls(streamUrl),
      insecure: location.protocol === 'https:' && /^http:/i.test(streamUrl)
    };
  }

  /* ---------- État ---------- */
  const state = {
    stations: [],
    byId: new Map(),
    customStations: [],
    worldSaved: [],
    worldLastCache: [],
    worldCountries: [],
    worldStats: null,
    worldResults: [],
    worldLoading: false,
    worldError: false,
    worldHasMore: false,
    worldNextOffset: 0,
    worldQueryKey: '',
    favorites: new Set(),
    filters: { query: '', country: ALL, language: ALL, genre: ALL, theme: '', family: '' },
    sort: 'popular',
    autoFailover: true,
    dataSaver: false,
    view: 'home',
    history: [],
    langLabels: new Map(),
    theme: 'auto',
    interrupted: false,
    interruptedAt: 0,
    current: null,
    mediaMode: 'radio',
    podcast: null,
    episode: null,
    podcastStartAt: 0,
    podcastPlaybackRate: 1,
    podcastSleepMode: 'off',
    podcastSleepEndsAt: 0,
    podcastSleepMinutes: 0,
    podcastSleepEpisodeKey: '',
    wantPlay: false,
    status: 'idle',
    statusKey: 'status.idle',
    statusParams: null,
    volume: 80,
    muted: false,
    reconnectAttempts: 0,
    consecutiveFailovers: 0,
    failoverIds: new Set(),
    autoResumeOnOnline: false,
    playStartedAt: 0,
    streamInfoKey: '',
    streamInfoParams: null,
    nowPlayingTrack: '',
    nowPlayingArtist: '',
    nowPlayingProgram: '',
    nowPlayingForId: '',
    nowPlayingUpdatedAt: 0,
    streamStationInfo: null,
    sleepEndsAt: 0,
    sleepMinutes: 0,
    spotlightStation: null,
    explorerTab: 'themes',
    expanded: { genres: false, countries: false, languages: false },
    localCountryCode: '',
    localStations: [],
    eqPreset: 'flat',
    visualizerMode: 'aurora',
    aiMix: null,
    aiMixMood: 'focus',
    collections: [],
    activeCollectionId: '',
    editingCollectionId: '',
    assignStationId: '',
    playQueue: [],
    playQueueIndex: -1,
    podcastAutoPlayNext: true,
    cloudSyncStatus: 'idle',
    cloudSyncAt: 0
  };

  let audio = null;
  let eqCtx = null;
  let eqSourceNode = null;
  let eqPreamp = null;
  let eqFilters = [];
  let eqAttachedEl = null;
  let eqCorsEnabled = false;
  let eqUnavailableNotice = false;
  let eqAttemptUrl = '';
  const eqFallbackUrls = new Set();
  let playToken = 0;
  let connectTimer = null;
  let reconnectTimer = null;
  let stallTimer = null;
  let nowPlayingTimer = null;
  let nowPlayingAbort = null;
  let lastAudioTime = -1;
  let stallElapsedMs = 0;
  let fadeRaf = null;
  let liveTickTimer = null;
  let sleepTickTimer = null;
  let podcastSleepTickTimer = null;
  let toastTimer = null;
  let worldDebounceTimer = null;
  let worldRequestId = 0;
  let catalogVisitId = 0;
  let catalogRenderSignature = '';
  const catalogRenderedIds = new Set();
  let hls = null;
  let hlsLoader = null;
  let lastProgressSaveAt = 0;
  let isScrubbing = false;
  const HLS_SCRIPT = 'assets/vendor/hls.js-1.7.3/hls.light.min.js';

  const el = {
    list: $('station-list'), empty: $('empty-state'), count: $('result-count'),
    worldLoading: $('world-loading'), worldMoreWrap: $('world-more-wrap'), btnWorldMore: $('btn-world-more'),
    search: $('search'), clearSearch: $('btn-clear-search'),
    country: $('filter-country'), language: $('filter-language'), genre: $('filter-genre'),
    reset: $('btn-reset'), filtersSection: $('filters-section'), storageWarning: $('storage-warning'),
    orphans: $('orphans-notice'), orphansText: $('orphans-text'), forgetOrphans: $('btn-forget-orphans'),
    emptyIcon: $('empty-icon'), emptyText: $('empty-text'), emptyAction: $('empty-action'),
    navRadios: $('nav-radios'), navPodcasts: $('nav-podcasts'), navFavorites: $('nav-favorites'), favBadge: $('fav-badge'),
    navHome: $('nav-home'), headerFav: $('header-fav'),
    topNavHome: $('top-nav-home'), topNavRadios: $('top-nav-radios'), topNavPodcasts: $('top-nav-podcasts'), topNavFavorites: $('top-nav-favorites'), topFavCount: $('top-fav-count'),
    homeView: $('home-view'), catalogView: $('catalog-view'), podcastsView: $('podcasts-view'), viewTitle: $('view-title'), chips: $('active-chips'),
    homeHero: $('home-hero'), heroKicker: $('hero-kicker'), heroSummary: $('hero-summary'),
    heroSpotlight: $('hero-spotlight'), spotlightLogo: $('spotlight-logo'), spotlightName: $('spotlight-name'),
    spotlightMeta: $('spotlight-meta'), btnSpotlightPlay: $('btn-spotlight-play'), spotlightPlayLabel: $('spotlight-play-label'),
    btnRandomHome: $('btn-random-home'), btnResumeHome: $('btn-resume-home'), btnResumeLabel: $('btn-resume-label'),
    btnCatalogRandom: $('btn-catalog-random'),
    homeEmpty: $('home-empty'), clearHistory: $('btn-clear-history'),
    homeFavoritesList: $('home-favorites-list'), recents: $('recents-list'),
    homeLocal: $('home-local'), localTitle: $('h-local'), btnHomeLocalMore: $('btn-home-local-more'), localList: $('local-list'),
    momentTitle: $('h-moment'), momentList: $('moment-list'),
    picks: $('picks-list'), homeExplorer: $('home-explorer'), explorerTabs: $('explorer-tabs'),
    tabThemes: $('tab-themes'), tabGenres: $('tab-genres'), tabCountries: $('tab-countries'), tabLanguages: $('tab-languages'),
    homeThemes: $('home-themes'), homeGenres: $('home-genres'), homeCountries: $('home-countries'), homeLanguages: $('home-languages'),
    themes: $('themes-list'), genres: $('genres-list'),
    countries: $('countries-list'), languages: $('languages-list'),
    btnToggleGenres: $('btn-toggle-genres'), btnToggleCountries: $('btn-toggle-countries'), btnToggleLanguages: $('btn-toggle-languages'),
    themeInputs: [...document.querySelectorAll('input[name="theme"]')], themeHint: $('theme-hint'),
    langFieldset: $('language-settings'), langOptions: $('language-options'), langHint: $('language-hint'),
    settingAutoFailover: $('setting-auto-failover'), settingDataSaver: $('setting-data-saver'),
    player: $('player'), playerOpen: $('player-open'), logo: $('player-logo'), name: $('player-name'),
    dot: $('status-dot'), statusText: $('status-text'), playerMeta: $('player-meta'), eq: $('player-eq'),
    playerSeekRow: $('player-seek-row'), playerSeek: $('player-seek'), playerTimeCurrent: $('player-time-current'), playerTimeDuration: $('player-time-duration'),
    play: $('btn-play'), prev: $('btn-prev'), next: $('btn-next'), retry: $('btn-retry'), btnFailover: $('btn-failover'),
    playerFav: $('btn-player-fav'), btnSleep: $('btn-sleep'), sleepBadge: $('sleep-badge'),
    expandPlayer: $('btn-expand-player'),
    mute: $('btn-mute'), volume: $('volume'), volumeValue: $('volume-value'),
    sheetMute: $('sheet-mute'), sheetVolume: $('sheet-volume'), sheetVolumeValue: $('sheet-volume-value'),
    sheet: $('now-playing-sheet'), sheetLogo: $('sheet-logo'), sheetName: $('sheet-name'),
    sheetMeta: $('sheet-meta'), sheetDescription: $('sheet-description'), sheetTrackBox: $('sheet-track-box'), sheetTrack: $('sheet-track'),
    sheetTrackArtist: $('sheet-track-artist'), sheetProgramBox: $('sheet-program-box'), sheetProgram: $('sheet-program'), sheetTrackSearch: $('sheet-track-search'),
    sheetDot: $('sheet-dot'), sheetStatus: $('sheet-status'),
    sheetTimer: $('sheet-timer'), sheetQuality: $('sheet-quality'), sheetEq: $('sheet-eq'),
    sheetSeekWrap: $('sheet-seek-wrap'), sheetSeek: $('sheet-seek'), sheetTimeCurrent: $('sheet-time-current'), sheetTimeDuration: $('sheet-time-duration'),
    sheetSeekBack: $('sheet-seek-back'), sheetSeekFwd: $('sheet-seek-fwd'),
    sheetRandom: $('sheet-random'), sheetPrev: $('sheet-prev'), sheetPlay: $('sheet-play'),
    sheetNext: $('sheet-next'), sheetFav: $('sheet-fav'),
    sheetSleepRemaining: $('sheet-sleep-remaining'), sleepOptions: $('sleep-options'),
    radioSleepBlock: $('radio-sleep-block'), podcastOptionsBlock: $('podcast-options-block'),
    podcastSleepSelect: $('podcast-sleep-select'), podcastSleepRemaining: $('podcast-sleep-remaining'),
    podcastSpeedSelect: $('podcast-speed-select'), settingPodcastAutoplay: $('setting-podcast-autoplay'),
    eqBlock: $('eq-presets-block'), eqActiveLabel: $('eq-active-label'),
    eqCurve: $('eq-curve'), eqPresets: $('eq-presets'), eqNote: $('eq-note'),
    sheetShare: $('sheet-share'), sheetLocate: $('sheet-locate'), sheetWebsite: $('sheet-website'),
    sheetAddQueue: $('sheet-add-queue'), sheetCollect: $('sheet-collect'),
    sheetQueueBlock: $('sheet-queue-block'), sheetQueueTitle: $('sheet-queue-title'),
    sheetQueueCount: $('sheet-queue-count'), btnClearQueue: $('btn-clear-queue'), sheetQueueList: $('sheet-queue-list'),
    sheetSimilarBlock: $('sheet-similar-block'), sheetSimilarPlay: $('sheet-similar-play'), sheetSimilarList: $('sheet-similar-list'),
    collectionsSection: $('collections-section'), collectionsList: $('collections-list'),
    collectionActiveBar: $('collection-active-bar'), collectionActiveName: $('collection-active-name'),
    btnNewCollection: $('btn-new-collection'), btnPlayCollection: $('btn-play-collection'),
    btnRenameCollection: $('btn-rename-collection'), btnDeleteCollection: $('btn-delete-collection'),
    collectionModal: $('collection-modal'), collectionModalTitle: $('collection-modal-title'),
    collectionNameInput: $('collection-name-input'), btnSaveCollection: $('btn-save-collection'),
    assignCollectionModal: $('assign-collection-modal'), assignCollectionStationName: $('assign-collection-station-name'),
    assignCollectionList: $('assign-collection-list'), assignCollectionQuickName: $('assign-collection-quick-name'),
    btnAssignCreateCollection: $('btn-assign-create-collection'),
    shortcutsModal: $('shortcuts-modal'), btnOpenShortcuts: $('btn-open-shortcuts'), btnSettingsShortcuts: $('btn-settings-shortcuts'),
    customModal: $('custom-station-modal'), customError: $('custom-form-error'),
    customName: $('custom-name'), customUrl: $('custom-url'),
    customCountry: $('custom-country'), customGenre: $('custom-genre'),
    btnSaveCustom: $('btn-save-custom'), btnSettingsCustom: $('btn-settings-custom'),
    sortWrap: $('sort-wrap'), sortSelect: $('sort-stations'),
    btnExportBackup: $('btn-export-backup'), btnImportBackup: $('btn-import-backup'), importBackupFile: $('import-backup-file'),
    adHome: $('ad-home-container'), adCatalog: $('ad-catalog-container'),
    adConsentBanner: $('ad-consent-banner'), btnAdAccept: $('btn-ad-accept'), btnAdEssential: $('btn-ad-essential'),
    adPrivacySettings: $('ad-privacy-settings'), adConsentStatus: $('ad-consent-status'), btnAdManage: $('btn-ad-manage'),
    settingsPanel: $('settings-panel'), toast: $('app-toast')
  };

  function showToast(message) {
    if (!el.toast || !message) return;
    clearTimeout(toastTimer);
    el.toast.textContent = message;
    el.toast.classList.remove('d-none');
    toastTimer = setTimeout(() => { el.toast.classList.add('d-none'); }, 2800);
  }

  function parseLanguages(value) {
    const out = [];
    String(value).replace(/\([^)]*\)/g, ' ').split(/[\/,;&]|\bet\b|\band\b/i).forEach((part) => {
      const label = part.trim();
      const key = normalize(label);
      if (!label) return;
      if (key.startsWith('instrumental') || key.includes('sans paroles')) {
        out.push({ key: INSTRUMENTAL_KEY, label: '' });
      } else if (/^(international|mixte|mixed|multilingu|divers|various|non precis|not specified|__unspecified)/.test(key)) {
        return;
      } else {
        out.push({ key, label: label.charAt(0).toUpperCase() + label.slice(1) });
      }
    });
    return out;
  }

  function annotate(st) {
    const genre = normalize(st.genre);
    const full = genre + ' | ' + normalize(st.name);
    st.themeIds = st.themes
      ? THEMES.filter((t) => st.themes.includes(t.id)).map((t) => t.id)
      : THEMES.filter((t) => t.re.test(full)).map((t) => t.id);
    st.families = FAMILIES.filter((f) => f.re.test(genre)).map((f) => f.id);
    st.looseGenre = st.families.length ? '' : (st.genre === UNSPECIFIED ? UNSPECIFIED : st.genre.split(/[,&/]/)[0].trim());
    const langs = parseLanguages(st.language);
    st.langs = [...new Set(langs.map((l) => l.key))];
    langs.forEach((l) => { if (!state.langLabels.has(l.key)) state.langLabels.set(l.key, l.label); });
    st.searchText = normalize([st.name, st.country, st.language, st.genre].join(' '));
  }

  /* Drapeau et nom localisé : générés depuis le nom ou code ISO du pays (Intl.DisplayNames) */
  let regionByName = null;
  const displayRegionByLocale = new Map();

  function ensureRegionMap() {
    if (regionByName) return regionByName;
    regionByName = new Map();
    try {
      for (const locale of ['en', 'fr']) {
        const dn = new Intl.DisplayNames([locale], { type: 'region' });
        for (let a = 65; a <= 90; a++) {
          for (let b = 65; b <= 90; b++) {
            const code = String.fromCharCode(a, b);
            const n = dn.of(code);
            if (n && n !== code) regionByName.set(normalize(n), code);
          }
        }
      }
    } catch (e) { /* Intl.DisplayNames indisponible */ }
    [
      ['france', 'FR'],
      ['the united states of america', 'US'], ['united states', 'US'], ['usa', 'US'],
      ['the russian federation', 'RU'], ['russia', 'RU'], ['russie', 'RU'],
      ['the united kingdom', 'GB'], ['united kingdom', 'GB'], ['royaume-uni', 'GB'], ['uk', 'GB'],
      ['czechia', 'CZ'], ['czech republic', 'CZ'],
      ['turkiye', 'TR'], ['turkey', 'TR'],
      ['republic of korea', 'KR'], ['south korea', 'KR'],
      ['iran', 'IR'], ['islamic republic of iran', 'IR'],
      ['vietnam', 'VN'], ['viet nam', 'VN'],
      ['taiwan', 'TW'], ['syria', 'SY'], ['venezuela', 'VE'], ['bolivia', 'BO']
    // Explicit aliases must override Intl aliases such as FX, UK and SU.
    ].forEach(([k, v]) => { regionByName.set(k, v); });
    return regionByName;
  }

  function countryCodeFor(name) {
    if (!name || name === UNSPECIFIED || name === 'International') return '';
    const value = String(name).trim();
    if (/^[A-Za-z]{2}$/.test(value)) {
      const code = value.toUpperCase();
      // Normalize legacy CLDR region aliases to their current ISO country codes.
      return ({ FX: 'FR', UK: 'GB', SU: 'RU' })[code] || code;
    }
    const key = normalize(value);
    const knownCode = ensureRegionMap().get(key);
    if (knownCode) return knownCode;
    const worldEntry = state.worldCountries.find((country) => normalize(country.name) === key);
    return worldEntry && /^[A-Za-z]{2}$/.test(String(worldEntry.code || ''))
      ? String(worldEntry.code).toUpperCase()
      : '';
  }

  function localizedRegionName(code, fallback) {
    if (!code) return fallback || '';
    const lang = loc();
    let dn = displayRegionByLocale.get(lang);
    if (!dn) {
      try {
        dn = new Intl.DisplayNames([lang], { type: 'region' });
      } catch (e) {
        dn = null;
      }
      displayRegionByLocale.set(lang, dn);
    }
    try {
      const name = dn ? dn.of(code) : '';
      if (name && name !== code) return name;
    } catch (e) { /* ignoré */ }
    const worldEntry = state.worldCountries.find((c) => c.code === code);
    return fallback || (worldEntry && worldEntry.name) || code;
  }

  function displayCountry(value, fallbackName) {
    if (!value || value === UNSPECIFIED) return tr('data.unspecified');
    if (value === 'International') return 'International';
    const code = countryCodeFor(value);
    return code ? localizedRegionName(code, fallbackName || value) : value;
  }

  function countryFlag(nameOrCode) {
    const code = countryCodeFor(nameOrCode);
    if (!/^[A-Z]{2}$/.test(code) || code === 'XX' || code === 'T1') return '';
    return String.fromCodePoint(...[...code].map((c) => 0x1F1E6 + c.charCodeAt(0) - 65));
  }

  function dominantCountryFlag(countryCounts) {
    if (!(countryCounts instanceof Map) || countryCounts.size === 0) return '';
    const ranked = [...countryCounts.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) return '';
    return countryFlag(ranked[0][0]);
  }

  function formatStationCountry(st) {
    if (!st) return tr('data.unspecified');
    // Le nom reste la source de vérité lorsqu'un code importé est absent ou invalide.
    const code = countryCodeFor(st.country) || countryCodeFor(st.countryCode);
    const country = code ? localizedRegionName(code, st.country || code) : displayCountry(st.country, st.country);
    const flag = code ? countryFlag(code) : '';
    return (flag ? flag + ' ' : '') + country;
  }

  /* ---------- Éléments d'interface ---------- */
  function icon(name) {
    const i = document.createElement('i');
    i.className = 'bi ' + name;
    i.setAttribute('aria-hidden', 'true');
    return i;
  }

  function makeLogo(station, large) {
    const box = document.createElement('div');
    box.className = 'logo' + (large ? ' logo-lg' : '');
    box.setAttribute('aria-hidden', 'true');
    const fallback = () => box.replaceChildren(icon('bi-broadcast'));
    if (station && station.logoUrl) {
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', fallback);
      img.src = station.logoUrl;
      box.appendChild(img);
    } else {
      fallback();
    }
    return box;
  }

  function formatStationTech(st) {
    if (!st) return '';
    const codec = st.codec && st.codec !== 'UNKNOWN' ? st.codec : '';
    const kbps = st.bitrate > 0 ? st.bitrate + ' kbps' : '';
    if (codec && kbps) return codec + ' ' + kbps;
    if (kbps) return kbps;
    if (codec) return codec;
    return st.hls ? 'HLS' : '';
  }

  function createCard(st) {
    const col = document.createElement('div');
    col.className = 'col';

    const card = document.createElement('div');
    card.className = 'station-card';
    card.dataset.id = st.id;

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'station-main';
    main.dataset.action = 'play';
    main.setAttribute('aria-label', tr('station.listen', { name: st.name }));

    const text = document.createElement('div');
    text.className = 'min-w-0 flex-grow-1';
    const name = document.createElement('div');
    name.className = 'station-name';
    name.textContent = st.name;
    const meta = document.createElement('div');
    meta.className = 'station-meta tabular-nums';
    const metaParts = [formatStationCountry(st), shown(st.language), shown(st.genre)];
    const tech = formatStationTech(st);
    if (tech) metaParts.push(tech);
    meta.textContent = metaParts.join(' · ');
    if (st.custom) {
      const cBadge = document.createElement('span');
      cBadge.className = 'badge-custom';
      cBadge.textContent = '· ' + tr('station.custom.badge');
      meta.appendChild(cBadge);
    }
    if (st.insecure) {
      const b = document.createElement('span');
      b.className = 'badge-http';
      b.textContent = 'HTTP';
      b.title = tr('station.http');
      meta.appendChild(b);
    }
    text.append(name, meta);

    const eq = document.createElement('span');
    eq.className = 'eq';
    eq.setAttribute('aria-hidden', 'true');
    eq.append(document.createElement('span'), document.createElement('span'), document.createElement('span'));

    main.append(makeLogo(st, false), text, eq);
    card.appendChild(main);

    if (st.custom) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'station-action';
      del.dataset.action = 'remove-custom';
      del.title = tr('station.custom.remove');
      del.setAttribute('aria-label', tr('station.custom.removeAria', { name: st.name }));
      del.appendChild(icon('bi-x-lg'));
      card.appendChild(del);
    } else if (st.website) {
      const a = document.createElement('a');
      a.className = 'station-action';
      a.href = st.website;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = tr('station.website');
      a.setAttribute('aria-label', tr('station.websiteAria', { name: st.name }));
      a.appendChild(icon('bi-box-arrow-up-right'));
      card.appendChild(a);
    }

    const queueBtn = document.createElement('button');
    queueBtn.type = 'button';
    queueBtn.className = 'station-action btn-queue';
    queueBtn.dataset.action = 'queue';
    queueBtn.title = tr('queue.addStation');
    queueBtn.setAttribute('aria-label', tr('queue.addStationAria', { name: st.name }));
    queueBtn.appendChild(icon('bi-plus-lg'));
    card.appendChild(queueBtn);

    const collectBtn = document.createElement('button');
    collectBtn.type = 'button';
    collectBtn.className = 'station-action btn-collect';
    collectBtn.dataset.action = 'collect';
    collectBtn.title = tr('collections.addAction');
    collectBtn.setAttribute('aria-label', tr('collections.addActionAria', { name: st.name }));
    collectBtn.appendChild(icon('bi-folder-plus'));
    card.appendChild(collectBtn);

    const fav = document.createElement('button');
    fav.type = 'button';
    fav.className = 'station-action btn-fav';
    fav.dataset.action = 'favorite';
    card.appendChild(fav);

    col.appendChild(card);
    return col;
  }

  function paintFavoriteButton(btn, st) {
    if (!btn || !st) return;
    const on = state.favorites.has(st.id);
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', tr(on ? 'station.fav.removeAria' : 'station.fav.addAria', { name: st.name }));
    btn.title = tr(on ? 'station.fav.remove' : 'station.fav.add');
    btn.replaceChildren(icon(on ? 'bi-heart-fill' : 'bi-heart'));
  }

  /* ---------- Catalogue combiné (officiel + flux personnalisés + annuaire mondial) ---------- */
  function registerWorldStationsInMap(list) {
    if (!Array.isArray(list)) return;
    list.forEach((raw) => {
      const st = normalizeStation(raw);
      if (!st || state.byId.has(st.id)) return;
      st.world = true;
      st.popularityScore = (st.votes || 0) + (st.logoUrl ? 20 : 0);
      state.byId.set(st.id, st);
      annotate(st);
    });
  }

  function rememberWorldStation(st) {
    if (!st || !st.world) return;
    const savedMap = new Map();
    state.worldSaved.forEach((item) => {
      if (item && item.id) savedMap.set(item.id, item);
    });
    savedMap.set(st.id, {
      id: st.id,
      name: st.name,
      country: st.country,
      countryCode: st.countryCode,
      language: st.language,
      genre: st.genre,
      streamUrl: st.streamUrl,
      logoUrl: st.logoUrl,
      website: st.website,
      hls: st.hls,
      bitrate: st.bitrate,
      codec: st.codec,
      votes: st.votes,
      world: true
    });
    const favEntries = [];
    const otherEntries = [];
    savedMap.forEach((entry) => {
      if (state.favorites.has(entry.id)) favEntries.push(entry);
      else otherEntries.push(entry);
    });
    state.worldSaved = favEntries.concat(otherEntries.slice(-30));
    store.set(KEYS.worldSaved, state.worldSaved);
  }

  function rebuildCatalog() {
    state.stations = [];
    state.byId.clear();
    state.langLabels.clear();

    const builtin = Array.isArray(window.STATIONS) ? window.STATIONS : [];
    const custom = Array.isArray(state.customStations) ? state.customStations : [];

    builtin.forEach((r, idx) => {
      const st = normalizeStation(r);
      if (!st || state.byId.has(st.id)) return;
      if (!st.countryCode) st.countryCode = countryCodeFor(st.country);
      st.addedOrder = idx;
      st.popularityScore = (POPULAR_IDS.get(st.id) || 0) + (st.logoUrl ? 40 : 0) + (st.website ? 10 : 0);
      state.byId.set(st.id, st);
      state.stations.push(st);
      annotate(st);
    });

    custom.forEach((r, idx) => {
      const st = normalizeStation(r);
      if (!st || state.byId.has(st.id)) return;
      if (!st.countryCode) st.countryCode = countryCodeFor(st.country);
      st.addedOrder = Number.isFinite(Number(r.addedAt)) ? Number(r.addedAt) : (builtin.length + idx + 1);
      st.popularityScore = 25;
      state.byId.set(st.id, st);
      state.stations.push(st);
      annotate(st);
    });

    registerWorldStationsInMap(state.worldSaved);
    registerWorldStationsInMap(state.worldLastCache);
    registerWorldStationsInMap(state.worldResults);
    fillFilterSelects();
  }

  /* ---------- Filtres et liste ---------- */
  function fillCountrySelect() {
    const selected = state.filters.country;
    el.country.replaceChildren();
    const all = document.createElement('option');
    all.value = ALL;
    all.textContent = tr('filters.allCountries');
    el.country.appendChild(all);

    const byKey = new Map();
    const byLabel = new Set();
    const addCountry = (rawName, explicitCode) => {
      if (!rawName && !explicitCode) return;
      // Normalize names and ISO codes to one canonical country value.
      const namedCode = countryCodeFor(rawName);
      const explicitIsoCode = /^[A-Za-z]{2}$/.test(String(explicitCode || '').trim())
        ? String(explicitCode).trim().toUpperCase()
        : '';
      const code = namedCode || explicitIsoCode;
      const value = code || rawName;
      if (!value || byKey.has(value)) return;

      const countryName = displayCountry(value, rawName);
      const labelKey = normalize(countryName);
      // Different source codes can resolve to the same visible country name.
      // Keep one option only, preferring the canonical ISO code when available.
      const canonicalCode = countryCodeFor(countryName);
      const canonicalValue = canonicalCode || value;
      if (!labelKey || byLabel.has(labelKey) || byKey.has(canonicalValue)) return;

      const flag = canonicalCode ? countryFlag(canonicalCode) : (code ? countryFlag(code) : '');
      const label = (flag ? flag + ' ' : '') + countryName;
      byKey.set(canonicalValue, label);
      byLabel.add(labelKey);
    };

    state.stations.forEach((s) => addCountry(s.country, s.countryCode));
    state.worldCountries.forEach((c) => addCountry(c.name, c.code));

    [...byKey.entries()]
      .sort((a, b) => a[1].localeCompare(b[1], loc()))
      .forEach(([value, label]) => {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = label;
        el.country.appendChild(o);
      });
    if (selected !== ALL && ![...el.country.options].some((option) => option.value === selected)) {
      const fallback = document.createElement('option');
      fallback.value = selected;
      fallback.textContent = displayCountry(selected, selected);
      el.country.appendChild(fallback);
    }
    el.country.value = selected;
  }

  function fillLanguageSelect() {
    const selected = state.filters.language;
    el.language.replaceChildren();
    const all = document.createElement('option');
    all.value = ALL;
    all.textContent = tr('filters.allLanguages');
    el.language.appendChild(all);
    [...state.langLabels.keys()].map((key) => [key, langLabel(key)])
      .sort((a, b) => a[1].localeCompare(b[1], loc())).forEach(([key, label]) => {
        const o = document.createElement('option');
        o.value = key;
        o.textContent = label;
        el.language.appendChild(o);
      });
    if (selected !== ALL && ![...el.language.options].some((option) => option.value === selected)) {
      const fallback = document.createElement('option');
      fallback.value = selected;
      fallback.textContent = langLabel(selected);
      el.language.appendChild(fallback);
    }
    el.language.value = selected;
  }

  function fillGenreSelect() {
    const selected = state.filters.family ? 'f:' + state.filters.family
      : (state.filters.genre && state.filters.genre !== ALL ? 'g:' + state.filters.genre : ALL);
    const option = (value, label) => { const o = document.createElement('option'); o.value = value; o.textContent = label; return o; };
    const availableFamilies = new Set();
    const availableLooseGenres = new Set();
    state.stations.forEach((station) => {
      station.families.forEach((family) => availableFamilies.add(family));
      if (station.looseGenre) availableLooseGenres.add(station.looseGenre);
    });
    const families = FAMILIES.filter((f) => availableFamilies.has(f.id))
      .map((f) => ['f:' + f.id, tr('family.' + f.id)]);
    const loose = [...availableLooseGenres].map((g) => ['g:' + g, shown(g)]);
    el.genre.replaceChildren(option(ALL, tr('filters.allGenres')),
      ...families.concat(loose).sort((a, b) => a[1].localeCompare(b[1], loc())).map(([v, l]) => option(v, l)));
    if (selected !== ALL && ![...el.genre.options].some((item) => item.value === selected)) {
      el.genre.appendChild(option(selected, selected.startsWith('f:')
        ? tr('family.' + selected.slice(2))
        : shown(selected.slice(2))));
    }
    el.genre.value = selected;
  }

  function fillFilterSelects() {
    fillCountrySelect();
    fillLanguageSelect();
    fillGenreSelect();
  }

  function matchesSearch(st, q) {
    if (!q) return true;
    const terms = q.split(/\s+/).filter(Boolean);
    return terms.every((t) => st.searchText.includes(t));
  }

  function matchesCountryFilter(st, countryFilter) {
    if (countryFilter === ALL) return true;
    if (/^[A-Z]{2}$/.test(countryFilter)) {
      return st.countryCode === countryFilter || countryCodeFor(st.country) === countryFilter;
    }
    return st.country === countryFilter;
  }

  function stationPopularity(st) {
    const favBoost = state.favorites.has(st.id) ? 120 : 0;
    const histIdx = state.history.indexOf(st.id);
    const histBoost = histIdx !== -1 ? Math.max(10, 80 - histIdx * 6) : 0;
    let dataSaverDelta = 0;
    if (state.dataSaver && st.bitrate > 0) {
      if (st.bitrate <= 64) dataSaverDelta = 180;
      else if (st.bitrate <= 96) dataSaverDelta = 120;
      else if (st.bitrate > 128) dataSaverDelta = -120;
    }
    return (st.popularityScore || 0) + favBoost + histBoost + dataSaverDelta;
  }

  function compareStations(a, b) {
    if (state.sort === 'popular') {
      const diff = stationPopularity(b) - stationPopularity(a);
      if (diff !== 0) return diff;
    } else if (state.sort === 'recent') {
      const diff = (b.addedOrder || 0) - (a.addedOrder || 0);
      if (diff !== 0) return diff;
    }
    return a.name.localeCompare(b.name, loc());
  }

  function matchesFilters(st) {
    const f = state.filters;
    const q = normalize(f.query);
    return (
      matchesSearch(st, q) &&
      matchesCountryFilter(st, f.country) &&
      (f.language === ALL || st.langs.includes(f.language)) &&
      (f.genre === ALL || st.looseGenre === f.genre) &&
      (!f.theme || st.themeIds.includes(f.theme)) &&
      (!f.family || st.families.includes(f.family))
    );
  }

  function filteredStations() {
    return state.stations.filter(matchesFilters).sort(compareStations);
  }

  function customFilteredStations(matched) {
    const base = matched || filteredStations();
    return base.filter((s) => s.custom);
  }

  function dedupedWorldResults(existingItems) {
    const existing = existingItems || [];
    const seenIds = new Set(existing.map((s) => s.id));
    const seenStreams = new Set(existing.map((s) => s.streamUrl.replace(/\/$/, '')));
    return state.worldResults.filter((s) => {
      const stream = s.streamUrl.replace(/\/$/, '');
      if (seenIds.has(s.id) || seenStreams.has(stream)) return false;
      seenIds.add(s.id);
      seenStreams.add(stream);
      return true;
    });
  }

  function catalogItems() {
    const matched = filteredStations();
    const customItems = customFilteredStations(matched);
    const builtinItems = matched.filter((s) => !s.custom);
    const existingItems = customItems.concat(builtinItems);
    const worldItems = dedupedWorldResults(existingItems);
    const seenIds = new Set(existingItems.map((s) => s.id));
    const cachedOffline = state.worldLastCache
      .map((r) => state.byId.get(r.id) || normalizeStation(r))
      .filter((s) => s && !seenIds.has(s.id) && matchesFilters(s));
    const cachedItems = [];
    const seenStreams = new Set(existingItems.concat(worldItems).map((s) => s.streamUrl.replace(/\/$/, '')));
    cachedOffline.forEach((s) => {
      const stream = s.streamUrl.replace(/\/$/, '');
      if (seenIds.has(s.id) || seenStreams.has(stream)) return;
      seenIds.add(s.id);
      seenStreams.add(stream);
      cachedItems.push(s);
    });

    // Always keep matching built-in stations alongside directory results.
    return customItems.concat(builtinItems, worldItems, cachedItems.sort(compareStations));
  }

  function favoriteStations(q) {
    if (state.view === 'favorites' && state.activeCollectionId) {
      const col = state.collections.find((c) => c.id === state.activeCollectionId);
      if (col) {
        const idSet = new Set(col.stationIds);
        return [...state.byId.values()]
          .filter((s) => idSet.has(s.id) && matchesSearch(s, q))
          .sort(compareStations);
      }
    }
    return [...state.byId.values()]
      .filter((s) => state.favorites.has(s.id) && matchesSearch(s, q))
      .sort(compareStations);
  }

  function allFavoriteStations(q) {
    return [...state.byId.values()]
      .filter((s) => state.favorites.has(s.id) && matchesSearch(s, q))
      .sort(compareStations);
  }

  function getNavigationQueue() {
    const q = normalize(state.filters.query);
    if (state.view === 'favorites') {
      const favs = favoriteStations(q);
      if (favs.length) return favs;
    }
    if (state.view === 'radios') {
      const list = catalogItems();
      if (list.length) return list;
    }
    return [...state.stations].sort(compareStations);
  }

  function paintAllFavButtons() {
    document.querySelectorAll('.station-card .btn-fav').forEach((btn) => {
      const st = state.byId.get(btn.closest('.station-card').dataset.id);
      if (st) paintFavoriteButton(btn, st);
    });
    paintPlayerFav();
  }

  function paintPlayerFav() {
    if (state.mediaMode === 'podcast' && state.podcast) {
      const pod = state.podcast;
      const on = !!window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.isFavorite(pod.id);
      [el.playerFav, el.sheetFav].forEach((btn) => {
        if (!btn) return;
        btn.disabled = false;
        btn.setAttribute('aria-pressed', String(on));
        btn.classList.toggle('is-fav-active', on);
        btn.setAttribute('aria-label', tr(on ? 'podcasts.favRemoveAria' : 'podcasts.favAddAria', { name: pod.title }));
        btn.title = tr(on ? 'podcasts.favRemove' : 'podcasts.favAdd');
        btn.replaceChildren(icon(on ? 'bi-heart-fill' : 'bi-heart'));
      });
      return;
    }
    const st = state.current;
    const on = !!st && state.favorites.has(st.id);
    [el.playerFav, el.sheetFav].forEach((btn) => {
      if (!btn) return;
      btn.disabled = !st;
      btn.setAttribute('aria-pressed', String(on));
      btn.classList.toggle('is-fav-active', on);
      btn.setAttribute('aria-label', st ? tr(on ? 'station.fav.removeAria' : 'station.fav.addAria', { name: st.name }) : tr('station.fav.add'));
      btn.title = tr(on ? 'station.fav.remove' : 'station.fav.add');
      btn.replaceChildren(icon(on ? 'bi-heart-fill' : 'bi-heart'));
    });
  }

  function orphanIds() {
    return [...state.favorites].filter((id) => !state.byId.has(id));
  }

  function showStorageWarning() { el.storageWarning.classList.remove('d-none'); }

  function persistFavorites() {
    if (!store.set(KEYS.favorites, [...state.favorites])) showStorageWarning();
    scheduleCloudPush();
  }

  function toggleFavorite(id) {
    const st = state.byId.get(id);
    if (!st) return;
    const adding = !state.favorites.has(id);
    if (adding) state.favorites.add(id); else state.favorites.delete(id);
    if (st.world) rememberWorldStation(st);
    persistFavorites();
    if (state.view === 'favorites') {
      renderList();
      paintPlayerFav();
    } else {
      if (state.view === 'home') renderHomeFavorites();
      paintAllFavButtons();
      paintCardStates();
      paintNav();
    }
    showToast(tr(adding ? 'station.fav.add' : 'station.fav.remove'));
  }

  /* ---------- Custom Collections ---------- */
  function normalizeCollection(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
    if (!id || !name) return null;
    const seen = new Set();
    const stationIds = [];
    if (Array.isArray(raw.stationIds)) {
      for (const sid of raw.stationIds) {
        if (typeof sid !== 'string') continue;
        const t = sid.trim();
        if (!t || t.length > 120 || seen.has(t)) continue;
        seen.add(t);
        stationIds.push(t);
        if (stationIds.length >= MAX_COLLECTION_STATIONS) break;
      }
    }
    return {
      id,
      name,
      stationIds,
      updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Math.max(0, Math.floor(Number(raw.updatedAt))) : Date.now()
    };
  }

  function persistCollections() {
    if (!store.set(KEYS.collections, state.collections)) showStorageWarning();
    scheduleCloudPush();
  }

  function openModalSafely(modalEl) {
    if (!window.bootstrap || !modalEl) return;
    const modal = window.bootstrap.Modal.getOrCreateInstance(modalEl);
    const activeOc = document.querySelector('.offcanvas.show');
    if (activeOc) {
      const oc = window.bootstrap.Offcanvas.getInstance(activeOc);
      if (oc) {
        activeOc.addEventListener('hidden.bs.offcanvas', () => modal.show(), { once: true });
        oc.hide();
        return;
      }
    }
    modal.show();
  }

  function renderCollectionsSection() {
    if (!el.collectionsSection || !el.collectionsList) return;
    const inFav = state.view === 'favorites';
    el.collectionsSection.classList.toggle('d-none', !inFav);
    if (!inFav) return;

    if (state.activeCollectionId && !state.collections.some((c) => c.id === state.activeCollectionId)) {
      state.activeCollectionId = '';
    }

    const totalFavCount = allFavoriteStations('').length;
    const buttons = [];

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'collection-chip-card' + (!state.activeCollectionId ? ' active' : '');
    allBtn.dataset.collectionId = '';
    allBtn.setAttribute('aria-pressed', String(!state.activeCollectionId));
    const allLabel = document.createElement('span');
    allLabel.textContent = tr('collections.allFavorites');
    const allCount = document.createElement('span');
    allCount.className = 'collection-chip-count tabular-nums';
    allCount.textContent = I18N.number(totalFavCount);
    allBtn.append(allLabel, allCount);
    buttons.push(allBtn);

    state.collections.forEach((col) => {
      const active = state.activeCollectionId === col.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'collection-chip-card' + (active ? ' active' : '');
      btn.dataset.collectionId = col.id;
      btn.setAttribute('aria-pressed', String(active));
      const label = document.createElement('span');
      label.textContent = col.name;
      const count = document.createElement('span');
      count.className = 'collection-chip-count tabular-nums';
      const validCount = col.stationIds.filter((id) => state.byId.has(id)).length;
      count.textContent = I18N.number(validCount);
      btn.append(label, count);
      buttons.push(btn);
    });

    el.collectionsList.replaceChildren(...buttons);

    const activeCol = state.collections.find((c) => c.id === state.activeCollectionId) || null;
    if (el.collectionActiveBar && el.collectionActiveName) {
      el.collectionActiveBar.classList.toggle('d-none', !activeCol);
      if (activeCol) {
        const validCount = activeCol.stationIds.filter((id) => state.byId.has(id)).length;
        el.collectionActiveName.textContent = `${activeCol.name} · ${trn('count.stations', validCount)}`;
      }
    }
  }

  function createCollectionRecord(name) {
    const clean = String(name || '').trim().slice(0, 60);
    if (!clean) return null;
    if (state.collections.length >= MAX_COLLECTIONS) {
      showToast(tr('collections.maxReached'));
      return null;
    }
    const slug = normalize(clean).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'col';
    const col = {
      id: 'col-' + slug + '-' + Date.now().toString(36),
      name: clean,
      stationIds: [],
      updatedAt: Date.now()
    };
    state.collections.unshift(col);
    persistCollections();
    return col;
  }

  function openCollectionModal(editingId = '') {
    if (!el.collectionModal || !el.collectionNameInput) return;
    state.editingCollectionId = editingId || '';
    const existing = state.editingCollectionId
      ? state.collections.find((c) => c.id === state.editingCollectionId)
      : null;
    if (el.collectionModalTitle) {
      el.collectionModalTitle.textContent = tr(existing ? 'collections.renameTitle' : 'collections.createTitle');
    }
    el.collectionNameInput.value = existing ? existing.name : '';
    openModalSafely(el.collectionModal);
    setTimeout(() => { if (el.collectionNameInput) el.collectionNameInput.focus(); }, 180);
  }

  function saveCollectionFromModal() {
    if (!el.collectionNameInput) return;
    const clean = el.collectionNameInput.value.trim().slice(0, 60);
    if (!clean) {
      el.collectionNameInput.focus();
      return;
    }
    if (state.editingCollectionId) {
      const target = state.collections.find((c) => c.id === state.editingCollectionId);
      if (target) {
        target.name = clean;
        target.updatedAt = Date.now();
        persistCollections();
        showToast(tr('collections.renamed', { name: clean }));
      }
    } else {
      const created = createCollectionRecord(clean);
      if (!created) return;
      if (state.view === 'favorites') state.activeCollectionId = created.id;
      showToast(tr('collections.created', { name: clean }));
    }
    state.editingCollectionId = '';
    if (window.bootstrap && el.collectionModal) {
      const m = window.bootstrap.Modal.getInstance(el.collectionModal);
      if (m) m.hide();
    }
    if (state.view === 'favorites') renderList();
  }

  function deleteActiveCollection() {
    if (!state.activeCollectionId) return;
    const idx = state.collections.findIndex((c) => c.id === state.activeCollectionId);
    if (idx === -1) return;
    const removed = state.collections[idx];
    state.collections.splice(idx, 1);
    state.activeCollectionId = '';
    persistCollections();
    renderList();
    showToast(tr('collections.deleted', { name: removed.name }));
  }

  function playActiveCollection() {
    const col = state.collections.find((c) => c.id === state.activeCollectionId);
    if (!col) return;
    const stations = col.stationIds.map((id) => state.byId.get(id)).filter(Boolean);
    if (!stations.length) {
      showToast(tr('collections.emptyPlay'));
      return;
    }
    const items = stations.map((st, idx) => ({
      uid: `q-col-${col.id}-${st.id}-${idx}`,
      kind: 'radio',
      id: st.id,
      title: st.name
    }));
    enqueueQueueItems(items, { replace: true, playIndex: 0, playNow: true });
  }

  function toggleStationInCollection(collectionId, stationId) {
    const col = state.collections.find((c) => c.id === collectionId);
    const st = state.byId.get(stationId);
    if (!col || !st) return;
    const idx = col.stationIds.indexOf(stationId);
    if (idx >= 0) {
      col.stationIds.splice(idx, 1);
    } else {
      if (col.stationIds.length >= MAX_COLLECTION_STATIONS) return;
      col.stationIds.push(stationId);
      if (st.world) rememberWorldStation(st);
    }
    col.updatedAt = Date.now();
    persistCollections();
    if (state.view === 'favorites') renderList();
    showToast(tr('collections.updated', { name: col.name }));
  }

  function renderAssignCollectionList() {
    if (!el.assignCollectionList) return;
    const stationId = state.assignStationId;
    if (!state.collections.length) {
      const emptyP = document.createElement('p');
      emptyP.className = 'small text-muted-ui mb-0';
      emptyP.textContent = tr('collections.empty');
      el.assignCollectionList.replaceChildren(emptyP);
      return;
    }
    const rows = state.collections.map((col) => {
      const checked = col.stationIds.includes(stationId);
      const row = document.createElement('label');
      row.className = 'assign-collection-row';
      const titleWrap = document.createElement('span');
      titleWrap.className = 'min-w-0 flex-grow-1';
      const nameEl = document.createElement('span');
      nameEl.className = 'fw-medium small d-block text-truncate';
      nameEl.textContent = col.name;
      const countEl = document.createElement('span');
      countEl.className = 'small text-muted-ui tabular-nums';
      countEl.textContent = trn('count.stations', col.stationIds.filter((id) => state.byId.has(id)).length);
      titleWrap.append(nameEl, countEl);

      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'form-check-input';
      box.checked = checked;
      box.addEventListener('change', () => {
        toggleStationInCollection(col.id, stationId);
        renderAssignCollectionList();
      });

      row.append(titleWrap, box);
      return row;
    });
    el.assignCollectionList.replaceChildren(...rows);
  }

  function openAssignCollectionModal(stationId) {
    const st = state.byId.get(stationId);
    if (!st || !el.assignCollectionModal) return;
    state.assignStationId = st.id;
    if (el.assignCollectionStationName) el.assignCollectionStationName.textContent = st.name;
    if (el.assignCollectionQuickName) el.assignCollectionQuickName.value = '';
    renderAssignCollectionList();
    openModalSafely(el.assignCollectionModal);
  }

  function removeCustomStation(id) {
    const idx = state.customStations.findIndex((s) => s.id === id);
    if (idx === -1) return;
    state.customStations.splice(idx, 1);
    if (!store.set(KEYS.custom, state.customStations)) showStorageWarning();
    if (state.favorites.delete(id)) persistFavorites();
    let colsChanged = false;
    state.collections.forEach((col) => {
      const before = col.stationIds.length;
      col.stationIds = col.stationIds.filter((sid) => sid !== id);
      if (col.stationIds.length !== before) colsChanged = true;
    });
    if (colsChanged) store.set(KEYS.collections, state.collections);
    state.history = state.history.filter((x) => x !== id);
    store.set(KEYS.history, state.history);
    scheduleCloudPush();
    if (state.current && state.current.id === id) {
      state.wantPlay = false;
      releaseAudio();
      state.current = null;
      paintPlayerStation();
      setStatus('idle');
    }
    rebuildCatalog();
    syncFilterControls();
    if (state.view === 'home') renderHome(); else renderList();
    showToast(tr('custom.removed'));
  }

  function showEmpty(iconName, text, withAction) {
    el.emptyIcon.className = 'bi ' + iconName + ' fs-1 d-block mb-2';
    el.emptyText.textContent = text;
    el.emptyAction.classList.toggle('d-none', !withAction);
    el.empty.classList.remove('d-none');
  }

  function viewTitleText() {
    if (state.view === 'favorites') return tr('view.favorites');
    const f = state.filters;
    const parts = [];
    if (f.theme) parts.push(tr('theme.' + f.theme + '.title'));
    if (f.family) parts.push(tr('family.' + f.family));
    if (f.genre) parts.push(shown(f.genre));
    if (f.country) parts.push(displayCountry(f.country));
    if (f.language) parts.push(langLabel(f.language));
    if (parts.length) return parts.join(' · ');
    return f.query ? tr('view.search') : tr('view.all');
  }

  function renderChips() {
    const f = state.filters;
    const selectedLabel = (select, fallback) => {
      const option = select && select.options[select.selectedIndex];
      return option ? option.textContent.trim() : fallback;
    };
    const chips = [];
    if (f.query.trim()) chips.push({ key: 'query', label: '“' + f.query.trim() + '”' });
    if (f.country !== ALL) chips.push({ key: 'country', label: selectedLabel(el.country, displayCountry(f.country, f.country)) });
    if (f.language !== ALL) chips.push({ key: 'language', label: selectedLabel(el.language, langLabel(f.language)) });
    if (f.family) chips.push({ key: 'family', label: selectedLabel(el.genre, tr('family.' + f.family)) });
    else if (f.genre !== ALL) chips.push({ key: 'genre', label: selectedLabel(el.genre, shown(f.genre)) });
    if (f.theme) chips.push({ key: 'theme', label: tr('theme.' + f.theme + '.title') });

    el.chips.replaceChildren(...chips.map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.clear = c.key;
      b.setAttribute('aria-label', tr('chip.remove', { name: c.label }));
      const t = document.createElement('span');
      t.textContent = c.label;
      b.append(t, icon('bi-x-lg'));
      return b;
    }));
    el.chips.classList.toggle('d-none', chips.length === 0 || state.view !== 'radios');
    if (el.reset) {
      const active = hasActiveCatalogFilters();
      el.reset.disabled = !active;
      el.reset.classList.toggle('opacity-50', !active);
    }
  }

  function clearCatalogFilter(key) {
    if (key === 'query') state.filters.query = '';
    else if (key === 'country') state.filters.country = ALL;
    else if (key === 'language') state.filters.language = ALL;
    else if (key === 'genre') state.filters.genre = ALL;
    else if (key === 'family') state.filters.family = '';
    else if (key === 'theme') state.filters.theme = '';
    syncFilterControls();
    renderList();
  }

  function buildWorldSearchParams(offset) {
    const f = state.filters;
    const sp = new URLSearchParams();
    sp.set('limit', String(WORLD_PAGE_SIZE));
    sp.set('offset', String(offset || 0));
    sp.set('sort', state.sort || 'popular');
    if (state.dataSaver) sp.set('datasaver', '1');
    const q = f.query.trim();
    if (q) sp.set('q', q);
    if (f.country && f.country !== ALL && f.country !== UNSPECIFIED && f.country !== 'International') {
      if (/^[A-Z]{2}$/.test(f.country)) sp.set('countrycode', f.country);
      else sp.set('country', f.country);
    }
    let tag = '';
    if (f.family && FAMILY_TAGS[f.family]) tag = FAMILY_TAGS[f.family];
    else if (f.theme && THEME_TAGS[f.theme]) tag = THEME_TAGS[f.theme];
    else if (f.genre && f.genre !== ALL && f.genre !== UNSPECIFIED) tag = f.genre.split(/[,&/]/)[0].trim();
    if (f.language === INSTRUMENTAL_KEY && !tag) tag = 'instrumental';
    if (tag) sp.set('tag', tag);
    if (f.language && f.language !== ALL && f.language !== INSTRUMENTAL_KEY) {
      const rawLang = state.langLabels.get(f.language) || f.language;
      sp.set('language', rawLang.toLowerCase());
    }
    return sp;
  }

  function currentWorldQueryKey() {
    return buildWorldSearchParams(0).toString();
  }

  function hasActiveCatalogFilters() {
    const f = state.filters;
    return !!(f.query.trim() || f.country !== ALL || f.language !== ALL || f.genre !== ALL || f.theme || f.family);
  }

  function updateCatalogCount(displayItems) {
    if (state.view === 'favorites') {
      el.count.textContent = trn('count.favorites', displayItems.length);
      return;
    }
    const worldTotal = state.worldStats && state.worldStats.stations > 0 ? state.worldStats.stations : 0;
    if (!hasActiveCatalogFilters() && worldTotal) {
      el.count.textContent = tr('catalog.countWorldTotal', {
        shown: I18N.number(displayItems.length),
        total: I18N.number(worldTotal)
      });
    } else if (state.worldLoading && displayItems.length === 0) {
      el.count.textContent = tr('world.loading');
    } else {
      el.count.textContent = trn('world.countShown', displayItems.length);
    }
  }

  function syncCatalogEmptyState(displayItems) {
    const inFav = state.view === 'favorites';
    const q = normalize(state.filters.query);
    if (inFav && displayItems.length === 0) {
      if (state.activeCollectionId) showEmpty('bi-folder', tr('collections.empty'), false);
      else if (q && allFavoriteStations('').length > 0) showEmpty('bi-search', tr('empty.noFavoritesMatch'), false);
      else showEmpty('bi-heart', tr('empty.noFavorites'), true);
    } else if (!inFav && !state.worldLoading && displayItems.length === 0) {
      showEmpty('bi-search', tr('empty.noMatch'), false);
    } else {
      el.empty.classList.add('d-none');
    }
  }

  function paintCatalogStations() {
    const inFav = state.view === 'favorites';
    const q = normalize(state.filters.query);
    const items = inFav ? favoriteStations(q) : catalogItems();

    renderCollectionsSection();

    const nextSignature = [
      catalogVisitId,
      state.view,
      state.sort,
      state.dataSaver ? 1 : 0,
      inFav ? (state.activeCollectionId + '|' + q) : state.worldQueryKey,
      (!inFav && state.worldError) ? 'err' : ''
    ].join('|');
    if (nextSignature !== catalogRenderSignature) {
      catalogRenderSignature = nextSignature;
      catalogRenderedIds.clear();
    }

    const frag = document.createDocumentFragment();
    let enterIndex = 0;
    items.forEach((st) => {
      const col = createCard(st);
      paintFavoriteButton(col.querySelector('.btn-fav'), st);
      if (!catalogRenderedIds.has(st.id)) {
        catalogRenderedIds.add(st.id);
        col.classList.add('station-col-enter', 'enter-d-' + Math.min(enterIndex, 11));
        enterIndex++;
      }
      frag.appendChild(col);
    });
    el.list.replaceChildren(frag);

    if (el.worldLoading) el.worldLoading.classList.toggle('d-none', inFav || !state.worldLoading);
    if (el.worldMoreWrap && el.btnWorldMore) {
      const showMore = !inFav && state.worldHasMore && dedupedWorldResults().length > 0;
      el.worldMoreWrap.classList.toggle('d-none', !showMore);
      el.btnWorldMore.disabled = state.worldLoading;
    }

    if (el.sortWrap) el.sortWrap.classList.toggle('d-none', items.length === 0 && !state.worldLoading);
    updateCatalogCount(items);
    syncCatalogEmptyState(items);

    const orphans = inFav && state.stations.length > 0 ? orphanIds().length : 0;
    el.orphans.classList.toggle('d-none', orphans === 0);
    if (orphans > 0) el.orphansText.textContent = trn('orphans.text', orphans);
    el.viewTitle.textContent = viewTitleText();
    renderChips();
    paintNav();
    paintCardStates();
  }

  async function fetchWorldDirectory(opts) {
    const append = !!(opts && opts.append);
    const key = currentWorldQueryKey();
    if (!append && state.worldQueryKey === key && (state.worldResults.length > 0 || state.worldLoading)) {
      paintCatalogStations();
      return;
    }

    const requestId = ++worldRequestId;
    const offset = append ? state.worldNextOffset : 0;
    if (!append) {
      state.worldQueryKey = key;
      state.worldResults = [];
      state.worldHasMore = false;
      state.worldNextOffset = 0;
    }
    state.worldLoading = true;
    state.worldError = false;
    paintCatalogStations();

    try {
      const sp = buildWorldSearchParams(offset);
      const res = await fetch('/api/stations?' + sp.toString(), { headers: { Accept: 'application/json' } });
      if (requestId !== worldRequestId) return;
      const body = await res.json().catch(() => null);
      if (requestId !== worldRequestId) return;

      if (!res.ok || !body || !Array.isArray(body.stations)) {
        state.worldLoading = false;
        state.worldError = true;
        state.worldHasMore = false;
        paintCatalogStations();
        return;
      }

      const incoming = body.stations.map(normalizeStation).filter(Boolean);
      registerWorldStationsInMap(incoming);
      if (append) {
        const seen = new Set(state.worldResults.map((s) => s.id));
        incoming.forEach((s) => {
          const registered = state.byId.get(s.id) || s;
          if (!seen.has(registered.id)) {
            seen.add(registered.id);
            state.worldResults.push(registered);
          }
        });
      } else {
        state.worldResults = incoming.map((s) => state.byId.get(s.id) || s);
      }
      state.worldHasMore = !!body.hasMore;
      state.worldNextOffset = Number.isSafeInteger(body.nextOffset) && body.nextOffset >= offset
        ? body.nextOffset
        : offset + incoming.length;
      state.worldLoading = false;
      state.worldError = false;
      if (!append && incoming.length > 0 && !hasActiveCatalogFilters()) {
        state.worldLastCache = incoming.slice(0, 36);
        store.set(KEYS.worldLastCache, state.worldLastCache);
      }
      paintCatalogStations();
    } catch (e) {
      if (requestId !== worldRequestId) return;
      state.worldLoading = false;
      state.worldError = true;
      state.worldHasMore = false;
      paintCatalogStations();
    }
  }

  function scheduleWorldDirectoryFetch(immediate) {
    clearTimeout(worldDebounceTimer);
    if (state.view !== 'radios') return;
    if (immediate) {
      fetchWorldDirectory({ append: false });
      return;
    }
    worldDebounceTimer = setTimeout(() => {
      if (state.view === 'radios') fetchWorldDirectory({ append: false });
    }, 300);
  }

  function renderList(opts) {
    if (state.view !== 'favorites') {
      const debounce = !!(opts && opts.debounceWorld);
      scheduleWorldDirectoryFetch(!debounce);
    }
    paintCatalogStations();
  }

  /* ---------- Accueil ---------- */
  function makeCategoryCard(opts) {
    const col = document.createElement('div');
    col.className = 'col';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'card cat-card';
    btn.dataset.patch = JSON.stringify(opts.patch);
    const body = document.createElement('span');
    body.className = 'card-body d-flex align-items-center gap-2 p-2';
    const ico = document.createElement('span');
    ico.className = 'cat-icon' + (opts.flag ? ' cat-flag' : '');
    ico.setAttribute('aria-hidden', 'true');
    if (opts.flag) ico.textContent = opts.flag; else ico.appendChild(icon(opts.icon));
    const txt = document.createElement('span');
    txt.className = 'min-w-0';
    const title = document.createElement('span');
    title.className = 'cat-title d-block';
    title.textContent = opts.title;
    txt.appendChild(title);
    (opts.lines || []).forEach((line) => {
      const sub = document.createElement('span');
      sub.className = 'cat-sub d-block';
      sub.textContent = line;
      txt.appendChild(sub);
    });
    body.append(ico, txt);
    btn.appendChild(body);
    col.appendChild(btn);
    return col;
  }

  function fillSection(listEl, cards) {
    listEl.replaceChildren(...cards);
    listEl.closest('section').classList.toggle('d-none', cards.length === 0);
  }

  function stationCards(list, target) {
    const frag = list.map((st) => {
      const col = createCard(st);
      paintFavoriteButton(col.querySelector('.btn-fav'), st);
      return col;
    });
    fillSection(target, frag);
  }

  const MOMENT_THEMES = {
    morning: ['news', 'drive', 'discover'],
    afternoon: ['focus', 'work', 'discover'],
    evening: ['relax', 'discover', 'drive'],
    night: ['sleep', 'relax', 'focus']
  };
  const CATEGORY_CAPS = { genres: 12, countries: 12, languages: 8 };

  function stableHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function getDayPeriod() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return 'morning';
    if (h >= 12 && h < 18) return 'afternoon';
    if (h >= 18 && h < 22) return 'evening';
    return 'night';
  }

  function pickMomentStations(period, count) {
    const preferred = MOMENT_THEMES[period] || MOMENT_THEMES.afternoon;
    const d = new Date();
    const seed = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + '|' + period;
    const scored = state.stations.map((s) => {
      let score = 0;
      for (let i = 0; i < preferred.length; i++) {
        if (s.themeIds.includes(preferred[i])) {
          score = preferred.length - i;
          break;
        }
      }
      return { s, score, h: stableHash(seed + '|' + s.id) };
    });
    scored.sort((a, b) => b.score - a.score || a.h - b.h || a.s.id.localeCompare(b.s.id));
    return scored.slice(0, count).map((x) => x.s);
  }

  function pickSpotlightStation(period) {
    if (!state.stations.length) return null;
    const preferred = MOMENT_THEMES[period] || MOMENT_THEMES.afternoon;
    const d = new Date();
    const seed = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate() + '-' + d.getHours();
    const momentPool = state.stations.filter((s) => s.logoUrl && preferred.some((t) => s.themeIds.includes(t)));
    const pool = momentPool.length ? momentPool : state.stations.filter((s) => s.logoUrl);
    const list = pool.length ? pool : state.stations;
    return list
      .map((s) => ({ s, h: stableHash('spotlight|' + seed + '|' + s.id) }))
      .sort((a, b) => a.h - b.h || a.s.id.localeCompare(b.s.id))[0].s;
  }

  function paintSpotlightState() {
    if (!el.heroSpotlight || !el.btnSpotlightPlay) return;
    const st = state.spotlightStation;
    const isCurrent = !!st && !!state.current && state.current.id === st.id;
    const isPlaying = isCurrent && state.status === 'playing';
    const active = isCurrent && state.wantPlay;
    el.heroSpotlight.classList.toggle('is-playing', isPlaying);
    const ico = el.btnSpotlightPlay.querySelector('i');
    if (ico) ico.className = 'bi ' + (active ? 'bi-pause-fill' : 'bi-play-fill');
    if (el.spotlightPlayLabel) {
      el.spotlightPlayLabel.textContent = tr(active ? 'home.spotlight.playing' : 'home.spotlight.listen');
    }
  }

  function paintHeroResume() {
    const st = state.spotlightStation;
    const showResume = !!state.current && !state.wantPlay && (!st || state.current.id !== st.id);
    if (showResume) {
      el.btnResumeLabel.textContent = tr('home.hero.resume', { name: state.current.name });
      el.btnResumeHome.classList.remove('d-none');
    } else {
      el.btnResumeHome.classList.add('d-none');
    }
  }

  function renderHero() {
    const total = state.stations.length;
    el.homeHero.classList.toggle('d-none', total === 0);
    if (total === 0) {
      if (el.heroSpotlight) el.heroSpotlight.classList.add('d-none');
      return;
    }
    const period = getDayPeriod();
    if (el.heroKicker) el.heroKicker.textContent = tr('home.hero.kicker.' + period);
    const curatedCountries = new Set(state.stations.map((s) => s.countryCode || s.country).filter((c) => c && c !== UNSPECIFIED)).size;
    if (state.worldStats && state.worldStats.stations > total) {
      el.heroSummary.textContent = tr('home.hero.summaryWorld', {
        stations: I18N.number(state.worldStats.stations),
        countries: I18N.number(Math.max(curatedCountries, state.worldStats.countries || 0))
      });
    } else {
      el.heroSummary.textContent = tr('home.hero.summary', { stations: I18N.number(total), countries: I18N.number(curatedCountries) });
    }

    const st = pickSpotlightStation(period);
    state.spotlightStation = st;
    if (el.heroSpotlight) {
      el.heroSpotlight.classList.toggle('d-none', !st);
      if (st) {
        const logoBox = makeLogo(st, true);
        el.spotlightLogo.replaceChildren(...logoBox.childNodes);
        el.spotlightName.textContent = st.name;
        el.spotlightMeta.textContent = [formatStationCountry(st), shown(st.language), shown(st.genre)].join(' · ');
        paintSpotlightState();
      }
    }

    paintHeroResume();
  }

  const TIMEZONE_TO_COUNTRY = {
    'Europe/Paris': 'FR', 'Europe/London': 'GB', 'Europe/Berlin': 'DE',
    'Europe/Madrid': 'ES', 'Europe/Rome': 'IT', 'Europe/Brussels': 'BE',
    'Europe/Zurich': 'CH', 'Europe/Amsterdam': 'NL', 'Europe/Lisbon': 'PT',
    'Europe/Vienna': 'AT', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO',
    'Europe/Copenhagen': 'DK', 'Europe/Helsinki': 'FI', 'Europe/Warsaw': 'PL',
    'Europe/Prague': 'CZ', 'Europe/Athens': 'GR', 'Europe/Istanbul': 'TR',
    'Europe/Dublin': 'IE', 'Africa/Casablanca': 'MA', 'Africa/Tunis': 'TN',
    'Africa/Algiers': 'DZ', 'Africa/Cairo': 'EG', 'Africa/Johannesburg': 'ZA',
    'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US',
    'America/Los_Angeles': 'US', 'America/Toronto': 'CA', 'America/Montreal': 'CA',
    'America/Vancouver': 'CA', 'America/Mexico_City': 'MX', 'America/Sao_Paulo': 'BR',
    'America/Argentina/Buenos_Aires': 'AR', 'Asia/Tokyo': 'JP', 'Asia/Seoul': 'KR',
    'Asia/Singapore': 'SG', 'Asia/Dubai': 'AE', 'Australia/Sydney': 'AU',
    'Australia/Melbourne': 'AU', 'Pacific/Auckland': 'NZ'
  };

  function detectLocalCountryCode() {
    // Le fuseau horaire sert uniquement de repli : la langue de l'interface
    // ne permet pas de déduire le pays où se trouve réellement l'utilisateur.
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (tz && TIMEZONE_TO_COUNTRY[tz]) return TIMEZONE_TO_COUNTRY[tz];
    } catch (e) { /* Intl unavailable */ }
    return '';
  }

  async function resolveEdgeCountryCode() {
    try {
      const response = await fetch('/api/stations?mode=location', {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) return '';
      const body = await response.json().catch(() => null);
      return /^[A-Z]{2}$/.test(String(body?.countryCode || '').toUpperCase())
        ? String(body.countryCode).toUpperCase()
        : '';
    } catch (e) {
      return '';
    }
  }

  function renderHomeLocal() {
    if (!el.localList) return;
    const code = state.localCountryCode;
    if (!code) {
      if (el.homeLocal) el.homeLocal.classList.add('d-none');
      fillSection(el.localList, []);
      return;
    }

    const merged = new Map();
    [...state.localStations, ...state.stations].forEach((station) => {
      if (!station || station.insecure || !matchesCountryFilter(station, code)) return;
      if (!merged.has(station.id)) merged.set(station.id, station);
    });
    const pool = [...merged.values()].sort(compareStations);
    if (el.homeLocal) el.homeLocal.classList.toggle('d-none', pool.length === 0);
    if (!pool.length) {
      fillSection(el.localList, []);
      return;
    }
    if (el.localTitle) {
      el.localTitle.textContent = tr('home.local.title', { country: displayCountry(code) });
    }
    stationCards(pool.slice(0, 4), el.localList);
  }

  async function loadLocalStations(countryCode) {
    if (!/^[A-Z]{2}$/.test(countryCode) || countryCode === 'XX' || countryCode === 'T1') return;
    try {
      const params = new URLSearchParams({
        countrycode: countryCode,
        limit: '36',
        sort: 'popular',
        https: '1'
      });
      const response = await fetch('/api/stations?' + params.toString(), {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error('local_directory_unavailable');
      const body = await response.json().catch(() => null);
      const rows = Array.isArray(body?.stations) ? body.stations : [];
      const valid = rows.filter((row) => {
        const code = countryCodeFor(row.country) || countryCodeFor(row.countryCode);
        return code === countryCode;
      });
      registerWorldStationsInMap(valid);
      state.localStations = valid.map((row) => state.byId.get(row.id)).filter(Boolean);
    } catch (e) {
      // Les stations intégrées restent disponibles si l'annuaire distant est indisponible.
      state.localStations = [];
    }
    if (state.view === 'home') renderHomeLocal();
  }

  function renderHomeFavorites() {
    if (!el.homeFavoritesList) return;
    const favs = favoriteStations('').slice(0, 6);
    stationCards(favs, el.homeFavoritesList);
  }

  function renderRecents() {
    const list = state.history.map((id) => state.byId.get(id)).filter(Boolean).slice(0, 3);
    stationCards(list, el.recents);
    paintCardStates();
  }

  function renderMoment() {
    if (!el.momentList) return;
    const period = getDayPeriod();
    if (el.momentTitle) el.momentTitle.textContent = tr('home.moment.title.' + period);
    stationCards(pickMomentStations(period, 3), el.momentList);
  }

  function dailyPicks(count) {
    const d = new Date();
    const seed = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
    return state.stations.map((s) => ({ s, h: stableHash(seed + '|' + s.id) })).sort((a, b) => a.h - b.h || a.s.id.localeCompare(b.s.id))
      .slice(0, count).map((x) => x.s);
  }

  function renderPicks() {
    stationCards(dailyPicks(4), el.picks);
    paintCardStates();
  }

  function fillCollapsibleCategory(listEl, toggleBtn, cards, limit, expandedKey) {
    if (!toggleBtn || cards.length <= limit) {
      fillSection(listEl, cards);
      if (toggleBtn) toggleBtn.classList.add('d-none');
      return;
    }
    const expanded = !!state.expanded[expandedKey];
    fillSection(listEl, expanded ? cards : cards.slice(0, limit));
    toggleBtn.classList.remove('d-none');
    toggleBtn.setAttribute('aria-expanded', String(expanded));
    toggleBtn.textContent = expanded ? tr('home.showLess') : tr('home.showAll', { n: I18N.number(cards.length) });
  }

  function applyExplorerTab() {
    const panels = [el.homeThemes, el.homeGenres, el.homeCountries, el.homeLanguages];
    const hasItems = panels.some((panel) => panel && !panel.classList.contains('d-none'));
    if (el.homeExplorer) el.homeExplorer.classList.toggle('d-none', !hasItems);
    panels.forEach((panel) => {
      if (!panel) return;
      panel.classList.remove('is-tab-hidden');
      panel.setAttribute('aria-hidden', String(panel.classList.contains('d-none')));
    });
  }

  function renderCategories() {
    const st = state.stations;
    const count = (n) => trn('count.stations', n);
    const themeCounts = new Map(THEMES.map((t) => [t.id, 0]));
    const familyCounts = new Map(FAMILIES.map((f) => [f.id, 0]));
    const loose = new Map();
    const byCountry = new Map();
    const byLang = new Map();
    const bumpCountry = (key, rawName, countToAdd, isCurated) => {
      if (!key) return;
      const cur = byCountry.get(key) || { key, rawName, curated: 0, world: 0 };
      if (isCurated) cur.curated += countToAdd;
      else cur.world = Math.max(cur.world, countToAdd);
      if (!cur.rawName && rawName) cur.rawName = rawName;
      byCountry.set(key, cur);
    };
    st.forEach((station) => {
      THEMES.forEach((theme) => {
        if (station.themeIds.includes(theme.id)) themeCounts.set(theme.id, themeCounts.get(theme.id) + 1);
      });
      FAMILIES.forEach((family) => {
        if (station.families.includes(family.id)) familyCounts.set(family.id, familyCounts.get(family.id) + 1);
      });
      if (station.looseGenre) {
        loose.set(station.looseGenre, (loose.get(station.looseGenre) || 0) + 1);
      }
      const countryKey = countryCodeFor(station.country) || station.countryCode || station.country;
      bumpCountry(countryKey, station.country, 1, true);
      station.langs.forEach((key) => {
        const language = byLang.get(key) || { count: 0, countries: new Map() };
        language.count += 1;
        const code = countryCodeFor(station.country) || countryCodeFor(station.countryCode);
        if (code) language.countries.set(code, (language.countries.get(code) || 0) + 1);
        byLang.set(key, language);
      });
    });

    fillSection(el.themes, THEMES.filter((t) => themeCounts.get(t.id) > 0)
      .map((t) => makeCategoryCard({ icon: t.icon, title: tr('theme.' + t.id + '.title'), lines: [tr('theme.' + t.id + '.desc'), count(themeCounts.get(t.id))], patch: { theme: t.id } })));

    const genreCards = FAMILIES.filter((f) => familyCounts.get(f.id) > 0)
      .map((f) => makeCategoryCard({ icon: f.icon, title: tr('family.' + f.id), lines: [count(familyCounts.get(f.id))], patch: { family: f.id } }));

    [...loose.entries()].sort((a, b) => shown(a[0]).localeCompare(shown(b[0]), loc())).forEach(([g, n]) =>
      genreCards.push(makeCategoryCard({ icon: 'bi-vinyl', title: shown(g), lines: [count(n)], patch: { genre: g } })));
    fillCollapsibleCategory(el.genres, el.btnToggleGenres, genreCards, CATEGORY_CAPS.genres, 'genres');

    state.worldCountries.forEach((wc) => bumpCountry(wc.code, wc.name, wc.count, false));

    const countryCards = [...byCountry.values()]
      .map((item) => ({ ...item, total: item.world > 0 ? item.world : item.curated }))
      .sort((a, b) => b.total - a.total || displayCountry(a.key, a.rawName).localeCompare(displayCountry(b.key, b.rawName), loc()))
      .map((item) => makeCategoryCard({
        icon: 'bi-geo-alt-fill',
        flag: countryFlag(item.key),
        title: displayCountry(item.key, item.rawName),
        lines: [trn('count.stations', item.total)],
        patch: { country: item.key }
      }));
    fillCollapsibleCategory(el.countries, el.btnToggleCountries, countryCards, CATEGORY_CAPS.countries, 'countries');

    const langCards = [...byLang.entries()].sort((a, b) => b[1].count - a[1].count || langLabel(a[0]).localeCompare(langLabel(b[0]), loc()))
      .map(([k, item]) => makeCategoryCard({
        icon: k === INSTRUMENTAL_KEY ? 'bi-music-note-beamed' : 'bi-translate',
        flag: k === INSTRUMENTAL_KEY ? '' : dominantCountryFlag(item.countries),
        title: langLabel(k), lines: [count(item.count)], patch: { language: k }
      }));
    fillCollapsibleCategory(el.languages, el.btnToggleLanguages, langCards, CATEGORY_CAPS.languages, 'languages');
    applyExplorerTab();
  }

  function renderHome() {
    const empty = state.stations.length === 0;
    el.homeEmpty.classList.toggle('d-none', !empty);
    if (empty) {
      el.homeEmpty.textContent = tr('empty.catalog');
      el.homeHero.classList.add('d-none');
      if (el.homeExplorer) el.homeExplorer.classList.add('d-none');
      [el.homeFavoritesList, el.recents, el.localList, el.momentList, el.picks, el.themes, el.genres, el.countries, el.languages]
        .filter(Boolean).forEach((l) => fillSection(l, []));
      [el.btnToggleGenres, el.btnToggleCountries, el.btnToggleLanguages]
        .filter(Boolean).forEach((b) => b.classList.add('d-none'));
      return;
    }
    renderHero();
    renderHomeFavorites();
    renderRecents();
    renderHomeLocal();
    renderMoment();
    renderPicks();
    renderCategories();
    paintCardStates();
  }

  function recordListen(id) {
    state.history = [id, ...state.history.filter((x) => x !== id)].slice(0, HISTORY_MAX);
    if (!store.set(KEYS.history, state.history)) showStorageWarning();
    if (state.view === 'home') renderRecents();
    scheduleCloudPush();
  }

  function openFiltered(patch) {
    resetFilters();
    Object.assign(state.filters, patch);
    syncFilterControls();
    if (state.view === 'radios') applyView('radios', true); else goTo('radios');
  }

  /* ---------- Navigation ---------- */
  const VIEW_HASH = { home: '#accueil', radios: '#radios', podcasts: '#podcasts', favorites: '#favoris' };

  function viewFromHash() {
    if (location.hash === VIEW_HASH.favorites) return 'favorites';
    if (location.hash === VIEW_HASH.podcasts) return 'podcasts';
    return location.hash === VIEW_HASH.radios ? 'radios' : 'home';
  }

  function setCurrentPage(link, on) {
    if (!link) return;
    if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }

  function paintNav() {
    const inFav = state.view === 'favorites';
    const inPod = state.view === 'podcasts';
    setCurrentPage(el.navHome, state.view === 'home');
    setCurrentPage(el.navRadios, state.view === 'radios');
    setCurrentPage(el.navPodcasts, inPod);
    setCurrentPage(el.navFavorites, inFav);
    if (el.topNavHome) setCurrentPage(el.topNavHome, state.view === 'home');
    if (el.topNavRadios) setCurrentPage(el.topNavRadios, state.view === 'radios');
    if (el.topNavPodcasts) setCurrentPage(el.topNavPodcasts, inPod);
    if (el.topNavFavorites) setCurrentPage(el.topNavFavorites, inFav);
    el.navFavorites.querySelector('i').className = 'bi ' + (inFav ? 'bi-heart-fill' : 'bi-heart');
    if (el.headerFav) el.headerFav.querySelector('i').className = 'bi ' + (inFav ? 'bi-heart-fill' : 'bi-heart');
    const n = allFavoriteStations('').length;
    const formattedCount = I18N.number(n);
    el.favBadge.textContent = formattedCount;
    el.favBadge.classList.toggle('d-none', n === 0);
    if (el.topFavCount) {
      el.topFavCount.textContent = '(' + formattedCount + ')';
      el.topFavCount.classList.toggle('d-none', n === 0);
    }
    el.navFavorites.setAttribute('aria-label', n ? tr('nav.favoritesCount', { n: n }) : tr('nav.favorites'));
  }

  function applyView(view, scrollTop) {
    const prevView = state.view;
    state.view = view;
    if ((view === 'radios' || view === 'favorites') && prevView !== view) {
      catalogVisitId++;
    }
    const home = view === 'home';
    const pod = view === 'podcasts';
    el.homeView.classList.toggle('d-none', !home);
    el.catalogView.classList.toggle('d-none', home || pod);
    if (el.podcastsView) el.podcastsView.classList.toggle('d-none', !pod);
    el.filtersSection.classList.toggle('d-none', view !== 'radios');
    if (home) {
      renderHome();
      paintNav();
    } else if (pod) {
      if (window.OMNIRA_PODCASTS) window.OMNIRA_PODCASTS.onViewEnter();
      paintNav();
    } else {
      renderList();
    }
    if (scrollTop) window.scrollTo(0, 0);
  }

  function goTo(view) {
    if (state.view === view) return;
    try { history.pushState(null, '', VIEW_HASH[view]); } catch (e) { /* ignoré */ }
    applyView(view, true);
  }

  function syncFilterControls() {
    const f = state.filters;
    el.search.value = f.query;
    el.clearSearch.classList.toggle('d-none', !f.query);
    el.country.value = f.country;
    el.language.value = f.language;
    el.genre.value = f.family ? 'f:' + f.family : (f.genre ? 'g:' + f.genre : ALL);
    if (el.sortSelect) el.sortSelect.value = state.sort;
  }

  function resetFilters() {
    state.filters = { query: '', country: ALL, language: ALL, genre: ALL, theme: '', family: '' };
    syncFilterControls();
  }

  function revealCurrent() {
    const st = state.current;
    if (!st) return;
    const view = state.view === 'favorites' && state.favorites.has(st.id) ? 'favorites' : 'radios';
    if (view === 'radios' && !catalogItems().some((s) => s.id === st.id)) {
      resetFilters();
    }
    if (state.view !== view) goTo(view); else renderList();
    const card = [...el.list.querySelectorAll('.station-card')].find((c) => c.dataset.id === st.id);
    if (!card) return;
    card.scrollIntoView({ block: 'nearest' });
    card.classList.add('flash');
    setTimeout(() => card.classList.remove('flash'), 1200);
  }

  function hasActiveMedia() {
    return state.mediaMode === 'podcast' ? !!(state.podcast && state.episode) : !!state.current;
  }

  function openNowPlayingSheet() {
    if (!hasActiveMedia() || !window.bootstrap || !el.sheet) return;
    window.bootstrap.Offcanvas.getOrCreateInstance(el.sheet).show();
  }

  function closeNowPlayingSheet() {
    if (!window.bootstrap || !el.sheet) return;
    const inst = window.bootstrap.Offcanvas.getInstance(el.sheet);
    if (inst) inst.hide();
  }

  function paintCardStates() {
    document.querySelectorAll('.station-card').forEach((card) => {
      const isCurrent = !!state.current && card.dataset.id === state.current.id;
      const isPlaying = isCurrent && state.status === 'playing';
      card.classList.toggle('is-current', isCurrent);
      card.classList.toggle('is-playing', isPlaying);
      const eq = card.querySelector('.eq');
      if (eq) eq.classList.toggle('is-playing', isPlaying);
    });
  }

  /* ---------- Similar Stations & Auto-Failover ---------- */
  function findSimilarStations(st, count = 3, excludeIds = null) {
    if (!st) return [];
    const seenUrls = new Set([st.streamUrl.replace(/\/$/, '')]);
    const stFamilies = new Set(st.families || []);
    const stThemes = new Set(st.themeIds || []);
    const stLangs = new Set(st.langs || []);
    const stCode = st.countryCode || countryCodeFor(st.country);
    const scored = [];

    for (const candidate of state.byId.values()) {
      if (!candidate || candidate.id === st.id || candidate.insecure) continue;
      if (excludeIds && excludeIds.has(candidate.id)) continue;
      const cleanUrl = candidate.streamUrl.replace(/\/$/, '');
      if (seenUrls.has(cleanUrl)) continue;
      seenUrls.add(cleanUrl);

      let score = 0;
      (candidate.families || []).forEach((f) => { if (stFamilies.has(f)) score += 45; });
      (candidate.themeIds || []).forEach((t) => { if (stThemes.has(t)) score += 22; });
      (candidate.langs || []).forEach((l) => { if (stLangs.has(l)) score += 12; });
      const candCode = candidate.countryCode || countryCodeFor(candidate.country);
      if (stCode && candCode && stCode === candCode) score += 20;
      else if (st.country !== UNSPECIFIED && candidate.country === st.country) score += 16;
      if (st.looseGenre && st.looseGenre !== UNSPECIFIED && candidate.looseGenre === st.looseGenre) score += 18;
      if (state.dataSaver && candidate.bitrate > 0) {
        if (candidate.bitrate <= 96) score += 30;
        else if (candidate.bitrate > 128) score -= 20;
      }
      score += Math.min(25, Math.log10(1 + (candidate.votes || 0)) * 8) + (candidate.logoUrl ? 4 : 0);
      scored.push({ s: candidate, score });
    }

    scored.sort((a, b) => b.score - a.score || b.s.popularityScore - a.s.popularityScore || a.s.name.localeCompare(b.s.name, loc()));
    return scored.slice(0, count).map((x) => x.s);
  }

  function triggerSimilarFailover(isAutomatic) {
    const st = state.current;
    if (!st) return false;
    state.failoverIds.add(st.id);
    const alt = findSimilarStations(st, 1, state.failoverIds)[0] || findSimilarStations(st, 1)[0];
    if (!alt) return false;
    if (isAutomatic) state.consecutiveFailovers++;
    selectStation(alt.id, true, { preserveFailoverCount: isAutomatic });
    showToast(tr('player.failoverSwitched', { name: alt.name }));
    return true;
  }

  function handleTerminalError(key, params, allowFailover = true) {
    if (allowFailover && state.autoFailover && state.consecutiveFailovers < MAX_AUTO_FAILOVERS && triggerSimilarFailover(true)) {
      return;
    }
    state.wantPlay = false;
    releaseAudio();
    setStatus('error', key, params);
  }

  /* ---------- Media Session ---------- */
  const hasMediaSession = 'mediaSession' in navigator && typeof window.MediaMetadata === 'function';
  let mediaSessionSignature = '';

  function updateMediaSessionPosition() {
    if (!hasMediaSession || state.mediaMode !== 'podcast' || typeof navigator.mediaSession.setPositionState !== 'function') return;
    const dur = getPodcastDuration();
    if (dur <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: audio.playbackRate || 1,
        position: Math.max(0, Math.min(dur, audio.currentTime || 0))
      });
    } catch (e) { /* unsupported range */ }
  }

  function updateMediaSession() {
    if (!hasMediaSession) return;
    try {
      if (state.mediaMode === 'podcast' && state.podcast && state.episode) {
        const pod = state.podcast;
        const ep = state.episode;
        const nextSig = `pod|${pod.id}|${ep.id}`;
        if (mediaSessionSignature !== nextSig) {
          const img = resolveLogoUrl(ep.imageUrl || pod.imageUrl);
          const artwork = img
            ? [{ src: img }]
            : [{ src: new URL('assets/icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }];
          navigator.mediaSession.metadata = new MediaMetadata({
            title: ep.title,
            artist: pod.title,
            album: pod.author || tr('podcasts.title'),
            artwork
          });
          mediaSessionSignature = nextSig;
        }
        navigator.mediaSession.playbackState = state.wantPlay ? 'playing' : 'paused';
        updateMediaSessionPosition();
        return;
      }
      const st = state.current;
      const hasTrackInfo = st && state.nowPlayingForId === st.id;
      const track = hasTrackInfo ? state.nowPlayingTrack : '';
      const artist = hasTrackInfo ? state.nowPlayingArtist : '';
      const program = hasTrackInfo ? state.nowPlayingProgram : '';
      const nextSig = st ? `${st.id}|${track}|${artist}|${program}` : '';
      if (st && mediaSessionSignature !== nextSig) {
        const artwork = st.logoUrl
          ? [{ src: st.logoUrl }]
          : [{ src: new URL('assets/icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }];
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track || program || st.name,
          artist: artist || st.name,
          album: program || (st.genre !== UNSPECIFIED ? st.genre : undefined),
          artwork
        });
        mediaSessionSignature = nextSig;
      } else if (!st) {
        navigator.mediaSession.metadata = null;
        mediaSessionSignature = '';
      }
      navigator.mediaSession.playbackState = state.wantPlay ? 'playing' : (st ? 'paused' : 'none');
    } catch (e) { /* Media Session indisponible */ }
  }

  function initMediaSession() {
    if (!hasMediaSession) return;
    const handle = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) { /* non pris en charge */ } };
    handle('play', () => { if (hasActiveMedia() && !state.wantPlay) startPlayback(); });
    handle('pause', () => { if (hasActiveMedia()) stopPlayback(); });
    handle('stop', () => { if (hasActiveMedia()) stopPlayback(); });
    handle('previoustrack', () => { stepPrevNext(-1); });
    handle('nexttrack', () => { stepPrevNext(1); });
    handle('seekbackward', (details) => { if (state.mediaMode === 'podcast') seekBy(-(details && details.seekOffset ? details.seekOffset : 15)); });
    handle('seekforward', (details) => { if (state.mediaMode === 'podcast') seekBy(details && details.seekOffset ? details.seekOffset : 30); });
    handle('seekto', (details) => { if (state.mediaMode === 'podcast' && details && Number.isFinite(details.seekTime)) seekTo(details.seekTime); });
  }

  /* ---------- ICY / Now Playing Track Recognition ---------- */
  function stopNowPlayingPoll() {
    if (nowPlayingTimer) { clearTimeout(nowPlayingTimer); nowPlayingTimer = null; }
    if (nowPlayingAbort) { try { nowPlayingAbort.abort(); } catch (e) { /* ignored */ } nowPlayingAbort = null; }
  }

  function parseNowPlayingMetadata(rawTitle, rawArtist = '', rawProgram = '') {
    const raw = String(rawTitle || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    let title = raw;
    let artist = String(rawArtist || '').trim().slice(0, 100);
    let program = String(rawProgram || '').trim().slice(0, 120);
    const programMatch = raw.match(/^(?:show|programme|program|émission|emission|on[ -]?air)\s*[:–—-]\s*(.+)$/i);
    if (programMatch) { title = ''; program = program || programMatch[1].trim(); }
    else if (!artist) {
      const split = raw.match(/^(.{1,90}?)\s+[–—-]\s+(.{1,120})$/);
      if (split) { artist = split[1].trim(); title = split[2].trim(); }
    }
    return { title: title.slice(0, 140), artist: artist.slice(0, 100), program: program.slice(0, 120) };
  }

  function paintTrackInfo() {
    const current = state.current && state.nowPlayingForId === state.current.id;
    const track = current ? state.nowPlayingTrack : '';
    const artist = current ? state.nowPlayingArtist : '';
    const program = current ? state.nowPlayingProgram : '';
    if (!el.sheetTrackBox || !el.sheetTrack || !el.sheetTrackSearch) return;
    el.sheetTrack.textContent = track;
    if (el.sheetTrackArtist) {
      el.sheetTrackArtist.textContent = artist;
      el.sheetTrackArtist.classList.toggle('d-none', !artist);
    }
    if (el.sheetProgramBox && el.sheetProgram) {
      el.sheetProgram.textContent = program;
      el.sheetProgramBox.classList.toggle('d-none', !program);
    }
    el.sheetTrackSearch.href = track ? 'https://www.google.com/search?q=' + encodeURIComponent([artist, track].filter(Boolean).join(' ')) : '#';
    el.sheetTrackSearch.classList.toggle('d-none', !track);
    el.sheetTrackBox.classList.toggle('d-none', !track && !program);
    syncVisualizerMeta();
  }

  function readId3TextFrame(bytes, wantedId) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 10) return '';
    const hasHeader = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    let offset = hasHeader ? 10 : 0;
    const version = hasHeader ? bytes[3] : 4;
    while (offset + 10 <= bytes.length) {
      const id = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
      if (!/^[A-Z0-9]{4}$/.test(id)) break;
      const size = version >= 4
        ? ((bytes[offset + 4] & 0x7f) << 21) | ((bytes[offset + 5] & 0x7f) << 14) | ((bytes[offset + 6] & 0x7f) << 7) | (bytes[offset + 7] & 0x7f)
        : (bytes[offset + 4] * 0x1000000) + (bytes[offset + 5] << 16) + (bytes[offset + 6] << 8) + bytes[offset + 7];
      if (!size || offset + 10 + size > bytes.length) break;
      if (id === wantedId) {
        const payload = bytes.subarray(offset + 10, offset + 10 + size);
        let decoder;
        try { decoder = new TextDecoder(payload[0] === 0 ? 'iso-8859-1' : payload[0] === 1 ? 'utf-16' : payload[0] === 2 ? 'utf-16be' : 'utf-8'); }
        catch (e) { decoder = new TextDecoder('utf-8'); }
        const decoded = decoder.decode(payload.subarray(1)).trim();
        if (id === 'TXXX') {
          const labeled = decoded.match(/^(?:program|programme|show|emission|émission|episode|dj)\s*[:=]\s*(.+)$/i);
          if (labeled) return labeled[1].replace(/\0/g, '').trim().slice(0, 120);
          const parts = decoded.split(/\0+/).filter(Boolean);
          const label = parts.shift() || '';
          return /program|show|emission|episode|dj/i.test(label) ? parts.join(' ').trim().slice(0, 120) : '';
        }
        return decoded.replace(/\0/g, '').trim().slice(0, 180);
      }
      offset += 10 + size;
    }
    const fallback = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const match = fallback.match(new RegExp(wantedId + '[\\x00-\\x20]*([^\\x00\\r\\n]{2,180})'));
    return match ? match[1].replace(/\0/g, '').trim() : '';
  }

  function applyNowPlayingTrack(rawTitle, rawArtist = '', rawProgram = '') {
    const st = state.current;
    if (!st) return;
    const info = parseNowPlayingMetadata(rawTitle, rawArtist, rawProgram);
    if (!info.title && !info.artist && !info.program) return;
    state.nowPlayingUpdatedAt = Date.now();
    if (state.nowPlayingForId === st.id && state.nowPlayingTrack === info.title &&
        state.nowPlayingArtist === info.artist && state.nowPlayingProgram === info.program) return;
    state.nowPlayingForId = st.id;
    state.nowPlayingTrack = info.title;
    state.nowPlayingArtist = info.artist;
    state.nowPlayingProgram = info.program;
    paintTrackInfo();
    updateLiveMeta();
    updateMediaSession();
  }

  function clearStreamStationInfo(stationId) {
    if (!state.current || state.current.id !== stationId || state.status !== 'playing') return;
    if (!state.streamStationInfo) return;
    state.streamStationInfo = null;
    paintStationDetails();
  }

  function clearStaleNowPlayingMetadata(stationId) {
    if (state.nowPlayingForId !== stationId || !state.nowPlayingUpdatedAt) return;
    if (Date.now() - state.nowPlayingUpdatedAt < NOW_PLAYING_STALE_MS) return;
    state.nowPlayingTrack = '';
    state.nowPlayingArtist = '';
    state.nowPlayingProgram = '';
    state.nowPlayingForId = '';
    state.nowPlayingUpdatedAt = 0;
    paintTrackInfo();
    updateLiveMeta();
    updateMediaSession();
  }

  async function pollNowPlayingOnce() {
    const st = state.current;
    if (!st || state.status !== 'playing' || st.hls || st.insecure) return;
    if (document.visibilityState === 'hidden') return;
    if (nowPlayingAbort) { try { nowPlayingAbort.abort(); } catch (e) { /* ignored */ } }
    const controller = new AbortController();
    nowPlayingAbort = controller;
    const targetStationId = st.id;
    try {
      const res = await fetch('/api/now-playing?url=' + encodeURIComponent(st.streamUrl), {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (nowPlayingAbort !== controller) return;
      if (!res.ok) {
        if (state.current && state.current.id === targetStationId && state.status === 'playing') {
          clearStaleNowPlayingMetadata(targetStationId);
          clearStreamStationInfo(targetStationId);
        }
        return;
      }
      const body = await res.json().catch(() => null);
      if (nowPlayingAbort !== controller) return;
      if (!body) {
        if (state.current && state.current.id === targetStationId && state.status === 'playing') {
          clearStaleNowPlayingMetadata(targetStationId);
          clearStreamStationInfo(targetStationId);
        }
        return;
      }
      if (state.current && state.current.id === targetStationId && state.status === 'playing') {
        if (body.title) applyNowPlayingTrack(body.title);
        else clearStaleNowPlayingMetadata(targetStationId);
        const stationInfo = {
          genre: String(body.genre || '').trim().slice(0, 60),
          description: String(body.description || '').trim().slice(0, 180)
        };
        if (stationInfo.genre || stationInfo.description) {
          state.streamStationInfo = stationInfo;
          paintStationDetails();
        } else {
          clearStreamStationInfo(targetStationId);
        }
      }
    } catch (e) {
      if (nowPlayingAbort === controller && state.current && state.current.id === targetStationId && state.status === 'playing') {
        clearStaleNowPlayingMetadata(targetStationId);
        clearStreamStationInfo(targetStationId);
      }
    } finally {
      if (nowPlayingAbort === controller) nowPlayingAbort = null;
    }
  }

  function scheduleNowPlayingPoll(delayMs = 1400) {
    stopNowPlayingPoll();
    const st = state.current;
    if (!st || st.hls || st.insecure || state.status !== 'playing') return;
    const stationId = st.id;
    nowPlayingTimer = setTimeout(async () => {
      await pollNowPlayingOnce();
      if (state.current && state.current.id === stationId && state.status === 'playing' && !state.current.hls) {
        scheduleNowPlayingPoll(NOW_PLAYING_POLL_MS);
      }
    }, delayMs);
  }

  /* ---------- Métadonnées temps réel (durée + qualité de flux) ---------- */
  function getPodcastDuration() {
    if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
    return state.episode && Number.isFinite(state.episode.durationSec) ? Math.max(0, state.episode.durationSec) : 0;
  }

  function formatPodcastTime(sec) {
    return window.OMNIRA_PODCASTS ? window.OMNIRA_PODCASTS.formatSeconds(sec) : formatDuration((sec || 0) * 1000);
  }

  function syncSeekUi() {
    const isPod = state.mediaMode === 'podcast' && !!state.episode;
    if (el.playerSeekRow) el.playerSeekRow.classList.toggle('d-none', !isPod);
    if (el.sheetSeekWrap) el.sheetSeekWrap.classList.toggle('d-none', !isPod);
    if (el.sheetSeekBack) el.sheetSeekBack.classList.toggle('d-none', !isPod);
    if (el.sheetSeekFwd) el.sheetSeekFwd.classList.toggle('d-none', !isPod);
    if (el.sheetRandom) el.sheetRandom.classList.toggle('d-none', isPod);
    if (!isPod) return;

    const dur = getPodcastDuration();
    const cur = isScrubbing && el.playerSeek ? Number(el.playerSeek.value) : Math.max(0, audio.currentTime || 0);
    const curTxt = formatPodcastTime(cur);
    const durTxt = dur > 0 ? formatPodcastTime(dur) : '--:--';
    const maxVal = dur > 0 ? Math.max(1, Math.floor(dur)) : 100;
    const val = dur > 0 ? Math.min(maxVal, Math.floor(cur)) : 0;

    [
      [el.playerSeek, el.playerTimeCurrent, el.playerTimeDuration],
      [el.sheetSeek, el.sheetTimeCurrent, el.sheetTimeDuration]
    ].forEach(([slider, curEl, durEl]) => {
      if (slider && !isScrubbing) {
        slider.max = String(maxVal);
        slider.value = String(val);
        slider.disabled = dur <= 0;
      }
      if (curEl) curEl.textContent = curTxt;
      if (durEl) durEl.textContent = durTxt;
    });
  }

  function savePodcastProgressNow(completed = false) {
    if (state.mediaMode !== 'podcast' || !state.podcast || !state.episode || !window.OMNIRA_PODCASTS) return;
    const cur = completed ? 0 : Math.max(0, audio.currentTime || 0);
    const dur = getPodcastDuration();
    if (!completed && cur <= 0 && dur <= 0) return;
    window.OMNIRA_PODCASTS.saveProgress(state.podcast.id, state.episode.id, cur, dur, completed);
    lastProgressSaveAt = Date.now();
  }

  function seekTo(seconds) {
    if (state.mediaMode !== 'podcast' || !state.episode) return;
    const dur = getPodcastDuration();
    if (dur <= 0) return;
    const target = Math.max(0, Math.min(dur - 0.5, Number(seconds) || 0));
    try { audio.currentTime = target; } catch (e) { /* ignored */ }
    syncSeekUi();
    savePodcastProgressNow(false);
    updateMediaSessionPosition();
  }

  function seekBy(deltaSec) {
    if (state.mediaMode !== 'podcast' || !state.episode) return;
    seekTo((audio.currentTime || 0) + deltaSec);
  }

  /* ---------- Continuous Play Queue & Up Next ---------- */
  function syncQueueNavButtons() {
    const isPod = state.mediaMode === 'podcast';
    const hasCustomQueue = state.playQueue.length > 0 && state.playQueueIndex >= 0;
    const canPrev = hasCustomQueue
      ? canStepQueue(-1)
      : (isPod ? (!!window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.canStepEpisode(-1)) : state.stations.length > 1);
    const canNext = hasCustomQueue
      ? canStepQueue(1)
      : (isPod ? (!!window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.canStepEpisode(1)) : state.stations.length > 1);
    const prevLabel = tr(isPod && !hasCustomQueue ? 'podcasts.prevEpisode' : 'player.prev');
    const nextLabel = tr(isPod && !hasCustomQueue ? 'podcasts.nextEpisode' : 'player.next');

    [el.prev, el.sheetPrev].forEach((b) => {
      if (b) { b.disabled = !canPrev; b.title = prevLabel; b.setAttribute('aria-label', prevLabel); }
    });
    [el.next, el.sheetNext].forEach((b) => {
      if (b) { b.disabled = !canNext; b.title = nextLabel; b.setAttribute('aria-label', nextLabel); }
    });
    const vizPrev = $('viz-prev');
    const vizNext = $('viz-next');
    if (vizPrev) { vizPrev.disabled = !canPrev; vizPrev.setAttribute('aria-label', prevLabel); }
    if (vizNext) { vizNext.disabled = !canNext; vizNext.setAttribute('aria-label', nextLabel); }
  }

  function canStepQueue(delta) {
    if (!state.playQueue.length || state.playQueueIndex < 0) return false;
    const next = state.playQueueIndex + delta;
    return next >= 0 && next < state.playQueue.length;
  }

  function renderSheetQueue() {
    if (!el.sheetQueueBlock || !el.sheetQueueList) return;
    if (state.playQueue.length > 0) {
      el.sheetQueueBlock.classList.remove('d-none');
      if (el.sheetQueueTitle) el.sheetQueueTitle.textContent = tr('queue.title');
      if (el.sheetQueueCount) el.sheetQueueCount.textContent = I18N.number(state.playQueue.length);
      if (el.btnClearQueue) el.btnClearQueue.classList.remove('d-none');

      const rows = state.playQueue.map((item, idx) => {
        const active = idx === state.playQueueIndex;
        const row = document.createElement('div');
        row.className = 'sheet-queue-item' + (active ? ' is-active' : '');

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'sheet-queue-play';
        playBtn.setAttribute('aria-label', tr('queue.playingItem', { title: item.title || '' }));
        playBtn.addEventListener('click', () => playQueueItemAt(idx));

        const art = makeAiMixArt(item);
        const textWrap = document.createElement('div');
        textWrap.className = 'min-w-0 flex-grow-1';
        const titleEl = document.createElement('div');
        titleEl.className = 'fw-semibold small text-truncate';
        titleEl.textContent = item.title || resolveAiMixItemTitle(item);
        const metaEl = document.createElement('div');
        metaEl.className = 'small text-muted-ui text-truncate';
        const kindTxt = tr(item.kind === 'podcast' ? 'aiMix.kindPodcast' : 'aiMix.kindRadio');
        metaEl.textContent = item.subtitle ? `${kindTxt} · ${item.subtitle}` : kindTxt;
        textWrap.append(titleEl, metaEl);
        playBtn.append(art, textWrap);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'btn btn-outline-secondary btn-sm sheet-queue-remove';
        removeBtn.setAttribute('aria-label', tr('queue.removeItem', { title: item.title || '' }));
        removeBtn.title = tr('queue.removeItem', { title: item.title || '' });
        removeBtn.appendChild(icon('bi-x-lg'));
        removeBtn.addEventListener('click', () => removeFromQueue(item.uid));

        row.append(playBtn, removeBtn);
        return row;
      });
      el.sheetQueueList.replaceChildren(...rows);
      syncQueueNavButtons();
      return;
    }

    if (state.mediaMode === 'podcast' && window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.getPlaybackQueueState === 'function') {
      const podQueue = window.OMNIRA_PODCASTS.getPlaybackQueueState();
      if (podQueue && podQueue.upcomingEpisodes.length > 0) {
        el.sheetQueueBlock.classList.remove('d-none');
        if (el.sheetQueueTitle) el.sheetQueueTitle.textContent = tr('queue.upNextPodcast');
        if (el.sheetQueueCount) el.sheetQueueCount.textContent = I18N.number(podQueue.upcomingEpisodes.length);
        if (el.btnClearQueue) el.btnClearQueue.classList.add('d-none');
        const rows = podQueue.upcomingEpisodes.map((ep) => {
          const row = document.createElement('div');
          row.className = 'sheet-queue-item';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sheet-queue-play';
          btn.addEventListener('click', () => {
            window.OMNIRA_PODCASTS.playEpisode(podQueue.podcast, ep, podQueue.upcomingEpisodes);
          });
          const art = makePodcastArtworkLogo(ep.imageUrl || podQueue.podcast.imageUrl);
          art.className = 'ai-mix-card-art';
          const txt = document.createElement('div');
          txt.className = 'min-w-0 flex-grow-1';
          const tEl = document.createElement('div');
          tEl.className = 'fw-semibold small text-truncate';
          tEl.textContent = ep.title;
          const mEl = document.createElement('div');
          mEl.className = 'small text-muted-ui text-truncate';
          mEl.textContent = podQueue.podcast.title;
          txt.append(tEl, mEl);
          btn.append(art, txt);
          row.appendChild(btn);
          return row;
        });
        el.sheetQueueList.replaceChildren(...rows);
        syncQueueNavButtons();
        return;
      }
    }

    el.sheetQueueBlock.classList.add('d-none');
    el.sheetQueueList.replaceChildren();
    if (el.sheetQueueCount) el.sheetQueueCount.textContent = '';
    syncQueueNavButtons();
  }

  function enqueueQueueItems(rawItems, opts = {}) {
    const incoming = (Array.isArray(rawItems) ? rawItems : []).filter(Boolean).slice(0, MAX_PLAY_QUEUE);
    if (!incoming.length) return;
    const withUid = incoming.map((item, i) => ({
      ...item,
      uid: item.uid || `q-${Date.now().toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`
    }));

    if (opts.replace) {
      state.playQueue = withUid;
      state.playQueueIndex = -1;
    } else {
      state.playQueue = state.playQueue.concat(withUid).slice(0, MAX_PLAY_QUEUE);
      if (state.playQueueIndex < 0 && opts.playNow) state.playQueueIndex = 0;
    }

    if (opts.playNow) {
      const targetIdx = Number.isInteger(opts.playIndex) ? opts.playIndex : 0;
      playQueueItemAt(targetIdx);
    } else {
      renderSheetQueue();
      showToast(tr('queue.added', { title: withUid[0].title || '' }));
    }
  }

  async function playQueueItemAt(idx) {
    if (idx < 0 || idx >= state.playQueue.length) return false;
    const item = state.playQueue[idx];
    state.playQueueIndex = idx;
    renderSheetQueue();

    if (item.kind === 'radio') {
      if (state.byId.has(item.id)) {
        selectStation(item.id, true, { fromQueue: true });
        return true;
      }
      if (idx + 1 < state.playQueue.length) return playQueueItemAt(idx + 1);
      return false;
    }

    if (item.kind === 'podcast' && window.OMNIRA_PODCASTS) {
      if (item.podcast && item.episode && typeof window.OMNIRA_PODCASTS.playEpisode === 'function') {
        await window.OMNIRA_PODCASTS.playEpisode(item.podcast, item.episode, item.queue || [item.episode]);
        renderSheetQueue();
        return true;
      }
      if (typeof window.OMNIRA_PODCASTS.playShowLatestEpisode === 'function') {
        const started = await window.OMNIRA_PODCASTS.playShowLatestEpisode(item.id);
        renderSheetQueue();
        if (started) return true;
        goTo('podcasts');
        window.OMNIRA_PODCASTS.openPodcast(item.id);
        return true;
      }
    }
    return false;
  }

  function removeFromQueue(uid) {
    const idx = state.playQueue.findIndex((item) => item.uid === uid);
    if (idx === -1) return;
    state.playQueue.splice(idx, 1);
    if (state.playQueue.length === 0) state.playQueueIndex = -1;
    else if (idx < state.playQueueIndex) state.playQueueIndex--;
    else if (idx === state.playQueueIndex) state.playQueueIndex = -1;
    renderSheetQueue();
    showToast(tr('queue.removed'));
  }

  function clearPlayQueue() {
    state.playQueue = [];
    state.playQueueIndex = -1;
    renderSheetQueue();
    showToast(tr('queue.cleared'));
  }

  function addStationToQueue(stationId) {
    const st = state.byId.get(stationId);
    if (!st) return;
    if (st.world) rememberWorldStation(st);
    enqueueQueueItems([{
      kind: 'radio',
      id: st.id,
      title: st.name,
      subtitle: formatStationCountry(st)
    }]);
  }

  function addPodcastEpisodeToQueue(podcast, ep, queue) {
    if (!podcast || !ep || !isSafePodcastAudioUrl(ep.audioUrl)) return;
    enqueueQueueItems([{
      kind: 'podcast',
      id: podcast.id,
      episodeId: ep.id,
      podcast: { ...podcast },
      episode: { ...ep },
      queue: Array.isArray(queue) && queue.length ? queue : [ep],
      title: ep.title,
      subtitle: podcast.title
    }]);
  }

  function addCurrentToQueue() {
    if (state.mediaMode === 'podcast' && state.podcast && state.episode) {
      addPodcastEpisodeToQueue(state.podcast, state.episode, [state.episode]);
    } else if (state.current) {
      addStationToQueue(state.current.id);
    }
  }

  function stepPrevNext(delta) {
    if (canStepQueue(delta)) {
      playQueueItemAt(state.playQueueIndex + delta);
      return;
    }
    if (state.mediaMode === 'podcast' && window.OMNIRA_PODCASTS) {
      window.OMNIRA_PODCASTS.stepEpisode(delta);
      return;
    }
    stepStation(delta);
  }

  function updateLiveMeta() {
    if (state.mediaMode === 'podcast' && state.podcast && state.episode) {
      const pod = state.podcast;
      const parts = [pod.title];
      if (pod.author && pod.author !== pod.title) parts.push(pod.author);
      if (el.playerMeta) {
        el.playerMeta.textContent = parts.join(' · ');
        el.playerMeta.classList.toggle('d-none', parts.length === 0);
      }
      if (el.sheetTimer) el.sheetTimer.classList.add('d-none');
      if (el.sheetQuality) el.sheetQuality.classList.add('d-none');
      syncSeekUi();
      return;
    }
    const st = state.current;
    const streaming = state.status === 'playing';
    const tech = formatStationTech(st);
    const quality = (state.streamInfoParams && state.streamInfoParams.kbps)
      ? tr('player.streamHlsBitrate', state.streamInfoParams)
      : (tech || (st ? tr(st.hls ? 'player.streamHls' : 'player.streamDirect') : ''));
    const elapsed = streaming && state.playStartedAt ? formatDuration(Date.now() - state.playStartedAt) : '';
    const hasTrackInfo = st && state.nowPlayingForId === st.id;
    const track = hasTrackInfo ? state.nowPlayingTrack : '';
    const artist = hasTrackInfo ? state.nowPlayingArtist : '';
    const program = hasTrackInfo ? state.nowPlayingProgram : '';
    if (el.playerMeta) {
      const parts = [];
      const trackLabel = [artist, track].filter(Boolean).join(' — ');
      if (trackLabel) parts.push(trackLabel);
      if (program) parts.push(tr('nowPlaying.program') + ': ' + program);
      if (elapsed) parts.push(tr('player.live') + ' ' + elapsed);
      if (st && quality) parts.push(quality);
      el.playerMeta.textContent = parts.join(' · ');
      el.playerMeta.classList.toggle('d-none', !st || parts.length === 0);
    }
    if (el.sheetTimer) {
      el.sheetTimer.textContent = elapsed ? '· ' + elapsed : '';
      el.sheetTimer.classList.toggle('d-none', !elapsed);
    }
    if (el.sheetQuality) {
      el.sheetQuality.textContent = st && quality ? '· ' + quality : '';
      el.sheetQuality.classList.toggle('d-none', !st || !quality);
    }
  }

  function startLiveTick() {
    if (liveTickTimer) return;
    liveTickTimer = setInterval(updateLiveMeta, 1000);
  }

  function stopLiveTick() {
    if (liveTickTimer) { clearInterval(liveTickTimer); liveTickTimer = null; }
  }

  /* ---------- Statut et lecteur ---------- */
  function setStatus(kind, key, params) {
    const previousStatus = state.status;
    const becamePlaying = kind === 'playing' && (previousStatus === 'buffering' || previousStatus === 'connecting');
    state.status = kind;
    paintCardStates();
    state.statusKey = key || ('status.' + kind);
    state.statusParams = params || null;
    const streaming = kind === 'playing';
    const buffering = kind === 'connecting' || kind === 'buffering';
    const text = tr(state.statusKey, state.statusParams) + (params && params.insecure ? ' ' + tr('error.insecure') : '');

    el.dot.className = 'status-dot status-' + kind;
    el.statusText.textContent = text;
    el.eq.classList.toggle('is-playing', streaming);
    el.eq.classList.toggle('is-transitioning', becamePlaying);
    if (!streaming) el.eq.classList.remove('is-transitioning');
    el.player.dataset.status = kind;
    el.player.dataset.mode = state.mediaMode;
    el.player.classList.toggle('is-streaming', streaming);

    if (el.sheet) {
      el.sheet.classList.toggle('is-streaming', streaming);
      el.sheetDot.className = 'status-dot status-' + kind;
      el.sheetStatus.textContent = text;
      el.sheetEq.classList.toggle('is-playing', streaming);
      el.sheetEq.classList.toggle('is-transitioning', becamePlaying);
      if (!streaming) el.sheetEq.classList.remove('is-transitioning');
      el.sheetEq.classList.toggle('is-buffering', buffering && !streaming);
    }

    const isPod = state.mediaMode === 'podcast';
    const hasItem = hasActiveMedia();
    const active = state.wantPlay;
    const playIcon = active ? 'bi-pause-fill' : 'bi-play-fill';
    const playLabel = active ? tr('player.pause') : tr('player.play');
    [el.play, el.sheetPlay].forEach((btn) => {
      if (!btn) return;
      btn.replaceChildren(icon(playIcon));
      btn.setAttribute('aria-label', playLabel);
      btn.disabled = !hasItem;
    });

    const hasCustomQueue = state.playQueue.length > 0 && state.playQueueIndex >= 0;
    const canPrev = hasCustomQueue
      ? canStepQueue(-1)
      : (isPod ? (!!window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.canStepEpisode(-1)) : state.stations.length > 1);
    const canNext = hasCustomQueue
      ? canStepQueue(1)
      : (isPod ? (!!window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.canStepEpisode(1)) : state.stations.length > 1);
    const prevLabel = tr(isPod && !hasCustomQueue ? 'podcasts.prevEpisode' : 'player.prev');
    const nextLabel = tr(isPod && !hasCustomQueue ? 'podcasts.nextEpisode' : 'player.next');
    el.playerOpen.disabled = !hasItem;
    el.expandPlayer.disabled = !hasItem;
    el.prev.disabled = !canPrev;
    el.next.disabled = !canNext;
    el.sheetPrev.disabled = !canPrev;
    el.sheetNext.disabled = !canNext;
    [el.prev, el.sheetPrev].forEach((b) => { if (b) { b.title = prevLabel; b.setAttribute('aria-label', prevLabel); } });
    [el.next, el.sheetNext].forEach((b) => { if (b) { b.title = nextLabel; b.setAttribute('aria-label', nextLabel); } });

    el.retry.classList.toggle('d-none', isPod || !hasItem || kind === 'idle' || kind === 'ready');
    if (el.btnFailover) {
      const showFailover = !isPod && kind === 'error' && !!state.current && findSimilarStations(state.current, 1).length > 0;
      el.btnFailover.classList.toggle('d-none', !showFailover);
    }

    if (streaming) {
      if (!state.playStartedAt) state.playStartedAt = Date.now();
      startLiveTick();
    } else if (!state.wantPlay) {
      state.playStartedAt = 0;
      stopLiveTick();
      stopNowPlayingPoll();
    }

    updateLiveMeta();
    syncSeekUi();
    updateMediaSession();
    paintCardStates();
    if (window.OMNIRA_PODCASTS) {
      window.OMNIRA_PODCASTS.syncPlaybackState({
        podcastId: isPod && state.podcast ? state.podcast.id : '',
        episodeId: isPod && state.episode ? state.episode.id : '',
        status: kind,
        playing: streaming || (isPod && active && kind !== 'error')
      });
    }
    if (state.view === 'home') {
      paintSpotlightState();
      paintHeroResume();
    }
    syncVisualizerControls();
    renderSheetQueue();
  }

  function paintSheetSimilar(st) {
    if (!el.sheetSimilarBlock || !el.sheetSimilarList) return;
    const similar = st ? findSimilarStations(st, 3) : [];
    el.sheetSimilarBlock.classList.toggle('d-none', similar.length === 0);
    if (!similar.length) {
      el.sheetSimilarList.replaceChildren();
      return;
    }
    const items = similar.map((s) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sheet-similar-item';
      btn.dataset.similarId = s.id;
      const txt = document.createElement('div');
      txt.className = 'min-w-0 flex-grow-1';
      const n = document.createElement('div');
      n.className = 'fw-semibold small text-truncate';
      n.textContent = s.name;
      const m = document.createElement('div');
      m.className = 'small text-muted-ui text-truncate tabular-nums';
      const parts = [formatStationCountry(s), shown(s.genre)];
      const tech = formatStationTech(s);
      if (tech) parts.push(tech);
      m.textContent = parts.join(' · ');
      txt.append(n, m);
      btn.append(makeLogo(s, false), txt);
      return btn;
    });
    el.sheetSimilarList.replaceChildren(...items);
  }

  function paintStationDetails() {
    const st = state.current;
    if (!st || !el.sheetMeta) return;
    const dynamic = state.streamStationInfo || {};
    const parts = [formatStationCountry(st), shown(st.language), shown(st.genre === UNSPECIFIED ? (dynamic.genre || st.genre) : st.genre)];
    const tech = formatStationTech(st);
    if (tech) parts.push(tech);
    el.sheetMeta.textContent = parts.filter(Boolean).join(' · ');
    if (el.sheetDescription) {
      el.sheetDescription.textContent = dynamic.description || '';
      el.sheetDescription.classList.toggle('d-none', !dynamic.description);
    }
  }

  function makePodcastArtworkLogo(imageUrl) {
    const wrap = document.createElement('div');
    const safeUrl = resolveLogoUrl(imageUrl);
    if (safeUrl) {
      const img = document.createElement('img');
      img.src = safeUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => { wrap.replaceChildren(icon('bi-headphones')); }, { once: true });
      wrap.appendChild(img);
    } else {
      wrap.appendChild(icon('bi-headphones'));
    }
    return wrap;
  }

  function paintPlayerStation() {
    if (state.mediaMode === 'podcast' && state.podcast && state.episode) {
      const pod = state.podcast;
      const ep = state.episode;
      el.name.textContent = ep.title;
      const logo = makePodcastArtworkLogo(ep.imageUrl || pod.imageUrl);
      el.logo.replaceChildren(...logo.childNodes);

      if (el.sheet) {
        el.sheetName.textContent = ep.title;
        const sLogo = makePodcastArtworkLogo(ep.imageUrl || pod.imageUrl);
        el.sheetLogo.replaceChildren(...sLogo.childNodes);
        const metaParts = [pod.title];
        if (pod.author && pod.author !== pod.title) metaParts.push(pod.author);
        el.sheetMeta.textContent = metaParts.join(' · ');
        if (el.sheetDescription) {
          el.sheetDescription.textContent = ep.description || pod.description || '';
          el.sheetDescription.classList.toggle('d-none', !(ep.description || pod.description));
        }
        if (el.sheetTrackBox) el.sheetTrackBox.classList.add('d-none');
        if (el.sheetSimilarBlock) el.sheetSimilarBlock.classList.add('d-none');
        if (el.sheetWebsite) {
          if (pod.website && isHttpUrl(pod.website)) {
            el.sheetWebsite.href = pod.website;
            el.sheetWebsite.classList.remove('d-none');
          } else {
            el.sheetWebsite.classList.add('d-none');
          }
        }
        if (el.sheetLocate) {
          const span = el.sheetLocate.querySelector('span');
          if (span) span.textContent = tr('podcasts.locate');
        }
      }
      if (el.podcastOptionsBlock) el.podcastOptionsBlock.classList.remove('d-none');
      if (el.podcastSpeedSelect) el.podcastSpeedSelect.value = String(state.podcastPlaybackRate || 1);
      if (el.settingPodcastAutoplay) el.settingPodcastAutoplay.checked = state.podcastAutoPlayNext;
      if (el.sheetAddQueue) el.sheetAddQueue.disabled = false;
      if (el.sheetCollect) el.sheetCollect.classList.add('d-none');
      updateSleepUi();
      paintPlayerFav();
      syncSeekUi();
      renderSheetQueue();
      syncVisualizerMeta();
      return;
    }

    const st = state.current;
    el.name.textContent = st ? st.name : tr('player.none');
    const logo = makeLogo(st, true);
    el.logo.replaceChildren(...logo.childNodes);

    if (el.sheet) {
      el.sheetName.textContent = st ? st.name : tr('player.none');
      const sLogo = makeLogo(st, true);
      el.sheetLogo.replaceChildren(...sLogo.childNodes);
      if (st) {
        paintStationDetails();
        if (st.website) {
          el.sheetWebsite.href = st.website;
          el.sheetWebsite.classList.remove('d-none');
        } else {
          el.sheetWebsite.classList.add('d-none');
        }
      } else {
        el.sheetMeta.textContent = '';
        if (el.sheetDescription) {
          el.sheetDescription.textContent = '';
          el.sheetDescription.classList.add('d-none');
        }
        el.sheetWebsite.classList.add('d-none');
      }
      if (el.sheetLocate) {
        const span = el.sheetLocate.querySelector('span');
        if (span) span.textContent = tr('nowPlaying.locate');
      }
      paintTrackInfo();
      paintSheetSimilar(st);
    }
    if (el.podcastOptionsBlock) el.podcastOptionsBlock.classList.add('d-none');
    if (el.sheetAddQueue) el.sheetAddQueue.disabled = !st;
    if (el.sheetCollect) el.sheetCollect.classList.toggle('d-none', !st);
    updateSleepUi();
    paintPlayerFav();
    syncSeekUi();
    renderSheetQueue();
  }

  /* ---------- Minuterie de sommeil ---------- */
  function clearSleepTimer(silent) {
    state.sleepEndsAt = 0;
    state.sleepMinutes = 0;
    if (sleepTickTimer) { clearInterval(sleepTickTimer); sleepTickTimer = null; }
    updateSleepUi();
    if (!silent) showToast(tr('nowPlaying.sleepCancelled'));
  }

  function updateSleepUi() {
    const isPodcast = state.mediaMode === 'podcast' && !!state.episode;
    if (el.radioSleepBlock) el.radioSleepBlock.classList.toggle('d-none', isPodcast);
    if (el.podcastOptionsBlock) el.podcastOptionsBlock.classList.toggle('d-none', !isPodcast);
    const podcastSleepActive = state.podcastSleepMode === 'end' || (state.podcastSleepMode === 'duration' && state.podcastSleepEndsAt > Date.now());
    if (el.podcastSleepSelect) {
      el.podcastSleepSelect.value = state.podcastSleepMode === 'end' ? 'end' : (state.podcastSleepMode === 'duration' && podcastSleepActive ? String(state.podcastSleepMinutes) : 'off');
    }
    if (el.podcastSleepRemaining) {
      el.podcastSleepRemaining.textContent = !isPodcast || !podcastSleepActive ? '' : (state.podcastSleepMode === 'end' ? tr('nowPlaying.podcastSleepAfterEpisode') : formatDuration(state.podcastSleepEndsAt - Date.now()));
    }
    const active = state.sleepEndsAt > Date.now();
    const remaining = active ? formatDuration(state.sleepEndsAt - Date.now()) : '';
    if (el.btnSleep) el.btnSleep.classList.toggle('is-active', active);
    if (el.sleepBadge) {
      el.sleepBadge.textContent = remaining;
      el.sleepBadge.classList.toggle('d-none', !active);
    }
    if (el.sheetSleepRemaining) {
      el.sheetSleepRemaining.textContent = active ? tr('player.sleepActive', { time: remaining }) : '';
    }
    if (el.sleepOptions) {
      el.sleepOptions.querySelectorAll('button[data-sleep]').forEach((b) => {
        const val = Number(b.dataset.sleep);
        b.classList.toggle('active', active ? val === state.sleepMinutes : val === 0);
      });
    }
  }

  function setSleepTimer(minutes) {
    if (!minutes || minutes <= 0) {
      clearSleepTimer(false);
      return;
    }
    state.sleepMinutes = minutes;
    state.sleepEndsAt = Date.now() + minutes * 60000;
    if (!sleepTickTimer) {
      sleepTickTimer = setInterval(() => {
        const left = state.sleepEndsAt - Date.now();
        if (left <= 0) {
          clearSleepTimer(true);
          if (state.wantPlay) {
            fadeOutAndStop(() => showToast(tr('nowPlaying.sleepEnded')));
          } else {
            showToast(tr('nowPlaying.sleepEnded'));
          }
          return;
        }
        updateSleepUi();
      }, 1000);
    }
    updateSleepUi();
    showToast(tr('nowPlaying.sleepSet', { m: minutes }));
  }

  function clearPodcastSleepTimer(silent = true) {
    state.podcastSleepMode = 'off';
    state.podcastSleepEndsAt = 0;
    state.podcastSleepMinutes = 0;
    state.podcastSleepEpisodeKey = '';
    if (podcastSleepTickTimer) { clearInterval(podcastSleepTickTimer); podcastSleepTickTimer = null; }
    updateSleepUi();
    if (!silent) showToast(tr('nowPlaying.podcastSleepCancelled'));
  }

  function setPodcastSleepTimer(value) {
    if (value === 'off' || value === '' || value == null) {
      clearPodcastSleepTimer(false);
      return;
    }
    if (value === 'end') {
      state.podcastSleepMode = 'end';
      state.podcastSleepEndsAt = 0;
      state.podcastSleepMinutes = 0;
      state.podcastSleepEpisodeKey = state.podcast && state.episode ? `${state.podcast.id}::${state.episode.id}` : '';
      if (podcastSleepTickTimer) { clearInterval(podcastSleepTickTimer); podcastSleepTickTimer = null; }
      updateSleepUi();
      showToast(tr('nowPlaying.podcastSleepAfterEpisode'));
      return;
    }
    const minutes = Number(value);
    if (![15, 30, 45, 60, 90].includes(minutes)) return;
    state.podcastSleepMode = 'duration';
    state.podcastSleepMinutes = minutes;
    state.podcastSleepEpisodeKey = '';
    state.podcastSleepEndsAt = Date.now() + minutes * 60000;
    if (!podcastSleepTickTimer) {
      podcastSleepTickTimer = setInterval(() => {
        if (state.podcastSleepMode !== 'duration') return;
        if (state.podcastSleepEndsAt - Date.now() <= 0) {
          clearPodcastSleepTimer(true);
          if (state.mediaMode === 'podcast' && state.wantPlay) stopPlayback();
          showToast(tr('nowPlaying.sleepEnded'));
          return;
        }
        updateSleepUi();
      }, 1000);
    }
    updateSleepUi();
    showToast(tr('nowPlaying.podcastSleepSet', { m: minutes }));
  }

  /* ---------- Lecture audio résiliente ---------- */
  function clearConnectTimer() {
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
  }

  function clearReconnectTimer() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  }

  function stopStallWatchdog() {
    if (stallTimer) { clearInterval(stallTimer); stallTimer = null; }
    lastAudioTime = -1;
    stallElapsedMs = 0;
  }

  function startStallWatchdog() {
    stopStallWatchdog();
    lastAudioTime = audio.currentTime;
    stallTimer = setInterval(() => {
      if (!state.wantPlay || state.status !== 'playing') {
        stallElapsedMs = 0;
        return;
      }
      const nowTime = audio.currentTime;
      if (Math.abs(nowTime - lastAudioTime) < 0.05) {
        stallElapsedMs += 3000;
        if (stallElapsedMs >= STALL_THRESHOLD_MS) {
          stallElapsedMs = 0;
          if (hls) {
            setStatus('buffering');
            try { hls.startLoad(); } catch (e) { startPlayback(true); }
          } else {
            startPlayback(true);
          }
        }
      } else {
        lastAudioTime = nowTime;
        stallElapsedMs = 0;
      }
    }, 3000);
  }

  function setAudioVolume(v) {
    const num = Number(v);
    audio.volume = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 0.8;
  }

  function cancelFade() {
    if (fadeRaf) { cancelAnimationFrame(fadeRaf); fadeRaf = null; }
  }

  function fadeInVolume() {
    cancelFade();
    const target = state.muted ? 0 : Math.max(0, Math.min(1, state.volume / 100));
    if (target <= 0) { setAudioVolume(0); return; }
    let start = null;
    const duration = 240;
    setAudioVolume(0);
    const tick = (now) => {
      if (start === null) start = now;
      const p = Math.max(0, Math.min(1, (now - start) / duration));
      setAudioVolume(target * p);
      if (p < 1 && state.wantPlay) fadeRaf = requestAnimationFrame(tick);
      else fadeRaf = null;
    };
    fadeRaf = requestAnimationFrame(tick);
  }

  function fadeOutAndStop(done) {
    cancelFade();
    const startVol = audio.volume;
    let start = null;
    const duration = 2200;
    const tick = (now) => {
      if (start === null) start = now;
      const p = Math.max(0, Math.min(1, (now - start) / duration));
      setAudioVolume(startVol * (1 - p));
      if (p < 1 && state.wantPlay) {
        fadeRaf = requestAnimationFrame(tick);
      } else {
        fadeRaf = null;
        stopPlayback();
        setAudioVolume(state.volume / 100);
        if (done) done();
      }
    };
    fadeRaf = requestAnimationFrame(tick);
  }

  function armConnectTimer() {
    clearConnectTimer();
    connectTimer = setTimeout(() => {
      if (state.wantPlay && (state.status === 'connecting' || state.status === 'buffering')) {
        if (!scheduleReconnect('error.timeout')) {
          handleTerminalError('error.timeout', null, true);
        }
      }
    }, CONNECT_TIMEOUT_MS);
  }

  function isSameOriginOrBlob(url) {
    if (!url) return false;
    try {
      const u = new URL(url, location.href);
      return u.protocol === 'blob:' || u.origin === location.origin;
    } catch (e) { return false; }
  }

  function supportsWebAudioEq() {
    return Boolean(window.AudioContext || window.webkitAudioContext);
  }

  function createManagedAudio(withCors) {
    const elAudio = new Audio();
    elAudio.preload = 'none';
    if (withCors) elAudio.crossOrigin = 'anonymous';
    elAudio.muted = state.muted;
    const vol = Number(state.volume) / 100;
    elAudio.volume = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 0.8;
    elAudio.playbackRate = state.mediaMode === 'podcast' ? (state.podcastPlaybackRate || 1) : 1;
    bindAudioEvents(elAudio);
    return elAudio;
  }

  function swapAudioElement(withCors) {
    if (hls) { try { hls.destroy(); } catch (e) { /* already detached */ } hls = null; }
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    if (eqSourceNode && eqAttachedEl === audio) {
      try { eqSourceNode.disconnect(); } catch (e) { /* already disconnected */ }
      eqSourceNode = null;
      eqAttachedEl = null;
    }
    eqCorsEnabled = Boolean(withCors);
    audio = createManagedAudio(eqCorsEnabled);
    return audio;
  }

  function applyEqFilterGains(presetId) {
    if (!eqCtx || !eqPreamp || eqFilters.length !== EQ_BANDS.length) return;
    const gains = EQ_PRESETS[presetId] || EQ_PRESETS.flat;
    const maxBoost = Math.max(0, ...gains);
    const preampTarget = Math.pow(10, -(maxBoost * 0.55) / 20);
    const now = eqCtx.currentTime;
    try {
      eqPreamp.gain.setTargetAtTime(preampTarget, now, 0.04);
      gains.forEach((g, i) => {
        eqFilters[i].gain.setTargetAtTime(g, now, 0.04);
      });
    } catch (e) {
      eqPreamp.gain.value = preampTarget;
      gains.forEach((g, i) => { eqFilters[i].gain.value = g; });
    }
  }

  function ensureEqGraph(targetEl) {
    if (!supportsWebAudioEq() || !targetEl) return false;
    try {
      if (!eqCtx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        eqCtx = new AudioCtx();
        eqPreamp = eqCtx.createGain();
        eqFilters = EQ_BANDS.map((band) => {
          const f = eqCtx.createBiquadFilter();
          f.type = band.type;
          f.frequency.value = band.freq;
          f.Q.value = band.q;
          f.gain.value = 0;
          return f;
        });
        let node = eqPreamp;
        eqFilters.forEach((f) => { node.connect(f); node = f; });
        node.connect(eqCtx.destination);
      }
      if (eqAttachedEl !== targetEl) {
        if (eqSourceNode) {
          try { eqSourceNode.disconnect(); } catch (e) { /* already disconnected */ }
          eqSourceNode = null;
        }
        eqSourceNode = eqCtx.createMediaElementSource(targetEl);
        eqSourceNode.connect(eqPreamp);
        eqAttachedEl = targetEl;
      }
      applyEqFilterGains(state.eqPreset);
      if (eqCtx.state === 'suspended') {
        eqCtx.resume().catch(() => { /* wait for next gesture */ });
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function updateEqUi() {
    const preset = EQ_PRESETS[state.eqPreset] ? state.eqPreset : 'flat';
    if (el.eqActiveLabel) el.eqActiveLabel.textContent = tr('nowPlaying.eq.' + preset);
    if (el.eqCurve) el.eqCurve.dataset.eqPreset = preset;
    if (el.eqPresets) {
      el.eqPresets.querySelectorAll('button[data-eq]').forEach((btn) => {
        const active = btn.dataset.eq === preset;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }
    if (el.eqNote) {
      const showNote = eqUnavailableNotice && preset !== 'flat';
      el.eqNote.textContent = showNote ? tr('nowPlaying.eqUnavailable') : '';
      el.eqNote.classList.toggle('d-none', !showNote);
    }
  }

  function prepareAudioForUrl(url) {
    const preset = EQ_PRESETS[state.eqPreset] ? state.eqPreset : 'flat';
    const isLocal = isSameOriginOrBlob(url);
    const blockedByCors = Boolean(url) && eqFallbackUrls.has(url);
    const wantEq = preset !== 'flat' && Boolean(url) && !blockedByCors && supportsWebAudioEq();
    const wantCors = wantEq && !isLocal;

    eqAttemptUrl = wantCors ? url : '';
    eqUnavailableNotice = preset !== 'flat' && blockedByCors;

    if (wantCors !== eqCorsEnabled || (!wantEq && eqAttachedEl === audio && !isLocal)) {
      swapAudioElement(wantCors);
    }
    if (wantEq) {
      ensureEqGraph(audio);
    } else if (eqAttachedEl === audio) {
      applyEqFilterGains('flat');
    }
    updateEqUi();
  }

  function fallbackFromEqCors(url) {
    if (!url || !eqCorsEnabled || eqFallbackUrls.has(url)) return false;
    eqFallbackUrls.add(url);
    eqAttemptUrl = '';
    eqUnavailableNotice = true;
    const isPodcast = state.mediaMode === 'podcast' && state.episode;
    const resumeAt = isPodcast ? (audio.currentTime || state.podcastStartAt || 0) : 0;
    swapAudioElement(false);
    updateEqUi();
    if (isPodcast) {
      state.podcastStartAt = resumeAt;
      state.wantPlay = true;
      audio.src = state.episode.audioUrl;
      playPromise(++playToken);
    } else if (state.current && state.wantPlay) {
      startPlayback(true);
    }
    return true;
  }

  function setEqPreset(presetId, silent) {
    if (!EQ_PRESETS[presetId]) return;
    state.eqPreset = presetId;
    if (!store.set(KEYS.eqPreset, presetId)) showStorageWarning();

    if (eqCtx && eqCtx.state === 'suspended') {
      eqCtx.resume().catch(() => { /* ignored */ });
    }

    const activeUrl = state.mediaMode === 'podcast'
      ? (state.episode ? state.episode.audioUrl : '')
      : (audio.getAttribute('src') || (state.current ? state.current.streamUrl : ''));

    if (presetId === 'flat') {
      eqUnavailableNotice = false;
      eqAttemptUrl = '';

      // Leave CORS mode when disabling EQ: some radio/podcast hosts reject
      // anonymous media requests even though direct playback is allowed.
      if (eqCorsEnabled && activeUrl) {
        if (state.mediaMode === 'podcast' && state.episode) {
          state.podcastStartAt = Math.max(0, Number(audio.currentTime) || state.podcastStartAt || 0);
          swapAudioElement(false);
          audio.src = activeUrl;
          if (state.wantPlay) playPromise(++playToken);
        } else if (state.wantPlay && state.current) {
          // Rebuild radio playback through its normal path (including HLS).
          startPlayback(true);
        } else {
          swapAudioElement(false);
        }
      } else if (eqAttachedEl === audio) {
        applyEqFilterGains('flat');
      }

      updateEqUi();
      scheduleCloudPush();
      if (!silent) showToast(tr('nowPlaying.eqApplied', { preset: tr('nowPlaying.eq.' + presetId) }));
      return;
    }

    const isLocal = isSameOriginOrBlob(activeUrl);
    const blockedByCors = Boolean(activeUrl) && eqFallbackUrls.has(activeUrl);
    eqUnavailableNotice = blockedByCors;
    updateEqUi();

    if (activeUrl && !blockedByCors && supportsWebAudioEq()) {
      if (eqAttachedEl === audio && (isLocal || eqCorsEnabled)) {
        applyEqFilterGains(presetId);
      } else if (state.wantPlay) {
        if (state.mediaMode === 'podcast' && state.episode) {
          state.podcastStartAt = Math.max(0, audio.currentTime || 0);
          prepareAudioForUrl(activeUrl);
          audio.src = activeUrl;
          playPromise(++playToken);
        } else if (state.current) {
          startPlayback(true);
        }
      }
    }
    scheduleCloudPush();
    if (!silent) showToast(tr('nowPlaying.eqApplied', { preset: tr('nowPlaying.eq.' + presetId) }));
  }

  function releaseAudio() {
    cancelFade();
    clearConnectTimer();
    clearReconnectTimer();
    stopStallWatchdog();
    stopNowPlayingPoll();
    state.interrupted = false;
    eqAttemptUrl = '';
    playToken++;
    if (hls) { try { hls.destroy(); } catch (e) { /* already detached */ } hls = null; }
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  function errorKey(code) {
    return code === 2 ? 'error.network' : code === 3 ? 'error.decode' : code === 4 ? 'error.unsupported' : 'error.generic';
  }

  function insecureParams() {
    return state.current && state.current.insecure ? { insecure: true } : null;
  }

  function scheduleReconnect(fallbackErrorKey) {
    if (!state.wantPlay || !state.current) return false;
    if (navigator.onLine === false) {
      state.autoResumeOnOnline = true;
      releaseAudio();
      state.wantPlay = false;
      setStatus('error', 'error.offline');
      return true;
    }
    if (state.reconnectAttempts >= RECONNECT_DELAYS_MS.length) {
      state.reconnectAttempts = 0;
      return false;
    }
    const delay = RECONNECT_DELAYS_MS[state.reconnectAttempts];
    state.reconnectAttempts++;
    const attempt = state.reconnectAttempts;
    const max = RECONNECT_DELAYS_MS.length;
    clearConnectTimer();
    clearReconnectTimer();
    stopStallWatchdog();
    if (hls) { try { hls.destroy(); } catch (e) { /* detached */ } hls = null; }
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    setStatus('connecting', 'status.reconnecting', { attempt, max });
    reconnectTimer = setTimeout(() => {
      if (state.wantPlay && state.current) startPlayback(true);
    }, delay);
    if (fallbackErrorKey) state.lastErrorKey = fallbackErrorKey;
    return true;
  }

  function loadHls() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (!hlsLoader) {
      hlsLoader = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = HLS_SCRIPT;
        script.async = true;
        script.onload = () => (window.Hls ? resolve(window.Hls) : reject(new Error('hls.js missing')));
        script.onerror = () => { hlsLoader = null; script.remove(); reject(new Error('hls.js not loaded')); };
        document.head.appendChild(script);
      });
    }
    return hlsLoader;
  }

  function playbackFailed(token, key) {
    if (token !== playToken) return;
    if (scheduleReconnect(key)) return;
    handleTerminalError(key, insecureParams(), true);
  }

  async function resolvePlaylistUrl(url) {
    if (!isPlaylistFile(url)) return url;
    let timer = null;
    try {
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return url;
      const body = await res.text();
      const match = body.match(/https?:\/\/[^\s"'<>]+/i);
      return match ? match[0] : url;
    } catch (e) {
      return url;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function startPlayback(isRetry) {
    if (state.mediaMode === 'podcast' && state.podcast && state.episode) {
      const token = ++playToken;
      state.autoResumeOnOnline = false;
      state.wantPlay = true;
      clearConnectTimer();
      clearReconnectTimer();
      stopStallWatchdog();
      stopNowPlayingPoll();
      const currentSrc = audio.getAttribute('src') || '';
      if (currentSrc !== state.episode.audioUrl) {
        prepareAudioForUrl(state.episode.audioUrl);
        audio.src = state.episode.audioUrl;
      } else if (state.eqPreset !== 'flat' && eqAttachedEl !== audio && !eqFallbackUrls.has(state.episode.audioUrl)) {
        state.podcastStartAt = Math.max(0, audio.currentTime || 0);
        prepareAudioForUrl(state.episode.audioUrl);
        audio.src = state.episode.audioUrl;
      }
      if (audio.paused) {
        if (!isRetry) setStatus('connecting');
        playPromise(token);
      }
      return;
    }
    const st = state.current;
    if (!st) return;
    if (!isRetry) state.reconnectAttempts = 0;
    state.autoResumeOnOnline = false;
    state.streamInfoKey = st.hls ? 'player.streamHls' : 'player.streamDirect';
    state.streamInfoParams = null;

    releaseAudio();
    const token = ++playToken;
    state.wantPlay = true;
    if (!isRetry) setStatus('connecting');
    armConnectTimer();

    const beginStream = (targetUrl) => {
      if (token !== playToken || !state.wantPlay) return;
      prepareAudioForUrl(targetUrl);
      const useHls = isHls(targetUrl) || st.hls;
      if (useHls && !audio.canPlayType('application/vnd.apple.mpegurl')) {
        loadHls().then((Hls) => {
          if (token !== playToken || !state.wantPlay) return;
          if (!Hls.isSupported()) { playbackFailed(token, errorKey(4)); return; }
          let hlsNetRetries = 0;
          let hlsMediaRecovered = false;
          hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            backBufferLength: 30,
            fragLoadingMaxRetry: 4,
            manifestLoadingMaxRetry: 3
          });
          hls.on(Hls.Events.MANIFEST_PARSED, (event, data) => {
            if (token !== playToken) return;
            const lv = data && Array.isArray(data.levels) && data.levels[0];
            if (lv && lv.bitrate) {
              state.streamInfoKey = 'player.streamHlsBitrate';
              state.streamInfoParams = { kbps: Math.round(lv.bitrate / 1000) };
              updateLiveMeta();
            }
          });
          hls.on(Hls.Events.LEVEL_SWITCHED, (event, data) => {
            if (token !== playToken || !hls || !hls.levels) return;
            const lv = hls.levels[data.level];
            if (lv && lv.bitrate) {
              state.streamInfoKey = 'player.streamHlsBitrate';
              state.streamInfoParams = { kbps: Math.round(lv.bitrate / 1000) };
              updateLiveMeta();
            }
          });
          if (Hls.Events.FRAG_PARSING_METADATA) {
            hls.on(Hls.Events.FRAG_PARSING_METADATA, (event, data) => {
              if (token !== playToken || !data || !Array.isArray(data.samples)) return;
              try {
                for (const sample of data.samples) {
                  const bytes = sample.data instanceof Uint8Array ? sample.data : new Uint8Array(sample.data || 0);
                  const title = readId3TextFrame(bytes, 'TIT2');
                  const artist = readId3TextFrame(bytes, 'TPE1');
                  const program = readId3TextFrame(bytes, 'TXXX');
                  if (title || artist || program) {
                    applyNowPlayingTrack(title, artist, program);
                    break;
                  }
                }
              } catch (e) { /* ignore unreadable ID3 frame */ }
            });
          }
          hls.on(Hls.Events.ERROR, (event, data) => {
            if (token !== playToken || !data || !data.fatal) return;
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && hlsNetRetries < 2) {
              hlsNetRetries++;
              setStatus('buffering');
              hls.startLoad();
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !hlsMediaRecovered) {
              hlsMediaRecovered = true;
              hls.recoverMediaError();
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && eqCorsEnabled && eqAttemptUrl) {
              if (fallbackFromEqCors(eqAttemptUrl)) return;
            }
            playbackFailed(token, data.type === Hls.ErrorTypes.NETWORK_ERROR ? 'error.network' : 'error.generic');
          });
          hls.attachMedia(audio);
          hls.loadSource(targetUrl);
          playPromise(token);
        }, () => playbackFailed(token, 'error.network'));
        return;
      }
      audio.src = targetUrl;
      playPromise(token);
    };

    if (isPlaylistFile(st.streamUrl)) {
      resolvePlaylistUrl(st.streamUrl).then(beginStream);
    } else {
      beginStream(st.streamUrl);
    }
  }

  function playPromise(token) {
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        if (token !== playToken || (err && err.name === 'AbortError')) return;
        state.wantPlay = false;
        clearConnectTimer();
        if (state.mediaMode === 'podcast') {
          setStatus('error', err && err.name === 'NotAllowedError' ? 'error.blocked' : 'podcasts.error.playback');
          return;
        }
        if (err && err.name === 'NotAllowedError') {
          setStatus('error', 'error.blocked');
        } else if (err && err.name === 'NotSupportedError') {
          handleTerminalError(errorKey(4), insecureParams(), true);
        } else {
          playbackFailed(token, errorKey(0));
        }
      });
    }
  }

  function stopPlayback() {
    if (state.mediaMode === 'podcast') {
      savePodcastProgressNow(false);
      state.wantPlay = false;
      state.autoResumeOnOnline = false;
      cancelFade();
      clearConnectTimer();
      clearReconnectTimer();
      stopStallWatchdog();
      audio.pause();
      setStatus(state.episode ? 'ready' : 'idle');
      return;
    }
    state.wantPlay = false;
    state.autoResumeOnOnline = false;
    state.reconnectAttempts = 0;
    state.nowPlayingTrack = '';
    state.nowPlayingArtist = '';
    state.nowPlayingProgram = '';
    state.nowPlayingForId = '';
    state.nowPlayingUpdatedAt = 0;
    state.streamStationInfo = null;
    releaseAudio();
    paintTrackInfo();
    setStatus(state.current ? 'ready' : 'idle');
  }

  function togglePlay() {
    if (!hasActiveMedia()) return;
    if (state.wantPlay) stopPlayback(); else startPlayback();
  }

  function playPodcastEpisode(podcast, episode, startAt) {
    if (!podcast || !episode || !isSafePodcastAudioUrl(episode.audioUrl)) return;
    if (state.mediaMode === 'podcast') {
      savePodcastProgressNow(false);
      if (state.podcastSleepMode === 'end' && state.podcastSleepEpisodeKey !== `${podcast.id}::${episode.id}`) clearPodcastSleepTimer(true);
    } else {
      clearSleepTimer(true);
    }
    releaseAudio();
    state.mediaMode = 'podcast';
    state.podcast = podcast;
    state.episode = episode;
    state.podcastStartAt = Math.max(0, Number(startAt) || 0);
    audio.playbackRate = state.podcastPlaybackRate || 1;
    state.wantPlay = true;
    state.autoResumeOnOnline = false;
    state.reconnectAttempts = 0;
    state.playStartedAt = 0;
    state.nowPlayingTrack = '';
    state.nowPlayingArtist = '';
    state.nowPlayingProgram = '';
    state.nowPlayingForId = '';
    state.streamStationInfo = null;
    paintPlayerStation();
    setStatus('connecting');
    prepareAudioForUrl(episode.audioUrl);
    audio.src = episode.audioUrl;
    const token = playToken;
    playPromise(token);
  }

  function selectStation(id, autoplay, opts) {
    const st = state.byId.get(id);
    if (!st) return;
    if (!opts || !opts.fromQueue) {
      const currentQItem = state.playQueueIndex >= 0 ? state.playQueue[state.playQueueIndex] : null;
      if (!currentQItem || currentQItem.kind !== 'radio' || currentQItem.id !== id) {
        state.playQueueIndex = -1;
      }
    }
    if (state.mediaMode === 'podcast') {
      savePodcastProgressNow(false);
      state.mediaMode = 'radio';
      state.podcast = null;
      state.episode = null;
      state.podcastStartAt = 0;
      audio.playbackRate = 1;
      clearPodcastSleepTimer(true);
    }
    if (st.world) rememberWorldStation(st);
    if (!opts || !opts.preserveFailoverCount) {
      state.consecutiveFailovers = 0;
      state.failoverIds.clear();
    }
    if (state.current && state.current.id === st.id && audio.getAttribute('src') === st.streamUrl) {
      if (autoplay) togglePlay();
      return;
    }
    state.wantPlay = false;
    state.reconnectAttempts = 0;
    state.playStartedAt = 0;
    state.streamInfoKey = '';
    state.streamInfoParams = null;
    state.nowPlayingTrack = '';
    state.nowPlayingArtist = '';
    state.nowPlayingProgram = '';
    state.nowPlayingForId = '';
    state.streamStationInfo = null;
    releaseAudio();
    state.current = st;
    store.set(KEYS.last, st.id);
    paintPlayerStation();
    setStatus('ready');
    if (autoplay) startPlayback();
  }

  function stepStation(delta) {
    const queue = getNavigationQueue();
    if (!queue.length) return;
    if (!state.current) {
      selectStation(queue[0].id, true);
      return;
    }
    const idx = queue.findIndex((s) => s.id === state.current.id);
    const nextIdx = idx === -1 ? 0 : (idx + delta + queue.length) % queue.length;
    selectStation(queue[nextIdx].id, true);
  }

  function playRandomStation() {
    const worldPool = dedupedWorldResults();
    const customPool = state.stations.filter((s) => s.custom);
    const combined = worldPool.length ? customPool.concat(worldPool) : state.stations;
    const pool = combined.length > 1 && state.current
      ? combined.filter((s) => s.id !== state.current.id)
      : combined;
    if (!pool.length) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    selectStation(pick.id, true);
  }

  /* Événements de l'élément Audio */
  function bindAudioEvents(target) {
    target.addEventListener('loadedmetadata', () => {
      if (target !== audio) return;
      if (state.mediaMode !== 'podcast' || !state.episode) return;
      if (state.podcastStartAt > 0 && Number.isFinite(audio.duration) && audio.duration > 10) {
        const targetTime = Math.min(state.podcastStartAt, Math.max(0, audio.duration - 2));
        try { audio.currentTime = targetTime; } catch (e) { /* ignored */ }
        state.podcastStartAt = 0;
      }
      syncSeekUi();
      updateMediaSessionPosition();
    });

    target.addEventListener('timeupdate', () => {
      if (target !== audio) return;
      if (state.mediaMode !== 'podcast' || !state.episode) return;
      syncSeekUi();
      if (Date.now() - lastProgressSaveAt >= 4000) {
        savePodcastProgressNow(false);
      }
    });

    target.addEventListener('playing', () => {
      if (target !== audio) return;
      if (state.mediaMode === 'podcast') {
        if (!state.wantPlay) return;
        clearConnectTimer();
        clearReconnectTimer();
        stopStallWatchdog();
        stopNowPlayingPoll();
        fadeInVolume();
        setStatus('playing');
        return;
      }
      if (state.interrupted) {
        const away = Date.now() - state.interruptedAt;
        state.interrupted = false;
        if (away >= LIVE_REFRESH_MS) { startPlayback(); return; }
        state.wantPlay = true;
      }
      if (!state.wantPlay) return;
      clearConnectTimer();
      clearReconnectTimer();
      state.reconnectAttempts = 0;
      state.consecutiveFailovers = 0;
      state.failoverIds.clear();
      if (!state.playStartedAt) state.playStartedAt = Date.now();
      fadeInVolume();
      startStallWatchdog();
      if (state.current && state.history[0] !== state.current.id) recordListen(state.current.id);
      setStatus('playing');
      scheduleNowPlayingPoll(1400);
    });

    target.addEventListener('waiting', () => {
      if (target !== audio) return;
      if (!state.wantPlay || !audio.getAttribute('src')) return;
      setStatus('buffering');
      if (state.mediaMode === 'radio') armConnectTimer();
    });

    target.addEventListener('stalled', () => {
      if (target !== audio) return;
      if (!state.wantPlay || !audio.getAttribute('src')) return;
      setStatus('buffering');
      if (state.mediaMode === 'radio') armConnectTimer();
    });

    target.addEventListener('error', () => {
      if (target !== audio) return;
      if (!audio.getAttribute('src')) return;
      if (eqCorsEnabled && eqAttemptUrl && fallbackFromEqCors(eqAttemptUrl)) return;
      if (state.mediaMode === 'podcast') {
        state.wantPlay = false;
        clearConnectTimer();
        setStatus('error', 'podcasts.error.playback');
        return;
      }
      const key = errorKey(audio.error && audio.error.code);
      if (state.wantPlay && scheduleReconnect(key)) return;
      handleTerminalError(key, insecureParams(), true);
    });

    target.addEventListener('ended', () => {
      if (target !== audio) return;
      if (state.mediaMode === 'podcast') {
        savePodcastProgressNow(true);
        state.wantPlay = false;
        if (state.podcastSleepMode === 'end' && state.podcastSleepEpisodeKey === `${state.podcast.id}::${state.episode.id}`) {
          clearPodcastSleepTimer(true);
          setStatus('ready');
          showToast(tr('nowPlaying.sleepEnded'));
          return;
        }
        if (canStepQueue(1)) {
          playQueueItemAt(state.playQueueIndex + 1);
          return;
        }
        if (state.podcastAutoPlayNext && window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.canStepEpisode(1)) {
          window.OMNIRA_PODCASTS.stepEpisode(1);
        } else {
          setStatus('ready');
          showToast(tr('podcasts.episodeEnded'));
        }
        return;
      }
      if (!state.wantPlay) return;
      if (scheduleReconnect('error.ended')) return;
      handleTerminalError('error.ended', null, true);
    });

    target.addEventListener('pause', () => {
      if (target !== audio) return;
      if (state.mediaMode === 'podcast') {
        savePodcastProgressNow(false);
        if (state.wantPlay && audio.paused && !audio.ended) {
          state.wantPlay = false;
          setStatus('ready');
        }
        return;
      }
      if (!audio.paused || !state.wantPlay || !audio.getAttribute('src')) return;
      clearConnectTimer();
      stopStallWatchdog();
      state.wantPlay = false;
      state.interrupted = true;
      state.interruptedAt = Date.now();
      setStatus('interrupted');
    });
  }

  audio = createManagedAudio(false);

  window.addEventListener('pagehide', () => {
    if (state.mediaMode === 'podcast') savePodcastProgressNow(false);
  });

  window.addEventListener('offline', () => {
    if (state.wantPlay) {
      if (state.mediaMode === 'podcast') {
        savePodcastProgressNow(false);
        audio.pause();
        state.wantPlay = false;
        setStatus('error', 'error.offline');
        return;
      }
      state.autoResumeOnOnline = true;
      releaseAudio();
      state.wantPlay = false;
      setStatus('error', 'error.offline');
    }
  });

  window.addEventListener('online', () => {
    if (state.mediaMode === 'podcast') return;
    if (state.autoResumeOnOnline && state.current) {
      state.autoResumeOnOnline = false;
      startPlayback();
    } else if (state.current && state.status === 'error') {
      setStatus('error', 'error.online');
    }
  });

  /* ---------- Thème clair / sombre / automatique ---------- */
  const systemDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function resolveTheme(pref) {
    return pref === 'dark' || (pref === 'auto' && !!systemDark && systemDark.matches) ? 'dark' : 'light';
  }

  function applyTheme() {
    const resolved = resolveTheme(state.theme);
    document.documentElement.setAttribute('data-bs-theme', resolved);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLOR[resolved]);
    el.themeInputs.forEach((input) => { input.checked = input.value === state.theme; });
    el.themeHint.textContent = state.theme === 'auto'
      ? tr('settings.theme.hintAuto', { mode: tr(resolved === 'dark' ? 'settings.theme.modeDark' : 'settings.theme.modeLight') }) : '';
  }

  function setTheme(pref) {
    if (pref !== 'light' && pref !== 'dark' && pref !== 'auto') return;
    state.theme = pref;
    if (!store.set(KEYS.theme, pref)) showStorageWarning();
    applyTheme();
    scheduleCloudPush();
  }

  /* ---------- Langue de l'interface ---------- */
  let languageControlsBuilt = false;

  function nativeName(code) {
    const found = I18N.languages().find((l) => l.code === code);
    return found ? found.nativeName : code;
  }

  function changeLanguage(choice) {
    if (!I18N.setLanguage(choice).saved) showStorageWarning();
    scheduleCloudPush();
  }

  function updateLanguageControls() {
    const list = I18N.languages();
    el.langFieldset.classList.toggle('d-none', list.length < 2);
    if (list.length < 2) return;
    if (!languageControlsBuilt) {
      languageControlsBuilt = true;
      [{ value: I18N.AUTO }].concat(list.map((l) => ({ value: l.code, name: l.nativeName }))).forEach((o) => {
        const input = document.createElement('input');
        input.type = 'radio';
        input.className = 'btn-check';
        input.name = 'ui-language';
        input.id = 'ui-language-' + o.value;
        input.value = o.value;
        input.autocomplete = 'off';
        const label = document.createElement('label');
        label.className = 'btn btn-outline-secondary btn-touch text-start';
        label.htmlFor = input.id;
        if (o.name) { label.textContent = o.name; label.setAttribute('lang', o.value); }
        else label.setAttribute('data-i18n', 'settings.language.auto');
        input.addEventListener('change', () => { if (input.checked) changeLanguage(o.value); });
        el.langOptions.append(input, label);
      });
      I18N.applyTo(el.langOptions);
    }
    el.langOptions.querySelectorAll('input').forEach((i) => { i.checked = i.value === I18N.getPreference(); });
    el.langHint.textContent = I18N.getPreference() === I18N.AUTO
      ? tr('settings.language.hintAuto', { lang: nativeName(I18N.getLanguage()) }) : '';
  }

  function refreshLanguage() {
    I18N.applyTo(document);
    fillFilterSelects();
    syncFilterControls();
    applyTheme();
    applyVolume();
    paintPlayerStation();
    setStatus(state.status, state.statusKey, state.statusParams);
    applyView(state.view, false);
    if (window.OMNIRA_PODCASTS) window.OMNIRA_PODCASTS.refreshLanguage();
    updateLanguageControls();
    updateSleepUi();
    updateEqUi();
    paintAdConsentStatus();
    paintCloudStatus();
    paintByokUi();
    updateVisualizerUi();
    renderSheetQueue();
    if (state.aiMix) renderAiMix(state.aiMix);
  }

  /* ---------- Volume ---------- */
  function applyVolume() {
    cancelFade();
    setAudioVolume(state.volume / 100);
    audio.muted = state.muted;
    const silent = state.muted || state.volume === 0;
    const name = silent ? 'bi-volume-mute-fill' : state.volume < 50 ? 'bi-volume-down-fill' : 'bi-volume-up-fill';
    const muteLabel = state.muted ? tr('player.unmute') : tr('player.mute');
    const volStr = String(state.volume);
    const displayVal = state.muted ? '0' : volStr;
    [
      [el.mute, el.volume, el.volumeValue],
      [el.sheetMute, el.sheetVolume, el.sheetVolumeValue]
    ].forEach(([mBtn, vSlider, vOut]) => {
      if (mBtn) {
        mBtn.replaceChildren(icon(name));
        mBtn.setAttribute('aria-pressed', String(state.muted));
        mBtn.setAttribute('aria-label', muteLabel);
      }
      if (vSlider) vSlider.value = volStr;
      if (vOut) vOut.textContent = displayVal;
    });
    const vizMute = $('viz-mute');
    if (vizMute) {
      vizMute.replaceChildren(icon(name));
      vizMute.setAttribute('aria-pressed', String(state.muted));
      vizMute.setAttribute('aria-label', muteLabel);
    }
  }

  /* ---------- Partage et stations personnalisées ---------- */
  function copyShareUrl(urlStr) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(urlStr).then(
        () => showToast(tr('nowPlaying.copied')),
        () => showToast(tr('nowPlaying.shareFailed'))
      );
      return;
    }
    showToast(tr('nowPlaying.shareFailed'));
  }

  function shareCurrentStation() {
    const st = state.current;
    if (!st) return;
    const shareUrl = new URL(location.href);
    shareUrl.hash = '';
    shareUrl.searchParams.set('station', st.id);
    const urlStr = shareUrl.toString();
    if (typeof navigator.share === 'function') {
      navigator.share({
        title: st.name + ' — ' + tr('app.name'),
        text: tr('nowPlaying.shareText', { name: st.name }),
        url: urlStr
      }).then(
        () => showToast(tr('nowPlaying.shared')),
        (err) => {
          if (err && err.name === 'AbortError') return;
          copyShareUrl(urlStr);
        }
      );
      return;
    }
    copyShareUrl(urlStr);
  }

  function exportLibraryBackup() {
    const payload = {
      app: 'Omnira',
      version: 1,
      exportedAt: new Date().toISOString(),
      favorites: [...state.favorites],
      customStations: state.customStations,
      worldStations: [...state.byId.values()].filter((s) => s.world && state.favorites.has(s.id)).map((s) => ({
        id: s.id, name: s.name, streamUrl: s.streamUrl, country: s.country, countryCode: s.countryCode,
        language: s.language, genre: s.genre, logoUrl: s.logoUrl, website: s.website,
        hls: s.hls, bitrate: s.bitrate, codec: s.codec, votes: s.votes, world: true
      })),
      collections: state.collections,
      ...(window.OMNIRA_PODCASTS ? window.OMNIRA_PODCASTS.getBackupData() : {}),
      preferences: {
        theme: state.theme,
        sort: state.sort,
        language: I18N.getPreference(),
        autoFailover: state.autoFailover,
        dataSaver: state.dataSaver,
        eqPreset: state.eqPreset,
        podcastAutoPlayNext: state.podcastAutoPlayNext
      }
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'omnira-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(tr('settings.backup.exported'));
  }

  const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
  const MAX_IMPORT_ITEMS = 500;

  function importLibraryBackup(file) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      showToast(tr('settings.backup.invalid'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || ''));
        if (!data || typeof data !== 'object' || (!Array.isArray(data.favorites) && !Array.isArray(data.customStations))) {
          showToast(tr('settings.backup.invalid'));
          return;
        }
        let customAdded = 0;
        if (Array.isArray(data.customStations)) {
          data.customStations.slice(0, MAX_IMPORT_ITEMS).forEach((raw) => {
            const st = normalizeStation(raw);
            if (!st || state.byId.has(st.id)) return;
            state.customStations.push({
              id: st.id,
              name: st.name,
              streamUrl: st.streamUrl,
              country: st.country,
              language: st.language,
              genre: st.genre,
              custom: true,
              addedAt: Number.isFinite(Number(raw.addedAt)) ? Number(raw.addedAt) : Date.now()
            });
            customAdded++;
          });
          store.set(KEYS.custom, state.customStations);
        }
        if (Array.isArray(data.worldStations)) {
          const savedIds = new Set(state.worldSaved.map((s) => s && s.id).filter(Boolean));
          data.worldStations.slice(0, MAX_IMPORT_ITEMS).forEach((raw) => {
            const st = normalizeStation(raw);
            if (st && st.world && !savedIds.has(st.id)) {
              savedIds.add(st.id);
              state.worldSaved.push(st);
            }
          });
          store.set(KEYS.worldSaved, state.worldSaved);
        }
        if (customAdded > 0 || Array.isArray(data.worldStations)) rebuildCatalog();
        let favAdded = 0;
        if (Array.isArray(data.favorites)) {
          data.favorites.slice(0, MAX_IMPORT_ITEMS).forEach((id) => {
            if (typeof id === 'string' && id && id.length <= 120 && !state.favorites.has(id)) {
              state.favorites.add(id);
              favAdded++;
            }
          });
          persistFavorites();
        }
        if (Array.isArray(data.collections)) {
          const existingIds = new Set(state.collections.map((c) => c.id));
          data.collections.slice(0, MAX_COLLECTIONS).forEach((rawCol) => {
            const norm = normalizeCollection(rawCol);
            if (norm && !existingIds.has(norm.id) && state.collections.length < MAX_COLLECTIONS) {
              existingIds.add(norm.id);
              state.collections.push(norm);
            }
          });
          persistCollections();
        }
        if (data.preferences && typeof data.preferences === 'object') {
          if (data.preferences.theme === 'light' || data.preferences.theme === 'dark' || data.preferences.theme === 'auto') {
            setTheme(data.preferences.theme);
          }
          if (data.preferences.sort === 'alpha' || data.preferences.sort === 'popular' || data.preferences.sort === 'recent') {
            state.sort = data.preferences.sort;
            store.set(KEYS.sort, state.sort);
          }
          if (typeof data.preferences.autoFailover === 'boolean') {
            state.autoFailover = data.preferences.autoFailover;
            store.set(KEYS.autoFailover, state.autoFailover);
            if (el.settingAutoFailover) el.settingAutoFailover.checked = state.autoFailover;
          }
          if (typeof data.preferences.dataSaver === 'boolean') {
            state.dataSaver = data.preferences.dataSaver;
            store.set(KEYS.dataSaver, state.dataSaver);
            if (el.settingDataSaver) el.settingDataSaver.checked = state.dataSaver;
          }
          if (typeof data.preferences.language === 'string') {
            I18N.setLanguage(data.preferences.language);
          }
          if (typeof data.preferences.eqPreset === 'string' && EQ_PRESETS[data.preferences.eqPreset]) {
            setEqPreset(data.preferences.eqPreset, true);
          }
          if (typeof data.preferences.podcastAutoPlayNext === 'boolean') {
            state.podcastAutoPlayNext = data.preferences.podcastAutoPlayNext;
            store.set(KEYS.podcastAutoPlay, state.podcastAutoPlayNext);
            if (el.settingPodcastAutoplay) el.settingPodcastAutoplay.checked = state.podcastAutoPlayNext;
          }
        }
        if (window.OMNIRA_PODCASTS) window.OMNIRA_PODCASTS.importBackupData(data);
        syncFilterControls();
        if (state.view === 'home') renderHome();
        else if (state.view === 'podcasts') { if (window.OMNIRA_PODCASTS) window.OMNIRA_PODCASTS.onViewEnter(); }
        else renderList();
        paintNav();
        showToast(tr('settings.backup.imported', { favs: favAdded, custom: customAdded }));
      } catch (e) {
        showToast(tr('settings.backup.invalid'));
      }
    };
    reader.readAsText(file);
  }

  function saveCustomStation() {
    const name = el.customName.value.trim();
    const url = el.customUrl.value.trim();
    const country = el.customCountry.value.trim();
    const genre = el.customGenre.value.trim();

    if (!name) {
      el.customError.textContent = tr('custom.invalidName');
      el.customError.classList.remove('d-none');
      el.customName.focus();
      return;
    }
    if (!isHttpUrl(url)) {
      el.customError.textContent = tr('custom.invalidUrl');
      el.customError.classList.remove('d-none');
      el.customUrl.focus();
      return;
    }
    el.customError.classList.add('d-none');

    const slug = normalize(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'stream';
    const id = 'custom-' + slug + '-' + Date.now().toString(36);
    const entry = {
      id,
      name,
      streamUrl: url,
      country: country || UNSPECIFIED,
      language: 'Mixed',
      genre: genre || 'Eclectic',
      custom: true,
      addedAt: Date.now()
    };
    state.customStations.push(entry);
    if (!store.set(KEYS.custom, state.customStations)) showStorageWarning();
    scheduleCloudPush();

    rebuildCatalog();
    syncFilterControls();
    if (state.view === 'home') renderHome(); else renderList();

    el.customName.value = '';
    el.customUrl.value = '';
    el.customCountry.value = '';
    el.customGenre.value = '';
    if (window.bootstrap && el.customModal) {
      const m = window.bootstrap.Modal.getInstance(el.customModal);
      if (m) m.hide();
    }
    selectStation(id, true);
    showToast(tr('custom.added', { name }));
  }

  /* ---------- Événements d'interface ---------- */
  function onStationClick(e) {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const card = btn.closest('.station-card');
    if (!card) return;
    const id = card.dataset.id;
    if (btn.dataset.action === 'play') selectStation(id, true);
    else if (btn.dataset.action === 'favorite') toggleFavorite(id);
    else if (btn.dataset.action === 'queue') addStationToQueue(id);
    else if (btn.dataset.action === 'collect') openAssignCollectionModal(id);
    else if (btn.dataset.action === 'remove-custom') removeCustomStation(id);
  }
  [el.list, el.homeFavoritesList, el.recents, el.localList, el.momentList, el.picks].forEach((c) => {
    if (c) c.addEventListener('click', onStationClick);
  });
  if (el.btnHomeLocalMore) {
    el.btnHomeLocalMore.addEventListener('click', () => {
      const code = state.localCountryCode;
      if (code) openFiltered({ country: code });
    });
  }
  if (el.btnWorldMore) {
    el.btnWorldMore.addEventListener('click', () => {
      if (!state.worldLoading && state.worldHasMore) fetchWorldDirectory({ append: true });
    });
  }

  if (el.explorerTabs) {
    el.explorerTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.explorer-tab[data-tab]');
      if (!btn) return;
      applyExplorerTab(btn.dataset.tab);
    });
    el.explorerTabs.addEventListener('keydown', (e) => {
      const visibleTabs = [...el.explorerTabs.querySelectorAll('.explorer-tab:not(.d-none)')];
      const idx = visibleTabs.indexOf(document.activeElement);
      if (idx === -1 || !visibleTabs.length) return;

      let nextIndex = idx;
      if (e.key === 'ArrowRight') nextIndex = (idx + 1) % visibleTabs.length;
      else if (e.key === 'ArrowLeft') nextIndex = (idx - 1 + visibleTabs.length) % visibleTabs.length;
      else if (e.key === 'Home') nextIndex = 0;
      else if (e.key === 'End') nextIndex = visibleTabs.length - 1;
      else return;

      e.preventDefault();
      const next = visibleTabs[nextIndex];
      applyExplorerTab(next.dataset.tab);
      next.focus();
    });
  }

  [
    [el.btnToggleGenres, 'genres'],
    [el.btnToggleCountries, 'countries'],
    [el.btnToggleLanguages, 'languages']
  ].forEach(([btn, key]) => {
    if (btn) btn.addEventListener('click', () => {
      state.expanded[key] = !state.expanded[key];
      renderCategories();
    });
  });

  [el.themes, el.genres, el.countries, el.languages].forEach((c) => c.addEventListener('click', (e) => {
    const btn = e.target.closest('.cat-card');
    if (!btn) return;
    try { openFiltered(JSON.parse(btn.dataset.patch)); } catch (err) { /* ignoré */ }
  }));
  el.chips.addEventListener('click', (e) => {
    const b = e.target.closest('[data-clear]');
    if (!b) return;
    clearCatalogFilter(b.dataset.clear);
  });
  el.clearHistory.addEventListener('click', () => {
    state.history = [];
    store.set(KEYS.history, []);
    renderRecents();
    scheduleCloudPush();
  });

  el.search.addEventListener('input', () => {
    state.filters.query = el.search.value;
    el.clearSearch.classList.toggle('d-none', !el.search.value);
    if (state.view === 'podcasts') {
      if (window.OMNIRA_PODCASTS) window.OMNIRA_PODCASTS.setSearchQuery(el.search.value);
    } else if (state.view !== 'home') {
      renderList({ debounceWorld: true });
    } else if (el.search.value.trim()) {
      goTo('radios');
    }
  });
  el.clearSearch.addEventListener('click', () => {
    state.filters.query = '';
    el.search.value = '';
    el.clearSearch.classList.add('d-none');
    if (state.view === 'podcasts') {
      if (window.OMNIRA_PODCASTS) window.OMNIRA_PODCASTS.setSearchQuery('');
    } else if (state.view !== 'home') {
      renderList();
    }
    el.search.focus();
  });

  el.country.addEventListener('change', () => {
    state.filters.country = el.country.value;
    renderList();
  });
  el.language.addEventListener('change', () => { state.filters.language = el.language.value; renderList(); });
  el.genre.addEventListener('change', () => {
    const v = el.genre.value;
    state.filters.family = v.startsWith('f:') ? v.slice(2) : '';
    state.filters.genre = v.startsWith('g:') ? v.slice(2) : ALL;
    renderList();
  });
  el.reset.addEventListener('click', () => {
    resetFilters();
    renderList();
  });
  if (el.sortSelect) {
    el.sortSelect.addEventListener('change', () => {
      const val = el.sortSelect.value;
      if (val === 'alpha' || val === 'popular' || val === 'recent') {
        state.sort = val;
        if (!store.set(KEYS.sort, val)) showStorageWarning();
        renderList();
        scheduleCloudPush();
      }
    });
  }
  el.forgetOrphans.addEventListener('click', () => {
    orphanIds().forEach((id) => state.favorites.delete(id));
    persistFavorites();
    renderList();
  });

  el.playerOpen.addEventListener('click', openNowPlayingSheet);

  window.addEventListener('hashchange', () => {
    const view = viewFromHash();
    if (view !== state.view) applyView(view, true);
  });

  el.themeInputs.forEach((input) => input.addEventListener('change', () => { if (input.checked) setTheme(input.value); }));
  if (systemDark) {
    const onSystemChange = () => { if (state.theme === 'auto') applyTheme(); };
    if (systemDark.addEventListener) systemDark.addEventListener('change', onSystemChange);
    else if (systemDark.addListener) systemDark.addListener(onSystemChange);
  }

  window.addEventListener('languagechange', () => I18N.refresh());

  el.play.addEventListener('click', togglePlay);
  el.sheetPlay.addEventListener('click', togglePlay);
  el.prev.addEventListener('click', () => stepPrevNext(-1));
  el.next.addEventListener('click', () => stepPrevNext(1));
  el.sheetPrev.addEventListener('click', () => stepPrevNext(-1));
  el.sheetNext.addEventListener('click', () => stepPrevNext(1));
  if (el.sheetSeekBack) el.sheetSeekBack.addEventListener('click', () => seekBy(-15));
  if (el.sheetSeekFwd) el.sheetSeekFwd.addEventListener('click', () => seekBy(30));
  [el.playerSeek, el.sheetSeek].forEach((slider) => {
    if (!slider) return;
    slider.addEventListener('input', () => {
      isScrubbing = true;
      const val = Number(slider.value) || 0;
      const txt = formatPodcastTime(val);
      if (el.playerTimeCurrent) el.playerTimeCurrent.textContent = txt;
      if (el.sheetTimeCurrent) el.sheetTimeCurrent.textContent = txt;
    });
    slider.addEventListener('change', () => {
      const val = Number(slider.value) || 0;
      isScrubbing = false;
      seekTo(val);
    });
    slider.addEventListener('pointercancel', () => { isScrubbing = false; syncSeekUi(); });
  });
  el.btnRandomHome.addEventListener('click', playRandomStation);
  el.btnCatalogRandom.addEventListener('click', playRandomStation);
  el.sheetRandom.addEventListener('click', playRandomStation);
  el.btnResumeHome.addEventListener('click', () => { if (state.current) startPlayback(); });
  if (el.btnSpotlightPlay) {
    el.btnSpotlightPlay.addEventListener('click', () => {
      const st = state.spotlightStation;
      if (!st) return;
      if (state.current && state.current.id === st.id) togglePlay();
      else selectStation(st.id, true);
    });
  }
  el.retry.addEventListener('click', () => startPlayback());
  if (el.btnFailover) {
    el.btnFailover.addEventListener('click', () => triggerSimilarFailover(false));
  }
  if (el.sheetSimilarList) {
    el.sheetSimilarList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-similar-id]');
      if (!btn) return;
      selectStation(btn.dataset.similarId, true);
    });
  }
  if (el.sheetSimilarPlay) {
    el.sheetSimilarPlay.addEventListener('click', () => triggerSimilarFailover(false));
  }
  if (el.settingAutoFailover) {
    el.settingAutoFailover.addEventListener('change', () => {
      state.autoFailover = !!el.settingAutoFailover.checked;
      if (!store.set(KEYS.autoFailover, state.autoFailover)) showStorageWarning();
      showToast(tr(state.autoFailover ? 'settings.playback.failoverOn' : 'settings.playback.failoverOff'));
      scheduleCloudPush();
    });
  }
  if (el.settingDataSaver) {
    el.settingDataSaver.addEventListener('change', () => {
      state.dataSaver = !!el.settingDataSaver.checked;
      if (!store.set(KEYS.dataSaver, state.dataSaver)) showStorageWarning();
      state.worldQueryKey = '';
      if (state.view === 'radios') renderList();
      else if (state.view === 'home') renderHomeLocal();
      else renderList();
      if (state.current) paintPlayerStation();
      showToast(tr(state.dataSaver ? 'settings.playback.dataSaverOn' : 'settings.playback.dataSaverOff'));
      scheduleCloudPush();
    });
  }

  [el.playerFav, el.sheetFav].forEach((btn) => {
    if (btn) btn.addEventListener('click', () => {
      if (state.mediaMode === 'podcast' && state.podcast && window.OMNIRA_PODCASTS) {
        window.OMNIRA_PODCASTS.toggleFavorite(state.podcast.id);
      } else if (state.current) {
        toggleFavorite(state.current.id);
      }
    });
  });

  el.sleepOptions.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-sleep]');
    if (!btn) return;
    setSleepTimer(Number(btn.dataset.sleep));
  });

  if (el.podcastSleepSelect) {
    el.podcastSleepSelect.addEventListener('change', () => setPodcastSleepTimer(el.podcastSleepSelect.value));
  }
  if (el.podcastSpeedSelect) {
    el.podcastSpeedSelect.addEventListener('change', () => {
      const rate = Number(el.podcastSpeedSelect.value);
      if (![1, 1.25, 1.5, 2].includes(rate)) return;
      state.podcastPlaybackRate = rate;
      try { localStorage.setItem('radio.podcast.playbackRate', String(rate)); } catch (e) { /* quota or private mode */ }
      if (state.mediaMode === 'podcast') audio.playbackRate = rate;
      updateMediaSessionPosition();
      scheduleCloudPush();
    });
  }

  if (el.eqPresets) {
    el.eqPresets.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-eq]');
      if (!btn) return;
      setEqPreset(btn.dataset.eq, false);
    });
  }

  el.sheetShare.addEventListener('click', shareCurrentStation);
  el.sheetLocate.addEventListener('click', () => {
    closeNowPlayingSheet();
    if (state.mediaMode === 'podcast' && window.OMNIRA_PODCASTS) {
      window.OMNIRA_PODCASTS.revealCurrentPodcast();
    } else {
      revealCurrent();
    }
  });

  if (el.btnSettingsCustom) {
    el.btnSettingsCustom.addEventListener('click', () => {
      if (!window.bootstrap || !el.customModal) return;
      const modal = window.bootstrap.Modal.getOrCreateInstance(el.customModal);
      const settingsOc = el.settingsPanel ? window.bootstrap.Offcanvas.getInstance(el.settingsPanel) : null;
      if (settingsOc && el.settingsPanel.classList.contains('show')) {
        el.settingsPanel.addEventListener('hidden.bs.offcanvas', () => modal.show(), { once: true });
        settingsOc.hide();
      } else {
        modal.show();
      }
    });
  }
  if (el.btnAdAccept) {
    el.btnAdAccept.addEventListener('click', () => applyAdConsentChoice('personalized'));
  }
  if (el.btnAdEssential) {
    el.btnAdEssential.addEventListener('click', () => applyAdConsentChoice('essential'));
  }
  if (el.btnAdManage) {
    el.btnAdManage.addEventListener('click', () => {
      if (!window.OMNIRA_AD_ENGINE || !window.OMNIRA_AD_ENGINE.isConfigured()) return;
      if (el.adConsentBanner) el.adConsentBanner.classList.remove('d-none');
    });
  }
  if (el.btnExportBackup) {
    el.btnExportBackup.addEventListener('click', exportLibraryBackup);
  }
  if (el.btnImportBackup && el.importBackupFile) {
    el.btnImportBackup.addEventListener('click', () => el.importBackupFile.click());
    el.importBackupFile.addEventListener('change', () => {
      const file = el.importBackupFile.files && el.importBackupFile.files[0];
      if (file) importLibraryBackup(file);
      el.importBackupFile.value = '';
    });
  }
  el.btnSaveCustom.addEventListener('click', saveCustomStation);
  [el.customName, el.customUrl, el.customCountry, el.customGenre].forEach((inp) => {
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveCustomStation(); });
  });

  function toggleMuteState() {
    state.muted = !state.muted;
    store.set(KEYS.muted, state.muted);
    applyVolume();
  }

  function setVolumeFromInput(sliderEl) {
    state.volume = Math.min(100, Math.max(0, parseInt(sliderEl.value, 10) || 0));
    if (state.muted && state.volume > 0) { state.muted = false; store.set(KEYS.muted, false); }
    store.set(KEYS.volume, state.volume);
    applyVolume();
  }

  el.mute.addEventListener('click', toggleMuteState);
  el.volume.addEventListener('input', () => setVolumeFromInput(el.volume));
  if (el.sheetMute) el.sheetMute.addEventListener('click', toggleMuteState);
  if (el.sheetVolume) el.sheetVolume.addEventListener('input', () => setVolumeFromInput(el.sheetVolume));

  if (el.settingPodcastAutoplay) {
    el.settingPodcastAutoplay.addEventListener('change', () => {
      state.podcastAutoPlayNext = !!el.settingPodcastAutoplay.checked;
      if (!store.set(KEYS.podcastAutoPlay, state.podcastAutoPlayNext)) showStorageWarning();
      showToast(tr(state.podcastAutoPlayNext ? 'nowPlaying.autoPlayOn' : 'nowPlaying.autoPlayOff'));
      scheduleCloudPush();
    });
  }
  if (el.sheetAddQueue) el.sheetAddQueue.addEventListener('click', addCurrentToQueue);
  if (el.btnClearQueue) el.btnClearQueue.addEventListener('click', clearPlayQueue);
  if (el.sheetCollect) {
    el.sheetCollect.addEventListener('click', () => {
      if (state.current) openAssignCollectionModal(state.current.id);
    });
  }
  if (el.collectionsList) {
    el.collectionsList.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-collection-id]');
      if (!btn) return;
      state.activeCollectionId = btn.dataset.collectionId || '';
      renderList();
    });
  }
  if (el.btnNewCollection) el.btnNewCollection.addEventListener('click', () => openCollectionModal(''));
  if (el.btnRenameCollection) el.btnRenameCollection.addEventListener('click', () => openCollectionModal(state.activeCollectionId));
  if (el.btnDeleteCollection) el.btnDeleteCollection.addEventListener('click', deleteActiveCollection);
  if (el.btnPlayCollection) el.btnPlayCollection.addEventListener('click', playActiveCollection);
  if (el.btnSaveCollection) el.btnSaveCollection.addEventListener('click', saveCollectionFromModal);
  if (el.collectionNameInput) {
    el.collectionNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveCollectionFromModal(); }
    });
  }
  if (el.btnAssignCreateCollection && el.assignCollectionQuickName) {
    const createQuick = () => {
      const created = createCollectionRecord(el.assignCollectionQuickName.value);
      if (!created) { el.assignCollectionQuickName.focus(); return; }
      if (state.assignStationId && state.byId.has(state.assignStationId)) {
        toggleStationInCollection(created.id, state.assignStationId);
      }
      el.assignCollectionQuickName.value = '';
      renderAssignCollectionList();
    };
    el.btnAssignCreateCollection.addEventListener('click', createQuick);
    el.assignCollectionQuickName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); createQuick(); }
    });
  }
  if (el.btnSettingsShortcuts) {
    el.btnSettingsShortcuts.addEventListener('click', () => openModalSafely(el.shortcutsModal));
  }
  if (el.btnOpenShortcuts) {
    el.btnOpenShortcuts.addEventListener('click', () => openModalSafely(el.shortcutsModal));
  }

  /* Raccourcis clavier (ordinateur) */
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const target = e.target;
    if (target instanceof Element && target.closest(
      'input, textarea, select, button, a, [role="button"], [role="tab"], [contenteditable="true"], [data-bs-toggle]'
    )) return;
    if (document.querySelector('.modal.show, .offcanvas.show')) return;
    if (e.key === '/') {
      e.preventDefault();
      el.search.focus();
    } else if (e.key === '?') {
      e.preventDefault();
      openModalSafely(el.shortcutsModal);
    } else if (e.key.toLowerCase() === 'v' && hasActiveMedia()) {
      e.preventDefault();
      toggleAmbientVisualizer();
    } else if ((e.key === ' ' || e.key.toLowerCase() === 'k') && hasActiveMedia()) {
      e.preventDefault();
      togglePlay();
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      state.muted = !state.muted;
      store.set(KEYS.muted, state.muted);
      applyVolume();
    } else if (e.key.toLowerCase() === 'f' && hasActiveMedia()) {
      e.preventDefault();
      if (state.mediaMode === 'podcast' && state.podcast && window.OMNIRA_PODCASTS) {
        window.OMNIRA_PODCASTS.toggleFavorite(state.podcast.id);
      } else if (state.current) {
        toggleFavorite(state.current.id);
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (state.mediaMode === 'podcast' && !canStepQueue(-1)) seekBy(-15);
      else stepPrevNext(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (state.mediaMode === 'podcast' && !canStepQueue(1)) seekBy(30);
      else stepPrevNext(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.volume = Math.min(100, state.volume + 5);
      state.muted = false;
      store.set(KEYS.volume, state.volume);
      store.set(KEYS.muted, false);
      applyVolume();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.volume = Math.max(0, state.volume - 5);
      store.set(KEYS.volume, state.volume);
      applyVolume();
    }
  });

  /* ---------- Publicité Google AdSense & Consentement ---------- */
  function isValidConsentChoice(choice) {
    return choice === 'personalized' || choice === 'essential';
  }

  function hasVerifiedAdConsent() {
    return isValidConsentChoice(store.get(KEYS.adConsent, null));
  }

  function injectAdContainer(placeholderEl) {
    if (!placeholderEl) return false;
    if (!window.OMNIRA_AD_ENGINE || !window.OMNIRA_AD_ENGINE.isConfigured()) return false;
    if (!hasVerifiedAdConsent()) return false;
    if (placeholderEl.querySelector('.ad-slot-box')) return true;

    const label = document.createElement('div');
    label.className = 'ad-slot-label';
    label.setAttribute('data-i18n', 'ads.label');
    label.textContent = tr('ads.label');

    const box = document.createElement('div');
    box.className = 'ad-slot-box';

    placeholderEl.replaceChildren(label, box);
    return true;
  }

  function injectVerifiedAdContainers() {
    if (!hasVerifiedAdConsent()) return;
    injectAdContainer(el.adHome);
    injectAdContainer(el.adCatalog);
  }

  function paintAdConsentStatus() {
    if (!el.adConsentStatus) return;
    const saved = store.get(KEYS.adConsent, null);
    if (saved === 'personalized') el.adConsentStatus.textContent = tr('ads.settings.statusGranted');
    else if (saved === 'essential') el.adConsentStatus.textContent = tr('ads.settings.statusEssential');
    else el.adConsentStatus.textContent = tr('ads.settings.statusUnset');
  }

  function applyAdConsentChoice(choice) {
    if (!isValidConsentChoice(choice)) return;
    if (!store.set(KEYS.adConsent, choice)) showStorageWarning();
    if (el.adConsentBanner) el.adConsentBanner.classList.add('d-none');
    paintAdConsentStatus();
    if (window.OMNIRA_AD_ENGINE && window.OMNIRA_AD_ENGINE.isConfigured() && hasVerifiedAdConsent()) {
      injectVerifiedAdContainers();
      window.OMNIRA_AD_ENGINE.applyConsent(choice, { home: el.adHome, catalog: el.adCatalog });
    }
  }

  function initAds() {
    const engine = window.OMNIRA_AD_ENGINE;
    if (!engine || !engine.isConfigured()) return;
    if (el.adPrivacySettings) el.adPrivacySettings.classList.remove('d-none');
    paintAdConsentStatus();
    if (hasVerifiedAdConsent()) {
      const saved = store.get(KEYS.adConsent, null);
      injectVerifiedAdContainers();
      engine.applyConsent(saved, { home: el.adHome, catalog: el.adCatalog });
    } else if (el.adConsentBanner) {
      el.adConsentBanner.classList.remove('d-none');
    }
  }

  /* ---------- Initialisation ---------- */
  async function loadCachedWorldResource({ cacheKey, ttlMs, prop, endpoint, extract, onReady }) {
    const cached = store.get(cacheKey, null);
    if (cached && cached[prop] && (Date.now() - Number(cached.ts || 0)) < ttlMs) {
      onReady(cached[prop]);
      return;
    }
    try {
      const res = await fetch(endpoint, { headers: { Accept: 'application/json' } });
      const body = await res.json().catch(() => null);
      const value = res.ok && body ? extract(body) : null;
      if (value) {
        store.set(cacheKey, { ts: Date.now(), [prop]: value });
        onReady(value);
      }
    } catch (e) { /* annuaire mondial facultatif hors ligne */ }
  }

  async function loadWorldBootstrap() {
    await Promise.all([
      loadCachedWorldResource({
        cacheKey: KEYS.worldCountriesCache,
        ttlMs: WORLD_COUNTRIES_TTL_MS,
        prop: 'countries',
        endpoint: '/api/stations?mode=countries',
        extract: (body) => (Array.isArray(body.countries) ? body.countries : null),
        onReady: (countries) => {
          state.worldCountries = countries;
          fillCountrySelect();
          syncFilterControls();
          if (state.view === 'home') renderCategories();
        }
      }),
      loadCachedWorldResource({
        cacheKey: KEYS.worldStatsCache,
        ttlMs: WORLD_STATS_TTL_MS,
        prop: 'stats',
        endpoint: '/api/stations?mode=stats',
        extract: (body) => (body.stations > 0 ? body : null),
        onReady: (stats) => {
          state.worldStats = stats;
          if (state.view === 'home') renderHero();
          else if (state.view === 'radios') updateCatalogCount(catalogItems());
        }
      })
    ]);
  }

  async function resolveLinkedWorldStation(linkedId) {
    if (!linkedId || !linkedId.startsWith('rb:')) return;
    try {
      const res = await fetch('/api/stations?mode=byuuid&uuid=' + encodeURIComponent(linkedId.slice(3)), {
        headers: { Accept: 'application/json' }
      });
      const body = await res.json().catch(() => null);
      if (res.ok && body && body.station) {
        registerWorldStationsInMap([body.station]);
        const st = state.byId.get(body.station.id);
        if (st) selectStation(st.id, false);
      }
    } catch (e) { /* station partagée introuvable */ }
  }

  function init() {
    try {
      localStorage.removeItem('radio.weatherLocation');
      localStorage.removeItem('radio.weatherCache');
    } catch (e) { /* storage unavailable */ }
    I18N.init();
    I18N.applyTo(document);
    I18N.onChange(refreshLanguage);
    const savedTheme = store.get(KEYS.theme, 'auto');
    state.theme = savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'auto';
    applyTheme();
    initMediaSession();

    const savedCustom = store.get(KEYS.custom, []);
    state.customStations = Array.isArray(savedCustom) ? savedCustom.filter((r) => normalizeStation(r)) : [];
    const savedWorld = store.get(KEYS.worldSaved, []);
    state.worldSaved = Array.isArray(savedWorld) ? savedWorld.filter((r) => normalizeStation(r)) : [];
    const savedWorldCache = store.get(KEYS.worldLastCache, []);
    state.worldLastCache = Array.isArray(savedWorldCache) ? savedWorldCache.filter((r) => normalizeStation(r)) : [];
    state.autoFailover = store.get(KEYS.autoFailover, true) !== false;
    state.dataSaver = store.get(KEYS.dataSaver, false) === true;
    state.podcastAutoPlayNext = store.get(KEYS.podcastAutoPlay, true) !== false;
    const savedCollections = store.get(KEYS.collections, []);
    state.collections = Array.isArray(savedCollections)
      ? savedCollections.map(normalizeCollection).filter(Boolean).slice(0, MAX_COLLECTIONS)
      : [];
    if (el.settingAutoFailover) el.settingAutoFailover.checked = state.autoFailover;
    if (el.settingDataSaver) el.settingDataSaver.checked = state.dataSaver;
    if (el.settingPodcastAutoplay) el.settingPodcastAutoplay.checked = state.podcastAutoPlayNext;
    rebuildCatalog();

    const favs = store.get(KEYS.favorites, []);
    state.favorites = new Set((Array.isArray(favs) ? favs : []).filter((id) => typeof id === 'string' && id && id.length <= 120));
    if (!store.available()) showStorageWarning();
    const hist = store.get(KEYS.history, []);
    state.history = (Array.isArray(hist) ? hist : []).filter((id) => typeof id === 'string').slice(0, HISTORY_MAX);
    const vol = Number(store.get(KEYS.volume, 80));
    state.volume = Number.isFinite(vol) ? Math.min(100, Math.max(0, Math.round(vol))) : 80;
    state.muted = store.get(KEYS.muted, false) === true;
    applyVolume();

    try {
      const savedPodcastRate = Number(localStorage.getItem('radio.podcast.playbackRate'));
      if ([1, 1.25, 1.5, 2].includes(savedPodcastRate)) state.podcastPlaybackRate = savedPodcastRate;
    } catch (e) { /* local storage unavailable */ }
    if (el.podcastSpeedSelect) el.podcastSpeedSelect.value = String(state.podcastPlaybackRate);

    const savedSort = store.get(KEYS.sort, 'popular');
    state.sort = savedSort === 'alpha' || savedSort === 'recent' ? savedSort : 'popular';
    if (el.sortSelect) el.sortSelect.value = state.sort;

    if (window.OMNIRA_PODCASTS) {
      window.OMNIRA_PODCASTS.init({
        playPodcastEpisode,
        enqueuePodcastEpisode: addPodcastEpisodeToQueue,
        toggleCurrent: togglePlay,
        showToast,
        onStorageError: showStorageWarning,
        goToPodcasts: () => goTo('podcasts'),
        clearGlobalSearch: () => {
          state.filters.query = '';
          el.search.value = '';
          el.clearSearch.classList.add('d-none');
        },
        onPodcastFavoriteChanged: () => paintPlayerFav(),
        onSyncChange: scheduleCloudPush
      });
    }

    state.localCountryCode = detectLocalCountryCode();
    applyView(viewFromHash(), false);
    resolveEdgeCountryCode().then((edgeCountryCode) => {
      const countryCode = edgeCountryCode || state.localCountryCode;
      state.localCountryCode = countryCode;
      if (!countryCode) {
        if (el.homeLocal) el.homeLocal.classList.add('d-none');
        return;
      }
      loadLocalStations(countryCode);
    });
    loadWorldBootstrap();
    const savedEqPreset = store.get(KEYS.eqPreset, 'flat');
    state.eqPreset = typeof savedEqPreset === 'string' && EQ_PRESETS[savedEqPreset] ? savedEqPreset : 'flat';
    setStatus('idle');
    updateLanguageControls();
    updateSleepUi();
    updateEqUi();
    initAds();

    const params = new URLSearchParams(location.search);
    const linkedId = params.get('station');
    const last = store.get(KEYS.last, null);
    if (linkedId && state.byId.has(linkedId)) {
      selectStation(linkedId, false);
    } else if (linkedId && linkedId.startsWith('rb:')) {
      resolveLinkedWorldStation(linkedId);
    } else if (typeof last === 'string' && state.byId.has(last)) {
      selectStation(last, false);
    }

    const syncPlayerHeight = () =>
      document.documentElement.style.setProperty('--player-h', el.player.offsetHeight + 'px');
    syncPlayerHeight();
    if ('ResizeObserver' in window) new ResizeObserver(syncPlayerHeight).observe(el.player);

    const savedVizMode = store.get(KEYS.visualizerMode, 'aurora');
    state.visualizerMode = VALID_VISUALIZER_MODES.has(savedVizMode) ? savedVizMode : 'aurora';

    initAiMoodMix();
    initAmbientVisualizer();
    initCloudSyncIntegration();

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js').catch(() => { /* PWA facultative */ });
      });
    }
  }

  /* ---------- AI Mood Mix ---------- */
  function buildAiCandidates() {
    const candidates = [];
    const seen = new Set();

    const addStation = (st) => {
      if (!st || !st.id || seen.has(`radio:${st.id}`)) return;
      seen.add(`radio:${st.id}`);
      candidates.push({
        id: st.id,
        kind: 'radio',
        name: st.name,
        description: [formatStationCountry(st), shown(st.genre)].filter(Boolean).join(' · '),
        genre: st.genre === UNSPECIFIED ? '' : String(st.genre || ''),
        language: st.language === UNSPECIFIED ? '' : String(st.language || ''),
        country: st.country === UNSPECIFIED ? '' : String(st.country || '')
      });
    };

    // Prioritize favorites and recent stations, then diverse catalog entries
    state.favorites.forEach((id) => addStation(state.byId.get(id)));
    state.history.slice(0, 12).forEach((id) => addStation(state.byId.get(id)));
    const catalogStations = [...state.stations].sort((a, b) => (b.votes || 0) - (a.votes || 0));
    for (const st of catalogStations) {
      if (candidates.length >= 56) break;
      addStation(st);
    }

    if (window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.getCatalogSummary === 'function') {
      const podList = window.OMNIRA_PODCASTS.getCatalogSummary();
      for (const pod of podList) {
        if (candidates.length >= 80) break;
        const podName = pod && (pod.title || pod.name);
        if (!pod || !pod.id || !podName || seen.has(`podcast:${pod.id}`)) continue;
        seen.add(`podcast:${pod.id}`);
        candidates.push({
          id: pod.id,
          kind: 'podcast',
          name: podName,
          description: pod.author || pod.description || pod.category || '',
          genre: pod.category || pod.genre || '',
          language: pod.language || '',
          country: ''
        });
      }
    }

    return candidates.slice(0, 80);
  }

  function resolveAiMixItemTitle(item) {
    if (!item) return '';
    if (item.kind === 'radio') {
      const st = state.byId.get(item.id);
      return st ? st.name : (item.title || item.id);
    }
    if (window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.getSourceById === 'function') {
      const pod = window.OMNIRA_PODCASTS.getSourceById(item.id);
      if (pod && pod.title) return pod.title;
    }
    return item.title || item.id;
  }

  function makeAiMixArt(item) {
    const wrap = document.createElement('div');
    wrap.className = 'ai-mix-card-art';
    let imageUrl = '';
    if (item.kind === 'radio') {
      const st = state.byId.get(item.id);
      imageUrl = st ? resolveLogoUrl(st.logoUrl) : '';
    } else if (window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.getSourceById === 'function') {
      const pod = window.OMNIRA_PODCASTS.getSourceById(item.id);
      imageUrl = pod ? resolveLogoUrl(pod.imageUrl) : '';
    }
    const fallbackIcon = item.kind === 'podcast' ? 'bi-headphones' : 'bi-broadcast';
    if (imageUrl) {
      const img = document.createElement('img');
      img.src = imageUrl;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => { wrap.replaceChildren(icon(fallbackIcon)); }, { once: true });
      wrap.appendChild(img);
    } else {
      wrap.appendChild(icon(fallbackIcon));
    }
    return wrap;
  }

  function playAiMixItem(item) {
    if (!item) return;
    if (item.kind === 'podcast' && window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.openPodcast === 'function') {
      goTo('podcasts');
      window.OMNIRA_PODCASTS.openPodcast(item.id);
      return;
    }
    if (state.byId.has(item.id)) {
      selectStation(item.id, true);
    }
  }

  const LOCAL_MOOD_RULES = {
    focus: /ambient|lo-?fi|chill|classical|classique|instrumental|jazz|science|tech|design|minimal|drone/i,
    relax: /relax|chill|downtempo|lounge|acoustic|classical|classique|jazz|soul|culture|mellow|easy/i,
    energy: /\bpop\b|\brock\b|electro|dance|hip-?hop|\brap\b|funk|hits|top|workout|club|indie|house|techno/i,
    night: /ambient|night|drone|jazz|sleep|chill|synthwave|lounge|soul|deep|late/i,
    news: /news|actualit|culture|society|history|business|talk|journal|debate|public|world|info/i,
    discover: /eclectic|world|monde|culture|science|design|indie|discovery|folk|traditional|jazz/i
  };

  function buildLocalMoodFallbackMix({ moodPreset, moodText, candidates }) {
    const list = Array.isArray(candidates) ? candidates : [];
    if (!list.length) return null;
    const mood = LOCAL_MOOD_RULES[moodPreset] ? moodPreset : 'discover';
    const moodRe = LOCAL_MOOD_RULES[mood];
    const queryTokens = normalize(moodText || '').split(/\s+/).filter((t) => t.length >= 2);
    const seed = new Date().getMinutes() + new Date().getHours() * 7;

    const scored = list.map((cand, i) => {
      const hay = normalize([cand.name, cand.genre, cand.description, cand.country, cand.language].join(' '));
      let score = 0;
      if (moodRe && moodRe.test(hay)) score += 35;
      queryTokens.forEach((tok) => { if (hay.includes(tok)) score += 28; });
      if (cand.kind === 'radio' && state.favorites.has(cand.id)) score += 16;
      if (cand.kind === 'podcast' && window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.isFavorite(cand.id)) score += 16;
      if (cand.kind === 'radio') {
        const st = state.byId.get(cand.id);
        if (st && st.votes) score += Math.min(12, Math.log10(1 + st.votes) * 4);
      }
      score += ((i * 13 + seed) % 9);
      return { cand, score };
    }).sort((a, b) => b.score - a.score);

    const radios = scored.filter((x) => x.cand.kind === 'radio').slice(0, 4).map((x) => x.cand);
    const podcasts = scored.filter((x) => x.cand.kind === 'podcast').slice(0, 2).map((x) => x.cand);
    const picks = [...radios, ...podcasts].slice(0, 6);
    if (!picks.length) return null;

    const titleText = moodText && moodText.trim()
      ? moodText.trim()
      : tr('aiMix.fallbackTitle.' + mood);

    return {
      mixTitle: titleText,
      mixSummary: tr('aiMix.fallbackSummary'),
      isFallback: true,
      items: picks.map((c) => ({
        id: c.id,
        kind: c.kind,
        title: c.name,
        reason: c.genre || c.country || ''
      }))
    };
  }

  function renderAiMix(mix) {
    const output = $('ai-mix-output');
    const titleEl = $('ai-mix-title');
    const summaryEl = $('ai-mix-summary');
    const fallbackNoteEl = $('ai-mix-fallback-note');
    const resultsEl = $('ai-mix-results');
    const playAllBtn = $('btn-ai-mix-play');
    const errEl = $('ai-mix-error');
    if (!output || !titleEl || !summaryEl || !resultsEl || !playAllBtn || !errEl) return;

    const items = mix && Array.isArray(mix.items) ? mix.items : [];
    if (!items.length) {
      output.classList.add('d-none');
      playAllBtn.classList.add('d-none');
      errEl.textContent = tr('aiMix.empty');
      errEl.classList.remove('d-none');
      return;
    }

    errEl.classList.add('d-none');
    titleEl.textContent = mix.mixTitle || mix.title || tr('aiMix.title');
    summaryEl.textContent = mix.mixSummary || mix.summary || '';
    if (fallbackNoteEl) {
      const noteText = mix.customNote || (mix.isFallback ? tr('aiMix.fallbackNote') : '');
      fallbackNoteEl.textContent = noteText;
      fallbackNoteEl.classList.toggle('d-none', !noteText);
    }

    const cards = items.map((item) => {
      const col = document.createElement('div');
      col.className = 'col';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-mix-card';
      btn.addEventListener('click', () => playAiMixItem(item));

      const body = document.createElement('div');
      body.className = 'min-w-0 flex-grow-1';

      const displayTitle = resolveAiMixItemTitle(item);
      const title = document.createElement('div');
      title.className = 'fw-semibold small text-truncate';
      title.textContent = displayTitle;

      const meta = document.createElement('div');
      meta.className = 'small text-muted-ui text-truncate';
      const kindLabel = tr(item.kind === 'podcast' ? 'aiMix.kindPodcast' : 'aiMix.kindRadio');
      meta.textContent = item.reason ? `${kindLabel} · ${item.reason}` : kindLabel;

      body.append(title, meta);

      const actionWrap = document.createElement('span');
      actionWrap.className = 'ai-mix-card-action';
      actionWrap.setAttribute('aria-hidden', 'true');
      actionWrap.appendChild(icon(item.kind === 'podcast' ? 'bi-chevron-right' : 'bi-play-fill'));
      btn.setAttribute('aria-label', `${displayTitle} — ${tr(item.kind === 'podcast' ? 'aiMix.openPodcast' : 'aiMix.playItem')}`);

      btn.append(makeAiMixArt(item), body, actionWrap);
      col.appendChild(btn);
      return col;
    });

    resultsEl.replaceChildren(...cards);
    output.classList.remove('d-none');
    playAllBtn.classList.remove('d-none');
  }

  function initAiMoodMix() {
    const presetGroup = $('ai-mood-presets');
    const form = $('ai-mix-form');
    const input = $('ai-mood-input');
    const submitBtn = $('btn-ai-mix-generate');
    const loadingEl = $('ai-mix-loading');
    const errEl = $('ai-mix-error');
    const outputEl = $('ai-mix-output');
    const playAllBtn = $('btn-ai-mix-play');
    if (!presetGroup || !form || !submitBtn || !loadingEl || !errEl || !outputEl) return;

    const setActiveMood = (mood) => {
      state.aiMixMood = mood;
      presetGroup.querySelectorAll('button[data-mood]').forEach((b) => {
        const active = b.dataset.mood === mood;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    };

    presetGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mood]');
      if (!btn) return;
      setActiveMood(btn.dataset.mood);
    });

    if (playAllBtn) {
      playAllBtn.addEventListener('click', () => {
        if (state.aiMix && Array.isArray(state.aiMix.items) && state.aiMix.items.length > 0) {
          const queueEntries = state.aiMix.items.map((item, idx) => ({
            uid: `q-aimix-${idx}-${item.id}`,
            kind: item.kind === 'podcast' ? 'podcast' : 'radio',
            id: item.id,
            title: resolveAiMixItemTitle(item),
            subtitle: item.reason || ''
          }));
          enqueueQueueItems(queueEntries, { replace: true, playIndex: 0, playNow: true });
        }
      });
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const candidates = buildAiCandidates();
      if (!candidates.length) {
        errEl.textContent = tr('aiMix.empty');
        errEl.classList.remove('d-none');
        return;
      }

      const recentStations = state.history.slice(0, 6).map((id) => state.byId.get(id)?.name).filter(Boolean);
      const recentPods = (window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.getRecentEpisodeTitles === 'function')
        ? window.OMNIRA_PODCASTS.getRecentEpisodeTitles().slice(0, 4)
        : [];
      const favStations = [...state.favorites].slice(0, 8).map((id) => state.byId.get(id)?.name).filter(Boolean);
      const favPods = (window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.getFavoriteTitles === 'function')
        ? window.OMNIRA_PODCASTS.getFavoriteTitles().slice(0, 6)
        : [];
      const moodText = input ? input.value.trim().slice(0, 160) : '';

      submitBtn.disabled = true;
      errEl.classList.add('d-none');
      outputEl.classList.add('d-none');
      if (playAllBtn) playAllBtn.classList.add('d-none');
      loadingEl.classList.remove('d-none');

      const applyFallback = (customNote = '') => {
        const localMix = buildLocalMoodFallbackMix({ moodPreset: state.aiMixMood, moodText, candidates });
        if (localMix) {
          if (customNote) localMix.customNote = customNote;
          state.aiMix = localMix;
          renderAiMix(localMix);
          return true;
        }
        return false;
      };

      try {
        const headers = { 'Content-Type': 'application/json' };
        const byokKey = getActiveByokKey();
        if (byokKey && window.OMNIRA_CLOUD_SYNC && typeof window.OMNIRA_CLOUD_SYNC.isGoogleSignedIn === 'function'
          && window.OMNIRA_CLOUD_SYNC.isGoogleSignedIn()) {
          const idToken = await window.OMNIRA_CLOUD_SYNC.getIdToken();
          if (idToken) {
            headers.Authorization = `Bearer ${idToken}`;
            headers['X-Gemini-Api-Key'] = byokKey;
          }
        }

        const res = await fetch('/api/ai/recommendations', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            moodPreset: state.aiMixMood,
            moodText,
            language: loc(),
            recentHistory: [...recentStations, ...recentPods].slice(0, 10),
            favorites: [...favStations, ...favPods].slice(0, 12),
            candidates
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          let customNote = '';
          if (data && data.error === 'byok_key_invalid') {
            customNote = tr('aiMix.byokInvalidNote');
            showToast(tr('byok.errorInvalid'));
          } else if (data && data.error === 'google_auth_required') {
            customNote = tr('aiMix.byokAuthNote');
          }
          if (!applyFallback(customNote)) {
            errEl.textContent = tr(res.status === 429 ? 'aiMix.errorRateLimited' : 'aiMix.errorGeneric');
            errEl.classList.remove('d-none');
          }
          return;
        }
        state.aiMix = data;
        renderAiMix(data);
      } catch (err) {
        if (!applyFallback()) {
          errEl.textContent = tr('aiMix.errorGeneric');
          errEl.classList.remove('d-none');
        }
      } finally {
        submitBtn.disabled = false;
        loadingEl.classList.add('d-none');
      }
    });

    const manageBtn = $('btn-ai-mix-byok-manage');
    if (manageBtn) {
      manageBtn.addEventListener('click', () => {
        if (el.settingsPanel && window.bootstrap && window.bootstrap.Offcanvas) {
          const instance = window.bootstrap.Offcanvas.getOrCreateInstance(el.settingsPanel);
          const onShown = () => {
            const signedIn = isGoogleCloudSignedIn();
            const target = signedIn ? $('cloud-byok-input') : $('btn-cloud-signin');
            if (target) target.focus({ preventScroll: false });
          };
          el.settingsPanel.addEventListener('shown.bs.offcanvas', onShown, { once: true });
          instance.show();
        }
      });
    }
    paintByokUi();
  }

  /* ---------- Ambient Visualizer (3 Modes + Live Track Info & Controls) ---------- */
  const VALID_VISUALIZER_MODES = new Set(['aurora', 'waves', 'bars']);
  let visualizerAnimId = null;
  let visualizerResizeObserver = null;
  let visualizerActive = false;
  let audioAnalyser = null;
  let audioAnalyserConnectedPreamp = null;
  const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function isVisualizerLiveAudio() {
    if (!audioAnalyser || !eqPreamp || eqAttachedEl !== audio || !state.wantPlay) return false;
    const activeUrl = state.mediaMode === 'podcast'
      ? (state.episode ? state.episode.audioUrl : '')
      : (audio.getAttribute('src') || (state.current ? state.current.streamUrl : ''));
    return eqCorsEnabled || isSameOriginOrBlob(activeUrl);
  }

  function ensureVisualizerAnalyser() {
    if (!supportsWebAudioEq() || !eqCtx || !eqPreamp) return false;
    try {
      if (!audioAnalyser || audioAnalyser.context !== eqCtx) {
        audioAnalyser = eqCtx.createAnalyser();
        audioAnalyser.fftSize = 128;
        audioAnalyser.smoothingTimeConstant = 0.82;
        audioAnalyserConnectedPreamp = null;
      }
      if (audioAnalyserConnectedPreamp !== eqPreamp) {
        eqPreamp.connect(audioAnalyser);
        audioAnalyserConnectedPreamp = eqPreamp;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function syncVisualizerMeta() {
    const artEl = $('visualizer-art');
    const titleEl = $('visualizer-title');
    const subtitleEl = $('visualizer-subtitle');
    if (!artEl || !titleEl || !subtitleEl) return;

    if (state.mediaMode === 'podcast' && state.podcast && state.episode) {
      const pod = state.podcast;
      const ep = state.episode;
      titleEl.textContent = ep.title;
      subtitleEl.textContent = [pod.title, pod.author && pod.author !== pod.title ? pod.author : ''].filter(Boolean).join(' · ');
      const logo = makePodcastArtworkLogo(ep.imageUrl || pod.imageUrl);
      artEl.replaceChildren(...logo.childNodes);
      return;
    }

    if (state.current) {
      titleEl.textContent = state.current.name;
      const currentTrack = state.nowPlayingForId === state.current.id ? state.nowPlayingTrack : '';
      const currentArtist = state.nowPlayingForId === state.current.id ? state.nowPlayingArtist : '';
      const trackLine = [currentArtist, currentTrack].filter(Boolean).join(' — ');
      subtitleEl.textContent = trackLine || [formatStationCountry(state.current), shown(state.current.genre)].filter(Boolean).join(' · ');
      const logo = makeLogo(state.current, false);
      artEl.replaceChildren(...logo.childNodes);
      return;
    }

    titleEl.textContent = tr('visualizer.title');
    subtitleEl.textContent = tr('visualizer.subtitle');
    artEl.replaceChildren(icon('bi-broadcast'));
  }

  function syncVisualizerControls() {
    const playBtn = $('viz-play');
    const prevBtn = $('viz-prev');
    const nextBtn = $('viz-next');
    const isPod = state.mediaMode === 'podcast';
    const hasItem = hasActiveMedia();
    const hasCustomQueue = state.playQueue.length > 0 && state.playQueueIndex >= 0;

    if (playBtn) {
      playBtn.replaceChildren(icon(state.wantPlay ? 'bi-pause-fill' : 'bi-play-fill'));
      playBtn.setAttribute('aria-label', tr(state.wantPlay ? 'player.pause' : 'player.play'));
      playBtn.disabled = !hasItem;
    }
    const canPrev = hasCustomQueue
      ? canStepQueue(-1)
      : (isPod ? (!!window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.canStepEpisode(-1)) : state.stations.length > 1);
    const canNext = hasCustomQueue
      ? canStepQueue(1)
      : (isPod ? (!!window.OMNIRA_PODCASTS && window.OMNIRA_PODCASTS.canStepEpisode(1)) : state.stations.length > 1);
    if (prevBtn) {
      prevBtn.disabled = !canPrev;
      prevBtn.setAttribute('aria-label', tr(isPod && !hasCustomQueue ? 'podcasts.prevEpisode' : 'player.prev'));
    }
    if (nextBtn) {
      nextBtn.disabled = !canNext;
      nextBtn.setAttribute('aria-label', tr(isPod && !hasCustomQueue ? 'podcasts.nextEpisode' : 'player.next'));
    }
    updateVisualizerCaption();
  }

  function updateVisualizerCaption() {
    const cap = $('visualizer-mode-caption');
    if (!cap) return;
    if (reducedMotionQuery && reducedMotionQuery.matches) {
      cap.textContent = tr('visualizer.reducedMotion');
    } else if (isVisualizerLiveAudio()) {
      cap.textContent = tr('visualizer.liveAudio');
    } else {
      cap.textContent = tr('visualizer.ambientMotion');
    }
  }

  function updateVisualizerUi() {
    const modesGroup = $('visualizer-modes');
    if (modesGroup) {
      modesGroup.querySelectorAll('button[data-viz-mode]').forEach((btn) => {
        const active = btn.dataset.vizMode === state.visualizerMode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }
    syncVisualizerMeta();
    syncVisualizerControls();
  }

  function setVisualizerMode(mode) {
    if (!VALID_VISUALIZER_MODES.has(mode)) return;
    state.visualizerMode = mode;
    store.set(KEYS.visualizerMode, mode);
    updateVisualizerUi();
    scheduleCloudPush();
  }

  function sizeVisualizerCanvas(canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(window.innerWidth));
    const height = Math.max(1, Math.floor(window.innerHeight));
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }
    return { width, height, dpr };
  }

  function drawAmbientFrame(ctx, canvas, bins, timeSec, energy) {
    const { width, height, dpr } = sizeVisualizerCanvas(canvas);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, '#070a0f');
    bgGrad.addColorStop(1, '#0d1422');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    if (state.visualizerMode === 'aurora') {
      const orbs = [
        { cx: width * (0.28 + Math.sin(timeSec * 0.24) * 0.14), cy: height * (0.38 + Math.cos(timeSec * 0.18) * 0.1), r: Math.max(width, height) * (0.34 + energy * 0.12), c: 'rgba(56, 189, 248, 0.34)' },
        { cx: width * (0.72 + Math.cos(timeSec * 0.21) * 0.14), cy: height * (0.48 + Math.sin(timeSec * 0.26) * 0.12), r: Math.max(width, height) * (0.32 + energy * 0.14), c: 'rgba(99, 102, 241, 0.32)' },
        { cx: width * (0.5 + Math.sin(timeSec * 0.15) * 0.18), cy: height * (0.64 + Math.cos(timeSec * 0.22) * 0.08), r: Math.max(width, height) * (0.28 + energy * 0.1), c: 'rgba(45, 212, 191, 0.24)' }
      ];
      ctx.globalCompositeOperation = 'screen';
      orbs.forEach((o) => {
        const g = ctx.createRadialGradient(o.cx, o.cy, 0, o.cx, o.cy, o.r);
        g.addColorStop(0, o.c);
        g.addColorStop(1, 'rgba(7, 10, 15, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(o.cx, o.cy, o.r, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalCompositeOperation = 'source-over';
      return;
    }

    if (state.visualizerMode === 'waves') {
      const layers = [
        { amp: 28 + energy * 48, freq: 0.006, speed: 0.9, y: height * 0.48, color: 'rgba(56, 189, 248, 0.36)', width: 2.5 },
        { amp: 36 + energy * 56, freq: 0.0045, speed: -0.65, y: height * 0.52, color: 'rgba(129, 140, 248, 0.38)', width: 2.5 },
        { amp: 22 + energy * 40, freq: 0.0085, speed: 1.2, y: height * 0.56, color: 'rgba(45, 212, 191, 0.32)', width: 2 }
      ];
      layers.forEach((layer, idx) => {
        ctx.beginPath();
        for (let x = 0; x <= width; x += 8) {
          const binIdx = Math.min(bins.length - 1, Math.floor((x / width) * bins.length));
          const boost = (bins[binIdx] / 255) * (18 + idx * 6);
          const y = layer.y + Math.sin(x * layer.freq + timeSec * layer.speed) * (layer.amp + boost);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = layer.color;
        ctx.lineWidth = layer.width;
        ctx.stroke();
      });
      return;
    }

    // Bars mode (centered symmetric spectrum)
    const count = 36;
    const maxSpan = Math.min(width * 0.86, 680);
    const step = maxSpan / count;
    const barW = Math.max(4, step * 0.6);
    const startX = (width - maxSpan) / 2 + (step - barW) / 2;
    const centerY = height * 0.5;
    for (let i = 0; i < count; i++) {
      const binIdx = Math.min(bins.length - 1, Math.floor((i / count) * bins.length));
      const val = bins[binIdx] / 255;
      const barH = Math.max(10, val * Math.min(height * 0.36, 220));
      const x = startX + i * step;
      const grad = ctx.createLinearGradient(x, centerY - barH / 2, x, centerY + barH / 2);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.86)');
      grad.addColorStop(1, 'rgba(99, 102, 241, 0.58)');
      ctx.fillStyle = grad;
      ctx.fillRect(x, centerY - barH / 2, barW, barH);
    }
  }

  function startVisualizerAnimation(canvas) {
    stopVisualizerAnimation();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    visualizerActive = true;

    const liveReady = ensureVisualizerAnalyser();
    const bins = new Uint8Array(audioAnalyser ? audioAnalyser.frequencyBinCount : 48);
    updateVisualizerCaption();

    const renderFrame = (nowMs) => {
      if (!visualizerActive) return;
      const reduced = Boolean(reducedMotionQuery && reducedMotionQuery.matches);
      const timeSec = reduced ? 0.8 : nowMs * 0.001;
      const live = liveReady && isVisualizerLiveAudio();

      if (live) {
        audioAnalyser.getByteFrequencyData(bins);
      } else {
        for (let i = 0; i < bins.length; i++) {
          const wave = reduced
            ? 0.45 + 0.25 * Math.sin(i * 0.32)
            : 0.38 + 0.3 * Math.sin(timeSec * 1.4 + i * 0.28) + 0.16 * Math.cos(timeSec * 0.8 - i * 0.19);
          bins[i] = Math.max(12, Math.min(220, Math.round(wave * 175)));
        }
      }

      let sum = 0;
      for (let i = 0; i < bins.length; i++) sum += bins[i];
      const energy = bins.length ? sum / (bins.length * 255) : 0.25;

      drawAmbientFrame(ctx, canvas, bins, timeSec, energy);
      updateVisualizerCaption();

      if (!reduced) {
        visualizerAnimId = requestAnimationFrame(renderFrame);
      }
    };

    renderFrame(performance.now());
  }

  function stopVisualizerAnimation() {
    visualizerActive = false;
    if (visualizerAnimId) {
      cancelAnimationFrame(visualizerAnimId);
      visualizerAnimId = null;
    }
  }

  function toggleAmbientVisualizer() {
    const overlay = $('ambient-visualizer-overlay');
    const openBtn = $('sheet-visualizer');
    const closeBtn = $('btn-close-visualizer');
    const canvas = $('ambient-canvas');
    if (!overlay || !closeBtn || !canvas) return;
    if (!overlay.classList.contains('d-none')) {
      overlay.classList.add('d-none');
      stopVisualizerAnimation();
      if (openBtn) openBtn.focus();
      return;
    }
    closeNowPlayingSheet();
    overlay.classList.remove('d-none');
    updateVisualizerUi();
    closeBtn.focus();
    startVisualizerAnimation(canvas);
  }

  function initAmbientVisualizer() {
    const overlay = $('ambient-visualizer-overlay');
    const openBtn = $('sheet-visualizer');
    const closeBtn = $('btn-close-visualizer');
    const canvas = $('ambient-canvas');
    const modesGroup = $('visualizer-modes');
    const vizPlay = $('viz-play');
    const vizPrev = $('viz-prev');
    const vizNext = $('viz-next');
    const vizMute = $('viz-mute');
    if (!overlay || !openBtn || !closeBtn || !canvas) return;

    const closeVisualizer = () => {
      if (overlay.classList.contains('d-none')) return;
      overlay.classList.add('d-none');
      stopVisualizerAnimation();
      openBtn.focus();
    };

    openBtn.addEventListener('click', () => {
      closeNowPlayingSheet();
      overlay.classList.remove('d-none');
      updateVisualizerUi();
      closeBtn.focus();
      startVisualizerAnimation(canvas);
    });

    closeBtn.addEventListener('click', closeVisualizer);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !overlay.classList.contains('d-none')) {
        closeVisualizer();
      } else if (e.key.toLowerCase() === 'v' && !overlay.classList.contains('d-none')) {
        const t = e.target;
        if (!(t instanceof Element && t.closest('input, textarea, select'))) {
          e.preventDefault();
          closeVisualizer();
        }
      }
    });

    if (modesGroup) {
      modesGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-viz-mode]');
        if (!btn) return;
        setVisualizerMode(btn.dataset.vizMode);
        if (visualizerActive && reducedMotionQuery && reducedMotionQuery.matches) {
          startVisualizerAnimation(canvas);
        }
      });
    }

    if (vizPlay) vizPlay.addEventListener('click', togglePlay);
    if (vizPrev) vizPrev.addEventListener('click', () => stepPrevNext(-1));
    if (vizNext) vizNext.addEventListener('click', () => stepPrevNext(1));
    if (vizMute) vizMute.addEventListener('click', toggleMuteState);

    if ('ResizeObserver' in window && !visualizerResizeObserver) {
      visualizerResizeObserver = new ResizeObserver(() => {
        if (visualizerActive && reducedMotionQuery && reducedMotionQuery.matches) {
          startVisualizerAnimation(canvas);
        }
      });
      visualizerResizeObserver.observe(overlay);
    }
    if (reducedMotionQuery && reducedMotionQuery.addEventListener) {
      reducedMotionQuery.addEventListener('change', () => {
        if (visualizerActive) startVisualizerAnimation(canvas);
      });
    }
    updateVisualizerUi();
  }

  /* ---------- Cloud Sync (Live Across Devices) ---------- */
  function getCloudSyncSnapshot() {
    const podSnap = (window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.getSyncSnapshot === 'function')
      ? window.OMNIRA_PODCASTS.getSyncSnapshot()
      : {};
    const favoriteWorldStations = state.worldSaved.filter((s) => s && state.favorites.has(s.id)).slice(0, 100);
    return {
      favorites: [...state.favorites],
      history: state.history.slice(0, 24),
      customStations: state.customStations.slice(0, 100),
      worldStations: favoriteWorldStations,
      podcastFavorites: podSnap.podcastFavorites || [],
      customPodcasts: podSnap.customPodcasts || [],
      podcastHistory: podSnap.podcastHistory || [],
      podcastProgress: podSnap.podcastProgress || {},
      collections: state.collections.slice(0, MAX_COLLECTIONS),
      preferences: {
        theme: state.theme,
        language: I18N.getPreference(),
        sort: state.sort,
        autoFailover: state.autoFailover,
        dataSaver: state.dataSaver,
        eqPreset: state.eqPreset,
        podcastPlaybackRate: state.podcastPlaybackRate,
        podcastAutoPlayNext: state.podcastAutoPlayNext,
        visualizerMode: state.visualizerMode
      }
    };
  }

  function scheduleCloudPush() {
    if (window.OMNIRA_CLOUD_SYNC && typeof window.OMNIRA_CLOUD_SYNC.schedulePush === 'function') {
      window.OMNIRA_CLOUD_SYNC.schedulePush(getCloudSyncSnapshot, 1500);
    }
  }

  function paintCloudStatus() {
    const statusEl = $('cloud-sync-status');
    if (!statusEl) return;
    const status = state.cloudSyncStatus || 'idle';
    if (status === 'synced' && state.cloudSyncAt) {
      const timeText = new Date(state.cloudSyncAt).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' });
      statusEl.textContent = tr('cloud.status.syncedAt', { time: timeText });
      return;
    }
    const keyMap = {
      idle: 'cloud.status.idle',
      syncing: 'cloud.status.syncing',
      synced: 'cloud.status.synced',
      offline: 'cloud.status.offline',
      error: 'cloud.status.error'
    };
    statusEl.textContent = tr(keyMap[status] || 'cloud.status.idle');
  }

  function applyCloudData(data, isInitial) {
    if (!data || typeof data !== 'object') return;
    const replace = !isInitial;

    if (Array.isArray(data.customStations)) {
      if (replace) {
        state.customStations = data.customStations.filter((r) => normalizeStation(r));
      } else {
        const seen = new Set(state.customStations.map((s) => s.id));
        data.customStations.forEach((raw) => {
          const st = normalizeStation(raw);
          if (st && !seen.has(st.id)) {
            seen.add(st.id);
            state.customStations.push(raw);
          }
        });
      }
      store.set(KEYS.custom, state.customStations);
    }

    if (Array.isArray(data.worldStations)) {
      const savedMap = new Map(replace ? [] : state.worldSaved.map((s) => [s.id, s]));
      data.worldStations.forEach((raw) => {
        const st = normalizeStation(raw);
        if (st && st.world) savedMap.set(st.id, st);
      });
      state.worldSaved = [...savedMap.values()].slice(0, 100);
      store.set(KEYS.worldSaved, state.worldSaved);
    }

    rebuildCatalog();

    if (Array.isArray(data.favorites)) {
      if (replace) {
        state.favorites = new Set(data.favorites.filter((id) => typeof id === 'string' && id && id.length <= 120));
      } else {
        data.favorites.forEach((id) => {
          if (typeof id === 'string' && id && id.length <= 120) state.favorites.add(id);
        });
      }
      store.set(KEYS.favorites, [...state.favorites]);
    }

    if (Array.isArray(data.collections)) {
      if (replace) {
        state.collections = data.collections.map(normalizeCollection).filter(Boolean).slice(0, MAX_COLLECTIONS);
      } else {
        const byColId = new Map(state.collections.map((c) => [c.id, c]));
        data.collections.forEach((raw) => {
          const col = normalizeCollection(raw);
          if (!col) return;
          const prev = byColId.get(col.id);
          if (!prev || col.updatedAt >= prev.updatedAt) byColId.set(col.id, col);
        });
        state.collections = [...byColId.values()].slice(0, MAX_COLLECTIONS);
      }
      store.set(KEYS.collections, state.collections);
    }

    if (Array.isArray(data.history)) {
      const incoming = data.history.filter((id) => typeof id === 'string' && id);
      if (replace) {
        state.history = incoming.slice(0, HISTORY_MAX);
      } else {
        const merged = [];
        [...state.history, ...incoming].forEach((id) => {
          if (!merged.includes(id)) merged.push(id);
        });
        state.history = merged.slice(0, HISTORY_MAX);
      }
      store.set(KEYS.history, state.history);
    }

    if (window.OMNIRA_PODCASTS && typeof window.OMNIRA_PODCASTS.applySyncSnapshot === 'function') {
      window.OMNIRA_PODCASTS.applySyncSnapshot(data, replace);
    }

    if (data.preferences && typeof data.preferences === 'object') {
      const prefs = data.preferences;
      if (prefs.theme === 'light' || prefs.theme === 'dark' || prefs.theme === 'auto') {
        state.theme = prefs.theme;
        store.set(KEYS.theme, prefs.theme);
        applyTheme();
      }
      if (typeof prefs.language === 'string' && prefs.language !== I18N.getPreference()) {
        I18N.setLanguage(prefs.language);
      }
      if (prefs.sort === 'alpha' || prefs.sort === 'popular' || prefs.sort === 'recent') {
        state.sort = prefs.sort;
        store.set(KEYS.sort, prefs.sort);
        if (el.sortSelect) el.sortSelect.value = prefs.sort;
      }
      if (typeof prefs.autoFailover === 'boolean') {
        state.autoFailover = prefs.autoFailover;
        store.set(KEYS.autoFailover, prefs.autoFailover);
        if (el.settingAutoFailover) el.settingAutoFailover.checked = prefs.autoFailover;
      }
      if (typeof prefs.dataSaver === 'boolean') {
        state.dataSaver = prefs.dataSaver;
        store.set(KEYS.dataSaver, prefs.dataSaver);
        if (el.settingDataSaver) el.settingDataSaver.checked = prefs.dataSaver;
      }
      if (typeof prefs.eqPreset === 'string' && EQ_PRESETS[prefs.eqPreset] && prefs.eqPreset !== state.eqPreset) {
        setEqPreset(prefs.eqPreset, true);
      }
      if ([1, 1.25, 1.5, 2].includes(Number(prefs.podcastPlaybackRate))) {
        state.podcastPlaybackRate = Number(prefs.podcastPlaybackRate);
        try { localStorage.setItem('radio.podcast.playbackRate', String(state.podcastPlaybackRate)); } catch (e) { /* storage unavailable */ }
        if (el.podcastSpeedSelect) el.podcastSpeedSelect.value = String(state.podcastPlaybackRate);
        if (state.mediaMode === 'podcast') audio.playbackRate = state.podcastPlaybackRate;
      }
      if (typeof prefs.podcastAutoPlayNext === 'boolean') {
        state.podcastAutoPlayNext = prefs.podcastAutoPlayNext;
        store.set(KEYS.podcastAutoPlay, prefs.podcastAutoPlayNext);
        if (el.settingPodcastAutoplay) el.settingPodcastAutoplay.checked = prefs.podcastAutoPlayNext;
      }
      if (VALID_VISUALIZER_MODES.has(prefs.visualizerMode)) {
        state.visualizerMode = prefs.visualizerMode;
        store.set(KEYS.visualizerMode, prefs.visualizerMode);
        updateVisualizerUi();
      }
    }

    paintNav();
    paintAllFavButtons();
    paintCardStates();
    paintPlayerFav();
    if (state.view === 'home') renderHome();
    else if (state.view !== 'podcasts') renderList();
  }

  function getGoogleUid() {
    const cs = window.OMNIRA_CLOUD_SYNC;
    if (!cs || !cs.currentUser || typeof cs.isGoogleSignedIn !== 'function' || !cs.isGoogleSignedIn()) return '';
    return String(cs.currentUser.uid || '').trim();
  }

  function isGoogleCloudSignedIn() {
    return Boolean(getGoogleUid());
  }

  function getActiveByokKey() {
    const uid = getGoogleUid();
    if (!uid) return '';
    try {
      const raw = localStorage.getItem(KEYS.byokPrefix + uid);
      if (!raw) return '';
      const trimmed = String(raw).trim();
      return /^[A-Za-z0-9_-]{20,200}$/.test(trimmed) ? trimmed : '';
    } catch (e) {
      return '';
    }
  }

  function saveActiveByokKey(key) {
    const uid = getGoogleUid();
    if (!uid) return false;
    try {
      localStorage.setItem(KEYS.byokPrefix + uid, key);
      return true;
    } catch (e) {
      return false;
    }
  }

  function removeActiveByokKey() {
    const uid = getGoogleUid();
    if (!uid) return;
    try {
      localStorage.removeItem(KEYS.byokPrefix + uid);
    } catch (e) { /* storage unavailable */ }
  }

  function maskApiKey(key) {
    if (!key || key.length < 10) return '••••';
    return `${key.slice(0, 4)}••••${key.slice(-4)}`;
  }

  function setByokFeedback(msg, isError) {
    const elFb = $('cloud-byok-feedback');
    if (!elFb) return;
    if (!msg) {
      elFb.textContent = '';
      elFb.classList.add('d-none');
      elFb.classList.remove('cloud-byok-feedback-error', 'cloud-byok-feedback-ok');
      return;
    }
    elFb.textContent = msg;
    elFb.classList.remove('d-none');
    elFb.classList.toggle('cloud-byok-feedback-error', Boolean(isError));
    elFb.classList.toggle('cloud-byok-feedback-ok', !isError);
  }

  function paintByokUi() {
    const signedIn = isGoogleCloudSignedIn();
    const key = signedIn ? getActiveByokKey() : '';
    const hasKey = Boolean(key);

    const hintEl = $('cloud-byok-signin-hint');
    if (hintEl) hintEl.classList.toggle('d-none', signedIn);

    const badgeEl = $('cloud-byok-badge');
    if (badgeEl) badgeEl.textContent = hasKey ? tr('byok.statusActive') : tr('byok.statusNone');

    const activeRow = $('cloud-byok-active');
    const maskEl = $('cloud-byok-mask');
    if (activeRow) activeRow.classList.toggle('d-none', !hasKey);
    if (maskEl) maskEl.textContent = hasKey ? maskApiKey(key) : '';

    const mixStatusEl = $('ai-mix-key-status');
    const mixBtnEl = $('btn-ai-mix-byok-manage');
    if (mixStatusEl && mixBtnEl) {
      if (hasKey) {
        mixStatusEl.textContent = tr('aiMix.byokUsingKey', { mask: maskApiKey(key) });
        mixBtnEl.textContent = tr('aiMix.byokManage');
      } else if (signedIn) {
        mixStatusEl.textContent = tr('aiMix.byokAvailable');
        mixBtnEl.textContent = tr('aiMix.byokAdd');
      } else {
        mixStatusEl.textContent = tr('aiMix.byokSignInHint');
        mixBtnEl.textContent = tr('aiMix.byokSignInCta');
      }
    }
  }

  let cloudSyncBound = false;

  function initCloudSyncIntegration() {
    if (cloudSyncBound) return;
    if (!window.OMNIRA_CLOUD_SYNC) {
      window.addEventListener('omnira:cloud-sync-ready', initCloudSyncIntegration, { once: true });
      return;
    }
    cloudSyncBound = true;

    const signinBtn = $('btn-cloud-signin');
    const signoutBtn = $('btn-cloud-signout');
    const syncNowBtn = $('btn-cloud-sync-now');
    const userDiv = $('cloud-sync-user');
    const emailSpan = $('cloud-user-email');
    const byokForm = $('cloud-byok-form');
    const byokInput = $('cloud-byok-input');
    const byokToggle = $('btn-byok-toggle');
    const byokSave = $('btn-byok-save');
    const byokRemove = $('btn-byok-remove');

    window.OMNIRA_CLOUD_SYNC.init({
      onAuthChange: (user) => {
        if (!signinBtn || !userDiv || !emailSpan) return;
        if (user) {
          signinBtn.classList.add('d-none');
          userDiv.classList.remove('d-none');
          emailSpan.textContent = user.email || user.displayName || tr('cloud.connected');
          showToast(tr('cloud.connected'));
        } else {
          signinBtn.classList.remove('d-none');
          userDiv.classList.add('d-none');
          if (byokInput) {
            byokInput.value = '';
            byokInput.type = 'password';
          }
          if (byokToggle) {
            byokToggle.setAttribute('aria-pressed', 'false');
            byokToggle.setAttribute('aria-label', tr('byok.showKey'));
            byokToggle.replaceChildren(icon('bi-eye'));
          }
          setByokFeedback('');
          state.cloudSyncStatus = 'idle';
          state.cloudSyncAt = 0;
          paintCloudStatus();
        }
        paintByokUi();
      },
      onDataLoaded: (data, _updatedAt, isInitial) => {
        applyCloudData(data, Boolean(isInitial));
        showToast(tr('cloud.syncedFromCloud'));
      },
      getSnapshot: getCloudSyncSnapshot,
      onSyncStatus: (status, detail) => {
        state.cloudSyncStatus = status || 'idle';
        if (status === 'synced' && typeof detail === 'number') {
          state.cloudSyncAt = detail;
        }
        paintCloudStatus();
      }
    });

    if (signinBtn) {
      signinBtn.addEventListener('click', async () => {
        const ok = await window.OMNIRA_CLOUD_SYNC.signIn();
        if (!ok && state.cloudSyncStatus === 'error') showToast(tr('cloud.signInError'));
      });
    }
    if (signoutBtn) {
      signoutBtn.addEventListener('click', async () => {
        const ok = await window.OMNIRA_CLOUD_SYNC.signOutUser();
        if (ok) showToast(tr('cloud.signedOut'));
      });
    }
    if (syncNowBtn) {
      syncNowBtn.addEventListener('click', () => {
        window.OMNIRA_CLOUD_SYNC.syncNow();
      });
    }

    if (byokToggle && byokInput) {
      byokToggle.addEventListener('click', () => {
        const reveal = byokInput.type === 'password';
        byokInput.type = reveal ? 'text' : 'password';
        byokToggle.setAttribute('aria-pressed', String(reveal));
        byokToggle.setAttribute('aria-label', tr(reveal ? 'byok.hideKey' : 'byok.showKey'));
        byokToggle.replaceChildren(icon(reveal ? 'bi-eye-slash' : 'bi-eye'));
      });
    }

    if (byokForm && byokInput && byokSave) {
      byokForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!isGoogleCloudSignedIn()) {
          setByokFeedback(tr('byok.signInRequired'), true);
          return;
        }
        const candidate = byokInput.value.trim();
        if (!/^[A-Za-z0-9_-]{20,200}$/.test(candidate)) {
          setByokFeedback(tr('byok.errorFormat'), true);
          return;
        }
        const idToken = await window.OMNIRA_CLOUD_SYNC.getIdToken();
        if (!idToken) {
          setByokFeedback(tr('byok.signInRequired'), true);
          return;
        }

        byokSave.disabled = true;
        setByokFeedback(tr('byok.verifying'), false);
        try {
          const res = await fetch('/api/ai/verify-key', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${idToken}`,
              'X-Gemini-Api-Key': candidate
            }
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (res.status === 401) {
              setByokFeedback(tr('byok.signInRequired'), true);
            } else if (res.status === 429) {
              setByokFeedback(tr('aiMix.errorRateLimited'), true);
            } else if (data && data.error === 'byok_key_invalid') {
              setByokFeedback(tr('byok.errorInvalid'), true);
            } else {
              setByokFeedback(tr('byok.errorVerify'), true);
            }
            return;
          }
          if (!saveActiveByokKey(candidate)) {
            setByokFeedback(tr('byok.errorStorage'), true);
            return;
          }
          byokInput.value = '';
          byokInput.type = 'password';
          if (byokToggle) {
            byokToggle.setAttribute('aria-pressed', 'false');
            byokToggle.setAttribute('aria-label', tr('byok.showKey'));
            byokToggle.replaceChildren(icon('bi-eye'));
          }
          setByokFeedback(tr('byok.saved'), false);
          paintByokUi();
          showToast(tr('byok.saved'));
        } catch (err) {
          setByokFeedback(tr('byok.errorVerify'), true);
        } finally {
          byokSave.disabled = false;
        }
      });
    }

    if (byokRemove) {
      byokRemove.addEventListener('click', () => {
        removeActiveByokKey();
        if (byokInput) byokInput.value = '';
        setByokFeedback(tr('byok.removed'), false);
        paintByokUi();
        showToast(tr('byok.removed'));
      });
    }

    paintCloudStatus();
    paintByokUi();
  }

  init();
})();
