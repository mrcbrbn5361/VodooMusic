import { renderNowPlayingCard } from './playerCard';
import { QueueManager, trackKey, shuffled } from './queueManager';
import {
  noteTaste,
  wireSongCards,
  setupSearchInput,
  sectionHtml,
  renderSongCardHtml,
  renderBrowseCardHtml,
  type CardActionHandlers,
  type SearchContext,
  type BrowseCard,
  openBrowseDetail,
  esc
} from './searchModal';
import { loadExplore as loadExploreView } from './explore';
import { playlistManager, type PlaylistContext } from './playlistManager';
import { libraryManager, type LibraryContext } from './libraryManager';
import { LyricsManager } from './lyricsManager';
import { nextPlaybackRate, normalizePlaybackRate, rateLabel } from './playbackRate';
import {
  SHORTCUT_ACTIONS, SHORTCUT_LABELS, DEFAULT_SHORTCUTS,
  normalizeShortcuts, actionForCode, codeLabel, type ShortcutAction
} from './shortcuts';
import { dedupeLocalTracks, displayName, formatBytes, type LocalTrack } from './localPlayer';
import { icons } from './icons';
import { shouldAutoAdvance, normalizeAutoplay } from './playbackPolicy';

// Declare window.api type from preload
declare global {
  interface Window {
    api: any;
  }
}

export {};

interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string;
  thumbnail: string;
  duration?: number;
  durationFormatted?: string;
  /** Arama sonuclarinda video versiyonu olarak isaretlendiyse true */
  isVideo?: boolean;
  /** Kuyruk kaynagi: kullanicinin sectigi parca mi, radyo ile eklenen mi */
  source?: 'pick' | 'radio';
}

// Queue Manager & State
const queueManager = new QueueManager(false);
let currentQueue: Track[] = queueManager.getQueue();
let currentIndex: number = -1;
let currentTrack: Track | null = null;

queueManager.onQueueChanged = () => {
  currentQueue = queueManager.getQueue();
  currentIndex = queueManager.getCurrentIndex();
  renderQueueList();
  queueChangedDebounced();
};
let isPlaying: boolean = false;
let isShuffled: boolean = false;
let repeatMode: 'off' | 'all' | 'one' = 'off';
let prevVolume: number = 0.8;
let currentDuration: number = 0;
let currentTime: number = 0;
// Parca boyunca gorulen en ileri konum: YouTube bazi gecislerde konumu 0'a
// cekip playerState=0 bildiriyor; gercek bitisi bununla dogrulariz.
let maxSeenTime: number = 0;
let maxSeenDuration: number = 0;

// DOM Elements
const searchInput = document.getElementById('searchInput') as HTMLInputElement;
const cardsGrid = document.getElementById('cardsGrid') as HTMLDivElement;
const viewTitle = document.getElementById('viewTitle') as HTMLHeadingElement;
const contentArea = document.querySelector('.content-area') as HTMLElement;
const navItems = document.querySelectorAll('.nav-item');
const toastContainer = document.getElementById('toastContainer') as HTMLDivElement;

// Right Drawers Elements (Queue & Lyrics)
const queueDrawer = document.getElementById('queueDrawer') as HTMLElement;
const queueList = document.getElementById('queueList') as HTMLElement;
const btnToggleQueue = document.getElementById('btnToggleQueue') as HTMLButtonElement;
const btnCloseQueue = document.getElementById('btnCloseQueue') as HTMLButtonElement;
const lyricsDrawer = document.getElementById('lyricsDrawer') as HTMLElement;
const btnToggleLyrics = document.getElementById('btnToggleLyrics') as HTMLButtonElement;
const btnCloseLyrics = document.getElementById('btnCloseLyrics') as HTMLButtonElement;

// Kütüphane paneli + Now Playing görünümü (Spotify yerleşim paritesi)
const libraryList = document.getElementById('libraryList') as HTMLElement;
const libraryChips = document.querySelectorAll<HTMLButtonElement>('.library-chip');
const nowPlayingDrawer = document.getElementById('nowPlayingDrawer') as HTMLElement;
const npCover = document.getElementById('npCover') as HTMLImageElement;
const npTitle = document.getElementById('npTitle') as HTMLElement;
const npArtist = document.getElementById('npArtist') as HTMLElement;
const npFill = document.getElementById('npFill') as HTMLElement;
const npTime = document.getElementById('npTime') as HTMLElement;
const npPlayIcon = document.getElementById('npPlayIcon')?.querySelector('path') as SVGPathElement | null;
let libraryFilter: 'all' | 'playlists' | 'artists' = 'all';

// Mini Player Elements (Spotify tarzi kompak gorunum)
const miniPlayer = document.getElementById('miniPlayer') as HTMLElement;
const miniThumb = document.getElementById('miniThumb') as HTMLImageElement;
const miniTitle = document.getElementById('miniTitle') as HTMLElement;
const miniArtist = document.getElementById('miniArtist') as HTMLElement;
const miniProgressFill = document.getElementById('miniProgressFill') as HTMLElement;
const btnToggleMini = document.getElementById('btnToggleMini') as HTMLButtonElement;
const btnMiniPlay = document.getElementById('btnMiniPlay') as HTMLButtonElement;

// Player Bar Elements
const playerThumb = document.getElementById('playerThumb') as HTMLImageElement;
const playerTitle = document.getElementById('playerTitle') as HTMLElement;
const playerArtist = document.getElementById('playerArtist') as HTMLElement;
const btnLike = document.getElementById('btnLike') as HTMLButtonElement;
const btnPlayPause = document.getElementById('btnPlayPause') as HTMLButtonElement;
const playIcon = document.getElementById('playIcon') as HTMLElement;
const pauseIcon = document.getElementById('pauseIcon') as HTMLElement;
const btnPrev = document.getElementById('btnPrev') as HTMLButtonElement;
const btnNext = document.getElementById('btnNext') as HTMLButtonElement;
const btnShuffle = document.getElementById('btnShuffle') as HTMLButtonElement;
const btnRepeat = document.getElementById('btnRepeat') as HTMLButtonElement;
const btnSpeed = document.getElementById('btnSpeed') as HTMLButtonElement;
let playbackRate: number = 1;
let autoplayEnabled: boolean = true;
let shortcuts = normalizeShortcuts(DEFAULT_SHORTCUTS);
// Yerel dosya oynaticisi ana YT motorundan tamamen bagimsizdir.
let localTracks: LocalTrack[] = [];
let localIndex = -1;
let localAudio: HTMLAudioElement | null = null;
const progressBar = document.getElementById('progressBar') as HTMLElement;
const progressFill = document.getElementById('progressFill') as HTMLElement;
const currentTimeLabel = document.getElementById('currentTimeLabel') as HTMLElement;
const durationLabel = document.getElementById('durationLabel') as HTMLElement;
const volumeSlider = document.getElementById('volumeSlider') as HTMLInputElement;
const btnMute = document.getElementById('btnMute') as HTMLButtonElement;
const volumeIcon = document.getElementById('volumeIcon') as HTMLElement;
const equalizer = document.getElementById('equalizer') as HTMLElement;

/**
 * Merkezi Çekmece Disiplini (Mutual Exclusion):
 * Sağ taraftaki çekmecelerin (Queue ve Lyrics) aynı anda açık kalmasını kesinlikle engeller.
 * İstisnasız her iki çekmecenin açık sınıflarını ve buton ışıltılarını temizler.
 */
function closeAllRightDrawers(): void {
  // 1. Sıra (Queue) çekmecesi ve aktif butonu temizle
  queueDrawer?.classList.remove('open');
  btnToggleQueue?.classList.remove('active');

  // 2. Şarkı Sözleri (Lyrics) çekmecesi ve aktif butonu temizle
  lyricsManager?.close();
  lyricsDrawer?.classList.remove('open');
  btnToggleLyrics?.classList.remove('active');

  // 3. Şimdi Oynatılıyor görünümü (NPV) de aynı sağ panel grubunda
  nowPlayingDrawer?.classList.remove('open');
}

// Lyrics Manager (LRCLIB Senkronize Şarkı Sözleri)
const lyricsManager = new LyricsManager({
  onSeek: (targetTime: number) => {
    if (currentDuration > 0) {
      currentTime = targetTime;
      if (currentTimeLabel) currentTimeLabel.textContent = formatTime(targetTime);
      if (progressFill) progressFill.style.width = `${(targetTime / currentDuration) * 100}%`;
      pendingSeek = { t: targetTime, at: Date.now() };
      window.api?.seek?.(targetTime);
    }
  },
  onOpen: () => {
    // Çekmece açılacağı an sıranın kapalı olmasını çift dikiş garantiye al
    queueDrawer?.classList.remove('open');
    btnToggleQueue?.classList.remove('active');
  },
  onClose: () => {
    lyricsDrawer?.classList.remove('open');
    btnToggleLyrics?.classList.remove('active');
  }
});

// Window Controls
const titlebar = document.getElementById('titlebar');
const btnMin = document.getElementById('btnMin');
const btnMax = document.getElementById('btnMax');
const btnClose = document.getElementById('btnClose');

// Settings Modal Elements
const settingsModal = document.getElementById('settingsModal') as HTMLElement;
const btnOpenSettings = document.getElementById('btnOpenSettings');
const btnCloseSettings = document.getElementById('btnCloseSettings');
const settingDiscordRpc = document.getElementById('settingDiscordRpc') as HTMLInputElement;
const discordRpcStatus = document.getElementById('discordRpcStatus') as HTMLElement;
const settingAdblock = document.getElementById('settingAdblock') as HTMLInputElement;
const settingDiscordAppId = document.getElementById('settingDiscordAppId') as HTMLInputElement;
const btnSaveDiscordAppId = document.getElementById('btnSaveDiscordAppId') as HTMLButtonElement;
const settingDiscordWebhook = document.getElementById('settingDiscordWebhook') as HTMLInputElement;
const btnSaveDiscordWebhook = document.getElementById('btnSaveDiscordWebhook') as HTMLButtonElement;
const btnDiscordInvite = document.getElementById('btnDiscordInvite') as HTMLButtonElement;
const settingDisplayName = document.getElementById('settingDisplayName') as HTMLInputElement;
const btnSaveDisplayName = document.getElementById('btnSaveDisplayName') as HTMLButtonElement;
const btnSleep = document.getElementById('btnSleep') as HTMLButtonElement;
const queueSaveName = document.getElementById('queueSaveName') as HTMLInputElement;
const btnSaveQueue = document.getElementById('btnSaveQueue') as HTMLButtonElement;

/**
 * Kapak resmi yedek zinciri: bazi videolarda InnerTube URL'si (ozellikle
 * imzali googleusercontent adresleri) 404 verir ve kartta Vodoo logosu
 * gorunur. Sirayla dener: gelen URL -> hqdefault -> mqdefault -> sddefault
 * -> en sonunda logo.
 */
const THUMB_QUALITIES = ['hqdefault', 'mqdefault', 'sddefault'];
const THUMB_DEFAULT = './logo.png';

function applyThumb(img: HTMLImageElement, url: string, videoId?: string): void {
  const chain: string[] = [];
  if (url) chain.push(url);
  if (videoId) {
    for (const q of THUMB_QUALITIES) {
      const candidate = `https://i.ytimg.com/vi/${videoId}/${q}.jpg`;
      if (!chain.includes(candidate)) chain.push(candidate);
    }
  }
  if (!chain.length) { img.onerror = null; img.src = THUMB_DEFAULT; return; }
  let i = 0;
  const next = () => {
    if (i >= chain.length) { img.onerror = null; img.src = THUMB_DEFAULT; return; }
    img.onerror = next;
    img.src = chain[i++];
  };
  img.onerror = next;
  img.src = chain[0];
}

// Kart/poz html'inde inline onerror ile cagrilir
(window as unknown as { vodooThumb: (img: HTMLImageElement) => void }).vodooThumb = (img) => {
  const vid = img.getAttribute('data-vid') || '';
  applyThumb(img, img.getAttribute('data-thumb') || '', vid);
};

