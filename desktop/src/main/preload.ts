import { contextBridge, ipcRenderer } from 'electron';
import type { Track, AppSettings, FollowedArtist } from '../types/index.js';

const api = {
  isMac: process.platform === 'darwin',
  platform: process.platform,

  // Window Controls
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),

  // Music Search & Explore
  search: (payload: { query: string; videos?: boolean } | string) => ipcRenderer.invoke('music:search', payload),
  getExplore: () => ipcRenderer.invoke('music:explore'),
  getRelatedTracks: (videoId: string) => ipcRenderer.invoke('music:getRelated', videoId),
  browse: (browseId: string) => ipcRenderer.invoke('music:browse', browseId),

  // Audio Engine Playback Controls
  playTrack: (track: Track, opts?: { startPaused?: boolean }) => ipcRenderer.invoke('player:play', track, opts),
  pause: (currentTime?: number) => ipcRenderer.invoke('player:pause', currentTime),
  resume: (currentTime?: number) => ipcRenderer.invoke('player:resume', currentTime),
  seek: (seconds: number) => ipcRenderer.invoke('player:seek', seconds),
  setVolume: (val: number) => ipcRenderer.invoke('player:setVolume', val),
  setPlaybackRate: (rate: number) => ipcRenderer.invoke('player:setPlaybackRate', rate),

  // Events from Main AudioEngine
  onPlaybackUpdate: (callback: (playback: {
    currentTime: number;
    duration: number;
    paused: boolean;
    playerState: number;
    videoId?: string;
    title?: string;
    artist?: string;
    thumbnail?: string;
    isAd?: boolean;
  }) => void) => {
    ipcRenderer.on('player:update', (_event, playback) => callback(playback));
  },
  onTrackChanged: (callback: (track: Track) => void) => {
    ipcRenderer.on('player:track-changed', (_event, track) => callback(track));
  },

  // Local Store
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('store:getSettings'),
  updateSettings: (partial: Partial<AppSettings>): Promise<AppSettings> => ipcRenderer.invoke('store:updateSettings', partial),
  getLikedTracks: (): Promise<Track[]> => ipcRenderer.invoke('store:getLikedTracks'),
  toggleLike: (track: Track): Promise<boolean> => ipcRenderer.invoke('store:toggleLike', track),
  getHistory: (): Promise<Track[]> => ipcRenderer.invoke('store:getHistory'),
  saveQueue: (queue: Track[], currentIndex: number): Promise<void> =>
    ipcRenderer.invoke('store:saveQueue', { queue, currentIndex }),
  getQueueState: (): Promise<{ queue: Track[]; currentIndex: number }> => ipcRenderer.invoke('store:getQueueState'),
  getDebugAudioState: (): Promise<{ engineMuted: boolean; outputMuted: boolean | null }> =>
    ipcRenderer.invoke('debug:audioState'),
  pickLocalFiles: (): Promise<Array<{ name: string; ext: string; dataUrl: string; size: number }>> =>
    ipcRenderer.invoke('local:pickFiles'),
  addToHistory: (track: Track): Promise<void> => ipcRenderer.invoke('store:addToHistory', track),
  getPlaylists: (): Promise<any[]> => ipcRenderer.invoke('store:getPlaylists'),
  createPlaylist: (payload: { name: string; tracks: Track[] }): Promise<any> =>
    ipcRenderer.invoke('store:createPlaylist', payload),
  deletePlaylist: (id: string): Promise<boolean> => ipcRenderer.invoke('store:deletePlaylist', id),
  duplicatePlaylist: (id: string): Promise<any> => ipcRenderer.invoke('store:duplicatePlaylist', id),
  renamePlaylist: (id: string, name: string): Promise<boolean> =>
    ipcRenderer.invoke('store:renamePlaylist', { id, name }),
  playlistAdd: (id: string, track: Track): Promise<boolean> => ipcRenderer.invoke('store:playlistAdd', { id, track }),
  playlistRemove: (id: string, trackId: string): Promise<boolean> =>
    ipcRenderer.invoke('store:playlistRemove', { id, trackId }),
  playlistMove: (id: string, from: number, to: number): Promise<boolean> =>
    ipcRenderer.invoke('store:playlistMove', { id, from, to }),
  getFollowedArtists: (): Promise<FollowedArtist[]> => ipcRenderer.invoke('store:getFollowedArtists'),
  followArtist: (artist: FollowedArtist): Promise<boolean> => ipcRenderer.invoke('store:followArtist', artist),
  unfollowArtist: (artistId: string): Promise<boolean> => ipcRenderer.invoke('store:unfollowArtist', artistId),
  isArtistFollowed: (artistId: string): Promise<boolean> => ipcRenderer.invoke('store:isArtistFollowed', artistId),
  toggleFollowArtist: (artist: FollowedArtist): Promise<boolean> => ipcRenderer.invoke('store:toggleFollowArtist', artist),

  // Remote Control Events
  onRemoteControl: (callback: (action: string, payload?: any) => void) => {
    ipcRenderer.on('bot:remote-control', (_event, action, payload) => callback(action, payload));
  },

  // Discord Webhook & Sharing
  sendDiscordWebhookInvite: (payload: { track: Track; currentTime?: number; duration?: number; webhookUrl?: string; cardPng?: string; room?: string }): Promise<{ success: boolean; error?: string; via?: string }> =>
    ipcRenderer.invoke('discord:sendWebhookInvite', payload),
  copyToClipboard: (text: string): Promise<boolean> =>
    ipcRenderer.invoke('clipboard:writeText', text),

  // Birlikte Dinle (party)
  hostParty: (payload: { room?: string; name?: string }): Promise<{ success: boolean; relayOk: boolean; room: string; deviceId?: string; role: string; link: string }> =>
    ipcRenderer.invoke('party:host', payload),
  joinParty: (payload: { room: string; deviceId?: string; name?: string }): Promise<{ success: boolean; role: string; room: string; isOwnDevice?: boolean; isOwnRoom?: boolean; error?: string }> =>
    ipcRenderer.invoke('party:join', payload),
  leaveParty: (): Promise<{ success: boolean; role: string }> => ipcRenderer.invoke('party:leave'),
  getPartyStatus: (): Promise<{ role: string; room: string }> => ipcRenderer.invoke('party:status'),
  sendPartyQueue: (queue: { id: string; title: string; artist: string; duration?: number }[]): void =>
    ipcRenderer.send('party:queue', queue),
  onPartyStatus: (callback: (s: any) => void) => {
    ipcRenderer.on('party:status', (_event, s) => callback(s));
  },
  onPartySync: (callback: (action: any) => void) => {
    ipcRenderer.on('party:sync', (_event, action) => callback(action));
  },
  onPartyClosed: (callback: (info: any) => void) => {
    ipcRenderer.on('party:closed', (_event, info) => callback(info));
  },

  // Discord RPC durumu
  getRpcStatus: (): Promise<{ connected: boolean; enabled: boolean }> =>
    ipcRenderer.invoke('discord:getRpcStatus'),
  onRpcStatus: (callback: (s: { connected: boolean; enabled: boolean }) => void) => {
    ipcRenderer.on('discord:rpc-status', (_event, s) => callback(s));
  },

  // Otomatik guncelleme durumu
  onUpdaterStatus: (callback: (s: { state: 'checking' | 'available' | 'none' | 'downloading' | 'ready' | 'error'; version?: string; percent?: number; message?: string }) => void) => {
    ipcRenderer.on('updater:status', (_event, s) => callback(s));
  },
  installUpdate: (): Promise<void> => ipcRenderer.invoke('updater:install')
};

contextBridge.exposeInMainWorld('api', api);
