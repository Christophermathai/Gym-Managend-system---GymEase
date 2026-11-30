/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Space Grotesk"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      colors: {
        obsidian: {
          950: 'rgb(var(--color-obsidian-950) / <alpha-value>)',
          900: 'rgb(var(--color-obsidian-900) / <alpha-value>)',
          850: 'rgb(var(--color-obsidian-850) / <alpha-value>)',
          800: 'rgb(var(--color-obsidian-800) / <alpha-value>)',
          750: 'rgb(var(--color-obsidian-750) / <alpha-value>)',
          700: 'rgb(var(--color-obsidian-700) / <alpha-value>)',
          650: 'rgb(var(--color-obsidian-650) / <alpha-value>)',
          600: 'rgb(var(--color-obsidian-600) / <alpha-value>)',
          500: 'rgb(var(--color-obsidian-500) / <alpha-value>)',
          400: 'rgb(var(--color-obsidian-400) / <alpha-value>)',
        },
        industrial: {
          600: 'rgb(var(--color-industrial-600) / <alpha-value>)',
          500: 'rgb(var(--color-industrial-500) / <alpha-value>)',
          450: 'rgb(var(--color-industrial-450) / <alpha-value>)',
          400: 'rgb(var(--color-industrial-400) / <alpha-value>)',
          300: 'rgb(var(--color-industrial-300) / <alpha-value>)',
          250: 'rgb(var(--color-industrial-250) / <alpha-value>)',
          200: 'rgb(var(--color-industrial-200) / <alpha-value>)',
          100: 'rgb(var(--color-industrial-100) / <alpha-value>)',
          50: 'rgb(var(--color-industrial-50) / <alpha-value>)',
        },
        electric: {
          400: 'rgb(var(--color-electric-400) / <alpha-value>)',
          500: 'rgb(var(--color-electric-500) / <alpha-value>)',
          600: 'rgb(var(--color-electric-600) / <alpha-value>)',
        },
        steelgold: {
          400: 'rgb(var(--color-steelgold-400) / <alpha-value>)',
          500: 'rgb(var(--color-steelgold-500) / <alpha-value>)',
          600: 'rgb(var(--color-steelgold-600) / <alpha-value>)',
        }
      },
      borderRadius: {
        'sm': '1px',
        DEFAULT: '2px',
        'md': '4px',
        'lg': '4px',
        'xl': '6px',
        '2xl': '8px',
        '3xl': '8px',
        'full': '9999px',
      }
    },
  },
  plugins: [],
}
