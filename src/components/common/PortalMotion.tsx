import React, { useEffect, useState } from 'react';
import './portal-motion.css';

// One timing contract for the shared workspace surfaces. Closing changes the
// application state immediately; only the inert visual shell stays briefly.
export const PORTAL_EXIT_MS = 380;

export function useAnimatedPresence(open: boolean, exitMs = PORTAL_EXIT_MS): boolean {
  const [retained, setRetained] = useState(open);
  useEffect(() => {
    if (open) {
      setRetained(true);
      return;
    }
    if (!retained) return;
    const reduced = typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setRetained(false);
      return;
    }
    const timer = window.setTimeout(() => setRetained(false), exitMs);
    return () => window.clearTimeout(timer);
  }, [open, retained, exitMs]);
  return open || retained;
}

export function motionState(open: boolean) {
  return open ? 'entering' : 'leaving';
}

export const AnimatedDisclosure: React.FC<{
  open: boolean;
  children: React.ReactNode | (() => React.ReactNode);
}> = ({ open, children }) => {
  const present = useAnimatedPresence(open);
  if (!present) return null;
  return (
    <div data-portal-motion="disclosure" data-motion-state={motionState(open)}
      aria-hidden={!open} inert={!open}>
      <div className="portal-disclosure-clip">{typeof children === 'function' ? children() : children}</div>
    </div>
  );
};

// For a standalone panel which already owns position, dimensions and ARIA.
export const AnimatedSurface: React.FC<{
  open: boolean;
  kind?: 'popover' | 'overlay' | 'sheet';
  children: React.ReactElement<any> | (() => React.ReactElement<any>);
}> = ({ open, kind = 'popover', children }) => {
  const present = useAnimatedPresence(open);
  if (!present) return null;
  const element = typeof children === 'function' ? children() : children;
  return React.cloneElement(element, {
    'data-portal-motion': kind,
    'data-motion-state': motionState(open),
    'aria-hidden': !open,
    inert: !open,
  });
};

// Keep valid table markup: animate the content inside a retained detail row,
// never place a div directly inside tbody.
export const AnimatedTableRow: React.FC<{
  open: boolean;
  children: React.ReactElement<any> | (() => React.ReactElement<any>);
}> = ({ open, children }) => {
  const present = useAnimatedPresence(open);
  if (!present) return null;
  const element = typeof children === 'function' ? children() : children;
  const cells = React.Children.map(element.props.children, (cell) => {
    if (!React.isValidElement<any>(cell)) return cell;
    return React.cloneElement(cell, {}, <AnimatedDisclosure open={open}>{cell.props.children}</AnimatedDisclosure>);
  });
  return React.cloneElement(element, {
    'data-portal-motion': 'table-row',
    'data-motion-state': motionState(open),
    'aria-hidden': !open,
    inert: !open,
  }, cells);
};

export const AnimatedMount: React.FC<{open:boolean; children: () => React.ReactNode}> = ({open,children}) => {
  const present = useAnimatedPresence(open);
  return present ? <>{children()}</> : null;
};
