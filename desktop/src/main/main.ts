import { app, BrowserWindow, ipcMain, shell, screen, clipboard, dialog } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { autoUpdater } from 'electron-updater';
import { BotServer } from './api/bot-server.js';
import { DiscordRpcManager } from './api/discord-rpc.js';
import { InnerTubeService } from './api/innertube.js';
import { AudioEngine } from './api/audio-engine.js';
import { AppStore } from './store/index.js';
import { PartyService } from './api/party.js';
import { getAnonymizedDeviceId } from './utils/deviceInfo.js';
import type { Track, PlaybackStatus, AppSettings, FollowedArtist, UpdaterStatus } from '../types/index.js';

// Marka adi Electron varsayilani (package.json name) yerine urun adi olur;
// app.getPath('userData') yolunu da belirler (%APPDATA%\Vodoo Music).
// Dev, kurulu surumle ayni userData + tek-instance kilidini paylasmasin diye
// ayri ad kullanir — iki uygulama paralel acilabilir.
if (app.isPackaged) {
  app.setName('Vodoo Music');
} else {
  app.setName('Vodoo Music Dev');
}
// Gorev cubugu / medya tuslari kimligi: installer appId ile ayni, dev ayri grup.
if (process.platform === 'win32') {
  app.setAppUserModelId(app.isPackaged ? 'com.vodoo.music' : 'com.vodoo.music.dev');
}

// Prevent YouTube / Google from blocking automated browser features & autoplay policy
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const existingFeatures = app.commandLine.getSwitchValue('enable-features');
app.commandLine.appendSwitch('enable-features', existingFeatures ? `${existingFeatures},ClientHints,UserAgentClientHint` : 'ClientHints,UserAgentClientHint');

let mainWindow: BrowserWindow | null = null;
const botServer = new BotServer(9864);const store = new AppStore();
const initialSettings = store.getSettings();
const discordRpc = new DiscordRpcManager(initialSettings.discordRpcEnabled, initialSettings.discordAppId);
const innerTube = new InnerTubeService();
const audioEngine = new AudioEngine();
const party = new PartyService();
// Birlikte Dinle relay adresi (site ile ayni origin; oda + kart sunucusu)
const PARTY_RELAY = process.env.VODOO_PARTY_RELAY || 'https://vodoomusic.vercel.app';
const BRAND_LOGO_URL = 'https://cdn.discordapp.com/icons/1569579754565148783/0b9fd504cded5e6afcec6a552bf832ec.png';
// Vodoo Discord davet linki ortam degiskeniyle verilir; bos ise davet
// butonlari/alanlari hic olusturulmaz (baska bir topluluga yonlendirme yok).
const BRAND_DISCORD_INVITE = process.env.VODOO_DISCORD_INVITE_URL || 'https://discord.gg/vodoo';
// Yerel Discord bot koprusu (port 9864) ilk surumde KAPALI. Sunucu tarafi
// begenirse VODOO_BOT_SERVER=1 ile tek satirda geri acilir; UI satiri da
// index.html'de ayni sekilde geri eklenir.
const BOT_SERVER_ENABLED = process.env.VODOO_BOT_SERVER === '1';
audioEngine.setAdblockEnabled(initialSettings.adblockEnabled !== false).catch(() => {});
// Aninda baslatma: YT sayfasi isinirken dogrudan akisla sesi hemen ver
audioEngine.setStreamProvider(async (videoId: string) => {
  try {
    const player = await innerTube.getPlayer(videoId);
    return player?.streamUrl || null;
  } catch {
    return null;
  }
});
// Reklam destekli parcalarda reklam ses akisinin icindedir: ayni sarki icin
// rekamsiz karsilik varsa motor oraya gecer, yoksa reklam sessize alinir.
audioEngine.setCleanSourceResolver(
  (videoId: string) => innerTube.findCleanSource(
    videoId,
    currentTrack?.title || '',
    currentTrack?.artist || '',
    Math.round(currentTrack?.duration || 0)
  ),
  (oldId: string, newId: string) => {
    console.log(`[Main] source swapped (ad-free): ${oldId} -> ${newId}`);
    if (currentTrack && currentTrack.id === oldId) {
      const info = innerTube.getPlayer(newId);
      currentTrack = { ...currentTrack, id: newId };
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('player:track-changed', currentTrack);
      }
    }
  }
);

let currentTrack: Track | null = null;
// Birlikte Dinle: renderer'in bildirdigi kuyruk + motorun gordugu gercek durum
let partyQueue: { id: string; title: string; artist: string; duration: number }[] = [];
let lastPartySyncQueueSig = '';
let partyLocal = { trackId: '', position: 0, playing: false };
// Kullanicinin ACIK oynatma niyeti: son eylemi duraklatma ise true olur. Motor
// veya bir gecis bir an "caliyor" gorsterse bile Discord/bot/parti 'playing'e
// donmemeli; renderer'daki userPaused korumasi arayuzu 'duraklatildi'da tutuyor,
// ama poll bunu main'de filtrelemiyordu -> "uygulamada sarki durmus ama Discord
// devam ediyor" asimetrisi. player:play/pause/resume IPC'leri bunu gunceller.
let userPausedIntent = false;

