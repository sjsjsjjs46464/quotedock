// QuoteDock 后台：把用户在弹窗里授权的网站注册为内容脚本，并在授权后立刻注入已打开的标签页。
// 不发任何网络请求。
const SCRIPT_ID = 'quotedock-user-sites';

function builtinMatches() {
  return chrome.runtime.getManifest().content_scripts.flatMap((c) => c.matches);
}

async function userOrigins() {
  const { origins = [] } = await chrome.permissions.getAll();
  const builtin = new Set(builtinMatches());
  return origins.filter((o) => !builtin.has(o) && /^https?:\/\/[^*]+\/\*$/.test(o));
}

async function syncRegistration() {
  const origins = await userOrigins();
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  if (origins.length) {
    await chrome.scripting.registerContentScripts([{
      id: SCRIPT_ID, matches: origins, js: ['content.js'], runAt: 'document_idle', persistAcrossSessions: true,
    }]);
  }
}

async function injectInto(origins) {
  if (!origins || !origins.length) return;
  const tabs = await chrome.tabs.query({ url: origins });
  for (const t of tabs) {
    try { await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content.js'] }); } catch (_) { /* 页面不允许注入时忽略 */ }
  }
}

chrome.runtime.onInstalled.addListener(syncRegistration);
chrome.runtime.onStartup.addListener(syncRegistration);
chrome.permissions.onAdded.addListener(async (p) => { await syncRegistration(); await injectInto(p.origins); });
chrome.permissions.onRemoved.addListener(syncRegistration);

// 快捷键由浏览器统一处理（比网页里监听按键更可靠，用户还能在扩展快捷键页面改键）
chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'quote' || !tab || tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { type: 'quotedock:quote' }).catch(() => { /* 这个页面没运行 QuoteDock */ });
});

// 告诉内容脚本当前实际生效的快捷键，用来显示在「引用」按钮上
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (!msg || msg.type !== 'quotedock:shortcut') return;
  chrome.commands.getAll().then((cs) => reply((cs.find((c) => c.name === 'quote') || {}).shortcut || ''));
  return true;
});
