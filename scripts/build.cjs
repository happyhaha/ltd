// Сборка: склеивает src/ui.html, src/core.js и PeerJS в один файл dist/index.html.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const ui = fs.readFileSync(path.join(root, 'src/ui.html'), 'utf8');
const core = fs.readFileSync(path.join(root, 'src/core.js'), 'utf8');
const peer = fs.readFileSync(require.resolve('peerjs/dist/peerjs.min.js'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '');
for (const [name, code] of [['core.js', core], ['peerjs', peer]]) if (/<\/script/i.test(code)) throw new Error(name + ' содержит </script>');
const html = ui.replace('/*PEERJS*/', () => peer).replace('/*CORE*/', () => core);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/index.html'), html);
console.log('dist/index.html', (html.length / 1024).toFixed(0) + ' КБ');