// Toast Helper
/** Bildirim metnindeki önek etiketlerini SVG ikona cevirir (emoji kullanilmaz). */
function toastHtml(message: string): string {
  const rules: Array<[string, string]> = [
    ['UYARI: ', icons.warning(14)], ['BILGI: ', icons.info(14)],
    ['ONAY: ', icons.check(14)], ['MUSIK: ', icons.music(14)],
    ['KUTUPHANE: ', icons.folder(14)], ['PARTI: ', icons.broadcast(14)],
    ['DUZEN: ', icons.edit(14)], ['SAAT: ', icons.clock(14)],
    ['EKLE: ', icons.plus(14)]
  ];
  let out = esc(message);
  for (const [prefix, icon] of rules) {
    if (out.startsWith(prefix)) return icon + '<span>' + out.slice(prefix.length) + '</span>';
  }
  return '<span>' + out + '</span>';
}

function showToast(message: string) {  if (!toastContainer) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML = toastHtml(message);
  toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 2600);
}

// Format duration helper
function formatTime(seconds: number): string {
  if (isNaN(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

// Window Controls Init
if (btnMin) btnMin.addEventListener('click', () => window.api?.minimize());
if (btnMax) btnMax.addEventListener('click', () => window.api?.maximize());
if (btnClose) btnClose.addEventListener('click', () => window.api?.close());

// Double-click titlebar to maximize / restore
if (titlebar) {
  titlebar.addEventListener('dblclick', (e) => {
    if ((e.target as HTMLElement).closest('.win-btn')) return;
    window.api?.maximize();
  });
}

/** Shortcut ayarlarini calma zamaninda uygula. */
function runShortcut(action: ShortcutAction): void {
  if (action === 'playPause') togglePlayPause();
  else if (action === 'next') playNext();
  else if (action === 'prev') playPrev();
  else if (action === 'like') btnLike.click();
  else if (action === 'mute') btnMute.click();
  else if (action === 'shuffle') btnShuffle.click();
}

/** Ayarlar ekranindaki kisayol satirlarini olustur. */
function renderShortcutList(): void {
  const host = document.getElementById('shortcutList');
  if (!host) return;
  host.innerHTML = '';
  SHORTCUT_ACTIONS.forEach((action) => {
    const row = document.createElement('div');
    row.className = 'shortcut-row';
    const label = document.createElement('span');
    label.textContent = SHORTCUT_LABELS[action];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'shortcut-key';
    btn.textContent = codeLabel(shortcuts[action]);
    btn.title = `${SHORTCUT_LABELS[action]}: ${codeLabel(shortcuts[action])}`;
    btn.addEventListener('click', () => startShortcutRecord(action, btn));
    row.appendChild(label);
    row.appendChild(btn);
    host.appendChild(row);
  });
}

/** Bir kisayolu kaydetmek icin sonraki tus basimini yakala. */
function startShortcutRecord(action: ShortcutAction, btn: HTMLButtonElement): void {
  document.querySelectorAll('.shortcut-key.recording').forEach((el) => el.classList.remove('recording'));
  btn.classList.add('recording');
  btn.textContent = 'Tuşa bas…';
  const onKey = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    window.removeEventListener('keydown', onKey, true);
    btn.classList.remove('recording');
    if (e.code !== 'Escape') {
      shortcuts = normalizeShortcuts({ ...shortcuts, [action]: e.code });
      window.api?.updateSettings?.({ shortcuts })?.catch?.(() => {});
      showToast(`⌨️ ${SHORTCUT_LABELS[action]}: ${codeLabel(shortcuts[action])}`);
    }
    renderShortcutList();
  };
  window.addEventListener('keydown', onKey, true);
}

/** Oynatma hizini motora, butona ve kalici ayara birlikte uygula. */
function applyPlaybackRate(rate: number, persist: boolean = true): void {
  playbackRate = normalizePlaybackRate(rate);
  if (btnSpeed) {
    btnSpeed.textContent = rateLabel(playbackRate);
    btnSpeed.title = `Oynatma hızı: ${rateLabel(playbackRate)}`;
  }
  window.api?.setPlaybackRate?.(playbackRate)?.catch?.(() => {});
  if (persist) window.api?.updateSettings?.({ playbackRate })?.catch?.(() => {});
}

/** Ana ilerleme cubugu + mini player cubugunu tek yerden guncelle. */
function setProgressWidth(pct: number): void {
  const safe = Math.max(0, Math.min(100, Number(pct) || 0));
  progressFill.style.width = `${safe}%`;
  if (miniProgressFill) miniProgressFill.style.width = `${safe}%`;
  if (npFill) npFill.style.width = `${safe}%`;
  if (npTime) npTime.textContent = `${formatTime(currentTime)} / ${formatTime(currentDuration)}`;
}

/** Mini oynatici icerigini ve oynat/duraklat ikonunu tazeler. */
function updateMiniPlayer(): void {
  if (!miniPlayer) return;
  if (currentTrack) {
    miniTitle.textContent = currentTrack.title || 'Vodoo Music';
    miniArtist.textContent = currentTrack.artist || 'Vodoo Audio';
    applyThumb(miniThumb, currentTrack.thumbnail || '', currentTrack.id);
  } else {
    miniTitle.textContent = 'Vodoo Music';
    miniArtist.textContent = 'Bir şarkı seçilmedi';
    miniThumb.src = './logo.png';
  }
  if (btnMiniPlay) btnMiniPlay.innerHTML = isPlaying ? icons.pause(14) : icons.play(14);
}

function applyCurrentTrackUI(track: Track) {
  currentTrack = track;
  noteTaste(track);
  updateMiniPlayer();
  if (npTitle) npTitle.textContent = track.title || 'Vodoo Music';
  if (npArtist) npArtist.textContent = track.artist || 'Vodoo Audio';
  if (npCover) applyThumb(npCover, track.thumbnail || '', track.id);
  playerTitle.textContent = track.title || 'Vodoo Music';
  playerArtist.textContent = track.artist || 'Vodoo Audio';
  applyThumb(playerThumb, track.thumbnail || '', track.id);
  document.title = `${track.title || 'Vodoo Music'} • ${track.artist || 'Vodoo Audio'} — Vodoo Music`;
  lyricsManager.loadForTrack(track);

  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || 'Vodoo Music',
        artist: track.artist || 'Vodoo Audio',
        album: track.album || 'Vodoo Luxury Music',
        artwork: [
          { src: track.thumbnail || './logo.png', sizes: '512x512', type: 'image/jpeg' }
        ]
      });
    } catch {}
  }

  updateLikeButton();
  highlightActiveCard();
  renderQueueList();
}

let activePlayReqId = 0;
let isTrackEnding = false;

// Motor gecisi sirasinda eski videodan gelen bayat raporlari eleme
let pendingVideoId: string | null = null;
let pendingClearTimer: any = null;
let lastAdToastId: string | null = null;
// Gecis sirasinda verilen seek hedefi: motor onaylayinca tekrar uygulanir (yutulmaz)
let pendingSeek: { t: number; at: number } | null = null;
// Parti / deep-link katilim konumu: on-rol reklaminda mp.seekTo icerik zaman
// cizelgesini bozdugu icin motor seek'i yutar; bu yuzden hedef konum
// reklam BITINCE, konum dogrulanana kadar yeniden uygulanir.
let joinSeek: { id: string; t: number; at: number; tries: number } | null = null;
// Kullanicinin bilerek duraklatip duraklatmadigi (tekrar-bir karari icin)
let userPaused: boolean = false;


function setPendingVideo(id: string): void {
  pendingVideoId = id;
  if (pendingClearTimer) clearTimeout(pendingClearTimer);
  pendingClearTimer = setTimeout(() => { pendingVideoId = null; }, 2000);
}

function clearPendingVideo(): void {
  pendingVideoId = null;
  if (pendingClearTimer) {
    clearTimeout(pendingClearTimer);
    pendingClearTimer = null;
  }
}

/** Karisik mod acildiginda / kuyruk yenilendiginde calinma sirasini bir kez kurar. */
function rebuildShuffleOrder(): void {
  queueManager.rebuildShuffleOrder();
}

function syncShufflePos(): void {
  queueManager.syncShufflePos();
}

/** Siradaki parcanin kuyruk indexi; sonda ise -1. Karisik modda onceden kurulu sira izlenir. */
function orderedNextIndex(): number {
  return queueManager.orderedNextIndex();
}

/** Onceki parcanin kuyruk indexi; basta ise -1. */
function orderedPrevIndex(): number {
  return queueManager.orderedPrevIndex();
}

/**
 * Radyo parcalarini SADECE kuyruk sonuna ekler; mevcut siralamayi asla bozmaz.
 */
function appendRadioTracks(tracks: Track[]): number[] {
  return queueManager.appendRadioTracks(tracks);
}

/** Kuyruk cok buyurse geride kalan calinmisleri buda (en fazla 50 kayit geriye bakilir). */
function trimQueueHead(): void {
  queueManager.trimQueueHead();
}

/** Yeni secilen parca icin radyo listesini kurar; tohum degismisse bayat sonucu atar. */
async function attachRadio(seed: Track, gen: number): Promise<void> {
  return queueManager.attachRadio(seed, gen);
}

/** Sira sonuna yaklasinca radyo sessizce uzatilir (siralama degismez, sadece eklenir). */
async function ensureRadioAhead(): Promise<void> {
  return queueManager.ensureRadioAhead(currentTrack);
}

/** Sira tukendiginde son bir uzatma denemesi; eklenirse true doner. */
async function extendRadioNow(): Promise<boolean> {
  return queueManager.extendRadioNow(currentTrack);
}

/** Motorun kendi kendine gectigi (kuyruk disi) parcayi siraya isler; kuyruk hep gercegi soyler. */
function insertAdoptedTrack(t: Track): void {
  queueManager.insertAdopted(t);
  currentTrack = queueManager.getCurrentTrack();
}

// Playback Logic

/** Host modundaysek kuyrugu relay'e gonder (katilimcilar ayni sirayi dinlesin). */
let partyQueueTimer: number | null = null;
function queueChangedDebounced(): void {
  if (partyQueueTimer) clearTimeout(partyQueueTimer);
  partyQueueTimer = window.setTimeout(() => {
    partyQueueTimer = null;
    // Kuyrugu kalici hale getir (Spotify oturum geri yukleme)
    window.api?.saveQueue?.(queueManager.getQueue(), queueManager.getCurrentIndex())?.catch?.(() => {});
    if (partyRole !== 'host') return;
    const upcoming = queueManager.getUpcomingTracks(8);
    window.api?.sendPartyQueue?.(upcoming);
  }, 700);
}

/**
 * Şarkı başlatma:
 * - queueContext verilmişse (Beğenilenler, Geçmiş, Keşfet): tüm liste kuyruğa aktarılır, kullanıcı listesini dinler.
 * - queueContext verilmemişse (Arama sonucu tekil tıklama): tohum parça + arkasından otomatik radyo kurulur.
 */
async function playTrack(track: Track, queueContext?: Track[], opts?: { startPaused?: boolean; fromParty?: boolean }) {
  const gen = queueManager.incrementRadioGen();
  isTrackEnding = false;
  // Katilimci elle parca degistiriyor: partiden ayril (host etkilenmez).
  // Parti senkronunun KENDISI tetikledigi oynatma "elle degistirme" sayilmaz.
  if (!opts?.fromParty) leavePartyIfFollowing('parça değiştirdin');
  // Kuyruk degistiyse host'a bildir (birlikte dinleme kuyrugu paylasilir)
  queueChangedDebounced();
  // Kullanici elle baska bir parca sectiyse bekleyen parti konumu gecersizdir
  if (!joinSeek || joinSeek.id !== track.id) joinSeek = null;

  if (queueContext && queueContext.length > 1) {
    queueManager.setQueueContext(queueContext, track);
    currentTrack = queueManager.getCurrentTrack();
    if (currentTrack) {
      await startTrack(currentTrack, opts);
      renderQueueList();
      queueManager.ensureRadioAhead(currentTrack).catch(() => {});
    }
  } else {
    queueManager.setSingleTrack(track);
    currentTrack = queueManager.getCurrentTrack();
    if (currentTrack) {
      await startTrack(currentTrack, opts);
      renderQueueList();
      queueManager.attachRadio(currentTrack, gen).catch(() => {});
    }
  }
}

