= LTIR 설계

== 형식

/ 바이트코드: LTIR는 바이트코드다.

  일단 바이트코드 형태로 저장하지 않는다.
/ 사람용 표현: 사람을 위한 표현이 있다. LISP 형식은 쓰지 않는다.

  문법은 표현 절과 타입 절의 표기를 따른다.

== 기반 계산

/ 계산: LTIR은 Perceus의 Linear Lambda Calculus를 기반으로 한다.
/ 타입 시스템: System F omega with Iso-recursive types를 채택한다.
/ dup/drop: LTIR의 모든 선형 값은 정확히 한 번 소비되며, 한 이름에 둘 이상의 소비 의무가 생기지 않도록 dup은 복사본을 새 SSA 이름에 바인딩한다.

  표기: `let y = dup { x }`, `drop x`
/ SSA 이름: 값 이름은 범위 안에서 다시 바인딩할 수 없다. 서로 다른 형제 범위(예: `match`의 두 branch)에서는 같은 이름을 다시 쓸 수 있다.
/ 고유 이름: LTIR 프로그램이 묶는 선언 이름과 타입 매개변수는 프로그램 전체에서 하나뿐이다. 프런트엔드는 lowering할 때 이 이름을 모두 새로 짓고(alpha-renaming), 소스에 적힌 이름은 메타데이터로만 남긴다. 그래서 사용자가 지은 `enum T`가 core의 `Option[T]`의 타입 매개변수를 가리지 않는다.

  - 선언은 모듈 경로와 이름을 길이와 함께 이어 `_L`로 시작한다. 루트 모듈도 같다: 모듈 `m`의 `T`는 `_L1m1T`다.
  - 타입 매개변수는 `_V0`, `_V1`…로 짓는다. 번호는 선언마다 0부터 센다. 선언 이름이 `_L`로 시작하므로 타입 변수와 겹치지 않고, 한 선언을 고쳐도 다른 선언의 이름은 바뀌지 않는다.
  - 값 이름은 지금처럼 `%N`이다. capture 집합이 값을 가리킬 때도 그 이름을 적는다: #raw("at {%0}").

  타입 검사, 대입, 코드 생성은 고유 이름만 본다. 메타데이터는 진단, 사람용 표현, 그리고 host에게 보이는 선언(JS의 `.d.mts`)만 본다. 사람용 표현은 묶는 자리에서 고유 이름 뒤에 원래 이름을 태그로 붙인다: #raw("fn _L1m1f`f`[_V0`T`] …"). 선언의 값 매개변수도 같다: #raw("(%0`shape`: Shape)"). cap operation의 타입은 매개변수의 원래 이름을 타입 앞의 태그로 가진다: #raw("fn (`at`: usize) -> return ()"). 이 태그는 이름을 묶지 않는다. 그래서 `at`처럼 LTIR의 키워드인 이름도 담는다. 쓰는 자리에는 고유 이름만 적는다. 태그가 없으면 원래 이름은 고유 이름과 같다. 진입점은 루트 모듈의 `main`이다: 호스트가 루트 모듈 경로를 넘기고, 모듈 `m`이면 진입점은 `_L1m4main`이다. 모듈이 lowering하지 않고 손으로 쓴 LTIR은 `main`이 진입점이다. C 백엔드의 extern 함수는 루트 모듈의 cap이면 원래 이름으로(`lumo_extern_Clock_now`), 다른 모듈의 cap이면 LTIR 이름으로 짓는다.
/ abort: effectful call, `perform`, `force`가 abort하면 그 지점에 남아 있는 모든 소비 의무의 값을 drop한 뒤 abort를 바깥으로 전파한다.

  abort는 builtin cap `Abort[R]`이다(Koka의 `exn`과 같은 방식). cap 선언은 operation마다 그 handler 절이 `Abort`를 받는지 operation 타입을 `fn`과 `fn!`로 나눠 적어 밝힌다. 받는 operation을 perform하는 계산은 돌아오지 않을 수 있고, 이는 effect 집합을 따라 전파된다. `fn!` operation이 있는 cap의 capability 변수를 capture한 계산도 abort를 쓰는 계산이다. 표시가 없는 operation의 절은 abort할 수 없고, abort하는 operation도 perform할 수 없다. 예: 할당기의 free. 절도 함수 리터럴이므로 `fn`과 `fn!`로 나눠 쓴다. 절은 operation과 절이 모두 `fn!`일 때만 abort할 수 있다. `fn!` operation의 절을 `fn`으로 쓰면 그 절은 abort하지 않는다: `fn` ≤ `fn!`이므로 그 operation을 구현할 수 있고, 타입이 그것을 밝히므로 최적화기는 그 perform을 절의 본문으로 바꿀 수 있다.

  표시는 operation 타입을 `fn!`로 쓴다: #raw("cap Exc { `raise`: fn! (String) -> return ! }"). `Abort`는 effect 집합에 적지 않는다. `fn!`로 쓴 절은 `with`가 주는 `Abort[R]`을 받는다. 계산이 돌아오지 않을 수 있는지는 그 effect 집합에 든 cap의 선언에서 정해진다. abort할 수 있는 함수 타입은 `fn!`, thunk 타입은 `thunk!`로 쓴다. abort할 수 있는 함수는 선언도 `fn! name …`으로 쓴다. handler와 bundle 타입에는 abort 표시를 붙이지 않는다: handler가 abort하는지는 capture 집합과 cap 선언의 `fn!` operation에서, bundle은 멤버의 함수 타입에서 정해진다.

  미정: 이 규칙에 맞춰 operation의 abort(`perform`)와 handler 절 abort의 locality를 다룬 기존 문단을 정리하는 일.
/ effect: LTIR은 Call-by-Push-Value를 기반으로 Capability Passing Style의 Algebraic Effect를 지원한다.
/ continuation: #link("https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/compiling-without-continuations.pdf")[Compiling without Continuations]에서 제시한 Join Point 방식으로 continuation을 최적화한다.

== 값

/ tag: 2급 값, tag가 존재하며, 이는 기본적으로 런타임에 참조할 수 있는 값이 아니다.

  리터럴은 따로 두지 않는다. 수도 tag로, #raw("type Int = `1` | `2` | ...")처럼 tag의 합 타입으로 본다.

  문자열도 tag 하나로 본다. 예: #raw("`hello`")

  문자열 tag는 built-in `String`으로 넓혀진다. 그 값은 tag의 글자를 담은 정적 문자열이다. 타입 인자가 없는 tag는 같은 tag의 어떤 타입 인자 타입으로도 넓혀진다: #raw("`core#Option.none`")은 #raw("`core#Option.none`[u8]")에 대입할 수 있지만, 반대 방향은 안 된다. tag 값은 데이터를 담지 않기 때문이다. 타입 인자를 가진 두 tag는 tag와 타입 인자가 모두 같을 때만 서로 대입할 수 있다.

  `u64`, `i64` 같은 정수 타입은 built-in이다. 각 타입은 그 범위에 있는 수 tag의 합 타입이다. 수 tag는 10진 정수의 정규 철자로 된 tag다: 앞자리 0이 없고 `-0`이 아니다. 그래서 정수 하나에 수 tag는 하나다. #raw("`05`")는 수 tag가 아닌 보통 tag다. C 백엔드는 이 tag에 매칭해 `uint64_t`, `int64_t`처럼 C의 정수 타입으로 unlowering한다.

  built-in 정수 타입은 `uN`, `iN`(`N` ≥ 1)과 `usize`, `isize`이다(Lumo 문서의 정수 연산 절). C 백엔드는 폭 `N`을 담는 가장 작은 `uint8_t`…`uint64_t`(부호 있는 타입은 `int8_t`…`int64_t`)에 담고, 산술은 그 타입의 범위로 trap한다. 미정: 64비트보다 넓은 정수의 C 표현. 지금은 build 오류다.

  실수 타입 `f32`와 `f64`도 built-in이다(Lumo 문서의 실수 연산 절). 각 타입은 그 타입의 유한한 값을 적은 실수 tag의 합 타입이다. 실수 tag는 값을 `f64`로서 다시 읽히는 가장 짧은 십진수로 적은 것이고 늘 `.`이나 `e`가 있다: #raw("`0.5`"), #raw("`1.0`"), #raw("`-0.0`"), #raw("`1e16`"). `f64`는 `f32`의 값을 모두 담으므로 값 하나에 tag는 하나이고, 어느 타겟도 tag를 읽으면서 반올림하지 않는다. `f32`의 리터럴 `0.1`은 tag #raw("`0.10000000149011612`")이고, #raw("`0.1`")은 `f64`의 tag일 뿐 `f32`의 tag가 아니다. 리터럴을 반올림하는 것은 Lumo의 타입 검사다. 무한대와 NaN은 tag가 없는 값이고 연산으로만 생긴다. 정수 tag는 실수 tag가 아니다: #raw("`1`")은 정수 타입의, #raw("`1.0`")은 실수 타입의 tag다. `f32`는 `f64`의 하위 타입이 아니다: 표현이 다르므로 변환은 cap으로 한다.

  `usize`, `isize`의 크기는 LTIR에서 정하지 않는다. 그래서 LTIR 하나를 모든 타겟에서 쓸 수 있다. 크기는 타겟으로 내릴 때 타겟의 pointer width(32 또는 64)로 정한다. LTIR 타입 검사에서 `usize`, `isize`는 어떤 고정 크기 정수 타입과도 다른 타입이고, 자기 `Add` instance(`Add[usize, usize, usize]`)를 가진다. 수 tag 범위는 64비트 타겟의 범위(`u64`, `i64`와 같은 범위)를 따르고, 32비트 타겟으로 내릴 때 그 범위를 벗어나는 리터럴은 오류다. C 백엔드는 `size_t`, `ptrdiff_t`를 내보내고, 크기가 타겟과 맞는지 확인하는 `_Static_assert`(예: `SIZE_MAX == UINT32_MAX`)를 함께 내보낸다.

  판별값: `=`와 10진 정수(앞에 `-` 가능)로 끝나는 tag는 프로그램 밖에서 그 정수로 표현된다. 예: #raw("`core#Ordering.less=-1`")의 판별값은 -1이다. `#Enum.variant` 뒤에 `~`와 10진 정수가 오는 tag(#raw("`m#Kind.word~0`"))의 정수는 C 백엔드가 쓰는 번호일 뿐이며, 프로그램 밖의 값은 정하지 않는다. 아래 판별값의 규칙은 두 꼴에 같이 적용한다. 판별값은 타입 검사와 실행 의미에 영향을 주지 않는 철자 규칙이다. 판별값을 가진 tag가 든 합 타입은 판별값을 가진 tag만 담으며, 그 값들은 서로 다르고 `i32`에 들어가야 한다. 그래서 타겟은 이 합 타입을 그 정수로 표현할 수 있다. C 백엔드는 이런 tag를 판별값 그대로 `int`로 내린다. `=true`, `=false`나 `="red"`로 끝나는 tag는 Lumo의 문자열·`false`·`true` 판별값을 담으며, 지금은 다른 tag와 같게 다룬다.

  표기: #raw("`tag`") (표현 절의 값 표현) 타입 자리의 tag는 타입 인자를 가질 수 있다: #raw("`tag`[T1, T2]"). 값과 패턴의 tag는 타입 인자를 적지 않는다. tag의 타입 인자는 locality를 뺀 채로 비교하고 key를 만든다(:180).
