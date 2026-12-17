Supabase JavaScript SDK 2.120.0, official UMD build (MIT).

Regenerate from the frontend repository root: npm ci && npm run vendor:auth
The SDK is loaded locally on demand; no third-party script CDN is used.

Tailwind CSS 3.4.17 (MIT) is compiled into `tailwind-3.4.17.min.css` so the page
does not fetch or execute the development CDN compiler. Its license is in
`tailwind-LICENSE`. From the repository root, run `npm ci` once, then:

```sh
npm run dev        # watch utility classes and refresh the browser automatically
npm run build:css  # rebuild only the stylesheet
npm run build      # prepare the full public site
```

The scanned files are listed in `tailwind.config.cjs`; custom styles remain in
their existing stylesheets.

Font Awesome 4.7.0 by Dave Gandy (npm font-awesome@4.7.0).
The WOFF2 font is unchanged (SIL OFL 1.1). The CSS (MIT) references
only that local font and uses font-display: swap.
