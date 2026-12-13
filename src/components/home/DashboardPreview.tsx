import React, { useState, useEffect } from 'react';
import {
  Clock,
  Play,
  Pause,
  RotateCcw,
  Check,
  X,
  Video,
  ArrowRight,
  BookOpen,
  Download,
} from 'lucide-react';

export type BoardId = 'fbise' | 'punjab' | 'sindh' | 'kpk' | 'balochistan' | 'olevel' | 'alevel' | 'ielts';
export type PreviewTab = 'dashboard' | 'notes' | 'timetable' | 'announcements' | 'sage' | 'attendance';

interface DashboardClassData {
  boardId: BoardId;
  boardName: string;
  grade: string;
  gradeLabel: string;
  studentName: string;
  stream: string;
  nextSubject: string;
  teacher: string;
  time: string;
  topic: string;
  recentNoteTitle: string;
  recentNoteSubject: string;
  recentNoteSubtitle: string;
  streak: number;
  classesLeft: number;
  classesTotal: number;
  attendedClasses: number;
  icon: string;
  sageQuestion?: string;
  sageAnswer?: string;
}

// ── Academic Demo Profiles ──
const CLASS_DASHBOARD_DATA: Record<string, DashboardClassData> = {
  // ── FBISE Classes ──
  'fbise-9': {
    boardId: 'fbise',
    boardName: 'FBISE',
    grade: '9',
    gradeLabel: 'Class 9th',
    studentName: 'Danyal Ahmed',
    stream: 'Computer Science',
    nextSubject: 'Physics',
    teacher: 'Instructor Bilal (Physics)',
    time: '4:00 PM',
    topic: "Unit 3: Dynamics & Newton's Laws of Motion",
    recentNoteTitle: 'Unit 3 — Dynamics & Momentum Derivations',
    recentNoteSubject: 'Physics',
    recentNoteSubtitle: 'Comprehensive SLO Solutions & Solved Numericals',
    streak: 6,
    classesLeft: 38,
    classesTotal: 48,
    attendedClasses: 10,
    icon: '⚡',
  },
  'fbise-10': {
    boardId: 'fbise',
    boardName: 'FBISE',
    grade: '10',
    gradeLabel: 'Class 10th',
    studentName: 'Zainab Malik',
    stream: 'Biology',
    nextSubject: 'Chemistry',
    teacher: 'Instructor Maria (Chemistry)',
    time: '5:00 PM',
    topic: 'Ch 10: Chemical Equilibrium & Reversible Systems',
    recentNoteTitle: 'Chapter 10 — Law of Mass Action Vault',
    recentNoteSubject: 'Chemistry',
    recentNoteSubtitle: 'FBISE SLOs Revision Guide & Key Equilibrium Solutions',
    streak: 9,
    classesLeft: 32,
    classesTotal: 48,
    attendedClasses: 16,
    icon: '🧪',
  },
  'fbise-11': {
    boardId: 'fbise',
    boardName: 'FBISE',
    grade: '11',
    gradeLabel: 'Class 11th',
    studentName: 'Hamza Sheikh',
    stream: 'Pre-Engineering (HSSC-I)',
    nextSubject: 'Mathematics',
    teacher: 'Instructor Asim (Mathematics)',
    time: '4:30 PM',
    topic: 'Ch 4: Quadratic Equations & Roots Theory',
    recentNoteTitle: 'Matrices & Determinants Comprehensive Vault',
    recentNoteSubject: 'Mathematics',
    recentNoteSubtitle: "Higher Order Cramer's Rule & Inverse Proofs",
    streak: 12,
    classesLeft: 24,
    classesTotal: 48,
    attendedClasses: 24,
    icon: '📐',
  },
  'fbise-12': {
    boardId: 'fbise',
    boardName: 'FBISE',
    grade: '12',
    gradeLabel: 'Class 12th',
    studentName: 'Amina Tariq',
    stream: 'Pre-Medical (HSSC-II)',
    nextSubject: 'Biology',
    teacher: 'Instructor Farah (Biology)',
    time: '6:00 PM',
    topic: 'Ch 16: Support & Movement in Humans',
    recentNoteTitle: 'Ch 16 — Skeletal Anatomy Diagram Set',
    recentNoteSubject: 'Biology',
    recentNoteSubtitle: 'High-Yield Board Exam Long Questions & Schematics',
    streak: 14,
    classesLeft: 18,
    classesTotal: 48,
    attendedClasses: 30,
    icon: '🧬',
  },

  // ── Punjab Board Classes ──
  'punjab-9': {
    boardId: 'punjab',
    boardName: 'Punjab Board',
    grade: '9',
    gradeLabel: 'Class 9th',
    studentName: 'Haris Khan',
    stream: 'Science (Biology)',
    nextSubject: 'Physics',
    teacher: 'Instructor Tariq (Physics)',
    time: '4:00 PM',
    topic: 'Unit 2: Kinematics & Equations of Motion',
    recentNoteTitle: 'Derivation of 3 Equations of Motion',
    recentNoteSubject: 'Physics',
    recentNoteSubtitle: 'Punjab Curriculum & Textbook Board (PCTB) Solved Numericals',
    streak: 7,
    classesLeft: 36,
    classesTotal: 48,
    attendedClasses: 12,
    icon: '⚡',
  },
  'punjab-10': {
    boardId: 'punjab',
    boardName: 'Punjab Board',
    grade: '10',
    gradeLabel: 'Class 10th',
    studentName: 'Noor Fatima',
    stream: 'Science (Computer)',
    nextSubject: 'Mathematics',
    teacher: 'Instructor Naeem (Mathematics)',
    time: '5:00 PM',
    topic: 'Unit 1: Quadratic Equations & Solution by Factoring',
    recentNoteTitle: 'Unit 1 — Quadratic Equations Vault',
    recentNoteSubject: 'Mathematics',
    recentNoteSubtitle: 'Punjab Board Past Paper Long Questions & Model Tests',
    streak: 10,
    classesLeft: 30,
    classesTotal: 48,
    attendedClasses: 18,
    icon: '📐',
  },
  'punjab-11': {
    boardId: 'punjab',
    boardName: 'Punjab Board',
    grade: '11',
    gradeLabel: 'Class 11th',
    studentName: 'Saad Malik',
    stream: 'Pre-Engineering (Part-I)',
    nextSubject: 'Chemistry',
    teacher: 'Instructor Maria (Chemistry)',
    time: '4:30 PM',
    topic: 'Chapter 1: Stoichiometry & Limiting Reactant',
    recentNoteTitle: 'Stoichiometry & Yield Formulas',
    recentNoteSubject: 'Chemistry',
    recentNoteSubtitle: 'PCTB Board Exam Numerical Bank & Solutions',
    streak: 11,
    classesLeft: 22,
    classesTotal: 48,
    attendedClasses: 26,
    icon: '🧪',
  },
  'punjab-12': {
    boardId: 'punjab',
    boardName: 'Punjab Board',
    grade: '12',
    gradeLabel: 'Class 12th',
    studentName: 'Iqra Bibi',
    stream: 'Pre-Medical (Part-II)',
    nextSubject: 'Biology',
    teacher: 'Instructor Farah (Biology)',
    time: '6:00 PM',
    topic: 'Chapter 15: Homeostasis & Osmoregulation',
    recentNoteTitle: 'Nephron Structure & Counter-Current Mechanism',
    recentNoteSubject: 'Biology',
    recentNoteSubtitle: 'Punjab Intermediate Board High-Yield Diagrams',
    streak: 15,
    classesLeft: 16,
    classesTotal: 48,
    attendedClasses: 32,
    icon: '🧬',
  },

  // ── Sindh Board Classes ──
  'sindh-9': {
    boardId: 'sindh',
    boardName: 'Sindh Board',
    grade: '9',
    gradeLabel: 'Class 9th',
    studentName: 'Mustafa Raza',
    stream: 'Science (Bio)',
    nextSubject: 'Biology',
    teacher: 'Instructor Tariq (Biology)',
    time: '4:00 PM',
    topic: 'Ch 2: Solving a Biological Problem',
    recentNoteTitle: 'Cellular Hierarchy & Organ Systems',
    recentNoteSubject: 'Biology',
    recentNoteSubtitle: 'Sindh Textbook Board (STBB) Aligned Notes',
    streak: 5,
    classesLeft: 40,
    classesTotal: 48,
    attendedClasses: 8,
    icon: '🔬',
  },
  'sindh-10': {
    boardId: 'sindh',
    boardName: 'Sindh Board',
    grade: '10',
    gradeLabel: 'Class 10th',
    studentName: 'Aleeza Shah',
    stream: 'Science (CS)',
    nextSubject: 'Computer Science',
    teacher: 'Instructor Kamran (CS)',
    time: '5:00 PM',
    topic: 'Ch 3: Control Structures & Loops',
    recentNoteTitle: 'C++ & Python Syntax Quick Reference',
    recentNoteSubject: 'Computer Science',
    recentNoteSubtitle: 'Sindh Board Past Paper Algorithms & Flowcharts',
    streak: 8,
    classesLeft: 34,
    classesTotal: 48,
    attendedClasses: 14,
    icon: '💻',
  },
  'sindh-11': {
    boardId: 'sindh',
    boardName: 'Sindh Board',
    grade: '11',
    gradeLabel: 'Class 11th',
    studentName: 'Farhan Ali',
    stream: 'Pre-Engineering (XI)',
    nextSubject: 'Physics',
    teacher: 'Instructor Rashid (Physics)',
    time: '4:30 PM',
    topic: 'Ch 3: Motion in Two Dimensions & Projectiles',
    recentNoteTitle: 'Vectors & Projectile Trajectory Formulas',
    recentNoteSubject: 'Physics',
    recentNoteSubtitle: 'Sindh Intermediate Board Short & Long Notes',
    streak: 11,
    classesLeft: 26,
    classesTotal: 48,
    attendedClasses: 22,
    icon: '🚀',
  },
  'sindh-12': {
    boardId: 'sindh',
    boardName: 'Sindh Board',
    grade: '12',
    gradeLabel: 'Class 12th',
    studentName: 'Mariam Siddiqui',
    stream: 'Pre-Medical (XII)',
    nextSubject: 'Chemistry',
    teacher: 'Instructor Shahida (Chemistry)',
    time: '6:00 PM',
    topic: 'Ch 7: Alkyl Halides & Elimination Reactions',
    recentNoteTitle: 'Organic Reaction Mechanisms & Charts',
    recentNoteSubject: 'Chemistry',
    recentNoteSubtitle: 'Comprehensive BIEK Karachi Model Solutions',
    streak: 15,
    classesLeft: 16,
    classesTotal: 48,
    attendedClasses: 32,
    icon: '🧪',
  },

  // ── KPK Board Classes ──
  'kpk-9': {
    boardId: 'kpk',
    boardName: 'KPK Board',
    grade: '9',
    gradeLabel: 'Class 9th',
    studentName: 'Adnan Khattak',
    stream: 'Science (Bio/CS)',
    nextSubject: 'Physics',
    teacher: 'Instructor Farooq (Physics)',
    time: '4:15 PM',
    topic: 'Ch 2: Kinematics & Linear Motion Equations',
    recentNoteTitle: 'Scalar & Vector Derivations — Unit 2',
    recentNoteSubject: 'Physics',
    recentNoteSubtitle: 'BISE Peshawar SLOs Solved Numericals',
    streak: 6,
    classesLeft: 38,
    classesTotal: 48,
    attendedClasses: 10,
    icon: '⚡',
  },
  'kpk-10': {
    boardId: 'kpk',
    boardName: 'KPK Board',
    grade: '10',
    gradeLabel: 'Class 10th',
    studentName: 'Kashif Afridi',
    stream: 'Computer Science',
    nextSubject: 'Mathematics',
    teacher: 'Instructor Zahid (Mathematics)',
    time: '5:15 PM',
    topic: 'Ch 4: Partial Fractions & Factorization',
    recentNoteTitle: 'Chapter 4 — Comprehensive Problem Bank',
    recentNoteSubject: 'Mathematics',
    recentNoteSubtitle: 'KPK Textbook Board (KPTBB) Key Notes',
    streak: 10,
    classesLeft: 30,
    classesTotal: 48,
    attendedClasses: 18,
    icon: '📐',
  },
  'kpk-11': {
    boardId: 'kpk',
    boardName: 'KPK Board',
    grade: '11',
    gradeLabel: 'Class 11th',
    studentName: 'Zoya Gul',
    stream: 'Pre-Medical (Part I)',
    nextSubject: 'Biology',
    teacher: 'Instructor Saba (Biology)',
    time: '4:45 PM',
    topic: 'Ch 5: Acellular & Cellular Microbes',
    recentNoteTitle: 'Enzymes Kinetics & Biomolecules Atlas',
    recentNoteSubject: 'Biology',
    recentNoteSubtitle: 'KPK Intermediate Board Past Paper Diagrams',
    streak: 14,
    classesLeft: 20,
    classesTotal: 48,
    attendedClasses: 28,
    icon: '🧬',
  },
  'kpk-12': {
    boardId: 'kpk',
    boardName: 'KPK Board',
    grade: '12',
    gradeLabel: 'Class 12th',
    studentName: 'Bilal Yousaf',
    stream: 'Pre-Engineering (Part II)',
    nextSubject: 'Chemistry',
    teacher: 'Instructor Junaid (Chemistry)',
    time: '6:15 PM',
    topic: 'Ch 15: Transition Elements & Coordination Compounds',
    recentNoteTitle: 'Coordination Chemistry & IUPAC Nomenclature',
    recentNoteSubject: 'Chemistry',
    recentNoteSubtitle: 'BISE Mardan & Peshawar 5-Year Past Papers',
    streak: 17,
    classesLeft: 12,
    classesTotal: 48,
    attendedClasses: 36,
    icon: '🧪',
  },

  // ── Balochistan Board (BISE Balochistan) ──
  'balochistan-9': {
    boardId: 'balochistan',
    boardName: 'Balochistan Board',
    grade: '9',
    gradeLabel: 'Class 9th',
    studentName: 'Sarmad Baloch',
    stream: 'Science (Biology)',
    nextSubject: 'Physics',
    teacher: 'Instructor Farooq (Physics)',
    time: '4:30 PM',
    topic: 'Ch 3: Dynamics — Newton’s Laws & Momentum',
    recentNoteTitle: 'Laws of Motion & Friction — Unit 3',
    recentNoteSubject: 'Physics',
    recentNoteSubtitle: 'BISE Quetta Solved Numericals & Key Diagrams',
    streak: 8,
    classesLeft: 36,
    classesTotal: 48,
    attendedClasses: 12,
    icon: '⚡',
  },
  'balochistan-10': {
    boardId: 'balochistan',
    boardName: 'Balochistan Board',
    grade: '10',
    gradeLabel: 'Class 10th',
    studentName: 'Mahira Mengal',
    stream: 'Science (Computer Science)',
    nextSubject: 'Mathematics',
    teacher: 'Instructor Zahid (Mathematics)',
    time: '5:30 PM',
    topic: 'Ch 1: Quadratic Equations & Completing the Square',
    recentNoteTitle: 'Quadratic Formula & Word Problems Pack',
    recentNoteSubject: 'Mathematics',
    recentNoteSubtitle: 'Balochistan Textbook Board Solved Exercises',
    streak: 11,
    classesLeft: 28,
    classesTotal: 48,
    attendedClasses: 20,
    icon: '📐',
  },
  'balochistan-11': {
    boardId: 'balochistan',
    boardName: 'Balochistan Board',
    grade: '11',
    gradeLabel: 'Class 11th',
    studentName: 'Daniyal Kakar',
    stream: 'Pre-Medical (HSSC-I)',
    nextSubject: 'Biology',
    teacher: 'Instructor Saba (Biology)',
    time: '5:00 PM',
    topic: 'Ch 4: Cell Structure, Organelles & Microscopy',
    recentNoteTitle: 'Eukaryotic Organelles & Bioenergetics Notes',
    recentNoteSubject: 'Biology',
    recentNoteSubtitle: 'BISE Balochistan HSSC-I Past Paper Solutions',
    streak: 13,
    classesLeft: 22,
    classesTotal: 48,
    attendedClasses: 26,
    icon: '🧬',
  },
  'balochistan-12': {
    boardId: 'balochistan',
    boardName: 'Balochistan Board',
    grade: '12',
    gradeLabel: 'Class 12th',
    studentName: 'Nadia Bugti',
    stream: 'Pre-Engineering (HSSC-II)',
    nextSubject: 'Chemistry',
    teacher: 'Instructor Junaid (Chemistry)',
    time: '6:30 PM',
    topic: 'Ch 16: Hydrocarbons & Organic Reaction Mechanisms',
    recentNoteTitle: 'Alkanes, Alkenes & Aromatic Conversions Guide',
    recentNoteSubject: 'Chemistry',
    recentNoteSubtitle: 'BISE Balochistan HSSC-II 5-Year Past Papers',
    streak: 16,
    classesLeft: 14,
    classesTotal: 48,
    attendedClasses: 34,
    icon: '🧪',
  },

  // ── Cambridge O Levels ──
  'olevel-9': {
    boardId: 'olevel',
    boardName: 'Cambridge O Levels',
    grade: '9',
    gradeLabel: 'O1',
    studentName: 'Rayan Khan',
    stream: 'Cambridge O Levels Science',
    nextSubject: 'Chemistry (5070)',
    teacher: 'Instructor Aiman (Cambridge Chemistry)',
    time: '4:00 PM',
    topic: 'States of Matter, Kinetic Theory & Diffusion Rates',
    recentNoteTitle: 'CIE Chemistry Definitions & Experimental Setups',
    recentNoteSubject: 'Chemistry (5070)',
    recentNoteSubtitle: 'Paper 1 & Paper 2 High-Yield Quick Revision',
    streak: 7,
    classesLeft: 36,
    classesTotal: 44,
    attendedClasses: 8,
    icon: '🧪',
  },
  'olevel-10': {
    boardId: 'olevel',
    boardName: 'Cambridge O Levels',
    grade: '10',
    gradeLabel: 'O2',
    studentName: 'Ibrahim Qasim',
    stream: 'Cambridge O Levels',
    nextSubject: 'Mathematics D (4024)',
    teacher: 'Instructor Javaid (Cambridge Mathematics)',
    time: '5:00 PM',
    topic: 'Vectors, Transformations & Matrices',
    recentNoteTitle: 'Paper 2 Coordinate Geometry & Trigonometry Notes',
    recentNoteSubject: 'Mathematics D (4024)',
    recentNoteSubtitle: 'Solved 10-Year Past Paper Topical Questions',
    streak: 12,
    classesLeft: 28,
    classesTotal: 44,
    attendedClasses: 16,
    icon: '📐',
  },
  'olevel-11': {
    boardId: 'olevel',
    boardName: 'Cambridge O Levels',
    grade: '11',
    gradeLabel: 'O3',
    studentName: 'Eman Tariq',
    stream: 'Cambridge O Levels (CS & Science)',
    nextSubject: 'Computer Science (2210)',
    teacher: 'Instructor Noman (Cambridge CS)',
    time: '6:00 PM',
    topic: 'Paper 2: Algorithms, Pseudocode & Logic Gates',
    recentNoteTitle: 'P2 Standard Algorithms & Trace Tables Blueprint',
    recentNoteSubject: 'Computer Science (2210)',
    recentNoteSubtitle: 'Full Syllabus Syntax Cheatsheet & Past Papers',
    streak: 16,
    classesLeft: 16,
    classesTotal: 44,
    attendedClasses: 28,
    icon: '💻',
  },

  // ── Cambridge A Levels ──
  'alevel-11': {
    boardId: 'alevel',
    boardName: 'Cambridge A Levels',
    grade: '11',
    gradeLabel: 'AS Level',
    studentName: 'Daniyal Malik',
    stream: 'Cambridge A Levels (Pre-Engineering)',
    nextSubject: 'Mathematics (9709)',
    teacher: 'Instructor Usman (Cambridge Pure Math)',
    time: '5:30 PM',
    topic: 'Paper 1: Pure Mathematics 1 — Integration & Calculus',
    recentNoteTitle: 'P1 Pure Mathematics Formula Sheet & Proofs',
    recentNoteSubject: 'Mathematics (9709)',
    recentNoteSubtitle: 'CIE Past Paper Variant 12 Worked Solutions',
    streak: 14,
    classesLeft: 22,
    classesTotal: 40,
    attendedClasses: 18,
    icon: '📐',
  },
  'alevel-12': {
    boardId: 'alevel',
    boardName: 'Cambridge A Levels',
    grade: '12',
    gradeLabel: 'A2 Level',
    studentName: 'Mahnoor Shah',
    stream: 'Cambridge A Levels (Pre-Medical)',
    nextSubject: 'Physics (9702)',
    teacher: 'Instructor Shahbaz (Cambridge Physics)',
    time: '6:30 PM',
    topic: 'Paper 4: A2 Structured Questions — Gravitational Fields',
    recentNoteTitle: 'P4 Physics Derivations & Topical Bank',
    recentNoteSubject: 'Physics (9702)',
    recentNoteSubtitle: 'May/June Past Papers Marking Schemes & SLOs',
    streak: 21,
    classesLeft: 14,
    classesTotal: 40,
    attendedClasses: 26,
    icon: '⚡',
  },

  // ── IELTS Preparation ──
  'ielts-10': {
    boardId: 'ielts',
    boardName: 'IELTS Academic',
    grade: '10',
    gradeLabel: 'Academic',
    studentName: 'Zainab Khan',
    stream: 'IELTS Academic (Band 7.5+ Target)',
    nextSubject: 'IELTS Academic Writing Task 2',
    teacher: 'Instructor Farhan (IELTS Writing Lead)',
    time: '8:00 PM',
    topic: 'Opinion & Discussion Essay Structures',
    recentNoteTitle: 'Band 9 Sample Essays & Cohesion Connectors',
    recentNoteSubject: 'IELTS Writing',
    recentNoteSubtitle: 'Comprehensive Task 1 & Task 2 Templates',
    streak: 18,
    classesLeft: 10,
    classesTotal: 36,
    attendedClasses: 26,
    icon: '🎯',
  },
  'ielts-12': {
    boardId: 'ielts',
    boardName: 'IELTS General Training',
    grade: '12',
    gradeLabel: 'General Training',
    studentName: 'Usman Farooq',
    stream: 'IELTS General Training',
    nextSubject: 'IELTS Speaking Masterclass',
    teacher: 'Instructor Sarah (IELTS Academic)',
    time: '7:30 PM',
    topic: 'Part 2 Cue Card Fluency & Idiomatic Lexicon',
    recentNoteTitle: 'Top 50 High-Frequency Speaking Cue Cards',
    recentNoteSubject: 'IELTS Speaking',
    recentNoteSubtitle: 'Pronunciation & Fluency Score Booster',
    streak: 14,
    classesLeft: 12,
    classesTotal: 36,
    attendedClasses: 24,
    icon: '🎙️',
  },
};

