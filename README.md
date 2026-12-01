# EPUB · 离线电子书阅读器

一个无需构建的中文浏览器阅读器，支持 EPUB、MOBI、AZW3、TXT、PDF 和 Markdown。下载完整项目后，直接打开 `EPUB.html`，即可选择本机文件开始阅读。

阅读器使用随项目提供的本地解析组件，没有书籍上传接口，无需登录，也无需安装 npm 依赖或启动后端服务。

## 功能

- **多格式阅读**：通过“打开书籍”或拖放文件加载书籍与文档。
- **目录导航**：支持章节跳转；PDF 使用文档书签，没有书签时提供页码目录。
- **阅读与排版**：浅色 / 深色主题，宋体 / 黑体风格切换，14–26 px 字号调整；PDF 保留原始版式，禁用字体和字号控件。
- **进度恢复**：在当前浏览器保存阅读位置，最多保留最近使用的 20 本书的记录。
- **便捷操作**：上一页 / 下一页按钮、键盘快捷键，以及适配窄屏的目录抽屉。
- **稳定切换**：新文件加载或显示失败时，保留当前正在阅读的书籍。

## 支持的格式

| 格式 | 扩展名 | 阅读方式与说明 |
| --- | --- | --- |
| EPUB | `.epub` | 分页阅读，支持书内目录、主题和字体调整；进度可为精确值或估算值 |
| MOBI / AZW3 | `.mobi`、`.azw3` | 使用 Foliate 组件分页阅读，支持目录和内容量进度；不支持加密或受保护的文件 |
| TXT | `.txt` | 滚动阅读，识别部分独立成行的章节标题；支持 UTF-8、GB18030 和带 BOM 的 UTF-16 |
| PDF | `.pdf` | 单页渲染，按页计算进度，支持书签；不支持受密码保护的 PDF |
| Markdown | `.md`、`.markdown` | 渲染正文并从标题生成目录；原始 HTML 不执行，图片显示为文字占位，正文链接点击不跳转 |

格式支持取决于文件结构和解析组件；损坏文件或特殊排版的书籍可能无法正常显示。

## 快速开始

1. 从仓库的 **Code → Download ZIP** 下载项目并完整解压，或使用 Git 克隆：

   ```sh
   git clone https://github.com/chirophy/EPUB.git
   cd EPUB
   ```

2. 用现代浏览器打开项目根目录的 `EPUB.html`。请保留 `lib/` 和其他脚本文件的相对位置。
3. 点击左上角 **打开书籍**，或把文件拖入页面。
4. 使用目录、翻页按钮和排版控件阅读。刷新或重新打开页面后，再次选择原书即可尝试恢复上次的位置。

仓库不包含测试电子书，请自行准备阅读文件。离线阅读时，书籍应包含所需资源；书内引用的远程图片、字体或链接可能依赖网络。

### 操作与快捷键

| 操作 | 作用 |
| --- | --- |
| 打开书籍 / 拖入文件 | 打开一个本机书籍或文档 |
| 目录 | 展开或收起目录，点击条目跳转 |
| 上一页 / 下一页 | 翻页；TXT / Markdown 按约一屏滚动 |
| `←` / `→` | 上一页 / 下一页 |
| `T` | 切换浅色 / 深色主题 |
| `Esc` | 收起目录 |
| `A−` / `A+` | 减小 / 增大字号，PDF 不适用 |
| 宋体 / 黑体按钮 | 切换字体风格，实际字体取决于本机已安装的字体 |

输入控件获得焦点时，阅读快捷键不会接管输入。

## Debian 上使用 Docker 部署

服务器需要 Docker Engine 和 Compose 插件。如果已经克隆本仓库，进入仓库的 `docker/` 目录。如果单独部署，可以把 `docker/` 里的 `compose.yaml`、`Dockerfile`、`nginx.conf` 和整个 `site/` 一起复制到服务器的 `/root/epub/`，然后进入 `/root/epub`。以下命令都在 **含有 compose.yaml 的目录** 执行。

```sh
docker compose up -d --build
docker compose ps
curl -I http://127.0.0.1:8755/
```

首页应返回 `200 OK`。在浏览器访问 `http://服务器IP:8755/`，选择浏览器所在设备上的书籍即可阅读。Compose 服务名为 `reader`，容器名为 `epub-reader`，宿主机和容器端口均为 `8755`。

构建时镜像会标记为 `chirophy/epub:latest`。需要发布到 Docker Hub 时，使用有该仓库写入权限的账号执行以下命令：

```sh
docker login -u chirophy
docker compose push reader
```

## 阅读进度与本地数据

阅读器使用浏览器的 `localStorage` 保存主题、字号、字体偏好，以及书名、内容指纹、阅读位置、百分比和最后阅读时间。**书籍文件本身不会被持久保存**，所以每次重新打开页面后仍需选择文件。

