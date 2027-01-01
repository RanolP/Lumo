= LIPIR 설계

LIPIR(Lumo Imperative Projection IR)은 LTIR을 명령형 언어의 공통 모양으로 투영한 IR이다. 컴파일은 Lumo → LMIR → LTIR → LIPIR → 타겟 순서로 간다. LTIR은 배포하는 중간 언어로 남고, LIPIR은 백엔드 안에서만 쓴다. LIPIR은 배포하지 않는다.

== 목표

/ 투영: LTIR의 불변 값과 재귀, effect handler, thunk를 명령형 언어가 가진 것으로 옮긴다: 재대입하는 지역 변수, 루프, 바꿀 수 있는 셀, 함수 포인터와 환경. 백엔드는 LIPIR을 거의 문장 단위로 옮기고, 값의 메모리 배치만 스스로 정한다.

/ 최적화 자리: 불변 값과 재귀를 변경과 루프로 바꾸는 최적화는 이 투영에서 일어난다: 꼬리 재귀를 루프로(TCO), 생성자 안의 재귀를 구멍 채우기 루프로(TRMC), 유일하게 소유한 셀을 제자리 수정으로(재사용). 그래서 LIPIR은 이 최적화에 필요한 정보를 남긴다: 합 타입의 variant, 셀의 소유, 타입.

/ 경계: LIPIR이 가진 것은 C와 JS가 둘 다 자연스럽게 가진 것이다. 표현력의 기준은 WebAssembly에 WasmGC, tail call, exception handling 제안을 더한 것이다. 선형 메모리는 두지 않는다: JS 백엔드가 메모리를 흉내 내지 않고 idiomatic 코드를 내도록, 값은 타입 있는 참조와 셀로 다룬다.

== 기반

/ 함수: 함수는 모두 최상위의 1차 함수다. 클로저는 코드 포인터와 환경 셀로 바뀐 뒤다(클로저 변환). 함수 본문은 문장의 나열이다.

/ 지역 변수: 지역 변수는 다시 대입할 수 있다. LTIR의 SSA 이름은 투영할 때 변수가 되고, join의 매개변수와 루프를 도는 값은 대입으로 넘긴다.

/ 타입: LIPIR은 타입이 있다. effect와 capability는 없다: evidence는 평범한 레코드 인자다(evidence 항목). 타입 매개변수는 남기고, C 백엔드는 지금처럼 value witness로 내린다. JS 백엔드는 TypeScript의 타입 매개변수로 옮기고, JavaScript를 낼 때는 지운다.

/ dup/drop: LTIR의 `dup`, `drop`은 문장으로 남는다. 참조 계수를 세지 않는 타겟(JS)에서는 아무 일도 하지 않는다.

  `dup`/`drop`은 LTIR에서 정확히 옮긴다. 읽기만 하는 값은 그 위에서 `dup`과 `drop`의 짝을 지우고, 재사용은 남은 `drop`과 `unroll`을 token을 남기는 꼴로 바꾼다.

/ 소유: 변수는 값을 소유하거나 빌린다. 클로저의 환경 변수, LTIR이 세지 않는 함수 매개변수(LTIR의 fn 타입 매개변수, `borrowed`), 변수에서 읽은 필드와 슬롯은 빌린 것이다. cap, evidence 레코드, 경계, 구멍은 LIPIR이 세지 않으므로 늘 빌린 것이다. 값을 가져가는 자리(인자, 반환, 대입, 셀과 레코드의 필드, 환경, `switch`와 `unroll`의 대상, 부르는 함수 값)에 빌린 값이 오면 타겟이 dup한다. 빌린 변수의 `dup`/`drop`은 아무 일도 하지 않고, 함수는 빌린 매개변수를 나가는 길마다 drop한다. 투영이 스스로 만든 값(TRMC의 시작 셀, `with`가 설치한 cap 레코드와 요구 evidence 셀)은 투영이 `dup`/`drop`을 적는다. 함수 값은 환경에 담은 변수마다 참조 하나를 소유한다. 그래서 `dup`한 사본의 이름과 원본의 이름을 한 함수 값이 함께 담으면, 투영은 사본에 변수를 따로 준다.

== 값과 타입

/ 기본 타입: 정수 타입, 실수 타입, `String`, `Region`, `Block`은 LTIR과 같은 built-in이다. tag 합은 번호를 매긴 정수다.

/ 타입 문법: LIPIR의 타입은 이것뿐이다.

  - 정수, 실수, built-in, `!`(돌아오지 않는 계산), 타입 매개변수, 선언한 타입 이름
  - tag, 레코드 `(A, B)`, 합 `A | B`
  - 셀 `mu l. T`: 셀 안에서 `l`은 셀 자신이다.
  - 키 레코드 `{ k: T }`: operation bundle과 evidence 레코드. 기대보다 키가 많아도 된다.
  - cap `cap C[A]`: cap의 operation을 슬롯으로 가진 명목 레코드. 그 operation을 모두 가진 키 레코드는 cap 자리에 설 수 있다.
  - 함수 `fn! E (P…) -> R`(`E`는 evidence 레코드의 타입, `!`는 abort할 수 있음)와 `forall T. …`
  - 경계 `boundary V`와 구멍 `hole V`: `catch`가 abort로 받는 값, `fill`이 쓰는 값의 타입이다.

  capture 집합은 투영할 때 지운다. 계산 타입은 그것이 돌려주는 값의 타입, thunk는 매개변수 없는 함수, handler는 경계와 required evidence 셀을 받아 cap 레코드를 돌려주는 함수가 된다. 이름 붙은 타입과 셀은 펼쳐서 비교하고, 비교 중인 쌍은 성립한다고 가정해 재귀 타입도 유한한 단계에 비교한다. tag 리터럴은 LTIR처럼 범위가 맞는 정수 타입과 `String`에도 속한다.

