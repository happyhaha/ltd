// Собирает docs/design.md из чисел баланса. Запуск: npm run docs
const fs = require('fs'), path = require('path');
const C = require('../src/core.js'), B = C.BAL;
const arm = Object.keys(C.ARMOR), atk = Object.keys(C.ATTACK);
const hpScale = d => (B.waves.hpMul || 1) * (1 + B.waves.desireGrowth * (d - 1) + (B.waves.desireQuad || 0) * (d - 1) * (d - 1));
const fmtScale = d => '×' + hpScale(d).toFixed(2);
let md = '# Дизайн и баланс «Заставы»\n\nВсе числа берутся из `src/data/balance.js` (объект `BAL`). Файл собирается командой `npm run docs`.\n\n';
md += '## Атака и броня\n\nУ каждой башни свой тип атаки, у каждого врага — тип брони. Используется матрица урона по мотивам **Warcraft III: The Frozen Throne** (4 типа атаки × 4 типа брони): урон умножается на процент из таблицы.\n\n';
md += '| Атака \\ Броня | ' + arm.map(k => C.ARMOR[k].name).join(' | ') + ' |\n|---|' + arm.map(() => '---').join('|') + '|\n';
for (const k of atk) md += '| ' + C.ATTACK[k].name + ' | ' + arm.map(a => Math.round(C.ATTACK[k].vs[a] * 100) + '%').join(' | ') + ' |\n';
md += '\n## Башни\n\nТри уровня: база → на втором уровне выбор ветки A или B → на третьем усиление выбранной ветки.\n\n| Башня | Атака | Цена | Урон/с | Дальность | Ветка A (ур. 2 → ур. 3) | Ветка B (ур. 2 → ур. 3) |\n|---|---|---|---|---|---|---|\n';
for (const t of C.TYPES) { const S = B.shops[t], u = k => '**' + S.ups[k].name + '** (' + S.ups[k].cost + '): ' + S.ups[k].what + ' → **' + S.ups[k + '2'].name + '** (' + S.ups[k + '2'].cost + '): ' + S.ups[k + '2'].what;
  md += '| ' + S.name + ' | ' + (S.atk ? C.ATTACK[S.atk].name : 'аура') + ' | ' + S.cost + ' | ' + S.base.rate + ' | ' + S.base.range + ' | ' + u('a') + ' | ' + u('b') + ' |\n'; }
md += '\n**Знамя** не стреляет: башни в радиусе ' + B.shops.banner.base.aura.r + ' клетки получают бонус к урону или скорости стрельбы. Знамёна не складываются: действует самое сильное рядом.\n';
md += '\n## Враги\n\n### Враги волн\n\n| Враг | Броня | Здоровье | Скорость | Награда | Особенность |\n|---|---|---|---|---|---|\n';
for (const [, U] of Object.entries(B.buyers)) {
  if (U.mercOnly) continue;
  md += '| ' + U.name + ' | ' + C.ARMOR[U.armor].name + ' | ' + U.desire + ' | ' + U.speed + ' | ' + U.wallet + ' | ' + (U.ability || '—') + ' |\n';
}
md += '\nЗдоровье врагов масштабируется с номером волны `d` по формуле: `hpMul * (1 + desireGrowth * (d - 1) + desireQuad * (d - 1)^2)` = `'
  + (B.waves.hpMul || 1) + ' * (1 + ' + B.waves.desireGrowth + ' * (d - 1) + ' + (B.waves.desireQuad || 0) + ' * (d - 1)^2)`. '
  + 'Примеры множителя: волна 1 — ' + fmtScale(1) + ', волна 10 — ' + fmtScale(10) + ', волна 15 — ' + fmtScale(15) + ', волна 21 — ' + fmtScale(21) + '. '
  + 'Награда растёт линейно: на ' + Math.round(B.waves.walletGrowth * 100) + '% от базовой за волну.\n';
