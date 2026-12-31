/**
 * 광산 매니저 - Firebase Spark (무료 요금제) 설정 파일
 * ------------------------------------------------------------------
 * 보안 안내:
 * - 아래 값은 브라우저가 어떤 Firebase 프로젝트에 접속할지 알려 주는 공개 식별자입니다.
 * - 관리자 비밀키(Service Account JSON 등)는 절대 이 파일이나 GitHub 저장소에 넣지 마세요.
 * - 실제 데이터 보호는 같은 저장소의 firestore.rules 파일이 담당합니다.
 */
window.MINE_FIREBASE_CONFIG = {
  apiKey: "AIzaSyBBVjLso0ksHfzB1yWlUTdVCDQBkvz2ZC8",
  authDomain: "mine-manager-64d90.firebaseapp.com",
  projectId: "mine-manager-64d90",
  storageBucket: "mine-manager-64d90.firebasestorage.app",
  messagingSenderId: "991892968677",
  appId: "1:991892968677:web:708f2d7a92c983089f700c",
  measurementId: "G-4S2GYCM3GW"
};

window.MINE_GAME_SETTINGS = {
  // 자동 클라우드 저장 주기 (밀리초) — 변경 사항(dirty)이 있을 때만 쓰기 실행
  syncIntervalMs: 90000,
  // 일반 저장 간 최소 간격 (Spark 무료 일일 쓰기 20,000회 보호)
  minSyncGapMs: 15000,
  // 랭킹 조회 캐시 유지 시간 (Spark 무료 일일 읽기 50,000회 보호)
  rankingCacheTtlMs: 60000,
  // 수동 랭킹 새로고침 최소 간격
  rankingRefreshCooldownMs: 30000,
  // 온라인 랭킹 표시 인원
  rankingLimit: 10,
  // 여권 사용 쿨타임 (초) — Firebase 활성 시 Firestore serverTimestamp 기준 검증
  passportCooldownSec: 1200,
  // 1회 동기화당 허용 최대 골드 증가치 (비정상 조작 간이 필터)
  maxGoldJumpPerSync: 500000000
};
