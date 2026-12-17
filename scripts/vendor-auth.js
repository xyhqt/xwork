import { mkdir, copyFile } from 'node:fs/promises';
const version = '2.120.0';
const root = new URL('../vendor/', import.meta.url);
await mkdir(root, { recursive: true });
await copyFile(new URL('../node_modules/@supabase/supabase-js/dist/umd/supabase.js', import.meta.url), new URL(`supabase-${version}.js`, root));
await copyFile(new URL('../node_modules/@supabase/supabase-js/LICENSE', import.meta.url), new URL('supabase-LICENSE', root));
