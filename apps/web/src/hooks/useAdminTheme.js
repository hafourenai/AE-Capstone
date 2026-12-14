import { useEffect } from 'react';

export function useAdminTheme(themeMode, setSystemDark) {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [setSystemDark]);

  useEffect(() => {
    localStorage.setItem('admin-theme', themeMode);
  }, [themeMode]);
}
