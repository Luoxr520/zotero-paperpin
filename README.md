# PaperPin · 论文贴图

在 Zotero 11 里读论文时，把公式推导、示意图或截图放在对应的段落旁。双栏排版没有空位时，打开右侧留白。滚动文档时，图片跟着页面移动，原始 PDF 保持不变。

**[下载 PaperPin 1.0.2 安装包](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.0.2/PaperPin-1.0.2.xpi)** · [发布页](https://github.com/Luoxr520/zotero-paperpin/releases/tag/v1.0.2) · [备用下载](https://github.com/Luoxr520/zotero-paperpin/raw/refs/heads/main/dist/PaperPin-1.0.2.xpi) · [SHA-256](dist/SHA256SUMS.txt) · [反馈问题](https://github.com/Luoxr520/zotero-paperpin/issues) · [English](#english)

> **公开测试版 · Zotero 11 桌面端**  
> 已做安装清单静态校验和模拟阅读器测试。尚未完成真实 Zotero 中的安装、系统剪贴板和重启恢复验证。请先用一张非重要截图试用，保留图片原件。

## 安装

1. 下载上方的 `.xpi` 文件，无需解压。若浏览器尝试自行安装，右键链接选择「链接另存为」。
2. 在 Zotero 桌面端打开 **工具 → 插件 → 齿轮 → 从文件安装插件**，选择刚下载的 XPI。
3. 用内置阅读器打开一篇 PDF，找到工具栏上的 **贴图**。安装时已打开的文档可以关闭后重新打开。
4. 使用 1.0.0 或 1.0.1 的用户，请手动安装一次 1.0.2。新版沿用原插件 ID 和数据目录。从这个版本起，Zotero 可通过 GitHub 上的 [更新清单](updates.json) 检查后续版本。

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

- 图片和坐标保存在 Zotero 数据目录的 `paperpin-v1/<库编号>-<附件键>/` 下。看到「已保存到本机」后，可关闭再打开论文核对位置。备份时请关闭 Zotero，复制整个 `paperpin-v1` 文件夹。
- 图片只在本机显示，不随 Zotero 同步，也不会出现在原生 PDF 打印、导出或分享中。卸载插件或删除论文不会自动清理这些图片。
- 插件不上传截图或论文。截图以普通 PNG 文件保存。Zotero 检查插件更新时会访问 GitHub。
- 推荐使用连续单页布局。分屏只支持主视图。双页同排、旋转页面或替换 PDF 后，定位可能不准确。
- [提交问题](https://github.com/Luoxr520/zotero-paperpin/issues/new)时请写明操作系统、Zotero 版本、插件版本和复现步骤，隐藏私密文献及个人路径。

## English

PaperPin is a **public test build for Zotero 11 desktop**. [Download the XPI](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.0.2/PaperPin-1.0.2.xpi), then choose **Tools → Plugins → gear → Install Plugin From File**. The interface is currently in Chinese.

Open a PDF, click in the document, press **Ctrl+V** and click to place a screenshot. Use **贴图 → 打开右侧留白** for a virtual right margin. Drag to move, drag the bottom-right corner to resize, and double-click to zoom. Use **贴图 → 从文件添加图片** if clipboard access fails.

Overlays stay in the local Zotero data directory under `paperpin-v1`. They are excluded from Zotero sync, PDF printing and export. Back them up separately. Installation and persistence have not been verified in a live Zotero instance.

## 构建与验证 / Development

使用 Python 3.9+ 和 Node.js，在仓库根目录运行以下命令。

```sh
node --check src/bootstrap.js
python build.py
```

构建脚本生成 `dist/` 中的安装包与校验值，并同步更新 `updates.json`。打开 [tests/smoke.html](tests/smoke.html) 的本地副本运行模拟测试，保留目录结构。测试使用模拟剪贴板和内存存储，出现模拟磁盘写满警告属于预期，最后应显示 `DONE`。

[MIT License](LICENSE)
