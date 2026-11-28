/** Spotify "desktop.settings.autoplay" mantigi: otomatik gecis acik/kapali. */
export function shouldAutoAdvance(auto: boolean, autoplayEnabled: boolean): boolean {
  return auto === true && autoplayEnabled === true;
}

export function normalizeAutoplay(raw: unknown): boolean {
  return raw !== false;
}