// Motor gecisi sirasinda eski videodan gelen bayat raporlari eleme.
// playTrack istendiginde kurulur, motor yeni videoyu dogrulayinca temizlenir.
let pendingVideoId: string | null = null;
let pendingVideoTimer: NodeJS.Timeout | null = null;

function setPendingVideoId(id: string): void {
  pendingVideoId = id;
  if (pendingVideoTimer) clearTimeout(pendingVideoTimer);
  pendingVideoTimer = setTimeout(() => { pendingVideoId = null; }, 2000);
}

function clearPendingVideoId(): void {
  pendingVideoId = null;
  if (pendingVideoTimer) {
    clearTimeout(pendingVideoTimer);
    pendingVideoTimer = null;
  }
}

// Deep Link Protocol (vodoo://) and Single Instance Lock
// Yalnizca kurulu (packaged) uretim kaydeder: dev electron.exe kendi kaydini
// yazarsa Windows 'Electron adli uygulama acilsin mi' diyalogunu gosterir.
if (app.isPackaged) {
  app.setAsDefaultProtocolClient('vodoo');
}

// Uygulama kapaliyken tiklanan vodoo:// linki argv ile gelir; pencere ve
// renderer hazir olana kadar bekletilir (did-finish-load sonrasi flush).
let pendingDeepLinkUrl: string | null = null;

function handleDeepLink(rawUrl: string): void {
  try {
    const clean = rawUrl.replace(/^vodoo:\/\/?/, 'http://localhost/');
    const parsed = new URL(clean);
    const videoId = parsed.searchParams.get('id') || parsed.searchParams.get('v') || parsed.pathname.replace(/^\//, '');
    const seekTime = Number(parsed.searchParams.get('t')) || 0;
    let room = (parsed.searchParams.get('room') || parsed.searchParams.get('partyId') || parsed.searchParams.get('joinSecret') || '').toLowerCase();
    let targetDeviceId = parsed.searchParams.get('device') || parsed.searchParams.get('deviceId') || parsed.searchParams.get('d') || '';

    // room_id|device_id formatını çöz
    if (room.includes('|')) {
      const parts = room.split('|');
      room = parts[0].trim();
      if (!targetDeviceId && parts[1]) {
        targetDeviceId = parts[1].trim();
      }
    }

    if (!videoId && !room) return;

    // Cihaz parmak izi koruması: Kendi açtığı partiye katılamaz
    const localDeviceId = getAnonymizedDeviceId().toLowerCase();
    if (targetDeviceId && targetDeviceId.toLowerCase() === localDeviceId) {
      console.warn(`[Party] Kendi partisine (cihazına) katılma engellendi: deviceId=${targetDeviceId}`);
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
        mainWindow.webContents.send('bot:remote-control', 'toast', { message: 'Kendi partinize (cihazınıza) katılamazsınız!' });
      }
      return;
    }

    // Parti odasi: host'a katil (senkron room.state -> renderer hizalama)
    if (room && /^[a-z0-9]{6,20}$/.test(room)) {
      if (party.getRole() === 'host' && party.getRoom() === room) {
        console.log(`[Party] Kendi odasına katılma engellendi: room=${room}`);
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
          mainWindow.webContents.send('bot:remote-control', 'toast', { message: 'Kendi partinize (cihazınıza) katılamazsınız!' });
        }
      } else {
        party.setName(store.getSettings().discordDisplayName || 'Misafir');
        party.join(room, targetDeviceId).then((ok) => {
          console.log(`[Party] deep link join room=${room} ok=${ok}`);
          if (!ok && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
            // Kendi odasi kontrolu yukarida ayrildi; buraya ulasan false = oda
            // bulunamadi/kapali ya da relay anlik erisilemedi. Yaniltici "kendi
            // partin" mesaji yerine gercegi soyle; derin baglanti parcasi yine de
            // asagida id+t ile caliyor (yalnizca canli senkron olmaz).
            mainWindow.webContents.send('bot:remote-control', 'toast', { message: 'Odaya katilinamadi — oda kapali olabilir; sarkina yine de baglanildi.' });
          }
        }).catch(() => {});
      }
    }
    const send = (meta?: { title?: string; artist?: string; duration?: number }) => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
        if (meta) {
          // Zenginlestirme AYRI aksiyon: oynatmayi yeniden baslatmasin,
          // sadece baslik/sure bilgisini doldursun.
          mainWindow.webContents.send('bot:remote-control', 'playTrackMeta', { id: videoId, ...meta });
        } else {
          mainWindow.webContents.send('bot:remote-control', 'playTrack', { id: videoId, seek: seekTime });
        }
      }
    };
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
      // Once hemen baslat (gecikme olmasin), sonra gercek baslik/sure ile
      // zenginlestir: kullanici "Vodoo Track / 00:00" gormesin.
      send();
      innerTube.getPlayer(videoId).then((info: { title?: string; artist?: string; duration?: number } | null) => {
        if (info) send({ title: info.title, artist: info.artist, duration: info.duration });
      }).catch(() => {});
    } else {
      pendingDeepLinkUrl = rawUrl;
    }
  } catch (e) {
    console.warn('[Main] Deep link parse error:', e);
  }
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
} else {
  app.on('second-instance', (_event, commandLine) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    const deepArg = commandLine.find(arg => arg.startsWith('vodoo://'));
    if (deepArg) handleDeepLink(deepArg);
  });
}

