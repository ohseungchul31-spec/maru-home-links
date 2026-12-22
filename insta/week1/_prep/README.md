# insta_week1 — 인스타 @maru.home_78 첫 주 3편 캐러셀 발행 준비 (2026-12-22)

대표님 최종 승인("그래", 2026-12-22) 완료. **실제 게시는 정해진 날짜에만** 한다.

| 게시순 | 게시일(KST 19:30) | 편 | 장수 | 유형 | AI 라벨(`is_ai_generated`) |
|---|---|---|---|---|---|
| 1 | 2026-12-23(수) | `wed` 온열 찜질기 실사 상품 | 5 | 판매 | 없음 |
| 2 | 2026-12-25(금) | `fri` AI 라이프스타일 | 4 | 일상 | **`true`** (캐러셀 부모 컨테이너만) |
| 3 | 2026-12-28(월) | `mon` 창문 결로 B안 잡지형 카드뉴스 | 6 | 일상 | **`true`** (캐러셀 부모 컨테이너만) |

- 정리 문서: `documents/인스타-첫주-3편-샘플패키지-2026-12-22.md`
- 공개 이미지(HTTPS, Meta `image_url` 용): `https://ohseungchul31-spec.github.io/maru-home-links/insta/week1/{wed,fri,mon}/…jpg`
  (저장소 `ohseungchul31-spec/maru-home-links` — `main`/`gh-pages` 같은 커밋)

## 파일
- `posts.json` — 예정일·이미지 목록(URL·sha256)·캡션·첫 댓글·AI 라벨 여부. 단일 수정 지점.
- `publish_week1.js` — Electron main 프로세스로 실행하는 발행 스크립트 (`--dry-run` / `--simulate` / `--live` / `--status` / `--recent` / `--selftest`)
- `images/` — 공개 URL 에서 내려받은 15장 사본(로컬 검증용, sha256 이 posts.json 과 일치해야 함)
- `reports/` — 모드별 검증 리포트 JSON
- `state.json` — 게시 이력/단계 기록(중복 발행 차단용, live 에서만 생성·변경)
- `_profile\Local State` — Electron `safeStorage` 복호화용 프로필 사본 (집 PC `project\data\Local State` 를 복사해 둔 것)
  - 없거나 복호화 실패 시 `Copy-Item 'C:\SNS\SNS-Integrated\project\data\Local State' 'C:\SNS\SNS-Integrated\insta_week1\_profile\Local State' -Force` 로 다시 복사.

## 실행 (workspace 에서)
```bash
python3 tools/insta_week1.py dryrun wed      # 읽기 전용 검증: 로컬·URL·프로필/권한/한도, POST 0건
python3 tools/insta_week1.py simulate wed    # 가짜 전송으로 전체 시퀀스 검증 (실제 API 호출 0건)
python3 tools/insta_week1.py publish wed --confirm 2026-12-23   # 실제 게시 (당일 19:00 KST 이후만)
python3 tools/insta_week1.py status          # state.json 요약
python3 tools/insta_week1.py recent          # 최근 인스타 미디어 5건 (읽기 전용)
python3 tools/insta_week1.py selftest
```

직접 실행(집 PC):
```
"C:\SNS\SNS-Integrated\project\node_modules\electron\dist\electron.exe" ^
  "C:\SNS\SNS-Integrated\insta_week1\publish_week1.js" --dry-run --post wed
```

## 안전장치
- 토큰은 `project\data\instagram-integrated.json` 의 safeStorage 암호문을 `_profile\Local State` 키로 **메모리에서만** 복호화한다. 출력·리포트·로그에 토큰을 남기지 않는다.
- `--dry-run` 은 Graph **GET**(프로필·권한·게시한도)과 공개 이미지 URL GET만 한다. POST/PUT 0건.
- `--simulate` 는 실제 네트워크 대신 가짜 전송으로 전체 순서를 검증한다.
- `--live` 는 ① `--confirm` 이 예정일과 일치 ② 오늘(KST)이 예정일 ③ KST 19:00 이후 ④ 로컬·URL 검증 통과 일 때만 진행.
- 중복 방지: `state.json` 에 `published/verified` 로 기록된 글은 다시 발행하지 않는다. `publish_requested/publish_uncertain` 상태면 자동 재시도 금지(인스타 계정에서 실제 게시 여부 확인).
- API 순서: 자식 컨테이너(`is_carousel_item=true`, `is_ai_generated` 금지) → 부모(`media_type=CAROUSEL`, `children`, `caption`, AI 편만 `is_ai_generated=true`) → 상태 FINISHED 확인 → `media_publish` → 첫 댓글 `POST /{media-id}/comments` → `GET /{media-id}?fields=…,is_ai_generated,comment_count`.
- 기존 `SNS-Integrated` 소스·Threads 토큰·Threads 예약 스케줄은 건드리지 않는다(별도 폴더·별도 스크립트).

## 알려진 제약 — 첫 댓글 권한
2026-12-22 확인: 토큰 권한에 `instagram_manage_comments` 가 **declined**(미부여). 인스타 댓글 API `POST /{ig-media-id}/comments` 는 이 권한이 필요하다.
- 그래서 `--live` 가 게시 후 첫 댓글에서 실패해도 게시 자체는 완료되고 `state.json` 에 `published_comment_failed` 로 남는다(`commentError` 기록).
- 이 경우 첫 댓글은 **인스타 앱에서 수동** 또는 PickleChrome 인스타 웹 세션(@maru.home_78 로그인)으로 같은 문구를 달아야 한다.
- API 로 자동 댓글을 달려면 `instagram_manage_comments` 권한을 추가해 재인증(토큰 재발급) 후 `instagram-integrated.json` 토큰을 갱신해야 한다.
