
'use strict';

module.exports = async function accountDeleteHandler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !anonKey || !serviceKey) {
    return res.status(500).json({ error: 'Server configuration is incomplete.' });
  }

  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return res.status(401).json({ error: '로그인이 필요합니다.' });
  }

  const userToken = match[1];

  try {
    // Verify the caller's access token with Supabase Auth.
    const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${userToken}`
      }
    });

    if (!userResponse.ok) {
      return res.status(401).json({ error: '로그인 정보를 확인할 수 없습니다. 다시 로그인해 주세요.' });
    }

    const user = await userResponse.json();

    if (!user || !user.id) {
      return res.status(401).json({ error: '계정 정보를 확인할 수 없습니다.' });
    }

    // Protect the last administrator account.
    const adminsResponse = await fetch(
      `${supabaseUrl}/rest/v1/user_roles?role=eq.admin&select=user_id`,
      {
        method: 'GET',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`
        }
      }
    );

    if (!adminsResponse.ok) {
      return res.status(503).json({ error: '관리자 계정 보호 확인에 실패했습니다. 삭제를 진행하지 않았습니다.' });
    }

    const admins = await adminsResponse.json();
    const isAdmin = Array.isArray(admins) &&
      admins.some((item) => item.user_id === user.id);

    if (isAdmin && admins.length <= 1) {
      return res.status(409).json({
        error: '마지막 관리자 계정은 삭제할 수 없습니다. 먼저 다른 관리자 계정을 지정해 주세요.'
      });
    }

    // Delete only the user verified from the access token.
    const deleteResponse = await fetch(
      `${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(user.id)}`,
      {
        method: 'DELETE',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`
        }
      }
    );

    if (!deleteResponse.ok) {
      return res.status(502).json({ error: '계정을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.' });
    }

    return res.status(200).json({ success: true });
  } catch (_) {
    return res.status(500).json({ error: '계정 삭제 요청을 처리하지 못했습니다.' });
  }
};
