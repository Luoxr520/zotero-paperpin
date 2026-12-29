# PaperPin · Zotero 论文贴图与公式

把公式、手写笔记和截图放到论文的空白处或右侧留白。双击可以修改笔记或裁剪截图。想把公式截图转为 LaTeX 时，可选择发送到智谱免费视觉模型。原始 PDF 保持不变。

**[下载插件 1.4.0](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.4.0/PaperPin-1.4.0.xpi)** · [发布页](https://github.com/Luoxr520/zotero-paperpin/releases/tag/v1.4.0) · [校验值](dist/SHA256SUMS.txt) · [English](#english)

> **Zotero 11 桌面端 · 公开测试版**  
> 已通过静态校验和模拟阅读器测试。测试使用模拟 API 响应，未在真实 Zotero 进程或智谱账号中验证。旧版用户升级前请备份 paperpin-v1。

## 1　安装插件

下载 XPI，无需解压。在 Zotero 选择 **工具 → 插件 → 齿轮 → 从文件安装插件**。打开内置 PDF 阅读器，在工具栏找到 **贴图** 和 **公式**。如果按钮未出现，请关闭并重新打开 PDF。沿用原插件 ID 和数据目录。

从 1.3.x 或更早版本升级，只需更新 XPI。从 1.4.0 起取消本地 OCR 和 Python 扩展排版。不会调用或卸载已安装的旧组件。手动输入公式、手写、贴图和裁剪仍可离线使用。仅识别图片时需要联网和个人 API 密钥。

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

*上图为模拟阅读器中的操作示例。手动编辑完全离线。*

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

图形工具栏提供 103 个结构模板和常用公式。输入框可以嵌套，固定符号或复杂源码不一定能全部还原为分格。这里的图形编辑基于 MathML 与 LaTeX 子集，未实现手写转公式、完整 UnicodeMath 解析或 DOCX 导出。遇到尚不支持的命令，可先复制源码或修改为支持的写法。LaTeX 模式可直接粘贴不带美元符号的源码，例如

```tex
\int_{0}^{1} x^2\,dx=\frac{1}{3}
```

## 4　在线识别公式（可选）

PaperPin 固定调用智谱 [GLM-4.6V-Flash](https://docs.bigmodel.cn/cn/guide/models/free/glm-4.6v-flash)。官方目前列为免费视觉模型。平台可能限流或调整免费政策，实际以[平台定价](https://open.bigmodel.cn/pricing)为准。请求失败时不会自动重试、切换模型或切换服务。

### 第一次设置

![在线识别设置与样图自检，模拟阅读器截图](docs/online-settings.png)

1. 在[智谱密钥管理](https://bigmodel.cn/usercenter/proj-mgmt/apikeys)创建 **模型标准 API** 密钥。个人套餐或团队套餐密钥不能通用。详见[官方快速开始](https://docs.bigmodel.cn/cn/guide/start/quick-start)。
2. 打开一篇 PDF，点 **公式 → 在线识别设置**。粘贴密钥，点 **使用密钥**。默认退出 Zotero 即失效。勾选 **在本机加密记住** 后，插件使用 Zotero 的系统密钥库加密。若加密不可用，取消勾选后仅在本次使用。
3. 点 **发送样图自检**。这一步只向智谱发送内置的 `x+y=2` 样图。也可以直接开始框选。

### 识别、修改与插入

1. 选择 **公式 → 框选识别 PDF 公式**，圈出一条公式。也可以选 **识别剪贴板公式**，或在贴图上点 **ƒx**。先裁剪再识别，就只会处理裁剪范围。
2. 预览默认显示 **原图**。可以切换 **增强图、复杂背景、放大净图**。阴影、渐变、高亮或网格覆盖公式时，试试 **复杂背景**。留意细分数线和上标有没有被一起去除。切换预览只在本机进行。
3. 点击 **发送到智谱识别**，会将当前预览对应的 PNG 和固定的转录指令交给智谱。切换图片后需再次点发送才会重新识别。可随时停止等待，已发送的信息无法撤回。
4. 核对结果，特别留意负号、根式、上下标、数字 1 和字母 I。视觉模型也可能补写原图没有的内容。可编辑或复制 LaTeX，排版预览成功后可复制 MathML 或插入页面。

### 常见问题

| 提示 | 处理方法 |
| --- | --- |
| key、auth、locked | 在 **在线识别设置** 里重新输入模型标准 API 密钥。加密失败时取消勾选本机保存 |
| limit、server、timeout | 稍后重试。限流时无需反复点击 |
| access、model | 在智谱平台确认当前账号能否使用 GLM-4.6V-Flash 及最新免费政策 |
| network | 检查能否连接 open.bigmodel.cn |
| 图片没有公式、结果太长 | 放大论文，缩小选区，排除编号和正文。选择其他预览后再次点发送 |
| 可复制源码但无法预览 | 本地排版仅支持 LaTeX 子集。先复制源码，或在插件中简化不支持的命令 |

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
- **仅点击发送时，预览图片才会离开本机。** 若使用剪贴板或贴图原图，预览可能包含整张截图。插件不会附带 PDF 文件、文献元数据、笔记、手动修改的源码或本机路径。服务商按其条款处理提交内容，请勿发送保密材料。贴图以普通 PNG 保存。Zotero 检查插件更新时会访问 GitHub。
- **清除密钥** 只移除插件保存的密钥。撤销密钥请在智谱平台办理。请勿在反馈、截图或仓库中公开个人密钥。
- 推荐使用连续单页布局。分屏只支持主视图。双页同排、旋转页面或替换 PDF 后，定位可能不准确。
- [提交问题](https://github.com/Luoxr520/zotero-paperpin/issues/new)时请写明操作系统、Zotero 版本、插件版本和复现步骤，隐藏私密文献及个人路径。

## English

[Download the XPI](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.4.0/PaperPin-1.4.0.xpi) for Zotero 11 desktop. Open **Tools → Plugins → gear → Install Plugin From File**. The UI is in Chinese. Select **公式 → 插入公式** to insert a formula without a model. Choose a gallery such as **分式** (fractions) and click a thumbnail. Fill the boxes, press Tab or Shift+Tab to move, and insert a nested structure or symbol at the cursor. Switch to LaTeX for direct source editing. Click **插入到页面**, then click a blank area. Double-click to edit. **贴图 → 打开右侧留白** opens a virtual margin. Ctrl+V pastes an image.

Choose **插入手写文字** for typed notes with local handwriting fonts, or **手写板** to draw with a pen or mouse. Formula styles preserve the source. Double-click a note or drawing to edit it. Hover over an image, select **裁剪**, adjust the selection, then click **应用裁剪**. Use **恢复原图** and apply again to restore it. Cropping retains the full image on disk and is unsuitable for redaction.

Online OCR is optional. Version 1.4.0 removes the Python helper. Create a [standard model API key](https://bigmodel.cn/usercenter/proj-mgmt/apikeys) and open **公式 → 在线识别设置**. Paste your own key, click **使用密钥**, and optionally send the built-in test image with **发送样图自检**. By default the key stays in memory. Encrypted storage is opt-in.

Select **公式 → 框选识别 PDF 公式**. Review the image and click **发送到智谱识别** to send it directly to Zhipu. The model is fixed to [GLM-4.6V-Flash](https://docs.bigmodel.cn/cn/guide/models/free/glm-4.6v-flash), currently listed as free. Availability, limits and pricing may change. No automatic retries or paid fallback. Avoid sensitive material. Check the returned LaTeX against the image. The smoke test uses mocked responses.

Local overlays in the Zotero data directory under `paperpin-v1` are excluded from sync, printing and PDF export. This is a preview release. Live Zotero integration is unverified.

## 构建与验证 / Development

使用 Python 3.9+ 和 Node.js，在仓库根目录运行以下命令。

```sh
node --check src/bootstrap.js
python build.py
```

构建脚本生成 `dist/` 中的 XPI 和校验值，并同步更新 `updates.json`。打开 [tests/smoke.html](tests/smoke.html) 的本地副本运行模拟测试，保留目录结构。测试使用模拟剪贴板、内存存储和模拟网络请求，出现模拟磁盘写满警告属于预期，最后应显示 `DONE`。

[MIT License](LICENSE)
