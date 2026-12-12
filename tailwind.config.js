/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'Segoe UI', 'sans-serif'],
        serif: ['Georgia', 'Cambria', 'serif'],
      },
      colors: {
        paper: '#faf9f6',
        ink: '#1c1e21',
        accent: {
          DEFAULT: 'rgb(var(--accent-rgb) / <alpha-value>)',
          hover: 'rgb(var(--accent-hover-rgb) / <alpha-value>)',
        },
      },
      boxShadow: {
        book: '0 1px 2px rgba(16,24,40,.08), 0 8px 24px -12px rgba(16,24,40,.25)',
        lift: '0 4px 8px rgba(16,24,40,.08), 0 16px 32px -12px rgba(16,24,40,.30)',
      },
    },
  },
  plugins: [],
};
