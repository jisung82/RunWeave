# RunWeave — Local file search MCP server for Claude Code and Codex

RunWeave is a Node.js [Model Context Protocol (MCP)](G5.md) server and CLI for counting matching lines in local UTF-8 files. Its `count_lines` tool checks up to 32 literal strings across 128 files per request and returns counts per file and term without sending file contents to the agent.

[English quick start](#english-quick-start) · [한국어 빠른 시작](#빠른-시작) · [Benchmarks](benchmark-20261229.svg)

**런위브**는 Claude Code와 Codex에서 사용할 수 있는 로컬 파일 검색용 MCP 서버이자 명령줄 도구입니다. UTF-8 파일에서 검색어별로 일치하는 줄 수를 셉니다. 같은 줄에 같은 검색어가 여러 번 나와도 한 번만 셉니다. 대소문자를 구분하며 정규식과 폴더 탐색은 지원하지 않습니다.

![RunWeave batch search over 16 rounds. Median latency was 73.84 ms in serial, 25.86 ms with four threads and 4.46 ms with four threads and caching.](batch-latency.svg)

**16.6× faster than serial search** with four threads and caching on repeated, identical queries. [Raw timings](batch-20261229.json) · [Benchmark details](#검색-성능-측정-2026-12-29)

**73.84 ms → 4.46 ms　｜　검색 시간 94.0% 감소 ↓　｜　16.6배 빠름**

같은 파일 8개와 검색어 6개로 16회 반복 측정한 중앙값입니다. 직렬 검색과 비교해 4스레드만 사용하면 **65.0% 감소(2.86배)**, 캐시까지 사용하면 **94.0% 감소(16.6배)**했습니다.

## 빠른 시작

저장소 루트에서 실행하세요. CLI와 상주 워커는 Node.js만 있으면 됩니다. 기존 프로젝트 검증 환경은 Windows와 Node.js 26.13.0입니다.

```powershell
node scan.mjs scan.mjs import export
```

결과 `[4,2]`는 `scan.mjs`에서 `import`가 포함된 줄이 4개, `export`가 포함된 줄이 2개라는 뜻입니다.

## 여러 파일을 반복해서 검색하기

`node worker.mjs .`으로 현재 폴더를 검색 루트로 지정한 뒤 표준 입력에 JSON을 한 줄씩 보내세요. 워커는 네트워크 포트를 열지 않습니다.

```jsonl
{"id":1,"files":["scan.mjs","worker.mjs","missing.txt"],"terms":["import","export"]}
```

`missing.txt`가 없으면 다음과 같이 해당 파일 위치에만 오류가 반환됩니다.

```json
{"id":1,"results":[{"counts":[4,2]},{"counts":[5,0]},{"error":"ENOENT"}]}
```

- `results`는 파일 순서와 중복을 유지하고, 각 `counts`는 검색어 순서를 따릅니다. 단일 파일은 `files` 대신 `"file":"scan.mjs"`를 쓰면 `{"id":1,"counts":[4,2]}`처럼 응답합니다.
- 요청마다 안전한 정수 범위의 `id`가 필요합니다. 한 줄은 최대 64 KiB, 파일은 1~128개로 각각 최대 16 MiB인 UTF-8 일반 파일이어야 합니다. 검색어는 1~32개이며 각각 UTF-16 코드 단위 256개까지 가능합니다.
- 워커는 요청을 순서대로 처리하고 한 배치 안에서 최대 4개 스레드를 사용합니다. 표준 입력이 닫히면 받은 요청에 응답한 뒤 종료합니다.
- 매번 파일을 다시 읽고 바이트가 같을 때만 기존 검색어의 결과를 재사용합니다. `"cache":false`로 캐시를 끌 수 있습니다.
- 배치에서 `"compact":true`를 지정하면 JSON 바이트 수가 가장 작은 응답 형식을 선택합니다. [압축 응답 복원 예시와 캐시 한도](G4.md)를 참고하세요.

## Claude Code와 Codex에서 사용하기

신뢰하는 프로젝트만 검색 루트로 지정하세요. 워커와 MCP 서버는 루트 기준 상대 경로를 받으며 절대 경로와 루트 밖 경로를 거부합니다. 루트 안의 숨김 파일도 검색할 수 있고 MCP 결과는 에이전트에 전달됩니다. 경로 검사는 운영체제 샌드박스를 대체하지 않습니다.

```powershell
npm ci --ignore-scripts
npm test
npm run setup:mcp
```

마지막 명령은 이 저장소를 검색 루트로 설정하고 `.mcp.json`과 `.codex/config.toml`을 생성합니다. 기존 파일은 덮어쓰지 않습니다. 다른 프로젝트에 등록하려면 해당 폴더에서 `node C:\경로\RunWeave\setup-mcp.mjs`를 실행하세요.

Claude Code에서 서버를 승인하거나 Codex에서 프로젝트를 다시 연 뒤 다음과 같이 요청하세요.

> RunWeave의 count_lines로 scan.mjs와 worker.mjs에서 import와 export가 들어간 줄 수를 각각 세어 줘.

[클라이언트별 연결 확인과 MCP 측정 결과](G5.md)

## 안정성과 검증

- 읽는 도중 파일 변경을 감지하면 처음 시도를 포함해 최대 5번 읽습니다. 계속 변경되면 `FILE_CHANGED`를 반환합니다.
- 하위 경로를 조회하기 전에 상위 디렉터리의 실제 경로가 루트 안에 있는지 확인합니다.
- MCP 요청을 취소하면 대기 중인 요청은 큐에서 제거합니다. 실행 중인 요청은 전용 워커를 종료하고 다음 작업에서 다시 생성합니다.
- 새로 생성하거나 교체한 검색 워커마다 V8의 `maxYoungGenerationSizeMb`를 12로 설정합니다. 이 값은 전체 프로세스의 메모리 한도가 아닙니다.

전체 테스트는 `npm test`, 메모리 측정은 `node memory-bench.mjs`로 실행합니다. [G6 정밀검사 기록](G6.md)과 [독립 검증 절차](G6-CLAUDE.md)에서 검증 범위를 확인할 수 있습니다.

## 검색 성능 측정 (2026-12-29)

![단일 파일에서 상주 워커는 CLI 대비 38.7배와 5.9배, 배치에서 캐시를 사용한 병렬 검색은 직렬 대비 16.6배 빨랐습니다.](benchmark-20261229.svg)

단일 파일은 CLI 실행 시간을 포함합니다. 상주 워커의 첫 요청은 512줄에서 60.91 ms, 65,536줄에서 66.48 ms였습니다. 배치는 캐시 없이 4스레드만 사용해도 직렬 대비 중앙값 기준 2.86배 빨랐습니다. 캐시 효과는 파일과 검색어가 동일한 반복 요청에 해당합니다. 배치 P95는 표본 16개의 최댓값입니다.

[단일 파일 원본](single-20261229.json) · [배치 원본](batch-20261229.json) · `worker-bench.mjs`와 `g4-bench.mjs`의 시간 측정 구간을 사용했습니다. MCP 통신과 토큰 압축은 이번 측정에서 제외했습니다.

## English quick start

With Node.js installed, try a case-sensitive search from the repository root. Each number counts lines containing the corresponding term, even if that term occurs several times on a line.

```sh
node scan.mjs scan.mjs import export
# [4,2]
```

### Connect Claude Code or Codex

Run these commands to use this checkout as your search root.

```sh
npm ci --ignore-scripts
npm run setup:mcp
```

For another project, install dependencies in RunWeave, then run `node /absolute/path/to/RunWeave/setup-mcp.mjs` from the target project instead of the second command. Use a trusted folder. Hidden files are searchable. Setup creates local Claude Code and Codex configuration files without overwriting existing ones.

Approve the server in Claude Code or reopen the project in Codex. Try this prompt in the RunWeave checkout.

> Use RunWeave’s count_lines to count lines containing import and export in scan.mjs and worker.mjs. Show a table by file.

Supply explicit paths relative to the project root. The tool does not discover files or evaluate regular expressions. For repeated searches, workers reread each file and reuse cached counts only when its bytes match. [View the local benchmark chart](benchmark-20261229.svg). Timings exclude model inference and MCP transport.

## 이전 버전의 측정 결과

### G1 단일 파일 검색

동일한 입력과 검색어 6개로 단발 CLI와 상주 워커를 번갈아 30회씩 실행했습니다. 단위는 ms이며 상주 요청에는 로컬 파이프 통신과 JSON 처리가 포함됩니다. 각 파일 크기에서 첫 요청은 워커를 시작하는 시점부터 한 번 측정하고 이후 통계에서 제외했습니다.

| 파일 줄 수 | CLI 중앙값 | 워커 첫 요청 | 워커 중앙값 | 워커 P95 |
|---:|---:|---:|---:|---:|
| 512 | 55.71 | 61.88 | 0.81 | 1.09 |
| 65,536 | 71.65 | 68.30 | 13.83 | 15.42 |

[측정 원본](worker-results.json)은 벤치마크 재실행 시 갱신됩니다. 표는 최초 측정 기준입니다. 실제 AI 작업 시간, MCP 통신, 토큰 절감은 측정하지 않았습니다. G1은 검색 전용이며 기존 셸이나 에이전트 설정을 변경하지 않습니다.

### G0 대시보드와 Sill 비교

Windows에서 Node.js 26.13.0, Sill 0.6.4로 검증한 읽기 전용 검색 실험입니다. 설치된 셸과 에이전트 설정은 변경하지 않습니다.

- 저장된 측정 결과는 index.html을 여세요. live.js가 같은 폴더에 있어야 합니다.
- run.cmd는 Node 테스트 후 브라우저를 열고 벤치마크를 다시 실행합니다. 현재 폴더의 live.js와 results.json이 교체됩니다. 동시에 두 번 실행하지 마세요.
- Sill을 사용자 기본 위치 외에 설치했다면 SILL_BASH 환경 변수에 bash.exe의 절대 경로를 지정하세요.
- node scan.mjs README.md Sill Node 를 실행하면 입력 순서대로 각 검색어가 들어간 줄 수가 나옵니다. UTF-8 일반 파일 16 MiB 이하, 대소문자를 구분하는 고정 문자열 최대 32개를 지원합니다. 정규식과 폴더 탐색은 지원하지 않습니다.
- node verify.mjs는 저장 결과와 대시보드 표시 로직을 비교합니다.

#### G0 실험 설계
임시 파일에 512줄과 65,536줄을 차례로 생성합니다. 6개 검색어의 기대값은 생성 규칙으로 계산합니다. 각 크기별로 1회 예열 후 14회씩 순서를 순환합니다. 실행 시간은 결과 반환까지 측정하고 검증과 화면 갱신은 제외합니다. P95는 14개 표본에서 최댓값입니다.

개별, 일괄, 병렬 방식은 Sill에서 rg를 검색어별로 실행합니다. 간소화 방식은 rg의 --include-zero를 사용합니다. awk와 RunWeave는 파일을 한 번씩 읽습니다. CLI는 프로세스 시작 시간을 포함하고 내부 호출은 이미 실행된 Node에서 함수를 호출합니다. 모든 경로에서 결과 캐시를 사용하지 않습니다.

이번 측정에서 Sill awk 대비 CLI는 작은 파일에서 14회 중 3회, 큰 파일에서 10회 빨랐습니다. 실행 시간 변동이 커서 크기별 성능이나 전환 기준을 일반화할 수 없습니다. 실제 MCP 왕복, 모델 추론, 토큰과 전체 개발 시간은 미측정입니다.
