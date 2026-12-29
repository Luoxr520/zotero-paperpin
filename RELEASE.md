## PaperPin 1.4.0 · 在线公式识别

**[下载 PaperPin-1.4.0.xpi](https://github.com/Luoxr520/zotero-paperpin/releases/download/v1.4.0/PaperPin-1.4.0.xpi)**。在 Zotero 11 选择 **工具 → 插件 → 齿轮 → 从文件安装插件**。

本版移除离线 OCR 及依赖 Python 的扩展排版，仅需安装 XPI。不会启动或删除旧组件。文字、手写、贴图、裁剪和内置公式编辑仍可离线使用。部分复杂 LaTeX 命令只能复制源码。

1. 在[智谱密钥管理](https://bigmodel.cn/usercenter/proj-mgmt/apikeys)创建个人的 **模型标准 API** 密钥。
2. 打开 PDF，在 **公式 → 在线识别设置** 中粘贴密钥，点 **使用密钥**。默认只在本次运行生效，可勾选本机加密保存。点击 **发送样图自检** 可单独测试连接。
3. 用 **公式 → 框选识别 PDF 公式** 选取一行，先核对图片，再点 **发送到智谱识别**。彩色高亮、深色底或阴影可试 **复杂背景**。返回的 LaTeX 可以修改、复制，排版成功后可以插入页面。

仅在点击发送后把预览图片发给智谱，请勿上传敏感内容。固定使用官方当前列为免费的 [GLM-4.6V-Flash](https://docs.bigmodel.cn/cn/guide/models/free/glm-4.6v-flash)，可能限流或调整政策。无自动重试或付费回退。

通过打包校验与 123 项模拟阅读器检查。在线接口使用模拟响应，尚未用真实密钥或实际 Zotero 进程验证。请核对识别结果。

[设置图与说明](https://github.com/Luoxr520/zotero-paperpin#readme) · [反馈](https://github.com/Luoxr520/zotero-paperpin/issues)
