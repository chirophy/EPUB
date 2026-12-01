const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

class FakeElement {
    constructor() {
        this.children = [];
        this.attributes = {};
        this.style = {};
        this.dataset = {};
        this.listeners = {};
        this.className = '';
        this.classList = {
            add() {}, remove() {}, toggle() { return true; }
        };
    }
    addEventListener(name, handler) { this.listeners[name] = handler; }
    setAttribute(name, value) { this.attributes[name] = value; }
    appendChild(child) { this.children.push(child); child.parent = this; }
    remove() {
        if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    }
    querySelector() { return new FakeElement(); }
    querySelectorAll() { return []; }
    getBoundingClientRect() { return { width: 800 }; }
}

function setup({ displayGate, setTimer = () => 1 } = {}) {
    const elements = new Map();
    const storage = new Map();
    const books = [];
    let ready;
    const document = {
        documentElement: new FakeElement(),
        body: new FakeElement(),
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, new FakeElement());
            return elements.get(id);
        },
        createElement() { return new FakeElement(); },
        addEventListener(name, handler) { if (name === 'DOMContentLoaded') ready = handler; }
    };
    const window = {
        crypto: webcrypto,
        matchMedia: () => ({ matches: false }),
        addEventListener() {},
        innerWidth: 1200
    };
    window.createMobiRendition = async (_stage, file) => {
        const marker = new Uint8Array(await file.arrayBuffer())[0];
        if (marker === 0) throw new Error('invalid MOBI');
        const book = {
            isMobi: true,
            destroyed: false,
            packaging: { metadata: { title: `MOBI ${marker}` } },
            spine: { items: [{ href: 'section:0' }] },
            navigation: { toc: [] },
            destroy() { this.destroyed = true; }
        };
        const handlers = {};
        return {
            book,
            themes: { register() {}, select() {}, fontSize() {}, font() {} },
            on(name, handler) { handlers[name] = handler; },
            getContents: () => [],
            async display() {
                handlers.relocated({
                    start: { index: 0, href: 'section:0', cfi: `mobi-cfi-${marker}` },
                    atStart: false, atEnd: false, mobiFraction: 0.25
                });
            },
            destroy() {}, prev: async () => {}, next: async () => {}
        };
    };
    function documentRendition(kind, marker, fraction) {
        if (marker === 0) throw new Error('invalid ' + kind);
        const handlers = {};
        const book = {
            [kind === 'TXT' ? 'isText' : 'isPdf']: true,
            packaging: { metadata: { title: `${kind} ${marker}` } },
            spine: { items: [{ href: kind.toLowerCase() }] },
            navigation: { toc: [] },
            destroy() { this.destroyed = true; }
        };
        return {
            book,
            themes: { register() {}, select() {}, fontSize() {}, font() {} },
            on(name, handler) { handlers[name] = handler; },
            getContents: () => [],
            async display() {
                handlers.relocated({
                    start: { index: 0, href: kind.toLowerCase(), cfi: `${kind}-${marker}` },
                    atStart: false, atEnd: false,
                    [kind === 'TXT' ? 'textFraction' : 'pdfFraction']: fraction
                });
            },
            destroy() { this.destroyed = true; }, prev: async () => {}, next: async () => {}
        };
    }
    window.createTextRendition = (_stage, _file, buffer) => documentRendition('TXT', new Uint8Array(buffer)[0], 0.5);
    window.createPdfRendition = async (_stage, _file, buffer) => documentRendition('PDF', new Uint8Array(buffer)[0], 0.75);
    const localStorage = {
        getItem: key => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, value),
        removeItem: key => storage.delete(key)
    };
    function ePub(buffer) {
        const marker = new Uint8Array(buffer)[0];
        const book = {
            marker,
            destroyed: false,
            opened: marker === 0 ? Promise.reject(new Error('invalid EPUB')) : Promise.resolve(),
            packaging: { metadata: { title: `Book ${marker}` } },
            spine: { items: [{ href: 'one.xhtml' }, { href: 'two.xhtml' }] },
            path: { resolve: href => '/' + href },
            archive: { zip: { files: {
                'one.xhtml': { _data: { uncompressedSize: 100 } },
                'two.xhtml': { _data: { uncompressedSize: 900 } }
            } } },
            navigation: { toc: [] },
            locations: { generate: async () => {}, percentageFromCfi: () => 0.5 },
            destroy() { this.destroyed = true; },
            renderTo() {
                const handlers = {};
                const rendition = {
                    destroyed: false,
                    themes: { register() {}, select() {}, fontSize() {}, font() {} },
                    on(name, handler) { handlers[name] = handler; },
                    getContents: () => [],
                    async display() {
                        if (marker === 2 && displayGate) await displayGate;
                        if (marker === 3) throw new Error('display failed');
                        handlers.relocated({
                            start: { index: 0, href: 'one.xhtml', cfi: `cfi-${marker}`, displayed: { page: 1, total: 2 } },
                            atStart: true, atEnd: false
                        });
                    },
                    destroy() { this.destroyed = true; },
                    prev: async () => {}, next: async () => {}
                };
                book.rendition = rendition;
                return rendition;
            }
        };
        books.push(book);
        return book;
    }
    const context = { document, window, localStorage, ePub, console, setTimeout: setTimer, clearTimeout() {}, Uint8Array, ArrayBuffer };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8'), context);
    ready();
    return { reader: window.epubReader, books, storage, window };
}

