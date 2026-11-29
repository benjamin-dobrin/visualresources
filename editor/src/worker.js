/**
 * Click-to-edit editor for visualresources.net, running as a Cloudflare Worker.
 *
 * - Asks for one password, then shows the live site with an editing toolbar added.
 * - Publishing commits the changed JSON files and photos to the website repo in one commit;
 *   the repo's GitHub Pages workflow then rebuilds the live site.
 *
 * Settings (wrangler.jsonc): WEBSITE_REPO, WEBSITE_BRANCH, LIVE_SITE.
 * Secrets (`npx wrangler secret put <NAME>`): EDITOR_PASSWORD, GITHUB_TOKEN.
 */
import pageEditorScript from './page-editor.browser.js';

const SESSION_COOKIE = 'vr_editor_session';
const SESSION_DAYS = 30;
const PAGE_EDITOR_SCRIPT_PATH = '/__editor/page-editor.js';
const MAX_TEXT_LENGTH = 5000;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

/** Which repo file each marker prefix (`site:…`, `pages:…`, `work/<slug>:…`) refers to. */
function repoPathForFile(fileId) {
  if (fileId === 'site') return 'src/data/site.json';
  if (fileId === 'pages') return 'src/data/pages.json';
  const project = fileId.match(/^work\/([a-z0-9-]+)$/);
  if (project) return `src/content/work/${project[1]}.json`;
  return null;
}

/** Splits a marker such as "pages:process.steps.0.title" into its file and key path, or returns null. */
function parseField(field) {
  const match = typeof field === 'string' && field.match(/^(site|pages|work\/[a-z0-9-]+):([a-z0-9_]+(?:\.[a-z0-9_]+)*)$/);
  return match ? { fileId: match[1], keyPath: match[2] } : null;
}

/** Folder under src/media where a new photo for this file is stored. */
function mediaFolderForFile(fileId) {
  return fileId.startsWith('work/') ? fileId : 'site';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/login') {
      return request.method === 'POST' ? handleLogin(request, env) : loginPage();
    }
    if (url.pathname === PAGE_EDITOR_SCRIPT_PATH) {
      return new Response(pageEditorScript, { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
    }

    const loggedIn = await hasValidSession(request, env);
    if (url.pathname === '/api/publish') {
      if (!loggedIn) return jsonResponse({ error: 'You have been logged out. Reload the page and log in again.' }, 401);
      if (request.method !== 'POST') return jsonResponse({ error: 'Use POST.' }, 405);
      return handlePublish(request, env);
    }
    if (!loggedIn) return Response.redirect(`${url.origin}/login`, 302);

    return proxyLiveSite(request, env);
  },
};

// ---------- Login ----------

