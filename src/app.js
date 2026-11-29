// Tuneline für Android und iOS: Tabs unten, Mini-Player, Jetzt läuft mit Songtext, Musik vom Handy oder vom PC.
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { App } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { MediaSession } from '@jofr/capacitor-media-session';
import { parseBlob } from 'music-metadata';
import { h, $, dialog, confirm, prompt, toast } from './ui.js';
import { applyTheme, ACCENTS } from './theme.js';
import { icon, svg, logoSvg } from './icons.js';
import { Player } from './player.js';
import i18n from './i18n.js';
import * as store from './storage.js';

const P = new Player();
P.noGraph = true;
const S = { settings: {}, songs: [], byId: new Map(), playlists: [], tab: 'home', stack: [], libView: 'songs', search: '' };
const t = (k, v) => i18n.t(S.settings.language, k, v);
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const cmp = (a, b) => collator.compare(a || '', b || '');
const fmtTime = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
};
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const songOf = (id) => S.byId.get(id) || null;
const titleOf = (s) => (s && (s.title || s.name)) || '–';
const artistOf = (s) => (s && s.artist) || t('unknownArtist');
const hueFor = (x) => {
  let hh = 0;
  for (const c of String(x || '')) hh = (hh * 31 + c.charCodeAt(0)) % 360;
  return hh;
};

// ---------------------------------------------------------------- Speichern
function saveLib() {
  store.saveJson('library.json', { version: 1, songs: S.songs, playlists: S.playlists });
}
function saveSettings() {
  store.saveJson('settings.json', S.settings);
}
function index() {
  S.byId = new Map(S.songs.map((s) => [s.id, s]));
}
function theme() {
  const dark = S.settings.mode === 'dark' || (S.settings.mode !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  applyTheme(S.settings.accent || '#84cc16', dark, 'standard');
  if (store.native) StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {});
}

// ---------------------------------------------------------------- Cover und Kacheln
function coverEl(s, size, cls = '') {
  const url = s && s.cover ? store.coverUrl(s.cover) : '';
  const el = h('div', { class: `cover ${cls}`, style: size ? { width: `${size}px`, height: `${size}px` } : {} });
  if (url) el.append(h('img', { src: url, alt: '', draggable: 'false' }));
  else el.append(h('div', { class: 'ph', style: { '--h': hueFor((s && (s.album || s.artist)) || '') }, html: svg('note', Math.round((size || 120) * 0.42)) }));
  return el;
}
function albums() {
  const map = new Map();
  for (const s of S.songs) {
    if (!s.album) continue;
    const k = `${s.album.toLowerCase()}\u0001${(s.albumArtist || s.artist || '').toLowerCase()}`;
    let a = map.get(k);
    if (!a) map.set(k, (a = { key: k, name: s.album, artist: s.albumArtist || s.artist || '', songs: [], cover: null, added: 0 }));
    a.songs.push(s);
    if (!a.cover && s.cover) a.cover = s;
    a.added = Math.max(a.added, s.added || 0);
  }
  return [...map.values()];
}
function artists() {
  const map = new Map();
  for (const s of S.songs) {
    const n = s.albumArtist || s.artist;
    if (!n) continue;
    const k = n.toLowerCase();
    let a = map.get(k);
    if (!a) map.set(k, (a = { key: k, name: n, songs: [], cover: null }));
    a.songs.push(s);
    if (!a.cover && s.cover) a.cover = s;
  }
  return [...map.values()];
}
const trackSort = (list) => list.slice().sort((a, b) => (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0) || cmp(a.title, b.title));

// ---------------------------------------------------------------- Abspielen
function play(ids, i = 0) {
  if (!ids.length) return;
  P.playList(ids, i);
}
function songRow(s, ids, i, opts = {}) {
  const el = h('div', { class: `row ${P.path === s.id ? 'now' : ''}`, 'data-id': s.id },
    opts.num ? h('span', { class: 'num', text: s.track || i + 1 }) : coverEl(s, 46),
    h('div', { class: 'tt' }, h('span', { class: 'name', text: titleOf(s) }), h('span', { class: 'sub', text: [artistOf(s), opts.album !== false ? s.album : ''].filter(Boolean).join(' · ') })),
    h('button', { class: 'icon-btn', html: svg('more', 18), onclick: (e) => {
      e.stopPropagation();
      songSheet(s, opts);
    } }));
  el.addEventListener('click', () => play(ids, i));
  let timer = null;
  el.addEventListener('touchstart', () => {
    timer = setTimeout(() => {
      timer = null;
      songSheet(s, opts);
    }, 550);
  }, { passive: true });
  el.addEventListener('touchend', () => clearTimeout(timer));
  el.addEventListener('touchmove', () => clearTimeout(timer), { passive: true });
  return el;
}

