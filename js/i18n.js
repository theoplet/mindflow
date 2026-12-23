/**
 * Internationalization module for switching between English and Vietnamese.
 */
export class I18n {
  constructor() {
    this.currentLang = 'en';
    this.listeners = [];
    this.translations = {
      en: {
        'insert.math-btn': 'Formula',
        'insert.draw': 'Drawing',
        'insert.more': 'More tools',
        'insert.image-btn': 'Insert image',
        'insert.cite': 'Cite',
        'find.title': 'Find in map (Ctrl+F)',
        'find.query': 'Find in map',
        'find.next': 'Next match',
        'find.prev': 'Previous match',
        'find.close': 'Close',
        'cite.pick': 'Select a source node',
        'cite.tint': 'Highlight',
        'cite.none': 'No highlight',
        'cite.line': 'Show linking line',
        'cite.copy': 'Copy content',
        'cite.cancel': 'Cancel',
        'cite.missing': 'Source unavailable',
        'cite.loop': 'A citation cannot refer back to its own node.',
        'cite.copied': 'Content copied',
        'cite.fallback': 'Select the content and press Ctrl+C',
        'cite.protected': 'Edit this content in its source node.',
        'cite.colors': 'Pink|Amber|Mint|Blue|Purple',
        'context.citedBy': 'Where it is cited',
        'citedBy.title': 'Nodes citing',
        'citedBy.visible': 'Shown nodes',
        'citedBy.hidden': 'Collapsed nodes',
        'citedBy.hiddenTag': 'Collapsed',
        'citedBy.none': 'No node cites this one yet.',
        'citedBy.filtered': 'No matching nodes. Tick a box above to see more.',
        'outline.tooLarge': 'Paste up to 2,000 lines and 64 levels at once.',
        'outline.pasted': 'Branches added',
        'outline.plain': 'Only plain text was copied. Try Ctrl+C to keep tables and equations.',
        'outline.internal': 'Copied inside MindFlow only. Use Ctrl+C to copy to Word.',
        'outline.read': 'Paste from Word',
        'outline.manual': 'Select a node and use Ctrl+V or Paste.',
        'general.save': 'Save',
        'toolbar.addCentralTopic': 'Add central topic',
        'toolbar.selectAllLines': 'Select all lines',
        'quick.customize': 'Customize bubble',
        'quick.help': 'Drag to reorder or use the arrows. The buttons and bubble\'s position and size are saved with this map.',
        'quick.size': 'Size',
        'quick.add': 'Add',
        'quick.choose': 'Choose an action',
        'quick.reset': 'Reset',
        'quick.remove': 'Remove',
        'quick.earlier': 'Move earlier',
        'quick.later': 'Move later',
        'quick.image': 'Image',
        'quick.math': 'Formula',
        'quick.line': 'Free line',
        'quick.lines': 'All lines',
        'quick.root': 'New root',
        'rich.notes': 'Add or edit note',
        'rich.editNote': 'Double-click to edit note',
        'rich.table': 'Table',
        'table.content': 'Node content · Paste an image or Excel range',
        'table.placeholder': 'Type, paste an image or paste cells from Excel…',
        'table.copy': 'Copy table',
        'table.copied': 'Table copied. Paste it in Excel.',
        'table.fallback': 'Table selected. Press Ctrl+C or ⌘C to copy.',
        'table.addRow': '+ Row',
        'table.addCol': '+ Column',
        'table.options': 'Options',
        'table.deleteRow': 'Delete current row',
        'table.deleteCol': 'Delete current column',
        'table.delete': 'Delete table',
        'table.header': 'Toggle header row',
        'table.large': 'Select a smaller range (up to 20,000 cells).',
        'paste.image': 'picture',
        'paste.missing': '{n} picture(s) could not be read. Copy each one on its own, or insert it again in the source document.',
        'paste.linked': '{n} picture(s) are still linked to the source and may disappear later. Copy each one on its own to keep it in the map.',
        'table.move': 'Drag here, or tap then choose a position in the text.',
        'table.last': 'Use Delete table to remove the last row or column.',
        'rich.rows': 'Rows',
        'rich.cols': 'Columns',
        'rich.header': 'Header row',
        'rich.link': 'Link',
        'rich.label': 'Display text',
        'rich.unlink': 'Remove link',
        'rich.url': 'Use an http:// or https:// web address.',
        'rich.move': 'Select a new position in the text.',
        // App
        'app.title': 'MindFlow',
        'app.tagline': 'Visual Thinking, Simplified',
        
        // Toolbar
        'toolbar.collapse': 'Collapse toolbar',
        'toolbar.expand': 'Expand toolbar',
        'toolbar.newMap': 'New Map',
        'toolbar.openMap': 'Open',
        'toolbar.save': 'Save',
        'toolbar.export': 'Export',
        'toolbar.import': 'Import',
        'toolbar.undo': 'Undo',
        'toolbar.redo': 'Redo',
        'toolbar.layout': 'Layout',
        'toolbar.autoLayout': 'Auto-Layout',
        'toolbar.gdrive': 'Google Drive',
        'toolbar.theme': 'Toggle Theme',
        'background.neutral': 'Neutral background',
        'background.paper': 'Warm background',
        'background.sage': 'Sage background',
        'background.slate': 'Slate blue',
        'background.dusk': 'Smoky violet',
        'background.menu': 'Background image…',
        'background.title': 'Map background image',
        'background.choose': 'Choose image…',
        'background.remove': 'Remove image',
        'background.blur': 'Blur',
        'background.opacity': 'Image opacity',
        'background.apply': 'Apply',
        'background.loading': 'Preparing image…',
        'background.error': 'Could not open this image. Try a JPEG, PNG or WebP file.',
        'toolbar.language': 'Language',
        'toolbar.shortcuts': 'Keyboard Shortcuts',
        'toolbar.ai': 'AI Assistant',
        'toolbar.fitView': 'Fit to View',
        'toolbar.centerRoot': 'Center on Root',
        'toolbar.addChild': 'Add Child Node',
        'toolbar.addSibling': 'Add Sibling Node',
        'toolbar.deleteNode': 'Delete Node',
        
        // Nodes
        'node.untitled': 'Untitled node',
        'node.rootText': 'Central Topic',
        'node.addChild': 'Add Child',
        'node.addSibling': 'Add Sibling',
        'node.edit': 'Edit Text',
        'node.delete': 'Delete',
        'node.color': 'Color',
        'node.icon': 'Icon',
        'node.notes': 'Notes',
        'node.collapse': 'Collapse',
        'node.hide': 'Collapse this node',
        'node.restoreHidden': 'Show collapsed nodes',
        'node.expand': 'Expand',
        'node.copyBranch': 'Copy Branch',
        'node.pasteBranch': 'Paste Branch',
        
        // Properties panel
        'props.title': 'Properties',
        'props.color': 'Color',
        'context.color': 'Node color',
        'color.default': 'Default color',
        'color.white': 'White',
        'color.black': 'Black',
        'color.gray': 'Gray',
        'color.rose': 'Rose',
        'color.cream': 'Cream',
        'color.mint': 'Mint',
        'color.lavender': 'Lavender',
        'color.red': 'Red',
        'color.orange': 'Orange',
        'color.yellow': 'Yellow',
        'color.lime': 'Lime',
        'color.green': 'Green',
        'color.teal': 'Teal',
        'color.cyan': 'Cyan',
        'color.blue': 'Blue',
        'color.purple': 'Purple',
        'color.magenta': 'Magenta',
        'color.pink': 'Pink',
        'color.maroon': 'Maroon',
        'color.brown': 'Brown',
        'color.olive': 'Olive',
        'color.forest': 'Dark green',
        'color.navy': 'Navy',
        'props.icon': 'Icon',
        'props.removeIcon': 'Remove icon',
        'props.notes': 'Notes',
        'props.image': 'Add image',
        'props.math': 'Insert formula',
        'props.notesPlaceholder': 'Add notes...',
        
        // Export dialog
        'export.title': 'Export Mind Map',
        'export.png': 'High-resolution image',
        'export.pdf': 'Full map on one page',
        'export.compressed': 'Editable, compressed map',
        'export.failed': 'Export failed. Check that all images and fonts loaded, then retry.',
        'export.svg': 'SVG Vector',
        'export.json': 'JSON Data',
        'export.markdown': 'Markdown',
        'export.download': 'Download',
        'export.cancel': 'Cancel',
        
        // Import
        'import.title': 'Import Mind Map',
        'import.dragDrop': 'Drag & drop a file here or click to browse',
        'import.formats': 'Supported: JSON, Markdown',
        
        // AI
        'ai.title': 'AI Mind Map Generator',
        'ai.prompt': 'Describe your mind map topic...',
        'ai.generate': 'Generate',
        'ai.expand': 'Expand This Node',
        'ai.apiKey': 'API Key',
        'ai.apiKeyPlaceholder': 'Enter your Gemini API key',
        'ai.saveKey': 'Save Key',
        'ai.noKey': 'Please enter your Gemini API key to use AI features',
        'ai.generating': 'Generating...',
        'ai.error': 'AI generation failed. Please try again.',
        
        // Shortcuts modal
        'shortcuts.title': 'Keyboard Shortcuts',
        'shortcuts.navigation': 'Navigation',
        'shortcuts.editing': 'Editing',
        'shortcuts.general': 'General',
        
        // Context menu
        'context.addChild': 'Add Child Node',
        'context.addSibling': 'Add Sibling Node',
        'context.edit': 'Edit Text',
        'context.delete': 'Delete Node',
        'context.collapse': 'Collapse Branch',
        'context.expand': 'Expand Branch',
        'context.copy': 'Copy Branch',
        'context.formulasPicture': 'Formulas are copied as: picture',
        'context.formulasLatex': 'Formulas are copied as: LaTeX',
        'toast.formulasPicture': 'From now on, formulas are copied as pictures. In Word they are equations.',
        'toast.formulasLatex': 'From now on, formulas are copied as LaTeX text.',
        'context.cut': 'Cut Branch',
        'context.paste': 'Paste Branch',
        'context.aiExpand': 'AI: Expand Ideas',
        'context.autofit': 'Auto-Fit Node Size',

        'editor.moveImage': 'Move',
        'editor.moveHint': 'Tap or click the new position in the text.',
        'bubble.name': 'Quick actions',
        'bubble.hint': 'Tap for actions · Drag to move',
        'bubble.child': 'Add child',
        'bubble.delete': 'Delete',
        'bubble.sibling': 'Add sibling',
        'bubble.copy': 'Copy (Ctrl+C)',
        'bubble.cut': 'Cut (Ctrl+X)',
        'bubble.paste': 'Paste (Ctrl+V)',
        'clipboard.copy': 'Copy',
        'clipboard.paste': 'Paste',
        'clipboard.cut': 'Cut',
        'clipboard.copied': 'Copied',
        'clipboard.cutDone': 'Cut',
        'clipboard.select': 'Select the text first.',
        'clipboard.empty': 'There is nothing to paste.',
        'clipboard.useKeys': 'The browser blocked this. Use Ctrl+C or Ctrl+X.',
        'clipboard.blocked': 'The browser did not allow reading the clipboard. Press Ctrl+V, or allow clipboard access for this page.',
        'drawing.toggle': 'Freehand drawing',
        'drawing.tools': 'Drawing tools',
        'drawing.pen': 'Pen',
        'drawing.highlighter': 'Highlighter',
        'drawing.eraser': 'Erase under the cursor',
        'drawing.pan': 'Pan drawing area',
        'drawing.fit': 'Fit all strokes',
        'drawing.zoomOut': 'Zoom out',
        'drawing.zoomIn': 'Zoom in',
        'drawing.color': 'Stroke color',
        'drawing.width': 'Stroke width',
        'drawing.exit': 'Exit drawing mode (Esc)',
        'drawing.limit': 'Drawing limit reached. Erase a stroke to keep drawing.',
        'drawing.inNode': 'Draw in node',
        'drawing.editNode': 'Edit drawing',
        'drawing.applyNode': 'Use drawing',

        // Editor
        'editor.saveNode': 'Save to Node',
        'editor.autofit': 'Auto-Fit',
        'editor.imageWidth': 'Width (px)',
        'editor.imageWidthSmaller': 'Decrease image width by 10 px',
        'editor.imageWidthLarger': 'Increase image width by 10 px',
        'editor.copyImage': 'Copy image',
        'editor.imageCopied': 'Image copied',
        'editor.imageCopyFailed': 'Could not copy the image',
        'editor.textMenu': 'Text formatting',
        'editor.copyText': 'Copy text',
        'editor.bold': 'Bold',
        'editor.italic': 'Italic',
        'editor.underline': 'Underline',
        'editor.noHighlight': 'Remove highlight',
        'editor.alignLeft': 'Align left',
        'editor.alignCenter': 'Align center',
        'editor.alignRight': 'Align right',
        
        // Toasts
        'toast.saved': 'Map saved successfully',
        'toast.savedNode': 'Saved changes to node',
        'toast.autofitNode': 'Auto-fitted node size (Auto-Fit)',
        'toast.exported': 'Map exported successfully',
        'toast.imported': 'Map imported successfully',
        'toast.deleted': 'Node deleted',
        'toast.copied': 'Branch copied',
        'toast.cutBranch': 'Select a destination node and paste to move this branch',
        'toast.cannotCutRoot': 'Cannot cut a central topic',
        'toast.pasted': 'Branch pasted',
        'toast.undone': 'Action undone',
        'toast.redone': 'Action redone',
        'toast.error': 'An error occurred',
        'toast.noSelection': 'No node selected',
        'toast.cannotDeleteRoot': 'Cannot delete root node',
        'toast.newMap': 'New map created',
        
        // GDrive
        'gdrive.title': 'Google Drive Integration',
        'gdrive.connect': 'Connect Google Drive',
        'gdrive.disconnect': 'Disconnect',
        'gdrive.save': 'Save to Drive',
        'gdrive.open': 'Open from Drive',
        'gdrive.reload': 'Refresh Drive files',
        'gdrive.noFiles': 'No Mindflow files found on Google Drive',
        'gdrive.listFailed': 'Could not refresh the Drive file list',
        'gdrive.autoSave': 'Drive auto-save',
        'gdrive.autoSaveOff': 'Off',
        'gdrive.autoSave1': '1 minute',
        'gdrive.autoSave5': '5 minutes',
        'gdrive.autoSave10': '10 minutes',
        'gdrive.autoSave15': '15 minutes',
        'gdrive.autoSave30': '30 minutes',
        'gdrive.autoSaveHint': 'Applies to maps already saved to or opened from Drive.',
        'gdrive.autoSaveFailed': 'Could not auto-save to Drive',
        'gdrive.reconnect': 'Reconnect',
        'gdrive.expired': 'Drive sync paused. Reconnect to resume.',
        'gdrive.manualExpired': 'Token expired. Use OAuth Client ID or paste a new token.',
        'gdrive.tokenHint': 'Temporary access, usually up to one hour. Use a Client ID to reconnect without pasting tokens.',
        'gdrive.copy': 'Copy',
        'gdrive.originCopied': 'Address copied',
        'gdrive.apiDisabled': 'Google Drive API is off in the project of this Client ID. Enable it, wait a few minutes and connect again.',
        'gdrive.apiOpen': 'Open the Drive API page',
        'gdrive.clientHelp': 'Use a Web application ID ending in .apps.googleusercontent.com. Never enter a client secret or file ID.',
        'gdrive.fileIdError': 'Invalid Drive file or folder ID.',
        'gdrive.setupError': 'Check the Web client, test users and Authorized JavaScript origins in Google Cloud.',
        'gdrive.permission': 'Google did not grant Drive access. Connect again and tick every Drive permission.',
        'gdrive.popup': 'Allow Google sign-in popups or open this page in your browser.',
        'gdrive.cancelled': 'The Google window closed before connecting. If Google showed an error code, look it up in the method 2 error list below.',
        'gdrive.gisError': 'Google sign-in did not load. Check your connection and reload this page.',
        'gdrive.invalidToken': 'Invalid or expired access token.',
        'gdrive.login': 'Sign in to Google and try again.',
        'gdrive.openPending': 'Connect to open the requested Drive file.',
        'gdrive.connected': 'Connected to Google Drive',
        'gdrive.clientSaved': 'Client ID saved. Select Connect to sign in.',
        'gdrive.expires': 'Estimated expiry',
        'gdrive.accountChanged': 'Drive account changed. Check the account before saving again.',
        'gdrive.clientId': 'OAuth Client ID',
        'gdrive.clientIdPlaceholder': 'Enter Google OAuth Client ID...',
        'gdrive.saveClientId': 'Save Client ID',
        'gdrive.connectedAs': 'Connected as',
        'gdrive.notConnected': 'Not connected to Google Drive',
        'gdrive.saving': 'Saving to Google Drive...',
        'gdrive.loading': 'Loading from Google Drive...',
        'gdrive.tokenPlaceholder': 'Paste Access Token...',
        'gdrive.saveToken': 'Use Token',

        // Map management
        'map.untitled': 'Untitled Map',
        'map.new': 'Create New Map',
        'map.open': 'Open Map',
        'map.delete': 'Delete Map',
        'map.deleteConfirm': 'Are you sure you want to delete this map?',
        'map.rename': 'Rename Map',
        'map.empty': 'No saved maps yet',
        
        // Status
        'status.nodes': 'nodes',
        'status.zoom': 'Zoom',
        'status.autoSaved': 'Auto-saved',
        'status.unsaved': 'Unsaved changes',
        
        // General
        'general.confirm': 'Confirm',
        'general.cancel': 'Cancel',
        'general.close': 'Close',
        'general.yes': 'Yes',
        'general.no': 'No',
        'general.ok': 'OK',
      },
      vi: {
        'insert.math-btn': 'Công thức',
        'insert.draw': 'Vẽ',
        'insert.more': 'Công cụ khác',
        'insert.image-btn': 'Chèn ảnh',
        'insert.cite': 'Trích dẫn',
        'find.title': 'Tìm trong sơ đồ (Ctrl+F)',
        'find.query': 'Tìm trong sơ đồ',
        'find.next': 'Kết quả kế tiếp',
        'find.prev': 'Kết quả trước',
        'find.close': 'Đóng',
        'cite.pick': 'Chọn node để trích dẫn',
        'cite.tint': 'Màu đánh dấu',
        'cite.none': 'Không tô sáng',
        'cite.line': 'Hiện đường nối từ nguồn',
        'cite.copy': 'Sao chép nội dung',
        'cite.cancel': 'Hủy',
        'cite.missing': 'Không tìm thấy node nguồn',
        'cite.loop': 'Không thể trích dẫn chính node này hoặc tạo vòng lặp.',
        'cite.copied': 'Đã sao chép nội dung',
        'cite.fallback': 'Bôi đen nội dung rồi nhấn Ctrl+C',
        'cite.protected': 'Hãy sửa nội dung này tại node nguồn.',
        'cite.colors': 'Hồng|Vàng|Xanh lá|Xanh dương|Tím',
        'context.citedBy': 'Xem nơi trích dẫn',
        'citedBy.title': 'Các node trích dẫn',
        'citedBy.visible': 'Node đang hiện',
        'citedBy.hidden': 'Node đang thu gọn',
        'citedBy.hiddenTag': 'Đang thu gọn',
        'citedBy.none': 'Chưa có node nào trích dẫn node này.',
        'citedBy.filtered': 'Không có node phù hợp. Hãy tích thêm ô ở trên.',
        'outline.tooLarge': 'Mỗi lần dán tối đa 2.000 dòng và 64 cấp.',
        'outline.pasted': 'Đã thêm nhánh',
        'outline.plain': 'Chỉ sao chép được văn bản. Thử Ctrl+C để giữ bảng và công thức.',
        'outline.internal': 'Đã sao chép trong MindFlow. Dùng Ctrl+C để chép sang Word.',
        'outline.read': 'Dán từ Word',
        'outline.manual': 'Chọn node và dùng Ctrl+V hoặc lệnh Dán.',
        'general.save': 'Lưu',
        'toolbar.addCentralTopic': 'Thêm node trung tâm',
        'toolbar.selectAllLines': 'Chọn mọi đường nối',
        'quick.customize': 'Tùy chỉnh bubble',
        'quick.help': 'Kéo để sắp xếp hoặc dùng các mũi tên. Các nút và vị trí, kích thước bubble được lưu cùng sơ đồ này.',
        'quick.size': 'Kích thước',
        'quick.add': 'Thêm',
        'quick.choose': 'Chọn thao tác',
        'quick.reset': 'Mặc định',
        'quick.remove': 'Bỏ nút',
        'quick.earlier': 'Chuyển lên trước',
        'quick.later': 'Chuyển ra sau',
        'quick.image': 'Ảnh',
        'quick.math': 'Công thức',
        'quick.line': 'Nối tự do',
        'quick.lines': 'Các đường nối',
        'quick.root': 'Node trung tâm',
        'rich.notes': 'Thêm / sửa ghi chú',
        'rich.editNote': 'Nháy đúp để sửa ghi chú',
        'rich.table': 'Bảng',
        'table.content': 'Nội dung node · Dán ảnh hoặc vùng ô từ Excel',
        'table.placeholder': 'Nhập chữ, dán ảnh hoặc bảng từ Excel…',
        'table.copy': 'Sao chép bảng',
        'table.copied': 'Đã sao chép bảng. Bạn có thể dán vào Excel.',
        'table.fallback': 'Đã chọn bảng. Nhấn Ctrl+C hoặc ⌘C để sao chép.',
        'table.addRow': '+ Hàng',
        'table.addCol': '+ Cột',
        'table.options': 'Tùy chọn',
        'table.deleteRow': 'Xóa hàng hiện tại',
        'table.deleteCol': 'Xóa cột hiện tại',
        'table.delete': 'Xóa bảng',
        'table.header': 'Bật/tắt hàng tiêu đề',
        'table.large': 'Hãy chọn vùng nhỏ hơn, tối đa 20.000 ô.',
        'paste.image': 'hình',
        'paste.missing': 'Không đọc được {n} hình. Hãy sao chép riêng từng hình rồi dán, hoặc chèn lại hình trong tài liệu gốc.',
        'paste.linked': '{n} hình vẫn liên kết tới tài liệu gốc và có thể mất sau này. Hãy sao chép riêng từng hình để lưu hẳn vào sơ đồ.',
        'table.move': 'Kéo nút này hoặc chạm rồi chọn vị trí trong văn bản.',
        'table.last': 'Để xóa hàng hoặc cột cuối cùng, hãy chọn Xóa bảng.',
        'rich.rows': 'Hàng',
        'rich.cols': 'Cột',
        'rich.header': 'Hàng tiêu đề',
        'rich.link': 'Liên kết',
        'rich.label': 'Chữ hiển thị',
        'rich.unlink': 'Bỏ liên kết',
        'rich.url': 'Dùng địa chỉ web bắt đầu bằng http:// hoặc https://.',
        'rich.move': 'Chạm vào vị trí mới trong văn bản.',
        // App
        'app.title': 'MindFlow',
        'app.tagline': 'Tư Duy Trực Quan, Đơn Giản Hóa',
        
        // Toolbar
        'toolbar.collapse': 'Thu gọn thanh công cụ',
        'toolbar.expand': 'Mở rộng thanh công cụ',
        'toolbar.newMap': 'Bản đồ mới',
        'toolbar.openMap': 'Mở',
        'toolbar.save': 'Lưu',
        'toolbar.export': 'Xuất file',
        'toolbar.import': 'Nhập file',
        'toolbar.undo': 'Hoàn tác',
        'toolbar.redo': 'Làm lại',
        'toolbar.layout': 'Bố cục',
        'toolbar.autoLayout': 'Sắp xếp tự động',
        'toolbar.gdrive': 'Google Drive',
        'toolbar.theme': 'Đổi giao diện',
        'background.neutral': 'Nền trung tính',
        'background.paper': 'Nền giấy ấm',
        'background.sage': 'Nền xanh xám',
        'background.slate': 'Xanh đá phiến',
        'background.dusk': 'Tím khói',
        'background.menu': 'Ảnh nền…',
        'background.title': 'Ảnh nền sơ đồ',
        'background.choose': 'Chọn ảnh…',
        'background.remove': 'Xóa ảnh nền',
        'background.blur': 'Làm mờ',
        'background.opacity': 'Độ đậm của ảnh',
        'background.apply': 'Áp dụng',
        'background.loading': 'Đang xử lý ảnh…',
        'background.error': 'Không mở được ảnh này. Hãy thử ảnh JPEG, PNG hoặc WebP.',
        'toolbar.language': 'Ngôn ngữ',
        'toolbar.shortcuts': 'Phím tắt',
        'toolbar.ai': 'Trợ lý AI',
        'toolbar.fitView': 'Vừa màn hình',
        'toolbar.centerRoot': 'Căn giữa gốc',
        'toolbar.addChild': 'Thêm nhánh con',
        'toolbar.addSibling': 'Thêm nhánh cùng cấp',
        'toolbar.deleteNode': 'Xóa nhánh',
        
        // Nodes
        'node.untitled': 'Node chưa đặt tên',
        'node.rootText': 'Chủ đề chính',
        'node.addChild': 'Thêm nhánh con',
        'node.addSibling': 'Thêm nhánh cùng cấp',
        'node.edit': 'Sửa văn bản',
        'node.delete': 'Xóa',
        'node.color': 'Màu sắc',
        'node.icon': 'Biểu tượng',
        'node.notes': 'Ghi chú',
        'node.collapse': 'Thu gọn',
        'node.hide': 'Thu gọn node này',
        'node.restoreHidden': 'Hiện các node đã thu gọn',
        'node.expand': 'Mở rộng',
        'node.copyBranch': 'Sao chép nhánh',
        'node.pasteBranch': 'Dán nhánh',
        
        // Properties panel
        'props.title': 'Thuộc tính',
        'props.color': 'Màu sắc',
        'context.color': 'Màu node',
        'color.default': 'Màu mặc định',
        'color.white': 'Trắng',
        'color.black': 'Đen',
        'color.gray': 'Xám',
        'color.rose': 'Hồng phấn',
        'color.cream': 'Kem',
        'color.mint': 'Xanh bạc hà',
        'color.lavender': 'Tím nhạt',
        'color.red': 'Đỏ',
        'color.orange': 'Cam',
        'color.yellow': 'Vàng',
        'color.lime': 'Xanh nõn chuối',
        'color.green': 'Xanh lá',
        'color.teal': 'Xanh mòng két',
        'color.cyan': 'Xanh lơ',
        'color.blue': 'Xanh dương',
        'color.purple': 'Tím',
        'color.magenta': 'Tím hồng',
        'color.pink': 'Hồng',
        'color.maroon': 'Đỏ rượu vang',
        'color.brown': 'Nâu',
        'color.olive': 'Xanh ô liu',
        'color.forest': 'Xanh lá đậm',
        'color.navy': 'Xanh navy',
        'props.icon': 'Biểu tượng',
        'props.removeIcon': 'Bỏ biểu tượng',
        'props.notes': 'Ghi chú',
        'props.image': 'Chèn ảnh',
        'props.math': 'Công thức toán',
        'props.notesPlaceholder': 'Thêm ghi chú...',
        
        // Export dialog
        'export.title': 'Xuất Bản Đồ Tư Duy',
        'export.png': 'Ảnh độ phân giải cao',
        'export.pdf': 'Toàn sơ đồ trên một trang',
        'export.compressed': 'Bản nén, có thể chỉnh sửa',
        'export.failed': 'Chưa xuất được sơ đồ. Hãy kiểm tra ảnh và phông chữ đã tải xong rồi thử lại.',
        'export.svg': 'Vector SVG',
        'export.json': 'Dữ liệu JSON',
        'export.markdown': 'Markdown',
        'export.download': 'Tải xuống',
        'export.cancel': 'Hủy',
        
        // Import
        'import.title': 'Nhập Bản Đồ Tư Duy',
        'import.dragDrop': 'Kéo thả file vào đây hoặc nhấn để chọn',
        'import.formats': 'Hỗ trợ: JSON, Markdown',
        
        // AI
        'ai.title': 'Tạo Bản Đồ Bằng AI',
        'ai.prompt': 'Mô tả chủ đề bản đồ tư duy...',
        'ai.generate': 'Tạo',
        'ai.expand': 'Mở rộng nhánh này',
        'ai.apiKey': 'Khóa API',
        'ai.apiKeyPlaceholder': 'Nhập khóa API Gemini của bạn',
        'ai.saveKey': 'Lưu khóa',
        'ai.noKey': 'Vui lòng nhập khóa API Gemini để sử dụng tính năng AI',
        'ai.generating': 'Đang tạo...',
        'ai.error': 'Tạo bằng AI thất bại. Vui lòng thử lại.',
        
        // Shortcuts modal
        'shortcuts.title': 'Phím Tắt',
        'shortcuts.navigation': 'Di chuyển',
        'shortcuts.editing': 'Chỉnh sửa',
        'shortcuts.general': 'Chung',
        
        // Context menu
        'context.addChild': 'Thêm nhánh con',
        'context.addSibling': 'Thêm nhánh cùng cấp',
        'context.edit': 'Sửa văn bản',
        'context.delete': 'Xóa nhánh',
        'context.collapse': 'Thu gọn nhánh',
        'context.expand': 'Mở rộng nhánh',
        'context.copy': 'Sao chép nhánh',
        'context.formulasPicture': 'Công thức khi sao chép: hình',
        'context.formulasLatex': 'Công thức khi sao chép: LaTeX',
        'toast.formulasPicture': 'Từ giờ công thức được chép thành hình. Trong Word là công thức sửa được.',
        'toast.formulasLatex': 'Từ giờ công thức được chép thành chữ LaTeX.',
        'context.cut': 'Cắt nhánh',
        'context.paste': 'Dán nhánh',
        'context.aiExpand': 'AI: Mở rộng ý tưởng',
        'context.autofit': 'Auto-Fit Kích Thước Node',

        'editor.moveImage': 'Di chuyển',
        'editor.moveHint': 'Chạm hoặc bấm vào vị trí mới trong văn bản.',
        'bubble.name': 'Thao tác nhanh',
        'bubble.hint': 'Chạm để mở hoặc đóng · Kéo để di chuyển',
        'bubble.child': 'Thêm con',
        'bubble.delete': 'Xóa',
        'bubble.sibling': 'Thêm cùng cấp',
        'bubble.copy': 'Sao chép (Ctrl+C)',
        'bubble.cut': 'Cắt (Ctrl+X)',
        'bubble.paste': 'Dán (Ctrl+V)',
        'clipboard.copy': 'Sao chép',
        'clipboard.paste': 'Dán',
        'clipboard.cut': 'Cắt',
        'clipboard.copied': 'Đã sao chép',
        'clipboard.cutDone': 'Đã cắt',
        'clipboard.select': 'Hãy bôi đen phần chữ trước.',
        'clipboard.empty': 'Không có nội dung để dán.',
        'clipboard.useKeys': 'Trình duyệt đã chặn thao tác này. Hãy dùng Ctrl+C hoặc Ctrl+X.',
        'clipboard.blocked': 'Trình duyệt chưa cho đọc clipboard. Hãy bấm Ctrl+V, hoặc cho phép trang này truy cập clipboard.',
        'drawing.toggle': 'Vẽ tay',
        'drawing.tools': 'Công cụ vẽ',
        'drawing.pen': 'Bút vẽ',
        'drawing.highlighter': 'Bút tô sáng',
        'drawing.eraser': 'Tẩy vùng chạm',
        'drawing.pan': 'Di chuyển vùng vẽ',
        'drawing.fit': 'Xem toàn bộ nét vẽ',
        'drawing.zoomOut': 'Thu nhỏ',
        'drawing.zoomIn': 'Phóng to',
        'drawing.color': 'Màu nét vẽ',
        'drawing.width': 'Độ dày nét vẽ',
        'drawing.exit': 'Thoát chế độ vẽ (Esc)',
        'drawing.limit': 'Đã đạt giới hạn nét vẽ. Hãy tẩy bớt nét để vẽ tiếp.',
        'drawing.inNode': 'Vẽ trong node',
        'drawing.editNode': 'Sửa nét vẽ',
        'drawing.applyNode': 'Dùng nét vẽ',

        // Editor
        'editor.saveNode': 'Lưu vào Node',
        'editor.autofit': 'Auto-Fit',
        'editor.imageWidth': 'Rộng (px)',
        'editor.imageWidthSmaller': 'Giảm độ rộng ảnh 10 px',
        'editor.imageWidthLarger': 'Tăng độ rộng ảnh 10 px',
        'editor.copyImage': 'Sao chép ảnh',
        'editor.imageCopied': 'Đã sao chép ảnh',
        'editor.imageCopyFailed': 'Không thể sao chép ảnh',
        'editor.textMenu': 'Định dạng văn bản',
        'editor.copyText': 'Sao chép',
        'editor.bold': 'In đậm',
        'editor.italic': 'In nghiêng',
        'editor.underline': 'Gạch chân',
        'editor.noHighlight': 'Bỏ tô sáng',
        'editor.alignLeft': 'Căn trái',
        'editor.alignCenter': 'Căn giữa',
        'editor.alignRight': 'Căn phải',
        
        // Toasts
        'toast.saved': 'Đã lưu bản đồ',
        'toast.savedNode': 'Đã lưu thay đổi vào Node',
        'toast.autofitNode': 'Đã tự động căn chỉnh kích thước node (Auto-Fit)',
        'toast.exported': 'Đã xuất bản đồ',
        'toast.imported': 'Đã nhập bản đồ',
        'toast.deleted': 'Đã xóa nhánh',
        'toast.copied': 'Đã sao chép nhánh',
        'toast.cutBranch': 'Chọn node đích rồi bấm Dán để di chuyển nhánh',
        'toast.cannotCutRoot': 'Không thể cắt chủ đề trung tâm',
        'toast.pasted': 'Đã dán nhánh',
        'toast.undone': 'Đã hoàn tác',
        'toast.redone': 'Đã làm lại',
        'toast.error': 'Đã xảy ra lỗi',
        'toast.noSelection': 'Chưa chọn nhánh nào',
        'toast.cannotDeleteRoot': 'Không thể xóa nhánh gốc',
        'toast.newMap': 'Đã tạo sơ đồ mới',
        
        // GDrive
        'gdrive.title': 'Tích Hợp Google Drive',
        'gdrive.connect': 'Kết nối Google Drive',
        'gdrive.disconnect': 'Ngắt kết nối',
        'gdrive.save': 'Lưu lên Google Drive',
        'gdrive.open': 'Mở từ Google Drive',
        'gdrive.reload': 'Tải lại danh sách tệp Drive',
        'gdrive.noFiles': 'Không tìm thấy tệp Mindflow trên Google Drive',
        'gdrive.listFailed': 'Không thể tải lại danh sách tệp Drive',
        'gdrive.autoSave': 'Tự lưu lên Google Drive',
        'gdrive.autoSaveOff': 'Tắt',
        'gdrive.autoSave1': '1 phút',
        'gdrive.autoSave5': '5 phút',
        'gdrive.autoSave10': '10 phút',
        'gdrive.autoSave15': '15 phút',
        'gdrive.autoSave30': '30 phút',
        'gdrive.autoSaveHint': 'Áp dụng cho sơ đồ đã lưu lên hoặc mở từ Drive.',
        'gdrive.autoSaveFailed': 'Không thể tự lưu lên Drive',
        'gdrive.reconnect': 'Kết nối lại',
        'gdrive.expired': 'Đồng bộ Drive tạm dừng. Hãy kết nối lại để tiếp tục.',
        'gdrive.manualExpired': 'Token hết hạn. Dùng OAuth Client ID hoặc dán token mới.',
        'gdrive.tokenHint': 'Token tạm thời, thường tối đa một giờ. Dùng Client ID để kết nối lại mà không cần dán token mới.',
        'gdrive.copy': 'Sao chép',
        'gdrive.originCopied': 'Đã sao chép địa chỉ',
        'gdrive.apiDisabled': 'Dự án của Client ID này chưa bật Google Drive API. Hãy bật, đợi vài phút rồi kết nối lại.',
        'gdrive.apiOpen': 'Mở trang Drive API',
        'gdrive.clientHelp': 'Nhập Client ID loại Web application, đuôi .apps.googleusercontent.com. Không nhập Client Secret hoặc ID tệp.',
        'gdrive.fileIdError': 'ID tệp hoặc thư mục Drive không hợp lệ.',
        'gdrive.setupError': 'Kiểm tra Client ID loại Web, tài khoản thử nghiệm và Authorized JavaScript origins trong Google Cloud.',
        'gdrive.permission': 'Google chưa cấp quyền Drive. Kết nối lại và đánh dấu tất cả ô quyền Drive.',
        'gdrive.popup': 'Cho phép cửa sổ đăng nhập Google hoặc mở trang bằng trình duyệt.',
        'gdrive.cancelled': 'Cửa sổ Google đã đóng trước khi kết nối xong. Nếu Google hiện mã lỗi, xem mục báo lỗi của cách 2 bên dưới.',
        'gdrive.gisError': 'Không tải được đăng nhập Google. Kiểm tra kết nối rồi tải lại trang.',
        'gdrive.invalidToken': 'Access Token không hợp lệ hoặc đã hết hạn.',
        'gdrive.login': 'Vui lòng đăng nhập Google rồi thử lại.',
        'gdrive.openPending': 'Kết nối để mở tệp được yêu cầu từ Drive.',
        'gdrive.connected': 'Đã kết nối Google Drive',
        'gdrive.clientSaved': 'Đã lưu Client ID. Bấm Kết nối để đăng nhập.',
        'gdrive.expires': 'Dự kiến hết hạn lúc',
        'gdrive.accountChanged': 'Tài khoản Drive đã thay đổi. Kiểm tra tài khoản trước khi lưu lại.',
        'gdrive.clientId': 'Mã Client ID OAuth',
        'gdrive.clientIdPlaceholder': 'Nhập mã Google OAuth Client ID...',
        'gdrive.saveClientId': 'Lưu Client ID',
        'gdrive.connectedAs': 'Đã kết nối với',
        'gdrive.notConnected': 'Chưa kết nối Google Drive',
        'gdrive.saving': 'Đang lưu lên Google Drive...',
        'gdrive.loading': 'Đang tải từ Google Drive...',
        'gdrive.tokenPlaceholder': 'Dán Access Token...',
        'gdrive.saveToken': 'Dùng Token',

        // Map management
        'map.untitled': 'Bản đồ chưa đặt tên',
        'map.new': 'Tạo bản đồ mới',
        'map.open': 'Mở bản đồ',
        'map.delete': 'Xóa bản đồ',
        'map.deleteConfirm': 'Bạn có chắc muốn xóa bản đồ này?',
        'map.rename': 'Đổi tên bản đồ',
        'map.empty': 'Chưa có bản đồ nào',
        
        // Status
        'status.nodes': 'nhánh',
        'status.zoom': 'Phóng to',
        'status.autoSaved': 'Đã tự động lưu',
        'status.unsaved': 'Chưa lưu',
        
        // General
        'general.confirm': 'Xác nhận',
        'general.cancel': 'Hủy',
        'general.close': 'Đóng',
        'general.yes': 'Có',
        'general.no': 'Không',
        'general.ok': 'OK',
      }
    };
  }