/ 레코드: 튜플은 필드를 차례로 담은 레코드다. 필드는 위치로 읽는다: `r.0`.

/ 합: 튜플 합과 `mu`는 variant의 합으로 남는다. 값은 `new Cons(x, xs)`처럼 variant를 적어 만들고, `switch`로 variant를 가려 필드를 읽는다(제어 흐름 항목). variant 정보를 지우지 않으므로 최적화가 "이 값은 이 생성자로 만들었다"를 볼 수 있다.

/ 셀: `mu` 값과 환경은 힙 셀이다. 셀은 LTIR이 정한 `Alloc`으로 만든다: `new[T] v in a`, 환경이 있는 클로저 `f{x} in a`. `Alloc`을 적지 않은 셀은 런타임의 `Alloc`으로 만든다. 셀 필드는 그 셀을 유일하게 소유한 동안에만 쓸 수 있다: 막 만든 셀, 재사용 token으로 얻은 셀, 구멍(TRMC 항목). 다른 셀 쓰기는 없다.

/ 프레임 셀: `with`가 handler를 설치하며 만드는 것은 LTIR(`== 런타임 표현`의 handler·abort 경계)처럼 그 `with`의 프레임에 둔다. 요구 evidence 셀, clause를 cap 슬롯의 꼴로 바꾸는 함수 값의 환경, 설치한 cap이 그것이다. 프레임 셀은 `local`을 붙여 만든다: `new[T] v local`, `f{x} local`, `{ k: f } local`. 프레임 셀도 다른 셀처럼 세지만, 마지막 drop은 내용만 놓고 메모리는 돌려주지 않는다. 재사용 token도 가져가지 않는다. locality상 설치한 capability는 그 `with`를 벗어나지 않고 프레임 셀은 설치한 cap으로만 닿으므로, 프레임 셀도 `with`를 벗어나지 않는다. 검사기는 프레임 셀을 `catch` 본문 안에서만 만드는지 확인한다.

  투영은 `with`에 바로 적힌 handler 식을 그 `catch` 본문 안에 펼친다: clause를 묶고, 경계와 요구 evidence 셀을 잡은 슬롯 함수와 cap을 프레임 셀로 만든다. handler 값을 함수가 돌려주는 등 handler 식이 바로 적히지 않으면, handler 값(경계와 요구 셀을 받아 cap 레코드를 돌려주는 함수)을 불러 받은 cap을 쓴다. 이때 cap은 힙에 만든다.

  미정: 바로 적히지 않은 handler도 LTIR처럼 할당 없이 설치하는 방법(cap이 경계와 요구 셀을 슬롯 함수 대신 자기 환경에 담기).

/ 함수 값: 함수 값은 `(코드, 환경)` 쌍이다. 직접 호출은 `call f(…)`, 함수 값 호출은 `call_ref c(…)`로 쓴다.

/ evidence: LTIR의 handler와 bundle은 operation마다 함수 값을 담은 레코드가 된다. capability를 요구하는 함수는 evidence 레코드를 첫 인자로 받고, `perform`은 그 레코드의 슬롯을 `call_ref`로 부르는 것이 된다.

== 제어 흐름

/ 구조: 제어 흐름은 WebAssembly처럼 구조적이다. goto는 없다.

  - `if c { … } else { … }`
  - `switch v { case Cons(x, xs) => …, case Nil => … }`: variant를 가리고 필드를 변수에 묶는다. LTIR의 중첩 패턴은 `switch`의 중첩으로 펼친다.
  - `block L { … }`, `loop L { … }`, `break L`, `continue L`: 라벨 있는 블록과 루프. LTIR의 join point는 매개변수를 대입한 뒤 `break`하는 블록이 된다.
  - `return v`, `tailcall f(…)`(WebAssembly의 `return_call`).

/ abort: LTIR의 `with` 경계는 `catch L { … } on v => …` 블록이 된다. abort할 수 있는 호출은 `call!`로 적고, `abort L v`는 경계 `L`로 값 `v`를 들고 나간다. 나가는 길에 있는 프레임의 소비 의무는 LTIR `:20`대로 drop한다. 의무는 LIPIR에 적는다: `call! f(…) owing x, y`는 abort가 가장 안쪽 `catch`나 함수 밖으로 나갈 때 `x`, `y`를 drop하고, `catch L owing z { … }`는 다른 경계로 가는 abort가 지나갈 때 본문 밖의 `z`를 drop한다. reuse token은 나가는 길에 타겟이 놓는다. 백엔드가 구현을 정한다: JS는 abort를 반환값으로 나르고 `call!` 뒤에서 확인하며, C도 abort를 반환값으로 나른다: abort할 수 있는 함수는 결과와 함께 abort한 경계의 포인터를 돌려주고, `call!` 뒤에서 그 포인터를 확인한다. 어느 백엔드도 abort를 전역, 모듈 수준, 스레드 로컬의 가변 상태에 두지 않는다. C와 JS가 공통으로 가진 예외가 없으므로 abort만은 추상 연산으로 둔다.