app.on('open-url', (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

// Tekrarli cagriyi keser: before-quit / window-all-closed / closed olaylari
// quitApplication icindeki app.quit() ve destroy() ile yeniden tetikleniyordu
// (Maximum call stack size exceeded -> ani kapanis).
let quitting = false;

// Otomatik guncelleme: yalnizca paketlenmis derlemede calisir (GitHub Releases).
// Indirme sessiz, kurulum kullaniciya sorulur; "Sonra" derse cikista kurulur.
function setupAutoUpdater(): void {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  const send = (status: UpdaterStatus) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('updater:status', status);
    }
  };

  autoUpdater.on('checking-for-update', () => send({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => send({ state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => send({ state: 'none' }));
  autoUpdater.on('download-progress', (p) => send({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => {
    send({ state: 'ready', version: info.version });
    if (!mainWindow || mainWindow.isDestroyed()) return;
    void dialog.showMessageBox(mainWindow, {
      type: 'info',
      buttons: ['Şimdi yeniden başlat', 'Sonra'],
      defaultId: 0,
      cancelId: 1,
      title: 'Güncelleme hazır',
      message: `Vodoo Music v${info.version} indirildi.`,
      detail: 'Şimdi yeniden başlatmak ister misin? "Sonra" dersen güncelleme uygulama kapanınca kurulur.'
    }).then(({ response }) => {
      if (response === 0) autoUpdater.quitAndInstall();
    });
  });
  autoUpdater.on('error', (err) => send({ state: 'error', message: String(err?.message || err) }));

  setTimeout(() => { autoUpdater.checkForUpdates().catch(() => {}); }, 8000);
}

function quitApplication(): void {
  if (quitting) return;
  quitting = true;
  try { audioEngine.destroy(); } catch {}
  try { botServer.stop(); } catch {}
  try { discordRpc.destroy(); } catch {}
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.destroy(); } catch {}
    mainWindow = null;
  }
  try { app.quit(); } catch {}
  setTimeout(() => {
    try { app.exit(0); } catch {}
    try { process.exit(0); } catch {}
  }, 100);
}

function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

function ensureWindowWithinBounds(w: number, h: number): { x?: number; y?: number } {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const { width, height } = primary.workAreaSize;
  const x = Math.max(0, Math.floor((width - w) / 2));
  const y = Math.max(0, Math.floor((height - h) / 2));
  return { x, y };
}

function createWindow(): void {
  const width = 1200;
  const height = 800;
  const bounds = ensureWindowWithinBounds(width, height);

  const baseDir = app.isPackaged
    ? path.join(process.resourcesPath, 'assets')
    : path.join(__dirname, '../../assets');

  const iconPath = process.platform === 'win32'
    ? path.join(baseDir, 'icon.ico')
    : path.join(baseDir, 'icon.png');

  mainWindow = new BrowserWindow({
    width,
    height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'win32' ? {
      color: '#050303',
      symbolColor: '#C51D20',
      height: 38
    } : false,
    backgroundColor: '#050303',
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true
    }
  });

  // Gezinme kilidi: uygulama penceresi asla baska sayfaya gitmez.
  // http(s) dis baglantilar tarayicida acilir, diger semalar reddedilir.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
  });

  // Izin kilidi: uygulama mikrofon/kamera/konum/bildirim istemez.
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

  // Safe external URL handler
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Load renderer
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('close', () => {
    quitApplication();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    quitApplication();
  });
}

// App lifecycle
app.whenReady().then(async () => {
  createWindow();

  // Soğuk-start derin bağlantı: pencere renderer'ı yükleyince bekleyen linki uygula
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.once('did-finish-load', () => {
      if (pendingDeepLinkUrl) {
        const url = pendingDeepLinkUrl;
        pendingDeepLinkUrl = null;
        handleDeepLink(url);
      }
    });
  }
  const coldDeepArg = process.argv.find((arg) => arg.startsWith('vodoo://'));
  if (coldDeepArg) handleDeepLink(coldDeepArg);

  audioEngine.prewarm();

  // Setup AudioEngine updates
  audioEngine.setOnUpdate((playback) => {
    // Gecis sirasinda eski videonun bayat raporu: secimi geri almasin diye yoksay
    if (playback.videoId && pendingVideoId && playback.videoId !== pendingVideoId
        && currentTrack && playback.videoId !== currentTrack.id) {
      return;
    }
    if (playback.videoId && pendingVideoId && playback.videoId === pendingVideoId) {
      clearPendingVideoId();
    }
    // Autoplay / Radio track transition detection
    // (reklam oynarken adopt YOK: reklam videosu parca sanilip kuyruk/bot kirlenmez)
    // Isıtma (prewarm) sirasinda sayfa kendi kendine video oynatabilir: hicbir
    // parca ISTENMEDIYSE (currentTrack ve pendingVideoId yok) adopt ETME.
    if (playback.videoId && !playback.isAd && !currentTrack && !pendingVideoId) {
      return;
    }
    if (playback.videoId && !playback.isAd && (!currentTrack || currentTrack.id !== playback.videoId)) {
      // Prewarm'da bekleyen duraklatilmis videoyu parca sanma (henuz hic calinmadiysa)
      if (!currentTrack && playback.paused) {
        clearPendingVideoId();
      } else {
        console.log(`[AudioEngine] 🎵 Track transitioned in player: ${playback.videoId} - "${playback.title || 'Unknown'}" by ${playback.artist || 'Unknown'}`);
        currentTrack = {
          id: playback.videoId,
          title: playback.title || 'Vodoo Music',
          artist: playback.artist || 'Vodoo Audio',
          thumbnail: playback.thumbnail || `https://i.ytimg.com/vi/${playback.videoId}/hqdefault.jpg`,
          duration: playback.duration || 0
        };
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('player:track-changed', currentTrack);
        }
      }
    } else if (currentTrack && currentTrack.id === playback.videoId) {
      if (playback.duration && (!currentTrack.duration || currentTrack.duration <= 0)) {
        currentTrack.duration = playback.duration;
      }
      if (playback.title && currentTrack.title === 'Vodoo Music' && playback.title !== 'YouTube Music') {
        currentTrack.title = playback.title;
      }
      if (playback.artist && currentTrack.artist === 'Vodoo Audio') {
        currentTrack.artist = playback.artist;
      }
      if (playback.thumbnail && (!currentTrack.thumbnail || currentTrack.thumbnail.includes('hqdefault.jpg'))) {
        currentTrack.thumbnail = playback.thumbnail;
      }
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('player:update', playback);
    }

    const enginePlaying = !playback.paused && (playback.playerState === 1 || playback.playerState === 3);
    // Kullanici acikca duraklattiyse motor/gecis bir an "caliyor" gorsterse bile
    // 'playing' YAYINLANMAZ (bkz. userPausedIntent).
    const isPlaying = enginePlaying && !userPausedIntent;
    const status: PlaybackStatus = isPlaying ? 'playing' : (currentTrack ? 'paused' : 'stopped');
    const dur = Math.min(Math.max(0, Number(playback.duration || currentTrack?.duration || 0) || 0), 12 * 3600);
    const progress = dur > 0 ? (playback.currentTime / dur) * 100 : 0;
    // Parti senkronu icin motorun gordugu gercek durum
    partyLocal = { trackId: currentTrack?.id || '', position: playback.currentTime || 0, playing: isPlaying };

    // Reklam sirasinda bot/Discord durumunu dondur: gercek sarkinin konumu korunur.
    // updatedAt yine de tazelenir ki bot bayatlik sanmasin.
    if (!playback.isAd) {
      botServer.updatePlaybackState({
        status,
        isPlaying,
        track: currentTrack,
        currentTime: playback.currentTime,
        duration: dur,
        progress
      });

      discordRpc.update(currentTrack, status, playback.currentTime, party.getRole() === 'host');
    } else {
      botServer.updatePlaybackState({});
      // Reklam katmaninda bile gercek duraklama Discord'a yansisin: takili
      // isAd sinyali presence'i 'playing'de kilitliyor, kullanici pause
      // etse bile bot/RPC o duragi gormuyordu. Kullanicinin acik duraklatma
      // niyeti de burada respect edilir (reklam sinyali takili kalsa bile).
      if (playback.paused || userPausedIntent) {
        discordRpc.update(currentTrack, currentTrack ? 'paused' : 'stopped', playback.currentTime, party.getRole() === 'host');
      }
    }
  });

  // ------------------------------------------------------------------
  // Birlikte Dinle (party): host durumu relay'e yazar, katilimci host'tan
  // hizalanir. Renderer kuyrugu main'e bildirir; uygulama ici ayar gerektirmez.
  // ------------------------------------------------------------------
  party.configure({
    getState: () => ({
      track: currentTrack ? {
        id: currentTrack.id,
        title: currentTrack.title,
        artist: currentTrack.artist,
        duration: Math.round(currentTrack.duration || 0)
      } : null,
      position: partyLocal.position,
      playing: partyLocal.playing,
      queue: partyQueue
    }),
    onFollow: (state) => {
      // Host kuyrugu degistiyse katilimciya da gonder (Spotify "Listen Along" sirasi).
      // Oda kodu imzaya dahil: baska odaya geciste eski kuyruk yapismasin.
      const queueSig = `${state.room || ''}|${(state.queue || []).map((t) => t.id).join(',')}`;
      if (queueSig !== lastPartySyncQueueSig && mainWindow && !mainWindow.isDestroyed()) {
        lastPartySyncQueueSig = queueSig;
        mainWindow.webContents.send('party:sync', { type: 'queue', queue: state.queue || [] });
      }
      if (!state.track) return;
      const action = party.needsCorrection(state, partyLocal.trackId, partyLocal.position, partyLocal.playing);
      if (action && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('party:sync', action);
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('party:status', {
          role: 'follower',
          room: state.room,
          hostName: state.hostName,
          listeners: state.listeners || 0,
          track: state.track,
          position: state.position,
          playing: state.playing,
          closed: false
        });
      }
    },
    onSnapshot: (snap) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('party:status', snap);
      }
    },
    onClosed: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('party:closed', { reason: 'host-left' });
      }
    }
  });

  // Apply initial volume
  audioEngine.setVolume(initialSettings.volume || 0.8);

  // Start local Bot REST API (varsayilan kapali, bkz. BOT_SERVER_ENABLED)
  if (BOT_SERVER_ENABLED) {
    await botServer.start();
    botServer.setControlCallback((action, payload) => {
      // Henuz hic parca secilmediyse play/resume motoru direkt calistirmaz:
      // prewarm videosu hayalet parca olurdu. Bunun yerine renderer kuyruga karar verir.
      if (!currentTrack && (action === 'play' || action === 'resume')) {
        if (mainWindow && !mainWindow.isDestroyed()) {
          // Renderer yalnizca 'play' aksiyonunu anlar; alias'i normalize et
          mainWindow.webContents.send('bot:remote-control', 'play', payload);
        }
        return;
      }
      if (action === 'play' || action === 'resume') {
        userPausedIntent = false;
        audioEngine.resume();
        // Discord presence'i aninda yansit: poll'a birakmak isAd/bot duraginda
        // "hâlâ çalıyor" goruntusunu birakiyordu.
        if (currentTrack) discordRpc.update(currentTrack, 'playing', partyLocal.position || 0);
      } else if (action === 'pause') {
        userPausedIntent = true;
        audioEngine.pause();
        if (currentTrack) discordRpc.update(currentTrack, 'paused', partyLocal.position || 0);
      } else if (action === 'volume' && typeof payload === 'number') audioEngine.setVolume(payload);
      else if (action === 'seek' && typeof payload === 'number') audioEngine.seek(payload);
      else if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('bot:remote-control', action, payload);
      }
    });
  }

  // Connect Discord RPC
  discordRpc.connect().catch(() => {});
  discordRpc.setOnStatusChange((s) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('discord:rpc-status', s);
    }
  });

  // Otomatik guncelleme kontrolu (paketli derleme)
  setupAutoUpdater();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('window-all-closed', () => {
  quitApplication();
});