// Aktionen als Blatt von unten
function sheet(title, items) {
  return new Promise((res) => {
    const close = (v) => {
      root.classList.remove('in');
      setTimeout(() => root.remove(), 200);
      res(v);
    };
    const root = h('div', { class: 'sheet-wrap', onclick: (e) => {
      if (e.target === root) close(null);
    } }, h('div', { class: 'sheet' },
      title ? h('div', { class: 'sheet-title', text: title }) : null,
      ...items.filter(Boolean).map((it) => h('button', { class: `sheet-item ${it.danger ? 'danger' : ''}`, onclick: () => {
        close(it.value);
        if (it.run) it.run();
      } }, it.icon ? icon(it.icon, 20) : null, h('span', { text: it.label })))));
    document.body.append(root);
    requestAnimationFrame(() => root.classList.add('in'));
  });
}
function songSheet(s, opts = {}) {
  sheet(titleOf(s), [
    { label: t('playNext'), icon: 'next', run: () => {
      P.playNext([s.id]);
      toast(t('addedNext', { n: 1 }));
    } },
    { label: t('addToQueue'), icon: 'queue', run: () => {
      P.enqueue([s.id]);
      toast(t('addedQueue', { n: 1 }));
    } },
    { label: t('addToPlaylist'), icon: 'list', run: () => playlistPicker([s.id]) },
    { label: s.liked ? t('unlike') : t('like'), icon: 'heart', run: () => {
      s.liked = !s.liked;
      saveLib();
      render();
    } },
    s.album ? { label: t('goToAlbum'), icon: 'album', run: () => push({ kind: 'album', key: `${s.album.toLowerCase()}\u0001${(s.albumArtist || s.artist || '').toLowerCase()}` }) } : null,
    opts.playlist ? { label: t('removeFromPlaylist'), icon: 'close', run: () => {
      const pl = S.playlists.find((p) => p.id === opts.playlist);
      pl.ids.splice(opts.index, 1);
      saveLib();
      render();
    } } : null,
    { label: t('deleteSong'), icon: 'trash', danger: true, run: () => deleteSongs([s.id]) },
  ]);
}
async function deleteSongs(ids) {
  const r = await confirm(t('trashTitle'), (ids.length === 1 ? t('deleteSongOne', { name: titleOf(songOf(ids[0])) }) : t('deleteSongText', { n: ids.length })), [{ label: t('cancel'), value: 'cancel' }, { label: t('delete'), value: 'ok', danger: true }]);
  if (r !== 'ok') return;
  const drop = new Set(ids);
  if (drop.has(P.path)) P.next(true);
  for (const id of ids) {
    const s = songOf(id);
    if (s) await store.removeFile(s.file);
  }
  S.songs = S.songs.filter((s) => !drop.has(s.id));
  for (const pl of S.playlists) pl.ids = pl.ids.filter((x) => !drop.has(x));
  P.queue = P.queue.filter((x) => !drop.has(x));
  P.pos = Math.min(P.pos, P.queue.length - 1);
  index();
  saveLib();
  render();
}
async function playlistPicker(ids) {
  const v = await sheet(t('addToPlaylist'), [{ label: t('newPlaylist'), icon: 'plus', value: '__new' }, ...S.playlists.map((p) => ({ label: p.name, icon: 'list', value: p.id }))]);
  if (!v) return;
  let pl = S.playlists.find((p) => p.id === v);
  if (v === '__new') {
    const name = await prompt(t('newPlaylist'), t('playlistName'), '', { okLabel: t('create'), cancelLabel: t('cancel') });
    if (!name || !name.trim()) return;
    pl = { id: uid(), name: name.trim(), ids: [] };
    S.playlists.push(pl);
  }
  pl.ids.push(...ids);
  saveLib();
  toast(t('addedToPlaylist', { n: ids.length, name: pl.name }));
}

