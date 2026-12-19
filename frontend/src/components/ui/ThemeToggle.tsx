import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';

interface ThemeToggleProps {
  compact?: boolean;
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({ compact = false }) => {
  const { isDark, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#d8e2dc] bg-[#f4f7f5] px-2.5 text-xs font-medium text-[#1b5241] transition-colors hover:bg-[#e9efeb] whitespace-nowrap dark:border-[#2c5c4a] dark:bg-[#142d24] dark:text-white dark:hover:bg-[#1b3d30]"
    >
      {isDark ? (
        <Sun className="h-3.5 w-3.5 text-orange-300" />
      ) : (
        <Moon className="h-3.5 w-3.5 text-emerald-700 dark:text-green-300" />
      )}
      {!compact && <span>{isDark ? 'Light' : 'Dark'}</span>}
    </button>
  );
};
