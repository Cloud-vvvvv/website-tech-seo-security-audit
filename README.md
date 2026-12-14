# Website Tech Stack, SEO & Security Audit — in Bulk

Audit **hundreds of public homepages in one run** and get one structured row per site: what it's built on, how its SEO basics score, how its security headers grade, and — the part other checkers skip — **plain-English outreach hooks** you can drop straight into a cold email or a client report.

Built for **web agencies, SEO freelancers, and lead-enrichment pipelines**: feed it a prospect list, sort by score, and pitch the sites with no meta description, broken social cards, no sitemap, or an F-grade security setup.

## What you get per site

| Section | Fields |
|---|---|
| **Tech stack** | 59 fingerprints across CMS (WordPress, Shopify, Wix, Squarespace, Webflow, Framer, Drupal, Ghost…), frameworks (Next.js, Nuxt, Angular, Vue, React…), analytics (GA, GTM, Matomo, Plausible, Clarity…), chat, payments, CDN/hosting, and server — each with category, confidence, and the evidence that matched |
| **SEO basics (0–100)** | Title, meta description, canonical, H1, Open Graph + Twitter Card, JSON-LD types, viewport, lang, image alt coverage, word count, internal/external links, noindex detection |
| **Security headers (A+–F)** | HTTPS, HSTS, CSP, X-Content-Type-Options, clickjacking protection, Referrer-Policy, Permissions-Policy, COOP — scored 0–100 with a letter grade |
| **Crawler readiness** | robots.txt presence, declared sitemaps, **AI-crawler access** (GPTBot, ClaudeBot, PerplexityBot, Google-Extended, CCBot…), XML sitemap existence/type/URL count, llms.txt presence |
| **Response** | Final URL, full redirect chain, HTTP status, response time, HTML size |
| **Issues + outreach hooks** | Every problem with severity (`critical`/`high`/`medium`/`low`) and a ready-to-send pitch angle, e.g. *"Pitch: SEO basics — the homepage has no meta description, so Google writes its own snippet."* |

## Input

```json
{
  "urls": ["example.com", "user@company.io", "https://startup.com/pricing"],
  "concurrency": 5,
  "timeoutMs": 10000,
  "respectRobots": true,
  "checkRobotsSitemap": true,
  "checkLlmsTxt": true
}
```

Domains, emails, and URLs are normalized automatically; duplicates are removed. Up to 1,000 sites per run.

## Output (one dataset item per site, abridged)

```json
{
  "domain": "wordpress.org",
  "status": "checked",
  "overallScore": 78, "grade": "B",
  "seoScore": 100, "securityScore": 45, "securityGrade": "D",
  "cms": "WordPress",
  "technologies": [
    { "name": "WordPress", "category": "CMS", "confidence": "high", "evidence": "wp-content/wp-includes path" },
    { "name": "Google Analytics", "category": "Analytics", "confidence": "high", "evidence": "GA tag" }
  ],
  "title": "Blog Tool, Publishing Platform, and CMS | WordPress.org",
  "sitemap": { "exists": true, "type": "index" },
  "llmsTxt": { "exists": true },
  "robots": { "exists": true, "aiCrawlers": { "GPTBot": "allowed", "ClaudeBot": "allowed" } },
  "issues": [{ "severity": "high", "code": "no-csp", "message": "Missing Content-Security-Policy header." }],
  "outreachHooks": ["Pitch: security-header hardening (no Content-Security-Policy)."]
}
```

Export to CSV / Excel / JSON, or pipe the dataset into your CRM, Clay, Make, n8n, or Zapier workflow via the Apify API. Callable from AI agents through the Apify MCP server.

## Pricing

Pay per site checked — no subscriptions, no per-seat fees. Sites skipped because robots.txt disallows them, and invalid entries, are **not charged**. Auditing 1,000 prospect homepages costs about the price of a coffee, versus manual BuiltWith/Wappalyzer lookups one site at a time.

## How it works & limitations

- **Public homepage only.** It fetches the page you give (plus `/robots.txt`, the sitemap, and `/llms.txt`). No crawling, no login, no JavaScript execution, no anti-bot bypass. Detection is heuristic fingerprinting of the served HTML and response headers, so a heavily JS-rendered or cloaked site may show fewer technologies.
- **robots.txt is respected by default.** A disallowed homepage is reported as `skipped_robots` and not fetched. Only disable `respectRobots` for sites you own or have permission to audit.
- It identifies honestly as `WebsiteAuditBot/1.0`, caps downloads (2 MB HTML), follows at most 5 redirects, and rejects private/localhost addresses.
- Scores cover on-page basics and response headers — not Core Web Vitals, backlinks, or rankings. Pair it with a rank tracker for the full picture.