/** Kuyruk ici gezinme (cekmece tiklamasi, ileri/geri, otomatik gecis). Kuyrugu bozmaz. */
async function playQueueIndex(i: number) {
  const q = queueManager.getQueue();
  if (i < 0 || i >= q.length) return;
  isTrackEnding = false;
  queueManager.setCurrentIndex(i);
  currentTrack = queueManager.getCurrentTrack();
  if (currentTrack) {
    await startTrack(currentTrack);
    queueManager.ensureRadioAhead(currentTrack).catch(() => {});
  }
}

/** Sürükle-bırak ile kuyruk sırasını değiştir (Spotify "Reorder"). */
function queueMoveAt(from: number, to: number) {
  if (!queueManager.move(from, to)) return;
  currentTrack = queueManager.getCurrentTrack();
  renderQueueList();
  queueChangedDebounced();
}

/** Kuyruktan bir parçayı çıkar (Spotify "Remove from queue"). */
async function queueRemoveAt(i: number) {
  const res = queueManager.removeAt(i);
  currentTrack = queueManager.getCurrentTrack();
  renderQueueList();
  queueChangedDebounced();
  if (res.removedCurrent) {
    if (currentTrack) {
      await startTrack(currentTrack);
      queueManager.ensureRadioAhead(currentTrack).catch(() => {});
    } else {
      isPlaying = false;
      userPaused = false;
      updatePlayPauseUI();
      window.api?.pause?.().catch(() => {});
    }
  }
  showToast('Sıradan kaldırıldı');
}

async function startTrack(track: Track, opts?: { startPaused?: boolean }) {
  isTrackEnding = false;
  // Ana motor parça başlatırken yerel oynatıcıyı durdur: iki ses aynı anda akmasın.
  if (localAudio && !localAudio.paused) {
    localAudio.pause();
    updateLocalPlayButton();
  }
  const startPaused = !!opts?.startPaused;
  userPaused = startPaused;
  const reqId = ++activePlayReqId;
  setPendingVideo(track.id);
  applyCurrentTrackUI(track);

  // Anında (0ms) iyimser UI güncellemesi
  isPlaying = !startPaused;
  updatePlayPauseUI();

  // Yeni parça için süre ve ilerleme barını sıfırla
  currentTime = 0;
  currentDuration = track.duration || 0;
  currentTimeLabel.textContent = '0:00';
  durationLabel.textContent = formatTime(currentDuration);
  setProgressWidth(0);

  try {
    const ok = await window.api.playTrack(track, { startPaused });
    if (reqId !== activePlayReqId) return;

    if (!ok) {
      clearPendingVideo();
      showToast('UYARI: Şarkı akışı bağlanamadı, tekrar deneyin.');
      isPlaying = false;
      updatePlayPauseUI();
      return;
    }
    // Gecmise yalnizca gercekten baslayan parca girer
    libraryManager.addToHistory(track);
  } catch (err) {
    console.error('Play track failed:', err);
    if (reqId === activePlayReqId) {
      clearPendingVideo();
      isPlaying = false;
      updatePlayPauseUI();
    }
  }
}

async function togglePlayPause() {
  if (!currentTrack) {
    if (currentIndex >= 0 && currentQueue[currentIndex]) {
      playQueueIndex(currentIndex);
    } else if (currentQueue.length > 0) {
      playQueueIndex(0);
    }
    return;
  }

  // Buton durumunu beklemeden (0ms) anında güncelle
  if (isPlaying) {
    isPlaying = false;
    userPaused = true;
    updatePlayPauseUI();
    window.api?.pause?.(currentTime || 0).catch(() => {});
  } else {
    // Ana motor yeniden calarken yerel parca hala aciksa onu durdur.
    if (localAudio && !localAudio.paused) {
      localAudio.pause();
      updateLocalPlayButton();
    }
    isPlaying = true;
    userPaused = false;
    updatePlayPauseUI();
    window.api?.resume?.(currentTime || 0).catch(() => {});
  }
}

function updatePlayPauseUI() {
  updateMiniPlayer();
  if (npPlayIcon) npPlayIcon.setAttribute('d', isPlaying ? 'M6 19h4V5H6v14zm8-14v14h4V5h-4z' : 'M8 5v14l11-7z');
  if (isPlaying) {
    playIcon.style.display = 'none';
    pauseIcon.style.display = 'block';
    equalizer.classList.add('active');
  } else {
    playIcon.style.display = 'block';
    pauseIcon.style.display = 'none';
    equalizer.classList.remove('active');
  }
  highlightActiveCard();
}

/**
 * Sirada ilerleme: tekrar-bir aciksa basa sarar (otomatik geciste),
 * degilse siradaki parcaya gecer. Sonda: tekrar-tumu basa doner,
 * tekrar-kapaliysa radyo bir kez uzatilir, o da olmazsa durur.
 */
// Sona seek edildiginde motor poll'u bitisi kacirabilir (YT autonav hemen
// yabanci videoya atlarsa stale maske pstate 0'i gizler): seek hedefi son
// saniyedeyse kisa bir yedek zamanlayici ilerlemeyi garantiye alir.
let seekEndWatch: number | null = null;
function armSeekEndWatch(): void {
  if (seekEndWatch) window.clearTimeout(seekEndWatch);
  const trackId = currentTrack?.id || '';
  seekEndWatch = window.setTimeout(() => {
    seekEndWatch = null;
    if (isTrackEnding || userPaused || !trackId) return;
    if ((currentTrack?.id || '') !== trackId) return;
    console.log('[Player] seek-end fallback advance (poll missed the end)');
    advance(true).catch(() => {});
  }, 2200);
}

async function advance(auto: boolean) {
  if (seekEndWatch) { window.clearTimeout(seekEndWatch); seekEndWatch = null; }
  if (currentQueue.length === 0) return;

  if (!shouldAutoAdvance(auto, autoplayEnabled)) {
    isPlaying = false;
    userPaused = false;
    updatePlayPauseUI();
    window.api?.pause?.().catch(() => {});
    currentTime = 0;
    setProgressWidth(0);
    showToast('Otomatik oynatma kapalı');
    return;
  }

  if (auto && repeatMode === 'one' && currentTrack) {
    currentTime = 0;
    currentTimeLabel.textContent = '0:00';
    setProgressWidth(0);
    window.api?.seek?.(0);
    // Kullanicinin bilerek duraklattigi parcayi uyandirma
    if (!userPaused) {
      window.api?.resume?.();
    }
    return;
  }

  let next = orderedNextIndex();
  console.log(`[Player] advance(auto=${auto}) queue=${currentQueue.length} idx=${currentIndex} next=${next} repeat=${repeatMode} shuffle=${isShuffled}`);
  if (next === -1) {
    if (repeatMode === 'all') {
      next = isShuffled ? queueManager.getFirstShuffleIndex() : 0;
    } else {
      const extended = await extendRadioNow();
      if (extended) next = orderedNextIndex();
      // Otomatik modda liste biterse durmak yerine baştan veya rastgele devam et (kesintisiz radyo)
      if (next === -1 && currentQueue.length > 0) {
        if (isShuffled) {
          rebuildShuffleOrder();
          next = queueManager.getFirstShuffleIndex();
        } else {
          next = (currentIndex + 1) % currentQueue.length;
        }
      }
    }
  }

  if (next === -1) {
    if (auto) {
      isPlaying = false;
      userPaused = false;
      updatePlayPauseUI();
      window.api?.pause?.().catch(() => {});
      // Sonda dur: Play'e basilinca son parca bastan baslasin (bitis dongusu olmasin)
      currentTime = 0;
      currentTimeLabel.textContent = '0:00';
      setProgressWidth(0);
      window.api?.seek?.(0).catch(() => {});
      showToast('Sıra bitti');
    } else {
      showToast('Sıranın sonundasın');
    }
    return;
  }

  await playQueueIndex(next);
}

function playNext() {
  advance(false).catch(() => {});
}

function playPrev() {
  if (currentQueue.length === 0) return;
  if (currentTime > 3) {
    const wasPlaying = isPlaying;
    currentTime = 0;
    currentTimeLabel.textContent = '0:00';
    setProgressWidth(0);
    window.api?.seek?.(0);
    // Duraklatilmissa duraklatilmis kalsin; caliyorsa devam etsin
    if (wasPlaying && !isPlaying) {
      isPlaying = true;
      userPaused = false;
      updatePlayPauseUI();
      window.api?.resume?.().catch(() => {});
    }
    return;
  }
  const prev = orderedPrevIndex();
  if (prev === -1) {
    // Bastayiz: parcayi basa sar
    currentTime = 0;
    currentTimeLabel.textContent = '0:00';
    setProgressWidth(0);
    window.api?.seek?.(0);
    return;
  }
  playQueueIndex(prev).catch(() => {});
}

// Listen for explicit Track Changed event from Main Process
window.api?.onTrackChanged?.((track: Track) => {
  if (!track) return;
  // Gecis sirasinda eski videonun yankisini yoksay
  if (pendingVideoId && track.id !== pendingVideoId) return;
  if (pendingVideoId && track.id === pendingVideoId) clearPendingVideo();
  const qIdx = currentQueue.findIndex(t => t.id === track.id);
  if (qIdx !== -1) {
    currentIndex = qIdx;
    syncShufflePos();
    currentTrack = currentQueue[qIdx];
  } else {
    insertAdoptedTrack(track);
    ensureRadioAhead().catch(() => {});
  }
  if (!currentTrack) return;
  applyCurrentTrackUI(currentTrack);
});

