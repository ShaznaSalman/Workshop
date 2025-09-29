'use strict';
// Appearance settings. Loaded before the page draws, so it never flashes the wrong colours.

const MODES = { system: 'Match Windows', light: 'Light', dark: 'Dark', black: 'Black' };
// Backgrounds are a hue and a strength. Lightness is fixed in style.css, so text stays readable in all of them.
const THEMES = {
  neutral: ['Neutral', 265, 1], navy: ['Navy', 264, 4.5], ocean: ['Ocean', 222, 4], forest: ['Forest', 158, 3.2],
  sand: ['Sand', 72, 3.2], rose: ['Rose', 8, 3.5], plum: ['Plum', 318, 4],
};
const ACCENTS = { Blue: 265, Purple: 300, Pink: 350, Red: 25, Orange: 50, Green: 152, Teal: 195 };
const FONTS = {
  workshop: ['Bahnschrift', 'Bahnschrift', 'Segoe UI Variable Text'], segoe: ['Segoe UI', 'Segoe UI', 'Segoe UI'],
  candara: ['Candara', 'Candara', 'Candara'], trebuchet: ['Trebuchet', 'Trebuchet MS', 'Trebuchet MS'],
  georgia: ['Georgia', 'Georgia', 'Georgia'], consolas: ['Consolas', 'Consolas', 'Consolas'], comic: ['Comic Sans', 'Comic Sans MS', 'Comic Sans MS'],
};
const SIZES = { 0.9: 'Small', '1.0': 'Normal', 1.1: 'Large', 1.25: 'Largest' };
const CARDS = { full: 'Detailed', compact: 'Compact' };
const COLUMNS = { unsorted: '#626b82', building: '#2962f0', paused: '#ffb930', live: '#2fd07f', finished: '#8444e8' };
const DEFAULT_LOOK = { mode: 'system', theme: 'neutral', accent: 265, font: 'workshop', size: 1, cards: 'full', columns: {} };

function readLook() {
  try { return { ...DEFAULT_LOOK, ...JSON.parse(localStorage.getItem('look')) }; } catch { return { ...DEFAULT_LOOK }; }
}
let look = readLook();
const systemDark = matchMedia('(prefers-color-scheme: dark)');

// Black or white text, whichever reads better on the colour.
function textOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (light + 0.05) >= 4.5 ? '#fff' : '#12141a';
}

function applyLook() {
  const root = document.documentElement;
  const set = (k, v) => root.style.setProperty(k, v);
  const black = look.mode === 'black';
  root.classList.toggle('dark', black || look.mode === 'dark' || (look.mode === 'system' && systemDark.matches));
  root.classList.toggle('black', black);
  root.classList.toggle('compact', look.cards === 'compact');
  const [, hue, strength] = THEMES[look.theme] || THEMES.neutral;
  set('--h', hue);
  set('--s', strength);
  set('--ah', look.accent);
  set('--z', look.size);
  const [, head, body] = FONTS[look.font] || FONTS.workshop;
  set('--head', `"${head}", "Segoe UI", sans-serif`);
  set('--body', `"${body}", "Segoe UI", sans-serif`);
  for (const [k, standard] of Object.entries(COLUMNS)) {
    const c = look.columns[k] || standard;
    set(`--k-${k}`, c);
    set(`--on-${k}`, textOn(c));
  }
}
function setLook(change) {
  look = { ...look, ...change };
  localStorage.setItem('look', JSON.stringify(look));
  applyLook();
}
applyLook();
systemDark.addEventListener('change', applyLook);
addEventListener('storage', (e) => { if (e.key === 'look') { look = readLook(); applyLook(); } });
