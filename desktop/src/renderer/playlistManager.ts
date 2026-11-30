import type { Track } from '../types/index.js';
import { esc, sectionHtml } from './searchModal.js';
import { icons } from './icons';

export interface LocalPlaylist {
  id: string;
  name: string;
  createdAt: number;
  tracks: Track[];
}

export interface PlaylistContext {
  cardsGrid: HTMLDivElement;
  viewTitle: HTMLHeadingElement;
  renderCards: (tracks: Track[], queueContext?: Track[]) => void;
  showToast: (msg: string) => void;
  getBrowseGen: () => number;
  incrementBrowseGen: () => number;
}

export class PlaylistManager {
  /**
   * Yerel çalma listesi kartının HTML şablonu.
   */
  public renderLocalPlaylistCard(item: { browseId: string; title: string; subtitle: string; thumbnail: string }): string {
    return `
      <div class="music-card browse-card local-playlist-card" data-browse="${esc(item.browseId)}">
        <div class="card-thumb-wrap">
          <img src="${esc(item.thumbnail || './logo.png')}" data-thumb="${esc(item.thumbnail || '')}" class="card-thumb" alt="${esc(item.title)}" loading="lazy" onerror="vodooThumb(this)" />
          <div class="card-play-overlay"><span class="browse-icon"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg></span></div>
          <button class="playlist-duplicate" title="Listeyi çoğalt" aria-label="Listeyi çoğalt">⧉</button>
          <button class="playlist-delete" title="Listeyi sil" aria-label="Listeyi sil">🗑</button>
        </div>
        <div class="card-title" title="${esc(item.title)}">${esc(item.title)}</div>
        <div class="card-artist" title="${esc(item.subtitle)}">${esc(item.subtitle)}</div>
      </div>`;
  }

  /**
   * Kullanıcının kaydettiği tüm yerel çalma listelerini getirir ve DOM'a basar.
   */
  public async loadPlaylists(ctx: PlaylistContext, openId?: string): Promise<void> {
    ctx.viewTitle.textContent = 'Listelerim';
    const lists: LocalPlaylist[] = (await (window as any).api?.getPlaylists?.()) || [];
    if (!lists.length) {
      ctx.cardsGrid.innerHTML = `<div style="color:var(--text-secondary); padding:24px;">Henüz listen yok.<br/>Sıradaki şarkılardan <b>"💾 Kaydet"</b> ile ilk listeni oluştur.</div>`;
      return;
    }

    // Belirli bir liste açılmak istendiyse doğrudan içeriğini göster
    if (openId) {
      const pl = lists.find((p) => p.id === openId);
      if (pl) return this.openLocalPlaylist(pl, ctx);
    }

    const cards = lists.map((pl) => ({
      browseId: `local:${pl.id}`,
      title: pl.name,
      subtitle: `${pl.tracks.length} şarkı`,
      thumbnail: pl.tracks[0]?.thumbnail || './logo.png',
      type: 'local' as const
    }));

    ctx.cardsGrid.innerHTML = sectionHtml(
      '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg> Listelerim',
      cards.map((c) => this.renderLocalPlaylistCard(c)),
      (x) => x,
      'local'
    );

    document.querySelectorAll('.local-playlist-card').forEach((el) => {
      el.addEventListener('click', (e) => {
        const id = (el.getAttribute('data-browse') || '').replace(/^local:/, '');
        const target = e.target as HTMLElement;
        if (target.closest('.playlist-delete') && id) {
          e.stopPropagation();
          this.deleteLocalPlaylist(id, ctx);
          return;
        }
        if (target.closest('.playlist-duplicate') && id) {
          e.stopPropagation();
          this.duplicateLocalPlaylist(id, ctx);
          return;
        }
        if (id) this.openLocalPlaylist(id, ctx);
      });
    });
  }