/ 꼬리 호출: 모든 꼬리 호출은 스택을 쌓지 않는다. `tailcall`은 C에서 `musttail`이다(C 백엔드 항목의 조건과 미정). JS에는 일반 꼬리 호출이 없으므로 JS 백엔드가 이렇게 바꾼다:

  - 직접 호출: 서로 꼬리 호출하는 함수들(호출 그래프의 강한 연결 요소)을 함수 하나로 합치고, 어느 함수를 실행할지를 변수로 두어 루프 안에서 `switch`한다. 자기 꼬리 호출은 그 특수한 경우다.
  - 함수 값 호출(`call_ref`): trampoline으로 한다. 꼬리 자리에서 부르는 대신 다음에 부를 함수 값과 인자를 돌려주고, 바깥의 루프가 그것을 이어 부른다.

  trampoline의 비용은 쓰는 곳만 낸다. 프로그램에 꼬리 자리의 `call_ref`가 없으면 trampoline은 없다. 있으면 모든 `call_ref`를 루프로 감싸고, 직접 호출은 trampoline 값을 돌려줄 수 있는 함수(꼬리 자리에서 `call_ref`를 하거나, 그런 함수를 꼬리 호출하는 함수)를 부를 때만 감싼다. 내보낸 함수가 trampoline 값을 돌려줄 수 있으면 감싼 함수를 내보낸다.

  `catch` 본문 안에는 꼬리 호출이 없다. abort를 잡으려면 그 프레임이 남아 있어야 하기 때문이다. 투영은 거기서 `return f(…)`를 쓰고, 검사기는 `catch` 본문 안의 `tailcall`을 거부한다.

== 투영 (LTIR → LIPIR)

/ 대응: LTIR의 각 구성은 이렇게 내린다.

  - `let x = e in b` → `let x = …;` 뒤에 `b`의 문장
  - `match` → `switch`, join → 라벨 블록, jump → 매개변수 대입과 `break`
  - `roll` → 셀을 만드는 `new`, `unroll` → `switch`의 필드 읽기
  - thunk와 클로저 → 환경 셀과 최상위 함수, `force`와 호출 → `call_ref`
  - handler 식 → evidence 레코드, `with` → evidence를 만든 뒤 `catch` 블록, `perform` → `call_ref`
  - `dup`, `drop` → 같은 이름의 문장

== 최적화 (LIPIR → LIPIR)

/ TCO: LTIR join/jump로 표현할 수 있으므로 LTIR → LTIR 변환으로 한다. 결과를 이름을 바꾸거나 튜플로 풀었다 다시 묶어서 돌려주기만 하는 문맥은 몇 겹이 이어져도 꼬리 위치다. 투영이 join을 라벨 블록과 루프로 내리므로 LIPIR에서는 루프가 된다. 함수의 매개변수는 join의 매개변수가 되고, 함수는 새 이름의 매개변수로 join에 들어간다. join은 값만 받으므로 계산 매개변수는 join의 매개변수가 되지 않고, 본문이 함수의 것을 그대로 부른다. 그래서 계산 매개변수를 받은 그대로 넘기는 자기 꼬리 호출만 jump가 된다. capture를 적지 않은 매개변수가 쥔 것은 join 밖의 그 매개변수 이름 `p`다. 자기 꼬리 호출이 그보다 많이 쥔 값을 넘기면(셀을 더한 `mut` 매개변수처럼), join은 함수 안에 있으므로 그 join 매개변수를 자기 꼬리 호출들이 넘기는 집합까지 넓힌다: 각 매개변수는 `{p}`와, 그 자리에 넘긴 인자의 capture 집합을 같은 치환으로 넓힌 것의 합집합이 될 때까지 넓힌다. join 본문은 함수 본문 그대로다: 본문의 타입이 적은 매개변수 이름은 join 매개변수를 가리키므로 함께 넓어진다. 함수가 보지 못하는 capture(호출 scope)가 섞이면 넓히지 않고 호출로 둔다.

/ TRMC: 생성자 인자 자리의 재귀 호출 `new Cons(f(x), map(rest, f))`을 루프로 바꾼다(Koka의 constructor context). 셀을 필드 하나가 비어 있는 채로 만들고(구멍), 앞 반복의 구멍에 이번 셀을 채운 뒤 다음 반복으로 간다: #raw("let c = new Cons(f(x), _) at hole; fill prev with c; prev = hole")의 꼴이다. 구멍은 한 번만 채우고, 채우기 전에는 셀을 읽지 않는다.

  산술 문맥도 다룬다: #raw("len(rest) + 1")처럼 재귀 호출 뒤에 결합법칙이 성립하는 연산이 남으면, 그 연산을 누산기로 옮겨 루프로 만든다. 정수 연산은 overflow에서 trap하므로, 순서를 바꿔도 결과와 trap 여부가 같은 경우에만 바꾼다.

  미정: 구멍의 문법과 타입, 누산기로 옮길 수 있는 연산을 정하는 방법.

