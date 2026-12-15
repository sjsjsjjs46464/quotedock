// QuoteDock 弹窗：开关 + 按网站授权（方案 A：默认只在内置 AI 网站运行，其他网站需用户点击授权）。
const $ = (id) => document.getElementById(id);
const el = (tag, text) => { const e = document.createElement(tag); if (text != null) e.textContent = text; return e; };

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
  for (const [v, t] of [['ai', '给 AI 看（带说明，对话里自动折叠）'], ['human', '给人看（> 引用块，不自动发送）']]) {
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
  row.append(el('span', '发出去的格式'), sel);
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
    site.append(el('b', '当前页面'), el('span', '浏览器内部页面不支持引用。'));
  } else {
    const host = new URL(tab.url).hostname;
    site.append(el('b', host));
    const isBuiltin = builtin.includes(pattern);
    if (isBuiltin || await chrome.permissions.contains({ origins: [pattern] })) {
      site.append(el('span', isBuiltin ? '✅ 内置支持，已启用' : '✅ 你已授权，已启用'));
      site.append(formatRow(host, isBuiltin));
    } else {
      const b = el('button', '在此网站启用');
      b.addEventListener('click', async () => {
        // 浏览器会弹出授权确认框；授权后由后台脚本负责注册并注入
        const ok = await chrome.permissions.request({ origins: [pattern] });
        if (ok) render();
      });
      site.append(el('div', '未启用。'), b);
    }
  }

  const { origins = [] } = await chrome.permissions.getAll();
  const users = origins.filter((o) => !builtin.includes(o) && /^https?:\/\/[^*]+\/\*$/.test(o));
  const box = $('userSites');
  box.replaceChildren();
  if (users.length) {
    box.append(el('div', '你授权过的网站：'));
    const ul = el('ul');
    for (const o of users) {
      const li = el('li', o.replace(/^https?:\/\//, '').replace(/\/\*$/, ''));
      const rm = el('button', '移除'); rm.className = 'ghost';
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
  $('shortcut').textContent = k || '未设置';
});
$('editKeys').addEventListener('click', () => {
  const edge = navigator.userAgent.includes('Edg/');
  chrome.tabs.create({ url: edge ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts' });
});
