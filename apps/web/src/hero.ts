import { heroui } from '@heroui/theme'

export default heroui({
  defaultTheme: 'light',
  themes: {
    light: {
      colors: {
        background: '#f9f8f4',
        foreground: '#1d2925',
        primary: {
          50: '#f0f6f1',
          100: '#dfede3',
          200: '#c2dece',
          300: '#98c4ae',
          400: '#6ba185',
          500: '#48826a',
          600: '#306850',
          700: '#205848',
          800: '#123e33',
          900: '#0b3028',
          DEFAULT: '#123e33',
          foreground: '#ffffff',
        },
        secondary: { DEFAULT: '#b2512e', foreground: '#ffffff' },
        focus: '#b2512e',
      },
    },
  },
})
