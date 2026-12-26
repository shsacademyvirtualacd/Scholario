import React from 'react';
import { Calendar, FileCheck2, Home, Menu, Users, BookOpen, ClipboardCheck } from 'lucide-react';
import './portal-shell.css';

type PortalRole = 'admin' | 'teacher' | 'student';

const links = {
  admin: [
    { label: 'Overview', path: '/admin', icon: Home },
    { label: 'Students', path: '/admin/students', icon: Users },
    { label: 'Schedule', path: '/admin/schedule', icon: Calendar },
    { label: 'Tests', path: '/admin/tests', icon: FileCheck2 },
  ],
  teacher: [
    { label: 'Home', path: '/teacher', icon: Home },
    { label: 'Classes', path: '/teacher/schedule', icon: Calendar },
    { label: 'Attendance', path: '/teacher/attendance', icon: ClipboardCheck },
    { label: 'Tests', path: '/teacher/tests', icon: FileCheck2 },
  ],
  student: [
    { label: 'Home', path: '/student', icon: Home },
    { label: 'Classes', path: '/student/schedule', icon: Calendar },
    { label: 'Tests', path: '/student/tests', icon: FileCheck2 },
    { label: 'Notes', path: '/student/notes', icon: BookOpen },
  ],
} as const;

interface Props {
  role: PortalRole;
  onNavigate: (path: string) => void;
  isPathActive: (path: string) => boolean;
  canNavigate?: (path: string) => boolean;
  drawerOpen: boolean;
  onOpenMore: () => void;
  hidden?: boolean;
}

export default function PortalMobileNav({
  role, onNavigate, isPathActive, canNavigate = () => true,
  drawerOpen, onOpenMore, hidden = false,
}: Props) {
  const items = links[role];
  const current = items.some(({ path }) => isPathActive(path) && canNavigate(path));
  return (
    <nav className={`portal-mobile-nav${hidden || drawerOpen ? ' is-hidden' : ''}`} aria-hidden={hidden || drawerOpen} inert={hidden || drawerOpen} aria-label={`${role} quick navigation`}>
      {items.map(({ path, icon: Icon, label }) => {
        const disabled = !canNavigate(path);
        const active = !disabled && isPathActive(path);
        return (
          <button
            key={path}
            type="button"
            className={`portal-mobile-nav-button${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
            disabled={disabled}
            onClick={() => onNavigate(path)}
          >
            <span className="portal-mobile-nav-icon"><Icon size={21} aria-hidden="true" /></span>
            <span>{label}</span>
          </button>
        );
      })}
      <button
        type="button"
        className={`portal-mobile-nav-button${!current ? ' is-active' : ''}`}
        aria-label="More navigation options"
        aria-expanded={drawerOpen}
        aria-controls="portal-sidebar-nav"
        onClick={onOpenMore}
      >
        <span className="portal-mobile-nav-icon"><Menu size={21} aria-hidden="true" /></span>
        <span>More</span>
      </button>
    </nav>
  );
}
