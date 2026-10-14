/* TXT / Markdown 的本地正文视图；不执行书籍中的脚本或 HTML。 */
(function () {
    'use strict';

    function decode(buffer) {
        var bytes = new Uint8Array(buffer);
        if (!bytes.length) throw new Error('文本文件为空');
        if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
        if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
        var start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
        var input = bytes.subarray(start);
        if (input.indexOf(0) !== -1) throw new Error('文件包含二进制内容，无法按文本阅读');
        try { return new TextDecoder('utf-8', { fatal: true }).decode(input); }
        catch (error) { return new TextDecoder('gb18030').decode(input); }
    }

    function addText(target, text, toc) {
        var chunks = text.replace(/\r\n?/g, '\n').split(/\n\s*\n/);
        chunks.forEach(function (chunk) {
            if (!chunk.trim()) return;
            var heading = /^\s*(第[^\n]{1,24}[章节回卷部篇]|(?:chapter|part)\s+\d+[^\n]{0,50})\s*$/i.test(chunk);
            var node = document.createElement(heading ? 'h2' : 'p');
            node.textContent = chunk;
            if (heading) {
                node.id = 'text-heading-' + toc.length;
                toc.push({ label: chunk.trim(), href: 'heading:' + toc.length });
            }
            target.appendChild(node);
        });
    }

    function addMarkdown(target, text, toc) {
        if (typeof window.markdownit !== 'function') throw new Error('Markdown 解析组件未加载');
        var md = window.markdownit({ html: false, linkify: false, breaks: false });
        md.renderer.rules.image = function (tokens, index) {
            var alt = tokens[index].content || '图片';
            return '<span class="text-image-note">[图片：' + md.utils.escapeHtml(alt) + ']</span>';
        };
        target.innerHTML = md.render(text);
        target.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(function (node) {
            node.id = 'text-heading-' + toc.length;
            toc.push({ label: node.textContent.trim() || '未命名章节', href: 'heading:' + toc.length });
        });
        target.addEventListener('click', function (event) {
            if (event.target.closest('a')) event.preventDefault();
        });
    }

    class TextRendition {
        constructor(stage, file, buffer, markdown) {
            this.listeners = {};
            this.toc = [];
            this.lastFraction = 0;
            this.scroller = document.createElement('div');
            this.scroller.className = 'text-view' + (markdown ? ' text-view--markdown' : '');
            this.content = document.createElement('article');
            this.content.className = 'text-content';
            this.scroller.appendChild(this.content);
            stage.appendChild(this.scroller);
            var text = decode(buffer);
            if (!text.trim()) throw new Error('文本文件没有可阅读的内容');
            if (markdown) addMarkdown(this.content, text, this.toc);
            else addText(this.content, text, this.toc);
            this.book = {
                isText: true,
                packaging: { metadata: { title: file.name.replace(/\.(txt|md|markdown)$/i, '') } },
                navigation: { toc: this.toc },
                spine: { items: [{ href: 'text' }] },
                destroy: function () {}
            };
            this.themes = {
                register: function () {},
                select: this.setTheme.bind(this),
                fontSize: this.setFontSize.bind(this),
                font: this.setFont.bind(this)
            };
            this.scroller.addEventListener('scroll', this.report.bind(this));
        }

        on(name, handler) {
            (this.listeners[name] || (this.listeners[name] = [])).push(handler);
        }

        emit(name, value) {
            (this.listeners[name] || []).forEach(function (handler) { handler(value); });
        }

        fraction() {
            var max = Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
            return max ? Math.min(1, Math.max(0, this.scroller.scrollTop / max)) : 1;
        }

        report() {
            if (!this.scroller) return;
            var fraction = this.fraction();
            this.lastFraction = fraction;
            var active = -1;
            var scrollerTop = this.scroller.getBoundingClientRect().top;
            for (var i = 0; i < this.toc.length; i++) {
                var heading = this.content.querySelector('#text-heading-' + i);
                if (heading && heading.getBoundingClientRect().top <= scrollerTop + 40) active = i;
                else break;
            }
            this.emit('relocated', {
                start: { cfi: 'text:' + fraction.toFixed(6), index: 0, href: 'text' },
                textFraction: fraction,
                tocHref: active >= 0 ? 'heading:' + active : null,
                atStart: fraction <= 0.001,
                atEnd: fraction >= 0.999
            });
        }

        async display(target) {
            if (typeof target === 'string' && target.startsWith('heading:')) {
                var heading = this.content.querySelector('#text-heading-' + Number(target.slice(8)));
                if (!heading) throw new Error('目录位置无效');
                this.scroller.scrollTop += heading.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top;
            } else if (typeof target === 'string' && target.startsWith('text:')) {
                var fraction = Number(target.slice(5));
                if (!isFinite(fraction) || fraction < 0 || fraction > 1) throw new Error('阅读位置无效');
                this.scroller.scrollTop = fraction * Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
            } else if (target) throw new Error('阅读位置无效');
            else this.scroller.scrollTop = 0;
            this.report();
        }

        prev() {
            this.scroller.scrollTop = Math.max(0, this.scroller.scrollTop - this.scroller.clientHeight * 0.9);
            this.report();
        }

        next() {
            this.scroller.scrollTop = Math.min(this.scroller.scrollHeight, this.scroller.scrollTop + this.scroller.clientHeight * 0.9);
            this.report();
        }

        setTheme(theme) { this.scroller.dataset.theme = theme; }
        setFontSize(size) {
            var fraction = this.lastFraction;
            this.content.style.fontSize = size;
            this.scroller.scrollTop = fraction * Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
            this.report();
        }
        setFont(stack) {
            var fraction = this.lastFraction;
            this.content.style.fontFamily = stack;
            this.scroller.scrollTop = fraction * Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
            this.report();
        }
        getContents() { return []; }
        destroy() {
            this.listeners = {};
            if (this.scroller) this.scroller.remove();
            this.scroller = null;
        }
    }

    window.createTextRendition = function (stage, file, buffer, markdown) {
        return new TextRendition(stage, file, buffer, markdown);
    };
})();