  /**
   * Initialize from saved preference.
   */
  init() {
    try {
      const saved = localStorage.getItem('mindflow_lang');
      if (saved && this.translations[saved]) {
        this.currentLang = saved;
      }
    } catch (error) {
      console.error('Could not access localStorage:', error);
    }
    this.updateDOM();
  }

  /**
   * Get translation for a key.
   * @param {string} key - Translation key.
   * @returns {string} Translated text.
   */
  t(key) {
    return this.translations[this.currentLang]?.[key] 
      || this.translations['en']?.[key] 
      || key;
  }

  /**
   * Toggle between en and vi.
   */
  toggle() {
    this.currentLang = this.currentLang === 'en' ? 'vi' : 'en';
    try {
      localStorage.setItem('mindflow_lang', this.currentLang);
    } catch (e) {
      // Ignore
    }
    this.updateDOM();
    this.notify();
  }

  /**
   * Set specific language.
   * @param {string} lang - Language code.
   */
  setLang(lang) {
    if (this.translations[lang]) {
      this.currentLang = lang;
      try {
        localStorage.setItem('mindflow_lang', lang);
      } catch (e) {
        // Ignore
      }
      this.updateDOM();
      this.notify();
    }
  }

  /**
   * Update all DOM elements with data-i18n attributes.
   */
  updateDOM() {
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      el.textContent = this.t(key);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const key = el.getAttribute('data-i18n-placeholder');
      el.placeholder = this.t(key);
    });
    document.querySelectorAll('[data-i18n-title]').forEach(el => {
      const key = el.getAttribute('data-i18n-title');
      el.title = this.t(key);
    });
    document.querySelectorAll('[data-i18n-aria-label]').forEach(el => {
      const key = el.getAttribute('data-i18n-aria-label');
      el.setAttribute('aria-label', this.t(key));
    });
  }

  /**
   * Get current language.
   * @returns {string}
   */
  getLang() { 
    return this.currentLang; 
  }
  
  /**
   * Register listener for language changes.
   * @param {Function} callback 
   */
  onChange(callback) { 
    this.listeners.push(callback); 
  }
  
  /**
   * Notify listeners.
   */
  notify() { 
    this.listeners.forEach(cb => cb(this.currentLang)); 
  }
}