// Listen for AudioEngine updates from Main Process
window.api?.onPlaybackUpdate?.((playback: {
  currentTime: number;
  duration: number;
  paused: boolean;
  playerState: number;
  videoId?: string;
  title?: string;
  artist?: string;
  thumbnail?: string;
  isAd?: boolean;
}) => {
  // Reklam anonsu: parcada bir kez bilgi ver, gercek sarkinin ekranini koru
  if (playback.isAd) {
    if (currentTrack && lastAdToastId !== currentTrack.id) {
      lastAdToastId = currentTrack.id;
      showToast('Reklam atlanıyor…');
    }
    // Reklam slotunda seek YAPILMAZ (içerik zaman çizelgesini bozar);
    // joinSeek reklam bitince aşağıda uygulanacak.
    return;
  }
  // Parti katilim konumu: reklam sonrasi gercek icerikte hedefe otur.
  // (deep link / vodoo.parti?t=90 -> 01:30'dan devam)
  if (joinSeek && playback.videoId === joinSeek.id) {
    const delta = (playback.currentTime || 0) - joinSeek.t;
    if (Math.abs(delta) <= 1.5) {
      joinSeek = null;
    } else if ((playback.duration || 0) > 0 && joinSeek.tries < 20 && Date.now() - joinSeek.at < 45000) {
      // Yalniz video HAZIR oldugunda dene: yuklenme sirasinda atilan seek'ler
      // loadVideoById tarafindan yutuluyor ve deneme hakki bitiyordu
      joinSeek.tries += 1;
      const target = joinSeek.t;
      window.api?.seek?.(target).catch(() => {});
    }
  }
  // Motor baska bir videoya gectiyse (biz istedik ya da disaridan autoplay):
  // - Bekledigimiz videoyu gorduk: gecis onaylandi (esitlik disinda da temizle ki
  //   iyimser UI sonrasi gelen dogrulama beklemede takilmasin).
  // - Eski videonun bayat raporu: yoksay (secimi geri almasin diye erken don).
  // - Beklenmedik yeni video: kuyruga isle ki sira listesi gercegi soylesin.
  if (pendingVideoId && playback.videoId && playback.videoId === pendingVideoId) {
    clearPendingVideo();
    // Gecis sirasinda verilen seek yutulduysa simdi uygula
    if (pendingSeek && Date.now() - pendingSeek.at < 3000) {
      window.api?.seek?.(pendingSeek.t).catch(() => {});
    }
    pendingSeek = null;
  }
  if (playback.videoId && currentTrack && currentTrack.id !== playback.videoId) {
    if (pendingVideoId && playback.videoId !== pendingVideoId) return;
    if (pendingVideoId && playback.videoId === pendingVideoId) clearPendingVideo();
    const qIdx = currentQueue.findIndex(t => t.id === playback.videoId);
    if (qIdx !== -1) {
      currentIndex = qIdx;
      syncShufflePos();
      currentTrack = currentQueue[qIdx];
    } else {
      insertAdoptedTrack({
        id: playback.videoId,
        title: playback.title || 'Vodoo Music',
        artist: playback.artist || 'Vodoo Audio',
        thumbnail: playback.thumbnail || `https://i.ytimg.com/vi/${playback.videoId}/hqdefault.jpg`,
        duration: playback.duration || 0
      });
      ensureRadioAhead().catch(() => {});
    }
    applyCurrentTrackUI(currentTrack);
    libraryManager.addToHistory(currentTrack);
  } else if (currentTrack && (!playback.videoId || playback.videoId === currentTrack.id)) {
    let patched = false;
    if (playback.title && currentTrack.title === 'Vodoo Music' && playback.title !== 'YouTube Music') {
      currentTrack.title = playback.title;
      playerTitle.textContent = currentTrack.title;
      patched = true;
    }
    if (playback.artist && currentTrack.artist === 'Vodoo Audio') {
      currentTrack.artist = playback.artist;
      playerArtist.textContent = currentTrack.artist;
      patched = true;
    }
    if (playback.thumbnail && (!currentTrack.thumbnail || currentTrack.thumbnail.includes('hqdefault.jpg'))) {
      currentTrack.thumbnail = playback.thumbnail;
      playerThumb.src = playback.thumbnail;
      patched = true;
    }
    if (patched) renderQueueList();
  }

  currentTime = playback.currentTime || 0;
  currentDuration = playback.duration || currentTrack?.duration || 0;

  // Gorulen en ileri konumu izle (parca/uzunluk degisince sifirla)
  if (Math.abs(currentDuration - maxSeenDuration) > 2 || currentTime < maxSeenTime - 5) {
    maxSeenTime = 0;
    maxSeenDuration = currentDuration;
  }
  if (currentTime > maxSeenTime) maxSeenTime = currentTime;

  currentTimeLabel.textContent = formatTime(currentTime);
  durationLabel.textContent = formatTime(currentDuration);
  lyricsManager.syncTime(currentTime);

  if (currentDuration > 0) {
    const pct = Math.min(100, Math.max(0, (currentTime / currentDuration) * 100));
    setProgressWidth(pct);
  }

  const actuallyPlaying = !playback.paused && (playback.playerState === 1 || playback.playerState === 3);
  if (isPlaying !== actuallyPlaying) {
    if (userPaused && actuallyPlaying) {
      // Kullanıcı duraklattıysa, gecikmeli gelen bayat "çalıyor" paketleri UI'yı zıplatmasın
      return;
    }
    if (playback.playerState === 1 || playback.playerState === 3 || (playback.playerState === 2 && playback.paused)) {
      isPlaying = actuallyPlaying;
      updatePlayPauseUI();
    }
  }

  // Handle Track Ended:
  // Reklam/gecis aninda player kisa bir medya suresi (orn. 25 sn) bildirir;
  // bu, parcanin bilinen suresinden (orn. 278 sn) cok kisa ise "bitti"
  // karari ASLA verilmez (aksi halde siradaki radyo parcasi kendiliginden acilir).
  const metaDur = currentTrack?.duration || 0;
  const looksLikeAdMedia = metaDur > 60 && currentDuration > 0 && currentDuration < metaDur - 20;

  const isNearEnd = !looksLikeAdMedia && currentDuration > 5 && (
    (currentTime >= currentDuration - 1.5) ||
    (currentDuration > 10 && currentTime >= currentDuration * 0.98)
  );

  // DIKKAT: Reklam baslangic/bitis gecislerinde YouTube playerState'i bir an
  // 0 (ended) bildiriyor. Bu, "sarki bitti" sanilip siradaki (radyo) parcaya
  // atlanmasina yol aciyordu (calarken alakasiz sarki basliyor). Bu yuzden
  // playerState=0 tek basina YETMEZ: konum gercekten sona yaklasmis olmali
  // (veya sure bilinmiyorsa yalnizca isNearEnd sinyali kullanilir).
  const endByPosition = isNearEnd
    || (currentDuration > 0 && (currentTime >= currentDuration - 2 || maxSeenTime >= currentDuration - 2));
  const hasEnded = !looksLikeAdMedia && (
    (playback.playerState === 0 && endByPosition) ||
    (isNearEnd && (playback.paused || playback.playerState === 0 || playback.playerState === 2)));

  // Kullanicinin bilerek duraklattigi parca 'bitti' sanilip sirayi ilerletmesin:
  // bayat sure/konum eslesmesiyle kendilikinden sarki degistirmesin
  if (hasEnded && !isTrackEnding && !userPaused) {
    isTrackEnding = true;
    console.log('[Player] Track ended, advancing...');
    advance(true)
      .catch(() => {})
      .finally(() => {
        setTimeout(() => { isTrackEnding = false; }, 2000);
      });
  }
});

// Motor poll'lari (400ms) arasinda saati canli tut: gecis/buffering aninda
// ilerleme cubugu donmus gorunmesin; gelen poll gercegiyle toplanir
setInterval(() => {
  if (!isPlaying || userPaused || isTrackEnding || !currentTrack) return;
  if (currentDuration > 0 && currentTime >= currentDuration) return;
  currentTime = currentDuration > 0
    ? Math.min(currentDuration, currentTime + 0.25)
    : currentTime + 0.25;
  currentTimeLabel.textContent = formatTime(currentTime);
  if (currentDuration > 0) {
    setProgressWidth(Math.min(100, (currentTime / currentDuration) * 100));
  }
  lyricsManager.syncTime(currentTime);
}, 250);

// Seek bar click
progressBar.addEventListener('click', (e: MouseEvent) => {
  const rect = progressBar.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  if (currentDuration > 0) {
    const target = ratio * currentDuration;
    currentTime = target;
    currentTimeLabel.textContent = formatTime(target);
    setProgressWidth(ratio * 100);
    pendingSeek = { t: target, at: Date.now() };
    window.api?.seek?.(target);
    if (target >= currentDuration - 1.5) armSeekEndWatch();
  }
});

// Volume control & Mute
// Ses seviyesine gore ikon: kapali / dusuk / yuksek (Material Design path'leri)
const VOL_ICON_PATHS = {
  off: 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z',
  low: 'M18.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z',
  high: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z'
};

function updateVolumeIcon(v: number): void {
  if (!volumeIcon) return;
  const path = volumeIcon.querySelector('path');
  if (path) {
    const key = v <= 0.001 ? 'off' : v <= 0.5 ? 'low' : 'high';
    path.setAttribute('d', VOL_ICON_PATHS[key]);
  }
  volumeIcon.style.opacity = v === 0 ? '0.55' : '1';
  btnMute.classList.toggle('muted', v === 0);
  btnMute.title = v === 0
    ? 'Sesi Aç (M Tuşu)'
    : `Sessize Al (M Tuşu) — Ses: %${Math.round(v * 100)}`;
}

// Ayar yazimlarini bogmamak icin ses seviyesi 300ms debounce ile persist edilir
let settingsWriteTimer: any = null;
function persistVolumeSetting(v: number) {
  if (settingsWriteTimer) clearTimeout(settingsWriteTimer);
  settingsWriteTimer = setTimeout(() => {
    window.api?.updateSettings?.({ volume: v });
  }, 300);
}

function updateEqualizerVolume(v: number) {
  if (!equalizer) return;
  const scale = v <= 0 ? 0 : Math.max(0.12, v);
  equalizer.style.setProperty('--eq-scale', String(scale));
  equalizer.style.opacity = v === 0 ? '0.2' : (v < 0.3 ? '0.6' : '1');
}

function setVolume(val: number, persist: boolean = true) {
  const v = Math.max(0, Math.min(1, val));
  volumeSlider.value = String(v);

  // Dynamic gradient fill for volume slider track
  const pct = Math.round(v * 100);
  volumeSlider.style.background = `linear-gradient(to right, var(--accent-red) 0%, var(--accent-ember) ${pct}%, rgba(232,198,163, 0.15) ${pct}%, rgba(232,198,163, 0.15) 100%)`;

  window.api?.setVolume?.(v);
  if (persist) persistVolumeSetting(v);
  updateVolumeIcon(v);
  updateEqualizerVolume(v);
}

// Mouse Wheel volume control on .volume-row
const volumeRow = document.querySelector('.volume-row') as HTMLElement;
if (volumeRow) {
  volumeRow.addEventListener('wheel', (e: WheelEvent) => {
    e.preventDefault();
    const currentVol = parseFloat(volumeSlider.value);
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    setVolume(currentVol + delta);
  }, { passive: false });
}

volumeSlider.addEventListener('input', () => {
  setVolume(parseFloat(volumeSlider.value));
});

btnMute.addEventListener('click', () => {
  const currentVol = parseFloat(volumeSlider.value);
  if (currentVol > 0) {
    prevVolume = currentVol;
    // Sessizlik diske yazilmaz: yeniden acilista sessiz surpriz olmasin
    setVolume(0, false);
    showToast('🔇 Sessize alındı');
  } else {
    setVolume(prevVolume || 0.8);
    showToast('🔊 Ses açıldı');
  }
});

// Player Controls
btnPlayPause.addEventListener('click', togglePlayPause);
btnNext.addEventListener('click', playNext);
btnPrev.addEventListener('click', playPrev);
btnSpeed?.addEventListener('click', () => applyPlaybackRate(nextPlaybackRate(playbackRate)));
document.getElementById('settingAutoplay')?.addEventListener('change', (e) => {
  autoplayEnabled = (e.target as HTMLInputElement).checked;
  window.api?.updateSettings?.({ autoplay: autoplayEnabled })?.catch?.(() => {});
});
document.getElementById('settingShuffleMode')?.addEventListener('change', (e) => {
  const mode = (e.target as HTMLSelectElement).value === 'smart' ? 'smart' : 'classic';
  queueManager.setShuffleMode(mode);
  window.api?.updateSettings?.({ shuffleMode: mode })?.catch?.(() => {});
  showToast(mode === 'smart' ? '🎲 Tekrarı azalt açık' : '🎲 Klasik karıştırma');
});

// Mini Player kontrolleri
// Şimdi Oynatılıyor görünümü (kapak butonu davranışı)
document.getElementById('btnToggleNowPlaying')?.addEventListener('click', () => {
  const open = !nowPlayingDrawer?.classList.contains('open');
  closeAllRightDrawers();
  if (open) nowPlayingDrawer?.classList.add('open');
});
document.getElementById('btnCloseNowPlaying')?.addEventListener('click', () => {
  nowPlayingDrawer?.classList.remove('open');
});
document.getElementById('npPrev')?.addEventListener('click', () => playPrev());
document.getElementById('npNext')?.addEventListener('click', () => playNext());
document.getElementById('npPlay')?.addEventListener('click', () => togglePlayPause());
document.getElementById('npOpenQueue')?.addEventListener('click', () => {
  nowPlayingDrawer?.classList.remove('open');
  btnToggleQueue?.click();
});
document.getElementById('npOpenLyrics')?.addEventListener('click', () => {
  nowPlayingDrawer?.classList.remove('open');
  btnToggleLyrics?.click();
});

btnToggleMini?.addEventListener('click', () => {
  miniPlayer.classList.toggle('visible');
  updateMiniPlayer();
});
btnMiniPlay?.addEventListener('click', () => togglePlayPause());
document.getElementById('btnMiniNext')?.addEventListener('click', () => playNext());
document.getElementById('btnMiniPrev')?.addEventListener('click', () => playPrev());
document.getElementById('btnMiniClose')?.addEventListener('click', () => {
  miniPlayer.classList.remove('visible');
  btnToggleMini?.classList.remove('active');
});

