// Website tech-stack / SEO / security-header audit logic.
// No Apify dependency: fetch is injectable so everything is unit-testable.
// Scope guardrails: public homepage (the URL given) + robots.txt + sitemap
// existence + llms.txt existence only. No login, no crawling, no JS execution,
// no anti-bot bypass. robots.txt is respected by default.
export const USER_AGENT = 'WebsiteAuditBot/1.0 (+https://apify.com/store; public homepage audit)';
const AI_CRAWLERS = ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'CCBot', 'Bytespider', 'Applebot-Extended'];

export function isBlockedHost(hostname) {
    const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === 'metadata.google.internal') return true;
    if (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') && h.includes(':') || h.startsWith('fd') && h.includes(':')) return true;
    const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (m) {
        const [a, b] = [Number(m[1]), Number(m[2])];
        if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224) return true;
    }
    return false;
}

export function normalizeUrl(raw) {
    if (typeof raw !== 'string') return null;
    let s = raw.trim();
    if (!s) return null;
    if (s.includes('@') && !s.includes('://')) s = s.split('@').pop(); // email -> domain
    if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
    let u;
    try { u = new URL(s); } catch { return null; }
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    if (!u.hostname.includes('.') && !/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)) return null;
    if (isBlockedHost(u.hostname)) return null;
    u.hash = '';
    return u.toString();
}

