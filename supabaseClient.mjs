export function loadSupabaseConfig(env = process.env) {
  const url = (env.SUPABASE_URL || "")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/rest\/v1$/i, "")
    .replace(/\/+$/, "");
  const anonKey = (env.SUPABASE_ANON_KEY || "").trim();
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  if (!url || !anonKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_ANON_KEY environment variables.");
  }

  return { url, anonKey, serviceRoleKey };
}

export async function verifySupabaseUser(authHeader, supabaseConfig, fetchImpl = fetch) {
  const token = String(authHeader || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    const err = new Error("Missing Authorization Bearer token.");
    err.statusCode = 401;
    throw err;
  }

  const response = await fetchImpl(`${supabaseConfig.url}/auth/v1/user`, {
    method: "GET",
    headers: {
      apikey: supabaseConfig.anonKey,
      Authorization: `Bearer ${token}`
    }
  });

  if (!response.ok) {
    const err = new Error("Invalid or expired Supabase session token.");
    err.statusCode = 401;
    throw err;
  }

  const user = await response.json();
  if (!user?.id) {
    const err = new Error("Supabase user record missing id.");
    err.statusCode = 401;
    throw err;
  }

  return { user, accessToken: token };
}

export async function ensureActiveCreatorProfile({
  supabaseConfig,
  userId,
  accessToken,
  fetchImpl = fetch
}) {
  const apiKey = supabaseConfig.serviceRoleKey || supabaseConfig.anonKey;
  const authBearer = supabaseConfig.serviceRoleKey ? supabaseConfig.serviceRoleKey : accessToken;
  const headers = {
    apikey: apiKey
  };
  if (authBearer) {
    headers.Authorization = `Bearer ${authBearer}`;
  }

  const response = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,is_suspended`,
    { method: "GET", headers }
  );

  if (!response.ok) {
    const body = await response.text();
    const err = new Error(`Failed to verify creator status (${response.status}): ${body}`);
    err.statusCode = response.status >= 400 && response.status < 500 ? response.status : 502;
    throw err;
  }

  const rows = await response.json();
  const profile = Array.isArray(rows) ? rows[0] : rows;
  if (!profile) {
    const err = new Error("Complete your creator profile setup before publishing videos.");
    err.statusCode = 400;
    throw err;
  }
  if (profile.is_suspended === true) {
    const err = new Error("Suspended accounts cannot upload or publish videos.");
    err.statusCode = 403;
    throw err;
  }
  return profile;
}

export async function saveVideoMetadataToSupabase({
  supabaseConfig,
  accessToken,
  metadata,
  fetchImpl = fetch
}) {
  await ensureActiveCreatorProfile({
    supabaseConfig,
    userId: metadata.creator_id,
    accessToken,
    fetchImpl
  });

  const apiKey = supabaseConfig.serviceRoleKey || supabaseConfig.anonKey;
  const authBearer = supabaseConfig.serviceRoleKey ? supabaseConfig.serviceRoleKey : accessToken;

  const response = await fetchImpl(`${supabaseConfig.url}/rest/v1/videos`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: apiKey,
      Authorization: `Bearer ${authBearer}`,
      Prefer: "return=representation"
    },
    body: JSON.stringify(metadata)
  });

  if (!response.ok) {
    const body = await response.text();
    const err = new Error(`Failed to persist video metadata in Supabase (${response.status}): ${body}`);
    err.statusCode = response.status;
    throw err;
  }

  const rows = await response.json();
  return Array.isArray(rows) ? rows[0] : rows;
}

export async function fetchVideosFromSupabase({
  supabaseConfig,
  accessToken,
  limit = 25,
  cursor = null,
  fetchImpl = fetch
}) {
  const headers = {
    apikey: supabaseConfig.anonKey
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const safeLimit = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 25));
  const selectFields = [
    "*",
    "profiles:creator_id(id,username,display_name,initials,accent_hex,avatar_url,is_verified,creator_stats(followers_count,following_count,total_video_likes,videos_count))"
  ].join(",");

  const cursorQuery = cursor ? `&created_at=lt.${encodeURIComponent(String(cursor).trim())}` : "";
  const response = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/videos?select=${selectFields}${cursorQuery}&order=created_at.desc&limit=${safeLimit}`,
    { method: "GET", headers }
  );

  if (!response.ok) {
    const body = await response.text();
    const err = new Error(`Failed to load videos from Supabase (${response.status}): ${body}`);
    err.statusCode = response.status;
    throw err;
  }

  return await response.json();
}

