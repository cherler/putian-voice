# 莆声

源码公开，限非商业使用。作者有权授权的项目代码采用 [PolyForm Noncommercial 1.0.0](LICENSE)（`PolyForm-Noncommercial-1.0.0`）。第三方代码、素材和原作按各自条款使用。

在同一页点「说莆田话」或「说普通话」，说完停顿一下，莆声会把听懂的短句用另一种语言读出来。遇到没有收录、读音太接近或没听清的句子，莆声会提示重说。当前适合短句，不能连续自由对话。

## 本机语音互译

在已配好语料和模型的 Mac 上双击 [打开莆声.command](打开莆声.command) 或运行 `npm run speech`，打开[本机莆声](http://127.0.0.1:4386/)。每次说一句，最长 9 秒。也可导入音频，或输入普通话后按回车。无需密钥，语音在本机处理。

- 莆田话用声音匹配整句含义，命中后由系统普通话声音朗读。三餐问候会额外核对餐次。普通话在本机听写，按整句及同义说法查表，自动播放对应方言录音。
- 已确认的个人常用句优先。通用示范优先选明确标为莆田腔、无配乐的原声。点「其他说法」可以对读。页面显示「原声已就绪」时，教学录音已载入本页，后台服务停止后仍可播放。再次打开及识别新录音需要本机服务。
- 语料含 149 个意思、311 段方言原声。279 段用于匹配，32 段含配乐只供对照。不同人读同一句时命中率还很低。[本轮验证和限制](docs/voice-playback.md) · [语料核对](docs/pages-book.md) · [本机准备](docs/phrase-pilot.md)

## 网页版

[短句互译](https://cherler.github.io/putian-voice/book.html)在浏览器中运行。已有双语原声包时，点「打开本机原声包」，选择 `.pusheng` 文件即可试用两个语音方向。网页只比较与包内示范相近的读音，不调用本机模型或云服务。文件仅在当前页读取，卸载或刷新后需重新选择。无包时可查看短句、对读文字和管理自己的补录。

配好本机环境后可用 `work/speech/venv/bin/python speech/soundpack.py` 生成 `work/speech/莆声原声.pusheng` 供本机验证。教学音视频、原声包、个人录音和模型均不随 Git 或 Pages 分发。网页补录须明确确认，只保存在当前浏览器，清除站点数据也会清除补录。

[云端翻译台](https://cherler.github.io/putian-voice/)保留原有两种输入方向、最长 30 秒音频、密钥和中转设置。以下服务配置仅适用于云端翻译台。

## 验收约定

- 打开翻译台就能使用两个方向。一边输入、重试或更换录音时，另一边保留原句和结果。两个方向共用服务设置。
- 凭据默认只用于当前标签页。勾选「在这台设备记住」后，使用同一浏览器再次打开即可使用该服务。移除该服务的凭据后，重新打开应恢复为待接入。
- 听写原文、机器译文和本机常用句标明来源。评估新句翻译时，测试录音和答案都要留出。已教过的录音单独检验匹配与回放。

## 使用

- **莆田话译普通话**可以用讯飞听写，接入百炼后将文字译成普通话。听错了可点「校正听写」修改文字并重译，原始听写保留供对照。重译只发送文字。讯飞明确将莆仙话列入自动方言识别清单。两项服务按所用账号分别结算。[讯飞实时转写说明](https://www.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html)
- **仅接入百炼**时两边默认都可以使用百炼。千问 Omni 能直接接收录音，其方言表中的「福建话」未细分莆仙话。[百炼音频理解](https://help.aliyun.com/zh/model-studio/qwen-omni)
- **普通话译莆田话**可输入文字或录一段普通话。文字由千问 Plus 翻译，录音由千问 Omni 处理。译文作为待母语者核对的候选说法。输入与本机某条已保存原声的普通话意思相符时可直接听该录音。有莆仙话本地系统语音的设备也能朗读译文。其他句子的方言发音目前可能不可用。[百炼语音合成语种](https://help.aliyun.com/zh/model-studio/tts-model/)
- **本机常用句**可匹配自己教过的九秒以内的短句。上传或录音后有匹配即显示已确认的意思，无需 API。「教一句」保存声音特征和自己确认的意思。勾选保留原声可供反向播放。数据存在当前浏览器的 IndexedDB，删除该句会同时删除相关录音。

「接入设置」对两个翻译方向生效。每个平台可以单独选择「服务器中转」或「个人密钥」。初次使用优先采用已配置的北京中转，已有个人凭据的服务继续直连。切换到中转也会保留原来的个人配置。个人凭据可选「本次使用」或「在这台设备记住」。后者用 Web Crypto 的 AES-GCM 和不可导出密钥加密后保存在本机 IndexedDB，同源脚本或能使用此浏览器配置的人仍可能调用服务。取消勾选并保存可改为仅本页使用。百炼支持北京、新加坡及专属业务空间。[百炼密钥](https://help.aliyun.com/zh/model-studio/get-api-key)

### 公共中转与免限额口令

使用北京中转时，录音或文字经 `api.xiamimate.com` 转发给所选服务商。莆声中转在内存处理原句和录音，持久保存的用量记录只有日期和次数。默认每天共享 60 次上游调用，北京时间零点重置。一次讯飞听写再交给百炼翻译共计两次，校正后重译只计一次。发往服务商的尝试计入额度，即使未得到可用译文。额度用完后仍可使用自己的密钥或本机常用句。

在「接入设置 → 服务器中转」输入免限额口令并点「验证口令」，两个方向和两家服务共用该授权。凭口令发起的调用不占用公共额度，公共额度用完后也能继续。授权在当前标签页最长有效 12 小时，浏览器只保存临时令牌。更换服务器口令会让旧令牌失效。服务商自己的余额、权限和限流仍然适用。

### 管理员更新 ECS 密钥

本机私有文件 `~/.config/xiamimate/providers.env` 使用权限 `0600`，每行一项，等号右侧直接填写。莆声同步以下字段。

```dotenv
DASHSCOPE_API_KEY=
BAILIAN_REGION=cn-beijing
BAILIAN_WORKSPACE=
XFYUN_APP_ID=
XFYUN_API_KEY=
XFYUN_API_SECRET=
PUSHENG_UNLIMITED_CODE=
PUSHENG_DAILY_LIMIT=60
```

在仓库根目录运行 `python3 ops/ecs/sync-config.py`，会通过已验证主机指纹的 SSH 更新北京 ECS 的 `/etc/putian-voice/voice.env` 并重启莆声服务。工具支持 `--file`、`--host` 和 `--known-hosts`。本机文件可同时存放其他项目的配置，例如 `MINIMAX_API_KEY`，同步器仅读取并传送莆声字段。将日额度改为 0 可暂停公共调用，口令调用继续有效。

首次部署时，将 `relay/`、`ops/ecs/` 和 `lib/{pcm-wav.mjs,voice-service.ts,xfyun-stream.ts}` 放入服务器上的同一项目目录，以 root 运行 `sh ops/ecs/install.sh`。服务仅监听回环端口 7861，由现有域名的 Nginx 转发 `/api/voice/`。需要 Node.js 22.18 或更新版本，可用 `NODE_BINARY` 指定可执行文件。可以访问[中转状态](https://api.xiamimate.com/api/voice/status)核对已配置的平台和公共余量。

### 五站的文字模型中转

跨境运营、投资星仪、虾米看 AI、CS 课堂和模型工坊共用百炼 Qwen Plus。每站独享北京时间每天 60 次公共调用。请求通过校验并开始调用百炼时占用一次，打开面板、查看资料和验证口令免费。输入莆声口令后，当次授权有效期为 12 小时。莆声语音服务继续使用自己的计数文件。

同一份私有配置可运行 `python3 ops/ecs/sync-config.py --service projects` 更新五站。此模式仅传送百炼 Key、地域、业务空间及免限额口令。首次部署在服务器源目录运行 `sh ops/ecs/install-projects.sh`，启动独立的 `xiamimate-llm.service`。Nginx 将 `/api/llm/` 转发到回环端口 7862。五份当日计数保存在 `/var/lib/xiamimate-llm/`；面板只在点「提问」时将所示资料和问题发给百炼，中转不记录问答正文。

## 翻译效果怎么核对

重新评估语音识别时，先固定至少两位说话人的 20 段未见录音和各自的普通话释义。独立逐句核对，至少 16 段意思正确才考虑扩大试用。用户校正、本机常用句匹配和接口模拟结果不计入。这是后续评估条件，当前没有达标结论。

新录音用独立的普通话意思判断人物、动作、否定和问句是否传达正确。一个可重复的例子是乡音苑「一二三木头人」的《莆田的一个故事》（2013）9.59–12.75 秒，参考意思为两人过几天结婚。本机 Qwen3-ASR-0.6B 的量化版误听为「个姑娘咬，心不高兴了。」。另一个说话人 Corey 的录音里，模型识别出「手机套餐」，也漏掉了关键信息。两份录音按来源页标注为莆田小片，仅用于独立核对。播放他人的录音请遵循来源的许可。[第一份录音与对译](https://phonemica.net/x/5437482a2bd553180882ab2f/0) · [第二份录音与对译](https://phonemica.net/x/5437480a2bd553180882aae4/0) · [乡音苑使用条款](https://phonemica.net/terms)

## 讯飞转写

试玩页的两种接入方式都使用讯飞「实时语音转写大模型」。个人模式由浏览器签名，中转模式由 ECS 签名并分帧发送 16 kHz 单声道 PCM 音频。两者都在收到完整听写后才提交文字翻译。个人模式可将 APPID、APIKey 和 APISecret 连同字段名一起粘贴到 APPID 输入框。本地完整版的原有服务端使用「录音文件转写大模型」，可续查已提交的订单。[实时转写](https://static.xfyun.cn/doc/spark/asr_llm/rtasr_llm.html) · [文件转写](https://static.xfyun.cn/doc/spark/asr_llm/Ifasr_llm.html)

## 本地运行

需要 Node.js 22.13 或更高版本。在项目目录运行 npm install 和 npm run dev。使用终端显示的本机地址打开。麦克风需要 localhost 或 HTTPS。

运行 `node --test tests/voice.test.mjs` 检查语音协议与本机匹配。首次执行 `npx playwright install chromium` 后，可用 `npm run test:studio` 在独立浏览器验证同页互译、记住与移除凭据、听写校正及本机回放。浏览器测试使用合成音频和模拟服务。

也可以在项目根目录的私有 .dev.vars 文件中配置 DASHSCOPE_API_KEY，可选 BAILIAN_REGION（cn-beijing 或 ap-southeast-1）和 BAILIAN_WORKSPACE。讯飞对应 XFYUN_APP_ID、XFYUN_API_KEY、XFYUN_API_SECRET。修改后重新启动。部署到私有 Site 时使用同名服务端环境变量。

## GitHub Pages

推送到 `main` 后，GitHub Actions 会运行测试、执行 `npm run build:pages`，并把生成的 `dist-pages/` 发布到 Pages。构建和发布均无需百炼或讯飞密钥。

GitHub 只提供静态文件。试玩页按所选方式连接北京 ECS 或直接连接服务商。设备上保存过的凭据可在接入设置中移除。录音可通过「保存原声」保存在自己的设备。[百炼密钥保护指南](https://help.aliyun.com/zh/model-studio/api-key-leak-prevention)