app.on('before-quit', () => {
  quitApplication();
});

app.on('will-quit', () => {
  quitApplication();
});

process.on('SIGINT', () => {
  quitApplication();
});

process.on('SIGTERM', () => {
  quitApplication();
});

// Window control IPC
ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});
ipcMain.on('window:close', () => {
  quitApplication();
});

// Music and Streaming IPC
ipcMain.handle('music:search', async (_event, payload: { query: string; videos?: boolean } | string) => {
  // Video versiyonlari OPT-IN: varsayilan arama yalnizca muzik doner.
  if (typeof payload === 'string') return innerTube.search(payload, 'songs', false);
  return innerTube.search(payload?.query || '', 'songs', !!payload?.videos);
});

// ------------------------------------------------------------------
// Birlikte Dinle (party) IPC
// ------------------------------------------------------------------
ipcMain.handle('party:host', async (_event, payload: { room?: string; name?: string }) => {
  if (payload?.name) party.setName(payload.name);
  const relayOk = await party.host(payload?.room);
  const room = party.getRoom();
  const deviceId = getAnonymizedDeviceId();
  return {
    success: true,
    relayOk,
    room,
    deviceId,
    role: 'host',
    link: room ? `https://vodoomusic.vercel.app/party?room=${room}&d=${deviceId}` : ''
  };
});