/ 튜플: 1급 값으로 튜플이 있다. 튜플은 이름 없는 튜플이다.

  표기: `(a, b, ...)` (표현 절의 값 표현)

== 계산

/ 함수: 함수는 값이 아니라 계산이다. 함수는 타입 매개변수 목록, effect 집합, 값 매개변수와 계산 매개변수 목록, 반환하는 타입, 본문으로 구성된다.

  - 타입 매개변수 목록
  - effect 집합
  - 값 매개변수와 계산 매개변수 목록
  - 반환하는 타입
  - 본문

  함수는 값을 복사해 캡처하는 클로저일 수 있다.

  Effect는 함수 시그니처에 effect 집합으로 적는다. effect 집합의 cap 이름에 해당하는 capability는 암묵적으로 전파되므로 소스에 인자로 적지 않는다. 이름 있는 capability 매개변수는 부르는 자리에서 이름으로 넘긴다. 이름 없는 요구에도 부르는 자리와 perform 자리에서 capability 변수를 cap 이름으로 넘길 수 있다: #raw("perform add`trapping_add` {Trap: trap} (x, 1)"). 넘기지 않은 이름 없는 요구는 암묵적으로 전파된다. 한 자리에서 같은 요구를 두 번 넘기면 오류다. LTIR이 lowering할 때 capability를 0번 인자로 넘긴다. 런타임의 capability passing style은 그대로다.

  thunk와 handler는 만들 때 capability를 캡처한다. 지역 fn은 계산이다. `thunk` 바로 안에 있지 않은 지역 fn은 effect 집합을 요구로 가지고, fn 선언처럼 부를 때 capability를 이름으로 받는다. `thunk` 바로 안의 지역 fn은 thunk 규칙을 따른다.

  `thunk e`는 `e`가 쓰는 이름 있는 capability 변수를 캡처하고, 그 변수들을 capture 집합으로 가진다. `e` 안의 이름 없는 요구는 `R`의 이름 있는 매개변수로만 남길 수 있다.

/ capability 캡처: 만드는 자리에서 보이는 이름 있는 capability 변수를 쓰는 것은 클로저의 보통 값 캡처다. 이렇게 캡처하는 곳은 thunk 본문, `thunk` 바로 안의 지역 fn 본문, handler 절 셋이다. 캡처한 변수는 그 thunk나 handler의 capture 집합에 든다. 예: #raw("thunk { fn (x: i32): return i32 := perform add`trapping_add`(x, 1) }")은 `add`를 캡처하므로 capture 집합이 `{add}`다.

  요구는 fn 선언, 지역 fn, 계산 매개변수, cap operation, handler 절의 effect 집합에 적은 항목이다. perform과 암묵 slot의 cap 이름은 그 자리에 묶인 이름일 뿐이다. 요구 `{Out}`는 이름 `Out`을 묶는다. `with` 안에서도 #raw("perform Out`print`(…)")는 둘러싼 요구가 묶은 이름으로 하는 이름 있는 perform이다. 블록 바인딩은 cap 이름을 변수 이름으로 쓸 수 없으므로(`{Log: Log} = H`는 오류다) `with`의 handler는 바인딩 이름으로만 닿는다.

  `{Log}`는 `{Log: Log}`와 같다. `Raise[String]`의 이름은 적은 그대로 `Raise[String]`이다.

  cap 이름 변수는 요구 항목 `{Log}`가 묶는 이름 `Log`다. 요구 자리만 이 이름을 묶는다. 요구가 아닌 자리가 cap 이름을 변수 이름으로 쓰면 오류다.

  `{Exc}` 같은 요구를 가진 fn은 부르는 자리에서 그 slot을 채운다. cap 이름 `Exc`가 범위에 묶여 있으면 그 이름으로 채워지고, 아니면 부르는 쪽이 이름으로 적는다: `f {Exc: exc} ()`. `with` 안에서도 밖에서도 같다. 호출은 callee의 요구를 정확히 넘긴다. 요구에 든 cap의 이름이 범위에 묶여 있지 않은데 인자에도 없으면 오류이고, callee가 요구하지 않는 cap을 넘겨도 오류다. `work`의 요구가 `{Exc, Log}`이면 `work {Exc: exc, Log: log, Out: Out} ()`는 오류다. 이는 앞 문단의 "소스에 인자로 적지 않는다"에 대한 예외다.

  `fn main`의 요구는 runtime이 채운다. IO 같은 effect는 runtime이 제공한다.

  runtime이 주는 IO 같은 effect는 runtime이 cap으로 주입한다(예: std.fs의 `Fs`). 어떤 cap을 주는지는 stdlib이 정하며 stdlib은 unstable이다.

  `fn main`의 결과는 프로세스의 종료 코드다: `()`이면 0, `i32`이면 그 값이다. 플랫폼이 받는 범위 밖의 값은 플랫폼이 자른다(POSIX는 하위 8비트를 쓴다). 결과 타입이 둘 중 하나가 아니면 build가 실패한다. #raw("fn main (): return i32 := return 3")은 코드 3으로 끝난다. trap은 코드 101로 끝난다(Rust의 panic과 같다). 그래서 프로그램이 돌려준 작은 코드와 겹치지 않는다.

  함수는 다음과 같이 표기한다.

  ```
  fn [A, B, C] { eff… } (a: T, b: T2): Ty_C := e
  ```

  타입 매개변수는 `[]` 안에 쓰고, 그 뒤에 effect 집합, 값 매개변수, 반환 계산 타입을 차례로 쓴다.

  effect 집합의 단위는 cap 이름이다. cap 이름을 콤마로 나열한다: `fn f {Log, Exc} (x: T): return R := …`

  effect 집합 자리의 중괄호는 언제나 요구를 뜻한다.

  effect 집합에는 row 변수가 없다. effect 다형성은 두지 않는다.

  이름 있는 capability 매개변수는 cap 이름과 같은 `{}` 자리에 `이름: Cap`으로 적고, `이름:`으로 cap 이름과 구분한다: `fn traceableError {Exc, log: Log} (): …`

  부르는 자리에서는 이름 있는 capability를 이름으로 넘긴다: `traceableError { log: log } ()` 이름 붙은 capability 인자에는 capability 변수만 넘긴다.

  함수가 반환하는 계산 타입에는 capture 집합을 적을 수 있다: `fn mkFail {log: Log} (): handler[String] for Exc at {log} := …`

  빈 `[]`와 `{}`는 생략할 수 있다.

  반환 자리에는 계산 타입을 쓴다.

  최상위 함수의 이름은 `fn` 바로 뒤에 쓴다: `fn head [A] {…} (…)`

  최상위 함수 선언만 이름이 자동으로 범위에 들어간다. 따라서 최상위 함수끼리는 서로를 이름으로 부를 수 있어 상호 재귀가 된다. 지역 반복은 재귀 join point로 쓴다.
/ 함수 번들: 함수 번들도 계산이다.

  함수 번들은 다음 형식으로 적는다.

  ```
  bundle { {tag}: {함수표현} }
  ```

  항목은 콤마로 구분한다.

== 타입

/ 함수 타입: 함수 타입은 `fn (X, Y) -> Z`로 쓴다. abort할 수 있는 함수 타입은 `fn! (X, Y) -> Z`로 쓴다.

  반환 자리 `Z`는 계산 타입이다. 예: `fn (X, Y) -> return Z`

  타입 인자는 `forall X, Y, Z.`로 쓰고, `.`으로 함수 타입과 구분한다: `forall X, Y, Z. fn (X, Y) -> Z`

  함수 타입도 effect 집합을 가진다: `forall A. fn { eff… } (X) -> Z`
/ kind: 타입 인자의 kind는 기본적으로 `*`이며, 명시할 수 있다.

  다인자 kind는 `* -> * -> *`처럼 쓴다.
/ 재귀 타입: 재귀 타입은 타입 표현 `mu X. T`로 쓴다.

  `mu X.`와 `forall X.`의 `.` 뒤 범위는 오른쪽 끝까지 이어진다.

  `roll`/`unroll`로 `mu X. T`와 `T[X := mu X. T]` 사이를 오간다.
