<p align="center">
	<img src="static/icons/icon-128.png" alt="Seagull Translator 로고" width="96" height="96">
</p>

<h1 align="center">Seagull Translator</h1>

<p align="center">로컬 Claude Code CLI로 웹페이지를 제자리에서 번역하는 Chrome 확장 프로그램</p>

## 개요

Seagull Translator는 영어 문서를 읽으면서 영어 공부도 하려는 사람을 위한 Chrome 확장 프로그램입니다. 평소에는 페이지를 원문 그대로 둡니다. 툴바 아이콘을 누르면 팝업이 열리고, 현재 탭이 한국어로 번역됩니다.

- 화면에 보이는 문단을 먼저 번역하고, 페이지의 나머지 부분을 이어서 번역합니다.
- 번역된 문장 위에 마우스를 올리면 원문이 보입니다.
- 학습할 만한 용어에는 점선 밑줄이 그어집니다. 밑줄 위에 마우스를 올리면 원어, 번역어, 뜻이 보입니다.
- 팝업에서 이 페이지의 용어 목록을 볼 수 있습니다. 용어를 누르면 그 용어가 처음 나온 문단으로 이동합니다.
- 한 번 번역한 문장은 다시 요청하지 않습니다. 페이지를 새로고침하면 캐시가 지워집니다.
- 목표 언어와 원문 언어를 설정에서 바꿀 수 있습니다. 기본값은 원문 언어 자동 감지, 목표 언어 한국어입니다.

번역에는 PC에 로그인된 Claude Code CLI(`claude -p`)와 `claude-sonnet-5-5` 모델을 사용합니다. 그래서 API 키가 필요 없습니다. 확장 프로그램은 프로세스를 직접 실행할 수 없으므로, Chrome Native Messaging으로 로컬 Node 호스트를 띄워 CLI를 호출합니다.

```
확장 프로그램(Content Script) → 서비스 워커 → Native Messaging 호스트(Node) → claude -p
```

## 요구 사항

- Windows 10 또는 11. 호스트 설치 스크립트는 Windows 레지스트리만 지원합니다.
- Chrome, Edge 또는 Chromium
- Node.js 24 이상
- pnpm 11
- Claude Code CLI. `claude` 명령이 `claude.exe`로 설치되어 있고 로그인된 상태여야 합니다.

## 개발 환경 준비

1. 의존성을 설치합니다.

	```
	pnpm install
	```

2. 확장 프로그램과 호스트를 빌드합니다.

	```
	pnpm build
	```

	빌드 결과는 두 폴더에 생깁니다.

	- `dist/extension`: Chrome에 로드하는 확장 프로그램
	- `dist/host`: Native Messaging 호스트

3. 테스트와 타입 검사를 실행합니다.

	```
	pnpm test
	pnpm typecheck
	```

소스를 고친 뒤에는 `pnpm build`를 다시 실행하고, `chrome://extensions`에서 확장 프로그램의 새로고침 버튼을 누르세요.

| 명령 | 하는 일 |
| --- | --- |
| `pnpm build` | `dist/extension`과 `dist/host`를 만듭니다 |
| `pnpm test` | vitest 단위 테스트를 실행합니다 |
| `pnpm typecheck` | `tsc --noEmit`로 타입을 검사합니다 |
| `pnpm install-host` | 호스트를 설치하고 레지스트리에 등록합니다 |
| `pnpm uninstall-host` | 레지스트리 키와 호스트 설정 파일을 지웁니다 |

## 사용 방법

### 1. 호스트 설치

먼저 `pnpm build`를 실행해서 `dist/host`를 만드세요. 그다음 호스트를 설치합니다.

```
pnpm install-host
```

`install-host`가 하는 일은 다음과 같습니다.

- `node`와 `claude.exe`의 실제 경로를 찾아 `dist/host/host-config.json`과 `dist/host/seagull-host.cmd`에 기록합니다.
- 호스트 manifest(`dist/host/manifest.json`)를 만듭니다. 이 manifest는 확장 프로그램 ID `innfcfdhbkfddphkdigojgalmkpbnolc`의 호출만 허용합니다.
- Chrome, Edge, Chromium용 레지스트리 키를 `HKCU\Software\...\NativeMessagingHosts\me.daegyeo.seagull_translator`에 등록합니다. 관리자 권한은 필요 없습니다.

다음 경우에는 `pnpm build`와 `pnpm install-host`를 다시 실행하세요.

- Node 버전을 바꾼 경우. fnm 등으로 버전을 바꾸면 기록된 `node` 경로가 사라집니다.
- 프로젝트 폴더를 옮긴 경우
- `claude` 설치 위치가 바뀐 경우

### 2. 확장 프로그램 추가

1. Chrome에서 `chrome://extensions`를 엽니다.
2. 오른쪽 위의 **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램 로드**를 누르고 `dist/extension` 폴더를 선택합니다.
4. 목록에 나온 Seagull Translator의 ID가 `innfcfdhbkfddphkdigojgalmkpbnolc`인지 확인합니다.

ID는 `static/manifest.json`의 `key`로 고정되어 있습니다. ID가 다르면 호스트가 호출을 거부합니다.

### 3. 페이지 번역

1. 번역할 페이지를 엽니다.
2. 툴바의 Seagull Translator 아이콘을 누릅니다. 팝업이 열리고 번역이 시작됩니다.
3. 팝업에서 진행 상황과 용어 목록을 확인합니다.

팝업에서 할 수 있는 일은 다음과 같습니다.

- 팝업 맨 위의 **원문 보기**와 **번역 보기** 버튼으로 페이지 전체를 원문과 번역문 사이에서 바꿉니다. 지금 보고 있는 쪽 버튼이 채워져 있습니다. 이때 Claude를 다시 호출하지 않습니다.
- 번역을 시작하기 전이나 번역할 수 없는 탭에서는 두 버튼이 비활성화됩니다.
- 번역에 실패한 문단이 있으면 **재시도**로 실패한 문단만 다시 보냅니다.
- 톱니바퀴 버튼에서 목표 언어와 원문 언어를 바꿉니다. 설정을 바꾸면 번역 중인 탭이 처음부터 다시 번역됩니다.

팝업은 페이지를 누르거나 다른 탭으로 옮기면 닫히지만 번역은 계속됩니다. 다시 열면 그 탭의 진행 상황을 보여 줍니다. 새로고침하거나 다른 페이지로 이동하면 번역이 꺼지고 캐시도 지워집니다.

### 문제 해결

| 팝업 안내 | 해결 방법 |
| --- | --- |
| 번역 호스트가 설치되지 않음 | `pnpm build`와 `pnpm install-host`를 실행한 뒤 팝업의 **재시도**를 누릅니다 |
| Claude Code CLI를 찾을 수 없음 | Claude Code CLI를 설치하고 `pnpm install-host`를 다시 실행한 뒤 **재시도**를 누릅니다 |
| Claude 로그인 필요 | 터미널에서 `claude`를 실행해 로그인한 뒤 **재시도**를 누릅니다 |
| 이 페이지는 번역할 수 없음 | `chrome://` 페이지나 확장 프로그램을 설치하기 전에 연 탭입니다. 탭을 새로고침합니다 |

호스트 호출 기록은 `%LOCALAPPDATA%\seagull-translator\host.log`에 남습니다.

### 호스트 제거

```
pnpm uninstall-host
```

## 라이선스

[MIT](LICENSE)
