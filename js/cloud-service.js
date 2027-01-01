/**
 * 광산 매니저 - Firebase 익명 인증 + Firestore 클라우드 동기화 + 온라인 랭킹 + 멀티탭 보호
 *
 * 설계 목표:
 * 1. Firebase Spark(무료 요금제)만으로 운영 (결제 수단 등록 불필요)
 * 2. LocalStorage 우선 저장 -> 주기적/핵심 이벤트 배치 동기화 (쓰기 횟수 최소화)
 * 3. 회원가입/비밀번호 없는 Firebase Anonymous Auth 자동 인식 (UID 브라우저 영구 유지)
 * 4. 로컬-클라우드 충돌 시 진행도 유실/구버전 덮어쓰기 방지
 * 5. 오프라인/실패 시 로컬 보관 후 재연결되면 자동 재시도
 * 6. 멀티탭 BroadcastChannel + Lock으로 동시 실행 충돌 방지
 */
(function () {
  const FB_SDK_VER = '10.14.1';
  const FB_CDN_BASE = `https://www.gstatic.com/firebasejs/${FB_SDK_VER}`;

  const TAB_ID = 'tab_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now();
  const TAB_LOCK_KEY = 'fd_cloud_tab_lock';
  const DIRTY_KEY = 'fd_cloud_dirty';
  const LAST_SYNC_KEY = 'fd_cloud_last_sync';
  const REV_KEY = 'fd_revision';
  const UPDATED_AT_KEY = 'fd_updated_at';
  const RANK_CACHE_KEY = 'fd_rankings_cache_meta';
  const RANK_CACHE_DATA_KEY = 'fd_rankings';
  const VERIFIED_KEY = 'fd_ranking_verified';

  const OVERRIDE_CFG_KEY = 'fd_firebase_config_override';

  const cfg = () => {
    try {
      const raw = localStorage.getItem(OVERRIDE_CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.apiKey && parsed.projectId && parsed.authDomain && parsed.appId) {
          return parsed;
        }
      }
    } catch (_) {}
    return window.MINE_FIREBASE_CONFIG || {};
  };

  function parseConfigSnippet(input) {
    const text = String(input || '').trim();
    if (!text) throw new Error('firebaseConfig 내용을 붙여 넣어 주세요.');
    // JSON 직접 입력 시도
    if (text.startsWith('{')) {
      try {
        const obj = JSON.parse(text);
        if (obj && obj.apiKey && obj.projectId && obj.authDomain && obj.appId) return obj;
      } catch (_) {}
    }
    // JS 코드 스니펫(const firebaseConfig = { apiKey: "...", ... }) 파싱
    const out = {};
    const keys = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId', 'measurementId'];
    keys.forEach((k) => {
      const re = new RegExp(`["']?${k}["']?\\s*:\\s*["'\`]([^"'\`]+)["'\`]`);
      const m = text.match(re);
      if (m && m[1]) out[k] = m[1].trim();
    });
    if (!out.apiKey || !out.projectId || !out.authDomain || !out.appId) {
      throw new Error('apiKey, authDomain, projectId, appId 4개 값이 모두 포함되어야 해요.');
    }
    return out;
  }

  function saveOverrideConfig(input) {
    const parsed = parseConfigSnippet(input);
    localStorage.setItem(OVERRIDE_CFG_KEY, JSON.stringify(parsed));
    return parsed;
  }

  function clearOverrideConfig() {
    localStorage.removeItem(OVERRIDE_CFG_KEY);
  }

  function hasOverrideConfig() {
    try { return Boolean(localStorage.getItem(OVERRIDE_CFG_KEY)); } catch (_) { return false; }
  }
  const settings = () => Object.assign({
    syncIntervalMs: 90000,
    minSyncGapMs: 15000,
    rankingCacheTtlMs: 15000,
    rankingRefreshCooldownMs: 5000,
    rankingLimit: 10,
    passportCooldownSec: 1200,
    maxGoldJumpPerSync: 500000000
  }, window.MINE_GAME_SETTINGS || {});

  function isConfigured() {
    const c = cfg();
    return Boolean(c && c.apiKey && c.projectId && c.authDomain && c.appId);
  }

  let _app = null;
  let _auth = null;
  let _db = null;
  let _uid = null;
  let _ready = false;
  let _initPromise = null;
  let _syncTimer = null;
  let _syncInFlight = false;
  let _lastSyncAt = Number(localStorage.getItem(LAST_SYNC_KEY) || 0) || 0;
  let _lastRankRefreshAt = 0;
  let _lastSubmittedRankSig = '';
  let _statusText = '로컬 저장 모드';
  let _statusState = 'local'; // local | syncing | saved | offline | error
  let _channel = null;
  let _tabConflictWarned = false;
  let _callbacks = {
    getSaveObject: () => ({}),
    applyMergedSave: () => {},
    onRankingsUpdated: () => {},
    onStatusChange: () => {},
    onPassportCooldownUpdated: () => {}
  };

  function emitStatus(state, text) {
    _statusState = state;
    _statusText = text;
    try { _callbacks.onStatusChange(state, text); } catch (_) {}
    document.querySelectorAll('[data-cloud-status]').forEach((el) => {
      el.textContent = text;
      el.dataset.state = state;
    });
  }

  function formatTimeHHMM(ts) {
    const d = new Date(ts || Date.now());
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-fb-src="${src}"]`);
      if (existing) {
        if (existing.dataset.loaded === '1') return resolve();
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('SDK 로드 실패: ' + src)), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.dataset.fbSrc = src;
      s.addEventListener('load', () => { s.dataset.loaded = '1'; resolve(); }, { once: true });
      s.addEventListener('error', () => reject(new Error('SDK 로드 실패: ' + src)), { once: true });
      document.head.appendChild(s);
    });
  }

  function acquireTabLock() {
    try {
      const now = Date.now();
      const raw = localStorage.getItem(TAB_LOCK_KEY);
      if (raw) {
        const lock = JSON.parse(raw);
        if (lock && lock.tabId !== TAB_ID && (now - Number(lock.ts || 0)) < 12000) {
          return false;
        }
      }
      localStorage.setItem(TAB_LOCK_KEY, JSON.stringify({ tabId: TAB_ID, ts: now }));
      return true;
    } catch (_) {
      return true;
    }
  }

  function releaseTabLock() {
    try {
      const raw = localStorage.getItem(TAB_LOCK_KEY);
      if (raw) {
        const lock = JSON.parse(raw);
        if (lock && lock.tabId === TAB_ID) localStorage.removeItem(TAB_LOCK_KEY);
      }
    } catch (_) {}
  }

  function setupMultiTabSync() {
    try {
      if ('BroadcastChannel' in window) {
        _channel = new BroadcastChannel('mine_manager_tabs_v2');
        _channel.onmessage = (ev) => {
          const msg = ev && ev.data;
          if (!msg || msg.tabId === TAB_ID) return;
          if (msg.type === 'SAVE_UPDATED') {
            const localRev = parseInt(localStorage.getItem(REV_KEY) || '0', 10) || 0;
            if (Number(msg.revision || 0) > localRev && !_tabConflictWarned) {
              _tabConflictWarned = true;
              emitStatus('offline', '다른 탭에서 저장됨 · 새로고침 권장');
            }
          }
        };
      }
    } catch (_) {}

    window.addEventListener('storage', (ev) => {
      if (ev.key === REV_KEY && ev.newValue) {
        const newRev = parseInt(ev.newValue, 10) || 0;
        const curRev = parseInt(localStorage.getItem(REV_KEY) || '0', 10) || 0;
        if (newRev > curRev && !_tabConflictWarned) {
          _tabConflictWarned = true;
          emitStatus('offline', '다른 탭과 동기화 감지');
        }
      }
    });

    window.addEventListener('online', () => {
      if (_ready && localStorage.getItem(DIRTY_KEY) === '1') {
        flushSave('reconnect', true);
      }
    });
    window.addEventListener('offline', () => {
      emitStatus('offline', '오프라인 · 로컬 저장 중');
    });
    window.addEventListener('pagehide', () => {
      releaseTabLock();
    });
  }

  function extractProgressScore(obj) {
    if (!obj || typeof obj !== 'object') return { totalGold: 0, unlockedMine: 0, bestWave: 1, bestLevel: 0, rev: 0, updatedAt: 0 };
    return {
      totalGold: Math.max(0, Number(obj.fd_total_gold || obj.totalGold || 0) || 0),
      unlockedMine: Math.max(0, Number(obj.fd_unlocked_mine || obj.unlockedMine || 0) || 0),
      bestWave: Math.max(1, Number(obj.fd_best_wave || obj.bestWave || 1) || 1),
      bestLevel: Math.max(0, Number(obj.fd_best_level || obj.bestLevel || 0) || 0),
      rev: Math.max(0, parseInt(obj.fd_revision || obj.revision || '0', 10) || 0),
      updatedAt: Math.max(0, Number(obj.fd_updated_at || obj.updatedAt || 0) || 0)
    };
  }

  function compareLocalVsCloud(localObj, cloudObj) {
    const l = extractProgressScore(localObj);
    const c = extractProgressScore(cloudObj);
    const hasLocal = localObj && localObj.fd_has_save === '1';
    const hasCloud = cloudObj && cloudObj.fd_has_save === '1';

    if (hasCloud && !hasLocal) return 'cloud';
    if (hasLocal && !hasCloud) return 'local';
    if (!hasCloud && !hasLocal) return 'none';

    // 더 높은 진행도(누적 골드, 해금 광산, 최고 웨이브, 최고 강화)를 우선 보호해
    // 오래된 데이터가 최신 진행 상황을 덮어쓰지 않도록 합니다.
    if (c.unlockedMine > l.unlockedMine && c.totalGold >= l.totalGold * 0.9) return 'cloud';
    if (l.unlockedMine > c.unlockedMine && l.totalGold >= c.totalGold * 0.9) return 'local';
    if (c.totalGold > l.totalGold) return 'cloud';
    if (l.totalGold > c.totalGold) return 'local';
    if (c.bestLevel > l.bestLevel || c.bestWave > l.bestWave) return 'cloud';
    if (l.bestLevel > c.bestLevel || l.bestWave > c.bestWave) return 'local';
    if (c.rev !== l.rev) return c.rev > l.rev ? 'cloud' : 'local';
    return c.updatedAt > l.updatedAt ? 'cloud' : 'local';
  }

  function markLocalDirty(bumpRevision) {
    const now = Date.now();
    try {
      if (bumpRevision) {
        const nextRev = (parseInt(localStorage.getItem(REV_KEY) || '0', 10) || 0) + 1;
        localStorage.setItem(REV_KEY, String(nextRev));
        localStorage.setItem(UPDATED_AT_KEY, String(now));
        if (_channel) _channel.postMessage({ type: 'SAVE_UPDATED', tabId: TAB_ID, revision: nextRev });
      }
      localStorage.setItem(DIRTY_KEY, '1');
    } catch (_) {}

    if (!_ready) {
      emitStatus('local', `로컬 저장됨 ${formatTimeHHMM(now)}`);
      return;
    }
    if (!navigator.onLine) {
      emitStatus('offline', '오프라인 · 로컬 보관 중');
    }
  }

  async function init(callbacks) {
    _callbacks = Object.assign(_callbacks, callbacks || {});
    setupMultiTabSync();

    if (!isConfigured()) {
      emitStatus('local', '기기 저장 모드 (Firebase 미연결)');
      return { connected: false, reason: 'not_configured' };
    }

    if (_initPromise) return _initPromise;
    _initPromise = (async () => {
      try {
        emitStatus('syncing', '클라우드 연결 중...');
        await loadScriptOnce(`${FB_CDN_BASE}/firebase-app-compat.js`);
        await loadScriptOnce(`${FB_CDN_BASE}/firebase-auth-compat.js`);
        await loadScriptOnce(`${FB_CDN_BASE}/firebase-firestore-compat.js`);

        _app = firebase.apps.length ? firebase.app() : firebase.initializeApp(cfg());
        _auth = firebase.auth(_app);
        _db = firebase.firestore(_app);

        // 브라우저 종료/재부팅 후에도 익명 UID 유지
        await _auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);

        let user = _auth.currentUser;
        if (!user) {
          user = await new Promise((resolve, reject) => {
            const unsub = _auth.onAuthStateChanged((u) => {
              unsub();
              resolve(u);
            }, reject);
          });
        }
        if (!user) {
          const cred = await _auth.signInAnonymously();
          user = cred.user;
        }
        _uid = user.uid;
        _ready = true;

        // 클라우드 저장본 조회 및 충돌 해결
        const userRef = _db.collection('users').doc(_uid);
        const snap = await userRef.get();
        const localObj = _callbacks.getSaveObject();

        if (snap.exists) {
          const docData = snap.data() || {};
          const cloudSave = docData.saveData || null;
          if (cloudSave && typeof cloudSave === 'object') {
            const winner = compareLocalVsCloud(localObj, cloudSave);
            if (winner === 'cloud') {
              const migrated = window.MineGameVersion ? window.MineGameVersion.migrateSaveData(cloudSave) : cloudSave;
              _callbacks.applyMergedSave(migrated);
              localStorage.setItem(DIRTY_KEY, '0');
              emitStatus('saved', `불러옴 · ${formatTimeHHMM(Date.now())}`);
            } else if (winner === 'local') {
              await flushSave('merge_local_newer', true);
            } else {
              emitStatus('saved', `저장 완료 ${formatTimeHHMM(Date.now())}`);
            }
          }
          if (docData.passportCooldownUntil) {
            const serverCd = Math.floor(Number(docData.passportCooldownUntil) || 0);
            if (serverCd > 0) _callbacks.onPassportCooldownUpdated(serverCd);
          }
        } else if (localObj && localObj.fd_has_save === '1') {
          await flushSave('first_upload', true);
        } else {
          emitStatus('saved', '클라우드 준비 완료');
        }

        // 주기적 스마트 동기화 (변경 사항이 있을 때만 쓰기)
        if (_syncTimer) clearInterval(_syncTimer);
        _syncTimer = setInterval(() => {
          if (document.visibilityState === 'visible' && localStorage.getItem(DIRTY_KEY) === '1') {
            flushSave('interval', false);
          }
        }, settings().syncIntervalMs);

        // 초기 랭킹 조회 (캐시 확인 포함)
        await fetchRankings(false);
        return { connected: true, uid: _uid };
      } catch (err) {
        console.warn('[MineCloudService] init failed:', err);
        _ready = false;
        emitStatus('offline', '오프라인 · 로컬 저장 중');
        return { connected: false, reason: err && err.message ? err.message : 'init_error' };
      }
    })();

    return _initPromise;
  }

  async function flushSave(reason, force) {
    if (!_ready || !_db || !_uid) return false;
    if (_syncInFlight) return false;
    if (!navigator.onLine) {
      emitStatus('offline', '오프라인 · 재연결 시 저장');
      return false;
    }

    const now = Date.now();
    if (!force && (now - _lastSyncAt) < settings().minSyncGapMs) {
      return false;
    }
    if (!force && !acquireTabLock()) {
      return false;
    }

    _syncInFlight = true;
    emitStatus('syncing', '저장 중...');
    try {
      const saveObj = _callbacks.getSaveObject();
      const migrated = window.MineGameVersion ? window.MineGameVersion.migrateSaveData(saveObj) : saveObj;
      const rev = parseInt(localStorage.getItem(REV_KEY) || '1', 10) || 1;
      const totalGold = Math.max(0, Number(migrated.fd_total_gold) || 0);
      const bestWave = Math.max(1, Math.min(999999, Number(migrated.fd_best_wave) || 1));
      const bestLevel = Math.max(0, Math.min(20, Number(migrated.fd_best_level) || 0));
      const unlockedMine = Math.max(0, Math.min(5, Number(migrated.fd_unlocked_mine) || 0));
      const rankingVerified = localStorage.getItem(VERIFIED_KEY) !== '0' && migrated.fd_ranking_verified !== '0';

      const payload = {
        uid: _uid,
        schemaVersion: (window.MineGameVersion && window.MineGameVersion.SAVE_SCHEMA_VERSION) || 2,
        gameVersion: (window.MineGameVersion && window.MineGameVersion.GAME_VERSION) || '2.0.0',
        nickname: String(migrated.fd_nickname || '광부').trim().slice(0, 14) || '광부',
        totalGold,
        unlockedMine,
        bestWave,
        bestLevel,
        revision: rev,
        rankingVerified,
        reason: String(reason || 'auto'),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        saveData: migrated
      };

      await _db.collection('users').doc(_uid).set(payload, { merge: true });

      _lastSyncAt = Date.now();
      localStorage.setItem(LAST_SYNC_KEY, String(_lastSyncAt));
      localStorage.setItem(DIRTY_KEY, '0');
      emitStatus('saved', `저장 완료 ${formatTimeHHMM(_lastSyncAt)}`);

      // 검증된 정상 플레이 기록일 때만 공개 랭킹 갱신
      if (rankingVerified && migrated.fd_has_save === '1') {
        await submitRankingIfChanged(migrated);
      }
      return true;
    } catch (err) {
      console.warn('[MineCloudService] save failed:', err);
      const msg = (err && err.code === 'resource-exhausted')
        ? '무료 한도 초과 · 로컬 보관 중'
        : '저장 실패 (재시도 대기)';
      emitStatus('error', msg);
      return false;
    } finally {
      _syncInFlight = false;
    }
  }

  async function submitRankingIfChanged(saveObj) {
    if (!_ready || !_db || !_uid) return false;
    const isVerified = localStorage.getItem(VERIFIED_KEY) !== '0' && saveObj.fd_ranking_verified !== '0';
    if (!isVerified) return false;

    const entry = {
      uid: _uid,
      name: String(saveObj.fd_nickname || '광부').trim().slice(0, 14) || '광부',
      totalGold: Math.max(0, Math.floor(Number(saveObj.fd_total_gold) || 0)),
      bestWave: Math.max(1, Math.min(999999, Math.floor(Number(saveObj.fd_best_wave) || 1))),
      neutronBestWave: Math.max(0, Math.min(999999, Math.floor(Number(saveObj.fd_neutron_best_wave) || 0))),
      bestLevel: Math.max(0, Math.min(20, Math.floor(Number(saveObj.fd_best_level) || 0))),
      unlockedMine: Math.max(0, Math.min(5, Math.floor(Number(saveObj.fd_unlocked_mine) || 0))),
      vipFrame: saveObj.fd_vip_frame === '1',
      vipGoldName: saveObj.fd_vip_gold_name === '1',
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    const sig = `${entry.name}|${entry.totalGold}|${entry.bestWave}|${entry.neutronBestWave}|${entry.bestLevel}|${entry.unlockedMine}|${entry.vipFrame ? 1 : 0}|${entry.vipGoldName ? 1 : 0}`;
    if (sig === _lastSubmittedRankSig) return false;

    try {
      await _db.collection('rankings').doc(_uid).set(entry, { merge: true });
      _lastSubmittedRankSig = sig;
      return true;
    } catch (err) {
      console.warn('[MineCloudService] ranking submit blocked/failed:', err);
      return false;
    }
  }

  async function fetchRankings(force) {
    if (!_ready || !_db) return [];
    const now = Date.now();
    const cachedMeta = Number(localStorage.getItem(RANK_CACHE_KEY) || 0) || 0;
    if (!force && (now - cachedMeta) < settings().rankingCacheTtlMs) {
      try {
        const cached = JSON.parse(localStorage.getItem(RANK_CACHE_DATA_KEY) || '[]');
        if (Array.isArray(cached) && cached.length > 0) return cached;
      } catch (_) {}
    }
    if (force && (now - _lastRankRefreshAt) < settings().rankingRefreshCooldownMs) {
      try {
        const cached = JSON.parse(localStorage.getItem(RANK_CACHE_DATA_KEY) || '[]');
        if (Array.isArray(cached)) return cached;
      } catch (_) {}
    }

    _lastRankRefreshAt = now;
    try {
      const snap = await _db.collection('rankings')
        .orderBy('totalGold', 'desc')
        .limit(settings().rankingLimit)
        .get();

      const list = [];
      snap.forEach((doc) => {
        const d = doc.data() || {};
        list.push({
          uid: doc.id,
          name: String(d.name || '광부').slice(0, 14),
          totalGold: Math.max(0, Number(d.totalGold) || 0),
          bestWave: Math.max(1, Number(d.bestWave) || 1),
          neutronBestWave: Math.max(0, Number(d.neutronBestWave) || 0),
          bestLevel: Math.max(0, Number(d.bestLevel) || 0),
          unlockedMine: Math.max(0, Number(d.unlockedMine) || 0),
          vipFrame: !!d.vipFrame,
          vipGoldName: !!d.vipGoldName,
          isMe: doc.id === _uid
        });
      });

      localStorage.setItem(RANK_CACHE_KEY, String(now));
      localStorage.setItem(RANK_CACHE_DATA_KEY, JSON.stringify(list));
      try { _callbacks.onRankingsUpdated(list); } catch (_) {}
      return list;
    } catch (err) {
      console.warn('[MineCloudService] fetchRankings failed:', err);
      return [];
    }
  }

  // Firestore 서버 시각 기준 여권 20분 쿨타임 검증
  async function consumePassportServerCooldown() {
    const cdSec = settings().passportCooldownSec || 1200;
    if (!_ready || !_db || !_uid) {
      const until = Math.floor(Date.now() / 1000) + cdSec;
      return { ok: true, mode: 'local', cooldownUntil: until, remainingSec: 0 };
    }
    try {
      const ref = _db.collection('users').doc(_uid);
      const result = await _db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const nowSec = Math.floor(Date.now() / 1000);
        const prevUntil = snap.exists ? Number((snap.data() || {}).passportCooldownUntil || 0) : 0;
        if (prevUntil > nowSec) {
          return { ok: false, cooldownUntil: prevUntil, remainingSec: prevUntil - nowSec };
        }
        const nextUntil = nowSec + cdSec;
        tx.set(ref, {
          passportLastUsedAt: firebase.firestore.FieldValue.serverTimestamp(),
          passportCooldownUntil: nextUntil
        }, { merge: true });
        return { ok: true, cooldownUntil: nextUntil, remainingSec: 0 };
      });
      return result;
    } catch (err) {
      console.warn('[MineCloudService] passport cooldown tx error:', err);
      const until = Math.floor(Date.now() / 1000) + cdSec;
      return { ok: true, mode: 'fallback', cooldownUntil: until, remainingSec: 0 };
    }
  }

  window.MineCloudService = {
    isConfigured,
    isReady: () => _ready,
    getUid: () => _uid,
    getStatus: () => ({ state: _statusState, text: _statusText }),
    saveOverrideConfig,
    clearOverrideConfig,
    hasOverrideConfig,
    init,
    markLocalDirty,
    flushSave,
    fetchRankings,
    submitRankingIfChanged,
    consumePassportServerCooldown
  };
})();
