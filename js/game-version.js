/**
 * 광산 매니저 - 저장 데이터 버전 관리 및 마이그레이션
 * 추후 무기/광부/광산/재화가 추가되어도 기존 유저의 저장 데이터가
 * 초기화되지 않도록 하위 호환 마이그레이션을 수행합니다.
 */
(function () {
  const GAME_VERSION = '2.0.0';
  const SAVE_SCHEMA_VERSION = 2;

  function toSafeInt(val, fallback, min, max) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n)) return fallback;
    let out = n;
    if (typeof min === 'number') out = Math.max(min, out);
    if (typeof max === 'number') out = Math.min(max, out);
    return out;
  }

  function migrateSaveData(raw) {
    const src = (raw && typeof raw === 'object') ? { ...raw } : {};

    // v1 -> v2: 영구 여권(fd_passport) -> 소모품 여권(fd_item_passport)
    if (src.fd_item_passport === undefined && src.fd_passport === '1') {
      src.fd_item_passport = '1';
    }

    // 기본값 보정 (기존 진행 데이터는 덮어쓰지 않고 누락된 항목만 채움)
    if (src.fd_has_save === undefined) src.fd_has_save = '1';
    if (src.fd_gold !== undefined) src.fd_gold = String(toSafeInt(src.fd_gold, 2000, 0));
    if (src.fd_total_gold !== undefined) {
      const g = toSafeInt(src.fd_gold, 0, 0);
      src.fd_total_gold = String(Math.max(g, toSafeInt(src.fd_total_gold, g, 0)));
    }
    if (src.fd_unlocked_mine !== undefined) src.fd_unlocked_mine = String(toSafeInt(src.fd_unlocked_mine, 0, 0, 4));
    if (src.fd_best_wave !== undefined) src.fd_best_wave = String(toSafeInt(src.fd_best_wave, 1, 1, 30));
    if (src.fd_best_level !== undefined) src.fd_best_level = String(toSafeInt(src.fd_best_level, 0, 0, 20));
    if (src.fd_hp !== undefined) src.fd_hp = String(toSafeInt(src.fd_hp, 20, 1, 999));
    if (src.fd_wave !== undefined) src.fd_wave = String(toSafeInt(src.fd_wave, 1, 1, 30));
    if (src.fd_item_protect === undefined) src.fd_item_protect = '0';
    if (src.fd_item_passport === undefined) src.fd_item_passport = '0';
    if (src.fd_item_race_ticket === undefined) src.fd_item_race_ticket = '0';
    if (src.fd_nickname !== undefined) {
      src.fd_nickname = String(src.fd_nickname || '').trim().slice(0, 14);
    }
    if (src.fd_auto_battle === undefined) src.fd_auto_battle = '0';
    if (src.fd_ranking_verified === undefined) src.fd_ranking_verified = '1';

    src.fd_save_version = String(SAVE_SCHEMA_VERSION);
    src.fd_game_version = GAME_VERSION;
    if (!src.fd_updated_at) src.fd_updated_at = String(Date.now());
    if (!src.fd_revision) src.fd_revision = '1';

    return src;
  }

  window.MineGameVersion = {
    GAME_VERSION,
    SAVE_SCHEMA_VERSION,
    migrateSaveData,
    toSafeInt
  };
})();