  /**
   * Seçilen yerel çalma listesinin şarkılarını listeler.
   */
  public async openLocalPlaylist(plOrId: LocalPlaylist | string, ctx: PlaylistContext): Promise<void> {
    const lists: LocalPlaylist[] = (await (window as any).api?.getPlaylists?.()) || [];
    const pl = typeof plOrId === 'string' ? lists.find((p) => p.id === plOrId) : plOrId;
    if (!pl) {
      this.loadPlaylists(ctx);
      return;
    }
    const fresh = lists.find((p) => p.id === pl.id) || pl;
    ctx.viewTitle.textContent = fresh.name;
    if (!fresh.tracks.length) {
      ctx.cardsGrid.innerHTML = '<div style="color:var(--text-secondary); padding:24px;">Bu liste boş.</div>';
      return;
    }
    ctx.renderCards(fresh.tracks, fresh.tracks);

    // Spotify paritesi: listedeki sarkiyi listedan cikar + surukleyerek siralama.
    let dragFrom: number | null = null;
    ctx.cardsGrid.querySelectorAll<HTMLElement>('.music-card[data-id]').forEach((card, idx) => {
      const trackId = card.getAttribute('data-id') || '';
      card.draggable = true;
      card.addEventListener('dragstart', (e) => {
        dragFrom = idx;
        card.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(idx));
        }
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
        ctx.cardsGrid.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
        dragFrom = null;
      });
      card.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        card.classList.add('drop-target');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
      card.addEventListener('drop', async (e) => {
        e.preventDefault();
        card.classList.remove('drop-target');
        const from = dragFrom !== null ? dragFrom : Number(e.dataTransfer?.getData('text/plain') ?? idx);
        dragFrom = null;
        if (!Number.isFinite(from) || from === idx) return;
        const ok = await (window as any).api?.playlistMove?.(fresh.id, from, idx);
        if (ok) {
          ctx.showToast('Liste sırası güncellendi');
          this.openLocalPlaylist(fresh.id, ctx);
        }
      });
      const btn = document.createElement('button');
      btn.className = 'playlist-track-remove';
      btn.type = 'button';
      btn.title = 'Listeden çıkar';
      btn.setAttribute('aria-label', 'Listeden çıkar');
      btn.innerHTML = icons.close(14);
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!trackId) return;
        const ok = await (window as any).api?.playlistRemove?.(fresh.id, trackId);
        if (ok) {
          ctx.showToast('Şarkı listeden çıkarıldı');
          this.openLocalPlaylist(fresh.id, ctx);
        }
      });
      card.appendChild(btn);
    });

    const wrap = document.createElement('div');
    wrap.className = 'browse-back-wrap';
    wrap.innerHTML =
      '<button id="btnBrowseBack" class="ctrl-btn"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z"/></svg> Listelerim</button>' +
      '<button id="btnPlaylistRename" class="ctrl-btn"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M3 17.2V21h3.8L18 9.8 14.2 6 3 17.2z"/></svg> Yeniden adlandır</button>';
    ctx.cardsGrid.appendChild(wrap);
    document.getElementById('btnBrowseBack')?.addEventListener('click', () => {
      ctx.incrementBrowseGen();
      this.loadPlaylists(ctx);
    });
    document.getElementById('btnPlaylistRename')?.addEventListener('click', (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const input = document.createElement('input');
      input.className = 'playlist-rename-input';
      input.type = 'text';
      input.maxLength = 60;
      input.value = fresh.name;
      input.setAttribute('aria-label', 'Liste adı');
      btn.replaceWith(input);
      input.focus();
      input.select();
      let committed = false;
      const commit = async () => {
        if (committed) return;
        committed = true;
        const name = input.value.trim();
        if (name && name !== fresh.name) {
          const ok = await (window as any).api?.renamePlaylist?.(fresh.id, name);
          if (ok) ctx.showToast('Liste adı güncellendi');
        }
        ctx.incrementBrowseGen();
        this.openLocalPlaylist(fresh.id, ctx);
      };
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
        else if (ev.key === 'Escape') {
          ev.preventDefault();
          committed = true;
          ctx.incrementBrowseGen();
          this.openLocalPlaylist(fresh.id, ctx);
        }
      });
      input.addEventListener('blur', () => { commit(); }, { once: true });
    });
  }

  /**
   * Yerel çalma listesini siler.
   */
  public async deleteLocalPlaylist(id: string, ctx: PlaylistContext): Promise<boolean> {
    const ok = await (window as any).api?.deletePlaylist?.(id);
    if (ok) {
      ctx.showToast('🗑 Liste silindi');
      this.loadPlaylists(ctx);
      return true;
    }
    return false;
  }

  /** Yerel çalma listesini çoğalt (Spotify "Duplicate playlist"). */
  public async duplicateLocalPlaylist(id: string, ctx: PlaylistContext): Promise<void> {
    const pl = await (window as any).api?.duplicatePlaylist?.(id);
    if (pl) {
      ctx.showToast(`⧉ "${pl.name}" oluşturuldu`);
      this.loadPlaylists(ctx);
    }
  }

  /**
   * Sıradaki şarkılardan yeni bir yerel çalma listesi oluşturup kaydeder.
   */
  public async createPlaylistFromQueue(name: string, tracks: Track[]): Promise<LocalPlaylist | null> {
    const cleanTracks = tracks
      .filter((t) => t && t.id)
      .map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        album: t.album || '',
        thumbnail: t.thumbnail || '',
        duration: t.duration || 0
      }));

    if (!cleanTracks.length) return null;
    const finalName = name.trim().slice(0, 60) || `Listem • ${new Date().toLocaleDateString('tr-TR')}`;
    return await (window as any).api?.createPlaylist?.({ name: finalName, tracks: cleanTracks });
  }

  /**
   * "Sırayı Kaydet" butonu dinleyicisini bağlar.
   */
  public setupSaveQueueButton(
    btnSaveQueue: HTMLButtonElement | null,
    queueSaveName: HTMLInputElement | null,
    getQueue: () => Track[],
    showToast: (msg: string) => void
  ): void {
    if (!btnSaveQueue) return;
    btnSaveQueue.addEventListener('click', async () => {
      const q = getQueue();
      if (!q.length) {
        showToast('UYARI: Sıra boş, kaydedilecek şarkı yok');
        return;
      }
      const rawName = queueSaveName?.value || '';
      const pl = await this.createPlaylistFromQueue(rawName, q);
      if (pl) {
        if (queueSaveName) queueSaveName.value = '';
        showToast(`💾 "${pl.name}" kaydedildi (${pl.tracks.length} şarkı)`);
      } else {
        showToast('UYARI: Liste kaydedilemedi');
      }
    });
  }
}

export const playlistManager = new PlaylistManager();
