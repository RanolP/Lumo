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
/ abort: effectful call, `perform`, `force`가 abort하면 그 지점에 남아 있는 모든 소비 의무의 값을 drop한 뒤 abort를 바깥으로 전파한다.
/ effect: LTIR은 Call-by-Push-Value를 기반으로 Capability Passing Style의 Algebraic Effect를 지원한다.
/ continuation: #link("https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/compiling-without-continuations.pdf")[Compiling without Continuations]에서 제시한 Join Point 방식으로 continuation을 최적화한다.

== 값

/ tag: 2급 값, tag가 존재하며, 이는 기본적으로 런타임에 참조할 수 있는 값이 아니다.

  리터럴은 따로 두지 않는다. 수도 tag로, #raw("type Int = `1` | `2` | ...")처럼 tag의 합 타입으로 본다.

  문자열도 tag 하나로 본다. 예: #raw("`hello`")

  표기: #raw("`tag`") (표현 절의 값 표현)
/ 튜플: 1급 값으로 튜플이 있다. 튜플은 이름 없는 튜플이다.

  표기: `(a, b, ...)` (표현 절의 값 표현)

== 계산

/ 함수: 함수는 값이 아니라 계산이다. 함수는 타입 매개변수 목록, effect 집합, 필요한 값 타입 목록, 반환하는 타입, 본문으로 구성된다.

  - 타입 매개변수 목록
  - effect 집합
  - 필요한 값 타입 목록
  - 반환하는 타입
  - 본문

  함수는 값을 복사해 캡처하는 클로저일 수 있다.

  Effect는 함수 시그니처에 effect 집합으로 적는다. effect 집합의 cap 이름에 해당하는 capability는 암묵적으로 전파되므로 소스에 인자로 적지 않는다. 이름 있는 capability 매개변수만 부르는 자리에서 이름으로 넘긴다. LTIR이 lowering할 때 capability를 0번 인자로 넘긴다. 런타임의 capability passing style은 그대로다.

  thunk와 지역 fn은 만들 때가 아니라 부르거나 force할 때 capability를 받는다.

  `fn main`에는 runtime이 가장 바깥 `with`를 설치한다. IO 같은 effect는 runtime이 제공한다.

  runtime이 주는 IO 같은 effect는 runtime이 cap으로 주입한다(예: #raw("cap Console { `print`: (String) -> return () }")). 어떤 cap을 주는지는 stdlib이 정하며 stdlib은 unstable이다.

  함수는 다음과 같이 표기한다.

  ```
  fn [A, B, C] { eff… } (a: T, b: T2): Ty_C := e
  ```

  타입 매개변수는 `[]` 안에 쓰고, 그 뒤에 effect 집합, 값 매개변수, 반환 계산 타입을 차례로 쓴다.

  effect 집합의 단위는 cap 이름이다. cap 이름을 콤마로 나열한다: `fn f {Log, Exc} (x: T): return R := …`

  중괄호는 언제나 요구를 뜻한다.

  effect 다형성은 선언 없는 row 변수 `..e`를 effect 집합 안에 적어 표기한다: `type Fn[A, B]{..e} = {..e} (A) -> return B`일 때 `fn map [A, B] {..e} (f: thunk Fn[A, B]{..e}, xs: List[A]): return List[B] := …` cap과 섞어 `{Log, ..e}`로도 쓴다. effect 집합마다 row 변수는 많아야 하나다. row 변수는 cap의 operation 타입에도 적을 수 있다. `..e`는 그 perform·호출 자리에서 쓸 수 있는 effect 중 같은 집합에 이미 명시한 cap을 뺀 전부를 뜻한다. 예: 쓸 수 있는 effect가 `{Log, Console, File}`인 자리에서 `{Log, ..e}`의 `e`는 `{Console, File}`이다. 정적으로 정해진다.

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

/ 함수 타입: 함수 타입은 `(X, Y) -> Z`로 쓴다.

  반환 자리 `Z`는 계산 타입이다. 예: `(X, Y) -> return Z`

  타입 인자는 `forall X, Y, Z.`로 쓰고, `.`으로 함수 타입과 구분한다: `forall X, Y, Z. (X, Y) -> Z`

  함수 타입도 effect 집합을 가진다: `forall A. { eff… } (X) -> Z`
/ kind: 타입 인자의 kind는 기본적으로 `*`이며, 명시할 수 있다.

  다인자 kind는 `* -> * -> *`처럼 쓴다.
/ 재귀 타입: 재귀 타입은 타입 표현 `mu X. T`로 쓴다.

  `mu X.`와 `forall X.`의 `.` 뒤 범위는 오른쪽 끝까지 이어진다.

  `roll`/`unroll`로 `mu X. T`와 `T[X := mu X. T]` 사이를 오간다.
/ 타입 별칭: 타입은 `type X[A, B, C, ...] = T`로 별칭을 줄 수 있다.

  타입 별칭은 effect 집합 매개변수를 받을 수 있다: `type Cb{..e} = {..e} () -> return ()`

  타입 매개변수와 effect 집합 매개변수는 fn과 같은 순서로 적는다: `type X[A]{..e} = T`. 별칭을 쓰는 자리에서도 같은 순서로 넘긴다: `X[Int]{Log}`
/ cap: capability는 최상위에서 `cap`으로 선언한다. 본문에는 번들 타입처럼 operation의 타입만 `tag: 타입`으로 적는다.

  ```
  cap Log { `log`: (String) -> return () }
  cap Exc { `raise`: (String) -> return ! }
  ```

  cap 선언의 operation 타입은 effect 집합을 가질 수 있다. 집합에는 구체 cap과 row 변수 하나를 적을 수 있다. operation의 effect 집합은 perform하는 쪽이 댄다. `perform Ask`ask`()`는 그 effect들을 perform 자리에서 쓸 수 있어야 하고, 검사는 함수 호출처럼 정적으로 한다. operation 타입의 row 변수는 perform할 때마다 인자 타입에서 인스턴스화한다.

  ```
  cap Ask { `ask`: {Console} () -> return String }
  type Cb[A]{..e} = {..e} (A) -> return ()
  cap Each[Item] { `each`: {..e} (f: thunk Cb[Item]{..e}) -> return () }
  ```

  cap 선언은 타입 매개변수를 받는다: #raw("cap Raise[E] { `raise`: (E) -> return ! }")

  cap을 쓰는 자리마다 타입 인자를 적는다. effect 집합은 `{Raise[String]}`, handler 타입은 `for Raise[String]`, 이름 있는 capability 매개변수는 `e: Raise[String]`, perform은 #raw("perform Raise[String]`raise`(e)")로 쓴다. LTIR은 타입 인자를 추론하지 않으므로, 타입 인자를 빼면 타입 오류다.

  effect 집합의 단위는 cap 이름과 타입 인자의 조합이다. `{Raise[String], Raise[Int]}`처럼 같은 cap을 다른 타입 인자로 함께 적을 수 있고, 둘은 다른 effect다.

  fn의 타입 매개변수는 cap 타입 인자로 쓸 수 있다: #raw("fn f [E] {Raise[E]} (e: E): return ! := perform Raise[E]`raise`(e)"). 타입 매개변수를 effect로 그대로 적는 `{E}`는 쓸 수 없다.

  cap을 쓰는 자리는 타입 검사 때 적힌 instance 그대로 해석한다. 그 instance를 담은 가장 안쪽 자리가 받는다. 자리는 fn effect 집합의 항목이나 with가 설치한 handler다. 타입 인자를 넣어도 받는 자리는 바뀌지 않는다. `{Raise[String], Raise[E]}`에서 `E`가 `String`이어도 #raw("perform Raise[String]`raise`(e)")는 `Raise[String]` 항목이 받고, #raw("perform Raise[E]`raise`(e)")는 `Raise[E]` 항목이 받는다. generic fn 안에서 `Raise[E]` handler를 설치하고 바깥에 `Raise[String]` handler가 있으면, `E`가 `String`이어도 #raw("perform Raise[String]`raise`(e)")는 바깥 handler가 받는다.

  fn 선언의 effect 집합에는 `{Raise[E], Raise[F]}`, `{Raise[String], Raise[E]}`, `{Raise[String], Raise[Int]}`를 모두 적을 수 있다. `E`와 `F`에 같은 타입을 넣어도 된다.

  thunk 타입의 effect 집합(thunk에 든 함수 타입과 handler 타입의 effect 집합 포함)과 handler의 `for` 목록에는 같은 cap의 두 항목을 타입 인자가 끝내 다를 때만 함께 적는다. `{Raise[String], Raise[Int]}`는 된다. 타입 인자를 넣어 같은 instance가 될 수 있는 `{Raise[String], Raise[E]}`와 `{Raise[E], Raise[F]}`는 타입 오류다. 이런 두 항목은 이름 있는 capability로 넘긴다: #raw("fn swap [A] {a: State[A], b: State[A]} (): return () := let c = perform a`read`() in let d = perform b`read`() in …")

  미정: Lumo 소스에서는 타입 인자를 추론한다. 그 추론을 Lumo와 LMIR 중 어느 층위에서 할지 정하지 않았다.
/ thunk: `thunk {E} R`는 값이다. `E`는 effect 집합, `R`은 계산 타입이다. 예: `thunk {Log} R`

  thunk 타입도 함수 타입처럼 effect 집합을 가진다. 빈 effect 집합은 함수와 같이 생략해 `thunk R`로 쓴다.

  thunk 타입에는 capture 집합을 적을 수 있다: `thunk {E} R at {c}`

  thunk 본문은 그 effect 집합의 capability와 capture 집합의 capability 변수만 쓸 수 있다.

  force하는 자리에서는 thunk의 effect 집합에 든 cap을 모두 쓸 수 있어야 한다. 함수 호출과 같은 검사다. thunk는 force할 때 capability를 받는다.

  타입 표기가 effect 집합을 주지 않으면 `thunk e` 식의 effect 집합은 본문이 바깥에서 받아야 하는 cap의 집합이다. 본문 안의 `with`가 처리하는 cap은 빼고, 본문에서 부르거나 force하는 것이 요구하는 cap은 넣는다.

  effect 집합이 E1인 함수·thunk 타입은 E1 ⊆ E2이면 effect 집합이 E2인 타입에 대입할 수 있다 (effect를 덜 쓰는 값은 더 허용하는 자리에 넣을 수 있다). thunk 타입과 함수 타입에 같은 규칙을 쓴다.
/ capture 집합: `at {c, …}`는 계산 타입이 캡처한 capability 변수를 적는다. cap 이름이 아니라 capability 변수를 적는다.

  thunk 타입과 함수가 반환하는 계산 타입에만 적는다: `thunk {E} R at {c}`, `fn mkFail {log: Log} (): handler[String] for Exc at {log} := …`

  생략하면 추론한다. 함수 인자, 지역 fn, handler 절에는 적지 않는다.

  capability 변수 `c`를 언급하는 타입은 `c`의 범위 밖에서 잘못된 타입이다.

  capture 집합이 있는 두 타입은 capture 집합이 같을 때만 대입할 수 있다.
/ return: `return Ty_V`는 값 `Ty_V`를 반환하는 계산의 타입이다. `return x`의 타입이다.
/ never: `!`는 원소가 없는 값 타입이다. `!`인 값은 모든 값 타입 자리에 대입할 수 있다. `return !`는 돌아오지 않는 계산의 타입이다.
/ 합 타입: 합 타입은 untagged union으로 다룬다.

  Lumo, LMIR는 튜플의 0번 원소를 암묵적으로 tag로 삼아 tagged union을 만드는 데에 쓴다.

  표기: `T1 | T2`

  tag 하나는 그 tag만 가지는 타입이기도 하다. 예: #raw("(`nil`)")

  예:

  ````
  type List[A] = mu X. (`nil`) | (`cons`, A, X)
  ````

== 표현

표현은 계산 표현과 값 표현으로 나뉜다.

/ 계산 표현: 계산 표현으로는 match가 있다.

  - match: match 구문은 tuple destructuring이며 exact match of tag 혹은 capture of name만 가능하다. nested match도 가능하다. 전수 검사를 한다. \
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
    #raw("perform Log`log`(e)")는 암묵 호출이다. 그 자리에서 가장 안쪽에 설치된 `Log` handler를 쓴다. 둘러싼 effect 집합에 `Log`가 있거나, 둘러싼 `with`가 `Log`를 처리해야 한다. \
    #raw("perform log`log`(e)")는 이름 있는 capability `log`의 operation을 부른다. 그 인스턴스에 고정되고, 부르는 자리에서는 아무것도 요구하지 않는다. \
    보통 함수와 plain 번들(#raw("{ `op`: … }"), #raw("mod`add`(x, y)"))은 `perform` 없이 부르고, abort할 수 없다.
  - 스코프 자원: join은 스코프 자원을 만든다. 스코프 자원은 자기를 만든 식의 범위 안에서만 유효하다. 반환하거나 튜플에 담거나 thunk·지역 fn에 캡처할 수 없다.
  - join: `join j(x: A) := e in b` \
    join point를 선언한다. `j`는 스코프 자원이고, `jump`로만 쓴다. `e` 안에서 `jump j(…)`로 자기 자신을 부를 수 있다(재귀 join point = 루프).
  - jump: `jump j(v)` \
    꼬리 위치에서만 쓸 수 있고, 돌아오지 않으므로 어떤 타입도 가질 수 있다.
  - handler: `handler[R] { Cap { {tag}: {함수표현}, ... }, ... }` \
    handler 식 하나가 cap 여럿을 구현한다. 식에는 `{…}`도 `for …`도 적는 자리가 없다. 예: #raw("handler[String] { Exc { `raise`: fn (e: String): return String := abort e }, Log { `log`: fn {Console} (m: String): return () := … } }")의 타입은 `handler[String] {Console} for Exc, Log`이다. \
    handler의 타입은 `handler[R] {E} for Cap, …`이고 식에서 유도한다. `for` 뒤는 제공하는 cap으로 블록에 적은 cap 이름이다. `{E}`는 handler가 요구하는 effect로, 절 fn들의 effect 집합에서 그 operation의 effect 집합이 덮는 cap을 뺀 나머지의 합집합이다. 비면 다른 빈 effect 집합처럼 생략한다. capture 집합은 절이 쓰는 이름 있는 capability 변수로 정해지고, 타입에는 ` at {log}`로 덧붙일 수 있다. \
    handler는 구현하는 cap의 연산을 모두 구현해야 한다. \
    handler는 계산이다. 함수의 반환 자리에 `handler[R] {E} for Cap, …` 계산 타입을 쓸 수 있다. 예: `fn ok_or [R] (...): handler[R] for Cap := handler[R] { Cap { ... } }` \
    handler 절의 함수가 `return v`로 끝나면 들어온 capability 요청을 `v`로 재개한다. \
    handler 절 본문에서 `abort v`를 쓰면 그 handler의 경계 전체가 `v`로 끝난다. handler가 구현한 cap은 모두 이 경계를 함께 쓴다. `v`의 타입은 `R`이고, `abort v`의 타입은 `return !`이다. \
    abort는 handler 절 본문에 직접만 쓸 수 있고, 그 안의 thunk나 지역 fn에서는 쓸 수 없다. abort의 대상은 abort를 직접 담은 절의 handler다. \
    handler는 `with`로만 설치한다. 함수 인자로는 번들만 넘긴다. 정상 반환을 `R`로 바꾸는 return 절은 두지 않는다. \
    handler 절은 보통 fn이다. 절 본문은 자기 effect 집합의 cap만 암묵 호출로 perform할 수 있고, 둘러싼 scope에서 캡처한 이름 있는 capability를 쓸 수 있으며, abort할 수 있다. 절 fn의 타입은 cap 선언의 operation 타입과 매개변수와 결과가 맞아야 한다. 절 fn의 effect 집합은 operation의 effect 집합과 handler 자신의 요구 effect의 합집합에서 고른 부분집합이면 된다. 같을 필요는 없다. row 다형 operation을 처리하는 절은 그 row 변수에 대해 스스로 다형이어야 한다. 절 본문에서 operation의 effect 집합에 든 cap의 암묵 perform은 perform 자리의 handler(perform하는 쪽이 넘긴 것)에 닿고, handler의 요구에만 든 cap은 `with`를 쓴 자리의 handler에 닿는다. 두 곳에 모두 있으면 operation 쪽(perform 자리)이 이긴다. 절 fn 자신의 매개변수가 `with` 자리에서 캡처한 capability를 가리기 때문이다. 만드는 자리의 capability를 쓰려면 절에서 이름 있는 capability를 쓴다. 이는 클로저의 보통 값 캡처다.
  - with: `with H in e`, `with { exc: Exc, log: Log } = H in e` \
    `H : handler[R] {E} for C`이면 `e : return R`이고, `with` 식의 타입도 `return R`이다. `e`의 범위는 오른쪽 끝까지 이어진다. \
    `H`가 요구하는 effect `E`는 `with`를 쓴 자리에서 쓸 수 있어야 한다. 검사는 그 자리에서 한다. `E`에만 든 cap은 절에서 이 `with` 자리의 handler로 묶이고, operation의 effect 집합에도 든 cap은 perform 자리의 handler가 가린다(절 fn 자신의 매개변수가 캡처한 capability를 가리기 때문이다). \
    `with H in e`는 이름을 붙이지 않는다. `e`에서는 `C`의 cap을 암묵 호출로만 쓴다. \
    `with { exc: Exc, log: Log } = H in e`는 cap마다 이름 하나를 붙인다. `e`에서는 그 이름을 이름 있는 capability로 쓴다. \
    이름을 붙인 `with`의 본문에서도 그 cap을 암묵 호출로 쓸 수 있다. \
    `with` 식 전체가 경계다. `H`의 절에서 `abort v`를 쓰면 `with` 식 전체가 `v`로 끝난다. \
    handler 여럿은 `with H1 in with H2 in e`처럼 중첩한다. 각 `with`는 자기 `R`을 가진다. \
    설치된 handler 둘이 같은 cap을 제공하면 암묵 호출에서는 안쪽 `with`가 이긴다. handler 절이 요구하는 cap을 암묵 호출로 perform하면 런타임에서는 perform한 자리의 가장 안쪽 handler가 아니라 그 `with`를 쓴 자리에서 보이는 handler에 닿는다. 설치할 때 묶는다. 동적 해석을 피하고, 정적 scope로 두어 CPS 최적화를 지키기 위해서다. 그래서 `Exc`를 perform하는 함수의 시그니처에는 `{Exc}`만 적으면 된다. \
    예:

    ```
    cap Log { `log`: (String) -> return () }
    cap Exc { `raise`: (String) -> return ! }

    fn traceableError {log: Log} (): handler[String] for Exc at {log} :=
      handler[String] {
        Exc { `raise`: fn (e: String): return String := let _ = perform log`log`(e) in abort e }
      }

    cap Console { `print`: (String) -> return () }

    fn main {Console} (): return String :=
      with { log: Log } = handler[String] {
        Log { `log`: fn {Console} (m: String): return () := perform Console`print`(m) }
      } in
      with traceableError { log: log } () in
      perform Exc`raise`(`boom`)
    ```

  - let: `let x = e in b` \
    결과를 버리고 순차 실행할 때는 `let _ = e in b`로 쓴다.
/ 값 표현: 값 표현으로는 tag가 있다.

  - tag: #raw("`tag`") \
    tag가 escape를 필요로 할 경우 반복해 적어 우회한다: #raw("``it can include single ` here``")
  - 튜플: `(a, b, ...)` \
    괄호는 언제나 튜플이다. `()`와 `(a)`도 튜플이다. 괄호로 묶은 표현은 없다.
  - thunk: `thunk x`
  - roll: `roll x` \
    roll할 타입은 타입 단언으로 지정한다.
  - unroll: `unroll x`
  - 타입 단언: `x : Ty` \
    `:`는 우선순위가 가장 낮아 식 전체에 걸린다. 일부에만 걸려면 묶음으로 `{ x : Ty }`처럼 묶는다.
/ 묶음: 묶음은 `{ e }`로 쓰며 식 하나만 담는다.

  순차 실행은 묶음이 아니라 `let _ = e in b`로 쓴다.
