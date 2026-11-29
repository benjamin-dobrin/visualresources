# Website editor

A Cloudflare Worker that lets someone non-technical edit visualresources.net by clicking on it.
It asks for a password, shows the live site with every editable word outlined and a
"Replace photo" button on every photo, and **Publish** commits the changes to this repo in
one commit. The GitHub Pages workflow then rebuilds the live site in about 2 minutes.

Which text and photos are editable is decided in the site itself: see the comment at the top
of `src/lib/site.ts`.

## Secrets

Set once with `npx wrangler secret put <NAME>` from this folder:

- `EDITOR_PASSWORD`: the password the editor asks for. Changing it logs everyone out.
- `GITHUB_TOKEN`: a fine-grained GitHub token with access to **only** this repository and
  **Contents: Read and write**, nothing else. It expires yearly; when it does, Publish says
  "The editor's GitHub access has expired" until a new one is set.

## Deploy

```
npm install
npx wrangler login
npm run deploy
```

## Try it locally

Put `EDITOR_PASSWORD=...` and `GITHUB_TOKEN=...` in `.dev.vars` (ignored by git), then run
`npm run dev -- --var WEBSITE_BRANCH:<a test branch>` so test publishes do not reach the live site.
