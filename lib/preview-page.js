/* Shared server-rendered Open Graph / Twitter preview page.
 *
 * Telegram and WhatsApp read the initial HTML response; they do not wait for
 * the SPA's JavaScript to rewrite <meta> tags. Keep this renderer free of
 * browser globals so every API preview route emits exactly the same tags.
 */

export const DEFAULT_PREVIEW_IMAGE = 'https://i.ibb.co/0yqS66nD/Chat-GPT-Image-Aug-17-2026-04-45-52-AM.png';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function cleanPreviewText(value, max = 240) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

/** Only absolute HTTPS images are suitable for social crawler previews. */
export function safePreviewImage(value, fallback = DEFAULT_PREVIEW_IMAGE) {
  const raw = String(value ?? '').trim();
  if (!raw) return fallback || '';
  try {
    const url = new URL(raw);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    if (url.protocol === 'https:' && hostname !== 'live.metahub.space' && url.username === '' && url.password === '') return url.toString();
  } catch {
    // fall through to the branded fallback
  }
  return fallback || '';
}

export function isSocialCrawlerRequest(req) {
  const agent = String(req?.headers?.['user-agent'] || req?.headers?.['User-Agent'] || '');
  return /whatsapp|telegram|facebookexternalhit|facebookcatalog|slackbot|discordbot|twitterbot|linkedinbot|googlebot|bingbot|bot\b/i.test(agent);
}

function safeJsonForScript(value) {
  return JSON.stringify(String(value || '')).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * Render a small, crawler-friendly landing page. `target` is deliberately
 * escaped for HTML and JSON separately; callers remain responsible for
 * allow-listing external destinations (the watch routes use relative ones).
 */
export function renderPreviewPage({
  title,
  description = '',
  image = DEFAULT_PREVIEW_IMAGE,
  secondaryImage = '',
  url = '',
  type = 'website',
  target = '',
  targetLabel = 'Open on Mizanflix Cinema',
  autoRedirect = false,
  siteName = 'Mizanflix Cinema'
} = {}) {
  const safeTitle = cleanPreviewText(title, 180) || 'Mizanflix Cinema';
  const safeDescription = cleanPreviewText(description, 300) || `Explore ${safeTitle} on Mizanflix Cinema.`;
  const safeImage = safePreviewImage(image);
  const safeSecondaryImage = safePreviewImage(secondaryImage, safeImage);
  const safeUrl = String(url || '');
  const safeTarget = String(target || '');
  const imageAlt = `${safeTitle} — Mizanflix Cinema`;
  const redirectScript = autoRedirect && safeTarget
    ? `\n<script>window.location.replace(${safeJsonForScript(safeTarget)});</script>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
<title>${escapeHtml(safeTitle)}</title>
<meta name="description" content="${escapeHtml(safeDescription)}">
<meta name="theme-color" content="#07080c">
<link rel="canonical" href="${escapeHtml(safeUrl)}">

<meta property="og:type" content="${escapeHtml(type)}">
<meta property="og:site_name" content="${escapeHtml(siteName)}">
<meta property="og:url" content="${escapeHtml(safeUrl)}">
<meta property="og:title" content="${escapeHtml(safeTitle)}">
<meta property="og:description" content="${escapeHtml(safeDescription)}">
<meta property="og:image" content="${escapeHtml(safeImage)}">
<meta property="og:image:secure_url" content="${escapeHtml(safeImage)}">
<meta property="og:image:alt" content="${escapeHtml(imageAlt)}">

<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(safeTitle)}">
<meta name="twitter:description" content="${escapeHtml(safeDescription)}">
<meta name="twitter:image" content="${escapeHtml(safeSecondaryImage)}">
<meta name="twitter:image:alt" content="${escapeHtml(imageAlt)}">

<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#07080c;color:#f0f2f8;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
  .card{max-width:520px;width:100%;background:#11141d;border:1px solid rgba(255,255,255,.09);border-radius:18px;overflow:hidden}
  .art{width:100%;aspect-ratio:16/9;object-fit:cover;background:#151822;display:block}
  .body{padding:22px}
  h1{font-size:22px;line-height:1.25;font-weight:800;margin-bottom:10px}
  p{font-size:14px;line-height:1.55;color:#aeb5c7}
  .btn{display:inline-flex;align-items:center;gap:8px;background:#e50914;color:#fff;font-weight:700;padding:12px 20px;border-radius:10px;text-decoration:none;font-size:14px;margin-top:18px}
</style>
</head>
<body>
  <main class="card">
    <img class="art" src="${escapeHtml(safeImage)}" alt="${escapeHtml(imageAlt)}">
    <div class="body">
      <h1>${escapeHtml(safeTitle)}</h1>
      <p>${escapeHtml(safeDescription)}</p>
      ${safeTarget ? `<a class="btn" href="${escapeHtml(safeTarget)}">▶ ${escapeHtml(targetLabel)}</a>` : ''}
    </div>
  </main>${redirectScript}
</body>
</html>`;
}
