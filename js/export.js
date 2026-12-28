import { createMapSVG, renderMapToCanvas, renderMapWithLinks } from './map_snapshot.js';
import { canvasPDF, encodeCanvas } from './pdf.js';
import { addVideos } from './map_videos.js';
export { renderMapToCanvas };

export class Exporter {
  async exportVisual(format, canvasEl, svgEl, filename, backgroundPhoto) {
    const options = {canvasEl, svgEl, backgroundPhoto};
    if (format === 'svg') {
      const { svg } = await createMapSVG(options);
      this._downloadFile(new XMLSerializer().serializeToString(svg), filename, 'image/svg+xml');
      return;
    }
    const { canvas, links } = await renderMapWithLinks(options);
    try {
      const blob = format === 'pdf' ? await canvasPDF(canvas, links) : await encodeCanvas(canvas, 'image/png');
      this._downloadBlob(blob, filename);
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  /**
   * Export to JSON.
   * @param {Object} treeData - The root node tree data.
   * @param {string} mapName - Name of the map.
   * @param {string} filename - Output filename.
   */
  _stripKaTeXHTML(text) {
    if (!text || typeof text !== 'string') return text || '';
    if (!text.includes('katex')) return text;
    return text.replace(/<div class="katex-rendered[^"]*">[\s\S]*?<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>[\s\S]*?<\/div>/gi, '$1')
               .replace(/<span class="katex-display">[\s\S]*?<\/span>/gi, '')
               .replace(/<span class="katex">[\s\S]*?<\/span>/gi, '')
               .replace(/<div class="katex-rendered[^"]*">[\s\S]*?<\/div>/gi, '');
  }

  _cleanTreeForExport(treeData) {
    if (!treeData) return treeData;
    const cleanNode = (node) => {
      if (!node) return node;
      const copy = { ...node };
      if (typeof copy.text === 'string') {
        copy.text = this._stripKaTeXHTML(copy.text);
      }
      if (Array.isArray(copy.children)) {
        copy.children = copy.children.map(cleanNode);
      }
      return copy;
    };

    if (Array.isArray(treeData.roots)) {
      return {
        ...treeData,
        roots: treeData.roots.map(cleanNode)
      };
    }
    return cleanNode(treeData);
  }

  async exportCompressed(treeData, mapName, filename = 'mindmap.mindflow') {
    try {
      const cleanTree = this._cleanTreeForExport(treeData);
      const data = {
        version: '1.0',
        name: mapName,
        exportedAt: new Date().toISOString(),
        tree: cleanTree
      };
      const jsonStr = await addVideos(JSON.stringify(data), true);
      const safeName = (filename || `${mapName}.mindflow`).replace(/[/\\?%*:|"<>]/g, '_');
      const finalFilename = safeName.endsWith('.mindflow') ? safeName : `${safeName}.mindflow`;

      if (typeof CompressionStream !== 'undefined') {
        try {
          const byteArray = typeof jsonStr === 'string' ? new TextEncoder().encode(jsonStr) : null;
          const stream = !byteArray ? jsonStr.stream() : new ReadableStream({
            start(controller) {
              controller.enqueue(byteArray);
              controller.close();
            }
          });
          const compressedStream = stream.pipeThrough(new CompressionStream('gzip'));
          const blob = await new Response(compressedStream).blob();
          this._downloadBlob(blob, finalFilename);
          return;
        } catch (csErr) {
          console.warn('CompressionStream failed, falling back to blob export:', csErr);
        }
      }

      // Universal Fallback if CompressionStream is unsupported or fails
      const blob = new Blob([jsonStr], { type: 'application/octet-stream' });
      this._downloadBlob(blob, finalFilename);
    } catch (error) {
      console.error('Compressed export failed:', error);
      if (error.code) throw error;
      throw new Error('Failed to export compressed file: ' + error.message);
    }
  }

  async exportJSON(treeData, mapName, filename = 'mindmap.json') {
    try {
      const cleanTree = this._cleanTreeForExport(treeData);
      const data = {
        version: '1.0',
        name: mapName,
        exportedAt: new Date().toISOString(),
        tree: cleanTree
      };
      const jsonStr = await addVideos(JSON.stringify(data, null, 2), true);
      this._downloadFile(jsonStr, filename, 'application/json');
    } catch (error) {
      console.error('JSON export failed:', error);
      if (error.code) throw error;
      throw new Error('Failed to export JSON');
    }
  }

  /**
   * Export to Markdown.
   * @param {Object} rootNode - The root node of the tree.
   * @param {string} filename - Output filename.
   * @param {Function} childrenOf - Returns a node's children in output order.
   */
  exportMarkdown(rootNodeOrRoots, filename = 'mindmap.md', childrenOf = node => node.children || []) {
    try {
      const mdString = this._treeToMarkdown(rootNodeOrRoots, childrenOf);
      this._downloadFile(mdString, filename, 'text/markdown');
    } catch (error) {
      console.error('Markdown export failed:', error);
      throw new Error('Failed to export Markdown');
    }
  }

  /**
   * Helper: convert tree or array of root nodes to markdown string.
   * @param {Object|Array} nodeOrRoots - Node or Array of root nodes to convert.
   * @param {Function} childrenOf - Returns a node's children in output order.
   * @param {number} depth - Current depth.
   * @returns {string} Markdown string.
   * @private
   */
  _treeToMarkdown(nodeOrRoots, childrenOf, depth = 0) {
    if (!nodeOrRoots) return '';
    if (Array.isArray(nodeOrRoots)) {
      return nodeOrRoots.map(r => this._treeToMarkdown(r, childrenOf, depth)).filter(Boolean).join('\n---\n\n');
    }
    const node = nodeOrRoots;
    let result = '';
    
    const iconStr = node.icon ? `${node.icon} ` : '';
    const textStr = node.text || 'Untitled';
    
    if (depth === 0) {
      result += `# ${iconStr}${textStr}\n\n`;
    } else if (depth === 1) {
      result += `## ${iconStr}${textStr}\n\n`;
    } else if (depth === 2) {
      result += `### ${iconStr}${textStr}\n\n`;
    } else {
      const indent = '  '.repeat(depth - 3);
      result += `${indent}- ${iconStr}${textStr}\n`;
    }

    if (node.notes) {
      const notesIndent = depth > 2 ? '  '.repeat(depth - 3) + '  ' : '';
      const notesLines = node.notes.split('\n').map(line => `${notesIndent}> ${line}`).join('\n');
      result += `${notesLines}\n\n`;
    }

    for (const child of childrenOf(node)) {
      result += this._treeToMarkdown(child, childrenOf, depth + 1);
    }
    
    return result;
  }

  /**
   * Helper: trigger file download.
   * @param {string} content - File content.
   * @param {string} filename - Output filename.
   * @param {string} mimeType - MIME type.
   * @private
   */
  _downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    this._downloadBlob(blob, filename);
  }

  /**
   * Helper: trigger blob download.
   * @param {Blob} blob - The blob to download.
   * @param {string} filename - Output filename.
   * @private
   */
  _downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 30000);
  }
}
