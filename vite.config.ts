import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// Relative base: the same build works at a domain root and under /<repo>/ on GitHub Pages.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 800 },
  test: {
    include: ['tests/host/**/*.test.ts'],
    environment: 'node',
  },
})
