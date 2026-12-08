/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        cst: {
          base: 'var(--cst-base)',
          panel: 'var(--cst-panel)',
          elev: 'var(--cst-elev)',
          border: 'var(--cst-border)',
          borderHi: 'var(--cst-border-hi)',
          teal: '#0EA5A4',
          tealSoft: '#5EEAD4',
          crit: '#EF4444',
          warn: '#F59E0B',
          info: '#38BDF8',
          ok: '#10B981',
          ink: 'var(--cst-ink)',
          muted: 'var(--cst-muted)',
          dim: 'var(--cst-dim)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
}
