/*
 * Omnira — Podcasts module (native JS, zero dependencies).
 * Uses safe DOM creation (textContent only, never innerHTML) and stores all state under
 * dedicated `radio.podcast.*` localStorage keys so radio persistence is untouched.
 */
(() => {
  'use strict';

  const KEYS = {
    favorites: 'radio.podcast.favorites',
    customFeeds: 'radio.podcast.customFeeds',
    history: 'radio.podcast.history',
    progress: 'radio.podcast.progress',
    feedCache: 'radio.podcast.feedCache'
  };

  const FEED_CACHE_TTL_MS = 15 * 60 * 1000;
  const MAX_CACHED_FEEDS = 12;
  const MAX_CACHED_EPISODES = 30;
  const MAX_HISTORY = 24;
  const MAX_PROGRESS = 150;
  const COMPLETION_THRESHOLD_SEC = 15;
  const CATEGORIES = ['news', 'culture', 'science', 'tech', 'history', 'society', 'design', 'business', 'other'];

  let bridge = null;
  let initialized = false;
  let activeFetchController = null;
  let activeFetchToken = 0;
  let playRequestToken = 0;

  const state = {
    sources: [],
    customFeeds: [],
    favorites: new Set(),
    history: [], // [{ podcastId, episodeId, podcastTitle, episodeTitle, imageUrl, audioUrl, durationSec, pubDate, playedAt, feedUrl }]
    progress: {}, // { [key]: { currentTime, durationSec, completed, updatedAt } }
    feedCache: {}, // { [feedUrl]: { ts, podcast } }
    loadedFeeds: new Map(), // feedUrl -> podcast object (with episodes)
    tab: 'all', // 'all' | 'favorites'
    category: '',
    language: '',
    query: '',
    episodeQuery: '',
    selectedPodcastId: '',
    detailLoading: false,
    detailError: '',
    currentPodcast: null,
    currentEpisode: null,
    currentQueue: [],
    playbackStatus: 'idle',
    playbackPlaying: false
  };

  const el = {};

  function $(id) { return document.getElementById(id); }

  function tr(key, params) {
    return window.I18N ? window.I18N.t(key, params) : key;
  }

  function trn(key, n, params) {
    return window.I18N ? window.I18N.tn(key, n, params) : key;
  }

  function lang() {
    return window.I18N ? window.I18N.getLanguage() : 'en';
  }

  function normalize(s) {
    return String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  }

  function isHttpUrl(value) {
    try {
      const u = new URL(String(value || '').trim());
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch (e) {
      return false;
    }
  }

  function resolveSafeImage(value) {
    if (!value) return '';
    try {
      const u = new URL(String(value).trim(), location.href);
      if (u.origin === location.origin) return u.href;
      return u.protocol === 'https:' ? u.href : '';
    } catch (e) {
      return '';
    }
  }

  function storageGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function progressKey(podcastId, episodeId) {
    return String(podcastId || '') + '::' + String(episodeId || '');
  }

  function formatSeconds(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    if (!total) return '0:00';
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  }

  function formatDate(iso) {
    if (!iso) return '';
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return '';
    try {
      return new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ts));
    } catch (e) {
      return iso.slice(0, 10);
    }
  }

  function categoryLabel(cat) {
    const key = CATEGORIES.includes(cat) ? cat : 'other';
    return tr('podcasts.cat.' + key);
  }

  function languageName(code) {
    const c = String(code || '').trim().toLowerCase().slice(0, 2);
    if (!c) return tr('data.unspecified');
    try {
      const names = new Intl.DisplayNames([lang()], { type: 'language' });
      const label = names.of(c);
      if (label) return label.charAt(0).toLocaleUpperCase(lang()) + label.slice(1);
    } catch (e) { /* fallback */ }
    return c.toUpperCase();
  }

  function makeIcon(className) {
    const i = document.createElement('i');
    i.className = 'bi ' + className;
    i.setAttribute('aria-hidden', 'true');
    return i;
  }

  function makeSvg(pathD, size = 16) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathD);
    svg.appendChild(path);
    return svg;
  }

  function makeArtwork(imageUrl, sizeClass = 'podcast-art') {
    const wrap = document.createElement('div');
    wrap.className = sizeClass;
    wrap.setAttribute('aria-hidden', 'true');
    const safeImg = resolveSafeImage(imageUrl);
    if (safeImg) {
      const img = document.createElement('img');
      img.src = safeImg;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        wrap.replaceChildren(makeIcon('bi-headphones'));
      }, { once: true });
      wrap.appendChild(img);
    } else {
      wrap.appendChild(makeIcon('bi-headphones'));
    }
    return wrap;
  }

  function normalizeSource(raw, isCustom = false) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim().slice(0, 120);
    const title = String(raw.title || '').trim().slice(0, 160);
    const feedUrl = String(raw.feedUrl || '').trim();
    if (!id || !title || !isHttpUrl(feedUrl)) return null;
    const cat = String(raw.category || 'other').trim().toLowerCase();
    return {
      id,
      title,
      author: String(raw.author || '').trim().slice(0, 120),
      description: String(raw.description || '').trim().slice(0, 500),
      category: CATEGORIES.includes(cat) ? cat : 'other',
      language: String(raw.language || '').trim().toLowerCase().slice(0, 5),
      feedUrl,
      website: isHttpUrl(raw.website) ? String(raw.website).trim() : '',
      imageUrl: resolveSafeImage(raw.imageUrl),
      custom: isCustom || raw.custom === true,
      addedAt: Number.isFinite(Number(raw.addedAt)) ? Number(raw.addedAt) : 0
    };
  }

  function rebuildSources() {
    const base = Array.isArray(window.PODCAST_SOURCES)
      ? window.PODCAST_SOURCES.map((s) => normalizeSource(s, false)).filter(Boolean)
      : [];
    const custom = state.customFeeds.map((s) => normalizeSource(s, true)).filter(Boolean);
    const seenUrls = new Set();
    state.sources = [];
    for (const s of [...custom, ...base]) {
      const key = s.feedUrl.replace(/\/$/, '').toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      // Merge cached artwork/metadata if previously fetched
      const cached = state.loadedFeeds.get(s.feedUrl) || state.feedCache[s.feedUrl]?.podcast;
      if (cached) {
        if (!s.imageUrl && cached.imageUrl) s.imageUrl = resolveSafeImage(cached.imageUrl);
        if (!s.author && cached.author) s.author = cached.author;
        if (!s.description && cached.description) s.description = cached.description;
        if (!s.website && cached.link) s.website = cached.link;
        if (!s.language && cached.language) s.language = String(cached.language).slice(0, 2);
      }
      state.sources.push(s);
    }
  }

  function getSourceById(id) {
    return state.sources.find((s) => s.id === id) || null;
  }

  function persistFeedCache() {
    const entries = Object.entries(state.feedCache)
      .filter(([, v]) => v && v.podcast && Number.isFinite(v.ts))
      .sort((a, b) => b[1].ts - a[1].ts)
      .slice(0, MAX_CACHED_FEEDS);
    const compact = {};
    for (const [url, item] of entries) {
      compact[url] = {
        ts: item.ts,
        podcast: {
          ...item.podcast,
          episodes: Array.isArray(item.podcast.episodes)
            ? item.podcast.episodes.slice(0, MAX_CACHED_EPISODES)
            : []
        }
      };
    }
    state.feedCache = compact;
    storageSet(KEYS.feedCache, compact);
  }

  function notifySyncChange() {
    if (bridge && typeof bridge.onSyncChange === 'function') bridge.onSyncChange();
  }

  function persistProgress() {
    const entries = Object.entries(state.progress)
      .filter(([, v]) => v && Number.isFinite(v.updatedAt))
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MAX_PROGRESS);
    const compact = {};
    for (const [k, v] of entries) compact[k] = v;
    state.progress = compact;
    if (!storageSet(KEYS.progress, compact) && bridge?.onStorageError) bridge.onStorageError();
    notifySyncChange();
  }

  function persistHistory() {
    state.history = state.history.slice(0, MAX_HISTORY);
    if (!storageSet(KEYS.history, state.history) && bridge?.onStorageError) bridge.onStorageError();
    notifySyncChange();
  }

  function persistFavorites() {
    if (!storageSet(KEYS.favorites, [...state.favorites]) && bridge?.onStorageError) bridge.onStorageError();
    notifySyncChange();
  }

  function getProgress(podcastId, episodeId) {
    const rec = state.progress[progressKey(podcastId, episodeId)];
    if (!rec || typeof rec !== 'object') return null;
    return {
      currentTime: Number.isFinite(rec.currentTime) ? Math.max(0, rec.currentTime) : 0,
      durationSec: Number.isFinite(rec.durationSec) ? Math.max(0, rec.durationSec) : 0,
      completed: rec.completed === true,
      updatedAt: Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0
    };
  }

  function saveProgress(podcastId, episodeId, currentTime, durationSec, completed = false) {
    if (!podcastId || !episodeId) return;
    const t = Math.max(0, Math.floor(Number(currentTime) || 0));
    const d = Math.max(0, Math.floor(Number(durationSec) || 0));
    const done = completed || (d > 30 && t >= d - COMPLETION_THRESHOLD_SEC);
    state.progress[progressKey(podcastId, episodeId)] = {
      currentTime: done ? 0 : t,
      durationSec: d,
      completed: done,
      updatedAt: Date.now()
    };
    persistProgress();
    paintProgressBars();
  }

  function recordHistory(podcast, episode) {
    if (!podcast || !episode) return;
    const entry = {
      podcastId: podcast.id,
      episodeId: episode.id,
      podcastTitle: podcast.title,
      episodeTitle: episode.title,
      imageUrl: resolveSafeImage(episode.imageUrl || podcast.imageUrl),
      audioUrl: episode.audioUrl,
      durationSec: episode.durationSec || 0,
      pubDate: episode.pubDate || '',
      feedUrl: podcast.feedUrl || '',
      playedAt: Date.now()
    };
    state.history = [
      entry,
      ...state.history.filter((h) => !(h.podcastId === entry.podcastId && h.episodeId === entry.episodeId))
    ].slice(0, MAX_HISTORY);
    persistHistory();
    if (el.view && !el.view.classList.contains('d-none') && !state.selectedPodcastId) {
      renderRecents();
    }
  }

  function isFavorite(podcastId) {
    return state.favorites.has(podcastId);
  }

  function toggleFavorite(podcastId) {
    const src = getSourceById(podcastId) || (state.currentPodcast && state.currentPodcast.id === podcastId ? state.currentPodcast : null);
    if (!src) return;
    const adding = !state.favorites.has(podcastId);
    if (adding) state.favorites.add(podcastId);
    else state.favorites.delete(podcastId);
    persistFavorites();
    paintFavoriteButtons();
    if (!state.selectedPodcastId) {
      renderCatalog();
    }
    if (bridge?.onPodcastFavoriteChanged) bridge.onPodcastFavoriteChanged(podcastId, adding);
    if (bridge?.showToast) {
      bridge.showToast(tr(adding ? 'podcasts.favAdded' : 'podcasts.favRemoved', { name: src.title }));
    }
  }

  function feedErrorMessage(code) {
    switch (code) {
      case 'invalid_url': return tr('podcasts.error.invalidUrl');
      case 'feed_too_large': return tr('podcasts.error.tooLarge');
      case 'invalid_feed': return tr('podcasts.error.invalidFeed');
      case 'feed_timeout': return tr('podcasts.error.timeout');
      case 'offline': return tr('podcasts.error.offline');
      default: return tr('podcasts.error.unreachable');
    }
  }

  async function fetchPodcastFeed(feedUrl, { forceRefresh = false, signal } = {}) {
    const now = Date.now();
    const cached = state.feedCache[feedUrl];
    if (!forceRefresh && cached && cached.podcast && (now - cached.ts) < FEED_CACHE_TTL_MS) {
      state.loadedFeeds.set(feedUrl, cached.podcast);
      return { ok: true, podcast: cached.podcast, fromCache: true };
    }

    if (navigator.onLine === false) {
      if (cached && cached.podcast) {
        state.loadedFeeds.set(feedUrl, cached.podcast);
        return { ok: true, podcast: cached.podcast, fromCache: true, offlineFallback: true };
      }
      return { ok: false, error: 'offline' };
    }

    const endpoint = '/api/podcasts?url=' + encodeURIComponent(feedUrl) + (forceRefresh ? '&refresh=1' : '');
    try {
      const res = await fetch(endpoint, { headers: { Accept: 'application/json' }, signal });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body || !body.podcast) {
        const code = (body && body.error) ? body.error : 'feed_unreachable';
        if (!forceRefresh && cached && cached.podcast) {
          state.loadedFeeds.set(feedUrl, cached.podcast);
          return { ok: true, podcast: cached.podcast, fromCache: true, staleFallback: true };
        }
        return { ok: false, error: code };
      }
      state.loadedFeeds.set(feedUrl, body.podcast);
      state.feedCache[feedUrl] = { ts: now, podcast: body.podcast };
      persistFeedCache();
      rebuildSources();
      return { ok: true, podcast: body.podcast, fromCache: false };
    } catch (err) {
      if (err && err.name === 'AbortError') return { ok: false, aborted: true };
      if (cached && cached.podcast) {
        state.loadedFeeds.set(feedUrl, cached.podcast);
        return { ok: true, podcast: cached.podcast, fromCache: true, staleFallback: true };
      }
      return { ok: false, error: 'feed_unreachable' };
    }
  }

  function mergePodcastWithSource(src, fetched) {
    if (!fetched) return { ...src, episodes: [] };
    return {
      ...src,
      title: fetched.title || src.title,
      author: fetched.author || src.author,
      description: fetched.description || src.description,
      imageUrl: resolveSafeImage(fetched.imageUrl || src.imageUrl),
      website: isHttpUrl(fetched.link) ? fetched.link : src.website,
      language: src.language || String(fetched.language || '').slice(0, 2),
      feedType: fetched.feedType || '',
      episodes: Array.isArray(fetched.episodes) ? fetched.episodes : []
    };
  }

  function fillFilters() {
    if (!el.category || !el.language) return;
    const prevCat = state.category;
    const prevLang = state.language;

    const catSet = new Set(state.sources.map((s) => s.category));
    const catOpts = [new Option(tr('podcasts.allCategories'), '')];
    CATEGORIES.filter((c) => catSet.has(c)).forEach((c) => {
      catOpts.push(new Option(categoryLabel(c), c));
    });
    el.category.replaceChildren(...catOpts);
    el.category.value = catSet.has(prevCat) ? prevCat : '';
    state.category = el.category.value;

    const langSet = new Set(state.sources.map((s) => s.language).filter(Boolean));
    const langOpts = [new Option(tr('podcasts.allLanguages'), '')];
    [...langSet].sort((a, b) => languageName(a).localeCompare(languageName(b), lang())).forEach((code) => {
      langOpts.push(new Option(languageName(code), code));
    });
    el.language.replaceChildren(...langOpts);
    el.language.value = langSet.has(prevLang) ? prevLang : '';
    state.language = el.language.value;
  }

  function filteredSources() {
    const q = normalize(state.query);
    return state.sources.filter((s) => {
      if (state.tab === 'favorites' && !state.favorites.has(s.id)) return false;
      if (state.category && s.category !== state.category) return false;
      if (state.language && s.language !== state.language) return false;
      if (q) {
        const hay = normalize([s.title, s.author, s.description, categoryLabel(s.category)].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function buildPodcastCard(src) {
    const col = document.createElement('div');
    col.className = 'col';

    const card = document.createElement('article');
    card.className = 'card podcast-card h-100';
    card.dataset.podcastId = src.id;
    if (state.currentPodcast && state.currentPodcast.id === src.id) {
      card.classList.add('is-current');
      if (state.playbackPlaying) card.classList.add('is-playing');
    }

    const body = document.createElement('div');
    body.className = 'card-body d-flex flex-column gap-2';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'podcast-card-main';
    mainBtn.dataset.action = 'open';
    mainBtn.setAttribute('aria-label', tr('podcasts.openAria', { name: src.title }));

    const art = makeArtwork(src.imageUrl, 'podcast-art');
    const info = document.createElement('div');
    info.className = 'min-w-0 flex-grow-1 text-start';

    const title = document.createElement('div');
    title.className = 'podcast-card-title';
    title.textContent = src.title;

    const meta = document.createElement('div');
    meta.className = 'podcast-card-meta';
    const metaParts = [];
    if (src.author) metaParts.push(src.author);
    metaParts.push(categoryLabel(src.category));
    if (src.language) metaParts.push(languageName(src.language));
    meta.textContent = metaParts.join(' · ');

    info.append(title, meta);
    mainBtn.append(art, info);

    const desc = document.createElement('p');
    desc.className = 'podcast-card-desc mb-0';
    desc.textContent = src.description || tr('podcasts.noDescription');

    const foot = document.createElement('div');
    foot.className = 'podcast-card-foot mt-auto';

    const openHint = document.createElement('button');
    openHint.type = 'button';
    openHint.className = 'btn btn-sm btn-outline-secondary btn-touch podcast-open-btn';
    openHint.dataset.action = 'open';
    openHint.append(makeIcon('bi-headphones'), document.createTextNode(' ' + tr('podcasts.viewEpisodes')));

    const favBtn = document.createElement('button');
    favBtn.type = 'button';
    favBtn.className = 'btn btn-outline-secondary btn-icon podcast-fav-btn';
    favBtn.dataset.action = 'favorite';
    favBtn.dataset.podcastId = src.id;
    applyFavButtonState(favBtn, src.id, src.title);

    foot.append(openHint, favBtn);
    if (src.custom) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-outline-secondary btn-icon podcast-del-btn';
      delBtn.dataset.action = 'remove';
      delBtn.setAttribute('aria-label', tr('podcasts.removeCustomAria', { name: src.title }));
      delBtn.title = tr('podcasts.removeCustom');
      delBtn.appendChild(makeSvg('M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5zm3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0V6z M14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1 0-2H5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1h2.5a1 1 0 0 1 1 1zM4.118 4 4 4.059V13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4.059L11.882 4H4.118zM6 2h4v1H6V2z', 15));
      foot.appendChild(delBtn);
    }

    body.append(mainBtn, desc, foot);
    card.appendChild(body);
    col.appendChild(card);
    return col;
  }

  function applyFavButtonState(btn, podcastId, titleText) {
    const on = state.favorites.has(podcastId);
    btn.classList.toggle('is-fav-active', on);
    btn.setAttribute('aria-pressed', String(on));
    const label = tr(on ? 'podcasts.favRemoveAria' : 'podcasts.favAddAria', { name: titleText || '' });
    btn.setAttribute('aria-label', label);
    btn.title = tr(on ? 'podcasts.favRemove' : 'podcasts.favAdd');
    btn.replaceChildren(makeIcon(on ? 'bi-heart-fill' : 'bi-heart'));
  }

  function paintFavoriteButtons() {
    document.querySelectorAll('.podcast-fav-btn[data-podcast-id]').forEach((btn) => {
      const id = btn.dataset.podcastId;
      const src = getSourceById(id) || (state.currentPodcast && state.currentPodcast.id === id ? state.currentPodcast : null);
      applyFavButtonState(btn, id, src ? src.title : '');
    });
    if (el.detailFav && state.selectedPodcastId) {
      const src = getSourceById(state.selectedPodcastId);
      const on = state.favorites.has(state.selectedPodcastId);
      el.detailFav.classList.toggle('is-fav-active', on);
      el.detailFav.setAttribute('aria-pressed', String(on));
      el.detailFav.setAttribute('aria-label', tr(on ? 'podcasts.favRemoveAria' : 'podcasts.favAddAria', { name: src ? src.title : '' }));
      el.detailFav.replaceChildren(
        makeIcon(on ? 'bi-heart-fill' : 'bi-heart'),
        document.createTextNode(' ' + tr(on ? 'podcasts.favRemove' : 'podcasts.favAdd'))
      );
    }
  }

  function renderRecents() {
    if (!el.recentsSection || !el.recentsList) return;
    if (!state.history.length) {
      el.recentsSection.classList.add('d-none');
      el.recentsList.replaceChildren();
      return;
    }
    el.recentsSection.classList.remove('d-none');
    const items = state.history.slice(0, 6).map((h) => {
      const col = document.createElement('div');
      col.className = 'col';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'podcast-recent-card w-100';
      btn.dataset.podcastId = h.podcastId;
      btn.dataset.episodeId = h.episodeId;

      const prog = getProgress(h.podcastId, h.episodeId);
      const dur = (prog && prog.durationSec) || h.durationSec || 0;
      const cur = prog ? prog.currentTime : 0;
      const pct = dur > 0 ? Math.min(100, Math.round((cur / dur) * 100)) : 0;
      const isActive = state.currentEpisode && state.currentEpisode.id === h.episodeId && state.currentPodcast && state.currentPodcast.id === h.podcastId;

      const art = makeArtwork(h.imageUrl, 'podcast-art podcast-art-sm');
      const txt = document.createElement('div');
      txt.className = 'min-w-0 flex-grow-1 text-start';

      const t = document.createElement('div');
      t.className = 'fw-semibold small text-truncate';
      t.textContent = h.episodeTitle;

      const sub = document.createElement('div');
      sub.className = 'podcast-recent-meta text-truncate tabular-nums';
      const parts = [h.podcastTitle];
      if (prog && prog.completed) parts.push(tr('podcasts.completed'));
      else if (cur > 5 && dur > 0) parts.push(tr('podcasts.resumeAt', { time: formatSeconds(cur) }));
      else if (dur > 0) parts.push(formatSeconds(dur));
      sub.textContent = parts.join(' · ');

      txt.append(t, sub);
      if (pct > 0 && !(prog && prog.completed)) {
        const track = document.createElement('div');
        track.className = 'podcast-progress-track mt-1';
        track.setAttribute('aria-hidden', 'true');
        const bar = document.createElement('div');
        bar.className = 'podcast-progress-fill';
        bar.style.width = pct + '%';
        track.appendChild(bar);
        txt.appendChild(track);
      }

      const playGlyph = document.createElement('span');
      playGlyph.className = 'podcast-recent-play';
      playGlyph.setAttribute('aria-hidden', 'true');
      playGlyph.appendChild(makeIcon(isActive && state.playbackPlaying ? 'bi-pause-fill' : 'bi-play-fill'));

      btn.append(art, txt, playGlyph);
      col.appendChild(btn);
      return col;
    });
    el.recentsList.replaceChildren(...items);
  }

  function renderCatalog() {
    if (!el.list || !el.catalogWrap || !el.detailWrap) return;
    el.catalogWrap.classList.remove('d-none');
    el.detailWrap.classList.add('d-none');

    if (el.tabAll) {
      el.tabAll.classList.toggle('active', state.tab === 'all');
      el.tabAll.setAttribute('aria-pressed', String(state.tab === 'all'));
    }
    if (el.tabFavs) {
      el.tabFavs.classList.toggle('active', state.tab === 'favorites');
      el.tabFavs.setAttribute('aria-pressed', String(state.tab === 'favorites'));
    }

    renderRecents();
    const list = filteredSources();

    if (el.count) {
      el.count.textContent = trn('podcasts.count', list.length);
    }

    if (!list.length) {
      el.list.replaceChildren();
      if (el.empty) {
        el.empty.classList.remove('d-none');
        if (el.emptyText) {
          el.emptyText.textContent = state.tab === 'favorites'
            ? tr('podcasts.emptyFavorites')
            : tr('podcasts.emptyNoMatch');
        }
      }
      return;
    }

    if (el.empty) el.empty.classList.add('d-none');
    el.list.replaceChildren(...list.map(buildPodcastCard));
  }

  async function toggleOfflineEpisode(podcast, episode, button) {
    const offlineStore = window.OMNIRA_PODCAST_OFFLINE;
    if (!offlineStore || !button) return;
    button.disabled = true;
    try {
      const downloaded = await offlineStore.isDownloaded(podcast.id, episode.id);
      if (downloaded) {
        await offlineStore.remove(podcast.id, episode.id);
        button.dataset.downloaded = 'false';
        button.classList.remove('btn-accent');
        button.classList.add('btn-outline-secondary');
        button.replaceChildren(makeIcon('bi-download'));
        button.title = tr('podcasts.downloadOffline');
        button.setAttribute('aria-label', button.title);
        if (bridge?.showToast) bridge.showToast(tr('podcasts.offlineRemoved'));
      } else {
        button.replaceChildren(makeIcon('bi-hourglass-split'));
        button.title = tr('podcasts.downloading');
        button.setAttribute('aria-label', button.title);
        await offlineStore.download(podcast, episode);
        button.dataset.downloaded = 'true';
        button.classList.remove('btn-outline-secondary');
        button.classList.add('btn-accent');
        button.replaceChildren(makeIcon('bi-check2-circle'));
        button.title = tr('podcasts.removeOffline');
        button.setAttribute('aria-label', button.title);
        if (bridge?.showToast) bridge.showToast(tr('podcasts.offlineDownloaded'));
      }
    } catch (e) {
      button.replaceChildren(makeIcon('bi-download'));
      button.title = tr('podcasts.downloadOffline');
      button.setAttribute('aria-label', button.title);
      if (bridge?.showToast) bridge.showToast(tr('podcasts.offlineDownloadError'));
    } finally {
      button.disabled = false;
    }
  }

  function renderEpisodeRow(podcast, ep, queue) {
    const row = document.createElement('article');
    row.className = 'podcast-episode';
    row.dataset.podcastId = podcast.id;
    row.dataset.episodeId = ep.id;

    const isCurrent = state.currentPodcast && state.currentPodcast.id === podcast.id
      && state.currentEpisode && state.currentEpisode.id === ep.id;
    const isPlaying = isCurrent && state.playbackPlaying;
    row.classList.toggle('is-current', isCurrent);
    row.classList.toggle('is-playing', isPlaying);

    const prog = getProgress(podcast.id, ep.id);
    const dur = (prog && prog.durationSec) || ep.durationSec || 0;
    const cur = prog ? prog.currentTime : 0;
    const completed = prog ? prog.completed : false;
    const pct = dur > 0 ? Math.min(100, Math.round((cur / dur) * 100)) : 0;

    const head = document.createElement('div');
    head.className = 'podcast-episode-head';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'btn ' + (isCurrent ? 'btn-accent' : 'btn-outline-secondary') + ' btn-icon podcast-ep-play';
    playBtn.dataset.action = 'play-episode';
    playBtn.setAttribute('aria-label', tr(isPlaying ? 'podcasts.pauseEpisodeAria' : 'podcasts.playEpisodeAria', { title: ep.title }));
    playBtn.appendChild(makeIcon(isPlaying ? 'bi-pause-fill' : 'bi-play-fill'));

    const info = document.createElement('div');
    info.className = 'min-w-0 flex-grow-1';

    const title = document.createElement('h4');
    title.className = 'podcast-ep-title';
    title.textContent = ep.title;

    const meta = document.createElement('div');
    meta.className = 'podcast-ep-meta tabular-nums';
    const metaParts = [];
    const dateStr = formatDate(ep.pubDate);
    if (dateStr) metaParts.push(dateStr);
    if (dur > 0) metaParts.push(formatSeconds(dur));
    if (completed) metaParts.push(tr('podcasts.completed'));
    else if (cur > 5) metaParts.push(tr('podcasts.resumeAt', { time: formatSeconds(cur) }));
    meta.textContent = metaParts.join(' · ');

    info.append(title, meta);
    head.append(playBtn, info);

    row.appendChild(head);

    if (ep.description) {
      const desc = document.createElement('p');
      desc.className = 'podcast-ep-desc mb-0';
      desc.textContent = ep.description;
      row.appendChild(desc);
    }

    const foot = document.createElement('div');
    foot.className = 'podcast-ep-foot';

    const progWrap = document.createElement('div');
    progWrap.className = 'podcast-ep-progress flex-grow-1';
    if (pct > 0 && !completed) {
      const track = document.createElement('div');
      track.className = 'podcast-progress-track';
      track.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('div');
      fill.className = 'podcast-progress-fill';
      fill.style.width = pct + '%';
      track.appendChild(fill);
      progWrap.appendChild(track);
    } else if (completed) {
      const doneNote = document.createElement('span');
      doneNote.className = 'small text-accent d-inline-flex align-items-center gap-1';
      doneNote.append(
        makeSvg('M13.485 1.929a.75.75 0 0 1 1.06 1.06l-8.25 8.25a.75.75 0 0 1-1.06 0l-3.75-3.75a.75.75 0 1 1 1.06-1.06l3.22 3.22 7.72-7.72z', 14),
        document.createTextNode(tr('podcasts.completed'))
      );
      progWrap.appendChild(doneNote);
    }

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'btn btn-sm ' + (isCurrent ? 'btn-accent' : 'btn-outline-secondary') + ' btn-touch podcast-ep-action';
    actionBtn.dataset.action = 'play-episode';
    actionBtn.textContent = isPlaying
      ? tr('player.pause')
      : (cur > 5 && !completed ? tr('podcasts.resume') : tr('podcasts.listen'));

    const queueBtn = document.createElement('button');
    queueBtn.type = 'button';
    queueBtn.className = 'btn btn-outline-secondary btn-icon btn-sm podcast-ep-queue';
    queueBtn.dataset.action = 'queue-episode';
    queueBtn.setAttribute('aria-label', tr('podcasts.addToQueue'));
    queueBtn.title = tr('podcasts.addToQueue');
    queueBtn.appendChild(makeIcon('bi-plus-lg'));

    const offlineBtn = document.createElement('button');
    offlineBtn.type = 'button';
    offlineBtn.className = 'btn btn-outline-secondary btn-icon btn-sm podcast-ep-download';
    offlineBtn.dataset.action = 'offline-episode';
    offlineBtn.setAttribute('aria-label', tr('podcasts.downloadOffline'));
    offlineBtn.title = tr('podcasts.downloadOffline');
    offlineBtn.appendChild(makeIcon('bi-download'));
    if (window.OMNIRA_PODCAST_OFFLINE && typeof window.OMNIRA_PODCAST_OFFLINE.isDownloaded === 'function') {
      window.OMNIRA_PODCAST_OFFLINE.isDownloaded(podcast.id, ep.id).then((downloaded) => {
        if (!offlineBtn.isConnected) return;
        offlineBtn.dataset.downloaded = downloaded ? 'true' : 'false';
        offlineBtn.classList.toggle('btn-accent', downloaded);
        offlineBtn.classList.toggle('btn-outline-secondary', !downloaded);
        offlineBtn.replaceChildren(makeIcon(downloaded ? 'bi-check2-circle' : 'bi-download'));
        offlineBtn.title = tr(downloaded ? 'podcasts.removeOffline' : 'podcasts.downloadOffline');
        offlineBtn.setAttribute('aria-label', offlineBtn.title);
      }).catch(() => {});
    }

    foot.append(progWrap, actionBtn, queueBtn, offlineBtn);
    row.appendChild(foot);

    row.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      if (btn.dataset.action === 'play-episode') {
        playEpisode(podcast, ep, queue);
      } else if (btn.dataset.action === 'queue-episode') {
        if (bridge?.enqueuePodcastEpisode) bridge.enqueuePodcastEpisode(podcast, ep, queue);
      } else if (btn.dataset.action === 'offline-episode') {
        toggleOfflineEpisode(podcast, ep, btn);
      }
    });

    return row;
  }

  function renderDetail(podcast) {
    if (!el.detailWrap || !el.catalogWrap) return;
    el.catalogWrap.classList.add('d-none');
    el.detailWrap.classList.remove('d-none');

    if (el.detailArt) {
      el.detailArt.replaceChildren(...makeArtwork(podcast.imageUrl, 'podcast-art podcast-art-lg').childNodes);
    }
    if (el.detailTitle) el.detailTitle.textContent = podcast.title;
    if (el.detailMeta) {
      const parts = [];
      if (podcast.author) parts.push(podcast.author);
      parts.push(categoryLabel(podcast.category));
      if (podcast.language) parts.push(languageName(podcast.language));
      el.detailMeta.textContent = parts.join(' · ');
    }
    if (el.detailDesc) {
      el.detailDesc.textContent = podcast.description || tr('podcasts.noDescription');
    }
    if (el.detailWebsite) {
      if (podcast.website && isHttpUrl(podcast.website)) {
        el.detailWebsite.href = podcast.website;
        el.detailWebsite.classList.remove('d-none');
      } else {
        el.detailWebsite.classList.add('d-none');
      }
    }
    if (el.detailRemove) {
      el.detailRemove.classList.toggle('d-none', !podcast.custom);
    }
    paintFavoriteButtons();

    if (el.detailLoading) el.detailLoading.classList.toggle('d-none', !state.detailLoading);
    if (el.detailError) {
      if (state.detailError) {
        el.detailError.classList.remove('d-none');
        if (el.detailErrorText) el.detailErrorText.textContent = feedErrorMessage(state.detailError);
      } else {
        el.detailError.classList.add('d-none');
      }
    }

    const q = normalize(state.episodeQuery);
    const allEpisodes = Array.isArray(podcast.episodes) ? podcast.episodes : [];
    const visibleEpisodes = q
      ? allEpisodes.filter((ep) => normalize(ep.title + ' ' + (ep.description || '')).includes(q))
      : allEpisodes;

    if (el.epCount) {
      el.epCount.textContent = state.detailLoading ? '' : trn('podcasts.episodeCount', visibleEpisodes.length);
    }

    if (!el.episodesList) return;
    if (state.detailLoading && !allEpisodes.length) {
      el.episodesList.replaceChildren();
      if (el.epEmpty) el.epEmpty.classList.add('d-none');
      return;
    }

    if (!visibleEpisodes.length) {
      el.episodesList.replaceChildren();
      if (el.epEmpty && !state.detailError) {
        el.epEmpty.classList.remove('d-none');
        el.epEmpty.textContent = q ? tr('podcasts.noEpisodeMatch') : tr('podcasts.noEpisodes');
      } else if (el.epEmpty) {
        el.epEmpty.classList.add('d-none');
      }
      return;
    }

    if (el.epEmpty) el.epEmpty.classList.add('d-none');
    el.episodesList.replaceChildren(...visibleEpisodes.map((ep) => renderEpisodeRow(podcast, ep, allEpisodes)));
  }

  async function openPodcast(podcastId, { forceRefresh = false } = {}) {
    const src = getSourceById(podcastId);
    if (!src) return;
    state.selectedPodcastId = src.id;
    state.episodeQuery = '';
    if (el.epSearch) el.epSearch.value = '';
    state.detailError = '';

    if (activeFetchController) {
      try { activeFetchController.abort(); } catch (e) { /* ignored */ }
    }
    const token = ++activeFetchToken;
    const cached = state.loadedFeeds.get(src.feedUrl) || state.feedCache[src.feedUrl]?.podcast || null;
    state.detailLoading = !cached || forceRefresh;
    renderDetail(mergePodcastWithSource(src, cached));

    const controller = new AbortController();
    activeFetchController = controller;
    const result = await fetchPodcastFeed(src.feedUrl, { forceRefresh, signal: controller.signal });
    if (token !== activeFetchToken || state.selectedPodcastId !== src.id) return;

    state.detailLoading = false;
    if (result.aborted) return;
    if (!result.ok) {
      state.detailError = result.error || 'feed_unreachable';
      renderDetail(mergePodcastWithSource(src, cached));
      return;
    }
    state.detailError = '';
    if (result.offlineFallback || result.staleFallback) {
      if (bridge?.showToast) bridge.showToast(tr('podcasts.showingCached'));
    }
    const updatedSrc = getSourceById(src.id) || src;
    renderDetail(mergePodcastWithSource(updatedSrc, result.podcast));
  }

  function closeDetail() {
    state.selectedPodcastId = '';
    state.detailLoading = false;
    state.detailError = '';
    if (activeFetchController) {
      try { activeFetchController.abort(); } catch (e) { /* ignored */ }
      activeFetchController = null;
    }
    renderCatalog();
  }

  async function playEpisode(podcast, episode, queue) {
    if (!podcast || !episode || !isHttpUrl(episode.audioUrl)) {
      if (bridge?.showToast) bridge.showToast(tr('podcasts.error.invalidAudio'));
      return;
    }
    if (
      state.currentPodcast && state.currentPodcast.id === podcast.id
      && state.currentEpisode && state.currentEpisode.id === episode.id
    ) {
      if (bridge?.toggleCurrent) bridge.toggleCurrent();
      return;
    }
    const requestToken = ++playRequestToken;
    let playbackEpisode = { ...episode };
    const offlineStore = window.OMNIRA_PODCAST_OFFLINE;
    if (offlineStore && typeof offlineStore.getObjectUrl === 'function') {
      try {
        const localUrl = await offlineStore.getObjectUrl(podcast.id, episode.id);
        if (requestToken !== playRequestToken) return;
        if (localUrl) playbackEpisode.audioUrl = localUrl;
        else if (navigator.onLine === false) {
          if (bridge?.showToast) bridge.showToast(tr('podcasts.offlineNotAvailable'));
          return;
        }
      } catch (e) {
        if (navigator.onLine === false) {
          if (bridge?.showToast) bridge.showToast(tr('podcasts.offlineNotAvailable'));
          return;
        }
      }
    } else if (navigator.onLine === false) {
      if (bridge?.showToast) bridge.showToast(tr('podcasts.offlineNotAvailable'));
      return;
    }
    const list = Array.isArray(queue) && queue.length ? queue : [episode];
    state.currentPodcast = {
      id: podcast.id,
      title: podcast.title,
      author: podcast.author || '',
      category: podcast.category || 'other',
      language: podcast.language || '',
      feedUrl: podcast.feedUrl || '',
      website: podcast.website || '',
      imageUrl: resolveSafeImage(podcast.imageUrl)
    };
    state.currentEpisode = { ...episode };
    state.currentQueue = list;
    const saved = getProgress(podcast.id, episode.id);
    const startAt = saved && !saved.completed && saved.currentTime > 3 ? saved.currentTime : 0;
    recordHistory(state.currentPodcast, state.currentEpisode);
    if (bridge?.playPodcastEpisode) {
      bridge.playPodcastEpisode(state.currentPodcast, playbackEpisode, startAt, list);
    }
    paintEpisodeStates();
  }

  async function resumeFromHistory(podcastId, episodeId) {
    const h = state.history.find((item) => item.podcastId === podcastId && item.episodeId === episodeId);
    if (!h) return;
    if (state.currentPodcast && state.currentPodcast.id === h.podcastId && state.currentEpisode && state.currentEpisode.id === h.episodeId) {
      if (bridge?.toggleCurrent) bridge.toggleCurrent();
      return;
    }
    const src = getSourceById(podcastId);
    const cached = src ? (state.loadedFeeds.get(src.feedUrl) || state.feedCache[src.feedUrl]?.podcast) : null;
    if (src && cached && Array.isArray(cached.episodes)) {
      const ep = cached.episodes.find((e) => e.id === episodeId);
      if (ep) {
        playEpisode(mergePodcastWithSource(src, cached), ep, cached.episodes);
        return;
      }
    }
    // Play immediately from stored history entry if audioUrl is valid
    if (isHttpUrl(h.audioUrl)) {
      const fallbackPodcast = src || {
        id: h.podcastId,
        title: h.podcastTitle,
        author: '',
        category: 'other',
        language: '',
        feedUrl: h.feedUrl || '',
        website: '',
        imageUrl: h.imageUrl || ''
      };
      const fallbackEp = {
        id: h.episodeId,
        title: h.episodeTitle,
        description: '',
        audioUrl: h.audioUrl,
        pubDate: h.pubDate || '',
        durationSec: h.durationSec || 0,
        imageUrl: h.imageUrl || ''
      };
      playEpisode(fallbackPodcast, fallbackEp, [fallbackEp]);
    }
  }

  function stepEpisode(delta) {
    if (!state.currentPodcast || !state.currentEpisode || state.currentQueue.length < 2) return false;
    const idx = state.currentQueue.findIndex((e) => e.id === state.currentEpisode.id);
    if (idx === -1) return false;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= state.currentQueue.length) return false;
    const nextEp = state.currentQueue[nextIdx];
    playEpisode(state.currentPodcast, nextEp, state.currentQueue);
    return true;
  }

  function paintEpisodeStates() {
    document.querySelectorAll('.podcast-episode').forEach((row) => {
      const isCur = state.currentPodcast && state.currentEpisode
        && row.dataset.podcastId === state.currentPodcast.id
        && row.dataset.episodeId === state.currentEpisode.id;
      const isPlay = isCur && state.playbackPlaying;
      row.classList.toggle('is-current', !!isCur);
      row.classList.toggle('is-playing', !!isPlay);
      const iconBtn = row.querySelector('.podcast-ep-play');
      if (iconBtn) {
        iconBtn.classList.toggle('btn-accent', !!isCur);
        iconBtn.classList.toggle('btn-outline-secondary', !isCur);
        iconBtn.replaceChildren(makeIcon(isPlay ? 'bi-pause-fill' : 'bi-play-fill'));
      }
      const actionBtn = row.querySelector('.podcast-ep-action');
      if (actionBtn) {
        actionBtn.classList.toggle('btn-accent', !!isCur);
        actionBtn.classList.toggle('btn-outline-secondary', !isCur);
        if (isPlay) {
          actionBtn.textContent = tr('player.pause');
        } else {
          const prog = getProgress(row.dataset.podcastId, row.dataset.episodeId);
          actionBtn.textContent = prog && prog.currentTime > 5 && !prog.completed
            ? tr('podcasts.resume')
            : tr('podcasts.listen');
        }
      }
    });
    document.querySelectorAll('.podcast-card').forEach((card) => {
      const isCur = state.currentPodcast && card.dataset.podcastId === state.currentPodcast.id;
      card.classList.toggle('is-current', !!isCur);
      card.classList.toggle('is-playing', !!(isCur && state.playbackPlaying));
    });
    if (el.view && !el.view.classList.contains('d-none') && !state.selectedPodcastId) {
      renderRecents();
    }
  }

  function paintProgressBars() {
    document.querySelectorAll('.podcast-episode').forEach((row) => {
      const prog = getProgress(row.dataset.podcastId, row.dataset.episodeId);
      if (!prog) return;
      const meta = row.querySelector('.podcast-ep-meta');
      const ep = state.selectedPodcastId === row.dataset.podcastId
        ? (state.loadedFeeds.get(getSourceById(row.dataset.podcastId)?.feedUrl || '')?.episodes || []).find((e) => e.id === row.dataset.episodeId)
        : null;
      if (meta && ep) {
        const parts = [];
        const dateStr = formatDate(ep.pubDate);
        if (dateStr) parts.push(dateStr);
        const dur = prog.durationSec || ep.durationSec || 0;
        if (dur > 0) parts.push(formatSeconds(dur));
        if (prog.completed) parts.push(tr('podcasts.completed'));
        else if (prog.currentTime > 5) parts.push(tr('podcasts.resumeAt', { time: formatSeconds(prog.currentTime) }));
        meta.textContent = parts.join(' · ');
      }
      const progWrap = row.querySelector('.podcast-ep-progress');
      if (progWrap) {
        const dur = prog.durationSec || (ep ? ep.durationSec : 0) || 0;
        const pct = dur > 0 ? Math.min(100, Math.round((prog.currentTime / dur) * 100)) : 0;
        if (prog.completed) {
          const doneNote = document.createElement('span');
          doneNote.className = 'small text-accent d-inline-flex align-items-center gap-1';
          doneNote.append(
            makeSvg('M13.485 1.929a.75.75 0 0 1 1.06 1.06l-8.25 8.25a.75.75 0 0 1-1.06 0l-3.75-3.75a.75.75 0 1 1 1.06-1.06l3.22 3.22 7.72-7.72z', 14),
            document.createTextNode(tr('podcasts.completed'))
          );
          progWrap.replaceChildren(doneNote);
        } else if (pct > 0) {
          const track = document.createElement('div');
          track.className = 'podcast-progress-track';
          track.setAttribute('aria-hidden', 'true');
          const fill = document.createElement('div');
          fill.className = 'podcast-progress-fill';
          fill.style.width = pct + '%';
          track.appendChild(fill);
          progWrap.replaceChildren(track);
        }
      }
    });
  }

  function syncPlaybackState({ podcastId, episodeId, status, playing }) {
    state.playbackStatus = status || 'idle';
    state.playbackPlaying = Boolean(playing);
    if (!podcastId || !episodeId) {
      state.currentPodcast = null;
      state.currentEpisode = null;
      state.currentQueue = [];
    }
    paintEpisodeStates();
  }

  function removeCustomFeed(podcastId) {
    const idx = state.customFeeds.findIndex((f) => f.id === podcastId);
    if (idx === -1) return;
    const removed = state.customFeeds[idx];
    state.customFeeds.splice(idx, 1);
    storageSet(KEYS.customFeeds, state.customFeeds);
    state.favorites.delete(podcastId);
    persistFavorites();
    rebuildSources();
    fillFilters();
    if (state.selectedPodcastId === podcastId) closeDetail();
    else renderCatalog();
    notifySyncChange();
    if (bridge?.showToast) bridge.showToast(tr('podcasts.customRemoved', { name: removed.title }));
  }

  async function submitCustomPodcast() {
    if (!el.customUrl || !el.customError || !el.btnSaveCustom) return;
    const rawUrl = el.customUrl.value.trim();
    const rawName = el.customName ? el.customName.value.trim() : '';
    const rawCat = el.customCat ? el.customCat.value : 'other';

    if (!isHttpUrl(rawUrl)) {
      el.customError.textContent = tr('podcasts.error.invalidUrl');
      el.customError.classList.remove('d-none');
      el.customUrl.focus();
      return;
    }

    el.customError.classList.add('d-none');
    el.btnSaveCustom.disabled = true;
    const origLabel = el.btnSaveCustom.textContent;
    el.btnSaveCustom.textContent = tr('podcasts.validatingFeed');

    const result = await fetchPodcastFeed(rawUrl, { forceRefresh: true });
    el.btnSaveCustom.disabled = false;
    el.btnSaveCustom.textContent = origLabel;

    if (!result.ok || !result.podcast) {
      el.customError.textContent = feedErrorMessage(result.error || 'invalid_feed');
      el.customError.classList.remove('d-none');
      return;
    }

    const dup = state.sources.find((s) => s.feedUrl.replace(/\/$/, '').toLowerCase() === result.podcast.feedUrl.replace(/\/$/, '').toLowerCase());
    if (dup) {
      if (window.bootstrap && el.customModal) {
        const inst = window.bootstrap.Modal.getInstance(el.customModal);
        if (inst) inst.hide();
      }
      if (bridge?.showToast) bridge.showToast(tr('podcasts.alreadyExists', { name: dup.title }));
      openPodcast(dup.id);
      return;
    }

    const slug = normalize(rawName || result.podcast.title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'podcast';
    const entry = {
      id: 'pod-custom-' + slug + '-' + Date.now().toString(36),
      title: rawName || result.podcast.title,
      author: result.podcast.author || '',
      description: result.podcast.description || '',
      category: CATEGORIES.includes(rawCat) ? rawCat : 'other',
      language: String(result.podcast.language || '').slice(0, 2),
      feedUrl: result.podcast.feedUrl,
      website: result.podcast.link || '',
      imageUrl: resolveSafeImage(result.podcast.imageUrl),
      custom: true,
      addedAt: Date.now()
    };

    state.customFeeds.unshift(entry);
    if (!storageSet(KEYS.customFeeds, state.customFeeds) && bridge?.onStorageError) bridge.onStorageError();
    rebuildSources();
    fillFilters();
    notifySyncChange();

    el.customUrl.value = '';
    if (el.customName) el.customName.value = '';
    if (window.bootstrap && el.customModal) {
      const inst = window.bootstrap.Modal.getInstance(el.customModal);
      if (inst) inst.hide();
    }
    if (bridge?.showToast) bridge.showToast(tr('podcasts.customAdded', { name: entry.title }));
    openPodcast(entry.id);
  }

  function revealCurrentPodcast() {
    if (!state.currentPodcast) return;
    if (bridge?.goToPodcasts) bridge.goToPodcasts();
    openPodcast(state.currentPodcast.id);
  }

  function setSearchQuery(q) {
    state.query = String(q || '');
    if (el.view && !el.view.classList.contains('d-none') && !state.selectedPodcastId) {
      renderCatalog();
    }
  }

  function refreshLanguage() {
    if (!initialized) return;
    fillFilters();
    if (el.view && !el.view.classList.contains('d-none')) {
      if (state.selectedPodcastId) {
        const src = getSourceById(state.selectedPodcastId);
        if (src) renderDetail(mergePodcastWithSource(src, state.loadedFeeds.get(src.feedUrl) || state.feedCache[src.feedUrl]?.podcast));
      } else {
        renderCatalog();
      }
    }
  }

  function getBackupData() {
    return {
      podcastFavorites: [...state.favorites],
      customPodcasts: state.customFeeds
    };
  }

  function importBackupData(data) {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.customPodcasts)) {
      const existing = new Set(state.customFeeds.map((f) => f.feedUrl.replace(/\/$/, '').toLowerCase()));
      data.customPodcasts.slice(0, 100).forEach((raw) => {
        const norm = normalizeSource(raw, true);
        if (!norm) return;
        const key = norm.feedUrl.replace(/\/$/, '').toLowerCase();
        if (!existing.has(key)) {
          existing.add(key);
          state.customFeeds.push(norm);
        }
      });
      storageSet(KEYS.customFeeds, state.customFeeds);
    }
    if (Array.isArray(data.podcastFavorites)) {
      data.podcastFavorites.slice(0, 200).forEach((id) => {
        if (typeof id === 'string' && id && id.length <= 120) state.favorites.add(id);
      });
      persistFavorites();
    }
    rebuildSources();
    fillFilters();
    if (el.view && !el.view.classList.contains('d-none')) {
      if (!state.selectedPodcastId) renderCatalog();
    }
  }

  function getSyncSnapshot() {
    const progressEntries = Object.entries(state.progress)
      .filter(([, v]) => v && Number.isFinite(v.updatedAt))
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, 100);
    const podcastProgress = {};
    for (const [k, v] of progressEntries) podcastProgress[k] = v;
    return {
      podcastFavorites: [...state.favorites].slice(0, 200),
      customPodcasts: state.customFeeds.slice(0, 100),
      podcastHistory: state.history.slice(0, MAX_HISTORY).map((h) => ({
        podcastId: String(h.podcastId || '').slice(0, 120),
        episodeId: String(h.episodeId || '').slice(0, 160),
        podcastTitle: String(h.podcastTitle || '').slice(0, 140),
        episodeTitle: String(h.episodeTitle || '').slice(0, 180),
        imageUrl: resolveSafeImage(h.imageUrl),
        audioUrl: isHttpUrl(h.audioUrl) ? String(h.audioUrl).slice(0, 500) : '',
        durationSec: Number.isFinite(Number(h.durationSec)) ? Math.max(0, Math.floor(Number(h.durationSec))) : 0,
        pubDate: String(h.pubDate || '').slice(0, 48),
        feedUrl: isHttpUrl(h.feedUrl) ? String(h.feedUrl).slice(0, 500) : '',
        playedAt: Number.isFinite(Number(h.playedAt)) ? Math.max(0, Math.floor(Number(h.playedAt))) : 0
      })),
      podcastProgress
    };
  }

  function applySyncSnapshot(data, replace) {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.customPodcasts)) {
      const next = [];
      const seen = new Set();
      const mergeList = replace ? data.customPodcasts : data.customPodcasts.concat(state.customFeeds);
      mergeList.forEach((raw) => {
        const norm = normalizeSource(raw, true);
        if (!norm) return;
        const key = norm.feedUrl.replace(/\/$/, '').toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        next.push(norm);
      });
      state.customFeeds = next.slice(0, 100);
      storageSet(KEYS.customFeeds, state.customFeeds);
    }
    if (Array.isArray(data.podcastFavorites)) {
      const nextFavs = replace ? new Set() : new Set(state.favorites);
      data.podcastFavorites.slice(0, 200).forEach((id) => {
        if (typeof id === 'string' && id && id.length <= 120) nextFavs.add(id);
      });
      state.favorites = nextFavs;
      storageSet(KEYS.favorites, [...state.favorites]);
    }
    if (Array.isArray(data.podcastHistory)) {
      const byKey = new Map();
      const combined = replace ? data.podcastHistory : data.podcastHistory.concat(state.history);
      combined.forEach((raw) => {
        if (!raw || typeof raw !== 'object' || !raw.podcastId || !raw.episodeId) return;
        const key = `${raw.podcastId}::${raw.episodeId}`;
        const prev = byKey.get(key);
        const ts = Number(raw.playedAt) || 0;
        if (!prev || ts >= (Number(prev.playedAt) || 0)) {
          byKey.set(key, {
            podcastId: String(raw.podcastId).slice(0, 120),
            episodeId: String(raw.episodeId).slice(0, 160),
            podcastTitle: String(raw.podcastTitle || '').slice(0, 140),
            episodeTitle: String(raw.episodeTitle || '').slice(0, 180),
            imageUrl: resolveSafeImage(raw.imageUrl),
            audioUrl: isHttpUrl(raw.audioUrl) ? String(raw.audioUrl) : '',
            durationSec: Number.isFinite(Number(raw.durationSec)) ? Math.max(0, Math.floor(Number(raw.durationSec))) : 0,
            pubDate: String(raw.pubDate || ''),
            feedUrl: isHttpUrl(raw.feedUrl) ? String(raw.feedUrl) : '',
            playedAt: ts
          });
        }
      });
      state.history = [...byKey.values()].sort((a, b) => b.playedAt - a.playedAt).slice(0, MAX_HISTORY);
      storageSet(KEYS.history, state.history);
    }
    if (data.podcastProgress && typeof data.podcastProgress === 'object' && !Array.isArray(data.podcastProgress)) {
      const merged = replace ? {} : { ...state.progress };
      Object.entries(data.podcastProgress).forEach(([k, v]) => {
        if (!k || k.length > 240 || !v || typeof v !== 'object') return;
        const incomingTs = Number(v.updatedAt) || 0;
        const localTs = merged[k] ? (Number(merged[k].updatedAt) || 0) : -1;
        if (replace || incomingTs >= localTs) {
          merged[k] = {
            currentTime: Number.isFinite(Number(v.currentTime)) ? Math.max(0, Math.floor(Number(v.currentTime))) : 0,
            durationSec: Number.isFinite(Number(v.durationSec)) ? Math.max(0, Math.floor(Number(v.durationSec))) : 0,
            completed: v.completed === true,
            updatedAt: incomingTs
          };
        }
      });
      const entries = Object.entries(merged)
        .sort((a, b) => (Number(b[1].updatedAt) || 0) - (Number(a[1].updatedAt) || 0))
        .slice(0, MAX_PROGRESS);
      const compact = {};
      for (const [k, v] of entries) compact[k] = v;
      state.progress = compact;
      storageSet(KEYS.progress, compact);
    }

    rebuildSources();
    fillFilters();
    paintFavoriteButtons();
    paintProgressBars();
    if (el.view && !el.view.classList.contains('d-none')) {
      if (!state.selectedPodcastId) {
        renderRecents();
        renderCatalog();
      }
    }
  }

  function getCatalogSummary() {
    return state.sources.map((s) => ({
      id: s.id,
      kind: 'podcast',
      name: s.title,
      genre: s.category || 'podcast',
      country: '',
      language: s.language || '',
      description: s.description || '',
      author: s.author || '',
      imageUrl: s.imageUrl || ''
    }));
  }

  function getFavoriteTitles() {
    return [...state.favorites].map((id) => {
      const s = getSourceById(id);
      return s ? s.title : '';
    }).filter(Boolean);
  }

  function getRecentEpisodeTitles() {
    return state.history.slice(0, 8).map((h) => h.podcastTitle ? `${h.podcastTitle}: ${h.episodeTitle}` : h.episodeTitle).filter(Boolean);
  }

  function bindEvents() {
    if (el.tabAll) {
      el.tabAll.addEventListener('click', () => {
        state.tab = 'all';
        renderCatalog();
      });
    }
    if (el.tabFavs) {
      el.tabFavs.addEventListener('click', () => {
        state.tab = 'favorites';
        renderCatalog();
      });
    }
    if (el.category) {
      el.category.addEventListener('change', () => {
        state.category = el.category.value;
        renderCatalog();
      });
    }
    if (el.language) {
      el.language.addEventListener('change', () => {
        state.language = el.language.value;
        renderCatalog();
      });
    }
    if (el.reset) {
      el.reset.addEventListener('click', () => {
        state.tab = 'all';
        state.category = '';
        state.language = '';
        state.query = '';
        if (bridge?.clearGlobalSearch) bridge.clearGlobalSearch();
        fillFilters();
        renderCatalog();
      });
    }
    if (el.clearHistory) {
      el.clearHistory.addEventListener('click', () => {
        state.history = [];
        persistHistory();
        renderRecents();
      });
    }
    if (el.recentsList) {
      el.recentsList.addEventListener('click', (e) => {
        const btn = e.target.closest('.podcast-recent-card');
        if (!btn) return;
        resumeFromHistory(btn.dataset.podcastId, btn.dataset.episodeId);
      });
    }
    if (el.list) {
      el.list.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const card = btn.closest('.podcast-card');
        if (!card) return;
        const id = card.dataset.podcastId;
        if (btn.dataset.action === 'open') openPodcast(id);
        else if (btn.dataset.action === 'favorite') toggleFavorite(id);
        else if (btn.dataset.action === 'remove') removeCustomFeed(id);
      });
    }
    if (el.detailBack) el.detailBack.addEventListener('click', closeDetail);
    if (el.detailFav) {
      el.detailFav.addEventListener('click', () => {
        if (state.selectedPodcastId) toggleFavorite(state.selectedPodcastId);
      });
    }
    if (el.detailRefresh) {
      el.detailRefresh.addEventListener('click', () => {
        if (state.selectedPodcastId) openPodcast(state.selectedPodcastId, { forceRefresh: true });
      });
    }
    if (el.detailRetry) {
      el.detailRetry.addEventListener('click', () => {
        if (state.selectedPodcastId) openPodcast(state.selectedPodcastId, { forceRefresh: true });
      });
    }
    if (el.detailRemove) {
      el.detailRemove.addEventListener('click', () => {
        if (state.selectedPodcastId) removeCustomFeed(state.selectedPodcastId);
      });
    }
    if (el.epSearch) {
      el.epSearch.addEventListener('input', () => {
        state.episodeQuery = el.epSearch.value;
        const src = getSourceById(state.selectedPodcastId);
        if (src) {
          renderDetail(mergePodcastWithSource(src, state.loadedFeeds.get(src.feedUrl) || state.feedCache[src.feedUrl]?.podcast));
        }
      });
    }
    if (el.btnSaveCustom) el.btnSaveCustom.addEventListener('click', submitCustomPodcast);
    [el.customUrl, el.customName].forEach((inp) => {
      if (inp) inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submitCustomPodcast(); }
      });
    });
    if (el.customModal) {
      el.customModal.addEventListener('show.bs.modal', () => {
        if (el.customError) el.customError.classList.add('d-none');
      });
    }
  }

  function cacheElements() {
    el.view = $('podcasts-view');
    el.catalogWrap = $('podcasts-catalog-wrap');
    el.detailWrap = $('podcast-detail-wrap');
    el.tabAll = $('podcast-tab-all');
    el.tabFavs = $('podcast-tab-favs');
    el.category = $('podcast-filter-category');
    el.language = $('podcast-filter-language');
    el.reset = $('podcast-btn-reset');
    el.count = $('podcast-result-count');
    el.list = $('podcast-list');
    el.empty = $('podcast-empty-state');
    el.emptyText = $('podcast-empty-text');
    el.recentsSection = $('podcast-recents-section');
    el.recentsList = $('podcast-recents-list');
    el.clearHistory = $('podcast-clear-history');

    el.detailBack = $('podcast-detail-back');
    el.detailArt = $('podcast-detail-art');
    el.detailTitle = $('podcast-detail-title');
    el.detailMeta = $('podcast-detail-meta');
    el.detailDesc = $('podcast-detail-desc');
    el.detailFav = $('podcast-detail-fav');
    el.detailRefresh = $('podcast-detail-refresh');
    el.detailWebsite = $('podcast-detail-website');
    el.detailRemove = $('podcast-detail-remove');
    el.detailLoading = $('podcast-detail-loading');
    el.detailError = $('podcast-detail-error');
    el.detailErrorText = $('podcast-detail-error-text');
    el.detailRetry = $('podcast-detail-retry');
    el.epSearch = $('podcast-episode-search');
    el.epCount = $('podcast-episode-count');
    el.episodesList = $('podcast-episodes-list');
    el.epEmpty = $('podcast-episodes-empty');

    el.customModal = $('custom-podcast-modal');
    el.customError = $('custom-podcast-error');
    el.customUrl = $('custom-podcast-url');
    el.customName = $('custom-podcast-name');
    el.customCat = $('custom-podcast-category');
    el.btnSaveCustom = $('btn-save-custom-podcast');
  }

  function init(appBridge) {
    bridge = appBridge || null;
    if (initialized) return;
    initialized = true;
    cacheElements();

    const savedFavs = storageGet(KEYS.favorites, []);
    state.favorites = new Set((Array.isArray(savedFavs) ? savedFavs : []).filter((id) => typeof id === 'string' && id && id.length <= 120));

    const savedCustom = storageGet(KEYS.customFeeds, []);
    state.customFeeds = Array.isArray(savedCustom) ? savedCustom.map((f) => normalizeSource(f, true)).filter(Boolean) : [];

    const savedHistory = storageGet(KEYS.history, []);
    state.history = Array.isArray(savedHistory)
      ? savedHistory.filter((h) => h && typeof h.podcastId === 'string' && typeof h.episodeId === 'string' && isHttpUrl(h.audioUrl)).slice(0, MAX_HISTORY)
      : [];

    const savedProgress = storageGet(KEYS.progress, {});
    state.progress = savedProgress && typeof savedProgress === 'object' && !Array.isArray(savedProgress) ? savedProgress : {};

    const savedCache = storageGet(KEYS.feedCache, {});
    state.feedCache = savedCache && typeof savedCache === 'object' && !Array.isArray(savedCache) ? savedCache : {};

    rebuildSources();
    fillFilters();
    bindEvents();
  }

  function onViewEnter() {
    if (!initialized) return;
    fillFilters();
    if (state.selectedPodcastId) {
      const src = getSourceById(state.selectedPodcastId);
      if (src) {
        renderDetail(mergePodcastWithSource(src, state.loadedFeeds.get(src.feedUrl) || state.feedCache[src.feedUrl]?.podcast));
        return;
      }
      state.selectedPodcastId = '';
    }
    renderCatalog();
  }

  function canStepEpisode(delta) {
    if (!state.currentPodcast || !state.currentEpisode || state.currentQueue.length < 2) return false;
    const idx = state.currentQueue.findIndex((e) => e.id === state.currentEpisode.id);
    if (idx === -1) return false;
    const nextIdx = idx + delta;
    return nextIdx >= 0 && nextIdx < state.currentQueue.length;
  }

  function getPlaybackQueueState() {
    if (!state.currentPodcast || !state.currentEpisode || !Array.isArray(state.currentQueue) || !state.currentQueue.length) {
      return null;
    }
    const idx = state.currentQueue.findIndex((e) => e.id === state.currentEpisode.id);
    const upcomingEpisodes = idx >= 0 ? state.currentQueue.slice(idx + 1, idx + 12) : [];
    return {
      podcast: state.currentPodcast,
      currentEpisode: state.currentEpisode,
      upcomingEpisodes
    };
  }

  async function playShowLatestEpisode(podcastId) {
    const src = getSourceById(podcastId);
    if (!src) return false;
    let feed = state.loadedFeeds.get(src.feedUrl) || state.feedCache[src.feedUrl]?.podcast || null;
    if (!feed || !Array.isArray(feed.episodes) || !feed.episodes.length) {
      const result = await fetchPodcastFeed(src.feedUrl, {});
      if (result.ok && result.podcast) feed = result.podcast;
    }
    const episodes = feed && Array.isArray(feed.episodes) ? feed.episodes : [];
    if (!episodes.length) return false;
    const merged = mergePodcastWithSource(src, feed);
    const preferred = episodes.find((ep) => {
      const p = getProgress(src.id, ep.id);
      return !(p && p.completed);
    }) || episodes[0];
    await playEpisode(merged, preferred, episodes);
    return true;
  }

  window.OMNIRA_PODCASTS = {
    init,
    onViewEnter,
    openPodcast,
    closeDetail,
    refreshLanguage,
    setSearchQuery,
    syncPlaybackState,
    saveProgress,
    getProgress,
    isFavorite,
    toggleFavorite,
    playEpisode,
    playShowLatestEpisode,
    stepEpisode,
    canStepEpisode,
    getPlaybackQueueState,
    revealCurrentPodcast,
    getBackupData,
    importBackupData,
    getSyncSnapshot,
    applySyncSnapshot,
    getCatalogSummary,
    getFavoriteTitles,
    getRecentEpisodeTitles,
    getSourceById,
    formatSeconds
  };
})();
