// Buttons written in index.html. The others are made from extraActions.
export const builtInActions = ['copy-branch', 'cut-branch', 'add-child', 'paste-branch', 'undo', 'delete-node'];
// Three in a row.
export const defaultActions = [
  'copy-branch', 'cut-branch', 'add-child',
  'paste-branch', 'undo', 'add-sibling',
  'delete-node'
];
export const bubbleSize = { min: 10, max: 200, step: 1, normal: 100 };
// Percent of see-through. It stops short of 100 so the bubble can be found again.
export const bubbleTransparency = { min: 0, max: 90, step: 1, normal: 0 };
// Under this size the captions of the buttons no longer fit.
export const captionSize = 50;
export const extraActions = {
  'add-sibling':'bubble.sibling', 'edit-text':'context.edit', 'note':'node.notes',
  'redo':'toolbar.redo', 'save-map':'toolbar.save', 'drawing':'drawing.toggle',
  'add-image':'quick.image', 'math-editor':'quick.math', 'draw-free-line':'quick.line',
  'table':'rich.table', 'fit-view':'toolbar.fitView', 'zoom-in':'drawing.zoomIn',
  'zoom-out':'drawing.zoomOut', 'center-root':'toolbar.centerRoot', 'auto-layout':'toolbar.layoutBranch',
  'auto-layout-level':'toolbar.layoutLevel',
  'export':'toolbar.export', 'import':'toolbar.import', 'gdrive':'toolbar.gdrive',
  'theme':'toolbar.theme', 'shortcuts':'toolbar.shortcuts', 'ai':'toolbar.ai',
  'new-map':'toolbar.newMap', 'open-map':'toolbar.openMap', 'add-central-topic':'quick.root',
  'select-all-lines':'quick.lines', 'lang':'toolbar.language'
};
const allowed = new Set([...builtInActions, ...Object.keys(extraActions)]);

export function normalizeBubble(input) {
  // Maps saved before bubbles had a size hold the old default order, which
  // nobody chose. Any other order was made by the person and stays.
  const untouched = input?.size === undefined && String(input?.actions) === String(builtInActions);
  const actions = Array.isArray(input?.actions) && !untouched
    ? [...new Set(input.actions.filter(key => allowed.has(key)))] : [...defaultActions];
  const pos = input?.position;
  const position = pos && [pos.x, pos.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
    ? { x: pos.x, y: pos.y } : null;
  const percent = (value, { min, max, normal }) =>
    Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : normal;
  return { actions, position, size: percent(input?.size, bubbleSize),
    transparency: percent(input?.transparency, bubbleTransparency) };
}
