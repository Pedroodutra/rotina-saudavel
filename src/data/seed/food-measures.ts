import type { HouseholdMeasure, MeasureKind } from '../../domain/food-catalog';

/**
 * Medidas caseiras e peso por unidade, curados para este app (H16). São médias
 * aproximadas e aparecem como "aproximado". Chave = id TACO; o que não tiver
 * entrada usa o padrão do grupo (`GROUP_DEFAULTS`).
 */
export interface FoodMeasureSpec {
  defaultKind: MeasureKind;
  measures: HouseholdMeasure[];
  /** g por ml, só para líquidos (padrão 1). */
  gramsPerMl?: number;
}

// Valores escritos para este app: médias caseiras arredondadas, não copiadas de
// tabela publicada. Em alimento contado, a PRIMEIRA medida é a unidade.

function m(id: string, label: string, grams: number): HouseholdMeasure {
  return { id, label, grams, approximate: true };
}

/** Contado em unidade: "1 unidade ≈ N g", e mais medidas se houver. */
function unit(grams: number, ...extra: HouseholdMeasure[]): FoodMeasureSpec {
  return { defaultKind: 'unit', measures: [m('unidade', 'unidade', grams), ...extra] };
}

function grams(...measures: HouseholdMeasure[]): FoodMeasureSpec {
  return { defaultKind: 'g', measures };
}

/** Líquido em ml; o peso de cada medida já sai convertido pela densidade. */
function liquid(gramsPerMl: number, ...mlMeasures: Array<[id: string, label: string, ml: number]>): FoodMeasureSpec {
  return {
    defaultKind: 'ml',
    gramsPerMl,
    measures: mlMeasures.map(([id, label, ml]) => m(id, label, Math.round(ml * gramsPerMl))),
  };
}

const COPO_E_XICARA: Array<[string, string, number]> = [
  ['copo-americano', 'copo americano (190 ml)', 190],
  ['copo-grande', 'copo grande (300 ml)', 300],
  ['xicara', 'xícara de chá (240 ml)', 240],
];

const ARROZ = grams(
  m('colher-sopa', 'colher de sopa cheia', 25),
  m('escumadeira', 'escumadeira cheia', 90),
  m('xicara', 'xícara de chá', 160),
);

const FEIJAO = grams(m('concha', 'concha média', 100), m('colher-sopa', 'colher de sopa cheia', 20), m('xicara', 'xícara de chá', 170));

const CARNE = grams(m('fatia', 'fatia ou bife médio', 100), m('colher-sopa', 'colher de sopa cheia (picada ou moída)', 25));

const FRANGO_FILE = grams(m('file', 'filé médio', 110), m('fatia', 'fatia', 40), m('colher-sopa', 'colher de sopa cheia (desfiado)', 20));

const MACARRAO_CRU = grams(m('xicara', 'xícara de chá', 90));

const PAO_FORMA = unit(25, m('fatia', 'fatia', 25));

const QUEIJO_FATIA = grams(m('fatia', 'fatia média', 20), m('colher-sopa', 'colher de sopa (ralado)', 10));

