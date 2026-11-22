import { randomBytes } from 'node:crypto';
import { getAnonymizedDeviceId } from '../utils/deviceInfo.js';

/**
 * Vodoo Music — Birlikte Dinle (party) servisi.
 * Spotify benzeri mantik:
 *  - Host odayi acar ve kendi oynattigi parcayi + kuyrugu + konumu her 2 sn'de
 *    relay'e yazar.
 *  - Katilimci odayi 2-3 sn'de bir okur, host'tan farkli parca/sure/oynatma
 *    durumunda kendini HOST'A gore hizalar (kendi sirasi degismez).
 *  - Katilimci elle parca degistirirse otomatik AYRILIR ("Partiden ayrildin"),
 *    host etkilenmez.
 * Relay yoksa (KV kurulu degilse) oda hizlari sessizce devre disi kalir,
 * eski davranis (deep link + konum) korunur.
 */

export interface PartyTrack {
  id: string;
  title: string;
  artist: string;
  duration: number;
}

export interface PartyState {
  room: string;
  hostId: string;
  hostName: string;
  track: PartyTrack | null;
  position: number;
  playing: boolean;
  queue: PartyTrack[];
  members: { id: string; name: string; joinedAt: number }[];
  listeners: number;
  updatedAt: number;
  youAreHost: boolean;
  closed: boolean;
}

export type PartyRole = 'off' | 'host' | 'follower';

export interface PartySnapshot {
  role: PartyRole;
  room: string;
  hostName: string;
  listeners: number;
  track: PartyTrack | null;
  position: number;
  playing: boolean;
  closed: boolean;
}

const RELAY = process.env.VODOO_PARTY_RELAY || 'https://vodoomusic.vercel.app';
const HOST_PUSH_MS = 2000;
const FOLLOW_PULL_MS = 2500;
const DRIFT_TOLERANCE = 2.5;
const REQUEST_TIMEOUT = 12000;
// Ucretsiz mesaj hattinda (ntfy) relay'deki konum, host'un GERCEK konumundan
// ~2-5 sn geridedir (2 sn yazma periyodu + ntfy indeksleme gecikmesi). Bu
// "beklenen gecikme" normaldir; katilimci bunu sapma sanip her cekirdekte geriye
// sarmasın diye, calarken yalnizca bu esigin uzerindeki one dususlerde sariyoruz.
const PLAY_LAG_TOLERANCE = 6.0;

export class PartyService {
  private clientId: string = randomBytes(6).toString('hex');
  private name: string = 'Misafir';
  private role: PartyRole = 'off';
  private room: string = '';
  private hostPushTimer: NodeJS.Timeout | null = null;
  private followTimer: NodeJS.Timeout | null = null;
  private getState: (() => { track: PartyTrack | null; position: number; playing: boolean; queue: PartyTrack[] }) | null = null;
  private onFollow: ((s: PartyState) => void) | null = null;
  private onSnapshot: ((s: PartySnapshot) => void) | null = null;
  private onClosed: (() => void) | null = null;
  private relayAvailable: boolean = true;
  private pullBusy: boolean = false;
  private hostPushBusy: boolean = false;
  // Relay deposu (KV/ntfy) cold-start/indeksleme yuzunden canli odayi ANLIK
  // 'closed' dondurup sonra toparlayabilir (uretimde olculedik). Tek gecici
  // 'closed' katilimciyi partiden atmasin; art arda teyit isteriz.
  private closedStreak: number = 0;

  public getRole(): PartyRole { return this.role; }
  public getRoom(): string { return this.room; }
  public getClientId(): string { return this.clientId; }

  public configure(opts: {
    getState: () => { track: PartyTrack | null; position: number; playing: boolean; queue: PartyTrack[] };
    onFollow: (s: PartyState) => void;
    onSnapshot: (s: PartySnapshot) => void;
    onClosed: () => void;
  }): void {
    this.getState = opts.getState;
    this.onFollow = opts.onFollow;
    this.onSnapshot = opts.onSnapshot;
    this.onClosed = opts.onClosed;
  }

