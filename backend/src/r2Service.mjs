import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import crypto from "node:crypto";
import { sanitizeUserSegment, validateMediaUploadRequest } from "./config.mjs";

export function createR2S3Client(r2Config) {
  return new S3Client({
    region: "auto",
    endpoint: r2Config.endpoint,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: r2Config.accessKeyId,
      secretAccessKey: r2Config.secretAccessKey
    }
  });
}

export async function verifyR2ObjectExists({
  s3Client,
  r2Config,
  objectKey,
  kind = "video"
}) {
  if (!objectKey || objectKey.includes("..")) {
    const err = new Error(`Invalid R2 ${kind} object key.`);
    err.statusCode = 400;
    throw err;
  }

  try {
    await s3Client.send(
      new HeadObjectCommand({
        Bucket: r2Config.bucketName,
        Key: objectKey
      })
    );
  } catch (err) {
    const status = err?.$metadata?.httpStatusCode;
    const name = err?.name || err?.Code || "";
    if (status === 404 || name === "NotFound" || name === "NoSuchKey") {
      const notFoundErr = new Error(
        `Uploaded ${kind} file was not found in Cloudflare R2 (${r2Config.bucketName}). Please retry the upload.`
      );
      notFoundErr.statusCode = 400;
      throw notFoundErr;
    }
    throw err;
  }
}

export async function generatePresignedUpload({
  s3Client,
  r2Config,
  userId,
  kind = "video",
  contentType,
  fileSizeBytes
}) {
  const validation = validateMediaUploadRequest({
    kind,
    contentType,
    fileSizeBytes,
    maxVideoBytes: r2Config.maxVideoBytes,
    maxThumbnailBytes: r2Config.maxThumbnailBytes
  });

  if (!validation.valid) {
    const err = new Error(validation.error);
    err.statusCode = 400;
    throw err;
  }

  const safeUser = sanitizeUserSegment(userId);
  const folder = kind === "thumbnail" ? "thumbnails" : "videos";
  const objectKey = `${folder}/${safeUser}/${crypto.randomUUID()}.${validation.extension}`;

  const command = new PutObjectCommand({
    Bucket: r2Config.bucketName,
    Key: objectKey,
    ContentType: validation.normalizedMime,
    ContentLength: Number(fileSizeBytes)
  });

  const uploadUrl = await getSignedUrl(s3Client, command, {
    expiresIn: r2Config.uploadTtlSeconds
  });

  return {
    uploadUrl,
    objectKey,
    bucket: r2Config.bucketName,
    contentType: validation.normalizedMime,
    expiresInSeconds: r2Config.uploadTtlSeconds
  };
}

const ALLOWED_MEDIA_KEY_REGEX = /^(videos|thumbnails)\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+$/;

export async function generatePresignedDownload({
  s3Client,
  r2Config,
  objectKey,
  verifyExists = false,
  kind = "video"
}) {
  const cleanKey = String(objectKey || "").trim();
  if (!cleanKey || cleanKey.includes("..") || !ALLOWED_MEDIA_KEY_REGEX.test(cleanKey)) {
    const err = new Error("Invalid R2 object key.");
    err.statusCode = 400;
    throw err;
  }

  if (verifyExists) {
    await verifyR2ObjectExists({ s3Client, r2Config, objectKey: cleanKey, kind });
  }

  const command = new GetObjectCommand({
    Bucket: r2Config.bucketName,
    Key: cleanKey
  });

  const downloadUrl = await getSignedUrl(s3Client, command, {
    expiresIn: r2Config.downloadTtlSeconds
  });

  return {
    downloadUrl,
    objectKey: cleanKey,
    expiresInSeconds: r2Config.downloadTtlSeconds
  };
}

export async function deleteR2Object({
  s3Client,
  r2Config,
  objectKey
}) {
  const cleanKey = String(objectKey || "").trim();
  if (!cleanKey || cleanKey.includes("..") || !ALLOWED_MEDIA_KEY_REGEX.test(cleanKey)) {
    return false;
  }
  try {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: r2Config.bucketName,
        Key: cleanKey
      })
    );
    return true;
  } catch (err) {
    const status = err?.$metadata?.httpStatusCode;
    const name = err?.name || err?.Code || "";
    if (status === 404 || name === "NotFound" || name === "NoSuchKey") {
      return false;
    }
    throw err;
  }
}
