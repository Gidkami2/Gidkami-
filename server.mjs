import { realpathSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadR2Config, validateMediaUploadRequest } from "./config.mjs";
import {
  createR2S3Client,
  deleteR2Object,
  generatePresignedDownload,
  generatePresignedUpload
} from "./r2Service.mjs";
import {
  deleteUserAccountInSupabase,
  deleteVideoInSupabase,
  ensureActiveCreatorProfile,
  fetchVideoByIdFromSupabase,
  fetchVideosFromSupabase,
  loadSupabaseConfig,
  moderateUserInSupabase,
  saveVideoMetadataToSupabase,
  verifySupabaseUser
} from "./supabaseClient.mjs";
import {
  renderGidkamiIconSvg,
  renderGidkamiWebAppHtml,
  renderWebManifest
} from "./webApp.mjs";

const MAX_JSON_BODY_BYTES = 1024 * 1024; // 1 MB

function securityHeaders() {
  return {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, HEAD, OPTIONS"
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    ...securityHeaders(),
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    ...securityHeaders()
  });
  res.end(html);
}

async function readJsonBody(req) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      const err = new Error("Request body exceeds 1 MB limit.");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error("Invalid JSON request body.");
    err.statusCode = 400;
    throw err;
  }
}

function createRateLimiter({ windowMs = 60_000, maxRequests = 120 } = {}) {
  const buckets = new Map();
  return function checkRateLimit(req) {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const ip = forwarded || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    let entry = buckets.get(ip);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(ip, entry);
      if (buckets.size > 5000) {
        for (const [key, val] of buckets) {
          if (now >= val.resetAt) buckets.delete(key);
        }
      }
    }
    entry.count += 1;
    const allowed = entry.count <= maxRequests;
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed, retryAfterSec };
  };
}

