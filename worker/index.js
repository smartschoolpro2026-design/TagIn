export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Serve a school-scoped PWA manifest so each installed shortcut opens
    // directly at that school's login portal instead of the public landing page.
    const schoolManifestMatch = url.pathname.match(/^\\/s\\/([a-z0-9]+(?:-[a-z0-9]+)*)\\/manifest\\.webmanifest$/);
    if (schoolManifestMatch) {
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { "Allow": "GET" } });
      const slug = schoolManifestMatch[1];
      const schoolLabel = slug.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
      const shortName = schoolLabel.length <= 12 ? schoolLabel : schoolLabel.slice(0, 12).trim();
      return Response.json({
        id: `/s/${slug}/`,
        name: `TagIn — ${schoolLabel}`,
        short_name: shortName || "TagIn",
        start_url: `/s/${slug}/`,
        scope: `/s/${slug}/`,
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#102b26",
        description: `School portal for ${schoolLabel} on TagIn.`,
        icons: [{ src: "/tagin-logo.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
      }, { headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "no-store" } });
    }

    // Public, read-only lookup for the branding displayed on a school portal.
    const schoolPortalPath = "/api/public/school/";
    const schoolPortalSlug = url.pathname.startsWith(schoolPortalPath) ? url.pathname.slice(schoolPortalPath.length).replace(/\/$/, "") : "";
    const schoolPortalMatch = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(schoolPortalSlug) ? [null, schoolPortalSlug] : null;
    if (schoolPortalMatch) {
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { "Allow": "GET" } });
      const slug = schoolPortalMatch[1];
      const upstreamUrl = new URL("/functions/v1/get-school-portal", env.SUPABASE_URL);
      upstreamUrl.searchParams.set("slug", slug);
      try {
        const upstream = await fetch(upstreamUrl, {
          method: "GET",
          headers: { "apikey": env.SUPABASE_PUBLISHABLE_KEY, "x-client-info": "tagin-school-portal/1.0" },
        });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: { "Content-Type": upstream.headers.get("Content-Type") || "application/json", "Cache-Control": "public, max-age=60" },
        });
      } catch {
        return Response.json({ error: "School portal service unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
      }
    }

    // Keep this proxy deliberately narrow: it can call only TagIn's phone-login
    // function. It never accepts a caller-supplied upstream URL or logs credentials.
    if (url.pathname === "/api/auth/phone-password-login") {
      if (request.method !== "POST") {
        return new Response(null, {
          status: request.method === "OPTIONS" ? 204 : 405,
          headers: { "Allow": "POST, OPTIONS", "Cache-Control": "no-store" },
        });
      }

      const contentType = request.headers.get("content-type") || "";
      if (!contentType.toLowerCase().includes("application/json")) {
        return Response.json({ error: "Invalid request" }, {
          status: 415,
          headers: { "Cache-Control": "no-store" },
        });
      }

      const body = await request.text();
      if (body.length > 8192) {
        return Response.json({ error: "Request too large" }, {
          status: 413,
          headers: { "Cache-Control": "no-store" },
        });
      }

      let upstreamUrl;
      try {
        upstreamUrl = new URL("/functions/v1/phone-password-login", env.SUPABASE_URL);
      } catch {
        return Response.json({ error: "Authentication service unavailable" }, {
          status: 503,
          headers: { "Cache-Control": "no-store" },
        });
      }

      try {
        const publishableKey = env.SUPABASE_PUBLISHABLE_KEY;
        if (!publishableKey) {
          return Response.json({ error: "Authentication service is not configured" }, {
            status: 503,
            headers: { "Cache-Control": "no-store" },
          });
        }

        const upstream = await fetch(upstreamUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "apikey": publishableKey,
            "x-client-info": "tagin-cloudflare-login-proxy/1.0",
          },
          body,
          redirect: "follow",
        });
        const headers = new Headers();
        headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/json");
        headers.set("Cache-Control", "no-store");
        return new Response(upstream.body, {
          status: upstream.status,
          headers,
        });
      } catch (error) {
        // Never log the request body, phone number, password, or API key.
        console.error("TagIn auth proxy upstream fetch failed", {
          name: error instanceof Error ? error.name : "UnknownError",
          message: error instanceof Error ? error.message.slice(0, 160) : "Unknown fetch failure",
          upstreamHost: upstreamUrl.hostname,
        });
        return Response.json({ error: "Authentication service unavailable" }, {
          status: 502,
          headers: { "Cache-Control": "no-store" },
        });
      }
    }

    return env.ASSETS.fetch(request);
  },
};