function file(marker, name = 'same.epub') {
    return { name, size: 2, async arrayBuffer() { return Uint8Array.from([marker, 42]).buffer; } };
}

test('invalid replacement keeps the current book and rendition', async () => {
    const { reader, books } = setup();
    await reader.loadBook(file(1));
    const current = reader.book;
    const rendition = reader.rendition;
    await reader.loadBook(file(0));
    assert.equal(reader.book, current);
    assert.equal(reader.rendition, rendition);
    assert.equal(current.destroyed, false);
    assert.equal(rendition.destroyed, false);
    assert.equal(books[1].destroyed, true);
});

test('first invalid PDF releases its staging element', async () => {
    const { reader } = setup();
    await reader.loadBook(file(0, 'invalid.pdf'));
    assert.equal(reader.elements.viewer.children.length, 0);
});

test('a superseded async adapter releases late resources', async () => {
    const { reader, window } = setup();
    const original = window.createPdfRendition;
    let markStarted;
    let release;
    const started = new Promise(resolve => { markStarted = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    window.createPdfRendition = async (...args) => {
        const rendition = await original(...args);
        markStarted(rendition);
        await gate;
        return rendition;
    };
    const loading = reader.loadBook(file(1, 'slow.pdf'));
    const stale = await started;
    await reader.loadBook(file(2));
    release();
    await loading;
    assert.equal(stale.destroyed, true);
    assert.equal(stale.book.destroyed, true);
    assert.equal(reader.elements.viewer.children.length, 1);
});

test('failed replacement preserves pending EPUB location indexing', async () => {
    let indexBook;
    const { reader } = setup({ setTimer(callback, delay) {
        if (delay === 500) indexBook = callback;
        return 1;
    } });
    await reader.loadBook(file(1));
    await reader.loadBook(file(0));
    indexBook();
    await Promise.resolve();
    assert.equal(reader.locationsReady, true);
});

test('old book stays active until replacement display succeeds', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const { reader } = setup({ displayGate: gate });
    await reader.loadBook(file(1));
    const old = reader.book;
    const loading = reader.loadBook(file(2));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reader.book, old);
    assert.equal(old.destroyed, false);
    release();
    await loading;
    assert.equal(reader.book.marker, 2);
    assert.equal(old.destroyed, true);
});

