import { Actor, log } from 'apify';
import { normalizeUrl, auditSites } from './audit.js';

await Actor.init();

const input = (await Actor.getInput()) || {};
const rawUrls = input.urls || [];
const seen = new Set();
const urls = [];
for (const raw of rawUrls) {
    const normalized = normalizeUrl(raw);
    if (normalized && !seen.has(normalized)) { seen.add(normalized); urls.push(raw); }
}
const invalid = rawUrls.filter((u) => !normalizeUrl(u));
if (invalid.length) log.warning(`Skipped ${invalid.length} invalid/blocked entries: ${invalid.slice(0, 5).join(', ')}`);
if (!urls.length) throw new Error('No valid public URLs in input. Provide e.g. ["example.com", "https://company.io"].');
const MAX_URLS = 1000;
if (urls.length > MAX_URLS) log.warning(`Input truncated to ${MAX_URLS} URLs per run (got ${urls.length}). Split large lists into multiple runs.`);

log.info(`Auditing ${Math.min(urls.length, MAX_URLS)} site(s)...`);
await auditSites(urls.slice(0, MAX_URLS), {
    concurrency: Math.min(Math.max(input.concurrency ?? 5, 1), 20),
    timeoutMs: input.timeoutMs ?? 10000,
    respectRobots: input.respectRobots !== false,
    checkRobotsSitemap: input.checkRobotsSitemap !== false,
    checkLlmsTxt: input.checkLlmsTxt !== false,
    onResult: async (result) => {
        await Actor.pushData(result);
        // Pay-per-event: one charge per site actually checked. Invalid entries
        // and robots.txt-skipped sites are free. The event name must match the
        // Monetization settings in Apify Console (see PUBLISH.md).
        if (result.chargeable) {
            try { await Actor.charge({ eventName: 'site-checked' }); }
            catch (e) { log.warning(`Charge failed (event not configured?): ${e.message}`); }
        }
        log.info(`${result.domain || result.inputUrl}: ${result.status}`
            + (result.overallScore != null ? `, overall ${result.overallScore} (${result.grade}), SEO ${result.seoScore}, security ${result.securityScore} (${result.securityGrade}), CMS ${result.cms || 'unknown'}, ${result.issues.length} issue(s)` : ''));
    },
});

await Actor.exit();
