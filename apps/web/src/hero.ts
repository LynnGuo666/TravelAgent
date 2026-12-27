import { heroui } from '@heroui/theme'

export default heroui({
  defaultTheme: 'light',
  themes: {
    dark: {
      colors: {
        background: '#101b19',
        foreground: '#e7efeb',
        content1: '#192825',
        content2: '#233c33',
        content3: '#31443e',
        content4: '#405b51',
        divider: '#31443e',
        primary: {
          50: '#132e28',
          100: '#1b4034',
          200: '#235340',
          300: '#306850',
          400: '#4a8b71',
          500: '#62ac8e',
          600: '#86c9ad',
          700: '#a2dfc5',
          800: '#ccf4df',
          900: '#e7fff3',
          DEFAULT: '#a2dfc5',
          foreground: '#0f3027',
        },
        secondary: { DEFAULT: '#ffac79', foreground: '#331b12' },
        focus: '#ffac79',
      },
    },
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