// ---------- robots.txt ----------
export function parseRobots(text) {
    const groups = []; const sitemaps = [];
    let current = null;
    for (const rawLine of String(text || '').split(/\r?\n/)) {
        const line = rawLine.replace(/#.*$/, '').trim();
        if (!line) continue;
        const idx = line.indexOf(':');
        if (idx < 0) continue;
        const key = line.slice(0, idx).trim().toLowerCase();
        const value = line.slice(idx + 1).trim();
        if (key === 'sitemap') { if (value) sitemaps.push(value); continue; }
        if (key === 'user-agent') {
            if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
            current.agents.push(value.toLowerCase());
        } else if ((key === 'disallow' || key === 'allow') && current) {
            current.rules.push({ type: key, path: value });
        }
    }
    return { groups, sitemaps };
}

function robotsPatternMatches(pattern, path) {
    if (!pattern) return false;
    const anchored = pattern.endsWith('$');
    const body = (anchored ? pattern.slice(0, -1) : pattern)
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${body}${anchored ? '$' : ''}`).test(path);
}

export function robotsAllows(robots, userAgent, path = '/') {
    if (!robots?.groups?.length) return true;
    const ua = String(userAgent).toLowerCase();
    const specific = robots.groups.filter((g) => g.agents.some((a) => a !== '*' && ua.includes(a)));
    const groups = specific.length ? specific : robots.groups.filter((g) => g.agents.includes('*'));
    let best = null;
    for (const g of groups) for (const rule of g.rules) {
        if (rule.path && robotsPatternMatches(rule.path, path)) {
            if (!best || rule.path.length > best.path.length
                || (rule.path.length === best.path.length && rule.type === 'allow')) best = rule;
        }
    }
    return best ? best.type === 'allow' : true;
}

export function aiCrawlerAccess(robots) {
    const out = {};
    for (const bot of AI_CRAWLERS) out[bot] = robots ? (robotsAllows(robots, bot, '/') ? 'allowed' : 'blocked') : 'unknown';
    return out;
}

// ---------- HTML parsing (regex, no dependencies) ----------
const decode = (s) => String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).trim();
const attr = (tag, name) => {
    const m = tag.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
    return m ? decode(m[1] ?? m[2] ?? m[3] ?? '') : null;
};
const stripTags = (s) => decode(String(s || '').replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));

export function parseHtml(html, baseUrl) {
    const h = String(html || '');
    const metas = {};
    for (const tag of h.match(/<meta\b[^>]*>/gi) || []) {
        const key = (attr(tag, 'name') || attr(tag, 'property') || attr(tag, 'http-equiv') || '').toLowerCase();
        if (key && !(key in metas)) metas[key] = attr(tag, 'content');
    }
    let canonical = null; let favicon = null;
    for (const tag of h.match(/<link\b[^>]*>/gi) || []) {
        const rel = (attr(tag, 'rel') || '').toLowerCase();
        if (rel.includes('canonical')) canonical = attr(tag, 'href');
        if (rel.includes('icon') && !favicon) favicon = attr(tag, 'href');
    }
    const abs = (v) => { try { return v ? new URL(v, baseUrl).toString() : null; } catch { return v; } };
    const h1s = [...h.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => stripTags(m[1])).filter(Boolean);
    const headings = {};
    for (let i = 1; i <= 6; i++) headings[`h${i}`] = (h.match(new RegExp(`<h${i}\\b`, 'gi')) || []).length;
    const imgs = h.match(/<img\b[^>]*>/gi) || [];
    const imagesMissingAlt = imgs.filter((t) => !(attr(t, 'alt') || '').trim()).length;
    let internalLinks = 0; let externalLinks = 0;
    const baseHost = (() => { try { return new URL(baseUrl).hostname; } catch { return ''; } })();
    for (const tag of h.match(/<a\b[^>]*>/gi) || []) {
        const href = attr(tag, 'href');
        if (!href || href.startsWith('#') || /^(mailto|tel|javascript):/i.test(href)) continue;
        try { (new URL(href, baseUrl).hostname === baseHost ? internalLinks++ : externalLinks++); } catch { /* ignore */ }
    }
    const jsonLdTypes = [];
    for (const m of h.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
            const data = JSON.parse(m[1]);
            for (const item of Array.isArray(data) ? data : [data, ...(data['@graph'] || [])]) {
                if (item?.['@type']) jsonLdTypes.push(...[].concat(item['@type']));
            }
        } catch { /* malformed JSON-LD is itself a finding, handled via empty types */ }
    }
    const og = {}; const twitter = {};
    for (const [k, v] of Object.entries(metas)) {
        if (k.startsWith('og:')) og[k.slice(3)] = v;
        if (k.startsWith('twitter:')) twitter[k.slice(8)] = v;
    }
    const text = stripTags(h.replace(/<head[\s\S]*?<\/head>/i, ' '));
    return {
        title: stripTags((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]) || null,
        metaDescription: metas.description || null,
        canonical: abs(canonical),
        robotsMeta: metas.robots || null,
        viewport: metas.viewport || null,
        charset: (h.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i) || [])[1]?.toLowerCase() || null,
        lang: attr((h.match(/<html\b[^>]*>/i) || [''])[0], 'lang'),
        generator: metas.generator || null,
        h1: h1s[0] || null, h1Count: h1s.length, headings,
        wordCount: text ? text.split(/\s+/).length : 0,
        images: { total: imgs.length, missingAlt: imagesMissingAlt },
        links: { internal: internalLinks, external: externalLinks },
        openGraph: og, twitterCard: twitter,
        jsonLdTypes: [...new Set(jsonLdTypes)],
        favicon: abs(favicon),
    };
}

// ---------- tech fingerprints ----------
const SIGNATURES = [
    // [name, category, regex, evidence, confidence]
    ['WordPress', 'CMS', /wp-content|wp-includes|wp-json/i, 'wp-content/wp-includes path', 'high'],
    ['WooCommerce', 'E-commerce', /woocommerce|wc-ajax/i, 'WooCommerce assets', 'high'],
    ['Elementor', 'Page builder', /elementor/i, 'Elementor assets', 'high'],
    ['Yoast SEO', 'SEO plugin', /yoast/i, 'Yoast markup', 'high'],
    ['Rank Math', 'SEO plugin', /rank-math|rankmath/i, 'Rank Math markup', 'high'],
    ['Shopify', 'E-commerce', /cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i, 'Shopify CDN/theme', 'high'],
    ['Wix', 'CMS', /static\.wixstatic\.com|wix\.com/i, 'Wix static assets', 'high'],
    ['Squarespace', 'CMS', /squarespace\.com|static1\.squarespace/i, 'Squarespace assets', 'high'],
    ['Webflow', 'CMS', /webflow\.com|data-wf-/i, 'Webflow attributes', 'high'],
    ['Framer', 'CMS', /framerusercontent\.com|framer\.com/i, 'Framer assets', 'high'],
    ['Drupal', 'CMS', /Drupal\.settings|sites\/default\/files|content=\"Drupal/i, 'Drupal markers', 'medium'],
    ['Joomla', 'CMS', /\/media\/jui\/|content=\"Joomla/i, 'Joomla markers', 'medium'],
    ['Ghost', 'CMS', /ghost\.io|content=\"Ghost/i, 'Ghost markers', 'medium'],
    ['Magento', 'E-commerce', /Magento_|mage\/cookies|\/static\/frontend\//i, 'Magento markers', 'medium'],
    ['PrestaShop', 'E-commerce', /content=\"PrestaShop|\/modules\/ps_/i, 'PrestaShop markers', 'medium'],
    ['HubSpot', 'Marketing', /hs-scripts\.com|hsforms\.|js\.hs-/i, 'HubSpot scripts', 'high'],
    ['Next.js', 'Framework', /__NEXT_DATA__|\/_next\/static\//i, 'Next.js data/assets', 'high'],
    ['Nuxt', 'Framework', /__NUXT__|\/_nuxt\//i, 'Nuxt data/assets', 'high'],
    ['Gatsby', 'Framework', /___gatsby|gatsby-/i, 'Gatsby markers', 'high'],
    ['Angular', 'Framework', /ng-version=/i, 'ng-version attribute', 'high'],
    ['Vue.js', 'Framework', /__VUE__|vue\.global|data-v-[0-9a-f]{8}/i, 'Vue markers', 'medium'],
    ['Svelte', 'Framework', /svelte-[0-9a-z]{6}/i, 'Svelte scoped classes', 'medium'],
    ['React', 'Framework', /data-reactroot|react\.production|react-dom/i, 'React markers', 'medium'],
    ['jQuery', 'Library', /jquery[-.][\d.]|jquery\.min\.js/i, 'jQuery script', 'high'],
    ['Bootstrap', 'CSS framework', /bootstrap(?:\.min)?\.(?:css|js)/i, 'Bootstrap assets', 'high'],
    ['Tailwind CSS', 'CSS framework', /tailwindcss|tailwind\.config/i, 'Tailwind assets', 'medium'],
    ['Google Analytics', 'Analytics', /gtag\(|google-analytics\.com|G-[A-Z0-9]{8,}/i, 'GA tag', 'high'],
    ['Google Tag Manager', 'Analytics', /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]+/i, 'GTM container', 'high'],
    ['Matomo', 'Analytics', /matomo\.js|piwik/i, 'Matomo script', 'high'],
    ['Plausible', 'Analytics', /plausible\.io\/js/i, 'Plausible script', 'high'],
    ['Fathom', 'Analytics', /usefathom\.com/i, 'Fathom script', 'high'],
    ['Hotjar', 'Analytics', /static\.hotjar\.com/i, 'Hotjar script', 'high'],
    ['Microsoft Clarity', 'Analytics', /clarity\.ms\/tag/i, 'Clarity script', 'high'],
    ['Mixpanel', 'Analytics', /cdn\.mxpnl\.com|mixpanel\.init/i, 'Mixpanel script', 'medium'],
    ['Segment', 'Analytics', /cdn\.segment\.com/i, 'Segment script', 'high'],
    ['Meta Pixel', 'Marketing', /connect\.facebook\.net|fbq\(/i, 'Meta Pixel', 'high'],
    ['Intercom', 'Chat', /widget\.intercom\.io|intercomSettings/i, 'Intercom widget', 'medium'],
    ['Crisp', 'Chat', /client\.crisp\.chat/i, 'Crisp widget', 'high'],
    ['Drift', 'Chat', /js\.driftt\.com/i, 'Drift widget', 'high'],
    ['Zendesk', 'Chat', /static\.zdassets\.com|ekr\.zdassets/i, 'Zendesk widget', 'medium'],
    ['Tawk.to', 'Chat', /embed\.tawk\.to/i, 'Tawk widget', 'high'],
    ['Stripe', 'Payments', /js\.stripe\.com/i, 'Stripe.js', 'high'],
    ['PayPal', 'Payments', /paypal\.com\/sdk|paypalobjects/i, 'PayPal SDK', 'high'],
    ['Google Fonts', 'Fonts', /fonts\.googleapis\.com/i, 'Google Fonts', 'high'],
    ['Cloudflare', 'CDN', /cloudflare/i, 'Cloudflare header/asset', 'high'],
    ['Fastly', 'CDN', /fastly/i, 'Fastly header', 'medium'],
    ['Akamai', 'CDN', /akamai/i, 'Akamai header/asset', 'medium'],
    ['Amazon CloudFront', 'CDN', /cloudfront\.net/i, 'CloudFront asset', 'high'],
    ['Vercel', 'Hosting', /vercel/i, 'Vercel header/asset', 'medium'],
    ['Netlify', 'Hosting', /netlify/i, 'Netlify header/asset', 'medium'],
    ['PHP', 'Language', /php/i, 'PHP header/cookie', 'low'],
    ['ASP.NET', 'Framework', /asp\.net|__VIEWSTATE/i, 'ASP.NET markers', 'high'],
    ['Laravel', 'Framework', /laravel_session/i, 'Laravel cookie/marker', 'medium'],
    ['nginx', 'Server', /nginx/i, 'Server header', 'high'],
    ['Apache', 'Server', /apache/i, 'Server header', 'high'],
    ['LiteSpeed', 'Server', /litespeed/i, 'Server header', 'high'],
    ['Microsoft IIS', 'Server', /microsoft-iis/i, 'Server header', 'high'],
    ['Hugo', 'Static generator', /content=\"Hugo/i, 'Generator meta', 'medium'],
    ['Jekyll', 'Static generator', /content=\"Jekyll/i, 'Generator meta', 'medium'],
];

export function detectTech(html, headers = {}) {
    const headerText = Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\n');
    // Server/PHP/CDN signals must come from headers/cookies, not page copy.
    const headerOnly = new Set(['PHP', 'nginx', 'Apache', 'LiteSpeed', 'Microsoft IIS', 'Cloudflare', 'Fastly', 'Akamai', 'Vercel', 'Netlify', 'Laravel']);
    const found = [];
    for (const [name, category, re, evidence, confidence] of SIGNATURES) {
        const hay = headerOnly.has(name) ? headerText : `${html}\n${headerText}`;
        if (re.test(hay)) found.push({ name, category, confidence, evidence });
    }
    return found;
}

// ---------- scoring ----------
export function scoreSecurity({ isHttps, headers }) {
    const h = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const checks = {
        https: !!isHttps,
        hsts: !!h['strict-transport-security'],
        csp: !!h['content-security-policy'],
        xContentTypeOptions: /nosniff/i.test(h['x-content-type-options'] || ''),
        frameProtection: !!(h['x-frame-options'] || /frame-ancestors/i.test(h['content-security-policy'] || '')),
        referrerPolicy: !!h['referrer-policy'],
        permissionsPolicy: !!h['permissions-policy'],
        crossOriginOpenerPolicy: !!h['cross-origin-opener-policy'],
    };
    const weights = { https: 20, hsts: 15, csp: 20, xContentTypeOptions: 10, frameProtection: 10, referrerPolicy: 10, permissionsPolicy: 10, crossOriginOpenerPolicy: 5 };
    const score = Object.entries(weights).reduce((s, [k, w]) => s + (checks[k] ? w : 0), 0);
    const grade = score >= 95 ? 'A+' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F';
    const issues = [];
    if (!checks.https) issues.push({ severity: 'critical', code: 'no-https', message: 'Site is not served over HTTPS.' });
    if (checks.https && !checks.hsts) issues.push({ severity: 'medium', code: 'no-hsts', message: 'Missing Strict-Transport-Security (HSTS) header.' });
    if (!checks.csp) issues.push({ severity: 'high', code: 'no-csp', message: 'Missing Content-Security-Policy header.' });
    if (!checks.xContentTypeOptions) issues.push({ severity: 'medium', code: 'no-nosniff', message: 'Missing X-Content-Type-Options: nosniff.' });
    if (!checks.frameProtection) issues.push({ severity: 'medium', code: 'no-frame-protection', message: 'No clickjacking protection (X-Frame-Options / frame-ancestors).' });
    if (!checks.referrerPolicy) issues.push({ severity: 'low', code: 'no-referrer-policy', message: 'Missing Referrer-Policy header.' });
    if (!checks.permissionsPolicy) issues.push({ severity: 'low', code: 'no-permissions-policy', message: 'Missing Permissions-Policy header.' });
    return { score, grade, checks, issues };
}

export function scoreSeo({ parsed, httpStatus, robots, sitemap }) {
    let score = 100; const issues = [];
    const deduct = (pts, severity, code, message) => { score -= pts; issues.push({ severity, code, message }); };
    if (httpStatus !== 200) deduct(30, 'critical', 'http-status', `Homepage returned HTTP ${httpStatus}.`);
    if (!parsed.title) deduct(20, 'critical', 'no-title', 'Missing <title> tag.');
    else if (parsed.title.length < 10 || parsed.title.length > 60) deduct(5, 'low', 'title-length', `Title is ${parsed.title.length} characters (aim for 10-60).`);
    if (!parsed.metaDescription) deduct(15, 'high', 'no-meta-description', 'Missing meta description.');
    else if (parsed.metaDescription.length < 50 || parsed.metaDescription.length > 160) deduct(4, 'low', 'meta-description-length', `Meta description is ${parsed.metaDescription.length} characters (aim for 50-160).`);
    if (!parsed.canonical) deduct(8, 'medium', 'no-canonical', 'Missing canonical link.');
    if (parsed.h1Count === 0) deduct(10, 'high', 'no-h1', 'No H1 heading.');
    else if (parsed.h1Count > 1) deduct(5, 'medium', 'multiple-h1', `${parsed.h1Count} H1 headings (aim for exactly one).`);
    if (/noindex/i.test(parsed.robotsMeta || '')) deduct(25, 'critical', 'noindex', 'Homepage has a noindex robots meta tag.');
    if (!parsed.openGraph.title || !parsed.openGraph.description || !parsed.openGraph.image) deduct(8, 'medium', 'incomplete-og', 'Open Graph tags are incomplete (title/description/image) - social shares will look broken.');
    if (!parsed.viewport) deduct(8, 'medium', 'no-viewport', 'Missing viewport meta (mobile rendering).');
    if (!parsed.lang) deduct(4, 'low', 'no-lang', 'Missing lang attribute on <html>.');
    if (!parsed.charset) deduct(3, 'low', 'no-charset', 'Missing charset declaration.');
    if (!robots?.exists) deduct(5, 'medium', 'no-robots', 'No robots.txt found.');
    if (sitemap && !sitemap.exists) deduct(8, 'medium', 'no-sitemap', 'No XML sitemap found.');
    if (parsed.images.total >= 4 && parsed.images.missingAlt / parsed.images.total > 0.5) deduct(5, 'low', 'missing-alt', `${parsed.images.missingAlt}/${parsed.images.total} images are missing alt text.`);
    if (parsed.wordCount < 100) deduct(5, 'low', 'thin-content', `Only ~${parsed.wordCount} words of visible text on the homepage.`);
    if (!parsed.jsonLdTypes.length) deduct(3, 'low', 'no-structured-data', 'No JSON-LD structured data found.');
    return { score: Math.max(0, score), issues };
}

const HOOKS = {
    'no-https': 'Pitch: move the site to HTTPS - browsers flag it as "Not secure" today.',
    'no-csp': 'Pitch: security-header hardening (no Content-Security-Policy).',
    'no-meta-description': 'Pitch: SEO basics - the homepage has no meta description, so Google writes its own snippet.',
    'no-title': 'Pitch: SEO basics - the homepage has no title tag.',
    'no-h1': 'Pitch: on-page SEO - no H1 heading on the homepage.',
    'incomplete-og': 'Pitch: social sharing fix - Open Graph tags are incomplete, shared links look broken.',
    'no-sitemap': 'Pitch: technical SEO - no XML sitemap for search engines to crawl.',
    'no-robots': 'Pitch: technical SEO - no robots.txt.',
    'noindex': 'Urgent pitch: the homepage is set to noindex and invisible to Google.',
    'no-viewport': 'Pitch: mobile fix - no viewport meta, the site likely renders zoomed-out on phones.',
    'thin-content': 'Pitch: content/landing-page rewrite - the homepage has very little visible text.',
};

// ---------- fetching ----------
async function readCapped(res, capBytes) {
    if (res.body?.getReader) {
        const reader = res.body.getReader(); const chunks = []; let total = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > capBytes) { chunks.push(value.slice(0, value.length - (total - capBytes))); await reader.cancel().catch(() => {}); break; }
            chunks.push(value);
        }
        return new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
    }
    return (await res.text()).slice(0, capBytes);
}

function headersToObject(headers) {
    const out = {};
    if (headers?.forEach) headers.forEach((v, k) => { out[k.toLowerCase()] = v; });
    else Object.assign(out, headers || {});
    return out;
}

async function fetchWithRedirects(fetchFn, url, { timeoutMs, capBytes }) {
    const chain = []; let current = url;
    for (let hop = 0; hop <= 5; hop++) {
        const started = Date.now();
        const res = await fetchFn(current, {
            redirect: 'manual',
            headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.5' },
            signal: AbortSignal.timeout(timeoutMs),
        });
        const headers = headersToObject(res.headers);
        if ([301, 302, 303, 307, 308].includes(res.status) && headers.location) {
            const next = new URL(headers.location, current);
            chain.push({ url: current, status: res.status, location: next.toString() });
            if (!['http:', 'https:'].includes(next.protocol) || isBlockedHost(next.hostname)) throw new Error(`Blocked redirect to ${next.hostname}`);
            current = next.toString();
            continue;
        }
        const body = await readCapped(res, capBytes);
        return { finalUrl: current, status: res.status, headers, body, redirectChain: chain, responseTimeMs: Date.now() - started };
    }
    throw new Error('Too many redirects (>5)');
}

const emptyResult = (inputUrl, url, status, extra = {}) => ({
    inputUrl, url, finalUrl: null, domain: url ? new URL(url).hostname : null,
    status, checkedAt: new Date().toISOString(), chargeable: false,
    httpStatus: null, redirectChain: [], responseTimeMs: null, contentType: null, htmlBytes: null,
    title: null, metaDescription: null, canonical: null, robotsMeta: null, lang: null,
    h1: null, h1Count: null, headings: null, wordCount: null, images: null, links: null,
    openGraph: null, twitterCard: null, jsonLdTypes: [], favicon: null, generator: null,
    technologies: [], cms: null, analytics: [],
    seoScore: null, securityScore: null, securityGrade: null, overallScore: null, grade: null,
    securityHeaders: null, robots: null, sitemap: null, llmsTxt: null,
    issues: [], outreachHooks: [], error: null, ...extra,
});

export async function auditSite(rawUrl, {
    fetchFn = fetch, timeoutMs = 10000, respectRobots = true,
    checkRobotsSitemap = true, checkLlmsTxt = true,
} = {}) {
    const url = normalizeUrl(rawUrl);
    if (!url) return emptyResult(rawUrl, null, 'invalid', { error: 'Invalid or blocked URL (only public http/https sites are checked).' });
    const origin = new URL(url).origin;
    const path = new URL(url).pathname || '/';

    // robots.txt first (also the source of sitemap discovery).
    let robotsParsed = null; let robotsInfo = null;
    if (checkRobotsSitemap || respectRobots) {
        try {
            const r = await fetchWithRedirects(fetchFn, `${origin}/robots.txt`, { timeoutMs, capBytes: 512_000 });
            const exists = r.status === 200 && !/text\/html/i.test(r.headers['content-type'] || '');
            if (exists) robotsParsed = parseRobots(r.body);
            robotsInfo = {
                exists, url: `${origin}/robots.txt`, httpStatus: r.status,
                sitemapsDeclared: robotsParsed?.sitemaps || [],
                aiCrawlers: aiCrawlerAccess(robotsParsed),
                allowsThisAudit: robotsParsed ? robotsAllows(robotsParsed, USER_AGENT, path) : true,
            };
        } catch (e) {
            robotsInfo = { exists: false, url: `${origin}/robots.txt`, httpStatus: null, sitemapsDeclared: [], aiCrawlers: aiCrawlerAccess(null), allowsThisAudit: true, error: e.message };
        }
    }
    if (respectRobots && robotsInfo && !robotsInfo.allowsThisAudit) {
        return emptyResult(rawUrl, url, 'skipped_robots', {
            robots: robotsInfo,
            error: 'robots.txt disallows this path for generic crawlers; homepage not fetched (respectRobots=true).',
        });
    }

    let page;
    try {
        page = await fetchWithRedirects(fetchFn, url, { timeoutMs, capBytes: 2_000_000 });
    } catch (e) {
        return emptyResult(rawUrl, url, 'error', { chargeable: true, robots: robotsInfo, error: e.message });
    }

    // Sitemap existence: declared in robots.txt first, then the usual path.
    let sitemapInfo = null;
    if (checkRobotsSitemap) {
        const candidates = [...(robotsInfo?.sitemapsDeclared || []), `${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`]
            .filter((c, i, a) => a.indexOf(c) === i).slice(0, 3);
        sitemapInfo = { exists: false, url: null, httpStatus: null, type: null, locCountSampled: null, declaredInRobots: (robotsInfo?.sitemapsDeclared || []).length > 0 };
        for (const candidate of candidates) {
            try {
                const cUrl = normalizeUrl(candidate);
                if (!cUrl) continue;
                const r = await fetchWithRedirects(fetchFn, cUrl, { timeoutMs, capBytes: 512_000 });
                const isXml = /<urlset|<sitemapindex/i.test(r.body);
                if (r.status === 200 && isXml) {
                    sitemapInfo = {
                        exists: true, url: r.finalUrl, httpStatus: r.status,
                        type: /<sitemapindex/i.test(r.body) ? 'index' : 'urlset',
                        locCountSampled: (r.body.match(/<loc>/gi) || []).length,
                        declaredInRobots: sitemapInfo.declaredInRobots,
                    };
                    break;
                }
                sitemapInfo.httpStatus = r.status;
            } catch { /* try next candidate */ }
        }
    }

    let llmsInfo = null;
    if (checkLlmsTxt) {
        try {
            const r = await fetchWithRedirects(fetchFn, `${origin}/llms.txt`, { timeoutMs, capBytes: 128_000 });
            llmsInfo = { exists: r.status === 200 && r.body.trim().length > 0 && !/^\s*</.test(r.body), url: `${origin}/llms.txt`, httpStatus: r.status };
        } catch (e) { llmsInfo = { exists: false, url: `${origin}/llms.txt`, httpStatus: null, error: e.message }; }
    }

    const parsed = parseHtml(page.body, page.finalUrl);
    const technologies = detectTech(page.body, page.headers);
    const security = scoreSecurity({ isHttps: page.finalUrl.startsWith('https:'), headers: page.headers });
    const seo = scoreSeo({ parsed, httpStatus: page.status, robots: robotsInfo, sitemap: sitemapInfo });
    const issues = [...seo.issues, ...security.issues];
    if (page.responseTimeMs > 1500) issues.push({ severity: 'medium', code: 'slow-response', message: `Homepage HTML took ${page.responseTimeMs} ms to respond.` });
    const overallScore = Math.round(seo.score * 0.6 + security.score * 0.4);
    const hooks = [...new Set(issues.map((i) => HOOKS[i.code]).filter(Boolean))].slice(0, 5);
    if (page.responseTimeMs > 1500) hooks.push(`Pitch: speed work - the homepage HTML alone took ${(page.responseTimeMs / 1000).toFixed(1)}s.`);

    return {
        ...emptyResult(rawUrl, url, 'checked'),
        chargeable: true,
        finalUrl: page.finalUrl, domain: new URL(page.finalUrl).hostname,
        httpStatus: page.status, redirectChain: page.redirectChain,
        responseTimeMs: page.responseTimeMs,
        contentType: page.headers['content-type'] || null,
        htmlBytes: Buffer.byteLength(page.body),
        title: parsed.title, metaDescription: parsed.metaDescription, canonical: parsed.canonical,
        robotsMeta: parsed.robotsMeta, lang: parsed.lang, h1: parsed.h1, h1Count: parsed.h1Count,
        headings: parsed.headings, wordCount: parsed.wordCount, images: parsed.images, links: parsed.links,
        openGraph: parsed.openGraph, twitterCard: parsed.twitterCard, jsonLdTypes: parsed.jsonLdTypes,
        favicon: parsed.favicon, generator: parsed.generator,
        technologies,
        cms: technologies.find((t) => t.category === 'CMS' || t.category === 'E-commerce')?.name || null,
        analytics: technologies.filter((t) => t.category === 'Analytics').map((t) => t.name),
        seoScore: seo.score, securityScore: security.score, securityGrade: security.grade,
        overallScore, grade: overallScore >= 90 ? 'A' : overallScore >= 75 ? 'B' : overallScore >= 55 ? 'C' : overallScore >= 35 ? 'D' : 'F',
        securityHeaders: security.checks, robots: robotsInfo, sitemap: sitemapInfo, llmsTxt: llmsInfo,
        issues, outreachHooks: hooks.slice(0, 5),
    };
}

export async function auditSites(urls, { concurrency = 5, onResult, ...opts } = {}) {
    const results = new Array(urls.length);
    let idx = 0;
    async function worker() {
        while (idx < urls.length) {
            const i = idx++;
            results[i] = await auditSite(urls[i], opts);
            if (onResult) await onResult(results[i]);
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, urls.length || 1) }, worker));
    return results;
}
