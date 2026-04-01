/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        black: '#000000',
        'glass-white': 'rgba(255,255,255,0.06)',
        'glass-border': 'rgba(255,255,255,0.10)',
        'neon-green': '#00FF87',
        'neon-gold': '#FFD700',
        'neon-green-dim': '#00cc6a',
      },
      backdropBlur: {
        xl: '24px',
        '2xl': '40px',
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      animation: {
        pulse: 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'pulse-green': 'pulseGreen 2s ease-in-out infinite',
        'glow': 'glow 2s ease-in-out infinite alternate',
      },
      keyframes: {
        pulseGreen: {
          '0%, 100%': { boxShadow: '0 0 0px #00FF87' },
          '50%': { boxShadow: '0 0 24px #00FF87, 0 0 48px #00FF8740' },
        },
        glow: {
          '0%': { textShadow: '0 0 4px #00FF87' },
          '100%': { textShadow: '0 0 16px #00FF87, 0 0 32px #00FF8760' },
        },
      },
      backgroundImage: {
        'gradient-radial': 'radial-gradient(var(--tw-gradient-stops))',
        'glass-gradient': 'linear-gradient(135deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.02) 100%)',
      },
    },
  },
  plugins: [],
};