const PREVIEW_BOARDS: { id: BoardId; shortLabel: string }[] = [
  { id: 'fbise', shortLabel: 'FBISE' },
  { id: 'punjab', shortLabel: 'Punjab' },
  { id: 'sindh', shortLabel: 'Sindh' },
  { id: 'kpk', shortLabel: 'KPK' },
  { id: 'balochistan', shortLabel: 'Balochistan' },
  { id: 'olevel', shortLabel: 'O Levels' },
  { id: 'alevel', shortLabel: 'A Levels' },
  { id: 'ielts', shortLabel: 'IELTS' },
];

const DashboardPreview: React.FC = () => {
  const [activeBoard, setActiveBoard] = useState<BoardId>('alevel');
  const [activeGrade, setActiveGrade] = useState<string>('11');
  const [previewTeacherVote, setPreviewTeacherVote] = useState<'present' | 'absent' | null>(null);

  // Focus Timer state
  const [timerSeconds, setTimerSeconds] = useState<number>(25 * 60);
  const [isTimerRunning, setIsTimerRunning] = useState<boolean>(false);

  // Modals
  const [showLiveModal, setShowLiveModal] = useState<boolean>(false);
  const [showNoteModal, setShowNoteModal] = useState<boolean>(false);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [sampleError, setSampleError] = useState(false);

  const downloadSample = async () => {
    if (sampleBusy) return;
    setSampleBusy(true);
    setSampleError(false);
    try {
      // The demo file is public and contains no student information or actual vault materials.
      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF();
      pdf.setProperties({ title: 'Scholario Sample Study Note: Newton’s Second Law', author: 'Scholario' });
      pdf.setFillColor(242, 194, 48);
      pdf.rect(18, 16, 174, 2, 'F');
      pdf.setTextColor(30, 30, 32);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(12);
      pdf.text('SCHOLARIO  /  SAMPLE STUDY NOTE', 18, 29);
      pdf.setFontSize(24);
      pdf.text("Newton's second law", 18, 46);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(11);
      pdf.text('Grade 9 Physics  |  Public Note Vault preview', 18, 55);
      const sections = [
        ['The idea', 'The net force on an object equals its mass times its acceleration: F = m x a. The direction of acceleration is the same as the direction of the net force.'],
        ['Worked example', 'A 2 kg cart accelerates at 4 m/s². Its net force is 2 x 4 = 8 N. If the cart accelerates to the right, the net force also points right.'],
        ['Try it yourself', 'A 3 kg cart has a net force of 12 N to the left. What is its acceleration?'],
        ['Check your answer', 'a = F / m = 12 / 3 = 4 m/s² to the left. Always include a direction and the correct unit.'],
      ];
      let y = 75;
      for (const [title, body] of sections) {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(13);
        pdf.text(title, 18, y);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(11);
        const lines: string[] = pdf.splitTextToSize(body, 174);
        pdf.text(lines, 18, y + 7);
        y += 15 + lines.length * 5;
      }
      pdf.setTextColor(102, 102, 102);
      pdf.setFontSize(10);
      pdf.text('Sample only. Browse Scholario for the student portal.', 18, 278);
      pdf.save('scholario-physics-sample.pdf');
    } catch {
      setSampleError(true);
    } finally {
      setSampleBusy(false);
    }
  };

  useEffect(() => {
    let timer: NodeJS.Timeout | null = null;
    if (isTimerRunning) {
      timer = setInterval(() => {
        setTimerSeconds((prev) => {
          if (prev <= 1) {
            setIsTimerRunning(false);
            return 25 * 60;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isTimerRunning]);

  const toggleTimer = () => {
    setIsTimerRunning((prev) => !prev);
  };

  const resetTimer = () => {
    setIsTimerRunning(false);
    setTimerSeconds(25 * 60);
  };

  const timerMinutes = String(Math.floor(timerSeconds / 60)).padStart(2, '0');
  const timerSecs = String(timerSeconds % 60).padStart(2, '0');

  const handleBoardChange = (newBoard: BoardId) => {
    setActiveBoard(newBoard);
    setPreviewTeacherVote(null);
    if (newBoard === 'alevel') {
      if (activeGrade !== '11' && activeGrade !== '12') setActiveGrade('11');
    } else if (newBoard === 'olevel') {
      if (activeGrade !== '9' && activeGrade !== '10' && activeGrade !== '11') setActiveGrade('10');
    } else if (newBoard === 'ielts') {
      if (activeGrade !== '10' && activeGrade !== '12') setActiveGrade('10');
    } else {
      if (!['9', '10', '11', '12'].includes(activeGrade)) setActiveGrade('10');
    }
  };

  // Grade options based on current board
  const getAvailableGrades = () => {
    switch (activeBoard) {
      case 'alevel':
        return [
          { id: '11', label: 'AS' },
          { id: '12', label: 'A2' },
        ];
      case 'olevel':
        return [
          { id: '9', label: 'O1' },
          { id: '10', label: 'O2' },
          { id: '11', label: 'O3' },
        ];
      case 'ielts':
        return [
          { id: '10', label: 'Academic' },
          { id: '12', label: 'General' },
        ];
      case 'fbise':
      case 'punjab':
      case 'sindh':
      case 'kpk':
      case 'balochistan':
      default:
        return [
          { id: '9', label: '9th' },
          { id: '10', label: '10th' },
          { id: '11', label: '11th' },
          { id: '12', label: '12th' },
        ];
    }
  };

  const selectedKey = `${activeBoard}-${activeGrade}`;
  const data = CLASS_DASHBOARD_DATA[selectedKey] || CLASS_DASHBOARD_DATA['alevel-11'] || CLASS_DASHBOARD_DATA['fbise-10'];

  // Clean teacher name: drops instructor parentheses part like "(Cambridge Pure Math)"
  const cleanTeacherName = data.teacher.replace(/\s*\(.*?\)/, '').trim();

  // Shortened clean program line
  const getShortProgramLine = (d: DashboardClassData): string => {
    if (d.boardId === 'alevel') {
      const level = d.grade === '11' ? 'AS' : 'A2';
      return `Cambridge A Levels · ${level} · Pre-Engineering`;
    }
    if (d.boardId === 'olevel') {
      return `Cambridge O Levels · ${d.gradeLabel} · Science`;
    }
    if (d.boardId === 'ielts') {
      return `IELTS · ${d.gradeLabel} · Preparation`;
    }
    const cleanStream = d.stream.replace(/\(.*?\)/, '').trim();
    return `${d.boardName} · ${d.gradeLabel} · ${cleanStream}`;
  };

  return (
    <div className="w-full flex justify-center">
      {/* ─── Device-Style Frame (Radius ~32px, Soft Shadow, No Horizontal Scroll) ─── */}
      <div
        data-preview-surface="dashboard"
        className="relative w-full max-w-[540px] sm:max-w-[640px] lg:max-w-[520px] rounded-[32px] border border-black/[0.08] bg-[#F8F8F6] shadow-[0_20px_50px_rgba(0,0,0,0.12)] overflow-hidden transition-all duration-300"
        style={{ fontFamily: 'Plus Jakarta Sans, sans-serif' }}
      >
        {/* ── 1. Tab Row & Segmented Grade Toggle ── */}
        <div className="p-3.5 sm:p-4 pb-2 border-b border-black/[0.06] bg-white">
          {/* Horizontally Scrollable Row of Pill Chips (40px tall, scroll-snap, hidden scrollbar) */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar scroll-smooth snap-x snap-mandatory py-1 px-0.5 -mx-0.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            {PREVIEW_BOARDS.map((board) => {
              const isSelected = activeBoard === board.id;
              return (
                <button
                  key={board.id}
                  type="button"
                  onClick={() => handleBoardChange(board.id)}
                  className={`h-[40px] min-h-[44px] px-4 rounded-full flex items-center justify-center shrink-0 snap-start text-xs sm:text-sm font-bold cursor-pointer transition-all active:scale-[0.98] ${
                    isSelected
                      ? 'bg-amber-100 text-amber-950 ring-1 ring-inset ring-amber-200 shadow-xs'
                      : 'border border-black/[0.12] bg-transparent text-[#525252] hover:text-[#111111]'
                  }`}
                >
                  {board.shortLabel}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="mt-2 w-full rounded-xl bg-amber-50 p-2 text-sm font-bold text-amber-950 hover:bg-amber-100"
            onClick={() => {
              const schedule = document.querySelector<HTMLDetailsElement>('#fbise-calendar');
              if (!schedule) return;
              schedule.open = true;
              schedule.querySelector('summary')?.focus({ preventScroll: true });
              schedule.scrollIntoView({ block: 'center' });
            }}
          >
            FBISE 2027 · View test schedule ↓
          </button>

          {/* AS | A2 / Grade Segmented Toggle: On its own line below, aligned right, with sliding gold highlight */}
          <div className="flex justify-end pt-2 pb-0.5">
            <div className="inline-flex p-1 rounded-full bg-black/[0.05] border border-black/[0.08]">
              {getAvailableGrades().map((g) => {
                const isSelected = activeGrade === g.id;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setActiveGrade(g.id)}
                    className={`min-h-[36px] h-[36px] px-3.5 rounded-full text-xs font-bold transition-all cursor-pointer flex items-center justify-center active:scale-[0.98] ${
                      isSelected
                        ? 'bg-[#F2C230] text-[#111111] shadow-xs font-black'
                        : 'text-[#737373] hover:text-[#111111]'
                    }`}
                  >
                    {g.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ── Inner Content Container (16px Padding, 12px Gaps) ── */}
        <div className="p-4 sm:p-5 pt-3 space-y-3 text-left">
          {/* ── 2. Header Section ── */}
          <div className="pt-1 pb-1">
            <span className="text-[12px] font-bold uppercase tracking-[0.14em] text-[#737373] block">
              STUDENT DASHBOARD
            </span>

            <div className="flex items-center justify-between gap-3 mt-1">
              <h3 className="text-[22px] font-bold text-[#111111] tracking-tight truncate leading-tight">
                {data.studentName}
              </h3>
              <div className="h-[28px] px-2.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 text-xs font-bold shrink-0 flex items-center gap-1.5 whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                <span>Enrolled</span>
              </div>
            </div>

            <p className="text-[13px] font-semibold text-amber-800 truncate mt-0.5 leading-normal">
              {getShortProgramLine(data)}
            </p>
          </div>

          {/* ── 3. Hero Card: "Up Next" (Main Focus, Visually Largest) ── */}
          <div
            data-preview-surface="next-class"
            className={`rounded-[24px] bg-gradient-to-br from-white to-amber-50 text-[#111111] p-4 sm:p-5 border border-amber-200 shadow-sm relative overflow-hidden`}
          >
            {/* Top row: UP NEXT label & clock chip */}
            <div className="flex items-center justify-between gap-2 mb-3.5">
              <span className="text-[11px] font-black uppercase tracking-[0.16em] text-amber-800">
                UP NEXT
              </span>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white text-amber-900 text-xs font-semibold border border-amber-200">
                <Clock size={12} className="text-amber-800 shrink-0" />
                <span className="tabular-nums font-bold">{data.time}</span>
              </div>
            </div>

            {/* Subject Icon + Name + Topic */}
            <div className="flex items-start gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#F2C230]/15 border border-[#F2C230]/30 text-[#F2C230] flex items-center justify-center text-xl shrink-0">
                {data.icon}
              </div>
              <div className="min-w-0 flex-1">
                <h4 className="text-[18px] font-bold text-[#111111] tracking-tight leading-snug">
                  {data.nextSubject}
                </h4>
                <p className="text-[13px] text-neutral-700 line-clamp-2 leading-relaxed mt-1">
                  {data.topic}
                </p>
              </div>
            </div>

            {/* Full-width gold Join Live Session button (48px tall) */}
            <button
              id="preview-join-live-btn"
              type="button"
              onClick={() => setShowLiveModal(true)}
              className="w-full h-[48px] min-h-[48px] rounded-full bg-[#F2C230] hover:bg-[#E5B520] text-[#111111] font-extrabold text-[15px] shadow-[0_4px_16px_rgba(242,194,48,0.35)] active:scale-[0.98] transition-all flex items-center justify-center gap-2 cursor-pointer mt-4"
            >
              <Video size={16} className="text-[#111111] stroke-[2.5]" />
              <span>Join Live Session</span>
            </button>
          </div>

          {/* ── 4. Attendance Card (Compact, Directly Below Hero) ── */}
          <div
            className={`rounded-[22px] bg-white/90 border border-black/[0.08] p-4 sm:p-5 shadow-xs`}
          >
            {/* Header row: ATTENDANCE label + pulsing Live badge */}
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-black uppercase tracking-[0.14em] text-[#737373]">
                ATTENDANCE
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 text-[11px] font-bold">
                <span className="relative flex h-2 w-2">
                  <span className="motion-safe:sm:animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                <span>Live</span>
              </span>
            </div>

            {/* Question in plain dark text & muted subline (No gold text, dropped parentheses) */}
            <div className="text-[14px] sm:text-[15px] font-bold text-[#111111] leading-snug">
              Was {cleanTeacherName} present?
            </div>
            <div className="text-[12px] text-[#737373] mt-0.5">
              {data.nextSubject} · {data.time}
            </div>

            {/* Action buttons (44px tall) */}
            {previewTeacherVote ? (
              <button
                type="button"
                onClick={() => setPreviewTeacherVote(null)}
                className="w-full h-[44px] min-h-[44px] rounded-full text-xs font-bold border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 flex items-center justify-center gap-1.5 cursor-pointer mt-3 transition-all active:scale-[0.98]"
              >
                <Check size={14} className="stroke-[3]" />
                <span>Marked {previewTeacherVote === 'present' ? 'Present' : 'Absent'} · Tap to change</span>
              </button>
            ) : (
              <div className="flex items-center gap-2.5 mt-3">
                <button
                  type="button"
                  onClick={() => setPreviewTeacherVote('present')}
                  className="flex-1 h-[44px] min-h-[44px] rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-[13px] font-extrabold shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Check size={14} className="stroke-[3]" />
                  <span>Present</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTeacherVote('absent')}
                  className="flex-1 h-[44px] min-h-[44px] rounded-full bg-transparent hover:bg-rose-500/10 border border-rose-500 text-rose-600 text-xs sm:text-[13px] font-extrabold shadow-xs transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <X size={14} className="stroke-[3]" />
                  <span>Absent</span>
                </button>
              </div>
            )}
          </div>

          {/* ── 5. Two-column Row of Small Tiles (Focus Timer & Note Vault) ── */}
          <div
            className={`grid grid-cols-2 gap-3 items-stretch`}
          >
            {/* Left Tile: Focus Timer */}
            <div className="rounded-[22px] bg-white/90 border border-black/[0.08] p-3.5 sm:p-4 flex flex-col justify-between shadow-xs">
              <div>
                <span className="text-[10px] font-black uppercase tracking-[0.12em] text-[#737373] block">
                  FOCUS TIMER
                </span>
                <span className="text-[24px] sm:text-[26px] font-extrabold tracking-tight tabular-nums text-[#111111] leading-none my-2.5 block">
                  {timerMinutes}:{timerSecs}
                </span>
              </div>
              <div className="flex items-center gap-2 mt-auto pt-1">
                <button
                  type="button"
                  onClick={toggleTimer}
                  aria-label={isTimerRunning ? 'Pause timer' : 'Start timer'}
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[#F2C230] hover:bg-[#E5B520] text-[#111111] flex items-center justify-center shadow-xs cursor-pointer active:scale-[0.98] transition-all"
                >
                  {isTimerRunning ? (
                    <Pause size={14} className="stroke-[2.5]" />
                  ) : (
                    <Play size={14} fill="currentColor" className="ml-0.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={resetTimer}
                  aria-label="Reset timer"
                  className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full text-[#737373] hover:text-[#111111] flex items-center justify-center cursor-pointer active:scale-[0.98] transition-colors"
                >
                  <RotateCcw size={14} />
                </button>
              </div>
            </div>

            {/* Right Tile: Note Vault */}
            <div
              onClick={() => setShowNoteModal(true)}
              className="rounded-[22px] bg-white/90 border border-black/[0.08] p-3.5 sm:p-4 flex flex-col justify-between shadow-xs cursor-pointer hover:border-[#F2C230]/50 transition-all active:scale-[0.98] group text-left"
            >
              <div>
                <span className="text-[10px] font-black uppercase tracking-[0.12em] text-[#737373] block">
                  NOTE VAULT
                </span>
                <div className="text-[13px] sm:text-[14px] font-bold text-[#111111] line-clamp-2 leading-snug my-2.5 group-hover:text-amber-800 transition-colors">
                  {data.recentNoteTitle}
                </div>
              </div>
              <div className="mt-auto pt-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowNoteModal(true);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 hover:underline cursor-pointer min-h-[44px]"
                >
                  <span>Read</span>
                  <ArrowRight size={13} className="text-[#F2C230] group-hover:translate-x-0.5 transition-transform" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ─── Interactive Live Classroom Simulator Modal ─── */}
      {showLiveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/45 sm:backdrop-blur-xs p-4 animate-fade-in">
          <div data-preview-surface="live-dialog" className="bg-white text-neutral-900 w-full max-w-lg rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden text-left">
            <div className="p-4 bg-amber-50 border-b border-amber-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="font-bold text-xs sm:text-sm">Live Class Stream · {data.nextSubject}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowLiveModal(false)}
                className="p-1.5 rounded-lg text-neutral-600 hover:text-neutral-900 cursor-pointer min-w-[36px] min-h-[36px] flex items-center justify-center"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div className="bg-amber-50 rounded-xl border border-amber-200 aspect-video flex flex-col items-center justify-center p-4 text-center">
                <div className="w-12 h-12 rounded-full bg-[#F2C230] text-[#111111] font-black text-lg flex items-center justify-center mb-2">
                  {cleanTeacherName.charAt(0)}
                </div>
                <div className="font-bold text-sm text-neutral-900">{cleanTeacherName}</div>
                <div className="text-xs text-neutral-600 mt-0.5 max-w-xs">{data.topic}</div>
                <span className="text-[10px] text-emerald-800 font-mono mt-2 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  ● 1080p Live Stream Active
                </span>
              </div>

              <div className="flex items-center justify-between text-xs text-neutral-600 pt-2 border-t border-neutral-200">
                <span>Class: <strong className="text-neutral-900">{data.boardName} {data.gradeLabel}</strong></span>
                <span>Time: <strong className="text-neutral-900">{data.time}</strong></span>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowLiveModal(false)}
                  className="flex-1 h-[44px] min-h-[44px] px-4 bg-[#F2C230] hover:bg-[#E5B520] text-[#111111] font-bold text-xs rounded-xl shadow-xs cursor-pointer active:scale-[0.98] transition-all flex items-center justify-center"
                >
                  Enter Classroom
                </button>
                <button
                  type="button"
                  onClick={() => setShowLiveModal(false)}
                  className="h-[44px] min-h-[44px] px-4 bg-neutral-100 hover:bg-neutral-200 text-neutral-900 font-bold text-xs rounded-xl cursor-pointer active:scale-[0.98] transition-all flex items-center justify-center"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ─── Interactive Note Reader Modal ─── */}
      {showNoteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/45 sm:backdrop-blur-xs p-4 animate-fade-in">
          <div data-preview-surface="note-dialog" className="bg-white text-[#111111] w-full max-w-lg rounded-2xl border border-[#E5E5E5] shadow-2xl overflow-hidden text-left">
            <div className="p-4 bg-[#FAFAFA] border-b border-[#E5E5E5] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen size={16} className="text-amber-800" />
                <span className="font-bold text-xs sm:text-sm">Note Vault Reader · {data.boardName}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowNoteModal(false)}
                className="p-1.5 rounded-lg text-[#737373] hover:text-[#111111] cursor-pointer min-w-[36px] min-h-[36px] flex items-center justify-center"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-800">
                  {data.recentNoteSubject} · {data.gradeLabel}
                </span>
                <h4 className="text-base font-black text-[#111111] mt-1.5">{data.recentNoteTitle}</h4>
                <p className="text-xs text-[#737373] mt-0.5">{data.recentNoteSubtitle}</p>
              </div>

              <div className="bg-[#F9F9F9] rounded-xl border border-[#E5E5E5] p-3 text-xs text-[#333333] leading-relaxed">
                This is a demo of the note reader. The downloadable sample is a Grade 9 Physics study note on Newton’s second law.
              </div>
              {sampleError && <p role="alert" className="text-xs text-rose-700">Couldn’t download the sample. Please try again.</p>}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => void downloadSample()}
                  disabled={sampleBusy}
                  className="flex-1 h-[44px] min-h-[44px] px-4 bg-[#F2C230] hover:bg-[#E5B520] text-[#111111] font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
                >
                  <Download size={14} />
                  <span>{sampleBusy ? 'Preparing sample…' : 'Download Sample PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowNoteModal(false)}
                  className="h-[44px] min-h-[44px] px-4 bg-[#F5F5F5] text-[#111111] font-bold text-xs rounded-xl cursor-pointer active:scale-[0.98] transition-all flex items-center justify-center"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DashboardPreview;
