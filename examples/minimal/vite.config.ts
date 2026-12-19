import { defineConfig } from 'vite'
import { hedhop } from 'hedhop/vite'

export default defineConfig({
  plugins: [hedhop()],
})
