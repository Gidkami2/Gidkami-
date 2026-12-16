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
  fetchImpl = fetch
}) {
  const headers = {
    apikey: supabaseConfig.anonKey
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  const selectFields = [
    "*",
    "profiles:creator_id(id,username,display_name,initials,accent_hex,avatar_url,is_verified,creator_stats(followers_count,following_count,total_video_likes,videos_count))"
  ].join(",");

  const response = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/videos?select=${selectFields}&order=created_at.desc&limit=${limit}`,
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
