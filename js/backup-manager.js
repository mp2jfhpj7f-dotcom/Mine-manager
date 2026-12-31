/**
 * 광산 매니저 - 데이터 백업 및 복구 매니저
 * - 별도 회원가입 없이 복구 코드(MMB2:...) 및 JSON 백업 파일 생성/복구
 * - SHA-256 무결성 체크섬 검증 (변조/손상 데이터 차단)
 * - 중복 복구 방지 및 덮어쓰기 전 확인 절차 지원
 * - 복구 데이터는 rankingVerified = false 로 표시되어
 *   검증되지 않은 기록이 온라인 TOP 10 랭킹에 반영되지 않도록 보호합니다.
 */
(function () {
  const CODE_PREFIX = 'MMB2:';
  const LAST_IMPORT_KEY = 'fd_last_import_hash';

  function canonicalString(obj) {
    const keys = Object.keys(obj).sort();
    const out = {};
    keys.forEach((k) => {
      out[k] = obj[k];
    });
    return JSON.stringify(out);
  }

  function toBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(b64u) {
    let b64 = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  // 순수 JS 경량 해시 폴백 (비HTTPS 환경에서 crypto.subtle 없을 때)
  function fallbackHashHex(text) {
    let h1 = 0xdeadbeef ^ text.length;
    let h2 = 0x41c6ce57 ^ text.length;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }

  async function computeChecksum(payloadText) {
    const salted = 'MINE_MANAGER_BACKUP_V2|' + payloadText;
    if (window.crypto && window.crypto.subtle) {
      try {
        const buf = new TextEncoder().encode(salted);
        const digest = await window.crypto.subtle.digest('SHA-256', buf);
        const arr = Array.from(new Uint8Array(digest));
        return arr.map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
      } catch (_) {}
    }
    return fallbackHashHex(salted);
  }

  function sanitizeSaveFields(data) {
    if (!data || typeof data !== 'object') throw new Error('저장 데이터 형식이 올바르지 않아요.');
    const allowed = [
      'fd_has_save', 'fd_gold', 'fd_total_gold', 'fd_unlocked_mine',
      'fd_priority_order', 'fd_hp', 'fd_wave', 'fd_best_wave', 'fd_best_level',
      'fd_auto_battle', 'fd_next_wid', 'fd_next_mid', 'fd_selected_weapon',
      'fd_selected_miner', 'fd_weapons', 'fd_miner_list', 'fd_current_mine',
      'fd_active_tab', 'fd_item_protect', 'fd_item_passport', 'fd_item_race_ticket',
      'fd_nickname', 'fd_passport_cd_until', 'fd_save_version', 'fd_game_version'
    ];
    const clean = {};
    allowed.forEach((k) => {
      if (data[k] !== undefined && data[k] !== null) clean[k] = String(data[k]);
    });

    const migrated = window.MineGameVersion ? window.MineGameVersion.migrateSaveData(clean) : clean;

    // 범위 및 JSON 유효성 검사
    const g = Number(migrated.fd_gold);
    const tg = Number(migrated.fd_total_gold);
    const um = Number(migrated.fd_unlocked_mine);
    const bw = Number(migrated.fd_best_wave);
    const bl = Number(migrated.fd_best_level);
    if (!Number.isFinite(g) || g < 0 || !Number.isFinite(tg) || tg < 0) {
      throw new Error('재화 수치가 비정상적이라 복구할 수 없어요.');
    }
    if (!Number.isFinite(um) || um < 0 || um > 4) {
      throw new Error('광산 해금 정보가 올바르지 않아요.');
    }
    if (!Number.isFinite(bw) || bw < 1 || bw > 30 || !Number.isFinite(bl) || bl < 0 || bl > 20) {
      throw new Error('최고 기록 수치가 허용 범위를 벗어났어요.');
    }

    try {
      const wArr = JSON.parse(migrated.fd_weapons || '[]');
      if (!Array.isArray(wArr) || wArr.length > 50) throw new Error('무기 목록 오류');
      wArr.forEach((w) => {
        const lv = Number(w.level);
        if (!Number.isFinite(lv) || lv < 0 || lv > 20) throw new Error('무기 강화 수치 오류');
      });
    } catch (_) {
      throw new Error('무기 인벤토리 데이터가 손상되었어요.');
    }

    try {
      const mArr = JSON.parse(migrated.fd_miner_list || '[]');
      if (!Array.isArray(mArr) || mArr.length > 20) throw new Error('광부 목록 오류');
    } catch (_) {
      throw new Error('광부 편성 데이터가 손상되었어요.');
    }

    return migrated;
  }

  async function buildBackupEnvelope(saveObj) {
    const cleanData = sanitizeSaveFields(saveObj);
    const envelopeBody = {
      format: 'mine-manager-backup',
      schemaVersion: (window.MineGameVersion && window.MineGameVersion.SAVE_SCHEMA_VERSION) || 2,
      gameVersion: (window.MineGameVersion && window.MineGameVersion.GAME_VERSION) || '2.0.0',
      exportedAt: Date.now(),
      data: cleanData
    };
    const payloadText = canonicalString(envelopeBody);
    const checksum = await computeChecksum(payloadText);
    return { ...envelopeBody, checksum };
  }

  async function createRecoveryCode(saveObj) {
    const env = await buildBackupEnvelope(saveObj);
    const body = {
      format: env.format,
      schemaVersion: env.schemaVersion,
      gameVersion: env.gameVersion,
      exportedAt: env.exportedAt,
      data: env.data
    };
    return CODE_PREFIX + toBase64Url(canonicalString(body)) + '.' + env.checksum;
  }

  async function downloadBackupFile(saveObj) {
    const env = await buildBackupEnvelope(saveObj);
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
    const filename = `mine-manager-backup-${stamp}.json`;
    const blob = new Blob([JSON.stringify(env, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  }

  async function parseAndVerifyBackup(rawInput) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) throw new Error('복구 코드나 백업 내용을 입력해 주세요.');

    let bodyObj = null;
    let givenChecksum = '';

    if (trimmed.startsWith(CODE_PREFIX)) {
      const rest = trimmed.slice(CODE_PREFIX.length);
      const dotIdx = rest.lastIndexOf('.');
      if (dotIdx <= 0) throw new Error('복구 코드 형식이 올바르지 않아요.');
      const encoded = rest.slice(0, dotIdx);
      givenChecksum = rest.slice(dotIdx + 1).trim();
      try {
        bodyObj = JSON.parse(fromBase64Url(encoded));
      } catch (_) {
        throw new Error('복구 코드를 해석하지 못했어요. 끝까지 복사되었는지 확인해 주세요.');
      }
    } else {
      try {
        const parsed = JSON.parse(trimmed);
        givenChecksum = String(parsed.checksum || '').trim();
        bodyObj = {
          format: parsed.format,
          schemaVersion: parsed.schemaVersion,
          gameVersion: parsed.gameVersion,
          exportedAt: parsed.exportedAt,
          data: parsed.data
        };
      } catch (_) {
        throw new Error('유효한 JSON 백업 파일 또는 복구 코드가 아니에요.');
      }
    }

    if (!bodyObj || bodyObj.format !== 'mine-manager-backup' || !bodyObj.data) {
      throw new Error('광산 매니저 백업 데이터가 아니에요.');
    }
    const expected = await computeChecksum(canonicalString(bodyObj));
    if (!givenChecksum || givenChecksum !== expected) {
      throw new Error('백업 데이터가 변조되었거나 손상되었어요. (무결성 검증 실패)');
    }

    const lastHash = localStorage.getItem(LAST_IMPORT_KEY) || '';
    if (lastHash && lastHash === expected) {
      throw new Error('방금 이미 복구한 동일한 백업 데이터예요. (중복 복구 방지)');
    }

    const cleanData = sanitizeSaveFields(bodyObj.data);
    // 복구된 데이터는 온라인 랭킹 조작 방지를 위해 검증 제외 표시
    cleanData.fd_ranking_verified = '0';
    cleanData.fd_imported_from_backup = '1';
    cleanData.fd_updated_at = String(Date.now());

    return {
      checksum: expected,
      exportedAt: Number(bodyObj.exportedAt) || 0,
      gameVersion: String(bodyObj.gameVersion || '1.0.0'),
      data: cleanData
    };
  }

  function markBackupImported(checksum) {
    try {
      if (checksum) localStorage.setItem(LAST_IMPORT_KEY, checksum);
    } catch (_) {}
  }

  window.MineBackupManager = {
    CODE_PREFIX,
    createRecoveryCode,
    downloadBackupFile,
    parseAndVerifyBackup,
    markBackupImported
  };
})();