// ---------------------------------------------------------------- Ansichten
function push(view) {
  S.stack.push(view);
  render();
  $('#content').scrollTop = 0;
}
function back() {
  if (S.stack.length) {
    S.stack.pop();
    render();
    return true;
  }
  return false;
}
function header(title, { back: canBack = false, actions = [] } = {}) {
  return h('header', { class: 'top' },
    canBack ? h('button', { class: 'icon-btn', html: svg('back', 22), onclick: back }) : h('span', { class: 'logo', html: logoSvg(28) }),
    h('h1', { text: title }), h('div', { class: 'spacer' }), ...actions);
}
function emptyState() {
  return h('div', { class: 'empty' }, h('div', { html: logoSvg(76) }), h('h2', { text: t('welcomeTitle') }), h('p', { text: t('mWelcome') }),
    h('button', { class: 'btn primary big', onclick: importFiles }, icon('file', 18), t('mImport')),
    h('button', { class: 'btn big', onclick: pcDialog }, icon('computer', 18), t('mFromPc')));
}
function viewHome() {
  const box = h('div', { class: 'page' });
  if (!S.songs.length) return box.append(emptyState()), box;
  const hr = new Date().getHours();
  box.append(h('h2', { class: 'greet', text: t(hr >= 5 && hr < 11 ? 'goodMorning' : hr >= 11 && hr < 18 ? 'goodDay' : 'goodEvening') }));
  const recent = S.songs.filter((s) => s.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed);
  if (recent.length) box.append(h('div', { class: 'quick' }, recent.slice(0, 6).map((s) => h('button', { class: 'quick-item', onclick: () => play(recent.slice(0, 50).map((x) => x.id), recent.indexOf(s)) }, coverEl(s, 52), h('span', { class: 'name', text: titleOf(s) })))));
  const al = albums().sort((a, b) => b.added - a.added).slice(0, 12);
  if (al.length) box.append(h('h3', { text: t('newlyAdded') }), h('div', { class: 'shelf' }, al.map(albumCard)));
  const top = S.songs.filter((s) => s.plays).sort((a, b) => b.plays - a.plays).slice(0, 10);
  if (top.length) box.append(h('h3', { text: t('mostPlayed') }), ...top.map((s, i) => songRow(s, top.map((x) => x.id), i)));
  return box;
}
function albumCard(a) {
  return h('button', { class: 'card', onclick: () => push({ kind: 'album', key: a.key }) }, coverEl(a.cover || a.songs[0], 0), h('span', { class: 'name', text: a.name }), h('span', { class: 'sub', text: a.artist }));
}
function viewLibrary() {
  const box = h('div', { class: 'page' });
  const views = [['songs', t('songs')], ['albums', t('albums')], ['artists', t('artists')], ['playlists', t('playlists')], ['liked', t('liked')]];
  box.append(h('div', { class: 'chips' }, views.map(([k, l]) => h('button', { class: `chip ${S.libView === k ? 'on' : ''}`, text: l, onclick: () => {
    S.libView = k;
    render();
  } }))));
  if (!S.songs.length) return box.append(emptyState()), box;
  if (S.libView === 'songs' || S.libView === 'liked') {
    const list = (S.libView === 'liked' ? S.songs.filter((s) => s.liked) : S.songs).slice().sort((a, b) => cmp(a.title, b.title));
    const ids = list.map((s) => s.id);
    if (list.length) box.append(h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => play(ids, 0) }, icon('play', 16), t('play')), h('button', { class: 'btn', onclick: () => shuffle(ids) }, icon('shuffle', 16), t('shuffle'))));
    renderLong(box, list, (s, i) => songRow(s, ids, i));
    if (!list.length) box.append(h('p', { class: 'hint', text: t('nothingHere') }));
  } else if (S.libView === 'albums') {
    box.append(h('div', { class: 'grid' }, albums().sort((a, b) => cmp(a.name, b.name)).map(albumCard)));
  } else if (S.libView === 'artists') {
    for (const a of artists().sort((x, y) => cmp(x.name, y.name))) {
      box.append(h('div', { class: 'row', onclick: () => push({ kind: 'artist', key: a.key }) }, coverEl(a.cover || a.songs[0], 46, 'round'), h('div', { class: 'tt' }, h('span', { class: 'name', text: a.name }), h('span', { class: 'sub', text: t('songsN', { n: a.songs.length }) }))));
    }
  } else {
    box.append(h('button', { class: 'row', onclick: async () => {
      const name = await prompt(t('newPlaylist'), t('playlistName'), '', { okLabel: t('create'), cancelLabel: t('cancel') });
      if (name && name.trim()) {
        S.playlists.push({ id: uid(), name: name.trim(), ids: [] });
        saveLib();
        render();
      }
    } }, h('div', { class: 'cover plus', html: svg('plus', 22) }), h('div', { class: 'tt' }, h('span', { class: 'name', text: t('newPlaylist') }))));
    for (const p of S.playlists) {
      const first = p.ids.map(songOf).find((s) => s && s.cover);
      box.append(h('div', { class: 'row', onclick: () => push({ kind: 'playlist', key: p.id }) }, coverEl(first, 46), h('div', { class: 'tt' }, h('span', { class: 'name', text: p.name }), h('span', { class: 'sub', text: t('songsN', { n: p.ids.length }) }))));
    }
  }
  return box;
}
// lange Listen in Häppchen bauen, damit es flüssig bleibt
function renderLong(box, list, make) {
  const wrap = h('div');
  box.append(wrap);
  let i = 0;
  const step = () => {
    const end = Math.min(list.length, i + 80);
    for (; i < end; i++) wrap.append(make(list[i], i));
    if (i < list.length) requestAnimationFrame(step);
  };
  step();
}
function shuffle(ids) {
  if (!P.shuffle) P.setShuffle(true);
  S.settings.shuffle = true;
  saveSettings();
  play(ids, Math.floor(Math.random() * ids.length));
}
function detail(v) {
  let title = '';
  let list = [];
  let cover = null;
  let opts = {};
  if (v.kind === 'album') {
    const a = albums().find((x) => x.key === v.key);
    if (!a) return h('div');
    title = a.name;
    list = trackSort(a.songs);
    cover = a.cover || a.songs[0];
    opts = { num: true, album: false };
  } else if (v.kind === 'artist') {
    const a = artists().find((x) => x.key === v.key);
    if (!a) return h('div');
    title = a.name;
    list = a.songs.slice().sort((x, y) => cmp(x.album, y.album) || (x.track || 0) - (y.track || 0));
    cover = a.cover || a.songs[0];
  } else if (v.kind === 'playlist') {
    const pl = S.playlists.find((p) => p.id === v.key);
    if (!pl) return h('div');
    title = pl.name;
    list = pl.ids.map(songOf).filter(Boolean);
    cover = list.find((s) => s.cover);
    opts = { playlist: pl.id };
  }
  const ids = list.map((s) => s.id);
  const box = h('div', { class: 'page detail' },
    h('div', { class: 'hero' }, coverEl(cover, 0, 'big'), h('h2', { text: title }), h('div', { class: 'sub', text: t('songsN', { n: list.length }) }),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => play(ids, 0) }, icon('play', 16), t('play')), h('button', { class: 'btn', onclick: () => shuffle(ids) }, icon('shuffle', 16), t('shuffle')),
        v.kind === 'playlist' ? h('button', { class: 'icon-btn', html: svg('more', 18), onclick: () => playlistSheet(v.key) }) : null)));
  list.forEach((s, i) => box.append(songRow(s, ids, i, { ...opts, index: i })));
  return box;
}
function playlistSheet(id) {
  const pl = S.playlists.find((p) => p.id === id);
  sheet(pl.name, [
    { label: t('rename'), icon: 'edit', run: async () => {
      const name = await prompt(t('rename'), t('playlistName'), pl.name, { okLabel: t('save'), cancelLabel: t('cancel') });
      if (name && name.trim()) {
        pl.name = name.trim();
        saveLib();
        render();
      }
    } },
    { label: t('deletePlaylist'), icon: 'trash', danger: true, run: () => {
      S.playlists = S.playlists.filter((p) => p !== pl);
      saveLib();
      back();
    } },
  ]);
}
function viewSearch() {
  const box = h('div', { class: 'page' });
  const input = h('input', { class: 'input search', type: 'search', placeholder: t('searchPh'), value: S.search, oninput: (e) => {
    S.search = e.target.value;
    fill();
  } });
  const out = h('div');
  const fill = () => {
    const q = S.search.trim().toLowerCase();
    out.replaceChildren();
    if (!q) return;
    const words = q.split(/\s+/);
    const hit = S.songs.filter((s) => words.every((w) => `${s.title} ${s.artist} ${s.album}`.toLowerCase().includes(w))).slice(0, 200);
    const ids = hit.map((s) => s.id);
    hit.forEach((s, i) => out.append(songRow(s, ids, i)));
    if (!hit.length) out.append(h('p', { class: 'hint', text: t('noResults') }));
  };
  box.append(input, out);
  fill();
  setTimeout(() => input.focus(), 50);
  return box;
}
function viewMore() {
  const box = h('div', { class: 'page' });
  const item = (ic, label, sub, run) => h('button', { class: 'row', onclick: run }, h('div', { class: 'cover plus', html: svg(ic, 20) }), h('div', { class: 'tt' }, h('span', { class: 'name', text: label }), sub ? h('span', { class: 'sub', text: sub }) : null));
  box.append(
    item('file', t('mImport'), t('mImportSub'), importFiles),
    item('computer', t('mFromPc'), t('mFromPcSub'), pcDialog),
    item('moon', t('sleepTimer'), P.sleepAt ? t('sleepLeft', { n: Math.max(1, Math.round((P.sleepAt - Date.now()) / 60000)) }) : '', sleepSheet),
    h('h3', { text: t('settings') }),
    selectRow(t('setLanguage'), S.settings.language, i18n.LANGS, (v) => {
      S.settings.language = v;
      saveSettings();
      build();
    }),
    selectRow(t('setMode'), S.settings.mode || 'system', [['system', t('modeSystem')], ['light', t('modeLight')], ['dark', t('modeDark')]], (v) => {
      S.settings.mode = v;
      saveSettings();
      theme();
    }),
    h('div', { class: 'opt' }, h('div', { class: 'lbl', text: t('setAccent') }), h('div', { class: 'swatches' }, ACCENTS.map((c) => h('button', { class: `swatch ${c === S.settings.accent ? 'on' : ''}`, style: { background: c }, onclick: () => {
      S.settings.accent = c;
      saveSettings();
      theme();
      render();
    } })))),
    h('p', { class: 'about', html: `Tuneline ${t('version', { v: '1.0.0' })} · Apache License 2.0<br>mert.win/tune` }));
  return box;
}
function selectRow(label, value, options, onChange) {
  const sel = h('select', { onchange: (e) => onChange(e.target.value) }, options.map(([v, l]) => h('option', { value: v, text: l, selected: v === value })));
  return h('label', { class: 'opt' }, h('div', { class: 'lbl', text: label }), sel);
}
function sleepSheet() {
  const set = (m) => {
    P.sleepAt = m === -1 ? -1 : m ? Date.now() + m * 60000 : 0;
    render();
    if (m) toast(m === -1 ? t('sleepEndToast') : t('sleepToast', { n: m }));
  };
  sheet(t('sleepTimer'), [...[15, 30, 45, 60, 90].map((m) => ({ label: t('minutes', { n: m }), icon: 'moon', run: () => set(m) })), { label: t('sleepAfterSong'), icon: 'note', run: () => set(-1) }, { label: t('off'), icon: 'close', run: () => set(0) }]);
}

