const MODEL_URL =
  "https://github.com/menoskar42-boop/Ads/releases/download/gemma-4-e2b-web-v1/gemma-4-E2B-it-web.litertlm";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, If-Range",
  "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range, ETag, Last-Modified",
  "Vary": "Origin",
};

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== "/gemma-4-e2b-web.litertlm") {
      return new Response("Not found", { status: 404 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { ...CORS_HEADERS, "Access-Control-Max-Age": "86400" },
      });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", {
        status: 405,
        headers: { ...CORS_HEADERS, Allow: "GET, HEAD, OPTIONS" },
      });
    }

    const headers = new Headers();
    const range = request.headers.get("Range");
    const ifRange = request.headers.get("If-Range");
    if (range) headers.set("Range", range);
    if (ifRange) headers.set("If-Range", ifRange);

    try {
      const upstream = await fetch(MODEL_URL, {
        method: request.method,
        headers,
        redirect: "follow",
      });
      const responseHeaders = new Headers(CORS_HEADERS);
      for (const name of [
        "Accept-Ranges",
        "Content-Length",
        "Content-Range",
        "Content-Type",
        "ETag",
        "Last-Modified",
      ]) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
      }
      responseHeaders.set("Cache-Control", "public, max-age=3600");
      return new Response(request.method === "HEAD" ? null : upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders,
      });
    } catch {
      return new Response("Gemma model origin is temporarily unavailable.", {
        status: 502,
        headers: { ...CORS_HEADERS, "Content-Type": "text/plain; charset=utf-8" },
      });
    }
  },
};
