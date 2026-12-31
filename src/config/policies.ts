import { ADMISSIONS_WHATSAPP_NUMBER, ADMISSIONS_WHATSAPP_DISPLAY, ADMISSIONS_WHATSAPP_HREF } from '../lib/tuitionPolicy';
/**
 * Official Academy Policies — Single Source of Truth
 * SHS Virtual Academy (Scholario LMS)
 *
 * Edit policy dates, version, contacts, or wording here and every policy page,
 * index listing, registration consent record, and Tango reference updates automatically.
 */

export const CURRENT_POLICY_VERSION = '2026.2';
export const POLICIES_LAST_UPDATED = 'December 31, 2026';
const ORIGINAL_POLICY_LAST_UPDATED = 'December 1, 2026';

/** Shared pre-payment disclosure. This does not remove rights required by law. */
export const FINAL_SALE_DISCLOSURE = 'Valid payments are final and non-refundable for voluntary cancellation or change of mind, including before access or delivery. Verified payment errors and remedies required by applicable law are handled separately.';
export const FINAL_SALE_SCOPE = 'This policy applies to new payments made after the updated policy is published and disclosed before payment. Previous purchases and existing rights remain governed by the terms applicable when you paid.';

export const POLICY_CONTACTS = {
  institutionName: 'SHS Virtual Academy',
  platformName: 'Scholario',
  adminEmail: 'shsvirtualadmin@gmail.com',
  academyEmail: 'shs.academy.virtual@gmail.com',
  whatsappRaw: '+' + ADMISSIONS_WHATSAPP_NUMBER,
  whatsappDisplay: ADMISSIONS_WHATSAPP_DISPLAY,
  whatsappHref: ADMISSIONS_WHATSAPP_HREF,
  supportHours: '9:00 AM – 9:00 PM PKT (Monday to Saturday)',
} as const;

export type PolicyId =
  | 'privacy'
  | 'terms'
  | 'fees'
  | 'refund'
  | 'conduct'
  | 'live-classes'
  | 'attendance-tests'
  | 'fair-use'
  | 'copyright'
  | 'ai-usage'
  | 'child-safety'
  | 'grievance'
  | 'cookies';

export type PolicyCategory =
  | 'Core Legal'
  | 'Fees & Refunds'
  | 'Classes & Conduct'
  | 'Safety, AI & Support';

export type PolicyIconKey =
  | 'shield'
  | 'file-text'
  | 'credit-card'
  | 'refresh-cw'
  | 'users'
  | 'video'
  | 'clipboard-check'
  | 'user-check'
  | 'copyright'
  | 'bot'
  | 'heart-handshake'
  | 'message-square-warning'
  | 'cookie';

export interface PolicyCallout {
  title: string;
  body: string;
  tone?: 'gold' | 'info' | 'warning';
}

export interface PolicySection {
  id: string;
  heading: string;
  paragraphs: string[];
  bullets?: string[];
  callout?: PolicyCallout;
}

export interface PolicyDefinition {
  id: PolicyId;
  path: string;
  aliases?: string[];
  title: string;
  shortTitle: string;
  category: PolicyCategory;
  icon: PolicyIconKey;
  lastUpdated: string;
  summary: string;
  highlights: string[];
  sections: PolicySection[];
}

export const POLICY_CATEGORIES: PolicyCategory[] = [
  'Core Legal',
  'Fees & Refunds',
  'Classes & Conduct',
  'Safety, AI & Support',
];

