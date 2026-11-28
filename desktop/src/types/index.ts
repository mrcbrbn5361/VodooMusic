export interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string;
  thumbnail: string;
  duration?: number;
  durationFormatted?: string;
  currentTime?: number;
  currentTimeFormatted?: string;
  progress?: number;
  url?: string;
  streamUrl?: string;
  lyrics?: string;
  isVideo?: boolean;
  source?: 'pick' | 'radio';
}

export type PlaybackStatus = 'playing' | 'paused' | 'stopped';

export interface UpdaterStatus {
  state: 'checking' | 'available' | 'none' | 'downloading' | 'ready' | 'error';
  version?: string;
  percent?: number;
  message?: string;
}

export interface BotServerState {
  app: string;
  version: string;
  status: PlaybackStatus;
  isPlaying: boolean;
  track: Track | null;
  currentTime: number;
  duration: number;
  progress: number;
  updatedAt: number;
}

export interface SearchResult {
  tracks: Track[];
  artists: any[];
  albums: any[];
}

export interface AppSettings {
  discordRpcEnabled: boolean;
  discordAppId?: string;
  discordWebhookUrl?: string;
  adblockEnabled: boolean;
  botServerPort: number;
  volume: number;
  repeat: 'off' | 'all' | 'one';
  shuffle: boolean;
  /** Spotify paritesi: klasik rastgele vs. tekrari azalt (smart) */
  shuffleMode?: 'classic' | 'smart';
  /** Spotify "desktop.settings.autoplay": sarki bitince otomatik devam */
  autoplay?: boolean;
  /** Kalici oynatma hizi (1 = normal) */
  playbackRate?: number;
  /** Klavye kodu -> aksiyon haritasi */
  shortcuts?: Record<string, string>;
  /** Birlikte Dinle odasinda gorunecek kullanici adi (partide gosterilir) */
  discordDisplayName?: string;
}

export interface FollowedArtist {
  id: string;
  name: string;
  thumbnail: string;
  followedAt?: number;
}