ipcMain.handle('party:join', async (_event, payload: { room?: string; partyId?: string; joinSecret?: string; deviceId?: string; name?: string }) => {
  let targetRoom = String(payload?.room || payload?.partyId || payload?.joinSecret || '').trim().toLowerCase();
  let targetDeviceId = payload?.deviceId ? String(payload.deviceId).trim().toLowerCase() : '';

  if (targetRoom.includes('|')) {
    const parts = targetRoom.split('|');
    targetRoom = parts[0].trim();
    if (!targetDeviceId && parts[1]) {
      targetDeviceId = parts[1].trim().toLowerCase();
    }
  }

  const localDeviceId = getAnonymizedDeviceId().toLowerCase();
  if (targetDeviceId && targetDeviceId === localDeviceId) {
    console.warn(`[Party] Kendi partisine (cihazına) katılma engellendi: deviceId=${targetDeviceId}`);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bot:remote-control', 'toast', { message: 'Kendi partinize (cihazınıza) katılamazsınız!' });
    }
    return { success: false, isOwnDevice: true, error: 'Kendi partinize (cihazınıza) katılamazsınız!', role: party.getRole(), room: party.getRoom() };
  }

  if (party.getRole() === 'host' && party.getRoom() === targetRoom) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bot:remote-control', 'toast', { message: 'Kendi partinize (cihazınıza) katılamazsınız!' });
    }
    return { success: false, isOwnRoom: true, error: 'Kendi partinize (cihazınıza) katılamazsınız!', role: party.getRole(), room: party.getRoom() };
  }
  if (payload?.name) party.setName(payload.name);
  const ok = await party.join(targetRoom, targetDeviceId);
  if (!ok && (targetDeviceId === localDeviceId || (party.getRole() === 'host' && party.getRoom() === targetRoom))) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('bot:remote-control', 'toast', { message: 'Kendi partinize (cihazınıza) katılamazsınız!' });
    }
  }
  return { success: ok, role: party.getRole(), room: party.getRoom() };
});

ipcMain.handle('party:leave', async () => {
  if (party.getRole() === 'host') {
    await party.endParty();
  } else {
    await party.leaveParty();
  }
  if (currentTrack) {
    const isPlaying = partyLocal.playing;
    discordRpc.update(currentTrack, isPlaying ? 'playing' : 'paused', partyLocal.position || 0);
  }
  return { success: true, role: party.getRole() };
});

