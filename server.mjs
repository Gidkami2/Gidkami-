import http from "node:http";
import { loadR2Config, validateMediaUploadRequest } from "./config.mjs";
import { createR2S3Client, generatePresignedDownload, generatePresignedUpload } from "./r2Service.mjs";
import {
  fetchVideosFromSupabase,
  loadSupabaseConfig,
  saveVideoMetadataToSupabase,
  verifySupabaseUser
} from "./supabaseClient.mjs";

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

export function createGidkamiServer({ r2Config, supabaseConfig, s3Client } = {}) {
  const resolvedR2 = r2Config || loadR2Config();
  const resolvedSupabase = supabaseConfig || loadSupabaseConfig();
  const resolvedS3 = s3Client || createR2S3Client(resolvedR2);

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");

      if (req.method === "GET" && url.pathname === "/health") {
        return sendJson(res, 200, {
          status: "ok",
          bucket: resolvedR2.bucketName,
          supabaseConfigured: Boolean(resolvedSupabase.url)
        });
      }

      // 1. Issue presigned R2 PUT URL for validated video or thumbnail upload
      if (req.method === "POST" && url.pathname === "/api/videos/presign-upload") {
        const { user } = await verifySupabaseUser(req.headers.authorization, resolvedSupabase);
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

      // 2. Persist video metadata in Supabase PostgreSQL after R2 PUT succeeds
      if (req.method === "POST" && url.pathname === "/api/videos/complete") {
        const { user, accessToken } = await verifySupabaseUser(req.headers.authorization, resolvedSupabase);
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

        const saved = await saveVideoMetadataToSupabase({
          supabaseConfig: resolvedSupabase,
          accessToken,
          metadata: {
            creator_id: user.id,
            caption: String(body.caption || "").trim(),
            hashtags: Array.isArray(body.hashtags) ? body.hashtags : [],
            category: String(body.category || "LIFESTYLE"),
            music_title: String(body.musicTitle || "Original Sound"),
            duration_seconds: Number(body.durationSeconds || 0),
            r2_bucket: resolvedR2.bucketName,
            r2_object_key: body.r2ObjectKey,
            thumbnail_object_key: body.thumbnailObjectKey || null,
            mime_type: check.normalizedMime,
            file_size_bytes: Number(body.fileSizeBytes)
          }
        });

        const playback = await generatePresignedDownload({
          s3Client: resolvedS3,
          r2Config: resolvedR2,
          objectKey: body.r2ObjectKey
        });

        return sendJson(res, 201, {
          video: saved,
          playbackUrl: playback.downloadUrl
        });
      }

      // 3. Generate presigned GET download URL for secure video playback
      if (req.method === "GET" && url.pathname === "/api/videos/playback-url") {
        const objectKey = url.searchParams.get("key") || "";
        const result = await generatePresignedDownload({
          s3Client: resolvedS3,
          r2Config: resolvedR2,
          objectKey
        });
        return sendJson(res, 200, result);
      }

      // 4. Feed endpoint: fetches metadata from Supabase & attaches presigned R2 playback URLs
      if (req.method === "GET" && url.pathname === "/api/videos") {
        const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
        const rows = await fetchVideosFromSupabase({
          supabaseConfig: resolvedSupabase,
          accessToken: token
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT || 8787);
  const server = createGidkamiServer();
  server.listen(port, () => {
    console.log(`Gidkami R2 backend listening on port ${port}`);
  });
}
