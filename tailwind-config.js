tailwind.config = {
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
};

try {
  if (localStorage.getItem('safety_champion_theme_v1') === 'dark') {
    document.documentElement.classList.add('dark');
  }
} catch (err) {}