ipcMain.handle('party:status', () => ({
  role: party.getRole(),
  room: party.getRoom()
}));

ipcMain.on('party:queue', (_event, queue: { id: string; title: string; artist: string; duration?: number }[]) => {
  partyQueue = (Array.isArray(queue) ? queue : [])
    .filter((t) => t && typeof t.id === 'string' && t.id)
    .slice(0, 20)
    .map((t) => ({
      id: String(t.id).slice(0, 20),
      title: String(t.title || 'Vodoo Music').slice(0, 120),
      artist: String(t.artist || 'Vodoo Audio').slice(0, 120),
      duration: Math.max(0, Math.round(Number(t.duration) || 0))
    }));
});

ipcMain.handle('music:explore', async () => {
  return innerTube.getExplore();
});

// Sanatci / album / oynatma listesi detayi (tiklanan karta acilir)
ipcMain.handle('music:browse', async (_event, browseId: string) => {
  return innerTube.browse(browseId);
});

ipcMain.handle('music:getRelated', async (_event, videoId: string) => {
  return innerTube.getRelatedTracks(videoId);
});

// Native AudioEngine IPC
ipcMain.handle('player:play', async (_event, track: Track, opts?: { startPaused?: boolean }) => {
  if (!track || !track.id) return false;
  const startPaused = !!opts?.startPaused;
  userPausedIntent = startPaused;
  currentTrack = track;
  setPendingVideoId(track.id);
  // Niyet: duraklatilmis baslatilacaksa presence 'paused' olmali (parti
  // katiliminda host duraklatilmissa presence 'caliyor'a donmemeli).
  discordRpc.update(track, startPaused ? 'paused' : 'playing', 0);
  const ok = await audioEngine.play(track.id, {
    title: track.title,
    artist: track.artist,
    thumbnail: track.thumbnail,
    duration: track.duration
  }, { startPaused });
  if (!ok) clearPendingVideoId();
  return ok;
});

ipcMain.handle('player:pause', async (_event, clientTime?: number) => {
  userPausedIntent = true;
  const pos = typeof clientTime === 'number' && !isNaN(clientTime) ? clientTime : (partyLocal.position || 0);
  if (currentTrack) discordRpc.update(currentTrack, 'paused', pos);
  await audioEngine.pause();
  return true;
});

ipcMain.handle('player:resume', async (_event, clientTime?: number) => {
  userPausedIntent = false;
  const pos = typeof clientTime === 'number' && !isNaN(clientTime) ? clientTime : (partyLocal.position || 0);
  if (currentTrack) discordRpc.update(currentTrack, 'playing', pos);
  await audioEngine.resume();
  return true;
});

ipcMain.handle('player:seek', async (_event, seconds: number) => {
  await audioEngine.seek(seconds);
  return true;
});

ipcMain.handle('player:setVolume', async (_event, val: number) => {
  await audioEngine.setVolume(val);
  return true;
});
ipcMain.handle('player:setPlaybackRate', async (_event, rate: number) => {
  await audioEngine.setPlaybackRate(rate);
  return true;
});

// Store IPC
ipcMain.handle('store:getSettings', () => store.getSettings());
ipcMain.handle('store:updateSettings', (_event, partial: Partial<AppSettings>) => {
  const updated = store.updateSettings(partial);
  if (typeof partial.discordRpcEnabled === 'boolean') {
    discordRpc.setEnabled(partial.discordRpcEnabled);
  }
  if (typeof partial.discordAppId === 'string') {
    discordRpc.setClientId(partial.discordAppId);
  }
  if (typeof partial.volume === 'number') {
    audioEngine.setVolume(partial.volume);
  }
  if (typeof partial.adblockEnabled === 'boolean') {
    audioEngine.setAdblockEnabled(partial.adblockEnabled).catch(() => {});
  }
  return updated;
});
ipcMain.handle('store:getLikedTracks', () => store.getLikedTracks());
ipcMain.handle('store:toggleLike', (_event, track: Track) => store.toggleLikeTrack(track));
ipcMain.handle('store:getHistory', () => store.getHistory());
ipcMain.handle('store:saveQueue', (_event, payload: { queue: Track[]; currentIndex: number }) =>
  store.saveQueue(payload?.queue || [], Number(payload?.currentIndex) || 0));
ipcMain.handle('store:getQueueState', () => store.getQueueState());
ipcMain.handle('debug:audioState', () => ({
  engineMuted: audioEngine.getEngineMutedFlag(),
  outputMuted: audioEngine.isOutputMuted()
}));

// Yerel muzik dosyalari: dosya yolu renderer'a GECMEZ; sadece data URL tasinir.
ipcMain.handle('local:pickFiles', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return [];
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Yerel müzik dosyalarını seç',
    filters: [{ name: 'Ses dosyaları', extensions: ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac', 'webm'] }],
    properties: ['openFile', 'multiSelections']
  });
  if (res.canceled) return [];
  const mime: Record<string, string> = {
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg',
    opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm'
  };
  const out: Array<{ name: string; ext: string; dataUrl: string; size: number }> = [];
  for (const file of res.filePaths.slice(0, 20)) {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > 25 * 1024 * 1024) continue;
      const ext = path.extname(file).slice(1).toLowerCase();
      const type = mime[ext] || 'audio/mpeg';
      const data = fs.readFileSync(file).toString('base64');
      out.push({
        name: path.basename(file, path.extname(file)),
        ext,
        dataUrl: `data:${type};base64,${data}`,
        size: stat.size
      });
    } catch (e) {
      console.warn('[LocalFiles] skipped:', file, e);
    }
  }
  return out;
});

