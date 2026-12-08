# 莆声

莆田话与普通话双向参考翻译。可输入普通话文字，两种方向都支持录音或上传最长 30 秒的音频。[打开莆声](https://cherler.github.io/putian-voice/)

## 使用

- **莆田话译普通话**默认用讯飞听写，再用百炼千问 Plus 将原文译成普通话。可以先接入讯飞查看听写，之后接入百炼翻译同一份原文。两项服务按所用账号分别结算。讯飞的方言清单明确列有莆仙话。[讯飞实时转写说明](https://static.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html)
- **仅用百炼**时选择「百炼翻译」，千问 Omni 直接接收录音并返回原话和参考译文。其方言表中的「福建话」没有明确区分莆仙话。[百炼音频理解](https://help.aliyun.com/zh/model-studio/qwen-omni)
- **普通话译莆田话**可输入文字或录一段普通话。文字由千问 Plus 翻译，录音由千问 Omni 处理。译文作为待母语者核对的候选说法。输入与本机某条已保存原声的普通话意思相符时可直接听该录音。有莆仙话本地系统语音的设备也能朗读译文。其他句子的方言发音目前可能不可用。[百炼语音合成语种](https://help.aliyun.com/zh/model-studio/tts-model/)
- **本机常用句**可匹配自己教过的九秒以内的短句。「教一句」保存声音特征和自己确认的意思。勾选保留原声可供反向播放。数据存在当前浏览器的 IndexedDB，删除该句会同时删除相关录音。

「接入设置」中的凭据只在当前标签页内存中使用。重新打开设置可以修改已填内容，密钥以圆点显示。刷新或关闭页面后需重新填写。百炼选择北京或新加坡及对应的 API Key。有专属 API Host 时可填业务空间 ID。提交时才调用云端。回听原声、匹配常用句和播放已保存的原声均可在本机完成。[百炼密钥](https://help.aliyun.com/zh/model-studio/get-api-key)

## 讯飞转写

GitHub Pages 使用讯飞「实时语音转写大模型」。在「接入设置」填入开通该服务的 APPID、APIKey 和 APISecret。浏览器在本机签名，分帧将 16 kHz 单声道 PCM 音频送到讯飞，收到完整听写后才提交文字翻译。本地完整版的服务端使用「录音文件转写大模型」，可续查已提交的订单。[实时转写](https://static.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html) · [文件转写](https://static.xfyun.cn/doc/spark/asr_llm/Ifasr_llm.html)

## 本地运行

需要 Node.js 22.13 或更高版本。在项目目录运行 npm install 和 npm run dev。使用终端显示的本机地址打开。麦克风需要 localhost 或 HTTPS。

也可以在项目根目录的私有 .dev.vars 文件中配置 DASHSCOPE_API_KEY，可选 BAILIAN_REGION（cn-beijing 或 ap-southeast-1）和 BAILIAN_WORKSPACE。讯飞对应 XFYUN_APP_ID、XFYUN_API_KEY、XFYUN_API_SECRET。修改后重新启动。部署到私有 Site 时使用同名服务端环境变量。

## GitHub Pages

推送到 `main` 后，GitHub Actions 会运行测试、执行 `npm run build:pages`，并把生成的 `dist-pages/` 发布到 Pages。构建和发布均无需百炼或讯飞密钥。

Pages 直接连接所选服务商，GitHub 只提供静态文件。刷新页面可清除密钥。录音可通过「保存原声」保存在自己的设备。[百炼密钥保护指南](https://help.aliyun.com/zh/model-studio/api-key-leak-prevention)
