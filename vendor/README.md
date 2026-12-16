Supabase JavaScript SDK 2.120.0, official UMD build (MIT).

Regenerate from the frontend repository root: npm ci && npm run vendor:auth
The SDK is loaded locally on demand; no third-party script CDN is used.

Tailwind CSS 3.4.17 (MIT) is compiled into `tailwind-3.4.17.min.css` so the page
does not fetch or execute the development CDN compiler. Its license is in
`tailwind-LICENSE`. Rebuild after adding utility classes, from the repository root:

```sh
npx --yes --package tailwindcss@3.4.17 tailwindcss --input styles/tailwind.css --output vendor/tailwind-3.4.17.min.css --minify
```

The scanned files are listed in `tailwind.config.cjs`; custom styles remain in
their existing stylesheets.

Font Awesome 4.7.0 by Dave Gandy (npm font-awesome@4.7.0).
The WOFF2 font is unchanged (SIL OFL 1.1). The CSS (MIT) references
only that local font and uses font-display: swap.
