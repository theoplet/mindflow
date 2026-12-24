// Some systems (Android, Linux) draw the 🦋 emoji orange, so the app draws its own blue one.
// Maps still store the plain emoji.
const BUTTERFLY = `<svg viewBox="0 0 24 24" width="1.15em" height="1.15em" role="img" aria-label="🦋" style="display:block">
  <g stroke="#1E3A8A" stroke-width=".9" stroke-linejoin="round">
    <path fill="#3B82F6" d="M11.6 11.5C10.5 6.5 6.5 3 2.6 3.5c-1.2.2-1.3 1.5-.9 2.9.9 3.3 3.5 6.3 9.9 6.3zM12.4 11.5C13.5 6.5 17.5 3 21.4 3.5c1.2.2 1.3 1.5.9 2.9-.9 3.3-3.5 6.3-9.9 6.3z"/>
    <path fill="#60A5FA" d="M11.6 12.5c-4.2-.3-7.3 1.3-7.3 4 0 2.2 1.5 4.2 3.3 4 2.3-.3 3.7-3.5 4-8zM12.4 12.5c4.2-.3 7.3 1.3 7.3 4 0 2.2-1.5 4.2-3.3 4-2.3-.3-3.7-3.5-4-8z"/>
  </g>
  <path fill="#BFDBFE" d="M4.2 5.5c2.3.2 4.2 1.9 5.2 4.3-2.6-.3-4.6-1.9-5.2-4.3zM19.8 5.5c-2.3.2-4.2 1.9-5.2 4.3 2.6-.3 4.6-1.9 5.2-4.3z"/>
  <path fill="none" stroke="#172554" stroke-width=".9" stroke-linecap="round" d="M11.8 8.5C11.5 6.5 10.7 5 9.5 4.2M12.2 8.5c.3-2 1.1-3.5 2.3-4.3"/>
  <rect fill="#172554" x="11.2" y="8" width="1.6" height="10" rx=".8"/>
</svg>`;

/** Show a node icon inside an element. */
export function showNodeIcon(element, icon) {
  if (icon === '🦋') element.innerHTML = BUTTERFLY;
  else element.textContent = icon;
}
