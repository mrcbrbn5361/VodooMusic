export type ShortcutAction = 'playPause' | 'next' | 'prev' | 'like' | 'mute' | 'shuffle';

export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = [
  'playPause', 'next', 'prev', 'like', 'mute', 'shuffle'
];

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  playPause: 'Space',
  next: 'KeyN',
  prev: 'KeyP',
  like: 'KeyL',
  mute: 'KeyM',
  shuffle: 'KeyS'
};

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  playPause: 'Oynat / Duraklat',
  next: 'Sonraki şarkı',
  prev: 'Önceki şarkı',
  like: 'Beğen',
  mute: 'Sessize al',
  shuffle: 'Karıştır'
};

/** Kaydedilmis haritayi dogrula; eksik/gecersiz tuslar varsayilana duser. */
export function normalizeShortcuts(raw: unknown): Record<ShortcutAction, string> {
  const out: Record<ShortcutAction, string> = { ...DEFAULT_SHORTCUTS };
  if (!raw || typeof raw !== 'object') return out;
  for (const action of SHORTCUT_ACTIONS) {
    const value = (raw as Record<string, unknown>)[action];
    if (typeof value === 'string' && /^(Key[A-Z]|Digit[0-9]|Space|Arrow(?:Up|Down|Left|Right))$/.test(value)) {
      out[action] = value;
    }
  }
  return out;
}

/** Klavye kodu -> aksiyon. Cakismalarda ilk tanimli aksiyon kazanir. */
export function actionForCode(code: string, map: Record<ShortcutAction, string>): ShortcutAction | null {
  for (const action of SHORTCUT_ACTIONS) {
    if (map[action] === code) return action;
  }
  return null;
}

/** Tus kodunu kullaniciya okunabilir hale getir. */
export function codeLabel(code: string): string {
  if (code === 'Space') return 'Boşluk';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return ({ Up: 'Yukari', Down: 'Asagi', Left: 'Sola', Right: 'Saga' } as Record<string, string>)[code.slice(5)] || code;
  return code;
}
