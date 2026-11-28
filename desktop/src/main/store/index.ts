import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import type { Track, AppSettings, FollowedArtist } from '../../types/index.js';

export interface UserPlaylist {
  id: string;
  name: string;
  createdAt: number;
  tracks: Track[];
}

export interface LocalStoreData {
  settings: AppSettings;
  likedTracks: Track[];
  history: Track[];
  queue: Track[];
  queueIndex: number;
  playlists: UserPlaylist[];
  followedArtists: FollowedArtist[];
}

const defaultData: LocalStoreData = {
  settings: {
    discordRpcEnabled: true,
    discordAppId: '',
    discordWebhookUrl: '',
    adblockEnabled: true,
    botServerPort: 9864,
    volume: 0.8,
    repeat: 'off',
    shuffle: false,
    shuffleMode: 'classic',
    autoplay: true,
    playbackRate: 1,
    shortcuts: {
      playPause: 'Space', next: 'KeyN', prev: 'KeyP',
      like: 'KeyL', mute: 'KeyM', shuffle: 'KeyS'
    }
  },
  likedTracks: [],
  history: [],
  queue: [],
  queueIndex: 0,
  playlists: [],
  followedArtists: []
};

export class AppStore {
  private filePath: string;
  private data: LocalStoreData;

  constructor() {
    const userData = app.getPath('userData');
    this.filePath = path.join(userData, 'vodoo_store.json');
    this.data = this.load();
  }