export function createGidkamiServer({
  r2Config,
  supabaseConfig,
  s3Client,
  fetchImpl = fetch,
  rateLimitWindowMs = 60_000,
  rateLimitMax = 120
} = {}) {
  const configErrors = [];
  const checkRateLimit = createRateLimiter({ windowMs: rateLimitWindowMs, maxRequests: rateLimitMax });

  let resolvedR2 = r2Config || null;
  if (!resolvedR2) {
    try {
      resolvedR2 = loadR2Config();
    } catch (err) {
      configErrors.push(err.message);
    }
  }

  let resolvedSupabase = supabaseConfig || null;
  if (!resolvedSupabase) {
    try {
      resolvedSupabase = loadSupabaseConfig();
    } catch (err) {
      configErrors.push(err.message);
    }
  }

  const resolvedS3 = s3Client || (resolvedR2 ? createR2S3Client(resolvedR2) : null);

  if (configErrors.length > 0) {
    console.warn(`[Gidkami] Server started with incomplete configuration: ${configErrors.join(" | ")}`);
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;

      if (req.method === "OPTIONS") {
        res.writeHead(204, securityHeaders());
        return res.end();
      }

      if (!(req.method === "GET" || req.method === "HEAD") || (pathname !== "/" && pathname !== "/health")) {
        const rate = checkRateLimit(req);
        if (!rate.allowed) {
          return sendJson(
            res,
            429,
            { error: "Too many requests. Please slow down and try again shortly." },
            { "Retry-After": String(rate.retryAfterSec) }
          );
        }
      }

      if (req.method === "GET" && pathname === "/icon.svg") {
        res.writeHead(200, {
          "Content-Type": "image/svg+xml; charset=utf-8",
          ...securityHeaders(),
          "Cache-Control": "public, max-age=86400"
        });
        return res.end(renderGidkamiIconSvg());
      }

      if (req.method === "GET" && pathname === "/manifest.webmanifest") {
        res.writeHead(200, {
          "Content-Type": "application/manifest+json; charset=utf-8",
          ...securityHeaders()
        });
        return res.end(renderWebManifest());
      }

      const acceptsHtml = String(req.headers.accept || "").includes("text/html");
      if (
        req.method === "GET" &&
        (pathname === "/app" || pathname === "/watch" || (pathname === "/" && acceptsHtml))
      ) {
        if (!resolvedSupabase?.url || !resolvedSupabase?.anonKey) {
          return sendHtml(
            res,
            503,
            "<!doctype html><html><body style='background:#09090d;color:#fff;font-family:sans-serif;padding:24px;'><h1>Gidkami is configuring</h1><p>Supabase environment variables are missing on the server.</p></body></html>"
          );
        }
        const initialVideoId = (url.searchParams.get("v") || "").trim();
        return sendHtml(
          res,
          200,
          renderGidkamiWebAppHtml({
            supabaseUrl: resolvedSupabase.url,
            supabaseAnonKey: resolvedSupabase.anonKey,
            initialVideoId
          })
        );
      }

      if ((req.method === "GET" || req.method === "HEAD") && (pathname === "/" || pathname === "/health")) {
        const healthPayload = {
          status: configErrors.length === 0 ? "ok" : "degraded",
          service: "gidkami-backend",
          bucket: resolvedR2?.bucketName || process.env.R2_BUCKET_NAME || "gidkami-videos",
          r2Configured: Boolean(resolvedR2),
          supabaseConfigured: Boolean(resolvedSupabase?.url),
          ...(configErrors.length > 0 ? { configurationErrors: configErrors } : {})
        };
        if (req.method === "HEAD") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "Content-Type, Authorization",
            "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS"
          });
          return res.end();
        }
        return sendJson(res, 200, healthPayload);
      }

      if (!resolvedR2 || !resolvedS3 || !resolvedSupabase) {
        return sendJson(res, 503, {
          error: configErrors.join(" ") || "Backend configuration is incomplete."
        });
      }

      // 1. Issue presigned R2 PUT URL for validated video or thumbnail upload
      if (req.method === "POST" && url.pathname === "/api/videos/presign-upload") {
        const { user, accessToken } = await verifySupabaseUser(req.headers.authorization, resolvedSupabase, fetchImpl);
        await ensureActiveCreatorProfile({
          supabaseConfig: resolvedSupabase,
          userId: user.id,
          accessToken,
          fetchImpl
        });
        const body = await readJsonBody(req);

        const videoTicket = await generatePresignedUpload({
          s3Client: resolvedS3,
          r2Config: resolvedR2,
          userId: user.id,
          kind: "video",
          contentType: body.videoContentType,
          fileSizeBytes: body.videoSizeBytes
        });

        let thumbnailTicket = null;
        if (body.thumbnailContentType && body.thumbnailSizeBytes) {
          thumbnailTicket = await generatePresignedUpload({
            s3Client: resolvedS3,
            r2Config: resolvedR2,
            userId: user.id,
            kind: "thumbnail",
            contentType: body.thumbnailContentType,
            fileSizeBytes: body.thumbnailSizeBytes
          });
        }

        return sendJson(res, 200, {
          video: videoTicket,
          thumbnail: thumbnailTicket
        });
      }

      // 2. Verify object exists in R2, then persist video metadata in Supabase PostgreSQL
      if (req.method === "POST" && url.pathname === "/api/videos/complete") {
        const { user, accessToken } = await verifySupabaseUser(req.headers.authorization, resolvedSupabase, fetchImpl);
        const body = await readJsonBody(req);

        const check = validateMediaUploadRequest({
          kind: "video",
          contentType: body.mimeType,
          fileSizeBytes: body.fileSizeBytes,
          maxVideoBytes: resolvedR2.maxVideoBytes
        });
        if (!check.valid) {
          return sendJson(res, 400, { error: check.error });
        }
        if (!body.r2ObjectKey || !String(body.r2ObjectKey).startsWith(`videos/${user.id}/`)) {
          return sendJson(res, 403, { error: "Object key must belong to the authenticated creator." });
        }

        const thumbnailObjectKey = body.thumbnailObjectKey ? String(body.thumbnailObjectKey).trim() : null;
        if (thumbnailObjectKey && !thumbnailObjectKey.startsWith(`thumbnails/${user.id}/`)) {
          return sendJson(res, 403, { error: "Thumbnail object key must belong to the authenticated creator." });
        }

        // Verify uploaded objects exist in R2 in parallel before inserting metadata in Supabase
        const [playback, thumbSigned] = await Promise.all([
          generatePresignedDownload({
            s3Client: resolvedS3,
            r2Config: resolvedR2,
            objectKey: body.r2ObjectKey,
            verifyExists: true,
            kind: "video"
          }),
          thumbnailObjectKey
            ? generatePresignedDownload({
                s3Client: resolvedS3,
                r2Config: resolvedR2,
                objectKey: thumbnailObjectKey,
                verifyExists: true,
                kind: "thumbnail"
              })
            : Promise.resolve(null)
        ]);

        const saved = await saveVideoMetadataToSupabase({
          supabaseConfig: resolvedSupabase,
          accessToken,
          fetchImpl,
          metadata: {
            creator_id: user.id,
            caption: String(body.caption || "").trim(),
            hashtags: Array.isArray(body.hashtags) ? body.hashtags : [],
            category: String(body.category || "LIFESTYLE"),
            music_title: String(body.musicTitle || "Original Sound"),
            duration_seconds: Math.max(0, Math.round(Number(body.durationSeconds || 0))),
            r2_bucket: resolvedR2.bucketName,
            r2_object_key: body.r2ObjectKey,
            thumbnail_object_key: thumbnailObjectKey,
            mime_type: check.normalizedMime,
            file_size_bytes: Number(body.fileSizeBytes)
          }
        });

        const signedThumbnailUrl = thumbSigned?.downloadUrl || null;
        return sendJson(res, 201, {
          video: {
            ...saved,
            playback_url: playback.downloadUrl,
            thumbnail_url: signedThumbnailUrl
          },
          playbackUrl: playback.downloadUrl,
          thumbnailUrl: signedThumbnailUrl
        });
      }

      // 3. Generate presigned GET download URL for secure video/thumbnail playback
      if (req.method === "GET" && url.pathname === "/api/videos/playback-url") {
        const objectKey = url.searchParams.get("key") || "";
        const verifyExists = url.searchParams.get("verify") === "1";
        const result = await generatePresignedDownload({
          s3Client: resolvedS3,
          r2Config: resolvedR2,
          objectKey,
          verifyExists
        });
        return sendJson(res, 200, result);
      }

      // 4. Feed endpoint: paginated metadata from Supabase + presigned R2 playback URLs
      if (req.method === "GET" && pathname === "/api/videos") {
        const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
        const requestedLimit = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get("limit") || "25", 10) || 25));
        const cursor = url.searchParams.get("cursor") || null;
        const rows = await fetchVideosFromSupabase({
          supabaseConfig: resolvedSupabase,
          accessToken: token,
          limit: requestedLimit + 1,
          cursor,
          fetchImpl
        });
        const hasMore = rows.length > requestedLimit;
        const pageRows = hasMore ? rows.slice(0, requestedLimit) : rows;
        const enriched = await Promise.all(
          pageRows.map(async (row) => {
            const videoSigned = row.r2_object_key
              ? await generatePresignedDownload({
                  s3Client: resolvedS3,
                  r2Config: resolvedR2,
                  objectKey: row.r2_object_key
                })
              : null;
            const thumbSigned = row.thumbnail_object_key
              ? await generatePresignedDownload({
                  s3Client: resolvedS3,
                  r2Config: resolvedR2,
                  objectKey: row.thumbnail_object_key
                })
              : null;
            return {
              ...row,
              playback_url: videoSigned?.downloadUrl || null,
              thumbnail_url: thumbSigned?.downloadUrl || null
            };
          })
        );
        const nextCursor = hasMore && pageRows.length > 0 ? pageRows[pageRows.length - 1].created_at || null : null;
        return sendJson(res, 200, {
          videos: enriched,
          hasMore,
          nextCursor
        });
      }

      // 5. Delete own (or admin) video from Supabase + Cloudflare R2
      if (req.method === "DELETE" && pathname.startsWith("/api/videos/")) {
        const videoId = decodeURIComponent(pathname.slice("/api/videos/".length)).trim();
        const { user, accessToken } = await verifySupabaseUser(req.headers.authorization, resolvedSupabase, fetchImpl);
        const deleted = await deleteVideoInSupabase({
          supabaseConfig: resolvedSupabase,
          videoId,
          userId: user.id,
          accessToken,
          fetchImpl
        });
        await Promise.all([
          deleted.r2_object_key
            ? deleteR2Object({ s3Client: resolvedS3, r2Config: resolvedR2, objectKey: deleted.r2_object_key })
            : Promise.resolve(false),
          deleted.thumbnail_object_key
            ? deleteR2Object({ s3Client: resolvedS3, r2Config: resolvedR2, objectKey: deleted.thumbnail_object_key })
            : Promise.resolve(false)
        ]);
        return sendJson(res, 200, { deleted: true, id: videoId });
      }

      // 6. Active admin moderation (suspend/verify creator profiles via service_role)
      if (req.method === "POST" && pathname === "/api/admin/moderate-user") {
        const { user } = await verifySupabaseUser(req.headers.authorization, resolvedSupabase, fetchImpl);
        const body = await readJsonBody(req);
        const updated = await moderateUserInSupabase({
          supabaseConfig: resolvedSupabase,
          actorUserId: user.id,
          targetUserId: body.targetUserId,
          isSuspended: typeof body.isSuspended === "boolean" ? body.isSuspended : undefined,
          isVerified: typeof body.isVerified === "boolean" ? body.isVerified : undefined,
          fetchImpl
        });
        return sendJson(res, 200, { profile: updated });
      }

      // 7. Authenticated account deletion (cleans R2 objects + deletes Supabase auth user)
      if (req.method === "DELETE" && pathname === "/api/account") {
        const { user } = await verifySupabaseUser(req.headers.authorization, resolvedSupabase, fetchImpl);
        const { deletedMediaKeys } = await deleteUserAccountInSupabase({
          supabaseConfig: resolvedSupabase,
          userId: user.id,
          fetchImpl
        });
        await Promise.all(
          deletedMediaKeys.map((key) =>
            deleteR2Object({ s3Client: resolvedS3, r2Config: resolvedR2, objectKey: key }).catch(() => false)
          )
        );
        return sendJson(res, 200, { deleted: true, userId: user.id });
      }

      // 8. Shareable OpenGraph + In-Browser Safari/Web Video Player + Android Deep Link (/v/:videoId)
      if (req.method === "GET" && pathname.startsWith("/v/")) {
        const rawId = decodeURIComponent(pathname.slice("/v/".length)).trim();
        const safeId = /^[a-zA-Z0-9_-]{1,80}$/.test(rawId) ? rawId : "";
        if (!safeId) {
          return sendHtml(res, 404, "<!doctype html><html><body><h1>Video not found</h1></body></html>");
        }
        const row = await fetchVideoByIdFromSupabase({
          supabaseConfig: resolvedSupabase,
          videoId: safeId,
          fetchImpl
        });
        let playbackUrl = "";
        let thumbnailUrl = "";
        if (row?.r2_object_key) {
          try {
            const signed = await generatePresignedDownload({
              s3Client: resolvedS3,
              r2Config: resolvedR2,
              objectKey: row.r2_object_key
            });
            playbackUrl = signed?.downloadUrl || "";
          } catch {}
        }
        if (row?.thumbnail_object_key) {
          try {
            const signedThumb = await generatePresignedDownload({
              s3Client: resolvedS3,
              r2Config: resolvedR2,
              objectKey: row.thumbnail_object_key
            });
            thumbnailUrl = signedThumb?.downloadUrl || "";
          } catch {}
        }
        const creator = row?.profiles?.username ? `@${row.profiles.username}` : "Gidkami Creator";
        const caption = row?.caption || "Watch this short video on Gidkami";
        const deepLink = `gidkami://video/${safeId}`;
        const webAppLink = `/app?v=${encodeURIComponent(safeId)}`;
        const videoMarkup = playbackUrl
          ? `<video controls playsinline autoplay muted loop preload="metadata" poster="${escapeHtml(thumbnailUrl)}" src="${escapeHtml(playbackUrl)}" style="width:100%;max-height:480px;border-radius:14px;background:#000;margin-bottom:14px;"></video>`
          : "";
        const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <title>${escapeHtml(creator)} on Gidkami</title>
  <meta property="og:title" content="${escapeHtml(creator)} on Gidkami" />
  <meta property="og:description" content="${escapeHtml(caption)}" />
  ${thumbnailUrl ? `<meta property="og:image" content="${escapeHtml(thumbnailUrl)}" />` : ""}
  ${playbackUrl ? `<meta property="og:video" content="${escapeHtml(playbackUrl)}" />` : ""}
  <style>
    body{margin:0;background:#0b0b0f;color:#fff;font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px;}
    .card{max-width:440px;width:100%;background:#16161f;border:1px solid #282836;border-radius:20px;padding:20px;text-align:center;}
    .brand{color:#fe2c55;font-weight:800;letter-spacing:1px;font-size:14px;margin-bottom:8px;}
    h1{font-size:20px;margin:0 0 8px;}
    p{color:#b6b6c8;font-size:14px;line-height:1.5;margin:0 0 18px;word-break:break-word;}
    .actions{display:flex;flex-direction:column;gap:10px;}
    a.btn{display:block;background:#fe2c55;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px;}
    a.btn.secondary{background:#232332;border:1px solid #35354a;}
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">GIDKAMI</div>
    ${videoMarkup}
    <h1>${escapeHtml(creator)}</h1>
    <p>${escapeHtml(caption)}</p>
    <div class="actions">
      <a class="btn" href="${escapeHtml(webAppLink)}">Watch Full Feed on iPhone / Mac / Web</a>
      <a class="btn secondary" href="${escapeHtml(deepLink)}">Open in Android App</a>
    </div>
  </div>
</body>
</html>`;
        return sendHtml(res, row ? 200 : 404, html);
      }

      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      const status = err.statusCode || 500;
      return sendJson(res, status, { error: err.message || "Internal server error" });
    }
  });
}

function isExecutedDirectly() {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entryArg)).href;
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(entryArg)).href;
  }
}

export function startGidkamiServer() {
  const parsedPort = Number.parseInt(process.env.PORT ?? "", 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 8787;
  const host = "0.0.0.0";
  const server = createGidkamiServer();

  server.on("error", (err) => {
    console.error(`Gidkami R2 backend failed to bind on ${host}:${port}:`, err.message);
    process.exit(1);
  });

  server.listen(port, host, () => {
    console.log(`Gidkami R2 backend listening on http://${host}:${port}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);

  return server;
}

if (isExecutedDirectly()) {
  startGidkamiServer();
}
