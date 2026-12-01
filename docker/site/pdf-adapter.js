/* PDF.js 的单页阅读视图；PDF 保留原始版式。 */
(function () {
    'use strict';

    class PdfRendition {
        constructor(stage) {
            this.listeners = {};
            this.pageNumber = 1;
            this.outline = [];
            this.outlineEntries = [];
            this.serial = 0;
            this.view = document.createElement('div');
            this.view.className = 'pdf-view';
            this.canvas = document.createElement('canvas');
            this.canvas.className = 'pdf-page';
            this.view.appendChild(this.canvas);
            stage.appendChild(this.view);
            if (typeof ResizeObserver === 'function') {
                this.resizeObserver = new ResizeObserver(function () {
                    if (!this.pdf) return;
                    clearTimeout(this.resizeTimer);
                    this.resizeTimer = setTimeout(function () {
                        this.renderPage(this.pageNumber).catch(function (error) {
                            console.warn('PDF 页面重排失败:', error);
                        });
                    }.bind(this), 120);
                }.bind(this));
                this.resizeObserver.observe(this.view);
            }
            this.themes = {
                register: function () {},
                select: function (theme) { this.view.dataset.theme = theme; }.bind(this),
                fontSize: function () {},
                font: function () {}
            };
        }

        async open(file, buffer) {
            if (!window.pdfjsLib) throw new Error('PDF 阅读组件未加载');
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
            this.loadingTask = window.pdfjsLib.getDocument({
                data: new Uint8Array(buffer.slice(0)),
                isEvalSupported: false,
                useSystemFonts: true,
                standardFontDataUrl: 'lib/pdfjs-standard_fonts/',
                cMapUrl: 'lib/pdfjs-cmaps/',
                cMapPacked: true
            });
            try { this.pdf = await this.loadingTask.promise; }
            catch (error) {
                if (error && error.name === 'PasswordException') throw new Error('受密码保护的 PDF 暂不支持');
                throw error;
            }
            if (!this.pdf.numPages) throw new Error('PDF 文件没有可阅读的页面');
            var title = file.name.replace(/\.pdf$/i, '');
            try {
                var metadata = await this.pdf.getMetadata();
                if (metadata.info && metadata.info.Title) title = String(metadata.info.Title).trim() || title;
            } catch (error) { /* 缺少元数据时使用文件名 */ }
            try {
                var outline = await this.pdf.getOutline();
                this.outline = this.collectOutline(outline || [], 0);
            } catch (error) { /* 缺少书签时仍可按页阅读 */ }
            if (!this.outline.length) {
                for (var i = 1; i <= this.pdf.numPages; i++) {
                    this.outline.push({ label: '第 ' + i + ' 页', href: 'pdf-page:' + i });
                }
            }
            this.book = {
                isPdf: true,
                packaging: { metadata: { title: title } },
                navigation: { toc: this.outline },
                spine: { items: [{ href: 'pdf' }] },
                destroy: function () {}
            };
            return this;
        }

        collectOutline(items, depth) {
            if (depth > 8) return [];
            var self = this;
            return items.map(function (item) {
                var index = self.outlineEntries.length;
                var entry = { label: item.title || '未命名书签', href: 'pdf-outline:' + index, dest: item.dest };
                self.outlineEntries.push(entry);
                if (item.items && item.items.length) entry.subitems = self.collectOutline(item.items, depth + 1);
                return entry;
            });
        }

        on(name, handler) { (this.listeners[name] || (this.listeners[name] = [])).push(handler); }
        emit(name, value) { (this.listeners[name] || []).forEach(function (handler) { handler(value); }); }

        async pageForOutline(index) {
            var entry = this.outlineEntries[index];
            if (!entry) throw new Error('PDF 书签无效');
            var dest = typeof entry.dest === 'string' ? await this.pdf.getDestination(entry.dest) : entry.dest;
            if (!dest || dest[0] == null) throw new Error('PDF 书签没有有效位置');
            return typeof dest[0] === 'number' ? dest[0] + 1 : await this.pdf.getPageIndex(dest[0]) + 1;
        }

        async display(target) {
            var pageNumber = 1;
            if (typeof target === 'string' && target.startsWith('pdf-page:')) pageNumber = Number(target.slice(9));
            else if (typeof target === 'string' && target.startsWith('pdf-outline:')) pageNumber = await this.pageForOutline(Number(target.slice(12)));
            else if (target) throw new Error('PDF 阅读位置无效');
            if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > this.pdf.numPages) throw new Error('PDF 页码无效');
            await this.renderPage(pageNumber);
        }

        async renderPage(pageNumber) {
            var serial = ++this.serial;
            if (this.renderTask) {
                this.renderTask.cancel();
                try { await this.renderTask.promise; } catch (error) { /* 已取消上一页 */ }
            }
            var page = await this.pdf.getPage(pageNumber);
            if (serial !== this.serial) return;
            var natural = page.getViewport({ scale: 1 });
            var width = Math.max(100, this.view.clientWidth - 32);
            var height = Math.max(100, this.view.clientHeight - 32);
            var scale = Math.min(width / natural.width, height / natural.height);
            var viewport = page.getViewport({ scale: scale });
            var ratio = Math.min(2, window.devicePixelRatio || 1);
            this.canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
            this.canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
            this.canvas.style.width = viewport.width + 'px';
            this.canvas.style.height = viewport.height + 'px';
            var context = this.canvas.getContext('2d');
            this.renderTask = page.render({
                canvasContext: context,
                viewport: viewport,
                transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0]
            });
            try { await this.renderTask.promise; }
            catch (error) {
                if (serial !== this.serial && error && error.name === 'RenderingCancelledException') return;
                throw error;
            }
            if (serial !== this.serial) return;
            this.pageNumber = pageNumber;
            this.renderTask = null;
            this.emit('relocated', {
                start: { cfi: 'pdf-page:' + pageNumber, index: 0, href: 'pdf' },
                pdfFraction: this.pdf.numPages === 1 ? 1 : (pageNumber - 1) / (this.pdf.numPages - 1),
                atStart: pageNumber === 1,
                atEnd: pageNumber === this.pdf.numPages
            });
            this.emit('rendered', {});
        }

        prev() { return this.renderPage(Math.max(1, this.pageNumber - 1)); }
        next() { return this.renderPage(Math.min(this.pdf.numPages, this.pageNumber + 1)); }
        getContents() { return []; }
        destroy() {
            this.serial++;
            if (this.resizeObserver) this.resizeObserver.disconnect();
            if (this.resizeTimer) clearTimeout(this.resizeTimer);
            if (this.renderTask) this.renderTask.cancel();
            if (this.loadingTask) this.loadingTask.destroy();
            this.listeners = {};
            this.view.remove();
        }
    }

    window.createPdfRendition = async function (stage, file, buffer) {
        var rendition = new PdfRendition(stage);
        try { return await rendition.open(file, buffer); }
        catch (error) { rendition.destroy(); throw error; }
    };
})();
