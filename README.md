# PaperPin · Zotero 论文贴图与公式

把公式、手写笔记和截图放到论文的空白处或右侧留白。双击可以修改笔记或裁剪截图。选择本机识别组件后，还可以把一行印刷公式转换为 LaTeX。原始 PDF 保持不变。

**[下载插件 1.3.0](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.3.0/PaperPin-1.3.0.xpi)** · [可选的 Windows x64 识别组件](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.3.0/PaperPin-OCR-Windows-x64-1.3.0.zip) · [发布页](https://github.com/Luoxr520/zotero-paperpin/releases/tag/v1.3.0) · [校验值](dist/SHA256SUMS.txt) · [English](#english)

> **Zotero 11 桌面端 · 公开测试版**  
> 已通过静态校验、模拟阅读器测试和独立 Windows OCR 测试。尚未在实际 Zotero 进程中验证安装、跨进程通信和重启恢复。请先用非重要文档试用。旧版用户升级前请备份 paperpin-v1。

## 1　安装插件

下载 XPI，无需解压。在 Zotero 选择 **工具 → 插件 → 齿轮 → 从文件安装插件**。打开内置 PDF 阅读器，在工具栏找到 **贴图** 和 **公式**。如果按钮未出现，请关闭并重新打开 PDF。沿用原插件 ID 和数据目录。

从 1.1.0 或 1.2.x 升级只需安装新 XPI。已安装的识别组件和模型可继续使用。文字、手写板、裁剪、手动编辑公式都不依赖识别组件。

## 2　写一条手写笔记

![在模拟阅读器中输入两行文字，选择蓝色行楷并预览](docs/handwriting.png)

| 想做什么 | 操作 |
| --- | --- |
| 把打出来的字变成手写体 | **贴图 → 插入手写文字**。输入文字，可按回车换行，切换 **手写体** 或 **行楷** 和墨色，对照下方预览 |
| 插入手写风格的公式 | **公式 → 插入公式**。填好公式后在预览上方选字体和墨色。已有公式可双击后更改，识别的公式也能设置样式 |
| 保留自己的笔迹 | **公式 → 手写板**。用鼠标或触控笔书写，可选 5 种墨色、3 种粗细，也可整笔擦除、撤销和恢复 |

点 **插入到页面**，在纸面或右侧留白单击。拖动笔记可以移动，拖右下角等比缩放，双击继续编辑。

字体取自本机。中文会尝试使用楷体、华文行楷等，缺字时由系统替换。公式主要改变字母、数字和文字的外观，根号、分数线等仍用数学排版，复制的源码保持不变。手写板保存笔画，可以继续添写或擦除，不会自动转为文字或 LaTeX。

## 3　用图形工具栏插入公式

![PaperPin 的分式菜单、嵌套根号和排版预览，画面来自模拟阅读器](docs/formula-ribbon.png)

*上图为模拟阅读器中的操作示例。手动编辑完全离线，无需下载识别组件。*

### 试写一个分子里带根号的分式

1. 在 PDF 工具栏点 **公式 → 插入公式 → 分式 → 上下分式**。
2. 光标在分子时，点 **根式 → 平方根**，在根号里输入 `a+b`。按 **Tab** 进分母，输入 `c`。下方会预览排版效果。
3. 点 **插入到页面**，在论文空白处单击。双栏论文空间不足时，先选 **贴图 → 打开右侧留白**。
4. 拖动公式调整位置，拖右下角等比缩放。双击公式即可继续编辑。

### 编辑技巧

| 需要做什么 | 怎样操作 |
| --- | --- |
| 选择结构 | 展开分式、上下标、根式、积分、大型运算符、括号、函数、标注符号、极限和对数、运算符或矩阵，按缩略图选择 |
| 直接用现成公式 | 点 **常用公式** 选二项式展开、求根公式等。**分式** 下方还有导数、偏导数、π/2 等 |
| 插入符号 | 点符号表里的字符，用上下按钮翻页，或点 **⋯** 展开希腊字母、运算符和箭头等 |
| 把已有内容放进根号 | 在一个输入框里选中文字，再选 **根式 → 平方根** |
| 切换输入框 | **Tab** 向后，**Shift + Tab** 向前。也可以直接点框，在末尾按右方向键继续写 |
| 撤销和恢复 | 使用 **Ctrl + Z** 和 **Ctrl + Y**，或点编辑栏的箭头 |
| 精修源码 | 填完必填框后切换到 **LaTeX**，可直接修改预设中的固定部分。识别结果默认打开源码模式 |

图形工具栏提供 103 个结构模板和常用公式。输入框可以嵌套，固定符号或复杂源码不一定能全部还原为分格。这里的图形编辑基于 MathML 与 LaTeX 子集，未实现手写转公式、完整 UnicodeMath 解析或 DOCX 导出。安装识别组件后还可调用本地扩展排版。LaTeX 模式可直接粘贴不带美元符号的源码，例如

```tex
\int_{0}^{1} x^2\,dx=\frac{1}{3}
```

## 4　框选识别公式（可选）

1. 下载 Windows x64 识别组件，解压到可写的固定位置，在 PaperPin-OCR 目录双击 **Install.cmd**。首次联网安装，看到 **Ready** 后复制显示的路径。
2. 在 **公式 → 本地组件设置** 粘贴路径并确认。仅连接你信任的目录。详见[组件说明](ocr/README.md)。
3. 点 **公式 → 识别自检**。它先检查程序通信，再用内置图片识别 `x+y=2`，不会读取论文。通过后选 **公式 → 框选识别 PDF 公式**，拖框圈出一行印刷公式。也可选择 **识别剪贴板公式**，或在已有贴图上点击 **ƒx**。
4. 对照截图检查结果。默认选 **增强识别**。若底色不均匀，点 **复杂背景**，再用 **查看净图 / 查看原图** 对照笔画。点 **换尺寸识别** 或 **原图重试** 可以再试。可切换回本次已有的结果。可以编辑源码、复制 LaTeX、行内或独立公式、MathML，或点 **插入到页面** 把结果作为可编辑公式放到空白处。

**复杂背景** 会分区估算底色，减弱阴影、渐变、彩色高亮边缘和浅网格线，并尝试处理深色底和透明底。遇到图案和笔画重叠、细分数线缺失时，先缩小选区，再对比原图。净图只用于本次识别，保留截图时仍保存原始选区。

识别走本地 CPU，首次安装后可离线运行。请放大页面再框选，避开公式编号和正文。手写、多行推导、密集矩阵、上下标等可能出错。复制到其他编辑器时，请选择对方支持的公式格式。

### 截图空白或没有结果

| 现象 | 处理方法 |
| --- | --- |
| 识别框中看不到公式 | 确认 PDF 已加载，稍放大后重选。也可用 **Win + Shift + S** 截图后点 **公式 → 识别剪贴板公式** |
| `setup` | 选择同时含有 worker.py、paperpin-engine.json、runtime 和 models 的目录。使用 Git 克隆安装时通常是仓库中的 ocr 子目录 |
| `module`、`launch`、`pipe`、`reply` 或 `runtime` | 打开 **公式 → 识别自检**，点 **改用兼容模式**，同意后会重新自检。仍失败时请记下方括号中的代码和退出码 |
| `files` 或 `cleanup` | 检查所选组件的 cache 文件夹能否读写，并检查是否有遗留任务目录 |
| `install` | 检查依赖和模型是否完整。仅在安装确实不完整时，再运行 Install.cmd |
| 自检通过但有错字 | 比较不同识别结果，尤其核对数字 1、字母 I 和 l、负号、变量、积分限、根号范围和上下标。自检通过只表示模型可以处理样图 |

默认内存模式通过进程管道传递选区。**兼容模式需手动启用**，会将识别或扩展排版的输入和结果暂存在组件的 `cache/paperpin-job-*` 下，完成后尝试删除。请用未同步的本机目录，异常退出后可能有残留。可以从 **识别自检** 切回内存模式。

## 5　贴图、裁剪和恢复

在 Windows 按 **Win + Shift + S** 截取一段推导，回到 Zotero，单击 PDF 正文后按 **Ctrl + V**。看到预览时，在公式旁单击放置。页面太挤时，先选 **贴图 → 打开右侧留白**，也可以直接拖动已有图片到留白区。

| 操作 | 方法 |
| --- | --- |
| 裁剪 | 悬停图片点 **裁剪**，或双击放大再点 **裁剪**。拖动边角调整范围，框内拖动可移动选区，按住 Shift 拖动可重选。点 **应用裁剪** |
| 微调 | 点击选区后用方向键移动 1 像素，按住 Shift 加速 |
| 恢复原图 | 再点 **裁剪 → 恢复原图 → 应用裁剪** |
| 识别裁剪后的公式 | 应用裁剪后点贴图的 **ƒx**，只识别可见区域。改变选区后不会沿用其他范围的结果 |
| 导入本地图片 | 贴图 → 从文件添加图片，支持 PNG、JPEG、WebP |
| 调整位置或大小 | 拖动图片移动，拖动右下角绿色三角等比缩放 |
| 查看细节 | 双击放大，单击切换原始尺寸，按 Esc 关闭 |
| 腾出空间 | 悬停后点减号折叠，单击标签展开 |
| 查找贴图 | 在「贴图」菜单按页码跳转 |
| 取消或删除 | 放置前按 Esc，放置后点 × 并确认。删除无法撤销 |

**裁剪会保留完整贴图。** 插件在本机记录选区，随时可以恢复。请勿用裁剪遮盖敏感信息后分享数据文件。

如果快捷键没有反应，先退出文字输入框，再尝试「贴图 → 粘贴截图」或从文件导入。单图输入和保存后的 PNG 分别限制为 16 MiB，最多 3200 万像素。长边超过 4096 像素会缩小。

## 数据与限制

- 贴图、裁剪范围、公式、文字、手绘笔迹和坐标保存在 Zotero 数据目录的 `paperpin-v1/<库编号>-<附件键>/` 下。看到「已保存到本机」后，可关闭再打开论文核对位置。备份时请关闭 Zotero，复制整个 `paperpin-v1` 文件夹。
- 这些内容只在本机显示，不随 Zotero 同步，也不会出现在原生 PDF 打印、导出或分享中。卸载插件或删除论文不会自动清理这些图片。
- 插件不上传截图或论文。截图以普通 PNG 文件保存。Zotero 检查插件更新时会访问 GitHub。
- 推荐使用连续单页布局。分屏只支持主视图。双页同排、旋转页面或替换 PDF 后，定位可能不准确。
- [提交问题](https://github.com/Luoxr520/zotero-paperpin/issues/new)时请写明操作系统、Zotero 版本、插件版本和复现步骤，隐藏私密文献及个人路径。

## English

[Download the XPI](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.3.0/PaperPin-1.3.0.xpi) for Zotero 11 desktop. Open **Tools → Plugins → gear → Install Plugin From File**. The UI is in Chinese. Select **公式 → 插入公式** to insert a formula without a model. Choose a gallery such as **分式** (fractions) and click a thumbnail. Fill the boxes, press Tab or Shift+Tab to move, and insert a nested structure or symbol at the cursor. Switch to LaTeX for direct source editing. Click **插入到页面**, then click a blank area. Double-click to edit. **贴图 → 打开右侧留白** opens a virtual margin. Ctrl+V pastes an image.

Choose **插入手写文字** for typed notes with local handwriting fonts, or **手写板** to draw with a pen or mouse. Formula styles preserve the source. Double-click a note or drawing to edit it. Hover over an image, select **裁剪**, adjust the selection, then click **应用裁剪**. Use **恢复原图** and apply again to restore it. Cropping retains the full image on disk and is unsuitable for redaction.

For optional offline OCR on Windows x64, [download the helper](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.3.0/PaperPin-OCR-Windows-x64-1.3.0.zip). Extract to a permanent location and run Install.cmd once with internet access. Connect the trusted path shown after Ready under **公式 → 本地组件设置**. Select **公式 → 框选识别 PDF 公式** and drag around a single printed equation. For shadows, highlights or grid lines, try **复杂背景**. Compare the processed image (**查看净图**) with the original (**查看原图**). Verify the output. Screenshots are processed locally. The helper is a separate download.

Run **公式 → 识别自检** to test the engine on a built-in sample. When subprocess communication fails, **改用兼容模式** enables an optional local file transport. It uses temporary request and result files under the engine's cache directory. Use a non-synced folder. Interrupted jobs may leave files behind. Check the formula against the original image. The engine can misread symbols and complex equations.

Local overlays in the Zotero data directory under `paperpin-v1` are excluded from sync, printing and PDF export. This is a preview release. Live Zotero integration is unverified.

## 构建与验证 / Development

使用 Python 3.9+ 和 Node.js，在仓库根目录运行以下命令。

```sh
node --check src/bootstrap.js
python build.py
```

构建脚本生成 `dist/` 中的 XPI、可选组件 ZIP 与校验值，并同步更新 `updates.json`。打开 [tests/smoke.html](tests/smoke.html) 的本地副本运行模拟测试，保留目录结构。测试使用模拟剪贴板和内存存储，出现模拟磁盘写满警告属于预期，最后应显示 `DONE`。

[MIT License](LICENSE)
