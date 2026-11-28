// Plugins
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import Fonts from 'unplugin-fonts/vite'
import Layouts from 'vite-plugin-vue-layouts'
import Vue from '@vitejs/plugin-vue'
import VueRouter from 'unplugin-vue-router/vite'
import Vuetify, { transformAssetUrls } from 'vite-plugin-vuetify'
import { VitePWA } from 'vite-plugin-pwa'
//import { TDesignResolver } from 'unplugin-vue-components/resolvers'

// Utilities
import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath, URL } from 'node:url'
import vueDevTools from 'vite-plugin-vue-devtools'
import {handwritingAssets} from './scripts/handwriting-assets.js'
import {deploymentDeclaration} from './scripts/deployment-declaration.js'

// The anonymous diagnostic must work before the PWA is installed and without external fonts.
function appHtmlOnly(plugin) {
  const hook = plugin.transformIndexHtml
  if (!hook) return plugin
  const transform = typeof hook === 'function' ? hook : hook.handler
  return {...plugin, transformIndexHtml: {
    order: hook.order,
    handler(html, context) {
      if (context.path === '/connection-check.html') return html
      return transform.call(this, html, context)
    },
  }}
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  // Public page metadata uses the frontend origin, independently of the API server.
  const siteUrl = new URL(env.VITE_SITE_ORIGIN || 'https://newfires.top')
  if (!['http:', 'https:'].includes(siteUrl.protocol)
    || siteUrl.username || siteUrl.password
    || siteUrl.pathname !== '/' || siteUrl.search || siteUrl.hash) {
    throw new Error('VITE_SITE_ORIGIN must be an HTTP(S) origin without credentials, path, query or fragment.')
  }
  const socialImageUrl = new URL('/pwa/image/social-icon-512x512.png', siteUrl).href
  const analyticsModule = env.VITE_ENABLE_ANALYTICS === 'true'
    ? './src/utils/analyticsEnabled.js'
    : './src/utils/analyticsDisabled.js'
  const productionOnlyExcludes = [
    '**/debug.vue',
    '**/debug-*.vue',
    '**/socket-debugger.vue',
  ]

  return ({
  base: './',
  // This is a single-page app. Test builds and documentation HTML are not entries.
  optimizeDeps: { entries: ['index.html'] },
  plugins: [
    handwritingAssets(),
    deploymentDeclaration(),
    {
      name: 'site-metadata',
      transformIndexHtml(_html, context) {
        if (context.path === '/connection-check.html') return []
        return [
          { tag: 'link', attrs: { rel: 'canonical', href: siteUrl.href } },
          { tag: 'meta', attrs: { property: 'og:url', content: siteUrl.href } },
          { tag: 'meta', attrs: { property: 'og:image', content: socialImageUrl } },
          { tag: 'meta', attrs: { name: 'twitter:image', content: socialImageUrl } },
        ]
      },
    },
    VueRouter({
      // 调试页只参与开发构建，生产包不生成对应路由或异步代码块。
      exclude: mode === 'development'
        ? []
        : productionOnlyExcludes,
    }),
    mode === 'development' && vueDevTools(),
    Layouts(),
    Vue({
      template: { transformAssetUrls }
    }),
    VitePWA({
      registerType: 'autoUpdate',
      devOptions: {
        navigateFallback: 'index.html',
        enabled: false,
        suppressWarnings: true,
      },

      lang: 'zh-CN',
      injectRegister: 'auto',
      strategies: 'generateSW',


      workbox: {
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        globPatterns: [
          // 音频由下方 sound-cache 按需缓存。不要把整套声音塞进
          // precache，否则首次安装/更新 PWA 时会一次性下载全部 MP3。
          '**/*.{js,css,html,ico,png,svg,webmanifest,txt,json,woff2}',
        ],
        // The retained legacy banner is not used by the app or current share metadata.
        globIgnores: ['sounds/**', 'backgrounds/**', 'banner.png', 'handwriting/**', 'downloads/npeduconsole/**', 'connection-check.html', '.well-known/npclassworks-deployment.json'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [
          /^\/connection-check\.html$/,
          /^\/downloads\/npeduconsole\//,
          /^\/\.well-known\//,
          /\/handwriting\//,
          /^\/api\//,
          /^\/accounts\//,
          /^\/kv\//,
          /^\/apps\//,
          /^\/devices\//,
          /^\/auth\//,
          /^\/auto-auth\//,
          /^\/socket\.io\//,
          /^\/metrics(?:\/|$)/,
          /^\/check(?:\/|$)/,
          /^\/ready(?:\/|$)/,
        ],
        runtimeCaching: [
          {
            urlPattern: ({url, sameOrigin}) => sameOrigin &&
              (url.pathname.startsWith('/downloads/npeduconsole/') ||
                ['/connection-check.html', '/.well-known/npclassworks-deployment.json'].includes(url.pathname)),
            handler: 'NetworkOnly',
          },
          {
            // Preparation alone writes SHA-verified receipts. A delayed raw
            // CacheFirst write must never overwrite its verified response.
            // Workbox serializes these matchers into the service worker.
            urlPattern: ({url, sameOrigin, request}) => sameOrigin &&
              url.href.startsWith(new self.URL('handwriting/r19/', self.registration.scope).href) &&
              request.headers.get('X-Handwriting-Prepare') === '1',
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({url, sameOrigin}) => sameOrigin &&
              url.href.startsWith(new self.URL('handwriting/r19/', self.registration.scope).href),
            handler: 'CacheFirst',
            options: {cacheName: 'npclassworks-handwriting-r19', cacheableResponse: {statuses: [200]}},
          },
          {
            // 后端接口和 Socket.IO 必须始终走网络。此规则不能限制为
            // sameOrigin：生产环境允许把前端和 API 分别部署到不同域名。
            // 否则跨域 API 会落入下方 external-resources 缓存，造成权限
            // 响应陈旧，甚至在同一浏览器切换账号时串用认证数据。
            urlPattern: ({ url }) => {
              return [
                '/api/',
                '/accounts/',
                '/kv/',
                '/apps/',
                '/devices/',
                '/auth/',
                '/auto-auth/',
                '/socket.io/',
              ].some((prefix) => url.pathname.startsWith(prefix)) ||
                url.pathname === '/metrics' ||
                url.pathname === '/check' ||
                url.pathname === '/ready';
            },
            handler: 'NetworkOnly',
          },
          {
            // Full images are cached explicitly only after selection and decoding.
            urlPattern: ({url, sameOrigin}) => sameOrigin && url.pathname.includes('/backgrounds/full/'),
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({url, sameOrigin}) => sameOrigin && url.pathname.includes('/backgrounds/thumbs/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'background-thumbnails-v1',
              expiration: {maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 60},
              cacheableResponse: {statuses: [200]},
            },
          },
          {
            urlPattern: ({ url, sameOrigin }) => {
              return sameOrigin && url.pathname.startsWith('/assets/');
            },
            handler: 'CacheFirst',
            options: {
              cacheName: 'assets-cache',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 60 * 60 * 24 * 60 // 60 天
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: ({ url, sameOrigin }) => {
              return sameOrigin && url.pathname.startsWith('/sounds/');
            },
            handler: 'CacheFirst',
            options: {
              cacheName: 'sound-cache',
              expiration: {
                maxEntries: 80,
                maxAgeSeconds: 60 * 60 * 24 * 30 // 30 天
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: ({ url, sameOrigin }) => {
              return sameOrigin && url.pathname.startsWith('/pwa/');
            },
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'pwa-cache',
              expiration: {
                maxEntries: 50,
                maxAgeSeconds: 60 * 60 * 24 * 7 // 7 天
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            // 匹配当前域名下除了上述规则外的所有请求
            urlPattern: ({ url, sameOrigin }) => {
              if (!sameOrigin) return false;
              const path = url.pathname;
              const backendPrefixes = [
                '/api/',
                '/accounts/',
                '/kv/',
                '/apps/',
                '/devices/',
                '/auth/',
                '/auto-auth/',
                '/socket.io/',
              ];
              if (
                backendPrefixes.some((prefix) => path.startsWith(prefix)) ||
                path === '/metrics' ||
                path === '/check' ||
                path === '/ready'
              ) return false;
              // 排除已经由其他规则处理的路径
              return !(
                path.includes('/assets/') ||
                path.includes('/pwa/') ||
                path.includes('/sounds/')
              );
            },
            handler: 'NetworkFirst',
            options: {
              cacheName: 'other-resources',
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 // 1 天
              },
              networkTimeoutSeconds: 10,
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
        ],
        additionalManifestEntries: [],
        clientsClaim: true,
        skipWaiting: true,
        importScripts: ['sw-cache-manager.js']
      },
      manifest: {
        id: '7C24F2B3.ClassworksPWA',
        name: 'NPClassworks 作业板',
        short_name: 'NPClassworks',
        description: '支持行政班、走班、教师工作台与班级大屏的统一作业板。',
        theme_color: '#212121',
        background_color: '#212121',
        lang: 'zh-CN',
        dir: 'ltr',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone', 'minimal-ui', 'fullscreen'],
        start_url: './',
        scope: './',
        orientation: 'any',
        categories: ['education', 'productivity', 'utilities'],
        prefer_related_applications: false,
        launch_handler: {
          client_mode: 'navigate-existing',
        },
        screenshots: [
          {
            src: './images/1.jpeg',
            sizes: '1901x1080',
            type: 'image/jpeg',
            form_factor: 'wide',
            label: 'NPClassworks 作业板主界面',
          },
          {
            src: './images/2.jpeg',
            sizes: '1901x1080',
            type: 'image/jpeg',
            form_factor: 'wide',
            label: 'NPClassworks 设置与管理界面',
          },
        ],
        file_handlers: [
          {
            action: './?file-handler=true',
            accept: {
              'application/octet-stream': ['.csb', '.csi'],
              'application/x-classworks-backup': ['.csb'],
              'application/x-classworks-install': ['.csi'],
            },
          },
        ],
        protocol_handlers: [
          {
            protocol: 'cs',
            url: './?protocol=%s',
          },
        ],
        icons: [
          {
            src: './pwa/image/pwa-64x64.png',
            sizes: '64x64',
            type: 'image/png'
          },
          {
            src: './pwa/image/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: './pwa/image/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          },
          {
            src: './pwa/image/maskable-icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          },
          {
            src: './pwa/image/maskable-icon-1024x1024.png',
            sizes: '1024x1024',
            type: 'image/png',
            purpose: 'maskable'
          }
        ],
        shortcuts: [
          {
            name: '随机点名',
            short_name: '随机点名',
            url: './#random-picker',
            icons: [
              {
                src: './pwa/image/pwa-64x64.png',
                sizes: '64x64',
                type: 'image/png'
              }
            ]
          },
        ],
      }
    }).map(appHtmlOnly),
    // https://github.com/vuetifyjs/vuetify-loader/tree/master/packages/vite-plugin#readme
    Vuetify({
      autoImport: true,
      styles: {
        configFile: 'src/styles/settings.scss',
      },
    }),
    Components({
      // 排除已在 index.vue 中通过 defineAsyncComponent 手动懒加载的组件
      // 避免 unplugin-vue-components 生成冲突的静态 import
      directoryAsNamespace: false,
      globs: [
        'src/components/**/[A-Z]*.vue',
        // TimeCard 已用 defineAsyncComponent 注册；不要再把它发现为可
        // 自动导入组件，否则同一文件会同时生成静态和动态 import。
        '!src/components/NoiseMonitorDetail.vue',
      ],
      exclude: [/pages\/index\.vue$/],
    }),
    appHtmlOnly(Fonts({
      // Let CSS select a supported icon font. Auto-preloading every emitted
      // EOT/TTF/WOFF variant makes modern browsers download unused formats.
      custom: {preload: false},
      google: {
        families: [{
          name: 'Roboto',
          styles: 'wght@100;300;400;500;700;900',
        }],
      },
    })),
    AutoImport({
      imports: [
        'vue',
        'vue-router',
      ],
      eslintrc: {
        enabled: true,
      },
      vueTemplate: true,
    }),
  ],
  define: { 'process.env': {} },
  resolve: {
    alias: {
      'virtual:npclassworks-analytics': fileURLToPath(new URL(analyticsModule, import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url))
    },
    extensions: [
      '.js',
      '.json',
      '.jsx',
      '.mjs',
      '.ts',
      '.tsx',
      '.vue',
    ],
  },
  build: {
    // ===== Chunk 分割优化 =====
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      input: {app: 'index.html', connectionCheck: 'connection-check.html'},
      output: {
        manualChunks: {
          // 核心框架（极少变动，长缓存）
          'vendor-vue': ['vue', 'vue-router', 'pinia'],
          // UI 框架
          'vendor-vuetify': ['vuetify'],
          // 监控（异步加载，独立 chunk）
          // 'vendor-sentry': ['@sentry/vue'],
          // 实时通信
          'vendor-socket': ['socket.io-client'],
          // 通用工具库
          'vendor-utils': ['axios'],
        },
      },
    },
  },
  server: {
    port: 3031,
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/accounts': 'http://127.0.0.1:3000',
      '/check': 'http://127.0.0.1:3000',
      '/ready': 'http://127.0.0.1:3000',
      '/metrics': 'http://127.0.0.1:3000',
      '/socket.io': {
        target: 'http://127.0.0.1:3000',
        ws: true,
      },
    },
  },
  css: {
    preprocessorOptions: {
      sass: {
        api: 'modern-compiler',
      },
    },
  },
  })
})
