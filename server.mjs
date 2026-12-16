import { realpathSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadR2Config, validateMediaUploadRequest } from "./config.mjs";
import { createR2S3Client, generatePresignedDownload, generatePresignedUpload } from "./r2Service.mjs";
import {
  ensureActiveCreatorProfile,
  fetchVideosFromSupabase,
  loadSupabaseConfig,
  saveVideoMetadataToSupabase,
  verifySupabaseUser
} from "./supabaseClient.mjs";

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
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

export function createGidkamiServer({ r2Config, supabaseConfig, s3Client, fetchImpl = fetch } = {}) {
  const configErrors = [];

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
        res.writeHead(204, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
          "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS"
        });
        return res.end();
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

      // 4. Feed endpoint: fetches metadata from Supabase & attaches presigned R2 playback URLs
      if (req.method === "GET" && url.pathname === "/api/videos") {
        const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
        const rows = await fetchVideosFromSupabase({
          supabaseConfig: resolvedSupabase,
          accessToken: token,
          fetchImpl
        });
        const enriched = await Promise.all(
          rows.map(async (row) => {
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
        return sendJson(res, 200, { videos: enriched });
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