/ 타입 별칭: 타입은 `type X[A, B, C, ...] = T`로 별칭을 줄 수 있다.

  타입 매개변수는 fn과 같은 순서로 적는다: `type X[A] = T`. 별칭을 쓰는 자리에서도 같은 순서로 넘긴다: `X[Int]` 별칭은 투명하다: `type P[T] = i32`이면 `P[u8]`은 `i32`와 같은 타입이고, 같은 capability key를 가진다.
/ cap: capability는 최상위에서 `cap`으로 선언한다. 본문에는 번들 타입처럼 operation의 타입만 `tag: 타입`으로 적는다. cap은 operation을 하나 이상 가져야 한다. 그래서 handler가 제공하는 cap은 그 절에 나온 cap과 같고, handler 타입의 `for` 집합은 식에서 하나로 정해진다(:287).

  ```
  cap Log { `log`: fn (String) -> return () }
  cap Exc { `raise`: fn! (String) -> return ! }
  ```

  cap 선언의 operation 타입은 effect 집합을 가질 수 있다. 집합에는 구체 cap을 적는다. operation의 effect 집합은 perform하는 쪽이 댄다. `perform Ask`ask`()`는 그 effect들을 perform 자리에서 쓸 수 있어야 하고, 검사는 함수 호출처럼 정적으로 한다.

  ```
  cap Ask { `ask`: fn {Log} () -> return String }
  type Cb[A] = fn (A) -> return ()
  cap Each[Item] { `each`: fn (f: Cb[Item]) -> return () }
  ```

  cap 선언은 타입 매개변수를 받는다: #raw("cap Raise[E] { `raise`: fn! (E) -> return ! }")

  cap을 쓰는 자리마다 타입 인자를 적는다. effect 집합은 `{Raise[String]}`, handler 타입은 `for Raise[String]`, 이름 있는 capability 매개변수는 `e: Raise[String]`, perform은 #raw("perform Raise[String]`raise`(e)")로 쓴다. LTIR은 타입 인자를 추론하지 않으므로, 타입 인자를 빼면 타입 오류다.

  effect 집합의 단위는 cap 이름과 타입 인자의 조합이다. 타입 인자의 locality는 이 조합에 들지 않는다(:180): `PartialEq[List]`와 `PartialEq[List at {c}]`는 같은 effect다. 다만 capability로 요구를 채울 때는 채우는 쪽 타입 인자의 locality가 요구 쪽과 같거나 그보다 바깥이어야 한다. 절의 결과가 채우는 쪽 타입 인자로 타입이 정해지기 때문이다. `{Raise[String], Raise[Int]}`처럼 같은 cap을 다른 타입 인자로 함께 적을 수 있고, 둘은 다른 effect다.

  fn의 타입 매개변수는 cap 타입 인자로 쓸 수 있다: #raw("fn f [E] {Raise[E]} (e: E): return ! := perform Raise[E]`raise`(e)"). 타입 매개변수를 effect로 그대로 적는 `{E}`는 쓸 수 없다.

  cap을 쓰는 자리는 타입 검사 때 적힌 instance 그대로 해석한다. 적은 이름으로 둘러싼 요구가 받는다. 요구는 fn 선언 effect 집합의 항목이다. 타입 인자를 넣어도 받는 자리는 바뀌지 않는다. `{Raise[String], Raise[E]}`에서 `E`가 `String`이어도 #raw("perform Raise[String]`raise`(e)")는 `Raise[String]` 항목이 받고, #raw("perform Raise[E]`raise`(e)")는 `Raise[E]` 항목이 받는다.

  fn 선언의 effect 집합에는 `{Raise[E], Raise[F]}`, `{Raise[String], Raise[E]}`, `{Raise[String], Raise[Int]}`를 모두 적을 수 있다. `E`와 `F`에 같은 타입을 넣어도 된다.

  effect 집합은 key로 항목을 찾는다. 이름 있는 항목의 key는 그 이름이다. 이름 없는 항목의 key는 적힌 instance, 곧 cap 이름과 타입 인자다. 타입 인자는 alias를 펼치고 locality를 빼고 본다. fn 선언 effect 집합의 key는 적힌 그대로이고, 타입 인자를 넣어도 바뀌지 않는다(위).

  함수, thunk, handler 타입의 effect 집합에서는 타입 인자를 넣으면 이름 없는 항목의 key도 함께 바뀐다. #raw("forall A. fn {Raise[A]} (A) -> return ()")에 `String`을 넣은 타입은 #raw("fn {Raise[String]} (String) -> return ()")과 같다. 그래서 타입의 이름 없는 두 항목은 어느 타입 변수에 무엇을 넣어도 같아져서는 안 된다. 같아질 수 있으면 그 타입을 적은 자리에서 타입 오류다: #raw("forall A. fn {Raise[A], Raise[String]} (A) -> return ()")가 그렇고, `fn f [E]`가 매개변수 타입으로 적은 #raw("fn {Raise[E], Raise[String]} () -> return ()")도 그렇다. 그러면 타입 인자를 넣는 일은 늘 성공한다.

  RuntimeCapabilities: Lumo의 함수 값은 적지 않은 implicit 숫자 cap도 수행할 수 있다(Lumo 문서의 implicit cap 항목). LTIR은 그 요구를 effect 집합에 `RuntimeCapabilities`로 적는다: #raw("fn {RuntimeCapabilities, Alloc} (i32) -> return i32"). `RuntimeCapabilities`는 예약된 이름이고, 이름 없는 항목의 투명한 묶음이다. 묶음에는 모든 정수 타입과 float 타입에 대한 `IntAdd`, `IntSub`, `IntMul`, `IntDiv`, `IntRem`, `Compare`, 서로 다른 두 정수 타입의 `IntCast`, `FloatText`를 뺀 float 연산 cap, 그리고 `Trap`이 든다. 정수 타입의 폭에는 끝이 없으므로 묶음도 끝이 없다. 검사기는 묶음을 나열하지 않고 key로 찾는다. 묶음은 프로그램에 따라 달라지지 않으므로, 같은 소스는 어느 프로그램에 링크되어도 같은 LTIR이 된다. 타겟은 LIPIR로 투영할 때 프로그램이 수행하는 항목만 남긴다. `Alloc`은 `with`로 바꿀 수 있으므로 묶음에 들지 않고 따로 적는다.

  handler의 `for` 목록에는 같은 cap의 두 항목을 타입 인자가 끝내 다를 때만 함께 적는다. `{Raise[String], Raise[Int]}`는 된다. 타입 인자를 넣어 같은 instance가 될 수 있는 `{Raise[String], Raise[E]}`와 `{Raise[E], Raise[F]}`는 타입 오류다. 이런 두 항목은 이름 있는 capability로 넘긴다: #raw("fn swap [A] {a: State[A], b: State[A]} (): return () := let c = perform a`read`() in let d = perform b`read`() in …")

  Lumo 소스에서는 타입 인자를 생략할 수 있다. 생략한 타입 인자는 Lumo 층위에서 추론한다. LMIR과 LTIR에는 타입 인자를 모두 적는다.
/ 타겟이 정하는 타입: implicit cap(Lumo 문서의 cap 선언 항목)의 연관 타입은 타겟이 정한다. LTIR은 그 타입을 cap 이름과 연관 타입 이름으로 적는다: #raw("_A5Array3Vec[T]")는 `Array[T]`의 `Vec`이다. 이 타입은 안이 보이지 않는 새 타입이다: 같은 이름이고 타입 인자가 같을 때만 같고, 대입할 수 있는 것도 자기뿐이다. 그래서 같은 프로그램은 어느 타겟에서나 같은 LTIR이 되고, 타겟은 LIPIR로 투영할 때 처음 나온다.

  연관 타입은 cap의 타입 매개변수이므로(`Array[T, Vec]`), 프로그램은 타겟이 주는 cap 하나와 타입 하나를 받는 함수로 볼 수 있다: #raw("forall Vec. Array[T, Vec] => …"). implicit cap은 프로그램에 하나뿐이라 이 `forall`을 함수마다 두지 않고 프로그램 맨 앞에 한 번만 둔다.

