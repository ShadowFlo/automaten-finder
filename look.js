'use strict';
// Aussehen: läuft im <head>, damit die Seite nicht erst hell aufblitzt.
const Look = {
  key: 'af.look',
  colors: [['Orange', ''], ['Rot', '#DC2626'], ['Pink', '#DB2777'], ['Lila', '#7C3AED'], ['Blau', '#2563EB'], ['Türkis', '#0891B2'], ['Grün', '#16A34A'], ['Gelb', '#FACC15']],
  read() {
    try {
      const v = JSON.parse(localStorage.getItem(this.key)) ?? {};
      return { theme: ['light', 'dark', 'auto'].includes(v.theme) ? v.theme : 'light', color: /^#[0-9a-f]{6}$/i.test(v.color) ? v.color : '' };
    } catch { return { theme: 'light', color: '' }; }
  },
  // Schwarze oder weiße Schrift, je nachdem, was auf der Farbe besser lesbar ist.
  textOn(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0575 ? '#FFFFFF' : '#111827';
  },
  apply(look) {
    const root = document.documentElement;
    const dark = look.theme === 'dark' || (look.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    const on = look.color && this.textOn(look.color);
    for (const [name, value] of [['--accent', look.color], ['--on', on], ['--pin', look.color], ['--onpin', on], ['--bar', look.color], ['--onbar', on]]) {
      if (value) root.style.setProperty(name, value); else root.style.removeProperty(name);
    }
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#111827' : look.color || '#D97706');
  },
  save(look) {
    this.apply(look);
    try { localStorage.setItem(this.key, JSON.stringify(look)); return true; } catch { return false; }
  }
};
if (/SamsungBrowser/.test(navigator.userAgent)) document.documentElement.dataset.samsung = '';
Look.apply(Look.read());
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => Look.apply(Look.read()));
