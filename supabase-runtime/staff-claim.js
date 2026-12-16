// One-time invitation is the credential. Never accept an email, role or outlet from the caller.
const ALLOWED_ORIGINS = new Set([
  'https://pos.96degree.co.in',
  'https://paanagam-pos-supabase-candidate.onrender.com',
]);

export function buildStaffClaimHeaders(originHeader) {
  const headers = {
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (originHeader && ALLOWED_ORIGINS.has(originHeader)) {
    headers['Access-Control-Allow-Origin'] = originHeader;
    headers['Access-Control-Allow-Headers'] = 'content-type';
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
  }
  return headers;
}

export async function handleStaffClaim(request, serviceRoleKey, fetchImpl = fetch) {
  const reqOrigin = request.headers.get('origin');
  const approved = Boolean(reqOrigin && ALLOWED_ORIGINS.has(reqOrigin));
  const headers = buildStaffClaimHeaders(reqOrigin);
  const reply = (body, status = 200) => Response.json(body, { headers, status });

  if (!approved) return reply({}, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({}, 403);

  try {
    const { code } = await request.json();
    if (typeof code !== 'string' || !/^[a-f0-9]{64}$/.test(code)) throw Error();
    const post = async (path, body) => {
      const r = await fetchImpl('https://dmazzhiyljwxwthkzsuv.supabase.co' + path, {
        method: 'POST',
        headers: {
          apikey: serviceRoleKey,
          Authorization: 'Bearer ' + serviceRoleKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw Error();
      return r.json();
    };
    const claim = await post('/rest/v1/rpc/pos_claim_staff_invite_v1', { secret: code });
    if (claim.existing === true) return reply({ existing: true });
    if (!claim.email || claim.existing !== false) throw Error();
    const invite = await post('/auth/v1/admin/generate_link', { type: 'invite', email: claim.email });
    if (!invite.hashed_token || invite.verification_type !== 'invite') throw Error();
    return reply({ hash: invite.hashed_token });
  } catch {
    return reply({ error: 'Invitation unavailable' }, 403);
  }
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((request) => handleStaffClaim(request, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')));
}
