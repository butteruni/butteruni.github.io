import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const stringArray = z
  .union([z.array(z.string()), z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (!val) return [];
    return Array.isArray(val) ? val.filter(Boolean) : [val];
  });

const posts = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/posts' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    updated: z.coerce.date().optional(),
    permalink: z.string().optional(),
    categories: stringArray,
    tags: stringArray,
    mathjax: z.boolean().optional().default(false),
    description: z.string().optional(),
    featured: z.boolean().optional().default(false),
  }),
});

const models = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/models' }),
  schema: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    date: z.coerce.date(),
    tags: stringArray,
    /**
     * Supports:
     * - Relative path inside GCS bucket (e.g. "characters/hero.glb")
     * - Full URL (https://...)
     * - Built-in procedural demo ("procedural:pbr-studio" | "procedural:shader-gallery")
     */
    modelPath: z.string(),
    envPath: z.string().optional(),
    thumbnail: z.string().optional(),
    background: z.enum(['studio', 'dark', 'light']).optional().default('studio'),
    exposure: z.number().optional().default(1.05),
    autoRotate: z.boolean().optional().default(true),
    cameraPosition: z.tuple([z.number(), z.number(), z.number()]).optional(),
    cameraTarget: z.tuple([z.number(), z.number(), z.number()]).optional(),
    stats: z
      .object({
        triangles: z.string().optional(),
        textures: z.string().optional(),
        compression: z.string().optional(),
        source: z.string().optional(),
      })
      .optional(),
    featured: z.boolean().optional().default(false),
  }),
});

export const collections = { posts, models };