// Kullanici calisma listeleri (yerel Spotify tarzi listeler)
ipcMain.handle('store:getPlaylists', () => store.getPlaylists());
ipcMain.handle('store:createPlaylist', (_event, payload: { name: string; tracks: Track[] }) =>
  store.createPlaylist(payload?.name || 'Yeni Liste', payload?.tracks || []));
ipcMain.handle('store:deletePlaylist', (_event, id: string) => store.deletePlaylist(id));
ipcMain.handle('store:duplicatePlaylist', (_event, id: string) => store.duplicatePlaylist(id));
ipcMain.handle('store:renamePlaylist', (_event, payload: { id: string; name: string }) =>
  store.renamePlaylist(payload?.id || '', payload?.name || ''));
ipcMain.handle('store:playlistAdd', (_event, payload: { id: string; track: Track }) =>
  store.playlistAdd(payload?.id || '', payload?.track));
ipcMain.handle('store:playlistRemove', (_event, payload: { id: string; trackId: string }) =>
  store.playlistRemoveTrack(payload?.id || '', payload?.trackId || ''));
ipcMain.handle('store:playlistMove', (_event, payload: { id: string; from: number; to: number }) =>
  store.playlistMove(payload?.id || '', Number(payload?.from), Number(payload?.to)));
ipcMain.handle('store:addToHistory', (_event, track: Track) => store.addToHistory(track));
ipcMain.handle('store:getFollowedArtists', () => store.getFollowedArtists());
ipcMain.handle('store:followArtist', (_event, artist: FollowedArtist) => store.followArtist(artist));
ipcMain.handle('store:unfollowArtist', (_event, artistId: string) => store.unfollowArtist(artistId));
ipcMain.handle('store:isArtistFollowed', (_event, artistId: string) => store.isArtistFollowed(artistId));
ipcMain.handle('store:toggleFollowArtist', (_event, artist: FollowedArtist) => store.toggleFollowArtist(artist));

