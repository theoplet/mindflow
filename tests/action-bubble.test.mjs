import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';

const source = new URL(existsSync(new URL('../js', import.meta.url)) ? '../js/' : '../dist/js/', import.meta.url);
const { panelPosition } = await import(new URL('action_bubble.js', source));

test('quick actions fit at the edges and center without hiding the drag handle', () => {
  for (const [width, height] of [[304,624], [624,304], [304,280], [1164,804], [804,1164], [1904,1064]]) {
    const size = 52, pw = 238, ph = 136;
    for (const x of [0, (width-size)/2, width-size]) {
      for (const y of [0, (height-size)/2, height-size]) {
        const { left, top, limit } = panelPosition(x, y, size, width, height, pw, ph);
        const h = limit ?? ph;
        assert.ok(left >= 0 && left + pw <= width);
        assert.ok(h > 0 && top >= 0 && top + h <= height);
        assert.ok(top + h <= y || top >= y + size || left + pw <= x || left >= x + size);
      }
    }
  }
});