export const FOOD_MEASURES: Readonly<Record<number, FoodMeasureSpec>> = {
  // Cereais
  1: ARROZ,
  3: ARROZ,
  5: ARROZ,
  7: grams(m('colher-sopa', 'colher de sopa', 15)),
  8: unit(5),
  13: unit(6),
  21: grams(m('xicara', 'xícara de chá', 30)),
  22: grams(m('xicara', 'xícara de chá', 30)),
  25: grams(m('xicara', 'xícara de chá', 30)),
  26: grams(m('xicara', 'xícara de chá', 30)),
  35: grams(m('colher-sopa', 'colher de sopa', 15), m('xicara', 'xícara de chá', 120)),
  37: grams(m('escumadeira', 'escumadeira', 110)),
  40: MACARRAO_CRU,
  41: MACARRAO_CRU,
  43: grams(m('colher-sopa', 'colher de sopa', 15)),
  48: PAO_FORMA,
  49: PAO_FORMA,
  50: PAO_FORMA,
  51: PAO_FORMA,
  52: PAO_FORMA,
  53: unit(50),
  54: unit(50),
  56: unit(70),
  58: unit(60),
  61: grams(m('xicara', 'xícara de chá', 12)),
  63: unit(10),

  // Frutas contadas (parte comestível)
  163: grams(m('colher-sopa', 'colher de sopa', 30)),
  164: grams(m('fatia', 'fatia média', 75)),
  175: unit(160),
  177: unit(60),
  178: unit(60),
  179: unit(100),
  180: unit(40),
  182: unit(65),
  186: unit(90),
  189: unit(110),
  194: unit(50),
  197: unit(150),
  200: unit(150),
  207: unit(75),
  208: unit(160),
  210: unit(140),
  212: unit(140),
  214: unit(140),
  216: unit(140),
  220: unit(70),
  221: unit(150),
  222: unit(140),
  225: grams(m('fatia', 'fatia média', 150)),
  226: unit(270, m('meia', 'meio mamão', 135)),
  228: unit(250),
  229: unit(300),
  231: unit(300),
  235: grams(m('fatia', 'fatia média', 200)),
  236: grams(m('fatia', 'fatia média', 90)),
  237: unit(130),
  238: unit(130),
  239: unit(12, m('xicara', 'xícara de chá', 150)),
  242: unit(130),
  243: unit(140),
  244: unit(90),
  251: unit(150),
  256: grams(m('cacho', 'cacho pequeno', 150), m('bago', 'bago', 8)),
  257: grams(m('cacho', 'cacho pequeno', 150), m('bago', 'bago', 8)),

  // Sucos de fruta
  188: liquid(1.04, ...COPO_E_XICARA),
  209: liquid(1.04, ...COPO_E_XICARA),
  211: liquid(1.04, ...COPO_E_XICARA),
  213: liquid(1.04, ...COPO_E_XICARA),
  215: liquid(1.04, ...COPO_E_XICARA),
  217: liquid(1.04, ...COPO_E_XICARA),
  218: liquid(1.03, ['colher-sopa', 'colher de sopa (15 ml)', 15], ...COPO_E_XICARA),
  219: liquid(1.03, ['colher-sopa', 'colher de sopa (15 ml)', 15], ...COPO_E_XICARA),
  234: liquid(1.1, ...COPO_E_XICARA),
  252: liquid(1.04, ...COPO_E_XICARA),
  258: liquid(1.1, ...COPO_E_XICARA),

  // Carnes
  ...Object.fromEntries(
    [
      326, 327, 328, 329, 335, 337, 342, 344, 346, 347, 349, 351, 353, 356, 358, 359, 361, 363, 368, 370, 371, 374,
      376, 377, 378, 381, 383, 384, 425, 429, 430, 432, 435,
    ].map((id) => [id, CARNE]),
  ),
  ...Object.fromEntries([392, 393, 403, 404, 406, 408, 409, 410].map((id) => [id, FRANGO_FILE])),
  340: unit(120),
  386: unit(80),
  389: unit(60),
  396: unit(90),
  398: unit(70),
  401: unit(110),
  411: unit(100),
  413: unit(80),
  415: unit(90),
  416: unit(80),
  417: unit(80),
  418: unit(60),
  419: unit(50),
  420: unit(50),
  421: unit(60),
  422: unit(50),
  423: unit(50),
  427: unit(120),
  428: unit(100),
  431: grams(m('pedaco', 'pedaço médio', 80)),
  323: grams(m('fatia', 'fatia', 15)),
  424: grams(m('fatia', 'fatia', 15)),
  438: grams(m('fatia', 'fatia', 15)),
  439: grams(m('fatia', 'fatia', 15)),
  443: grams(m('fatia', 'fatia', 5)),
  440: unit(90),
  442: unit(60),

  // Leite e derivados
  454: liquid(1.03, ...COPO_E_XICARA),
  455: liquid(1.06, ...COPO_E_XICARA),
  460: liquid(1.04, ['frasco', 'frasco (80 ml)', 80], ...COPO_E_XICARA),
  446: liquid(1.05, ...COPO_E_XICARA),
  447: grams(m('colher-sopa', 'colher de sopa', 15)),
  448: grams(m('pote', 'pote (170 g)', 170), m('colher-sopa', 'colher de sopa', 20)),
  449: grams(m('pote', 'pote (170 g)', 170), m('colher-sopa', 'colher de sopa', 20)),
  451: grams(m('pote', 'pote (170 g)', 170)),
  452: grams(m('pote', 'pote (170 g)', 170)),
  453: grams(m('colher-sopa', 'colher de sopa', 20)),
  456: grams(m('colher-sopa', 'colher de sopa', 10)),
  459: grams(m('colher-sopa', 'colher de sopa', 10)),
  461: QUEIJO_FATIA,
  462: QUEIJO_FATIA,
  463: QUEIJO_FATIA,
  464: grams(m('colher-sopa', 'colher de sopa (ralado)', 6)),
  465: QUEIJO_FATIA,
  466: unit(45),
  467: QUEIJO_FATIA,
  468: grams(m('colher-sopa', 'colher de sopa', 20)),
  469: grams(m('fatia', 'fatia média', 30), m('colher-sopa', 'colher de sopa', 15)),

  // Bebidas
  471: liquid(1, ['xicara-cafe', 'xícara de café (50 ml)', 50], ['xicara', 'xícara de chá (240 ml)', 240]),
  473: liquid(1.08, ...COPO_E_XICARA),

  // Ovos
  484: unit(110),
  485: unit(10),
  486: unit(30),
  487: unit(17),
  488: unit(50),
  489: unit(50),
  490: unit(55),

  // Leguminosas
  ...Object.fromEntries([561, 563, 565, 567, 569, 571, 573, 577].map((id) => [id, FEIJAO])),
  579: unit(20),
  580: unit(20),
  582: liquid(1.03, ...COPO_E_XICARA),
  584: grams(m('fatia', 'fatia média', 30)),
};

