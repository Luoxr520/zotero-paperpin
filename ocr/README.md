# PaperPin OCR · Windows 10/11 x64

手动插入公式和贴图只需 XPI。本组件提供可选的离线公式识别。

1. 解压整个 ZIP，把 **PaperPin-OCR** 文件夹放入可写的固定目录。不要在压缩包内运行或安装到网络盘。
2. 双击 **Install.cmd**。无需管理员权限，首次联网下载模型和依赖，建议预留 2 GB。出现 **Ready** 后复制窗口中显示的完整路径。
3. 在 Zotero 中打开 PDF，点 **公式 → 本地组件设置**，粘贴路径，选择「连接并继续」。仅连接可信目录，插件会运行其中的 Python 和 worker.py。
4. 先点 **公式 → 识别自检**，确认内置样图能识别出 x+y=2。再选择 **公式 → 框选识别 PDF 公式**，框住单行印刷公式。避开编号和正文。也可先用系统截图再选「识别剪贴板公式」。请检查识别结果。

## 目录与隐私

cache 存下载缓存，tools 存 uv，python 存独立解释器，runtime 存依赖，models 存模型。安装器会核对 uv 压缩包和模型的 SHA-256。装好后请勿移动文件夹。路径设置和笔记仍由 Zotero 管理。

默认通过本机子进程的标准输入输出传递截图和结果，无需开放端口。若通信失败，可以在 **公式 → 识别自检** 手动开启兼容模式。兼容模式在本组件的 `cache/paperpin-job-*` 文件夹临时保存输入与结果，完成后尝试删除。请使用未同步的本机目录。若异常中断，请检查是否有残留文件。

下载中断可再次运行 Install.cmd。如提示缺少 DLL，检查 Microsoft Visual C++ 2015–2022 x64 运行库。要移除组件，先到「本地组件设置」点「断开」，结束识别后再移除专用的 PaperPin-OCR 文件夹。

## 第三方项目

- [RapidLaTeXOCR](https://github.com/RapidAI/RapidLaTeXOCR) · [模型](https://github.com/RapidAI/RapidLaTeXOCR/releases/tag/v0.0.0) · [LaTeX-OCR](https://github.com/lukas-blecher/LaTeX-OCR)
- [ONNX Runtime](https://github.com/microsoft/onnxruntime) · [latex2mathml](https://github.com/roniemartinez/latex2mathml)
- [uv](https://github.com/astral-sh/uv) · [Python](https://www.python.org/) · [依赖列表](requirements.txt)

ZIP 只含 PaperPin 脚本和说明。安装时获取的第三方软件及模型适用各自的许可。
