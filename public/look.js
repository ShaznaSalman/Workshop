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

