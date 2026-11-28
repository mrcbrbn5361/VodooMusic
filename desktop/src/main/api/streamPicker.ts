/** InnerTube streamingData formatlarindan en iyi dogrudan ses URL'ini secer. */
export function pickBestAudioUrl(formats: unknown): string {
  const list = Array.isArray(formats) ? formats : [];
  const audio = list.filter((f: any) => {
    if (!f || typeof f.url !== 'string' || !f.url) return false;
    const mime = String(f.mimeType || '');
    // audio-only veya gorsel boyutu / kalite etiketi olmayan format
    return mime.startsWith('audio/') || (!f.width && !f.qualityLabel);
  });
  audio.sort((a: any, b: any) => {
    const bitrate = (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
    if (bitrate !== 0) return bitrate;
    const mp4 = Number(String(b.mimeType || '').includes('mp4')) - Number(String(a.mimeType || '').includes('mp4'));
    return mp4;
  });
  return audio[0]?.url || '';
}
