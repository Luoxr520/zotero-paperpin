## PaperPin 1.2.1 · 公式截图与本机识别修复

**只需更新 [PaperPin-1.2.1.xpi](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.2.1/PaperPin-1.2.1.xpi)**。已安装 1.1.0 或 1.2.0 识别组件的用户不用重新下载模型。第一次安装识别功能可下载下方的 Windows x64 ZIP。

1. 选择 **公式 → 识别自检**，用内置样图检查本机通信和模型。
2. 若启动或通信失败，点 **改用兼容模式** 再试。此模式需主动确认，在组件的 cache 文件夹短暂保存请求与结果，完成后尝试删除。请使用非同步目录，异常退出可能留下临时文件。
3. 自检通过后选 **框选识别 PDF 公式**。插件优先从原页高清取图，跳过空白图层。可切换 **增强识别、换尺寸识别、原图重试** 比对结果。

模型沿用 RapidLaTeXOCR。复杂上下标、积分、矩阵和长根式仍可能出错，请核对原图。已通过模拟阅读器和 Windows 独立组件测试，尚未在 Zotero 进程内验证。

[排查说明](https://github.com/Luoxr520/zotero-paperpin#readme) · [反馈](https://github.com/Luoxr520/zotero-paperpin/issues)
