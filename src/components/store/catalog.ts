const subjects = [
  [
    'Physics',
    124,
    'Sciences',
    '#dcecf7',
    'Mechanics, energy, matter and magnetism',
  ],
  [
    'Chemistry',
    154,
    'Sciences',
    '#d4eee6',
    'Atoms, reactions, energetics and organic chemistry',
  ],
  [
    'Biology',
    153,
    'Sciences',
    '#e6eed7',
    'Cells, botany, genetics and evolution',
  ],
  [
    'Computer Science',
    139,
    'Sciences',
    '#e5e3f8',
    'Systems, algorithms, web design, data and AI',
  ],
  [
    'English',
    136,
    'Languages',
    '#f7e5d7',
    'Reading, poetry, grammar and writing',
  ],
  [
    'Urdu',
    128,
    'Languages',
    '#f5dfdf',
    'Urdu compulsory · National Curriculum 2022–23',
  ],
  [
    'Islamiat',
    119,
    'Islamic studies',
    '#e2ede9',
    'Grade 9 edition · Combined IX and X syllabus',
  ],
  [
    'Tarjuma Tul Quran',
    172,
    'Islamic studies',
    '#f6ebcf',
    'Translation and understanding · SSC-I',
  ],
  ['Mathematics', 159, 'Sciences', '#dbeafe', '2026 edition · 1,176 MCQs and five practice papers'],
] as const;
export const books = subjects.map(
  ([name, pages, group, color, description]) => {
    const sku = name.toLowerCase().replace(/ /g, '-');
    return {
      name,
      pages,
      group,
      color,
      description,
      sku,
      cover: new URL(`./${sku}.jpg`, import.meta.url).href,
    };
  },
);
export type Book = (typeof books)[number];