  private load(): LocalStoreData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        // settings'i derin birlestir: eski kayitlar yeni anahtarlari kaybetmesin
        return {
          ...defaultData,
          ...parsed,
          settings: { ...defaultData.settings, ...(parsed.settings || {}) }
        };
      }
    } catch (e) {
      console.warn('[AppStore] Failed to load store, using defaults:', e);
    }
    return { ...defaultData };
  }

  private save(): void {
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (e) {
      console.error('[AppStore] Failed to save store:', e);
    }
  }

  public getSettings(): AppSettings {
    return this.data.settings;
  }

  public updateSettings(partial: Partial<AppSettings>): AppSettings {
    this.data.settings = { ...this.data.settings, ...partial };
    this.save();
    return this.data.settings;
  }

  public getLikedTracks(): Track[] {
    return this.data.likedTracks;
  }

  public toggleLikeTrack(track: Track): boolean {
    const idx = this.data.likedTracks.findIndex(t => t.id === track.id);
    if (idx >= 0) {
      this.data.likedTracks.splice(idx, 1);
      this.save();
      return false;
    } else {
      this.data.likedTracks.unshift(track);
      this.save();
      return true;
    }
  }

  public addToHistory(track: Track): void {
    this.data.history = this.data.history.filter(t => t.id !== track.id);
    this.data.history.unshift(track);
    if (this.data.history.length > 50) {
      this.data.history = this.data.history.slice(0, 50);
    }
    this.save();
  }

  public getHistory(): Track[] {
    return this.data.history;
  }

  // ---- Kalici calma sirasi (Spotify oturum geri yukleme) ----
  public saveQueue(queue: Track[], currentIndex: number): void {
    const clean = (Array.isArray(queue) ? queue : [])
      .filter((t) => t && t.id)
      .slice(0, 500)
      .map((t) => ({ ...t }));
    this.data.queue = clean;
    this.data.queueIndex = clean.length ? Math.max(0, Math.min(currentIndex, clean.length - 1)) : 0;
    this.save();
  }

  public getQueueState(): { queue: Track[]; currentIndex: number } {
    const queue = Array.isArray(this.data.queue) ? this.data.queue.filter((t) => t && t.id) : [];
    const idx = Number(this.data.queueIndex) || 0;
    return { queue, currentIndex: Math.max(0, Math.min(idx, Math.max(0, queue.length - 1))) };
  }

  // ---- Kullanici calisma listeleri (yerel, Spotify tarzi) ----
  public getPlaylists(): UserPlaylist[] {
    if (!Array.isArray(this.data.playlists)) this.data.playlists = [];
    return this.data.playlists;
  }

  public createPlaylist(name: string, tracks: Track[]): UserPlaylist {
    const clean = (name || 'Yeni Liste').trim().slice(0, 60) || 'Yeni Liste';
    const pl: UserPlaylist = {
      id: `pl_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
      name: clean,
      createdAt: Date.now(),
      tracks: (Array.isArray(tracks) ? tracks : []).filter((t) => t && t.id).slice(0, 500)
    };
    this.getPlaylists().unshift(pl);
    this.save();
    return pl;
  }

  public deletePlaylist(id: string): boolean {
    const arr = this.getPlaylists();
    const idx = arr.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    arr.splice(idx, 1);
    this.save();
    return true;
  }

  public duplicatePlaylist(id: string): UserPlaylist | null {
    const pl = this.getPlaylists().find((p) => p.id === id);
    if (!pl) return null;
    const copy: UserPlaylist = {
      id: `pl_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
      name: `${pl.name} (kopya)`.slice(0, 60),
      createdAt: Date.now(),
      tracks: pl.tracks.map((t) => ({ ...t }))
    };
    this.getPlaylists().unshift(copy);
    this.save();
    return copy;
  }

  public renamePlaylist(id: string, name: string): boolean {
    const pl = this.getPlaylists().find((p) => p.id === id);
    if (!pl) return false;
    const clean = String(name || '').trim().slice(0, 60);
    if (!clean || clean === pl.name) return false;
    pl.name = clean;
    this.save();
    return true;
  }

  public playlistAdd(id: string, track: Track): boolean {
    const pl = this.getPlaylists().find((p) => p.id === id);
    if (!pl || !track || !track.id) return false;
    if (pl.tracks.some((t) => t.id === track.id)) return true;
    pl.tracks.push(track);
    this.save();
    return true;
  }

  public playlistRemoveTrack(id: string, trackId: string): boolean {
    const pl = this.getPlaylists().find((p) => p.id === id);
    if (!pl) return false;
    const before = pl.tracks.length;
    pl.tracks = pl.tracks.filter((t) => t.id !== trackId);
    if (pl.tracks.length !== before) this.save();
    return pl.tracks.length !== before;
  }

  public playlistMove(id: string, from: number, to: number): boolean {
    const pl = this.getPlaylists().find((p) => p.id === id);
    if (!pl) return false;
    const len = pl.tracks.length;
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to < 0 || from >= len || to >= len || from === to) return false;
    const [item] = pl.tracks.splice(from, 1);
    pl.tracks.splice(to, 0, item);
    this.save();
    return true;
  }

  // ---- Takip Edilen Sanatcilar ----
  public getFollowedArtists(): FollowedArtist[] {
    if (!Array.isArray(this.data.followedArtists)) this.data.followedArtists = [];
    return this.data.followedArtists;
  }

  public followArtist(artist: FollowedArtist): boolean {
    if (!artist || !artist.id) return false;
    this.getFollowedArtists();
    const existingIdx = this.data.followedArtists.findIndex(a => a.id === artist.id);
    if (existingIdx >= 0) {
      this.data.followedArtists[existingIdx] = {
        ...this.data.followedArtists[existingIdx],
        ...artist
      };
      this.save();
      return true;
    }
    this.data.followedArtists.unshift({
      ...artist,
      followedAt: artist.followedAt || Date.now()
    });
    this.save();
    return true;
  }

  public unfollowArtist(artistId: string): boolean {
    this.getFollowedArtists();
    const before = this.data.followedArtists.length;
    this.data.followedArtists = this.data.followedArtists.filter(a => a.id !== artistId);
    if (this.data.followedArtists.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  public isArtistFollowed(artistId: string): boolean {
    return this.getFollowedArtists().some(a => a.id === artistId);
  }

  public toggleFollowArtist(artist: FollowedArtist): boolean {
    if (this.isArtistFollowed(artist.id)) {
      this.unfollowArtist(artist.id);
      return false;
    } else {
      this.followArtist(artist);
      return true;
    }
  }
}
