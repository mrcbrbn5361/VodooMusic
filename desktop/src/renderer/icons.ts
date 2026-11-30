/**
 * Vodoo ikon seti — sifirdan cizilmis 24x24 SVG yollari.
 * Harici paket/yazı tipi/emoji kullanilmaz; hepsi currentColor ile temaya uyar.
 */
function svg(path: string, size: number = 18): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="${path}"/></svg>`;
}

export const icons = {
  play: (s = 18) => svg('M8 5v14l11-7z', s),
  pause: (s = 18) => svg('M6 5h4v14H6zm8 0h4v14h-4z', s),
  prev: (s = 18) => svg('M6 5h2v14H6zm3 7l9 7V5z', s),
  next: (s = 18) => svg('M16 5h2v14h-2zM6 5l9 7-9 7z', s),
  close: (s = 18) => svg('M18.3 5.7L12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7l1.4-1.4 6.3 6.3 6.3-6.3z', s),
  pauseSmall: (s = 18) => svg('M6 5h4v14H6zm8 0h4v14h-4z', s),
  check: (s = 18) => svg('M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z', s),
  warning: (s = 18) => svg('M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z', s),
  plus: (s = 18) => svg('M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z', s),
  minus: (s = 18) => svg('M5 11h14v2H5z', s),
  folder: (s = 18) => svg('M3 6h6l2 2h10v11H3z', s),
  list: (s = 18) => svg('M4 6h16v2H4zm0 5h16v2H4zm0 5h10v2H4z', s),
  heart: (s = 18) => svg('M12 21l-1.4-1.3C5.4 15.4 2 12.3 2 8.5 2 5.4 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.4 22 8.5c0 3.8-3.4 6.9-8.6 11.2z', s),
  heartOutline: (s = 18) => svg('M12 21l-1.4-1.3C5.4 15.4 2 12.3 2 8.5 2 5.4 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.4 22 8.5c0 3.8-3.4 6.9-8.6 11.2zM7.5 5C5.6 5 4 6.6 4 8.5c0 2.8 2.7 5.3 7.2 9.3l.8.7.8-.7c4.5-4 7.2-6.5 7.2-9.3C20 6.6 18.4 5 16.5 5c-1.6 0-3.1.9-4.5 2.6C10.6 5.9 9.1 5 7.5 5z', s),
  spark: (s = 18) => svg('M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z', s),
  clock: (s = 18) => svg('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 11h-4V6h2v5h2z', s),
  search: (s = 18) => svg('M15.5 14h-.8l-.3-.3a6.5 6.5 0 1 0-.7.7l.3.3v.8l5 5 1.5-1.5zM9.5 14a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z', s),
  back: (s = 18) => svg('M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z', s),
  settings: (s = 18) => svg('M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 2a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm9 2c0-.4 0-.7-.1-1l2-1.6-2-3.5-2.4 1a8 8 0 0 0-1.7-1L15.6 2H8.4L8 4.9c-.6.2-1.2.6-1.7 1l-2.4-1-2 3.5 2 1.6a8 8 0 0 0 0 2l-2 1.6 2 3.5 2.4-1c.5.4 1.1.8 1.7 1l.4 2.9h7.2l.4-2.9c.6-.2 1.2-.6 1.7-1l2.4 1 2-3.5-2-1.6c.1-.3.1-.6.1-1z', s),
  music: (s = 18) => svg('M12 3v10.6A4 4 0 1 0 14 17V7h5V3z', s),
  user: (s = 18) => svg('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-3.3 0-8 1.7-8 4v2h16v-2c0-2.3-4.7-4-8-4z', s),
  disc: (s = 18) => svg('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4z', s),
  edit: (s = 18) => svg('M3 17.2V21h3.8L18 9.8 14.2 6 3 17.2zM20.7 7.1a1 1 0 0 0 0-1.4l-2.4-2.4a1 1 0 0 0-1.4 0l-1.9 1.9L18.8 9z', s),
  duplicate: (s = 18) => svg('M8 3h11v13h-2V5H8zM4 7h11v14H4z', s),
  trash: (s = 18) => svg('M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7z', s),
  refresh: (s = 18) => svg('M17.6 6.4A8 8 0 1 0 20 12h-2a6 6 0 1 1-1.8-4.3L13 11h7V4z', s),
  lyrics: (s = 18) => svg('M4 5h16v2H4zm0 4h12v2H4zm0 4h16v2H4zm0 4h9v2H4z', s),
  queue: (s = 18) => svg('M4 6h13v2H4zm0 4h13v2H4zm0 4h9v2H4zm12-4h3v9h-3z', s),
  shuffle: (s = 18) => svg('M16 3l5 5-5 5V9h-3c-2 0-3 1-4 3l-2 4c-1 2-3 3-5 3H2v-2h2c1.5 0 2.5-.8 3.2-2.2l2-4C10.2 8.5 12 7 15 7h1zM3 3l5 5-5 5V9h1c1 0 1.8.3 2.5.8L4.5 7.8A6 6 0 0 1 3 7zm13 11l3-3-3-3v2h-1c-.7 0-1.3-.2-1.8-.6l1.7-1.7c.6.2 1.3.3 2.1.3h1z', s),
  volume: (s = 18) => svg('M4 9v6h4l5 4V5L8 9zm11.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z', s),
  mute: (s = 18) => svg('M4 9v6h4l5 4V5L8 9zm13.6 3l2.2-2.2-1.4-1.4-2.2 2.2-2.2-2.2-1.4 1.4 2.2 2.2-2.2 2.2 1.4 1.4 2.2-2.2 2.2 2.2 1.4-1.4z', s),
  broadcast: (s = 18) => svg('M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm-5.7-2.3l1.4 1.4a5 5 0 0 0 0 7l-1.4 1.4a7 7 0 0 1 0-9.8zm11.4 0a7 7 0 0 1 0 9.8l-1.4-1.4a5 5 0 0 0 0-7zM3.5 3.5l1.4 1.4a10 10 0 0 0 0 14.2l-1.4 1.4a12 12 0 0 1 0-17zm17 0a12 12 0 0 1 0 17l-1.4-1.4a10 10 0 0 0 0-14.2z', s),
  info: (s = 18) => svg('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2zm0-8h-2V7h2z', s)
};