btnShuffle.addEventListener('click', () => {
  isShuffled = queueManager.toggleShuffle();
  btnShuffle.classList.toggle('active', isShuffled);
  window.api?.updateSettings?.({ shuffle: isShuffled });
  showToast(isShuffled ? 'DUZEN: Karışık çalma açık' : 'DUZEN: Sıralı çalma açık');
});

function applyRepeatUI() {
  if (repeatMode === 'off') {
    btnRepeat.classList.remove('active');
    btnRepeat.style.filter = 'none';
  } else if (repeatMode === 'all') {
    btnRepeat.classList.add('active');
    btnRepeat.style.filter = 'none';
    btnRepeat.title = 'Tümünü tekrarla (açık)';
  } else {
    btnRepeat.classList.add('active');
    btnRepeat.style.filter = 'drop-shadow(0 0 6px var(--accent-red))';
    btnRepeat.title = 'Şarkıyı tekrarla (açık)';
  }
}

btnRepeat.addEventListener('click', () => {
  if (repeatMode === 'off') {
    repeatMode = 'all';
    showToast('🔁 Tümünü tekrarla');
  } else if (repeatMode === 'all') {
    repeatMode = 'one';
    showToast('🔂 Şarkıyı tekrarla');
  } else {
    repeatMode = 'off';
    showToast('DUZEN: Tekrar kapalı');
  }
  applyRepeatUI();
  window.api?.updateSettings?.({ repeat: repeatMode });
});

// Like Button
function updateLikeButton() {
  libraryManager.updateLikeButtonUI(btnLike, currentTrack);
}

btnLike.addEventListener('click', async () => {
  if (!currentTrack) return;
  const isLiked = await libraryManager.toggleLike(currentTrack);
  if (isLiked) {
    showToast(`💜 "${currentTrack.title}" Beğenilenlere eklendi!`);
  } else {
    showToast(`💔 "${currentTrack.title}" Beğenilenlerden çıkarıldı.`);
  }
  updateLikeButton();
});

// Right Drawers (Queue & Lyrics) Toggles & Mutual Exclusion Discipline
btnToggleQueue?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isCurrentlyOpen = queueDrawer?.classList.contains('open') || btnToggleQueue?.classList.contains('active');
  closeAllRightDrawers();
  if (!isCurrentlyOpen) {
    queueDrawer?.classList.add('open');
    btnToggleQueue?.classList.add('active');
    renderQueueList();
  }
});

btnCloseQueue?.addEventListener('click', (e) => {
  e.stopPropagation();
  closeAllRightDrawers();
});

btnToggleLyrics?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isCurrentlyOpen = lyricsDrawer?.classList.contains('open') || btnToggleLyrics?.classList.contains('active') || (lyricsManager && lyricsManager.isOpen());
  closeAllRightDrawers();
  if (!isCurrentlyOpen) {
    lyricsManager?.open();
  }
});

btnCloseLyrics?.addEventListener('click', (e) => {
  e.stopPropagation();
  closeAllRightDrawers();
});

// Çekmece içi tüm kapatma (çarpı) butonlarını garantiye al
document.querySelectorAll('.queue-drawer .close, .lyrics-drawer .close, .close-btn').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeAllRightDrawers();
  });
});

function renderQueueList() {
  queueList.innerHTML = '';
  let dragFrom: number | null = null;
  if (currentQueue.length === 0) {
    queueList.innerHTML = '<div style="color:var(--text-muted); padding:16px;">Sıra boş.</div>';
    return;
  }

  currentQueue.forEach((track, i) => {
    const item = document.createElement('div');
    item.className = 'queue-item' + (i === currentIndex ? ' current' : '');
    const radioTag = (i > currentIndex && track.source === 'radio')
      ? '<span style="font-size:10px; color:var(--accent-red); border:1px solid var(--accent-red); border-radius:8px; padding:1px 6px; margin-left:6px;">Radyo</span>'
      : '';
    item.innerHTML = `
      <img src="${esc(track.thumbnail || './logo.png')}" data-thumb="${esc(track.thumbnail || '')}" data-vid="${esc(track.id)}" class="queue-item-thumb" onerror="vodooThumb(this)" />
      <div class="queue-item-info">
        <div class="queue-item-title">${esc(track.title)}${radioTag}</div>
        <div class="queue-item-artist">${esc(track.artist)}</div>
      </div>
      <span class="queue-item-duration">${esc(track.durationFormatted || (track.duration ? formatTime(track.duration) : ''))}</span>
      <button class="queue-item-remove" data-remove="${i}" title="Sıradan kaldır" aria-label="Sıradan kaldır">${icons.close(13)}</button>
    `;

    item.draggable = true;
    item.addEventListener('dragstart', (e) => {
      dragFrom = i;
      item.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(i));
      }
    });
    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      queueList.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
      dragFrom = null;
    });
    item.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      item.classList.add('drop-target');
    });
    item.addEventListener('dragleave', () => item.classList.remove('drop-target'));
    item.addEventListener('drop', (e) => {
      e.preventDefault();
      item.classList.remove('drop-target');
      const from = dragFrom !== null ? dragFrom : Number(e.dataTransfer?.getData('text/plain') ?? i);
      if (Number.isFinite(from) && from !== i) queueMoveAt(from, i);
      dragFrom = null;
    });

    item.addEventListener('click', (e) => {
      const removeBtn = (e.target as HTMLElement).closest?.('.queue-item-remove');
      if (removeBtn) {
        e.stopPropagation();
        queueRemoveAt(i).catch(() => {});
        return;
      }
      if (currentTrack && currentTrack.id === track.id) {
        togglePlayPause();
      } else {
        playQueueIndex(i).catch(() => {});
      }
    });

    queueList.appendChild(item);
  });

  if (queueDrawer.classList.contains('open')) {
    queueList.querySelector('.queue-item.current')?.scrollIntoView({ block: 'nearest' });
  }
}

// Highlight Active Playing Card
function highlightActiveCard() {
  const cards = document.querySelectorAll('.music-card');
  cards.forEach(card => {
    const cardId = card.getAttribute('data-id');
    if (currentTrack && cardId === currentTrack.id) {
      card.classList.add('playing');
    } else {
      card.classList.remove('playing');
    }
  });
}

// Card Renderer
function renderCards(tracks: Track[], queueContext?: Track[]) {
  cardsGrid.innerHTML = '';
  if (!tracks || tracks.length === 0) {
    cardsGrid.innerHTML = '<div style="color:var(--text-muted); padding:20px;">Hiç şarkı bulunamadı.</div>';
    return;
  }

  tracks.forEach(track => {
    const card = document.createElement('div');
    card.className = 'music-card' + (currentTrack && currentTrack.id === track.id ? ' playing' : '');
    card.setAttribute('data-id', track.id);
    card.innerHTML = `
      <div class="card-thumb-wrap">
        <img src="${esc(track.thumbnail || './logo.png')}" data-thumb="${esc(track.thumbnail || '')}" data-vid="${esc(track.id)}" class="card-thumb" alt="${esc(track.title)}" loading="lazy" onerror="vodooThumb(this)" />
        <button class="card-queue-btn" data-qid="${esc(track.id)}" title="Sıraya ekle">＋</button>
        <button class="card-playlist-btn" data-plid="${esc(track.id)}" title="Listeye ekle"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h10v2H4z"/></svg></button>
        <div class="card-play-overlay">
          <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
        </div>
      </div>
      <div class="card-title" title="${esc(track.title)}">${esc(track.title)}</div>
      <div class="card-artist" title="${esc(track.artist)}">${esc(track.artist)}</div>
    `;

  card.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const qbtn = target.closest?.('.card-queue-btn');
    const plbtn = target.closest?.('.card-playlist-btn');
    if (qbtn || plbtn) {
      e.stopPropagation();
      if (plbtn) openPlaylistPicker(track, plbtn as HTMLElement);
      else queueInsertNext(track);
      return;
    }
    if (currentTrack && currentTrack.id === track.id) {
      togglePlayPause();
    } else {
      playTrack(track, queueContext).catch(() => {});
    }
  });

    cardsGrid.appendChild(card);
  });
}

// Search & Explore Context
let browseGen = 0;
const getBrowseGen = () => browseGen;
const incrementBrowseGen = () => ++browseGen;

const cardActionHandlers: CardActionHandlers = {
  onPlayTrack: (track, queueContext) => { playTrack(track, queueContext).catch(() => {}); },
  onTogglePlayPause: () => { togglePlayPause(); },
  onQueueInsertNext: (track) => { queueInsertNext(track); },
  onAddToPlaylist: (track, anchor) => { openPlaylistPicker(track, anchor); },
  getCurrentTrack: () => currentTrack,
  onRenderCards: (tracks, queueContext) => { renderCards(tracks, queueContext); },
  onLoadExplore: () => { loadExplore(); }
};

const searchContext: SearchContext = {
  searchInput,
  cardsGrid,
  viewTitle,
  handlers: cardActionHandlers,
  getBrowseGen,
  incrementBrowseGen
};

// Navigation Views
async function loadExplore() {
  await loadExploreView({
    cardsGrid,
    viewTitle,
    handlers: cardActionHandlers,
    getBrowseGen,
    incrementBrowseGen
  });
}

const libraryContext: LibraryContext = {
  cardsGrid,
  viewTitle,
  renderCards: (tracks, qc) => renderCards(tracks, qc)
};

const playlistContext: PlaylistContext = {
  cardsGrid,
  viewTitle,
  renderCards: (tracks, qc) => renderCards(tracks, qc),
  showToast,
  getBrowseGen,
  incrementBrowseGen
};

async function loadLiked() {
  await libraryManager.loadLiked(libraryContext);
}

async function loadPlaylists(openId?: string) {
  await playlistManager.loadPlaylists(playlistContext, openId);
}

async function loadHistory() {
  await libraryManager.loadHistory(libraryContext);
}

async function loadArtists() {
  await libraryManager.loadFollowedArtists(libraryContext, (browseId) => {
    openBrowseDetail(browseId, 'artist', searchContext);
  });
}

/** Merkez görünümü değiştir (nav, kütüphane satırları ve kısayollar aynı yolu kullanır). */
function openView(view: string, sourceItem?: HTMLElement): void {
  if (view === 'settings') {
    settingsModal.classList.add('open');
    return;
  }
  navItems.forEach(n => n.classList.remove('active'));
  const item = sourceItem || Array.from(navItems).find((n) => n.getAttribute('data-view') === view);
  item?.classList.add('active');

  // Arama kutusu yalnizca Arama sekmesinde gorunur
  contentArea.className = `content-area view-${view || 'explore'}`;

  if (view === 'explore') loadExplore();
  else if (view === 'liked') loadLiked();
  else if (view === 'playlists') loadPlaylists();
  else if (view === 'artists') loadArtists();
  else if (view === 'history') loadHistory();
  else if (view === 'search') searchInput.focus();
}

navItems.forEach(item => {
  item.addEventListener('click', () => openView(item.getAttribute('data-view') || 'explore', item));
});

