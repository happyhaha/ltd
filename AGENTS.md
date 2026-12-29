# AGENTS.md — Зелёная Оборона

## О проекте
Браузерная соло/кооп Tower Defense на ванильном JS без фреймворков: 30 волн + Овертайм, 2 карты («Общий круг» и «Восьмёрка»), 3 сложности, 5 башен × 3 ветки (спеллы Dota 2, кап Ур.5 / 6 очков на башню, пробуждение Aghanim's Scepter), 12 реликвий. Сборка упаковывается в один автономный `dist/index.html` и выкладывается на GitHub Pages.

## Карта файлов

| Путь | Назначение |
|---|---|
| `src/data/balance.js` | Все данные игры (`BAL`): карты, сложности, правила, башни и ветки, крипы/боссы, реликвии, пулы волн. |
| `src/core.js` | Детерминированное ядро симуляции (`Core`): маршруты, расчёт статов и аур, волны, урон/эффекты, снапшоты и `predictGuest`. |
| `src/ui/app.js` | Состояние UI, главный цикл (`requestAnimationFrame`), HUD, нижняя панель, модалки, ввод, сохранение рекордов. |
| `src/ui/render.js` | Отрисовка на `<canvas>`: кэш фона/дороги/сеток, спрайты башен, крипы, VFX и перевод координат (`screenToCell`). |
| `src/ui/mp.js` | Кооп-сеть (`MP`, `v4`): PeerJS WebRTC P2P + автоматический резервный MQTT-over-WSS релей и восстановление сессии. |
| `src/ui/sfx.js` | Процедурный звук на Web Audio API (`SFX`), ключ mute `cooptd_mute`. |
| `src/ui/template.html` | HTML-каркас с плейсхолдерами для инлайн-подстановки при сборке. |
| `src/ui/styles.css` | Стили мобильного и десктопного интерфейса, HUD, дока и модальных окон. |
| `src/assets/*` | `atlas.webp`/`atlas.json` (5 башен + `north_gate`), `spell_icons.webp`/`spell_icons.json` (ветки, Аганим, реликвии), `forest_bg.webp`. |
| `scripts/build.cjs` | Сборка в единый `dist/index.html` (инлайн CSS, JS, base64-ассетов и `peerjs`). |
| `scripts/balance.cjs` | Автопрогон кампании ботами по картам, билдам и сложностям. |
| `tests/sim.test.cjs` | Автотесты ядра симуляции, снапшотов, P2P-переподключения и MQTT-WSS релея. |
| `.github/workflows/deploy.yml` | CI/CD: при `push` в `main` гоняет `npm test`, `npm run build` и публикует `dist/` на GitHub Pages. |

## Команды
- `npm test` — прогон автотестов (`tests/sim.test.cjs`).
- `npm run build` — сборка `dist/index.html`.
- `npm run balance` — симуляция баланса на 30 волн по сложностям и картам.

## Инварианты и грабли
- **Инлайн-сборка (`scripts/build.cjs`):** в `src/` нельзя использовать ES-модули (`import`/`export`) и литералы `</script>` / `</style>`. Важен порядок глобалов в `template.html`: `Peer` → `BAL` → `Core` → `SFX` → `ATLAS_DATA` → `Render` → `MP` → `app`.
- **Двойная среда:** `src/data/balance.js` и `src/core.js` должны работать и как браузерные глобалы, и как CommonJS в Node (без DOM-зависимостей) для `npm test` и `npm run balance`.
- **Кооп-авторитет:** хост (`myPlayer = 0`) крутит `Core.step` и шлёт снапшоты (`~14 Гц` P2P / `~10 Гц` relay); гость (`myPlayer = 1`) шлёт команды `cmd` и сглаживает движение через `Core.predictGuest`. Экран гостя перевёрнут на 180° (`flip`), чтобы своя сетка всегда была снизу.
- **Ассеты:** ключи `TOWERS[*].sprite` + `north_gate` должны совпадать с `src/assets/atlas.json`; ID всех веток, `aghanim` и реликвий — с `src/assets/spell_icons.json`.
- **Сеть (`src/ui/mp.js`, `v4`):** PeerJS P2P + резервный MQTT-over-WSS (`broker.emqx.io`, `broker.hivemq.com`; флаг проверки `?relay=1`). Обязательно сохранять постоянный `hostToken` при `revive()` хоста (мгновенный перехват зомби-сокета на `0.peerjs.com` без 60-сек `ID-TAKEN`). Не добавлять мёртвые TURN-домены (`*.turn.peerjs.com`, `staticauth.openrelay.metered.ca`) и не менять `RELAY_PREFIX` без смены `NET_VER`.
- **`localStorage`:** не переименовывать ключи рекордов `cooptd_v2_*` без необходимости.

## Актуальность
Источник истины — код. Если добавляешь/удаляешь файлы, меняешь команды или архитектурные инварианты — обнови `AGENTS.md` (и `README.md` при изменении возможностей игры) в том же коммите. Держи файл коротким: не дублируй числа баланса, внутренние функции и историю правок.
