// Next.js can normalize the request URL to its internal listener during proxying.
export function requestOrigin(req: Request): URL {
  const url = new URL(req.url);
  const host = req.headers.get("host");
  if (host && /^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(host)) {
    url.host = host;
  }
  if (process.env.VERCEL === "1") url.protocol = "https:";
  return url;
}
