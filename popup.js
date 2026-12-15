// QuoteDock 弹窗：开关 + 按网站授权（方案 A：默认只在内置 AI 网站运行，其他网站需用户点击授权）。
const $ = (id) => document.getElementById(id);
const el = (tag, text) => { const e = document.createElement(tag); if (text != null) e.textContent = text; return e; };

// 跟随浏览器语言：中文浏览器用中文，其他用英文
const EN = !/^zh/i.test(chrome.i18n.getUILanguage());
const T = EN ? {
  enabled: 'Enable QuoteDock', quoteMarks: 'Quote position markers 〔Quote N〕', imgMarks: 'Image position markers 〔Image N〕',
  quoteMarksTip: 'When you quote mid-sentence, leave a 〔Quote 1〕 at the cursor so the AI knows where you refer to which quote',
  imgMarksTip: 'When you paste or drop an image, insert 〔Image 1〕 at the cursor so the AI knows where it belongs',
  shortcut: 'Shortcut', edit: 'Change', notSet: 'Not set',
  usage: 'Select text → click "Quote" or press the shortcut → add a note (optional). Enter saves it to the quote dock; Ctrl+Enter (Mac: ⌘+Enter) sends right away. Quote as many passages as you like — they are tidied up when you send. On sites for people (GitHub, forums…), click "Insert" in the quote dock to put the quotes into the input box, then review and send yourself.',
  fmtLabel: 'Output format', fmtAI: 'For AI (with instructions, folds in the chat)', fmtHuman: 'For people (> quote blocks, never auto-sends)',
  thisPage: 'This page', unsupported: "Browser pages can't be quoted.", builtinOn: '✅ Built in, enabled', grantedOn: '✅ Allowed by you, enabled',
  enableHere: 'Enable on this site', off: 'Not enabled.', yourSites: 'Sites you allowed:', remove: 'Remove',
} : {
  enabled: '启用引用功能', quoteMarks: '引用位置标记〔引用N〕', imgMarks: '插图位置标记〔图N〕',
  quoteMarksTip: '打字打到一半引用时，在光标处留一个〔引用1〕，让 AI 知道你在这句话的哪里提到了哪条引用',
  imgMarksTip: '粘贴/拖入图片时，在光标处插入〔图1〕〔图2〕，让 AI 知道图插在句子哪里',
  shortcut: '快捷键', edit: '修改', notSet: '未设置',
  usage: '用法：选中文字 → 点「引用」或按快捷键 → 在弹出的小框里写要求（可选），回车保存到右侧引用栏、Ctrl+回车（Mac：⌘+回车）直接发送。可连续引用多条，发送时自动整理。在 GitHub、论坛等「给人看」的网站上，点引用栏的「写入」把引用整理进输入框，由你自己检查后发出。',
  fmtLabel: '发出去的格式', fmtAI: '给 AI 看（带说明，对话里自动折叠）', fmtHuman: '给人看（> 引用块，不自动发送）',
  thisPage: '当前页面', unsupported: '浏览器内部页面不支持引用。', builtinOn: '✅ 内置支持，已启用', grantedOn: '✅ 你已授权，已启用',
  enableHere: '在此网站启用', off: '未启用。', yourSites: '你授权过的网站：', remove: '移除',
};
document.documentElement.lang = EN ? 'en' : 'zh-CN';
for (const n of document.querySelectorAll('[data-t]')) n.textContent = T[n.dataset.t];
document.querySelector('[data-t="quoteMarks"]').title = T.quoteMarksTip;
document.querySelector('[data-t="imgMarks"]').title = T.imgMarksTip;

const builtin = chrome.runtime.getManifest().content_scripts.flatMap((c) => c.matches);

function patternFor(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.protocol}//${u.hostname}/*`;
  } catch (_) { return null; }
}

/** 这个网站发出去的格式：给 AI（带说明、自动折叠）/ 给人（Markdown 引用块，不自动发送） */
function formatRow(host, isBuiltin) {
  const row = document.createElement('div');
  row.className = 'fmt';
  const sel = document.createElement('select');
  for (const [v, t] of [['ai', T.fmtAI], ['human', T.fmtHuman]]) {
    const o = el('option', t); o.value = v; sel.append(o);
  }
  chrome.storage.local.get({ siteFormats: {} }).then(({ siteFormats }) => {
    sel.value = siteFormats[host] || (isBuiltin ? 'ai' : 'human');
  });
  sel.addEventListener('change', async () => {
    const { siteFormats } = await chrome.storage.local.get({ siteFormats: {} });
    siteFormats[host] = sel.value;
    await chrome.storage.local.set({ siteFormats });
  });
  row.append(el('span', T.fmtLabel), sel);
  return row;
}

async function render() {
  const { enabled = true, imgMarks = true, quoteMarks = true } = await chrome.storage.local.get({ enabled: true, imgMarks: true, quoteMarks: true });
  $('enabled').checked = enabled;
  $('quoteMarks').checked = quoteMarks;
  $('imgMarks').checked = imgMarks;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const pattern = tab && patternFor(tab.url || '');
  const site = $('site');
  site.replaceChildren();
  if (!pattern) {
    site.append(el('b', T.thisPage), el('span', T.unsupported));
  } else {
    const host = new URL(tab.url).hostname;
    site.append(el('b', host));
    const isBuiltin = builtin.includes(pattern);
    if (isBuiltin || await chrome.permissions.contains({ origins: [pattern] })) {
      site.append(el('span', isBuiltin ? T.builtinOn : T.grantedOn));
      site.append(formatRow(host, isBuiltin));
    } else {
      const b = el('button', T.enableHere);
      b.addEventListener('click', async () => {
        // 浏览器会弹出授权确认框；授权后由后台脚本负责注册并注入
        const ok = await chrome.permissions.request({ origins: [pattern] });
        if (ok) render();
      });
      site.append(el('div', T.off), b);
    }
  }

  const { origins = [] } = await chrome.permissions.getAll();
  const users = origins.filter((o) => !builtin.includes(o) && /^https?:\/\/[^*]+\/\*$/.test(o));
  const box = $('userSites');
  box.replaceChildren();
  if (users.length) {
    box.append(el('div', T.yourSites));
    const ul = el('ul');
    for (const o of users) {
      const li = el('li', o.replace(/^https?:\/\//, '').replace(/\/\*$/, ''));
      const rm = el('button', T.remove); rm.className = 'ghost';
      rm.addEventListener('click', async () => { await chrome.permissions.remove({ origins: [o] }); render(); });
      li.append(rm);
      ul.append(li);
    }
    box.append(ul);
  }
}

$('enabled').addEventListener('change', (e) => chrome.storage.local.set({ enabled: e.target.checked }));
$('quoteMarks').addEventListener('change', (e) => chrome.storage.local.set({ quoteMarks: e.target.checked }));
$('imgMarks').addEventListener('change', (e) => chrome.storage.local.set({ imgMarks: e.target.checked }));
render();

// 当前实际生效的快捷键（被别的程序占用时会是空的，需要换一个）
chrome.commands.getAll().then((cs) => {
  const k = (cs.find((c) => c.name === 'quote') || {}).shortcut;
  $('shortcut').textContent = k || T.notSet;
});
$('editKeys').addEventListener('click', () => {
  const edge = navigator.userAgent.includes('Edg/');
  chrome.tabs.create({ url: edge ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts' });
});
