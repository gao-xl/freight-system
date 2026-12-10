import { computed, ref } from 'vue';

const STORAGE_KEY = 'freight-theme';
const theme = ref('light');

function applyTheme(next) {
  const val = next === 'dark' ? 'dark' : 'light';
  theme.value = val;
  if (typeof document !== 'undefined') {
    const el = document.documentElement;
    el.setAttribute('data-theme', val);
    el.classList.toggle('dark', val === 'dark');
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(STORAGE_KEY, val);
  }
}

export function initTheme() {
  let saved = 'light';
  if (typeof localStorage !== 'undefined') {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') {
      saved = stored;
    } else if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    ) {
      saved = 'dark';
    }
  }
  applyTheme(saved);
  return saved;
}

export function useTheme() {
  const isDark = computed(() => theme.value === 'dark');
  const setTheme = (val) => applyTheme(val);
  const toggleTheme = () => applyTheme(theme.value === 'dark' ? 'light' : 'dark');
  return { theme, isDark, setTheme, toggleTheme };
}
