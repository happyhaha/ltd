// Данные баланса WC3 Legion TD Mega («Застава»).
// Единый источник чисел — src/data/ltd-raw.json (в браузере передаётся через LTD_DATA).
// Работает и в браузере (глобальный Balance), и в Node (module.exports).
const Balance = (function () {
  'use strict';

  const RAW = typeof LTD_DATA !== 'undefined' ? LTD_DATA : require('./ltd-raw.json');

  // Все 14 классических рас активны + режим «Пророк» (Prophet).
  const ENABLED_RACES = RAW.races.map(r => r.id);
  const PROPHET_CFG = {
    id: 'prophet',
    name: 'Prophet',
    nameRu: 'Пророк',
    styleRu: 'Случайные 6 бойцов (T1–T6) со всех 14 рас + 2 переброса',
    rerollsMax: 2,
  };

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

  // ---------------------------------------------------------------- локализация всех 184 бойцов (14 рас)
  const FIGHTER_LOC = {
    // --- Механизмы (Mech) ---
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

    // --- Звери (Beast) ---
    h010: { nameRu: 'Гнолл-воин',       roleRu: 'дешёвый танк с ядом', abilityRu: 'Яд: замедляет движение −50% и атаку −25%' },
    h011: { nameRu: 'Дикий гнолл',      roleRu: 'ядовитый боец передней линии', abilityRu: 'Яд: 6 маг./с, замедляет −70% / атаку −25%' },
    h012: { nameRu: 'Огр-дубинщик',     roleRu: 'осадный танк с оглушением', abilityRu: 'Удар дубиной: 25% шанс +20 урона и стан 1.5 с' },
    h013: { nameRu: 'Огр-крушитель',    roleRu: 'тяжёлый боец с мощным станом', abilityRu: 'Нокаут: 27% шанс +145 урона и стан 3 с' },
    h014: { nameRu: 'Гарпия',           roleRu: 'летающий маг с ядом', abilityRu: 'Полёт · яд 3/с, замедление −25% / −15%' },
    h015: { nameRu: 'Медуза',           roleRu: 'летающий элитный маг', abilityRu: 'Полёт · яд 11/с, замедление −35% / −25%' },
    h016: { nameRu: 'Тролль-боец',      roleRu: 'дальний стрелок обычного урона', abilityRu: '' },
    h017: { nameRu: 'Чемпион троллей',  roleRu: 'дальний боец с аурой скорости', abilityRu: 'Аура: +12.5% скорости атаки союзникам' },
    h018: { nameRu: 'Гризли',           roleRu: 'крепкий осадный зверь', abilityRu: '' },
    h019: { nameRu: 'Седогрив',         roleRu: 'укреплённый танк-берсерк', abilityRu: 'Боевой клич: +24% урона и +7 брони на 25 с' },
    h01A: { nameRu: 'Драконид',         roleRu: 'элитный боец со сплэшем', abilityRu: 'Сплэш по земле в ближнем бою' },
    h01B: { nameRu: 'Аспект дракона',   roleRu: 'летающий дракон со сплэшем', abilityRu: 'Полёт · белое пламя по земле и воздуху' },

    // --- Тень (Shadow) ---
    h01P: { nameRu: 'Костяной воин',    roleRu: 'самый дешёвый щит', abilityRu: '' },
    h01Q: { nameRu: 'Скелетор',         roleRu: 'живучий костяной танк', abilityRu: '' },
    h01R: { nameRu: 'Огненный лучник',  roleRu: 'дальний колющий снайпер', abilityRu: 'Огненные стрелы: +15 маг. урона за 3 маны' },
    h01S: { nameRu: 'Тёмный маг',       roleRu: 'средний маг с хорошей дальностью', abilityRu: '' },
    h01T: { nameRu: 'Трупоед',          roleRu: 'дальний колющий боец', abilityRu: '' },
    h01U: { nameRu: 'Ночной ползун',    roleRu: 'охотник на воздух', abilityRu: 'Паутина: замедляет воздух −20% / −15%' },
    h01V: { nameRu: 'Страж врат',       roleRu: 'танк с призывом бесов', abilityRu: 'Призывает беса в бой (макс. 2)' },
    h01W: { nameRu: 'Предвестник',      roleRu: 'крепкий боец с призывом', abilityRu: 'Призывает фанатика в бой (макс. 2)' },
    h01X: { nameRu: 'Надзиратель',      roleRu: 'маг с аурой вампиризма', abilityRu: 'Аура: 8% вампиризма союзникам ближнего боя' },
    h01Y: { nameRu: 'Хранитель душ',    roleRu: 'летающий маг поддержки', abilityRu: 'Полёт · аура 16% вампиризма ближникам' },
    h01Z: { nameRu: 'Кошмар',           roleRu: 'ловкий дуэлянт тени', abilityRu: 'Уклонение 10% · 10% шанс крита ×2' },
    h020: { nameRu: 'Двойник',          roleRu: 'элитный ассасин тени', abilityRu: 'Уклонение 25% · 12% шанс крита ×3' },
    h021: { nameRu: 'Повелитель смерти', roleRu: 'дальний Хаос + Инфернал', abilityRu: 'Призывает Инфернала с аурой огня' },
    h022: { nameRu: 'Аид',              roleRu: 'элитный призыватель Хаоса', abilityRu: 'Призывает Диабло с сильной аурой огня' },

    // --- Природа (Nature) ---
    h01C: { nameRu: 'Энт',              roleRu: 'дешёвый танк с тяжёлой бронёй', abilityRu: '' },
    h01D: { nameRu: 'Страж рощи',       roleRu: 'танк с корнями', abilityRu: 'Опутывание: стан 4 с и 10 маг./с (1.5 с боссам)' },
    h01E: { nameRu: 'Рейнджер',         roleRu: 'дальний охотник (750)', abilityRu: 'Орлиный глаз: 33% шанс ×1.6 по воздуху' },
    h01F: { nameRu: 'Мелиада',          roleRu: 'снайпер природы (750)', abilityRu: 'Точность: 33% шанс ×1.6 по всем целям' },
    h01H: { nameRu: 'Спрайт',           roleRu: 'летающий маг с уклонением', abilityRu: 'Полёт · уклонение 15%' },
    h01G: { nameRu: 'Громоптица',       roleRu: 'летающий тяжёлый маг', abilityRu: 'Полёт · уклонение 15%' },
    h01I: { nameRu: 'Древо пути',       roleRu: 'ускоряющий боец линии', abilityRu: 'Аура: +30% скорости движения союзникам' },
    h01J: { nameRu: 'Древо времени',    roleRu: 'боец контроля линии', abilityRu: 'Аура: замедляет врагов рядом на 50%' },
    h01K: { nameRu: 'Полукровка',       roleRu: 'крепкий боец ближнего боя', abilityRu: '' },
    h01L: { nameRu: 'Голиаф',           roleRu: 'осадный танк-универсал', abilityRu: 'Добивание 5% · ярость · аура +4 брони · блок 50' },
    h01M: { nameRu: 'Иггдрасиль',       roleRu: 'укреплённое древо-лекарь', abilityRu: 'Лечит до 5 союзников на 100 ХП каждые 5 с' },
    h01N: { nameRu: 'Древо жизни',      roleRu: 'высший лекарь природы', abilityRu: 'Лечит 200 ХП/5 с · при гибели лечит 400 ХП' },
    h01O: { nameRu: 'Древо знаний',     roleRu: 'шипованный танк Хаоса', abilityRu: 'Возвращает 30% урона · взрыв 270 при гибели' },
    h22O: { nameRu: 'Древо битвы',      roleRu: 'укреплённый колющий гигант', abilityRu: 'Огромный запас ХП и колющий урон' },

    // --- Стихии (Element) ---
    h040: { nameRu: 'Протон',           roleRu: 'дешёвый боец с Хаосом', abilityRu: '' },
    h041: { nameRu: 'Адепт',            roleRu: 'дальний маг Хаоса (475)', abilityRu: '' },
    h042: { nameRu: 'Дух воды',         roleRu: 'дальний боец с отскоком', abilityRu: 'Отскок атаки на 2 цели' },
    h043: { nameRu: 'Океан',            roleRu: 'усиленный водный отскок', abilityRu: 'Отскок атаки на 3 цели' },
    h044: { nameRu: 'Наблюдатель',      roleRu: 'летающий маг стихий', abilityRu: 'Полёт' },
    h045: { nameRu: 'Вайолет',          roleRu: 'летающий штормовой маг', abilityRu: 'Полёт · ветер: 55 маг. урона по 3 целям' },
    h046: { nameRu: 'Глиняный голем',   roleRu: 'тяжёлый танк ближнего боя', abilityRu: '' },
    h047: { nameRu: 'Каменный голем',   roleRu: 'огромный осадный танк', abilityRu: '' },
    h048: { nameRu: 'Адепт маны',       roleRu: 'дальний стрелок с маной', abilityRu: 'Вспышка маны: +60 маг. урона за 8 маны' },
    h049: { nameRu: 'Мессия',           roleRu: 'маг-батарейка линии', abilityRu: 'Вспышка маны (+60) · аура +5% маны/с' },
    h04A: { nameRu: 'Провидец тьмы',    roleRu: 'летающий танк с щитом маны', abilityRu: 'Щит маны: гасит 90% урона (1 мана = 4 урона)' },
    h04B: { nameRu: 'Феникс',           roleRu: 'элитный летающий маг', abilityRu: 'Щит маны 90% · +1 урона за каждые 3 маны' },

    // --- Призраки (Ghost) ---
    h05N: { nameRu: 'Спектр',           roleRu: 'дальний маг с уклонением', abilityRu: 'Уклонение 15%' },
    h05O: { nameRu: 'Привидение',       roleRu: 'дальний маг с замедлением', abilityRu: 'Помеха: замедляет атаку и ход на 27%' },
    h05P: { nameRu: 'Меркуриал',        roleRu: 'тяжёлый замедляющий маг', abilityRu: 'Травма: −50% хода и −40% атаки цели' },
    h05S: { nameRu: 'Скиталец',         roleRu: 'средний боец ближнего боя', abilityRu: '' },
    h062: { nameRu: 'Душа героя',       roleRu: 'очень живучий призрачный танк', abilityRu: '' },
    h05T: { nameRu: 'Душа злодея',      roleRu: 'маг, снимающий броню', abilityRu: 'Снимает 4 брони цели на 15 с' },
    h05R: { nameRu: 'Фантом',           roleRu: 'атакует только способностью', abilityRu: 'Крик: 30 маг. урона по 3 врагам рядом' },
    h05U: { nameRu: 'Адский дух',       roleRu: 'атакует только способностью', abilityRu: 'Какофония: 80 маг. урона по 4 врагам' },
    h998: { nameRu: 'ХЕЛЛРЕЙЗЕР',       roleRu: 'элитный дух (только умение)', abilityRu: 'Уклонение 33% · бас: 110 маг. по 4 врагам' },
    h05V: { nameRu: 'Изгой',            roleRu: 'крепкий призрачный танк', abilityRu: '' },
    h05W: { nameRu: 'Покинутый',        roleRu: 'тяжёлый осадный танк', abilityRu: '' },
    h05X: { nameRu: 'Видение',          roleRu: 'летающий ослабляющий стрелок', abilityRu: 'Полёт · аура: −5% урона врагам рядом' },
    h05Y: { nameRu: 'Хранитель могил',  roleRu: 'летающий ослабляющий снайпер', abilityRu: 'Полёт · аура: −10% урона врагам рядом' },
    h05Z: { nameRu: 'Тёмный жрец',      roleRu: 'дальний маг с проклятием (700)', abilityRu: 'Проклятие: 45 маг./с и −25% атаки (8 с)' },
    h060: { nameRu: 'Меридиан',         roleRu: 'элитный призрачный маг (700)', abilityRu: 'Щит маны 96% · проклятие 115 маг./с и −65% атаки' },

    // --- Полулюди (Demi-Human) ---
    h06J: { nameRu: 'Учёный гоблин',    roleRu: 'дешёвый осадный стрелок', abilityRu: '' },
    h078: { nameRu: 'Гном-инженер',     roleRu: 'осадный стрелок со сплэшем', abilityRu: 'Небольшой сплэш (50)' },
    h06I: { nameRu: 'Мутант',           roleRu: 'элитный тяжёлый осадный боец', abilityRu: 'Огромный урон и дальность 525' },
    h06K: { nameRu: 'Слуга',            roleRu: 'укреплённый дешёвый танк', abilityRu: '' },
    h06L: { nameRu: 'Работорговец',     roleRu: 'прочный укреплённый танк', abilityRu: '' },
    h06M: { nameRu: 'Дикарь',           roleRu: 'средний колющий стрелок', abilityRu: '' },
    h06N: { nameRu: 'Вожак',            roleRu: 'дальний стрелок с яростью', abilityRu: 'Ярость: +75% скорости атаки на 4 с' },
    h06O: { nameRu: 'Знахарь',          roleRu: 'маг-лекарь с цепью', abilityRu: 'Цепное лечение: до 7 союзников (100 ХП)' },
    h06P: { nameRu: 'Оракул',           roleRu: 'лекарь и удар ножами', abilityRu: 'Цепное лечение + веер ножей (125 маг.)' },
    h06Q: { nameRu: 'Воительница',      roleRu: 'колющий боец ближнего боя', abilityRu: '' },
    h06R: { nameRu: 'Соблазнительница', roleRu: 'ослабляет меткость врагов', abilityRu: 'Соблазн: враги промахиваются с шансом 15%' },
    h06S: { nameRu: 'Минотавр',         roleRu: 'танк с дрожью земли', abilityRu: 'Дрожь: 20 урона и замедление рядом' },
    h06T: { nameRu: 'Бигфут',           roleRu: 'элитный танк с разломом', abilityRu: 'Разлом: 75 урона и стан 1 с по земле' },

    // --- Море (Marine) ---
    h07J: { nameRu: 'Детеныш',          roleRu: 'самый дешёвый боец моря', abilityRu: '' },
    h07L: { nameRu: 'Болотный бегун',   roleRu: 'быстрый боец ближнего боя', abilityRu: '' },
    h07N: { nameRu: 'Клыкач',           roleRu: 'живучий танк с лечением', abilityRu: 'Пир: восстанавливает 25 ХП каждые 5 ударов' },
    h07M: { nameRu: 'Осквернитель',     roleRu: 'танк Хаоса с биотоксином', abilityRu: 'Биотоксин: −24% хода и атаки врага' },
    h07O: { nameRu: 'Кладка яиц',       roleRu: 'укреплённый маг-танк', abilityRu: '' },
    h07P: { nameRu: 'Небесный дракон',  roleRu: 'летающий убийца воздуха', abilityRu: 'Полёт · ×2.4 урона по воздушным целям' },
    h07Q: { nameRu: 'Донный житель',    roleRu: 'осадный танк передней линии', abilityRu: '' },
    h07R: { nameRu: 'Король клешней',   roleRu: 'сверхживучий осадный танк', abilityRu: '' },
    h07S: { nameRu: 'Русалка',          roleRu: 'поддержка с водным щитом', abilityRu: 'Водный щит: +5 брони и замедление атакующих' },
    h07T: { nameRu: 'Высшая нага',      roleRu: 'поддержка с гейзером', abilityRu: 'Щит (+5 брони) · гейзер +10 ХП/с и 15 маг./с' },
    h07U: { nameRu: 'Комодо',           roleRu: 'крепкий ящер ближнего боя', abilityRu: '' },
    h07V: { nameRu: 'Трезубец',         roleRu: 'танк с мощным оглушением', abilityRu: 'Оглушение: 25% шанс +250 урона и стан 3 с' },
    h07W: { nameRu: 'Морской гигант',   roleRu: 'тяжёлый боец с взмахом', abilityRu: 'Взмах: 15% шанс 10 урона по земле рядом' },
    h07X: { nameRu: 'Гидра',            roleRu: 'дальний тяжёлый маг моря', abilityRu: '' },

    // --- Арктика (Arctic) ---
    h0BC: { nameRu: 'Тускар',           roleRu: 'дешёвый северный боец', abilityRu: '' },
    h0BD: { nameRu: 'Копьеносец',       roleRu: 'дальний ледяной стрелок (650)', abilityRu: 'Ледяное копьё: +12 маг. и −50% скорости' },
    h0BE: { nameRu: 'Ледяной волк',     roleRu: 'быстрый боец ближнего боя', abilityRu: '' },
    h0BG: { nameRu: 'Пандарен',         roleRu: 'крепкий танк с кольцом льда', abilityRu: 'Ледяная звезда: 120 цели + 30 по площади' },
    h0BH: { nameRu: 'Ледяной тролль',   roleRu: 'маг с ледяным щитом', abilityRu: 'Аура: возвращает 4% урона ближним врагам' },
    h0BI: { nameRu: 'Шаман троллей',    roleRu: 'маг замедления и шипов', abilityRu: 'Холод (−50%/−15%) · аура шипов 8%' },
    h0BJ: { nameRu: 'Полярный медведь', roleRu: 'осадный танк с аурой холода', abilityRu: 'Стан 25% (+25) · аура замедления −40%' },
    h0BK: { nameRu: 'Магнатавр',        roleRu: 'элитный осадный танк', abilityRu: 'Стан 25% (+25) · аура замедления −60%' },
    h0BM: { nameRu: 'Вендиго',          roleRu: 'ловкий тяжёлый танк', abilityRu: 'Уклонение 25%' },
    h0BL: { nameRu: 'Древний вендиго',  roleRu: 'элитный танк с уклонением', abilityRu: 'Уклонение 50%' },
    h0BO: { nameRu: 'Молодой дракон',   roleRu: 'летающий ледяной дракон', abilityRu: 'Полёт · дыхание льда 45 маг. по 4 врагам' },
    h0BP: { nameRu: 'Лазурный дракон',  roleRu: 'элитный дракон со сплэшем', abilityRu: 'Полёт · +5 брони · замедляет атакующих' },

    // --- Эльфы (Elf) ---
    h08F: { nameRu: 'Жеребёнок',        roleRu: 'дешёвый летающий разведчик', abilityRu: 'Полёт' },
    h08I: { nameRu: 'Всадник',          roleRu: 'летающий снайпер (600)', abilityRu: 'Полёт · помеха: −27% хода и атаки' },
    h08H: { nameRu: 'Новичок',          roleRu: 'лёгкий боец ближнего боя', abilityRu: '' },
    h08L: { nameRu: 'Крестоносец',      roleRu: 'тяжёлый щит эльфов', abilityRu: '' },
    h08N: { nameRu: 'Часовой',          roleRu: 'средний колющий стрелок', abilityRu: 'Магическая стрела: +20 маг. урона за удар' },
    h08P: { nameRu: 'Ночной саблезуб',  roleRu: 'стрелок с лунной глефой', abilityRu: 'Отскок глефы на 3 цели' },
    h08Q: { nameRu: 'Узник',            roleRu: 'укреплённый боец Хаоса', abilityRu: '' },
    h08S: { nameRu: 'Мираж',            roleRu: 'летающий Хаос с иллюзиями', abilityRu: 'Создаёт 2 летающие иллюзии' },
    h08V: { nameRu: 'Друид',            roleRu: 'маг с цепной молнией', abilityRu: 'Гнев природы: молния на 5 целей (100)' },
    h08Y: { nameRu: 'Вознесённый',      roleRu: 'маг, ломающий броню', abilityRu: 'Огонь фей: −5 брони цели на 5 с' },
    h08Z: { nameRu: 'Маг клинка',       roleRu: 'крепкий боец-чародей', abilityRu: 'Огненный клинок: +25 маг. урона за удар' },
    h090: { nameRu: 'Страж луны',       roleRu: 'танк с веером ножей', abilityRu: 'Веер ножей: 100 маг. по 10 врагам рядом' },
    h093: { nameRu: 'Смотрительница',   roleRu: 'элитный ассасин-танк', abilityRu: 'Веер ножей · крит 55% ×4 · уклон 20% · вамп. 15%' },

    // --- Гоблины (Goblin) ---
    h0A8: { nameRu: 'Малая мина',       roleRu: 'ловушка-камикадзе', abilityRu: 'Подрыв через 4 с: 30 урона Хаоса по площади' },
    h0AT: { nameRu: 'Средняя мина',     roleRu: 'крепкая мина с шипами', abilityRu: 'Подрыв 7 с (60 Хаоса) · шипы 7 · −35% колющ.' },
    h0AU: { nameRu: 'Ультра-мина',      roleRu: 'тяжёлая мина с шипами', abilityRu: 'Подрыв 10 с (160 Хаоса) · шипы 7 · −35% колющ.' },
    h0AB: { nameRu: 'Турель',           roleRu: 'дальний пулемёт с отскоком', abilityRu: 'Отскок пуль на 3 цели' },
    h0AA: { nameRu: 'Мехаробот',        roleRu: 'мощная турель (600)', abilityRu: 'Отскок пуль на 3 цели' },
    h0AE: { nameRu: 'Геомант',          roleRu: 'дешёвый боец ближнего боя', abilityRu: '' },
    h0AF: { nameRu: 'Заводной гоблин',  roleRu: 'укреплённый танк с ракетами', abilityRu: 'Ракеты: 40 урона и стан 1 с по площади' },
    h0AH: { nameRu: 'Вертолётик',       roleRu: 'поддержка дальников', abilityRu: 'Аура: +11% урона стрелкам рядом' },
    h0AJ: { nameRu: 'Вертолёт',         roleRu: 'маг-поддержка стрелков', abilityRu: 'Аура: +24% урона стрелкам рядом' },
    h0AL: { nameRu: 'Буйный гоблин',    roleRu: 'яростный боец ближнего боя', abilityRu: 'Ярость: ×2 скорости атаки и +50% бега (15 с)' },
    h0AO: { nameRu: 'Подрывник',        roleRu: 'ускоренный тяжёлый боец', abilityRu: 'Разгон: +40% атаки и +25% бега (15 с)' },
    h0AR: { nameRu: 'Каток',            roleRu: 'укреплённый осадный танк', abilityRu: '' },
    h0AQ: { nameRu: 'Штурмовой танк',   roleRu: 'элитный укреплённый танк', abilityRu: '' },

    // --- Паладины (Paladin) ---
    h09L: { nameRu: 'Крестьянин',       roleRu: 'дешёвый боец света', abilityRu: '' },
    h09H: { nameRu: 'Ополченец',        roleRu: 'крепкий боец первой линии', abilityRu: '' },
    h09W: { nameRu: 'Лучник',           roleRu: 'дальний колющий стрелок (600)', abilityRu: '' },
    h09M: { nameRu: 'Элитный лучник',   roleRu: 'залп по нескольким целям', abilityRu: 'Мультивыстрел: бьёт сразу 3 цели' },
    h09N: { nameRu: 'Пехотинец',        roleRu: 'надёжный танк ближнего боя', abilityRu: '' },
    h09O: { nameRu: 'Страж',            roleRu: 'живучий щитоносец', abilityRu: 'Защита: получает 65% колющего урона' },
    h09R: { nameRu: 'Жрец',             roleRu: 'дальний лекарь (550)', abilityRu: 'Лечение: 130 ХП раненому союзнику' },
    h09S: { nameRu: 'Верховный жрец',   roleRu: 'сильный лекарь (550)', abilityRu: 'Высшее лечение: 300 ХП раненому союзнику' },
    h09T: { nameRu: 'Рыцарь',           roleRu: 'тяжёлый боец света', abilityRu: '' },
    h09U: { nameRu: 'Кавалер',          roleRu: 'непробиваемый рыцарь', abilityRu: 'Каменная броня: 50% шанс −60 урона' },
    h0A3: { nameRu: 'Драконий ястреб',  roleRu: 'летающий маг света', abilityRu: 'Полёт' },
    h0A0: { nameRu: 'Королевский грифон', roleRu: 'летающий маг с отскоком', abilityRu: 'Полёт · отскок молотов на 4 цели' },

    // --- Орки (Orc) ---
    h0BF: { nameRu: 'Орк-воин',         roleRu: 'дешёвый боец ближнего боя', abilityRu: '' },
    h0BS: { nameRu: 'Кровавый орк',     roleRu: 'быстрый яростный боец', abilityRu: 'Бешенство: +30% атаки, тратит 5 ХП/с' },
    h0BU: { nameRu: 'Росомаха',         roleRu: 'боец Хаоса с добиванием', abilityRu: 'Добивание: 5% шанс убить не-босса сразу' },
    h0BV: { nameRu: 'Колдун орков',     roleRu: 'маг-ослабитель (350)', abilityRu: 'Увечье: −25% хода и −20% атаки врага' },
    h0BW: { nameRu: 'Кровавый колдун',  roleRu: 'маг, ломающий броню', abilityRu: 'Порча: −4 брони цели на 4 с' },
    h0BX: { nameRu: 'Всадник',          roleRu: 'танк с призывом волка', abilityRu: 'Призывает волка в бой (макс. 2)' },
    h0C0: { nameRu: 'Кровавый всадник', roleRu: 'усиленный призыватель волков', abilityRu: 'Призывает кровавого волка (макс. 2)' },
    h0C4: { nameRu: 'Юный знахарь',     roleRu: 'маг с аурой регенерации', abilityRu: 'Аура: +6 ХП/с союзникам рядом' },
    h0C2: { nameRu: 'Старый знахарь',   roleRu: 'сильная аура регенерации', abilityRu: 'Аура: +12 ХП/с союзникам рядом' },
    h0C5: { nameRu: 'Виверна',          roleRu: 'летающий колющий стрелок', abilityRu: 'Полёт' },
    h0C8: { nameRu: 'Ветрокрыл',        roleRu: 'летающий ядовитый снайпер', abilityRu: 'Полёт · яд 30 маг./с (суммируется)' },
    h0C9: { nameRu: 'Вождь орков',      roleRu: 'тяжёлый боец с сокрушением', abilityRu: 'Сокрушение: 20% шанс 30 урона по земле' },
    h0CC: { nameRu: 'Тралл',            roleRu: 'элитный танк Хаоса', abilityRu: 'Молот бурь: 300 маг. и стан 3 с (1 с боссу)' },

    // --- Нежить (Undead) ---
    h0CF: { nameRu: 'Послушник',        roleRu: 'дешёвый дальний маг', abilityRu: '' },
    h0CH: { nameRu: 'Ревенант',         roleRu: 'крепкий маг нежити', abilityRu: '' },
    h0CI: { nameRu: 'Вурдалак',         roleRu: 'живучий боец без брони', abilityRu: '' },
    h0CK: { nameRu: 'Бешеный вурдалак', roleRu: 'кровопийца с уроном Хаоса', abilityRu: 'Вампиризм 15%' },
    h0CO: { nameRu: 'Мясная повозка',   roleRu: 'осадная артиллерия (675)', abilityRu: 'Сплэш снарядов (100)' },
    h0CP: { nameRu: 'Военная машина',   roleRu: 'сверхдальний осадный сплэш', abilityRu: 'Дальность 825 · сплэш снарядов (100)' },
    h0CQ: { nameRu: 'Некромант',        roleRu: 'поднимает скелетов-лучников', abilityRu: 'Призывает скелета-лучника (макс. 2)' },
    h0CS: { nameRu: 'Некролит',         roleRu: 'поднимает огненных скелетов', abilityRu: 'Призывает огненного скелета (макс. 2)' },
    h0CV: { nameRu: 'Призрак нежити',   roleRu: 'аура выжигания здоровья', abilityRu: 'Аура: враги теряют 1% макс. ХП + 6/с' },
    h0CW: { nameRu: 'Зомби',            roleRu: 'живучий заразный танк', abilityRu: 'Болезнь: яд 12 маг./с на 6 с' },
    h0CY: { nameRu: 'Мясник',           roleRu: 'элитный танк-босс нежити', abilityRu: '+8 брони · вамп. 10% · яд 16/с · −15% урона врагам' },
    h0D0: { nameRu: 'Страж смерти',     roleRu: 'тяжёлый боец со сплэшем', abilityRu: 'Сплэш ударов (25)' },
    h0D2: { nameRu: 'Дракон смерти',    roleRu: 'элитный летающий дракон', abilityRu: 'Полёт · сплэш ударов (25)' },
  };

  // ---------------------------------------------------------------- структурированные способности (для ядра)
  const FIGHTER_SKILLS = {
    // Mech
    h00T: { finishChance: 0.03 },
    h00X: { surge: { hits: 9, dmg: 80, cd: 2.0 } },
    h11Y: { everyNthSplash: { n: 4, r: 140, k: 0.5 } },
    h00P: { aura: { kind: 'dmg', val: 0.07, r: 500 } },
    h00Z: { aura: { kind: 'dmg', val: 0.12, r: 500 } },
    h00W: { crit: { p: 0.27, mul: 4 } },
    h00V: { withdraw: { hpPct: 0.15, dur: 2.0 } },
    // Beast
    h010: { slowHit: { moveMul: 0.5, atkMul: 0.75, dur: 4 } },
    h011: { slowHit: { moveMul: 0.3, atkMul: 0.75, dur: 5 }, poisonHit: { dps: 6, dur: 5 } },
    h012: { bash: { p: 0.25, dmg: 20, dur: 1.5, bossDur: 0.15 } },
    h013: { bash: { p: 0.27, dmg: 145, dur: 3.0, bossDur: 0.35 } },
    h014: { slowHit: { moveMul: 0.75, atkMul: 0.85, dur: 5 }, poisonHit: { dps: 3, dur: 5 } },
    h015: { slowHit: { moveMul: 0.65, atkMul: 0.75, dur: 5 }, poisonHit: { dps: 11, dur: 5 } },
    h017: { aura: { kind: 'haste', val: 0.125, r: 450 } },
    h019: { selfBuff: { dmgMul: 1.24, armorAdd: 7, dur: 25 } },
    h01A: { groundSplash: true },
    h01B: {},
    // Shadow
    h01R: { manaBonus: { cost: 3, dmg: 15, atkType: 'magic' } },
    h01U: { slowHit: { moveMul: 0.8, atkMul: 0.85, dur: 6, airOnly: true } },
    h01V: { summon: { name: 'Бес', cd: 20, max: 2, hp: 260, dmgMin: 18, dmgMax: 24, atkType: 'normal', armorType: 'medium', armor: 1, range: 90, atkCd: 1.0, moveSpeed: 270, r: 26 } },
    h01W: { summon: { name: 'Фанатик', cd: 20, max: 2, hp: 520, dmgMin: 38, dmgMax: 46, atkType: 'normal', armorType: 'heavy', armor: 2, range: 90, atkCd: 1.0, moveSpeed: 270, r: 30 } },
    h01X: { aura: { kind: 'meleeLifesteal', val: 0.08, r: 450 } },
    h01Y: { aura: { kind: 'meleeLifesteal', val: 0.16, r: 450 } },
    h01Z: { evasion: 0.10, crit: { p: 0.10, mul: 2 } },
    h020: { evasion: 0.25, crit: { p: 0.12, mul: 3 } },
    h021: { summon: { name: 'Инфернал', cd: 25, max: 2, hp: 950, dmgMin: 65, dmgMax: 75, atkType: 'chaos', armorType: 'heavy', armor: 4, range: 100, atkCd: 1.1, moveSpeed: 260, r: 38, burnDps: 18, burnR: 160 } },
    h022: { summon: { name: 'Диабло', cd: 25, max: 2, hp: 1550, dmgMin: 110, dmgMax: 130, atkType: 'chaos', armorType: 'heavy', armor: 6, range: 120, atkCd: 1.0, moveSpeed: 260, r: 42, burnDps: 28, burnR: 170 } },
    // Nature
    h01D: { entangle: { cd: 9, dps: 10, dur: 4.0, bossDur: 1.5, r: 320 } },
    h01E: { airCrit: { p: 0.33, mul: 1.6 } },
    h01F: { crit: { p: 0.33, mul: 1.6 } },
    h01H: { evasion: 0.15 },
    h01G: { evasion: 0.15 },
    h01I: { aura: { kind: 'moveSpeed', val: 0.30, r: 450 } },
    h01J: { aura: { kind: 'enemySlow', val: 0.50, r: 350 } },
    h01L: { finishChance: 0.05, fury: { cd: 12, dur: 4, atkMul: 1.75 }, aura: { kind: 'armor', val: 4, r: 220 }, block: { p: 0.30, amt: 50 } },
    h01M: { aoeHeal: { cd: 5, amt: 100, maxTargets: 5, r: 450 } },
    h01N: { aoeHeal: { cd: 5, amt: 200, maxTargets: 5, r: 450 }, deathHeal: { amt: 400, maxTargets: 5, r: 500 } },
    h01O: { thornsPct: 0.30, deathBlast: { dmg: 270, r: 260, atkType: 'magic' } },
    // Element
    h045: { pulseAoe: { cd: 0.9, dmg: 55, maxTargets: 3, r: 300, atkType: 'magic' } },
    h048: { manaBonus: { cost: 8, dmg: 60, atkType: 'magic' } },
    h049: { manaBonus: { cost: 8, dmg: 60, atkType: 'magic' }, aura: { kind: 'manaRegen', val: 0.05, r: 450 } },
    h04A: { manaShield: { absorbPct: 0.90, dmgPerMana: 4 } },
    h04B: { manaShield: { absorbPct: 0.90, dmgPerMana: 4 }, focusEnergy: 3 },
    // Ghost
    h05N: { evasion: 0.15 },
    h05O: { slowHit: { moveMul: 0.73, atkMul: 0.73, dur: 9 } },
    h05P: { slowHit: { moveMul: 0.50, atkMul: 0.60, dur: 11 } },
    h05T: { armorBreak: { amt: 4, dur: 15 } },
    h05R: { pulseAoe: { cd: 1.2, dmg: 30, maxTargets: 3, r: 350, atkType: 'magic' } },
    h05U: { pulseAoe: { cd: 1.2, dmg: 80, maxTargets: 4, r: 270, atkType: 'magic' } },
    h998: { evasion: 0.33, pulseAoe: { cd: 1.2, dmg: 110, maxTargets: 4, r: 270, atkType: 'magic' } },
    h05X: { aura: { kind: 'enemyDmgDown', val: 0.05, r: 450 } },
    h05Y: { aura: { kind: 'enemyDmgDown', val: 0.10, r: 450 } },
    h05Z: { haunt: { cd: 6, dps: 45, atkMul: 0.75, dur: 8, r: 700 } },
    h060: { manaShield: { absorbPct: 0.96, dmgPerMana: 1 }, haunt: { cd: 6, dps: 115, atkMul: 0.35, dur: 10, r: 700 } },
    // Demi-Human
    h06N: { fury: { cd: 12, dur: 4, atkMul: 1.75 } },
    h06O: { chainHeal: { cd: 5, amt: 100, maxTargets: 7, decay: 0.10, r: 500 } },
    h06P: { chainHeal: { cd: 5, amt: 100, maxTargets: 7, decay: 0.10, r: 500 }, pulseAoe: { cd: 6, dmg: 125, maxTargets: 6, r: 350, atkType: 'magic' } },
    h06R: { seduce: { cd: 6, miss: 0.15, dur: 10, r: 240 } },
    h06S: { nova: { cd: 6, dmg: 20, r: 240, slowMul: 0.75, slowDur: 4 } },
    h06T: { nova: { cd: 7, dmg: 75, r: 260, stunDur: 1.0, bossStun: 0.25, groundOnly: true } },
    // Marine
    h07N: { feast: { hits: 5, heal: 25 } },
    h07M: { slowHit: { moveMul: 0.76, atkMul: 0.76, dur: 5 } },
    h07P: { airCrit: { p: 1.0, mul: 2.4 } },
    h07S: { waterShield: { cd: 8, armorAdd: 5, dur: 10, r: 500 } },
    h07T: { waterShield: { cd: 8, armorAdd: 5, dur: 10, r: 500 }, aura: { kind: 'geyser', healPerSec: 10, enemyDps: 15, r: 320 } },
    h07V: { bash: { p: 0.25, dmg: 250, dur: 3.0, bossDur: 0.35 } },
    h07W: { cleaveProc: { p: 0.15, dmg: 10, r: 160 } },
    // Arctic
    h0BD: { onHitMagic: 12, slowHit: { moveMul: 0.50, atkMul: 1.0, dur: 4 } },
    h0BG: { iceStar: { cd: 5.5, targetDmg: 120, novaDmg: 30, r: 220, slowMul: 0.7, slowDur: 4 } },
    h0BH: { aura: { kind: 'thorns', val: 0.04, r: 400 } },
    h0BI: { slowHit: { moveMul: 0.50, atkMul: 0.85, dur: 5 }, aura: { kind: 'thorns', val: 0.08, r: 400 } },
    h0BJ: { bash: { p: 0.25, dmg: 25, dur: 1.0, bossDur: 0.2 }, aura: { kind: 'enemySlow', val: 0.40, r: 300 } },
    h0BK: { bash: { p: 0.25, dmg: 25, dur: 1.0, bossDur: 0.2 }, aura: { kind: 'enemySlow', val: 0.60, r: 300 } },
    h0BM: { evasion: 0.25 },
    h0BL: { evasion: 0.50 },
    h0BO: { pulseAoe: { cd: 4, dmg: 45, maxTargets: 4, r: 320, atkType: 'magic', slowMul: 0.75, slowDur: 4 } },
    h0BP: { bonusArmor: 5, chillAttackers: true },
    // Elf
    h08I: { slowHit: { moveMul: 0.73, atkMul: 0.73, dur: 9 } },
    h08N: { onHitMagic: 20 },
    h08S: { mirage: { count: 2, hp: 460, dmgMin: 74, dmgMax: 79, atkType: 'chaos', armorType: 'medium', armor: 1, range: 250, atkCd: 1.0, moveSpeed: 290, r: 28, isFlying: true } },
    h08V: { chainSpell: { cd: 4.5, dmg: 100, maxTargets: 5, decay: 0.15, r: 500, atkType: 'magic' } },
    h08Y: { armorBreak: { amt: 5, dur: 5 } },
    h08Z: { onHitMagic: 25 },
    h090: { pulseAoe: { cd: 5, dmg: 100, maxTargets: 10, r: 320, atkType: 'magic' } },
    h093: { pulseAoe: { cd: 5, dmg: 100, maxTargets: 10, r: 320, atkType: 'magic' }, crit: { p: 0.55, mul: 4 }, evasion: 0.20, lifesteal: 0.15 },
    // Goblin
    h0A8: { mine: { fuse: 4, dmg: 30, r: 180 } },
    h0AT: { mine: { fuse: 7, dmg: 60, r: 200 }, pierceMul: 0.65, thornsFlat: 7 },
    h0AU: { mine: { fuse: 10, dmg: 160, r: 220 }, pierceMul: 0.65, thornsFlat: 7 },
    h0AF: { nova: { cd: 6, dmg: 40, r: 220, stunDur: 1.0, bossStun: 0.25 } },
    h0AH: { aura: { kind: 'rangedDmg', val: 0.11, r: 450 } },
    h0AJ: { aura: { kind: 'rangedDmg', val: 0.24, r: 450 } },
    h0AL: { selfBuff: { atkMul: 2.0, moveMul: 1.5, dur: 15 } },
    h0AO: { selfBuff: { atkMul: 1.4, moveMul: 1.25, dur: 15 } },
    // Paladin
    h09M: { multishot: 3 },
    h09O: { pierceMul: 0.65 },
    h09R: { singleHeal: { cd: 3.5, amt: 130, r: 550 } },
    h09S: { singleHeal: { cd: 3.5, amt: 300, r: 550 } },
    h09U: { block: { p: 0.50, amt: 60 } },
    // Orc
    h0BS: { frenzy: { atkMul: 1.3, hpDrain: 5 } },
    h0BU: { finishChance: 0.05 },
    h0BV: { slowHit: { moveMul: 0.75, atkMul: 0.80, dur: 5 } },
    h0BW: { armorBreak: { amt: 4, dur: 4 } },
    h0BX: { summon: { name: 'Волк', cd: 20, max: 2, hp: 340, dmgMin: 22, dmgMax: 28, atkType: 'normal', armorType: 'light', armor: 1, range: 90, atkCd: 1.0, moveSpeed: 300, r: 26 } },
    h0C0: { summon: { name: 'Кровавый волк', cd: 20, max: 2, hp: 620, dmgMin: 44, dmgMax: 54, atkType: 'normal', armorType: 'medium', armor: 2, range: 90, atkCd: 0.9, moveSpeed: 310, r: 28 } },
    h0C4: { aura: { kind: 'regen', val: 6, r: 450 } },
    h0C2: { aura: { kind: 'regen', val: 12, r: 450 } },
    h0C8: { poisonHit: { dps: 30, dur: 5, stackable: true } },
    h0C9: { cleaveProc: { p: 0.20, dmg: 30, r: 160 } },
    h0CC: { stormBolt: { cd: 6, dmg: 300, dur: 3.0, bossDur: 1.0, r: 500 } },
    // Undead
    h0CK: { lifesteal: 0.15 },
    h0CQ: { summon: { name: 'Скелет-лучник', cd: 18, max: 2, hp: 300, dmgMin: 30, dmgMax: 36, atkType: 'pierce', armorType: 'light', armor: 0, range: 420, atkCd: 1.0, moveSpeed: 260, r: 24 } },
    h0CS: { summon: { name: 'Огненный скелет', cd: 18, max: 2, hp: 460, dmgMin: 52, dmgMax: 64, atkType: 'magic', armorType: 'light', armor: 1, range: 420, atkCd: 1.0, moveSpeed: 260, r: 25 } },
    h0CV: { aura: { kind: 'heartstopper', pctMaxHp: 0.01, flatDps: 6, r: 350 } },
    h0CW: { poisonHit: { dps: 12, dur: 6 } },
    h0CY: { bonusArmor: 8, chillAttackers: true, lifesteal: 0.10, poisonHit: { dps: 16, dur: 6 }, aura: { kind: 'enemyDmgDown', val: 0.15, r: 220 } },
  };

  // Все 184 бойца в едином словаре (все 14 рас и Prophet).
  const FIGHTERS = {};
  for (const [id, f] of Object.entries(RAW.fighters)) {
    const loc = FIGHTER_LOC[id];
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
      skill: FIGHTER_SKILLS[id] || null,
      hasScriptedAbility: !!f.hasScriptedAbility,
    };
  }

  const RACES = RAW.races.map(r => Object.assign({}, r, {
    nameRu: r.id === 'mech' ? 'Механизмы' : r.nameRu,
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
    FIGHTER_SKILLS,
    PROPHET,
    PROPHET_CFG,
    MERCS,
    MERC_BY_ID,
    WAVES,
    ECONOMY,
  };
})();
if (typeof module !== 'undefined') module.exports = Balance;
