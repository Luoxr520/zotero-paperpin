# PaperPin · Zotero 论文贴图与公式

一边读 PDF，一边在空白处写下推导。可手动插入可编辑公式、粘贴截图，或把印刷公式识别成 LaTeX。原始 PDF 保持不变。

**[下载插件 1.1.0](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.1.0/PaperPin-1.1.0.xpi)** · [可选的 Windows x64 识别组件](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.1.0/PaperPin-OCR-Windows-x64-1.1.0.zip) · [发布页](https://github.com/Luoxr520/zotero-paperpin/releases/tag/v1.1.0) · [校验值](dist/SHA256SUMS.txt) · [English](#english)

> **Zotero 11 桌面端 · 公开测试版**  
> 已通过静态校验、模拟阅读器测试和独立 Windows OCR 测试。尚未在实际 Zotero 进程中验证安装、跨进程通信和重启恢复。请先用非重要文档试用。旧版用户升级前请备份 paperpin-v1。

## 1　安装插件

下载 XPI，无需解压。在 Zotero 选择 **工具 → 插件 → 齿轮 → 从文件安装插件**。打开内置 PDF 阅读器，在工具栏找到 **贴图** 和 **公式**。如果按钮未出现，请关闭并重新打开 PDF。沿用原插件 ID 和数据目录。

## 2　手动插入公式

不需要 OCR 组件。点击 **公式 → 插入公式**，选择分式、根号、上下标、求和、积分、极限、向量、偏导或矩阵模板。可选中已有表达式，再点根号或分式。也可直接输入不带美元符号的 LaTeX，例如

```tex
\int_{0}^{1} x^2\,dx=\frac{1}{3}
```

检查排版预览后点 **插入到页面**，在空白处单击。拖动公式移动，拖动右下角等比缩放，双击继续编辑。双栏论文可以先点 **贴图 → 打开右侧留白**。内置编辑器支持常用 LaTeX 子集，安装识别组件后还可调用本地扩展排版。

## 3　框选识别公式（可选）

1. 下载 Windows x64 识别组件，解压到可写的固定位置，在 PaperPin-OCR 目录双击 **Install.cmd**。首次联网安装，看到 **Ready** 后复制显示的路径。
2. 在 **公式 → 本地组件设置** 粘贴路径并确认。仅连接你信任的目录。详见[组件说明](ocr/README.md)。
3. 选择 **公式 → 框选识别 PDF 公式**，拖框圈出一行印刷公式。也可选择 **识别剪贴板公式**，或在已有贴图上点击 **ƒx**。
4. 对照截图检查结果。可以编辑源码、复制 LaTeX、行内或独立公式、MathML，或点 **插入到页面** 把结果作为可编辑公式放到空白处。

识别走本地 CPU，首次安装后可离线运行。请放大页面再框选，避开公式编号和正文。手写、多行推导、密集矩阵、上下标等可能出错。复制到其他编辑器时，请选择对方支持的公式格式。

## 用一张截图试试

在 Windows 按 **Win + Shift + S** 截取一段推导，回到 Zotero，单击 PDF 正文后按 **Ctrl + V**。看到预览时，在公式旁单击放置。页面太挤时，先选 **贴图 → 打开右侧留白**，也可以直接拖动已有图片到留白区。

| 操作 | 方法 |
| --- | --- |
| 导入本地图片 | 贴图 → 从文件添加图片，支持 PNG、JPEG、WebP |
| 调整位置或大小 | 拖动图片移动，拖动右下角绿色三角等比缩放 |
| 查看细节 | 双击放大，单击切换原始尺寸，按 Esc 关闭 |
| 腾出空间 | 悬停后点减号折叠，单击标签展开 |
| 查找贴图 | 在「贴图」菜单按页码跳转 |
| 取消或删除 | 放置前按 Esc，放置后点 × 并确认。删除无法撤销 |

如果快捷键没有反应，先退出文字输入框，再尝试「贴图 → 粘贴截图」或从文件导入。单图输入和保存后的 PNG 分别限制为 16 MiB，最多 3200 万像素。长边超过 4096 像素会缩小。

## 数据与限制

- 贴图、公式和坐标保存在 Zotero 数据目录的 `paperpin-v1/<库编号>-<附件键>/` 下。看到「已保存到本机」后，可关闭再打开论文核对位置。备份时请关闭 Zotero，复制整个 `paperpin-v1` 文件夹。
- 贴图与公式只在本机显示，不随 Zotero 同步，也不会出现在原生 PDF 打印、导出或分享中。卸载插件或删除论文不会自动清理这些图片。
- 插件不上传截图或论文。截图以普通 PNG 文件保存。Zotero 检查插件更新时会访问 GitHub。
- 推荐使用连续单页布局。分屏只支持主视图。双页同排、旋转页面或替换 PDF 后，定位可能不准确。
- [提交问题](https://github.com/Luoxr520/zotero-paperpin/issues/new)时请写明操作系统、Zotero 版本、插件版本和复现步骤，隐藏私密文献及个人路径。

## English

[Download the XPI](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.1.0/PaperPin-1.1.0.xpi) for Zotero 11 desktop. Open **Tools → Plugins → gear → Install Plugin From File**. The UI is in Chinese. Select **公式 → 插入公式** to insert a formula without a model. Use a template or type LaTeX, click **插入到页面**, then click a blank area. Double-click to edit. **贴图 → 打开右侧留白** opens a virtual margin. Ctrl+V pastes an image.

For optional offline OCR on Windows x64, [download the helper](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.1.0/PaperPin-OCR-Windows-x64-1.1.0.zip). Extract to a permanent location and run Install.cmd once with internet access. Connect the trusted path shown after Ready under **公式 → 本地组件设置**. Select **公式 → 框选识别 PDF 公式** and drag around a single printed equation. Verify the output. Screenshots are processed locally. The helper is a separate download.

Local overlays in the Zotero data directory under `paperpin-v1` are excluded from sync, printing and PDF export. This is a preview release. Live Zotero integration is unverified.

## 构建与验证 / Development

使用 Python 3.9+ 和 Node.js，在仓库根目录运行以下命令。

```sh
node --check src/bootstrap.js
python build.py
```

构建脚本生成 `dist/` 中的XPI、可选组件 ZIP 与校验值，并同步更新 `updates.json`。打开 [tests/smoke.html](tests/smoke.html) 的本地副本运行模拟测试，保留目录结构。测试使用模拟剪贴板和内存存储，出现模拟磁盘写满警告属于预期，最后应显示 `DONE`。

[MIT License](LICENSE)