export const ACADEMY_POLICIES: PolicyDefinition[] = [
  // 1. Privacy Policy
  {
    id: 'privacy',
    path: '/privacy',
    aliases: ['/privacy-policy', '/policies/privacy'],
    title: 'Privacy Policy',
    shortTitle: 'Privacy Policy',
    category: 'Core Legal',
    icon: 'shield',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'Explains what student and guardian information SHS Virtual Academy collects on Scholario, how we use and protect it on Supabase, and how you can access, correct, or delete your data.',
    highlights: [
      'We only collect information required to run your classes, verify fees, and track academic progress.',
      'Your account and academic records are stored securely on Supabase with role-based access controls.',
      'We never sell, rent, or trade student or parent data to advertisers or third-party marketers.',
      'Students and parents can request access, correction, or deletion of their data at any time.',
    ],
    sections: [
      {
        id: 'data-collected',
        heading: '1. Information We Collect',
        paragraphs: [
          'When you register and study on Scholario (SHS Virtual Academy), we collect only the information needed to provide online classes, study materials, assessments, and support:',
        ],
        bullets: [
          'Account & Identity Details: Full name and email address provided through Google Sign-In or email registration via Supabase Authentication.',
          'Academic Profile: Selected educational board (FBISE, Punjab, Sindh, KPK, Balochistan, O Levels, A Levels, IELTS), class/grade, stream, and enrolled subjects.',
          'Contact Information: Student or parent/guardian phone/WhatsApp number and optional parent email for students under 18.',
          'Payment & Verification Records: Selected tuition plan, fee voucher details, transaction reference numbers, and payment proof screenshots uploaded for manual verification.',
          'Learning & Progress Data: Class attendance logs, submitted test answers, quiz scores, teacher feedback, and in-portal messages.',
          'Onboarding Survey Responses: Optional or registration answers about how you heard about Scholario and your learning goals.',
        ],
      },
      {
        id: 'how-we-use-data',
        heading: '2. How We Use Your Information',
        paragraphs: [
          'We use your data strictly for educational delivery, academy administration, and student support:',
        ],
        bullets: [
          'Assigning the correct board, grade, subjects, live class schedule, and Note Vault resources.',
          'Verifying tuition fee receipts and activating or renewing monthly student access.',
          'Recording live class attendance, grading weekly tests, and sharing progress with parents/guardians where applicable.',
          'Sending important class schedules, test reminders, fee updates, and academy announcements.',
          'Maintaining platform security, preventing account sharing, and improving Scholario features.',
        ],
      },
      {
        id: 'storage-security',
        heading: '3. Data Storage & Security on Supabase',
        paragraphs: [
          'Account credentials, academic profiles, attendance logs, test records, and payment verification data are stored on Supabase (PostgreSQL database and cloud storage) using encrypted HTTPS connections and Row-Level Security (RLS) policies.',
          'Access to student records is strictly restricted by role: students can only view their own records, teachers only see classes assigned to them, and academy administrators access verification and roster tools solely to manage operations.',
        ],
      },
      {
        id: 'no-selling',
        heading: '4. No Selling of Student Data',
        paragraphs: [
          'SHS Virtual Academy does not sell, rent, or trade student, parent, or teacher personal data to any third party, advertiser, or data broker.',
          'We share data only with essential infrastructure providers needed to run the academy (such as Supabase for authentication/storage and live class platforms like Zoom or Google Meet), or where required by applicable law.',
        ],
      },
      {
        id: 'student-rights',
        heading: '5. Your Rights: Access, Correction & Deletion',
        paragraphs: [
          'Students and parents/guardians of minor students have the right to review, update, or request permanent deletion of their personal data.',
        ],
        bullets: [
          'Access: Request a copy of the profile, attendance, and enrollment records held for your account.',
          'Correction: Update inaccurate profile information such as name, phone number, board, or class.',
          'Deletion: Request account closure and deletion of personal records (subject to minimal accounting records required for verified fee receipts).',
        ],
        callout: {
          title: 'How to Submit a Privacy Request',
          body: `Email ${POLICY_CONTACTS.adminEmail} or ${POLICY_CONTACTS.academyEmail}, or message WhatsApp ${POLICY_CONTACTS.whatsappRaw} from your registered email/number. We respond within 24–48 business hours.`,
          tone: 'gold',
        },
      },
    ],
  },

  // 2. Terms of Service / Terms & Conditions
  {
    id: 'terms',
    path: '/terms',
    aliases: ['/terms-of-service', '/policies/terms'],
    title: 'Terms of Service',
    shortTitle: 'Terms of Service',
    category: 'Core Legal',
    icon: 'file-text',
    lastUpdated: POLICIES_LAST_UPDATED,
    summary:
      'Sets the rules for creating an account, accessing live classes and study content, and using the Scholario platform operated by SHS Virtual Academy.',
    highlights: [
      'Creating an account means you agree to follow all SHS Virtual Academy policies.',
      'Accounts are personal to one enrolled student and must not be shared.',
      'Paid portal access depends on approved monthly tuition verification.',
      FINAL_SALE_DISCLOSURE,
      'We may update courses, schedules, or policies with notice on the portal.',
    ],
    sections: [
      {
        id: 'eligibility',
        heading: '1. Eligibility & Enrollment',
        paragraphs: [
          'Scholario is the official online learning portal of SHS Virtual Academy for Matric, FSc/Intermediate, Cambridge O/A Levels, and IELTS learners.',
          'Students under 18 years of age may register and attend classes with the awareness and permission of a parent or legal guardian. By completing registration, you confirm that the details provided are accurate and truthful.',
        ],
      },
      {
        id: 'accounts',
        heading: '2. Student Accounts & Security',
        paragraphs: [
          'Each student is responsible for keeping their login credentials (Google account or email/password) secure and confidential.',
        ],
        bullets: [
          'Provide accurate name, board, grade, and contact details during registration.',
          'One account is issued per student; sharing accounts or transferring access to another person is prohibited.',
          'Notify administration immediately if you suspect unauthorized access to your account.',
        ],
      },
      {
        id: 'acceptable-use',
        heading: '3. Acceptable Use of Scholario',
        paragraphs: [
          'You agree to use Scholario solely for genuine personal study and academy communication. You must not:',
        ],
        bullets: [
          'Disrupt live classes, send spam, or harass teachers, staff, or fellow students.',
          'Attempt to bypass fee locks, test limits, security controls, or access another user’s private data.',
          'Upload fake or altered payment receipts, malicious files, or inappropriate media.',
          'Copy, record, resell, or publicly repost academy lectures, notes, or test papers.',
        ],
      },
      {
        id: 'content-access',
        heading: '4. Access to Classes & Study Content',
        paragraphs: [
          'Access to live classes, the Subject Note Vault, recordings, testing center, and Sage AI is granted according to your active enrollment tier and fee verification status.',
          'Free-tier or pending-fee accounts may have limited access (including free test limits) until monthly tuition payment is approved by administration.',
        ],
      },
      {
        id: 'final-sale',
        heading: '5. Final Sale & Non-Refundable Payments',
        paragraphs: [
          FINAL_SALE_DISCLOSURE,
          'This applies to voluntary withdrawal from tuition, admission and course bookings, digital booklets, physical booklet purchases through Scholario, and other paid academy services. Please confirm your course, grade, subject, format, amount and payment details before you pay.',
          FINAL_SALE_SCOPE,
          'For payment corrections, faulty or undelivered goods or services, and remedies required by law, see the Refund & Cancellation Policy at /refund.',
        ],
      },
      {
        id: 'changes-service',
        heading: '6. Changes to the Service & Policies',
        paragraphs: [
          'SHS Virtual Academy may refine timetables, teaching faculty, platform features, fee tiers, or academy policies to maintain academic quality.',
          'Material updates will be posted on Scholario with an updated "Last updated" date. Updated payment terms apply to future transactions only; they do not remove rights already acquired under prior terms.',
        ],
      },
    ],
  },

  // 3. Fee & Payment Policy
  {
    id: 'fees',
    path: '/policies/fees',
    aliases: ['/fee-policy'],
    title: 'Fee & Payment Policy',
    shortTitle: 'Fee & Payment Policy',
    category: 'Fees & Refunds',
    icon: 'credit-card',
    lastUpdated: POLICIES_LAST_UPDATED,
    summary:
      'Complete board-wise monthly tuition structure, individual and full-package pricing rules, accepted payment methods, manual verification statuses, and monthly access validity.',
    highlights: [
      'FSc / Intermediate: PKR 4,000 (all subjects) or PKR 1,000 per subject.',
      'Matric (Grades 9–10): PKR 3,000 (all subjects) or PKR 1,000 per subject.',
      'O Levels: PKR 5,000/subject · A Levels: PKR 6,500/subject.',
      'Individual tuition is the published monthly rate multiplied by the number of selected subjects.',
      FINAL_SALE_DISCLOSURE,
    ],
    sections: [
      {
        id: 'board-fees',
        heading: '1. Board-Wise Fee Structure',
        paragraphs: [
          'Tuition fees are transparent and apply across all supported Pakistani boards (FBISE, Punjab, Sindh, KPK, and Balochistan Board / BISE Balochistan) as well as Cambridge O/A Levels:',
        ],
        bullets: [
          'FSc / Intermediate (Grades 11–12 — all Pakistani boards): PKR 4,000/month for all subjects, or PKR 1,000/month per individual subject.',
          'Matric (Grades 9–10 — all Pakistani boards): PKR 3,000/month for all subjects, or PKR 1,000/month per individual subject.',
          'Cambridge A Levels (AS / A2): PKR 6,500/month per subject.',
          'Cambridge O Levels (O1–O3): PKR 5,000/month per subject.',
          'Individual subjects are charged at the stated rate for each subject, with no automatic discount or package switch. The published full-subject package requires an explicit selection.',
        ],
        callout: {
          title: 'Exact Voucher Calculation',
          body: 'Your exact payable amount is displayed clearly inside the Tuition & Fees checkout page before you transfer any funds.',
          tone: 'gold',
        },
      },
      {
        id: 'payment-methods',
        heading: '2. Accepted Payment Methods',
        paragraphs: [
          'SHS Virtual Academy operates manual payment verification with zero automatic card deductions. Fees can be paid using the official account details shown on your Scholario checkout screen:',
        ],
        bullets: [
          'Easypaisa mobile wallet transfer',
          'JazzCash mobile wallet transfer',
          'Direct Bank Transfer (IBFT / Raast / bank counter deposit)',
        ],
      },
      {
        id: 'verification-process',
        heading: '3. Payment Verification Process',
        paragraphs: [
          'After transferring tuition, upload a clear screenshot or receipt (showing amount, date, and transaction ID) on the Student Checkout page. Every submission moves through three clear statuses:',
        ],
        bullets: [
          'Pending: Your payment proof has been received and is in queue for finance verification (typically reviewed within 24 business hours).',
          'Approved (Paid): Your payment is confirmed and full portal access (live classes, notes, recordings, tests, and Sage AI) is unlocked for the paid billing month.',
          'Rejected: The receipt could not be verified (for example, blurred image, incorrect amount, wrong account, or duplicate/unmatched transaction). The reason is shown in your status trail so you can upload a valid receipt or contact support.',
        ],
      },
      {
        id: 'final-sale-payments',
        heading: '4. Final Sale — Read Before Transferring',
        paragraphs: [
          FINAL_SALE_DISCLOSURE,
          'No voluntary refund or prorated tuition credit is offered for missed classes, non-attendance, change of mind or withdrawal, even before the first class or portal activation. Do not transfer until you have confirmed your enrollment and amount.',
          FINAL_SALE_SCOPE,
          'Report duplicate or excess transfers and other payment errors to the verification desk. For the full policy and applicable consumer remedies, see /refund.',
        ],
      },
      {
        id: 'validity-expiry',
        heading: '5. Monthly Access Validity & Expiry',
        paragraphs: [
          'Approved tuition grants active access for the corresponding monthly billing cycle (30 days / current academic fee month).',
          'Because we do not auto-charge bank accounts or wallets, students and parents are reminded before expiry to submit the next month’s payment proof. If a monthly cycle expires without renewal, paid classroom features pause until the new fee proof is approved while your profile and past records remain safely saved.',
        ],
      },
    ],
  },

  // 4. Refund & Cancellation Policy
  {
    id: 'refund',
    path: '/refund',
    aliases: ['/refund-policy', '/policies/refund'],
    title: 'Refund & Cancellation Policy',
    shortTitle: 'Refund & Cancellation',
    category: 'Fees & Refunds',
    icon: 'refresh-cw',
    lastUpdated: POLICIES_LAST_UPDATED,
    summary:
      'Our zero-refund policy for voluntary cancellations and change of mind, with payment-error corrections, statutory consumer remedies, and the process for ending future enrollment.',
    highlights: [
      FINAL_SALE_DISCLOSURE,
      'No 48-hour voluntary refund window, including before a first class or paid portal access.',
      'Verified duplicate or excess payments are corrected separately; statutory rights remain intact.',
      'No automatic recurring tuition charges — simply do not renew next month to cancel.',
    ],
    sections: [
      {
        id: 'before-access',
        heading: '1. Zero-Refund Policy — All Valid Payments Final',
        paragraphs: [
          FINAL_SALE_DISCLOSURE,
          'Tuition fees, admission and enrollment fees, course fees, assessments and other paid academy services are non-refundable for voluntary cancellation, change of mind, non-attendance or withdrawal, even before the first class or portal access is granted. There is no voluntary cooling-off refund window under this policy.',
          'Review your selected board, grade, course, subjects, fee, and payment details before transferring funds.',
          FINAL_SALE_SCOPE,
        ],
      },
      {
        id: 'after-access',
        heading: '2. Booklets, Downloads & Cancellation',
        paragraphs: [
          'Valid booklet payments through Scholario, including PDF and physical copies, are final for change of mind or voluntary cancellation, whether or not the PDF was downloaded or the order was delivered. Confirm the title, edition, format and total before ordering. For physical orders arranged separately, confirm the seller’s delivery and return terms before paying.',
          'Tuition is not prorated or refunded for missed sessions, voluntary mid-cycle withdrawal, or account suspension for a proven violation of academy rules, subject to applicable law.',
          'Nothing in this policy excludes mandatory remedies for defective, damaged, incorrect or undelivered products, failure to supply paid services, or other consumer rights under applicable law. Contact the academy if the product or service was not supplied as agreed.',
        ],
      },
      {
        id: 'duplicate-wrong',
        heading: '3. Payment Errors & Mandatory Remedies',
        paragraphs: [
          'A verified duplicate transfer, excess amount, or mistaken payment received by the academy is not a second valid purchase. We will reconcile the transaction, return any amount not owed, or apply a credit only with your agreement.',
          'Please share the relevant transaction IDs and receipts with the verification desk. Valid payments are not refundable simply because the payer changes their mind.',
          'Any refund, replacement, repair, or other remedy required by applicable law remains available. This policy does not limit a consumer’s right to raise a complaint or seek lawful redress.',
        ],
      },
      {
        id: 'how-to-cancel',
        heading: '4. Ending Future Enrollment & Payment Support',
        paragraphs: [
          'Scholario never stores debit/credit cards for auto-billing. To end future enrollment, simply do not submit the next renewal payment. Ending future enrollment does not create a refund for a valid payment already made under this policy.',
          'To report a payment error, non-delivery, a defective product or service, or another legally eligible remedy, contact us with your full name, registered email or order reference, payment date, amount, and transaction receipt:',
        ],
        bullets: [
          `Admin Email: ${POLICY_CONTACTS.adminEmail}`,
          `Academy Support Email: ${POLICY_CONTACTS.academyEmail}`,
          `WhatsApp: ${POLICY_CONTACTS.whatsappRaw}`,
        ],
        callout: {
          title: 'Payment Corrections & Support',
          body: 'Eligible corrections and remedies are reviewed within 2 business days. Verified amount returns are normally processed within 5–7 working days, subject to applicable law.',
          tone: 'info',
        },
      },
    ],
  },

  // 5. Student Code of Conduct
  {
    id: 'conduct',
    path: '/policies/conduct',
    title: 'Student Code of Conduct',
    shortTitle: 'Code of Conduct',
    category: 'Classes & Conduct',
    icon: 'users',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'Expected standards of respect, academic honesty, and positive behavior inside live classes, chats, and academy spaces.',
    highlights: [
      'Treat teachers, staff, and classmates with respect at all times.',
      'Zero tolerance for harassment, bullying, hate speech, or abusive language.',
      'Zero tolerance for cheating, plagiarism, or impersonation in tests.',
      'Keep class chats focused on learning — no spam or unrelated promotions.',
    ],
    sections: [
      {
        id: 'respect',
        heading: '1. Respect in Live Classes & Chats',
        paragraphs: [
          'SHS Virtual Academy is a welcoming learning community for students across Pakistan and abroad. Every student is expected to maintain courteous, classroom-appropriate behavior:',
        ],
        bullets: [
          'Address teachers and fellow students politely in live sessions, voice questions, and portal chat.',
          'Keep microphones muted when not speaking and avoid interrupting lectures or drawing on shared screens without permission.',
          'Use your real registered full name when joining live sessions so teachers can mark attendance accurately.',
        ],
      },
      {
        id: 'no-harassment',
        heading: '2. Zero Tolerance for Abuse & Harassment',
        paragraphs: [
          'Abusive language, profanity, bullying, intimidation, inappropriate messages, or harassment of any student, teacher, or staff member is strictly prohibited.',
          'Sharing offensive images, links, or personal information of others without consent will result in immediate removal from classes and potential permanent account termination.',
        ],
      },
      {
        id: 'academic-integrity',
        heading: '3. No Cheating & Academic Honesty',
        paragraphs: [
          'Weekly tests and written assessments exist to prepare you genuinely for board and international exams:',
        ],
        bullets: [
          'Complete timed tests honestly without copying answers from classmates or unauthorized sources.',
          'Do not submit work written by another person as your own.',
          'Do not leak or share active test questions with other batches.',
        ],
      },
      {
        id: 'no-spam',
        heading: '4. No Spam or Unsolicited Promotions',
        paragraphs: [
          'Portal chats and live class chat boxes are strictly for academic questions and academy updates. Posting chain messages, promotional links, unrelated YouTube/WhatsApp groups, or repeated off-topic messages is not allowed.',
        ],
      },
    ],
  },

  // 6. Live Class & Recording Policy
  {
    id: 'live-classes',
    path: '/policies/live-classes',
    title: 'Live Class & Recording Policy',
    shortTitle: 'Live Classes & Recordings',
    category: 'Classes & Conduct',
    icon: 'video',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'Rules covering official class recordings, prohibition on student screen-recording or sharing, class timings, late joining, and access to missed class recordings.',
    highlights: [
      'Official live sessions may be recorded by SHS Virtual Academy for student revision.',
      'Students must NOT record, screenshot-capture lectures, or share class links/videos.',
      'Join 5 minutes before scheduled PKT timings; repeated late joins may affect attendance.',
      'Enrolled students can catch up on missed classes through official portal recordings and notes.',
    ],
    sections: [
      {
        id: 'official-recordings',
        heading: '1. Academy Recording Notice',
        paragraphs: [
          'Live interactive classes held via Zoom, Google Meet, or our integrated classroom tools may be recorded by SHS Virtual Academy so enrolled students can revise difficult concepts or catch up after an absence.',
          'By joining a live session, you acknowledge that instructional audio, shared slides, and Q&A discussions may appear in the official class recording made available exclusively inside the enrolled batch.',
        ],
      },
      {
        id: 'no-student-recording',
        heading: '2. No Recording or Sharing by Students',
        paragraphs: [
          'To protect teacher intellectual property and the privacy of fellow students (many of whom are minors), students are strictly forbidden from:',
        ],
        bullets: [
          'Screen-recording, audio-recording, or filming live classes or portal recordings.',
          'Downloading, re-uploading, or sharing class recordings on YouTube, WhatsApp, Telegram, social media, or external drives.',
          'Sharing private Zoom/Google Meet join links or passcodes with anyone outside their enrolled batch.',
        ],
      },
      {
        id: 'timings-late',
        heading: '3. Class Timings & Late Joining',
        paragraphs: [
          'All live classes run according to the official schedule displayed in your Scholario portal (Asia/Karachi — PKT).',
        ],
        bullets: [
          'Join at least 5 minutes early to test audio and internet connectivity.',
          'Joining more than 10–15 minutes late may be logged as "Late" or "Absent" in the attendance register and may cause you to miss key explanations.',
          'If a teacher reschedules a session due to an emergency, an official update is posted in Announcements and Schedule.',
        ],
      },
      {
        id: 'missed-classes',
        heading: '4. Missed Classes & Recordings Access',
        paragraphs: [
          'If you miss a live class due to illness, power outage, or internet issues, review the corresponding chapter notes in the Subject Note Vault and watch the official class recording (when uploaded for your batch) as soon as possible.',
          'Recordings remain accessible only while your monthly enrollment is active and are intended solely for personal revision.',
        ],
      },
    ],
  },

  // 7. Attendance & Test Policy
  {
    id: 'attendance-tests',
    path: '/policies/attendance-tests',
    title: 'Attendance & Test Policy',
    shortTitle: 'Attendance & Tests',
    category: 'Classes & Conduct',
    icon: 'clipboard-check',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'Explains attendance expectations, weekly assessment schedules, free-tier testing limits, and fair testing rules on Scholario.',
    highlights: [
      'Students are expected to maintain at least 75% live class attendance.',
      'Weekly tests and written assessments are scheduled to build exam readiness.',
      'Free-tier accounts are limited to 2 free tests per month.',
      'Late or dishonest submissions may be flagged or ungraded.',
    ],
    sections: [
      {
        id: 'attendance-expectations',
        heading: '1. Attendance Expectations',
        paragraphs: [
          'Consistent live attendance is the strongest predictor of high board exam results. Attendance is tracked automatically and verified by faculty for every live session.',
        ],
        bullets: [
          'Target Attendance: Students are expected to maintain a minimum of 75% attendance across scheduled classes.',
          'Visible to Guardians: Real-time attendance percentages are visible in your portal and shared with parents/guardians where enabled.',
          'Leave Notice: If you cannot attend due to illness or school exams, inform your teacher or admin ahead of time.',
        ],
      },
      {
        id: 'weekly-tests',
        heading: '2. Weekly Tests & Written Assessments',
        paragraphs: [
          'SHS Virtual Academy conducts regular weekly chapter tests, MCQs, and written PDF assessments where students upload clear photos of handwritten answers for teacher grading and feedback.',
        ],
        bullets: [
          'Submit test responses before the countdown timer or published deadline closes.',
          'Ensure uploaded handwritten pages are well-lit, upright, and legible so teachers can grade accurately.',
          'Review graded papers and teacher comments to fix weak areas before the next assessment.',
        ],
      },
      {
        id: 'free-tier-limits',
        heading: '3. Free-Tier Test Limits',
        paragraphs: [
          'Students exploring Scholario on a free or unpaid tier may attempt up to 2 free tests per calendar month to experience the Assessment Centre.',
          'Unlimited weekly tests, teacher-graded written assessments, live classes, and full Note Vault access require an approved paid monthly enrollment.',
        ],
      },
      {
        id: 'fair-use-testing',
        heading: '4. Fair-Use Rules for Testing',
        paragraphs: [
          'Creating multiple free accounts to bypass the 2-free-tests-per-month limit, automating submissions, or sharing active test keys is prohibited and may lead to account restriction.',
        ],
      },
    ],
  },

  // 8. Account Sharing & Fair Use Policy
  {
    id: 'fair-use',
    path: '/policies/fair-use',
    title: 'Account Sharing & Fair Use Policy',
    shortTitle: 'Account Sharing & Fair Use',
    category: 'Classes & Conduct',
    icon: 'user-check',
    lastUpdated: POLICIES_LAST_UPDATED,
    summary:
      'One Scholario account belongs strictly to one enrolled student. Explains prohibited sharing practices and enforcement consequences.',
    highlights: [
      'Strictly one account per enrolled student — no sharing logins with friends or classmates.',
      'Simultaneous multi-device abuse or password distribution is monitored.',
      'Violations result in a formal warning, temporary suspension, or permanent ban without voluntary refund, subject to applicable law.',
    ],
    sections: [
      {
        id: 'one-account',
        heading: '1. One Account Per Student',
        paragraphs: [
          'Every Scholario membership is licensed to a single named student. Your tuition covers one seat in live classes, personalized attendance tracking, individual teacher test grading, and personal study notes.',
          'Siblings or friends who wish to attend SHS Virtual Academy must each maintain their own separate student account.',
        ],
      },
      {
        id: 'no-sharing',
        heading: '2. No Sharing Logins or Classroom Links',
        paragraphs: [
          'You must not share your email/password, Google login session, private live class links, or downloaded study packs with any other person.',
          'You may use your own account across your personal phone and laptop, provided only you are accessing the account and not streaming or logging in concurrently from multiple people.',
        ],
      },
      {
        id: 'consequences',
        heading: '3. Consequences of Violation',
        paragraphs: [
          'To keep tuition affordable and classes high-quality for honest students, SHS Virtual Academy enforces fair-use rules firmly:',
        ],
        bullets: [
          'First Offense (Minor): Formal written warning and mandatory password reset / session logout.',
          'Repeated or Clear Account Sharing: Temporary account suspension pending administrative review.',
          'Severe or Commercial Sharing (e.g. group sharing or reselling access): Permanent account termination without voluntary refund, subject to applicable law.',
        ],
      },
    ],
  },

  // 9. Content & Copyright Policy
  {
    id: 'copyright',
    path: '/policies/copyright',
    title: 'Content & Copyright Policy',
    shortTitle: 'Content & Copyright',
    category: 'Core Legal',
    icon: 'copyright',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'Protects SHS Virtual Academy’s notes, recorded lectures, tests, and platform materials against unauthorized copying, redistribution, or resale.',
    highlights: [
      'All notes, recorded lectures, slides, and test papers belong to SHS Virtual Academy.',
      'Enrolled students receive a limited license for personal study only.',
      'Redistribution, resale, or posting academy materials online is strictly prohibited.',
    ],
    sections: [
      {
        id: 'ownership',
        heading: '1. Intellectual Property Ownership',
        paragraphs: [
          'All educational materials provided on Scholario — including faculty-authored notes, formula sheets, recorded video lectures, live class slides, weekly tests, answer keys, graphics, and platform software — are the exclusive intellectual property of SHS Virtual Academy or its licensed educators.',
        ],
      },
      {
        id: 'permitted-use',
        heading: '2. Permitted Personal Study Use',
        paragraphs: [
          'While actively enrolled, you are granted a limited, non-transferable, personal license to read notes, view recordings, print personal study sheets for your own revision, and complete assigned assessments.',
        ],
      },
      {
        id: 'prohibited-redistribution',
        heading: '3. No Redistribution, Resale, or Public Posting',
        paragraphs: [
          'Without written permission from SHS Virtual Academy administration, you must NOT:',
        ],
        bullets: [
          'Upload or repost our notes, PDFs, tests, or lecture recordings on WhatsApp groups, Facebook pages, YouTube, Telegram channels, Google Drive links, or study-sharing websites.',
          'Sell, rent, or commercially distribute any SHS Virtual Academy material.',
          'Remove SHS Virtual Academy / Scholario watermarks, branding, or copyright notices from study materials.',
        ],
      },
    ],
  },

  // 10. AI Usage Policy
  {
    id: 'ai-usage',
    path: '/policies/ai-usage',
    title: 'AI Usage Policy',
    shortTitle: 'AI Usage Policy',
    category: 'Safety, AI & Support',
    icon: 'bot',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'Guidelines for safely using Tango (our public landing page guide) and Sage AI (our in-portal student study assistant).',
    highlights: [
      'Tango answers public academy questions; Sage AI helps enrolled students revise and understand topics.',
      'AI responses can occasionally make mistakes — always double-check against textbooks and teachers.',
      'AI assistants support learning and are never a replacement for qualified teachers.',
      'Never enter sensitive personal information (passwords, CNIC, bank PINs) into AI chats.',
    ],
    sections: [
      {
        id: 'our-ai-tools',
        heading: '1. Tango & Sage AI Roles',
        paragraphs: [
          'Scholario offers two distinct AI helpers to improve your learning experience:',
        ],
        bullets: [
          'Tango (Public Home Page Guide): Helps visitors and parents learn about supported boards, fees, registration steps, and academy policies.',
          'Sage AI (In-Portal Study Assistant): Helps enrolled students explain concepts, practice exam questions, summarize notes, and clarify doubts 24/7 inside the logged-in portal.',
        ],
      },
      {
        id: 'accuracy-limits',
        heading: '2. Accuracy & Not a Replacement for Teachers',
        paragraphs: [
          'Although Tango and Sage AI are guided by SHS Virtual Academy information and curricula, AI systems can still make calculation errors, misunderstand ambiguous questions, or produce outdated wording.',
          'Always verify important formulas, board marking schemes, exam dates, and official fee decisions against your textbooks, faculty teachers, or official announcements. AI tools supplement — and never replace — live instruction from our teachers.',
        ],
      },
      {
        id: 'safe-prompts',
        heading: '3. Do Not Share Sensitive Personal Information',
        paragraphs: [
          'For your own safety and privacy, never type sensitive personal or financial data into Tango or Sage AI chats:',
        ],
        bullets: [
          'Do not enter passwords, OTP codes, bank PINs, Easypaisa/JazzCash MPINs, or card numbers.',
          'Do not paste CNIC/B-Form numbers, full home street addresses, or private family documents.',
          'Do not use Sage AI to cheat during live graded assessments or to generate harmful/inappropriate content.',
        ],
      },
    ],
  },

  // 11. Child Safety & Parental Consent
  {
    id: 'child-safety',
    path: '/policies/child-safety',
    title: 'Child Safety & Parental Consent',
    shortTitle: 'Child Safety & Parents',
    category: 'Safety, AI & Support',
    icon: 'heart-handshake',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'Our commitment to safeguarding students under 18, involving parents and guardians, maintaining safe teacher-student communication, and reporting any concern.',
    highlights: [
      'Many Matric, FSc, and O/A Level students are under 18 — student safety comes first.',
      'Parents and guardians should be aware of enrollment and may review progress anytime.',
      'Teacher-student communication must stay strictly academic on official academy channels.',
      'Report any safety concern immediately to administration for urgent review.',
    ],
    sections: [
      {
        id: 'parental-awareness',
        heading: '1. Students Under 18 & Parental Consent',
        paragraphs: [
          'Because a large portion of SHS Virtual Academy learners are school and college students under the age of 18, we encourage parents and legal guardians to review our policies, participate in enrollment, and provide a parent/guardian email or contact number during registration.',
          'Parents may contact administration at any time to verify their child’s enrollment, check attendance, or request updates/deletion of their child’s account.',
        ],
      },
      {
        id: 'safe-communication',
        heading: '2. Safe Communication With Teachers & Staff',
        paragraphs: [
          'All academic communication between teachers and students must remain respectful, transparent, and strictly related to coursework:',
        ],
        bullets: [
          'Use official Scholario portal chats, live class sessions, and official academy support channels.',
          'Teachers will never ask students for account passwords, personal photos, private home addresses, or inappropriate personal details.',
          'Live classrooms are monitored and governed by our Student Code of Conduct.',
        ],
      },
      {
        id: 'reporting-concerns',
        heading: '3. How to Report a Safety Concern',
        paragraphs: [
          'If a student or parent ever experiences or witnesses inappropriate behavior, bullying, unsafe messaging, or any safeguarding concern, please report it immediately so administration can investigate urgently:',
        ],
        bullets: [
          `Urgent Admin Email: ${POLICY_CONTACTS.adminEmail}`,
          `Academy Support Email: ${POLICY_CONTACTS.academyEmail}`,
          `WhatsApp Helpline: ${POLICY_CONTACTS.whatsappRaw}`,
        ],
        callout: {
          title: 'Priority Handling',
          body: 'All child safety and harassment reports are treated confidentially and escalated immediately to SHS Virtual Academy leadership.',
          tone: 'warning',
        },
      },
    ],
  },

  // 12. Complaints & Support / Grievance
  {
    id: 'grievance',
    path: '/policies/grievance',
    aliases: ['/policies/complaints', '/policies/support'],
    title: 'Complaints & Support (Grievance Policy)',
    shortTitle: 'Complaints & Support',
    category: 'Safety, AI & Support',
    icon: 'message-square-warning',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'How students and parents can report technical issues, fee disputes, academic concerns, or formal complaints, along with expected response times and official contacts.',
    highlights: [
      'Official Admin Email: shsvirtualadmin@gmail.com',
      'Official Academy Email: shs.academy.virtual@gmail.com',
      'Official WhatsApp Support: +923058969050',
      'General replies within 24 business hours; formal grievances resolved within 2–3 business days.',
    ],
    sections: [
      {
        id: 'how-to-report',
        heading: '1. How to Report a Problem or Complaint',
        paragraphs: [
          'If you face any issue with live classes, fee verification, test grading, portal access, teacher feedback, or conduct, please reach out directly through our official channels and include:',
        ],
        bullets: [
          'Student’s full name, registered email address, and board/grade.',
          'A brief summary of the issue and the date it occurred.',
          'Supporting screenshots (such as a payment receipt, error screen, or chat screenshot) if applicable.',
        ],
      },
      {
        id: 'expected-reply-time',
        heading: '2. Expected Reply & Resolution Time',
        paragraphs: [
          'Our support team operates Monday to Saturday, 9:00 AM – 9:00 PM PKT (Asia/Karachi):',
        ],
        bullets: [
          'General Support & Fee Queries: Initial response typically within 24 business hours.',
          'Formal Academic or Conduct Grievances: Acknowledged within 24 hours and investigated by administration within 2–3 business days.',
          'Urgent Safety Issues: Prioritized immediately upon receipt.',
        ],
      },
      {
        id: 'official-contacts',
        heading: '3. Official Support & Grievance Contacts',
        paragraphs: [
          'Always verify that you are contacting our official SHS Virtual Academy addresses listed below:',
        ],
        bullets: [
          `Administration & Formal Grievances: ${POLICY_CONTACTS.adminEmail}`,
          `Student Support & Admissions: ${POLICY_CONTACTS.academyEmail}`,
          `WhatsApp Support: ${POLICY_CONTACTS.whatsappRaw} (${POLICY_CONTACTS.supportHours})`,
        ],
        callout: {
          title: 'Escalation Assurance',
          body: 'If your issue is not resolved after an initial reply, mark the subject line "Escalation – Grievance" and email shsvirtualadmin@gmail.com for direct leadership review.',
          tone: 'gold',
        },
      },
    ],
  },

  // 13. Cookies & Local Storage Notice
  {
    id: 'cookies',
    path: '/cookies',
    aliases: ['/cookie-policy', '/policies/cookies'],
    title: 'Cookies & Local Storage Notice',
    shortTitle: 'Cookies & Local Storage',
    category: 'Core Legal',
    icon: 'cookie',
    lastUpdated: ORIGINAL_POLICY_LAST_UPDATED,
    summary:
      'A short notice explaining how Scholario uses essential browser cookies and local storage to keep you signed in and remember your interface preferences.',
    highlights: [
      'Used strictly for authentication, security, theme/UI preferences, and smooth loading.',
      'No third-party advertising trackers or cross-site ad cookies.',
      'Clearing browser cookies or site storage will simply sign you out and reset preferences.',
    ],
    sections: [
      {
        id: 'what-we-store',
        heading: '1. Essential Cookies & Browser Storage',
        paragraphs: [
          'Scholario uses minimal, strictly necessary cookies and browser storage (localStorage / sessionStorage) so the portal works reliably on mobile and desktop:',
        ],
        bullets: [
          'Login Session & Security: Keeps your Supabase authentication session active safely while you move between classes, notes, and tests.',
          'Preferences & Navigation State: Remembers sidebar layout, sound mute setting for Tango, and dismissed notices.',
          'Performance & Offline Resilience: Caches essential app assets so pages load quickly even on slower mobile connections.',
        ],
      },
      {
        id: 'no-ad-tracking',
        heading: '2. No Advertising Trackers',
        paragraphs: [
          'We do not use third-party advertising networks, behavioral ad cookies, or sell browsing activity across external websites.',
        ],
      },
      {
        id: 'managing-storage',
        heading: '3. Managing or Clearing Browser Storage',
        paragraphs: [
          'You can clear or block cookies and local storage at any time through your browser settings. Please note that disabling essential storage may prevent you from staying signed into the Scholario student, teacher, or admin portal.',
        ],
      },
    ],
  },
];

export const POLICY_MAP: Record<PolicyId, PolicyDefinition> = ACADEMY_POLICIES.reduce(
  (acc, policy) => {
    acc[policy.id] = policy;
    return acc;
  },
  {} as Record<PolicyId, PolicyDefinition>
);

export function getPolicyById(id: PolicyId): PolicyDefinition {
  return POLICY_MAP[id];
}

export function getPolicyByPath(pathname: string): PolicyDefinition | undefined {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return ACADEMY_POLICIES.find(
    (p) => p.path === clean || (p.aliases && p.aliases.includes(clean))
  );
}