/ 재사용: Perceus의 재사용 분석을 C 백엔드에서 LIPIR로 옮긴다. `let t = drop_reuse x`는 `x`가 유일하면 그 셀을 token으로 남기고, `let v = unroll x reuse t`는 셀을 풀어 내용을 `v`에 담으면서 같은 일을 한다. `new Cons(…) reusing t`는 token이 있으면 그 셀에 쓴다. GC 타겟은 token을 무시해도 된다.

  token은 셀을 놓은 문장 뒤, 같은 경로에서 처음 만드는 같은 모양의 셀이 가져간다. 모양은 셀이 담을 수 있는 variant마다 tag인지, 필드 몇 개의 레코드인지다. 모양이 같아도 크기는 필드의 타입에 따라 다를 수 있으므로, 크기를 비교해 token을 쓸지는 타겟이 정한다. `switch`는 case마다 따로 가져가고, `catch`는 본문만 가져간다. 루프 본문은 여러 번 돌 수 있으므로 바깥의 token을 가져가지 않는다. 가져간 곳이 없는 token은 만들지 않는다.

/ 정적 연결: 백엔드는 프로그램 전체를 보므로, 호출이 넘기는 것 가운데 실행 전에 이미 정해진 것을 안다. 정해진 것은 넘기지 않고 callee의 사본에 적는다. 정해진 것은 세 가지다.

  - 타입 변수가 없는 타입 인자
  - 플랫폼이 주는 cap: C에서는 `main`이 요구하는 cap 전부(런타임의 cap과 프로그램에 함께 링크한 extern), JS에서는 모듈의 런타임이 넣는 cap과 패키지의 extern. `main`이 만드는 함수 값에 담겨 `main`이 인자로 받는 cap도 evidence의 cap과 같은 요구이고, 같은 키로 찾는다
  - `with`가 설치하는 cap 가운데, 그 자리에 적힌 handler의 절이 아무것도 캡처하지 않고(경계를 캡처하는 `abort`도 없다), handler가 요구하는 cap도 모두 정해진 것

  LIPIR은 플랫폼의 cap을 `platform.C`로 적는다. 정해진 cap의 operation을 부르는 `call_ref`는 직접 호출이 된다: 설치한 cap이면 절의 사본을, 플랫폼의 cap이면 플랫폼의 함수를 부른다. 설치한 cap만 쓰던 셀은 만들지 않는다. 사본은 정해진 것의 조합마다 하나이고, evidence 레코드와 매개변수에서 정해진 것을 뺀 꼴을 가진다. `with` 둘이 같은 절과 같은 요구로 설치한 cap은 같은 cap이다. 서로를 요구하는 cap들은 한 cap에서 시작해 만나는 차례로 번호를 매긴 글로 견준다.

  뜻은 바뀌지 않는다. capability passing에서 cap은 평범한 인자이고, 사본은 그 인자에 값을 대입한 함수이기 때문이다. 정해지지 않은 cap은 지금처럼 넘긴다: 지역 변수나 경계를 캡처하는 절, 값으로 넘긴 handler와 함수 값이 받는 evidence, 이름 있는 요구(인자다), JS에서 호스트가 `main`을 시작하며 주는 cap과 `.with(…)`로 주는 handler. 함수 값이 부르는 코드도 그 값이 환경에 담은 cap이 정해졌으면 그 cap의 사본이다.

  호스트가 부르는 함수는 자기 꼴을 지키고 사본을 부르기만 한다. 끝없이 자라는 타입 인자(`f[T]`가 부르는 `f[(T, T)]`)나 끝없이 겹쳐 설치하는 handler는 사본도 끝없이 요구한다. 그래서 타입 인자의 깊이나 handler의 겹이 12를 넘는 호출은 사본을 만들지 않고 실행할 때 넘긴다.

/ abort하는 호출: 함수의 타입은 받은 cap이 abort할 수 있으면 `!`다. 정적 연결 뒤에는 직접 호출이 부르는 함수를 알므로, 호출 그래프에서 `abort`에 닿을 수 있는 함수만 abort할 수 있다. 플랫폼의 operation은 스스로 abort하지 않고, 정해지지 않은 cap을 받거나 abort할 수 있는 절을 받을 때만 그렇다. 닿지 않는 호출은 `call!`이 아니라 `call`이고, 아무 abort도 오지 않는 `catch`는 프레임 셀을 두지 않았으면 본문만 남는다. 값으로 쓰는 함수와 호스트가 부르는 함수는 타입에 적힌 꼴을 지킨다.

