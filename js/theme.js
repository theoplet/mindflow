const STANDARD_PALETTES = ['neutral', 'paper', 'sage'];
const DARK_ONLY_PALETTES = ['slate', 'dusk'];

function isCanvasPalette(value, theme) {
  return STANDARD_PALETTES.includes(value) || (theme === 'dark' && DARK_ONLY_PALETTES.includes(value));
}

/**
 * Theme class for handling dark/light mode switching.
 */
export class Theme {
  constructor() {
    this.currentTheme = 'dark'; // default dark
    this.canvasPalettes = { light: 'neutral', dark: 'neutral' };
    this.listeners = [];
  }

  /**
   * Initialize theme from saved preference or system preference.
   */
  init() {
    this.currentTheme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    try {
      const saved = localStorage.getItem('mindflow_theme');
      if (['dark', 'light'].includes(saved)) this.currentTheme = saved;
      const palette = localStorage.getItem('mindflow_palette');
      for (const theme of ['light', 'dark']) {
        const savedPalette = localStorage.getItem(`mindflow_palette_${theme}`) || palette;
        if (isCanvasPalette(savedPalette, theme)) this.canvasPalettes[theme] = savedPalette;
      }
    } catch {}
    this.apply();
  }

  /**
   * Toggle between dark and light themes.
   */
  toggle() {
    this.currentTheme = this.currentTheme === 'dark' ? 'light' : 'dark';
    this.apply();
    this.save();
    this.notify();
  }

  /**
   * Set a specific theme.
   * @param {string} theme - 'dark' or 'light'
   */
  setTheme(theme) {
    if (theme !== 'dark' && theme !== 'light') return;
    this.currentTheme = theme;
    this.apply();
    this.save();
    this.notify();
  }

  /**
   * Apply theme to the DOM.
   */
  apply() {
    document.documentElement.setAttribute('data-theme', this.currentTheme);
    document.documentElement.dataset.palette = this.canvasPalettes[this.currentTheme];
    const palette = document.getElementById('canvas-palette');
    if (palette) {
      for (const option of palette.querySelectorAll('[data-dark-only]')) {
        option.hidden = option.disabled = !this.isDark();
      }
      palette.value = this.canvasPalettes[this.currentTheme];
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.content = this.currentTheme === 'dark' ? '#0F0F23' : '#F8F9FC';
    }
  }

  setCanvasPalette(palette) {
    if (!isCanvasPalette(palette, this.currentTheme)) return;
    this.canvasPalettes[this.currentTheme] = palette;
    document.documentElement.dataset.palette = palette;
    try { localStorage.setItem(`mindflow_palette_${this.currentTheme}`, palette); } catch {}
  }

  /**
   * Save preference to local storage.
   */
  save() {
    try {
      localStorage.setItem('mindflow_theme', this.currentTheme);
    } catch (error) {
      console.error('Failed to save theme preference:', error);
    }
  }

  /**
   * Check if current theme is dark.
   * @returns {boolean}
   */
  isDark() {
    return this.currentTheme === 'dark';
  }

  /**
   * Register a listener for theme changes.
   * @param {Function} callback 
   */
  onChange(callback) {
    this.listeners.push(callback);
  }

  /**
   * Notify all listeners of theme change.
   */
  notify() {
    this.listeners.forEach(cb => cb(this.currentTheme));
  }
}
