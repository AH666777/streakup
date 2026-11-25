import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  base: './', // 相对路径，便于静态托管在任意子目录
  server: { port: 5180, open: true }
})
