import { URDU_GRAMMAR_SKU, ENGLISH_GRAMMAR_SKU, ENGLISH_LITERATURE_SKU } from './bookletPolicy';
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
const editions: [string,number,number][] = [
  ["Biology", 133, 10],
  ["Chemistry", 117, 10],
  ["Computer Science", 116, 10],
  ["English", 135, 10],
  ["Mathematics", 205, 10],
  ["Pakistan Studies", 155, 10],
  ["Physics", 118, 10],
  ["Tarjuma tul Quran", 171, 10],
  ["Urdu", 137, 10],
  ["Biology", 184, 11],
  ["Chemistry", 231, 11],
  ["Computer Science", 112, 11],
  ["English", 172, 11],
  ["Islamiat", 117, 11],
  ["Mathematics", 182, 11],
  ["Physics", 203, 11],
  ["Tarjuma tul Quran", 108, 11],
  ["Urdu", 141, 11],
];
const all: [string, number, string, string, string, number][] = subjects.map(
  ([name,pages,group,color,description]) => [name,pages,group,color,description,9],
);
for (const [name,pages,grade] of editions) {
  const base = subjects.find(([subject]) => subject.toLowerCase() === name.toLowerCase());
  all.push([name,pages,base?.[2] || 'Social studies',base?.[3] || '#f7e5d7',
    grade === 10 ? 'FBISE · SSC-II · 2027' : 'FBISE · HSSC-I · 2027',grade]);
}
export const books = all.map(([name,pages,group,color,description,grade]) => {
  const sku = (grade === 9 ? '' : 'g' + grade + '-') + name.toLowerCase().replace(/ /g, '-');
  return {name,pages,group,color,description,grade,sku,
    title: 'Grade ' + grade + ' · ' + name,
    cover: new URL(`./${sku}.jpg`, import.meta.url).href};
});
books.push({
  sku: URDU_GRAMMAR_SKU, name: 'Urdu Grammar & Composition', pages: 37,
  group: 'Languages', color: '#f5ebd7', grade: 9,
  title: 'Grades 9 & 10 · Urdu Grammar & Composition (2027)',
  description: 'FBISE SSC-I & SSC-II · 2027 Annual Exams · Urdu Qawaid-o-Insha · Compiled by Muhammad Sohaib Ulfat. Separate purchase required for all students.',
  cover: new URL('./urdu-grammar-composition-2027.jpg', import.meta.url).href,
});
books.push({
  sku: ENGLISH_GRAMMAR_SKU, name: 'English Grammar & Composition', pages: 79,
  group: 'Languages', color: '#f5ebd7', grade: 9,
  title: 'Grades 9 & 10 · English Grammar & Composition (2027)',
  description: 'FBISE SSC-I & SSC-II · 2027 Annual Exams · Compiled by Muhammad Sohaib Ulfat. Separate purchase required for all students.',
  cover: new URL('./english-grammar-composition-2027.jpg', import.meta.url).href,
});
books.push({
  sku: ENGLISH_LITERATURE_SKU, name: 'English Literature Notes', pages: 100,
  group: 'Languages', color: '#e9e4f6', grade: 10,
  title: 'Grade 10 · English Literature Notes (2027)',
  description: 'FBISE SSC-II · 2027 Annual Exams · Comprehension, poems, essays and narrative writing · Compiled by Muhammad Sohaib Ulfat. Separate purchase required for all students.',
  cover: new URL('./g10-english-literature-2027.jpg', import.meta.url).href,
});
for (const [grade, subtitle] of [[9, 'Build the habit'], [10, 'Master the finish'], [11, 'Think deeper']] as const) {
  books.push({
    sku: 'g' + grade + '-toppers-study-notes-2027', name: 'Toppers’ Study Notes', pages: 18,
    group: 'Study guides', color: '#e0f2f1', grade,
    title: 'Grade ' + grade + ' · Toppers’ Study Notes (2027)',
    description: subtitle + ' · Study routines, exam tips and planners. Separate purchase required for all students.',
    cover: new URL(`./notes-${grade}.jpg`, import.meta.url).href,
  });
}
export type Book = (typeof books)[number];

