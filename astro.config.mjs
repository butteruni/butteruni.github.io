import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

export default defineConfig({
  site: 'https://butteruni.github.io',
  trailingSlash: 'ignore',
  integrations: [mdx(), sitemap()],
  markdown: {
    remarkPlugins: [remarkMath],
    rehypePlugins: [
      [
        rehypeKatex,
        {
          strict: false,
          throwOnError: false,
          macros: {
            '\\or': '\\lor',
            '\\and': '\\land',
          },
        },
      ],
    ],
    shikiConfig: {
      theme: 'github-light',
      wrap: false,
      langAlias: {
        C: 'cpp',
        'C++': 'cpp',
      },
    },
  },
  redirects: {
    '/2026/09/27/zzz-scene': '/2026/09/27/zzz-rendering-analysis/',
    '/2026/09/27/zzz-character': '/2026/09/27/zzz-rendering-analysis/#character-geometry',
    '/2026/09/27/genshin-scene': '/2026/09/27/genshin-rendering-analysis/',
    '/2026/09/27/genshin-character': '/2026/09/27/genshin-rendering-analysis/#face',
    '/2026/09/27/endfield-scene': '/2026/09/27/endfield-rendering-analysis/',
    '/2026/09/27/endfield-character': '/2026/09/27/endfield-rendering-analysis/#character',
  },
  vite: {
    build: {
      target: 'esnext',
    },
    optimizeDeps: {
      esbuildOptions: {
        target: 'esnext',
      },
    },
  },
});