export async function fetchVideoByIdFromSupabase({
  supabaseConfig,
  videoId,
  accessToken,
  fetchImpl = fetch
}) {
  const cleanId = String(videoId || "").trim();
  if (!cleanId) return null;

  const headers = { apikey: supabaseConfig.anonKey };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const selectFields = [
    "*",
    "profiles:creator_id(id,username,display_name,initials,accent_hex,avatar_url,is_verified)"
  ].join(",");

  const response = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/videos?id=eq.${encodeURIComponent(cleanId)}&select=${selectFields}&limit=1`,
    { method: "GET", headers }
  );

  if (!response.ok) {
    return null;
  }
  const rows = await response.json();
  return Array.isArray(rows) ? rows[0] || null : rows;
}

export async function deleteVideoInSupabase({
  supabaseConfig,
  videoId,
  userId,
  accessToken,
  fetchImpl = fetch
}) {
  const cleanVideoId = String(videoId || "").trim();
  if (!cleanVideoId) {
    const err = new Error("Missing video id.");
    err.statusCode = 400;
    throw err;
  }

  const apiKey = supabaseConfig.serviceRoleKey || supabaseConfig.anonKey;
  const authBearer = supabaseConfig.serviceRoleKey ? supabaseConfig.serviceRoleKey : accessToken;
  const authHeaders = { apikey: apiKey, Authorization: `Bearer ${authBearer}` };

  const [actorRes, videoRes] = await Promise.all([
    fetchImpl(
      `${supabaseConfig.url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,is_admin,is_suspended`,
      { method: "GET", headers: authHeaders }
    ),
    fetchImpl(
      `${supabaseConfig.url}/rest/v1/videos?id=eq.${encodeURIComponent(cleanVideoId)}&select=id,creator_id,r2_object_key,thumbnail_object_key`,
      { method: "GET", headers: authHeaders }
    )
  ]);

  if (!actorRes.ok || !videoRes.ok) {
    const err = new Error("Failed to verify video deletion permissions.");
    err.statusCode = 502;
    throw err;
  }

  const actorRows = await actorRes.json();
  const actor = Array.isArray(actorRows) ? actorRows[0] : actorRows;
  const videoRows = await videoRes.json();
  const targetVideo = Array.isArray(videoRows) ? videoRows[0] : videoRows;

  if (!targetVideo) {
    const err = new Error("Video not found.");
    err.statusCode = 404;
    throw err;
  }

  const isActiveAdmin = actor?.is_admin === true && actor?.is_suspended !== true;
  const isActiveOwner = targetVideo.creator_id === userId && actor?.is_suspended !== true;
  if (!isActiveAdmin && !isActiveOwner) {
    const err = new Error("You do not have permission to delete this video.");
    err.statusCode = 403;
    throw err;
  }

  const delRes = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/videos?id=eq.${encodeURIComponent(cleanVideoId)}`,
    { method: "DELETE", headers: authHeaders }
  );
  if (!delRes.ok) {
    const body = await delRes.text();
    const err = new Error(`Failed to delete video in Supabase (${delRes.status}): ${body}`);
    err.statusCode = delRes.status;
    throw err;
  }

  return targetVideo;
}

