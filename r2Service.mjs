import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import crypto from "node:crypto";
import { sanitizeUserSegment, validateMediaUploadRequest } from "./config.mjs";

export function createR2S3Client(r2Config) {
  return new S3Client({
    region: "auto",
    endpoint: r2Config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: r2Config.accessKeyId,
      secretAccessKey: r2Config.secretAccessKey
    }
  });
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
    ContentLength: Number(fileSizeBytes),
    Metadata: {
      uploader: safeUser,
      kind
    }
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

export async function generatePresignedDownload({
  s3Client,
  r2Config,
  objectKey,
  verifyExists = false
}) {
  if (!objectKey || objectKey.includes("..")) {
    const err = new Error("Invalid R2 object key.");
    err.statusCode = 400;
    throw err;
  }

  if (verifyExists) {
    await s3Client.send(
      new HeadObjectCommand({
        Bucket: r2Config.bucketName,
        Key: objectKey
      })
    );
  }

  const command = new GetObjectCommand({
    Bucket: r2Config.bucketName,
    Key: objectKey
  });

  const downloadUrl = await getSignedUrl(s3Client, command, {
    expiresIn: r2Config.downloadTtlSeconds
  });

  return {
    downloadUrl,
    objectKey,
    expiresInSeconds: r2Config.downloadTtlSeconds
  };
}