/ 모듈: 각 모듈은 `import`를 받는 함수 하나만 노출한다. `import`는 다른 모듈이 내보낸 bundle을 `thunk`로 돌려준다.

  최상위 연결이 정적으로 정해지면 lowering은 `import`를 그 모듈의 심볼 참조로 직접 바꾼다. handler를 바꿔 끼우는 경우(예: 테스트의 mock)에만 간접 호출이 남는다.

  handler와 타입 인자가 정적으로 정해진 호출을 그 구현의 직접 호출로 바꾸는 일은 LIPIR의 정적 연결이 한다(lipir.typ 최적화). evidence 레코드와 `with`의 요구 evidence 셀은 투영한 뒤에야 보이고, 함수마다 필요한 사본을 만드는 일은 같은 식 가운데 하나를 고르는 일이 아니어서 e-graph에 맡기지 않는다. e-graph는 대상 언어마다 idiomatic한 출력을 만드는 데 쓴다. 이 e-graph는 slotted e-graph다: e-class가 자유 변수를 slot으로 받아, 변수 이름만 다른 식을 한 class로 공유한다. slot의 순열 대칭(`c[x,y] = c[y,x]`)은 기록하지 않는다: 그런 식은 다른 class로 남아 노드가 늘 뿐, 동치를 잘못 합치지는 않는다. e-graph는 대상 식 트리 층(JS라면 emitter가 만드는 JS 식 트리)에서 돌며, 같은 뜻의 여러 식 가운데 비용으로 하나를 골라야 하는 규칙을 맡는다. 비교해서 골라야 하는 최적화는 e-graph 규칙으로 쓰고, 손으로 쓴 pass로 두지 않는다.

  LMIR 층은 dup/drop을 넣기 전에 대상과 무관한 정규화를 한다. 정규화 규칙은 적용하면 늘 같거나 나은 식이 되어 고를 것이 없으므로, e-graph에 두지 않고 한 방향으로 정규형까지 적용한다. 규칙마다 이름이 있다. 정규화는 안쪽부터 한다: 자식을 먼저 정규화한 뒤 노드에 규칙을 적용하고, 결과가 바뀌면 그 결과를 다시 정규화한다. beta 축약의 치환은 정규화가 내려가며 지니는 환경으로 한다: 변수 자리에서 묶인 원자 값을 꺼내므로 본문을 다시 만들지 않는다. 인라인은 재귀하지 않는 fn만 펼치므로 정규화는 끝난다. 그래도 인라인으로 늘어나는 노드 수에는 함수마다 한도를 둔다. dup/drop과 재사용은 정규화된 프로그램에서 계산하므로, 규칙은 소유권을 따지지 않는다.

  `#[inline(always)]`를 붙인 fn의 직접 호출은 다른 규칙보다 먼저, 작은 함수 인라인 규칙만으로 노드 수와 반복 횟수의 한도 없이 모두 인라인한다. 그런 fn은 재귀하지 않으므로 이 과정은 끝난다. 그 fn이 아래 규칙의 인라인 조건(재귀, abort, 이름 있는 effect, 계산 타입 매개변수 등)에 걸리면 fn 선언에서, 호출 자리에서 인라인할 수 없으면(넘긴 capability를 바꿀 수 없거나 결과 타입이 locality를 가질 수 있는 경우) 그 호출에서 오류다. 값으로 넘겨 간접 호출하는 것은 인라인하지 않으며 오류도 아니다.

  LMIR 층 정규화 규칙은 수행하거나, abort하거나, 관측 가능하게 할당하는 계산을 복제하거나 지우지 않는다. LMIR은 CBPV이므로 마음대로 대입할 수 있는 것은 값뿐이다. 규칙은 다음과 같다.
  - beta 축약: `let x = return v in m`에서 `v`가 원자 값(변수, tag, 원자 값의 튜플)이면 `m`의 `x`를 `v`로 바꾼다. `x`를 쓰지 않으면 let을 지운다. 다만 `v`가 셀을 만드는 thunk를 담으면 지우지 않는다. 셀을 만드는지는 셀 할당 항목과 같은 기준으로 정한다: 지역 값이나 capability 변수를 하나라도 캡처하면 셀을 만든다. 적힌 이름으로 부르는 capability도 캡처다. `force (thunk m)`은 그 thunk가 셀을 만들지 않을 때 `m`이 된다. 그 자리에 쓴 fn을 바로 부르면(`(fn (p: T) := m)(v)`) `let p = return (v : T) in m`이 된다. fn이 타입 매개변수, 이름 있는 effect, abort를 가지면 하지 않는다.
  - let 병합: `let x = (let y = a in b) in c`는 `let y = a in let x = b in c`가 된다. `let x = m in return x`는 `m`이 된다.
  - 이미 아는 생성자의 match: 방금 만든 값(tag, 튜플)에 대한 match는 맞는 case의 본문이 되고, case의 패턴 변수는 값의 성분으로 let 바인딩된다.
  - 절 직접 호출: `with`에 그 자리에서 쓴 handler가 설치한 cap을 본문이 perform하면, perform을 그 절의 호출로 바꾼다. 절이 abort할 수 있거나, 그 `with`가 설치하는 cap을 요구하거나, 절의 매개변수 타입이 locality를 가질 수 있는 값(thunk, mu, handler나 그것을 담은 튜플·합)이면 하지 않는다. perform은 어떤 locality의 인자든 받지만 직접 호출은 매개변수 타입을 그대로 요구하기 때문이다. abort할 수 있는 절은 후속 작업으로 남긴다.
  - 쓰지 않는 handler 제거: `with`가 묶은 capability 변수를 본문도 다른 handler도 쓰지 않고, 본문이 그 handler의 cap을 적힌 이름으로 요구하지 않으면 그 handler 항목을 지운다. 다만 항목이 그 자리에 쓴 handler 식이고 셀을 만들지 않을 때만 지운다. 셀을 만드는지는 beta 축약과 같은 기준으로 정한다. 항목의 계산이 handler를 만들기 전에 perform하거나 함수를 부르면 그 계산을 지울 수 없다. 캡처가 있는 handler를 만들면 scope의 `Alloc`이 `allocate`를 부르고, 사용자가 정의한 `Alloc`은 그 호출을 관측한다. Alloc을 설치하는 handler도 지우지 않는다. 항목이 남지 않은 `with`는 본문이 된다.
  - 작은 함수 인라인: 본문이 작은 전역 fn이나 다른 fn을 그대로 부르는 fn의 호출은 그 본문이 된다. `#[inline]`이나 `#[inline(always)]`를 붙인 fn은 본문 크기와 관계없이, `#[inline(never)]`를 붙인 fn은 본문이 작아도 인라인하지 않는다. 인자는 let으로 묶고 타입 인자는 대입하고 넘긴 capability는 호출하는 쪽의 변수로 바꾼다. 호출 그래프의 SCC로 재귀를 판정해, 상호 재귀를 포함해 재귀하는 fn은 인라인하지 않는다. abort하는 fn, 이름 있는 effect를 받는 fn, 계산 타입 매개변수를 받는 fn도 인라인하지 않는다. capability를 넘긴 호출은 대입한 결과 타입이 locality를 가질 수 있으면 인라인하지 않는다. 넘긴 handler를 거친 perform은 handler의 locality로 돌아오지만 호출은 시그니처의 타입으로 돌아오기 때문이다. 이름 없는 capability를 적힌 이름으로 찾을 때는 타입 인자의 locality를 무시한다.

  `import`는 plain bundle이다.

  모듈 경로는 `import`의 operation 이름으로 적는다: #raw("import`sys.io`()"). 따라서 `import`의 타입은 #raw("{ `sys.io`: fn () -> return thunk IoBundle, … }")처럼 정해진다.

  모듈이 내보내는 타입은 `import`로 받지 않고, 모듈 경로를 붙인 전역 이름으로 가리킨다: `sys.io#IoError`

/ locality: locality는 mode 축 하나다(Lumo 설계의 mode). 계산과 thunk의 locality는 그것이 밖으로 나갈 수 없는 scope이며, 타입과 따로 추적한다. 아무 scope에도 묶이지 않은 것의 locality는 global이다. thunk도 capability도 힙 셀도 담지 않은 값(plain data: tag, 튜플, `!`, 그리고 그런 것만 담은 합 타입의 값)은 아무 scope에도 묶이지 않으므로 locality가 global이다. 그래서 plain data는 만든 scope 밖으로 반환할 수 있고, plain data를 묶은 변수는 thunk, 지역 fn, handler 절 안에서도 쓸 수 있다.

  capability 변수를 묶는 자리마다 scope가 열린다. scope를 여는 자리는 `with` 블록(블록의 바인딩), fn 호출(fn의 capability 매개변수, 호출마다 scope 하나), handler 절 호출(abort를 가진다)이다.

  locality가 scope `s`인 것은 `s` 밖으로 탈출할 수 없다. 탈출은 반환, 튜플에 담기, 재개 값으로 perform 자리에 넘기기다. `s` 안에서 thunk로 만들거나 그런 thunk를 튜플에 담는 것은 된다. 그 튜플의 locality도 `s`다.

  캡처한 계산의 locality는 캡처한 것들의 locality의 join이다. 한 지점에서 보이는 scope는 중첩 사슬을 이루므로, join은 그중 가장 안쪽 scope다.

  locality는 이 기본 규칙에 더해 계산 매개변수, join, handler의 abort에 추가 제약이 붙는다. 제약은 각 항목에 적는다.

  사용자가 적는 매개변수로는 scope를 받지 않는다.

  컴파일러가 scope마다 내부 id를 주고, 진단과 타입 출력은 이를 `@1`, `@2`, …로 보인다. 사용자는 scope id를 적지 않고, `at {c}`는 capability 변수로 scope를 가리킨다.
/ thunk: `thunk R`는 값이다. `R`은 계산 타입이다. 예: `thunk (fn {y: Yield} () -> return ())`. abort할 수 있는 thunk는 `thunk! return T`로 쓴다. `thunk!`는 `return T`에만 쓰고, 함수를 담은 thunk는 `thunk fn! …`로 쓴다.

  thunk 타입과, thunk에 든 함수·handler·번들 타입의 effect 집합에는 모든 항목을 `이름: Cap`으로 명시해 적는다. 짧은 형 `{Log}`는 적을 수 없다. 비면 `thunk R`로 쓴다. 요구 effect가 있는 handler와 이름 없는 요구를 가진 fn은 그 요구를 이름 있는 매개변수로 적을 때만 thunk로 만들 수 있다.

  thunk 타입에는 capture 집합을 적을 수 있다: `thunk R at {c}`

  thunk 본문은 `R`의 이름 있는 capability 매개변수와 capture 집합의 capability 변수만 쓸 수 있다.

  force하는 자리에서는 `R`의 이름 있는 capability 매개변수를 이름으로 넘긴다: `{force t} {y: h} ()`

  effect 집합이 E1인 함수 타입은 E1 ⊆ E2이면 effect 집합이 E2인 타입에 대입할 수 있다 (effect를 덜 쓰는 계산은 더 허용하는 자리에 넣을 수 있다). thunk와 thunk에 든 계산 타입의 이름 있는 capability 매개변수는 부분집합 대입을 쓰지 않고 집합이 같을 때만 대입한다.
