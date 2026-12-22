import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const { CF_ACCOUNT_ID, CF_API_KEY, GITHUB_TOKEN, GITHUB_REPOSITORY } = process.env;

for (const [name, value] of Object.entries({ CF_ACCOUNT_ID, CF_API_KEY, GITHUB_TOKEN, GITHUB_REPOSITORY })) {
  if (!value) throw new Error(`필수 환경 변수가 없습니다: ${name}`);
}

const [owner, repo] = GITHUB_REPOSITORY.split("/");
if (!owner || !repo) throw new Error("GITHUB_REPOSITORY 형식이 올바르지 않습니다.");

const date = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());

const API_BASE = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/run`;
const headers = {
  Authorization: `Bearer ${CF_API_KEY}`,
  "Content-Type": "application/json",
};

async function callWorkersAI(model, input) {
  const response = await fetch(`${API_BASE}/${model}`, {
    method: "POST",
    headers,
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(180_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false) {
    throw new Error(`Workers AI 요청 실패 (${response.status}): ${JSON.stringify(payload.errors ?? payload)}`);
  }
  return payload.result;
}

function parseJson(text) {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("메뉴 모델 응답에서 JSON을 찾을 수 없습니다: " + cleaned);
    return JSON.parse(match[0]);
  }
}

console.log(`[${date}] 메뉴 텍스트 생성 시작`);
const textResult = await callWorkersAI("@cf/google/gemma-4-26b-a4b-it", {
  messages: [
    {
      role: "system",
      content: [
        "당신은 한국 가정식과 외식 메뉴를 잘 아는 친근한 한국인 푸드 큐레이터입니다.",
        "매일 저녁 먹기 좋은 메뉴 한 가지를 추천합니다.",
        "반드시 요청된 JSON 객체만 출력하고 마크다운 코드블록이나 설명을 덧붙이지 마세요.",
        "메뉴는 실제로 만들거나 주문할 수 있는 구체적인 음식이어야 합니다.",
        "과장된 건강 효능이나 확인되지 않은 영양 정보를 쓰지 마세요.",
      ].join(" "),
    },
    {
      role: "user",
      content: `오늘은 ${date}입니다. 오늘 저녁 메뉴 한 가지를 추천해 주세요. 너무 비싸거나 구하기 어려운 재료는 피하고, 한국에서 쉽게 먹을 수 있는 메뉴로 골라 주세요. 아래 키를 가진 JSON으로 답하세요: menu(메뉴명), subtitle(짧은 한 줄), description(추천 이유 2~3문장), ingredients(재료 문자열 배열), recipe(간단한 조리 순서 문자열 배열 3~5개), image_prompt(음식 사진 생성용 영어 프롬프트. 음식만 강조하고 글자/로고/워터마크는 제외), hashtags(해시태그 문자열 배열 3개).`,
    },
  ],
  max_tokens: 1200,
  temperature: 0.85,
  // Gemma 4는 기본적으로 reasoning을 활성화해 content가 비는 경우가 있으므로
  // 메뉴 JSON 생성에서는 thinking을 끄고 최종 답변을 content로 받습니다.
  chat_template_kwargs: {
    enable_thinking: false,
  },
});
const menuText = textResult.response
  ?? textResult.choices?.[0]?.message?.content
  ?? textResult.choices?.[0]?.message?.text;
if (typeof menuText !== "string" || !menuText.trim()) {
  throw new Error("메뉴 모델 응답이 비어 있습니다: " + JSON.stringify(textResult));
}
const menu = parseJson(menuText);

for (const key of ["menu", "subtitle", "description", "image_prompt"]) {
  if (typeof menu[key] !== "string" || !menu[key].trim()) throw new Error(`메뉴 응답 필드가 올바르지 않습니다: ${key}`);
}
for (const key of ["ingredients", "recipe", "hashtags"]) {
  if (!Array.isArray(menu[key])) menu[key] = [];
}

console.log("음식 이미지 생성 시작");
const imageResult = await callWorkersAI("@cf/black-forest-labs/flux-1-schnell", {
  prompt: `Professional editorial food photography, appetizing Korean dinner menu: ${menu.image_prompt}. Beautiful natural lighting, realistic texture, tasteful ceramic tableware, clean composition, overhead three-quarter view. No text, no lettering, no logo, no watermark.`,
  steps: 4,
});
if (typeof imageResult.image !== "string" || !imageResult.image) {
  throw new Error("이미지 모델이 image 데이터를 반환하지 않았습니다.");
}

const imageBuffer = Buffer.from(imageResult.image, "base64");
const imagePath = join("assets", "daily", `${date}.jpg`);
await mkdir(join("assets", "daily"), { recursive: true });
await writeFile(imagePath, imageBuffer);

// Public repository: commit the generated image so the issue can embed a stable URL.
execFileSync("git", ["config", "user.name", "github-actions[bot]"]);
execFileSync("git", ["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
execFileSync("git", ["add", imagePath]);
try {
  execFileSync("git", ["commit", "-m", `chore: add dinner image for ${date}`], { stdio: "inherit" });
} catch (error) {
  // A same-day rerun can produce identical bytes; only ignore Git's no-change result.
  const stderr = String(error?.stderr ?? "");
  if (error?.status !== 1 || !/nothing to commit|no changes added to commit/i.test(stderr)) throw error;
}
execFileSync("git", ["push", "origin", "HEAD:main"], { stdio: "inherit" });

const imageUrl = `https://raw.githubusercontent.com/${owner}/${repo}/main/${imagePath.split("\\").join("/")}`;
const bulletList = (items, fallback) => items.length
  ? items.map((item) => `- ${String(item)}`).join("\n")
  : `- ${fallback}`;