/ 읽기만 하는 값: 참조 계수를 세는 타겟에서는 정적 연결 뒤에, 읽으려고만 센 참조를 지운다. LTIR에서 `dup`한 이름은 같은 값을 가리키므로, `let y = dup { x }`로 얻은 `y`를 읽기만 하다가 `drop y`하면 처음부터 `x`를 읽은 것과 같다. 그 사이에 `x`가 값을 붙들고 있으면 `dup`과 `drop`은 짝으로 지워진다.

  - 함수: 매개변수를 읽기만 하는 함수 `T ⊸ A`는 받은 값을 그대로 돌려주는 `T ⊸ A ⊗ T` 뒤에 `drop`을 이은 것이다. 그 `drop`을 부르는 쪽에 적는다. `f(x)`는 `f(read x); drop x`가 되고, `f`는 그 매개변수를 세지 않는다. 그러면 부르는 쪽의 `dup x; f(read x); drop x`에서도 짝이 지워진다. 읽는 자리의 인자는 매개변수와 타입이 같은 변수이고, 다른 식이면 먼저 변수에 담는다. `call!`은 그 변수를 `owing`에 더한다.
  - 값의 부분: `switch read x`와 `let (…) = read x`는 `x`를 가져가지 않고 부분에 이름만 붙인다. 부분은 `x`가 붙들고 있으므로, 가져가거나 `x`보다 오래 쓰는 부분만 `dup`한다. 부분의 이름이 부분에서 바꾼 값(상위 타입의 값)이면 이렇게 읽지 않는다. 부분의 `dup`에도 같은 규칙을 쓴다.
  - 어느 매개변수인가: 모든 매개변수가 읽기만 한다고 두고 시작해, 본문의 한 경로라도 그 값을 가져가면 그 매개변수를 빼고 부르는 함수들을 다시 본다. 남는 것은 서로를 뒷받침하는 가장 큰 집합이라, 서로 부르는 함수도 읽기만 할 수 있다. 부분을 `dup`하는 함수의 매개변수도 뺀다. 부르는 쪽이 값을 붙들고 있으면 그 부분이 유일하지 않아, 제자리에 쓰던 일(재사용, `Layout.replace`)이 복사가 되기 때문이다.
  - 꼬리 호출: 뒤에 `drop`을 적을 자리가 없으므로, 꼬리 호출로는 자기를 부른 쪽이 붙들고 있는 값만 읽는 자리에 넘긴다. 다른 값을 넘기는 꼬리 호출은 꼬리 호출만 따라 자기에게 돌아올 수 없을 때 일반 호출로 바꾼다. 그런 호출은 스택에 프레임을 하나 더할 뿐이다. 돌아올 수 있으면 꼬리 호출로 두고, 그 값을 받는 매개변수를 뺀다. 그래서 끝없이 도는 꼬리 호출은 스택을 쌓지 않는다.
  - 늘 가져가는 함수: 호스트가 부르는 함수, 값으로 쓰는 함수, 타입 매개변수가 남은 함수는 타입이 말하는 대로 값을 가져간다. 플랫폼의 operation은 `Layout.load`와 `Layout.room`이 `Region`을 읽기만 한다. cap, evidence, 함수 값은 이 규칙으로 다루지 않는다.

  지우는 것은 LIPIR의 `dup`과 `drop`뿐이다. LTIR의 검사는 소비 의무를 LTIR의 `dup`과 `drop`으로 보므로 이 규칙과 상관없고, 언어에는 값을 읽기만 한다는 표기가 없다. 값을 버리는 때는 늦어질 수 있다. callee가 마지막으로 읽고 버리던 값을 부르는 쪽이 호출 뒤에 버리기 때문이다. 지금은 셀의 `Block`을 돌려주는 때만 달라지고 LTIR은 그때를 정하지 않는다. 버리는 일에 뜻이 있는 타입이 생기면 그 타입의 값은 이 규칙에서 뺀다.

/ 같은 함수: 코드가 같은 함수는 하나로 합친다. 변수 이름만 다르고, 부르는 함수끼리도 서로 같은 함수면 코드가 같다(서로 부르는 함수들은 함께 견준다). 투영은 impl이 필요한 자리마다 그 절을 함수로 올리므로 연결하기 전에 합쳐 사본의 수를 줄이고, 서로 다른 cap으로 만든 사본이 같은 코드가 되기도 하므로 연결한 뒤에 다시 합친다. 호스트가 부르는 함수는 제 이름으로 남는다.

/ 인라이닝: LTIR에서 할 수 있는 만큼 LTIR → LTIR 변환으로 한다.

== 백엔드

