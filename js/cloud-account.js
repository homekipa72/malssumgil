/* Optional account, private cloud backup/sync, and admin analytics.
 * Guest mode remains fully usable when Supabase is not configured or unavailable.
 */
(function () {
  'use strict';

  const SYNC_KEYS = [
    'activePlanId', 'savedPlans', 'completedPlans_v1', 'planReadingState_v1',
    'cumulativeReading_v1', 'lastReadByPlan', 'verseRead_v1', 'chapterRead_v1',
    'verseTotal_v1', 'verseShelf_v1', 'notes', 'themePref', 'fontFamily',
    'fontSize', 'lineHeight', 'hideNotes', 'days', 'start', 'planType',
    'customPeriods', 'customBooks', 'weeklyPlanId', 'readScrollMap_v1',
    'icsAlarm', 'icsRange', 'icsTime'
  ];
  const EVENT_COOLDOWN_MS = 8000;
  let client = null;
  let currentUser = null;
  let isAdmin = false;
  let ready = false;
  let syncing = false;
  let applyingCloud = false;
  let syncTimer = null;
  let retryTimer = null;
let retryAttempt = 0;
const SYNC_RETRY_DELAYS = [5000, 15000, 60000];
  let lastEventAt = Object.create(null);
  let syncMessage = '이 기기에 기록을 저장하고 있습니다.';
  const LAST_SYNC_KEY = 'malssumgil_last_sync_at_v1';

  const $ = (id) => document.getElementById(id);
  const escapeHtml = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
  const formatDate = (value) => {
    if (!value) return '—';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' });
  };

  function setMessage(message, error) {
    const el = $('accountMessage');
    if (el) {
      el.textContent = message;
      el.classList.toggle('error', !!error);
    }
  }

  function updateAccountUI() {
    const buttonLabel = $('accountButtonLabel');
    const hint = $('accountButtonHint');
    const signedOut = $('accountSignedOut');
    const signedIn = $('accountSignedIn');
    const adminNav = $('adminNavButton');
    if (buttonLabel) buttonLabel.textContent = currentUser ? '계정 · 동기화' : '기록 동기화 · 로그인';
    if (hint) hint.textContent = currentUser ? (isAdmin ? '관리자 계정' : '계정 연결됨 · 기록 동기화') : '가입 없이 바로 이용할 수 있습니다.';
    if (signedOut) signedOut.classList.toggle('hidden', !!currentUser);
    if (signedIn) signedIn.classList.toggle('hidden', !currentUser);
    if ($('accountUserEmail')) $('accountUserEmail').textContent = currentUser ? (currentUser.email || '연결된 계정') : '';
    const lastSyncAt = window.localStorage.getItem(LAST_SYNC_KEY);
if ($('accountSyncStatus')) {
  $('accountSyncStatus').textContent = syncMessage +
    ' · 마지막 성공: ' + (lastSyncAt ? formatDate(lastSyncAt) : '기록 없음');
}
    if (adminNav) adminNav.classList.toggle('hidden', !isAdmin);
    const adminShortcut = $('adminAccountShortcut');
    if (adminShortcut) adminShortcut.classList.toggle('hidden', !isAdmin);
  }

  function openAccount() {
    const modal = $('accountModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
    updateAccountUI();
    if (!currentUser && $('accountEmail')) $('accountEmail').focus();
  }

  function closeAccount() {
    const modal = $('accountModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
  }

  function loadSupabaseLibrary() {
    if (window.supabase && window.supabase.createClient) return Promise.resolve(true);
    return new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
      script.async = true;
      script.onload = () => resolve(!!(window.supabase && window.supabase.createClient));
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
  }

  function parseRaw(raw) {
    if (raw == null) return null;
    try { return JSON.parse(raw); } catch (_) { return raw; }
  }


  function collectLocalData() {
    const result = {};
    SYNC_KEYS.forEach((key) => {
      try {
        let raw = window.localStorage.getItem(key);
        if (raw == null && window.store && typeof store.getItem === 'function') raw = store.getItem(key);
        if (raw != null) result[key] = raw;
      } catch (_) { /* storage may be blocked in private browsing */ }
    });
    return result;
  }

  const SYNC_BASE_KEY = 'malssumgil_cloud_sync_base_v1';
  const MISSING = Object.freeze({ missing: true });

  function sameValue(a, b) {
    if (a === b) return true;
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; }
  }

  function itemIdentity(item) {
    if (item && typeof item === 'object') {
      if (item.id != null) return 'id:' + item.id;
      if (item.key != null) return 'key:' + item.key;
      if (item.date != null) return 'date:' + item.date;
    }
    return 'value:' + JSON.stringify(item);
  }

  // Three-way merge preserves edits from both devices and propagates deletions
  // by comparing each device with the last successfully synchronized snapshot.
  function mergeThreeWay(base, local, cloud) {
    if (sameValue(local, base)) return cloud;
    if (sameValue(cloud, base)) return local;
    if (local === MISSING && base !== MISSING) return MISSING;
    if (cloud === MISSING && base !== MISSING) return MISSING;

    if (Array.isArray(local) && Array.isArray(cloud)) {
      const b = Array.isArray(base) ? base : [];
      const bm = new Map(b.map((item) => [itemIdentity(item), item]));
      const lm = new Map(local.map((item) => [itemIdentity(item), item]));
      const cm = new Map(cloud.map((item) => [itemIdentity(item), item]));
      const keys = [...new Set([...lm.keys(), ...cm.keys(), ...bm.keys()])];
      const merged = [];
      keys.forEach((key) => {
        const bv = bm.has(key) ? bm.get(key) : MISSING;
        const lv = lm.has(key) ? lm.get(key) : MISSING;
        const cv = cm.has(key) ? cm.get(key) : MISSING;
        const value = mergeThreeWay(bv, lv, cv);
        if (value !== MISSING) merged.push(value);
      });
      return merged;
    }

    if (local && cloud && typeof local === 'object' && typeof cloud === 'object'
      && !Array.isArray(local) && !Array.isArray(cloud)) {
      const b = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
      const keys = new Set([...Object.keys(b), ...Object.keys(local), ...Object.keys(cloud)]);
      const merged = {};
      keys.forEach((key) => {
        const bv = Object.prototype.hasOwnProperty.call(b, key) ? b[key] : MISSING;
        const lv = Object.prototype.hasOwnProperty.call(local, key) ? local[key] : MISSING;
        const cv = Object.prototype.hasOwnProperty.call(cloud, key) ? cloud[key] : MISSING;
        const value = mergeThreeWay(bv, lv, cv);
        if (value !== MISSING) merged[key] = value;
      });
      return merged;
    }

    // Concurrent scalar edits resolve to the cloud value; unchanged values take
    // the other device's update. The next sync snapshot prevents repeat conflicts.
    return cloud;
  }

  function readSyncBase() {
    try { return JSON.parse(window.localStorage.getItem(SYNC_BASE_KEY) || '{}'); }
    catch (_) { return {}; }
  }

  function mergePayload(localPayload, cloudPayload) {
    const basePayload = readSyncBase();
    const result = {};
    SYNC_KEYS.forEach((key) => {
      const baseRaw = Object.prototype.hasOwnProperty.call(basePayload, key) ? basePayload[key] : MISSING;
      const localRaw = Object.prototype.hasOwnProperty.call(localPayload, key) ? localPayload[key] : MISSING;
      const cloudRaw = Object.prototype.hasOwnProperty.call(cloudPayload || {}, key) ? cloudPayload[key] : MISSING;
      const baseValue = baseRaw === MISSING ? MISSING : parseRaw(baseRaw);
      const localValue = localRaw === MISSING ? MISSING : parseRaw(localRaw);
      const cloudValue = cloudRaw === MISSING ? MISSING : parseRaw(cloudRaw);
      const merged = mergeThreeWay(baseValue, localValue, cloudValue);
      if (merged !== MISSING) result[key] = typeof merged === 'string' ? merged : JSON.stringify(merged);
    });
    return result;
  }

  function applyPayload(payload) {
    applyingCloud = true;
    try {
      const next = payload || {};
      SYNC_KEYS.forEach((key) => {
        if (!Object.prototype.hasOwnProperty.call(next, key)) window.localStorage.removeItem(key);
      });
      Object.entries(next).forEach(([key, value]) => {
        if (!SYNC_KEYS.includes(key) || typeof value !== 'string') return;
        window.localStorage.setItem(key, value);
      });
    } finally {
      applyingCloud = false;
    }
  }
function scheduleSyncRetry() {
  if (!currentUser || retryTimer) return;

  if (retryAttempt >= SYNC_RETRY_DELAYS.length) {
    syncMessage = '자동 재시도가 종료되었습니다. 인터넷 연결을 확인한 뒤 다시 동기화해 주세요.';
    updateAccountUI();
    return;
  }

  const delay = SYNC_RETRY_DELAYS[retryAttempt];
  retryAttempt++;

  syncMessage = Math.round(delay / 1000) +
    '초 후 동기화를 다시 시도합니다.';
  updateAccountUI();

  retryTimer = setTimeout(() => {
    retryTimer = null;
    syncNow();
  }, delay);
}
    // 개인정보를 제외한 오류 기록
  async function recordClientError(operation, error) {
    if (!client || !currentUser) return false;

    const allowed = [
      'sync',
      'activity_log',
      'login',
      'initialization',
      'admin_dashboard'
    ];

    if (!allowed.includes(operation)) return false;

    const errorCode =
      error && typeof error.code === 'string'
        ? error.code.slice(0, 40)
        : null;

    try {
      const { error: insertError } = await client
        .from('client_error_events')
        .insert({
          user_id: currentUser.id,
          operation,
          error_code: errorCode
        });

      if (insertError) throw insertError;
      return true;
    } catch (_) {
      console.warn('오류 기록을 저장하지 못했습니다.');
      return false;
    }
  }
  async function syncNow() {
    if (!client || !currentUser) return false;
    if (syncing) {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(() => { syncNow(); }, 1600);
      return false;
    }
    syncing = true;
    syncMessage = '기록을 동기화하고 있습니다…';
    updateAccountUI();
    try {
      const { data: row, error: readError } = await client
        .from('user_app_data').select('payload').eq('user_id', currentUser.id).maybeSingle();
      if (readError) throw readError;
      const cloudPayload = row && row.payload ? row.payload : readSyncBase();
      const merged = mergePayload(collectLocalData(), cloudPayload);
      applyPayload(merged);
      const { error: writeError } = await client.from('user_app_data').upsert({
        user_id: currentUser.id,
        payload: merged,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id' });
      if (writeError) throw writeError;
      try {
  window.localStorage.setItem(SYNC_BASE_KEY, JSON.stringify(merged));
  window.localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
} catch (_) {}
      if (retryTimer) clearTimeout(retryTimer);
retryTimer = null;
retryAttempt = 0;
      syncMessage = '동기화 완료 · ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
      updateAccountUI();
      return true;
    } catch (error) {
      console.error('말씀의 길 동기화 오류:', error);
      await recordClientError('sync', error);
syncMessage = '동기화에 실패했습니다. 이 기기의 기록은 그대로 보존됩니다.';
scheduleSyncRetry();
      return false;
    } finally {
      syncing = false;
    }
  }

  function queueSync(key) {
    if (applyingCloud || !currentUser || !ready || !SYNC_KEYS.includes(key)) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncNow(); }, 1800);
    const eventMap = {
      planReadingState_v1: 'reading_progress_updated',
      verseRead_v1: 'reading_progress_updated',
      chapterRead_v1: 'reading_progress_updated',
      notes: 'meditation_saved',
      verseShelf_v1: 'verse_meditation_saved'
    };
    if (eventMap[key]) trackEvent(eventMap[key]);
  }

  
  async function trackEvent(eventName, metadata) {
    if (!client || !currentUser) return false;

    const now = Date.now();
    if (lastEventAt[eventName] &&
        now - lastEventAt[eventName] < EVENT_COOLDOWN_MS) {
      return false;
    }

    lastEventAt[eventName] = now;

    try {
      const { error } = await client.from('activity_events').insert({
        user_id: currentUser.id,
        event_name: eventName,
        metadata: metadata || {}
      });

      if (error) throw error;
      return true;
    } catch (error) {
      delete lastEventAt[eventName];
      console.warn('활동 기록을 저장하지 못했습니다:', error);
      await recordClientError('activity_log', error);
      return false;
    }
  }


  async function refreshRole() {
    isAdmin = false;
    if (!client || !currentUser) return;
    const { data, error } = await client.from('user_roles').select('role').eq('user_id', currentUser.id).eq('role', 'admin').maybeSingle();
    if (!error && data) isAdmin = true;
  }

  async function onSessionChanged(user) {
    currentUser = user || null;
    isAdmin = false;
    if (currentUser) {
      await refreshRole();
      await syncNow();
      await trackEvent('app_open');
    } else {
      syncMessage = '이 기기에 기록을 저장하고 있습니다.';
    }
    updateAccountUI();
  }

  async function sendMagicLink() {
    if (!client) {
      setMessage('계정 기능이 아직 연결되지 않았습니다. 현재는 가입 없이 이 기기에서 계속 사용할 수 있습니다.', true);
      return;
    }
    const email = ($('accountEmail') && $('accountEmail').value || '').trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setMessage('올바른 이메일 주소를 입력해 주세요.', true);
      return;
    }
    const button = $('accountSendLink');
    if (button) button.disabled = true;
    setMessage('로그인 링크를 전송하고 있습니다…');
    try {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.origin }
      });
      if (error) throw error;
      setMessage('로그인 링크를 이메일로 보냈습니다. 메일을 열어 링크를 누르면 기존 기기 기록이 계정에 연결됩니다.');
    } catch (error) {
      setMessage(error.message || '로그인 링크를 보내지 못했습니다.', true);
      await recordClientError('login', error);
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function signOut() {
    if (!client) return;
    const { error } = await client.auth.signOut();
    if (error) {
      syncMessage = '로그아웃하지 못했습니다: ' + error.message;
      updateAccountUI();
      return;
    }
    closeAccount();
  }

  
  let adminUsersCache = [];
  let adminFiltersBound = false;

  function renderAdminUserList() {
    const list = $('adminUserList');
    if (!list) return;

    const query = String(($('adminUserSearch') && $('adminUserSearch').value) || '').trim().toLocaleLowerCase('ko-KR');
    const role = ($('adminRoleFilter') && $('adminRoleFilter').value) || 'all';
    const verify = ($('adminVerifyFilter') && $('adminVerifyFilter').value) || 'all';

    const filtered = adminUsersCache.filter((u) => {
      const haystack = [u.display_name, u.email].filter(Boolean).join(' ').toLocaleLowerCase('ko-KR');
      const isUserAdmin = u.is_admin === true || u.role === 'admin';
      const isVerified = !!u.email_confirmed;

      return (!query || haystack.includes(query))
        && (role === 'all' || (role === 'admin' ? isUserAdmin : !isUserAdmin))
        && (verify === 'all' || (verify === 'yes' ? isVerified : !isVerified));
    });

    const count = $('adminUserCount');
    if (count) count.textContent = filtered.length.toLocaleString('ko-KR') + '명 표시 · 전체 ' + adminUsersCache.length.toLocaleString('ko-KR') + '명';

    list.innerHTML = filtered.length
      ? '<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>사용자</th><th>계정 권한</th><th>이메일 인증</th><th>가입일</th><th>최근 접속</th><th>최근 활동</th><th>활동 수(30일)</th></tr></thead><tbody>' + filtered.map((u) => {
          const isUserAdmin = u.is_admin === true || u.role === 'admin';
          const isVerified = !!u.email_confirmed;

          return '<tr><td>' + escapeHtml(u.display_name || u.email || '이름 없음') +
            '<div class="small muted">' + escapeHtml(u.email || '') +
            '</div></td><td>' + (isUserAdmin ? '관리자' : '일반 사용자') +
            '</td><td>' + (isVerified ? '인증 완료' : '미인증') +
            '</td><td>' + escapeHtml(formatDate(u.created_at)) +
            '</td><td>' + escapeHtml(formatDate(u.last_sign_in_at)) +
            '</td><td>' + escapeHtml(formatDate(u.last_activity_at)) +
            '</td><td>' + Number(u.events_30d || 0).toLocaleString('ko-KR') +
            '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="small muted">조건에 맞는 사용자가 없습니다.</p>';
  }

  function bindAdminFilters() {
    if (adminFiltersBound) return;

    ['adminUserSearch', 'adminRoleFilter', 'adminVerifyFilter'].forEach((id) => {
      const el = $(id);
      if (el) {
        el.addEventListener(id === 'adminUserSearch' ? 'input' : 'change', renderAdminUserList);
      }
    });

    adminFiltersBound = true;
  }
async function renderAdminErrors() {
  const list = $('adminErrorList');
  const count = $('adminErrorCount');

  if (!list || !count) return;

  list.innerHTML = '<p class="small muted">오류 기록을 불러오는 중…</p>';

  try {
    const { data, error } = await client
      .from('client_error_events')
      .select('id, operation, error_code, created_at')
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) throw error;

    const rows = Array.isArray(data) ? data : [];

    count.textContent = rows.length + '건';

    list.innerHTML = rows.length
      ? '<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>발생 시각</th><th>오류 종류</th><th>오류 코드</th></tr></thead><tbody>' +
        rows.map((row) =>
          '<tr><td>' + escapeHtml(formatDate(row.created_at)) +
          '</td><td>' + escapeHtml(row.operation || '') +
          '</td><td>' + escapeHtml(row.error_code || '-') +
          '</td></tr>'
        ).join('') +
        '</tbody></table></div>'
      : '<p class="small muted">저장된 오류 기록이 없습니다.</p>';

  } catch (error) {
    console.error('오류 기록 조회 오류:', error);
    count.textContent = '조회 실패';
    list.innerHTML = '<p class="small error">오류 기록을 불러오지 못했습니다. 테이블과 관리자 권한을 확인해 주세요.</p>';
  }
}
  async function renderAdmin(force) {
    if (!isAdmin || !client) {
      if (typeof window.toast === 'function') window.toast('관리자 권한이 필요합니다.');
      if (typeof window.view === 'function') window.view('home');
      return;
    }

    const list = $('adminUserList');
    if (list) list.innerHTML = '<p class="small muted">사용 현황을 불러오는 중…</p>';

    try {
      const [summaryResult, usersResult] = await Promise.all([
        client.rpc('admin_dashboard_summary'),
        client.rpc('admin_user_overview', { p_limit: 100 })
      ]);

      if (summaryResult.error) throw summaryResult.error;
      if (usersResult.error) throw usersResult.error;

      const summary = summaryResult.data || {};

      const metrics = {
        adminTotalUsers: summary.total_users,
        adminActiveToday: summary.active_today,
        adminActive7d: summary.active_7d,
        adminActive30d: summary.active_30d
      };

      Object.entries(metrics).forEach(([id, value]) => {
        if ($(id)) $(id).textContent = Number(value || 0).toLocaleString('ko-KR');
      });

      adminUsersCache = Array.isArray(usersResult.data) ? usersResult.data : [];

      bindAdminFilters();
      renderAdminUserList();
      await renderAdminErrors();
      
      if (force) syncMessage = '관리자 통계를 새로고침했습니다.';
    } catch (error) {
      console.error('관리자 통계 조회 오류:', error);
      await recordClientError('admin_dashboard', error);
      if (list) list.innerHTML = '<p class="small error">관리자 통계를 불러오지 못했습니다. 데이터베이스 SQL 적용 및 관리자 권한을 확인해 주세요.</p>';
    }
  }


  async function initialize() {
    updateAccountUI();
    if (window.store && typeof store.onWrite === 'function') store.onWrite((key) => queueSync(key));
    try {
      const response = await fetch('/api/config', { cache: 'no-store' });
      if (!response.ok) throw new Error('설정 API 오류');
      const config = await response.json();
      if (!config.supabaseUrl || !config.supabaseAnonKey) {
        ready = true;
        setMessage('계정 연결은 아직 설정되지 않았습니다. 회원가입 없이 모든 기본 기능을 사용할 수 있습니다.');
        return;
      }
      const loaded = await loadSupabaseLibrary();
      if (!loaded) throw new Error('로그인 모듈을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
      client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
      ready = true;
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      await onSessionChanged(data.session && data.session.user);
      client.auth.onAuthStateChange((_event, session) => {
        // Supabase recommends keeping auth callbacks synchronous; defer database work.
        setTimeout(() => { onSessionChanged(session && session.user); }, 0);
      });
    } catch (error) {
      console.warn('계정 기능을 초기화하지 못했습니다. 게스트 모드로 계속합니다.', error);
      await recordClientError('initialization', error);
      ready = true;
      client = null;
      setMessage('계정 서버에 연결하지 못했습니다. 이 기기의 기록은 그대로 사용할 수 있습니다.', true);
    }
  }

  window.cloudAccount = {
    openAccount, closeAccount, sendMagicLink, signOut, syncNow, renderAdmin,
    trackEvent,
    get user() { return currentUser; },
    get isAdmin() { return isAdmin; },
    get configured() { return !!client; }
  };
window.addEventListener('online', () => {
  if (!client || !currentUser) return;

  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryAttempt = 0;

  syncMessage = '인터넷 연결이 복구되었습니다. 동기화를 시작합니다.';
  updateAccountUI();
  syncNow();
});
  document.addEventListener('DOMContentLoaded', () => {
    const modal = $('accountModal');
    if (modal) modal.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeAccount(); });
    initialize();
  });
})();
