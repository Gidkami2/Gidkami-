export function loadSupabaseConfig(env = process.env) {
  const url = (env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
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

export async function saveVideoMetadataToSupabase({
  supabaseConfig,
  accessToken,
  metadata,
  fetchImpl = fetch
}) {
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

  const response = await fetchImpl(
    `${supabaseConfig.url}/rest/v1/videos?select=*,profiles:creator_id(id,username,display_name,initials,accent_hex,is_verified)&order=created_at.desc&limit=${limit}`,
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
