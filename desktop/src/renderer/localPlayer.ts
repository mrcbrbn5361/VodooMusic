/** Main'dan gelen yerel dosya kaydi (data URL; dosya yolu renderer'a gelmez). */
export interface LocalTrack {
  name: string;
  ext: string;
  dataUrl: string;
  size: number;
}

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg',
  opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm'
};

export function mimeForExt(ext: string): string {
  return MIME[String(ext || '').toLowerCase()] || 'audio/mpeg';
}

export function formatBytes(n: number): string {
  const v = Math.max(0, Number(n) || 0);
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(1)} MB`;
}

export function displayName(t: LocalTrack): string {
  return String(t?.name || 'Yerel parça').slice(0, 120);
}

/** Kuyrukta ayni dosyanin iki kez eklenmesini engeller. */
export function dedupeLocalTracks(tracks: LocalTrack[]): LocalTrack[] {
  const seen = new Set<string>();
  return tracks.filter((t) => {
    if (!t || !t.dataUrl) return false;
    const key = `${t.name}|${t.size}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
