import site from '../data/site.json';
import pages from '../data/pages.json';

/**
 * Every word and photo a non-technical editor can change lives in site.json, pages.json or
 * a project's JSON file. Elements showing one of those values carry a click-to-edit marker:
 * `data-edit="<file>:<path>"` for text and `data-edit-image="<file>:<path>"` for a photo.
 * <file> is `site` (src/data/site.json), `pages` (src/data/pages.json) or `work/<slug>`
 * (src/content/work/<slug>.json); <path> is the dotted key inside it, such as
 * `pages:process.steps.0.title`. The editor (editor/ in this repo) reads these markers;
 * visitors to the live site never see them.
 */
export { site, pages };

/** Turn a phone number as displayed ("484 351 8100") into a tap-to-call link. */
export function telHref(displayedNumber: string) {
  const digits = displayedNumber.replace(/\D/g, '');
  return `tel:+${digits.length === 10 ? `1${digits}` : digits}`;
}

/** Split plain text into paragraphs wherever there is a blank line. */
export function paragraphs(text: string) {
  return text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
}

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
/** Prefix an absolute site path with the deploy base so links work on the fork preview and in production. */
export const url = (path: string) => `${base}${path.startsWith('/') ? path : `/${path}`}`;

export const applications: Record<string, string> = {
  environments: 'Environments & interiors',
  exterior: 'Exterior & storefront',
  events: 'Events & exhibits',
  campaign: 'Campaign & retail graphics',
  construction: 'Construction & site',
  film: 'Film & set',
  vehicles: 'Vehicle graphics',
};

/** Placeholder tones for photos that have not been supplied yet. */
export const tones = ['stone', 'night', 'light', 'slate', 'brown', 'sand'] as const;