/** Spotify "Your Library" mantigi: kalici sidebar listesi + filtre + siralama. */
async function renderLibraryPanel(): Promise<void> {
  if (!libraryList) return;
  const [playlists, liked, artists] = await Promise.all([
    (window.api?.getPlaylists?.() || Promise.resolve([])).catch(() => [] as any[]),
    (window.api?.getLikedTracks?.() || Promise.resolve([])).catch(() => [] as Track[]),
    (window.api?.getFollowedArtists?.() || Promise.resolve([])).catch(() => [] as any[])
  ]);
  const sort = (document.getElementById('librarySort') as HTMLSelectElement | null)?.value || 'recent';
  type Row = { name: string; sub: string; img: string; key: string; count: number; action: () => void };
  const rows: Row[] = [];

  if (libraryFilter === 'all' || libraryFilter === 'liked') {
    rows.push({
      name: 'Beğenilenler', sub: `${liked.length} şarkı`, img: './logo.png',
      key: 'Beğenilenler', count: liked.length, action: () => openView('liked')
    });
  }
  if (libraryFilter === 'all' || libraryFilter === 'playlists') {
    for (const pl of playlists as any[]) {
      rows.push({
        name: pl.name || 'Listem', sub: `${(pl.tracks || []).length} şarkı`,
        img: pl.tracks?.[0]?.thumbnail || './logo.png',
        key: String(pl.name || ''), count: (pl.tracks || []).length,
        action: () => { openView('playlists'); playlistManager.openLocalPlaylist(pl.id, playlistContext); }
      });
    }
  }
  if (libraryFilter === 'all' || libraryFilter === 'artists') {
    for (const a of artists as any[]) {
      rows.push({
        name: a.name || 'Sanatçı', sub: 'Sanatçı', img: a.thumbnail || './logo.png',
        key: String(a.name || ''), count: 0,
        action: () => openBrowseDetail(a.id, 'artist', searchContext)
      });
    }
  }

  if (sort === 'name') rows.sort((a, b) => a.key.localeCompare(b.key, 'tr'));
  else if (sort === 'count') rows.sort((a, b) => b.count - a.count);

  libraryList.innerHTML = '';
  if (!rows.length) {
    libraryList.innerHTML = '<div class="library-empty">Bu bölümde henüz içerik yok.</div>';
    return;
  }
  rows.forEach((r) => {
    const el = document.createElement('div');
    el.className = 'library-item';
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.innerHTML = `<img class="library-icon" src="${esc(r.img)}" alt="" onerror="this.src='./logo.png'" />
      <div class="library-item-text">
        <div class="library-item-name">${esc(r.name)}</div>
        <div class="library-item-sub">${esc(r.sub)}</div>
      </div>`;
    el.addEventListener('click', r.action);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); r.action(); } });
    libraryList.appendChild(el);
  });
}

libraryChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    libraryChips.forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    libraryFilter = (chip.dataset.filter as 'all' | 'playlists' | 'liked' | 'artists') || 'all';
    renderLibraryPanel().catch(() => {});
  });
});
document.getElementById('btnLibraryRefresh')?.addEventListener('click', () => renderLibraryPanel().catch(() => {}));
document.getElementById('librarySort')?.addEventListener('change', () => renderLibraryPanel().catch(() => {}));

// Search & Browse Integration
setupSearchInput(searchContext);

// Yerel Dosyalar modalı (ayarlar modalıyla ayni kapanma sozlesmesi)
const localFilesModal = document.getElementById('localFilesModal') as HTMLElement;
function closeLocalFiles(): void {
  localFilesModal?.classList.remove('open');
}
function isLocalFilesOpen(): boolean {
  return !!localFilesModal?.classList.contains('open');
}
localFilesModal?.addEventListener('click', (e) => {
  if (e.target === localFilesModal) closeLocalFiles();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isLocalFilesOpen()) {
    e.stopPropagation();
    closeLocalFiles();
  }
}, true);

// Settings Modal
function closeSettings(): void {
  settingsModal.classList.remove('open');
}
function isSettingsOpen(): boolean {
  return settingsModal.classList.contains('open');
}
if (btnCloseSettings) {
  btnCloseSettings.addEventListener('click', (e) => {
    e.stopPropagation();
    closeSettings();
  });
}
settingsModal.addEventListener('click', (e) => {
  // Yalnizca karta DISINDA (overlay bos alan) tiklanirsa kapat
  if (e.target === settingsModal) closeSettings();
});
// Ayarlar acikken Escape kapatir; kisaayollari da yemesin
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isSettingsOpen()) {
    e.stopPropagation();
    closeSettings();
  }
}, true);
settingDiscordRpc.addEventListener('change', () => {
  window.api?.updateSettings({ discordRpcEnabled: settingDiscordRpc.checked });
  showToast(settingDiscordRpc.checked ? '🎮 Discord RPC Aktif' : 'Discord RPC Devre Dışı');
  refreshRpcStatus();
});

function paintRpcStatus(s: { connected: boolean; enabled: boolean } | null) {
  if (!discordRpcStatus) return;
  if (!s) {
    discordRpcStatus.textContent = 'Kontrol ediliyor…';
    discordRpcStatus.style.color = 'var(--text-muted)';
    return;
  }
  if (!s.enabled) {
    discordRpcStatus.textContent = 'Kapalı';
    discordRpcStatus.style.color = 'var(--text-muted)';
    discordRpcStatus.title = 'Ayarlardan Discord RPC anahtarını aç';
  } else if (s.connected) {
    discordRpcStatus.textContent = '🟢 Bağlı — Dinliyor olarak görünür';
    discordRpcStatus.style.color = '#B68A65';
    discordRpcStatus.title = 'Discord profilinde Dinliyor durumu aktif';
  } else {
    discordRpcStatus.textContent = '🔴 Bağlı değil';
    discordRpcStatus.style.color = '#F04435';
    discordRpcStatus.title = 'Discord masaüstü uygulaması açık ve giriş yapılmış olmalı; Ayarlar > Gizlilik > Mevcut aktiviteyi göster açık olmalı';
  }
}

async function refreshRpcStatus() {
  try {
    const s = await window.api?.getRpcStatus?.();
    if (s) paintRpcStatus(s);
  } catch {}
}
window.api?.onRpcStatus?.((s: { connected: boolean; enabled: boolean }) => paintRpcStatus(s));

// Otomatik guncelleme bildirimleri (paketli surumde main'den gelir)
window.api?.onUpdaterStatus?.((s) => {
  if (s.state === 'available') {
    showToast(`⬇️ Yeni sürüm bulundu (v${s.version}) — indiriliyor…`);
  } else if (s.state === 'downloading' && typeof s.percent === 'number' && s.percent % 25 === 0) {
    showToast(`⬇️ Güncelleme indiriliyor: %${s.percent}`);
  } else if (s.state === 'ready') {
    showToast(`ONAY: Güncelleme hazır (v${s.version}) — yeniden başlatınca kurulacak`);
  } else if (s.state === 'error') {
    console.warn('[Updater]', s.message);
  }
});
if (settingAdblock) {
  settingAdblock.addEventListener('change', () => {
    window.api?.updateSettings({ adblockEnabled: settingAdblock.checked });
    showToast(settingAdblock.checked ? 'PARTI: Reklam engelleyici açık' : 'Reklam engelleyici kapalı');
  });
}

if (btnSaveDiscordAppId && settingDiscordAppId) {
  btnSaveDiscordAppId.addEventListener('click', async () => {
    const val = settingDiscordAppId.value.trim();
    await window.api?.updateSettings({ discordAppId: val });
    showToast(val ? `🎮 Discord App ID güncellendi!` : '🎮 Varsayılan App ID geri yüklendi');
  });
}

if (btnSaveDiscordWebhook && settingDiscordWebhook) {
  btnSaveDiscordWebhook.addEventListener('click', async () => {
    const val = settingDiscordWebhook.value.trim();
    await window.api?.updateSettings({ discordWebhookUrl: val });
    showToast(val ? 'PARTI: Discord Webhook kaydedildi!' : 'Discord Webhook temizlendi');
  });
}

if (btnSaveDisplayName && settingDisplayName) {
  btnSaveDisplayName.addEventListener('click', async () => {
    const val = settingDisplayName.value.trim().slice(0, 40);
    await window.api?.updateSettings({ discordDisplayName: val });
    showToast(val ? `MUSIK: Birlikte dinlemede "${val}" olarak görüneceksin` : 'Görünen ad temizlendi');
  });
}

// Birlikte Dinle (party) — renderer tarafi
type PartyRole = 'off' | 'host' | 'follower';
let partyRole: PartyRole = 'off';
let partyRoom = '';
let partyHostName = '';
let partyListeners = 0;
let lastPartyQueueSig = '';
let partyBadge: HTMLElement | null = null;

let lastToastRole: PartyRole = 'off';

function updatePartyBadge(): void {
  // DOM elementini player bar duzenini bozmamasi icin kesinlikle gizli tutuyoruz
  if (partyBadge) {
    partyBadge.style.display = 'none';
  }

  if (partyRole === 'off') {
    lastPartyQueueSig = '';
    btnDiscordInvite?.classList.remove('active');
    if (btnDiscordInvite) {
      btnDiscordInvite.title = "Discord'a Birlikte Dinle Daveti Gönder / Paylaş";
    }
    lastToastRole = 'off';
    return;
  }

  // Buton yalnizca 32x32px ikon olarak kızıl ışıltı kazanır; asla metin almaz veya genişlemez
  btnDiscordInvite?.classList.add('active');
  const who = partyRole === 'host'
    ? (partyListeners > 0 ? `PARTI: Sen hosting • ${partyListeners} kişi dinliyor` : 'PARTI: Birlikte dinleme başladı')
    : `MUSIK: ${partyHostName || 'Sunucu'} dinletiyor${partyListeners ? ` • ${partyListeners} kişi` : ''}`;

  if (btnDiscordInvite) {
    btnDiscordInvite.title = who;
  }

  // Bildirim ekrandan yukaridan toast olarak basilir
  if (lastToastRole !== partyRole) {
    showToast(who);
    lastToastRole = partyRole;
  }
}

function initParty(): void {
  partyBadge = document.getElementById('partyBadge');
  if (partyBadge) {
    partyBadge.style.display = 'none';
    partyBadge.addEventListener('click', async () => {
      if (partyRole === 'off') return;
      await window.api?.leaveParty?.();
      partyRole = 'off';
      partyRoom = '';
      updatePartyBadge();
      showToast('🚪 Birlikte dinlemeden ayrıldın');
    });
  }

  window.api?.onPartyStatus?.((s: any) => {
    partyRole = (s?.role as PartyRole) || 'off';
    partyRoom = s?.room || '';
    partyHostName = s?.hostName || '';
    partyListeners = s?.listeners || 0;
    updatePartyBadge();
  });

  // Host durumu: katilimci bizi hizalar
  window.api?.onPartySync?.((action: any) => {
    if (!action) return;
    if (action.type === 'track' && action.track) {
      const t: Track = {
        id: action.track.id,
        title: action.track.title || 'Vodoo Music',
        artist: action.track.artist || 'Vodoo Audio',
        thumbnail: `https://i.ytimg.com/vi/${action.track.id}/hqdefault.jpg`,
        duration: action.track.duration || 0
      };
      joinSeek = { id: t.id, t: Math.max(0, Number(action.position) || 0), at: Date.now(), tries: 0 };
      if (currentTrack && currentTrack.id === t.id) {
        // Ayni parca: yeniden yukleme yok; yalnizca oynatma durumunu hizala.
        if (action.playing === false) {
          if (isPlaying) togglePlayPause();
        } else if (!isPlaying) {
          togglePlayPause();
        }
        window.api?.seek?.(Math.max(0, Number(action.position) || 0));
      } else {
        playTrack(t, undefined, { startPaused: action.playing === false, fromParty: true });
      }
      showToast(`MUSIK: ${partyHostName || 'Sunucu'}: ${t.title}`);
    } else if (action.type === 'seek') {
      window.api?.seek?.(Math.max(0, Number(action.position) || 0));
    } else if (action.type === 'pause') {
      if (isPlaying) togglePlayPause();
    } else if (action.type === 'resume') {
      if (!isPlaying) togglePlayPause();
    } else if (action.type === 'queue' && Array.isArray(action.queue) && partyRole === 'follower') {
      // Hostun sirasini goster (kuyruk degisimi "elle parca degistirdin" sayilmaz).
      const incoming: Track[] = action.queue
        .filter((t: any) => t && typeof t.id === 'string' && t.id)
        .map((t: any) => {
          const id = String(t.id).slice(0, 20);
          return {
            id,
            title: String(t.title || 'Vodoo Music').slice(0, 120),
            artist: String(t.artist || 'Vodoo Audio').slice(0, 120),
            thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
            duration: Math.max(0, Math.round(Number(t.duration) || 0))
          };
        });
      const sig = incoming.map((t) => t.id).join(',');
      if (sig === lastPartyQueueSig) return;
      lastPartyQueueSig = sig;
      // Calan parca host sirasinda yoksa baska odadan kalma kuyruk olabilir; uygulama.
      if (currentTrack && incoming.some((t) => t.id === currentTrack?.id)) {
        queueManager.setQueueContext(incoming, currentTrack);
        renderQueueList();
      }
    }
  });

  window.api?.onPartyClosed?.(() => {
    if (partyRole === 'follower') {
      partyRole = 'off';
      partyRoom = '';
      updatePartyBadge();
      showToast('🎉 Parti sona erdi — dinlemen devam ediyor');
    }
  });
}

