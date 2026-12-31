import { Moon, Sun } from 'lucide-react';

type Props = {
  theme: 'light' | 'dark';
  onToggle: () => void;
  compact?: boolean;
};

export function ThemeToggle({ theme, onToggle, compact = false }: Props) {
  const nextTheme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className={`school-theme-toggle${compact ? ' is-compact' : ''}`}
      onClick={onToggle}
      aria-label={`Switch to ${nextTheme} mode`}
      aria-pressed={theme === 'dark'}
      title={`Switch to ${nextTheme} mode`}
    >
      {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
      <span>{theme === 'dark' ? 'Light' : 'Dark'} mode</span>
    </button>
  );
}
