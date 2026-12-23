// Nodes show these mixed into the surface colour, so each one is picked to stay
// distinct after mixing in both themes. '' restores the default look.
export const NODE_COLORS = [
  ['', 'default'], ['#FFFFFF', 'white'], ['#000000', 'black'], ['#64748B', 'gray'],
  ['#FDA4AF', 'rose'], ['#FEF08A', 'cream'], ['#A7F3D0', 'mint'], ['#DDD6FE', 'lavender'],
  ['#EF4444', 'red'], ['#F97316', 'orange'], ['#EAB308', 'yellow'], ['#A3E635', 'lime'],
  ['#22C55E', 'green'], ['#14B8A6', 'teal'], ['#22D3EE', 'cyan'], ['#3B82F6', 'blue'],
  ['#6C5CE7', 'purple'], ['#C026D3', 'magenta'], ['#EC4899', 'pink'], ['#881337', 'maroon'],
  ['#92400E', 'brown'], ['#4D7C0F', 'olive'], ['#14532D', 'forest'], ['#1E3A8A', 'navy'],
];

/** Fill every .color-picker with the swatches. Call before the first translation pass. */
export function buildColorPickers() {
  for (const picker of document.querySelectorAll('.color-picker')) {
    picker.replaceChildren(...NODE_COLORS.map(([color, name]) => {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'color-swatch';
      swatch.dataset.color = color;
      swatch.dataset.i18nTitle = swatch.dataset.i18nAriaLabel = `color.${name}`;
      swatch.setAttribute('aria-pressed', 'false');
      if (color) swatch.style.setProperty('--custom-node-color', color);
      return swatch;
    }));
  }
}

/** Mark the swatch of the node's current colour in every picker. */
export function markNodeColor(value) {
  const color = typeof value === 'string' ? value.trim().toLowerCase() : '';
  for (const swatch of document.querySelectorAll('.color-picker .color-swatch')) {
    const active = swatch.dataset.color.toLowerCase() === color;
    swatch.classList.toggle('active', active);
    swatch.setAttribute('aria-pressed', String(active));
  }
}
