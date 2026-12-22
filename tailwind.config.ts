import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './src/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      zIndex: {
        'deep': '-10',
        'canvas': '0',
        'base': '10',
        'decor': '20',
        'panel': '30',
        'header': '40',
        'holo': '50', 
        'game-overlay': '60', 
        'breach': '70',       
        'mobile': '80',       
        'joystick': '90',     
        'boot': '100',        
        'bomb': '120',        
        'backdrop': '150',    
        'modal': '200',       
        'debug': '10000',
        'cursor': '20000',
      },
      colors: {
        'primary-green': {
          light: '#7FF65F',
          DEFAULT: 'rgba(96, 196, 68, 1)',
          dim: '#1bb930ff',
          dark: '#217e10ff',
        },
        'latent-purple': {
          light: '#BC86BA',
          DEFAULT: '#9E4EA5',
          dim: '#822B8A',
          deep: '#350E3A',
        },
        'service-pink': {
          DEFAULT: '#FFCCFF', // Updated to #FFCCFF
          dim: '#C21CC2',
        },
        'service-cyan': {
          DEFAULT: '#00F0FF', 
          dim: '#008ba3',
        },
        'alert-yellow': {
          DEFAULT: '#eae747ff',
        },
        'critical-red': {
          DEFAULT: '#FF003C', 
        },
        'muted-gray': '#27282A',
        'void-black': '#050505',
        'game': {
          turret: { base: '#78F654', glow: '#C2FE9A' },
          bullet: { plasma: '#FFFFFF', trail: '#78F654' },
          enemy: { seeker: '#9E4EA5', eater: '#FF003C', boss: '#F7D277' },
          hud: { text: '#78F654', warning: '#FF003C' },
          vfx: { spark: '#FFFFFF', damage: '#FF003C' }
        }
      },
      fontFamily: {
        header: ['var(--font-montserrat)', 'sans-serif'],
        mono: ['Courier New', 'Courier', 'monospace'],
        tech: ['var(--font-jetbrains)', 'monospace'],
      },
      animation: {
        'spin-slow': 'spin 3s linear infinite',
      },
    },
  },
  plugins: [],
}
export default config
