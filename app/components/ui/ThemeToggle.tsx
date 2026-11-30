'use client';

import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../ThemeContext';
import { twMerge } from 'tailwind-merge';

interface ThemeToggleProps {
  className?: string;
  showLabel?: boolean;
  collapsed?: boolean;
}

export function ThemeToggle({ className, showLabel = false, collapsed = false }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const label = isDark ? 'Light Mode' : 'Dark Mode';

  if (showLabel) {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        title={collapsed ? label : `Switch to ${label}`}
        aria-label={`Switch to ${label}`}
        className={twMerge(
          'w-full flex items-center py-2 text-sm font-medium text-industrial-400 hover:text-industrial-50 hover:bg-obsidian-800/70 rounded transition-all duration-200 whitespace-nowrap overflow-hidden',
          collapsed ? 'justify-center px-0' : 'px-3',
          className
        )}
      >
        {isDark ? (
          <Sun className="w-4 h-4 shrink-0 text-steelgold-500" />
        ) : (
          <Moon className="w-4 h-4 shrink-0 text-electric-500" />
        )}
        <span
          className={`transition-all duration-300 whitespace-nowrap overflow-hidden ${
            collapsed ? 'w-0 opacity-0 ml-0' : 'w-auto opacity-100 ml-2'
          }`}
        >
          {label}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={`Switch to ${label}`}
      aria-label={`Switch to ${label}`}
      className={twMerge(
        'p-2 rounded bg-obsidian-800 border border-obsidian-600 text-industrial-300 hover:text-industrial-50 hover:border-electric-500 transition-colors flex items-center justify-center',
        className
      )}
    >
      {isDark ? (
        <Sun className="w-4 h-4 text-steelgold-500" />
      ) : (
        <Moon className="w-4 h-4 text-electric-500" />
      )}
    </button>
  );
}