/** Katilimci elle bir sey yaptiysa partiden ayril (host etkilenmez). */
function leavePartyIfFollowing(reason: string): void {
  if (partyRole !== 'follower') return;
  partyRole = 'off';
  updatePartyBadge();
  window.api?.leaveParty?.();
  showToast(`🚪 Partiden ayrıldın (${reason}) — artık kendi listen`);
}

// ---- Uyku zamanlayıcısı (Spotify tarzi: sure bitince duraklat) ----
const SLEEP_STEPS = [0, 15, 30, 60, 120];
let sleepStepIdx = 0;
let sleepTimer: number | null = null;
let sleepPaintTimer: number | null = null;
let sleepDeadline = 0;

function paintSleepButton(): void {
  if (!btnSleep) return;
  const mins = SLEEP_STEPS[sleepStepIdx];
  const left = mins > 0 ? Math.max(0, Math.ceil((sleepDeadline - Date.now()) / 60000)) : 0;
  btnSleep.innerHTML = icons.clock(14) + (mins > 0 ? String(left) : '');
  btnSleep.classList.toggle('active', mins > 0);
  btnSleep.title = mins > 0
    ? `Uyku zamanlayıcısı: ${left} dk kaldı (kapatmak için tıkla)`
    : 'Uyku zamanlayıcısı (15/30/60/120 dk)';
}

function armSleepTimer(): void {
  if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = null; }
  if (sleepPaintTimer) { clearInterval(sleepPaintTimer); sleepPaintTimer = null; }
  const mins = SLEEP_STEPS[sleepStepIdx];
  if (mins <= 0) { sleepDeadline = 0; paintSleepButton(); return; }
  sleepDeadline = Date.now() + mins * 60 * 1000;
  paintSleepButton();
  sleepPaintTimer = window.setInterval(paintSleepButton, 30000);
  sleepTimer = window.setTimeout(() => {
    sleepTimer = null;
    if (sleepPaintTimer) { clearInterval(sleepPaintTimer); sleepPaintTimer = null; }
    sleepDeadline = 0;
    sleepStepIdx = 0;
    paintSleepButton();
    if (isPlaying) togglePlayPause();
    showToast('😴 Uyku zamanı — müzik duraklatıldı');
  }, mins * 60 * 1000);
}

if (btnSleep) {
  paintSleepButton();
  btnSleep.addEventListener('click', () => {
    sleepStepIdx = (sleepStepIdx + 1) % SLEEP_STEPS.length;
    paintSleepButton();
    armSleepTimer();
    const mins = SLEEP_STEPS[sleepStepIdx];
    showToast(mins > 0 ? `SAAT: ${mins} dk sonra duraklatılacak` : 'SAAT: Uyku zamanlayıcısı kapalı');
  });
}

// ---- Siradaki kuyrugu yerel liste olarak kaydet ----
playlistManager.setupSaveQueueButton(btnSaveQueue, queueSaveName, () => queueManager.getQueue(), showToast);

/**
 * Parçayı sıranın hemen sonrasına ekle (Spotify "sıraya ekle").
 * Ayni kayit ikinci kez eklenmez; karistirma sirasi korunur.
 */
/** Şarkıyı doğrudan bir yerel listeye ekle (Spotify "Add to playlist"). */
async function openPlaylistPicker(track: Track, anchor: HTMLElement): Promise<void> {
  document.getElementById('playlistPicker')?.remove();
  const lists = (await window.api?.getPlaylists?.()) || [];
  const pop = document.createElement('div');
  pop.id = 'playlistPicker';
  pop.className = 'playlist-picker';
  const items = lists.length
    ? lists.map((pl: any) => `<button class="playlist-picker-item" data-id="${esc(pl.id)}">${esc(pl.name)} <span>${(pl.tracks || []).length}</span></button>`).join('')
    : '<div class="playlist-picker-empty">Henüz listen yok</div>';
  pop.innerHTML = `<div class="playlist-picker-title">Listeye ekle</div>${items}<button class="playlist-picker-new" id="plPickerNew">＋ Yeni liste oluştur</button>`;

  const r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 250, r.left - 180))}px`;
  pop.style.top = `${Math.max(8, Math.min(window.innerHeight - 260, r.bottom + 8))}px`;
  document.body.appendChild(pop);

  const close = () => { pop.remove(); document.removeEventListener('click', onOutside); document.removeEventListener('keydown', onKey); };
  const onOutside = (e: MouseEvent) => { if (!pop.contains(e.target as Node)) close(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  setTimeout(() => {
    document.addEventListener('click', onOutside);
    document.addEventListener('keydown', onKey);
  }, 0);

  pop.querySelectorAll<HTMLButtonElement>('.playlist-picker-item').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await window.api?.playlistAdd?.(btn.dataset.id || '', track);
      if (ok) showToast(`MUSIK: Listeye eklendi`);
      close();
    });
  });
  document.getElementById('plPickerNew')?.addEventListener('click', async () => {
    const pl = await window.api?.createPlaylist?.({ name: 'Yeni Liste', tracks: [track] });
    if (pl) showToast('💾 Yeni liste oluşturuldu');
    close();
  });
}

function queueInsertNext(track: Track): void {
  if (!track || !track.id) return;
  leavePartyIfFollowing('sıraya ekledin');
  queueManager.insertNext(track);
  showToast(`EKLE: Sıraya eklendi: ${track.title}`);
}

if (btnDiscordInvite) {
  btnDiscordInvite.addEventListener('click', async () => {
    // TOGGLE OFF: Eğer parti zaten aktifse (host veya follower), partiyi kapat/ayrıl
    if (partyRole !== 'off') {
      await window.api?.leaveParty?.();
      partyRole = 'off';
      partyRoom = '';
      updatePartyBadge();
      showToast('🚪 Birlikte dinleme odası kapatıldı.');
      return;
    }

    if (!currentTrack) {
      showToast('UYARI: Şu anda çalan bir şarkı yok!');
      return;
    }

    // 1) Odayi ac (host) — kuyruk bilgisi main'e gider
    const settings0 = await window.api?.getSettings();
    const hostRes = await window.api?.hostParty?.({ name: settings0?.discordDisplayName || 'Misafir' });
    if (hostRes?.room) {
      partyRole = 'host';
      partyRoom = hostRes.room;
      updatePartyBadge();
    }
    const roomLink = hostRes?.link || '';
    const deviceId = hostRes?.deviceId || '';

    const cur = currentTime || 0;
    const dur = currentDuration || 0;
    const fmt = (s: number) => formatTime(s);

    // Davet linki: oda kodu ve cihaz parmak izi ile güvenli derin link (self-join korumalı)
    const deepLinkRoomParam = deviceId ? `${partyRoom}|${deviceId}` : partyRoom;
    const shareUrl = roomLink || (partyRoom
      ? `https://vodoomusic.vercel.app/party?room=${partyRoom}${deviceId ? `&d=${deviceId}` : ''}`
      : `https://vodoomusic.vercel.app/party?id=${currentTrack.id}&t=${Math.floor(cur)}`);
    const inviteMarkdown = `MUSIK: **Vodoo Music • Birlikte Dinleme**\nMUSIK: **${currentTrack.title}** — *${currentTrack.artist}*\nSAAT: Konum: \`${fmt(cur)} / ${fmt(dur)}\`\nONAY: **Katıl:** ${shareUrl}\nUygulama içi: \`vodoo://party${partyRoom ? `?room=${deepLinkRoomParam}&id=${currentTrack.id}&t=${Math.floor(cur)}` : `?id=${currentTrack.id}&t=${Math.floor(cur)}`}\``;

    try {
      await window.api?.copyToClipboard(inviteMarkdown);
    } catch {
      navigator.clipboard?.writeText(inviteMarkdown).catch(() => {});
    }

    // Gorsel kart: once uygulamanin varsayilan kart sunucusuna (relay) gider;
    // kullanici Ayarlar'da kendi webhook'unu kurduysa o da kullanilir.
    showToast('SAAT: Kart hazırlanıyor...');
    let cardPng = '';
    try {
      cardPng = await renderNowPlayingCard({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album,
        coverUrl: currentTrack.thumbnail,
        currentSec: cur,
        durationSec: dur,
        username: settings0?.discordDisplayName || undefined,
        appLabel: roomLink ? 'Vodoo Music • Birlikte Dinle' : 'Vodoo Music'
      });
    } catch {
      cardPng = '';
    }
    const res = await window.api?.sendDiscordWebhookInvite({
      track: currentTrack,
      currentTime: cur,
      duration: dur,
      cardPng,
      room: partyRoom
    });

    if (res?.success) {
      showToast(roomLink
        ? 'PARTI: Birlikte dinleme açıldı! Bağlantı panoya kopyalandı, kart kanala gönderildi.'
        : 'PARTI: Birlikte Dinle kartı kanala gönderildi ve panoya kopyalandı!');
    } else {
      showToast(`📋 Davet panoya kopyalandı${roomLink ? ` (${shareUrl})` : ''}${res?.error ? ` — kart gönderilemedi` : ''}`);
    }
  });
}

// Remote Control Handler (e.g. from Discord bot or local API)
let lastVolToastAt = 0;
function throttledVolumeToast() {
  const now = Date.now();
  if (now - lastVolToastAt < 800) return;
  lastVolToastAt = now;
  showToast(`🔊 Ses: %${Math.round(parseFloat(volumeSlider.value) * 100)}`);
}

window.api?.onRemoteControl?.((action: string, payload?: any) => {
  if (action === 'play' || action === 'resume') {
    if (!isPlaying) togglePlayPause();
  } else if (action === 'pause') {
    if (isPlaying) togglePlayPause();
  } else if (action === 'toggle') {
    togglePlayPause();
  } else if (action === 'next') {
    playNext();
  } else if (action === 'prev') {
    playPrev();
  } else if (action === 'volume' && typeof payload === 'number') {
    setVolume(payload);
  } else if (action === 'seek' && typeof payload === 'number') {
    pendingSeek = { t: payload, at: Date.now() };
    window.api?.seek?.(payload);
  } else if (action === 'playTrack' && payload && payload.id) {
    // Placeholder'lar main + renderer merge guard'lariyla AYNI olmali
    // ('Vodoo Music'/'Vodoo Audio'); farkli placeholder'da motor metadatasi
    // hic birlesmez ve deep-link parcasi 'Vodoo Track' olarak kalir.
    const trackToPlay: Track = {
      id: payload.id,
      title: payload.title || 'Vodoo Music',
      artist: payload.artist || 'Vodoo Audio',
      thumbnail: payload.thumbnail || `https://i.ytimg.com/vi/${payload.id}/hqdefault.jpg`,
      duration: payload.duration || 0
    };
    playTrack(trackToPlay).then(() => {
      if (typeof payload.seek === 'number' && payload.seek > 0) {
        // Reklam yutarsa motor poll'da tekrar tekrar uygular (joinSeek)
        joinSeek = { id: trackToPlay.id, t: payload.seek, at: Date.now(), tries: 0 };
        pendingSeek = { t: payload.seek, at: Date.now() };
        window.api?.seek?.(payload.seek);
      }
    });
    const hasSeek = typeof payload.seek === 'number' && payload.seek > 0;
    showToast(hasSeek
      ? `PARTI: Vodoo Party • ${formatTime(payload.seek)} konumundan devam ediliyor`
      : 'PARTI: Vodoo Party şarkısına bağlanıldı!');
    } else if (action === 'playTrackMeta' && payload && payload.id) {
    // Deep link zenginlestirmesi (kuyruk bildiriminden once tanimlanir)    // Deep link zenginlestirmesi: oynatma YENIDEN baslatilmaz, sadece
    // baslik/sanatci/sure bilgisi doldurulur (arayuzde 00:00 / Vodoo Track kalmasin)
    if (currentTrack && currentTrack.id === payload.id) {
      let changed = false;
      if (payload.title && currentTrack.title !== payload.title) { currentTrack.title = payload.title; changed = true; }
      if (payload.artist && currentTrack.artist !== payload.artist) { currentTrack.artist = payload.artist; changed = true; }
      if (payload.duration && currentTrack.duration !== payload.duration) {
        currentTrack.duration = payload.duration;
        currentTrack.durationFormatted = formatTime(payload.duration);
        changed = true;
      }
      if (changed) {
        applyCurrentTrackUI(currentTrack);
        if (currentQueue[currentIndex]) {
          currentQueue[currentIndex] = { ...currentQueue[currentIndex] };
        }
      }
    }
  } else if (action === 'toast' && payload && payload.message) {
    showToast(payload.message);
  }
});

