# maru-home-links — @maru.home_78 번호식 꿀템 링크 페이지

GitHub Pages로 배포되는 번호식 링크 페이지입니다.
공개 주소: https://ohseungchul31-spec.github.io/maru-home-links/

## 상품 추가·수정 방법 (유지보수)

상품 목록은 **`items.json` 한 파일만 고치면** 페이지에 바로 반영됩니다.

```json
{
  "no": 17,
  "name": "짧은 제품명",
  "fullName": "쿠팡 상품명 원문",
  "tag": "상품 유형",
  "note": "확인된 가격·구성 한 줄 (없으면 빈 문자열)",
  "noteSource": "확인 시점 (예: 2026-12-22 오전 확인 기준)",
  "url": "https://link.coupang.com/a/…",
  "publishedAt": "2026-12-22"
}
```

- `url`은 `link.coupang.com` 또는 `*.coupang.com`의 https 주소만 표시됩니다(그 외는 무시).
- 번호(`no`)는 한 번 정하면 바꾸지 않습니다. 게시물의 번호와 링크 페이지의 번호가 같아야 합니다.
- 첫 줄 안내 문구, 앱 열기 안내 문구, 업데이트 날짜는 `items.json`의 `disclosure`, `appGuide`, `updated` 값을 그대로 읽어 표시합니다.
- 커밋 후 `main` 브랜치에 푸시하고 같은 내용을 `gh-pages` 브랜치에도 머지·푸시하면 1~2분 안에 GitHub Pages에 반영됩니다. (이 저장소의 Pages 배포 원본은 `gh-pages` 브랜치 `/` 입니다.)

## 파일

- `index.html` — 페이지 구조
- `styles.css` — v2 모던 스타일 (#F7F8FA 바탕, #FFFFFF 카드, #243B53 본문, #635BFF 포인트, #16A085 강조, 모바일 380px 기준)
- `app.js` — `items.json` 로드·번호/이름 검색·카드 렌더
- `items.json` — 상품 데이터 (단일 수정 지점)

## 주의

- 이 페이지의 링크는 쿠팡 파트너스 활동의 일환으로, 이에 따른 일정액의 수수료를 제공받습니다.
- 개인 직업·사업 정보는 넣지 않습니다.
- 가격·구성은 바뀔 수 있어 고지 문구와 확인 시점을 함께 둡니다.