- 书籍依据内容指纹识别，避免把同名、同大小但内容不同的文件当成同一本书。
- 最多保留最近使用的 20 本书的进度；超过数量时，移除较旧的记录。
- EPUB 的位置索引在后台生成。超过 16 MiB 或 350 个章节条目的 EPUB 使用估算进度；界面以“约”标识。这是精确进度索引的阈值，并非文件大小限制。
- MOBI / AZW3 按内容量计算进度，TXT / Markdown 按滚动位置计算，PDF 按页计算。
- 阅读记录不跨浏览器或设备同步。移动页面文件、改变访问地址、清除浏览器存储，或使用限制存储的隐私模式，都可能影响记录恢复。
- 如需清除记录，可在浏览器中删除该页面的本地存储；主题和排版偏好也会一并重置。

阅读器没有上传书籍的功能，但本地阅读记录包含书名等信息。共用设备时，可按需清除浏览器中的记录。

## 常见问题

**刷新后为什么没有自动打开上次的书？**

页面只保存阅读位置，不保存书籍文件。重新选择同一份文件后，会尝试恢复位置；若记录已失效，则从头开始。

**为什么进度显示“约”？**

部分 EPUB 使用章节内容量和当前页码估算百分比。符合条件的 EPUB 会在后台尝试建立精确位置索引，估算值不会被标为精确值。

**为什么 PDF 不能调整字体和字号？**

PDF 按原始页面渲染，保留固定版式，因此字体和字号控件禁用。

**为什么 Markdown 不显示图片？**

当前实现将图片转换为文字占位，并关闭原始 HTML；暂不提供图片展示和正文链接跳转。

**本地打开时，页面或 PDF 资源加载失败怎么办？**

先确认已完整解压项目、脚本和 `lib/` 都在原位置。如果浏览器限制本地文件资源访问，可在项目目录使用本地 HTTP 服务。例如，已安装 Python 时运行：

```sh
python -m http.server 8000 --bind 127.0.0.1
```

随后访问 `http://127.0.0.1:8000/EPUB.html`。该服务只绑定本机；这是兼容性排查方式，直接打开 HTML 仍是默认用法。HTTP 地址和本地文件地址的阅读记录不会自动共享。

## 项目结构

```text
EPUB.html          页面入口
style.css          界面、主题与响应式布局
script.js          文件加载、目录、导航、排版与进度管理
mobi-adapter.js    MOBI / AZW3 适配
text-adapter.js    TXT / Markdown 解码与正文视图
pdf-adapter.js     PDF 页面渲染与书签导航
icon.svg           本地标签页图标
lib/               解析组件、PDF 字体、CMap 与许可文件
tests/             Node.js 自动化测试
docker/            独立部署目录，含 Compose、Dockerfile、Nginx 配置及 site/ 静态文件
AGENTS.md          项目说明与修改约定
.gitignore         本地书籍、凭据和临时数据的排除规则
```

## 开发与测试

项目使用原生 HTML、CSS 和 JavaScript，没有构建步骤，也没有 `package.json`。测试需要 Node.js；单纯使用阅读器不需要 Node.js。

在项目根目录执行：

```sh
node --check script.js
node --check mobi-adapter.js
node --check text-adapter.js
node --check pdf-adapter.js
node --test tests/*.test.js
```

现有测试覆盖书籍切换失败与异步竞争、内容指纹、估算进度、MOBI / AZW3 适配、文本编码、Markdown 处理、PDF 书签与解析等行为。

涉及阅读功能的修改，还应在浏览器中验证各格式的打开、目录跳转、前后翻页、适用的主题与字体切换、刷新后恢复进度、无效文件报错，以及大文件的加载表现。保持脚本加载顺序：第三方组件先加载，随后加载适配器，最后加载 `script.js`。

## 依赖与许可

项目随附 epub.js、JSZip、Foliate MOBI bundle、fflate、PDF.js 和 markdown-it。PDF.js 所需的字体与 CMap 也位于 `lib/`，运行时无需从 CDN 下载解析组件。

组件来源与已有许可说明：

- [Foliate MOBI bundle 来源及构建说明](lib/foliate-mobi.SOURCE.md)
- [PDF.js 与 Markdown 组件说明](lib/document-libraries.SOURCE.md)
- [Foliate 许可](lib/foliate-mobi.LICENSE.txt)、[fflate 许可](lib/fflate.LICENSE.txt)
- [PDF.js 许可](lib/pdfjs.LICENSE.txt)、[markdown-it 许可](lib/markdown-it.LICENSE.txt)
- JSZip 的版本与许可说明见 `lib/jszip.min.js` 文件头；PDF 字体和 CMap 的许可文件位于各自目录。

本仓库目前没有项目整体的 `LICENSE` 文件。第三方组件的许可应分别查阅，分发时保留相关许可文本。

## 提交文件说明

`.gitignore` 已排除电子书、PDF、环境配置、私钥与证书，以及常见数据库、浏览器会话、日志和本地归档文件。测试书籍保留在本地，不提交到仓库。

忽略规则只对 Git 的未跟踪文件生效；GitHub 网页手工上传时，应自行排除书籍和其他本地数据。

