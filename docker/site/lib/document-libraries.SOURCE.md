# 本地文档解析组件

- `pdf.min.js`、`pdf.worker.min.js`、`pdfjs-cmaps/` 和 `pdfjs-standard_fonts/` 来自 Mozilla `pdfjs-dist` 3.11.174 npm 包。PDF.js 按 Apache License 2.0 授权，许可文本见 `pdfjs.LICENSE.txt`。运行时只读取本目录文件。
- `markdown-it.min.js` 来自 `markdown-it` 14.1.0 npm 包。按 MIT License 授权，许可文本见 `markdown-it.LICENSE.txt`。解析选项关闭原始 HTML；图片用文字占位，不主动加载远程资源。

PDF 页面用 Canvas 保留原始版式，字号和字体设置对 PDF 禁用。受密码保护的 PDF 不支持。TXT 优先用 UTF-8 解码，失败时尝试 GB18030；UTF-16 BOM 也受支持。
