import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'

const proxyConfig = {
  '/api': {
    target: 'https://backend:5000',
    secure: false,
    changeOrigin: true
  },
  '/ws': {
    target: 'https://backend:5000',
    secure: false,
    ws: true,
    changeOrigin: true
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    basicSsl()
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-recharts',
              test: /node_modules[\\/](recharts|d3-|victory-vendor)/
            },
            {
              name: 'vendor-chess',
              test: /node_modules[\\/](chess\.js|react-chessboard|react-dnd|dnd-core)/
            },
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler)/
            }
          ]
        }
      }
    }
  },
  server: {
    port: 5173,
    host: true,
    allowedHosts: true,
    proxy: proxyConfig
  },
  preview: {
    port: 5173,
    host: true,
    allowedHosts: true,
    proxy: proxyConfig
  }
})