test('display failure also keeps the previous reading session', async () => {
    const { reader, books } = setup();
    await reader.loadBook(file(1));
    const old = reader.book;
    await reader.loadBook(file(3));
    assert.equal(reader.book, old);
    assert.equal(old.destroyed, false);
    assert.equal(books[1].destroyed, true);
    assert.equal(books[1].rendition.destroyed, true);
});

test('a superseded load cannot replace the active book', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const { reader, books } = setup({ displayGate: gate });
    await reader.loadBook(file(1));
    const old = reader.book;
    const slowLoad = reader.loadBook(file(2));
    for (let i = 0; i < 50 && !books.some(book => book.marker === 2); i++) {
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.ok(books.some(book => book.marker === 2));
    await reader.loadBook(file(0));
    release();
    await slowLoad;
    assert.equal(reader.book, old);
    assert.equal(old.destroyed, false);
    assert.equal(books.find(book => book.marker === 2).destroyed, true);
});

test('same name and size with different content gets different progress keys', async () => {
    const { reader, storage } = setup();
    await reader.loadBook(file(1));
    const firstKey = reader.bookKey;
    await reader.loadBook(file(2));
    assert.notEqual(reader.bookKey, firstKey);
    const saved = JSON.parse(storage.get('epub-reader-progress'));
    assert.ok(saved.books[firstKey]);
    assert.ok(saved.books[reader.bookKey]);
});

test('estimated progress uses uncompressed chapter sizes', async () => {
    const { reader } = setup();
    await reader.loadBook(file(1));
    const progress = reader.calculateProgress({
        start: { index: 1, href: 'two.xhtml', displayed: { page: 1, total: 2 } },
        atStart: false, atEnd: false
    });
    assert.equal(progress.exact, false);
    assert.equal(progress.percent, 10);
});

test('MOBI uses the shared reading UI and progress store', async () => {
    const { reader, storage } = setup();
    await reader.loadBook(file(4, 'sample.mobi'));
    assert.equal(reader.book.isMobi, true);
    assert.equal(reader.bookTitle, 'MOBI 4');
    assert.equal(reader.elements.progressText.textContent, '约25%');
    assert.ok(JSON.parse(storage.get('epub-reader-progress')).books[reader.bookKey]);
});

test('invalid MOBI does not replace an open EPUB', async () => {
    const { reader } = setup();
    await reader.loadBook(file(1));
    const active = reader.book;
    await reader.loadBook(file(0, 'broken.mobi'));
    assert.equal(reader.book, active);
    assert.equal(active.destroyed, false);
});

test('AZW3 shares the Kindle reader path', async () => {
    const { reader } = setup();
    await reader.loadBook(file(4, 'sample.azw3'));
    assert.equal(reader.book.isMobi, true);
    assert.equal(reader.elements.progressText.textContent, '约25%');
});

test('TXT and Markdown use text progress and PDF uses page progress', async () => {
    const { reader, storage } = setup();
    await reader.loadBook(file(5, 'notes.txt'));
    assert.equal(reader.book.isText, true);
    assert.equal(reader.elements.progressText.textContent, '约50%');
    await reader.loadBook(file(6, 'notes.md'));
    assert.equal(reader.book.isText, true);
    await reader.loadBook(file(7, 'paper.pdf'));
    assert.equal(reader.book.isPdf, true);
    assert.equal(reader.elements.progressText.textContent, '75%');
    assert.equal(reader.elements.fontIncrease.disabled, true);
    assert.ok(JSON.parse(storage.get('epub-reader-progress')).books[reader.bookKey]);
});

test('invalid PDF does not replace an open TXT', async () => {
    const { reader } = setup();
    await reader.loadBook(file(5, 'notes.txt'));
    const active = reader.book;
    await reader.loadBook(file(0, 'broken.pdf'));
    assert.equal(reader.book, active);
    assert.equal(active.destroyed, undefined);
});
