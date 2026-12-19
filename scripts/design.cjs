// Собирает docs/design.md из чисел баланса. Запуск: npm run docs
const fs = require('fs'), path = require('path');
const C = require('../src/core.js'), B = C.BAL;
const arm = Object.keys(C.ARMOR), atk = Object.keys(C.ATTACK);
let md = '# Дизайн и баланс «Заставы»\n\nВсе числа берутся из `src/core.js` (объект `BAL`). Файл собирается командой `npm run docs`.\n\n';
md += '## Атака и броня\n\nУ каждой башни свой тип атаки, у каждого врага — тип брони. Урон умножается на число из таблицы. Каждая атака бьёт одну броню на 150% и одну на 60%: получается цикл, где нет лучшей башни на все случаи.\n\n';
md += '| Атака \\ Броня | ' + arm.map(k => C.ARMOR[k].name).join(' | ') + ' |\n|---|' + arm.map(() => '---').join('|') + '|\n';
for (const k of atk) md += '| ' + C.ATTACK[k].name + ' | ' + arm.map(a => Math.round(C.ATTACK[k].vs[a] * 100) + '%').join(' | ') + ' |\n';
md += '\n## Башни\n\nУ каждой башни два улучшения на выбор, взять можно одно.\n\n| Башня | Атака | Цена | Урон/с | Дальность | Улучшение A | Улучшение B |\n|---|---|---|---|---|---|---|\n';
for (const t of C.TYPES) { const S = B.shops[t], u = k => '**' + S.ups[k].name + '** (' + S.ups[k].cost + '): ' + S.ups[k].what;
  md += '| ' + S.name + ' | ' + (S.atk ? C.ATTACK[S.atk].name : 'аура') + ' | ' + S.cost + ' | ' + S.base.rate + ' | ' + S.base.range + ' | ' + u('a') + ' | ' + u('b') + ' |\n'; }
md += '\n**Знамя** не стреляет: башни в радиусе ' + B.shops.banner.base.aura.r + ' клетки получают бонус к урону. Ставить его надо в середину группы башен.\n';
md += '\n## Враги\n\n| Враг | Броня | Здоровье | Скорость | Награда | Особенность |\n|---|---|---|---|---|---|\n';
for (const [, U] of Object.entries(B.buyers)) md += '| ' + U.name + ' | ' + C.ARMOR[U.armor].name + ' | ' + U.desire + ' | ' + U.speed + ' | ' + U.wallet + ' | ' + (U.ability || '—') + ' |\n';
md += '\nЗдоровье и награда растут с каждой волной: здоровье на ' + Math.round(B.waves.desireGrowth * 100) + '% от базового за волну, награда на ' + Math.round(B.waves.walletGrowth * 100) + '%.\n';
md += '\n## Волны\n\n| Волна | Состав |\n|---|---|\n';
B.waves.days.forEach((w, i) => { md += '| ' + (i + 1) + ' | ' + w.groups.map(([t, n]) => n + ' × ' + B.buyers[t].name.toLowerCase()).join(', ') + ' |\n'; });
md += '\n## Экономика\n\nЗолото: старт ' + B.eco.startCoins + ', база ' + B.eco.baseIncome + ' за волну плюс награды за убитых. Кристаллы: старт ' + B.eco.startInfluence + ', +' + B.eco.influencePerDay + ' за волну и +1 за каждую шахту.\n\n';
md += 'Доход за волну растёт навсегда от двух вещей, как в Legion TD: от найма наёмников (атака) и от улучшений Короля (защита). Атака растит доход быстрее, защита — медленнее, но тоже не в убыток.\n';
md += '\n### Наёмники\n\n| Наёмник | Кристаллы | +к доходу | Кто придёт |\n|---|---|---|---|\n';
for (const I of B.intrigues) md += '| ' + I.name + ' | ' + I.cost + ' | +' + I.bonus + ' | ' + I.what + ' |\n';
md += '\n### Улучшения Короля\n\n| Улучшение | Кристаллы по уровням | +к доходу за уровень | Что даёт |\n|---|---|---|---|\n';
for (const [, U] of Object.entries(B.council.upgrades)) md += '| ' + U.name + ' | ' + U.costs.join(' / ') + ' | +' + (U.bonus || 0) + ' | ' + U.what + ' |\n';
md += '\n## Как проверяется баланс\n\n`npm run balance` играет матчи бот против бота тремя стилями (сбалансированный, агрессивный, защитный) и печатает: кто побеждает, на какой волне кончается матч, какие башни и улучшения выбирают боты и сколько врагов прорывается на каждой волне.\n\nЦели: ни один стиль не выигрывает всегда; каждая башня и каждое улучшение кем-то выбираются; нет волны, где прорываются почти все.\n';
fs.writeFileSync(path.join(__dirname, '../docs/design.md'), md);
console.log('docs/design.md обновлён');