  public setName(name: string): void { this.name = (name || 'Misafir').slice(0, 40); }

  private emit(): void {
    this.onSnapshot?.({
      role: this.role,
      room: this.room,
      hostName: '',
      listeners: 0,
      track: null,
      position: 0,
      playing: false,
      closed: false
    });
  }

  private async call(action: string, extra: Record<string, unknown> = {}): Promise<PartyState | null> {
    if (!this.room) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
      const res = await fetch(`${RELAY}/api/room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, room: this.room, clientId: this.clientId, name: this.name, ...extra }),
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
      if (res.status === 404) return { closed: true } as PartyState;
      if (!res.ok) {
        this.relayAvailable = false;
        return null;
      }
      this.relayAvailable = true;
      return await res.json() as PartyState;
    } catch {
      this.relayAvailable = false;
      return null;
    }
  }

  /** Odayi ac (host) ve periyodik durum gondermeye basla. */
  public async host(room?: string): Promise<boolean> {
    this.stopTimers();
    this.room = (room && /^[a-z0-9]{6,20}$/i.test(room) ? room : randomBytes(4).toString('hex')).toLowerCase();
    this.role = 'host';
    const first = await this.call('host', this.currentPayload());
    if (!first) {
      // Relay yoksa/erisilemiyorsa yine de oda kodunu ver: deep link yine calisir
      this.relayAvailable = false;
      this.emit();
      return false;
    }
    this.emit();
    this.hostPushTimer = setInterval(() => {
      if (this.hostPushBusy) return;
      this.hostPushBusy = true;
      this.call('host', this.currentPayload()).catch(() => {}).finally(() => { this.hostPushBusy = false; });
    }, HOST_PUSH_MS);
    return true;
  }

  /** Odaya katil (follower). Basariliysa true. */
  public async join(room: string, hostDeviceId?: string): Promise<boolean> {
    let code = String(room || '').trim().toLowerCase();
    let devId = hostDeviceId ? String(hostDeviceId).trim().toLowerCase() : '';

    // room_id|device_id formatını destekle
    if (code.includes('|')) {
      const parts = code.split('|');
      code = parts[0].trim();
      if (!devId && parts[1]) {
        devId = parts[1].trim();
      }
    }

    if (!/^[a-z0-9]{6,20}$/i.test(code)) return false;

    // Kendi cihazından açılmış partiye katılmayı engelle (Device Fingerprint)
    const localDeviceId = getAnonymizedDeviceId().toLowerCase();
    if (devId && devId === localDeviceId) {
      console.warn(`[Party] Kendi cihazının partisine katılma engellendi: deviceId=${devId}`);
      return false;
    }

    if (this.role === 'host' && this.room === code) {
      console.warn(`[Party] Kendi odasına katılma engellendi: room=${code}`);
      return false;
    }
    this.stopTimers();
    this.room = code;
    this.role = 'follower';
    // Ucretsiz mesaj hatti (bus) yeni yazilan odayi ~1-3 sn sonra gosterir:
    // ilk deneme bos gelirse birkac kez yeniden dene (host her 2 sn'de yaziyor).
    let first: PartyState | null = null;
    const waits = [0, 1200, 2500, 4000];
    for (const wait of waits) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      first = await this.call('join');
      if (first && !(first as { closed?: boolean }).closed) break;
      first = null;
    }
    if (!first) {
      this.leaveLocal();
      return false;
    }
    if (first.track) this.onFollow?.(first);
    this.emit();
    this.followTimer = setInterval(() => {
      if (this.pullBusy) return;
      this.pullBusy = true;
      this.pull().catch(() => {}).finally(() => { this.pullBusy = false; });
    }, FOLLOW_PULL_MS);
    return true;
  }

  private async pull(): Promise<void> {
    const state = await this.call('state');
    if (!state) return;
    // 'closed' ya da bayat updatedAt = "oda gitti" sinyali. Ama relay deposu
    // (KV/ntfy) cold-start/indeksleme nedeniyle canli bir odayi ara sira
    // closed:true + listeners:0 dondurup sonraki cekirdekte toparlayabiliyor
    // (uretimde dogrulandi). Tek gecici sinyal katilimciyi partiden ATMASIN:
    // yalnizca art arda 3 teyitte birak (gercek terk ~7.5 sn'de farkedilir).
    const gone = !!state.closed
      || (state.updatedAt ? Date.now() - state.updatedAt > 45000 : false);
    if (gone) {
      if (++this.closedStreak >= 3) { this.onClosed?.(); this.leaveLocal(); }
      return;
    }
    this.closedStreak = 0;
    this.onFollow?.(state);
  }

  /** Partiyi tamamen sonlandır (host odasını kapatır). */
  public async endParty(): Promise<void> {
    await this.leave('closed');
  }

  /** Partiden ayrıl (katılımcı veya host yerel olarak ayrılır). */
  public async leaveParty(): Promise<void> {
    await this.leave('manual');
  }

  /** Katilimci elle bir sey yapti (parca degistirdi): otomatik ayril. */
  public async leave(reason: 'manual' | 'host-left' | 'closed' = 'manual'): Promise<void> {
    if (this.role === 'off' || !this.room) { this.leaveLocal(); return; }
    const room = this.room;
    this.leaveLocal();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      await fetch(`${RELAY}/api/room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'leave', room, clientId: this.clientId, name: this.name, reason }),
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
    } catch {}
  }

  private leaveLocal(): void {
    this.stopTimers();
    this.role = 'off';
    this.room = '';
    this.emit();
  }

  private stopTimers(): void {
    if (this.hostPushTimer) { clearInterval(this.hostPushTimer); this.hostPushTimer = null; }
    if (this.followTimer) { clearInterval(this.followTimer); this.followTimer = null; }
    this.closedStreak = 0;
  }

  private currentPayload(): Record<string, unknown> {
    const s = this.getState?.() || { track: null, position: 0, playing: false, queue: [] };
    return {
      track: s.track,
      position: Math.max(0, Number(s.position) || 0),
      playing: !!s.playing,
      queue: (s.queue || []).slice(0, 20)
    };
  }

  /** Katilimciyi host'a gore hizala (renderer/IPC bunu cagirir). */
  public needsCorrection(state: PartyState, localTrackId: string, localPosition: number, localPlaying: boolean): PartySyncAction | null {
    if (!state.track) return null;
    if (state.track.id !== localTrackId) {
      return { type: 'track', track: state.track, position: state.position, playing: state.playing };
    }
    // once oynatma/duraklatma uyusmazligi (en baskin durum), sonra konum.
    if (state.playing !== localPlaying) {
      return { type: state.playing ? 'resume' : 'pause' };
    }
    // Konum: relay'deki deger host'un gercek konumundan geri oldugu icin drift
    // dogal olarak NEGATIF'tir; bu yuzden yalnizca host ONE gecmisken (beklenen
    // gecikmenin uzerinde) sar. Katilimci geriye dustugunde (manuel seek zaten
    // partiden ayirir) dokunmayiz — aksi halde ntfy gecikmesi sonsuz seek dongusu
    // ve kekeleme yaratir.
    const drift = (Number(state.position) || 0) - (Number(localPosition) || 0);
    const tol = state.playing ? PLAY_LAG_TOLERANCE : DRIFT_TOLERANCE;
    if (drift > tol) {
      return { type: 'seek', position: state.position, playing: state.playing };
    }
    return null;
  }

  public destroy(): void {
    this.leave('closed').catch(() => {});
    this.stopTimers();
  }
}

export type PartySyncAction =
  | { type: 'track'; track: PartyTrack; position: number; playing: boolean }
  | { type: 'seek'; position: number; playing: boolean }
  | { type: 'resume' }
  | { type: 'pause' };
