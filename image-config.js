// Set this to the deployed Worker origin, without a trailing slash.
// No credentials belong in browser configuration.
window.XWORK_IMAGE_API = 'https://xwork-image-api.xwork-image-api.workers.dev';

// Public Supabase project settings only. Never put a secret/service_role key here.
window.XWORK_AUTH = {
    url: 'https://wkwnfzspbwvjieqojhhg.supabase.co',
    publishableKey: 'sb_publishable__aQhUHEbVRFe3OnMF8pQdA_zCC1XxYv'
};


// Keep the original endpoint for GitHub Pages and local previews.
if (window.location?.hostname === 'tools.xyh.com.de') {
    window.XWORK_IMAGE_API = 'https://api.xyh.com.de';
}
