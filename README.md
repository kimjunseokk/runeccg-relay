# RuneCCG 중계 서버

온라인 대전에서 같은 방의 두 사람 사이에 메시지를 전달만 하는 작은 서버입니다 (Node.js + ws).
게임 규칙은 전혀 모르므로, **카드·규칙·UI를 바꿔도 이 서버는 다시 올릴 필요가 없습니다.**
다시 올려야 하는 건 방 만들기·참가 같은 통신 방식 자체를 바꿀 때뿐입니다.

## 내 컴퓨터에서 시험해 보기

```
cd Server
npm install
npm start          # ws://localhost:8080
npm test           # 방 만들기·참가·메시지 전달 자체 점검
```

Unity 에디터에서 온라인 대전 화면 아래 서버 주소를 `ws://localhost:8080`으로 바꾸면,
에디터 두 개(또는 에디터 + 웹 빌드)로 혼자 시험할 수 있습니다.

## Render에 무료로 올리기

1. GitHub에 새 저장소를 만들고 이 `Server` 폴더 안의 파일들(relay.js, package.json, package-lock.json, test.js, .gitignore, README.md)을 올립니다.
   웹에서 "Add file ▸ Upload files"로 끌어다 놓아도 됩니다. `node_modules`는 올리지 않습니다.
2. https://render.com 가입 ▸ **New ▸ Web Service** ▸ 그 저장소 연결.
3. 설정
   - Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free**
   - (저장소 맨 위가 아니라 하위 폴더에 올렸다면 Root Directory에 그 폴더 이름)
4. 배포가 끝나면 `https://<이름>.onrender.com` 주소가 생깁니다. 브라우저로 열어서 `RuneCCG relay ok`가 보이면 성공.
5. 게임에는 `wss://<이름>.onrender.com` 으로 넣습니다 (https → wss).
   Unity의 GameView 컴포넌트 **Server Url** 칸에 넣고 빌드하면, 친구들은 따로 넣을 필요가 없습니다.

무료 플랜은 15분 동안 요청도 웹소켓 메시지도 없으면 잠들고, 다음 연결 때 깨어나는 데 1분쯤 걸립니다.
게임은 그동안 "서버를 깨우는 중…"이라고 보여 주며 알아서 다시 시도하고, 대전 중에는 30초마다 신호를 보내서 잠들지 않게 합니다.

서버 코드를 고치면 GitHub 저장소에 올리기만 하면 Render가 자동으로 다시 배포합니다.

## 주고받는 메시지

| 보내는 쪽 | 메시지 | 답 |
|---|---|---|
| 클라이언트 | `{"t":"create"}` | `{"t":"created","room":"ABCD"}` |
| 클라이언트 | `{"t":"join","room":"ABCD"}` | 나 `{"t":"joined","room":"ABCD"}`, 방장 `{"t":"peer_joined"}` |
| 클라이언트 | `{"t":"msg","d":"..."}` | 상대 `{"t":"msg","d":"..."}` |
| 클라이언트 | `{"t":"leave"}` | 상대 `{"t":"peer_left"}` |
| 클라이언트 | `{"t":"ping"}` | `{"t":"pong"}` |
| 서버 | `{"t":"error","msg":"..."}` | |

`d` 안의 게임 메시지(덱 소개·시작·행동)는 `Assets/RuneCCG/UI/GameView.Online.cs` 맨 위 설명을 보세요.
