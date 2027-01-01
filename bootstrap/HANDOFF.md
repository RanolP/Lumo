# LIPIR 구현 인계 (2026-12-10)

LIPIR(`docs/v0.1/lipir.typ`)을 bootstrap 컴파일러에 구현하는 작업이다. LTIR을 LIPIR로 투영하고, JS와 C 백엔드가 모두 LIPIR에서 코드를 만든다. LTIR에서 바로 C를 만들던 경로는 지웠다. 사용자가 정한 순서는 타입 → dup/drop 위의 재사용 token → trampoline → C였고, 네 단계가 모두 끝났다.

명세가 먼저다. 설계를 정하면 `lipir.typ`(한국어)를 고치는 `docs(lumo): …` 커밋을 먼저 하고, 코드 커밋을 그 뒤에 한다. LTIR과 다르게 하는 것은 LIPIR 설계로 따져서 명세에 적는다(사용자 지시).

## 끝난 단계

- 투영과 JS: LTIR → LIPIR 투영(`src/lipir/projection.ts`, `project.ts`, `effects.ts`, `control.ts`), JS 백엔드(`src/target/javascript.ts`). `e1c641e`.
- 1단계 타입: LIPIR 타입과 검사기(`syntax.ts`, `types.ts`, `subtype.ts`, `typing.ts`, `check.ts`). 투영 결과는 늘 검사기를 통과해야 하며, 실패는 Internal Compiler Error다. `27ef873`.
- 2단계 재사용: `drop_reuse`, `unroll … reuse`, `new … reusing`(`reuse.ts`). dup/drop은 LTIR에서 정확히 옮긴다. `ee09b85`.
- 3단계 꼬리 호출: JS는 직접 꼬리 호출 SCC를 루프+`switch`로 합치고, 함수 값 꼬리 호출은 trampoline으로 한다(`javascript-tails.ts`). `c0685b2`.
- 소유와 abort 의무: 셀·클로저의 `alloc`, `call!`/`catch`의 `owing`, 빌린 함수 타입 매개변수(`Binder.borrowed`). `59a5f5b`.
- 4단계 C: LIPIR에서 C를 만든다. `9477de9`. 전체 테스트 726개 통과, 실패 0, 건너뜀 1. lint 깨끗.

## 정한 설계 (다시 열지 않는다)

- dup/drop은 LTIR에서 정확히 옮긴다.
- `.lipir`는 출력기만 있다. 파서는 두지 않는다(`node src/cli.ts project <file>`로 본다).
- 프레임 셀(사용자 결정 "1안"): `with`에 바로 적힌 handler는 그 `catch` 본문 안에 펼치고, 요구 셀·슬롯 함수·cap을 `local` 프레임 셀로 만든다. 설치는 할당하지 않는다. 검사기는 프레임 셀을 `catch` 본문 밖에서 거부한다. clause는 이름 붙은 요구를 요구 셀에서 인자로 받는다(앞서 설치한 인스턴스를 잡지 않는다).
- C 함수의 인자는 모두 스칼라: struct와 union은 `uint64_t` 워드로 나눠 넘긴다(`src/target/c-operands.ts`). 값으로 넘긴 struct는 부른 쪽 메모리에 있어 `musttail`과 함께 쓸 수 없다.
- C 꼬리 호출: callee의 C 원형이 같고, 바이트로 받는 인자가 없고, 넘기는 것이 프레임에 살지 않고, `owing`이 없을 때만 `musttail`. 아니면 일반 호출 뒤 반환. 함수 값끼리 서로 꼬리 호출하는(ping/bounce) 테스트는 JS만 대상으로 한다(`test/tail-calls.test.ts`의 `targets`).
- C 재사용 token은 셀 `Block` 길이가 C 상수로 같을 때만 쓴다. 제네릭 배치에서는 늘 해제한다(정확하지만 재사용은 없다).
- 두 backend는 모두 정적 연결(`src/lipir/link.ts`)을 거친 LIPIR에서 코드를 낸다. `project`와 `lipir.test.ts`가 보이는 것은 연결하기 전이다. 내보낸 함수가 닿지 않는 함수는 내지 않으므로, 낸 코드를 보는 테스트는 `main`이 그 함수를 부르게 쓴다.
- 읽기만 하는 값(`lipir.typ` 항목)은 C만 거친다. `uncounted.ts`가 가장 큰 집합을 찾고, 함수마다 `straighten.ts`(문장을 한 줄로 펴기), `read-calls.ts`(`f(read x); drop x`), `read-only.ts`(dup 훑기)를 차례로 거친다. 참조 하나를 모든 경로에서 지울 수 있는지는 `spare.ts`가 정한다. operand를 읽기만 하는 플랫폼 operation을 더하면 `reads.ts`의 표와 그 operation의 `CapSlot.reading`을 함께 더한다. 버리는 일에 뜻이 있는 타입이 생기면 `uncounted.ts`의 후보에서 뺀다.
- 이 저장소에는 CI가 없다. 검증은 로컬 테스트와 lint다.