/ 셀 할당: 힙 셀을 만드는 식은 셀을 받을 할당기를 요구한다. payload가 있는 값을 `roll`하는 것, 무엇이든 캡처하는 `thunk`, 무엇이든 캡처하는 handler 식이 셀을 만든다. 이 식은 core의 implicit cap `Alloc`을 요구하고 그 capability를 캡처하므로, 결과의 capture 집합에 `Alloc`이 든다: `roll`한 리스트는 #raw("List at {Alloc}")이다. 이름 없는 요구의 capability 변수 이름은 cap 이름이다(:75). 셀은 마지막 참조가 사라질 때 그 `Alloc`의 `free`로 해제되므로(Lumo 할당 항목), 값은 그 할당기의 scope 밖으로 나갈 수 없다. 캡처가 없는 thunk와 handler, payload 없는 tag의 `roll`은 할당하지 않으므로 요구도 캡처도 없다.

  런타임이 진입점에 넣는 `Alloc`은 가장 바깥 scope에 있으므로, 그것으로 만든 값은 어디로든 반환할 수 있다. 안쪽 `with`가 다른 `Alloc`(arena)을 설치하면 그 안에서 만든 셀은 그 `with` 밖으로 나가지 못한다.

  미정: 배열에 담은 값의 capture. 타겟이 정하는 타입의 값은 인자로 받은 값을 담을 수 있지만(`Array.push`), operation 타입은 결과가 그것을 쥔다고 적지 않는다. operation이 요구한 `Alloc`도 같다. 적는 법은 operation의 타입 매개변수와 함께 정한다. 그때까지 배열은 런타임이 진입점에 넣는 할당기로만 만든다.

/ capture 집합: `at {c, …}`는 thunk나 함수가 반환하는 계산 타입의 locality를 적는다. 집합에는 범위 안의 변수를 적는다. capability 변수는 그 scope를, 값 변수는 그 값이 쥔 것, 곧 그 값 타입의 capture 집합을 가리킨다. 변수가 여럿이면 가장 안쪽 scope다. cap 이름이 아니라 capability 변수를 적는다. 한 범위에서 값 이름과 capability 변수 이름은 겹칠 수 없으므로, 이름 하나는 변수 하나를 가리킨다.

  thunk 타입, thunk나 힙 셀을 담은 값 타입(튜플, 합 타입, 재귀 타입과 그 별칭), 함수가 반환하는 계산 타입에만 적는다: `thunk R at {c}`, `Vec at {a}`, `fn mkFail {log: Log} (): handler[String] for Exc at {log} := …`

  생략하면 추론한다. 지역 fn, handler 절에는 적지 않는다. 함수 매개변수 타입의 capture 집합에는 앞선 매개변수의 이름만 적는다.

  변수 `c`를 언급하는 타입은 `c`의 범위 밖에서 잘못된 타입이다.
/ 매개변수: capture를 적지 않은 값 매개변수나 thunk 매개변수 `p`는 아무 locality의 인자를 받고, 함수는 그것을 자기 호출 scope에 둔다. 함수 안에서 `p`가 쥔 것은 이름으로 `{p}`라 적는다. 뒤의 매개변수 타입과 결과 타입이 그것을 적을 수 있다: #raw("fn id (v: Vec): return Vec at {v}"). Rust의 lifetime 생략 규칙 1과 같다. 값 타입에 `at {}`를 적으면 아무것도 쥐지 않는다는 뜻이다. 계산 매개변수는 이름으로 가리킬 수 없다(계산 매개변수 항목).

  함수 타입도 매개변수에 이름을 붙이면 뒤의 타입이 그 이름을 적을 수 있다: #raw("fn (v: Vec) -> return Vec at {v}"). 이름은 그 함수 타입 안에서만 묶이므로, 이름만 다른 두 함수 타입은 같은 타입이다.

  호출하는 자리에서 매개변수 이름은 그 자리 인자가 쥔 것을 가리킨다. 호출하는 자리에는 따로 적지 않는다. capture를 적지 않은 매개변수는 인자가 쥔 것을 그대로 받는다. 이름을 적은 매개변수 타입과 결과 타입은 그 이름을 인자가 쥔 것으로 바꾼다. 예: #raw("fn agree (x: Vec, y: Vec at {x}): return Vec at {x}")의 `y`는 `x` 자리 인자가 쥔 것보다 더 쥘 수 없고, 결과는 그것을 쥔다.

  thunk 매개변수 `f`는 적어도 자기 자신만큼 산다: 함수 안에서 `f`가 쥔 것을 가장 좁게 적은 것이 `{f}`다. 아무것도 쥐지 않은 thunk도 `{f}`로 다루면 넉넉할 뿐 틀리지 않고, 호출하는 자리에서 `{f}`는 인자가 쥔 것으로 바뀌므로 잃는 것도 없다. 그래서 thunk 타입에는 아무것도 쥐지 않음을 따로 적는 표기가 없다. 어느 scope보다 오래 사는 자리(전역, 다른 스레드)가 생기면 그때 이 표기를 정한다.

  thunk의 locality는 캡처한 capability 변수의 scope다. 캡처한 계산의 locality도 같은 규칙으로 정해진다.

  scope의 이름은 capability 변수와 매개변수 이름만 지을 수 있다. 호출된 fn은 자기 capability 매개변수나 매개변수 이름으로 가리킬 수 없는 scope를 locality로 가진 thunk를 반환할 수 없다. `mkFail`은 자기 매개변수 `log`의 scope에서 새 handler를 만들므로 반환할 수 있다.

  locality는 scope 사슬의 위치로 비교한다. capture 집합으로 적은 locality는 그 집합의 가장 안쪽 scope다(:204). locality가 L1인 것은 L1이 L2와 같거나 L2보다 바깥 scope이면 locality가 L2인 자리에 대입할 수 있다. 같은 scope에 묶인 `a`와 `b`에 대해 `at {a}`와 `at {b}`는 같은 locality다. locality는 타입의 부분 타입 관계와 따로 비교한다(:180).

  함수 타입의 매개변수 자리에서는 대입 방향이 반대다. 매개변수 타입이 P2인 함수 타입은 P1을 P2에 대입할 수 있으면 매개변수 타입이 P1인 함수 타입에 대입할 수 있다 (더 넓게 받는 함수는 좁게 받는 자리에 넣을 수 있다). 매개변수 타입 전체에 이 규칙을 쓴다. 예를 들어 매개변수의 locality가 L2인 함수 타입은 L1이 L2와 같거나 L2보다 바깥이면 매개변수의 locality가 L1인 함수 타입에 대입할 수 있다.

  cap 선언의 operation 시그니처에서는 매개변수 타입에 이 규칙을 쓰지 않는다. 매개변수 타입이 서로 같을 때만 대입한다.

  capture를 적지 않은 매개변수는 아무 locality의 인자를 받아 호출 scope에 둔다(매개변수 항목). 그래서 그 자리에는 같은 자리 매개변수에도 capture를 적지 않은 함수 타입만 대입할 수 있다.
/ 계산 매개변수: 타입이 계산 타입인 매개변수(thunk가 아닌 것)는 계산 매개변수다.

  계산 매개변수의 locality는 그 fn 호출 한 번의 scope다. 받은 fn은 그것을 부를 수 있고, 탈출시킬 수 없다.

  계산 매개변수는 선형 값이 아니다. 몇 번을 불러도 소비가 아니고, 안 불러도 된다. 안쪽 함수의 계산 매개변수, match의 case와 안쪽 함수가 부르는 바깥 함수의 계산 매개변수도 같다.

  계산 매개변수의 타입은 effect 집합을 가질 수 있고, 그 자리가 요구 자리다. 인자 계산은 그 타입에 맞는지 인자를 적은 자리에서 검사한다. 계산 매개변수의 타입에는 capture 집합을 적지 않는다.

  예: `fn map [A, B] (xs: List[A], f: fn (A) -> return B): return List[B] := …`

  저장하거나 반환할 계산은 thunk로 받는다.
/ return: `return Ty_V`는 값 `Ty_V`를 반환하는 계산의 타입이다. `return x`의 타입이다.
/ never: `!`는 원소가 없는 값 타입이다(형식화의 `bot_v`). `!`인 값은 모든 값 타입 자리에 대입할 수 있다. `return !`는 돌아오지 않는 계산의 타입이다.

  계산 타입 자리의 `!`(형식화의 `bot_c`)는 모든 계산 타입의 부분 타입이다. `!` 값이 있는 자리는 실행에 닿지 않으므로, `!` 값을 쓰는 계산은 계산 타입 `!`를 가진다: `x: !`이면 `force x: !`, `thunk (force x): thunk !`이고, `!` 값에 하는 `perform`과, capability 인자 가운데 `!` 값이 있고 나머지가 capability인 최상위 함수 호출도 `!`다. 계산 `!`는 `return !`의 부분 타입이지만 같지 않다: `return !`는 실행되어 돌아오지 않고, 계산 `!`는 실행에 닿지 않는다. 계산 `!`는 돌려주는 값이 없어 아무 scope에도 묶이지 않으므로, plain data처럼(:180) locality가 global이다.
/ 합 타입: 합 타입은 untagged union으로 다룬다.

  Lumo, LMIR는 튜플의 0번 원소를 암묵적으로 tag로 삼아 tagged union을 만드는 데에 쓴다.

  표기: `T1 | T2`

  tag 하나는 그 tag만 가지는 타입이기도 하다. 예: #raw("(`nil`)") Lumo struct와 enum의 variant tag는 그 타입의 타입 인자를 모두 가진다. struct는 variant가 하나인 enum이다. 예: #raw("type Of[T] = `a#Of.Of`[T]")(#raw("struct Of[T]")). 그래서 `Of[u8]`과 `Of[i32]`는 다른 타입이고 capability key도 다르다. 타입 인자가 본문에 나오지 않아도 그렇다.

  예:

  ````
  type List[A] = mu X. (`nil`) | (`cons`, A, X)
  ````

