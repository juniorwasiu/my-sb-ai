function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function hasValidAppAccessKey(req: Request): boolean {
  const expected = process.env.APP_ACCESS_KEY?.trim();
  if (!expected) return false;
  const headerKey = req.headers.get("x-app-access-key")?.trim();
  if (headerKey && headerKey === expected) return true;
  const cookieKey = parseCookieValue(req.headers.get("cookie"), "app_access_key");
  return Boolean(cookieKey && cookieKey === expected);
}

// Refuses cross-origin browser requests so another origin cannot spend this app's model key or drive its tools.
// In production, blocks requests with a missing Origin unless a valid APP_ACCESS_KEY header/cookie is supplied
// (or the request is a same-origin browser fetch). Keeps local development working seamlessly.
export function isAllowedRequestContext(req: Request): boolean {
  if (hasValidAppAccessKey(req)) {
    return true;
  }

  const isProd = process.env.NODE_ENV === "production";
  const fetchSite = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");

  if (fetchSite !== null) {
    if (fetchSite === "same-origin") {
      if (origin === null) return true;
    } else if (fetchSite === "none") {
      if (isProd && origin === null) return false;
      if (!isProd && origin === null) return true;
    } else {
      return false;
    }
  }

  if (origin === null) {
    return !isProd;
  }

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
