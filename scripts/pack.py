"""把扩展打成可分享的 zip：dist/QuoteDock-<版本>.zip

只打包运行需要的文件（不含测试、文档截图、脚本），解压后是一个 QuoteDock 文件夹，
里面附带「安装说明.txt」和英文的 INSTALL.txt。用法：python scripts/pack.py
"""
import json
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
version = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))['version']
files = ['manifest.json', 'background.js', 'content.js', 'popup.html', 'popup.js',
         'LICENSE', 'PRIVACY.md', 'icons/icon16.png', 'icons/icon32.png', 'icons/icon48.png', 'icons/icon128.png',
         '_locales/en/messages.json', '_locales/zh_CN/messages.json', '_locales/zh_TW/messages.json']

out = root / 'dist' / f'QuoteDock-{version}.zip'
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(root / f, f'QuoteDock/{f}')
    # 带 BOM，Mac 的「文本编辑」和 Windows 记事本都能正确识别中文
    guide = (root / 'scripts' / 'install-guide.txt').read_text(encoding='utf-8')
    z.writestr('QuoteDock/安装说明.txt', '﻿' + guide.replace('\n', '\r\n'))
    guide_en = (root / 'scripts' / 'install-guide-en.txt').read_text(encoding='utf-8')
    z.writestr('QuoteDock/INSTALL.txt', '﻿' + guide_en.replace('\n', '\r\n'))
print(out, out.stat().st_size, 'bytes')