// ---------------------------------------------------------------- Musik importieren (Dateien vom Handy)
async function importFiles() {
  const input = h('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.flac,.wav,.ogg,.opus,.aac', multiple: true });
  input.addEventListener('change', () => importBlobs([...input.files]));
  input.click();
}
async function sha1(buf) {
  const d = await crypto.subtle.digest('SHA-1', buf);
  return [...new Uint8Array(d)].slice(0, 10).map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function importBlobs(files, meta = [], { quiet = false } = {}) {
  if (!files.length) return 0;
  const bar = quiet ? { set() {}, done() {} } : busy(t('getImported', { n: files.length }));
  let n = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    bar.set(i / files.length, f.name || '');
    try {
      const m = meta[i] || null;
      let common = {};
      let duration = m ? m.duration : 0;
      let cover = '';
      if (!m) {
        const r = await parseBlob(f, { duration: false, skipPostHeaders: true }).catch(() => null);
        common = (r && r.common) || {};
        duration = (r && r.format.duration) || 0;
        const pic = common.picture && common.picture[0];
        if (pic && pic.data) {
          const bytes = new Uint8Array(pic.data);
          cover = await store.saveCover(`${await sha1(bytes)}.jpg`, new Blob([bytes], { type: pic.format || 'image/jpeg' }));
        }
      } else if (m.coverBlob) cover = await store.saveCover(`${await sha1(await m.coverBlob.arrayBuffer())}.jpg`, m.coverBlob);
      const ext = ((f.name || '').split('.').pop() || (m && m.ext) || 'mp3').toLowerCase().slice(0, 5);
      const id = uid();
      const file = await store.saveFile(`${id}.${ext}`, f, (r) => bar.set((i + r) / files.length, f.name || ''));
      const song = m ? { ...m.tags } : {
        title: (common.title || '').trim(), artist: (common.artist || '').trim(), album: (common.album || '').trim(), albumArtist: (common.albumartist || '').trim(),
        track: (common.track && common.track.no) || 0, disc: (common.disk && common.disk.no) || 0, year: common.year || 0, genre: (common.genre && common.genre[0]) || '',
      };
      if (!song.title) song.title = (f.name || 'Song').replace(/\.[^.]+$/, '');
      S.songs.push({ id, file, ...song, duration, cover, added: Date.now(), plays: 0, lastPlayed: 0, liked: false, size: f.size || 0 });
      n++;
    } catch (e) {
      console.warn('Import', e);
    }
  }
  bar.done();
  index();
  saveLib();
  if (!quiet) {
    render();
    toast(t('mImported', { n }));
  }
  return n;
}
function busy(text) {
  const el = h('div', { class: 'busy' }, h('div', { class: 'busy-t', text }), h('div', { class: 'busy-s' }), h('div', { class: 'progress' }, h('i')));
  document.body.append(el);
  return {
    set: (r, sub) => {
      el.querySelector('i').style.width = `${Math.round(r * 100)}%`;
      el.querySelector('.busy-s').textContent = sub || '';
    },
    done: () => el.remove(),
  };
}