// Discord Webhook & Sharing IPC
ipcMain.handle('discord:sendWebhookInvite', async (_event, payload: { track: Track; currentTime?: number; duration?: number; webhookUrl?: string; cardPng?: string; room?: string }) => {
  try {
    const settings = store.getSettings();
    const ownWebhookUrl = payload.webhookUrl || settings.discordWebhookUrl || '';
    const room = (payload.room || party.getRoom() || '').toLowerCase();

    const { track, currentTime = 0, duration = 0, cardPng = '' } = payload;
    const fmt = (sec: number) => {
      if (isNaN(sec) || sec < 0) return '0:00';
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      return `${m}:${s < 10 ? '0' : ''}${s}`;
    };

    const progress = duration > 0 ? (currentTime / duration) * 100 : 0;
    // Vodoo Blood Red: 0xC51D20 (12918048)
    const embedColor = 0xc51d20;
    const deviceId = getAnonymizedDeviceId();
    const partyUrl = room
      ? `https://vodoomusic.vercel.app/party?room=${room}&d=${deviceId}`
      : `https://vodoomusic.vercel.app/party?id=${track.id}&t=${Math.floor(currentTime)}`;
    const playUrl = `https://vodoomusic.vercel.app/play?id=${track.id}`;
    const logoUrl = BRAND_LOGO_URL;

    // Buton satiri: Discord webhook'larinda components desteklenir (link butonlari).
    const actionRow = (urls: { label: string; url: string }[]) => ([{
      type: 1,
      components: urls.map((u) => ({ type: 2, style: 5, label: u.label, url: u.url }))
    }]);

    // 0) VARSAYILAN YOL: kart relay'i. Webhook URL'si sunucuda kalir;
    //    kullanici hicbir sey yapmadan calisir (Ayarlar'daki URL sadece
    //    baska bir kanala gondermek icin gecerli bir gecersdirme).
    //    Relay yalnizca CANLI odaya bagli kartlari kabul eder (403 = spam
    //    onleme); uygulama her zaman oda + parca id'sini gonderir.
    if (cardPng) {
      try {
        const relayRes = await fetch(`${PARTY_RELAY}/api/card`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            room: room || undefined,
            trackId: track.id,
            username: 'Vodoo Music • Birlikte Dinle',
            avatarUrl: logoUrl,
            content: `🎧 **Birlikte Dinle:** ${partyUrl}\n🚀 **Vodoo Uygulamasında Aç:** ${playUrl}`,
            components: actionRow([
              { label: '🎧 Birlikte Dinle Partisi', url: partyUrl },
              { label: '🚀 Vodoo Uygulamasında Aç', url: playUrl },
              ...(BRAND_DISCORD_INVITE ? [{ label: '💜 Topluluk Kanalı', url: BRAND_DISCORD_INVITE }] : [])
            ]),
            imageBase64: cardPng
          }),
          signal: AbortSignal.timeout(20000)
        });
        if (relayRes.ok) return { success: true, via: 'relay' };
        const relayErr = await relayRes.text().catch(() => '');
        try {
          const parsed = JSON.parse(relayErr);
          // Relay'in webhook'u gecersizse (silinmis) sahibi uyarsin diye
          // acik hata dondurulur; metin yedegine dusulmez.
          if (parsed && parsed.code === 'webhook_invalid') {
            console.warn('[BirlikteDinle] Relay webhook gecersiz (silinmis olabilir).');
            return { success: false, error: 'Paylaşılan kanal şu an kapalı (yöneticiye bildir).', via: 'relay' };
          }
          if (relayRes.status === 403) {
            console.warn('[BirlikteDinle] Relay reddetti:', parsed?.error);
          }
        } catch {}
        console.warn('[BirlikteDinle] Relay kart gonderimi basarisiz:', relayRes.status, relayErr.slice(0, 160));
      } catch (e: any) {
        console.warn('[BirlikteDinle] Relay erisilemiyor:', e?.message);
      }
    }

    // 1) Kullanici kendi webhook'unu kurduysa onu kullan
    if (ownWebhookUrl && ownWebhookUrl.startsWith('http')) {
      if (cardPng) {
        const form = new FormData();
        form.append('payload_json', JSON.stringify({
          username: 'Vodoo Music • Birlikte Dinle',
          avatar_url: logoUrl,
          // Birlikte Dinle linki metin olarak da atilir (kart gorseli tiklanamaz)
          content: `🎧 **Birlikte Dinle:** ${partyUrl}\n🚀 **Vodoo Uygulamasında Aç:** ${playUrl}`,
          components: actionRow([
            { label: '🎧 Birlikte Dinle Partisi', url: partyUrl },
            { label: '🚀 Vodoo Uygulamasında Aç', url: playUrl },
            ...(BRAND_DISCORD_INVITE ? [{ label: '💜 Topluluk Kanalı', url: BRAND_DISCORD_INVITE }] : [])
          ])
        }));
        form.append('files[0]', new Blob([Buffer.from(cardPng, 'base64')], { type: 'image/png' }), 'vodoo-now-playing.png');

        const cardResp = await fetch(ownWebhookUrl, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(15000)
        });
        if (cardResp.ok || cardResp.status === 204) return { success: true, via: 'own-webhook' };

        const cardErr = await cardResp.text().catch(() => '');
        console.warn('[DiscordWebhook] Kart gonderimi basarisiz, metin embedine dusuluyor:', cardResp.status, cardErr);
      }

      // 2) yedek yol: metin embed'i (kart cizilemezse)
      const discordPayload = {
      username: 'Vodoo Music • Birlikte Dinle',
      avatar_url: BRAND_LOGO_URL,
      content: '🎵 **Vodoo Music ile Birlikte Dinlemeye Davet Edildiniz!**',
      embeds: [
        {
          title: `🎶 ${track.title}`,
          description: `**Sanatçı:** ${track.artist}\n**Durum:** ▶️ Çalıyor\n\n🎧 **[Vodoo Birlikte Dinle Partisi'ne Katıl](https://vodoomusic.vercel.app/party?id=${track.id}&t=${Math.floor(currentTime)})**\n🚀 **[Vodoo Uygulamasında Aç](https://vodoomusic.vercel.app/play?id=${track.id})**`,
          color: embedColor,
          author: {
            name: 'Vodoo Music • Luxury Sound',
            icon_url: BRAND_LOGO_URL,
            ...(BRAND_DISCORD_INVITE ? { url: BRAND_DISCORD_INVITE } : {})
          },
          thumbnail: {
            url: track.thumbnail || `https://i.ytimg.com/vi/${track.id}/hqdefault.jpg`
          },
          fields: [
            {
              name: '⏳ Süre / İlerleme',
              value: `\`${fmt(currentTime)} / ${fmt(duration)}\` *(%${Math.round(progress)})*`,
              inline: true
            },
            ...(BRAND_DISCORD_INVITE ? [{
              name: '👥 Topluluk Kanalı',
              value: `[Vodoo Discord Sunucusu](${BRAND_DISCORD_INVITE})`,
              inline: true
            }] : [])
          ],
          footer: {
            text: 'Vodoo Music • Ultra Luxury Sound Experience',
            icon_url: BRAND_LOGO_URL
          },
          timestamp: new Date().toISOString()
        }
      ]
    };

      const resp = await fetch(ownWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(discordPayload),
        signal: AbortSignal.timeout(10000)
      });

      if (resp.ok || resp.status === 204) {
        return { success: true, via: 'own-webhook' };
      } else {
        const errText = await resp.text().catch(() => '');
        console.warn('[DiscordWebhook] Failed sending webhook:', resp.status, errText);
        return { success: false, error: `Discord HTTP ${resp.status}: ${errText}` };
      }
    }

    return { success: false, error: 'Kart sunucusuna ulaşılamadı ve webhook URL’si ayarlanmamış.' };
  } catch (err: any) {
    console.error('[DiscordWebhook] Error sending invite:', err);
    return { success: false, error: err?.message || 'Bilinmeyen hata' };
  }
});

ipcMain.handle('clipboard:writeText', (_event, text: string) => {
  clipboard.writeText(text);
  return true;
});

ipcMain.handle('discord:getRpcStatus', () => discordRpc.getStatus());
ipcMain.handle('updater:install', () => { autoUpdater.quitAndInstall(); });
