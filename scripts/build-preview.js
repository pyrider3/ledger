// 生成单文件预览版：node scripts/build-preview.js  → dist/preview.html
// 预览版把账本整个存在浏览器里，不需要服务器，带一份演示数据。
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const inline = (s) => s.replace(/<\/script/gi, '<\\/script');
let html = read('public/index.html');
const icon = 'data:image/svg+xml;base64,' + Buffer.from(read('public/icon.svg')).toString('base64');
html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
  .replace(/href="icon.svg"/g, 'href="' + icon + '"')
  .replace('<link rel="stylesheet" href="style.css">', () => '<style>\n' + read('public/style.css') + '\n</style>')
  .replace('<script src="core.js"></script>', () => '<script>window.LEDGER_PREVIEW = true;</script>\n<script>\n' + inline(read('core.js')) + '\n</script>')
  .replace('<script src="icons.js"></script>', () => '<script>\n' + inline(read('public/icons.js')) + '\n</script>')
  .replace('<script src="motion.js"></script>', () => '<script>\n' + inline(read('public/motion.js')) + '\n</script>')
  .replace('<script src="home.js"></script>', () => '<script>\n' + inline(read('public/home.js')) + '\n</script>')
  .replace('<script src="wallet.js"></script>', () => '<script>\n' + inline(read('public/wallet.js')) + '\n</script>')
  .replace('<script src="app.js"></script>', () => '<script>\n' + inline(read('public/app.js')) + '\n</script>');
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'preview.html'), html);
console.log('dist/preview.html', html.length, 'bytes');