// ---------------------------------------------------------------- Musik vom PC holen (Tuneline am Computer: Handy-Fernbedienung an)
function pcBase(raw) {
  const m = /(https?:\/\/[^\s/]+\/r\/[A-Za-z0-9_-]+)/.exec(String(raw || '').trim());
  return m ? m[1] : null;
}
// Netz: auf dem Handy nativ (kein CORS, http im WLAN erlaubt), im Browser normal per fetch
async function netJson(url) {
  if (store.native) {
    const r = await CapacitorHttp.get({ url, responseType: 'json', connectTimeout: 8000, readTimeout: 15000 });
    if (r.status !== 200) throw new Error(String(r.status));
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
async function netBlob(url, type = '') {
  if (store.native) {
    const r = await CapacitorHttp.get({ url, responseType: 'blob', connectTimeout: 8000, readTimeout: 120000 });
    if (r.status !== 200 || typeof r.data !== 'string') return null;
    const bin = atob(r.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type });
  }
  const r = await fetch(url).catch(() => null);
  return r && r.ok ? r.blob() : null;
}
async function pcDialog(prefill) {
  const input = h('input', { class: 'input', placeholder: 'http://192.168.…/r/…', value: typeof prefill === 'string' ? prefill : S.settings.pcUrl || '', spellcheck: 'false', autocapitalize: 'off' });
  const out = h('div', { class: 'pc-out' });
  const status = h('p', { class: 'hint', text: t('mPcHint') });
  let lib = null;
  const connect = async () => {
    const base = pcBase(input.value);
    if (!base) {
      status.textContent = t('mPcBad');
      return;
    }
    status.textContent = t('getChecking');
    try {
      lib = await netJson(`${base}/lib`);
    } catch {
      status.textContent = t('mPcFail');
      return;
    }
    S.settings.pcUrl = base;
    saveSettings();
    const have = new Set(S.songs.map((s) => `${(s.artist || '').toLowerCase()}|${(s.title || '').toLowerCase()}`));
    const fresh = lib.songs.filter((s) => !have.has(`${(s.artist || '').toLowerCase()}|${(s.title || '').toLowerCase()}`));
    status.textContent = t('mPcConnected', { n: lib.songs.length, f: fresh.length });
    const pick = new Set();
    const rows = lib.songs.map((s) => {
      const box = h('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? pick.add(s.id) : pick.delete(s.id)) });
      return h('label', { class: 'pc-row' }, box, h('div', { class: 'tt' }, h('span', { class: 'name', text: s.title }), h('span', { class: 'sub', text: [s.artist, s.album].filter(Boolean).join(' · ') })));
    });
    out.replaceChildren(
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: () => pcFetch(base, fresh, lib) }, icon('download', 16), t('mPcNew', { n: fresh.length })),
        h('button', { class: 'btn', onclick: () => pcFetch(base, lib.songs.filter((s) => pick.has(s.id)), lib) }, t('mPcPicked'))),
      ...(lib.playlists || []).map((pl) => h('button', { class: 'row', onclick: () => pcFetch(base, pl.ids.map((id) => lib.songs.find((s) => s.id === id)).filter(Boolean), lib, pl.name) },
        h('div', { class: 'cover plus', html: svg('list', 20) }), h('div', { class: 'tt' }, h('span', { class: 'name', text: pl.name }), h('span', { class: 'sub', text: t('songsN', { n: pl.ids.length }) })))),
      h('div', { class: 'pc-list' }, rows),
      h('button', { class: 'btn', onclick: () => window.open(base, '_blank') }, icon('computer', 16), t('mPcRemote')));
  };
  const body = h('div', { class: 'pc' }, status, h('div', { class: 'get-search' }, input, h('button', { class: 'btn primary', text: t('mConnect'), onclick: connect })), out);
  dialog({ title: t('mFromPc'), body, buttons: [{ label: t('close'), value: null }] });
  if (input.value) connect();
}
async function pcFetch(base, list, lib, playlistName = '') {
  if (!list.length) return;
  document.querySelector('.overlay') && document.querySelector('.overlay').remove();
  const bar = busy(t('dlProgressN', { i: 1, n: list.length, title: '' }));
  const ids = [];
  const have = new Map(S.songs.map((s) => [`${(s.artist || '').toLowerCase()}|${(s.title || '').toLowerCase()}`, s.id]));
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    bar.set(i / list.length, `${s.artist ? `${s.artist} – ` : ''}${s.title}`);
    const known = have.get(`${(s.artist || '').toLowerCase()}|${(s.title || '').toLowerCase()}`);
    if (known) {
      ids.push(known);
      continue;
    }
    try {
      const blob = await netBlob(`${base}/file?id=${encodeURIComponent(s.id)}`, s.ext === 'mp3' ? 'audio/mpeg' : '');
      if (!blob) continue;
      const coverBlob = s.cover ? await netBlob(`${base}/cover?c=${encodeURIComponent(s.cover)}`, 'image/jpeg').catch(() => null) : null;
      const before = S.songs.length;
      await importBlobs([Object.assign(blob, { name: `${s.title}.${s.ext}` })], [{ tags: { title: s.title, artist: s.artist, album: s.album, albumArtist: s.albumArtist || '', track: s.track || 0, disc: 0, year: s.year || 0, genre: '' }, duration: s.duration, coverBlob, ext: s.ext }], { quiet: true });
      if (S.songs.length > before) ids.push(S.songs[S.songs.length - 1].id);
    } catch {
      // nächster Song
    }
  }
  bar.done();
  if (playlistName && ids.length) {
    let pl = S.playlists.find((p) => p.name === playlistName);
    if (!pl) S.playlists.push((pl = { id: uid(), name: playlistName, ids: [] }));
    pl.ids = ids;
  }
  index();
  saveLib();
  render();
  toast(t('mImported', { n: ids.length }));
}
// ---------------------------------------------------------------- Jetzt läuft
let lyr = { id: null, lines: null, plain: '', state: '' };
function openNow() {
  if ($('#now')) return;
  const root = h('div', { id: 'now' },
    h('div', { class: 'now-bg' }),
    h('div', { class: 'now-head' },
      h('button', { class: 'icon-btn', html: svg('down', 26), onclick: closeNow }),
      h('div', { class: 'seg now-tabs' }, [['cover', t('nowPlaying')], ['lyrics', t('lyrics')], ['queue', t('queue')]].map(([k, l]) => h('button', { 'data-k': k, class: (S.nowTab || 'cover') === k ? 'on' : '', text: l, onclick: () => {
        S.nowTab = k;
        updateNow();
      } }))),
      h('span', { style: { width: '34px', flex: 'none' } })),
    h('div', { class: 'now-body' }, h('div', { class: 'now-cover' }), h('div', { class: 'now-lyrics hidden' }), h('div', { class: 'now-queue hidden' })),
    h('div', { class: 'now-info' }, h('div', { class: 'tt' }, h('div', { class: 'now-title' }), h('div', { class: 'now-artist' })), h('button', { class: 'icon-btn now-like', onclick: () => {
      const s = songOf(P.path);
      if (!s) return;
      s.liked = !s.liked;
      saveLib();
      updateNow();
    } })),
    h('div', { class: 'now-seek' }, h('input', { type: 'range', min: 0, max: 1000, value: 0, class: 'seek' }), h('div', { class: 'times' }, h('span', { class: 'cur' }), h('span', { class: 'dur' }))),
    h('div', { class: 'now-ctl' },
      h('button', { class: 'icon-btn n-shuffle', onclick: () => {
        P.setShuffle(!P.shuffle);
        S.settings.shuffle = P.shuffle;
        saveSettings();
      } }),
      h('button', { class: 'icon-btn big', html: svg('prev', 30), onclick: () => P.prev() }),
      h('button', { class: 'play-btn huge', onclick: () => P.toggle() }),
      h('button', { class: 'icon-btn big', html: svg('next', 30), onclick: () => P.next() }),
      h('button', { class: 'icon-btn n-repeat', onclick: () => {
        P.cycleRepeat();
        S.settings.repeat = P.repeat;
        saveSettings();
      } })));
  const seek = root.querySelector('.seek');
  seek.addEventListener('input', () => {
    seek.dataset.drag = '1';
    root.querySelector('.cur').textContent = fmtTime((seek.value / 1000) * P.duration);
  });
  seek.addEventListener('change', () => {
    P.seek((seek.value / 1000) * P.duration);
    delete seek.dataset.drag;
  });
  // nach unten wischen schließt
  let y0 = null;
  root.querySelector('.now-head').addEventListener('touchstart', (e) => {
    y0 = e.touches[0].clientY;
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const dy = e.touches[0].clientY - y0;
    if (dy > 0) root.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  root.addEventListener('touchend', (e) => {
    if (y0 == null) return;
    const dy = (e.changedTouches[0].clientY - y0);
    y0 = null;
    root.style.transform = '';
    if (dy > 120) closeNow();
  });
  document.body.append(root);
  requestAnimationFrame(() => root.classList.add('in'));
  updateNow();
}
function closeNow() {
  const r = $('#now');
  if (!r) return;
  r.classList.remove('in');
  setTimeout(() => r.remove(), 220);
}
function updateNow() {
  const root = $('#now');
  if (!root) return;
  const s = songOf(P.path);
  const url = s && s.cover ? store.coverUrl(s.cover) : '';
  root.querySelector('.now-bg').style.backgroundImage = url ? `url("${url}")` : 'none';
  root.style.setProperty('--h', hueFor((s && (s.album || s.artist)) || ''));
  root.querySelector('.now-cover').replaceChildren(coverEl(s, 0, 'big'));
  root.querySelector('.now-title').textContent = s ? titleOf(s) : t('nothingPlaying');
  root.querySelector('.now-artist').textContent = s ? artistOf(s) : '';
  root.querySelector('.now-like').innerHTML = svg(s && s.liked ? 'heartFill' : 'heart', 24);
  root.querySelector('.now-like').classList.toggle('on', !!(s && s.liked));
  root.querySelector('.play-btn').innerHTML = svg(P.playing ? 'pause' : 'play', 34);
  root.querySelector('.n-shuffle').innerHTML = svg('shuffle', 22);
  root.querySelector('.n-shuffle').classList.toggle('on', P.shuffle);
  root.querySelector('.n-repeat').innerHTML = svg(P.repeat === 'one' ? 'repeat1' : 'repeat', 22);
  root.querySelector('.n-repeat').classList.toggle('on', P.repeat !== 'off');
  const tab = S.nowTab || 'cover';
  root.querySelectorAll('.now-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.k === tab));
  root.querySelector('.now-cover').classList.toggle('hidden', tab !== 'cover');
  root.querySelector('.now-lyrics').classList.toggle('hidden', tab !== 'lyrics');
  root.querySelector('.now-queue').classList.toggle('hidden', tab !== 'queue');
  if (tab === 'queue') {
    const up = P.queue.slice(P.pos + 1, P.pos + 501);
    root.querySelector('.now-queue').replaceChildren(...(up.length ? up.map((id, i) => {
      const x = songOf(id);
      return h('div', { class: 'row', onclick: () => P.playUpcoming(P.pos + 1 + i) }, coverEl(x, 42), h('div', { class: 'tt' }, h('span', { class: 'name', text: titleOf(x) }), h('span', { class: 'sub', text: artistOf(x) })),
        h('button', { class: 'icon-btn', html: svg('close', 16), onclick: (e) => {
          e.stopPropagation();
          P.removeAt([P.pos + 1 + i]);
        } }));
    }) : [h('p', { class: 'hint', text: t('queueEmpty') })]));
  }
  if (tab === 'lyrics') loadLyrics(s);
  updateTime();
}
async function loadLyrics(s) {
  const box = $('#now .now-lyrics');
  if (!box) return;
  if (!s) return box.replaceChildren();
  if (lyr.id === s.id && lyr.state) return renderLyrics();
  lyr = { id: s.id, lines: null, plain: '', state: 'loading' };
  renderLyrics();
  const cache = await store.loadJson(`lyrics-${s.id}.json`, null);
  let r = cache;
  if (!r) {
    try {
      const q = new URLSearchParams({ artist_name: s.artist || '', track_name: s.title || '' });
      if (s.album) q.set('album_name', s.album);
      if (s.duration) q.set('duration', String(Math.round(s.duration)));
      let res = await fetch(`https://lrclib.net/api/get?${q}`);
      let j = res.ok ? await res.json() : null;
      if (!j || (!j.syncedLyrics && !j.plainLyrics)) {
        res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(`${s.artist || ''} ${s.title || ''}`)}`);
        const list = res.ok ? await res.json() : [];
        j = (list || []).find((x) => x.syncedLyrics || x.plainLyrics) || null;
      }
      r = { synced: (j && j.syncedLyrics) || '', plain: (j && j.plainLyrics) || '' };
      store.saveJson(`lyrics-${s.id}.json`, r);
    } catch {
      r = { synced: '', plain: '' };
    }
  }
  if (lyr.id !== s.id) return;
  lyr.state = r.synced || r.plain ? 'ok' : 'none';
  lyr.plain = r.plain;
  lyr.lines = r.synced ? r.synced.split(/\r?\n/).flatMap((line) => {
    const words = line.replace(/\[[^\]]*\]/g, '').trim();
    return [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)].map((m) => ({ t: Number(m[1]) * 60 + Number(m[2]), text: words }));
  }).sort((a, b) => a.t - b.t) : null;
  renderLyrics();
}
function renderLyrics() {
  const box = $('#now .now-lyrics');
  if (!box) return;
  if (lyr.state === 'loading') return box.replaceChildren(h('p', { class: 'hint', text: t('lyricsLoading') }));
  if (lyr.state === 'none') return box.replaceChildren(h('p', { class: 'hint', text: t('lyricsNone') }));
  if (lyr.lines && lyr.lines.length) box.replaceChildren(...lyr.lines.map((l, i) => h('div', { class: 'lyr-line', 'data-i': i, text: l.text || '♪', onclick: () => P.seek(l.t) })));
  else box.replaceChildren(h('div', { class: 'lyr-plain', text: lyr.plain }));
  lyr.cur = -1;
}
function syncLyrics() {
  if (!lyr.lines || (S.nowTab || 'cover') !== 'lyrics') return;
  const box = $('#now .now-lyrics');
  if (!box) return;
  let i = -1;
  for (let k = 0; k < lyr.lines.length; k++) if (lyr.lines[k].t <= P.time + 0.25) i = k; else break;
  if (i === lyr.cur) return;
  lyr.cur = i;
  box.querySelectorAll('.lyr-line').forEach((el) => el.classList.toggle('on', Number(el.dataset.i) === i));
  const on = box.querySelector('.lyr-line.on');
  if (on) box.scrollTo({ top: on.offsetTop - box.clientHeight * 0.35, behavior: 'smooth' });
}
function updateTime() {
  const d = P.duration || (songOf(P.path) || {}).duration || 0;
  const mini = $('#mini .mini-bar i');
  if (mini) mini.style.width = `${d ? (P.time / d) * 100 : 0}%`;
  const root = $('#now');
  if (root) {
    const seek = root.querySelector('.seek');
    if (!seek.dataset.drag) {
      seek.value = d ? Math.round((P.time / d) * 1000) : 0;
      root.querySelector('.cur').textContent = fmtTime(P.time);
    }
    root.querySelector('.dur').textContent = fmtTime(d);
    syncLyrics();
  }
}

// ---------------------------------------------------------------- Mini-Player und Sperrbildschirm
function renderMini() {
  const box = $('#mini');
  if (!box) return;
  const s = songOf(P.path);
  box.classList.toggle('hidden', !s);
  if (!s) return;
  box.replaceChildren(
    coverEl(s, 44),
    h('div', { class: 'tt' }, h('span', { class: 'name', text: titleOf(s) }), h('span', { class: 'sub', text: artistOf(s) })),
    h('button', { class: 'icon-btn', html: svg(P.playing ? 'pause' : 'play', 26), onclick: (e) => {
      e.stopPropagation();
      P.toggle();
    } }),
    h('button', { class: 'icon-btn', html: svg('next', 24), onclick: (e) => {
      e.stopPropagation();
      P.next();
    } }),
    h('div', { class: 'mini-bar' }, h('i')));
  updateTime();
}
let lastMeta = null;
async function mediaMeta() {
  const s = songOf(P.path);
  if (!s || lastMeta === s.id) return;
  lastMeta = s.id;
  const artwork = [];
  if (s.cover) {
    try {
      const blob = await (await fetch(store.coverUrl(s.cover))).blob();
      const data = await new Promise((r) => {
        const fr = new FileReader();
        fr.onload = () => r(fr.result);
        fr.readAsDataURL(blob);
      });
      artwork.push({ src: data, sizes: '512x512', type: 'image/jpeg' });
    } catch {
      // ohne Bild
    }
  }
  MediaSession.setMetadata({ title: titleOf(s), artist: s.artist || '', album: s.album || '', artwork }).catch(() => {});
}
function wireMedia() {
  const handlers = { play: () => P.resume(), pause: () => P.pause(), nexttrack: () => P.next(), previoustrack: () => P.prev(), seekto: (d) => P.seek(d.seekTime || 0), stop: () => P.pause() };
  for (const [action, fn] of Object.entries(handlers)) MediaSession.setActionHandler({ action }, fn).catch(() => {});
}

// ---------------------------------------------------------------- Aufbau
function render() {
  const content = $('#content');
  if (!content) return;
  const v = S.stack[S.stack.length - 1];
  const titles = { home: 'Tuneline', library: t('mLibrary'), search: t('search'), more: t('more') };
  let page;
  let head;
  if (v) {
    page = detail(v);
    head = header('', { back: true });
  } else {
    page = S.tab === 'home' ? viewHome() : S.tab === 'library' ? viewLibrary() : S.tab === 'search' ? viewSearch() : viewMore();
    head = header(titles[S.tab], { actions: S.tab === 'home' || S.tab === 'library' ? [h('button', { class: 'icon-btn', html: svg('plus', 22), onclick: () => sheet(t('import'), [{ label: t('mImport'), icon: 'file', run: importFiles }, { label: t('mFromPc'), icon: 'computer', run: pcDialog }]) })] : [] });
  }
  $('#head').replaceChildren(head);
  content.replaceChildren(page);
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
  renderMini();
}
function build() {
  document.documentElement.lang = S.settings.language;
  const tab = (k, ic, label) => h('button', { class: 'tab', 'data-tab': k, onclick: () => {
    if (S.tab === k && S.stack.length) S.stack = [];
    S.tab = k;
    S.stack = [];
    render();
    $('#content').scrollTop = 0;
  } }, icon(ic, 22), h('span', { text: label }));
  $('#app').replaceChildren(
    h('div', { id: 'head' }),
    h('main', { id: 'content' }),
    h('div', { id: 'mini', class: 'hidden', onclick: openNow }),
    h('nav', { id: 'tabs' }, tab('home', 'home', t('home')), tab('library', 'library', t('mLibrary')), tab('search', 'search', t('search')), tab('more', 'menu', t('more'))));
  render();
}

async function main() {
  const lang = (navigator.language || 'en').slice(0, 2);
  S.settings = { language: ['en', 'de', 'es', 'fr', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ja', 'zh'].includes(lang) ? lang : 'en', mode: 'system', accent: '#84cc16', shuffle: false, repeat: 'off', ...(await store.loadJson('settings.json', {})) };
  const lib = await store.loadJson('library.json', { songs: [], playlists: [] });
  S.songs = lib.songs || [];
  S.playlists = lib.playlists || [];
  index();
  await store.prepare(S.songs);
  P.urlFor = (id) => {
    const s = songOf(id);
    return s ? store.fileUrl(s.file) : '';
  };
  P.shuffle = !!S.settings.shuffle;
  P.repeat = S.settings.repeat || 'off';
  theme();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', theme);
  build();
  wireMedia();
  P.addEventListener('track', () => {
    renderMini();
    updateNow();
    mediaMeta();
    document.querySelectorAll('.row[data-id]').forEach((r) => r.classList.toggle('now', r.dataset.id === P.path));
  });
  P.addEventListener('state', () => {
    renderMini();
    updateNow();
    MediaSession.setPlaybackState({ playbackState: P.path ? (P.playing ? 'playing' : 'paused') : 'none' }).catch(() => {});
  });
  P.addEventListener('queue', updateNow);
  let lastPos = 0;
  P.addEventListener('time', () => {
    updateTime();
    if (Date.now() - lastPos > 4000 && P.duration) {
      lastPos = Date.now();
      MediaSession.setPositionState({ duration: P.duration, position: Math.min(P.time, P.duration), playbackRate: 1 }).catch(() => {});
    }
  });
  P.addEventListener('played', (e) => {
    const s = songOf(e.detail.path);
    if (s) {
      s.plays = (s.plays || 0) + 1;
      s.lastPlayed = Date.now();
      saveLib();
    }
  });
  P.addEventListener('sleep', () => toast(t('sleepDone')));
  P.addEventListener('error', () => toast(t('playError', { name: titleOf(songOf(P.path)) }), { kind: 'error' }));
  if (Capacitor.isNativePlatform()) {
    App.addListener('backButton', () => {
      if (document.querySelector('.overlay')) document.querySelector('.overlay').remove();
      else if (document.querySelector('.sheet-wrap')) document.querySelector('.sheet-wrap').remove();
      else if ($('#now')) closeNow();
      else if (!back()) App.minimizeApp();
    });
    // tuneline://connect?u=… aus der Fernbedienungs-Seite am PC
    const openLink = (url) => {
      // tuneline://song?t=…&a=… von der Teilen-Seite: Song in der Bibliothek suchen
      if (/^tuneline:\/\/song/i.test(url || '')) {
        let q;
        try {
          q = new URL(url).searchParams;
        } catch {
          return;
        }
        const norm = (x) => String(x || '').toLowerCase().replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        const nt = norm(q.get('t')), na = norm(q.get('a')), nal = norm(q.get('al'));
        if (q.get('k') === 'album' || !nt) {
          // geteiltes Album: alle Songs des Albums nach Titelnummer
          const tracks = S.songs.filter((x) => norm(x.album) === nal).sort((a, b) => (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0));
          if (tracks.length) P.playList(tracks.map((x) => x.id), 0);
          else toast(t('mShareMissing'));
          return;
        }
        const hit = S.songs.find((x) => norm(x.title) === nt && (!na || norm(x.artist) === na)) || S.songs.find((x) => norm(x.title) === nt);
        if (hit) P.playList([hit.id], 0);
        else toast(t('mShareMissing'));
        return;
      }
      const m = /[?&]u=([^&]+)/.exec(url || '');
      if (m) pcDialog(decodeURIComponent(m[1]));
    };
    App.addListener('appUrlOpen', (e) => openLink(e.url));
    App.getLaunchUrl().then((r) => r && openLink(r.url)).catch(() => {});
  }
  window.__tm = { S, P, importBlobs, render, openNow, pcDialog };
}

main();
