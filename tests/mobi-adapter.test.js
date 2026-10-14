const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createHarness() {
    const listenerMap = {};
    const styles = [];
    const calls = [];
    const source = {
        metadata: { title: '测试 MOBI' },
        toc: [{ label: '第一章', href: 'filepos:10' }],
        sections: [{ size: 100, load() {} }],
        destroy() { calls.push('destroy book'); }
    };
    const view = {
        book: source,
        renderer: {
            setAttribute(name, value) { calls.push(`attribute ${name}=${value}`); },
            setStyles(css) { styles.push(css); },
            getContents() { return []; }
        },
        addEventListener(name, handler) { listenerMap[name] = handler; },
        async open() { calls.push('open'); },
        async init(options) { calls.push(['init', options]); },
        async goTo(target) { calls.push(['goTo', target]); },
        async prev() { calls.push('prev'); },
        async next() { calls.push('next'); },
        close() { calls.push('close'); },
        remove() { calls.push('remove'); }
    };
    const window = {};
    const context = {
        window,
        document: { createElement: () => view },
        customElements: { get: () => true },
        console
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'mobi-adapter.js'), 'utf8'), context);
    return {
        create: window.createMobiRendition,
        emit(name, detail) { listenerMap[name]({ detail, preventDefault() { calls.push('blocked external link'); } }); },
        styles,
        calls
    };
}

test('MOBI adapter exposes metadata, TOC, navigation and reading position', async () => {
    const harness = createHarness();
    const rendition = await harness.create({ appendChild() {} }, { name: 'book.mobi' });
    assert.equal(rendition.book.isMobi, true);
    assert.equal(rendition.book.packaging.metadata.title, '测试 MOBI');
    assert.equal(rendition.book.navigation.toc[0].label, '第一章');
    assert.ok(harness.calls.includes('attribute max-column-count=1'));
    const locations = [];
    rendition.on('relocated', location => locations.push(location));
    await rendition.display();
    harness.emit('relocate', {
        cfi: 'epubcfi(/6/2)', section: { current: 0 }, fraction: 0.4,
        tocItem: { href: 'filepos:10' }
    });
    assert.equal(locations[0].mobiFraction, 0.4);
    assert.equal(locations[0].tocHref, 'filepos:10');
    await rendition.next();
    assert.ok(harness.calls.includes('next'));
    rendition.destroy();
    rendition.book.destroy();
    assert.ok(harness.calls.includes('close'));
    assert.ok(harness.calls.includes('destroy book'));
});

test('MOBI adapter applies theme and font preferences and blocks external links', async () => {
    const harness = createHarness();
    const rendition = await harness.create({ appendChild() {} }, { name: 'book.mobi' });
    rendition.themes.select('dark');
    rendition.themes.fontSize('21px');
    rendition.themes.font('SimSun, serif');
    assert.match(harness.styles.at(-1), /#191816/);
    assert.match(harness.styles.at(-1), /21px/);
    assert.match(harness.styles.at(-1), /SimSun, serif/);
    harness.emit('external-link', { href: 'https://example.com' });
    assert.ok(harness.calls.includes('blocked external link'));
});
