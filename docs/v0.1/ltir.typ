= LTIR 설계

== 형식

/ 바이트코드: LTIR는 바이트코드다.

  일단 바이트코드 형태로 저장하지 않는다.
/ 사람용 표현: 사람을 위한 표현이 있다. LISP 형식은 쓰지 않는다.

  문법은 표현 절과 타입 절의 표기를 따른다.

== 기반 계산

/ 계산: LTIR은 Perceus의 Linear Lambda Calculus를 기반으로 한다.
/ 타입 시스템: System F omega with Iso-recursive types를 채택한다.
/ dup/drop: LTIR은 dup/drop이 삽입된 상태다.

  표기: `dup x`, `drop x`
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

/ 함수: 함수는 값이 아니라 계산이다. 함수는 타입 매개변수 목록, 필요한 값 타입 목록, 반환하는 타입, 본문으로 구성된다.

  - 타입 매개변수 목록
  - 필요한 값 타입 목록
  - 반환하는 타입
  - 본문

  함수는 값을 복사해 캡처하는 클로저일 수 있다.

  Effect는 함수 시그니처에서 뺀다. LMIR이 암묵적으로 0번 인자로 thunk of bundle of effects를 받게 한다. LTIR에서 0번 인자는 보통 매개변수다.

  effect 번들은 2급이다. 함수의 0번 인자로 넘길 수만 있고, 반환하거나 튜플에 담을 수 없다. 받은 effect 번들은 다른 함수의 0번 인자로 다시 넘길 수 있다.

  `fn main`은 0번 인자로 runtime이 주입하는 effect 번들을 받는다. IO 같은 effect는 runtime이 제공한다.

  함수는 다음과 같이 표기한다.

  ```
  fn name[A, B](a: A, b: B): return Return := body expr
  ```

  반환 자리에는 계산 타입을 쓴다.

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
/ kind: 타입 인자의 kind는 기본적으로 `*`이며, 명시할 수 있다.

  다인자 kind는 `* -> * -> *`처럼 쓴다.
/ 재귀 타입: 재귀 타입은 타입 표현 `mu X. T`로 쓴다.

  `mu X.`와 `forall X.`의 `.` 뒤 범위는 오른쪽 끝까지 이어진다.

  `roll`/`unroll`로 `mu X. T`와 `T[X := mu X. T]` 사이를 오간다.
/ 타입 별칭: 타입은 `type X[A, B, C, ...] = T`로 별칭을 줄 수 있다.
/ thunk: `thunk Ty_C`는 값이다.
/ return: `return Ty_V`는 값 `Ty_V`를 반환하는 계산의 타입이다. `return x`의 타입이다.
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
    번들에서 tag로 함수를 뽑는다. 괄호 없이 붙여 써서 #raw("mod`add`(x, y)")처럼 쓸 수 있다. 대상과 tag 사이에 공백을 두지 않는다.
  - force: `force x`
  - return: `return x`
  - join: `join j(x: A) := e in b` \
    join point를 선언한다. `j`는 1급이 아니어서 값으로 넘기거나 캡처할 수 없다. `e` 안에서 `jump j(…)`로 자기 자신을 부를 수 있다(재귀 join point = 루프).
  - jump: `jump j(v)` \
    꼬리 위치에서만 쓸 수 있고, 돌아오지 않으므로 어떤 타입도 가질 수 있다.
  - handle: `handle h = bundle { ... } in b` \
    `h`를 thunk of bundle(2급)로 묶고 `b`를 실행한다. `handle` 식이 abort의 경계다. \
    확장: `handle h' = h and bundle { ... } in b` \
    기존 effect 번들 `h`에 새 번들을 더한 `h'`를 묶는다. 새 번들 안의 `abort`는 이 `handle`로, `h`에서 온 함수의 `abort`는 원래 `handle`로 빠져나간다. 같은 tag가 양쪽에 있으면 언제나 오른쪽이 이긴다.
  - abort: `abort v` \
    문법상 자신을 감싸는 `handle`로 빠져나가 그 `handle` 식 전체가 `v`로 끝난다. 돌아오지 않으므로 어떤 타입도 가질 수 있다. 재개는 따로 표현이 없고, 핸들러 함수가 `return v`하면 그 값으로 재개된다.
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
