# 광산 매니저 (Mine Manager) — 무료 웹게임 배포 & 설정 가이드

기존 `광산 매니저`의 디자인, 무기 강화(+20강), 보석 광산(5종 × 30웨이브), 광부 편성, 상점, 외화벌이, 경마장, BGM을 그대로 유지하면서 **GitHub Pages + Firebase Spark(무료 요금제)** 기반으로 누구나 링크 하나로 플레이할 수 있게 구성한 완성본입니다.

> **현재 배포 주소**: `https://mp2jfhpj7f-dotcom.github.io/Mine-manager/`  
> (1, 8, 9번 GitHub 저장소 생성·업로드·Pages 활성화는 이미 완료되어 있습니다!)

---

## 폴더 구조

```text
Mine-manager/
├── index.html               # 게임 본체 (기존 디자인·콘텐츠·사운드·그래픽 100% 유지)
├── css/
│   └── responsive.css       # PC / 태블릿 / 스마트폰 반응형 & 저장·백업 UI 스타일
├── js/
│   ├── firebase-config.js   # Firebase 웹 설정값 입력 파일 (비밀키 포함 안 됨)
│   ├── game-version.js      # 저장 데이터 버전 관리 및 하위 호환 마이그레이션
│   ├── backup-manager.js    # 복구 코드(MMB2:) / JSON 파일 백업 & SHA-256 무결성 검증
│   └── cloud-service.js     # 익명 인증, Firestore 동기화, 충돌 방지, 온라인 TOP 10, 멀티탭 보호
├── firestore.rules          # Firebase 보안 규칙 (타인 데이터 차단 + 공개 랭킹 검증)
├── .nojekyll                # GitHub Pages 정적 파일 정상 제공용
├── README.md                # 본 설치 가이드
├── bgm-*.mp3 (6개)          # 타이틀 및 광산별 BGM
└── mine-title.png / miner-*.png (6개) # 타이틀 및 광부 일러스트
```

---

## 초보자용 10단계 설정 가이드 (전부 무료 · 카드 등록 불필요)

