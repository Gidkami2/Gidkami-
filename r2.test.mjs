import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadR2Config, validateMediaUploadRequest } from "../src/config.mjs";
import { createR2S3Client, generatePresignedDownload, generatePresignedUpload } from "../src/r2Service.mjs";
import { createGidkamiServer } from "../src/server.mjs";
import { loadSupabaseConfig } from "../src/supabaseClient.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, "..");
const REPO_ROOT_DIR = path.resolve(BACKEND_DIR, "..");

const TEST_R2_ENV = {
  R2_ACCOUNT_ID: "00000000000000000000000000000000",
  R2_ACCESS_KEY_ID: "test-access-key-id",
  R2_SECRET_ACCESS_KEY: "test-secret-access-key",
  R2_BUCKET_NAME: "gidkami-videos",
  R2_ENDPOINT: "https://00000000000000000000000000000000.r2.cloudflarestorage.com"
};

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "0.0.0.0", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServerReady(port, child) {
  const deadline = Date.now() + 5000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server process exited prematurely with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return res;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw lastError || new Error("Timed out waiting for server port");
}

test("loadR2Config requires all mandatory variables and defaults bucket to gidkami-videos", () => {
  const cfg = loadR2Config(TEST_R2_ENV);
  assert.equal(cfg.bucketName, "gidkami-videos");
  assert.equal(cfg.endpoint, "https://00000000000000000000000000000000.r2.cloudflarestorage.com");

  assert.throws(() => loadR2Config({ R2_BUCKET_NAME: "gidkami-videos" }), /Missing required server-side R2/);
});

test("loadSupabaseConfig strips trailing slashes and accidental /rest/v1 suffix", () => {
  const cfg = loadSupabaseConfig({
    SUPABASE_URL: "https://demo-project.supabase.co/rest/v1/",
    SUPABASE_ANON_KEY: "anon-test-key"
  });
  assert.equal(cfg.url, "https://demo-project.supabase.co");
  assert.equal(cfg.anonKey, "anon-test-key");
});

test("validateMediaUploadRequest rejects unsupported video formats and oversized files", () => {
  const validMp4 = validateMediaUploadRequest({
    kind: "video",
    contentType: "video/mp4",
    fileSizeBytes: 12 * 1024 * 1024
  });
  assert.equal(validMp4.valid, true);
  assert.equal(validMp4.extension, "mp4");

  const badFormat = validateMediaUploadRequest({
    kind: "video",
    contentType: "application/x-msdownload",
    fileSizeBytes: 1024
  });
  assert.equal(badFormat.valid, false);
  assert.match(badFormat.error, /Unsupported video format/);

  const tooBig = validateMediaUploadRequest({
    kind: "video",
    contentType: "video/mp4",
    fileSizeBytes: 250 * 1024 * 1024
  });
  assert.equal(tooBig.valid, false);
  assert.match(tooBig.error, /exceeds maximum size/);
});