// Keyboard Shortcuts
window.addEventListener('keydown', (e: KeyboardEvent) => {
  // Pencere arka planda/fokus degilken kisayollar TETIKLENMEZ: baska uygulamada
  // yazarken Space/L/N gibi tuslar vodoo'e gitmemeli.
  if (!document.hasFocus() || document.visibilityState === 'hidden') return;
  // Ayarlar acikken oynatma kisayollari calismaz
  if (isSettingsOpen() || isLocalFilesOpen()) return;

  const target = e.target as HTMLElement;
  const isInput = !!(
    target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable ||
      (target instanceof Element && target.closest('input, textarea'))
    )
  );

  if (isInput) {
    if (e.code === 'Escape' && target instanceof HTMLElement) {
      target.blur();
    }
    return;
  }

  const code = e.code;

  if (code === 'Escape') {
    closeAllRightDrawers();
  }

  if (code === 'ArrowLeft') {
    e.preventDefault();
    if (e.shiftKey) playPrev();
    else if (currentDuration > 0) {
      const t = Math.max(0, currentTime - 5);
      pendingSeek = { t, at: Date.now() };
      window.api?.seek(t);
    }
  } else if (code === 'ArrowRight') {
    e.preventDefault();
    if (e.shiftKey) playNext();
    else if (currentDuration > 0) {
      const t = Math.min(currentDuration, currentTime + 5);
      pendingSeek = { t, at: Date.now() };
      window.api?.seek(t);
      if (t >= currentDuration - 1.5) armSeekEndWatch();
    }
  } else if (code === 'ArrowUp') {
    e.preventDefault();
    setVolume(parseFloat(volumeSlider.value) + 0.05);
    throttledVolumeToast();
  } else if (code === 'ArrowDown') {
    e.preventDefault();
    setVolume(parseFloat(volumeSlider.value) - 0.05);
    throttledVolumeToast();
  } else {
    // Kullanici tarafindan yeniden atanabilir kisayollar
    const action = actionForCode(code, shortcuts);
    if (action) {
      e.preventDefault();
      runShortcut(action);
    }
  }
});

// Hardware Media Keys & Windows Overlay Integration (MediaSession API)
if ('mediaSession' in navigator) {
  try {
    navigator.mediaSession.setActionHandler('play', () => { if (!isPlaying) togglePlayPause(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (isPlaying) togglePlayPause(); });
    navigator.mediaSession.setActionHandler('nexttrack', () => { playNext(); });
    navigator.mediaSession.setActionHandler('previoustrack', () => { playPrev(); });
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        pendingSeek = { t: details.seekTime, at: Date.now() };
        window.api?.seek?.(details.seekTime);
      }
    });
  } catch (e) {
    console.debug('[MediaSession] Action handler error:', e);
  }
}

// ---- Yerel Dosyalar (bagimsiz oynatici) ----
function renderLocalTrackList(): void {
  const host = document.getElementById('localTrackList');
  if (!host) return;
  host.innerHTML = '';
  if (!localTracks.length) {
    host.innerHTML = '<div style="color:var(--text-muted); padding:16px;">Henüz dosya seçilmedi.</div>';
    return;
  }
  localTracks.forEach((t, i) => {
    const row = document.createElement('div');
    row.className = 'local-track' + (i === localIndex ? ' current' : '');
    const num = document.createElement('span');
    num.className = 'local-track-index';
    num.textContent = String(i + 1).padStart(2, '0');
    const name = document.createElement('span');
    name.className = 'local-track-name';
    name.textContent = displayName(t);
    const indicator = document.createElement('span');
    indicator.className = 'local-track-indicator';
    const meta = document.createElement('span');
    meta.className = 'local-track-meta';
    meta.textContent = `${formatBytes(t.size)} • ${String(t.ext || '').toUpperCase()}`;
    row.appendChild(num);
    row.appendChild(name);
    row.appendChild(indicator);
    row.appendChild(meta);
    row.addEventListener('click', () => localPlayIndex(i));
    host.appendChild(row);
  });
}

function updateLocalPlayButton(): void {
  const icon = document.getElementById('localPlayIcon')?.querySelector('path');
  if (!icon) return;
  const playing = !!localAudio && !localAudio.paused;
  icon.setAttribute('d', playing ? 'M6 19h4V5H6v14zm8-14v14h4V5h-4z' : 'M8 5v14l11-7z');
}

function localPlayIndex(i: number): void {
  if (!localAudio || !localTracks.length) return;
  // Yerel parca başlarken ana motoru durdur (tek ses kuralı).
  if (isPlaying) {
    isPlaying = false;
    userPaused = true;
    updatePlayPauseUI();
    window.api?.pause?.(currentTime || 0).catch(() => {});
  }
  localIndex = ((i % localTracks.length) + localTracks.length) % localTracks.length;
  const t = localTracks[localIndex];
  localAudio.src = t.dataUrl;
  localAudio.play().then(updateLocalPlayButton).catch(() => showToast('UYARI: Dosya oynatılamadı'));
  renderLocalTrackList();
}

function initLocalFiles(): void {
  localAudio = new Audio();
  const timeEl = document.getElementById('localTime');
  const seek = document.getElementById('localSeek') as HTMLInputElement | null;
  localAudio.addEventListener('timeupdate', () => {
    if (timeEl) timeEl.textContent = `${formatTime(localAudio?.currentTime || 0)} / ${formatTime(localAudio?.duration || 0)}`;
    if (seek && localAudio && Number.isFinite(localAudio.duration) && localAudio.duration > 0) {
      seek.value = String(Math.round((localAudio.currentTime / localAudio.duration) * 1000));
    }
  });
  localAudio.addEventListener('ended', () => { if (localTracks.length) localPlayIndex(localIndex + 1); });
  localAudio.addEventListener('play', updateLocalPlayButton);
  localAudio.addEventListener('pause', updateLocalPlayButton);

  document.getElementById('btnLocalFiles')?.addEventListener('click', () => {
    localFilesModal?.classList.add('open');
  });
  document.getElementById('btnCloseLocalFiles')?.addEventListener('click', () => {
    closeLocalFiles();
  });
  document.getElementById('btnPickLocal')?.addEventListener('click', async () => {
    const picked = await window.api?.pickLocalFiles?.();
    if (!Array.isArray(picked) || !picked.length) return;
    const fresh = dedupeLocalTracks(picked);
    localTracks = localTracks.concat(fresh);
    renderLocalTrackList();
    showToast(`${fresh.length} dosya eklendi`);
  });
  document.getElementById('localPlay')?.addEventListener('click', () => {
    if (!localAudio) return;
    if (localAudio.paused) {
      if (!localAudio.src && localTracks.length) localPlayIndex(0);
      else localAudio.play().catch(() => {});
    } else localAudio.pause();
  });
  document.getElementById('localPrev')?.addEventListener('click', () => localPlayIndex(Math.max(0, localIndex - 1)));
  document.getElementById('localNext')?.addEventListener('click', () => localPlayIndex(localIndex + 1));
  seek?.addEventListener('input', () => {
    if (localAudio && Number.isFinite(localAudio.duration)) {
      localAudio.currentTime = (Number(seek.value) / 1000) * localAudio.duration;
    }
  });
  renderLocalTrackList();
}

// App Initialization
async function initApp() {
  const settings = await window.api?.getSettings();
  if (settings) {
    if (typeof settings.volume === 'number') {
      setVolume(settings.volume);
    }
    autoplayEnabled = normalizeAutoplay(settings.autoplay);
    const autoplayCheckbox = document.getElementById('settingAutoplay') as HTMLInputElement | null;
    if (autoplayCheckbox) autoplayCheckbox.checked = autoplayEnabled;
    if (typeof settings.playbackRate === 'number') {
      applyPlaybackRate(settings.playbackRate, false);
    }
    if (settings.shortcuts) {
      shortcuts = normalizeShortcuts(settings.shortcuts);
    }
    renderShortcutList();
    if (settings.repeat === 'all' || settings.repeat === 'one' || settings.repeat === 'off') {
      repeatMode = settings.repeat;
    }
    if (typeof settings.shuffle === 'boolean') {
      isShuffled = settings.shuffle;
    } else {
      isShuffled = true;
    }
    queueManager.setShuffled(isShuffled);
    const shuffleMode = settings.shuffleMode === 'smart' ? 'smart' : 'classic';
    queueManager.setShuffleMode(shuffleMode);
    const shuffleModeSelect = document.getElementById('settingShuffleMode') as HTMLSelectElement | null;
    if (shuffleModeSelect) shuffleModeSelect.value = shuffleMode;
    btnShuffle.classList.toggle('active', isShuffled);
    applyRepeatUI();
    if (typeof settings.discordRpcEnabled === 'boolean') {
      settingDiscordRpc.checked = settings.discordRpcEnabled;
    }
    refreshRpcStatus().catch(() => {});
    if (settingAdblock && typeof settings.adblockEnabled === 'boolean') {
      settingAdblock.checked = settings.adblockEnabled;
    }
    if (typeof settings.discordAppId === 'string' && settingDiscordAppId) {
      settingDiscordAppId.value = settings.discordAppId;
    }
    if (typeof settings.discordWebhookUrl === 'string' && settingDiscordWebhook) {
      settingDiscordWebhook.value = settings.discordWebhookUrl;
    }
    if (typeof settings.discordDisplayName === 'string' && settingDisplayName) {
      settingDisplayName.value = settings.discordDisplayName;
    }
  }

  // Son oturumun sirasini geri yukle (OTOMATIK OYNATMA YOK - Spotify davranisi)
  try {
    const saved = await window.api?.getQueueState?.();
    if (saved && Array.isArray(saved.queue) && saved.queue.length) {
      const tracks: Track[] = saved.queue
        .filter((t: Track) => t && t.id)
        .map((t: Track) => ({
          id: String(t.id),
          title: t.title || 'Vodoo Music',
          artist: t.artist || 'Vodoo Audio',
          album: t.album || '',
          thumbnail: t.thumbnail || `https://i.ytimg.com/vi/${t.id}/hqdefault.jpg`,
          duration: Math.max(0, Number(t.duration) || 0),
          source: t.source === 'radio' ? 'radio' : 'pick'
        }));
      if (tracks.length) {
        const idx = Math.max(0, Math.min(Number(saved.currentIndex) || 0, tracks.length - 1));
        queueManager.setQueueContext(tracks, tracks[idx]);
        currentTrack = queueManager.getCurrentTrack();
        if (currentTrack) {
          applyCurrentTrackUI(currentTrack);
          currentDuration = currentTrack.duration || 0;
          durationLabel.textContent = formatTime(currentDuration);
          renderQueueList();
        }
      }
    }
  } catch (e) {
    console.warn('[Queue] restore failed:', e);
  }

  await libraryManager.initLikedTracks();
  await libraryManager.initFollowedArtists();
  await renderLibraryPanel().catch(() => {});

  loadExplore();
}

initParty();
initLocalFiles();
initApp();
