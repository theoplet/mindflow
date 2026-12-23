export const BACKGROUND_DEFAULTS = { blur: 8, opacity: 35 };
export const BACKGROUND_MAX_BLUR = 24;

function clampBackgroundValue(value, max, fallback) {
  return Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : fallback;
}

export function normalizeBackground(background) {
  const image = background?.image;
  if (typeof image !== 'string' || !/^data:image\/(?:webp|jpeg|png);base64,/i.test(image)) return null;

  return {
    image,
    blur: clampBackgroundValue(background.blur, BACKGROUND_MAX_BLUR, BACKGROUND_DEFAULTS.blur),
    opacity: clampBackgroundValue(background.opacity, 100, BACKGROUND_DEFAULTS.opacity)
  };
}

export function updateBackgroundImage(element, background) {
  if (!background) {
    element.hidden = true;
    element.removeAttribute('src');
    return;
  }

  if (element.getAttribute('src') !== background.image) {
    element.src = background.image;
    element.hidden = false;
  }
  element.style.setProperty('--background-blur', `${background.blur}px`);
  element.style.setProperty('--background-opacity', background.opacity / 100);
}
