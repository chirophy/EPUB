# Foliate MOBI bundle

`foliate-mobi.min.js` is a local, browser-ready bundle derived from
[foliate-js](https://github.com/johnfactotum/foliate-js) commit
`78914aef4466eb960965702401634c2cb348e9b1` (MIT license).

The bundle includes Foliate's MOBI parser, book view, paginator, fixed-layout
renderer, and its vendored fflate zlib decoder. It was built with esbuild
`0.28.2` as a minified IIFE so `EPUB.html` continues to work without a server
or module loader. The build uses a MOBI-only `makeBook` in place of the upstream
multi-format function and rejects MOBI files whose PalmDOC encryption field is
nonzero. No network access is needed at runtime.

Retain `foliate-mobi.LICENSE.txt` and `fflate.LICENSE.txt` with this bundle.