test("generatePresignedUpload and generatePresignedDownload produce valid SigV4 R2 URLs", async () => {
  const cfg = loadR2Config(TEST_R2_ENV);
  const s3Client = createR2S3Client(cfg);

  const upload = await generatePresignedUpload({
    s3Client,
    r2Config: cfg,
    userId: "user-123",
    kind: "video",
    contentType: "video/mp4",
    fileSizeBytes: 2_500_000
  });

  assert.equal(upload.bucket, "gidkami-videos");
  assert.match(upload.objectKey, /^videos\/user-123\/[a-f0-9-]+\.mp4$/);
  assert.match(upload.uploadUrl, /^https:\/\/00000000000000000000000000000000\.r2\.cloudflarestorage\.com\/gidkami-videos\/videos\/user-123\//);
  assert.match(upload.uploadUrl, /X-Amz-Signature=/);
  const parsedUploadUrl = new URL(upload.uploadUrl);
  assert.equal(parsedUploadUrl.searchParams.has("x-amz-checksum-crc32"), false);
  assert.equal(parsedUploadUrl.searchParams.has("x-amz-sdk-checksum-algorithm"), false);

  const download = await generatePresignedDownload({
    s3Client,
    r2Config: cfg,
    objectKey: upload.objectKey
  });

  assert.equal(download.objectKey, upload.objectKey);
  assert.match(download.downloadUrl, /X-Amz-Signature=/);
  assert.match(download.downloadUrl, /gidkami-videos/);
});

test("GET /health returns HTTP 200 with ok status and service name for /health, /health/, /, and HEAD", async () => {
  const cfg = loadR2Config(TEST_R2_ENV);
  const s3Client = createR2S3Client(cfg);
  const server = createGidkamiServer({
    r2Config: cfg,
    supabaseConfig: {
      url: "https://example.supabase.co",
      anonKey: "anon-key",
      serviceRoleKey: ""
    },
    s3Client
  });

  await new Promise((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address();
  try {
    for (const pathSegment of ["/health", "/health/", "/"]) {
      const res = await fetch(`http://127.0.0.1:${port}${pathSegment}`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, "ok");
      assert.equal(body.service, "gidkami-backend");
      assert.equal(body.bucket, "gidkami-videos");
      assert.equal(body.r2Configured, true);
      assert.equal(body.supabaseConfigured, true);
    }

    const headRes = await fetch(`http://127.0.0.1:${port}/health`, { method: "HEAD" });
    assert.equal(headRes.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("HTTP server enforces auth on presign-upload and serves playback-url", async () => {
  const cfg = loadR2Config(TEST_R2_ENV);
  const s3Client = createR2S3Client(cfg);
  const server = createGidkamiServer({
    r2Config: cfg,
    supabaseConfig: {
      url: "https://example.supabase.co",
      anonKey: "anon-key",
      serviceRoleKey: ""
    },
    s3Client
  });

  await new Promise((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address();
  try {
    const rootRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(rootRes.status, 200);

    const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.bucket, "gidkami-videos");
    assert.equal(healthJson.status, "ok");

    const unauthRes = await fetch(`http://127.0.0.1:${port}/api/videos/presign-upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ videoContentType: "video/mp4", videoSizeBytes: 1024 })
    });
    assert.equal(unauthRes.status, 401);

    const playbackRes = await fetch(
      `http://127.0.0.1:${port}/api/videos/playback-url?key=${encodeURIComponent("videos/u1/clip.mp4")}`
    );
    assert.equal(playbackRes.status, 200);
    const playbackJson = await playbackRes.json();
    assert.match(playbackJson.downloadUrl, /X-Amz-Signature=/);

    const thumbRes = await fetch(
      `http://127.0.0.1:${port}/api/videos/playback-url?key=${encodeURIComponent("thumbnails/u1/cover.jpg")}`
    );
    assert.equal(thumbRes.status, 200);

    for (const badKey of ["secrets/service.json", "../videos/u1/clip.mp4", "avatars/u1/pic.png", "videos/u1/nested/clip.mp4", ""]) {
      const badRes = await fetch(
        `http://127.0.0.1:${port}/api/videos/playback-url?key=${encodeURIComponent(badKey)}`
      );
      assert.equal(badRes.status, 400, `Expected 400 for key: ${badKey}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("POST /api/videos/complete verifies R2 object existence before saving metadata and returns signed thumbnailUrl", async () => {
  const cfg = loadR2Config(TEST_R2_ENV);
  const existingKeys = new Set();
  const realS3 = createR2S3Client(cfg);
  const mockS3 = {
    config: realS3.config,
    middlewareStack: realS3.middlewareStack,
    send: async (command) => {
      if (command?.constructor?.name === "HeadObjectCommand") {
        const key = command.input.Key;
        if (!existingKeys.has(key)) {
          const err = new Error("NotFound");
          err.name = "NotFound";
          err.$metadata = { httpStatusCode: 404 };
          throw err;
        }
        return { ContentLength: 1024 };
      }
      return realS3.send(command);
    }
  };

  let supabaseInsertCalled = false;
  let capturedFeedSelectUrl = "";
  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: "user-abc", email: "creator@gidkami.app" }), { status: 200 });
    }
    if (u.includes("/rest/v1/profiles") && (!init?.method || init.method === "GET")) {
      return new Response(JSON.stringify([{ id: "user-abc", is_suspended: false }]), { status: 200 });
    }
    if (u.includes("/rest/v1/videos") && init?.method === "POST") {
      supabaseInsertCalled = true;
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify([{ id: "vid-row-1", ...body }]), { status: 201 });
    }
    if (u.includes("/rest/v1/videos") && init?.method === "GET") {
      capturedFeedSelectUrl = u;
      return new Response(
        JSON.stringify([
          {
            id: "vid-row-1",
            creator_id: "user-abc",
            caption: "Live R2 test",
            hashtags: ["gidkami"],
            category: "MUSIC",
            music_title: "Original Sound",
            duration_seconds: 18,
            r2_bucket: "gidkami-videos",
            r2_object_key: "videos/user-abc/clip.mp4",
            thumbnail_object_key: "thumbnails/user-abc/cover.jpg",
            profiles: {
              id: "user-abc",
              username: "gideon",
              display_name: "Gideon",
              initials: "G",
              accent_hex: 4294914127,
              avatar_url: "https://example.supabase.co/storage/v1/object/public/avatars/user-abc/avatar.jpg",
              is_verified: true,
              creator_stats: {
                followers_count: 42,
                following_count: 7,
                total_video_likes: 120,
                videos_count: 3
              }
            }
          }
        ]),
        { status: 200 }
      );
    }
    return new Response("Not found", { status: 404 });
  };

  const server = createGidkamiServer({
    r2Config: cfg,
    supabaseConfig: {
      url: "https://example.supabase.co",
      anonKey: "anon-key",
      serviceRoleKey: ""
    },
    s3Client: mockS3,
    fetchImpl: mockFetch
  });

  await new Promise((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address();
  try {
    // Missing object in R2 must reject with 400 and NEVER insert into Supabase
    const missingRes = await fetch(`http://127.0.0.1:${port}/api/videos/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-jwt"
      },
      body: JSON.stringify({
        caption: "Should fail",
        r2ObjectKey: "videos/user-abc/clip.mp4",
        mimeType: "video/mp4",
        fileSizeBytes: 2048,
        durationSeconds: 18
      })
    });
    assert.equal(missingRes.status, 400);
    assert.equal(supabaseInsertCalled, false);
    const missingJson = await missingRes.json();
    assert.match(missingJson.error, /not found in Cloudflare R2/);

    // Now mark both video and thumbnail objects as uploaded in R2
    existingKeys.add("videos/user-abc/clip.mp4");
    existingKeys.add("thumbnails/user-abc/cover.jpg");

    const okRes = await fetch(`http://127.0.0.1:${port}/api/videos/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-jwt"
      },
      body: JSON.stringify({
        caption: "Live R2 test",
        hashtags: ["gidkami"],
        category: "MUSIC",
        musicTitle: "Original Sound",
        durationSeconds: 18,
        r2ObjectKey: "videos/user-abc/clip.mp4",
        thumbnailObjectKey: "thumbnails/user-abc/cover.jpg",
        mimeType: "video/mp4",
        fileSizeBytes: 2048
      })
    });
    assert.equal(okRes.status, 201);
    assert.equal(supabaseInsertCalled, true);
    const okJson = await okRes.json();
    assert.match(okJson.playbackUrl, /X-Amz-Signature=/);
    assert.match(okJson.thumbnailUrl, /X-Amz-Signature=/);
    assert.equal(okJson.video.duration_seconds, 18);

    const feedRes = await fetch(`http://127.0.0.1:${port}/api/videos`);
    assert.equal(feedRes.status, 200);
    const feedJson = await feedRes.json();
    assert.equal(feedJson.videos.length, 1);
    assert.equal(feedJson.videos[0].profiles.username, "gideon");
    assert.equal(
      feedJson.videos[0].profiles.avatar_url,
      "https://example.supabase.co/storage/v1/object/public/avatars/user-abc/avatar.jpg"
    );
    assert.equal(feedJson.videos[0].profiles.creator_stats.followers_count, 42);
    assert.equal(feedJson.videos[0].profiles.creator_stats.total_video_likes, 120);
    assert.match(capturedFeedSelectUrl, /avatar_url/);
    assert.match(capturedFeedSelectUrl, /creator_stats\(/);
    assert.match(feedJson.videos[0].playback_url, /X-Amz-Signature=/);
    assert.match(feedJson.videos[0].thumbnail_url, /X-Amz-Signature=/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Suspended creators are rejected with 403 on presign-upload and complete even with serviceRoleKey configured", async () => {
  const cfg = loadR2Config(TEST_R2_ENV);
  const realS3 = createR2S3Client(cfg);
  const mockS3 = {
    config: realS3.config,
    middlewareStack: realS3.middlewareStack,
    send: async (command) => {
      if (command?.constructor?.name === "HeadObjectCommand") {
        return { ContentLength: 1024 };
      }
      return realS3.send(command);
    }
  };

  let videoInsertAttempted = false;
  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: "suspended-u1", email: "suspended@gidkami.app" }), { status: 200 });
    }
    if (u.includes("/rest/v1/profiles")) {
      return new Response(JSON.stringify([{ id: "suspended-u1", is_suspended: true }]), { status: 200 });
    }
    if (u.includes("/rest/v1/videos") && init?.method === "POST") {
      videoInsertAttempted = true;
      return new Response(JSON.stringify([{ id: "should-not-happen" }]), { status: 201 });
    }
    return new Response("Not found", { status: 404 });
  };

  const server = createGidkamiServer({
    r2Config: cfg,
    supabaseConfig: {
      url: "https://example.supabase.co",
      anonKey: "anon-key",
      serviceRoleKey: "service-role-secret"
    },
    s3Client: mockS3,
    fetchImpl: mockFetch
  });

  await new Promise((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address();
  try {
    const presignRes = await fetch(`http://127.0.0.1:${port}/api/videos/presign-upload`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-jwt"
      },
      body: JSON.stringify({ videoContentType: "video/mp4", videoSizeBytes: 2048 })
    });
    assert.equal(presignRes.status, 403);

    const completeRes = await fetch(`http://127.0.0.1:${port}/api/videos/complete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer valid-jwt"
      },
      body: JSON.stringify({
        caption: "Bypass attempt",
        r2ObjectKey: "videos/suspended-u1/clip.mp4",
        mimeType: "video/mp4",
        fileSizeBytes: 2048,
        durationSeconds: 10
      })
    });
    assert.equal(completeRes.status, 403);
    assert.equal(videoInsertAttempted, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("CLI startup binds to 0.0.0.0:PORT from backend/ relative path (node src/server.mjs)", async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, ["src/server.mjs"], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      ...TEST_R2_ENV,
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_ANON_KEY: "anon-key",
      PORT: String(port)
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    const healthRes = await waitForServerReady(port, child);
    const payload = await healthRes.json();
    assert.equal(payload.status, "ok");
    assert.equal(payload.r2Configured, true);
    assert.equal(payload.supabaseConfigured, true);
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
});

test("CLI startup binds to 0.0.0.0:PORT from repo root (node backend/src/server.mjs) even if env vars are missing", async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, ["backend/src/server.mjs"], {
    cwd: REPO_ROOT_DIR,
    env: {
      PATH: process.env.PATH,
      PORT: String(port)
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    const healthRes = await waitForServerReady(port, child);
    const payload = await healthRes.json();
    assert.equal(payload.status, "degraded");
    assert.equal(payload.r2Configured, false);

    const apiRes = await fetch(`http://127.0.0.1:${port}/api/videos`);
    assert.equal(apiRes.status, 503);
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
});

test("GET /v/:videoId serves XSS-safe OpenGraph HTML and DELETE /api/videos/:id enforces ownership and deletes R2 objects", async () => {
  const cfg = loadR2Config(TEST_R2_ENV);
  const realS3 = createR2S3Client(cfg);
  const deletedR2Keys = [];
  const mockS3 = {
    config: realS3.config,
    middlewareStack: realS3.middlewareStack,
    send: async (command) => {
      if (command?.constructor?.name === "DeleteObjectCommand") {
        deletedR2Keys.push(command.input.Key);
        return {};
      }
      return realS3.send(command);
    }
  };

  let currentUserId = "owner-1";
  let videoDeletedInDb = false;
  let moderatedPatch = null;

  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: currentUserId, email: `${currentUserId}@gidkami.app` }), { status: 200 });
    }
    if (u.includes("/rest/v1/profiles") && (!init?.method || init.method === "GET")) {
      const isAdmin = currentUserId === "admin-1";
      return new Response(JSON.stringify([{ id: currentUserId, is_admin: isAdmin, is_suspended: false }]), { status: 200 });
    }
    if (u.includes("/rest/v1/profiles") && init?.method === "PATCH") {
      moderatedPatch = JSON.parse(init.body);
      return new Response(JSON.stringify([{ id: "target-user", ...moderatedPatch }]), { status: 200 });
    }
    if (u.includes("/rest/v1/videos") && (!init?.method || init.method === "GET")) {
      return new Response(
        JSON.stringify([
          {
            id: "vid-123",
            creator_id: "owner-1",
            caption: '<script>alert("xss")</script> Dance',
            hashtags: ["gidkami"],
            category: "DANCE",
            music_title: "Pulse",
            duration_seconds: 15,
            r2_object_key: "videos/owner-1/clip.mp4",
            thumbnail_object_key: "thumbnails/owner-1/cover.jpg",
            profiles: { id: "owner-1", username: "owner_one", display_name: "Owner", initials: "OO", accent_hex: 4294914127 }
          }
        ]),
        { status: 200 }
      );
    }
    if (u.includes("/rest/v1/videos") && init?.method === "DELETE") {
      videoDeletedInDb = true;
      return new Response(null, { status: 204 });
    }
    if (u.includes("/auth/v1/admin/users/") && init?.method === "DELETE") {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  };

  const server = createGidkamiServer({
    r2Config: cfg,
    supabaseConfig: {
      url: "https://example.supabase.co",
      anonKey: "anon-key",
      serviceRoleKey: "service-role-secret"
    },
    s3Client: mockS3,
    fetchImpl: mockFetch
  });

  await new Promise((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address();
  try {
    // 1. Share landing page escapes script tags, plays video inline, and links to /app and gidkami://video/vid-123
    const shareRes = await fetch(`http://127.0.0.1:${port}/v/vid-123`);
    assert.equal(shareRes.status, 200);
    const html = await shareRes.text();
    assert.equal(html.includes("<script>alert"), false);
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(html.includes("gidkami://video/vid-123"));
    assert.ok(html.includes("<video controls playsinline"));
    assert.ok(html.includes("/app?v=vid-123"));

    // 2. Stranger cannot delete owner's video
    currentUserId = "stranger-9";
    const forbiddenDel = await fetch(`http://127.0.0.1:${port}/api/videos/vid-123`, {
      method: "DELETE",
      headers: { Authorization: "Bearer valid-jwt" }
    });
    assert.equal(forbiddenDel.status, 403);
    assert.equal(videoDeletedInDb, false);

    // 3. Owner deletes own video -> removes Supabase row + both R2 objects
    currentUserId = "owner-1";
    const ownerDel = await fetch(`http://127.0.0.1:${port}/api/videos/vid-123`, {
      method: "DELETE",
      headers: { Authorization: "Bearer valid-jwt" }
    });
    assert.equal(ownerDel.status, 200);
    assert.equal(videoDeletedInDb, true);
    assert.deepEqual(deletedR2Keys.sort(), [
      "thumbnails/owner-1/cover.jpg",
      "videos/owner-1/clip.mp4"
    ]);

    // 4. Non-admin cannot moderate users; admin succeeds
    currentUserId = "owner-1";
    const forbiddenMod = await fetch(`http://127.0.0.1:${port}/api/admin/moderate-user`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
      body: JSON.stringify({ targetUserId: "target-user", isVerified: true })
    });
    assert.equal(forbiddenMod.status, 403);

    currentUserId = "admin-1";
    const adminMod = await fetch(`http://127.0.0.1:${port}/api/admin/moderate-user`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer valid-jwt" },
      body: JSON.stringify({ targetUserId: "target-user", isVerified: true })
    });
    assert.equal(adminMod.status, 200);
    assert.equal(moderatedPatch.is_verified, true);

    // 5. Account deletion succeeds for authenticated user
    currentUserId = "owner-1";
    const delAccount = await fetch(`http://127.0.0.1:${port}/api/account`, {
      method: "DELETE",
      headers: { Authorization: "Bearer valid-jwt" }
    });
    assert.equal(delAccount.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Cross-platform Apple/Web PWA (/app, /manifest.webmanifest, /icon.svg, and HTML /) serves cleanly without exposing serviceRoleKey", async () => {
  const cfg = loadR2Config(TEST_R2_ENV);
  const s3Client = createR2S3Client(cfg);
  const secretToken = "super-secret-service-role-key-do-not-leak";
  const server = createGidkamiServer({
    r2Config: cfg,
    supabaseConfig: {
      url: "https://example.supabase.co",
      anonKey: "public-anon-key-safe",
      serviceRoleKey: secretToken
    },
    s3Client
  });

  await new Promise((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address();
  try {
    const appRes = await fetch(`http://127.0.0.1:${port}/app?v=vid-99`);
    assert.equal(appRes.status, 200);
    const appHtml = await appRes.text();
    assert.ok(appHtml.includes("apple-mobile-web-app-capable"));
    assert.ok(appHtml.includes("public-anon-key-safe"));
    assert.equal(appHtml.includes(secretToken), false);

    const browserRootRes = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { Accept: "text/html,application/xhtml+xml" }
    });
    assert.equal(browserRootRes.status, 200);
    assert.match(browserRootRes.headers.get("content-type") || "", /text\/html/);

    const manifestRes = await fetch(`http://127.0.0.1:${port}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.name, "Gidkami");
    assert.equal(manifest.start_url, "/app");

    const iconRes = await fetch(`http://127.0.0.1:${port}/icon.svg`);
    assert.equal(iconRes.status, 200);
    assert.match(iconRes.headers.get("content-type") || "", /image\/svg\+xml/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


