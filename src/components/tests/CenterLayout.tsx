import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Files,
  Timer,
  CalendarDays,
  ChartNoAxesColumn,
  PenLine,
  ArrowUpRight,
  Clock3,
  Check,
  BookOpen,
} from 'lucide-react';
import SessionCenter from './SessionCenter';
import './center.css';

type Props = {
  role: 'student' | 'teacher' | 'admin';
  children: ReactNode;
  count: number;
  grade?: string;
  busy: boolean;
  action?: ReactNode;
  results?: ReactNode;
  writing?: ReactNode;
  ielts?: boolean;
};

export default function CenterLayout({
  role,
  children,
  count,
  grade,
  busy,
  action,
  results,
  writing,
  ielts,
}: Props) {
  const [params, setParams] = useSearchParams();
  const [live, setLive] = useState(0);
  const tabs = [
    { key: 'class-test', label: 'Class tests', icon: Files },
    ...(!ielts
      ? [
          { key: 'timed', label: 'Timed tests', icon: Timer },
          { key: 'schedule', label: 'Schedule', icon: CalendarDays },
        ]
      : []),
    ...(results
      ? [{ key: 'student-results', label: 'Results', icon: ChartNoAxesColumn }]
      : []),
    ...(writing
      ? [{ key: 'ielts-writing', label: 'IELTS writing', icon: PenLine }]
      : []),
  ];
  const raw = params.get('tab');
  const tab =
    tabs.find(
      (t) =>
        t.key ===
        (raw === 'results'
          ? 'student-results'
          : raw === 'ielts'
            ? 'ielts-writing'
            : raw),
    )?.key || 'class-test';
  function go(key: string) {
    const next = new URLSearchParams(params);
    if (key === 'class-test') next.delete('tab');
    else next.set('tab', key);
    setParams(next, { preventScrollReset: true });
  }
  const staff = role !== 'student';
  return (
    <div className="tc-root">
      <header className="tc-head">
        <div className="tc-intro">
          <svg className="tc-mark" viewBox="0 0 150 112" aria-hidden="true">
            <circle cx="82" cy="57" r="48" fill="#ffe8a6" />
            <g transform="rotate(12 80 55)">
              <rect
                x="49"
                y="14"
                width="67"
                height="87"
                rx="7"
                fill="#e6ac20"
              />
            </g>
            <g
              transform="rotate(-9 77 54)"
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              <rect
                x="41"
                y="10"
                width="68"
                height="88"
                rx="7"
                fill="#fff"
                stroke="#293444"
                strokeWidth="2"
              />
              <rect x="52" y="23" width="35" height="5" rx="2" fill="#303b4a" />
              {[40, 56, 72].map((y) => (
                <g key={y}>
                  <circle cx="56" cy={y} r="4.8" fill="#ffda69" />
                  <path
                    d={`M53 ${y}l2 2 5-6`}
                    stroke="#303b4a"
                    strokeWidth="1.8"
                    fill="none"
                  />
                  <path d={`M68 ${y}h28`} stroke="#c3cbd4" strokeWidth="3.6" />
                </g>
              ))}
            </g>
            <g
              transform="rotate(35 111 67)"
              stroke="#293444"
              strokeWidth="2"
              strokeLinejoin="round"
            >
              <path d="M105 32h12v53l-6 12-6-12Z" fill="#ffcd41" />
              <path d="M105 85h12l-6 12Z" fill="white" />
              <path d="M105 40h12M111 45v36" />
            </g>
            <path
              d="M17 54h13m-6-7v14m95-47h10m-5-5v10"
              stroke="#ce9200"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
          <div className="tc-caption">
            <span className="tc-tag">
              <BookOpen size={14} />{' '}
              {role === 'admin'
                ? 'Administration'
                : staff
                  ? 'Teaching'
                  : grade
                    ? 'Class ' + grade
                    : 'Student'}
            </span>
            <span className="tc-slash">/</span> Assessments
          </div>
          <div className="tc-heading">
            <div>
              <h1>Testing Center</h1>
              <p>
                {role === 'admin'
                  ? 'Publish papers, manage deadlines and review submissions.'
                  : staff
                    ? 'Set timed tests and review your classes’ work.'
                    : 'Find your next test, submit answers and check feedback.'}
              </p>
            </div>
            {tab === 'class-test' && action}
          </div>
        </div>
        <nav aria-label="Testing Center sections" className="tc-nav">
          {tabs.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              id={role + '-tab-' + key}
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => go(key)}
            >
              <Icon size={17} strokeWidth={2} />
              {label}
              {key === 'class-test' && <span>{busy ? '…' : count}</span>}
              {key === 'timed' && live > 0 && (
                <span className="tc-live">{live} live</span>
              )}
            </button>
          ))}
        </nav>
      </header>
      <div hidden={tab !== 'class-test'} className="tc-classes">
        {!ielts && live > 0 && (
          <button className="tc-now" onClick={() => go('timed')}>
            <Clock3 size={18} />
            {live} timed {live === 1 ? 'test is' : 'tests are'} open now{' '}
            <ArrowUpRight size={16} />
          </button>
        )}
        {children}
      </div>
      {!ielts && (
        <SessionCenter
          grade={grade}
          view={tab}
          onLive={setLive}
          navigate={go}
        />
      )}
      {tab === 'student-results' && (
        <section className="tc-results">
          <h2>
            <Check size={20} /> Written test results
          </h2>
          {results}
        </section>
      )}
      {tab === 'ielts-writing' && writing}
    </div>
  );
}
