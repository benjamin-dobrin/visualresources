import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

// One JSON file per project: src/content/work/<slug>.json. Photos live in src/media
// and are referenced by path, so the editors can offer one media library.
const work = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/work' }),
  schema: () =>
    z.object({
      title: z.string(),
      client: z.string().default('[Client]'),
      city: z.string().default('[City]'),
      state: z.string().optional(),
      year: z.number().optional(),
      application: z.enum(['environments', 'exterior', 'events', 'campaign', 'construction', 'film', 'vehicles']),
      specs: z.string().default('[Size] · [Material] · [Qty] · [Install]'),
      summary: z.string().optional(),
      hero: z.string().optional(),
      gallery: z.array(z.string()).default([]),
      featured: z.boolean().default(false),
      order: z.number().default(99),
      draft: z.boolean().default(false),
      // The project story, as plain text. A blank line starts a new paragraph.
      brief: z.string().default(''),
      what_we_did: z.string().default(''),
      result: z.string().default(''),
    }),
});

export const collections = { work };
