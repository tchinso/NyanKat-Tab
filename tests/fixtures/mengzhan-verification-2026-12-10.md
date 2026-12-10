# 맹참 게시글과 바이두 다운로드 구조 조사

2026-12-10에 비로그인 상태와 사용자가 로그인한 VIP 상태에서 같은 게시글을 열었다. VIP로 권한을 얻은 뒤 리소스 탭과 바이두 공유 탭까지 따라갔다. 게시글 제목은 `【Zenless Zone Zero MMD】【JU FUFU】 Tell Me (Camera DL)`이고, 사이트는 `萌站`으로 표시됐다. 리소스 ID, 공유 시리얼, 추출 코드와 압축 해제 암호는 아래에서 자리표시자로 표기했다. [예시 게시글 381704](https://www.mengzhan34.xyz/article/381704)

## 게시글 주소와 감지 기준

- 실측 주소는 `https://www.mengzhan34.xyz/article/381704`이며 HTTP 200으로 열렸다. `381704`는 6자리 게시물 ID다.
- 사용자 설명에 따르면 운영 도메인은 `mengzhan33.xyz`, `mengzhan32.vip`처럼 바뀌며, 경로는 `/article/<6자리 또는 7자리 게시물 ID>`다. URL로 파싱한 `hostname`에서 `www.` 유무와 `mengzhan` 계열 도메인의 변형을 고려하고, `pathname`에 `^/article/([0-9]{6,7})$`를 적용해 게시글 후보를 잡을 수 있다. 과거 호스트와 7자리 게시글은 사용자 제공 사례에 해당한다.
- 획득 가능한 VIP 게시글은 `.download-info .el-button--primary` 안에서 공백을 정리한 버튼 텍스트가 정확히 `使用VIP获取`일 때 식별할 수 있다. 예시에서는 `button.el-button.el-button--primary[type="button"]` 안의 `span`에 해당 문자열이 들어 있었다. 이 버튼은 세션과 획득 상태에 따라 나타난다.
- 다운로드 영역은 예시에서 한 개였다. 핵심 조상은 `.article` → `.article-container` → `.article-content` → `.download-box.mg-b` → `.b2-single-content.wrapper` → `.download-list` → `.download-item.b2-radius` → `.download-info` 순이다. `:nth-child()`나 `:last-child`의 위치 대신 `.download-info`와 버튼 텍스트를 이용하면 주변 콘텐츠가 추가돼도 같은 요소를 찾을 수 있다.

## VIP 권한 획득과 게시글 상태 변화

`.download-box`의 권한 표에는 일반 사용자 `￥0.5`, VIP 그룹 `免费下载`, 다운로드 방식 `百度盘`이 표시됐다. `.download-info`에는 자료 제목과 세션에 따른 상태가 표시됐다.

| 예시 게시글의 상태 | 화면에서 확인한 표시 | 감지에 쓸 요소 |
| --- | --- | --- |
| 비로그인 | `您是游客,请先登录`와 `请您先购买该资源` | `.download-info`의 로그인 안내 |
| 로그인한 VIP, 권한 획득 전 | 회원 상태, `请您先购买该资源`, `当前每日可享受免费下载资源…次`, `使用VIP获取` | `.download-item.not-allow-down` 아래 `.download-info button.el-button--primary`와 버튼 텍스트 |
| `使用VIP获取` 클릭 후 | `您已获得下载权限`, `百度网盘下载` | `.download-item.allow-down` 아래 `.download-info button.el-button`과 버튼 텍스트 |

`使用VIP获取`를 한 번 클릭하자 게시글의 URL이 그대로인 상태에서 다운로드 영역이 갱신됐다. `.download-item`은 `not-allow-down`에서 `allow-down`으로 바뀌었고, VIP 획득 버튼 자리에 `百度网盘下载`가 표시됐다. 횟수 차감량과 새로고침 후의 상태는 미확인이다.

`百度网盘下载`의 마크업은 `button.el-button[type="button"]`이다. 버튼 내부의 중첩된 `span`에 바이두 아이콘과 라벨이 들어 있고 `href` 속성은 없다. 실제로 클릭하면 원래 게시글 탭을 둔 채, 같은 출처의 `https://www.mengzhan34.xyz/resource/<리소스ID>`가 새 탭에서 열린다. 이번 리소스 ID는 숫자 6자리였으며 주소에 쿼리와 프래그먼트는 없었다. 리소스 경로의 ID 형식은 게시물 ID 규칙과 독립적으로 취급한다.

## 리소스 페이지의 추출 코드와 버튼

리소스 문서는 HTTP 200으로 열렸다. 본문에 게시글과 같은 자료 제목 및 `已取得下载权限`이 표시됐다. 이 페이지에는 `id="app"`인 `div` 두 개가 중첩되어 있었다. 주요 조작부의 공통 범위는 `.download-page-box.box.b2-radius .el-card__body`다. 버튼은 `el-row`와 `el-col` 안에 놓여 있고 라벨은 버튼 안의 `span`에 들어 있었다.

| 화면 라벨 | 관찰한 요소 | 의미 |
| --- | --- | --- |
| `提取码(点击复制):<추출 코드>` | `button.el-button--info > span` | 바이두 공유 접근 암호. 라벨과 코드가 같은 `span`의 텍스트에 있다. |
| `解压密码(点击复制):<압축 암호>` | `button.el-button--info > span` | 내려받은 파일을 풀 때 쓰는 압축 해제 암호. |
| `前往下载` | `button.el-button--primary[type="button"]` | 클릭하면 바이두 공유 주소가 새 탭에서 열린다. `href` 속성은 없다. |
| `复制链接` | `button.el-button--success` | 링크 복사 동작을 제공하는 버튼. |
| `查看解压教程` | `button.el-button--warning` | 압축 해제 안내를 여는 버튼. |

같은 `.el-button--info` 클래스가 두 암호에 쓰인다. 바이두 접근 암호를 읽을 때는 `.download-page-box button.el-button--info` 안에서 텍스트가 `提取码`로 시작하는 요소를 고르고, 콜론 뒤 값을 공백을 정리한 문자열로 읽는다. 이번 값은 숫자 4자리였다. 문자열로 유지하면 선행 0을 보존하면서 다른 자릿수나 문자 조합도 처리할 수 있다. 링크 복사와 압축 해제 안내는 버튼 표시까지 확인했다.

## 바이두 공유 주소와 리디렉트

`前往下载` 클릭 직후 브라우저의 `Page.windowOpen` 이벤트에서 최초로 열린 주소를 확인했다. 원래 리소스 탭과 별도의 새 탭이었다.

```text
https://pan.baidu.com/s/<공유 시리얼>?pwd=<추출 코드>
```

- 이 예시의 공유 시리얼은 23자리였고 각 문자는 `[A-Za-z0-9_-]` 범위에 속했다. 쿼리에는 `pwd`가 있었고, 값은 같은 리소스에 표시된 `提取码`와 정확히 일치했다.
- 새 탭에서 이어진 최종 관찰 주소는 `https://pan.baidu.com/share/init?surl=<값>&pwd=<추출 코드>`였다. 이 주소도 HTTP 200이었고 `pwd`는 같은 값이었다. 원래 공유 주소의 `/s/` 경로를 처리하려면 이 리디렉트 전 주소를 기준으로 삼을 수 있다.
- 이 조사는 바이두 공유 초기화 화면까지 진행했다. `pwd`가 붙지 않는 형태는 사용자가 알려 준 변형으로, 조사한 예시의 최초 주소에는 이미 `pwd`가 있었다.

## `pwd`가 빠진 공유 주소 처리 규칙

**바이두 주소에 `pwd`가 빠져 있으면 같은 맹참 리소스 페이지의 `提取码`를 읽어 `pwd` 쿼리로 직접 추가한다.** 이미 들어 있는 `pwd`는 그대로 사용한다. 매칭되는 추출 코드가 확인되지 않으면 원본 주소를 유지한다.

| 원본 공유 주소 예시 | 같은 리소스의 `提取码` | 사용할 주소 |
| --- | --- | --- |
| `https://pan.baidu.com/s/exampleShareId` | `0123` | `https://pan.baidu.com/s/exampleShareId?pwd=0123` |
| `https://pan.baidu.com/s/exampleShareId?from=share` | `0123` | `https://pan.baidu.com/s/exampleShareId?from=share&pwd=0123` |
| `https://pan.baidu.com/s/exampleShareId?pwd=9876` | `0123` | `https://pan.baidu.com/s/exampleShareId?pwd=9876` |

주소와 코드는 리소스 탭 단위로 연결한다. 최초 주소를 `URL`로 해석해 `https:`와 정확한 `pan.baidu.com` 호스트, `/s/<시리얼>` 경로를 확인한 다음, `pwd`가 없을 때 `searchParams.set("pwd", code)`를 적용하면 다른 쿼리와 프래그먼트를 보존할 수 있다. `解压密码`는 압축 해제용으로 남긴다. 빈 `pwd=` 변형은 이번 조사에서 관찰되지 않았다.

## 냥캣탭 구현 시 관찰할 지점

1. 게시글 URL과 다운로드 영역이 준비되면 `.download-info`의 라벨을 읽는다. 획득 전에는 `使用VIP获取`, 획득 뒤에는 `百度网盘下载`가 각 상태의 근거다. 로그인 안내가 표시되는 경우도 처리할 수 있다.
2. VIP 클릭 결과는 같은 문서의 DOM 갱신으로 나타났다. 다운로드 영역에서 상태 텍스트나 버튼이 바뀌는 것을 관찰하면 새로고침을 기다릴 필요가 없다.
3. 두 이동 버튼은 모두 클릭으로 새 탭을 연다. 게시글에서 열린 `/resource/` 탭을 원래 게시글과 연결하고, 거기서 읽은 추출 코드를 그 탭이 연 최초 바이두 `/s/` 주소와 연결한다. 이렇게 하면 같은 시점에 여러 게시글을 열었을 때도 각 공유 주소에 대응하는 코드를 고를 수 있다.

## 냥캣탭 1.7.0 검증

- `381704`의 획득 완료 상태에서 `百度网盘下载`를 눌렀다. 처음에는 `www` 주소에서, 중복 수정 후에는 같은 게시글의 `www` 없는 주소에서 확인했다. 두 실행 모두 리소스를 읽은 탭 하나가 기존 `pwd`가 있는 바이두 공유 주소로 이동했다. 마지막 `www` 재시도에서는 사이트가 잔액 구매 버튼을 표시했다. [최종 검증에 사용한 게시글 주소](https://mengzhan34.xyz/article/381704)
- `419908`의 사이트 기본 바이두 주소는 `pwd` 없이 열렸다. 중복 수정 후 확장 기능을 켜고 획득 완료 상태의 `百度网盘下载`를 연속 클릭했다. 게시글은 유지됐고, 새 탭 하나가 리소스를 거쳐 `pwd`가 있는 바이두 공유 주소로 이동했다. [`pwd` 보완과 중복 탭을 검증한 게시글](https://mengzhan34.xyz/article/419908)
- 격리된 Edge에서 권한 획득 후 지연 로딩, `pwd` 보완 및 유지, 기본 켜짐과 수동 끄기, 다른 도메인과 7자리 게시물 ID, 반복 클릭과 사이트의 중복 열기 등 8개 시나리오를 검증했다. Node 테스트 454개도 통과했다.
