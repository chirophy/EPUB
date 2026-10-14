/* 把 Foliate 的 MOBI/KF8（包括 AZW3）视图接入现有阅读器的渲染接口。 */
(function () {
    'use strict';

    function titleText(value) {
        if (typeof value === 'string') return value;
        if (value && typeof value === 'object') {
            return value.zh || value['zh-CN'] || Object.values(value)[0] || '';
        }
        return '';
    }

    class MobiBook {
        constructor(source) {
            this.source = source;
            this.isMobi = true;
            this.packaging = { metadata: { title: titleText(source.metadata && source.metadata.title) } };
            this.navigation = { toc: source.toc || [] };
            this.spine = { items: source.sections.map(function (section, index) {
                return { href: 'section:' + index };
            }) };
        }

        destroy() {
            if (this.source && typeof this.source.destroy === 'function') this.source.destroy();
        }
    }

    class MobiRendition {
        constructor(stage) {
            this.stage = stage;
            this.listeners = {};
            this.theme = 'light';
            this.fontSize = '17px';
            this.fontFamily = 'serif';
            this.initialized = false;
            this.view = document.createElement('foliate-view');
            this.view.className = 'mobi-view';
            stage.appendChild(this.view);
            this.themes = {
                register: function () {},
                select: this.setTheme.bind(this),
                fontSize: this.setFontSize.bind(this),
                font: this.setFont.bind(this)
            };
            this.view.addEventListener('relocate', this.onRelocate.bind(this));
            this.view.addEventListener('load', this.onLoad.bind(this));
            // MOBI 中的外部链接不能使离线阅读器导航到网络页面。
            this.view.addEventListener('external-link', function (event) { event.preventDefault(); });
        }

        async open(file) {
            if (!customElements.get('foliate-view')) throw new Error('MOBI 阅读组件未加载');
            await this.view.open(file);
            this.book = new MobiBook(this.view.book);
            if (!this.book.spine.items.length) throw new Error('MOBI 文件没有可阅读的章节');
            this.view.renderer.setAttribute('flow', 'paginated');
            this.view.renderer.setAttribute('max-column-count', '1');
            this.applyStyles();
            return this;
        }

        on(name, handler) {
            if (!this.listeners[name]) this.listeners[name] = [];
            this.listeners[name].push(handler);
        }

        emit(name, event) {
            (this.listeners[name] || []).forEach(function (handler) { handler(event); });
        }

        onRelocate(event) {
            var detail = event.detail || {};
            var fraction = Number(detail.fraction);
            if (!isFinite(fraction)) fraction = 0;
            fraction = Math.min(1, Math.max(0, fraction));
            var index = detail.section && Number(detail.section.current);
            if (!isFinite(index)) index = 0;
            this.emit('relocated', {
                start: { cfi: detail.cfi, index: index, href: 'section:' + index },
                atStart: fraction <= 0,
                atEnd: fraction >= 1,
                mobiFraction: fraction,
                tocHref: detail.tocItem && detail.tocItem.href
            });
        }

        onLoad(event) {
            var doc = event.detail && event.detail.doc;
            if (doc) {
                var self = this;
                // Foliate 自己处理触摸翻页；这里仅转发键盘和页边点击。
                ['keydown', 'click'].forEach(function (name) {
                    doc.addEventListener(name, function (input) { self.emit(name, input); });
                });
            }
            this.applyStyles();
            this.emit('rendered', event);
        }

        async display(target) {
            if (!this.initialized) {
                await this.view.init({ lastLocation: target || null });
                this.initialized = true;
            } else {
                await this.view.goTo(target || 0);
            }
        }

        prev() { return this.view.prev(); }
        next() { return this.view.next(); }

        setTheme(value) {
            this.theme = value;
            this.applyStyles();
        }

        setFontSize(value) {
            this.fontSize = value;
            this.applyStyles();
        }

        setFont(value) {
            this.fontFamily = value;
            this.applyStyles();
        }

        applyStyles() {
            var renderer = this.view && this.view.renderer;
            if (!renderer || typeof renderer.setStyles !== 'function') return;
            var dark = this.theme === 'dark';
            var foreground = dark ? '#e7e0d5' : '#322c26';
            var background = dark ? '#191816' : '#fffdf8';
            var link = dark ? '#d89a76' : '#9a5d43';
            renderer.setStyles('html, body { color: ' + foreground + ' !important; background: ' + background +
                ' !important; font-family: ' + this.fontFamily + ' !important; font-size: ' + this.fontSize +
                ' !important; line-height: 1.8 !important; } a { color: ' + link + ' !important; }');
        }

        getContents() {
            var renderer = this.view && this.view.renderer;
            if (!renderer || typeof renderer.getContents !== 'function') return [];
            return renderer.getContents().map(function (content) {
                return { document: content.doc };
            });
        }

        destroy() {
            if (this.view) {
                try {
                    if (typeof this.view.close === 'function') this.view.close();
                } catch (error) {
                    console.warn('MOBI 视图清理失败:', error);
                }
                this.view.remove();
                this.view = null;
            }
            this.listeners = {};
        }
    }

    window.createMobiRendition = async function (stage, file) {
        var rendition = new MobiRendition(stage);
        try {
            return await rendition.open(file);
        } catch (error) {
            var source = rendition.view && rendition.view.book;
            rendition.destroy();
            if (source && typeof source.destroy === 'function') source.destroy();
            if (/\.azw3$/i.test(file.name) && error && /受保护的 MOBI/.test(error.message)) {
                throw new Error('受保护的 AZW3 文件暂不支持');
            }
            throw error;
        }
    };
})();