const body = [
  `![오늘의 메뉴: ${menu.menu}](${imageUrl})`,
  "",
  `## 🍽️ ${menu.menu}`,
  `> ${menu.subtitle}`,
  "",
  menu.description,
  "",
  "### 🛒 준비 재료",
  bulletList(menu.ingredients, "재료 정보 없음"),
  "",
  "### 👨‍🍳 간단 레시피",
  menu.recipe.map((step, index) => `${index + 1}. ${String(step)}`).join("\n") || "조리 순서 정보 없음",
  "",
  menu.hashtags.map((tag) => String(tag).startsWith("#") ? String(tag) : `#${tag}`).join(" "),
  "",
  "---",
  `<sub>🤖 Cloudflare Workers AI · Gemma 4 26B A4B + FLUX.1 schnell · ${date} (KST)</sub>`,
].join("\n");

const githubHeaders = {
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${GITHUB_TOKEN}`,
  "X-GitHub-Api-Version": "2022-11-28",
  "Content-Type": "application/json",
};
const searchQuery = encodeURIComponent(`repo:${owner}/${repo} is:issue in:title "${date}"`);
const searchResponse = await fetch(`https://api.github.com/search/issues?q=${searchQuery}`, { headers: githubHeaders });
if (!searchResponse.ok) throw new Error(`GitHub 이슈 검색 실패: ${searchResponse.status} ${await searchResponse.text()}`);
const searchData = await searchResponse.json();
const existing = searchData.items?.find((issue) => issue.title === `🍽️ 오늘의 메뉴 추천 | ${date}`);

let issueResponse;
if (existing) {
  issueResponse = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues/${existing.number}`, {
    method: "PATCH",
    headers: githubHeaders,
    body: JSON.stringify({ body }),
  });
} else {
  issueResponse = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues`, {
    method: "POST",
    headers: githubHeaders,
    body: JSON.stringify({
      title: `🍽️ 오늘의 메뉴 추천 | ${date}`,
      body,
      labels: [],
    }),
  });
}
if (!issueResponse.ok) throw new Error(`GitHub 이슈 작성 실패: ${issueResponse.status} ${await issueResponse.text()}`);
const issue = await issueResponse.json();
console.log(`오늘의 메뉴 이슈 완료: ${issue.html_url}`);
