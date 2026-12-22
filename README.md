# my-dinner 🍽️

Cloudflare Workers AI가 매일 저녁 메뉴를 추천하고 음식 이미지를 생성한 뒤, GitHub Issue로 발행합니다.

## 동작 방식

1. GitHub Actions가 매일 **한국 시간 18:00**에 실행됩니다.
2. **Gemma 4 26B A4B**가 메뉴, 설명, 재료, 간단 레시피를 한국어로 생성합니다.
3. **FLUX.1 schnell**이 추천 메뉴의 음식 사진을 생성합니다.
4. 이미지를 `assets/daily/YYYY-MM-DD.jpg`에 커밋하고, 이미지가 포함된 GitHub Issue를 생성합니다.
5. 같은 날짜에 다시 실행하면 새 이슈를 중복 생성하지 않고 기존 이슈 내용을 갱신합니다.

수동 실행은 저장소의 **Actions → Daily dinner recommendation → Run workflow**에서 할 수 있습니다.

## GitHub Secrets 설정

저장소의 **Settings → Secrets and variables → Actions → New repository secret**에서 아래 값을 등록하세요.

| Secret | 설명 |
| --- | --- |
| `CF_ACCOUNT_ID` | Cloudflare Account ID |
| `CF_API_KEY` | **Global API Key가 아닌 API Token**. Workers AI 모델 실행에 필요한 Workers AI Read 권한을 포함해야 합니다. |

Cloudflare 인증은 `Authorization: Bearer <API Token>` 방식입니다. 따라서 `CF_API_KEY`에는 Cloudflare Global API Key가 아니라 API Token을 넣어야 합니다.

## 사용 모델

| 용도 | 모델 |
| --- | --- |
| 메뉴 추천 | `@cf/google/gemma-4-26b-a4b-it` |
| 이미지 생성 | `@cf/black-forest-labs/flux-1-schnell` |

Workers AI Free 플랜은 하루 총 **10,000 Neurons**의 무료 할당량을 제공합니다. 실제 사용량은 입력/출력 길이와 이미지 생성에 따라 달라지며, 한도를 넘거나 계정/모델 제한에 걸리면 실행이 실패할 수 있습니다. 무료 할당량과 모델 가용성은 Cloudflare 정책에 따라 바뀔 수 있습니다.

## GitHub Actions 권한

Workflow에는 다음 권한만 부여합니다.

- `contents: write`: 생성 이미지 커밋
- `issues: write`: 오늘의 메뉴 이슈 생성/갱신

별도 GitHub PAT는 필요하지 않습니다. 이 저장소는 공개 저장소이므로 생성된 음식 이미지는 저장소의 공개 raw URL로 이슈에 표시됩니다.
