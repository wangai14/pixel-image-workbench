# Upstream-owned image results

Status: resolved

The user explicitly wants new generated images to remain at the image provider instead of a second persistent copy in this panel. This replaces the earlier general optimization plan.

- Keep the existing UI, task IDs, member authentication, CSRF and legacy images.
- Ask OpenAI-compatible image nodes for URL output. Persist an encrypted upstream URL and task/asset metadata only; authenticated media requests fetch it without disk or HTTP caching.
- Inline-only responses (including Gemini) use a bounded 30-minute/128 MiB memory preview. Expiry or restart returns an explicit 410, never a misleading generation failure or automatic retry.
- Never send API credentials to image URLs; validate URLs, pin public DNS, limit response size/time and validate actual image content. Remote URLs are hidden from API listings.
- New browser history stores only same-origin media references, not pixels in IndexedDB/localStorage. Disable automatic folder copies; manual download remains intentional.
- References uploaded by users and previously generated files remain unchanged. No migrations of old images, remote deployment, new AI requests or bulk deletion.
- Tests cross adapter, authenticated HTTP, storage and browser-history interfaces: no new image files, URL preference, expiry/restart, SSRF rejection, reference reuse, no IndexedDB writes and no auto-save.

## Verification — 2026-10-24

- 108 automated checks passed, no live generation requests or paid calls.
- Browser preview shows upstream storage notice and disabled auto-save control.
- Local managed service restarted after an idle-queue check and verified database/key backup. HTTP 200, anonymous media HTTP 401.
- Live schema migrated 9 to 10; quick_check ok. 531 old asset files remain, and all 489 task states remain unchanged.
- No remote deployment, public push, old-image deletion or changes to provider credentials.
