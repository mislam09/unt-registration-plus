import type { campusNames } from '../../shared/public'

// Only codes the public UNT sources in docs/extension.md list. Leave any other code unverified.
export const campusBuildings: Readonly<Record<(typeof campusNames)[number], readonly string[]>> = {
  Denton: [
    'ADMN',
    'ART',
    'ARTF',
    'ATH1',
    'AUDB',
    'BAIN',
    'BLB',
    'BRUC',
    'BSWH',
    'CHAP',
    'CHCP',
    'CHEM',
    'CHIL',
    'CHNT',
    'CLAR',
    'COL',
    'CRUM',
    'CURY',
    'DATH',
    'EAGL',
    'ENV',
    'ESG',
    'ESSC',
    'FDHS',
    'GAB',
    'GATE',
    'GLC',
    'HKRY',
    'HNRS',
    'HSPG',
    'INFO',
    'JGH',
    'KERR',
    'LANG',
    'LGNS',
    'LIBR',
    'LIFE',
    'MAPL',
    'MARQ',
    'MATT',
    'MCON',
    'MGYM',
    'MHA',
    'MOZA',
    'MPN',
    'MPS',
    'MUPM',
    'MUSA',
    'MUSI',
    'PAC',
    'PACX',
    'PEB',
    'PHYS',
    'POLI',
    'RECS',
    'RLNS',
    'RMOF',
    'RTFP',
    'SAGE',
    'SFE',
    'SORA',
    'SORB',
    'SORC',
    'SORD',
    'SORE',
    'SORF',
    'SORG',
    'SPHS',
    'SRB',
    'SRST',
    'SSB',
    'SYMR',
    'TH',
    'TRAD',
    'UCPG',
    'UU',
    'WCTR',
    'WEST',
    'WGHT',
    'WH',
    'WSC1',
    'WSC2',
  ],
  'Discovery Park': ['DPGC', 'DPZO', 'NTDP', 'NTRP', 'RPAN', 'RPFP', 'RPGD', 'RPIB', 'RPIP'],
  Frisco: ['FRLD'],
  'Inspire Park': ['FRIP'],
}

export const buildingCampus: ReadonlyMap<string, string> = new Map(
  Object.entries(campusBuildings).flatMap(([campus, codes]) =>
    codes.map((code) => [code, campus] as const),
  ),
)

/** The names of the two buildings at Frisco, whose rooms the grid gives in words as well as by code. */
export const namedBuildings: Readonly<Record<string, (typeof campusNames)[number]>> = {
  'FRISCO LANDING': 'Frisco',
  'FRISCO INSPIRE PARK': 'Inspire Park',
}

/**
 * A room such as "GAB 105 / Frisco Landing 150", with the codes of buildings in capitals as on signs. The
 * grid has some of them as "Gab 105", at times beside "GAB 105".
 */
export const roomName = (room: string) =>
  room
    .split(' / ')
    .map((one) => one.replace(/^\S+(?= \S+$)/, (building) => building.toUpperCase()))
    .join(' / ')

/** The campus of a room such as "GAB 105" or "Frisco Landing 150", if its building tells it. */
export function campusOf(room: string) {
  const text = room.toUpperCase()
  const name = Object.keys(namedBuildings).find((name) => text.startsWith(name + ' '))
  return name ? namedBuildings[name] : buildingCampus.get(text.split(/\s+/)[0])
}
