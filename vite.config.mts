import { defineConfig } from 'vite'
import electron from 'vite-plugin-electron'

export default defineConfig({
  base: './',
  server: {
    port: 5174
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-three',
              test: /node_modules[\\/](three|skinview-utils)/
            },
            {
              name: 'vendor-skinview3d',
              test: /node_modules[\\/]skinview3d/
            },
            {
              name: 'vendor-markdown',
              test: /node_modules[\\/](marked|dompurify)/
            },
            {
              name: 'vendor-misc',
              test: /node_modules[\\/](falling-snow|easter-egg-collection|ko-co|electron-log)/
            }
          ]
        }
      }
    }
  },
  plugins: [
    electron([
      {
        entry: 'electron/main.ts'
      },
      {
        entry: 'electron/preload.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            emptyOutDir: false
          }
        },
        onstart(options) {
          options.reload()
        }
      }
    ])
  ]
})
