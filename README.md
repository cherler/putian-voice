# 莆声

莆田话与普通话同页互译。可以在普通话一侧打字，两边都可以录音或上传最长 30 秒的音频。[打开莆声](https://cherler.github.io/putian-voice/)

## 验收约定

- 打开翻译台就能使用两个方向。一边输入、重试或更换录音时，另一边保留原句和结果。两个方向共用服务设置。
- 凭据默认只用于当前标签页。勾选「在这台设备记住」后，使用同一浏览器再次打开即可使用该服务。移除该服务的凭据后，重新打开应恢复为待接入。
- 听写原文、机器译文和本机常用句标明来源。评估新句翻译时，测试录音和答案都要留出。已教过的录音单独检验匹配与回放。

## 使用

- **莆田话译普通话**可以用讯飞听写，接入百炼后将文字译成普通话。听错了可点「校正听写」修改文字并重译，原始听写保留供对照。重译只发送文字。讯飞明确将莆仙话列入自动方言识别清单。两项服务按所用账号分别结算。[讯飞实时转写说明](https://www.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html)
- **仅接入百炼**时两边默认都可以使用百炼。千问 Omni 能直接接收录音，其方言表中的「福建话」未细分莆仙话。[百炼音频理解](https://help.aliyun.com/zh/model-studio/qwen-omni)
- **普通话译莆田话**可输入文字或录一段普通话。文字由千问 Plus 翻译，录音由千问 Omni 处理。译文作为待母语者核对的候选说法。输入与本机某条已保存原声的普通话意思相符时可直接听该录音。有莆仙话本地系统语音的设备也能朗读译文。其他句子的方言发音目前可能不可用。[百炼语音合成语种](https://help.aliyun.com/zh/model-studio/tts-model/)
- **本机常用句**可匹配自己教过的九秒以内的短句。上传或录音后有匹配即显示已确认的意思，无需 API。「教一句」保存声音特征和自己确认的意思。勾选保留原声可供反向播放。数据存在当前浏览器的 IndexedDB，删除该句会同时删除相关录音。

「接入设置」对两个翻译方向生效。每个服务可单独选择「本次使用」或「在这台设备记住」。后者使用 Web Crypto 的 AES-GCM 和不可导出密钥，将加密凭据保存在该浏览器的 IndexedDB。解密密钥也在同源存储中，同源脚本或能使用这个浏览器配置的人仍可能调用服务。请在自己的设备上启用。取消勾选并保存可改为仅本页使用，也可以直接移除该服务的凭据。百炼可选择北京或新加坡，有专属 API Host 时可填业务空间 ID。[百炼密钥](https://help.aliyun.com/zh/model-studio/get-api-key)

## 翻译效果怎么核对

新录音用独立的普通话意思判断人物、动作、否定和问句是否传达正确。一个可重复的例子是乡音苑「一二三木头人」的《莆田的一个故事》（2013）9.59–12.75 秒，参考意思为两人过几天结婚。本机 Qwen3-ASR-0.6B 的量化版误听为「个姑娘咬，心不高兴了。」。另一个说话人 Corey 的录音里，模型识别出「手机套餐」，也漏掉了关键信息。两份录音按来源页标注为莆田小片，仅用于独立核对。播放他人的录音请遵循来源的许可。[第一份录音与对译](https://phonemica.net/x/5437482a2bd553180882ab2f/0) · [第二份录音与对译](https://phonemica.net/x/5437480a2bd553180882aae4/0) · [乡音苑使用条款](https://phonemica.net/terms)

## 讯飞转写

GitHub Pages 使用讯飞「实时语音转写大模型」。在「接入设置」将开通该服务的 APPID、APIKey 和 APISecret 连同字段名一起粘贴到 APPID 输入框，即可填好三项。浏览器在本机签名，分帧将 16 kHz 单声道 PCM 音频送到讯飞，收到完整听写后才提交文字翻译。本地完整版的服务端使用「录音文件转写大模型」，可续查已提交的订单。[实时转写](https://static.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html) · [文件转写](https://static.xfyun.cn/doc/spark/asr_llm/Ifasr_llm.html)

## 本地运行

需要 Node.js 22.13 或更高版本。在项目目录运行 npm install 和 npm run dev。使用终端显示的本机地址打开。麦克风需要 localhost 或 HTTPS。

运行 `node --test tests/voice.test.mjs` 检查语音协议与本机匹配。首次执行 `npx playwright install chromium` 后，可用 `npm run test:studio` 在独立浏览器验证同页互译、记住与移除凭据、听写校正及本机回放。浏览器测试使用合成音频和模拟服务。

也可以在项目根目录的私有 .dev.vars 文件中配置 DASHSCOPE_API_KEY，可选 BAILIAN_REGION（cn-beijing 或 ap-southeast-1）和 BAILIAN_WORKSPACE。讯飞对应 XFYUN_APP_ID、XFYUN_API_KEY、XFYUN_API_SECRET。修改后重新启动。部署到私有 Site 时使用同名服务端环境变量。

## GitHub Pages

推送到 `main` 后，GitHub Actions 会运行测试、执行 `npm run build:pages`，并把生成的 `dist-pages/` 发布到 Pages。构建和发布均无需百炼或讯飞密钥。

Pages 直接连接所选服务商，GitHub 只提供静态文件。设备上保存过的凭据可在接入设置中移除。录音可通过「保存原声」保存在自己的设备。[百炼密钥保护指南](https://help.aliyun.com/zh/model-studio/api-key-leak-prevention)