export async function moderateUserInSupabase({
  supabaseConfig,
  actorUserId,
  targetUserId,
  isSuspended,
  isVerified,
  fetchImpl = fetch
}) {
  if (!supabaseConfig.serviceRoleKey) {
    const err = new Error("Server admin credentials (SUPABASE_SERVICE_ROLE_KEY) are not configured.");
    err.statusCode = 503;
    throw err;
  }
  const cleanTargetId = String(targetUserId || "").trim();
  if (!cleanTargetId) {
    const err = new Error("Missing target user id.");
    err.statusCode = 400;
    throw err;
  }

  const headers = {
    apikey: supabaseConfig.serviceRoleKey,
    Authorization: `Bearer ${supabaseConfig.serviceRoleKey}`
  };

  const actorRes = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/profiles?id=eq.${encodeURIComponent(actorUserId)}&select=id,is_admin,is_suspended`,
    { method: "GET", headers }
  );
  if (!actorRes.ok) {
    const err = new Error("Failed to verify administrator permissions.");
    err.statusCode = 502;
    throw err;
  }
  const actorRows = await actorRes.json();
  const actor = Array.isArray(actorRows) ? actorRows[0] : actorRows;
  if (!actor || actor.is_admin !== true || actor.is_suspended === true) {
    const err = new Error("Only active Gidkami administrators can moderate accounts.");
    err.statusCode = 403;
    throw err;
  }
  if (actorUserId === cleanTargetId && isSuspended === true) {
    const err = new Error("Administrators cannot suspend their own account.");
    err.statusCode = 400;
    throw err;
  }

  const patch = {};
  if (typeof isSuspended === "boolean") patch.is_suspended = isSuspended;
  if (typeof isVerified === "boolean") patch.is_verified = isVerified;
  if (Object.keys(patch).length === 0) {
    const err = new Error("No moderation fields provided.");
    err.statusCode = 400;
    throw err;
  }

  const updateRes = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/profiles?id=eq.${encodeURIComponent(cleanTargetId)}`,
    {
      method: "PATCH",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: JSON.stringify(patch)
    }
  );
  if (!updateRes.ok) {
    const body = await updateRes.text();
    const err = new Error(`Failed to update user moderation status (${updateRes.status}): ${body}`);
    err.statusCode = updateRes.status;
    throw err;
  }
  const updatedRows = await updateRes.json();
  return Array.isArray(updatedRows) ? updatedRows[0] : updatedRows;
}

export async function deleteUserAccountInSupabase({
  supabaseConfig,
  userId,
  fetchImpl = fetch
}) {
  if (!supabaseConfig.serviceRoleKey) {
    const err = new Error("Account deletion requires SUPABASE_SERVICE_ROLE_KEY on the backend server.");
    err.statusCode = 503;
    throw err;
  }
  const cleanUserId = String(userId || "").trim();
  const headers = {
    apikey: supabaseConfig.serviceRoleKey,
    Authorization: `Bearer ${supabaseConfig.serviceRoleKey}`
  };

  // Collect all R2 keys owned by the user before cascading auth.users delete
  const videosRes = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/videos?creator_id=eq.${encodeURIComponent(cleanUserId)}&select=r2_object_key,thumbnail_object_key`,
    { method: "GET", headers }
  );
  const mediaKeys = [];
  if (videosRes.ok) {
    const rows = await videosRes.json();
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row.r2_object_key) mediaKeys.push(row.r2_object_key);
        if (row.thumbnail_object_key) mediaKeys.push(row.thumbnail_object_key);
      }
    }
  }

  const deleteAuthRes = await fetchImpl(
    `${supabaseConfig.url}/auth/v1/admin/users/${encodeURIComponent(cleanUserId)}`,
    { method: "DELETE", headers }
  );
  if (!deleteAuthRes.ok && deleteAuthRes.status !== 404) {
    const body = await deleteAuthRes.text();
    const err = new Error(`Failed to delete user account (${deleteAuthRes.status}): ${body}`);
    err.statusCode = deleteAuthRes.status;
    throw err;
  }

  return { deletedMediaKeys: mediaKeys };
}
