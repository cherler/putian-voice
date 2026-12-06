# 莆声

录一段莆田话或上传音频，查看普通话译文，回听原声。浏览器会把输入转换为 16 kHz 单声道 WAV。每段最长 30 秒。[打开莆声](https://cherler.github.io/putian-voice/)

## 使用

- **百炼翻译**把原声交给千问 Omni，分别显示模型听到的原话和普通话参考译文。可以朗读或复制译文。莆仙话的效果需用真实说话人的录音验证。[百炼音频理解](https://help.aliyun.com/zh/model-studio/qwen-omni)
- **本机常用句**适合九秒以内的短句。点击「教一句」，录音后填普通话意思。再说一遍即可进行声音匹配。不同人的说法可以补录，声音特征和标签存在当前浏览器的 IndexedDB。
- **讯飞转写**调用「录音文件转写大模型」的 autodialect 档位，可用同一段录音对照听写原文。[讯飞语种与接口](https://www.xfyun.cn/doc/spark/asr_llm/Ifasr_llm.html)

「接入设置」支持本次标签页使用的凭据。百炼选择北京或新加坡的 DashScope API Key，与所选地域和业务空间对应。有专属 API Host 时可填业务空间 ID。讯飞需要已开通转写服务的应用的 APPID、APIKey、APISecret。首次提交录音时才验证权限或产生云端用量。录音可先在本机回听。[百炼密钥](https://help.aliyun.com/zh/model-studio/get-api-key) · [讯飞服务控制台](https://console.xfyun.cn/services/new_lfasr)

## 讯飞转写

在本地或有访问控制的完整版中打开「接入设置 → 讯飞开放平台」，填写自己的 APPID、APIKey 和 APISecret。点击「提交讯飞转写」后，由完整版后端签名并向讯飞提交。Pages 中「保存原声」下载的 WAV 可以直接导入完整版。

## 本地运行

需要 Node.js 22.13 或更高版本。在项目目录运行 npm install 和 npm run dev。使用终端显示的本机地址打开。麦克风需要 localhost 或 HTTPS。

也可以在项目根目录的私有 .dev.vars 文件中配置 DASHSCOPE_API_KEY，可选 BAILIAN_REGION（cn-beijing 或 ap-southeast-1）和 BAILIAN_WORKSPACE。讯飞对应 XFYUN_APP_ID、XFYUN_API_KEY、XFYUN_API_SECRET。修改后重新启动。部署到私有 Site 时使用同名服务端环境变量。

## GitHub Pages

推送到 `main` 后，GitHub Actions 会运行测试、执行 `npm run build:pages`，并把生成的 `dist-pages/` 发布到 Pages。构建和发布均无需百炼或讯飞密钥。

Pages 上的「百炼翻译」使用访问者在当前标签页输入的百炼密钥，录音直接发送至阿里云。推荐使用临时密钥。刷新页面可清除密钥。「本机常用句」可直接录音、教学和匹配。讯飞签名转写在带后端的完整版中运行，已录音频可通过「保存原声」下载后带到完整版使用。[百炼密钥保护指南](https://help.aliyun.com/zh/model-studio/api-key-leak-prevention)
