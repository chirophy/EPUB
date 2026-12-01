# 电子书阅读器项目说明

## 项目定位

这是一个无需运行构建步骤的中文离线阅读器。直接用现代浏览器打开 `EPUB.html`，通过“打开书籍”或拖放选择本机 EPUB、MOBI、AZW3、TXT、PDF、Markdown 文件。页面不上传书籍；EPUB 由本地 epub.js 渲染，MOBI/AZW3 由 Foliate 组件渲染，PDF 由 PDF.js 渲染，TXT/Markdown 由本地文本视图渲染。

## 文件与运行方式

- `EPUB.html`：页面结构和脚本入口。第三方库必须先于相应 adapter，所有 adapter 必须先于 `script.js` 加载。
- `icon.svg`：本地浏览器标签页图标，保持离线可用。
- `style.css`：应用界面、明暗主题和窄屏布局。
- `script.js`：各格式共用的文件加载、目录、翻页、排版设置和阅读进度。
- `mobi-adapter.js`：将 Foliate 的 MOBI/AZW3 视图接入阅读器接口。
- `text-adapter.js`：TXT/Markdown 解码、排版、目录和滚动进度。Markdown 原始 HTML 禁用，图片用文字占位。
- `pdf-adapter.js`：PDF 页面渲染、书签、翻页和页码进度。PDF 保留原始版式，字号与字体控件禁用。
- `lib/`：随项目提供的第三方压缩版脚本及 PDF 字体/CMap 资源。Foliate bundle 的来源、改动和许可见 `lib/foliate-mobi.SOURCE.md`；PDF.js 与 markdown-it 的来源、许可见 `lib/document-libraries.SOURCE.md` 和对应许可文件。
- 手工验证用样书由开发者在本地准备。提交文件和制作镜像时排除样书、本地阅读记录及审计备份。

### Docker 部署维护

- 根目录的 HTML、CSS、图标、业务脚本和 `lib/` 是阅读器源文件。修改其中任何文件时，同步更新 `docker/site/` 下的对应副本，保留第三方许可和 PDF 资源的相对路径。
- `docker/` 是独立构建上下文。Debian 上单独部署时，将其中内容整体复制到 `/root/epub/`。在含 `compose.yaml` 的目录执行 `docker compose config -q`、`docker compose up -d --build`，再用 `curl -I http://127.0.0.1:8755/` 检查 Nginx 首页。
- Compose 服务为 `reader`，容器为 `epub-reader`，镜像为 `chirophy/epub:latest`。调整端口时同步核对 Compose 映射、Nginx 监听端口、Dockerfile 的 `EXPOSE` 和 README。

没有 `package.json` 或服务端；测试使用 Node 内置测试运行器。优先用浏览器直接打开 `EPUB.html` 验证。若浏览器限制本地资源，可在根目录运行 `python -m http.server 8000 --bind 127.0.0.1`，再打开 `http://127.0.0.1:8000/EPUB.html`。分别记录直接打开和 HTTP 下的验证结果。不要引入 CDN 或联网运行要求，除非任务明确要求。

## 当前实现要点

- `script.js` 将各格式共用的阅读器行为集中在一个 `EpubReader` 类中，书籍识别和 EPUB 章节权重由同文件的辅助函数计算。其他格式的阅读位置由对应 adapter 映射到此接口。
- 阅读进度按书籍内容指纹区分，使用浏览器 `localStorage` 保存；目前最多保留 20 本书的进度。优先使用 SHA-256，Web Crypto 不可用时使用本地双哈希。旧版“文件名 + 字节大小”进度记录会保留在存储中，但不会自动用于恢复，以免错误匹配不同内容的书。书籍文件本身不持久化，重新打开页面后仍需重新选择文件。
- 新书先在隐藏的阅读层完成加载与显示；失败时保留当前书。小 EPUB 尝试生成 locations 获取精确百分比；大 EPUB 按章节内容量和当前页码估算。MOBI/AZW3 使用 Foliate 的内容量进度，TXT/Markdown 使用滚动进度，PDF 按页计算。估算值以“约”标识。加密的 Kindle 文件和受密码保护的 PDF 不支持，需给出明确错误。
- 主题、字号和字体偏好也存于 `localStorage`。EPUB 正文位于 epub.js 创建的 iframe，修改外层 CSS 不一定能改变书内样式。

## 修改与检查约定

1. 保持离线可直接打开的特性和现有中文界面；新增功能同时检查桌面与窄屏布局。
2. 涉及书籍切换、异步加载或进度时，检查旧任务是否还能回写到新书；核对恢复位置、百分比和本地存储格式。
3. 涉及主题或字体时，分别检查外层界面和 EPUB iframe 内容，并在跨章节后复查。
4. 执行下列语法检查及全量测试。再用浏览器手工验证各格式的打开、目录跳转、前后翻页、适用的主题/字体切换、刷新后重新选择书籍恢复位置，以及无效文件报错。大书再检查加载和进度表现。
5. 阅读器行为集中在一个 `EpubReader` 类中。修改加载流程时保持“候选书显示成功后才切换”的顺序，并在取消或失败时释放候选资源。

## 本地验证

以下命令在项目根目录的 PowerShell 中执行，实测 Node.js 24.13.1。项目没有依赖安装或构建步骤。

```powershell
Get-ChildItem *.js, tests/*.js | ForEach-Object { node --check $_.FullName; if ($LASTEXITCODE) { throw $_.FullName } }
node --test tests/*.test.js
```