md += '\n### Наёмники\n\nНаёмники не приходят в обычных волнах (`mercOnly: true`) — их заказывают за кристаллы против соперника. Если нанятый враг прорывается мимо башен соперника к его Королю, заказчик получает в золоте награду (`wallet`) этого прорвавшегося наёмника.\n\n';
md += '| Наёмник | Броня | Здоровье | Скорость | Награда | Особенность |\n|---|---|---|---|---|---|\n';
for (const [, U] of Object.entries(B.buyers)) {
  if (!U.mercOnly) continue;
  md += '| ' + U.name + ' | ' + C.ARMOR[U.armor].name + ' | ' + U.desire + ' | ' + U.speed + ' | ' + U.wallet + ' | ' + (U.ability || '—') + ' |\n';
}
md += '\n| Наёмник | Кристаллы | +к доходу | Доход/кристалл | Кто придёт |\n|---|---|---|---|---|\n';
for (const I of B.intrigues) md += '| ' + I.name + ' | ' + I.cost + ' | +' + I.bonus + ' | ' + (I.bonus / I.cost).toFixed(2) + ' | ' + I.what + ' |\n';
md += '\n## Волны\n\nРитм: ' + B.waves.days.length + ' именованная волна — обычные волны, сильные (пик, бьют по однообразной обороне), толпы (много врагов плотной колонной), передышки (мало слабых врагов) и вожаки. Сила волны — множитель здоровья её врагов. Интервал по умолчанию — ' + B.waves.interval + ' с (для вожаков — ' + B.waves.bossInterval + ' с).\n\n| Волна | Название | Тип | Сила | Интервал | Состав |\n|---|---|---|---|---|---|\n';
const TAG = { rest: 'передышка', peak: 'сильная', crowd: 'толпа', boss: 'вожаки' };
B.waves.days.forEach((w, i) => {
  const iv = w.iv && w.iv !== B.waves.interval ? w.iv + ' с' : '—';
  md += '| ' + (i + 1) + ' | ' + (w.name || ('Волна ' + (i + 1))) + ' | ' + (TAG[w.tag] || 'обычная') + ' | ' + Math.round((w.k || 1) * 100) + '% | ' + iv + ' | ' + w.groups.map(([t, n]) => n + ' × ' + B.buyers[t].name).join(', ') + ' |\n';
});
md += '\n## Экономика\n\nЗолото: старт ' + B.eco.startCoins + ', база ' + B.eco.baseIncome + ' за волну плюс награды за убитых. Чистая защита без прорывов (`comp === 0`) даёт дополнительный бонус золота: `' + B.eco.cleanBase + ' + ' + B.eco.cleanPerDay + ' × номер волны` (например, +' + (B.eco.cleanBase + B.eco.cleanPerDay) + ' на волне 1 и +' + (B.eco.cleanBase + B.eco.cleanPerDay * C.DAYS) + ' на волне ' + C.DAYS + '). Кристаллы: старт ' + B.eco.startInfluence + ', +' + B.eco.influencePerDay + ' за волну и +1 за каждую шахту (цена шахты: `' + B.eco.connCost(0) + ' + 20 × n`).\n\n';
md += 'Доход за волну растёт навсегда от двух вещей, как в Legion TD: от найма наёмников (атака) и от улучшений Короля (защита). Атака растит доход быстрее, защита — медленнее, но тоже не в убыток.\n\n';
md += '**Eco-send vs save-send:** дешёвые наёмники дают больше дохода на потраченный кристалл (до `+' + (B.intrigues[0].bonus / B.intrigues[0].cost).toFixed(2) + '` золота за кристалл у «' + B.intrigues[0].name + '»), тогда как дорогие дают меньше дохода на кристалл (`+' + (B.intrigues.at(-1).bonus / B.intrigues.at(-1).cost).toFixed(2) + '` у «' + B.intrigues.at(-1).name + '»), но создают гораздо большее давление на сильных волнах и вожаках. Поэтому выгодно либо постоянно разгонять экономику мелкими отправками, либо копить кристаллы 2–3 волны ради пробивного удара.\n';
md += '\n### Улучшения Короля\n\n| Улучшение | Кристаллы по уровням | +к доходу за уровень | Что даёт |\n|---|---|---|---|\n';
for (const [, U] of Object.entries(B.council.upgrades)) md += '| ' + U.name + ' | ' + U.costs.join(' / ') + ' | +' + (U.bonus || 0) + ' | ' + U.what + ' |\n';
md += '\n## Как проверяется баланс\n\n`npm run balance` играет матчи бот против бота тремя стилями (сбалансированный, агрессивный, защитный) и печатает: кто побеждает, на какой волне кончается матч, какие башни и улучшения выбирают боты и сколько врагов прорывается на каждой волне.\n\nЦели: ни один стиль не выигрывает всегда; каждая башня и каждое улучшение кем-то выбираются; нет волны, где прорываются почти все.\n';
fs.writeFileSync(path.join(__dirname, '../docs/design.md'), md);
console.log('docs/design.md обновлён');