function loginPage(errorMessage = '') {
  const error = errorMessage ? `<p class="error">${errorMessage}</p>` : '';
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Website editor</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f6f2ea; color: #201c1b; font: 17px/1.5 system-ui, sans-serif; }
  form { background: #fff; padding: 36px; width: min(360px, calc(100vw - 32px)); box-sizing: border-box; display: flex; flex-direction: column; gap: 14px; box-shadow: 0 2px 12px rgba(0,0,0,.08); }
  h1 { margin: 0; font-size: 22px; }
  input, button { font: inherit; padding: 12px; border-radius: 6px; }
  input { border: 1px solid #b9b2a6; }
  button { background: #c8102e; color: #fff; border: 0; cursor: pointer; font-weight: 600; }
  .error { color: #c8102e; margin: 0; }
</style></head><body>
<form method="post" action="/login">
  <h1>Edit the website</h1>
  ${error}
  <input type="password" name="password" placeholder="Password" autocomplete="current-password" required autofocus>
  <button type="submit">Log in</button>
</form></body></html>`,
    { status: errorMessage ? 401 : 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } },
  );
}

async function handleLogin(request, env) {
  const form = await request.formData();
  const password = String(form.get('password') ?? '');
  if (!(await isSameText(password, env.EDITOR_PASSWORD))) {
    // Slows down anyone guessing passwords.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return loginPage('That password is not right.');
  }
  const expiresAt = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  const sessionValue = `${expiresAt}.${await sign(String(expiresAt), env.EDITOR_PASSWORD)}`;
  return new Response(null, {
    status: 302,
    headers: {
      location: '/',
      'set-cookie': `${SESSION_COOKIE}=${sessionValue}; Path=/; Max-Age=${SESSION_DAYS * 24 * 60 * 60}; HttpOnly; Secure; SameSite=Strict`,
    },
  });
}

/** A session is "<expiry time>.<signature>", signed with the password, so changing the password logs everyone out. */
async function hasValidSession(request, env) {
  const cookies = request.headers.get('cookie') ?? '';
  const sessionValue = cookies.match(new RegExp(`(?:^|; )${SESSION_COOKIE}=([^;]+)`))?.[1];
  if (!sessionValue) return false;
  const [expiresAt, signature] = sessionValue.split('.');
  if (!expiresAt || !signature || Number(expiresAt) < Date.now()) return false;
  return isSameText(signature, await sign(expiresAt, env.EDITOR_PASSWORD));
}

async function sign(message, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Compares two strings in constant time, so response timing does not reveal how much of a guess was right. */
async function isSameText(a, b) {
  const [hashA, hashB] = await Promise.all([a, b ?? ''].map((text) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
  return crypto.subtle.timingSafeEqual(hashA, hashB) && b !== undefined && b !== '';
}

// ---------- Showing the live site with the editor added ----------

async function proxyLiveSite(request, env) {
  const url = new URL(request.url);
  const liveResponse = await fetch(`${env.LIVE_SITE}${url.pathname}${url.search}`, {
    headers: { accept: request.headers.get('accept') ?? '*/*' },
    redirect: 'manual',
    cache: 'no-store',
  });

  const headers = new Headers(liveResponse.headers);
  headers.set('x-robots-tag', 'noindex');
  const redirectTarget = headers.get('location');
  if (redirectTarget?.startsWith(env.LIVE_SITE)) headers.set('location', redirectTarget.slice(env.LIVE_SITE.length) || '/');

  if (!(headers.get('content-type') ?? '').includes('text/html')) {
    return new Response(liveResponse.body, { status: liveResponse.status, headers });
  }
  headers.set('cache-control', 'no-store');
  const pageWithEditor = new HTMLRewriter()
    .on('body', { element: (body) => body.append(`<script src="${PAGE_EDITOR_SCRIPT_PATH}" defer></script>`, { html: true }) })
    .transform(new Response(liveResponse.body, { status: liveResponse.status, headers }));
  return pageWithEditor;
}

// ---------- Publishing ----------

/**
 * Request body: { textChanges: [{ field, value }], photoChanges: [{ field, base64 }] }
 * where `field` is a marker such as "pages:hero.lede" or "work/food-truck-wrap:hero".
 */
async function handlePublish(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'The changes could not be read. Reload the page and try again.' }, 400);
  }
  const textChanges = Array.isArray(body.textChanges) ? body.textChanges : [];
  const photoChanges = Array.isArray(body.photoChanges) ? body.photoChanges : [];
  if (textChanges.length + photoChanges.length === 0) return jsonResponse({ error: 'There is nothing to publish.' }, 400);
  if ([...textChanges, ...photoChanges].some((change) => !parseField(change?.field))) {
    return jsonResponse({ error: 'Some changes point at a part of the site that cannot be edited.' }, 400);
  }

  const github = gitHubClient(env);
  try {
    const commitUrl = await commitChanges(github, env, textChanges, photoChanges);
    return jsonResponse({ ok: true, commitUrl });
  } catch (error) {
    if (error instanceof EditorError) return jsonResponse({ error: error.message }, error.status);
    console.error(error);
    return jsonResponse({ error: 'Publishing failed for an unexpected reason. Try again in a minute, and tell Ben if it keeps happening.' }, 500);
  }
}

class EditorError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function commitChanges(github, env, textChanges, photoChanges) {
  // Read and commit against one fixed commit; if someone else publishes in between, the final
  // branch update is rejected instead of silently overwriting their change.
  const baseCommitSha = await github.latestCommitSha();
  const editedFiles = new Map(); // repo path -> parsed JSON
  const newPhotoFiles = []; // { path, base64 }

  async function fieldLocation(field) {
    const { fileId, keyPath } = parseField(field);
    const repoPath = repoPathForFile(fileId);
    if (!editedFiles.has(repoPath)) editedFiles.set(repoPath, JSON.parse(await github.readTextFile(repoPath, baseCommitSha)));
    const keys = keyPath.split('.');
    const lastKey = keys.pop();
    const parent = keys.reduce((node, key) => (node == null ? undefined : node[key]), editedFiles.get(repoPath));
    // Only existing text values can change, so an edit can never add or restructure content.
    if (parent == null || typeof parent[lastKey] !== 'string') throw new EditorError(`"${field}" is not an editable part of the site.`);
    return { fileId, keyPath, parent, lastKey };
  }

  for (const change of textChanges) {
    const { parent, lastKey } = await fieldLocation(change.field);
    if (typeof change.value !== 'string' || change.value.length > MAX_TEXT_LENGTH) throw new EditorError('One of the text changes is too long.');
    parent[lastKey] = change.value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim();
  }

  for (const [index, change] of photoChanges.entries()) {
    const { fileId, keyPath, parent, lastKey } = await fieldLocation(change.field);
    const bytes = base64ToBytes(change.base64);
    const extension = mediaExtension(bytes);
    // Only fields named "..._photo_or_video" can show a video; every other photo slot is image-only.
    const isAllowedVideo = extension === 'mp4' && lastKey.endsWith('photo_or_video');
    if (!extension || (extension === 'mp4' && !isAllowedVideo)) throw new EditorError('One of the photos is not a JPG, PNG or WebP image.');
    if (bytes.length > (isAllowedVideo ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES)) {
      throw new EditorError(isAllowedVideo ? 'The video is too large. Use one under 25 MB.' : 'One of the photos is too large. Use a photo under 10 MB.');
    }
    const fileName = `${lastKey}-${Date.now()}-${index}.${extension}`;
    const isClientLogo = fileId === 'site' && keyPath.startsWith('client_logos.');
    const folder = mediaFolderForFile(fileId);
    // Photos go through the site's image optimisation from src/media; videos and client logos
    // are served as they are from public/.
    const { repoPath, siteUrl } = isClientLogo
      ? { repoPath: `public/logos/${fileName}`, siteUrl: `/logos/${fileName}` }
      : isAllowedVideo
        ? { repoPath: `public/media/${folder}/${fileName}`, siteUrl: `/media/${folder}/${fileName}` }
        : { repoPath: `src/media/${folder}/${fileName}`, siteUrl: `/media/${folder}/${fileName}` };
    newPhotoFiles.push({ path: repoPath, base64: change.base64 });
    parent[lastKey] = siteUrl;
  }

  const files = [
    ...[...editedFiles].map(([path, data]) => ({ path, content: `${JSON.stringify(data, null, 2)}\n`, encoding: 'utf-8' })),
    ...newPhotoFiles.map(({ path, base64 }) => ({ path, content: base64, encoding: 'base64' })),
  ];
  const summary = [
    textChanges.length && `${textChanges.length} text change${textChanges.length === 1 ? '' : 's'}`,
    photoChanges.length && `${photoChanges.length} photo${photoChanges.length === 1 ? '' : 's'}`,
  ].filter(Boolean).join(', ');
  return github.commitFiles(files, `Website edit: ${summary}`, baseCommitSha);
}

function base64ToBytes(base64) {
  if (typeof base64 !== 'string') throw new EditorError('One of the photos could not be read.');
  try {
    return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
  } catch {
    throw new EditorError('One of the photos could not be read.');
  }
}

/** Identifies the image or video type from the file's first bytes, ignoring whatever the file claims to be. */
function mediaExtension(bytes) {
  const startsWith = (...signature) => signature.every((byte, i) => byte === null || bytes[i] === byte);
  if (startsWith(0xff, 0xd8, 0xff)) return 'jpg';
  if (startsWith(0x89, 0x50, 0x4e, 0x47)) return 'png';
  if (startsWith(0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50)) return 'webp';
  if (startsWith(null, null, null, null, 0x66, 0x74, 0x79, 0x70)) return 'mp4';
  return null;
}

// ---------- GitHub ----------

function gitHubClient(env) {
  const apiBase = `https://api.github.com/repos/${env.WEBSITE_REPO}`;

  async function call(method, path, body) {
    const response = await fetch(`${apiBase}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'website-editor',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401) throw new EditorError('The editor\'s GitHub access has expired. Ask Ben to renew the GitHub token.', 502);
    if (!response.ok) throw new Error(`GitHub ${method} ${path} failed: ${response.status} ${await response.text()}`);
    return response.json();
  }

  return {
    async latestCommitSha() {
      const branch = await call('GET', `/git/ref/heads/${env.WEBSITE_BRANCH}`);
      return branch.object.sha;
    },

    async readTextFile(path, commitSha) {
      const file = await call('GET', `/contents/${path}?ref=${commitSha}`);
      return new TextDecoder().decode(base64ToBytes(file.content.replace(/\n/g, '')));
    },

    /** Writes all files in one commit on top of `baseCommitSha`, then moves the branch to it. */
    async commitFiles(files, message, baseCommitSha) {
      const baseCommit = await call('GET', `/git/commits/${baseCommitSha}`);
      const tree = await call('POST', '/git/trees', {
        base_tree: baseCommit.tree.sha,
        tree: await Promise.all(files.map(async (file) => {
          const blob = await call('POST', '/git/blobs', { content: file.content, encoding: file.encoding });
          return { path: file.path, mode: '100644', type: 'blob', sha: blob.sha };
        })),
      });
      const commit = await call('POST', '/git/commits', { message, tree: tree.sha, parents: [baseCommitSha] });
      await call('PATCH', `/git/refs/heads/${env.WEBSITE_BRANCH}`, { sha: commit.sha, force: false });
      return commit.html_url;
    },
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}
