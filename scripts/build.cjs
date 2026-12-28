// Сборка: склеивает src/ui/*, src/data/balance.js, src/core.js, ассеты и PeerJS в один автономный файл dist/index.html.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const tpl = read('src/ui/template.html');
const css = read('src/ui/styles.css');
const peer = fs.readFileSync(require.resolve('peerjs/dist/peerjs.min.js'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '');
const balance = read('src/data/balance.js');
const core = read('src/core.js');
const sfx = read('src/ui/sfx.js');
const atlasBuf = fs.readFileSync(path.join(root, 'src/assets/atlas.webp'));
const atlasUri = 'data:image/webp;base64,' + atlasBuf.toString('base64');
const bgBuf = fs.readFileSync(path.join(root, 'src/assets/forest_bg.webp'));
const bgUri = 'data:image/webp;base64,' + bgBuf.toString('base64');
const atlasRects = JSON.parse(read('src/assets/atlas.json'));
const spellBuf = fs.readFileSync(path.join(root, 'src/assets/spell_icons.webp'));
const spellUri = 'data:image/webp;base64,' + spellBuf.toString('base64');
const spellRects = JSON.parse(read('src/assets/spell_icons.json'));
const atlasCode = 'const ATLAS_DATA = ' + JSON.stringify({ uri: atlasUri, bgUri, rects: atlasRects, spellUri, spellRects }) + ';';
const render = read('src/ui/render.js');
const mp = read('src/ui/mp.js');
const app = read('src/ui/app.js');

if (/<\/style/i.test(css)) throw new Error('src/ui/styles.css содержит </style>');
for (const [name, code] of [
  ['peerjs', peer],
  ['src/data/balance.js', balance],
  ['src/core.js', core],
  ['src/ui/sfx.js', sfx],
  ['atlas', atlasCode],
  ['src/ui/render.js', render],
  ['src/ui/mp.js', mp],
  ['src/ui/app.js', app],
]) {
  if (/<\/script/i.test(code)) throw new Error(name + ' содержит </script>');
}

const html = tpl
  .replace('/*STYLES*/', () => css)
  .replace('/*PEERJS*/', () => peer)
  .replace('/*BALANCE*/', () => balance)
  .replace('/*CORE*/', () => core)
  .replace('/*SFX*/', () => sfx)
  .replace('/*ATLAS*/', () => atlasCode)
  .replace('/*RENDER*/', () => render)
  .replace('/*MP*/', () => mp)
  .replace('/*APP*/', () => app);

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/index.html'), html);
console.log('dist/index.html', (html.length / 1024).toFixed(0) + ' КБ');
