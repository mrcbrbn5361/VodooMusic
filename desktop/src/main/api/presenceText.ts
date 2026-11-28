/** Spotify now-playing semantiğine göre küçük görselin açıklama metni. */
export function smallImageText(isPlaying: boolean, partyActive: boolean): string {
  if (partyActive) return '🛡️ Birlikte Dinle • Vodoo Music';
  return isPlaying ? 'Çalıyor • Vodoo Music' : '⏸️ Duraklatıldı • Vodoo Music';
}

/** Discord 128 karakter sınırı için güvenli kırpma. */
export function clampPresenceText(value: string, max: number = 128): string {
  return String(value || '').slice(0, max);
}
