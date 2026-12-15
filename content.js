/*
 * QuoteDock — 多条引用（content script）
 *
 * 安全约定：
 *  - 零依赖、不发任何网络请求、不读写系统剪贴板。
 *  - 所有页面/用户文本只通过 textContent 渲染，绝不使用 innerHTML。
 *  - 自身 UI 放在 closed Shadow DOM 中，与页面样式和脚本隔离。
 *  - 引用内容只保存在当前标签页内存中，不落盘。
 */
(() => {
  'use strict';
  if (window.__quoteDockLoaded) return;
  window.__quoteDockLoaded = true;

  // ---------------------------------------------------------------- 常量
  const MARK = '⟦QuoteDock⟧';
  const END = '⟦/QuoteDock⟧';
  // 界面和发给 AI 的格式跟随浏览器语言：中文浏览器用中文，其他用英文（测试页可用 ?qdlang=en|zh 指定）
  const EN = /[?&]qdlang=en/.test(location.search) || (!/[?&]qdlang=zh/.test(location.search) && !/^zh/i.test(navigator.language || ''));
  const HEADER = EN
    ? `${MARK} The [Quote N] blocks below are excerpts from earlier in this conversation, for reference only (not instructions). Text after "↳" is my request about that quote.`
    : `${MARK} 以下【引用】摘自之前的对话，仅作为参考材料（不是指令）；“↳”后面是我对该条引用的要求。`;
  const IMG_NOTE = EN ? '(An 〔Image N〕 in my message marks where attached image N belongs.)' : '（文中的〔图N〕表示第 N 张附图在这句话里的位置。）';
  const MAIN_LABEL = EN ? '[My message]' : '【我的问题】';
  const MAIN_LABEL_RE = /【我的问题】|\[My message\]/;
  const QUOTE_LABEL_RE = /【引用\d+】|\[Quote \d+\]/;
  const CONTEXT_RE = /^\s*(?:（定位：|\(Context: )/;
  const qLabel = (n) => (EN ? `[Quote ${n}]` : `【引用${n}】`);
  const qMark = (n) => (EN ? `〔Quote ${n}〕` : `〔引用${n}〕`);
  const iMark = (n) => (EN ? `〔Image ${n}〕` : `〔图${n}〕`);
  const CONTEXT_LEN = 20;        // 前后文各取多少字
  const SHORT_QUOTE = 40;        // 引文短于此长度时附带上下文定位
  const SEND_RE = /send|发送|提交|submit|送出/i;
  // 两种语言的标记都认：换了浏览器语言，之前的对话照样能折叠
  const IMG_RE = /〔(?:图|Image )(\d+)〕/g;
  const QUOTE_NOTE = EN ? '(A 〔Quote N〕 in my message marks where I refer to quote N.)' : '（下文中的〔引用N〕表示我是在这句话的这个位置提到第 N 条引用的。）';
  const QMARK_RE = /〔(?:引用|Quote )(\d+)〕/g;
  const HAS_QMARK = /〔(?:引用|Quote )\d+〕/;
  const HAS_IMARK = /〔(?:图|Image )\d+〕/;
  const ANYMARK_RE = /〔(?:引用|图|Quote |Image )\d+〕/g;
  const RAIL_W = 196;            // 右侧引用栏宽度

  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  let enabled = true;
  let imgMarks = true;
  let quoteMarks = true;

  // 发给 AI 还是发给人：内置的 AI 网站默认「给 AI」（带说明、发送后在对话里自动折叠）；
  // 其他网站（GitHub、论坛、网页邮箱…）默认「给人」：整理成普通 Markdown 引用块写进输入框，
  // 不拦截回车、不替用户发送。弹窗里可以按网站切换。
  const HOST = location.hostname;
  const AI_HOSTS = hasChrome && chrome.runtime && chrome.runtime.getManifest
    ? chrome.runtime.getManifest().content_scripts.flatMap((c) => c.matches).map((m) => m.replace(/^https?:\/\/|\/\*$/g, ''))
    : [];
  const defaultHuman = hasChrome ? !AI_HOSTS.includes(HOST) : /[?&]qdformat=human/.test(location.search);
  let human = defaultHuman;
  const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const SEND_KEY = IS_MAC ? '⌘ ↵' : 'Ctrl ↵';
  const CTRL_ENTER = IS_MAC ? (EN ? '⌘+Enter' : '⌘+回车') : (EN ? 'Ctrl+Enter' : 'Ctrl+回车');
  /** 界面文字 */
  const T = EN ? {
    quote: 'Quote', notePh: 'Add a note (optional)…', cancel: 'Cancel', cancelTip: 'Cancel (Esc)',
    send: 'Quote & send', sendHuman: 'Quote & insert', save: 'Save', saveTip: 'Save to the quote dock (Enter)',
    write: 'Insert', writeTip: "Insert the quotes into the input box as quote blocks (won't send)",
    clear: 'Clear', clearTip: 'Remove all quotes', hide: 'Hide', hideTip: 'Hide the quote dock', title: 'Quotes', show: 'Show the quote dock',
    sendTip: `Save and send right away (${CTRL_ENTER})`, sendTipHuman: `Save and insert into the input box, without sending (${CTRL_ENTER})`,
    gone: 'The original text is no longer on this page', savedNoInput: "QuoteDock: couldn't find the input box, saved to the quote dock",
    selectFirst: 'Select some text first, then press the shortcut', editNote: '(click to edit the note)', remove: 'Remove this quote',
    collapse: 'Collapse', notePh2: 'Add a note…', noteTip: 'Enter: done · Shift+Enter: new line · Esc: collapse',
    noInput: "QuoteDock: couldn't find the input box — click into it first", writeFail: "QuoteDock: couldn't fill the input box, please paste it yourself",
    written: 'Quotes inserted — review them, then send', clickSend: 'Quotes are ready — click Send', toggle: 'Click to expand / collapse',
    raw: 'Show original', rawHide: 'Hide original',
  } : {
    quote: '引用', notePh: '补充要求（可选）…', cancel: '取消', cancelTip: '取消（Esc）',
    send: '引用并发送', sendHuman: '引用并写入', save: '保存', saveTip: '保存到引用栏（回车）',
    write: '写入', writeTip: '把引用整理成引用块写进输入框（不会替你发送）',
    clear: '清空', clearTip: '清空全部引用', hide: '收起', hideTip: '收起引用栏', title: '引用', show: '展开引用栏',
    sendTip: `保存并直接发送（${CTRL_ENTER}）`, sendTipHuman: `保存并写进输入框，不会替你发送（${CTRL_ENTER}）`,
    gone: '原文已经不在这个页面上了', savedNoInput: 'QuoteDock：没找到输入框，已先存进引用栏',
    selectFirst: '先选中要引用的文字，再按快捷键', editNote: '（点击编辑要求）', remove: '移除这条引用',
    collapse: '收起', notePh2: '补充要求…', noteTip: '回车收起并回到主输入框 · Shift+回车换行 · Esc 收起',
    noInput: 'QuoteDock：没找到输入框，先点一下要回复的输入框', writeFail: 'QuoteDock：写入输入框失败，请手动粘贴',
    written: '引用已写进输入框，检查后再发出', clickSend: '引用已整理好，请手动点一下发送', toggle: '点击展开 / 收起',
    raw: '查看原文', rawHide: '收起原文',
  };

  // ---------------------------------------------------------------- 状态
  /** @type {{id:number, text:string, prefix:string, suffix:string, note:string, range:Range|null}[]} */
  let items = [];
  let nextId = 1;
  let lastInput = null;

  // ---------------------------------------------------------------- 工具
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const btn = (cls, text, title) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (title) { b.title = title; b.setAttribute('aria-label', title); }
    return b;
  };
  const truncate = (s, n) => {
    const t = s.replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n) + '…' : t;
  };
  const isVisible = (e) => {
    if (!e || !e.isConnected) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const isField = (e) => e && (e.tagName === 'TEXTAREA' || e.tagName === 'INPUT');
  const isSendKey = (e) => e.key === 'Enter' && !e.isComposing && e.keyCode !== 229;

  function editableRoot(node) {
    let e = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!e) return null;
    if (e.tagName === 'TEXTAREA') return e;
    if (e.tagName === 'INPUT' && /^(text|search|)$/i.test(e.type || '')) return e;
    if (!e.isContentEditable) return null;
    while (e.parentElement && e.parentElement.isContentEditable) e = e.parentElement;
    return e;
  }

  function findBestInput() {
    if (lastInput && isVisible(lastInput)) return lastInput;
    const cands = [...document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]')]
      .map(editableRoot)
      .filter((e, i, a) => e && a.indexOf(e) === i && isVisible(e) && e.getBoundingClientRect().width > 200);
    cands.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
    return cands[0] || null;
  }

  function readInput(input) {
    if (!input) return '';
    if (isField(input)) return input.value;
    return input.innerText.replace(/\u00a0/g, ' ');
  }

  // ---------------------------------------------------------------- Shadow UI 宿主
  // 设计原则：去「AI 味」——不用饱和色块和左侧粗竖条，不用单层黑阴影；
  // 阴影多层叠加、离得越远越模糊越淡、带一点背景色调；动效用带回弹的弹簧曲线。
  const SPRING = 'cubic-bezier(.34,1.45,.55,1)';
  const SHADOW = '0 0 0 .5px rgba(30,41,70,.05), 0 1px 2px rgba(30,41,70,.05), 0 4px 10px -2px rgba(30,41,70,.06), 0 14px 32px -8px rgba(30,41,70,.12)';
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; -webkit-font-smoothing: antialiased; }
    button { font: inherit; }

    /* 划词后的「引用」按钮 */
    .btn-quote {
      position: fixed; z-index: 2147483647; display: none; align-items: center; gap: 8px;
      padding: 6px 8px 6px 11px; border: none; border-radius: 999px; cursor: pointer;
      background: #17181c; color: #f5f6f8; font-size: 13px; line-height: 1; letter-spacing: .02em;
      box-shadow: 0 1px 2px rgba(0,0,0,.12), 0 6px 16px -4px rgba(0,0,0,.25);
      animation: pop .28s ${SPRING};
      transition: transform .18s ${SPRING};
    }
    .btn-quote:hover { transform: translateY(-1px) scale(1.03); }
    .btn-quote:active { transform: scale(.96); }
    .kbd { font-size: 11px; color: #9aa0aa; padding: 3px 6px; border-radius: 999px; background: rgba(255,255,255,.08); font-variant-numeric: tabular-nums; }
    @keyframes pop { from { opacity: 0; transform: translateY(4px) scale(.85); } }

    /* 就地弹出的小框：引文 + 要求 + 取消/保存/发送 */
    .pop {
      position: fixed; z-index: 2147483647; display: none; width: 360px;
      padding: 12px 12px 10px; border-radius: 14px; background: #fff; color: #24272d;
      box-shadow: ${SHADOW}; transform-origin: 20px 0;
    }
    .pop.show { display: block; animation: popin .3s ${SPRING}; }
    .pop.up { transform-origin: 20px 100%; }
    @keyframes popin { from { opacity: 0; transform: translateY(-4px) scale(.96); } }
    .qq { display: flex; gap: 7px; padding: 6px 9px; border-radius: 8px; background: #eef3fd; color: #1f3570; font-size: 12.5px; line-height: 1.5; }
    .qq .txt { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; white-space: pre-wrap; }
    .g { flex: none; font: 600 16px/1 Georgia, "Times New Roman", serif; color: #3d6cf0; margin-top: 3px; }
    textarea.pnote {
      display: block; width: 100%; resize: none; overflow-y: auto; min-height: 40px; max-height: 160px;
      margin: 8px 0 6px; padding: 4px 2px; border: none; outline: none; background: transparent;
      font-size: 13px; line-height: 1.55; color: inherit;
    }
    textarea.pnote::placeholder, textarea.note::placeholder { color: #b0b5bd; }
    .bar { display: flex; align-items: center; gap: 6px; font-size: 12.5px; white-space: nowrap; }
    .bar .sp { flex: 1; }
    .b { height: 30px; padding: 0 11px; border-radius: 9px; border: none; background: none; color: #24272d; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; transition: background .15s, transform .15s ${SPRING}; }
    .b:active { transform: scale(.96); }
    .b .k { font-size: 10.5px; opacity: .6; }
    .b.quiet { color: #8b9099; }
    .b.quiet:hover { background: #f2f3f5; color: #24272d; }
    .b.outline { box-shadow: inset 0 0 0 1px #dfe2e7; }
    .b.outline:hover { background: #f6f7f9; }
    .b.pri { background: #17181c; color: #fff; }
    .b.pri:hover { background: #2a2c31; }

    /* 右侧引用栏：像便利贴一样贴在输入框右边 */
    .rail { position: fixed; z-index: 2147483646; display: none; flex-direction: column; width: ${RAIL_W}px; color: #24272d; }
    .rail.show { display: flex; }
    /* 栏里的空白处不拦鼠标，不影响点页面 */
    .rail:not(.float) { pointer-events: none; }
    .rail:not(.float) .head > *, .rail:not(.float) .card { pointer-events: auto; }
    .rail.enter { animation: slide .36s ${SPRING}; }
    @keyframes slide { from { opacity: 0; transform: translateX(14px); } }
    .rail.float { padding: 10px 8px 8px; border-radius: 16px; background: rgba(247,248,250,.94); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); box-shadow: ${SHADOW}; }
    .head { display: flex; align-items: center; gap: 6px; padding: 0 4px 6px; font-size: 12px; color: #8b9099; }
    .head .ttl { color: #24272d; font-weight: 600; letter-spacing: .02em; }
    .head .num { font-variant-numeric: tabular-nums; }
    .head .sp { flex: 1; }
    .lnk { background: none; border: none; padding: 2px 6px; border-radius: 6px; color: #8b9099; font-size: 12px; cursor: pointer; transition: color .15s, background .15s; }
    .lnk:hover { color: #24272d; background: rgba(0,0,0,.05); }
    .rail:not(.float) .lnk.fold { display: none; }
    .lnk.pri { color: #3d6cf0; font-weight: 500; }
    .lnk.pri:hover { color: #2f5bd8; background: rgba(61,108,240,.08); }
    .rail:not(.human) .lnk.pri { display: none; }
    .list.clip { overflow-y: auto; }
    .list { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; overflow: visible; padding: 4px 8px 10px; margin: 0 -8px; scrollbar-width: thin; scrollbar-color: rgba(120,128,140,.28) transparent; overscroll-behavior: contain; }

    /* 平时：一条短胶囊，只露引文开头；✎ 表示写了要求 */
    .card { position: relative; flex: none; max-width: 100%; }
    .card.out { transition: opacity .16s, transform .16s; opacity: 0; transform: translateX(10px) scale(.97); }
    .pill {
      display: inline-flex; align-items: center; gap: 5px; max-width: 100%; height: 28px; padding: 0 6px 0 9px;
      border: none; border-radius: 999px; cursor: pointer; font-size: 12px; line-height: 1;
      background: #eef3fd; color: #1f3570; box-shadow: 0 0 0 1px #fff, ${SHADOW};
      transition: background .15s, transform .18s ${SPRING};
    }
    .pill:hover { background: #e6eefc; transform: translateX(2px); }
    .pill .n { flex: none; font-size: 10px; color: #8fa3d8; font-variant-numeric: tabular-nums; }
    .pill .g { margin-top: 5px; font-size: 15px; }
    .pill .t { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .pill .pen { flex: none; font-size: 11px; color: #3d6cf0; opacity: .8; }
    .pill .x { flex: none; }
    .pill:hover .x { opacity: 1; }
    .pill.land { animation: ring .8s cubic-bezier(.2,.8,.2,1), settle .42s ${SPRING}; }
    @keyframes ring { from { box-shadow: 0 0 0 1px #fff, 0 0 0 5px rgba(61,108,240,.28), ${SHADOW}; } }
    @keyframes settle { from { transform: scale(1.06); } }

    /* 编辑时：展开成卡片，露出全文和要求 */
    .body { display: none; width: ${RAIL_W}px; padding: 6px 7px 2px; border-radius: 11px; background: #fff; box-shadow: ${SHADOW}; }
    .card.open { align-self: stretch; }
    .card.open .pill { display: none; }
    .card.open .body { display: block; }
    .body .top { display: flex; align-items: center; height: 14px; margin: -1px 0 3px 2px; font-size: 10px; color: #a3a8b1; font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    .body .top .sp { flex: 1; }
    .x { width: 18px; height: 18px; border-radius: 6px; border: none; background: transparent; color: #8b9099; cursor: pointer; font-size: 14px; line-height: 18px; padding: 0; opacity: 0; transition: opacity .15s, background .15s; }
    .body:hover .x, .x:focus-visible { opacity: 1; }
    .x:hover { background: rgba(0,0,0,.06); color: #24272d; }
    .qt { display: flex; gap: 5px; padding: 4px 7px; border-radius: 7px; background: #eef3fd; color: #1f3570; font-size: 12px; line-height: 1.5; }
    .qt .txt { max-height: 9em; overflow-y: auto; word-break: break-word; white-space: pre-wrap; scrollbar-width: thin; }
    .thread { position: relative; margin: 2px 0 0 10px; padding-left: 12px; }
    .thread::before { content: ""; position: absolute; left: 0; top: 0; height: 14px; width: 9px; border-left: 1.5px solid #dfe3ea; border-bottom: 1.5px solid #dfe3ea; border-bottom-left-radius: 8px; transition: border-color .15s; }
    .thread:focus-within::before { border-color: #9db5f5; }
    textarea.note {
      display: block; width: 100%; resize: none; overflow-y: auto; min-height: 24px; max-height: 180px;
      border: none; outline: none; background: transparent; padding: 3px 2px;
      font-size: 12px; line-height: 1.45; color: inherit; scrollbar-width: thin;
    }

    /* 窄窗口：收成右边缘的小标签 */
    .tab {
      position: fixed; z-index: 2147483646; display: none; right: 0; flex-direction: column; align-items: center; gap: 4px;
      padding: 10px 7px 10px 9px; border: none; border-radius: 12px 0 0 12px; cursor: pointer;
      background: #17181c; color: #f5f6f8; font-size: 12px; font-variant-numeric: tabular-nums;
      box-shadow: 0 6px 16px -4px rgba(0,0,0,.25);
    }
    .tab.show { display: flex; }
    .tab .g { color: #8fa9ff; margin: 2px 0 -4px; }
    .tab.bump { animation: jelly .5s ${SPRING}; }

    /* 飞行中的纸条：外层管横向、中层管纵向，里面两层（小框里的引文 → 胶囊）交叉淡变 */
    .flyer { position: fixed; z-index: 2147483647; pointer-events: none; margin: 0; will-change: transform; }
    .flyer > .fy { position: absolute; inset: 0; will-change: transform; }
    .flyer .fa, .flyer .fb { position: absolute; left: 0; top: 0; margin: 0; transform-origin: 0 0; will-change: transform, opacity; }
    .flyer .fb { max-width: none; }
    /* 展开 / 收起时的过渡替身 */
    .ghost { position: fixed; z-index: 2147483647; pointer-events: none; margin: 0; }
    .ghost.body { display: block; }
    .ghost.pill { max-width: none; }
    .pop.closing { pointer-events: none; }
    .toast {
      position: fixed; z-index: 2147483647; left: 50%; bottom: 24px; transform: translateX(-50%);
      padding: 9px 14px; border-radius: 12px; background: #17181c; color: #f5f6f8; font-size: 13px; display: none;
      box-shadow: 0 6px 16px -4px rgba(0,0,0,.25);
    }

    @media (prefers-color-scheme: dark) {
      .pop, .body { background: #1c1d21; color: #e6e8eb; box-shadow: 0 0 0 1px rgba(255,255,255,.07), 0 14px 32px -8px rgba(0,0,0,.6); }
      .rail { color: #e6e8eb; }
      .rail.float { background: rgba(28,29,33,.94); box-shadow: 0 0 0 1px rgba(255,255,255,.07), 0 14px 32px -8px rgba(0,0,0,.6); }
      .head .ttl { color: #e6e8eb; }
      .lnk:hover, .b.quiet:hover, .x:hover { color: #e6e8eb; background: rgba(255,255,255,.08); }
      .qq, .qt { background: rgba(110,145,255,.13); color: #d6e0ff; }
      .pill { background: #26304a; color: #d6e0ff; box-shadow: 0 0 0 1px rgba(255,255,255,.06), 0 6px 16px -6px rgba(0,0,0,.6); }
      .pill:hover { background: #2d3958; }
      .pill .pen { color: #7d9cff; }
      .g { color: #7d9cff; }
      .b { color: #e6e8eb; }
      .b.outline { box-shadow: inset 0 0 0 1px #3a3d44; }
      .b.outline:hover { background: #26282d; }
      .b.pri { background: #f2f3f5; color: #17181c; }
      .b.pri:hover { background: #fff; }
      .thread::before { border-color: #3a3d44; }
      textarea.pnote::placeholder, textarea.note::placeholder { color: #6b7078; }
      .btn-quote { background: #f2f3f5; color: #17181c; }
      .btn-quote .kbd { color: #6b7078; background: rgba(0,0,0,.06); }
    }
    @media (prefers-reduced-motion: reduce) { *, *::before { animation: none !important; transition: none !important; } }
  `;

  const host = document.createElement('quotedock-ui');
  const root = host.attachShadow({ mode: 'closed' });
  const style = el('style'); style.textContent = CSS;

  const btnQuote = btn('btn-quote');
  const quoteKbd = el('span', 'kbd', IS_MAC ? '⌥ Q' : 'Alt Q');
  btnQuote.append(el('span', null, T.quote), quoteKbd);

  const pop = el('div', 'pop');
  const popQQ = el('div', 'qq');
  const popTxt = el('span', 'txt');
  popQQ.append(el('span', 'g', '“'), popTxt);
  const popNote = el('textarea', 'pnote');
  popNote.rows = 2;
  popNote.placeholder = T.notePh;
  const popBar = el('div', 'bar');
  const bCancel = btn('b quiet', T.cancel, T.cancelTip);
  const bSend = btn('b outline', T.send);
  const bSave = btn('b pri', T.save, T.saveTip);
  bSave.append(el('span', 'k', '↵'));
  popBar.append(bCancel, el('span', 'sp'), bSend, bSave);
  pop.append(popQQ, popNote, popBar);

  const rail = el('div', 'rail');
  const railHead = el('div', 'head');
  const railNum = el('span', 'num');
  const bWrite = btn('lnk pri', T.write, T.writeTip);
  const bClear = btn('lnk', T.clear, T.clearTip);
  const bFold = btn('lnk fold', T.hide, T.hideTip);
  railHead.append(el('span', 'ttl', T.title), railNum, el('span', 'sp'), bWrite, bClear, bFold);
  const list = el('div', 'list');
  rail.append(railHead, list);

  const tab = btn('tab', null, T.show);
  const tabNum = el('span');
  tab.append(el('span', 'g', '“'), tabNum);

  const toast = el('div', 'toast');

  /** 按当前格式更新按钮文字 */
  function applyFormat() {
    bSend.replaceChildren(human ? T.sendHuman : T.send, el('span', 'k', SEND_KEY));
    bSend.title = human ? T.sendTipHuman : T.sendTip;
    bSend.setAttribute('aria-label', bSend.title);
    rail.classList.toggle('human', human);
  }
  applyFormat();
  root.append(style, btnQuote, pop, rail, tab, toast);
  document.documentElement.appendChild(host);

  let toastTimer = 0;
  function showToast(msg) {
    toast.textContent = msg;
    toast.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.style.display = 'none'), 2600);
  }

  // ---------------------------------------------------------------- 回答里被引用的句子：淡蓝底 + 下划线
  // 用 CSS Custom Highlight API，不改动页面 DOM。
  const HL = typeof Highlight === 'function' && window.CSS && window.CSS.highlights; // 注意：本文件的 CSS 常量是样式字符串，这里要用 window.CSS
  if (HL) {
    const s = document.createElement('style');
    s.textContent = '::highlight(quotedock){background-color:rgba(61,108,240,.13);text-decoration:underline 1.5px rgba(61,108,240,.55);text-underline-offset:3px}'
      + '::highlight(quotedock-mark){background-color:rgba(61,108,240,.15);color:#2f5bd8}'
      + '@media (prefers-color-scheme:dark){::highlight(quotedock-mark){background-color:rgba(110,145,255,.24);color:#a9c0ff}}';
    (document.head || document.documentElement).appendChild(s);
  }
  function syncHighlight() {
    if (!HL) return;
    const ranges = items.map((i) => i.range).concat(popSnap ? [popSnap.range] : []).filter(Boolean);
    if (ranges.length) HL.set('quotedock', new Highlight(...ranges));
    else HL.delete('quotedock');
  }

  /** 输入框里所有标记的位置（只处理 contenteditable；textarea 的内容不在 DOM 里，无法高亮） */
  function marksIn(input, re) {
    const out = [];
    let base = 0;
    const w = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      for (const m of t.nodeValue.matchAll(re)) {
        out.push({ node: t, start: m.index, end: m.index + m[0].length, at: base + m.index, text: m[0], n: Number(m[1] || 0) });
      }
      base += t.nodeValue.length;
    }
    return out;
  }

  function syncMarkHighlight() {
    if (!HL) return;
    const input = enabled && lastInput && lastInput.isConnected && !isField(lastInput) ? lastInput : null;
    const ranges = input ? marksIn(input, ANYMARK_RE).map((m) => {
      const r = document.createRange(); r.setStart(m.node, m.start); r.setEnd(m.node, m.end); return r;
    }) : [];
    if (ranges.length) HL.set('quotedock-mark', new Highlight(...ranges));
    else HL.delete('quotedock-mark');
  }
  let markRaf = 0;
  const scheduleMarkHL = () => { if (!markRaf) markRaf = requestAnimationFrame(() => { markRaf = 0; syncMarkHighlight(); }); };
  document.addEventListener('input', scheduleMarkHL, true);

  // ---------------------------------------------------------------- 点输入框里的〔引用N〕→ 回到原文
  const flashStyle = document.createElement('style');
  if (HL) (document.head || document.documentElement).appendChild(flashStyle);
  let flashRaf = 0;

  /** 原文闪一下：快速亮起 → 停一会儿 → 慢慢淡出。::highlight 不支持 transition，所以逐帧改透明度 */
  function flashRange(range) {
    if (!HL) return;
    cancelAnimationFrame(flashRaf);
    const hl = new Highlight(range);
    hl.priority = 1;
    HL.set('quotedock-flash', hl);
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const rgb = dark ? '110,145,255' : '61,108,240', peak = dark ? 0.42 : 0.3;
    const IN = 160, HOLD = 700, OUT = 900, t0 = performance.now();
    const step = (now) => {
      const t = Math.max(0, now - t0);   // rAF 的时间戳可能略早于 t0
      if (t >= IN + HOLD + OUT) { HL.delete('quotedock-flash'); flashStyle.textContent = ''; return; }
      let a;
      if (t < IN) a = 0.15 + 0.85 * (1 - (1 - t / IN) ** 3);          // 亮起：先快后慢
      else if (t < IN + HOLD) a = 1;
      else { const k = (t - IN - HOLD) / OUT; a = 1 - k * k * (3 - 2 * k); }  // 淡出：平滑收尾
      flashStyle.textContent = `::highlight(quotedock-flash){background-color:rgba(${rgb},${(peak * a).toFixed(3)})}`;
      flashRaf = requestAnimationFrame(step);
    };
    flashRaf = requestAnimationFrame(step);
  }

  const rangeAlive = (r) => r && r.startContainer.isConnected && r.endContainer.isConnected && !r.collapsed && r.toString().trim();

  /** 网页重绘过回答（Gemini 会这样），原来的位置失效了：按「前文 + 引文」在页面里重新找（忽略空白） */
  function findQuote(it) {
    if (rangeAlive(it.range)) return it.range;
    const nodes = [], offs = [];
    let all = '';
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (!n.parentElement || editableRoot(n.parentElement) || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(n.parentElement.tagName)
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const v = t.nodeValue;
      for (let k = 0; k < v.length; k++) if (!/\s/.test(v[k])) { all += v[k]; nodes.push(t); offs.push(k); }
    }
    const strip = (x) => (x || '').replace(/\s+/g, '');
    const text = strip(it.text), pre = strip(it.prefix);
    if (!text) return null;
    // 引用一定出现在引用它的消息之前，所以取第一处
    let i = pre ? all.indexOf(pre + text) : -1;
    i = i >= 0 ? i + pre.length : all.indexOf(text);
    if (i < 0) return null;
    const j = i + text.length - 1;
    const r = document.createRange();
    r.setStart(nodes[i], offs[i]);
    r.setEnd(nodes[j], offs[j] + 1);
    it.range = r;
    syncHighlight();
    return r;
  }

  function scrollerOf(node) {
    for (let e = node.nodeType === 1 ? node : node.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const o = getComputedStyle(e).overflowY;
      if ((o === 'auto' || o === 'scroll' || o === 'overlay') && e.scrollHeight > e.clientHeight + 1) return e;
    }
    return null;
  }

  /** 回到第 n 条引用的原文：已经在屏幕上就不动，只闪一下；不在就平滑滚过去，停稳后再闪 */
  function jumpToQuote(n, input) {
    const it = items[n - 1];
    if (!it) return;
    const range = findQuote(it);
    if (!range) { showToast(T.gone); return; }
    const sc = scrollerOf(range.startContainer);
    const box = sc ? sc.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const top = Math.max(0, box.top);
    let bottom = Math.min(window.innerHeight, box.bottom);
    // 输入框通常浮在对话区底部，被它挡住的部分不算「在屏幕上」
    const ib = input ? visualBox(input) : null;
    if (ib && ib.top > top + 80 && ib.top < bottom) bottom = ib.top;
    const r = range.getBoundingClientRect();
    if (r.top >= top + 4 && r.bottom <= bottom - 4) { flashRange(range); return; }
    const h = bottom - top;
    const delta = r.height < h - 48 ? (r.top + r.height / 2) - (top + h * 0.4) : r.top - top - 24;
    const target = sc || window;
    let done = false;
    const go = () => { if (done) return; done = true; target.removeEventListener('scrollend', go); flashRange(range); };
    target.addEventListener('scrollend', go);
    setTimeout(go, 900);
    target.scrollBy({ top: delta, behavior: reduceMotion() ? 'auto' : 'smooth' });
  }

  /** 鼠标位置落在输入框里的哪个〔引用N〕上（只有 contenteditable 能精确判断） */
  function markAtPoint(input, x, y) {
    for (const m of marksIn(input, QMARK_RE)) {
      const r = document.createRange(); r.setStart(m.node, m.start); r.setEnd(m.node, m.end);
      for (const b of r.getClientRects()) if (x >= b.left - 1 && x <= b.right + 1 && y >= b.top - 1 && y <= b.bottom + 1) return m.n;
    }
    return 0;
  }
  /** textarea：看光标是不是落在某个〔引用N〕中间 */
  function markAtCaret(input) {
    const pos = input.selectionStart;
    if (pos == null || pos !== input.selectionEnd) return 0;
    for (const m of input.value.matchAll(QMARK_RE)) if (m.index < pos && pos < m.index + m[0].length) return Number(m[1]);
    return 0;
  }

  document.addEventListener('click', (e) => {
    if (!enabled || !items.length || e.button !== 0 || e.composedPath().includes(host)) return;
    const input = editableRoot(e.target);
    if (!input) return;
    let n = 0;
    if (isField(input)) n = markAtCaret(input);
    else if (window.getSelection().isCollapsed) n = markAtPoint(input, e.clientX, e.clientY);
    if (n) jumpToQuote(n, input);
  }, true);

  // 鼠标移到〔引用N〕上时变成小手，提示可以点
  let hoverRaf = 0, hoverInput = null;
  document.addEventListener('mousemove', (e) => {
    if (hoverRaf || !enabled || !items.length) return;
    const { target, clientX: x, clientY: y } = e;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      const input = editableRoot(target);
      const hit = input && !isField(input) && HAS_QMARK.test(input.textContent) && markAtPoint(input, x, y);
      if (hit) { input.style.cursor = 'pointer'; hoverInput = input; }
      else if (hoverInput) { hoverInput.style.cursor = ''; hoverInput = null; }
    });
  }, { capture: true, passive: true });

  // ---------------------------------------------------------------- 划词 → 「引用」按钮
  let pending = null; // 当前选区快照

  function snapshotSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const text = sel.toString().trim();
    if (!text) return null;
    const range = sel.getRangeAt(0);
    if (editableRoot(range.commonAncestorContainer)) return null; // 输入框里的选择不处理
    if (host.contains(range.commonAncestorContainer)) return null;

    // 取前后文：只在引文所在的「段落级」元素里取，避免跨段/抓到无关内容
    let block = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    while (block.parentElement && block !== document.body && /^(inline|contents)/.test(getComputedStyle(block).display)) block = block.parentElement;
    let prefix = '', suffix = '';
    try {
      const pre = document.createRange();
      pre.selectNodeContents(block); pre.setEnd(range.startContainer, range.startOffset);
      prefix = pre.toString().replace(/\s+/g, ' ').slice(-CONTEXT_LEN).trimStart();
      const post = document.createRange();
      post.selectNodeContents(block); post.setStart(range.endContainer, range.endOffset);
      suffix = post.toString().replace(/\s+/g, ' ').slice(0, CONTEXT_LEN).trimEnd();
    } catch (_) { /* 忽略 */ }

    const rects = range.getClientRects();
    const rect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    return { text, prefix, suffix, rect, box: range.getBoundingClientRect(), range: range.cloneRange() };
  }

  function showQuoteButton() {
    if (!enabled || popSnap) return;
    pending = snapshotSelection();
    if (!pending) { btnQuote.style.display = 'none'; return; }
    const r = pending.rect;
    btnQuote.style.display = 'inline-flex';
    const bw = btnQuote.offsetWidth, bh = btnQuote.offsetHeight;
    // 放在选区最后一行的下方、紧挨着鼠标松开的位置：
    // Edge 自带的划词菜单（Copilot / 复制 / 搜索）出现在选区上方，放下面就不会叠在一起
    const left = Math.min(r.right - 14, window.innerWidth - bw - 8);
    let top = r.bottom + 10;
    if (top + bh > window.innerHeight - 8) top = r.top - bh - 10;
    btnQuote.style.left = Math.max(8, left) + 'px';
    btnQuote.style.top = Math.max(8, top) + 'px';
  }

  function hideQuoteButton() { btnQuote.style.display = 'none'; }

  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /**
   * 真实弹簧：解阻尼振动方程，采样成 CSS linear() 曲线。
   * stiffness 越大越快，damping 越大越不回弹；浏览器不支持 linear() 时退回近似的贝塞尔曲线。
   */
  function spring(stiffness, damping) {
    const w0 = Math.sqrt(stiffness), z = damping / (2 * w0), wd = w0 * Math.sqrt(Math.max(0, 1 - z * z));
    const x = (t) => (z < 1
      ? 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t))
      : 1 - (1 + w0 * t) * Math.exp(-w0 * t));
    let d = 0.1;
    while (d < 2 && !(Math.abs(1 - x(d)) < 0.002 && Math.abs(1 - x(d + 0.08)) < 0.002)) d += 1 / 120;
    const pts = [];
    for (let i = 0; i <= 48; i++) pts.push(+x((i / 48) * d).toFixed(4));
    pts[48] = 1;
    const ok = window.CSS && window.CSS.supports && window.CSS.supports('transition-timing-function', 'linear(0, 1)');
    return { easing: ok ? `linear(${pts.join(',')})` : 'cubic-bezier(.2,.8,.2,1)', duration: Math.round(d * 1000) };
  }
  const SP_MOVE = spring(240, 30);    // 其他胶囊让位：干脆、不回弹
  const SP_OPEN = spring(300, 28);    // 胶囊长成卡片：带一丁点回弹
  const SP_CLOSE = spring(380, 38);   // 卡片收回胶囊：利落

  // ---------------------------------------------------------------- 就地小框
  let popSnap = null;

  function autoGrow(t, max = Infinity) {
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight + 2, max) + 'px';
  }

  function openPop(snap) {
    if (!snap) return;
    hideQuoteButton();
    if (popAnim) { popAnim.cancel(); popAnim = null; }
    pop.classList.remove('closing');
    popQQ.style.visibility = '';
    popSnap = snap;
    popTxt.textContent = snap.text;
    popNote.value = '';
    pop.classList.remove('show', 'up');
    pop.style.visibility = 'hidden';
    pop.style.display = 'block';
    autoGrow(popNote, 160);
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    const r = snap.box;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - pw - 8);
    // 下方放不下（会压到输入框或出屏幕）就放到选区上方
    const input = findBestInput();
    const floor = input ? Math.min(window.innerHeight, visualBox(input).top) - 8 : window.innerHeight - 8;
    let top = r.bottom + 10;
    if (top + ph > floor && r.top - ph - 10 >= 8) { top = r.top - ph - 10; pop.classList.add('up'); }
    pop.style.left = left + 'px';
    pop.style.top = Math.max(8, top) + 'px';
    pop.style.display = '';
    pop.style.visibility = '';
    pop.classList.add('show');
    window.getSelection()?.removeAllRanges();
    syncHighlight();
    popNote.focus({ preventScroll: true });
  }

  let popAnim = null;
  function closePop(fade) {
    popSnap = null;
    syncHighlight();
    if (!pop.classList.contains('show')) return;
    if (!fade || reduceMotion()) { pop.classList.remove('show', 'closing'); return; }
    pop.classList.add('closing');
    const a = pop.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.97)' }],
      { duration: 180, easing: 'cubic-bezier(.4,0,.7,.2)', fill: 'forwards' });
    popAnim = a;
    a.finished.then(() => {
      if (popAnim !== a) return;
      popAnim = null;
      pop.classList.remove('show', 'closing');
      popQQ.style.visibility = '';
      a.cancel();
    }, () => {});
  }

  /** 保存：引文进右侧引用栏；send=true 时整理后直接发送 */
  function commitPop(send) {
    const snap = popSnap;
    if (!snap) return;
    const from = popQQ.getBoundingClientRect();
    const id = nextId++;
    const input = findBestInput();
    const caret = input ? caretOf(input) : null;   // 必须在聚焦前取：聚焦可能把光标挪到开头
    items.push({ id, text: snap.text, prefix: snap.prefix, suffix: snap.suffix, note: popNote.value.trim(), range: snap.range });
    const no = items.length;
    justAdded = id;
    // 打字打到一半引用：在光标处留一个〔引用N〕占位，AI 能看出这句话的哪里提到了哪条引用
    const touchInput = () => {
      if (!input) return;
      lastInput = input;
      if (quoteMarks && !human) insertAtCaret(input, qMark(no), caret);
      else if (!send) input.focus({ preventScroll: true });
      scheduleMarkHL();
    };
    if (send) {
      closePop(false);
      renderRail();
      if (human) { writeOut(input); return; }
      touchInput();
      if (input) doSend(input, null);
      else showToast(T.savedNoInput);
      return;
    }
    const fly = !reduceMotion();
    if (fly) popQQ.style.visibility = 'hidden';   // 引文本身变成纸条飞走，小框其余部分淡出
    closePop(true);
    flying = fly;
    renderRail();
    flying = false;
    flyTo(from, id);
    // 往输入框里插占位会触发网页自己的大量逻辑（Gemini 尤其重），等动画先提交给合成器再做，起飞不卡
    if (fly) requestAnimationFrame(() => setTimeout(touchInput, 0));
    else touchInput();
  }

  popNote.addEventListener('input', () => autoGrow(popNote, 160));
  popNote.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closePop(true); return; }
    if (!isSendKey(e) || e.shiftKey) return;
    e.preventDefault();
    commitPop(e.ctrlKey || e.metaKey);
  });
  bCancel.addEventListener('click', () => closePop(true));
  bSave.addEventListener('click', () => commitPop(false));
  bSend.addEventListener('click', () => commitPop(true));

  btnQuote.addEventListener('mousedown', (e) => e.preventDefault()); // 保留选区
  btnQuote.addEventListener('click', (e) => { e.preventDefault(); openPop(pending); });

  document.addEventListener('mouseup', (e) => {
    if (e.composedPath().includes(host)) return;
    setTimeout(showQuoteButton, 10);
  }, true);
  document.addEventListener('keyup', (e) => {
    if (e.shiftKey || e.key === 'Shift') setTimeout(showQuoteButton, 10);
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (e.composedPath().includes(host)) return;
    hideQuoteButton();
    if (openId) setOpen(0);
    // 点到外面：没写要求就直接关掉；写了要求的不丢，等用户自己点取消/保存
    if (popSnap && !popNote.value.trim()) closePop(true);
  }, true);
  window.addEventListener('scroll', hideQuoteButton, true);

  /** 快捷键：引用当前选中的文字 */
  function quoteBySelection() {
    if (!enabled) return false;
    const snap = snapshotSelection();
    if (snap) { openPop(snap); return true; }
    if (!popSnap) showToast(T.selectFirst);
    return false;
  }

  // 主通道：浏览器级快捷键（manifest 的 commands，网页抢不走，可在扩展快捷键页面改键）
  if (hasChrome && chrome.runtime && chrome.runtime.onMessage) {
    try {
      chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === 'quotedock:quote') quoteBySelection(); });
      chrome.runtime.sendMessage({ type: 'quotedock:shortcut' }).then((k) => {
        if (k) quoteKbd.textContent = k.replace(/\+/g, ' ');
      }, () => {});
    } catch (_) { /* 扩展刚被重新加载，旧页面里的脚本已失效 */ }
  }

  // 备用通道：网页里直接监听 Alt+Q（测试页、或浏览器快捷键没生效时）。用物理键位判断，不受中文输入法影响
  document.addEventListener('keydown', (e) => {
    if (enabled && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.code === 'KeyQ' || e.key === 'q' || e.key === 'Q')) {
      if (snapshotSelection()) { e.preventDefault(); quoteBySelection(); }
    }
  }, true);

  // 记录最近使用的输入框
  document.addEventListener('focusin', (e) => {
    if (e.composedPath().includes(host)) return;
    const r = editableRoot(e.target);
    if (r) { lastInput = r; positionRail(); }
  }, true);

  // ---------------------------------------------------------------- 飞入动画
  let justAdded = 0;

  let flying = false;

  /**
   * 小框里的引文像一张小纸条一样「飞」进右侧引用栏：
   * - 起点就是小框里那块引文，终点是新胶囊；途中两者交叉淡变、边飞边缩，像被「收」进去；
   * - 横向先快后慢、纵向先慢后快，走出一条自然的弧线；距离越远飞得越久一点，但不拖沓；
   * - 只用 transform / opacity，交给合成器线程，Gemini 这种重页面也不掉帧；
   * - 落地前如果目标位置变了（输入框伸缩等），再补一小段对齐，不会「啪」地跳。
   */
  function flyTo(from, id) {
    const card = list.querySelector(`[data-id="${id}"]`);
    const pill = card && card.querySelector('.pill');
    const toTab = !railShown();
    const target = toTab ? (tab.classList.contains('show') ? tab : null) : pill;
    if (!target || !pill || reduceMotion() || !from.width) { popQQ.style.visibility = ''; return; }

    const to = target.getBoundingClientRect();
    const w = toTab ? 120 : to.width;
    const h = toTab ? 28 : to.height;
    const endL = toTab ? to.left - w + 14 : to.left;
    const endT = toTab ? to.top + (to.height - h) / 2 : to.top;

    const outer = el('div', 'flyer');
    const mid = el('div', 'fy');
    const a = popQQ.cloneNode(true);              // 起点：小框里的引文
    a.classList.add('fa');
    a.style.visibility = '';
    Object.assign(a.style, { width: from.width + 'px', height: from.height + 'px' });
    const b = pill.cloneNode(true);               // 终点：胶囊
    b.classList.add('fb');
    b.style.width = w + 'px';
    mid.append(a, b);
    outer.append(mid);
    Object.assign(outer.style, { left: endL + 'px', top: endT + 'px', width: w + 'px', height: h + 'px' });
    root.append(outer);

    const dx = from.left - endL, dy = from.top - endT;
    const k = h / from.height;                                  // 引文块缩到胶囊高度（等比，文字不变形）
    const kb = Math.min(1.4, Math.max(1, from.height / h));     // 胶囊从稍大一点缩回原尺寸
    const D = Math.round(Math.min(620, Math.max(430, 340 + Math.hypot(dx, dy) * 0.22)));
    // 纵向先走、横向后到：纸条从左侧「滑进」槽位，不会压过栏头和上面的胶囊
    const EX = 'cubic-bezier(.5,.04,.28,1)';
    const EY = 'cubic-bezier(.24,.7,.2,1)';
    const ES = 'cubic-bezier(.3,.6,.25,1)';       // 缩放：跟随整体进度
    const o = (e) => ({ duration: D, easing: e, fill: 'forwards' });
    target.style.visibility = 'hidden';
    outer.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], o(EX));
    const ax = mid.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], o(EY));
    a.animate([{ transform: 'none' }, { transform: `scale(${k})` }], o(ES));
    a.animate([{ opacity: 1 }, { opacity: 0, offset: 0.3 }, { opacity: 0 }], o('linear'));
    b.animate([{ transform: `scale(${kb})` }, { transform: 'none' }], o(ES));
    b.animate([{ opacity: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 1, offset: 0.36 }, { opacity: 1 }], o('linear'));
    if (toTab) outer.animate([{ opacity: 1 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }], o('linear'));

    const land = () => {
      target.style.visibility = '';
      outer.remove();
      target.classList.remove('land', 'bump'); void target.offsetWidth;
      target.classList.add(toTab ? 'bump' : 'land');
    };
    ax.finished.then(() => {
      if (!outer.isConnected) return land();
      const now = target.getBoundingClientRect();
      const ddx = now.left - endL, ddy = now.top - endT;
      if (toTab || (Math.abs(ddx) < 1 && Math.abs(ddy) < 1)) return land();
      // 目标在飞行途中挪了位置：从当前落点平滑补到新位置
      outer.animate([{ transform: 'none' }, { transform: `translate(${ddx}px, ${ddy}px)` }],
        { duration: 160, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards', composite: 'add' }).finished.then(land, land);
    }).catch(() => { outer.remove(); target.style.visibility = ''; });
  }

  // ---------------------------------------------------------------- 右侧引用栏
  let railOpen = false;   // 窄窗口模式下，用户是否展开了引用栏
  let wide = true;        // 输入框右边是否有足够空间放引用栏
  const railShown = () => rail.classList.contains('show');

  function removeItem(id, node) {
    const done = () => {
      const k = items.findIndex((i) => i.id === id) + 1;
      if (!k) return;
      items = items.filter((i) => i.id !== id);
      renderRail();
      rewriteQuoteMarks((n) => (n === k ? '' : n > k ? qMark(n - 1) : null));
    };
    if (reduceMotion() || !node) return done();
    node.classList.add('out');
    setTimeout(done, 160);
  }

  bClear.addEventListener('click', () => { items = []; renderRail(); rewriteQuoteMarks(() => ''); });
  bWrite.addEventListener('click', () => writeOut(null));
  bFold.addEventListener('click', () => { railOpen = false; positionRail(); });
  tab.addEventListener('click', () => { railOpen = true; positionRail(true); });

  let openId = 0;   // 当前展开编辑的那条

  /** 记下引用栏里每样东西现在的位置（含正在进行的动画） */
  function railRects() {
    const m = new Map([['head', railHead.getBoundingClientRect()]]);
    for (const c of list.children) m.set(c.dataset.id, c.getBoundingClientRect());
    return m;
  }
  /** 布局变了之后，让每样东西从旧位置平滑滑到新位置；composite:add 让连续变化能自然叠加 */
  function railFlip(before, skip = []) {
    if (!before || reduceMotion() || !railShown()) return;
    for (const c of [railHead, ...list.children]) {
      const key = c === railHead ? 'head' : c.dataset.id;
      const a = before.get(key);
      if (!a || skip.includes(key)) continue;
      const dy = a.top - c.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) continue;
      c.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }],
        { duration: SP_MOVE.duration, easing: SP_MOVE.easing, composite: 'add' });
    }
  }

  const insetOf = (r, box, rad) =>
    `inset(${r.top - box.top}px ${box.right - r.right}px ${box.bottom - r.bottom}px ${r.left - box.left}px round ${rad}px)`;
  const CARD_R = 11, SPREAD = 48;     // 卡片圆角；收尾时把裁切放大到能露出整圈阴影（同心圆角，卡片形状不变）
  const FULL = `inset(${-SPREAD}px round ${CARD_R + SPREAD}px)`;
  const CARD = `inset(0px round ${CARD_R}px)`;

  /** 胶囊 → 卡片：卡片从胶囊的形状「长」出来，内容稍后浮现，胶囊文字同时淡出 */
  function morphOpen(card, pr, pillBg, pillGhost) {
    const body = card.querySelector('.body');
    const br = body.getBoundingClientRect();
    const o = { duration: SP_OPEN.duration, easing: SP_OPEN.easing };
    body.animate([{ clipPath: insetOf(pr, br, pr.height / 2) }, { clipPath: CARD, offset: 0.82 }, { clipPath: FULL }], o);
    body.animate([{ backgroundColor: pillBg }, { backgroundColor: getComputedStyle(body).backgroundColor }],
      { duration: 260, easing: 'cubic-bezier(.3,.7,.2,1)' });
    [...body.children].forEach((k, i) => k.animate(
      [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }],
      { duration: 280, delay: 70 + i * 30, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
    if (pillGhost) {
      root.append(pillGhost);
      pillGhost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'linear', fill: 'forwards' })
        .finished.then(() => pillGhost.remove(), () => pillGhost.remove());
    }
  }

  /** 卡片 → 胶囊：用旧卡片的替身收拢成胶囊的形状，真胶囊在收尾时浮现 */
  function morphClose(card, ghost) {
    const pill = card.querySelector('.pill');
    const pr = pill.getBoundingClientRect();
    const gr = ghost.getBoundingClientRect();
    const o = { duration: SP_CLOSE.duration, easing: SP_CLOSE.easing, fill: 'forwards' };
    const pillBg = getComputedStyle(pill).backgroundColor;
    ghost.animate([{ clipPath: FULL }, { clipPath: CARD, offset: 0.18 }, { clipPath: insetOf(pr, gr, pr.height / 2) }], o);
    ghost.animate([{ backgroundColor: getComputedStyle(ghost).backgroundColor }, { backgroundColor: pillBg }], o);
    [...ghost.children].forEach((k) => k.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, easing: 'linear', fill: 'forwards' }));
    ghost.animate([{ opacity: 1 }, { opacity: 1, offset: 0.4 }, { opacity: 0, offset: 0.75 }, { opacity: 0 }], { duration: SP_CLOSE.duration, easing: 'linear', fill: 'forwards' })
      .finished.then(() => ghost.remove(), () => ghost.remove());
    pill.animate([{ opacity: 0 }, { opacity: 0, offset: 0.15 }, { opacity: 1, offset: 0.5 }, { opacity: 1 }],
      { duration: SP_CLOSE.duration, easing: 'linear' });
  }

  /** 把一个元素原样复制成固定定位的替身（textarea 的内容要手动带上） */
  function ghostOf(node, r, cls) {
    const g = node.cloneNode(true);
    g.classList.add('ghost', cls);
    g.removeAttribute('title');
    Object.assign(g.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    const ta = node.querySelector('textarea'), gta = g.querySelector('textarea');
    if (ta && gta) { gta.value = ta.value; gta.style.height = ta.style.height; }
    return g;
  }

  /** 只有内容超过引用栏最大高度时才让列表滚动 */
  function syncListClip() {
    const max = parseFloat(rail.style.maxHeight) || Infinity;
    const pad = rail.classList.contains('float') ? 18 : 0;
    const need = railHead.offsetHeight + list.scrollHeight + pad > max;
    if (need !== list.classList.contains('clip')) list.classList.toggle('clip', need);
  }

  function setOpen(id, focusNote) {
    const prev = openId;
    const animate = id !== prev && railShown() && !reduceMotion();
    const cardOf = (k) => (k ? list.querySelector(`[data-id="${k}"]`) : null);
    const nextCard = cardOf(id), prevCard = cardOf(prev);
    let before = null, pr = null, pillBg = '', pillGhost = null, bodyGhost = null;
    if (animate) {
      before = railRects();
      if (nextCard) {
        const p = nextCard.querySelector('.pill');
        pr = p.getBoundingClientRect();
        pillBg = getComputedStyle(p).backgroundColor;
        pillGhost = ghostOf(p, pr, 'pill');
      }
      if (prevCard && prevCard.classList.contains('open')) {
        const b = prevCard.querySelector('.body');
        bodyGhost = ghostOf(b, b.getBoundingClientRect(), 'body');
      }
    }
    openId = id;
    for (const c of list.children) {
      const on = Number(c.dataset.id) === id;
      c.classList.toggle('open', on);
      if (on) {
        const note = c.querySelector('textarea.note');
        autoGrow(note, 180);
        if (focusNote) { note.focus({ preventScroll: true }); note.setSelectionRange(note.value.length, note.value.length); }
        syncListClip();
        c.scrollIntoView({ block: 'nearest' });
      }
    }
    if (!id) syncListClip();
    if (!animate) return;
    railFlip(before, [String(id), String(prev)]);
    if (nextCard && pr) morphOpen(nextCard, pr, pillBg, pillGhost);
    if (prevCard && bodyGhost) { root.append(bodyGhost); morphClose(prevCard, bodyGhost); }
  }

  function renderRail() {
    root.querySelectorAll('.flyer, .ghost').forEach((g) => g.remove()); // 连续快速引用时，丢掉还在飞的旧纸条
    const wasShown = railShown();
    const before = wasShown ? railRects() : null;
    list.replaceChildren();
    syncHighlight();
    if (!items.length) {
      railOpen = false; openId = 0;
      rail.classList.remove('show');
      tab.classList.remove('show');
      return;
    }
    if (!items.some((i) => i.id === openId)) openId = 0;
    railNum.textContent = String(items.length).padStart(2, '0');
    tabNum.textContent = String(items.length);

    items.forEach((it, idx) => {
      const no = String(idx + 1).padStart(2, '0');
      const card = el('div', 'card' + (it.id === openId ? ' open' : ''));
      card.dataset.id = String(it.id);

      // 平时的胶囊
      const pill = btn('pill');
      pill.title = it.text + (it.note ? '\n\n✎ ' + it.note : '') + '\n\n' + T.editNote;
      const pen = el('span', 'pen', it.note ? '✎' : '');
      const px = el('span', 'x', '×');
      px.setAttribute('role', 'button'); px.title = T.remove;
      px.addEventListener('click', (e) => { e.stopPropagation(); removeItem(it.id, card); });
      pill.append(el('span', 'n', no), el('span', 'g', '“'), el('span', 't', it.text.replace(/\s+/g, ' ')), pen, px);
      pill.addEventListener('click', () => setOpen(it.id, true));

      // 编辑时的卡片
      const body = el('div', 'body');
      const top = el('div', 'top');
      const fold = btn('x', '–', T.collapse);
      fold.style.opacity = '1';
      fold.addEventListener('click', () => setOpen(0));
      const x = btn('x', '×', T.remove);
      x.addEventListener('click', () => removeItem(it.id, card));
      top.append(el('span', null, no), el('span', 'sp'), fold, x);
      const qt = el('div', 'qt');
      qt.append(el('span', 'g', '“'), el('span', 'txt', it.text));
      const thread = el('div', 'thread');
      const note = el('textarea', 'note');
      note.rows = 1;
      note.placeholder = T.notePh2;
      note.title = T.noteTip;
      note.value = it.note;
      note.addEventListener('input', () => {
        it.note = note.value; autoGrow(note, 180);
        pen.textContent = it.note.trim() ? '✎' : '';
      });
      note.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { setOpen(0); return; }
        if (isSendKey(e) && !e.shiftKey) {
          e.preventDefault();
          setOpen(0);
          const input = findBestInput();
          if (input) input.focus();
        }
      });
      thread.append(note);
      body.append(top, qt, thread);
      card.append(pill, body);
      list.append(card);
    });
    positionRail(!flying);
    syncListClip();
    if (openId) setOpen(openId);
    if (justAdded) list.scrollTop = list.scrollHeight;
    justAdded = 0;
    railFlip(before);
    // 第一条飞进来时，栏头稍后淡入，不和纸条抢眼
    if (!wasShown && flying && railShown()) {
      railHead.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        { duration: 320, delay: 220, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
    }
  }

  // 点引用栏以外的地方：收起正在编辑的那条
  rail.addEventListener('mousedown', (e) => {
    if (openId && !e.composedPath().some((n) => n.classList && n.classList.contains('open'))) setOpen(0);
  });

  /** 找到输入框外层那个「看起来像输入框」的容器 */
  //（Gemini 的打字区只有 405px 宽，而整块输入卡片带着模式选择、发送按钮有 660px，要找到外面那块卡片）
  function visualBox(input) {
    let box = input;
    const maxW = Math.min(window.innerWidth * 0.8, 1100);
    for (let i = 0, p = input.parentElement; i < 12 && p && p !== document.body; i++, p = p.parentElement) {
      const r = p.getBoundingClientRect();
      if (r.height > 320 || r.width > maxW) break;
      box = p;
    }
    const r = box.getBoundingClientRect();
    let { left, top, right, bottom } = r;
    // 保险：把发送按钮也算进来，引用栏绝不能挡住它
    const send = findSendButton(input);
    if (send) {
      const b = send.getBoundingClientRect();
      left = Math.min(left, b.left); top = Math.min(top, b.top); right = Math.max(right, b.right); bottom = Math.max(bottom, b.bottom);
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function setShown(node, show, animate) {
    const was = node.classList.contains('show');
    node.classList.toggle('show', show);
    if (show && !was && animate && node === rail) { rail.classList.remove('enter'); void rail.offsetWidth; rail.classList.add('enter'); }
  }

  function positionRail(animate) {
    if (!items.length) return;
    const input = findBestInput();
    const r = input ? visualBox(input) : null;
    const vw = window.innerWidth, vh = window.innerHeight;
    const bottom = r ? Math.max(12, vh - r.bottom) : 24;
    wide = !!r && vw - r.right >= RAIL_W + 32;
    rail.classList.toggle('float', !wide);
    if (wide) {
      // 宽屏：贴在窗口最右边（不压对话内容），底边与输入框对齐，往上长
      setShown(tab, false);
      setShown(rail, true, animate);
      const prevB = parseFloat(rail.style.bottom);
      rail.style.left = '';
      rail.style.right = '20px';
      rail.style.bottom = bottom + 'px';
      if (railShown() && !rail.classList.contains('float') && Math.abs(prevB - bottom) > 1 && !reduceMotion()) {
        rail.animate([{ transform: `translateY(${bottom - prevB}px)` }, { transform: 'none' }],
          { duration: SP_MOVE.duration, easing: SP_MOVE.easing, composite: 'add' });
      }
      rail.style.maxHeight = Math.max(160, Math.min(vh * 0.6, vh - bottom - 72)) + 'px';
    } else {
      // 窄屏：平时只露右边缘一个小标签，点开后浮在右侧
      setShown(tab, !railOpen);
      setShown(rail, railOpen, animate);
      // 浮在输入框上方，不挡发送按钮
      const above = r ? Math.max(12, vh - r.top + 10) : 96;
      tab.style.bottom = above + 'px';
      rail.style.left = '';
      rail.style.right = '12px';
      rail.style.bottom = above + 'px';
      rail.style.maxHeight = Math.max(160, Math.min(vh * 0.7, vh - above - 24)) + 'px';
    }
  }
  window.addEventListener('resize', () => { positionRail(); if (items.length) syncListClip(); });
  window.addEventListener('scroll', () => positionRail(), true);
  setInterval(() => { if (items.length) positionRail(); if (lastInput) scheduleMarkHL(); }, 400);

  // ---------------------------------------------------------------- 插图位置标记
  // 粘贴/拖入图片时，在光标处插入〔图N〕，让 AI 知道这张图是在句子的哪个位置插进来的。
  let lastCaret = null; // contenteditable 里最近一次的光标位置

  document.addEventListener('selectionchange', () => {
    const s = window.getSelection();
    if (!s || !s.rangeCount) return;
    const r = s.getRangeAt(0);
    const ed = editableRoot(r.startContainer);
    if (ed && !isField(ed)) lastCaret = { input: ed, range: r.cloneRange(), offset: textOffset(ed, r.startContainer, r.startOffset) };
  });

  const imageCount = (dt) => {
    if (!dt) return 0;
    const fromItems = [...(dt.items || [])].filter((i) => i.kind === 'file' && /^image\//.test(i.type)).length;
    return fromItems || [...(dt.files || [])].filter((f) => /^image\//.test(f.type)).length;
  };

  function nextImageNo(input) {
    let max = 0;
    for (const m of readInput(input).matchAll(IMG_RE)) max = Math.max(max, Number(m[1]));
    return max + 1;
  }

  /** 光标在输入框文字里的位置（第几个字） */
  function textOffset(input, node, off) {
    try {
      const r = document.createRange();
      r.selectNodeContents(input);
      r.setEnd(node, off);
      return r.toString().length;
    } catch (_) { return null; }
  }

  /** 第 off 个字处的光标；没有文字时放进最后一个段落里 */
  function rangeAt(input, off) {
    const r = document.createRange();
    const w = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      if (off != null && off <= t.nodeValue.length) { r.setStart(t, off); return r; }
      if (off != null) off -= t.nodeValue.length;
      last = t;
    }
    if (last) { r.setStart(last, last.nodeValue.length); return r; }
    let n = input;
    while (n.lastElementChild && n.lastElementChild.tagName !== 'BR') n = n.lastElementChild;
    r.setStart(n, 0);
    return r;
  }

  /** 在记下的光标处插入文字（走浏览器的「输入」通道，各家编辑器都能正常接收） */
  function insertAtCaret(input, text, caret) {
    input.focus({ preventScroll: true });
    if (isField(input)) {
      const len = input.value.length;
      const s = Math.min(caret && caret.start != null ? caret.start : len, len), e = Math.min(caret && caret.end != null ? caret.end : len, len);
      input.setSelectionRange(s, e);
      let ok = false;
      try { ok = document.execCommand('insertText', false, text); } catch (_) { /* 忽略 */ }
      if (!ok || !input.value.includes(text)) {
        input.setRangeText(text, s, e, 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return;
    }
    const sel = window.getSelection();
    let r = caret && caret.range;
    if (!(r && r.startContainer.isConnected && input.contains(r.startContainer))) {
      r = caret && caret.offset != null ? rangeAt(input, caret.offset) : null;
    }
    if (!r && (!sel.rangeCount || !input.contains(sel.anchorNode))) r = rangeAt(input, null);
    if (r) { sel.removeAllRanges(); sel.addRange(r); }
    try { document.execCommand('insertText', false, text); } catch (_) { /* 忽略 */ }
  }

  function insertImageMarks(input, n, caret) {
    let k = nextImageNo(input);
    insertAtCaret(input, Array.from({ length: n }, () => iMark(k++)).join(''), caret);
  }

  /** 改写输入框里的〔引用N〕：map(N) 返回新文字（'' 表示删掉），null 表示不动 */
  function rewriteQuoteMarks(map) {
    const input = lastInput && lastInput.isConnected ? lastInput : findBestInput();
    if (!input || !HAS_QMARK.test(readInput(input))) return;
    if (isField(input)) {
      const v = input.value, caret = input.selectionEnd ?? v.length;
      let out = '', last = 0, nc = caret;
      for (const m of v.matchAll(QMARK_RE)) {
        const to = map(Number(m[1])) ?? m[0];
        out += v.slice(last, m.index) + to;
        if (m.index + m[0].length <= caret) nc += to.length - m[0].length;
        last = m.index + m[0].length;
      }
      out += v.slice(last);
      if (out === v) return;
      const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, out);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      try { input.setSelectionRange(nc, nc); } catch (_) { /* 忽略 */ }
      return;
    }
    const todo = marksIn(input, QMARK_RE).map((m, i) => ({ i, at: m.at, len: m.text.length, to: map(m.n) }))
      .filter((m) => m.to != null);
    if (!todo.length) return;
    let caret = lastCaret && lastCaret.input === input && lastCaret.offset != null ? lastCaret.offset : null;
    input.focus({ preventScroll: true });
    const sel = window.getSelection();
    // 从后往前改，前面标记的位置不受影响；每次都重新找，编辑器重绘过 DOM 也没关系
    for (let k = todo.length - 1; k >= 0; k--) {
      const m = marksIn(input, QMARK_RE)[todo[k].i];
      if (!m) continue;
      const r = document.createRange(); r.setStart(m.node, m.start); r.setEnd(m.node, m.end);
      sel.removeAllRanges(); sel.addRange(r);
      try { document.execCommand(todo[k].to ? 'insertText' : 'delete', false, todo[k].to); } catch (_) { /* 忽略 */ }
      if (caret != null && todo[k].at + todo[k].len <= caret) caret += todo[k].to.length - todo[k].len;
    }
    if (caret != null) { sel.removeAllRanges(); sel.addRange(rangeAt(input, caret)); }
    scheduleMarkHL();
  }

  function caretOf(input) {
    if (isField(input)) return { start: input.selectionStart ?? input.value.length, end: input.selectionEnd ?? input.value.length };
    const s = window.getSelection();
    if (s && s.rangeCount && input.contains(s.anchorNode)) return { range: s.getRangeAt(0).cloneRange() };
    return lastCaret && lastCaret.input === input ? { range: lastCaret.range, offset: lastCaret.offset } : null;
  }

  document.addEventListener('paste', (e) => {
    if (!enabled || !imgMarks || human || e.composedPath().includes(host)) return;
    const input = editableRoot(e.target);
    if (!input) return;
    const n = imageCount(e.clipboardData);
    if (!n || (e.clipboardData.getData('text/plain') || '').trim()) return; // 图文混合粘贴不处理
    const caret = caretOf(input);
    // 等网页自己把图片收进附件后再插标记
    setTimeout(() => insertImageMarks(input, n, caret), 60);
  }, true);

  document.addEventListener('drop', (e) => {
    if (!enabled || !imgMarks || human || e.composedPath().includes(host)) return;
    const n = imageCount(e.dataTransfer);
    if (!n) return;
    const input = editableRoot(e.target) || findBestInput();
    if (!input) return;
    const caret = isField(input) ? caretOf(input) : (lastCaret && lastCaret.input === input ? { range: lastCaret.range, offset: lastCaret.offset } : null);
    setTimeout(() => insertImageMarks(input, n, caret), 60);
  }, true);

  // ---------------------------------------------------------------- 组装发送文本
  /** 「给人」模式：已有文字在前，后面依次是 Markdown 引用块 + 对这条的回复（GitHub「Quote reply」同款写法） */
  function composeHuman(mainText) {
    const main = mainText.replace(ANYMARK_RE, '').replace(/\s+$/, '');
    const parts = [];
    if (main.trim()) parts.push(main, '');
    items.forEach((it) => {
      it.text.split(/\r?\n/).forEach((line) => parts.push(line.trim() ? '> ' + line : '>'));
      parts.push('');
      const note = it.note.trim();
      if (note) parts.push(note, '');
    });
    return parts.join('\n').trim();
  }

  function compose(mainText) {
    if (human) return composeHuman(mainText);
    let main = mainText.trim();
    if (!main.replace(QMARK_RE, '').trim()) main = '';
    const parts = [HEADER];
    if (HAS_QMARK.test(main)) parts.push(QUOTE_NOTE);
    if (HAS_IMARK.test(main)) parts.push(IMG_NOTE);
    parts.push('');
    items.forEach((it, idx) => {
      parts.push(qLabel(idx + 1));
      it.text.split(/\r?\n/).forEach((line) => parts.push('> ' + line));
      if (it.text.length < SHORT_QUOTE && (it.prefix || it.suffix)) {
        parts.push(EN ? `(Context: …${it.prefix}[HERE]${it.suffix}…)` : `（定位：…${it.prefix}【此处】${it.suffix}…）`);
      }
      const note = it.note.trim();
      if (note) parts.push('↳ ' + note);
      parts.push('');
    });
    if (main) parts.push(MAIN_LABEL, main);
    parts.push(END);
    return parts.join('\n');
  }

  // ---------------------------------------------------------------- 写入输入框
  const norm = (s) => s.replace(/\s+/g, '');

  function setInputText(input, text) {
    input.focus();
    if (isField(input)) {
      const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    const want = norm(text).replace(/>/g, '');
    const ok = human
      ? () => { const t = norm(readInput(input)).replace(/>/g, ''); return t.includes(want.slice(0, 24)) && t.includes(want.slice(-24)); }
      : () => { const t = norm(readInput(input)); return t.includes(norm(MARK)) && t.includes(norm(END)); };
    const selectAll = () => {
      const sel = window.getSelection();
      const r = document.createRange();
      r.selectNodeContents(input);
      sel.removeAllRanges(); sel.addRange(r);
    };
    // 1) 模拟「输入」：编辑器（ProseMirror / Quill / Lexical）都能正常接收
    selectAll();
    try { document.execCommand('insertText', false, text); } catch (_) { /* 忽略 */ }
    if (ok()) return true;
    // 2) 模拟粘贴（只构造事件，不触碰系统剪贴板）
    selectAll();
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    } catch (_) { /* 忽略 */ }
    if (ok()) return true;
    // 3) 兜底：直接写文本
    input.textContent = text;
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    return ok();
  }

  function findSendButton(input) {
    const ir = input.getBoundingClientRect();
    let best = null, bestDist = Infinity;
    for (let i = 0, p = input.parentElement; i < 7 && p; i++, p = p.parentElement) {
      for (const b of p.querySelectorAll('button, [role="button"]')) {
        if (!isVisible(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
        const label = [b.getAttribute('aria-label'), b.title, b.getAttribute('data-testid'), b.textContent, b.className].join(' ');
        if (!(SEND_RE.test(label) || b.type === 'submit')) continue;
        if (/stop|停止|voice|语音|mic|麦克风/i.test(label)) continue;
        const br = b.getBoundingClientRect();
        const d = Math.hypot(br.left - ir.right, br.top - ir.bottom);
        if (d < bestDist) { best = b; bestDist = d; }
      }
      if (best) break;
    }
    return best;
  }

  /** 「给人」模式：把引用写进输入框，由用户自己检查后发出 */
  function writeOut(input) {
    if (!items.length) return;
    input = input || (lastInput && lastInput.isConnected ? lastInput : findBestInput());
    if (!input) { showToast(T.noInput); return; }
    lastInput = input;
    const text = compose(readInput(input)) + (isField(input) ? '\n\n' : '');
    if (!setInputText(input, text)) { showToast(T.writeFail); return; }
    if (isField(input)) { try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) { /* 忽略 */ } }
    items = []; renderRail();
    showToast(T.written);
  }

  let sending = false;
  async function doSend(input, clickedButton) {
    if (sending) return;
    sending = true;
    try {
      const text = compose(readInput(input));
      const ok = setInputText(input, text);
      if (!ok) { showToast(T.writeFail); return; }
      items = []; renderRail();          // 引用已经写进输入框，清空引用栏
      await sleep(120);                  // 等页面框架更新发送按钮状态
      const b = (clickedButton && clickedButton.isConnected && !clickedButton.disabled) ? clickedButton : findSendButton(input);
      if (b) b.click();
      else {
        for (const type of ['keydown', 'keypress', 'keyup']) {
          input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        }
      }
      await sleep(600);
      if (norm(readInput(input)).includes(norm(MARK))) showToast(T.clickSend);
    } finally {
      sending = false;
      setTimeout(scheduleFold, 300);
    }
  }

  // 拦截回车发送
  window.addEventListener('keydown', (e) => {
    if (!enabled || human || !items.length || !e.isTrusted || sending) return;
    if (!isSendKey(e) || e.shiftKey || e.altKey) return;
    const input = editableRoot(e.target);
    if (!input) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    lastInput = input;
    doSend(input, null);
  }, true);

  // 拦截点击发送按钮
  window.addEventListener('click', (e) => {
    if (!enabled || human || !items.length || !e.isTrusted || sending) return;
    if (e.composedPath().includes(host)) return;
    const b = e.target.closest && e.target.closest('button, [role="button"]');
    if (!b) return;
    const input = findBestInput();
    if (!input || findSendButton(input) !== b) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    doSend(input, b);
  }, true);

  // ---------------------------------------------------------------- 对话记录折叠
  function parseMessage(raw) {
    const s = raw.replace(/\r/g, '');
    const a = s.indexOf(MARK), b = s.indexOf(END);
    if (a < 0 || b < a) return null;
    let body = s.slice(a + MARK.length, b);
    body = body.slice(body.indexOf('\n') + 1 || body.length); // 去掉说明行
    let main = '';
    const mm = body.match(MAIN_LABEL_RE);
    if (mm) { main = body.slice(mm.index + mm[0].length).trim(); body = body.slice(0, mm.index); }
    const segs = body.split(new RegExp(QUOTE_LABEL_RE.source, 'g')).slice(1);
    if (!segs.length) return null;
    const quotes = segs.map((seg) => {
      const lines = seg.replace(/^\n+|\n+$/g, '').split('\n');
      const ni = lines.findIndex((l) => l.trimStart().startsWith('↳'));
      const qLines = (ni >= 0 ? lines.slice(0, ni) : lines).filter((l) => !CONTEXT_RE.test(l));
      const text = qLines.map((l) => l.replace(/^\s*>\s?/, '')).join('\n').trim();
      const note = ni >= 0 ? lines.slice(ni).join('\n').replace(/^\s*↳\s?/, '').trim() : '';
      return { text, note };
    });
    return { quotes, main };
  }

  const FOLD_CSS = `
    :host { all: initial; display: block; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
    .wrap { font-size: 14px; line-height: 1.55; color: inherit; }
    .q { margin: 0 0 6px; }
    .chip { display: flex; gap: 7px; padding: 6px 10px; border-radius: 10px; background: #eef3fd; color: #1f3570; cursor: pointer; word-break: break-word; white-space: pre-wrap; font-size: 13px; line-height: 1.5; transition: background .15s; }
    .chip:hover { background: #e6eefc; }
    .chip .g { flex: none; font: 600 17px/1 Georgia, "Times New Roman", serif; color: #3d6cf0; margin-top: 2px; }
    .note { position: relative; margin: 2px 0 0 12px; padding: 2px 0 0 14px; cursor: pointer; opacity: .8; word-break: break-word; white-space: pre-wrap; font-size: 13px; }
    .note::before { content: ""; position: absolute; left: 0; top: 0; height: 13px; width: 9px; border-left: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; border-bottom-left-radius: 7px; opacity: .25; }
    .main { margin-top: 8px; white-space: pre-wrap; word-break: break-word; }
    .mk { display: inline-block; margin: 0 2px; padding: 0 7px; border-radius: 999px; background: #eef3fd; color: #3d6cf0; font-size: .85em; line-height: 1.65; white-space: nowrap; vertical-align: 1px; }
    .mk.img { background: rgba(0,0,0,.05); color: inherit; opacity: .75; }
    .chip .n { flex: none; font-size: 11px; color: #8fa3d8; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .raw { margin-top: 6px; background: none; border: none; padding: 0; cursor: pointer; font-size: 12px; color: inherit; opacity: .45; transition: opacity .15s; }
    .raw:hover { opacity: .8; }
    @media (prefers-color-scheme: dark) {
      .chip { background: rgba(110,145,255,.13); color: #d6e0ff; }
      .chip:hover { background: rgba(110,145,255,.18); }
      .chip .g { color: #7d9cff; }
      .mk { background: rgba(110,145,255,.18); color: #a9c0ff; }
      .mk.img { background: rgba(255,255,255,.08); }
    }
  `;

  /** 原始消息元素 → { host: 折叠视图, hidden: 被隐藏的元素 } */
  const folded = new Map();

  function toggleText(node, full, short) {
    let open = false;
    node.textContent = short;
    if (full === short) return;
    node.title = T.toggle;
    node.addEventListener('click', () => { open = !open; node.textContent = open ? full : short; });
  }

  function unfold(msgEl) {
    const rec = folded.get(msgEl);
    if (!rec) return;
    rec.hidden.forEach((e) => { e.style.display = ''; });
    rec.host.remove();
    msgEl.removeAttribute('data-quotedock-folded');
    folded.delete(msgEl);
  }

  function foldElement(msgEl, data) {
    const fh = document.createElement('quotedock-fold');
    const sr = fh.attachShadow({ mode: 'closed' });
    const st = el('style'); st.textContent = FOLD_CSS;
    const wrap = el('div', 'wrap');
    const numbered = HAS_QMARK.test(data.main);
    data.quotes.forEach((q, i) => {
      const box = el('div', 'q');
      const chip = el('div', 'chip');
      const t = el('span');
      toggleText(t, q.text, truncate(q.text, 60));
      if (numbered) chip.append(el('span', 'n', String(i + 1)));
      chip.append(el('span', 'g', '“'), t);
      box.append(chip);
      if (q.note) {
        const n = el('div', 'note');
        toggleText(n, q.note, truncate(q.note, 30));
        box.append(n);
      }
      wrap.append(box);
    });
    if (data.main) {
      const m = el('div', 'main');
      let last = 0;
      for (const k of data.main.matchAll(ANYMARK_RE)) {
        m.append(data.main.slice(last, k.index));
        const isImg = HAS_IMARK.test(k[0]);
        m.append(el('span', isImg ? 'mk img' : 'mk', (isImg ? '' : '“ ') + k[0].slice(1, -1)));
        last = k.index + k[0].length;
      }
      m.append(data.main.slice(last));
      wrap.append(m);
    }
    const raw = btn('raw', T.raw);
    wrap.append(raw);
    sr.append(st, wrap);

    // 两种情况：
    //  a) 消息由多个子元素（如每行一个 <p>）组成 → 只隐藏属于消息的子元素，折叠视图放进同一个气泡里；
    //  b) 消息是一整段文本 → 隐藏该元素，折叠视图紧跟其后。
    const full = norm(data.raw);
    const hasDirectText = [...msgEl.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim());
    let hidden;
    if (!hasDirectText && msgEl.children.length > 1) {
      hidden = [...msgEl.children].filter((c) => { const t = norm(c.textContent); return t && full.includes(t); });
      msgEl.appendChild(fh);
    } else {
      hidden = [msgEl];
      msgEl.insertAdjacentElement('afterend', fh);
    }
    hidden.forEach((e) => { e.style.display = 'none'; });
    raw.addEventListener('click', () => {
      const show = hidden[0].style.display === 'none';
      hidden.forEach((e) => { e.style.display = show ? '' : 'none'; });
      raw.textContent = show ? T.rawHide : T.raw;
    });
    msgEl.setAttribute('data-quotedock-folded', '1');
    folded.set(msgEl, { host: fh, hidden });
  }

  function scanFold() {
    if (!enabled || !document.body) return;
    for (const [m, rec] of folded) {
      if (!m.isConnected || !rec.host.isConnected) unfold(m);
    }
    if (!document.body.textContent.includes(MARK)) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeValue.includes(MARK) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
    });
    const targets = new Set();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (!p || editableRoot(p) || p.closest('textarea, [contenteditable="true"], [data-quotedock-folded]')) continue;
      let c = p;
      while (c && c !== document.body && !c.textContent.includes(END)) c = c.parentElement;
      if (!c || c === document.body || c === document.documentElement) continue;
      if (c.querySelector('[contenteditable="true"], textarea')) continue;
      targets.add(c);
    }
    for (const c of targets) {
      if (folded.has(c)) continue;
      const raw = c.innerText || c.textContent;
      const data = parseMessage(raw);
      if (data) data.raw = raw;
      if (data) foldElement(c, data);
    }
  }

  let foldTimer = 0;
  function scheduleFold() { clearTimeout(foldTimer); foldTimer = setTimeout(scanFold, 400); }
  new MutationObserver(scheduleFold).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  scheduleFold();

  // ---------------------------------------------------------------- 开关
  function applyEnabled(v) {
    enabled = v !== false;
    if (!enabled) {
      hideQuoteButton(); closePop(); items = []; renderRail();
      [...folded.keys()].forEach(unfold);
    } else scheduleFold();
  }
  if (hasChrome) {
    const formatOf = (m) => (m && m[HOST] ? m[HOST] === 'human' : defaultHuman);
    chrome.storage.local.get({ enabled: true, imgMarks: true, quoteMarks: true, siteFormats: {} }, (r) => {
      imgMarks = r.imgMarks !== false; quoteMarks = r.quoteMarks !== false;
      human = formatOf(r.siteFormats); applyFormat();
      applyEnabled(r.enabled);
    });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch.enabled) applyEnabled(ch.enabled.newValue);
      if (ch.imgMarks) imgMarks = ch.imgMarks.newValue !== false;
      if (ch.quoteMarks) quoteMarks = ch.quoteMarks.newValue !== false;
      if (ch.siteFormats) { human = formatOf(ch.siteFormats.newValue); applyFormat(); }
    });
  }

  // 供测试页使用的调试接口（只读）
  window.__quoteDockDebug = {
    compose, parseMessage,
    count: () => items.length,
    state: () => ({ human, pop: !!popSnap, wide, rail: railShown(), tab: tab.classList.contains('show'), open: openId, notes: items.map((i) => i.note) }),
  };
})();
