/* EPUB / Kindle / PDF / 文本阅读器：离线打开、目录、排版、进度与阅读位置 */
(function () {
    'use strict';

    var STORAGE = {
        theme: 'epub-reader-theme',
        fontSize: 'epub-reader-font-size',
        serif: 'epub-reader-serif',
        progress: 'epub-reader-progress'
    };
    var FONT_MIN = 14;
    var FONT_MAX = 26;
    var FONT_DEFAULT = 17;
    var EXACT_LOCATION_MAX_BYTES = 16 * 1024 * 1024;
    var EXACT_LOCATION_MAX_SPINE = 350;
    var PROGRESS_STORE_VERSION = 2;
    var PROGRESS_BOOK_LIMIT = 20;
    var SERIF_STACK = "'Source Han Serif SC', 'Noto Serif CJK SC', 'Noto Serif SC', 'Songti SC', 'STSong', 'SimSun', serif";
    var SANS_STACK = "'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', 'Source Han Sans SC', 'Noto Sans CJK SC', 'Hiragino Sans GB', 'SimHei', sans-serif";
    var BOOK_THEMES = {
        light: {
            body: { color: '#322c26 !important', background: '#fffdf8 !important', 'line-height': '1.8 !important' },
            a: { color: '#9a5d43 !important' },
            img: { 'box-shadow': 'none !important' }
        },
        dark: {
            body: { color: '#e7e0d5 !important', background: '#191816 !important', 'line-height': '1.8 !important' },
            a: { color: '#d89a76 !important' },
            img: { 'box-shadow': 'none !important' }
        }
    };

    function readSetting(key) {
        try { return localStorage.getItem(key); } catch (e) { return null; }
    }

    function writeSetting(key, value) {
        try { localStorage.setItem(key, value); } catch (e) { /* 无痕或受限环境 */ }
    }

    function normalizedPath(path) {
        var clean = String(path || '').split('#')[0].split('?')[0].replace(/^\/+/, '');
        try { return decodeURIComponent(clean); } catch (e) { return clean; }
    }

    // 内容指纹用于识别书籍；Web Crypto 不可用时仍可在 file:// 下工作。
    async function fingerprint(buffer) {
        if (window.crypto && window.crypto.subtle && window.crypto.subtle.digest) {
            try {
                var digest = await window.crypto.subtle.digest('SHA-256', buffer);
                return 'sha256:' + Array.from(new Uint8Array(digest), function (byte) {
                    return byte.toString(16).padStart(2, '0');
                }).join('');
            } catch (e) { /* 回退到本地双哈希 */ }
        }
        var bytes = new Uint8Array(buffer);
        var h1 = 2166136261;
        var h2 = 0x9e3779b9;
        for (var i = 0; i < bytes.length; i++) {
            h1 = Math.imul(h1 ^ bytes[i], 16777619);
            h2 = Math.imul(h2 ^ bytes[i], 2246822519);
        }
        return 'hash32x2:' + (h1 >>> 0).toString(16).padStart(8, '0') +
            (h2 >>> 0).toString(16).padStart(8, '0') + ':' + bytes.length;
    }

    // 复用 epub.js 已解析的 ZIP 目录大小，按章节内容量而非章节数估算进度。
    function spineWeights(book) {
        var items = book.spine && book.spine.items ? book.spine.items : [];
        var files = book.archive && book.archive.zip && book.archive.zip.files;
        var base = book.path;
        var weights = items.map(function (item) {
            if (!files || !base || !item.href) return 0;
            var rawPath = String(base.resolve(item.href)).split('#')[0].split('?')[0].replace(/^\/+/, '');
            var path = normalizedPath(rawPath);
            var entry = files[path] || files[rawPath] || files[normalizedPath(item.href)];
            var size = entry && entry._data && Number(entry._data.uncompressedSize);
            return isFinite(size) && size > 0 ? size : 0;
        });
        var known = weights.filter(function (weight) { return weight > 0; }).sort(function (a, b) { return a - b; });
        var fallback = known.length ? known[Math.floor(known.length / 2)] : 1;
        return weights.map(function (weight) { return weight || fallback; });
    }

    class EpubReader {
        constructor() {
            this.book = null;
            this.rendition = null;
            this.currentStage = null;
            this.pendingCandidate = null;
            this.loadToken = 0;
            this.locationsTimer = null;
            this.locationsReady = false;
            this.spineWeights = [];
            this.bookKey = null;
            this.bookTitle = '';
            this.lastLocation = null;
            this.navigating = false;
            this.touchStartX = null;
            this.fontSize = this.loadFontSize();
            this.serif = readSetting(STORAGE.serif) !== '0';

            this.initElements();
            this.initTheme();
            this.bindEvents();
            this.updateFontUI();
            this.setBookReady(false);
            this.hideLoading();
            this.setProgress(null);
        }

        initElements() {
            var ids = {
                fileInput: 'file-input', openFileBtn: 'open-file', toggleTocBtn: 'toggle-toc',
                tocPanel: 'toc-panel', tocMask: 'toc-mask', tocList: 'toc-list', viewer: 'viewer',
                emptyState: 'empty-state', loading: 'loading', loadingText: 'loading-text',
                prevPageBtn: 'prev-page', nextPageBtn: 'next-page', progressFill: 'progress-fill',
                progressText: 'progress-text', bookTitle: 'book-title', themeToggle: 'theme-toggle',
                fontDecrease: 'font-decrease', fontIncrease: 'font-increase',
                fontSizeLabel: 'font-size-label', fontFamilyToggle: 'font-family-toggle',
                dropOverlay: 'drop-overlay'
            };
            this.elements = {};
            Object.keys(ids).forEach(function (key) {
                this.elements[key] = document.getElementById(ids[key]);
            }, this);
            [this.elements.openFileBtn, this.elements.toggleTocBtn, this.elements.fontDecrease,
                this.elements.fontIncrease, this.elements.fontFamilyToggle, this.elements.themeToggle,
                this.elements.prevPageBtn, this.elements.nextPageBtn].forEach(function (button) {
                button.setAttribute('type', 'button');
            });
            this.elements.toggleTocBtn.setAttribute('aria-controls', 'toc-panel');
            this.elements.progressFill.setAttribute('role', 'progressbar');
            this.elements.progressFill.setAttribute('aria-label', '阅读进度');
            this.elements.progressFill.setAttribute('aria-valuemin', '0');
            this.elements.progressFill.setAttribute('aria-valuemax', '100');
            this.elements.loading.setAttribute('role', 'status');
            this.elements.loading.setAttribute('aria-live', 'polite');
        }

        initTheme() {
            var saved = readSetting(STORAGE.theme);
            this.theme = saved === 'dark' || saved === 'light' ? saved :
                (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
            this.applyTheme();
        }

        applyTheme() {
            document.documentElement.setAttribute('data-theme', this.theme);
            this.elements.themeToggle.textContent = this.theme === 'dark' ? '🌙' : '☀️';
            this.elements.themeToggle.setAttribute('aria-label', this.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题');
            this.elements.themeToggle.setAttribute('aria-pressed', this.theme === 'dark' ? 'true' : 'false');
            if (this.rendition) {
                this.rendition.themes.select(this.theme);
                this.applyBookThemeToContents(this.rendition);
            }
        }

        toggleTheme() {
            this.theme = this.theme === 'dark' ? 'light' : 'dark';
            writeSetting(STORAGE.theme, this.theme);
            this.applyTheme();
        }

        loadFontSize() {
            var size = parseInt(readSetting(STORAGE.fontSize), 10);
            return isNaN(size) ? FONT_DEFAULT : Math.min(FONT_MAX, Math.max(FONT_MIN, size));
        }

        fontStack() { return this.serif ? SERIF_STACK : SANS_STACK; }

        updateFontUI() {
            this.elements.fontSizeLabel.textContent = this.fontSize;
            var fixed = !!(this.book && this.book.isPdf);
            this.elements.fontDecrease.disabled = fixed || this.fontSize <= FONT_MIN;
            this.elements.fontIncrease.disabled = fixed || this.fontSize >= FONT_MAX;
            this.elements.fontDecrease.title = fixed ? 'PDF 保留原始版式' : '减小字号';
            this.elements.fontIncrease.title = fixed ? 'PDF 保留原始版式' : '增大字号';
            this.elements.fontFamilyToggle.disabled = fixed;
            this.elements.fontFamilyToggle.textContent = this.serif ? '宋体' : '黑体';
            this.elements.fontFamilyToggle.title = this.serif ? '当前：宋体风格，点击切换黑体' : '当前：黑体风格，点击切换宋体';
            this.elements.fontFamilyToggle.setAttribute('aria-label', this.elements.fontFamilyToggle.title);
        }

        changeFontSize(delta) {
            this.fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, this.fontSize + delta));
            writeSetting(STORAGE.fontSize, String(this.fontSize));
            this.updateFontUI();
            if (this.rendition) this.rendition.themes.fontSize(this.fontSize + 'px');
        }

        toggleSerif() {
            this.serif = !this.serif;
            writeSetting(STORAGE.serif, this.serif ? '1' : '0');
            this.updateFontUI();
            if (this.rendition) this.applyReadingPrefs(this.rendition);
        }

        applyReadingPrefs(rendition) {
            rendition.themes.fontSize(this.fontSize + 'px');
            rendition.themes.font(this.fontStack());
            this.applyBookThemeToContents(rendition);
            this.applyBookTypographyToContents(rendition);
        }

        applyBookThemeToContents(rendition) {
            var dark = this.theme === 'dark';
            var foreground = dark ? '#e7e0d5' : '#322c26';
            var background = dark ? '#191816' : '#fffdf8';
            var link = dark ? '#d89a76' : '#9a5d43';
            var selection = dark ? 'rgba(10, 132, 255, 0.38)' : 'rgba(0, 113, 227, 0.22)';
            var contents = rendition.getContents ? rendition.getContents() : [];
            contents.forEach(function (content) {
                var doc = content && content.document;
                if (!doc || !doc.head) return;
                var old = doc.getElementById('epub-reader-theme-override');
                if (old) old.remove();
                var style = doc.createElement('style');
                style.id = 'epub-reader-theme-override';
                style.setAttribute('data-reader-theme', dark ? 'dark' : 'light');
                style.textContent = 'html, body { color: ' + foreground + ' !important; background: ' + background +
                    ' !important; background-color: ' + background + ' !important; }' +
                    'a { color: ' + link + ' !important; } ::selection { background: ' + selection + '; }';
                doc.head.appendChild(style);
            });
        }

        applyBookTypographyToContents(rendition) {
            var stack = this.fontStack();
            var mode = this.serif ? 'serif' : 'sans';
            var contents = rendition.getContents ? rendition.getContents() : [];
            contents.forEach(function (content) {
                var doc = content && content.document;
                if (!doc || !doc.head) return;
                var old = doc.getElementById('epub-reader-font-override');
                if (old) old.remove();
                var style = doc.createElement('style');
                style.id = 'epub-reader-font-override';
                style.setAttribute('data-reader-font', mode);
                style.textContent = 'html, body, p, div, span, li, blockquote, h1, h2, h3, h4, h5, h6, a, td, th, figcaption {' +
                    'font-family: ' + stack + ' !important; }' +
                    'body { text-rendering: optimizeLegibility; -webkit-font-smoothing: antialiased; }' +
                    'code, pre, kbd, samp { font-family: ui-monospace, SFMono-Regular, Consolas, monospace !important; }';
                doc.head.appendChild(style);
            });
        }

        bindEvents() {
            var self = this;
            var el = this.elements;
            el.openFileBtn.addEventListener('click', function () { el.fileInput.click(); });
            el.fileInput.addEventListener('change', function (event) {
                var file = event.target.files[0];
                if (file) self.loadBook(file);
                el.fileInput.value = '';
            });
            el.toggleTocBtn.addEventListener('click', function () { self.toggleToc(); });
            el.tocMask.addEventListener('click', function () { self.closeToc(); });
            el.prevPageBtn.addEventListener('click', function () { self.prev(); });
            el.nextPageBtn.addEventListener('click', function () { self.next(); });
            el.themeToggle.addEventListener('click', function () { self.toggleTheme(); });
            el.fontDecrease.addEventListener('click', function () { self.changeFontSize(-1); });
            el.fontIncrease.addEventListener('click', function () { self.changeFontSize(1); });
            el.fontFamilyToggle.addEventListener('click', function () { self.toggleSerif(); });
            document.addEventListener('keydown', function (event) { self.handleKeydown(event); });

            var dragDepth = 0;
            window.addEventListener('dragenter', function (event) {
                event.preventDefault();
                dragDepth++;
                el.dropOverlay.classList.add('visible');
            });
            window.addEventListener('dragover', function (event) { event.preventDefault(); });
            window.addEventListener('dragleave', function (event) {
                event.preventDefault();
                if (--dragDepth <= 0) {
                    dragDepth = 0;
                    el.dropOverlay.classList.remove('visible');
                }
            });
            window.addEventListener('drop', function (event) {
                event.preventDefault();
                dragDepth = 0;
                el.dropOverlay.classList.remove('visible');
                var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
                if (file) self.loadBook(file);
            });
        }

        handleKeydown(event) {
            var target = event.target;
            var tag = target && target.tagName || '';
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target && target.isContentEditable) return;
            if (event.key === 'Escape') { this.closeToc(); return; }
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                if (!this.rendition) return;
                event.preventDefault();
                if (event.key === 'ArrowLeft') this.prev(); else this.next();
            } else if ((event.key === 't' || event.key === 'T') && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.preventDefault();
                this.toggleTheme();
            }
        }

        setBookReady(ready) {
            this.elements.toggleTocBtn.disabled = !ready;
            if (!ready) {
                this.elements.prevPageBtn.disabled = true;
                this.elements.nextPageBtn.disabled = true;
                this.closeToc();
            }
        }

        toggleToc() {
            if (this.elements.toggleTocBtn.disabled) return;
            var open = this.elements.tocPanel.classList.toggle('open');
            this.elements.tocMask.classList.toggle('visible', open);
            this.elements.toggleTocBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
            this.elements.tocPanel.setAttribute('aria-hidden', open ? 'false' : 'true');
        }

        closeToc() {
            this.elements.tocPanel.classList.remove('open');
            this.elements.tocMask.classList.remove('visible');
            this.elements.toggleTocBtn.setAttribute('aria-expanded', 'false');
            this.elements.tocPanel.setAttribute('aria-hidden', 'true');
        }

        disposeCandidate(candidate) {
            if (!candidate || candidate.disposed) return;
            candidate.disposed = true;
            if (candidate.rendition) {
                try { candidate.rendition.destroy(); } catch (e) { console.warn('渲染器清理失败:', e); }
            }
            if (candidate.book && typeof candidate.book.destroy === 'function') {
                try { candidate.book.destroy(); } catch (e) { console.warn('书籍资源清理失败:', e); }
            }
            if (candidate.stage) candidate.stage.remove();
        }

        async loadBook(file) {
            if (!file || !/\.(epub|mobi|azw3|txt|pdf|md|markdown)$/i.test(file.name)) {
                this.toast('请选择 EPUB、MOBI、AZW3、TXT、PDF 或 Markdown 文件');
                return;
            }
            var isMobi = /\.(mobi|azw3)$/i.test(file.name);
            var isText = /\.(txt|md|markdown)$/i.test(file.name);
            var isMarkdown = /\.(md|markdown)$/i.test(file.name);
            var isPdf = /\.pdf$/i.test(file.name);
            var token = ++this.loadToken;
            this.disposeCandidate(this.pendingCandidate);
            this.pendingCandidate = null;
            var candidate = { book: null, rendition: null, stage: null, lastLocation: null };
            this.pendingCandidate = candidate;
            this.showLoading('正在加载《' + file.name.replace(/\.(epub|mobi|azw3|txt|pdf|md|markdown)$/i, '') + '》…');

            try {
                var buffer = await file.arrayBuffer();
                if (token !== this.loadToken) return;
                var key = await fingerprint(buffer);
                if (token !== this.loadToken) return;
                candidate.stage = document.createElement('div');
                candidate.stage.className = 'viewer-stage viewer-stage--pending';
                this.elements.viewer.appendChild(candidate.stage);
                if (isMobi) {
                    candidate.rendition = await window.createMobiRendition(candidate.stage, file);
                    candidate.book = candidate.rendition.book;
                } else if (isText) {
                    candidate.rendition = window.createTextRendition(candidate.stage, file, buffer, isMarkdown);
                    candidate.book = candidate.rendition.book;
                } else if (isPdf) {
                    candidate.rendition = await window.createPdfRendition(candidate.stage, file, buffer);
                    candidate.book = candidate.rendition.book;
                } else {
                    candidate.book = ePub(buffer);
                    await candidate.book.opened;
                    if (token !== this.loadToken) return;
                    candidate.rendition = candidate.book.renderTo(candidate.stage, {
                        width: '100%', height: '100%', flow: 'paginated', spread: 'none', minSpreadWidth: 10000
                    });
                }
                if (token !== this.loadToken) return;

                var meta = candidate.book.packaging && candidate.book.packaging.metadata || {};
                candidate.title = meta.title ? String(meta.title).trim() : file.name.replace(/\.(epub|mobi|azw3|txt|pdf|md|markdown)$/i, '');
                candidate.key = key;
                candidate.weights = spineWeights(candidate.book);
                candidate.saved = this.getSavedProgress(key);

                candidate.rendition.themes.register('light', BOOK_THEMES.light);
                candidate.rendition.themes.register('dark', BOOK_THEMES.dark);
                candidate.rendition.themes.select(this.theme);
                this.applyReadingPrefs(candidate.rendition);
                this.bindRenditionEvents(candidate);

                if (candidate.saved && candidate.saved.cfi) {
                    try {
                        await candidate.rendition.display(candidate.saved.cfi);
                        candidate.restored = true;
                    } catch (restoreError) {
                        if (token !== this.loadToken) return;
                        console.warn('旧进度已失效，将从头开始:', restoreError);
                        this.removeSavedProgress(key);
                        candidate.saved = null;
                        await candidate.rendition.display();
                    }
                } else {
                    await candidate.rendition.display();
                }
                if (token !== this.loadToken) return;
                this.commitCandidate(candidate, file, token);
            } catch (error) {
                if (token !== this.loadToken) return;
                console.error('加载书籍失败:', error);
                this.hideLoading();
                var reason = error && (error.message || error.toString()) || '文件可能已损坏或不是有效的电子书';
                if (!this.book) this.showEmptyState('😕', '书籍加载失败', reason, true);
                this.toast('书籍加载失败：' + reason);
            } finally {
                if (this.pendingCandidate === candidate) this.pendingCandidate = null;
                if (this.book !== candidate.book) this.disposeCandidate(candidate);
            }
        }

        commitCandidate(candidate, file, token) {
            var previous = { book: this.book, rendition: this.rendition, stage: this.currentStage };
            if (this.locationsTimer) {
                clearTimeout(this.locationsTimer);
                this.locationsTimer = null;
            }
            this.book = candidate.book;
            this.updateFontUI();
            this.rendition = candidate.rendition;
            this.currentStage = candidate.stage;
            this.bookKey = candidate.key;
            this.bookTitle = candidate.title;
            this.spineWeights = candidate.weights;
            this.locationsReady = false;
            this.lastLocation = null;
            this.navigating = false;
            this.elements.prevPageBtn.disabled = true;
            this.elements.nextPageBtn.disabled = true;
            this.elements.bookTitle.textContent = candidate.title;
            this.elements.bookTitle.title = candidate.title;
            document.title = candidate.title + ' · 电子书阅读器';
            candidate.stage.classList.remove('viewer-stage--pending');
            this.disposeCandidate(previous);
            this.rendition.themes.select(this.theme);
            this.applyReadingPrefs(this.rendition);
            this.hideLoading();
            this.elements.emptyState.classList.add('hidden');
            this.renderTOC();
            this.setBookReady(true);
            if (candidate.lastLocation) this.handleRelocation(candidate.lastLocation);
            else this.setProgress(candidate.saved && candidate.saved.percent, true);
            this.scheduleLocationGeneration(this.book, file, token);
            if (candidate.restored) {
                var progress = this.lastLocation && this.calculateProgress(this.lastLocation);
                this.toast(progress ? '已恢复到上次的 ' + Math.round(progress.percent) + '%' : '已恢复上次阅读位置');
            }
        }

        bindRenditionEvents(candidate) {
            var self = this;
            var rendition = candidate.rendition;
            rendition.on('relocated', function (location) {
                candidate.lastLocation = location;
                if (self.rendition === rendition) self.handleRelocation(location);
            });
            rendition.on('rendered', function () {
                if (self.rendition === rendition || self.pendingCandidate === candidate) self.applyReadingPrefs(rendition);
            });
            rendition.on('keydown', function (event) {
                if (self.rendition === rendition) self.handleKeydown(event);
            });
            rendition.on('click', function (event) {
                if (self.rendition !== rendition) return;
                try {
                    if (event.target && event.target.closest && event.target.closest('a')) return;
                } catch (e) { /* 忽略跨文档异常 */ }
                var width = self.elements.viewer.getBoundingClientRect().width;
                if (event.clientX < width * 0.18) self.prev();
                else if (event.clientX > width * 0.82) self.next();
            });
            rendition.on('touchstart', function (event) {
                if (self.rendition !== rendition) return;
                self.touchStartX = event.changedTouches && event.changedTouches[0]
                    ? event.changedTouches[0].clientX : null;
            });
            rendition.on('touchend', function (event) {
                if (self.rendition !== rendition || self.touchStartX === null || !event.changedTouches || !event.changedTouches[0]) return;
                var dx = event.changedTouches[0].clientX - self.touchStartX;
                self.touchStartX = null;
                if (Math.abs(dx) > 50) {
                    if (dx < 0) self.next(); else self.prev();
                }
            });
        }

        handleRelocation(location) {
            this.navigating = false;
            this.lastLocation = location;
            this.updateProgress(location);
            this.saveProgress(location);
            this.highlightToc(location.tocHref || location.start && location.start.href);
            this.elements.prevPageBtn.disabled = !!location.atStart;
            this.elements.nextPageBtn.disabled = !!location.atEnd;
        }

        navigate(direction) {
            if (!this.rendition || this.navigating) return;
            var rendition = this.rendition;
            var self = this;
            this.navigating = true;
            Promise.resolve(rendition[direction]()).catch(function (error) {
                if (self.rendition === rendition) console.warn('翻页失败:', error);
            }).then(function () {
                if (self.rendition === rendition) self.navigating = false;
            });
        }

        prev() { this.navigate('prev'); }
        next() { this.navigate('next'); }

        renderTOC() {
            var list = this.elements.tocList;
            list.innerHTML = '';
            var toc = this.book.navigation && this.book.navigation.toc || [];
            if (!toc.length) {
                list.innerHTML = '<li class="toc-empty">本书没有目录</li>';
                return;
            }
            for (var i = 0; i < toc.length; i++) this.appendTocItem(list, toc[i], 0);
            if (this.lastLocation) this.highlightToc(this.lastLocation.start && this.lastLocation.start.href);
        }

        appendTocItem(parent, item, depth) {
            var self = this;
            var li = document.createElement('li');
            var link = document.createElement('a');
            link.href = '#';
            link.className = 'toc-link';
            link.style.paddingLeft = 14 + depth * 18 + 'px';
            link.textContent = (item.label || '未命名章节').replace(/\s+/g, ' ').trim();
            link.dataset.href = item.href || '';
            link.addEventListener('click', function (event) {
                event.preventDefault();
                if (item.href) Promise.resolve(self.rendition.display(item.href)).catch(function (error) {
                    console.warn('目录跳转失败:', error);
                    self.toast('无法跳转到该目录位置');
                });
                if (window.innerWidth <= 768) self.closeToc();
            });
            li.appendChild(link);
            parent.appendChild(li);
            var children = item.subitems || [];
            for (var i = 0; i < children.length; i++) this.appendTocItem(parent, children[i], depth + 1);
        }

        highlightToc(href) {
            if (!href) return;
            var current = href.split('#')[0];
            this.elements.tocList.querySelectorAll('.toc-link').forEach(function (link) {
                link.classList.toggle('active', (link.dataset.href || '').split('#')[0] === current);
            });
        }

        scheduleLocationGeneration(book, file, token) {
            if (book.isMobi || book.isText || book.isPdf) return;
            var length = book.spine && book.spine.items ? book.spine.items.length : 0;
            if (file.size > EXACT_LOCATION_MAX_BYTES || length > EXACT_LOCATION_MAX_SPINE) return;
            var self = this;
            this.locationsTimer = setTimeout(function () {
                self.locationsTimer = null;
                if (token !== self.loadToken || self.book !== book) return;
                book.locations.generate(1200).then(function () {
                    if (token !== self.loadToken || self.book !== book) return;
                    self.locationsReady = true;
                    if (self.lastLocation) self.handleRelocation(self.lastLocation);
                }).catch(function (error) {
                    if (token === self.loadToken && self.book === book) console.warn('精确进度索引生成失败:', error);
                });
            }, 500);
        }

        calculateProgress(location) {
            if (!this.book || !location || !location.start) return null;
            if (this.book.isMobi && isFinite(location.mobiFraction)) {
                return { percent: Math.min(100, Math.max(0, location.mobiFraction * 100)), exact: false };
            }
            if (this.book.isText && isFinite(location.textFraction)) {
                return { percent: Math.min(100, Math.max(0, location.textFraction * 100)), exact: false };
            }
            if (this.book.isPdf && isFinite(location.pdfFraction)) {
                return { percent: Math.min(100, Math.max(0, location.pdfFraction * 100)), exact: true };
            }
            if (this.locationsReady) {
                try {
                    var exact = this.book.locations.percentageFromCfi(location.start.cfi);
                    if (isFinite(exact) && !((exact <= 0 && !location.atStart) || (exact >= 1 && !location.atEnd))) {
                        return { percent: exact * 100, exact: true };
                    }
                } catch (e) { /* 回退到内容量估算 */ }
            }
            var items = this.book.spine && this.book.spine.items || [];
            if (!items.length) return null;
            var index = Number(location.start.index);
            if (!isFinite(index) || index < 0 || index >= items.length) {
                index = items.findIndex(function (item) { return item.href === location.start.href; });
            }
            if (index < 0) return null;
            if (location.atStart) return { percent: 0, exact: false };
            var displayed = location.start.displayed || {};
            var totalPages = Math.max(1, Number(displayed.total) || 1);
            var page = Math.max(1, Number(displayed.page) || 1);
            if (location.atEnd && index === items.length - 1 && page >= totalPages) {
                return { percent: 100, exact: false };
            }
            var weights = this.spineWeights.length === items.length ? this.spineWeights : items.map(function () { return 1; });
            var total = weights.reduce(function (sum, weight) { return sum + weight; }, 0);
            var before = weights.slice(0, index).reduce(function (sum, weight) { return sum + weight; }, 0);
            var within = Math.max(0, Math.min(1, (page - 1) / totalPages));
            return { percent: (before + within * weights[index]) / total * 100, exact: false };
        }

        updateProgress(location) {
            var progress = this.calculateProgress(location);
            this.setProgress(progress && progress.percent, progress ? !progress.exact : false);
        }

        setProgress(percent, approximate) {
            if (percent === null || percent === undefined || !isFinite(percent)) {
                this.elements.progressFill.style.width = '0%';
                this.elements.progressFill.setAttribute('aria-valuenow', '0');
                this.elements.progressText.textContent = this.book ? '定位中…' : '--%';
                this.elements.progressText.title = '';
                return;
            }
            percent = Math.round(Math.min(100, Math.max(0, percent)));
            this.elements.progressFill.style.width = percent + '%';
            this.elements.progressFill.setAttribute('aria-valuenow', String(percent));
            this.elements.progressText.textContent = (approximate ? '约' : '') + percent + '%';
            this.elements.progressText.title = approximate
                ? this.book && this.book.isText ? '按正文滚动位置估算' : '按内容量与当前位置估算'
                : this.book && this.book.isPdf ? '按 PDF 页码计算' : '精确进度';
        }

        readProgressStore() {
            var parsed = null;
            try { parsed = JSON.parse(readSetting(STORAGE.progress) || 'null'); } catch (e) { /* 忽略损坏数据 */ }
            if (parsed && parsed.version === PROGRESS_STORE_VERSION && parsed.books && typeof parsed.books === 'object') return parsed;
            var store = { version: PROGRESS_STORE_VERSION, books: {} };
            if (parsed && parsed.bookKey && parsed.cfi) store.books[parsed.bookKey] = parsed;
            return store;
        }

        getSavedProgress(key) {
            var books = this.readProgressStore().books;
            return Object.prototype.hasOwnProperty.call(books, key) ? books[key] : null;
        }

        removeSavedProgress() {
            var store = this.readProgressStore();
            for (var i = 0; i < arguments.length; i++) delete store.books[arguments[i]];
            writeSetting(STORAGE.progress, JSON.stringify(store));
        }

        saveProgress(location) {
            if (!this.bookKey || !location || !location.start) return;
            var calculated = this.calculateProgress(location);
            var store = this.readProgressStore();
            store.books[this.bookKey] = {
                bookKey: this.bookKey, bookTitle: this.bookTitle, cfi: location.start.cfi,
                percent: calculated ? Math.round(calculated.percent) : null,
                timestamp: new Date().toISOString()
            };
            var keys = Object.keys(store.books);
            if (keys.length > PROGRESS_BOOK_LIMIT) {
                keys.sort(function (a, b) {
                    return String(store.books[b].timestamp || '').localeCompare(String(store.books[a].timestamp || ''));
                });
                keys.slice(PROGRESS_BOOK_LIMIT).forEach(function (key) { delete store.books[key]; });
            }
            writeSetting(STORAGE.progress, JSON.stringify(store));
        }

        showEmptyState(icon, title, sub, withButton) {
            var self = this;
            var el = this.elements.emptyState;
            el.classList.remove('hidden');
            el.innerHTML = '<div class="empty-icon">' + icon + '</div><p class="empty-title"></p>' +
                '<p class="empty-sub"></p>' + (withButton ? '<button id="empty-open-btn" class="btn btn-primary">选择文件</button>' : '');
            el.querySelector('.empty-title').textContent = title;
            el.querySelector('.empty-sub').textContent = sub || '';
            if (withButton) el.querySelector('#empty-open-btn').addEventListener('click', function () { self.elements.fileInput.click(); });
        }

        showLoading(text) {
            this.elements.loadingText.textContent = text || '正在加载…';
            this.elements.loading.classList.remove('hidden');
            this.elements.loading.setAttribute('aria-hidden', 'false');
        }

        hideLoading() {
            this.elements.loading.classList.add('hidden');
            this.elements.loading.setAttribute('aria-hidden', 'true');
        }

        toast(message) {
            var node = document.createElement('div');
            node.className = 'toast';
            node.textContent = message;
            document.body.appendChild(node);
            void node.offsetWidth;
            node.classList.add('visible');
            setTimeout(function () {
                node.classList.remove('visible');
                setTimeout(function () { node.remove(); }, 400);
            }, 2400);
        }
    }

    document.addEventListener('DOMContentLoaded', function () {
        window.epubReader = new EpubReader();
    });
})();