### 1. GitHub Repository 생성 *(완료됨)*
1. [GitHub](https://github.com/new)에 로그인합니다.
2. Repository name: `Mine-manager`, 공개 범위: **Public**으로 생성합니다.
3. 현재 저장소(`https://github.com/mp2jfhpj7f-dotcom/Mine-manager`)가 이미 준비되어 있습니다.

### 2. Firebase 프로젝트 생성
1. [Firebase 콘솔](https://console.firebase.google.com)에 구글 계정으로 로그인합니다.
2. **프로젝트 만들기** 클릭 → 이름 입력(예: `mine-manager-game`) → 구글 애널리틱스는 **꺼두셔도 됩니다** → **프로젝트 만들기** 완료.

### 3. Firebase Spark 무료 요금제 확인
1. 프로젝트 왼쪽 하단의 요금제가 **`Spark (무료)`**로 되어 있는지 확인합니다.
2. Spark 요금제는 결제 수단(카드) 등록이 필요 없으며, **일일 한도를 초과하더라도 자동으로 비용이 청구되지 않고** 일시적으로 요청만 중단됩니다. (게임은 자동으로 LocalStorage 모드로 안전하게 계속 동작합니다.)

### 4. Anonymous Authentication(익명 인증) 활성화
1. 왼쪽 메뉴 **빌드 → Authentication → 시작하기** 클릭.
2. **Sign-in method** 탭 → **익명(Anonymous)** 클릭 → **사용 설정** 켜기 → **저장**.
3. 이제 회원가입·이메일·비밀번호 화면 없이 접속한 브라우저마다 고유 UID가 자동 발급됩니다.

### 5. Cloud Firestore 생성 및 설정
1. 왼쪽 메뉴 **빌드 → Firestore Database → 데이터베이스 만들기** 클릭.
2. 위치: **`asia-northeast3` (서울)** 선택 (한국 유저 속도 최상).
3. 보안 규칙 모드는 **프로덕션 모드에서 시작** 선택 → **사용 설정**.

### 6. Firebase 연동 (`js/firebase-config.js`)
1. 왼쪽 위 톱니바퀴(⚙️) → **프로젝트 설정 → 일반 → 내 앱 → 웹(`</>`)** 클릭.
2. 앱 닉네임 입력(예: `MineManagerWeb`) → **앱 등록** (Firebase Hosting 체크 안 함).
3. 화면에 나오는 `firebaseConfig` 안의 6개 값을 복사합니다.
4. 저장소의 `js/firebase-config.js` 파일을 열어 붙여 넣습니다:
   ```js
   window.MINE_FIREBASE_CONFIG = {
     apiKey: "복사한 값",
     authDomain: "복사한 값.firebaseapp.com",
     projectId: "복사한 값",
     storageBucket: "복사한 값.appspot.com",
     messagingSenderId: "복사한 값",
     appId: "복사한 값"
   };
   ```

### 7. Firebase Security Rules 적용
1. Firestore Database → **규칙(Rules)** 탭으로 이동합니다.
2. 이 저장소의 `firestore.rules` 파일 내용을 **전체 복사해서 붙여 넣기** 합니다.
3. **게시(Publish)** 버튼 클릭.
   - `/users/{uid}`: **오직 본인만** 읽기/쓰기 가능 (타인 데이터 열람·수정·삭제 완전 차단)
   - `/rankings/{uid}`: **누구나 읽기 가능(TOP 10)**, 쓰기는 본인만 가능 (허용 범위·급격한 골드 점프·서버 시각 검증)

### 8. GitHub 소스 코드 업로드 *(완료됨 · 수정 시 반복)*
- 이 프로젝트의 수정 사항을 `main` 브랜치에 업로드(Push)하면 GitHub Pages가 자동으로 갱신됩니다.
- 웹에서 바로 수정할 경우: GitHub 저장소에서 `js/firebase-config.js` 클릭 → 연필(✏️) 아이콘 → 값 입력 → **Commit changes**.

### 9. GitHub Pages 활성화 및 웹사이트 배포 *(완료됨)*
- 저장소 **Settings → Pages → Branch: `main` → Save**.
- 배포 주소: `https://mp2jfhpj7f-dotcom.github.io/Mine-manager/`

### 10. 실제 접속 및 데이터 저장 테스트
1. **PC / 스마트폰 브라우저**로 접속합니다.
2. 타이틀 화면에서 닉네임을 입력하고 **시작하기**를 누릅니다.
3. 하단 `내 정보` 탭 → `저장 · 백업 및 복구` 영역에서:
   - **사용자 ID**가 짧은 영문/숫자(예: `a1b2c3d4e5…`)로 표시되는지 확인
   - 상태 배지가 **`저장 완료 HH:MM`**으로 바뀌는지 확인
4. 브라우저를 완전히 종료했다가 다시 접속했을 때 골드·무기·광부가 그대로 유지되는지 확인합니다.
5. **시크릿 창**으로 한 번 더 열어 다른 닉네임으로 시작했을 때 데이터가 섞이지 않고 **서로 다른 유저**로 `TOP 10` 랭킹에 함께 나오는지 확인합니다.

---

## 무료 요금제(Spark) 사용량 최적화 설계

| 기능 | 동작 방식 |
| --- | --- |
| 기본 저장 | 항상 **LocalStorage에 즉시 저장** (쓰기 비용 0) |
| 클라우드 동기화 | 변경 사항(`dirty`)이 있을 때만 **90초 주기** 또는 페이지 이탈(`visibilitychange`/`pagehide`)·핵심 이벤트 시 1회 저장 |
| 최소 쓰기 간격 | 일반 저장은 최소 **15초** 간격으로 제한 (일일 20,000회 무료 한도 보호) |
| 랭킹 조회 | `limit(10)`으로 최대 10건만 조회, **60초 캐시** + 수동 새로고침 30초 쿨타임 (일일 50,000회 무료 한도 보호) |
| 오프라인 대응 | 연결 실패 시 로컬에 보관(`fd_cloud_dirty=1`)했다가 `online` 이벤트 시 자동 재동기화 |
| 멀티탭 충돌 방지 | `BroadcastChannel` + `storage` 이벤트 + 탭 락으로 동시 덮어쓰기 방지 |

---

## 백업 및 복구 (회원가입 없이 기기 이전)

- `내 정보 → 저장 · 백업 및 복구`에서 **복구 코드(`MMB2:...`)** 또는 **JSON 백업 파일**을 저장할 수 있습니다.
- 복구 시 **SHA-256 무결성 체크섬** 검증으로 손상·변조 파일과 중복 복구를 차단하며, 현재 데이터와 비교 확인 후 덮어씁니다.
- 조작 방지를 위해 **백업으로 복구된 계정은 `fd_ranking_verified = 0` 처리되어 온라인 랭킹 반영에서 제외**됩니다.

---

## 정적 웹사이트 + 무료 플랜에서 완벽히 막기 어려운 보안 한계 (솔직 안내)

GitHub Pages + Firebase Spark 무료 구조는 **별도의 유료 백엔드 서버(Cloud Functions / 자체 API 서버)가 없기 때문에** 다음 한계가 존재합니다.

1. **브라우저 개발자 도구(DevTools)를 통한 클라이언트 조작**: 숙련된 사용자가 JS 메모리나 네트워크 요청을 직접 변조해 게임 내 골드나 스펙을 조작한 뒤 정상 범위 안에서 전송하는 것은 클라이언트만으로 100% 차단할 수 없습니다. (`firestore.rules`의 수치 상한·1회 증가폭 제한으로 극단적인 조작만 1차 차단)
2. **익명 인증(UID) 재발급**: 사용자가 브라우저 캐시/쿠키를 완전히 지우면 새 UID가 발급되므로, 중요 진행도는 반드시 **복구 코드 / 백업 파일**로 보관해 두어야 합니다.
3. **여권 20분 쿨타임의 클라이언트 시간 참조**: Firestore 트랜잭션으로 `serverTimestamp()`를 기록하지만, 완전한 서버 전용 검증(클라이언트 수정 완전 차단)은 Cloud Functions(유료 Blaze 플랜 필요) 없이 불가능합니다.

친구들끼리 즐기는 무료 웹게임 용도로는 **현재 구조(Spark + Security Rules + 체크섬 백업)**가 비용 0원으로 가장 실용적이고 안전한 구성입니다.
