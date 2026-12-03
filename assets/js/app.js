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
    weatherLoc: 'radio.weatherLocation',
    weatherCache: 'radio.weatherCache',
    adConsent: 'radio.adConsent',
    sort: 'radio.sort',
    autoFailover: 'radio.autoFailover',
    dataSaver: 'radio.dataSaver',
    worldLastCache: 'radio.worldLastCache'
  };
  const WEATHER_CACHE_TTL_MS = 20 * 60 * 1000;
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
  const langLabel = (key) => (key === INSTRUMENTAL_KEY ? tr('lang.instrumental') : (state.langLabels.get(key) || key));

  function isHttpUrl(value) {
    try {
      const u = new URL(value);
      return u.protocol === 'http:' || u.protocol === 'https:';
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
    weatherLoc: null,
    weatherData: null,
    weatherStatus: 'idle',
    weatherErrorKey: '',
    localCountryCode: ''
  };

  const audio = new Audio();
  audio.preload = 'none';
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
  let toastTimer = null;
  let worldDebounceTimer = null;
  let worldRequestId = 0;
  let catalogVisitId = 0;
  let catalogRenderSignature = '';
  const catalogRenderedIds = new Set();
  let hls = null;
  let hlsLoader = null;
  const HLS_SCRIPT = 'assets/vendor/hls.js-1.7.3/hls.light.min.js';

  const el = {
    list: $('station-list'), empty: $('empty-state'), count: $('result-count'),
    worldLoading: $('world-loading'), worldMoreWrap: $('world-more-wrap'), btnWorldMore: $('btn-world-more'),
    search: $('search'), clearSearch: $('btn-clear-search'),
    country: $('filter-country'), language: $('filter-language'), genre: $('filter-genre'),
    reset: $('btn-reset'), filtersSection: $('filters-section'), storageWarning: $('storage-warning'),
    orphans: $('orphans-notice'), orphansText: $('orphans-text'), forgetOrphans: $('btn-forget-orphans'),
    emptyIcon: $('empty-icon'), emptyText: $('empty-text'), emptyAction: $('empty-action'),
    navRadios: $('nav-radios'), navFavorites: $('nav-favorites'), favBadge: $('fav-badge'),
    navHome: $('nav-home'), headerFav: $('header-fav'),
    topNavHome: $('top-nav-home'), topNavRadios: $('top-nav-radios'), topNavFavorites: $('top-nav-favorites'), topFavCount: $('top-fav-count'),
    homeView: $('home-view'), catalogView: $('catalog-view'), viewTitle: $('view-title'), chips: $('active-chips'),
    homeWeather: $('home-weather'), weatherIcon: $('weather-icon'), weatherTemp: $('weather-temp'),
    weatherPlace: $('h-weather'), weatherCondition: $('weather-condition'), weatherDetails: $('weather-details'),
    btnWeatherGeo: $('btn-weather-geo'), btnWeatherToggleCity: $('btn-weather-toggle-city'),
    btnWeatherRefresh: $('btn-weather-refresh'), weatherCityBox: $('weather-city-box'),
    weatherCityInput: $('weather-city-input'), btnWeatherCityGo: $('btn-weather-city-go'),
    homeHero: $('home-hero'), heroKicker: $('hero-kicker'), heroSummary: $('hero-summary'),
    heroSpotlight: $('hero-spotlight'), spotlightLogo: $('spotlight-logo'), spotlightName: $('spotlight-name'),
    spotlightMeta: $('spotlight-meta'), btnSpotlightPlay: $('btn-spotlight-play'), spotlightPlayLabel: $('spotlight-play-label'),
    btnRandomHome: $('btn-random-home'), btnResumeHome: $('btn-resume-home'), btnResumeLabel: $('btn-resume-label'),
    btnCatalogRandom: $('btn-catalog-random'),
    homeEmpty: $('home-empty'), clearHistory: $('btn-clear-history'),
    homeFavoritesList: $('home-favorites-list'), recents: $('recents-list'),
    localTitle: $('h-local'), btnHomeLocalMore: $('btn-home-local-more'), localList: $('local-list'),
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
    sheetRandom: $('sheet-random'), sheetPrev: $('sheet-prev'), sheetPlay: $('sheet-play'),
    sheetNext: $('sheet-next'), sheetFav: $('sheet-fav'),
    sheetSleepRemaining: $('sheet-sleep-remaining'), sleepOptions: $('sleep-options'),
    sheetShare: $('sheet-share'), sheetLocate: $('sheet-locate'), sheetWebsite: $('sheet-website'),
    sheetSimilarBlock: $('sheet-similar-block'), sheetSimilarPlay: $('sheet-similar-play'), sheetSimilarList: $('sheet-similar-list'),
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
    const full = normalize(st.genre) + ' | ' + normalize(st.name);
    const genre = normalize(st.genre);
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
  let flagSupport = null;
  let regionByName = null;
  const displayRegionByLocale = new Map();

  function flagsSupported() {
    if (flagSupport !== null) return flagSupport;
    flagSupport = false;
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 16;
      const x = c.getContext('2d');
      if (!x) return false;
      x.textBaseline = 'top';
      x.font = '14px sans-serif';
      x.fillText('\uD83C\uDDEB\uD83C\uDDF7', 0, 0);
      const d = x.getImageData(0, 0, 16, 16).data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] > 0 && Math.abs(d[i] - d[i + 2]) > 40) {
          flagSupport = true;
          break;
        }
      }
    } catch (e) { /* Pas de canvas */ }
    return flagSupport;
  }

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
      ['the united states of america', 'US'], ['united states', 'US'], ['usa', 'US'],
      ['the russian federation', 'RU'], ['russia', 'RU'],
      ['the united kingdom', 'GB'], ['uk', 'GB'],
      ['czechia', 'CZ'], ['czech republic', 'CZ'],
      ['turkiye', 'TR'], ['turkey', 'TR'],
      ['republic of korea', 'KR'], ['south korea', 'KR'],
      ['iran', 'IR'], ['islamic republic of iran', 'IR'],
      ['vietnam', 'VN'], ['viet nam', 'VN'],
      ['taiwan', 'TW'], ['syria', 'SY'], ['venezuela', 'VE'], ['bolivia', 'BO']
    ].forEach(([k, v]) => { if (!regionByName.has(k)) regionByName.set(k, v); });
    return regionByName;
  }

  function countryCodeFor(name) {
    if (!name || name === UNSPECIFIED || name === 'International') return '';
    if (/^[A-Za-z]{2}$/.test(String(name).trim())) return String(name).trim().toUpperCase();
    return ensureRegionMap().get(normalize(name)) || '';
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
    if (!flagsSupported() || !nameOrCode) return '';
    const code = countryCodeFor(nameOrCode);
    return code
      ? String.fromCodePoint(...[...code].map((c) => 0x1F1E6 + c.charCodeAt(0) - 65))
      : '';
  }

  function formatStationCountry(st) {
    const flag = st.countryCode ? countryFlag(st.countryCode) : (st.country !== UNSPECIFIED ? countryFlag(st.country) : '');
    return (flag ? flag + ' ' : '') + displayCountry(st.countryCode || st.country, st.country);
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
    name.className = 'station-name text-truncate';
    name.textContent = st.name;
    const meta = document.createElement('div');
    meta.className = 'station-meta text-truncate tabular-nums';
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
    el.country.replaceChildren();
    const all = document.createElement('option');
    all.value = ALL;
    all.textContent = tr('filters.allCountries');
    el.country.appendChild(all);

    const byKey = new Map();
    const addCountry = (rawName, explicitCode) => {
      if (!rawName && !explicitCode) return;
      const code = explicitCode || countryCodeFor(rawName);
      const value = code || rawName;
      if (!value || byKey.has(value)) return;
      const flag = code ? countryFlag(code) : '';
      const label = (flag ? flag + ' ' : '') + displayCountry(value, rawName);
      byKey.set(value, label);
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
  }

  function fillLanguageSelect() {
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
  }

  function fillGenreSelect() {
    const option = (value, label) => { const o = document.createElement('option'); o.value = value; o.textContent = label; return o; };
    const families = FAMILIES.filter((f) => state.stations.some((s) => s.families.includes(f.id)))
      .map((f) => ['f:' + f.id, tr('family.' + f.id)]);
    const loose = [...new Set(state.stations.map((s) => s.looseGenre).filter(Boolean))].map((g) => ['g:' + g, shown(g)]);
    el.genre.replaceChildren(option(ALL, tr('filters.allGenres')),
      ...families.concat(loose).sort((a, b) => a[1].localeCompare(b[1], loc())).map(([v, l]) => option(v, l)));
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

  function dedupedWorldResults(customItems) {
    const customList = customItems || customFilteredStations();
    const customStreams = new Set(customList.map((s) => s.streamUrl.replace(/\/$/, '')));
    return state.worldResults.filter((s) => !customStreams.has(s.streamUrl.replace(/\/$/, '')));
  }

  function catalogItems() {
    const matched = filteredStations();
    const customItems = customFilteredStations(matched);
    const worldItems = dedupedWorldResults(customItems);
    if (state.worldError && worldItems.length === 0) {
      const seenIds = new Set(customItems.map((s) => s.id));
      const cachedOffline = state.worldLastCache
        .map((r) => state.byId.get(r.id) || normalizeStation(r))
        .filter((s) => s && !seenIds.has(s.id) && matchesFilters(s));
      cachedOffline.forEach((s) => seenIds.add(s.id));
      const builtinFallback = matched.filter((s) => !s.custom && !seenIds.has(s.id));
      return customItems.concat(cachedOffline.sort(compareStations), builtinFallback);
    }
    return customItems.concat(worldItems);
  }

  function favoriteStations(q) {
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

  function removeCustomStation(id) {
    const idx = state.customStations.findIndex((s) => s.id === id);
    if (idx === -1) return;
    state.customStations.splice(idx, 1);
    if (!store.set(KEYS.custom, state.customStations)) showStorageWarning();
    if (state.favorites.delete(id)) persistFavorites();
    state.history = state.history.filter((x) => x !== id);
    store.set(KEYS.history, state.history);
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
    const chips = [];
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
      if (q && favoriteStations('').length > 0) showEmpty('bi-search', tr('empty.noFavoritesMatch'), false);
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

    const nextSignature = [
      catalogVisitId,
      state.view,
      state.sort,
      state.dataSaver ? 1 : 0,
      inFav ? q : state.worldQueryKey,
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
    const offset = append ? state.worldResults.length : 0;
    if (!append) {
      state.worldQueryKey = key;
      state.worldResults = [];
      state.worldHasMore = false;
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
    if (state.weatherData && /^[A-Z]{2}$/.test(state.weatherData.countryCode || '')) {
      return state.weatherData.countryCode;
    }
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (tz && TIMEZONE_TO_COUNTRY[tz]) return TIMEZONE_TO_COUNTRY[tz];
    } catch (e) { /* Intl unavailable */ }
    const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    for (const tag of langs) {
      const m = String(tag || '').match(/[-_]([A-Za-z]{2})\b/);
      if (m) return m[1].toUpperCase();
    }
    return '';
  }

  function renderHomeLocal() {
    if (!el.localList) return;
    const code = state.localCountryCode || detectLocalCountryCode();
    state.localCountryCode = code;
    if (!code) {
      fillSection(el.localList, []);
      return;
    }
    const pool = [...state.byId.values()]
      .filter((s) => matchesCountryFilter(s, code) && !s.insecure)
      .sort(compareStations);
    if (!pool.length) {
      fillSection(el.localList, []);
      return;
    }
    if (el.localTitle) {
      el.localTitle.textContent = tr('home.local.title', { country: displayCountry(code) });
    }
    stationCards(pool.slice(0, 4), el.localList);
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
    const metaBar = toggleBtn && toggleBtn.parentElement && toggleBtn.parentElement.classList.contains('explorer-panel-meta')
      ? toggleBtn.parentElement : null;
    if (!toggleBtn || cards.length <= limit) {
      fillSection(listEl, cards);
      if (toggleBtn) toggleBtn.classList.add('d-none');
      if (metaBar) metaBar.classList.add('d-none');
      return;
    }
    const expanded = !!state.expanded[expandedKey];
    fillSection(listEl, expanded ? cards : cards.slice(0, limit));
    toggleBtn.classList.remove('d-none');
    if (metaBar) metaBar.classList.remove('d-none');
    toggleBtn.setAttribute('aria-expanded', String(expanded));
    toggleBtn.textContent = expanded ? tr('home.showLess') : tr('home.showAll', { n: I18N.number(cards.length) });
  }

  function applyExplorerTab(tabKey) {
    const entries = [
      { key: 'themes', tab: el.tabThemes, panel: el.homeThemes },
      { key: 'genres', tab: el.tabGenres, panel: el.homeGenres },
      { key: 'countries', tab: el.tabCountries, panel: el.homeCountries },
      { key: 'languages', tab: el.tabLanguages, panel: el.homeLanguages }
    ];
    const available = entries.filter((e) => e.panel && !e.panel.classList.contains('d-none'));
    if (!available.length) {
      if (el.homeExplorer) el.homeExplorer.classList.add('d-none');
      return;
    }
    if (el.homeExplorer) el.homeExplorer.classList.remove('d-none');
    const active = available.find((e) => e.key === tabKey) || available[0];
    state.explorerTab = active.key;
    entries.forEach((e) => {
      const hasItems = !!e.panel && !e.panel.classList.contains('d-none');
      const isActive = e.key === active.key;
      if (e.tab) {
        e.tab.classList.toggle('d-none', !hasItems);
        e.tab.classList.toggle('is-active', isActive);
        e.tab.setAttribute('aria-selected', String(isActive));
      }
      if (e.panel) {
        e.panel.classList.toggle('is-tab-hidden', !isActive);
      }
    });
  }

  function renderCategories() {
    const st = state.stations;
    const count = (n) => trn('count.stations', n);
    fillSection(el.themes, THEMES.map((t) => [t, st.filter((s) => s.themeIds.includes(t.id)).length]).filter(([, n]) => n > 0)
      .map(([t, n]) => makeCategoryCard({ icon: t.icon, title: tr('theme.' + t.id + '.title'), lines: [tr('theme.' + t.id + '.desc'), count(n)], patch: { theme: t.id } })));

    const genreCards = FAMILIES.map((f) => [f, st.filter((s) => s.families.includes(f.id)).length]).filter(([, n]) => n > 0)
      .map(([f, n]) => makeCategoryCard({ icon: f.icon, title: tr('family.' + f.id), lines: [count(n)], patch: { family: f.id } }));
    const loose = new Map();
    st.filter((s) => s.looseGenre).forEach((s) => loose.set(s.looseGenre, (loose.get(s.looseGenre) || 0) + 1));
    [...loose.entries()].sort((a, b) => shown(a[0]).localeCompare(shown(b[0]), loc())).forEach(([g, n]) =>
      genreCards.push(makeCategoryCard({ icon: 'bi-vinyl', title: shown(g), lines: [count(n)], patch: { genre: g } })));
    fillCollapsibleCategory(el.genres, el.btnToggleGenres, genreCards, CATEGORY_CAPS.genres, 'genres');

    const byCountry = new Map();
    const bumpCountry = (key, rawName, countToAdd, isCurated) => {
      if (!key) return;
      const cur = byCountry.get(key) || { key, rawName, curated: 0, world: 0 };
      if (isCurated) cur.curated += countToAdd;
      else cur.world = Math.max(cur.world, countToAdd);
      if (!cur.rawName && rawName) cur.rawName = rawName;
      byCountry.set(key, cur);
    };
    st.forEach((s) => {
      const key = s.countryCode || s.country;
      bumpCountry(key, s.country, 1, true);
    });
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

    const byLang = new Map();
    st.forEach((s) => s.langs.forEach((k) => byLang.set(k, (byLang.get(k) || 0) + 1)));
    const langCards = [...byLang.entries()].sort((a, b) => b[1] - a[1] || langLabel(a[0]).localeCompare(langLabel(b[0]), loc()))
      .map(([k, n]) => makeCategoryCard({ icon: k === INSTRUMENTAL_KEY ? 'bi-music-note-beamed' : 'bi-translate',
        title: langLabel(k), lines: [count(n)], patch: { language: k } }));
    fillCollapsibleCategory(el.languages, el.btnToggleLanguages, langCards, CATEGORY_CAPS.languages, 'languages');
    applyExplorerTab(state.explorerTab);
  }

  /* ---------- Météo locale (Open-Meteo) ---------- */
  function guessCityFromTimeZone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (!tz || /^(UTC|GMT|Etc\/)/i.test(tz) || !tz.includes('/')) return 'Paris';
      const city = tz.split('/').pop().replace(/_/g, ' ').trim();
      return city || 'Paris';
    } catch (e) {
      return 'Paris';
    }
  }

  function weatherFallbackIconName(type, isDaytime) {
    const t = String(type || '').toUpperCase();
    if (t.includes('THUNDER')) return 'bi-lightning-charge-fill';
    if (t.includes('CLOUD') || t.includes('FOG') || t.includes('MIST') || t.includes('HAZE') || t.includes('RAIN') || t.includes('DRIZZLE') || t.includes('SHOWER') || t.includes('SNOW')) {
      return 'bi-cloud-haze2';
    }
    return isDaytime === false ? 'bi-moon-stars' : 'bi-sun';
  }

  function formatTemp(deg, unit) {
    if (!Number.isFinite(deg)) return '--°';
    const suffix = unit === 'FAHRENHEIT' ? '°F' : '°C';
    return Math.round(deg) + suffix;
  }

  function paintWeather() {
    if (!el.homeWeather) return;
    const data = state.weatherData;
    const st = state.weatherStatus;

    if (st === 'loading' && !data) {
      el.weatherTemp.textContent = '--°';
      el.weatherPlace.textContent = tr('weather.title');
      el.weatherCondition.textContent = tr(state.weatherErrorKey || 'weather.loading');
      el.weatherDetails.classList.add('d-none');
      el.weatherIcon.replaceChildren(icon('bi-sun'));
      return;
    }

    if (!data) {
      el.weatherTemp.textContent = '--°';
      el.weatherPlace.textContent = tr('weather.title');
      el.weatherCondition.textContent = tr(state.weatherErrorKey || 'weather.prompt');
      el.weatherDetails.classList.add('d-none');
      el.weatherIcon.replaceChildren(icon('bi-cloud-haze2'));
      return;
    }

    el.weatherTemp.textContent = formatTemp(data.temperature && data.temperature.degrees, data.temperature && data.temperature.unit);
    el.weatherPlace.textContent = data.locationName || tr('weather.title');
    const condText = (data.condition && data.condition.text) ? data.condition.text : tr('weather.title');
    el.weatherCondition.textContent = state.weatherErrorKey ? tr(state.weatherErrorKey) : condText;

    const unit = data.temperature && data.temperature.unit;
    const details = [];
    if (data.feelsLike && Number.isFinite(data.feelsLike.degrees)) {
      details.push(tr('weather.feelsLike', { temp: formatTemp(data.feelsLike.degrees, data.feelsLike.unit || unit) }));
    }
    if (Number.isFinite(data.humidity)) {
      details.push(tr('weather.humidity', { n: I18N.number(Math.round(data.humidity)) }));
    }
    if (data.wind && Number.isFinite(data.wind.speed)) {
      const windKey = data.wind.unit === 'MILES_PER_HOUR' ? 'weather.windImperial' : 'weather.windMetric';
      details.push(tr(windKey, { speed: I18N.number(Math.round(data.wind.speed)) }));
    }
    if (data.minTemperature && data.maxTemperature &&
        Number.isFinite(data.minTemperature.degrees) && Number.isFinite(data.maxTemperature.degrees)) {
      details.push(tr('weather.range', {
        min: formatTemp(data.minTemperature.degrees, data.minTemperature.unit || unit),
        max: formatTemp(data.maxTemperature.degrees, data.maxTemperature.unit || unit)
      }));
    }
    if (state.weatherLoc && state.weatherLoc.mode === 'tz') {
      details.push(tr('weather.tzSource'));
    } else if (state.weatherLoc && state.weatherLoc.mode === 'coords') {
      details.push(tr('weather.geoSource'));
    }

    el.weatherDetails.replaceChildren(document.createTextNode(details.join(' · ')));
    if (data.attribution === 'Open-Meteo') {
      if (details.length) el.weatherDetails.append(document.createTextNode(' · '));
      const attribution = document.createElement('a');
      attribution.href = 'https://open-meteo.com/';
      attribution.target = '_blank';
      attribution.rel = 'noopener noreferrer';
      attribution.textContent = tr('weather.attribution');
      el.weatherDetails.append(attribution);
    }
    el.weatherDetails.classList.toggle('d-none', details.length === 0 && !data.attribution);

    const fallbackIcon = weatherFallbackIconName(data.condition && data.condition.type, data.isDaytime);
    const iconUrl = data.condition && typeof data.condition.iconUrl === 'string' ? data.condition.iconUrl : '';
    if (iconUrl && iconUrl.startsWith('https://')) {
      const img = new Image();
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => el.weatherIcon.replaceChildren(icon(fallbackIcon)));
      img.src = iconUrl;
      el.weatherIcon.replaceChildren(img);
    } else {
      el.weatherIcon.replaceChildren(icon(fallbackIcon));
    }
  }

  let weatherRequestId = 0;

  function weatherCacheKey(target, lang) {
    if (!target) return '';
    if (target.mode === 'coords') return `coords:${target.lat.toFixed(2)},${target.lng.toFixed(2)}:${lang}`;
    return `city:${normalize(target.city)}:${lang}`;
  }

  async function loadWeather(opts) {
    const requestId = ++weatherRequestId;
    const options = opts || {};
    const lang = loc() === 'fr' ? 'fr' : 'en';
    const target = state.weatherLoc || { mode: 'tz', city: guessCityFromTimeZone() };
    state.weatherLoc = target;
    const cacheKey = weatherCacheKey(target, lang);

    if (!options.force) {
      const cached = store.get(KEYS.weatherCache, null);
      if (cached && cached.key === cacheKey && cached.data && (Date.now() - Number(cached.ts || 0)) < WEATHER_CACHE_TTL_MS) {
        state.weatherData = cached.data;
        state.weatherStatus = 'ready';
        state.weatherErrorKey = '';
        paintWeather();
        return;
      }
    }

    state.weatherStatus = 'loading';
    state.weatherErrorKey = '';
    paintWeather();

    try {
      const url = new URL('/api/weather', location.origin);
      url.searchParams.set('lang', lang);
      url.searchParams.set('units', 'METRIC');
      if (target.mode === 'coords') {
        url.searchParams.set('lat', String(target.lat));
        url.searchParams.set('lng', String(target.lng));
      } else {
        url.searchParams.set('city', target.city);
      }

      const res = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
      if (requestId !== weatherRequestId) return;
      const body = await res.json().catch(() => null);
      if (requestId !== weatherRequestId) return;

      if (res.status === 404) {
        state.weatherStatus = 'error';
        state.weatherErrorKey = 'weather.notFound';
        paintWeather();
        showToast(tr('weather.notFound'));
        return;
      }

      if (!res.ok || !body) {
        state.weatherStatus = 'error';
        state.weatherErrorKey = 'weather.unavailable';
        paintWeather();
        return;
      }

      state.weatherData = body;
      state.weatherStatus = 'ready';
      state.weatherErrorKey = '';
      if (body.countryCode && /^[A-Z]{2}$/.test(body.countryCode)) {
        state.localCountryCode = body.countryCode;
        if (state.view === 'home') renderHomeLocal();
      }
      store.set(KEYS.weatherCache, { key: cacheKey, ts: Date.now(), data: body });
      paintWeather();
    } catch (e) {
      if (requestId !== weatherRequestId) return;
      state.weatherStatus = 'error';
      state.weatherErrorKey = 'weather.unavailable';
      paintWeather();
    }
  }

  function openCitySelector(focusInput) {
    if (!el.weatherCityBox || !el.btnWeatherToggleCity) return;
    el.weatherCityBox.classList.remove('d-none');
    el.btnWeatherToggleCity.setAttribute('aria-expanded', 'true');
    if (focusInput && el.weatherCityInput) el.weatherCityInput.focus();
  }

  function toggleCitySelector() {
    if (!el.weatherCityBox || !el.btnWeatherToggleCity) return;
    const opening = el.weatherCityBox.classList.contains('d-none');
    el.weatherCityBox.classList.toggle('d-none', !opening);
    el.btnWeatherToggleCity.setAttribute('aria-expanded', String(opening));
    if (opening && el.weatherCityInput) el.weatherCityInput.focus();
  }

  function submitCityWeather() {
    if (!el.weatherCityInput) return;
    const city = el.weatherCityInput.value.trim();
    if (!city) {
      el.weatherCityInput.focus();
      return;
    }
    state.weatherLoc = { mode: 'city', city };
    if (!store.set(KEYS.weatherLoc, state.weatherLoc)) showStorageWarning();
    if (el.weatherCityBox && el.btnWeatherToggleCity) {
      el.weatherCityBox.classList.add('d-none');
      el.btnWeatherToggleCity.setAttribute('aria-expanded', 'false');
    }
    loadWeather({ force: true });
  }

  function requestWeatherGeolocation() {
    if (!('geolocation' in navigator) || !navigator.geolocation) {
      state.weatherErrorKey = 'weather.geoUnsupported';
      paintWeather();
      showToast(tr('weather.geoUnsupported'));
      openCitySelector(true);
      return;
    }
    state.weatherStatus = 'loading';
    state.weatherErrorKey = 'weather.locating';
    paintWeather();

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.weatherLoc = {
          mode: 'coords',
          lat: pos.coords.latitude,
          lng: pos.coords.longitude
        };
        if (!store.set(KEYS.weatherLoc, state.weatherLoc)) showStorageWarning();
        loadWeather({ force: true });
      },
      () => {
        state.weatherStatus = state.weatherData ? 'ready' : 'error';
        state.weatherErrorKey = 'weather.geoDenied';
        paintWeather();
        showToast(tr('weather.geoDenied'));
        openCitySelector(true);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  }

  function renderHome() {
    paintWeather();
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
  }

  function openFiltered(patch) {
    resetFilters();
    Object.assign(state.filters, patch);
    syncFilterControls();
    if (state.view === 'radios') applyView('radios', true); else goTo('radios');
  }

  /* ---------- Navigation ---------- */
  const VIEW_HASH = { home: '#accueil', radios: '#radios', favorites: '#favoris' };

  function viewFromHash() {
    if (location.hash === VIEW_HASH.favorites) return 'favorites';
    return location.hash === VIEW_HASH.radios ? 'radios' : 'home';
  }

  function setCurrentPage(link, on) {
    if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }

  function paintNav() {
    const inFav = state.view === 'favorites';
    setCurrentPage(el.navHome, state.view === 'home');
    setCurrentPage(el.navRadios, state.view === 'radios');
    setCurrentPage(el.navFavorites, inFav);
    if (el.topNavHome) setCurrentPage(el.topNavHome, state.view === 'home');
    if (el.topNavRadios) setCurrentPage(el.topNavRadios, state.view === 'radios');
    if (el.topNavFavorites) setCurrentPage(el.topNavFavorites, inFav);
    el.navFavorites.querySelector('i').className = 'bi ' + (inFav ? 'bi-heart-fill' : 'bi-heart');
    if (el.headerFav) el.headerFav.querySelector('i').className = 'bi ' + (inFav ? 'bi-heart-fill' : 'bi-heart');
    const n = favoriteStations('').length;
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
    el.homeView.classList.toggle('d-none', !home);
    el.catalogView.classList.toggle('d-none', home);
    el.filtersSection.classList.toggle('d-none', view !== 'radios');
    if (home) { renderHome(); paintNav(); } else renderList();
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

  function openNowPlayingSheet() {
    if (!state.current || !window.bootstrap || !el.sheet) return;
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
      card.classList.toggle('is-current', isCurrent);
      card.querySelector('.eq').classList.toggle('is-playing', isCurrent && state.status === 'playing');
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

  function updateMediaSession() {
    if (!hasMediaSession) return;
    try {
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
    handle('play', () => { if (state.current && !state.wantPlay) startPlayback(); });
    handle('pause', () => { if (state.current) stopPlayback(); });
    handle('stop', () => { if (state.current) stopPlayback(); });
    handle('previoustrack', () => { stepStation(-1); });
    handle('nexttrack', () => { stepStation(1); });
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
    nowPlayingAbort = new AbortController();
    const targetStationId = st.id;
    try {
      const res = await fetch('/api/now-playing?url=' + encodeURIComponent(st.streamUrl), {
        headers: { Accept: 'application/json' },
        signal: nowPlayingAbort.signal
      });
      if (!res.ok) {
        if (state.current && state.current.id === targetStationId && state.status === 'playing') {
          clearStaleNowPlayingMetadata(targetStationId);
          clearStreamStationInfo(targetStationId);
        }
        return;
      }
      const body = await res.json().catch(() => null);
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
      if (state.current && state.current.id === targetStationId && state.status === 'playing') {
        clearStaleNowPlayingMetadata(targetStationId);
        clearStreamStationInfo(targetStationId);
      }
    }
  }

  function scheduleNowPlayingPoll(delayMs = 1400) {
    stopNowPlayingPoll();
    const st = state.current;
    if (!st || st.hls || st.insecure || state.status !== 'playing') return;
    nowPlayingTimer = setTimeout(async () => {
      await pollNowPlayingOnce();
      if (state.current && state.status === 'playing' && !state.current.hls) {
        scheduleNowPlayingPoll(NOW_PLAYING_POLL_MS);
      }
    }, delayMs);
  }

  /* ---------- Métadonnées temps réel (durée + qualité de flux) ---------- */
  function updateLiveMeta() {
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
    state.status = kind;
    state.statusKey = key || ('status.' + kind);
    state.statusParams = params || null;
    const streaming = kind === 'playing';
    const buffering = kind === 'connecting' || kind === 'buffering';
    const text = tr(state.statusKey, state.statusParams) + (params && params.insecure ? ' ' + tr('error.insecure') : '');

    el.dot.className = 'status-dot status-' + kind;
    el.statusText.textContent = text;
    el.eq.classList.toggle('is-playing', streaming);
    el.player.dataset.status = kind;
    el.player.classList.toggle('is-streaming', streaming);

    if (el.sheet) {
      el.sheet.classList.toggle('is-streaming', streaming);
      el.sheetDot.className = 'status-dot status-' + kind;
      el.sheetStatus.textContent = text;
      el.sheetEq.classList.toggle('is-playing', streaming);
      el.sheetEq.classList.toggle('is-buffering', buffering && !streaming);
    }

    const active = state.wantPlay;
    const playIcon = active ? 'bi-pause-fill' : 'bi-play-fill';
    const playLabel = active ? tr('player.pause') : tr('player.play');
    [el.play, el.sheetPlay].forEach((btn) => {
      if (!btn) return;
      btn.replaceChildren(icon(playIcon));
      btn.setAttribute('aria-label', playLabel);
      btn.disabled = !state.current;
    });

    const hasStation = !!state.current;
    const canZap = state.stations.length > 1;
    el.playerOpen.disabled = !hasStation;
    el.expandPlayer.disabled = !hasStation;
    el.prev.disabled = !canZap;
    el.next.disabled = !canZap;
    el.sheetPrev.disabled = !canZap;
    el.sheetNext.disabled = !canZap;
    el.retry.classList.toggle('d-none', !hasStation || kind === 'idle' || kind === 'ready');
    if (el.btnFailover) {
      const showFailover = kind === 'error' && hasStation && findSimilarStations(state.current, 1).length > 0;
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
    updateMediaSession();
    paintCardStates();
    if (state.view === 'home') {
      paintSpotlightState();
      paintHeroResume();
    }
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

  function paintPlayerStation() {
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
      paintTrackInfo();
      paintSheetSimilar(st);
    }
    paintPlayerFav();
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

  function releaseAudio() {
    cancelFade();
    clearConnectTimer();
    clearReconnectTimer();
    stopStallWatchdog();
    stopNowPlayingPoll();
    state.interrupted = false;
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
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(t);
      if (!res.ok) return url;
      const body = await res.text();
      const match = body.match(/https?:\/\/[^\s"'<>]+/i);
      return match ? match[0] : url;
    } catch (e) {
      return url;
    }
  }

  function startPlayback(isRetry) {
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
    if (!state.current) return;
    if (state.wantPlay) stopPlayback(); else startPlayback();
  }

  function selectStation(id, autoplay, opts) {
    const st = state.byId.get(id);
    if (!st) return;
    if (st.world) rememberWorldStation(st);
    if (!opts || !opts.preserveFailoverCount) {
      state.consecutiveFailovers = 0;
      state.failoverIds.clear();
    }
    if (state.current && state.current.id === st.id) {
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
  audio.addEventListener('playing', () => {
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

  audio.addEventListener('waiting', () => {
    if (!state.wantPlay || !audio.getAttribute('src')) return;
    setStatus('buffering');
    armConnectTimer();
  });

  audio.addEventListener('stalled', () => {
    if (!state.wantPlay || !audio.getAttribute('src')) return;
    setStatus('buffering');
    armConnectTimer();
  });

  audio.addEventListener('error', () => {
    if (!audio.getAttribute('src')) return;
    const key = errorKey(audio.error && audio.error.code);
    if (state.wantPlay && scheduleReconnect(key)) return;
    handleTerminalError(key, insecureParams(), true);
  });

  audio.addEventListener('ended', () => {
    if (!state.wantPlay) return;
    if (scheduleReconnect('error.ended')) return;
    handleTerminalError('error.ended', null, true);
  });

  audio.addEventListener('pause', () => {
    if (!audio.paused || !state.wantPlay || !audio.getAttribute('src')) return;
    clearConnectTimer();
    stopStallWatchdog();
    state.wantPlay = false;
    state.interrupted = true;
    state.interruptedAt = Date.now();
    setStatus('interrupted');
  });

  window.addEventListener('offline', () => {
    if (state.wantPlay) {
      state.autoResumeOnOnline = true;
      releaseAudio();
      state.wantPlay = false;
      setStatus('error', 'error.offline');
    }
  });

  window.addEventListener('online', () => {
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
  }

  /* ---------- Langue de l'interface ---------- */
  let languageControlsBuilt = false;

  function nativeName(code) {
    const found = I18N.languages().find((l) => l.code === code);
    return found ? found.nativeName : code;
  }

  function changeLanguage(choice) {
    if (!I18N.setLanguage(choice).saved) showStorageWarning();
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
    if (state.view === 'home' || state.weatherData) loadWeather({ force: false });
    updateLanguageControls();
    updateSleepUi();
    paintAdConsentStatus();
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
      preferences: {
        theme: state.theme,
        sort: state.sort,
        language: I18N.getPreference(),
        autoFailover: state.autoFailover,
        dataSaver: state.dataSaver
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
        }
        syncFilterControls();
        if (state.view === 'home') renderHome(); else renderList();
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
    else if (btn.dataset.action === 'remove-custom') removeCustomStation(id);
  }
  [el.list, el.homeFavoritesList, el.recents, el.localList, el.momentList, el.picks].forEach((c) => {
    if (c) c.addEventListener('click', onStationClick);
  });
  if (el.btnHomeLocalMore) {
    el.btnHomeLocalMore.addEventListener('click', () => {
      const code = state.localCountryCode || detectLocalCountryCode();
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
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const visibleTabs = [...el.explorerTabs.querySelectorAll('.explorer-tab:not(.d-none)')];
      const idx = visibleTabs.indexOf(document.activeElement);
      if (idx === -1 || !visibleTabs.length) return;
      e.preventDefault();
      const next = visibleTabs[(idx + (e.key === 'ArrowRight' ? 1 : -1) + visibleTabs.length) % visibleTabs.length];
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
    state.filters[b.dataset.clear] = '';
    renderList();
  });
  el.clearHistory.addEventListener('click', () => {
    state.history = [];
    store.set(KEYS.history, []);
    renderRecents();
  });

  el.search.addEventListener('input', () => {
    state.filters.query = el.search.value;
    el.clearSearch.classList.toggle('d-none', !el.search.value);
    if (state.view !== 'home') renderList({ debounceWorld: true });
    else if (el.search.value.trim()) goTo('radios');
  });
  el.clearSearch.addEventListener('click', () => {
    state.filters.query = '';
    el.search.value = '';
    el.clearSearch.classList.add('d-none');
    if (state.view !== 'home') renderList();
    el.search.focus();
  });

  el.country.addEventListener('change', () => { state.filters.country = el.country.value; renderList(); });
  el.language.addEventListener('change', () => { state.filters.language = el.language.value; renderList(); });
  el.genre.addEventListener('change', () => {
    const v = el.genre.value;
    state.filters.family = v.startsWith('f:') ? v.slice(2) : '';
    state.filters.genre = v.startsWith('g:') ? v.slice(2) : ALL;
    renderList();
  });
  el.reset.addEventListener('click', () => { resetFilters(); renderList(); });
  if (el.sortSelect) {
    el.sortSelect.addEventListener('change', () => {
      const val = el.sortSelect.value;
      if (val === 'alpha' || val === 'popular' || val === 'recent') {
        state.sort = val;
        if (!store.set(KEYS.sort, val)) showStorageWarning();
        renderList();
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
  el.prev.addEventListener('click', () => stepStation(-1));
  el.next.addEventListener('click', () => stepStation(1));
  el.sheetPrev.addEventListener('click', () => stepStation(-1));
  el.sheetNext.addEventListener('click', () => stepStation(1));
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
  if (el.btnWeatherGeo) el.btnWeatherGeo.addEventListener('click', requestWeatherGeolocation);
  if (el.btnWeatherToggleCity) el.btnWeatherToggleCity.addEventListener('click', toggleCitySelector);
  if (el.btnWeatherRefresh) el.btnWeatherRefresh.addEventListener('click', () => loadWeather({ force: true }));
  if (el.btnWeatherCityGo) el.btnWeatherCityGo.addEventListener('click', submitCityWeather);
  if (el.weatherCityInput) {
    el.weatherCityInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCityWeather();
      }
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
    });
  }

  [el.playerFav, el.sheetFav].forEach((btn) => {
    if (btn) btn.addEventListener('click', () => { if (state.current) toggleFavorite(state.current.id); });
  });

  el.sleepOptions.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-sleep]');
    if (!btn) return;
    setSleepTimer(Number(btn.dataset.sleep));
  });

  el.sheetShare.addEventListener('click', shareCurrentStation);
  el.sheetLocate.addEventListener('click', () => {
    closeNowPlayingSheet();
    revealCurrent();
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

  /* Raccourcis clavier (ordinateur) */
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (document.activeElement && document.activeElement.isContentEditable)) {
      return;
    }
    if (e.key === '/' ) {
      e.preventDefault();
      el.search.focus();
    } else if ((e.key === ' ' || e.key.toLowerCase() === 'k') && state.current) {
      e.preventDefault();
      togglePlay();
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      state.muted = !state.muted;
      store.set(KEYS.muted, state.muted);
      applyVolume();
    } else if (e.key.toLowerCase() === 'f' && state.current) {
      e.preventDefault();
      toggleFavorite(state.current.id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepStation(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepStation(1);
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
    if (el.settingAutoFailover) el.settingAutoFailover.checked = state.autoFailover;
    if (el.settingDataSaver) el.settingDataSaver.checked = state.dataSaver;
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

    const savedWeatherLoc = store.get(KEYS.weatherLoc, null);
    if (savedWeatherLoc && typeof savedWeatherLoc === 'object' &&
        ((savedWeatherLoc.mode === 'coords' && Number.isFinite(savedWeatherLoc.lat) && Number.isFinite(savedWeatherLoc.lng)) ||
         (savedWeatherLoc.mode === 'city' && typeof savedWeatherLoc.city === 'string' && savedWeatherLoc.city.trim()))) {
      state.weatherLoc = savedWeatherLoc;
    }

    const savedSort = store.get(KEYS.sort, 'popular');
    state.sort = savedSort === 'alpha' || savedSort === 'recent' ? savedSort : 'popular';
    if (el.sortSelect) el.sortSelect.value = state.sort;

    applyView(viewFromHash(), false);
    loadWeather({ force: false });
    loadWorldBootstrap();
    setStatus('idle');
    updateLanguageControls();
    updateSleepUi();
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

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js').catch(() => { /* PWA facultative */ });
      });
    }
  }

  init();
})();