## 남은 일 (`lipir.typ`의 "미정")

1. 바로 적히지 않은 handler 값(함수가 돌려준 handler 등)의 무할당 설치. 지금은 handler 값을 불러 받은 cap을 힙에 만든다. 후보: cap이 경계와 요구 셀을 슬롯 함수 대신 자기 환경에 담기.
2. C에서 원형이 다른 함수끼리, 특히 함수 값끼리의 꼬리 호출이 스택을 쌓지 않게 하기.
3. TRMC 구멍의 문법·타입과 누산기로 옮길 수 있는 연산을 정하는 방법.
4. 검사기는 `catch` 본문 안의 `tailcall`을 `Seen.guarded`로 거부한다. 투영은 지금 거기서 `return f(…)`를 쓰지만, 투영 쪽 가드를 뺀 뒤라 이 불변식이 투영에서 지켜지는지 한 번 확인할 것.
5. 증명(이슈 46): 투영과 최적화가 LTIR 실행 의미를 보존한다는 증명.

## C 백엔드 지도 (`src/target/`)

| 파일 | 맡는 일 |
|---|---|
| `c.ts` | 진입: `toLinked` 뒤 C 번역 단위 조립 |
| `c-program.ts` | 프로그램 공유 상태, 함수 이름·원형, 정적 클로저 |
| `c-types.ts` | LIPIR 타입 → C 타입(`CTypes`), cap struct, 원형 인자 순서 |
| `c-values.ts` | `Body`, `CValue`, witness, dup/drop, 필드 접근 |
| `c-represent.ts` / `c-convert.ts` | C 꼴 비교 / 값 변환과 함수 값 adapter |
| `c-emitting.ts` | 함수 emitter와 식 emitter 사이의 인터페이스(타입만) |
| `c-frame.ts` / `c-function.ts` | 지역 변수·프레임 메모리·나가는 길 / 문장 |
| `c-call.ts` | 호출, 꼬리 호출, evidence 레코드 |
| `c-callee.ts` | 호출이 부르는 C 함수: 프로그램의 함수, 플랫폼 cap의 연산, 함수 값의 코드 |
| `c-build.ts` / `c-cell.ts` | 레코드·키 레코드·cap / 셀·구멍·함수 값·allocator |
| `c-pattern.ts` | `switch` 패턴 |
| `c-runtime.ts`, `c-integer.ts`, `c-float.ts`, `c-text.ts`, `c-memory.ts` | 런타임이 main에 주는 cap |

C 함수 인자 순서: `self`, evidence, 묶이지 않은 타입 매개변수 witness, (결과가 바이트이면) 출력 자리, 인자. 런타임은 `runtime/lumo.{h,c}`.

## 명령 (`bootstrap/`에서)

- PATH: `export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:$PATH"`
- 타입 검사 `npx tsc --noEmit`, lint `npm run lint`, 전체 테스트 `npm test`(약 2.5분)
- C 관련 테스트만: `node --test test/c.test.ts test/c-alloc.test.ts test/c-representation.test.ts test/memory.test.ts test/bytes.test.ts test/tail-calls.test.ts test/std-fs.test.ts test/std-io.test.ts test/std-io-end.test.ts test/lumo-cap.test.ts`
- 실행: `LUMO_CHECK=1 [LUMO_STATS=1] node src/cli.ts run --target c <file>`. 만든 C는 `out/<name>.c`.

## 주의

- oxlint는 모든 범주가 오류다. 자주 걸리는 규칙: 함수당 문장 10개, 매개변수 3개, 파일 300줄, import 10개, 순환 import 금지, 정의 전 사용 금지, 짧은 식별자 금지, 읽기 전용 매개변수 타입, import 정렬. `eslint-disable`은 쓰지 않는다. 서로 부르는 함수는 클래스 메서드로 묶고, 순환은 인터페이스(`c-emitting.ts`)나 생성자 인자로 끊는다.
- Node 타입 제거는 `declare`라는 메서드 이름을 거부한다.
