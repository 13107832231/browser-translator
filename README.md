# 网页翻译助手（Browser Translator）

一个基于 **Chrome Extension Manifest V3** 的浏览器插件示例，可以一键把网页上的英文翻译成中文，支持双语对照、划词翻译和恢复原文。

> 这是一个完整的、可直接运行的插件项目，也可以作为开发浏览器扩展的入门模板。

---

## ✨ 功能

- **整页翻译**：点击插件图标 → 选择语言 → 一键翻译当前页面
- **双语对照**：三种显示模式自由切换（仅译文 / 双语行内 / 双语换行）
- **划词翻译**：选中网页上的文字，右键菜单直接翻译
- **恢复原文**：一键还原到翻译前的状态，切换模式也不会叠加
- **双翻译源**：MyMemory（国内直连）与 Google（需代理）可切换
- **语言切换**：支持英 / 中 / 日 / 韩 / 法 / 德 / 西 / 俄等多语言互译
- **智能跳过**：自动跳过代码、输入框、隐藏元素和标记为 `notranslate` 的内容
- **配置记忆**：语言、翻译服务、显示模式通过 `chrome.storage.sync` 跨设备同步

---

## 📁 项目结构

```
browser-translator/
├── manifest.json          # 插件配置（Manifest V3）
├── background.js          # Service Worker：翻译 API、右键菜单、配置存储
├── content.js             # 内容脚本：DOM 文本提取、双语渲染、恢复
├── content.css            # 提示条与双语对照样式
├── popup.html             # 插件弹窗界面
├── popup.js               # 弹窗逻辑
├── popup.css              # 弹窗样式
├── icons/                 # 插件图标 16 / 48 / 128
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── tools/
    ├── generate_icons.py  # 用标准库重新生成图标的脚本
    ├── smoke_test.js      # 后台批量翻译逻辑的冒烟测试
    └── dual_test.js       # 双语渲染与恢复逻辑测试
```

---

## 🚀 安装与使用

### 本地安装（开发者模式）

1. 打开 Chrome 或 Edge 浏览器，地址栏输入：
   - Chrome：`chrome://extensions`
   - Edge：`edge://extensions`
2. 打开右上角的 **开发者模式** 开关。
3. 点击 **加载已解压的扩展程序**，选择本项目的 `browser-translator` 文件夹。
4. 插件会出现在扩展列表中，点击地址栏右侧的插件图标即可使用。

### 使用

- **整页翻译**：点击插件图标 → 选择源语言、目标语言、翻译服务和显示模式 → 点击「翻译整个页面」。
- **显示模式**：
  - `仅译文`：只显示翻译结果（默认）
  - `双语对照（行内）`：译文后紧跟灰色小字原文
  - `双语对照（换行）`：原文以灰色小字显示在译文下方，适合逐句精读
- **划词翻译**：在网页上选中一段文字 → 右键 → 「翻译选中文字」。
- **恢复原文**：点击插件弹窗中的「恢复原文」。再次翻译或切换模式时也会自动先恢复，不会叠加。

---

## 🔧 工作原理

```
用户点击翻译
    │
    ▼
popup.js ──(发消息)──► content.js
                         │ 遍历 DOM，收集文本节点（先静默恢复旧译文）
                         ▼
                      background.js
                         │ 调用翻译 API（分块 + 批量 + 并发控制）
                         ▼
                      content.js
                         │ 单语直接替换 / 双语用 span 包裹译文与原文
                         ▼
                      页面显示结果
```

1. `content.js` 用 `TreeWalker` 遍历 `document.body` 的文本节点，跳过脚本、样式、代码、输入框、隐藏元素等。
2. 文本按服务上限分块（MyMemory 450 字符 / Google 1500 字符），超长段落按句末标点切分；批量请求失败时回退逐条翻译（并发上限 4）。
3. 原文保存在 `Map<Text节点, { raw, wrapper }>` 中：
   - 单语模式直接改写 `nodeValue`
   - 双语模式创建 `<span class="bt-wrapper">`，内含译文与灰色原文，恢复时用 `replaceWith` 精确还原节点
4. 切换显示模式或重复翻译时会先静默恢复上一次结果，避免译文叠加。

---

## ⚠️ 关于翻译接口

插件内置两种翻译服务，可在弹窗的「翻译服务」中切换：

| 服务 | 国内直连 | 额度 | 说明 |
| --- | --- | --- | --- |
| **MyMemory**（默认） | ✅ 可用 | 免费版每日有限额，单次上限 500 字符 | 无需 Key，插件已按 450 字符自动分块 |
| **Google** | ❌ 通常需要代理 | 无明确限额 | 翻译质量更好，非官方端点可能变动 |

> 实测本机网络下 Google 接口超时、MyMemory 正常，因此默认选用 MyMemory。
> 两者均为免费公共接口，不适合商业生产环境；正式产品请换成自己的 API Key。

### 替换为自己的翻译 API

只需修改 `background.js` 中的 `translateWithMyMemory()`（或新增分支），把 `fetch` 部分换成你的服务即可，其余批量、分块、回退逻辑无需改动。例如：

```js
async function translateWithMyOwnApi(text, sourceLang, targetLang) {
  const response = await fetch('https://your-api.example.com/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, from: sourceLang, to: targetLang })
  });
  const data = await response.json();
  return data.translation;
}
```

同时在 `manifest.json` 的 `host_permissions` 中加入你的 API 域名。

---

## ✅ 验证

```bash
# 语法检查
node --check background.js
node --check content.js
node --check popup.js

# 后台逻辑冒烟测试（重复文本、长文本切分、错误传递）
node tools/smoke_test.js

# 双语渲染测试（包裹结构、原文恢复、重复翻译不叠加）
node tools/dual_test.js
```

---

## 📤 上传到 GitHub

```bash
cd browser-translator
git init
git add .
git commit -m "初版：网页翻译助手浏览器插件"
git branch -M main
git remote add origin https://github.com/你的用户名/browser-translator.git
git push -u origin main
```

---

## 📄 License

MIT — 可自由用于学习和二次开发。
