import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.js'

export default mergeConfig(viteConfig, defineConfig({
  test: {
    exclude: ['playwright/**', '**/node_modules/**', '**/dist/**'],
  },
}))
