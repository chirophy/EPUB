const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Node {
    constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.style = {};
        this.dataset = {};
        this.scrollTop = 0;
        this.scrollHeight = 1000;
        this.clientHeight = 500;
        this.clientWidth = 800;
    }
    appendChild(node) { this.children.push(node); return node; }
    addEventListener() {}
    remove() { this.removed = true; }
    getBoundingClientRect() { return { top: 0 }; }
    querySelector(selector) { return this.children.find(node => '#' + node.id === selector) || null; }
    querySelectorAll() { return []; }
    getContext() { return {}; }
}

function loadAdapter(name, window) {
    const context = { window, document: { createElement: tag => new Node(tag) }, TextDecoder, Uint8Array, console };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), context);
    return window;
}

test('TXT decodes GB18030 and UTF-16, and rejects binary data', () => {
    const window = loadAdapter('text-adapter.js', {});
    const stage = new Node('div');
    const gb = window.createTextRendition(stage, { name: '书.txt' }, Uint8Array.from([0xd6, 0xd0, 0xce, 0xc4]).buffer, false);
    assert.equal(gb.content.children[0].textContent, '中文');
    const utf16 = window.createTextRendition(stage, { name: '书.txt' }, Uint8Array.from([0xff, 0xfe, 0x2d, 0x4e]).buffer, false);
    assert.equal(utf16.content.children[0].textContent, '中');
    assert.throws(() => window.createTextRendition(stage, { name: 'bad.txt' }, Uint8Array.from([1, 0, 2]).buffer, false), /二进制/);
});

test('Markdown escapes raw HTML and keeps images as local text placeholders', () => {
    const markdownit = require('../lib/markdown-it.min.js');
    const window = loadAdapter('text-adapter.js', { markdownit });
    const input = '# 标题\n\n<script>alert(1)</script>\n\n![封面](https://example.com/cover.jpg)';
    const rendition = window.createTextRendition(new Node('div'), { name: 'book.md' }, new TextEncoder().encode(input).buffer, true);
    assert.match(rendition.content.innerHTML, /&lt;script&gt;/);
    assert.match(rendition.content.innerHTML, /\[图片：封面\]/);
    assert.doesNotMatch(rendition.content.innerHTML, /<img/);
});

test('PDF adapter follows nested bookmarks and reports page progress', async () => {
    const shown = [];
    const pdf = {
        numPages: 3,
        async getMetadata() { return { info: { Title: '测试 PDF' } }; },
        async getOutline() { return [{ title: '上篇', dest: [0], items: [{ title: '第二页', dest: [1] }] }]; },
        async getPage(number) {
            shown.push(number);
            return { getViewport({ scale }) { return { width: 600 * scale, height: 800 * scale }; }, render() { return { promise: Promise.resolve(), cancel() {} }; } };
        },
        async getPageIndex(ref) { return ref; }
    };
    const window = loadAdapter('pdf-adapter.js', {
        devicePixelRatio: 1,
        pdfjsLib: { GlobalWorkerOptions: {}, getDocument: () => ({ promise: Promise.resolve(pdf), destroy() {} }) }
    });
    const rendition = await window.createPdfRendition(new Node('div'), { name: 'book.pdf' }, new ArrayBuffer(4));
    assert.equal(rendition.book.packaging.metadata.title, '测试 PDF');
    assert.equal(rendition.book.navigation.toc[0].subitems[0].label, '第二页');
    const locations = [];
    rendition.on('relocated', value => locations.push(value));
    await rendition.display('pdf-outline:1');
    assert.deepEqual(shown, [2]);
    assert.equal(locations[0].pdfFraction, 0.5);
    await rendition.next();
    assert.equal(locations.at(-1).atEnd, true);
    rendition.destroy();
});

test('bundled PDF.js parses a local PDF without a browser service', async () => {
    const pdfjs = require('../lib/pdf.min.js');
    pdfjs.GlobalWorkerOptions.workerSrc = path.resolve(__dirname, '..', 'lib/pdf.worker.min.js');
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'
    ];
    let body = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, i) => {
        offsets.push(Buffer.byteLength(body));
        body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    });
    const start = Buffer.byteLength(body);
    body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i < offsets.length; i++) body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
    const task = pdfjs.getDocument({ data: new Uint8Array(Buffer.from(body)), isEvalSupported: false });
    try {
        const doc = await task.promise;
        assert.equal(doc.numPages, 1);
        assert.equal((await doc.getPage(1)).getViewport({ scale: 1 }).width, 612);
    } finally { await task.destroy(); }
});
