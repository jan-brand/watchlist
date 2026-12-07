import { useState } from 'react';
import { currentTheme, toggleTheme } from '../theme';

export function ThemeToggle() {
  const [theme, setTheme] = useState(currentTheme());

  return (
    <button
      type="button"
      className="theme-toggle"
      title={theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}
      aria-label={theme === 'dark' ? 'Zu hellem Design wechseln' : 'Zu dunklem Design wechseln'}
      onClick={() => setTheme(toggleTheme())}
    >
      {theme === 'dark' ? '☀' : '☽'}
    </button>
  );
}
