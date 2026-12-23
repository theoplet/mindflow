export const defaultActions = ['copy-branch', 'cut-branch', 'add-child', 'paste-branch', 'undo', 'delete-node'];
export const extraActions = {
  'add-sibling':'node.addSibling', 'edit-text':'context.edit', 'note':'node.notes',
  'redo':'toolbar.redo', 'save-map':'toolbar.save', 'drawing':'drawing.toggle',
  'add-image':'quick.image', 'math-editor':'quick.math', 'draw-free-line':'quick.line',
  'table':'rich.table', 'fit-view':'toolbar.fitView', 'zoom-in':'drawing.zoomIn',
  'zoom-out':'drawing.zoomOut', 'center-root':'toolbar.centerRoot', 'auto-layout':'toolbar.autoLayout',
  'export':'toolbar.export', 'import':'toolbar.import', 'gdrive':'toolbar.gdrive',
  'theme':'toolbar.theme', 'shortcuts':'toolbar.shortcuts', 'ai':'toolbar.ai',
  'new-map':'toolbar.newMap', 'open-map':'toolbar.openMap', 'add-central-topic':'quick.root',
  'select-all-lines':'quick.lines', 'lang':'toolbar.language'
};
const allowed = new Set([...defaultActions, ...Object.keys(extraActions)]);

export function normalizeBubble(input) {
  const actions = Array.isArray(input?.actions)
    ? [...new Set(input.actions.filter(key => allowed.has(key)))] : [...defaultActions];
  const pos = input?.position;
  const position = pos && [pos.x, pos.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
    ? { x: pos.x, y: pos.y } : null;
  return { actions, position };
}
