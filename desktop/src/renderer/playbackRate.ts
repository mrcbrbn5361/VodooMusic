/** Kullaniciya sunulan oynatma hizlari (Spotify podcast/parite mantigi). */
export const PLAYBACK_RATES: readonly number[] = [1, 1.25, 1.5, 2, 0.75, 0.5];

/** Dis girdiyi guvenli hiza cevirir; bilinmeyen deger 1x'e duser. */
export function normalizePlaybackRate(rate: unknown): number {
  const n = Number(rate);
  return PLAYBACK_RATES.includes(n) ? n : 1;
}

/** Sirketir: 1x -> 1.25x -> 1.5x -> 2x -> 0.75x -> 0.5x -> 1x. */
export function nextPlaybackRate(current: number): number {
  const idx = PLAYBACK_RATES.indexOf(normalizePlaybackRate(current));
  return PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
}

export function rateLabel(rate: number): string {
  return `${normalizePlaybackRate(rate)}×`;
}
