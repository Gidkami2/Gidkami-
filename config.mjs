export const ALLOWED_VIDEO_MIME_TYPES = new Map([
  ["video/mp4", "mp4"],
  ["video/quicktime", "mov"],
  ["video/webm", "webm"],
  ["video/x-matroska", "mkv"]
]);

export const ALLOWED_THUMBNAIL_MIME_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"]
]);

export const DEFAULT_MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB
export const DEFAULT_MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024; // 5 MB

export function loadR2Config(env = process.env) {
  const accountId = (env.R2_ACCOUNT_ID || "").trim();
  const accessKeyId = (env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || "").trim();
  const bucketName = (env.R2_BUCKET_NAME || "gidkami-videos").trim().toLowerCase();
  const rawEndpoint = (env.R2_ENDPOINT || "").trim();

  const missing = [];
  if (!accountId) missing.push("R2_ACCOUNT_ID");
  if (!accessKeyId) missing.push("R2_ACCESS_KEY_ID");
  if (!secretAccessKey) missing.push("R2_SECRET_ACCESS_KEY");
  if (!bucketName) missing.push("R2_BUCKET_NAME");
  if (!rawEndpoint && !accountId) missing.push("R2_ENDPOINT");

  if (missing.length > 0) {
    throw new Error(`Missing required server-side R2 environment variables: ${missing.join(", ")}`);
  }

  let endpoint = rawEndpoint || `https://${accountId}.r2.cloudflarestorage.com`;
  if (!endpoint.includes(".r2.cloudflarestorage.com") && endpoint.startsWith("https://")) {
    const hostPart = endpoint.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (/^[a-f0-9]{32}$/i.test(hostPart)) {
      endpoint = `https://${hostPart}.r2.cloudflarestorage.com`;
    }
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint,
    uploadTtlSeconds: Number(env.R2_UPLOAD_TTL_SECONDS || 300),
    downloadTtlSeconds: Number(env.R2_DOWNLOAD_TTL_SECONDS || 3600),
    maxVideoBytes: Number(env.MAX_VIDEO_SIZE_BYTES || DEFAULT_MAX_VIDEO_BYTES),
    maxThumbnailBytes: Number(env.MAX_THUMBNAIL_SIZE_BYTES || DEFAULT_MAX_THUMBNAIL_BYTES)
  };
}

export function validateMediaUploadRequest({
  kind = "video",
  contentType,
  fileSizeBytes,
  maxVideoBytes = DEFAULT_MAX_VIDEO_BYTES,
  maxThumbnailBytes = DEFAULT_MAX_THUMBNAIL_BYTES
}) {
  const normalizedMime = String(contentType || "").trim().toLowerCase().split(";")[0];
  const size = Number(fileSizeBytes);

  if (!Number.isFinite(size) || size <= 0) {
    return { valid: false, error: "File size must be greater than 0 bytes." };
  }

  if (kind === "thumbnail") {
    const ext = ALLOWED_THUMBNAIL_MIME_TYPES.get(normalizedMime);
    if (!ext) {
      return {
        valid: false,
        error: `Unsupported thumbnail format '${normalizedMime}'. Allowed: image/jpeg, image/png, image/webp.`
      };
    }
    if (size > maxThumbnailBytes) {
      return {
        valid: false,
        error: `Thumbnail exceeds maximum size of ${Math.round(maxThumbnailBytes / (1024 * 1024))} MB.`
      };
    }
    return { valid: true, extension: ext, normalizedMime };
  }

  const ext = ALLOWED_VIDEO_MIME_TYPES.get(normalizedMime);
  if (!ext) {
    return {
      valid: false,
      error: `Unsupported video format '${normalizedMime}'. Allowed: MP4, MOV, WebM, MKV.`
    };
  }
  if (size > maxVideoBytes) {
    return {
      valid: false,
      error: `Video exceeds maximum size of ${Math.round(maxVideoBytes / (1024 * 1024))} MB.`
    };
  }
  return { valid: true, extension: ext, normalizedMime };
}

export function sanitizeUserSegment(userId) {
  const cleaned = String(userId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleaned) {
    throw new Error("Invalid authenticated user identifier.");
  }
  return cleaned;
}
