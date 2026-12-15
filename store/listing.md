# Edge 商店上架资料

素材都在这个文件夹，商店用的包是 `dist/QuoteDock-<版本>-store.zip`（`python scripts/store-assets.py` 生成）。

| 项目 | 填什么 |
| --- | --- |
| 类别 Category | Productivity |
| 隐私政策 Privacy policy URL | https://github.com/sjsjsjjs46464/quotedock/blob/main/PRIVACY.md |
| 网站 Website | https://github.com/sjsjsjjs46464/quotedock |
| 支持 Support | https://github.com/sjsjsjjs46464/quotedock/issues |
| 商店图标 Store logo | logo-300.png |
| 小宣传图 Small promotional tile | tile-440x280.png |
| 截图 Screenshots | screenshot-1.png … screenshot-4.png（1280×800） |
| 是否收集数据 | 不收集任何用户数据 |

---

## English (default)

**Short description**

Quote multiple passages in any AI chat, each with its own note. Sent messages fold into tidy quote chips.

**Description**

QuoteDock lets you quote several passages from an AI answer at once and attach your own note to each one — then send them together in a single message.

How it works
• Select text in an answer and click “Quote” (or press Alt+Q). Add a note about it, or leave it empty.
• Press Enter to keep it in the quote dock next to the input box. Quote as many passages as you like.
• Quote halfway through a sentence and a 〔Quote 1〕 marker stays where you were typing, so the AI knows exactly where you refer to which quote. Click the marker to jump back to the source.
• Paste or drop an image and an 〔Image 1〕 marker shows where it belongs in your sentence.
• Press Enter to send as usual. Your quotes and message are combined into a clear format for the AI, and the sent message folds into neat chips in the chat. Click “Show original” to see the full text.
• On GitHub, forums and web mail, quotes become plain “> quote” blocks instead, and QuoteDock never sends for you.

Works on Gemini, AI Studio, ChatGPT, Claude, DeepSeek, Kimi, Doubao, Yuanbao, Tongyi, Qwen, Grok, Copilot, Perplexity, Poe and Mistral. You can enable it on any other site from the toolbar popup.

Privacy
• No network requests, no analytics, no accounts
• Quotes stay in the current tab's memory only
• Never reads or writes your clipboard
• Open source: https://github.com/sjsjsjjs46464/quotedock

The interface is available in English and Chinese and follows your browser language.

**Search terms**: quote, AI chat, Gemini, ChatGPT, Claude, multi quote, prompt

---

## 简体中文（zh-CN）

**简短描述**

在 AI 对话里一次引用多段内容，每段都能单独写要求。发送后对话记录自动折叠，干净整洁。

**详细描述**

QuoteDock 让你从 AI 的回答里一次引用好几段话，每段都能写上自己的要求，然后一条消息一起发出去。

怎么用
• 选中回答里的文字，点「引用」（或按 Alt+Q），写下对这段话的要求，也可以不写。
• 回车存进输入框旁边的引用栏，可以连续引用好几段。
• 打字打到一半也能引用：输入框里会留下〔引用1〕，AI 能看出你在哪句话提到了哪条引用；点一下〔引用1〕就跳回原文。
• 粘贴或拖入图片时会插入〔图1〕，告诉 AI 图在句子的哪里。
• 像平时一样回车发送，引用和你的问题会整理成 AI 易懂的格式；对话里折叠成整洁的小卡片，点「查看原文」能看到全文。
• 在 GitHub、论坛、网页邮箱上，引用整理成普通的「> 引用块」，不会替你发送。

支持 Gemini、AI Studio、ChatGPT、Claude、DeepSeek、Kimi、豆包、元宝、通义、Qwen、Grok、Copilot、Perplexity、Poe、Mistral；其他网站可以在工具栏弹窗里一键启用。

隐私
• 不联网、不统计、不需要账号
• 引用只存在当前标签页的内存里
• 不读写剪贴板
• 开源：https://github.com/sjsjsjjs46464/quotedock

界面支持中文和英文，跟随浏览器语言。

**搜索词**：引用、多条引用、AI 对话、Gemini、ChatGPT、Claude、提示词

---

## 给审核员的说明 Notes for certification

QuoteDock has no login and makes no network requests. To test it: open https://gemini.google.com (or chatgpt.com / claude.ai), select any text in an answer, click the “Quote” button that appears, type a note and press Enter. The quote appears in the quote dock on the right of the input box. Press Enter in the chat input to send; the sent message folds into quote chips.

Permissions: "storage" saves the on/off switches and per-site format. "activeTab" lets the popup read the current tab's address to show whether QuoteDock is enabled there. "scripting" + optional host permissions are only used after the user clicks “Enable on this site” in the popup, to run QuoteDock on a site that is not built in. Content scripts run only on the listed AI chat sites.