/ C: LIPIR 함수 하나가 C 함수 하나다. 값의 표현, 셀 헤더, 참조 계수, value witness는 LTIR `== 런타임 표현`을 따른다: 정수와 tag는 C 정수, 실수는 `float`과 `double`, 레코드는 struct, 합은 판별자를 앞에 둔 tagged union이고, 넘길 때는 64 bit 워드로 나눈다. 셀, `String`, `Region`, 함수 값, 키 레코드, cap은 셀 포인터다. 타입 매개변수가 든 타입의 값은 witness가 크기를 정한 바이트다.

  - C 함수의 인자는 차례로 자기 함수 값(`self`), evidence 레코드, 함수 값이 묶지 않은 타입 매개변수의 witness, 결과가 바이트이면 그것을 쓸 자리, 인자다. 함수 값은 환경 셀 뒤에 코드 포인터를 둔다. 함수 값이 고정한 타입 인자의 witness는 환경에 담는다. 같은 LIPIR 함수 타입이라도 C 꼴(바이트인지 C 값인지)이 다른 자리로 함수 값을 넘기면 꼴을 바꾸는 adapter로 감싼다. 정적 함수 값의 adapter도 정적이다.
  - C 함수의 인자는 모두 스칼라다. struct와 union은 부르는 쪽이 `uint64_t` 워드로 나눠 넘기고, 불린 쪽이 처음에 다시 맞춘다. 값으로 넘긴 struct는 부른 쪽의 메모리에 있다: x86-64는 인자 자리에 펼치고, AArch64와 Windows는 프레임에 둔 사본의 주소를 넘긴다. 꼬리 호출은 그 메모리를 놓거나 덮어쓴 뒤에 callee를 실행하므로 `musttail`과 함께 쓸 수 없다. 워드의 수는 포인터가 64 bit일 때의 크기로 정하고, 남는 워드는 0이다.
  - 값을 상위 타입 자리에 넘기는 일과 C 꼴을 바꾸는 일은 따로다. 꼴은 같은 타입 안에서만 바꾼다: C 값은 그 자리의 주소가 바이트이고, 바이트는 그 타입으로 읽는다. 하위 타입의 바이트는 상위 타입의 바이트가 아니므로(합의 한 갈래는 합보다 작다), 먼저 제 타입으로 읽은 값에서 상위 타입의 값을 새로 만든다. 제네릭 타입의 합과 레코드는 witness가 정한 자리에 쓴다.
  - cap은 operation을 키 이름 순의 슬롯에 담은 struct다. 슬롯의 C 꼴은 cap 선언의 타입 매개변수로 정하고, 거기에 담는 함수 값의 adapter는 그 instance의 타입 인자로 operand와 결과의 타입을 안다. evidence 레코드는 요구마다 cap 포인터를 담은 struct다.
  - abort할 수 있는 함수만 C 꼴이 바뀐다. 결과가 C 값이면 `{ value, aborted }` struct(`LumoReturn_T`)를, 결과가 바이트이면 경계 포인터만 돌려준다. `aborted`가 NULL이면 정상 반환이다. LIPIR 함수가 `aborts`이거나 `abort` 문이나 `call!`을 담을 때 abort할 수 있다. 함수 값의 C 꼴은 그 함수 타입이 abort할 수 있을 때만 abort할 수 있는 꼴이다: 타입이 `aborts`이거나, `boundary` 매개변수를 받거나, evidence나 cap 매개변수가 abort할 수 있는 cap을 가리킬 때다. cap은 operation 하나가 `aborts`이거나, operation의 evidence가 abort할 수 있는 cap을 가리키면 abort할 수 있다. 선언을 모르는 cap과 타입 변수인 evidence는 abort할 수 있다고 본다. `fn!` operation의 절은 `fn`으로 적었어도 `with`로 abort할 수 있으므로 abort하는 타입으로 묶는다. abort하지 않는 함수 값을 abort하는 자리로 넘기면 꼴을 바꾸는 adapter로 감싼다. abort하는 함수 값을 abort하지 않는 자리로 넘기는 adapter는 abort가 닿으면 trap한다. abort할 수 없는 함수는 본래 꼴을 지킨다.
  - 플랫폼의 cap은 정적 셀이고, 그 operation은 이름 있는 C 함수다. 정적 연결이 정한 호출은 그 함수를 바로 부른다. 프로그램에 함께 링크한 extern의 operation도 같다.
  - C 꼴을 가진 값의 `dup`과 `drop`은 그 값이 담은 포인터마다 참조 계수를 그 자리에서 올리고 내린다. 합은 tag로 가려 센다. 마지막 `drop`만 런타임을 부른다. witness의 dup과 drop은 바이트로 다루는 값에만 부른다. `Layout[T]`의 operation도 `T`마다 따로 만들어, `T`의 C 꼴로 읽고 쓰고 센다.
  - `catch`는 라벨 붙은 블록이다. abort는 경계에 값을 적고 경계 포인터를 프레임 지역 변수에 담아 가장 안쪽 `catch`의 라벨로 가거나, 그 포인터를 돌려주며 함수에서 나간다. `call!` 뒤에서 돌려받은 포인터가 NULL이 아니면 `owing`의 값을 drop하고 같은 길로 abort를 잇는다. `catch`는 받은 포인터를 자기 경계와 비교해 같으면 `on v`로 가고, 다르면 바깥으로 잇는다. abort할 수 없는 함수에서 바깥으로 잇는 길에는 abort가 닿지 않으므로, 닿으면 프로그램을 trap한다.
  - 프레임 셀의 메모리는 C 함수 첫머리에 잡는다. 그래서 그것을 만든 블록이 끝나도 살아 있다.
  - 재사용 token은 셀 `Block`의 길이가 C 상수로 같을 때만 새 셀이 가져간다. 아니면 그 자리에서 해제한다.
  - 함수 타입 매개변수는 빌린다(`Binder.borrowed`). 함수는 나가는 길마다 그것을 drop한다.
  - `tailcall`은 callee의 C 원형이 자기 원형과 같고(struct는 워드의 수만 같으면 된다), 바이트로 받는 인자가 없고, 넘기는 것이 이 프레임에 살지 않고, `owing`이 없을 때 `musttail`이다. 아니면 일반 호출 뒤 반환한다. 미정: 원형이 다른 함수끼리, 특히 함수 값끼리 서로 꼬리 호출할 때 스택을 쌓지 않는 방법. 지금은 JS 백엔드만 그 경우를 보장한다.

