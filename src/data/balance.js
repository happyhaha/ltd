// Данные баланса WC3 Legion TD Mega («Застава»).
// Единый источник чисел — src/data/ltd-raw.json (в браузере передаётся через LTD_DATA).
// Работает и в браузере (глобальный Balance), и в Node (module.exports).
const Balance = (function () {
  'use strict';

  const RAW = typeof LTD_DATA !== 'undefined' ? LTD_DATA : require('./ltd-raw.json');

  // Активные расы на текущем этапе (Этап 3 подключит остальные 13 рас и Prophet без переделки движка).
  const ENABLED_RACES = ['mech'];

  // Сетка поля в мировых единицах (соотношение 1:2, 8×16 клеток).
  const GRID = {
    cols: 8,
    buildRows: 10,
    cell: 128,
    width: 1024,          // 8 * 128
    height: 2048,         // 16 * 128
    spawnTop: 48,
    spawnBot: 224,
    buildY0: 384,         // ряд 0 начинается на y=384; ряд 9 заканчивается на y=1664
    kingX: 512,
    kingY: 1920,
    kingRadius: 56,
    kingEngageY: 1520,    // Король начинает бить прорвавшихся врагов за этой линией или при гибели защитников
  };

  const DT = 0.05; // 20 Гц, фиксированный детерминированный тик

  // ---------------------------------------------------------------- типы атаки и брони (WC3 Legion TD)
  const ARMOR = {
    unarmored: { name: 'Без брони',    short: 'без бр.', color: '#68b048' },
    light:     { name: 'Лёгкая',       short: 'лёгк.',   color: '#d9a441' },
    medium:    { name: 'Средняя',      short: 'средн.',  color: '#d07a2a' },
    heavy:     { name: 'Тяжёлая',      short: 'тяж.',    color: '#7e8fa3' },
    fortified: { name: 'Укреплённая',  short: 'укреп.',  color: '#6d5c50' },
    enchanted: { name: 'Зачарованная', short: 'зачар.',  color: '#45b887' },
    hero:      { name: 'Герой',        short: 'герой',   color: '#c9a227' },
  };

  const DM = RAW.combat.damageMatrix;
  const ATTACK = {
    pierce: { name: 'Колющая', color: '#4caf50', vs: DM.pierce },
    normal: { name: 'Обычная', color: '#d9822b', vs: DM.normal },
    magic:  { name: 'Магия',   color: '#8a5cd6', vs: DM.magic },
    siege:  { name: 'Осадная', color: '#d0452e', vs: DM.siege },
    chaos:  { name: 'Хаос',    color: '#a82020', vs: DM.chaos },
    hero:   { name: 'Герой',   color: '#e0b330', vs: DM.hero },
  };

  const COMBAT = RAW.combat;

  // ---------------------------------------------------------------- масштабы партии: 1× и ×3
  const SCALES = {
    1: {
      id: 1,
      label: '1×',
      name: '1× · Классика',
      desc: '12–15 врагов в волне, 1 босс, старт 200 золота. Чётко виден каждый боец и расстановка.',
      startGold: 200,
      startLumber: 20,
      startWisps: 1,
      startFoodCap: 10,
      maxFoodCap: 120,
      prepTime: 60,
      spawnIv: 0.16,
      clearBonusMul: 1,
      farmStep: 8,
      farmGold: 40,
      farmLumber: 40,
      kingHp: 2500,
      kingRegen: 3,
      kingDmgMin: 65,
      kingDmgMax: 75,
      kingCd: 0.7,
      kingRange: 715,
      kingArmor: 5,
      kingUpgLumber: 40,
      kingUpgIncome: 2,
      kingUpgMax: 15,
      kingUpgHpStep: 350,
      kingUpgAtkStep: 15,
      kingUpgRegenStep: 5,
      healsStart: 2,
      healPct: 0.35,
    },
    3: {
      id: 3,
      label: '×3',
      name: '×3 · Крупные волны',
      desc: 'В 3 раза больше врагов, 3 босса, старт 600 золота. Масштабные бои и быстрая экономика.',
      startGold: 600,
      startLumber: 60,
      startWisps: 3,
      startFoodCap: 15,
      maxFoodCap: 250,
      prepTime: 60,
      spawnIv: 0.09,
      clearBonusMul: 3,
      farmStep: 8,
      farmGold: 40,
      farmLumber: 80,
      kingHp: 7400,
      kingRegen: 3,
      kingDmgMin: 90,
      kingDmgMax: 100,
      kingCd: 0.7,
      kingRange: 715,
      kingArmor: 5,
      kingUpgLumber: 80,
      kingUpgIncome: 3,
      kingUpgMax: 15,
      kingUpgHpStep: 900,
      kingUpgAtkStep: 25,
      kingUpgRegenStep: 8,
      healsStart: 2,
      healPct: 0.35,
    },
  };

  // ---------------------------------------------------------------- локализация первой расы (Mech)
  const MECH_RU = {
    h00M: { nameRu: 'Новобранец',       roleRu: 'дешёвый щит ближнего боя', abilityRu: '' },
    h00T: { nameRu: 'Ветеран',          roleRu: 'крепкий боец ближнего боя', abilityRu: 'Добивание: 3% шанс мгновенно убить не-босса' },
    h00O: { nameRu: 'Стрелок',          roleRu: 'дальний колющий урон (600)', abilityRu: '' },
    h00X: { nameRu: 'Зевс',             roleRu: 'сверхдальний снайпер (800)', abilityRu: 'Молния: каждые 9 ударов 80 маг. урона' },
    h00Y: { nameRu: 'Пиро',             roleRu: 'прочный боец с уроном Хаоса', abilityRu: 'Быстрая атака Хаосом по любой броне' },
    h11Y: { nameRu: 'Разрушитель',      roleRu: 'усиленный Хаос + всплеск', abilityRu: 'Каждый 4-й выстрел бьёт по площади (50%)' },
    h00P: { nameRu: 'Капитан',          roleRu: 'средний боец с аурой', abilityRu: 'Аура: +7% к урону союзникам рядом (500)' },
    h00Z: { nameRu: 'Адмирал',          roleRu: 'командир линии с аурой', abilityRu: 'Аура: +12% к урону союзникам рядом (500)' },
    h00N: { nameRu: 'Шторм',            roleRu: 'летающий осадный боец', abilityRu: 'Полёт: не сталкивается с наземными' },
    h00U: { nameRu: 'Левиафан',         roleRu: 'тяжёлый летающий осадный', abilityRu: 'Полёт: мощный осадный залп' },
    h00Q: { nameRu: 'Киборг',           roleRu: 'тяжёлый танк ближнего боя', abilityRu: '' },
    h00W: { nameRu: 'Крогот',           roleRu: 'элитный танк с критом', abilityRu: 'Крит: 27% шанс нанести ×4 урона (и по боссам)' },
    h00S: { nameRu: 'Неотанк',          roleRu: 'дальний осадный танк', abilityRu: 'Укреплённая броня, дальность 600' },
    h00V: { nameRu: 'Машина Судного дня', roleRu: 'дальний элитный танк', abilityRu: 'Защита: при ≤15% ХП неуязвим на 2 с' },
  };

  // Все 184 бойца в едином словаре (готово для всех 14 рас и Prophet).
  const FIGHTERS = {};
  for (const [id, f] of Object.entries(RAW.fighters)) {
    const loc = MECH_RU[id];
    const foodCost = Math.max(1, f.cost.food || 0);
    const radius = Math.max(24, Math.min(70, Math.round((f.stats.collision || 15) * 2)));
    FIGHTERS[id] = {
      id: f.id,
      fighterId: f.fighterId,
      name: f.name,
      nameRu: loc ? loc.nameRu : f.name,
      roleRu: loc ? loc.roleRu : (f.stats.isRanged ? 'дальний бой' : 'ближний бой'),
      abilityRu: loc ? loc.abilityRu : (f.abilities && f.abilities.length ? f.abilities.map(a => a.name).join(', ') : ''),
      raceId: f.raceId,
      tier: f.tier,
      isBase: f.isBase,
      upgradeFrom: f.upgradeFrom,
      upgradesTo: f.upgradesTo.slice(),
      cost: {
        gold: f.cost.gold,
        totalGold: f.cost.totalGold,
        lumber: f.cost.lumber || 0,
        food: foodCost,
      },
      foodCost,
      radius,
      stats: Object.assign({}, f.stats),
      abilities: f.abilities || [],
      hasScriptedAbility: !!f.hasScriptedAbility,
    };
  }

  const RACES = RAW.races.map(r => Object.assign({}, r, {
    baseFighters: r.baseFighters.slice(),
    allFighters: r.allFighters.slice(),
  }));
  const RACE_BY_ID = Object.fromEntries(RACES.map(r => [r.id, r]));
  const PROPHET = RAW.prophet;

  // ---------------------------------------------------------------- наёмники (24 юнита из WC3)
  const MERC_RU = {
    h04O: { nameRu: 'Ополченец',      abilityRu: '' },
    h04P: { nameRu: 'Лучник',         abilityRu: 'дальний бой (400)' },
    h04R: { nameRu: 'Вурдалак',       abilityRu: '' },
    h04S: { nameRu: 'Воин',           abilityRu: 'крепкий боец' },
    h04Q: { nameRu: 'Дракончик',      abilityRu: 'полёт' },
    h04T: { nameRu: 'Отшельник',      abilityRu: 'лечит союзников (+3 ХП/с)' },
    h04U: { nameRu: 'Динозавр',       abilityRu: 'дальний колющий' },
    h04V: { nameRu: 'Командир',       abilityRu: 'аура: +8% урона союзникам' },
    h04W: { nameRu: 'Фурболг',        abilityRu: 'высокий урон' },
    h04X: { nameRu: 'Виверна',        abilityRu: 'полёт, дальний (300)' },
    h04Y: { nameRu: 'Катапульта',     abilityRu: 'дальность 700, ×2 по Королю' },
    h04Z: { nameRu: 'Кровавый орк',   abilityRu: 'быстрый и мощный' },
    h050: { nameRu: 'Ледяной волк',   abilityRu: 'быстрая атака (0.7 с)' },
    h051: { nameRu: 'Ледяной тролль', abilityRu: 'замедляет цель (-25%)' },
    h052: { nameRu: 'Чернокнижник',   abilityRu: 'дальний маг (400)' },
    h053: { nameRu: 'Пандарен',       abilityRu: 'мощный танк' },
    h055: { nameRu: 'Баллиста',       abilityRu: 'осадный, дальность 700' },
    h056: { nameRu: 'Шаман',          abilityRu: 'быстрый маг (400)' },
    h057: { nameRu: 'Мясник',         abilityRu: 'огромное здоровье' },
    h05M: { nameRu: 'Горгулья',       abilityRu: 'полёт, дальний (250)' },
    h059: { nameRu: 'Бегемот',        abilityRu: 'укреплённый осадный танк' },
    h05B: { nameRu: 'Кракен',         abilityRu: 'яд + аура лечения (+10 ХП/с)' },
    h05A: { nameRu: 'Инфернал',       abilityRu: 'жжёт врагов рядом (20 маг./с)' },
    h0BR: { nameRu: 'Демон',          abilityRu: 'дальний Хаос, элита' },
  };

  const MERCS = RAW.mercenaries.map(m => {
    const loc = MERC_RU[m.id] || { nameRu: m.name, abilityRu: '' };
    return {
      id: m.id,
      name: m.name,
      nameRu: loc.nameRu,
      abilityRu: loc.abilityRu,
      barracks: m.barracks,
      tier: m.tier,
      unlockWave: m.unlockWave,
      bossWaveEarlyUnlock: m.bossWaveEarlyUnlock,
      lumberCost: m.lumberCost,
      income: m.income,
      bounty: m.bounty,
      radius: Math.max(24, Math.min(68, Math.round((m.stats.collision || 15) * 2))),
      stats: Object.assign({}, m.stats),
      abilities: m.abilities || [],
      description: m.description,
    };
  });
  const MERC_BY_ID = Object.fromEntries(MERCS.map(m => [m.id, m]));

  // ---------------------------------------------------------------- волны 1–31 (WC3 Legion TD Mega)
  const WAVE_NAMES_RU = [
    'Краб', 'Мурлок', 'Скорпион', 'Кабан', 'Орёл',
    'Каменный голем', 'Сатир', 'Послушник', 'Зомби', 'Дреней-вождь',
    'Заводной гоблин', 'Сирена наг', 'Коатль', 'Тускар', 'Кентавр',
    'Саламандра', 'Мясной голем', 'Метатель грязи', 'Гигантский паук', 'Черепаха-дракон',
    'Гиппогриф', 'Мамонт', 'Совиный медведь', 'Призрак', 'Суккуб',
    'Мирмидон наг', 'Страж ужаса', 'Адская пушка', 'Ледяной змей', 'Магнатавр',
    'Лорд Легиона',
  ];

  const WAVES = RAW.waves.map((w, idx) => ({
    wave: w.wave,
    unitId: w.unitId,
    name: w.name,
    nameRu: WAVE_NAMES_RU[idx] || w.name,
    isBoss: !!w.isBoss,
    isAir: !!w.isAir,
    isRanged: !!w.isRanged,
    isEndless: !!w.isEndless,
    radius: Math.max(24, Math.min(70, Math.round((w.stats.collision || 15) * 2))),
    stats: Object.assign({}, w.stats),
    abilities: w.abilities || [],
    classic1x: Object.assign({}, w.classic1x),
    scale3x: Object.assign({}, w.scale3x),
    oze: Object.assign({}, w.oze),
  }));

  // ---------------------------------------------------------------- экономика (висп, дерево, фермы)
  const ECONOMY = {
    wispCost: RAW.economy.wisp.goldCost || 50,
    wispMax: RAW.economy.wisp.maxCount || 10,
    wispBaseHarvest: RAW.economy.wisp.baseHarvest || 2,
    wispCycleSec: 4,
    maxRoundLumberTime: 75,
    minRoundLumberTime: 20,
    lumberUpgrades: RAW.economy.lumberUpgrades.slice(),
    farms: RAW.economy.farms.slice(),
    kingRef: RAW.economy.king,
  };

  return {
    ENABLED_RACES,
    GRID,
    DT,
    ARMOR,
    ATTACK,
    COMBAT,
    SCALES,
    RACES,
    RACE_BY_ID,
    FIGHTERS,
    PROPHET,
    MERCS,
    MERC_BY_ID,
    WAVES,
    ECONOMY,
  };
})();
if (typeof module !== 'undefined') module.exports = Balance;
