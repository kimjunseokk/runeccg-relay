# RuneCCG 서버

1. 온라인 대전 중계: 같은 방의 두 사람 사이에 메시지를 전달하고, 공개 방 목록을 알려 줍니다 (WebSocket, `relay.js`).
2. 계정·덱 저장: 가입·로그인하고 덱을 저장합니다 (HTTP API, `api.js`, 저장소 `store.js`).
   저장소는 `DATABASE_URL` 환경 변수의 Postgres입니다. 없으면 `data.json` 파일을 씁니다 (내 컴퓨터 시험용).
게임 규칙은 전혀 모르므로, **카드·규칙·UI를 바꿔도 이 서버는 다시 올릴 필요가 없습니다.**
다시 올려야 하는 건 방 만들기·참가 같은 통신 방식 자체를 바꿀 때뿐입니다.

## 내 컴퓨터에서 시험해 보기

```
cd Server
npm install
npm start          # ws://localhost:8080
npm test           # 방 만들기·참가·메시지 전달 자체 점검
node test_api.js   # 가입·로그인·덱 저장 점검 (data.json 또는 DATABASE_URL)
```

Unity 에디터에서 온라인 대전 화면 아래 서버 주소를 `ws://localhost:8080`으로 바꾸면,
에디터 두 개(또는 에디터 + 웹 빌드)로 혼자 시험할 수 있습니다.

## 덱 저장용 데이터베이스 (Neon, 무료)

1. https://neon.com 가입 (GitHub로 가입하면 간단) ▸ 프로젝트 만들기 (이름 아무거나, 지역은 가까운 곳).
2. 대시보드의 **Connect** ▸ 연결 문자열(`postgresql://…neon.tech/neondb?sslmode=require…`)을 복사합니다.
3. 아래 Render 설정의 환경 변수 `DATABASE_URL`에 붙여 넣습니다. 표는 서버가 처음 켜질 때 알아서 만듭니다.

Neon 무료 플랜은 기간 제한이 없고, 쓰지 않으면 잠들었다가 다음 요청 때 바로 깨어납니다.

## Render에 무료로 올리기

1. GitHub에 새 저장소를 만들고 이 `Server` 폴더 안의 파일들(relay.js, api.js, store.js, package.json, package-lock.json, test.js, test_api.js, .gitignore, README.md)을 올립니다.
   웹에서 "Add file ▸ Upload files"로 끌어다 놓아도 됩니다. `node_modules`는 올리지 않습니다.
2. https://render.com 가입 ▸ **New ▸ Web Service** ▸ 그 저장소 연결.
3. 설정
   - Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free**
   - Environment Variables: `DATABASE_URL` = Neon 연결 문자열
   - (저장소 맨 위가 아니라 하위 폴더에 올렸다면 Root Directory에 그 폴더 이름)
4. 배포가 끝나면 `https://<이름>.onrender.com` 주소가 생깁니다. 브라우저로 열어서 `RuneCCG relay ok (… storage: postgres)`가 보이면 성공.
   `storage: file`이면 DATABASE_URL이 빠진 것이고, `not ready`면 연결 문자열이 틀린 것입니다 (Render 로그에 이유가 나옴).
5. 게임에는 `wss://<이름>.onrender.com` 으로 넣습니다 (https → wss).
   Unity의 GameView 컴포넌트 **Server Url** 칸에 넣고 빌드하면, 친구들은 따로 넣을 필요가 없습니다.

무료 플랜은 15분 동안 요청도 웹소켓 메시지도 없으면 잠들고, 다음 연결 때 깨어나는 데 1분쯤 걸립니다.
게임은 그동안 "서버를 깨우는 중…"이라고 보여 주며 알아서 다시 시도하고, 대전 중에는 30초마다 신호를 보내서 잠들지 않게 합니다.

서버 코드를 고치면 GitHub 저장소에 올리기만 하면 Render가 자동으로 다시 배포합니다.

## 주고받는 메시지

| 보내는 쪽 | 메시지 | 답 |
|---|---|---|
| 클라이언트 | `{"t":"create","name":"사서","nexus":"말쿠트","pub":true}` | `{"t":"created","room":"ABCD"}` (pub이면 방 목록에 보임) |
| 클라이언트 | `{"t":"list"}` | `{"t":"rooms","list":[{"room":"ABCD","name":"사서","nexus":"말쿠트","age":12}]}` (한 명만 있는 공개 방) |
| 클라이언트 | `{"t":"join","room":"ABCD"}` | 나 `{"t":"joined","room":"ABCD"}`, 방장 `{"t":"peer_joined"}` |
| 클라이언트 | `{"t":"msg","d":"..."}` | 상대 `{"t":"msg","d":"..."}` |
| 클라이언트 | `{"t":"leave"}` | 상대 `{"t":"peer_left"}` |
| 클라이언트 | `{"t":"ping"}` | `{"t":"pong"}` |
| 서버 | `{"t":"error","msg":"..."}` | |

`d` 안의 게임 메시지(덱 소개·시작·행동)는 `Assets/RuneCCG/UI/GameView.Online.cs` 맨 위 설명을 보세요.
