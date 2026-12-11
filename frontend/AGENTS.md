<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->

- Frontend-only; all data via typed axios services in src/lib/api.ts against VITE_API_BASE_URL with cookie auth (withCredentials) — backend is a separate Express API.
- Exactly two pages (/login, /dashboard); / redirects. Do not add more routes — product requirement.
