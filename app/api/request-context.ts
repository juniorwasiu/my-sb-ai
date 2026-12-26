// Refuses cross-origin browser requests so another origin cannot spend this app's model key or drive its tools.
// Supports reverse proxies (Coolify/Traefik) where req.url carries the internal container address while Host / X-Forwarded-Host carries the public domain.
export function isAllowedRequestContext(req: Request) {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite !== null) {
    return fetchSite === "same-origin" || fetchSite === "none";
  }

  const origin = req.headers.get("origin");
  if (origin === null) return true;

  try {
    const originUrl = new URL(origin);
    const reqUrl = new URL(req.url);
    if (originUrl.origin === reqUrl.origin) return true;

    const forwardedHost = (
      req.headers.get("x-forwarded-host") ||
      req.headers.get("host") ||
      ""
    )
      .split(",")[0]
      .trim()
      .toLowerCase();

    if (forwardedHost && originUrl.host.toLowerCase() === forwardedHost) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}