/ JS: enum과 struct의 값은 선언한 모양의 class 객체다. field가 있는 variant는 `{ 이름: { field: 값 } }`이고(#raw("{ rect: { w: 1, h: 2 } }")), 이름 없는 field는 자리 번호 `"0"`, `"1"`이 키다(#raw("{ some: { 0: 1 } }")). field 없는 variant는 `{ 이름: {} }`이며 모든 곳이 객체 하나를 같이 쓴다. 판별값을 적은 enum(`=`)의 값만 그 원시값(정수, `false`·`true`, 문자열)이다. 그래서 core `Bool`은 JS `false`·`true`다. struct는 field의 객체이고(#raw("{ x: 1, y: 2 }")), field 없는 struct는 `{}`다. `priv` field의 키는 `$` 뒤에 이름을 둔다. enum마다 class 하나와 그것을 상속하는 variant class를 둔다. variant는 객체의 키로 가르고, 객체가 같은지로 가르지 않는다. 그래서 같은 모양의 평범한 객체도 그 값이다. 타입이 `#Enum.variant` 꼴의 tag를 앞에 둔 레코드일 때만 이렇게 하고, 그 밖의 레코드(튜플, `()`, 손으로 쓴 `ok` 같은 tag를 앞에 둔 것)는 배열이다. 루프는 라벨 루프, abort는 반환값이다. `[$ltir_abort, 경계, 값]` 배열을 돌려주고, `call!` 뒤에서 이 배열인지 확인해 가장 안쪽 `catch`의 라벨로 가거나 그대로 돌려준다. `catch`는 `try` 없는 라벨 블록이다. 내보낸 함수와 `main`은 abort를 호스트에 던진다. `dup`, `drop`, 재사용 token은 버린다.

/ JS 내보내기: Lumo 모듈의 출력은 루트 모듈이 선언한 fn을 선언한 이름으로 내보낸다(#raw("area")). 타입 impl의 fn은 타입 이름의 객체에 담는다(#raw("Point.sum(p)")). 그중 첫 인자가 `Self`이고 `mut`이 아닌 fn은 그 타입 값의 메서드이기도 하다(#raw("p.sum()")). 같은 이름의 field가 있으면 field가 이긴다. handler가 필요한 메서드는 #raw("v.get.with({ … }).run(0)")이다. 원시값 enum에는 메서드가 없다. 메서드가 있는 타입의 값, 또는 그 값을 담는 값을 host가 넘기면 모듈의 class 객체로 복사한다. 그래서 돌려받은 값에는 늘 메서드가 있고, 모듈이 만든 값은 generic 타입이 아니면 복사하지 않는다. `.d.mts`는 host가 적는 타입(`PointData`)과 돌려받는 타입(`Point`)을 따로 둔다. core와 다른 모듈의 fn은 내보내지 않는다. 호스트는 값 매개변수만 선언 순서대로 넘긴다. 런타임이 넣는 cap(`Alloc`, `Trap`, 정수 산술, `Layout[T]` 등)은 모듈이 채운다: 타입 매개변수의 `Layout[T]`는 배열이다. 그 밖의 cap은 `.with`에 프로그램이 적는 이름(`Log`, `Raise[Missing]`, 이름 있는 effect는 그 이름)으로 넘기고, 돌려받은 `run`을 부른다: #raw("area.with({ Log: { log: m => … } }).run(shape)"). handler의 operation은 인자만 받고 그 객체가 `this`다. 결과가 `()`인 operation의 반환값은 버리고, `!`인 operation이 반환하면 오류를 던진다. 경계를 넘는 함수 값(매개변수, 결과, operation의 인자와 결과)은 감싸서, JavaScript에는 evidence 없이 인자만 받는 함수이고 `box fn`은 그 함수 자체다. `mut` 매개변수가 있는 fn은 결과와 바뀐 값의 튜플을 돌려준다. `.d.mts`는 내보낸 시그니처가 닿는 타입을 선언한 이름의 `export type`으로 적고, 값 매개변수, 타입 매개변수, operation의 매개변수도 프로그램이 적은 이름으로 적는다. handler의 타입은 cap의 이름이다(`Log`, `Raise<Missing>`). 루트 모듈이 아닌 선언 둘이 이름이 같거나 루트 선언과 겹치면 그 선언은 모듈 경로를 붙인 이름(`core_vec_Vec`)을 가진다. `priv` field는 타입에 적지 않고, 그 자리에 `unique symbol` 속성을 두어 모듈 밖에서 그 타입의 값을 적을 수 없게 한다. `main`은 지금처럼 evidence thunk를 받는 진입점이고, 손으로 쓴 LTIR·LMIR은 모든 함수를 LIPIR 모양 그대로 내보낸다. host cap을 묶는 build는 `main`만 내보낸다.

/ JS 출력: JS 백엔드는 세 가지를 낸다. 대상 `ts`는 타입을 단 TypeScript다. `js`는 같은 코드에서 타입만 뺀 JavaScript다. `js:dts`는 그 JavaScript와, 내보낸 함수의 선언을 담은 `.d.mts`다. 세 출력은 한 emitter에서 나온다: 타입 주석을 쓸지만 다르고, 코드는 바이트 하나 다르지 않다. TypeScript 출력은 타입만 지우면 실행되는 문법만 쓴다(`enum`, `namespace`, 매개변수 속성 없음). 그래서 Node는 `ts` 출력을 그대로 실행한다. `.d.mts`는 `tsc` 없이 같은 타입 번역으로 만든다. 내보낸 것마다 `export declare`와, 그 시그니처가 닿는 타입 별칭을 적는다.

  LIPIR 타입은 이렇게 옮긴다. 범위가 ±(2#super[53] − 1) 안인 정수 타입은 `number`, 그 밖의 정수 타입은 `bigint`다. 실수 타입은 `number`이고, `f32`의 값은 `f32`에 있는 수뿐이다. tag는 JS 항목의 값의 리터럴 타입, enum의 레코드는 JS 항목의 객체 타입, 그 밖의 레코드는 튜플, union은 `|`다. 셀은 담은 값의 타입이고, 자기 이름을 묶는 셀은 재귀 `type` 별칭이 된다. operation bundle과 cap은 키를 속성으로 가진 객체 타입이다. evidence 레코드는 요구를 키 이름 순으로 담은 튜플이다. 함수 타입은 환경, evidence thunk, 매개변수를 차례로 받는 함수 타입이다. `forall`은 제네릭, never는 `never`, 경계는 `symbol`이다. 구멍은 그 셀과 번호의 튜플이다. trampoline 값을 돌려줄 수 있는 함수의 결과는 그 값과의 union이다. abort할 수 있는 함수의 결과는 abort 튜플(`readonly [typeof $ltir_abort, symbol, unknown]`)과의 union이다. `Region`, `Block` 같은 built-in은 JS 런타임이 정한 타입이다. 정수와 실수 타입은 수 tag의 합이므로(LTIR 문서), 수 tag와 같은 수의 값은 같은 값이다. JS 백엔드는 C 백엔드와 같은 합 타입만 받는다: 대안이 모두 tag이거나, 대안마다 tag 판별값이 서로 다른 합이다. 정수 타입이나 타입 변수를 대안으로 가진 합(`i32 | i64`, `i32 | A`)은 런타임에 대안을 가를 수 없으므로 표현을 정하지 않은 오류다. 그래서 받는 타입 안에서 값마다 JS 표현은 하나다: 정수 타입 자리의 수 tag는 그 정수 타입의 값이고, `#Enum.variant` 꼴이 아닌 그 밖의 tag는 수 tag라도 문자열이다. 타입 사이의 변환은 값을 타입 없이 읽고(문자열 수 tag, `number`, `bigint`는 모두 그 수다) 대상 타입의 표현으로 다시 쓰는 것이다. 따라서 대상 타입에 타입 변수가 없는 변환은 그 앞에 적용된 변환을 모두 덮는다. 꼬리 호출은 이렇게 변환한다. 서로 부르는 함수 묶음 안에서는 결과 타입이 서로의 subtype이므로 변환이 필요 없다. 묶음의 진입점에서 한 번만 변환한다. trampoline은 아직 적용하지 않은 변환을 바깥 것부터 쌓고, 타입 변수 없는 변환을 쌓은 뒤로는 더 깊은 변환을 버린다. 그리고 사슬이 끝날 때 안쪽 것부터 적용한다. 루프와 trampoline은 변환 때문에 끊기지 않는다.

  플랫폼의 cap은 모듈의 상수다. 런타임이 넣는 cap과 패키지의 extern은 모듈이 한 번 만들고, `Layout[T]`는 T가 바이트인지, `number`인지, `bigint`인지, 그 밖의 값인지에 따라 넷뿐이다. 호스트가 `main`에 주는 cap은 상수가 아니라 `main`의 인자다. 호스트는 `main`을 다른 cap으로 여러 번, 하나가 끝나기 전에도 다시 부를 수 있고, 받은 함수 값을 `main`이 끝난 뒤에 부를 수도 있다. 그 cap은 다른 인자처럼 넘기고 함수 값이 환경에 담으므로, 저마다 제 `main`이 받은 cap을 쓴다.

  evidence 레코드의 키(`Compare[usize]`, `Layout[...]` 같은 요구 이름)는 컴파일할 때만 쓰고 출력에 남기지 않는다. 기대보다 키가 많은 evidence 레코드를 넘기면 C 백엔드처럼 기대하는 튜플을 슬롯마다 다시 채운다. 이름은 host가 cap을 이름으로 넣는 진입점과 내보내는 `main`의 선언에만 남는다.

  타입 검사를 건너뛰는 자리는 넷뿐이고, 각각 불변식이 받친다. 구멍이 있는 셀의 빈 칸(`$ltir_empty`): 채우기 전에는 읽지 않는다. 호스트와 런타임이 준 cap: cap의 시그니처를 따른다. catch가 받은 값(`$ltir_caught`): catch마다 새 경계를 만들므로 그 경계로 abort한 값은 catch의 타입이다. 호출자에게 넘기는 abort(`as never`): `$ltir_aborted`로 확인한 튜플이거나 `fn!` 호출의 결과이므로 함수의 결과 타입 `R | $ltir_Abort`에 든다.

/ WebAssembly: 기준으로 삼은 표현력 안에 있으므로, 타겟을 더할 때 LIPIR을 거의 그대로 WasmGC로 옮긴다.

== 검사

/ 검사기: LIPIR은 자체 검사기를 가진다: 타입, 라벨의 범위, 셀 쓰기의 유일성(셀 항목), 구멍을 한 번만 채움. LTIR처럼 투영이나 최적화가 만든 LIPIR이 검사를 통과하지 못하면 Internal Compiler Error다.

/ 사람용 표현: 디버깅을 위해 `.lipir` 텍스트 표현과 출력기를 둔다. 배포하지 않으므로 파서는 두지 않는다.

/ 증명: 투영과 최적화가 LTIR의 실행 의미를 보존한다는 증명은 LIPIR을 구현한 뒤에 한다(#link("https://github.com/RanolP/Lumo/issues/46")[이슈 46]).