export const GROUP_DEFAULTS: Readonly<Record<string, FoodMeasureSpec>> = {
  'Cereais e derivados': grams(m('colher-sopa', 'colher de sopa', 20), m('escumadeira', 'escumadeira', 90)),
  'Verduras, hortaliças e derivados': grams(m('colher-sopa', 'colher de sopa', 20), m('xicara', 'xícara de chá', 80)),
  'Frutas e derivados': grams(m('colher-sopa', 'colher de sopa', 25), m('xicara', 'xícara de chá', 150)),
  'Gorduras e óleos': grams(m('colher-cha', 'colher de chá', 5), m('colher-sopa', 'colher de sopa', 13)),
  'Pescados e frutos do mar': grams(m('file', 'filé ou posta média', 120), m('colher-sopa', 'colher de sopa', 25)),
  'Carnes e derivados': grams(m('fatia', 'fatia ou pedaço médio', 100), m('colher-sopa', 'colher de sopa', 25)),
  'Leite e derivados': liquid(1.03, ...COPO_E_XICARA),
  'Bebidas (alcoólicas e não alcoólicas)': liquid(1, ['copo-americano', 'copo americano (190 ml)', 190], ['lata', 'lata (350 ml)', 350]),
  'Ovos e derivados': grams(m('colher-sopa', 'colher de sopa', 25)),
  'Produtos açucarados': grams(m('colher-cha', 'colher de chá', 5), m('colher-sopa', 'colher de sopa', 15)),
  Miscelâneas: grams(m('colher-cha', 'colher de chá', 5), m('colher-sopa', 'colher de sopa', 15)),
  'Outros alimentos industrializados': grams(m('colher-sopa', 'colher de sopa', 20), m('porcao', 'porção média', 100)),
  'Alimentos preparados': grams(m('colher-sopa', 'colher de sopa', 25), m('concha', 'concha média', 130)),
  'Leguminosas e derivados': grams(m('colher-sopa', 'colher de sopa', 20), m('concha', 'concha média', 100)),
  'Nozes e sementes': grams(m('colher-sopa', 'colher de sopa', 10), m('unidade', 'unidade', 4)),
};