== 표현

표현은 계산 표현과 값 표현으로 나뉜다.

/ 계산 표현: 계산 표현으로는 match가 있다.

  - match: match 구문은 tuple destructuring이며 exact match of tag 혹은 capture of name만 가능하다. nested match도 가능하다. 전수 검사를 한다. \
    정수 타입의 값에는 그 타입의 값을 십진수로 적은 tag를 case로 둘 수 있다. 그 case는 값 하나만 맡으므로 타입을 덮지 않고, capture하는 case가 따로 있어야 한다. 예: `x match { case `0` => M, case rest => N }`. \
    match의 결과 타입은 case 결과 타입의 상한이다. 발산하지 않는 첫 case가 결과 타입을 정하고, 뒤의 case는 그 타입에 들거나 그 타입을 포함해야 한다. 포함하면 결과 타입이 그 case의 타입으로 넓어진다. 서로 다른 variant를 돌려주는 두 case는, match에 기대 타입이 있고 둘 다 그 타입에 들면 결과 타입이 기대 타입이 된다. 예: `(`some`, o)`를 돌려주는 case 뒤에 `O = `none` | (`some`, `a`)`를 돌려주는 case가 오면 결과 타입은 `O`다. \
    표기 예:

    ```
    x match { case ( `sum`, yx ) => ..., }
    ```

    전체 캡처는 없고 원소 캡처만 있다. 튜플 패턴은 위치로 맞추며, 원소 캡처는 이름 하나 `yx`로 쓴다. \
    match는 대상 `x`를 소비한다. `x`에 flow typing은 하지 않는다.
  - 함수 App: `f(x, y)`
  - 함수 TyApp: `f[A, B]`
  - BundleApp: #raw("a`tag`") \
    번들에서 tag로 함수를 뽑는다. 괄호 없이 붙여 써서 #raw("mod`add`(x, y)")처럼 쓸 수 있다. 대상과 tag 사이에 공백을 두지 않는다. \
    대상은 번들 계산이다. `thunk`에 든 번들은 먼저 `force`한다: #raw("{force eff}`name`()")
  - force: `force x`
  - return: `return x`
  - perform: #raw("perform Log`log`(args)") \
    capability의 operation을 부른다. operation은 handler 경계 밖으로 abort할 수 있으므로, capability의 operation은 암묵이든 이름 있든 언제나 `perform`으로 부른다. \
    #raw("perform Log`log`(e)")는 범위에 묶인 이름 `Log`의 operation을 부른다. cap 이름은 요구만 묶으므로 둘러싼 요구의 `Log`를 쓴다. `with` 안에서도 같다. \
    #raw("perform log`log`(e)")는 이름 있는 capability `log`의 operation을 부른다. 그 인스턴스에 고정되고, 부르는 자리에서는 아무것도 요구하지 않는다. \
    perform의 인자는 아무 locality든 받는다. 절의 매개변수는 인자의 locality를 모른 채 받으므로, 절은 인자를 abort 값으로 내보낼 수 없다. 재개 값으로는 돌려줄 수 있다. 그래서 perform의 결과는 인자들의 locality에 놓이고, capability 변수로 부르면 handler가 쥔 것의 locality와 join한다. `with`가 묶은 변수는 그 handler 타입의 capture 집합이고, fn의 capability 매개변수는 handler를 모르므로 그 변수의 scope다. \
    절은 자기 `Alloc`으로 만든 셀도 돌려줄 수 있다. handler가 `{Alloc}`을 요구하면 handler가 쥔 것에 `with` 자리의 `Alloc`이 들고, operation이 `{Alloc}`을 요구하면 perform 자리의 `Alloc`과 join한다. `with`가 묶은 변수를 fn 호출에 요구 대신 넘기면 그 호출의 결과도 그 handler가 쥔 것의 locality와 join한다. 호출된 fn이 그 변수로 perform한 결과를 돌려줄 수 있기 때문이다. 결과가 plain data이면 global이다(:180). \
    보통 함수와 plain 번들(#raw("{ `op`: … }"), #raw("mod`add`(x, y)"))은 `perform` 없이 부르고, abort할 수 없다.
  - join: `j = join (x: A) := b` \
    `with` 블록의 바인딩으로 join point를 선언한다. `j`는 `jump`로만 쓴다. `b` 안에서 `jump j(…)`로 자기 자신을 부를 수 있다(재귀 join point = 루프). \
    join은 locality 규칙에 더해 thunk로 만들 수 없고 fn 경계를 넘을 수 없다. \
    join 본문은 `with` 바깥에 묶인 선형 값을 `dup`으로 복사해 쓸 수는 있지만 소비할 수는 없다. 소비하는 값은 매개변수로 받는다.
  - jump: `jump j(v)` \
    `j`의 꼬리 위치에서만 쓸 수 있고, 돌아오지 않으므로 어떤 타입도 가질 수 있다. \
    `j`의 꼬리 위치는 `j`를 묶은 `with`를 기준으로 정한다. 그 `with`의 본문과 같은 블록의 join 본문은 `j`의 꼬리 위치이고, 꼬리 위치인 `let x = c in b`의 `b`, `match`의 case 본문, 안쪽 `with`의 본문과 join 본문도 `j`의 꼬리 위치다. `let`의 값 `c`, 호출의 대상과 인자, thunk와 fn의 본문, handler 절, BundleApp의 대상, handler 바인딩의 식은 꼬리 위치가 아니다. 그래서 `j`를 묶은 `with` 자신은 꼬리 위치가 아니어도 된다(예: `let y = with { j = join … } in … in b`). \
    jump는 `j`를 묶은 `with`와 jump 사이의 안쪽 `with`를 빠져나갈 수 있다. 이때 그 `with`들이 설치한 handler와 소비 의무는 abort처럼 drop한다(축약 규칙의 jump).
  - handler: `handler[R] { Cap { {tag}: {함수표현}, ... }, ... }` \
    handler 식 하나가 cap 여럿을 구현한다. 식에는 `{…}`도 `for …`도 적는 자리가 없다. 예: #raw("handler[String] { Exc { `raise`: fn! (e: String): return String := abort e }, Log { `log`: fn {Out} (m: String): return () := … } }")의 타입은 `handler[String] {Out} for Exc, Log`이다. \
    handler의 타입은 `handler[R] {E} for Cap, …`이고 식에서 유도한다. `for` 뒤는 제공하는 cap으로 블록에 적은 cap 이름이다. `for` 뒤는 집합이다. 순서는 뜻이 없고 같은 cap을 두 번 적을 수 없다. `for Exc, Log`와 `for Log, Exc`는 같은 타입이다. `{E}`는 handler가 요구하는 effect로, 절 fn들의 effect 집합에서 그 operation의 effect 집합이 덮는 cap을 뺀 나머지의 합집합이다. 비면 다른 빈 effect 집합처럼 생략한다. capture 집합은 절이 쓰는 이름 있는 capability 변수로 정해지고, 타입에는 ` at {log}`로 덧붙일 수 있다. \
    handler는 구현하는 cap의 연산을 모두 구현해야 한다. 각 연산은 절 하나로만 구현한다. 같은 cap의 같은 연산에 절이 둘이면 오류다. \
    handler는 계산이다. 함수의 반환 자리에 `handler[R] {E} for Cap, …` 계산 타입을 쓸 수 있다. 예: `fn ok_or [R] (...): handler[R] for Cap := handler[R] { Cap { ... } }` \
    handler 절의 함수가 `return v`로 끝나면 들어온 capability 요청을 `v`로 재개한다. \
    handler 절 본문에서 `abort v`를 쓰면 그 handler의 경계 전체가 `v`로 끝난다. handler가 구현한 cap은 모두 이 경계를 함께 쓴다. `v`의 타입은 `R`이고, `abort v`의 타입은 `return !`이다. \
    handler의 abort 경계는 그 handler를 구조 분해한 `with` 블록이다. abort의 locality는 handler 절 호출 scope이고, abort는 그 `with` 식 전체를 끝낸다. 다른 곳에서 만든 handler(`mkFail`)도 같다. \
    handler 절 안의 지역 fn이나 thunk도 abort할 수 있다. abort를 쓰는 계산의 locality는 그 절 호출 scope이므로 절 밖으로 나갈 수 없고, 재개 값으로 perform 자리에 넘기는 것도 탈출이다. \
    handler는 `with` 블록의 구조 분해로만 쓴다. 함수 인자로 handler를 넘기지 않는다. 함수와 번들은 계산 매개변수로 넘긴다. 정상 반환을 `R`로 바꾸는 return 절은 두지 않는다. \
    handler 절은 보통 fn이다. 절 본문은 자기 effect 집합의 cap만 암묵 호출로 perform할 수 있고, 둘러싼 범위에서 캡처한 이름 있는 capability를 쓸 수 있으며, abort할 수 있다. 절 fn의 타입은 cap 선언의 operation 타입과 매개변수와 결과가 맞아야 한다. 절 fn의 effect 집합은 operation의 effect 집합과 handler 자신의 요구 effect의 합집합에서 고른 부분집합이면 된다. 같을 필요는 없다. 절 본문에서 operation의 effect 집합에 든 cap의 암묵 perform은 perform 자리의 handler(perform하는 쪽이 넘긴 것)에 닿고, handler의 요구에만 든 cap은 `with`를 쓴 자리의 요구가 묶은 이름으로 닿는다. operation의 effect 집합에 든 cap은 절 fn 자신의 매개변수이고 그 이름을 가린다. 정적으로 정해진다. 만드는 자리의 capability를 쓰려면 절에서 이름 있는 capability를 쓴다. 이는 클로저의 보통 값 캡처다.
  - with: `with { {exc: Exc, log: Log} = H, j = join (x: A) := … } in e` \
    `with`는 scope를 열고 블록의 바인딩을 그 scope에 둔다. 블록 바인딩을 두는 식은 `with` 하나뿐이다. \
    join 바인딩은 서로 재귀할 수 있다. handler 바인딩의 식은 블록에서 자기보다 앞에 적은 handler 바인딩이 묶은 capability만 쓸 수 있다. \
    블록의 handler는 구조 분해 할당 `{exc: Exc, log: Log} = H`로만 묶는다. `h = H`는 오류다. \
    구조 분해는 `H`의 `for` 목록의 cap을 모두 적어야 한다. 계산이 선형이라 `H`가 소비되므로 cap을 버릴 수 없기 때문이다. \
    블록의 handler는 언제나 이름이 있고, 쓰는 쪽이 이름으로 고른다. \
    `H : handler[R] {E} for C`이면 `e : return R`이고, `with` 식의 타입도 `return R`이다. `e`의 범위는 오른쪽 끝까지 이어진다. `e`의 결과 타입 `R`이 handler의 `R`과 같아야 한다. \
    `H`의 요구 `E`는 구조 분해하는 자리에서 fn 호출의 slot처럼 채운다. 범위에 묶인 이름으로 채우고, 정적으로 정해진다. operation의 effect 집합에도 든 cap은 절 fn 자신의 매개변수가 그 이름을 가린다. \
    `{exc: Exc, log: Log} = H`는 cap마다 이름 하나를 붙인다. `e`에서는 그 이름을 이름 있는 capability로 쓴다: #raw("perform exc`raise`(…)") \
    `with` 식 전체가 경계다. `H`의 절에서 `abort v`를 쓰면 `with` 식 전체가 `v`로 끝난다. \
    한 블록의 handler는 `R`이 모두 같아야 하고, 그 `R`이 `with` 식의 `R`이다. handler 여럿은 한 블록에 두거나 `with { … } in with { … } in e`처럼 중첩한다. 각 `with`는 자기 `R`을 가진다. \
    예:

    ```
    cap Log { `log`: fn (String) -> return () }
    cap Exc { `raise`: fn! (String) -> return ! }

    fn traceableError {log: Log} (): handler[String] for Exc at {log} :=
      handler[String] {
        Exc { `raise`: fn! (e: String): return String := let _ = perform log`log`(e) in abort e }
      }

    fn check {Exc} (s: String): return () := perform Exc`raise`(s)

    fn work {Exc, Log} (): return () := let _ = perform Log`log`(`start`) in check(`boom`)

    fn run (): return String :=
      with {
        {log: Log} = handler[String] {
          Log { `log`: fn (m: String): return () := return () }
        },
        {exc: Exc} = traceableError { log: log } ()
      } in
      let _ = work {Exc: exc, Log: log} () in return `ok`
    ```

  - let: `let x = e in b` \
    결과를 버리고 순차 실행할 때는 `let _ = e in b`로 쓴다.
/ 값 표현: 값 표현으로는 tag가 있다.

  - tag: #raw("`tag`") \
    tag가 escape를 필요로 할 경우 반복해 적어 우회한다: #raw("``it can include single ` here``") 구분자가 backtick 두 개 이상이고 안쪽 양 끝이 모두 공백이면, 양 끝 공백 하나씩은 채움이라 tag에 들지 않는다. 그래서 backtick으로 시작하거나 끝나는 tag도 쓸 수 있다: #raw("`` `a` ``")는 #raw("`a`")를 담은 tag다.
  - 튜플: `(a, b, ...)` \
    괄호는 언제나 튜플이다. `()`와 `(a)`도 튜플이다. 괄호로 묶은 표현은 없다. \
    튜플 타입의 원소에는 그 원소가 담는 field의 이름을 태그로 붙일 수 있다: #raw("(`m#Point.Point`, `x`: i32, `y`: i32)"). 이름은 타입의 같음과 값 표현에 영향을 주지 않는다. Lumo lowering은 이름 있는 field를 가진 variant에 붙인다. `priv` field를 담는 원소 앞에는 `priv`를 적는다: #raw("(`m#Meters.Meters`, priv i64)"). 이 표시도 타입의 같음과 값 표현에 영향을 주지 않는다.
  - thunk: `thunk x`
  - roll: `roll x` \
    roll할 타입은 타입 단언으로 지정한다.
  - unroll: `unroll x`
  - 타입 단언: `x : Ty` \
    `:`는 우선순위가 가장 낮아 식 전체에 걸린다. 일부에만 걸려면 묶음으로 `{ x : Ty }`처럼 묶는다.
/ 묶음: 묶음은 `{ e }`로 쓰며 식 하나만 담는다.

  순차 실행은 묶음이 아니라 `let _ = e in b`로 쓴다.

== 실행 의미

/ 범위: 실행 의미는 small-step 축약 `c ⟶ c'`으로 정한다. 대상은 타입 검사를 통과하고, 암묵 capability를 모두 이름으로 채운 식이다(`:61`의 lowering 뒤 형태).

  타입, 타입 인자, capture 집합, 타입 단언은 실행에 영향이 없으므로 지운다. `f[A]`는 `f`와 같다.

  이 절에서 dup/drop은 값을 바꾸지 않는다. `let y = dup { x } in b`는 `b[y := x]`로 축약하고, `drop v`는 `return ()`로 축약한다. 참조 계수는 런타임 표현 절이 정한다.
/ 실행 중 값: 실행 중 값은 tag, 값의 튜플, `thunk c`, `roll v`, capability 값 `cap ℓ.a`이다. `ℓ`은 `with` 블록이 실행될 때 새로 만드는 경계 이름이고, `a`는 그 블록에서 capability를 묶은 이름이다. capability 값은 소스에 적을 수 없다.

  값 표현 `unroll (roll v)`는 `v`와 같다. 축약은 값 표현의 `unroll`을 먼저 이렇게 지운다.
/ 평가 문맥: #raw("E ::= □ | let x = E in b | E {r: a, …} (v, …) | E`t` | with_ℓ E"). 호출과 BundleApp은 대상 계산을 먼저 끝난 계산까지 축약한다. `with_ℓ`는 경계 `ℓ`의 handler 절과 블록의 join을 가진 `with` 프레임이다. `c ⟶ c'`이면 `E[c] ⟶ E[c']`이다.
/ 축약 규칙:

  - let: `let x = return v in b ⟶ b[x := v]`
  - force: `force (thunk c) ⟶ c`
  - 함수 호출: `(fn {r: C, …} (x: T, …): R := b) {r: a, …} (v, …) ⟶ b[r := a, …, x := v, …]`. 계산 매개변수 자리의 인자는 계산 그대로 대입한다. 최상위 fn 이름은 그 선언의 fn 식으로 바꾼다.
  - BundleApp: #raw("bundle { `t`: c, … }`t` ⟶ c")
  - match: `v match { case p => b, … }`는 `v`에 맞는 case 중 위에서부터 처음 맞는 case `p => b`를 골라 `b[σ]`로 축약한다. `σ`는 `p`의 원소 캡처가 묶은 값이다.
  - with 결과: `with_ℓ (return v) ⟶ return v`
  - 구조 분해: `with` 블록을 실행하면 새 경계 이름 `ℓ` 하나를 만들고, 블록의 handler 바인딩을 적은 순서대로 처리한다. 바인딩 식이 아직 handler 식 `handler[R] { … }`이 아니면(예: `traceableError { log: log } ()`) 먼저 그 식을 축약한다. 이 축약은 앞의 handler가 설치된 `with_ℓ` 프레임 안에서 일어나므로, 그 식은 앞의 바인딩이 묶은 capability를 perform할 수 있다. 바인딩 식이 handler 식이 되면 그 handler를 `ℓ`에 설치하고, 그 바인딩이 묶은 이름을 뒤의 바인딩 식과 `e`에서 `cap ℓ.a`로 대입한다(`a := cap ℓ.a, …`). handler를 모두 설치하면 `with_ℓ e`가 된다. 블록의 handler는 모두 이 경계를 쓴다(`:306`). 이때 절 본문의 `abort`는 `abort_ℓ`이 되고, handler의 요구는 `:303`대로 채운다.
  - perform: #raw("with_ℓ E[perform (cap ℓ.a)`op` {e: c, …} (v, …)] ⟶ with_ℓ E[b[e := c, …, x := v, …]]"). `b`와 `x`는 `with_ℓ` 블록에서 `a`를 묶은 handler가 `op`를 구현한 절의 본문과 매개변수다. 절은 continuation을 잡지 않는다: 절 본문이 perform 자리에서 실행되고, 절의 `return v`가 perform의 결과다.
  - abort: `with_ℓ E[abort_ℓ v] ⟶ return v`. `E`에 든 소비 의무는 `:20`대로 drop한다.
  - jump: `with_ℓ E[jump j(v, …)] ⟶ with_ℓ b[x := v, …]`. `j = join (x: A, …) := b`는 그 `with_ℓ`의 블록 바인딩이다. jump는 `j`의 꼬리 위치에만 있으므로 `E`에는 `with` 프레임만 있다. `E`의 `with` 프레임은 abort처럼 버리고, 그 프레임에 든 소비 의무는 `:20`대로 drop한다.
  - runtime cap: `fn main`의 요구는 runtime의 capability 값이다. 그 operation의 perform은 operation 결과 타입의 값 `w`에 대해 `return w`로 축약한다. `w`는 runtime이 정한다.
/ 끝난 계산: `return v`, fn 식, bundle 식, handler 식은 더 축약하지 않는 끝난 계산이다. fn 식과 bundle 식은 호출이나 BundleApp이 소비하고, handler 식은 `with`가 소비한다.
/ 안전성: 타입이 맞는 닫힌 계산은 끝난 계산이거나 한 단계 축약된다(progress). 축약은 타입을 보존한다(preservation). 따라서 맞는 case가 없는 match, 경계 밖의 abort, 처리되지 않은 perform은 일어나지 않는다. 증명은 `proofs/`에 Lean 4로 둔다.

== 런타임 표현

/ 값의 표현: 타입이 정해진 값은 그 타입의 C 표현으로 내린다. 모든 값을 한 가지 런타임 값 타입으로 다루지 않는다.

/ dup/drop: Perceus 방식의 정확한 참조 계수(precise RC)로 내린다. 힙에 두는 값은 만들 때 `Alloc`에서 `Block`을 받고, `dup`은 참조 계수를 1 올리고, `drop`은 1 내려서 0이 되면 셀의 내용을 놓은 뒤 그 `Block`을 셀이 기억한 `Alloc`의 `free`로 돌려준다. `malloc`은 쓰지 않는다.

/ 셀 헤더: 힙 셀의 헤더는 내용과 같은 `Block`의 앞에 둔다(Roc, Lean, Swift). 헤더의 첫 워드는 참조 계수와 플래그다. 플래그는 아래 비트에 두고 참조 계수는 그 위에 센다. 플래그 하나는 다른 스레드와 공유한 셀을 표시하는 자리로 예약한다. 표시된 셀의 참조 계수는 atomic 연산으로 바꾼다. 지금은 스레드가 없으므로 아무것도 표시하지 않는다. 다른 플래그 하나는 셀이 런타임의 기본 `Alloc`에서 왔음을 표시하는 자리로 예약한다. 헤더는 셀을 해제할 `Alloc`과 `Block`의 길이도 담는다. 셀의 `Block`은 C의 `max_align_t` 정렬로 받으므로 헤더는 정렬을 담지 않는다. 정적 셀은 참조 계수가 0이고 해제하지 않는다. `with`가 스택에 둔 셀은 지금처럼 마지막 release에서 내용만 놓는다.

  셀은 그 식이 요구한 `Alloc` evidence로 만들고(셀 할당 항목), 헤더에 그 `Alloc`을 기록한다. 셀을 해제할 때는 그 `Alloc`의 `free`를 수행한다. 한꺼번에 놓는 handler(arena)는 `free`에서 아무것도 하지 않는다. 재사용(FBIP)은 놓는 셀의 `Alloc`이 새 값을 만들 `Alloc`과 같을 때만 한다. 다르면 놓는 셀을 해제하고 새로 받는다. 그래야 안쪽 arena의 셀이 바깥 할당기의 값으로 탈출하지 않는다.

/ 타입 매개변수: 타입 매개변수 자리의 값은 Swift의 value witness로 다룬다. 그 타입의 크기, 정렬, dup, drop을 런타임에 받는다.

/ 튜플: 튜플은 원소를 차례로 담은 C struct로 내리고, 값으로 넘긴다(inline).

/ tag 합: tag 합 타입은 tag에 번호를 매긴 C 정수로 내린다. 정수 타입과 같은 규칙이다.

/ 실수: `f32`는 `float`, `f64`는 `double`로 내린다. 리터럴은 반올림할 것이 없는 16진 실수로 적는다. 실수를 쓰는 프로그램은 C 컴파일러가 IEEE 754대로 한 번씩 반올림하는지 `_Static_assert`로 확인하고(`FLT_EVAL_METHOD`, `-ffast-math`), 곱셈과 덧셈을 합치지 않도록 `-ffp-contract=off`로 컴파일한다.

/ 튜플 합: 튜플 타입의 합은 tag 원소를 판별자로 쓰는 C tagged union으로 내리고, inline으로 둔다. 크기는 가장 큰 경우를 따른다. 예: `Result`인 #raw("(`ok`, T) | (`err`, E)")는 할당 없이 판별자와 `T`, `E` 중 큰 쪽의 공간을 가진다. 제네릭 자리에서는 크기를 `T`, `E`의 value witness로 런타임에 계산한다.


/ 타겟이 정하는 타입: 표현은 타겟이 정한 LIPIR 타입의 표현이다(lipir.typ). C의 `Vec[T]`는 `Region`과 길이, `Bytes`는 `Region`과 시작과 길이를 담은 struct다. `Region`은 C 런타임의 셀이고, 헤더 뒤에 용량, `claimed`, 칸을 같은 `Block`에 담는다. 용량과 `claimed`는 칸으로 센다. 값이 몇 개뿐인 타입의 칸은 비트로 묶는다(Lumo 문서의 Vec 항목). 빈 배열의 `Region`은 용량 0의 정적 셀이다.

/ Block: `Block`은 built-in이다. C 표현은 주소와 할당자가 준 길이를 담은 struct다. C 런타임의 기본 `Alloc`은 `malloc`, `realloc`, `free`를 쓰고, 제자리 `resize`는 늘 실패한다. 기본 `AllocError`는 메시지를 쓰고 trap한다. JS 런타임은 메모리를 GC에 맡기므로 `Alloc`, `AllocError`를 형식으로만 주고, `Text`는 JS 문자열로 이어 붙이고, `TextEncoder`와 `TextDecoder`로 UTF-8 바이트와 바꾼다. 미정: 힙 버퍼를 공유하는 조각을 할당 없이 담는 `(포인터, 길이, 소유자)` 값 표현.

/ 힙: 힙에 두는 것은 `mu` 셀과 thunk·클로저의 캡처 환경이다. 힙 셀은 Perceus 재사용(FBIP)을 한다.

/ `mu`: `mu` 타입의 값은 힙 셀 포인터이고, `roll`이 셀을 만든다. payload 없이 tag만 있는 경우(예: #raw("(`nil`)"))는 할당하지 않고 포인터 자리에 즉시값으로 둔다. dup/drop은 즉시값에 아무것도 하지 않는다.

/ thunk·클로저: thunk와 클로저는 힙 셀 포인터 하나다. 셀에는 코드 포인터와 캡처를 담는다. 캡처가 없으면 refcount를 세지 않는 정적 셀을 가리키므로 할당하지 않는다.

/ bundle: bundle은 tag마다 슬롯을 고정한 C struct를 담은 셀의 포인터다. 슬롯 순서는 tag 이름 순이므로 같은 bundle 타입은 어디서나 같은 레이아웃을 가진다. #raw("b`op`")는 슬롯 접근이다. 캡처가 없으면 정적 셀을 쓴다. bundle 값이 정적으로 정해지는 자리에서는 슬롯을 거치지 않고 그 함수를 직접 부른다(lipir.typ 정적 연결).

/ capability 전달: `:61`의 0번 인자는 evidence struct다. 함수의 effect 집합의 요구마다 슬롯을 하나 두고, 순서는 요구 이름 순이다. 각 슬롯은 그 cap을 구현한 handler를 가리킨다. handler는 그 cap의 operation 슬롯(bundle 레이아웃)과 abort 경계 정보를 담는다. perform은 슬롯 접근으로 내린다. 부르는 쪽은 callee의 요구 순서에 맞춰 evidence struct를 만든다.

/ abort 전파: abort는 Koka처럼 스레드 로컬 플래그로 전파한다. 정상 반환은 결과값 하나다. abort할 때는 플래그를 세우고, abort 값과 경계를 context에 담고, 반환한다. `fn!`·`thunk!` 호출 뒤에서만 플래그를 확인한다. 확인한 쪽은 `:20`대로 자기 프레임의 소비 의무를 drop한 뒤 반환한다. 경계인 `with`는 자기 경계의 abort이면 플래그를 내리고 그 값으로 끝난다. handler 절은 continuation을 잡지 않으므로 Koka의 `yield_extend`에 해당하는 것은 없다.

/ witness 전달: value witness는 타입 매개변수마다 숨은 인자로 하나씩, 0번 evidence 바로 뒤에 넘긴다. 구체 타입의 witness는 컴파일할 때 만든 정적 테이블이다. 타입 매개변수가 든 복합 타입(예: `(T, i32)`, `Result[T, E]`)의 witness는 부르는 쪽이 런타임에 조합한다. 런타임은 조합한 witness를 구조마다 하나로 모은다(intern): 합인지, 필드마다의 witness와 tag가 같으면 같은 witness다. 모은 witness는 해제하지 않는다. 그 수는 프로그램이 쓰는 복합 타입의 수이고, 다형 재귀(`f[T]`가 `f[Pair[T, T]]`를 부르는 것)에서는 재귀가 닿은 깊이만큼 는다. witness는 만든 뒤 바뀌지 않으므로, 정적 테이블이든 모은 것이든 witness 포인터는 늘 유효하다. 그래서 제네릭 값을 담은 셀과 그것을 캡처한 클로저는 witness를 복사하지 않고 포인터만 환경에 담는다. 조합하는 자리마다 마지막으로 얻은 witness를 기억해, 필드 witness가 같으면 다시 찾지 않는다. 지금은 스레드가 없으므로 모으는 표와 자리마다의 기억을 잠그지 않는다.

/ handler·abort 경계: handler는 bundle 레이아웃의 operation 슬롯과 캡처를 담은 셀의 포인터다. abort 경계는 `with` 프레임의 스택 주소로 식별한다. handler는 만들 때가 아니라 `with`에서 구조 분해할 때 그 경계를 받는다. 설치하는 `with`는 cap 셀을 자기 스택 프레임으로 복사하고 경계와 요구를 적는다. 설치된 capability는 locality상 그 `with`를 벗어나지 않으므로 할당하지 않는다. 이 셀은 마지막 release에서 캡처를 놓지만 해제되지는 않는다.

미정: 큰 payload를 수동으로 박스하는 문법, C 표현이 다른 멤버끼리의 합(예: `String | i64`)의 표현. C 백엔드는 이런 합을 거부한다.
