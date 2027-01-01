= Lumo 설계

== 형식

/ 식 중심: Lumo는 식 중심 언어다.

/ 주석: `//`는 줄 끝까지 주석이다. `/* */`는 블록 주석이고 중첩된다: `/* a /* b */ c */`는 주석 하나다.

/ 식별자: 식별자는 UAX #31을 따른다. 첫 글자는 `XID_Start`나 `_`, `$`이고 이어지는 글자는 `XID_Continue`나 `$`다. `$`는 UAX #31 profile로 더한 문자다. 식별자는 NFC로 정규화해 비교한다. 예: `값`, `_tmp`, `x1`, `a$b`.

/ 키워드: 키워드는 정한 문법에 나오는 단어다: `fn`, `enum`, `struct`, `cap`, `impl`, `ext`, `type`, `let`, `mut`, `match`, `import`, `box`, `as`, `priv`, `with`, `abort`, `if`, `else`, `ensures`, `where`. `ext`는 임시 이름이다. 키워드는 식별자로 쓸 수 없다. `_`는 와일드카드이고 식별자가 아니다. 새 문법을 정할 때 그 키워드를 더한다.

/ attribute: attribute는 선언 앞에 `#[경로]`로 쓴다. 경로는 식별자를 `.`로 잇는다: `#[builtins.implicit]`. `#[`는 raw string의 `#`와 겹치지 않는다: raw string의 `#` 뒤에는 `#`나 `"`가 온다. 원소 리터럴의 `#{`도 같은 까닭으로 둘과 겹치지 않는다. attribute는 괄호 안에 식별자 인자를 `,`로 나누어 받을 수 있다: `#[inline(always)]`. 지금 정한 attribute는 core만 쓰는 `builtins.implicit`(cap)와 `builtins.trap`(operation), 테스트 fn에 붙이는 `test`(std.test 항목), 그리고 fn에 붙이는 inline attribute뿐이다. 앞의 셋은 인자를 받지 않는다. 그 밖의 attribute와 다른 자리의 attribute는 오류다. inline attribute는 Rust의 것을 따른다. `#[inline]`은 인라인을 바란다는 뜻으로, 최적화는 본문 크기 한도 없이 인라인을 고려한다. `#[inline(always)]`는 직접 호출을 모두 인라인한다. Rust와 달리 인라인할 수 없으면(재귀, abort 등) 오류다. `#[inline(never)]`는 인라인하지 않는다. 한 fn에 하나만 쓴다. 자세한 것은 #link("ltir.pdf")[LTIR]의 최적화 항목에 있다. `builtins`는 컴파일러가 아는 약속이라, 짧은 이름은 나중의 attribute를 위해 비워 둔다.

/ 줄바꿈: 순차 실행은 `;`로 구분한다. 줄바꿈은 공백이다.

/ 공백: 공백은 UAX #31의 `Pattern_White_Space`다. 줄끝은 `\n`과 `\r\n`뿐이다: `//` 주석은 줄끝에서 끝나고, 줄 번호는 줄끝으로 센다. U+2028, U+0085, 홀로 나온 `\r`은 공백이지만 줄을 끝내지 않는다. 그 밖의 공백 문자(NBSP, U+3000 등)는 오류다.

/ 블록: 블록 `{ let x = e1; let y: i32 = e2; x + y }`는 식이다. 블록의 값은 마지막 식의 값이다. 마지막이 `;`로 끝나면 블록의 값은 `()`다: `{ f(x); }`. `let`의 `: T`는 생략할 수 있다.

  `let`은 앞의 같은 이름을 가린다(shadowing): `let x = parse(s); let x = x + 1;`. LMIR은 범위 안에서 값 이름을 다시 바인딩할 수 없으므로(`ltir.typ` SSA 이름), Lumo → LMIR lowering이 가려진 이름마다 새 이름을 붙인다.

== 값

/ tag: Lumo에는 tag 개념이 드러나지 않는다. 수, 문자열, variant 같은 값은 각자의 의미론에 맞는 표현을 쓴다. LMIR로 lowering할 때 tag가 된다.

/ 수: 수는 `1`, `3`, `4`, `6`, `3.1`, `1e-2`, `1e+4`, `1.4`, `10_00_00`처럼 쓰는 것이 기본이다.

  `1.`과 `.3`처럼 소수점 한쪽을 비워 쓸 수 없다. 수 뒤의 `.` 다음에 숫자가 오지 않으면 그 `.`은 수에 속하지 않는다. 예: `1.max(2)`는 `1`, `.`, `max(2)`로 나뉜다. `1e+4`처럼 지수를 쓴 수는 항상 실수다. `e[+-]?\d+` 꼴의 접미사는 지수를 뜻하는 예약 UDL이다: `1e2`, `1e+2`, `1e-2`. 사용자는 이 이름의 UDL을 정의할 수 없다. 지수 뒤에는 접미사 하나를 더 붙일 수 있다. 예: `1e-4f32`. 소수점이나 지수를 쓴 수는 실수이므로 정수 접미사는 붙일 수 없다. 예: `1e2u32`, `1.5i32`는 오류다.

  접미사 없는 정수는 그 자리의 타입을 따른다: `let y: u8 = 1`의 `1`은 `u8`이다. 호출이 요구하는 cap instance도 자리의 타입을 정한다. 둘러싼 함수의 bound를 먼저 보고, 맞는 bound가 없으면 이름 없는 impl을 본다. 맞는 후보가 하나일 때만 정한다: #raw("fn shift[T: Add[i64]](x: T): T.Output = Add.add(x, 10)")의 `10`은 `i64`이다. 그래도 타입이 없으면 build config의 기본 정수 타입이다: `let y = 1`. 정수는 실수 타입의 자리에도 쓸 수 있고, 그 타입에 그 값이 있어야 한다: `let x: f32 = 16777216`은 되고, f32에 없는 `16777217`은 오류다.

  접미사 없는 실수도 자리의 타입과 둘러싼 함수의 bound를 따르고, 그래도 타입이 없으면 `f64`다. 이 기본 타입은 build config로 바꾸지 않는다: 바꾸면 같은 소스의 값이 달라진다. 정수와 달리 이름 없는 impl은 실수 리터럴에 `f64` 밖의 타입을 정하지 못한다: `f32.from(0.1)`은 오류이고 `0.1f32`로 쓴다. 맞는 impl이 하나라서 타입을 정하면, 실수 타입의 impl이 늘 때 맞던 코드가 깨진다.

  실수 리터럴의 값은 적힌 수를 그 타입으로 한 번 반올림한 것이다(실수 연산 절). 가장 큰 값을 넘는 리터럴은 오류다: `1e39f32`. 0에 가까워 반올림하면 0인 리터럴은 0이다.

  접미사로 타입을 적는다. built-in 정수 타입은 모두 접미사로 쓸 수 있다: `1u8`, `1i7`, `1u24`, `1usize`. `f32`와 `f64`는 어느 수에나 붙는다: `1f32`, `0.5f64`. UDL(user-defined literal)은 나중에 지원한다.

/ 문자열: 문자열은 일단 한 줄로 쓰며, `"asdf"`와 `b"asdf"`를 갖는다.

  접두사 없는 `"…"`의 타입은 `String`이다. 리터럴은 LTIR에서 tag가 되고, `String` 자리에서 넓혀진다. 할당하지 않는다.

  `b"…"`의 타입은 `[u8; n]`이다. `n`은 바이트 길이다.

  `b` 같은 문자열 접두사도 UDL로 정의할 수 있다. 예: `sql"…"`

  문자열 UDL은 원문과 unescape 처리된 문자열을 함께 받는다. 기본 escape 규칙으로 unescape할 수 없는 조각은 unescape 결과가 없음(`Option`)이고, 원문만 넘어간다.

  문자열은 interpolation을 지원한다. interpolation을 받을지, 받는다면 어떤 타입을 받을지는 문자열 UDL이 정한다. 예: `f`는 `impl ToString`을, `sql`은 `impl SqlPrimitive`를 요구한다.

  문자열 UDL은 Swift 방식으로 풀어 쓴다. literal 조각과 끼워 넣는 값마다 함수를 하나씩 차례로 호출하고, 호출마다 타입과 instance를 따로 해석한다.

  미정: 조각마다 호출할 함수의 이름과 시그니처.

  interpolation은 `#(…)`로 쓴다. `"…"` 안에서 `#` 바로 뒤에 `(`가 오면 `\#(`로 escape한다. 예: `"\#(x)"`. 그 밖의 `#`는 그대로 쓴다. 예: `"#fff"`

  raw string은 `r` 없이 `#"…"#`, `##"…"##`처럼 `#`로 감싼다. 구분자의 `#`가 n개면 interpolation은 `#`를 n+1개 쓴다: `#"…##(x)…"#`, `##"…###(x)…"##`. 접두사 UDL과 함께 쓸 수 있다. 예: `regex#"…"#`

  raw string 안에서는 `\n` 같은 escape를 처리하지 않는다.

  escape: lexer는 `\` 다음 한 글자를 escape로 묶는다. 그래서 `\"`는 문자열을 끝내지 않고, `\#(`는 interpolation을 시작하지 않는다. 이 규칙은 접두사와 상관없다.

  기본 unescape 집합은 `\n`, `\r`, `\t`, `\\`, `\"`, `\0`, `\u{…}`, `\#`이다. 접두사 없는 `"…"`에서 이 집합에 없는 escape는 오류다.

  접두사가 붙은 문자열에서는 UDL이 원문으로 escape를 더하거나 뺀다. 예: `b`는 `\x..`를 더한다. `regex`는 원문 `\n`을 regex escape로 읽는다.

/ String: `String`은 core의 타입이다. 담는 것은 Unicode scalar 값(U+0000부터 U+10FFFF까지에서 surrogate U+D800–U+DFFF를 뺀 것)의 나열이다. core는 pure Lumo로 정의한다: #raw("struct String { priv bytes: Bytes }"), `bytes`는 유효한 UTF-8이다. 타겟은 `String`과 그 타입 impl을 자기 표현으로 바꿀 수 있다(JS는 JS 문자열). LTIR에는 built-in `String`이 없다.

  리터럴은 할당하지 않는다. LTIR의 문자열 tag는 정적 `Region`으로 넓혀지고, lowering은 `"abc"`를 그 `Region`의 처음부터 끝까지인 `Bytes`를 담은 `String`으로 만든다.

  문자열 타입은 `String` 하나다. 할당 없이 정적 데이터를 가리키는 값과, 힙 버퍼를 소유하거나 그 일부를 공유하는 값을 한 타입이 담는다. 할당이 필요한지는 타입이 아니라 effect로 드러난다. 버퍼를 만드는 연산만 할당자를 요구하고, 비교처럼 읽기만 하는 연산은 요구하지 않는다. 할당자는 플랫폼이나 build가 주입하는 implicit cap이며, 할당자가 없는 환경도 있다. 그런 환경에서는 리터럴과 읽기 연산만 쓰는 코드가 그대로 build되고, 할당에 닿는 코드는 build가 실패한다.

  `String`은 길이를 갖지 않는다. 무엇을 세는지 정해야 길이가 정해지기 때문이다: 첫가끝 자모 `"한"`은 사람이 보기에 한 글자, scalar 세 개, UTF-8 9바이트다. `String`은 정수 위치도 갖지 않는다. 위치는 `String` 조각으로 나타낸다: 찾기와 나누기는 조각을 돌려주고, 파서의 커서는 남은 문자열이다. 조각은 버퍼를 공유하므로 할당하지 않는다. UTF-8, UTF-16 바이트는 변환으로만 만난다. 바이트로 바꾸는 변환은 표현과 상관없이 할당자를 요구하고, 바이트에서 `String`으로 바꾸는 변환은 유효하지 않은 입력을 거부한다.

/ Bytes: `Bytes`는 core의 타입이다. 담는 것은 바이트의 나열이고, Unicode 조건이 없는 `String`이다: `String`은 UTF-8 조건이 붙은 `Bytes`다. 불변 값이고, 자르면 버퍼를 공유하므로 할당하지 않는다. 쓸 수 있는 버퍼와 빌린 조각을 따로 두지 않는다: 바꿀 수 있는지는 타입이 아니라 `mut`이 정한다(#raw("fn read(mut self: Self, mut into: Bytes, most: usize): Filled")). 참조가 하나뿐인 `Bytes`는 제자리에서 바뀌고, 공유된 `Bytes`는 바뀔 때 복사된다.

  `Bytes`는 core가 pure Lumo로 정의한다: #raw("struct Bytes { priv region: Region, priv start: usize, priv len: usize }"). 값은 `Region`의 `[start, start + len)` 구간이다. 미정: 타겟이 `Bytes`와 그 타입 impl을 자기 표현으로 바꾸는 것(JS의 `Uint8Array`).

  `Region`은 core만 이름을 쓰는 built-in 타입이다. 할당기가 준 `Block` 하나를 소유하는 셀이고, 마지막 참조가 사라지면 그 할당기의 `free`로 해제된다. `Region`은 `replace`가 아니면 한 번 쓴 칸을 다시 바꾸지 않는다. 그 대신 지금까지 쓴 끝(`claimed`)을 기억하고, 그 뒤만 새로 쓸 수 있다. 값을 어떻게 놓는지는 layout이 정하고(Vec 항목의 layout), `Bytes`는 `Layout[u8]`로 한 칸에 한 바이트를 놓는다. 아래 연산은 `Layout`의 것이고, `Bytes`에서는 칸이 바이트다.
  `empty`는 할당하지 않는 정적 `Region`이다. `claim`은 `[start, start + len)` 뒤의 `extra` 바이트를 부른 쪽만 쓸 수 있게 한다: `start + len`이 `claimed`이고 용량이 남으면 제자리에서 `claimed`를 늘리고, 아니면 `[start, start + len)`을 적어도 두 배 크기의 새 `Region`으로 복사하고 `start`를 0으로 바꾼다. `store`와 `copy`는 `claim`으로 받은 바이트에만 쓰고, `load`와 `copy`의 원본은 `claimed`보다 앞만 읽는다. 어기면 trap한다. 같은 `Region`을 공유하는 다른 `Bytes`는 자기 구간만 읽으므로 이 쓰기를 보지 못한다. 그래서 공유된 `Bytes`도 복사 없이 덧붙일 수 있고(Go의 `append`), 참조 계수를 보지 않으므로 참조 계수가 없는 타겟에서도 같다.

  연산은 타입 impl `impl Bytes`의 fn이다: `Bytes.empty()`, `Bytes.with_capacity(n)`, `len`, `get(at): Option[u8]`, `slice(from, to)`, `split_to(mut self, n)`(앞 `n` 바이트를 떼어 돌려준다), `push(mut self, b: u8)`, `append(mut self, other: Bytes)`, `room(): usize`(할당 없이 덧붙일 수 있는 바이트 수), `reserve(mut self, n)`(자리를 적어도 `n`으로 늘린다), `reclaim(mut self)`(더는 담지 않는 바이트의 자리를 할당 없이 되찾는다), `append_within(mut self, mut from: Bytes, most)`(`from`의 앞에서 자리가 되는 만큼, `most`까지 할당 없이 옮긴다), `clear(mut self)`(비우되, 혼자 가진 자리는 남긴다), 그리고 바이트 사전순의 `PartialEq`, `PartialOrd`. 자르기는 `Region`을 공유하고 할당하지 않는다. `slice`와 `split_to`는 범위를 벗어나면 trap한다. 미정: 범위를 벗어난 경우를 trap으로 둘지. `String`과의 변환은 `String`의 `into_bytes`와 `from_utf8`이다.

  미정: `Region`의 capture. `Layout.region`의 결과가 그 `Alloc`을 캡처하려면 operation 타입이 그것을 이름으로 가리켜야 하므로 `String`과 함께 정한다. 그때까지 `Region`은 런타임이 진입점에 넣는 할당기로만 만든다.

  같음(`PartialEq`)은 scalar 값이 모두 같은 것이다. Unicode 정규화를 하지 않는다: scalar 하나인 `"é"`와 `"e\u{301}"`은 다르다. `String`에는 순서의 기본 구현(이름 없는 `PartialOrd`)이 없다: 문자열의 순서는 쓰는 곳마다 다르므로(scalar 순서, 로캘 collation, 대소문자 무시) `with`로 고른다(impl 고르기). core는 scalar 값의 사전순인 이름 있는 impl `scalar_order`를 둔다(UTF-8 바이트 순서와 같다): #raw("{ with PartialOrd[String] = scalar_order(); a < b }").

  연산은 타입 impl `impl String`의 fn이다: `into_bytes(self): Bytes`(UTF-8 바이트), #raw("String.from_utf8{Raise[Utf8Error]}(bytes: Bytes): String"), `concat`. `into_bytes`는 `String`을 소비하고, 표현과 상관없이 `Alloc`을 요구한다: 다른 표현을 쓰는 타겟은 인코딩해야 하기 때문이다. `from_utf8`도 같은 까닭으로 `Alloc`을 요구한다. 유효한 바이트는 맨 앞의 U+FEFF까지 모두 그대로 남는다. `bytes`가 유효한 UTF-8이 아니면 #raw("struct Utf8Error { valid_up_to: usize }")를 raise한다(Rust의 `Utf8Error`). `valid_up_to`는 `bytes`에서 유효한 UTF-8인 가장 긴 앞부분의 바이트 수다. 실패를 값으로 받으려면 capture한다: #raw("{ with Raise[Utf8Error] = Option.capture(); String.from_utf8(b) }"). 유효한 UTF-8은 Unicode의 정의(Table 3-7)를 따른다: 가장 짧은 꼴이 아닌 것, surrogate, U+10FFFF보다 큰 값은 유효하지 않다. 검사는 core가 pure Lumo로 한다.

  바이트를 옮기는 일은 implicit cap `Text`가 한다: #raw("fn utf8_len(text: Self): usize")(UTF-8 바이트 수), #raw("fn encode{Alloc, AllocError}(text: Self): Region")(UTF-8 바이트를 모두 claim해 담은, `Layout[u8]`로 놓인 새 `Region`), #raw("fn decode{Alloc, AllocError}(bytes: Region, start: usize, len: usize): Self")(`[start, start + len)`의 바이트를 담은 `String`. 유효한 UTF-8인 구간만 받는다).

  core는 scalar 단위 연산과 ASCII 연산(`to_ascii_lowercase` 등)만 둔다. Unicode 테이블이 필요한 것은 core 밖 공식 package에 둔다: 사람이 보는 글자(UAX #29)는 `x.unicode.text-segmenter`, 정규화(UAX #15)는 `x.unicode.normalizer`, 로캘을 따르는 대소문자 변환은 `x.unicode.case-mapper`. 그래서 core는 Unicode 버전에 묶이지 않는다.

  할당자: core의 implicit cap `Alloc`이다. Zig와 Rust의 할당자에서 골라 합쳤다. 메모리를 놓기만 하는 쪽은 `Owner`이고, `Alloc`은 그 상위 cap으로 `Owner`를 두어 `free`도 자기 operation으로 가진다: #raw("cap Owner { fn free(block: Block, align: usize); }"), #raw("cap Alloc: Owner { fn allocate(…); fn resize(…); fn remap(…); }"). 할당기에서 오지 않은 메모리(정적 데이터, 부트로더가 넘긴 메모리, DMA 버퍼)는 놓는 법만 아는 `Owner`가 소유한다. Rust처럼 평소에는 보이지 않고, handler로 scope마다 바꿀 수 있어 Zig처럼 호출 지점마다 고를 수 있다. 해제할 때 크기와 정렬을 함께 넘기므로 할당자는 크기 헤더를 두지 않는다. 한꺼번에 놓는 arena는 `free`를 빈 fn으로 적는다. `allocate`는 요청보다 큰 `Block`을 줄 수 있고, 받은 쪽은 여유분을 쓴다. 크기 바꾸기는 Zig처럼 제자리에서만 바꾸는 `resize`(성공 여부)와 옮길 수 있는 `remap`으로 나뉜다. 할당자는 메모리가 없으면 `none`을 돌려주고, 프로그램을 위해 할당하는 연산은 그때 implicit cap `AllocError`의 operation을 수행한다: #raw("cap AllocError { fn! out_of_memory(size: usize): !; }"). runtime이 진입점에 넣는 기본 구현은 trap한다. `Trap`과 달리 `AllocError`는 handler가 받을 수 있게 할 cap이다: 커널은 시스템 호출 경계에서 abort해 오류를 돌려준다. 예(inline impl 항목): #raw("{ with AllocError { fn! out_of_memory(size: usize): ! = abort Option.none; }; Option.some(Bytes.with_capacity(n)) }"). core는 trap하는 이름 있는 impl도 둔다: #raw("impl trap_on_oom() = AllocError { fn! out_of_memory(size: usize): ! = Trap.trap(); }"). abort할 수 없는 자리에서 할당하는 코드는 이것을 고른다(cap 선언 항목). `Block`은 할당자가 준 메모리이고 core만 이름을 쓸 수 있다.

  #raw("fn allocate(size: usize, align: usize): Option[Block]"), #raw("fn resize(block: Block, align: usize, size: usize): Bool"), #raw("fn remap(block: Block, align: usize, size: usize): Option[Block]"), #raw("fn free(block: Block, align: usize)")

  이어 붙이기: `core.concat(a, b)`는 `a`의 `Bytes`에 `b`의 바이트를 `append`한다. `a`가 자기 `Region`의 `claimed` 끝에서 끝나면 제자리에서 늘린다. 버퍼는 적어도 두 배로 늘어나므로 반복해 붙여도 바이트마다 복사 횟수가 상수로 묶인다.

  지금 되는 것: 접두사와 interpolation 없는 리터럴, `==`·`<` 같은 비교(core의 `PartialEq`, `PartialOrd` impl), `core.concat`.

  미정: scalar 타입의 이름, 이어 붙이기 연산자, 할당 실패를 `Option`으로 돌려주는 짝(`try_concat`), 조각과 변환 API, 깨진 입력을 고치는 변환.

/ 배열: 배열 타입은 `[Ty; n]`으로 쓴다. `n`이 없는 `[Ty]`는 길이를 모르는 unsized slice다. `n`의 타입은 `usize`다. 예: `[u8; 3]`의 `3`은 `usize`이고, `[u8; 3u8]`은 오류다.

  미정: unsized slice를 담는 방법.

/ 원소 리터럴: `#{a, b, c}`는 원소를 왼쪽부터 담은 값이다(C++의 `initializer_list`, Swift의 `ExpressibleByArrayLiteral`). 만들 타입은 앞에 붙여 적는다: #raw("Vec[i32]#{1, 2, 3}"). 타입 인자를 빼면 원소에서 추론한다: #raw("Vec#{1, 2, 3}"). 접두사가 없으면 자리의 타입을 따른다: #raw("let v: Vec[i32] = #{1, 2, 3}"). 자리의 타입도 없으면 배열 `[T; n]`이고, `n`은 원소의 수다. 접두사 없는 정수 리터럴이 자리의 타입을 따르는 것과 같다.

  `#`가 있어야 하는 까닭: `Vec { … }`는 struct 생성이고 `{ … }`는 블록이다.

  `#{x; n}`은 `x`를 `n`개 담는다(Rust의 `[x; n]`, `vec![x; n]`): #raw("Vec#{0; 10}"). `n`의 타입은 `usize`다. 값은 불변이라 `x`를 복사하지 않고 `n`번 공유한다. 배열이면 `n`은 상수여야 한다.

  끝 쉼표를 쓸 수 있다: `#{1, 2,}`. 원소 없는 `#{}`는 접두사나 자리의 타입이 있어야 한다. 배열이면 원소 타입을 알 수 없기 때문이다. 안쪽 리터럴은 바깥 원소 타입을 자리의 타입으로 받는다: #raw("Vec[Vec[i32]]#{#{1}, #{2, 3}}").

  풀어 쓰기: 배열은 built-in이므로 컴파일러가 바로 만든다. 다른 타입은 `core`의 cap #raw("cap FromElements[T] { fn with_capacity(n: usize): Self; fn push(mut self: Self, value: T); fn repeat(value: T, n: usize): Self; }")를 구현한다. `R#{a, b}`는 #raw("<R as FromElements>.with_capacity(2)")로 만든 값에 원소를 하나씩 평가해 `push`한 값이다. `with_capacity`의 인자는 원소의 수다. `R#{x; n}`은 #raw("<R as FromElements>.repeat(x, n)")이다. 모듈이 같은 이름의 cap을 선언해도 원소 리터럴은 `core`의 cap을 쓴다(연산자와 같다).

  미정: 키와 값을 담는 리터럴(`#{k: v}`), 리터럴 안의 펼치기.

  지금 되는 것: 배열이 아닌 타입의 원소 리터럴. 배열 값은 아직 없으므로, 접두사도 자리의 타입도 없는 `#{…}`는 오류다.

/ Vec: `Vec[T]`는 `core`의 타입이다. 길이가 바뀌는 원소의 나열이고, Rust의 `Vec`처럼 연속 버퍼 하나를 가진다. 값 의미론을 따른다(mut, let 매개변수 항목의 복사와 이동): 바꾸는 연산은 `mut`으로 받고, 복사한 `Vec`을 바꾸면 바꾼 쪽만 새 값을 본다. `core`는 pure Lumo로 정의한다: #raw("struct Vec[T] { priv region: Region, priv start: usize, priv len: usize, priv holds: Holds[T] }"). 값은 `Region`에 `T`의 layout으로 놓인 칸 `[start, start + len)`이다.

  비용(Rust와 같다): `v[i]`, `get`, `len`은 O(1), `push`는 분할 상환 O(1), `set`은 O(1)이다. 복사는 미루므로, 아무도 함께 갖지 않는 `Vec`은 복사하지 않는다. 함께 가진 `Vec`에 처음 쓸 때 한 번 O(n)으로 복사한다. JS 타겟은 복사 대신 rerooting으로 `set`을 O(1)로 하고, 대신 바뀌기 전의 `Vec`을 읽을 때 그 사이 쓰기 수만큼 든다(아래 타겟).

  layout: 메모리의 의미는 바이트(`u8`)의 나열 하나이고, `T` 값을 바이트에 어떻게 놓는지는 `T`의 layout이 정한다(Rust의 `Layout`). 그래서 `Vec[T]`와 `Bytes`는 같은 `Region` 위에 놓이고, `Bytes`는 layout이 `u8`인 경우다. 연산은 core의 implicit cap `Layout[T]`이고, runtime이 `T`마다 준다:
  #raw("cap Layout[T] { fn empty(of: Holds[T]): Region; fn region{Alloc, AllocError}(count: usize, of: Holds[T]): Region; fn load(r: Region, at: usize): T; fn claim{Alloc, AllocError}(mut r: Region, mut start: usize, len: usize, extra: usize, of: Holds[T]); fn store(mut r: Region, at: usize, value: T); fn copy(mut r: Region, at: usize, from: Region, from_at: usize, n: usize, of: Holds[T]); fn replace{Alloc, AllocError}(mut r: Region, mut start: usize, len: usize, at: usize, value: T); fn room(r: Region, start: usize, len: usize, of: Holds[T]): usize; fn reclaim(mut r: Region, mut start: usize, len: usize, of: Holds[T]); }")
  `at`, `start`, `len`, `extra`, `count`는 바이트가 아니라 `T`의 칸으로 센다. `empty`, `claim`, `store`, `copy`는 Bytes 항목에 적은 대로다. `replace`는 `[start, start + len)`의 `at`번째 칸에 `value`를 쓴다: `Region`을 혼자 가졌으면 제자리에 쓰고, 아니면 `[start, start + len)`을 새 `Region`으로 복사하고 `start`를 0으로 바꾼 뒤 쓴다. `room`은 `claim`이 `[start, start + len)` 뒤에 제자리에서 더 줄 수 있는 칸 수다. `reclaim`은 `[start, start + len)` 밖의 칸을 할당하지 않고 돌려준다: `Region`을 혼자 가졌으면 값을 앞으로 옮겨 `start`를 0으로 바꾸고, 아니면 아무것도 바꾸지 않는다. JavaScript에는 참조 계수가 없어 혼자 가졌는지 알 수 없으므로 늘 같은 크기의 새 `Region`으로 옮긴다. `Layout[T]`로 만든 `Region`은 자기 layout을 기억하고, 해제될 때 담은 `T` 값을 drop한다. 한 `Region`은 하나의 layout으로만 읽고 쓴다. 타입은 이것을 확인하지 않으므로 core가 지킨다(`Layout`은 implicit cap이라 core 밖에서는 수행할 수 없다).

  `Holds[T]`는 core의 크기 0인 표시 타입이다(Rust의 `PhantomData`). 값은 아무것도 담지 않지만, `Holds[T]`를 가진 값은 `T` 값이 가질 것(capture)을 가진다고 본다. `Region`은 바이트일 뿐이라 담은 값의 capture를 타입에 남기지 않으므로, `Vec[T]`는 `Holds[T]` 필드로 `T`를 가진다고 알린다. 그래서 scope에 묶인 값을 담은 `Vec`도 그 scope를 벗어날 수 없다. 인자에 `T`가 없는 `empty`, `region`, `claim`, `copy`는 `Holds[T]` 값을 받아 instance를 정한다.

  타겟: C는 `T`의 C 표현이 layout이고, `Region`의 바이트에 값을 그대로 놓는다. JS는 바이트에 값을 놓을 수 없으므로, layout이 `u8`인 `Region`은 `Uint8Array`, 그 밖의 `Region`은 칸 하나에 값 하나인 배열로 나타낸다. 의미는 같다. JS는 참조를 세지 않아 `Region`을 혼자 가졌는지 알 수 없으므로, `Region`은 배열 하나를 함께 쓰는 버전 핸들이다(Baker의 rerooting, Conchon–Filliâtre의 persistent array). `replace`는 배열에 제자리로 쓰고 새 핸들을 돌려주며 `start`를 바꾸지 않는다. 옛 핸들은 "`at`번째 칸의 옛 값과 새 핸들"이라는 차이가 된다. 어느 핸들이든 읽거나 쓰기 전에 차이를 되감아 배열을 그 핸들의 값으로 되돌린다. 그래서 혼자 가진 `Vec`의 `set`은 O(1)이고, 옛 핸들을 버리면 그 차이도 garbage collector가 거둔다. `claimed`는 핸들이 아니라 배열의 것이고, `claim`과 `store`는 Bytes 항목대로 다른 `Vec`이 읽지 않는 칸에만 쓰므로 차이를 남기지 않는다.

  연산은 타입 impl `impl[T] Vec[T]`의 fn이다: `Vec.new()`, `len(self): usize`, #raw("get{Raise[Missing]}(self: Self, at: usize): T"), #raw("set(mut self: Self, at: usize, value: T)"), #raw("push(mut self: Self, value: T)"). `Vec`은 `FromElements[T]`와 `Index[usize]`를 구현한다.

  범위: `v[i]`와 `set`은 `i`가 `len` 이상이면 trap한다(Rust의 `v[i]`). 범위를 벗어날 수 있는 자리는 `get`을 쓴다. `get`은 `Missing`을 raise하므로 `with`로 받는다: #raw("{ with Raise[Missing] = Option.capture(); v.get(i) }").

/ TreeMap: `core.collections`는 키 순서를 따르는 맵 #raw("TreeMap[K, V]")와 집합 #raw("TreeSet[K]")를 둔다(Rust의 `BTreeMap`, `BTreeSet`). prelude에 들지 않으므로 `import core.collections`로 쓴다: #raw("let m: collections.TreeMap[String, i64] = collections.TreeMap.new()"). 해시 맵은 core에 `Hash` cap과 hasher가 생기면 정한다.

  pure Lumo의 AVL 트리다. 노드는 재귀 enum이라 공유되므로, `TreeMap`은 값 의미론을 따른다: 복사한 맵을 바꾸면 바꾼 쪽만 새 값을 보고, 바꾸는 연산은 바꾼 키까지의 경로만 새로 만든다. 찾기, 넣기, 빼기는 키 수의 로그에 비례한다.

  키는 `PartialOrd`로 비교한다. 맵이 담은 키 사이에서는 전순서여야 하며, `partial_cmp`가 `none`을 주면 trap한다. 순서는 맵에 담지 않고 부르는 자리의 instance를 쓴다(구현 찾기 항목). 그래서 한 맵의 모든 호출은 같은 순서를 골라야 한다: `String` 키는 #raw("with PartialOrd[String] = core.scalar_order();") 아래에서 쓴다.

  연산은 타입 impl의 fn이다. `TreeMap`: `TreeMap.new()`, `len(self): usize`, `keys(self): Vec[K]`(키 순서), #raw("entries(self: Self): Vec[(K, V)]")(키 순서), 그리고 `K: PartialOrd`일 때 `find(self, key): Option[V]`, #raw("get{Raise[Missing]}(self: Self, key: K): V"), `contains(self, key): Bool`, #raw("insert(mut self: Self, key: K, value: V)")(같은 키가 있으면 키와 값을 바꾼다), #raw("remove(mut self: Self, key: K)")(없으면 아무것도 하지 않는다). `TreeSet`은 값이 `()`인 `TreeMap`이다: `TreeSet.new()`, `len`, `keys`, `contains`, `insert(mut self, key)`, `remove(mut self, key)`.

/ List: `core.collections`의 #raw("cap List[T] { fn len(): usize; fn get{Raise[Missing]}(at: usize): T; }")는 `T`를 차례로 담은 목록 하나를 읽는 cap이다. `Self`가 없다: 이 cap의 instance가 곧 목록이다. `len`은 항목 수이고, `get`은 `at`이 `len` 이상이면 `Missing`을 raise한다. 어떤 목록이 프로그램에 하나뿐일 때 그 이름의 하위 cap으로 쓴다: `std.cli`의 `Args`가 그렇다.

/ 모듈: 모듈 경계는 이름이 `#`로 시작하는 폴더다. `#`가 없는 폴더는 모듈을 나누지 않는다. `src/aa.lumo`, `src/bb/bb1.lumo`, `src/bb/bb2.lumo`는 모두 `import pkg`이고, `src/#inner-module/cc.lumo`는 `import "pkg.inner-module" as inner`이다.

  import 경로는 식별자를 `.`로 이은 `import pkg.inner`나 문자열 `import "pkg.inner-module"`로 쓴다. 마지막 조각이 식별자가 아니면 `as 이름`으로 소스에서 쓸 이름을 붙여야 한다. LMIR tag는 backtick으로 감싸므로 `-`를 그대로 담는다: #raw("`pkg.inner-module#Option.some`").

  모듈마다 속한 package가 하나 있고, package는 manifest가 정한다: 그 manifest의 `src` 아래 모듈이 모두 그 package의 것이다. package는 Go의 module path처럼 식별자를 `.`로 이은 경로 하나로 정체성이 정해진다(`x.unicode.normalizer`). 앞 조각은 그룹이다: `x.unicode`는 `x.unicode.normalizer`와 `x.unicode.properties`가 함께 속한 그룹이고, 그룹은 경로의 앞부분일 뿐 따로 선언하지 않는다. import 경로가 가리키는 package는 그 경로의 앞부분과 일치하는 package 경로 중 가장 긴 것이다: `import x.unicode.normalizer.nfc`는 package `x.unicode.normalizer`의 모듈 `nfc`다. 그래서 모듈 이름만 보고 첫 조각을 package로 볼 수는 없다. 저장소에서 package 폴더는 경로 조각을 따라 놓는다(`x/unicode/normalizer/src/#nfc/`). 이 폴더 경로는 관례일 뿐이고, 정체성은 manifest의 이름이 정한다. 컴파일러는 모듈마다 package를 받는다. 프로그램은 닿은 package의 모듈을 `import`하지 않았어도 모두 링크한다(Rust가 crate의 모든 모듈을 컴파일하듯이). 루트 package 밖의 선언은 프로그램이 닿은 것만 LTIR에 남는다.

  manifest가 없으면 package 이름은 매개변수로 넘긴 이름이다. 파일을 여러 개 읽으면 이어 붙여(cat) 모듈 하나로 읽는다.
  미정: 다른 모듈이 내보낸 bundle의 이름을 범위에 풀어 놓는 문법.

/ core: 표준 라이브러리는 Rust처럼 `core`와 `std` 두 층이다. `core`는 OS 없이 runtime만으로 되는 것을 담고, `std`는 그 위에 IO 같은 것을 얹는다. `std`도 toolchain과 함께 배포되고, 다른 package처럼 프로그램이 닿은 선언만 LTIR에 남는다.

  `core`는 toolchain과 함께 배포되는 모듈이다. package 이름 `core`는 쓸 수 없다. 모든 프로그램은 `core`를 링크하며, 프로그램이 닿지 않는 `core`의 선언은 LTIR에 남지 않는다.

  `core`의 함수는 `import core`로 쓴다: `core.not(b)`.

  `core`도 모듈 규칙대로 하위 모듈을 가진다: `#io` 폴더는 모듈 `core.io`이고 `import core.io`로 쓴다. 하위 모듈은 `core`의 prelude를 보고, `core`처럼 implicit cap의 operation을 수행할 수 있다. 하위 모듈의 선언은 prelude에 들지 않는다.

  prelude: `core`가 선언한 타입과 implicit이 아닌 cap은 모든 모듈의 범위에 import 없이 있다: `Bool`, `Ordering`, `Option`, `PartialEq`, `PartialOrd`, `Add`, `Sub`, `Mul`, `Div`, `Rem`, `Neg`, `From`, `FromNearest`, `Into`, `TryFrom`, `TryInto`, `Result`, `TryFromIntError`, `TryFromFloatError`, `Raise`, `Missing`, `Capturable`, `ParseIntError`, `ParseFloatError`, `Utf8Error`, `Vec`, `FromElements`, `Index`, `Holds`. 모듈이 같은 이름을 선언하면 그 선언이 prelude를 가린다. implicit cap은 prelude에 없다.

  `core.io`는 스트림을 값으로 다룬다. 규칙은 하나다: *입출력 연산은 할당하지 않는다.* 읽은 바이트는 부르는 쪽이 준 자리에 담기거나, 스트림이 이미 쥔 것을 빌려준다. 둘 다 안 되면 `.full`이다. 그래서 연산은 모두 `fn!`이 아니라 `fn`이고, 구현은 `AllocError`로 빠져나갈 수 없다. OS 구현은 `std`와 플랫폼이 준다.
  #raw("cap Read { fn read(mut self: Self, mut into: Bytes, most: usize): Filled; }"), #raw("enum Filled { .more, .end, .full, .failed(ReadError) }"). `read`는 `into` 뒤에 1바이트부터 `most`까지 붙이고, 줄 것이 하나도 없을 때만 기다린다. `into`의 자리(`room`)를 넘지 않는다. 자리가 없는 빈 `into`는 스트림이 쥔 바이트의 조각이 될 수 있다: 붙인 것과 같은 값이고 복사가 없다. `most`가 0이거나 붙일 자리가 없으면 `.full`이다. `.more`은 언제나 1바이트 이상이므로 끝, 자리 없음, 진전이 섞이지 않는다.
  #raw("cap BufRead: Read { fn peek(mut self: Self, least: usize): Peeked; }"), #raw("enum Peeked { .bytes(Bytes), .end(Bytes), .full(Bytes), .failed(ReadError) }"). `peek`은 아직 주지 않은 바이트를 적어도 `least`개 보여 주고, 하나도 꺼내지 않는다. 스트림이 먼저 끝나면 남은 것을 모두 담은 `.end`, 다 쥘 수 없으면 쥔 것을 모두 담은 `.full`이다. 본 것을 꺼내는 일은 `read`다. 빌려준 조각은 값이므로 다음 읽기 뒤에도 그대로다.
  #raw("cap Write { fn write(mut self: Self, bytes: Bytes): Option[WriteError]; fn flush(mut self: Self): Option[WriteError]; }"). `write`는 다 받거나 첫 오류를 주고, 그 뒤의 `write`와 `flush`는 같은 오류를 준다. `flush`는 스트림이 쥔 것을 내보낸다.
  오류는 연산마다 닫힌 enum이고 `.os(i32)`가 플랫폼의 오류 코드를 담는다. `ReadError.truncated`는 스트림이 자기 끝에 닿기 전에 끊긴 것(잘린 gzip, 마지막 레코드 없이 닫힌 TLS)이고, `.invalid`는 바이트가 읽는 형식이 아닌 것이다. `WriteError.closed`는 읽는 쪽이 없는 스트림, `.no_memory`는 쥐거나 바꿀 메모리를 얻지 못한 스트림이다.
  나머지는 이 위의 보통 fn이다. #raw("io.copy(mut from, mut to, most): Copied")는 조각을 빌려 그대로 쓰므로 자기 자리가 없고, #raw("struct Copied { count: usize, stop: Stop }")의 #raw("enum Stop { .end, .most, .full, .unread(ReadError), .unwritten(WriteError) }")가 멈춘 까닭이다. #raw("io.read_exact(mut from, mut into, n)"), #raw("io.read_until(mut from, mut into, stop, most)"), #raw("io.skip(mut from, n)")은 `Filled`로 답한다. #raw("io.buffered(inner, memory): Buffered[R]")는 `Read`를 `BufRead`로 만든다. 처음에는 준 메모리만 쓰고, 그보다 많이 보여 달라고 하거나 빌려준 조각이 아직 살아 있으면 늘린다. 늘릴 메모리가 없으면 `.full`이다.

  `std.os`의 `OsString`은 OS가 가진 문자열이다: 인자, 환경 변수, 파일 이름. OS는 Unix에서 바이트만, Windows에서 16비트 단위만 약속하므로 UTF-8이 아닐 수 있다. 규칙은 하나다: OS가 준 것은 받은 그대로 두고, 뜻은 그것을 쓰는 자리가 정한다. 글자가 필요한 자리가 UTF-8인지 보고, 파일을 여는 자리가 그 이름을 쓸 수 있는지 본다. 그 사이에서는 아무것도 바꾸거나 버리지 않으며, U+FFFD로 바꾸는 fn은 두지 않는다.
  #raw("struct OsString { priv form: Form }"), #raw("enum Form { .text(String), .raw(Bytes) }"). `raw`는 UTF-8이 아닌 바이트만 담고 #raw("OsString.from_bytes(bytes: Bytes)")만 만들므로, 같은 바이트의 `OsString`은 꼴도 같다. Windows에서는 홀로 남은 surrogate까지 적는 WTF-8 바이트다. `OsString: From[String]`은 할당하지 않고, `String: TryFrom[OsString]`은 UTF-8이 아니면 `Utf8Error`를 raise한다. `into_bytes`는 바이트를 돌려주고, `PartialEq`는 바이트가 같으면 같다. `escape`는 사람이 읽을 한 줄을 준다: 제어 문자가 없는 글자는 그대로, 나머지는 셸의 `$'a\377'` 꼴로 적어서 서로 다른 이름은 다르게 보인다.

  `std.fs`의 #raw("struct Path { priv text: os.OsString }")는 파일이 있는 자리다. `String`과 `OsString`에서 `From`으로 만들고 `OsString: From[Path]`, `String: TryFrom[Path]`로 되돌린다. 만들 때 정리하지 않는다: `b`가 심볼릭 링크면 `a/b/`와 `a/b`가 다른 파일이고, `a`가 링크면 `a/../b`와 `b`가 다르다. 그래서 `PartialEq`는 적힌 그대로를 비교하고, `..`를 지우는 fn은 없다. 두 경로가 같은 파일인지는 파일 시스템만 안다.
  무엇이 구분자이고 어디까지가 드라이브인지는 프로그램이 도는 플랫폼에 달렸다. 그래서 경로를 읽는 fn은 #raw("cap Paths { fn style(): Style; }")를 요구한다. #raw("enum Style { .posix = 0, .windows = 1 }")이고, `Fs`가 `Paths`의 하위 cap이므로 파일을 다루는 fn은 따로 적지 않는다. #raw("{ with fs.Paths = fs.windows(); path.components() }")은 어디서나 Windows 규칙으로 읽는다.
  #raw("path.components(): Vec[Component]")는 경로의 걸음이다: #raw("enum Component { .prefix(os.OsString), .root, .current, .parent, .name(os.OsString) }"). 거듭된 구분자, 끝의 구분자, 맨 앞이 아닌 `.`는 걸음이 아니다. 그래서 `a//b`, `a/./b`, `a/b/`의 걸음은 같고, 이 차이를 버리고 비교하려는 쪽이 #raw("a.components() == b.components()")라고 적는다. 맨 앞의 `.`는 `current`로, `..`는 `parent`로 남는다. `prefix`는 Windows의 `C:`, `\\server\share`, `\\.\device`, `\\?\name`을 적힌 대로 담고, 드라이브 글자의 대소문자와 구분자의 모양은 같은 것으로 친다. `\\?\` 뒤는 파일 시스템이 받는 그대로이므로 `\`만 구분자이고 `.`도 걸음이다.
  나머지 셋은 이 걸음으로 정의한다. #raw("path.starts_with(base)")는 `base`의 걸음이 모두 `path`의 앞 걸음인지다: `/usrlib`는 `/usr`로 시작하지 않는다. #raw("path.strip_prefix(base): Option[Path]")는 그 뒤에 남은 것을 다음 걸음부터 적힌 그대로 준다: #raw("Path(\"a//b//c/\")")에서 `a`를 떼면 `b//c/`다. #raw("base.join(rest)")의 걸음은 원래 경로의 걸음이다. 남은 것이 드라이브나 공유 폴더로 읽힐 때는 앞에 `.\`를 붙인다: Windows의 `a\C:x`에서 `a`를 떼면 `.\C:x`다. #raw("path.extension(): Option[os.OsString]")은 마지막 걸음이 이름일 때 그 마지막 `.` 뒤다: `a.tar.gz`는 `gz`, `a.`는 빈 것, `.bashrc`는 `none`이다.
  #raw("path.join(next)")은 폴더 `path`에서 `next`를 OS가 읽는 대로다: `next`가 절대 경로면 `next`다. #raw("path.child{Raise[NotAName]}(name)")은 폴더 안의 이름 하나다: 빈 이름, `.`, `..`, 구분자나 NUL이 든 이름, Windows에서 `:`이 들었거나 `.`이나 공백으로 끝나는 이름은 raise한다. #raw("path.split(): Option[(Path, os.OsString)]")은 그 반대로, 마지막 걸음이 이름일 때 그 앞과 이름을 준다. #raw("path.is_absolute()")는 지금 폴더와 드라이브에 상관없이 같은 파일을 가리키는지다. 폴더 안의 심볼릭 링크와 Windows의 `NUL` 같은 장치 이름은 `child`가 막지 않는다.
  걸음, `starts_with`, `extension`은 Rust의 `std::path`와 같다. 일부러 다르게 한 곳: `strip_prefix`는 끝의 구분자를 버리지 않고 `.\`를 붙인다. `split`은 루트의 구분자를 모두 남긴다(`//a`의 폴더는 `//`). `join`은 같은 드라이브의 `C:b`를 지금 있는 폴더에서 읽는다(`C:\a`에 이으면 `C:\a\b`, Rust는 `C:b`).

  `std.fs`는 파일을 `core.io`의 스트림으로 준다. 파일 연산은 `Self`가 없는 cap `Fs`이고, 플랫폼이 구현한다: `main`이 요구하면 runtime이 진입점에 넣는다. #raw("fs.open[P: Into[Path]](path: P)")와 `fs.create`는 #raw("enum Opened { .file(File), .failed(OpenError) }")를 돌려준다. `fs.open("a.txt")`는 할당하지 않는다. 플랫폼은 받은 바이트의 파일을 열고, NUL이 든 것처럼 어떤 파일의 이름도 될 수 없는 경로에는 #raw("OpenError.no_such_name")을 준다. `File`은 `io.BufRead`와 `io.Write`를 구현하고, 그 impl은 `{Fs}`를 요구한다(impl의 effect 항목). 그래서 `File`을 읽거나 쓰는 함수는 `{fs.Fs}`를 적는다. `File`은 drop해도 닫히지 않는다: #raw("fs.close(file)")로 닫는다.
  `File`은 핸들이고, 버퍼는 열린 파일에 딸려 있다. 그래서 `File`을 복사해도 같은 바이트를 만난다. 작은 쓰기는 64 KiB까지 모으고, 넘치면 모은 것과 새 조각을 시스템 호출 한 번으로 낸다. 화면(터미널)에는 줄마다, 기다릴 수 있는 파일을 읽기 전에는 모든 파일에 쓴 것을 내보낸다: 물음이 답보다 먼저 보인다. 표준 오류는 모으지 않고, 앞서 쓴 것이 모두 나간 뒤에 나간다. 기다리지 않는(nonblocking) 핸들은 준비될 때까지 기다린다. 열린 파일의 수는 OS만 막는다.
  `File`은 자기 버퍼의 메모리를 얻지 못해도 멈추지 않는다: 읽기는 부르는 쪽이 준 자리에 바로 담거나 `.full`이고, 쓰기는 모으지 않고 바로 낸다.
  표준 출력을 읽는 쪽이 떠나면(`| head`) 프로그램은 SIGPIPE로 끝난 것처럼 조용히 끝난다(셸이 보는 코드 141). 다른 파이프에서는 `WriteError.closed`다. `main`이 끝날 때 닫지 않은 파일에 쓰지 못한 것이 있으면 runtime이 표준 오류에 `output lost`를 알리고, 종료 코드 0은 1이 된다. `main`이 돌려준 다른 코드와 trap의 101은 그대로다. C에서는 읽어 두고 쓰지 않은 표준 입력을 파일에 돌려놓아서 다음 프로그램이 이어 읽는다. Node에는 파일 위치를 옮기는 호출이 없어 JavaScript에서는 돌려놓지 못한다.
  #raw("cap Send: io.Write { fn send(mut self: Self, mut from: File, most: usize): io.Copied; }")는 파일의 바이트를 프로그램에 들이지 않고 보낼 수 있는 스트림이다. `File`이 구현한다. 나가는 것은 나가는 순간 파일에 있는 바이트라서, 보낸 뒤에 파일을 고치면 고친 것이 나갈 수 있다. 그래서 `io.copy`가 몰래 하지 않고 따로 부른다. Linux에서는 `copy_file_range`나 `sendfile`을 쓰고, 커널이 못 하는 짝과 다른 플랫폼에서는 읽고 쓴다.

  표준 스트림은 `std.fs`의 #raw("enum Stream { .input, .output, .error }")와 #raw("fs.standard(stream: Stream): File")로 연다. 플랫폼 `Fs`의 #raw("fn standard(stream: i32): i32")가 표준 입력, 출력, 오류(0, 1, 2)의 핸들을 준다. `std.io`는 이것을 #raw("io.stdin()"), #raw("io.stdout()"), #raw("io.stderr()")로 주고, 텍스트 한 줄을 표준 출력에 쓰는 #raw("io.println{fs.Fs}(text: String)")을 둔다. `println`은 쓰기 오류를 무시한다: std는 `Trap`을 수행할 수 없다. `File`에 쓴 것은 `main`이 끝나거나 trap할 때 runtime이 내보낸다. 프로그램이 밖으로 내는 것은 `File`에 쓴 것과 종료 코드(`main`의 결과, LTIR 설계의 runtime 항목)뿐이다.

  `std.cli`는 프로그램이 받은 인자를 #raw("cap Args: collections.List[os.OsString] {}")로 준다. `Args`를 요구하는 fn은 `List[os.OsString]`의 operation을 `Args`의 것으로 쓴다(상위 cap 항목): #raw("fn main{cli.Args, fs.Fs}() = io.println(cli.Args.len().to_string())"). 프로그램 이름은 인자가 아니므로 `cli.Args.get(0)`이 첫 인자다. 플랫폼이 구현하고, `main`이 요구하면 runtime이 진입점에 넣는다. 테스트는 #raw("with cli.Args { fn len(): usize = …; fn get(at: usize): os.OsString = …; };")로 바꾼다.

  `lumo run`과 `lumo test`는 `--` 뒤의 것을 그대로 인자로 넘긴다: `lumo run a.lumo -- .name in.json`. 인자는 받은 바이트 그대로다. Node는 UTF-8이 아닌 바이트를 U+FFFD로 바꿔서 주므로, JS에서는 인자에 U+FFFD가 있을 때 runtime이 원래 바이트를 `/proc/self/cmdline`이나 Node의 진단 보고서에서 찾는다. 어디에도 없으면(Windows) 다른 이름으로 시작하지 않고 trap한다. Node는 자식 프로세스에 UTF-8만 넘길 수 있으므로, C 타겟의 `lumo run`과 다시 시작하는 `vesta run`은 UTF-8이 아닌 인자가 있으면 `/bin/sh`가 그 바이트를 적은 뒤 `exec`로 프로그램이 되게 한다. 프로그램은 셸의 프로세스, 입출력, signal을 그대로 받는다.

  옵션은 std가 아니라 공식 package `x.optparse`가 읽는다: #raw("struct Cat { number: Bool, files: Vec[fs.Path] }")처럼 struct는 필드 모두, enum은 variant 하나이고, 필드의 타입이 몇 번 나와도 되는지를 정한다. 어떤 단어가 옵션의 값인지는 선언한 단어 수만으로 정하고 생김새를 보지 않는다. 그래서 어떤 글자든 값으로 넘길 수 있다.

  `std.test`는 테스트를 돕는다. JUnit, TestNG, pytest, vitest, Go의 `testing`에서 골랐다. 테스트는 `#[test]`를 붙인 fn이고, 타입 매개변수와 값 매개변수와 결과가 없다: #raw("#[test] fn keys_in_order{test.Test}() = test.assert_eq(map.len(), 3)"). 테스트가 쓰는 cap은 #raw("cap Test { fn! fail(failure: Failure): !; fn! skip(reason: String): !; fn check(failure: Failure); fn note(key: String, value: String); }")이고, 실패는 #raw("struct Failure { message: String, compared: Option[(String, String)] }")다. `fail`은 테스트를 그 자리에서 끝낸다(JUnit의 assertion, Go의 `t.Fatal`). `check`는 실패를 적고 계속한다(vitest의 `expect.soft`, Go의 `t.Error`). `skip`은 테스트를 건너뛴 것으로 끝낸다(JUnit의 assumption, `pytest.skip`). `note`는 결과에 붙는 이름과 값이다(pytest의 `record_property`). `compared`는 기대한 값과 실제 값을 서식 없이 따로 담는다. diff는 호스트가 그린다(JUnit의 `AssertionFailedError`, chai의 `expected`와 `actual`).

  `std.test`는 `Test` 위에 #raw("test.assert{Test}(condition: Bool, message: String)")와 #raw("test.assert_eq[T: PartialEq + Shown]{Test}(actual: T, expected: T)")를 둔다. #raw("cap Shown { fn! shown(self: Self): String; }")는 `std.test`가 정수 타입, 실수 타입과 `String`에만 구현한다. 글로 쓰는 것은 할당하므로 `fn!`다. 값을 글로 쓰는 cap이 core에 생기면 그것으로 바꾼다. 실패해야 통과하는 테스트(pytest의 `xfail`, Rust의 `should_panic`)는 따로 두지 않는다: `Test`를 다른 impl로 채우면 된다.

  `lumo test`는 파일의 `#[test]` fn마다 #raw("test.begin(\"name\"); { with test.Test = test.reporting(); name() }; test.end()")을 차례로 하는 `main`을 만든다. 그 `main`의 요구는 `test.TestReporter`와, 테스트들이 `Test` 밖에 요구한 cap이다. 파일이 `main`을 선언하면 오류다. `reporting`은 `Test`를 `abort ()`로 구현한 이름 있는 impl이다. 그 `with`가 테스트 하나의 경계이고, 절은 일어난 일을 호스트에 알린다. 테스트 fn을 값으로 받는 #raw("test.run(name, body: box fn{Test}() -> ())")은 effect가 있는 fn 타입을 lowering할 수 있게 되면 둔다. 호스트에 알리는 cap은 #raw("cap TestReporter { fn start(name: String); fn failure(message: String); fn compared(expected: String, actual: String); fn note(key: String, value: String); fn skip(reason: String); fn finish(); }")다. JUnit의 실행 리스너처럼 사건을 차례로 받는다. 프로그램 밖의 구현은 abort하지 않으므로(외부 구현 항목), 호스트가 `Test`를 바로 구현하지는 않는다. `compared`는 바로 앞의 `failure`에 붙는다. 테스트의 결과는 `failure`가 하나라도 있으면 실패, `skip`이 있으면 건너뜀, 둘 다 없으면 통과다.

  runtime은 `lumo test`에서 `main`이 `TestReporter`를 요구할 때만 `TestReporter`를 준다. `lumo run`은 `TestReporter`를 요구하는 `main`을 build하지 않는다. LTIR와 LMIR 프로그램은 테스트하는 `main`을 직접 적는다: `std.test`의 `TestReporter`는 LTIR에서 `_L3std4test12TestReporter`다. runtime의 `TestReporter`는 보고를 표준 출력에 쓴다. `start`는 `test 이름`, `failure`는 `  failed: 메시지`, `compared`는 `    expected: 값`과 `    actual: 값`, `note`는 `  키: 값`, `skip`은 `  skipped: 이유`를 한 줄씩 쓰고, `finish`는 결과 `  ok`, `  FAILED`, `  skipped` 중 하나를 쓴다. `main`이 끝나면 `N passed, M failed, K skipped`를 쓴다. 이때 종료 코드는 `main`의 결과가 아니라 runtime이 정한다: 실패한 테스트가 있으면 1, 없으면 0이다. `start` 뒤 `finish` 전에 trap하면 runtime은 `  crashed`를 쓰고 trap처럼 코드 101로 끝난다. 남은 테스트는 돌지 않는다. 실패한 위치는 아직 알리지 않는다: 호스트는 테스트 이름만 안다.

  `core`는 #raw("enum Bool { .false, .true }"), #raw("enum Ordering { .less = -1, .equal = 0, .greater = 1 }"), #raw("enum Option[T] { .none, .some(T) }"), #raw("enum Result[T, E] { .ok(T), .err(E) }")를 선언한다.

  `core`는 비교 cap #raw("cap PartialEq { fn eq(left: Self, right: Self): Bool; }")와 #raw("cap PartialOrd { fn partial_cmp(left: Self, right: Self): Option[Ordering]; }")를 선언한다. `partial_cmp`는 비교할 수 없는 두 값(float의 NaN 같은)에 `.none`을 돌려준다. 정수의 구현은 implicit cap `Compare`로, 실수의 구현은 `FloatCompare`로 비교한다. `Eq`와 `Ord`는 `PartialEq`와 `PartialOrd`의 하위 cap으로 넣는다. 아직 넣지 않았다. 실수는 둘을 구현하지 않는다. 분기는 `match`나 `if`로 한다(if 항목): #raw("if b { … } else { … }").

  비교 연산자: `a == b`, `a != b`, `a < b`, `a <= b`, `a > b`, `a >= b`는 `core`의 함수 `eq`, `ne`, `lt`, `le`, `gt`, `ge`를 부른다(Rust의 `PartialEq`, `PartialOrd` 메서드 이름). `eq`와 `ne`는 `PartialEq`를, 나머지는 `PartialOrd`의 `partial_cmp`를 쓰고, `partial_cmp`가 `.none`이면 거짓이다. 비교는 산술 연산자보다 나중에 계산하고 이어 쓸 수 없다: `a < b < c`는 오류다.

  `core`는 산술 cap #raw("cap Add[R] { type Output; fn add(left: Self, right: R): Output; }")와 같은 꼴의 `Sub`(`sub`), `Mul`(`mul`), `Div`(`div`), `Rem`(`rem`)을 선언한다(Rust의 `core::ops`). 단항 연산자의 cap은 #raw("cap Neg { type Output; fn neg(value: Self): Output; }")다.

  산술 연산자: `a + b`는 #raw("<typeof(a) as Add>.add(a, b)")다. `Self`는 `a`의 타입이고 `R`는 `b`의 타입이다. instance는 UFCS의 cap operation 층과 같은 방법으로 찾는다: 둘러싼 함수의 bound를 먼저 보고, 없으면 보이는 이름 없는 impl을 보며, `with`가 고른 impl이 둘보다 먼저다(구현 찾기 항목). 모듈이 같은 이름의 cap을 선언해도 연산자는 `core`의 cap을 쓴다. `-`, `*`, `/`, `%`는 각각 `Sub.sub`, `Mul.mul`, `Div.div`, `Rem.rem`이다. 결과 타입은 고른 instance의 `Output`이며, 피연산자의 타입이 정해지면 그 자리에서 정해진다: #raw("let m = a + b; m.cents"). 예: #raw("impl Money: Mul[i64] { type Output = Money; fn mul(left: Money, right: i64): Money = …; }"), #raw("fn twice[T: Add[T]](x: T): Add[T, T].Output = x + x"). 단항 `-a`는 같은 방법으로 찾은 #raw("<typeof(a) as Neg>.neg(a)")다. 수 리터럴 앞의 `-`는 리터럴의 일부다: `let x: i8 = -128`은 된다. 부호 없는 정수에는 `Neg`가 없다.

  인덱스 연산자: `a[i]`는 #raw("<typeof(a) as Index>.index(a, i)")다. `core`는 #raw("cap Index[I] { type Output; fn index(self: Self, at: I): Output; }")를 선언한다(Rust의 `core::ops::Index`). instance 찾기와 결과 타입은 산술 연산자와 같다. 호출, `.`처럼 후위로 붙고 왼쪽부터 묶는다: `m[i][j]`, `v[i].x`. `a[i] = e`는 미정이다. 그때까지는 `set`을 쓴다. 식 뒤의 `[…]` 다음에 `#{`가 오면 `[…]`는 원소 리터럴 접두사의 타입 인자다: #raw("Vec[i32]#{1}"). 다음에 호출의 `(`가 오면 부르는 fn의 타입 인자다(타입 인자 항목).

  `a`가 정수나 실수 타입(또는 아직 타입이 정해지지 않은 수 리터럴)이면 Rust의 built-in 연산자처럼 `R`와 `Output`도 `a`의 타입이다. 그래서 `u8` 자리의 `1 + 2`는 `u8`끼리의 덧셈이고, `x: f32`일 때 `x / 2`의 `2`는 `f32`다. 찾기는 같으므로 `with`가 고른 impl은 수의 연산자에도 쓰인다.

  컴파일러는 프로그램이 쓰는 정수 타입마다 다섯 산술 cap을 implicit cap `IntAdd`, `IntSub`, `IntMul`, `IntDiv`, `IntRem`으로 구현한 impl을 `core`에 넣는다(정수 연산 절). Rust가 매크로로 만드는 impl과 같은 자리다. 이 impl은 보통 impl이라 `u7`도 `u8`과 같은 구현 찾기로 찾는다. `PartialEq`, `PartialOrd`(`Compare`), 아래의 `From`, `TryFrom`, 십진 문자열 fn도 같다. 부호 있는 정수의 `Neg`는 0에서 빼는 것이라 최솟값에서 trap한다. 실수 타입의 impl도 프로그램이 그 타입을 쓸 때 컴파일러가 넣는다(실수 연산 절). `core`는 `String`에 `Add[String]`을 구현한다: `"a" + "b"`는 이어 붙인 `String`이다. `add`는 `fn!`가 아니므로 이 impl은 메모리가 모자라면 `trap_on_oom()`으로 trap한다. 메모리 부족을 받으려면 `core.concat`을 쓴다.

  변환 cap: `core`는 #raw("cap From[T] { fn from(value: T): Self; }")와 #raw("cap Into[T] { fn into(self: Self): T; }")를 선언한다(Rust의 `core::convert`). `From` impl은 Rust처럼 값을 잃지 않고 실패하지 않으며, 변환한 값은 원래 값과 같은 것을 뜻한다. 그래서 `1`은 `"1"`이 되지 않는다. `core`는 두 blanket impl #raw("impl[T] T: From[T]")와 #raw("impl[T, U: From[T]] T: Into[U] { fn into(self: T): U = From.from(self); }")를 둔다: 모든 타입은 자기로 변환되고, `From`을 구현하면 `Into`가 따른다. 그래서 타입은 `From`을 구현하고, 변환할 수 있는 인자를 받는 bound는 `Into`를 요구한다: #raw("fn f[T: Into[i64]](x: T): i64 = x.into()"). 결과 타입은 받는 자리가 정하거나, 타입 이름으로 한정한 호출이 정한다(호출 절의 타입 한정 operation): #raw("let y: i64 = x.into()"), #raw("i64.from(x)").

  정수 사이의 `From`은 Rust처럼 모든 플랫폼에서 원래 타입의 값을 다 담는 타입으로만 있다: 원래 타입의 범위가 대상 타입의 범위 안에 든다. `usize`와 `isize`는 16비트일 수 있으므로 대상일 때는 `u16`, `i16`으로 보고, 원래 타입일 때는 어디로도 넓히지 않는다. 예: `u8` → `u16`, `usize`, `i16`; `i7` → `i8`, `isize`; `u32` → `u64`, `i64`. 기존 10개 타입 사이의 쌍은 Rust의 것과 같다. 이 impl은 implicit cap `IntCast`의 `cast`를 수행한다.

  실패할 수 있는 변환: #raw("cap TryFrom[T] { type Error; fn try_from{Raise[Error]}(value: T): Self; }")와 #raw("cap TryInto[T] { type Error; fn try_into{Raise[Error]}(self: Self): T; }")(Rust의 `TryFrom`, `TryInto`). 실패는 결과 타입이 아니라 operation의 effect `Raise[Error]`다(실패 항목). blanket impl #raw("impl[T, U: TryFrom[T]] T: TryInto[U] { type Error = TryFrom[U, T].Error; fn try_into(self: T): U = TryFrom.try_from(self); }")가 `TryFrom`에서 `TryInto`를 준다. `TryFrom`은 `From`이 있는 쌍을 포함해 프로그램이 쓰는 서로 다른 정수 타입의 모든 순서쌍에 있다. `Error`는 #raw("struct TryFromIntError")이고, 값이 대상 타입의 범위 밖이면 #raw("Raise.raise(TryFromIntError)")를 수행한다: #raw("{ with Raise[TryFromIntError] = Result.capture(); u8.try_from(300i32) }")는 #raw("Result.err(TryFromIntError)"), `300i32` 대신 `200i32`이면 #raw("Result.ok(200)")이다. 이 impl은 `IntCast`의 `try_cast`를 수행한다. 같은 타입 사이(`i32` → `i32`)의 `TryFrom`은 없다.

  반올림하는 변환: `From`은 값을 잃지 않으므로, 가장 가까운 값으로 반올림하는 변환은 다른 cap #raw("cap FromNearest[T] { fn from_nearest(value: T): Self; }")이다. 실수 타입과 다른 수 타입 사이의 변환은 셋이다. `From`은 대상이 원래 타입의 모든 값을 담을 때만 있다: `f32` → `f64`, `i32` → `f64`, `i16` → `f32`. `usize`, `isize`에서는 없다. `FromNearest`는 어느 수 타입에서나 실수 타입으로 있다: #raw("f32.from_nearest(x)"). `TryFrom`은 양쪽으로 있고 `Error`는 #raw("struct TryFromFloatError")다: 대상 타입에 같은 수가 있으면 그 값이고, 없으면 raise한다. 그래서 `i32.try_from(0.5)`는 raise하고, 소수 부분을 버리려면 먼저 #raw("x.trunc()")로 적는다. NaN은 실수 타입 사이에서는 NaN이고, 정수로는 raise한다. `From`이 없는 쌍에 `from`을 쓰면 오류가 나머지 두 변환을 알린다.

  십진 문자열(1.0 전까지의 임시 장치): 정수 타입마다 type impl fn #raw("fn to_string(self: Self): String")과 #raw("fn parse{Raise[ParseIntError]}(text: String): Self")가 있다: #raw("n.to_string()"), #raw("i32.parse(\"-42\")"). 서식과 파싱의 cap이 생기면 그것으로 바꾼다. `to_string`은 십진수로 쓰고, 음수는 `-`로 시작한다. `parse`는 Rust의 `str::parse`가 받는 것을 받는다: 부호 하나(`+`, 부호 있는 타입이면 `-`도)를 붙일 수 있는 십진 숫자열. 그 밖의 문자열은 Rust의 `IntErrorKind`처럼 실패 종류를 raise한다: #raw("enum ParseIntError { .empty, .invalid_digit, .pos_overflow, .neg_overflow }"). 빈 문자열은 `.empty`, 숫자가 아닌 문자와 부호뿐인 문자열(부호 없는 타입의 `-` 포함)은 `.invalid_digit`, 최댓값보다 큰 값은 `.pos_overflow`, 최솟값보다 작은 값은 `.neg_overflow`다. `to_string`은 할당하므로 `fn!`다. 둘은 implicit cap `Decimal`의 `itoa`와 `atoi`를 수행한다.

  실패: `core`는 실패를 enum이 아니라 cap #raw("cap Raise[E] { fn! raise(error: E): !; }")로 둔다(Effekt의 `Exception[E]`, Koka의 `exn`). 실패할 수 있는 fn은 실패를 결과 타입이 아니라 effect에 적는다: #raw("fn parse{Raise[ParseIntError]}(text: String): Self"). 성공 값은 결과 타입 그대로이고, `raise`는 그 instance를 고른 가장 가까운 `with`까지 간다. 값이 없다는 실패에는 따로 cap을 두지 않고 #raw("struct Missing")을 raise한다: `Raise[Missing]`. `Option[T]`와 `Result[T, E]`는 실패를 값으로 담는 데이터 타입이다.

  capture: `Option`과 `Result`는 타입 impl 안에 이름 있는 impl `capture`를 둔다(타입 impl 항목): #raw("impl[T] Option[T] { impl capture[E]() = Raise[E] abort Option[T] { fn! raise(error: E): ! = abort Option.none; }; }"), #raw("impl[T, E] Result[T, E] { impl capture() = Raise[E] abort Result[T, E] { fn! raise(error: E): ! = abort Result.err(error); }; }"). `Option.capture()`는 오류를 버린다(Rust의 `.ok()`). 성공 값은 `with`의 capture 규칙(impl 고르기 항목)이 #raw("cap Capturable[T] { fn pure(value: T): Self; }")(Haskell의 `pure`)로 담는다. `core`는 #raw("impl[T] Option[T]: Capturable[T]")(`Option.some`)와 #raw("impl[T, E] Result[T, E]: Capturable[T]")(`Result.ok`)를 둔다. 예: #raw("let n = { with Raise[ParseIntError] = Result.capture(); i32.parse(s) }")에서 `n`은 `Result[i32, ParseIntError]`이고, #raw("let m = { with Raise[ParseIntError] = Option.capture(); i32.parse(s) }")에서 `m`은 `Option[i32]`다. 실패를 trap으로 바꾸려면(Rust의 `unwrap`) #raw("impl trap_on_raise[E]() = Raise[E] { fn! raise(error: E): ! = Trap.trap(); }")를 고른다: #raw("{ with Raise[ParseIntError] = core.trap_on_raise(); i32.parse(s) }").

  `core`는 정수와 실수 타입마다, 그리고 `Bool`, `Ordering`, `Option[T]`에 `PartialEq`와 `PartialOrd`를 구현한다. 정수는 `Compare`로 비교한다. `Bool`과 `Ordering`은 선언 순서로(`false < true`, `less < equal < greater`), `Option`은 `none`이 모든 `some`보다 작다. `Vec[T]`는 `T: PartialEq`일 때 `PartialEq`만 구현한다: 길이가 같고 차례로 원소가 같으면 같다.

  implicit cap: `#[builtins.implicit]`를 붙인 cap은 `{Effects}`에 적지 않아도 요구된다(정수 연산의 RuntimeCapabilities). 이것은 언어의 성질이므로 core가 정하고, 플랫폼마다 달라지지 않는다. 그래서 같은 소스는 어느 플랫폼에서나 같은 LTIR 타입을 갖는다. implicit cap은 LTIR에서 모듈 이름을 붙이지 않은 자기 이름을 쓴다: `Trap`, `IntAdd`, `Compare`. 소스는 implicit cap을 `{Effects}`에 적을 수 없다.

  operation은 effect를 가질 수 있다: #raw("#[builtins.implicit] cap IntAdd[R, O] { fn trapping_add{Trap}(left: Self, right: R): O; }"), #raw("cap TryFrom[T] { type Error; fn try_from{Raise[Error]}(value: T): Self; }"). effect는 cap의 타입 매개변수와 연관 타입을 쓸 수 있다. operation을 수행하는 쪽은 instance의 타입 인자와 연관 타입을 넣은 그 effect를 요구한다: `u8.try_from(x)`는 `Raise[TryFromIntError]`를 요구한다. impl의 fn은 effect를 적지 않고(impl 항목), 그 절 본문은 operation의 effect를 쓴다.

  `!`: 돌아오지 않는 계산의 결과 타입이다(Rust의 never). fn 선언, operation, fn 타입의 결과에 적는다: #raw("fn out_of_memory(size: usize): !"). 결과가 `!`인 호출식은 어느 타입 자리에도 맞는다: #raw("match o { Option.some(v) => v, Option.none => AllocError.out_of_memory(0) }"). `!` 값을 만드는 식은 없으므로, 결과가 `!`인 fn의 본문은 모든 경로가 결과가 `!`인 호출로 끝나야 한다. LMIR에서도 `!`이다. 발산은 결과가 `!`인 operation에서만 생긴다.

  `#[builtins.trap]`을 붙인 operation은 결과가 `!`이고, abort하지 않고 프로그램을 끝낸다: #raw("#[builtins.implicit] cap Trap { #[builtins.trap] fn trap(): !; }"). 그 밖의 `!` operation은 프로그램을 끝낼지 그 cap의 구현이 정한다.

  implicit cap의 operation은 `core` 안에서만 수행한다: #raw("Compare.compare(left, right)"). 다른 모듈에서는 연산자가 `core`의 impl을 거쳐 그 operation에 닿는다. `core`는 결과가 `!`인 operation도 수행할 수 있다: #raw("Trap.trap()").

  공급: 어떤 cap을 플랫폼이 직접 주는지는 core가 아니라 플랫폼이 정한다. 예: OS 개발용 플랫폼은 `Trap`을 주지 않을 수 있다. 플랫폼이 주지 않는 cap은 다른 cap처럼 build가 외부 구현을 넣는다(외부 구현 항목). 미정: 플랫폼이 공급하는 cap을 적는 자리.

/ 할당: 동적 할당이 가능한 할당기는 cap이다.

  셀을 만드는 Lumo 식은 payload가 있는 재귀 enum의 variant, 무엇이든 캡처하는 클로저와 `box`다. 이런 식이 있는 함수는 implicit cap `Alloc`을 요구하고, 그 값은 `Alloc`을 캡처한다(LTIR 셀 할당 항목). 소스에는 적지 않는다: lowering이 box의 capture처럼 추론해 LTIR의 capture 집합으로 적는다.

  할당한 값은 자기 할당기 cap을 쥔다. drop은 그 cap으로 free를 부른다. 그래서 drop하는 자리에는 할당기 요구가 생기지 않는다. 할당한 값은 할당기 cap을 캡처하므로 locality가 그 scope다. 예: `Vec at {a}`

  할당기의 free 연산은 abort할 수 없다. drop은 어디서나 일어나므로 `free`는 막히지 않고 재진입해도 안전해야 한다. 이것은 타입이 아니라 `Owner`를 구현하는 쪽의 약속이다. 락이 필요한 할당기는 해제를 큐에 넣고 나중에 처리한다.

  이 제약은 LTIR의 operation 타입으로 적는다: free operation은 `fn!`가 아닌 `fn`이다.

  미정: 다른 값의 표현.

/ pluggable lowering: Lumo의 lowering 규칙은 pluggable하다. 예: Python으로 lowering한다면 수의 기본 타입은 `ibig`이다.

  lowering은 타겟을 알지 않는다. 대신 build config를 노출하며, lowering 규칙은 그 build config를 따른다.

  build config가 고른 기본 타입은 LTIR에 구체 타입으로 남는다. 다른 build config로 빌드한 LTIR과는 그 구체 타입으로 interop한다. 예: `i32`가 기본인 config로 빌드한 LTIR의 값은 다른 config에서도 `i32`로 받는다.

  build config에는 `RuntimeCapabilities`를 둔다. 플랫폼별 capability 구현을 주입하는 창구다. 어떤 cap이 RuntimeCapabilities인지는 core의 implicit cap이 정하고, 플랫폼은 그 구현을 준다.

  `RuntimeCapabilities`가 주는 cap은 Lumo 소스의 `{Effects}`에 적지 않는다. lowering이 LMIR 시그니처에 채운다.

  미정: build config의 형태와 노출 방식.

== 데이터 정의

/ 튜플: 튜플은 이름 없는 원소를 차례로 담은 값이다. 식은 `(a, b)`, 타입은 `(A, B)`로 쓴다. `()`는 원소가 없는 튜플이고 그 타입도 `()`다.

  원소가 하나인 튜플은 `,`를 붙인다: 식 `(a,)`, 타입 `(A,)`. `,` 없는 `(a)`는 괄호로 묶은 식 `a`이고, `(A)`는 타입 `A`다. 원소가 둘 이상이면 마지막 `,`는 생략할 수 있다: `(a, b,)`는 `(a, b)`다.

  원소는 위치로 꺼낸다: `t.0`, `t.1`. `.` 뒤의 위치는 접미사와 `_`가 없는 10진 정수다. lexer는 `.` 바로 뒤의 수를 위치로 읽는다: `t.0.1`은 `(t.0).1`이고 수 `0.1`이 아니다. 위치가 원소 수 이상이면 오류다.

  튜플은 패턴으로도 푼다: #raw("match t { (x, Option.some(y)) => …, (_, Option.none) => … }"). `..`는 남은 원소를 drop한다: `(x, ..)`.

  `let`은 실패할 수 없는 패턴을 받는다: `let (x, y) = pair;`. 실패할 수 없는 패턴은 변수 패턴, `_`, 원소가 모두 실패할 수 없는 튜플 패턴, 그리고 variant가 하나뿐인 enum의 variant 패턴 가운데 필드 패턴이 모두 실패할 수 없는 것이다: #raw("let Point { x, .. } = p;"). variant가 여럿인 enum의 variant 패턴은 `let`에 쓸 수 없다. 다만 or-pattern은 대안이 모두 합쳐 모든 경우를 덮으면 실패할 수 없는 패턴이다: #raw("let (Shape.a(x) | Shape.b(x)) = s;")(match 항목의 or-pattern).

  lowering은 Lumo 튜플을 같은 원소의 LMIR 튜플로 보낸다: `(a, b)`는 `(a, b)`, `(a,)`는 `(a)`, `()`는 `()`가 된다. 위치로 꺼내기와 `let` 패턴은 LMIR `match`의 튜플 패턴이 된다.

/ 타입 별칭: `type Name[TyParams] = T`는 타입 `T`에 이름을 준다: `type Pair[A] = (A, A)`, `type Cb[A] = box fn(A)`. 타입 매개변수가 없으면 `[]`를 생략한다: `type Point = (i64, i64)`.

  별칭은 새 타입이 아니다. `Point`와 `(i64, i64)`는 같은 타입이고 서로 대입할 수 있다. 새 타입이 필요하면 variant 하나짜리 `enum`을 쓴다.

  별칭은 자기 자신을 직접이든 다른 별칭을 거쳐서든 가리킬 수 없다. 재귀 타입은 `enum`으로 정의한다.

  lowering은 별칭을 쓴 자리마다 정의로 펼친다. LMIR에는 Lumo 별칭이 남지 않는다.

/ enum: 데이터는 `enum`으로 정의한다. 타입 매개변수를 넣을 수 있다.

  표기: #raw("enum Name { .variant, .variant(Unnamed, Field, Types), .variant { named: Field, types: Here }, ... }")

  필드 없는 variant는 `.b`로만 쓴다. 선언, 생성, 패턴에서 `.b()`와 `.b {}`는 오류다.

  판별값: field 없는 variant만으로 된 enum은 variant마다 판별값을 적을 수 있다: #raw("enum Ordering { .less = -1, .equal = 0, .greater = 1 }"), #raw("enum Switch { .off = false, .on = true }"), #raw("enum Color { .red = \"red\", .green = \"green\" }"). 판별값은 프로그램 밖과 주고받을 때의 표현이며, 정수, `false`·`true`, 문자열 가운데 하나다. 한 enum의 판별값은 모두 같은 종류이고 서로 달라야 한다. 하나라도 적으면 모든 variant가 판별값을 가진다. 정수는 Rust처럼 적지 않은 variant가 앞 variant의 값에 1을 더한 값이고 첫 variant는 0이며, `i32`에 들어가야 한다. 정수는 접미사 없이 적고 앞에 `-`를 붙일 수 있다. 문자열과 `false`·`true`는 다음 값이 없으므로 모든 variant에 적는다. 문자열에는 접두사와 보간을 쓸 수 없다. lowering은 판별값을 tag 철자 끝에 붙인다: #raw("`core#Ordering.less=-1`"), #raw("`m#Switch.on=true`"), #raw("`m#Color.red=\"red\"`"). field 없는 variant만으로 된 enum이 판별값을 하나도 적지 않으면(struct는 빼고) C 백엔드가 쓸 번호를 선언 순서대로 0부터 가지며, lowering은 `~` 뒤에 붙인다: #raw("`m#Color.red~0`"). 이 번호는 프로그램 밖의 값이 아니다. field가 있는 variant를 하나라도 가진 enum과 struct의 tag는 이름뿐이다. JS 백엔드는 적은 판별값(`=`)만 원시값으로 쓰고 나머지는 객체로 만들며(LIPIR 문서의 JS 항목), C 백엔드는 정수 판별값과 번호를 표현에 쓴다. Lumo 소스에서 enum 값을 판별값으로 바꾸는 방법은 아직 없다.

  variant는 풀네임으로 만든다: `Option.none`, `Option.some(x)`, `Shape.rect { w: 1, h: 2 }`. 축약 `.some(x)`는 이를 허용하는 추론과 함께 나중에 둔다.

  이름 붙은 필드는 LMIR의 위치 필드로 lowering한다. 위치 순서는 컴파일러가 정하며 선언 순서와 다를 수 있다(packing 등). 그래서 타입 선언의 원소에는 field 이름을 태그로 붙인다: #raw("(`m#Point.Point`, `x`: i32, `y`: i32)").

  필드 접근: variant가 하나뿐인 enum의 값은 이름 붙은 필드를 `a.w`로, 이름 없는 필드를 튜플처럼 위치 `a.0`으로 꺼낸다. variant가 여럿인 enum에는 쓸 수 없고 `match`로 푼다. 꺼낸 필드가 `box fn`이면 `(a.f)()`로 부른다. 괄호 없는 `a.f()`는 UFCS 호출이다(호출 절). 필드 이름과 타입 impl fn의 이름은 같아도 된다. lowering은 `a.w`를 #raw("match a { T.v { w, .. } => w }")로 바꾼다.

/ struct: #raw("struct Name[TyParams] { field: Type, … }")는 variant가 하나이고 그 이름이 타입 이름과 같은 enum의 설탕이다: #raw("struct Point { x: i64, y: i64 }")는 #raw("enum Point { .Point { x: i64, y: i64 } }")이다. 이름 없는 필드와 필드 없는 꼴도 같다: #raw("struct Meters(i64)")는 #raw("enum Meters { .Meters(i64) }"), #raw("struct Unit")은 #raw("enum Unit { .Unit }")이다. 필드 없는 struct에 `()`나 `{}`를 붙이면 오류다.

  만들 때와 패턴에서는 variant 이름을 생략한다: `Point { x: 1, y: 2 }`, `Meters(5)`, `Unit`, #raw("let Point { x, .. } = p;"), #raw("let Meters(m) = d;"). variant가 하나뿐이므로 이 패턴은 실패하지 않고 `let`에 쓸 수 있다. 필드는 `p.x`, `d.0`으로 꺼낸다. 그 밖의 규칙은 enum과 같다. 재귀하면 `mu`가 되고, 타입 impl과 cap impl을 붙일 수 있다.

/ priv: 필드 앞에 `priv`를 붙이면 그 필드는 선언한 모듈 밖에서 보이지 않는다: #raw("struct Bytes { priv region: Region, priv start: usize, priv len: usize }"), #raw("struct Meters(priv i64)"). enum variant의 필드에도 같다. `priv`가 없는 필드는 공개다. 같은 패키지의 하위 모듈도 다른 모듈이다: `core.io`는 `core`의 `priv` 필드를 볼 수 없다.

  모듈 밖에서는 `priv` 필드에 닿는 것이 모두 오류다. 필드 접근 `a.w`와 `a.0`, place `m.w`(대입과 `mut` 인자), 그 필드를 적은 패턴이 그렇다. `..`로 건너뛰는 것은 된다: #raw("let Point { x, .. } = p;")는 `y`가 `priv`여도 된다. 위치 필드 패턴은 모든 위치를 적으므로 `priv` 위치 필드가 있으면 `_`로도 쓸 수 없다. 값을 만들려면 모든 필드를 적어야 하므로, `priv` 필드가 하나라도 있는 variant는 모듈 밖에서 만들 수 없다. 그런 값은 선언한 모듈의 함수로 만든다: #raw("impl Meters { fn new(m: i64): Self = Meters(m); }").

  타입 impl과 cap impl의 fn은 그 블록을 쓴 모듈의 것이다. 선언한 모듈의 타입 impl은 `priv` 필드를 보고, 다른 모듈의 ext impl과 cap impl은 보지 못한다. 미정: 함수, 타입, cap의 가시성.

  재귀 enum은 LMIR `mu` 타입으로 lowering한다: #raw("enum List[T] { .nil, .cons(T, List[T]) }")는 `mu l. nil | cons(T, l)` 꼴이다. lowering은 variant를 만드는 자리에 `roll`을, `match` 대상에 `unroll`을 넣는다. Lumo 소스는 `roll`과 `unroll`을 적지 않는다. 서로 재귀하는 enum은 `mu`를 중첩한다.

/ match: `match`는 앞에 쓴다: `match opt { … }`. 대상은 `match`와 `{` 사이의 식 전체다: `match a + b { … }`.

  대상 뒤의 `{`는 언제나 갈래를 연다. 대상에서 이름 붙은 field로 variant를 만들려면 괄호로 감싼다: #raw("match (Shape.rect { w: 1, h: 2 }) { … }").

  갈래는 `패턴 => 식`이고 `,`로 구분한다. 마지막 `,`는 생략할 수 있다: #raw("match opt { Option.some(x) => x + 1, Option.none => 0 }").

  패턴은 variant 패턴(`Option.some(x)`, `Shape.rect { w, h }`), 튜플 패턴(`(x, y)`), 변수 패턴(`x`), 와일드카드 `_`, 정수 패턴(`0`, `-1`, `255u8`), or-pattern(`A | B`)이다. variant 패턴 안에 패턴을 중첩할 수 있다: `Option.some(Option.some(x))`. `..`는 남은 field를 drop한다: `Pair.p(x, ..)`, `Shape.rect { w, .. }`.

  이름 붙은 field 패턴은 `field: 패턴`과 축약 `field`를 받는다: `Shape.rect { w: Option.some(x), h }`. 축약 `h`는 `h: h`다.

  정수 패턴은 정수 타입의 값 하나와 맞는다: #raw("match n { 0 => \"zero\", 1 | -1 => \"one\", _ => \"other\" }"). 접미사 없는 정수는 대상의 타입을 따르고, 접미사를 적으면 대상의 타입이어야 한다. 값은 대상 타입의 범위에 들어야 한다. 패턴에서는 정수 앞에 `-`를 붙일 수 있다. 실수와 문자열 패턴은 없고, 실수 타입의 대상에는 정수 패턴도 쓸 수 없다(`==`와 guard로 가른다). 정수 패턴은 아무리 늘어놓아도 타입을 덮지 않으므로, 정수를 match하면 `_`나 이름이 필요하다. `let`에는 쓸 수 없다.

  or-pattern `패턴 | 패턴`은 대안 중 하나가 맞으면 맞는다(Rust의 `|`): #raw("match c { Color.red | Color.blue => 1, Color.green => 2 }"). 패턴 안 어디에나 쓸 수 있다: `Option.some(Shape.a(n) | Shape.b(n))`. 괄호로 묶을 수 있다: `(A | B)`. 대안은 모두 같은 이름을 같은 타입으로 묶어야 한다. 대안은 왼쪽부터 차례로 맞춰 본다.

  guard: 갈래는 `패턴 if 식 => 식`으로 guard를 가질 수 있다: #raw("match o { Option.some(n) if n > 0 => n, _ => 0 }"). guard는 `Bool` 식이고, 패턴이 묶은 이름을 쓸 수 있다. 패턴이 맞으면 guard를 평가하고, `Bool.true`이면 그 갈래를 고르고 `Bool.false`이면 아래 갈래로 넘어간다. or-pattern에 guard가 붙으면 맞는 대안마다 guard를 다시 평가한다(Rust와 같다). 그래서 guard는 여러 번 평가될 수 있다: #raw("match t { (x, _) | (_, x) if x == 2 => x, _ => 0 }")에서 `(1, 2)`는 첫 대안의 guard가 거짓이고 둘째 대안에서 맞는다.

  guard는 다른 식처럼 effect를 수행하고 `mut` 이름에 대입할 수 있다. 그 대입과 effect는 guard를 평가할 때 일어나고, guard가 거짓이어도 되돌리지 않는다. 그래서 아래 갈래는 guard가 대입한 값을 본다. `let` 매개변수가 모든 경로에서 값을 갖는지 볼 때도 guard를 평가한 경로는 guard의 대입을 거친 경로다.

  갈래가 모든 경우를 덮지 않으면 오류다. guard가 있는 갈래는 고르지 않을 수 있으므로 덮는 경우로 세지 않는다.

  lowering은 match를 결정 트리로 내린다. guard가 거짓이면 그 자리에서 아래 갈래들을 이어 맞춘다. 여러 경로(or-pattern의 대안, 거짓인 guard 뒤의 경로)가 한 갈래에 닿으면 그 갈래의 본문은 LTIR join point로 한 번만 내리고, 경로마다 그 join으로 jump한다. 본문이 jump보다 작으면(정수, `()`, 지역 변수 이름, field 없는 variant) join을 두지 않고 경로마다 그 값을 돌려준다.

  guard가 `mut` 이름에 대입하는 match는 대입 뒤의 값이 경로마다 다르므로 대안마다 갈래를 하나씩 둔다. guard가 있는 갈래 `p if g => b`는 #raw("p => match g { Bool.true => b, Bool.false => …}")가 되고, `…`는 대상을 다시 그 아래 갈래들과 앞의 guard 없는 갈래들에 맞춘다. 그래서 이런 match는 guard가 있는 갈래가 많으면 lowering한 코드가 커진다.

  이름 있는 field의 순서는 선언 순서와 상관없이 재배치할 수 있다. field 이름은 값의 시작 주소에 대한 상대 위치를 가리킨다. 이로써 struct packing이 가능하다.

  타입 매개변수 자리의 field는 크기를 컴파일 때 알 수 없다. 이런 field의 layout은 Swift처럼 evidence로 넘긴다.

  Lumo에는 untagged union이 없다.

  LMIR tag 이름은 #raw("module#name")이다. enum variant의 tag에서 `name`은 `EnumName.variantName`이다: #raw("module#Option.some"). `$`는 Lumo 식별자에 쓸 수 있는 문자이므로 구분자로 `#`을 쓴다.

/ if: #raw("if c { a } else { b }")는 식이고 #raw("match c { Bool.true => { a }, Bool.false => { b } }")의 설탕이다. `c`는 `Bool`이다. 중괄호는 반드시 쓴다. `else` 뒤에는 블록이나 다른 `if`가 온다: #raw("if a { 1 } else if b { 2 } else { 3 }"). `else`가 없으면 `Bool.false` 갈래는 `()`다. 그래서 `else` 없는 `if`의 블록은 타입이 `()`여야 한다(`!`는 여느 자리처럼 여기에도 맞는다).

  조건 뒤의 `{`는 `match` 대상 뒤의 `{`처럼 언제나 블록을 연다. 조건에서 struct나 이름 붙은 field의 variant를 만들려면 괄호로 감싼다: #raw("if (p == Point { x: 1 }) { … }").

/ && 와 ||: 함수 호출이나 cap 연산자가 아니라 `if`와 같은 제어 구문이다. 오른쪽은 인자가 아니라 갈래라서 왼쪽에 따라서만 평가된다. `Bool` 값을 내는 식이므로 식 자리에 쓴다. #raw("a && b")는 #raw("match a { Bool.true => b, Bool.false => Bool.false }")의, #raw("a || b")는 #raw("match a { Bool.true => Bool.true, Bool.false => b }")의 설탕이다. 둘 다 왼쪽부터 묶는다.

/ !: 단항 #raw("!a")는 #raw("match a { Bool.true => Bool.false, Bool.false => Bool.true }")의 설탕이다. 함수 값이 필요하면 보통 함수 `core.not`을 쓴다.

/ 논리 구문과 Bool: `if`, `&&`, `||`, `!`의 피연산자와 조건은 `Bool`뿐이고 cap으로 overload하지 않는다. 모듈이 `Bool`을 선언해 prelude를 가려도 이 구문은 `core`의 `Bool`을 쓴다(연산자가 `core`의 cap을 쓰는 것과 같다). 조건, `!`의 피연산자, `&&`와 `||`의 왼쪽이 결과가 `!`인 호출이면 `Bool` 자리에도 맞고, 고를 값이 없으므로 구문 전체가 그 호출이다. 갈래는 타입만 검사한다.

  모두 `match`로 풀어 쓰는 설탕이라 LMIR 뒤의 층에는 새 구문이 없다. 대입, `mut`, `let` 매개변수가 모든 경로에서 값을 갖는지의 검사, 소유와 선형성 검사, match guard 안의 쓰임은 풀어 쓴 `match`와 같다. 꼬리 자리에 있는 `if`의 갈래와 `&&`, `||`의 오른쪽은 match 갈래처럼 꼬리 호출이 된다.

/ 연산자 우선순위: 세게 묶는 것부터 후위(`.`, 호출, `[…]`), 단항 `!`와 `-`, `*` `/` `%`, `+` `-`, 비교, `&&`, `||`, 대입이다. #raw("!a.f()")는 #raw("!(a.f())"), #raw("!a == b")는 #raw("(!a) == b"), #raw("-a.abs()")는 #raw("-(a.abs())"), #raw("-a * b")는 #raw("(-a) * b"), #raw("a || b && c")는 #raw("a || (b && c)")다.

== 정수 연산

built-in 정수 타입은 폭이 `N`비트(`N` ≥ 1)인 부호 없는 `uN`과 부호 있는 `iN`, 그리고 `usize`, `isize`이다(Zig와 같다): `u8`, `i7`, `u24`, `i64`. `uN`의 범위는 0부터 2#super[N] − 1까지이고, `iN`은 −2#super[N−1]부터 2#super[N−1] − 1까지다.

프로그램이 쓰는 정수 타입은 build config의 기본 정수 타입과, 링크한 모듈이 타입이나 리터럴 접미사로 적은 정수 타입이다. 실수 타입은 타입이나 접미사로 적은 것과, 모듈이 실수 리터럴을 쓰면 `f64`다. 다른 package의 이름 없는 impl이 `Self`로 적은 것은 세지 않는다: `std.test`에 #raw("impl f32: Shown")이 있어도, `f32`를 달리 적지 않은 프로그램은 `f32`를 쓰는 프로그램이 아니고 그 impl은 링크하지 않는다. 수 타입마다, 또는 수 타입의 쌍마다 있는 impl과 RuntimeCapabilities는 이 타입들에만 있다.

`usize`, `isize`의 크기는 build config가 정한다.

Lumo 타입 검사에서 `usize`, `isize`는 같은 크기의 정수 타입과 다른 타입이다.

정수 타입 사이에는 암묵 변환이 없다: `u8` 값은 `u16` 자리에 들어가지 않는다. 변환은 `core`의 `From`과 `Into`로 적는다(core 항목의 변환 cap).

/ overflow: 정수의 산술 연산자 `+`, `-`, `*`, `/`, `%`는 `core`의 정수 impl을 거쳐 각각 `trapping_add`, `trapping_sub`, `trapping_mul`, `trapping_div`, `trapping_rem`을 수행하며, overflow를 만나면 build profile과 상관없이 trap한다. 부호 없는 정수에서 `1u8 - 2u8`도 overflow다. `/`와 `%`는 Rust처럼 0 쪽으로 버린다: `-7 / 2`는 `-3`, `-7 % 2`는 `-1`이고, `%`의 부호는 왼쪽 피연산자를 따른다. `/`와 `%`는 오른쪽이 0이면 trap하고, 부호 있는 정수의 최솟값을 `-1`로 나누면 몫이 overflow하므로 `MIN / -1`과 `MIN % -1` 모두 trap한다(Rust와 같다). `*`, `/`, `%`는 `+`, `-`보다 먼저 묶는다. 같은 우선순위끼리는 왼쪽부터 묶는다: `a - b + c`는 `(a - b) + c`, `a / b * c`는 `(a / b) * c`다. 단항 `-a`는 `0 - a`와 같고, 부호 있는 정수의 최솟값에서 trap한다.

  다른 overflow 동작은 Rust처럼 함수로 쓴다. 예: `wrapping_add`, `saturating_add`, `checked_add`, `overflowing_add`

  정수 연산은 주입받는 capability다. trap도 capability다.

  lowering한 뒤 `trapping_add` operation은 trap cap을 effect로 요구한다.

  정수 연산 cap은 연산마다 따로 두어, 연산자마다 둔 산술 cap(`Add`, `Sub`, …)과 맞춘다.

  연산 cap은 좌변과 우변 타입을 따로 받는다: `Add[L, R]`. 결과 타입은 연관 타입 `Add[L, R].Output`이다. lowering은 연관 타입을 숨은 타입 매개변수로 바꾼다: #raw("fn f[L, R]{Add[L, R]}(a: L, b: R): Add[L, R].Output")는 LMIR #raw("fn f[L, R, O]{Add[L, R, O]}")가 된다. 연관 타입 문법은 cap 선언에 있다. implicit cap `IntAdd`는 연관 타입 대신 결과 타입을 인자로 받는다: `IntAdd[R, O]`.

  RuntimeCapabilities: runtime이 진입점에서 주는 cap의 집합이다. 구체 정수 타입의 `IntAdd`(예: `IntAdd[i32, i32, i32]`)가 여기에 든다. Lumo의 모든 함수는 RuntimeCapabilities를 암묵적으로 요구하므로 시그니처에 적지 않는다. lowering은 그중 함수가 실제로 요구하는 것(required set)만 LMIR effect 집합에 넣는다. 부르는 함수가 요구하는 것도 required set에 든다. 예: Lumo #raw("fn f(a: i32): i32 = a + 1")은 `core`의 `impl i32: Add[i32]`를 거치므로 LMIR #raw("fn f {IntAdd[i32, i32, i32], Trap} (a: i32): return i32")가 된다.

  Lumo fn 타입은 본문이 없으므로 LMIR에서 RuntimeCapabilities 전체를 effect 집합으로 갖는다. required set이 더 작은 함수도 effect 집합의 부분집합 대입(LTIR 설계의 함수 타입 항목)으로 그 자리에 넘길 수 있다. 예: Lumo #raw("fn apply(f: fn(i32) -> i32, x: i32): i32 = f(x)")의 `f`와 `apply`는 RuntimeCapabilities 전체를 요구한다.

  `box` fn 타입은 예외다. `box`에 든 fn은 쓰는 RuntimeCapabilities를 만들 때 캡처한다. 그래서 LMIR thunk 타입의 effect 집합에는 RuntimeCapabilities가 들지 않는다. 캡처한 RuntimeCapabilities는 그 fn을 만드는 함수의 required set에 든다.

  RuntimeCapabilities는 프로그램이 쓰는 정수 타입 `T`마다 둔 `IntAdd[T, T, T]`, `IntSub[T, T, T]`, `IntMul[T, T, T]`, `IntDiv[T, T, T]`, `IntRem[T, T, T]`와 `Compare[T]`, `Decimal[T]`, 서로 다른 정수 타입의 쌍 `S`, `T`마다 둔 `IntCast[S, T]`, 실수 타입의 cap(실수 연산 절), 그리고 `Trap`이다. `Compare[T]`는 두 정수를 비교해 `Ordering`을 돌려준다. 플랫폼과 주고받는 값은 `Ordering`의 판별값 -1, 0, 1이다. `trapping_add`가 요구하는 `Trap`은 perform하는 함수가 넘기므로 `Trap`도 required set에 든다. std.fs의 `Fs` 같은 IO cap은 RuntimeCapabilities에 들지 않는다. IO cap은 시그니처에 적는다.

  trap cap의 이름은 `Trap`이다. `Trap`은 abort(`Abort[R]`)와 따로 둔다. trap은 handler로 잡을 수 없다. `Trap`을 구현하는 handler는 runtime이 프로그램 진입점에 넣는 것 하나뿐이다. 소스에서 `Trap` handler를 만들 수 없다.

  일곱 cap은 core가 implicit cap으로 선언한다(core 항목). LMIR에서 일곱 cap의 선언은 #raw("cap IntAdd[Self, R, O] { `trapping_add`: fn {Trap} (Self, R) -> return O }"), #raw("cap IntSub[Self, R, O] { `trapping_sub`: fn {Trap} (Self, R) -> return O }"), `IntMul`, `IntDiv`, `IntRem`(각각 `trapping_mul`, `trapping_div`, `trapping_rem`, 꼴은 `IntSub`와 같다), #raw("cap Compare[Self] { `compare`: fn (Self, Self) -> return Ordering }"), #raw("cap Trap { `trap`: fn () -> return ! }")이다. `Ordering`은 core의 `Ordering`이 LTIR에서 갖는 이름이다. `trap`은 `with` 경계로 abort하지 않고 프로세스를 끝내므로 `fn!`이 아니다.

  변환의 두 cap도 core의 implicit cap이다: #raw("cap IntCast[Self, T] { `cast`: fn (Self) -> return T, `try_cast`: fn (Self) -> return Option[T] }")와 #raw("cap Decimal[Self] { `itoa`: fn {Alloc, AllocError} (Self) -> return String, `atoi`: fn (String) -> return Result[Self, ParseIntError] }"). `cast`는 Rust의 정수 `as`다: 값을 대상 타입의 비트 수로 2의 보수로 줄이거나 늘린다(`i32` 300은 `u8` 44, `i8` -1은 `u8` 255). `try_cast`는 값이 대상 타입의 범위에 들면 `.some`, 아니면 `.none`이다. `atoi`는 받은 `String`을 소비하고, 실패하면 `parse`가 raise할 `ParseIntError`를 `.err`로 돌려준다. Lumo fn 타입의 effect 집합에는 `IntCast`가 들고, `Text`처럼 메모리 부족으로 abort할 수 있는 `Decimal`은 들지 않는다.

  미정: 산술 연산자의 cap 밖의 정수 연산 cap(`wrapping_add` 같은 함수가 요구하는 cap)의 이름과 선언.

== 실수 연산

실수 타입은 `f32`와 `f64`이고, 값은 IEEE 754의 binary32와 binary64다. NaN은 하나다. 서로 다른 타입이고 암묵 변환이 없다. 고정소수점과 다른 부동소수점 형식(`bf16` 같은)은 아직 없다.

/ 한 번의 반올림: 모든 연산의 결과는 정확한 수학적 결과를 그 타입으로 한 번만 반올림한 것이다. 가장 가까운 값으로, 똑같이 가까운 두 값이면 짝수 쪽으로 간다(ties to even). 가장 큰 값을 넘으면 무한대이고, `0.0 / 0.0`처럼 수가 아닌 결과는 NaN이다. 실수 연산은 trap하지 않는다. 그래서 컴파일러는 연산의 순서를 바꾸거나 `a * b + c`를 하나로 합치거나 중간 결과를 더 정밀하게 남길 수 없고, 같은 프로그램은 어느 타겟에서나 같은 값을 낸다. 리터럴, 정수와 문자열에서 오는 변환도 연산이다: `f64`를 거쳐 `f32`로 두 번 반올림하지 않는다.

/ 연산자: `+`, `-`, `*`, `/`, `%`와 단항 `-`다. `%`는 C의 `fmod`처럼 0 쪽으로 버린 몫의 나머지이고 부호는 왼쪽을 따른다. `-x`는 0에서 빼는 것이 아니라 부호를 바꾸는 것이다: `x`가 `0.0`이면 `-0.0`이다.

/ 비교: `==`와 `<`는 IEEE 754를 따른다: NaN은 자기와도 같지 않고 순서가 없으며(`partial_cmp`가 `.none`), `-0.0 == 0.0`이다. 전순서는 타입 impl 안의 이름 있는 impl `total_order`다: #raw("with PartialOrd[f64] = f64.total_order();")를 고르면 `-0.0 < 0.0`이고 NaN이 모든 값보다 크다.

/ fn: 타입 impl에 `infinity()`, `nan()`, `is_nan`, `is_finite`, `abs`, `sqrt`, `mul_add`, `floor`, `ceil`, `trunc`, `round_ties_even`, `max`, `min`, `next_up`, `next_down`, `to_bits`, `from_bits`가 있다. #raw("a.mul_add(b, c)")는 `a * b + c`를 한 번 반올림한 값이다. `max`와 `min`은 둘 중 하나가 NaN이면 NaN이고 `-0.0 < 0.0`이다(IEEE 754-2019의 `maximum`, `minimum`). `to_bits`는 같은 크기의 부호 없는 정수를 주며, NaN은 늘 `0x7fc00000`(`f64`는 `0x7ff8000000000000`)이다. `from_bits`는 NaN의 모든 비트를 NaN으로 읽는다. 타겟마다 값이 다른 `sin`, `exp` 같은 함수는 `core`에 두지 않는다.

/ 문자열: `to_string`은 다시 읽으면 같은 값이 되는 가장 짧은 십진수를 쓰고, 똑같이 짧으면 값에 가까운 쪽, 똑같이 가까우면 마지막 자리가 짝수인 쪽을 고른다. 늘 `.`이나 `e`가 있다: `1.0`, `0.1`, `1e16`, `1e-5`, `-0.0`, `inf`, `-inf`, `NaN`. 크기가 10#super[−4]보다 작거나 10#super[16] 이상이면 지수로 쓴다. #raw("fn parse{Raise[ParseFloatError]}(text: String): Self")는 부호, 숫자, 소수점(한쪽이 비어도 된다), 지수와 `inf`, `infinity`, `nan`(대소문자 구분 없이)을 읽고 로캘에 기대지 않는다. 오류는 #raw("enum ParseFloatError { .empty, .invalid, .pos_overflow, .neg_overflow }")이고, 뒤의 둘은 반올림해도 가장 큰 값을 넘는 수다.

/ 느슨한 계산: 규칙을 푸는 컴파일러 플래그는 없다. subnormal을 0으로 보거나, 곱셈과 덧셈을 합치거나, 하드웨어의 빠른 연산을 쓰려는 프로그램은 그 일을 하는 이름 있는 impl을 `with`로 고른다: #raw("with Mul[f32, f32] = flushing();"). 그래서 어느 계산이 규칙을 벗어나는지 소스에 보인다.

/ cap: 연산마다 core가 선언한 implicit cap이 하나씩 있다: `FloatAdd`, `FloatSub`, `FloatMul`, `FloatDiv`, `FloatRem`, `FloatSqrt`, `FloatFused`, `FloatWhole`, `FloatCompare`, `FloatBits[B]`, `FloatNearest[T]`, `FloatExact[T]`, `FloatText`(`lib/core/src/float.lumo`). 할당하는 `FloatText`는 `Decimal`처럼 Lumo fn 타입의 effect 집합에 들지 않는다. 타겟은 위의 규칙대로 계산하는 cap만 준다. 규칙을 지키지 못하는 연산의 cap은 주지 않으므로, 그 연산을 쓰는 프로그램은 그 타겟에서 build되지 않는다. 예: `f64`가 없는 GPU 타겟은 `FloatAdd[f64]`를 주지 않는다.

== 함수

/ fn 선언: fn은 #raw("fn name[TyParams]{Effects}(params): Return = e")로 선언한다. 본문 `e`는 식 하나다.

  `: Return`을 생략하면 반환 타입은 `()`다. 예: `fn register(cb: box fn())`의 반환 타입은 `()`다.

  시그니처는 추론하지 않는다.

/ mut 이름: 이름은 `mut`으로 선언한 것과 아닌 것으로 나뉜다. `mut` 이름만 새 값을 받는다. 새 값을 받는 길은 셋이다: 대입 `x = e`, `mut` 인자 `f(mut x)`, `mut self`를 받는 함수의 호출 `x.f()`. 이름의 필드(`x.a.0`)가 새 값을 받는 것은 그 이름이 새 값을 받는 것이다. `mut` 이름은 값이 필요한 자리에 그대로 쓴다. `mut`이 아닌 이름은 `mut` 매개변수에 넘길 수 없다: #raw("let v = Vec[i32]#{1}; v.len()")는 되고 `v.push(2)`는 오류다.

  `mut`은 이름을 묶는 자리에 적는다. 변수 패턴의 일부라서 패턴이 오는 곳이면 어디나 적는다: #raw("let mut v: Vec[i32] = Vec.new();"), #raw("let (mut a, b) = pair;"), #raw("let Point { mut x, .. } = p;")(`x: mut x`와 같다), #raw("Option.some(mut n) => …"). or-pattern의 대안은 같은 이름에 같은 표시를 적는다. `let` 인자가 만드는 이름도 같다: `parse(s, let mut rest)`.

  매개변수의 `mut`은 바뀐 값을 부르는 쪽에 돌려준다는 뜻도 가진다(mut, let 매개변수 항목). 값으로 받은 매개변수를 안에서만 바꾸려면 새 이름을 둔다: #raw("fn grow(v: Vec[i32]): usize = { let mut v = v; v.push(9); v.len() }"). `let` 매개변수는 본문이 값을 주는 이름이므로 `mut` 이름이다.

  표시는 이름의 것이고 값이나 타입의 것이 아니다. `let b = a;`의 `b`는 `a`가 `mut`이어도 `mut`이 아니고, `a`가 새 값을 받아도 `b`는 그대로다. 새 값을 받는 것은 그 이름을 새로 묶는 것이라(아래 lowering) LMIR 뒤의 층에는 `mut`이 없다.

  이름이 아닌 식에 `mut self`를 받는 함수를 부르면 임시값을 넘긴다(automut). 선언한 이름이 바뀌지 않으므로 표시가 필요 없다.

/ mut, let 매개변수: 매개변수 이름 앞에 `mut`이나 `let`을 붙일 수 있다. `mut` 매개변수는 값을 받아 바뀐 값을 부르는 쪽에 돌려준다(Mojo의 `mut`, Hylo의 `inout`). `let` 매개변수는 값을 받지 않고 돌려주기만 한다(C#의 `out`): #raw("fn parse(s: String, let rest: String): Option[i64]").

  `mut`과 `let`은 이름의 일부처럼 부르는 자리에도 적는다: `next(mut it)`, `parse(s, let rest)`. `mut` 인자는 `mut` 이름의 place다. place는 지역 이름이거나, place 뒤에 위치나 필드 이름을 붙인 것이다: `x`, `t.0`, `d.0`, `m.conn`, `m.conn.0`. 필드 place는 꺼냈다가 바뀐 값으로 다시 만드는 것으로 lowering하고, 셀은 FBIP로 재사용한다. `let` 인자는 새 이름 하나이고, 바꿀 이름이면 `let mut rest`로 적는다.

  필드를 `mut` 인자로 넘기는 것은 복사가 아니다. 호출은 다른 인자를 모두 계산한 뒤에 둘러싼 값을 풀어 `mut` place의 값을 꺼내고, 끝난 뒤에 다시 짠다. 그 사이에 둘러싼 값은 꺼낸 값을 쥐지 않으므로, 다른 곳에서 쥐고 있지 않으면 `s.v.set(0, s.v[1])`은 `s.v`의 버퍼를 제자리에서 고친다. 한 이름에서 여러 place를 꺼내면 한 번에 푼다: `f(mut p.left, mut p.right)`. 뒤 인자가 같은 이름을 바꾸면 앞의 `mut` 인자는 바뀌기 전 값의 복사다.

  호출이 끝나면 `mut` place는 바뀐 값을 가진다. `let rest`는 호출 뒤부터 둘러싼 블록 끝까지 범위에 있고, 앞의 같은 이름을 가린다. 같은 호출의 뒤 인자에서는 보이지 않는다.

  한 호출에서 같은 place나 겹치는 place(`t`와 `t.0`)를 `mut`이나 `let`으로 두 번 넘기면 오류다: `f(mut x, mut x)`, `f(mut x, let x)`.

  본문에서 `mut` 매개변수는 들어온 값으로 시작하고, `let` 매개변수는 값 없이 시작한다. 함수가 돌아가는 모든 경로에서 `let` 매개변수에 값이 있어야 한다. trap으로 끝나는 경로는 돌아가지 않으므로 상관없다.

  대입: `mut` 이름과 그 place에 대입으로 값을 쓴다: `self = e`, `self.pos = e`. 대입식의 타입은 `()`다. 대입한 값은 안쪽 블록이나 match 갈래가 끝나도 남는다: #raw("match c { Bool.true => rest = a, Bool.false => rest = b }") 뒤의 `rest`는 고른 갈래의 값이다. 값이 없는 `let` 매개변수를 읽으면 오류다.

  lowering은 대입과 `mut`, `let` 인자를 받은 호출 뒤의 place에 새 이름을 붙인다. 블록이나 match가 바깥의 place를 바꾸면, 그 블록이나 match는 결과와 함께 뒤에서 읽는 place의 새 값을 fn의 매개변수 순서로 튜플에 담아 돌려주고 바깥에서 새 이름을 붙인다. 뒤에서 읽지 않는 place의 값은 안에서 끝난다. 그래서 갈래가 place를 어떤 순서로 바꾸든, 마지막에 하는 호출은 꼬리 호출이다.

  `mut`과 `let`은 시그니처가 있는 곳이면 어디나 적는다: fn 선언, 클로저, cap의 operation, impl의 fn, `with`에 쓴 impl의 fn, fn 타입. fn 타입에서는 타입 앞에 적는다: `fn(mut Rle, let String) -> i32`. 그래서 상태를 맡겼다 돌려받는 fn을 쓴다: #raw("fn rle[A](mut to: Vec[u8], body: fn(mut Rle) -> A): A"), #raw("rle(mut out, fn(mut z: Rle) = z.write(1))"). fn 값을 부르는 규칙은 선언한 fn을 부르는 규칙과 같다.

  표시는 타입의 일부다: `fn(mut T) -> A`, `fn(T) -> A`, `fn(T) -> (A, T)`는 서로 다른 타입이고, 하나를 다른 것의 자리에 넘기면 오류다. 바꾸려면 클로저를 적는다: #raw("fn(t: T): (A, T) = { let mut t = t; let a = f(mut t); (a, t) }").

  클로저와 `with`에 쓴 impl의 fn은 바깥 이름을 읽을 수 있다. 읽는 값은 그 클로저나 `with`를 적은 자리에서 이름이 가진 값이다: 이름을 쓰는 다른 자리처럼 그 값을 복사해 담으므로, 뒤에 이름이 새 값을 받아도 담은 값은 그대로다. 바깥 이름을 바꾸는 것은 오류다: 새 값이 결과에 없어 나갈 수 없다. 바꿀 값은 `mut` 매개변수로 받는다.

  cap의 operation과 impl의 fn에도 `mut`, `let`을 적는다. impl의 fn은 operation과 같은 자리에 같은 표시를 적는다: #raw("cap Iterator { type Item; fn next(mut self: Self): Option[Item]; }")

  lowering은 시그니처가 적힌 곳과 상관없이, 다른 타입 안의 fn 타입에서도, `mut`, `let` 매개변수를 결과로 바꾼다. 결과 타입은 원래 결과 뒤에 `mut`, `let` 매개변수를 차례로 둔 튜플이고, `let` 매개변수는 매개변수에서 빠진다. `next`는 LMIR #raw("fn (Self) -> return (Option[Item], Self)")이고, `parse`는 #raw("fn (String) -> return (Option[i64], String)")이다. 부르는 자리는 그 튜플을 풀어 place와 `let` 이름에 새 이름을 붙인다. 이름 붙이기는 shadowing의 lowering과 같다. 넘긴 값을 아무도 쥐고 있지 않으면 Perceus 재사용(FBIP)으로 제자리에서 바뀐다.

  복사와 이동: 값은 Mojo처럼 암묵적으로 복사된다. 값을 쓰는 자리가 그 이름의 마지막 쓰임이면 이동이고, 뒤에 또 쓰이면 복사다: #raw("let mut b = a; b.set(1, 9)")에서 `a`를 뒤에 쓰면 `b`는 `a`의 복사이므로 `a`는 바뀌지 않고, 쓰지 않으면 `b`가 `a`의 버퍼를 넘겨받아 제자리에서 바뀐다. 마지막 쓰임은 컴파일러가 정적으로 정한다. 그래서 `mut` 매개변수는 언제나 그 값을 혼자 가진다(Hylo의 `inout`처럼 별칭이 없다). 구현은 복사를 처음 쓰는 때까지 미룰 수 있다: 읽기만 하는 복사는 버퍼를 공유하고, 공유된 버퍼에 쓰는 연산이 그때 복사한다. 미룬 복사는 관찰할 수 없으므로 의미는 같다.

  abort: `mut`, `let` 인자의 새 값은 호출 결과에 딸려 돌아오는 값이다. 그래서 호출이 abort하면 place에 쓰는 일이 모두 일어나지 않는다: `mut` place는 호출 전의 값을 그대로 가지고, `let` 이름은 묶이지 않는다. 호출 안에서 바뀌던 값은 abort할 때 drop된다. abort 경계 뒤에서 그 place를 쓸 수 있으면 넘긴 값은 호출 뒤에도 살아 있으므로, 위의 재사용 규칙대로 제자리에서 바뀌지 않는다.

/ fn 타입: fn 타입은 fn 선언에서 이름을 생략하고 `:`를 `->`로 바꾼 꼴이다: `fn[TyParams]{Effects}(Params) -> Return`. 예: `fn(i32) -> i32`.

  `-> Return`을 생략하면 반환 타입은 `()`다. 예: `box fn()`.

  fn 타입의 `Params`에는 매개변수 이름을 적지 않아도 된다.

  매개변수, 필드, 결과처럼 fn 타입을 적은 자리에 넘기는 fn은 돌아와야 한다. abort할 수 있는 fn의 타입은 아직 적을 수 없다. 그래서 그런 fn은 `fn!` operation이 있는 cap(`AllocError`, `Raise[E]`)을 안에서 `with`로 채워야 하고, 채우지 않으면 오류다: #raw("fn(mut v: Vec[u8]) = { with AllocError = core.trap_on_oom(); v.push(1) }"). 지역 `let`의 이름은 값의 타입을 가지므로, 거기에 둔 클로저는 abort할 수 있고 그것을 부르는 함수가 abort한다.

/ 이름 있는 effect: 이름 있는 effect는 보통 매개변수로 받는다: `fn swap[A](a: State[A], b: State[A])`. lowering은 타입이 cap인 매개변수를 LMIR 이름 있는 capability 매개변수로 보낸다: `{a: State[A], b: State[A]}`.

  미정: 이름 있는 effect 매개변수에 넘길 수 있는 인자. State를 effect로 구현할 때 함께 정한다.

  이름 없는 effect는 선언과 fn 타입의 `{Effects}`에 적는다: `{Log}`.

/ cap 선언: cap은 #raw("cap Name { fn op(params): Return; ...; }")로 선언한다. cap은 타입 매개변수를 받을 수 있다: `cap State[A]`. operation effect는 core의 implicit cap만 쓴다.

  Self: operation 시그니처에 `Self`를 쓴 cap은 숨은 첫 타입 매개변수 `Self`를 가진다: #raw("cap PartialEq { fn eq(left: Self, right: Self): Bool; }")은 LMIR #raw("cap PartialEq[Self]")이다. `Self`를 쓰지 않은 cap(`Clock`, `Trap`)은 `Self`가 없다. effect에는 `Self`를 첫 인자로 적는다: `{PartialEq[i64]}`.

  연관 타입: cap 본문에 #raw("type Output;")을 적는다. 연관 타입은 `Self`와 선언한 타입 매개변수 뒤에 오는 숨은 타입 매개변수다: #raw("cap Add[R] { type Output; fn add(left: Self, right: R): Output; }")은 LMIR #raw("cap Add[Self, R, Output]")이다. cap은 연관 타입의 기본값을 주지 않는다. `type` 멤버는 `;`로 끝나고 fn 멤버는 `,`로 구분한다.

  bound와 effect는 연관 타입을 적지 않아도 된다. 적지 않으면 함수에 숨은 타입 매개변수가 생긴다: #raw("fn twice[T: Add[T]](x: T): Add[T, T].Output")는 LMIR #raw("fn twice[T, _Output0]{Add[T, T, _Output0]}")이다. 적으면 그 타입으로 정한다: `T: Add[T, i64]`.

  projection `Add[L, R].Output`은 둘러싼 함수나 impl의 bound 중 그 instance가 주는 연관 타입이다. `T.Output`은 `Self`가 `T`인 bound 중 `Output`을 주는 것이 하나일 때만 쓴다. 맞는 bound가 없거나 둘 이상이면 오류다.

  bound: fn의 타입 매개변수에 `T: Cap[A, …]`로 bound를 적는다. bound는 effect `Cap[T, A, …]`와 같다: #raw("fn max[T: PartialOrd](a: T, b: T): T")는 #raw("fn max[T]{PartialOrd[T]}(a: T, b: T): T")이다. 여럿은 `T: A + B`로 적는다. bound의 cap은 `Self`가 있어야 하고, implicit cap은 bound가 될 수 없다. enum, 별칭, cap의 타입 매개변수에는 bound를 적지 않는다. 부르는 쪽은 callee의 요구를 타입 인자를 넣은 instance로 채운다.

  상위 cap: cap 이름 뒤에 `: Cap[…]`로 상위 cap을 적는다. 여럿은 `+`로 잇는다: #raw("cap Alloc: Owner { fn allocate(size: usize, align: usize): Option[Block]; …; }"), #raw("cap Ord: PartialOrd { fn cmp(left: Self, right: Self): Ordering; }"). 상위 cap의 타입 인자에는 cap의 타입 매개변수와 `Self`를 쓸 수 있다. 상위 cap에 `Self`가 있으면 cap에도 `Self`가 있고, 상위 cap의 `Self` 자리는 적지 않는다: `cap Ord: PartialOrd`의 상위 instance는 `PartialOrd[Self]`다. implicit cap의 상위 cap은 implicit cap이어야 하고, implicit이 아닌 cap의 상위 cap은 implicit이 아니어야 한다. 상위 cap을 따라가다 자기로 돌아오면 오류다.

  하위 cap은 상위 cap의 operation을 자기 operation으로 가진다. 상위의 상위도 같다. #raw("cap Args: List[OsString] {}")의 operation은 `len`과 `get`이고, #raw("Args.len()")으로 수행한다. 두 길로 닿는 같은 상위 instance의 operation은 한 번만 가진다. 이름이 같은 operation이 둘이면 cap 선언에서 오류다. 그래서 impl은 상위 cap의 operation도 적는다: #raw("impl i64: Ord { fn partial_cmp(left: i64, right: i64): Option[Ordering] = PartialOrd.partial_cmp(left, right); fn cmp(left: i64, right: i64): Ordering = …; }"). 프로그램 밖의 코드가 구현할 때도 같다.

  하위 instance는 상위 instance를 담으므로, 받은 하위 instance는 상위 instance가 필요한 자리에도 쓴다(구현 찾기 항목): bound `T: Ord`를 가진 함수는 `a < b`를 쓰고, effect `{Args}`를 가진 함수는 `{List[OsString]}`을 요구하는 함수를 부른다. 담긴 상위 instance는 하위 instance를 만들 때 정해진다. 그 뒤에 `with`로 `List[OsString]`의 impl을 골라도 이미 있는 `Args`는 바뀌지 않는다. 함수의 요구는 적은 그대로다: `T: Ord`만 적은 함수는 LMIR에서도 `{Ord[T]}`만 요구한다. LTIR에는 상위 cap이 없다. LTIR의 cap은 상위의 operation까지 적고, 하위 instance에서 상위 instance를 만드는 handler는 컴파일러가 cap마다 두는 이름 없는 impl로 만든다: `Args`의 것은 #raw("impl _{Args}() = List[String] { fn len(): usize = Args.len(); … }")과 같다. 소스는 이 impl을 고를 수 없고, 구현 찾기의 후보도 아니다.

  operation 수행 `PartialEq.eq(x, y)`의 cap 타입 인자는 인자에서 추론한다.

  impl: cap instance 하나를 구현한다. 최상위에 쓰고, 이름 있는 impl은 타입 impl 안에도 쓴다(타입 impl 항목). 헤더에 `: Cap`이 없는 impl은 타입 impl이다(호출 절). 이름 없는 impl #raw("impl[T: PartialEq] Option[T]: PartialEq { fn eq(left: Option[T], right: Option[T]): Bool = …; }")은 그 instance(`PartialEq[Option[T]]`)의 기본 구현이다. 이름 있는 impl #raw("impl descending[T: PartialOrd]() = T: PartialOrd { … }")은 이름으로만 고른다. `X: Cap[A, …]`는 bound처럼 instance `Cap[X, A, …]`이다.

  impl은 cap의 operation마다 fn을 하나씩 적는다. fn의 매개변수와 결과는 instance의 타입 인자를 넣은 operation의 것과 같아야 한다. fn은 타입 매개변수와 effect를 적지 않는다. impl의 bound와 effect가 impl의 요구이고, 모든 fn의 요구다. 재귀는 보통 fn에 두고 impl의 fn이 그것을 부른다. impl은 cap의 연관 타입마다 #raw("type Output = i64;")를 한 번씩 적는다: #raw("impl i64: Add[i64] { type Output = i64; fn add(left: i64, right: i64): i64 = …; }"). 빠지거나, cap에 없거나, 두 번 적으면 오류다.

  impl 헤더: #raw("impl name? [TyParams]? {Effects}? (name(params) =)? Ty: Cap[A, …] { … }"). 이름 있는 impl은 이름 없는 impl의 헤더 앞에 `name[TyParams]{Effects}(params) =`를 붙인 꼴이다: #raw("impl descending[T: PartialOrd]() = T: PartialOrd { … }"). 순서는 fn 선언과 같다. 값 매개변수가 없어도 `()`를 적는다. 이름(과 타입 매개변수, effect) 뒤에 `(`가 오면 이름 있는 impl이다. 미정: 값 매개변수의 의미. 지금은 `()`만 받는다.

  impl의 effect: impl은 fn처럼 타입 매개변수 뒤에 `{Effects}`로 cap을 요구할 수 있다: #raw("impl{fs.Fs} File: io.Read { fn read(…): io.Filled = …; }"). bound가 `Self`를 가진 cap에 타입 매개변수를 넣은 instance라면, effect는 타입 매개변수와 무관한 cap도 적는다. 그래서 OS 자원 같은 값의 impl은 operation이 요구하지 않는 cap을 쓸 수 있다. 규칙은 fn의 effect와 같다: implicit cap은 적지 않는다. 타입 impl과 ext impl은 effect를 적지 않는다: 그 fn은 자기 effect를 적는다.

  `Self`가 없는 cap은 이름 있는 impl로만 구현하고, `=` 뒤에 `Ty:` 없이 cap을 바로 적는다: #raw("impl quiet() = Clock { … }"). `=` 뒤의 타입 다음에 `:`가 오면 그 타입이 `Self`이고, 오지 않으면 그 타입이 cap이다. `Self`가 없는 cap의 이름 없는 impl은 없다: 그런 cap의 기본 구현은 runtime과 build가 진입점에 넣는다(외부 구현 항목).

  abort하는 impl: 이름 있는 impl은 헤더 끝에 `abort R`을 적은 경우에만 절에서 abort할 수 있다: #raw("impl none_on_oom[T]() = AllocError abort Option[T] { fn! out_of_memory(size: usize): ! = abort Option[T].none; }"). `R`은 abort 값의 타입이고 impl의 타입 매개변수를 쓸 수 있다. 이름 없는 impl에 `abort R`을 적으면 오류다: 구현 찾기가 호출마다 감싸는 `with`는 코드에 보이지 않으므로, 그 경계로 abort하는 impl은 이름으로 골라야 한다.

  abort: 절 본문의 식 `abort v`는 그 impl을 고른 `with`의 범위 전체를 `v`로 끝낸다. `v`의 타입은 `R`이고 `abort v`의 타입은 `!`다. `abort`는 abort하는 impl의 `fn!` operation 절에서만 쓸 수 있다(cap 선언 항목). 절 본문 안의 클로저도 abort할 수 있지만 그 절 밖으로 나갈 수 없다(LTIR `:306`). abort하면 범위 안에 남은 값은 drop된다.

  lowering은 impl의 fn마다 최상위 함수를 둔다: #raw("fn _I1_eq[T] {PartialEq[T]} (…)"). impl의 타입 매개변수가 함수의 타입 매개변수이고, impl의 요구와 fn이 쓰는 implicit cap이 함수의 요구다. handler는 impl을 쓰는 자리마다 만든다(아래 구현 찾기). 그 절은 이 함수를 부르고 abort하지 않는다. operation을 부르는 자리의 instance를 타입 매개변수와 요구가 없고 abort하지 않는 이름 없는 impl이 채우면, 그 handler의 절은 이 함수를 부를 뿐이므로 lowering은 handler를 만들지 않고 이 함수를 바로 부른다: `i32`의 `a + b`는 `core`의 `i32` `add` 호출이다.

  구현 찾기: 부르는 자리가 callee의 요구를 가까운 층부터 채운다. 먼저 둘러싼 `with`를 안쪽부터 하나씩 보고, 다음으로 둘러싼 함수가 받은 instance를 한 층으로 본다. 두 층에서는 요구한 instance이거나 그것을 상위 instance로 담은 instance가 요구를 채운다(상위 cap 항목). 둘러싼 함수가 받은 instance 가운데 채울 수 있는 것이 둘이면 오류다: `{Args, Files}`를 가진 함수의 `List.len()`은 어느 목록인지 말하지 않으므로 `Args.len()`처럼 하위 cap의 이름으로 수행한다. 두 층이 채우지 못하면 보이는 이름 없는 impl 중에서 instance가 맞는 것을 고르고, 그 impl의 요구도 같은 방법으로 채운다. 그래서 `File`을 `R: io.Read`로 받는 함수를 부르는 자리는 `fs.Fs`를 가져야 한다. 보이는 impl은 cap을 선언한 package와, instance의 머리 타입(`Self`와 cap 인자의 머리 타입)을 선언한 package의 것이다. `import`하지 않아도 보인다. 모듈의 package는 모듈 항목대로 manifest가 정하고, built-in 타입의 package는 `core`다. 이름 있는 impl은 후보가 아니고, 하위 cap의 impl도 후보가 아니다: `impl Light: Ord`는 `PartialOrd[Light]`를 채우지 않는다. 다른 package가 하위 cap과 그 impl을 더해도 고르는 impl이 바뀌지 않게 하려는 것이다. 후보가 없으면 오류다. 후보가 여럿이면 다른 모든 후보보다 엄격히 구체적인 하나를 고른다: 그 instance가 다른 후보의 instance에 타입을 대입한 꼴이고, 그 역은 아닌 것이다. `impl[T] T: Shown`과 `impl Money: Shown`이 있으면 `Money`의 instance는 뒤의 것을 쓴다. 그런 하나가 없으면 오류다. 찾다가 같은 instance로 돌아오면(impl이 자기를 요구하면) 오류다. 맞추기는 `Self`와 cap 인자만 본다. 연관 타입은 고른 impl(또는 둘러싼 함수의 bound)이 주는 것으로 추론한다. 그래서 `Self`와 cap 인자가 같은 이름 없는 impl 둘은 연관 타입이 달라도 충돌한다. 타입 변수가 남은 instance는 그 자리에서 impl을 고르지 않는다: 둘러싼 함수의 요구가 되고, 그 함수를 부르는 자리가 같은 방법으로 채운다. 이 요구는 effect처럼 본문에서 추론하므로 시그니처에 적지 않아도 된다. 그래서 generic 함수 `f[T]` 안의 `Show[Vec[T]]`는 `f[u8]`을 부르는 자리에서 `impl Vec[u8]: Show`를 고르고, 직접 호출과 같은 impl을 쓴다.

  orphan 규칙: 이름 없는 impl은 cap을 선언한 package나 instance의 머리 타입을 선언한 package에만 둘 수 있다. 다른 package에 두면 오류다(Rust의 orphan rule). 그래서 같은 instance는 어디서 찾아도 같은 impl이 된다. 이름 있는 impl은 `with`로 고르므로 어느 package에나 둔다.

  lowering은 찾은 impl의 handler 식을 그 호출을 감싼 `with`에 바로 쓴다: #raw("with { {impl0: PartialEq[Bool]} = handler[Bool] { PartialEq[Bool] { `eq`: fn (…) := _I0_eq(…) } }, {impl1: PartialEq[Option[Bool]]} = handler[Bool] { PartialEq[Option[Bool]] { `eq`: fn {impl0: PartialEq[Bool]} (…) := _I1_eq[Bool]{PartialEq[Bool]: impl0}(…) } } } in same[Option[Bool]]{PartialEq[Option[Bool]]: impl1}(…)"). 절은 fn이 쓰는 요구를 캡처하지 않고 자기 요구로 받으므로, `with`가 evidence로 넘긴다. 그래서 handler는 아무것도 캡처하지 않고 타겟은 그것을 정적으로 둘 수 있다. handler의 결과 타입은 호출의 결과 타입이다. 절은 abort하지 않으므로 이 `with`는 호출의 결과를 그대로 돌려준다.

  impl 고르기: 블록의 문장 #raw("with PartialOrd[String] = scalar_order();")는 그 뒤의 문장과 블록의 결과에서 instance `PartialOrd[String]`의 요구를 이름 있는 impl `scalar_order`로 채운다: #raw("{ with PartialOrd[String] = scalar_order(); a < b }"). 범위는 그 문장 뒤부터 둘러싼 블록의 끝까지이고, 그 안의 블록도 든다. 문장 하나는 `Cap[A, …] = 이름()`으로 instance 하나를 고른다. 값 매개변수가 없어도 `()`를 적는다. 이름은 보이는 이름 있는 impl이고, 다른 모듈의 것은 `util.descending()`처럼, 타입 impl에 담긴 것은 `Option.capture()`처럼 쓴다. impl의 타입 매개변수는 적은 instance에서 추론한다: `impl descending[T: PartialOrd]() = T: PartialOrd`는 `PartialOrd[i64] = descending()`로 고르고 `T`는 `i64`다. 고른 impl의 instance가 적은 instance와 맞지 않으면 오류다. `with` 뒤에 문장도 결과도 없으면 오류다. `with`는 식이 아니므로 블록의 문장으로만 쓴다.

  `abort R`이 있는 impl을 고르면 `with` 범위의 값은 `R` 타입이다. 범위의 결과, 곧 그 뒤의 문장과 블록 결과의 타입을 `B`라 하자. `B`의 머리 타입이 `R`의 머리 타입과 같으면 `B`가 `R`이어야 한다: #raw("{ with AllocError = none_on_oom(); Option.some(Bytes.with_capacity(n)) }"). 다르면 범위의 값은 결과를 담은 #raw("Capturable[R, B].pure(b)")다(capture). 그 instance는 `with`를 쓴 자리에서 구현 찾기로 찾는다: #raw("{ with AllocError = none_on_oom(); Bytes.with_capacity(n) }")의 값은 #raw("Option.some(…)")인 `Option[Bytes]`다. `B`가 `!`이면 capture하지 않는다. 타입이 아직 정해지지 않은 정수 리터럴은 `R`의 머리 타입이 정수 타입이면 그 타입이고, 아니면 capture한다: #raw("{ with Fail = zero(); 1000 }")에서 `R`이 `i64`이면 `1000`은 `i64`다. 그 밖에 `B`의 머리 타입이 정해지지 않았으면 오류다. 머리 타입으로 정하므로 `R`과 머리가 같은 값은 capture하지 않는다: `Option[Option[i64]]`에 담으려면 #raw("Option.pure(x)")를 적는다. impl의 타입 매개변수는 instance와 함께 `R`과 `B`로, capture하면 고른 `Capturable` impl로 추론한다: 두 예에서 `none_on_oom`의 `T`는 `Bytes`다.

  inline impl: `with` 문장은 impl 이름 대신 본문을 바로 적을 수 있다: #raw("{ with AllocError { fn! out_of_memory(size: usize): ! = abort Option.none; }; Option.some(Bytes.with_capacity(n)) }"). `with Cap[A, …] { fn …; …; }`는 그 자리에서 instance 하나를 구현하는 이름 없는 impl이다. 본문의 규칙은 impl과 같고, 절 본문은 클로저처럼 둘러싼 범위의 이름과 둘러싼 함수의 요구를 쓴다. operation이 선언한 effect는 impl의 fn에서처럼 operation을 수행한 쪽이 넘기므로, 둘러싼 `with`보다 먼저 그것을 쓴다: `Args.get`의 절에서 raise한 `Missing`은 `with`를 적은 자리가 아니라 `Args.get`을 수행한 자리로 간다. inline impl은 `abort R`을 생략할 수 있다: 생략하면 `R`은 `with` 범위의 결과 타입이다. 추론할 수 없는 자리에서는 적는다: #raw("with AllocError abort Option[T] { … };"). 생략은 적은 것의 줄임이므로, 적은 `R`과 생략한 `R`의 의미는 같다.

  abort하는 impl(`abort R`이 있는 impl, 그리고 `abort`를 쓰는 inline impl)을 고른 범위에서 만든 클로저는 impl을 다시 만들지 않고 그 `with`의 capability를 캡처한다. abort 경계가 그 `with`이기 때문이다. 그래서 그런 클로저는 `with` 범위 밖으로 나갈 수 없다.

  범위 안의 호출이 그 instance나 그 상위 instance를 요구하면 구현 찾기는 둘러싼 함수의 bound와 이름 없는 impl보다 이 `with`를 먼저 본다. 요구를 채우는 `with`가 여럿 닿으면 `let`처럼 나중 것이 앞의 것을 가린다. `with`는 적은 instance를 바꿀 뿐이고, 그것을 상위로 담은 바깥의 하위 instance는 그대로다. 고른 impl의 요구는 `with`를 쓴 자리에서 구현 찾기로 채운다. 블록 밖으로는 고른 impl이 닿지 않는다. 범위 안에서 만든 값은 그 instance를 기억하지 않는다(given 항목의 미정과 같다). 범위 안에서 만든 클로저의 본문도 그 선택을 쓴다: 클로저는 다른 변수처럼 고른 impl과 둘러싼 함수의 bound를 캡처한다. 클로저가 캡처하는 것은 `with`의 handler가 아니라 고른 impl이다. 클로저 본문이 그 impl의 handler를 다시 만들고, 그 bound는 `with`를 쓴 자리에서처럼 그 `with` 밖의 `with`와 둘러싼 함수의 bound로 채운다. 그래서 클로저는 `with` 블록 밖으로 나가도 같은 impl을 쓴다: #raw("fn down(): box fn (i64, i64) -> Bool = { with PartialOrd[i64] = descending(); fn (x: i64, y: i64): Bool = x < y }").

  호출과 `with`가 impl로 요구를 채우려고 만든 handler는 그 호출과 블록 안에서만 산다. 그래서 그 결과가 handler를 붙잡으면 오류다. 예: bound를 캡처한 클로저를 돌려주는 #raw("fn less[T: PartialOrd](): box fn (T, T) -> Bool")를 `call(less())`처럼 부르면, 이름 없는 impl이 그 호출에만 `PartialOrd[i64]`를 채우므로 오류다. 결과를 쓰는 곳까지 `with`로 감싸면 된다: #raw("{ with PartialOrd[i64] = descending(); call(less()) }"). 미정: impl의 handler를 호출보다 넓은 범위에 두어 이런 값을 받는 것.

  lowering은 `with` 뒤의 문장과 결과를 LMIR `with`의 본문으로 두고, 고른 impl의 handler를 이름 없는 impl처럼 만들어 그 `with`에 설치한다. 범위 안의 요구는 그 capability로 넘긴다. 나머지를 클로저로 감싸지 않으므로 `Alloc`을 요구하지 않는다.

  이름 있는 impl의 절은 abort해도 다른 impl처럼 최상위 함수가 된다. 그 절의 `abort v`는 core의 implicit cap `AbortWith[R]`의 operation을 수행한다: #raw("#[builtins.implicit] cap AbortWith[R] { fn! raise(value: R): !; }"). LTIR의 builtin `Abort`와 이름이 겹치지 않아야 출력한 LTIR을 다시 읽을 수 있다. 그 impl을 고른 `with`는 먼저 `AbortWith[R]` handler를 설치하고, 그 절이 #raw("abort value")를 하게 한다. 그래서 절 함수는 `AbortWith[R]`을 요구로 받는다. `AbortWith`는 소스에서 이름으로 쓸 수 없다. inline impl의 절은 최상위 함수로 빼지 않고 `with`에 설치하는 handler 식의 절 본문에 바로 쓰고, 그 `abort v`는 LMIR `abort v`가 된다. 절이 둘러싼 범위의 이름을 캡처하면 그 handler 식은 LTIR의 셀 할당 규칙을 따른다.

  operation은 본문 없는 fn 선언이고, 연관 타입처럼 `;`로 끝난다. cap과 impl 본문의 멤버는 모두 `;`로 끝난다. 예: #raw("cap Clock { fn now(): i64; fn sleep(ms: u32); }")

  abort할 수 있는 operation은 `fn!`로 선언한다: #raw("cap AllocError { fn! out_of_memory(size: usize): !; }"). `fn!` operation의 절만 abort할 수 있고(abort 항목), `fn!`가 없는 operation의 절에서 `abort`를 쓰면 오류다. impl과 inline impl의 절은 `fn`이나 `fn!`로 적는다. `fn!` operation이 아닌 operation의 절은 `fn`으로만 적는다. `fn!` operation의 절은 abort하면 `fn!`로 적고, abort하지 않으면 `fn`으로 적을 수 있다: #raw("impl trap_on_oom() = AllocError { fn out_of_memory(size: usize): ! = Trap.trap(); }"). `fn` ≤ `fn!`이므로 `fn` 절은 그 operation을 구현한다. `fn`으로 적은 절은 `abort`를 쓸 수 없고, lowering은 그 절을 LMIR `fn` 절로 내린다(LTIR abort 항목). 그래서 최적화기는 그 절을 부르는 perform을 절 본문으로 바꿀 수 있다. `fn!` 절이 abort할 수 있는지는 impl의 `abort R`이 정한다. 그 operation을 수행하는 fn과 그 fn을 부르는 fn은 표시하지 않는다: 돌아오지 않을 수 있는지는 effect에 든 cap의 선언에서 정해진다(LTIR `:22`). lowering은 그런 fn을 LMIR `fn!`로 선언한다. `fn!`가 아닌 operation의 절은 abort하는 cap에 닿을 수 없다. 할당은 모두 `AllocError`를 요구하므로, 그런 절에서 할당하려면 절 안의 `with`가 `AllocError`를 abort하지 않는 impl로 채운다: #raw("fn make(self: i64): Bytes = { with AllocError = core.trap_on_oom(); Bytes.with_capacity(4) }"). 채우지 않으면 오류다. `with`가 채운 cap은 그 범위를 감싼 fn의 요구가 아니므로, 그 절은 abort하지 않는다. operation이 요구하는 cap을 통해서도 abort할 수 있다: core의 `Layout.region`은 `fn!`가 아니지만 `AllocError`를 요구하므로, 그것을 수행하는 계산은 `AllocError`를 통해 abort할 수 있다(LTIR `:22`, 돌아오지 않을 수 있는지는 effect 집합이 정한다). 그 operation 자체는 표시하지 않는다.

  operation은 `Cap.op(args)`로 수행한다: `Clock.now()`. import한 모듈의 cap은 `util.Clock.now()`로 쓰고, effect로는 `{util.Clock}`로 적는다.

  operation을 수행하는 fn은 그 cap을 `{Effects}`에 적는다: #raw("fn wait{Clock}(ms: u32) = Clock.sleep(ms)"). 그 fn을 부르는 fn도 같다. operation은 값이 아니다: `let f = Clock.now`는 오류다.

  lowering은 cap 선언을 같은 이름의 LMIR cap으로, operation 수행을 `perform`으로 보낸다. operation의 LMIR 타입은 `fn`이고, `fn!` operation은 `fn!`이다. 프로그램 밖의 구현은 abort하지 않는다: 프로그램 밖의 코드가 낸 abort는 Lumo의 경계가 받을 수 없다.

/ 외부 구현: foreign 코드를 따로 선언하는 문법은 두지 않는다. 프로그램 밖의 코드는 cap을 구현한다. `main`이 요구하는 cap 가운데 runtime이 주지 않는 것은(`fs.Fs`, `cli.Args`는 runtime이 준다) build가 타겟마다 진입점에 넣는다. 어떤 코드가 구현하는지는 build config가 타겟마다 정한다. 선택한 타겟에 구현이 없으면 build는 실패한다.

  미정: operation의 타입 매개변수와 effect, 프로그램 밖과 주고받을 수 있는 값의 표현. bootstrap은 정수와 `()`만 넘긴다.

/ 클로저: 클로저는 fn 선언에서 이름을 뺀 식이다: `fn[TyParams]{Effects}(params): Return = e`. 예: `map(xs, fn(x: i32): i32 = x + 1)`. 지역 fn은 `let f = fn(x: i32): i32 = e;`로 쓴다. 타입을 빼는 축약은 이를 허용하는 추론과 함께 나중에 둔다.

== 호출

/ 타입 인자: 호출은 `(` 바로 앞의 `[…]`에 타입 인자를 적는다: `id[u8](1)`, `s.next[Asset]()`, `util.parse[i64](text)`. 그 자리의 `[…]`는 언제나 타입 인자다. 값을 꺼내 부르려면 괄호로 감싼다: `(v[i])(x)`. 필드에 든 fn을 `(a.f)()`로 부르는 것과 같다.

  타입 인자는 부르는 fn이 자기 `[…]`에 적은 타입 매개변수를 앞에서부터 채운다. 적지 않은 나머지와 `_`로 적은 자리는 추론한다: `s.both[_, u8]()`. 그래서 라이브러리가 fn의 끝에 타입 매개변수를 더해도 부르는 코드는 그대로다. 타입 impl의 fn에서 impl의 타입 매개변수는 세지 않는다. 그것은 값이나 자리의 타입이 정한다: #raw("let v: Vec[i32] = Vec.new();"). cap operation과 variant는 자기 타입 매개변수가 없으므로 타입 인자를 받지 않는다. operation의 `Self`는 앞에 적는다: `Release.of()`(타입 한정 operation).

  타입 인자는 LMIR의 타입 적용이 된다. 추론한 타입과 적은 타입이 만드는 코드는 같다.

/ 평가 순서: 인자는 왼쪽에서 오른쪽으로 평가한다. 호출 전에 모든 인자를 eager하게 값이나 계산으로 만든다. `f(g(x), h(y))`는 `g(x)`, `h(y)`, `f` 호출 순서다.

/ 타입 impl: cap 없이 타입 하나에 함수를 붙인다: #raw("impl[T] Option[T] { fn is_some(self: Self): Bool = …; fn map[U](self: Self, f: fn(T) -> U): Option[U] = …; }"). 최상위에만 쓰고, 그 타입을 선언한 모듈에서만 쓸 수 있다. built-in 타입(`u8`, `String` 등)의 타입 impl은 `core`만 쓴다. 한 모듈에 같은 타입의 블록을 여러 개 둘 수 있다.

  헤더는 타입 이름에 서로 다른 타입 매개변수를 넣은 꼴이다: `Option[T]`, `Pair[A, B]`. `Option[i64]`나 `Pair[T, T]`는 오류다. 블록의 `Self`는 헤더 타입이다.

  cap impl과 달리 fn은 시그니처를 스스로 정하므로 자기 타입 매개변수, effect, bound를 적을 수 있다. impl의 타입 매개변수는 모든 fn이 함께 쓴다. fn은 `;`로 끝난다.

  타입 impl의 fn과 그 타입의 variant는 한 이름 공간에 있다. 블록 전체와 variant를 통틀어 이름이 겹치면 오류다.

  타입 impl은 이름 있는 impl을 담을 수 있다: #raw("impl[T] Option[T] { impl capture[E]() = Raise[E] abort Option[T] { … }; }"). 이름 없는 impl은 담을 수 없다: 담긴 impl은 타입의 이름 공간에 이름으로 들기 때문이다. 담긴 impl은 바깥 타입 impl의 타입 매개변수를 자기 것과 함께 쓰고, 그 이름은 fn, variant와 같은 이름 공간에 있다. `with`는 그것을 타입 이름으로 한정해 고른다: #raw("with Raise[ParseIntError] = Option.capture();"), 다른 모듈의 타입이면 `util.Option.capture()`. 바깥 타입 매개변수도 impl 자신의 것처럼 고른 instance와 범위의 결과로 추론한다. ext impl은 impl을 담을 수 없다.

  타입 impl의 fn은 `Option.map(o, f)`처럼 타입 이름으로 한정해 부르거나, 첫 매개변수의 타입이 `Self`이면 UFCS로 `o.map(f)`로 부른다. 첫 매개변수가 `Self`가 아닌 fn(`Vec.new()`)은 한정해서만 부른다.

  타입 한정 operation: 타입 이름 `T`로 한정한 호출 `T.f(args)`는 Rust의 `T::f(args)`처럼 cap operation도 부른다. `f`는 UFCS와 같은 세 층에서 찾되 머리 타입은 `T`다: 타입 impl의 fn, cap operation, ext impl의 fn 순이다. `T`의 variant `f`는 세 층보다 먼저다. cap operation 층은 UFCS와 달리 첫 매개변수가 `Self`가 아닌 operation도 후보로 삼는다. 고른 operation은 #raw("<T as Cap>.f(args)"), 곧 `Self`가 `T`인 `Cap.f(args)`다: #raw("i64.from(x)")는 `Self`가 `i64`인 `From.from(x)`이고, #raw("u8.try_from(n)")은 `Self`가 `u8`인 `TryFrom.try_from(n)`이다. `T`가 타입 매개변수를 받으면 그 인자는 추론한다: `Option.f(x)`의 `Self`는 `Option[?]`이다. 후보가 둘 이상이면 오류이고 cap으로 한정해 부른다.

  lowering은 cap impl처럼 fn마다 최상위 함수를 둔다. 타입의 이름 공간은 모듈이 내보내는 bundle 안의 plain bundle이다. 한정 호출은 그 bundle의 BundleApp이고, 정적으로 정해지므로 직접 호출로 내려간다(LTIR 설계의 모듈). cap impl과 달리 쓰는 자리에서 handler를 만들지 않는다.

/ ext impl: 다른 모듈이 선언한 타입에 함수를 붙인다(Kotlin의 extension function): #raw("ext impl[T] Option[T] { fn or_trap(self: Self): T = …; }"). `ext`는 임시 키워드다. 헤더, `Self`, fn의 규칙은 타입 impl과 같다.

  ext impl은 자기 모듈과 직접 `import`한 모듈에서만 보인다. 전이되지 않는다. 한정 호출은 모듈 이름을 붙인다: `util.Option.or_trap(o)`. 한 모듈의 같은 타입에 대한 ext impl 블록은 bundle 하나로 합쳐진다.

  ext impl의 fn이 그 타입의 타입 impl fn이나 variant와 이름이 같으면 오류다. 서로 다른 모듈의 ext impl끼리는 이름이 같아도 된다. 둘 다 보이는 자리에서 UFCS로 부르면 오류이고, 한정해서 부른다.

  lowering은 모듈이 내보내는 bundle 안에 그 모듈이 확장한 타입마다 plain bundle을 하나 둔다. 한정 호출은 그 bundle의 BundleApp이다.

/ UFCS: `a.f(args)`는 `a`의 타입에 속한 함수 `f`를 `a`를 첫 인자로 부르는 호출이다. 범위에 있는 자유 함수는 UFCS로 부르지 않는다: `not(b)`를 `b.not()`으로 쓸 수 없다.

  `f`는 세 층에서 차례로 찾고, 후보가 있는 첫 층에서 멈춘다. 한 층에 후보가 둘 이상이면 오류이고, 그때는 한정해서 부른다: `Vec.len(v)`, `Iterator.next(mut it)`, `util.Option.or_trap(o)`.

  1. 타입 impl: `a`의 타입의 머리 타입에 선언된 fn `f`. import 없이 보인다. `a`의 타입이 타입 변수면 이 층은 비어 있다.
  2. cap operation: 첫 매개변수가 `Self`인 operation `f`를 선언한 보이는 cap 가운데 instance를 찾을 수 있는 것. 보이는 cap은 자기 모듈, `core`, 직접 `import`한 모듈의 것이다. instance는 구현 찾기와 같은 방법으로 찾는다: 둘러싼 함수의 bound를 먼저 보고, 없으면 이름 없는 impl을 본다. 그래서 `T: Iterator`인 `it.next()`와 구체 타입의 `range.next()`가 모두 된다. 하위 cap은 상위의 operation을 선언한 것이 아니므로 그 이름으로는 찾지 않는다: `T: Ord`인 `a.partial_cmp(b)`는 `PartialOrd`의 것이다. 이름 있는 impl과 implicit cap은 후보가 아니다.
  3. ext impl: 보이는 ext impl 가운데 `a`의 머리 타입에 대한 fn `f`.

  찾을 때 `a`의 타입은 적어도 머리 타입까지 정해져 있어야 한다. 정해지지 않았으면 오류다.

  automut: 고른 함수의 첫 매개변수가 `mut`이면 `a`를 `mut a`로 넘긴다: `it.next()`는 `next(mut it)`이고, 그래서 `it`은 `mut` 이름이어야 한다. `a`가 place가 아니면(`iter(xs).next()`) 임시값을 넘기고, 바뀐 값은 그 자리에서 drop한다. 첫 매개변수가 `let`인 함수는 UFCS로 부를 수 없다. 나머지 인자의 `mut`, `let`은 적는다.

  점 해석: `a.f(…)`의 `a`가 지역 값이면 UFCS이고, 아니면 모듈, enum, cap, 타입의 경로다: `Option.some(x)`, `util.Clock.now()`, `Option.map(o, f)`. `a.0`은 튜플이나 variant 하나짜리 enum의 위치이고, 괄호가 따르지 않는 `a.f`는 필드 접근이다(enum 항목). 그래서 `a.f()`는 UFCS 호출이고 `(a.f)()`는 필드에 든 fn의 호출이다.

/ given: trait은 Scala 3의 given instance에 가까운 접근으로 간다. coherence는 보장하지 않는다. instance가 필요한 자료 구조는 그 구현체를 받는다. 예: `Set`은 `Ord[Int]` 구현체를 받는다.

  given instance는 `R`에 다형인 handler 값이다. 예: #raw("forall R. thunk handler[R] for Ord[Int]") 쓰는 자리에서 `with`로 구조 분해하므로, locality가 그 `with` scope인 것은 그 안의 capability 변수뿐이다.

  instance가 다른 두 값은 함께 쓸 수 없다. 예: `Ord`가 다른 두 `Set`의 `union`은 불가능하다.

  미정: instance를 타입에서 구분하는 방법. 검토 중인 안은 given마다 타입 이름을 만들고 `Set[A, O]`처럼 타입 인자로 받는 것이다. 실행 중에 만든 instance를 위해 existential을 넣을지, 넣는다면 Rust의 `impl T`처럼 함수마다 타입 하나인지 #raw("exists O.")처럼 값마다 새 타입인지 정하지 않았다.

== 계약

/ 계약: 계약은 컴파일할 때 검사하는 약속이다: fn의 `ensures`와 struct의 `where`. 실행 중에는 검사하지 않고, `requires`, 따로 쓰는 증명 정의, ghost 코드는 없다. 컴파일러가 증명하고, 증명하지 못한 약속은 오류다. fn의 `ensures`와 struct의 `where`는 증명한다. 지금은 cap operation의 `ensures`, `with`에 쓴 impl의 fn의 `ensures`는 증명하지 못해 "contracts cannot be proved yet" 오류다.

/ 증명기: 계약은 내장 solver가 정한다. 다루는 것은 quantifier 없는 식(boolean, 해석하지 않는 함수, data type, 정수 선형 산술)이고, 사실과 목표의 부정을 만족하는 model이 없음을 보여 목표를 증명한다. 정하지 못한 것은 그렇다고 알리며 증명한 것으로 치지 않는다. 한계는 시간이 아니라 step 수(200000)이고, step을 다 쓴 것은 "not established"와 따로 알린다.

/ 증명할 것: `ensures`는 "호출이 정상적으로 반환하면"이라는 뜻이다. fn이 정상 반환하는 곳마다 그곳에서 아는 사실이 절을 함의해야 한다. 타입이 `!`인 갈래, trap, raise, abort는 반환하지 않으므로 무엇이든 만족한다. 앞 절은 뒤 절을 증명할 때 사실이다. 증명하지 못하면 절의 자리에서 오류를 알리고, 실패한 반환의 자리와 거기서 아는 사실을 Lumo 식으로 적는다. `where`를 증명하지 못하면 값이 떠나는 자리에서 알린다. source의 이름으로 가리킬 수 있는 값은 그 이름(`p.inner`)과 마지막으로 대입한 자리를 적는다. `ensures`와 `where` 어느 오류든, 아는 사실 가운데 source가 가리킬 수 없는 값(컴파일러가 만든 값, 그리고 대입이나 같은 이름으로 생긴 새 판)에 관한 것은 적지 않는다.

/ 아는 사실: 둘러싼 `if`, `match`의 조건과 guard(`&&`, `||`, `!` 포함), `let x = e`, 호출이 돌아온 뒤 부른 fn의 `ensures`, 그리고 `core`의 정수 impl을 고른 산술과 비교의 수학적 결과다. `with`가 impl을 바꾸면 산술 사실이 없다. 실수는 해석하지 않는 값이다: 값이 같은 리터럴은 같고, `x == y`가 참이어도 `x === y`는 아니다(`-0.0 == 0.0`). 기계 값인 정수는 그 타입의 범위에 있다(`usize`, `isize`는 64 bit로 본다. 더 좁은 target의 값은 그 부분집합이다). 사실은 SSA 값에 붙는다: `mut`에 대입하면 새 값이고 옛 사실은 따라가지 않는다. 갈래의 사실은 그 갈래에서만 안다. variant의 field는 그 variant인 곳에서만 안다. 사실은 실행 순서를 따른다: struct의 field는 적은 순서로, 호출은 부르는 값을 인자보다 먼저 읽는다. or-pattern이 묶은 이름은, 패턴이 맞고 guard가 참인 첫 대안이 묶는 값이다. 그 값 가운데 하나라도 `where`를 만족하지 않을 수 있으면 그 이름도 그렇다. `with`에 쓴 impl의 fn의 본문과 closure의 본문은 언제 불릴지 모르므로, 각자 그 자리 앞에서 안 사실만 안다: `with` 블록이나 다른 fn의 사실은 모른다. 그 fn이 둘러싼 fn이 대입하는 `mut`, `let` 매개변수를 읽으면 그 값은 모르는 값이고 `where`도 사실이 아니다. `with` 블록 안에서 안 사실은 밖으로 나가지 않는다: 블록이 abort로 끝날 수 있다. 값을 주는 `match`, `if`가 끝난 뒤에는 갈래 가운데 하나를 탔다는 것과 그 갈래에서 안 사실, 그 갈래의 값을 안다. 반환하는 갈래의 값이 모두 정수 literal(또는 그런 `match`, `if`의 값)이면 결과가 그 가운데 가장 작은 값과 가장 큰 값 사이라는 것도 안다. 여러 `match`의 갈래를 함께 따져야만 하는 증명은 경우의 수가 갈래 수의 곱이라 step 한계를 넘을 수 있고, 그러면 증명하지 못한 것이다.

/ 증명에서의 fn: 부르는 쪽은 적힌 `ensures`만 보고 본문은 보지 않는다. 조건에 나오는 fn은 모르는 값이고, 그 fn의 `ensures`도 본문도 주지 않는다. 같은 입력이면 같은 값이라고 보는 것은 안정된(stable) fn뿐이다: `mut`, `let` 매개변수와 effect가 없고, 본문이 생성, `match`, `let`, `core`의 정수 impl의 연산과 비교, `!`, 다른 안정된 fn만 쓰는 것이다. 다른 모듈의 fn이 안정한지는 그 fn을 정의한 모듈의 source에서 정하고, 어느 모듈의 fn이 안정한지가 달라지면 그것을 볼 수 있는 모듈을 다시 증명한다. 실수의 연산과 비교는 여기에 들지 않는다. 그 밖의 호출은 부를 때마다 새 값이다. `core`에서 메모리를 읽는 것 가운데 안정하다고 보는 것은 `Bytes.get` 하나다: `Bytes`의 길이 안의 slot은 만든 뒤 다시 쓰지 않고, `region`은 `priv`라 `core`만 쓴다. `ensures`가 있는 다른 모듈의 fn은 그 모듈을 먼저 증명한 뒤에 그 `ensures`를 사실로 준다. 번역하지 못하는 식은 모르는 값이다. 미정: `ensures`에서 `mut`, `let` 매개변수를 읽는 것은 지금 오류다.

/ ensures: #raw("clause := \"ensures\" (ident \":\")? cond"). 최상위 fn, impl의 fn(타입 impl, ext impl, `with`에 쓴 impl 포함), cap operation에 쓴다. 절은 `,`로 나누고 `=` 앞에, cap operation이면 `;` 앞에 둔다. 마지막 절 뒤에는 `,`를 쓰지 않는다. closure에는 쓰지 않는다.

  #raw("fn reverse[T: PartialOrd](xs: Vec[T]): Vec[T]\n  ensures len: return.len() === xs.len(),\n  ensures cap(return) -> return.len() <= 10\n  = …", block: true)

  `ensures`의 조건에서 `return`은 결과 값이다. `return`은 키워드가 아니어서 다른 곳에서는 보통 식별자이고, 그 이름을 따로 묶지 않고 읽으면 오류다. 조건은 fn의 매개변수와 bound를 본문처럼 본다. 이름은 생략할 수 있고 그 절의 조건 전체를 가리킨다. 한 fn에서 이름이 겹치면 오류다. 뒤 절은 dependent tuple처럼 앞 절에 기댈 수 있다. 미정: 부르는 쪽이 이름 있는 절을 가리키는 방법. 미정: `ensures`에서 `mut`, `let` 매개변수의 이름이 들어올 때의 값과 나갈 때의 값 중 어느 것을 뜻하는지.

/ where: struct는 field 뒤에 `where cond` 하나를 쓸 수 있다: #raw("struct Range { priv from: usize, priv to: usize } where from <= to"). 조건의 값 이름은 그 struct의 field뿐이고, `return`은 쓸 수 없다.

/ where의 증명: struct 타입의 값을 가지면 `where`의 조건이 사실이다: 매개변수, 호출의 결과, 그 값에서 읽은 field(중첩된 struct와 tuple 포함)가 그렇다. 조건은 값을 넘기거나 반환할 때 증명한다: fn에 넘기거나, 반환하거나, 생성자에 써서 다른 값(struct, enum, tuple)에 넣거나, closure나 `with`의 fn이 capture하거나, abort하거나, `mut` 매개변수의 마지막 값이 될 때다. 안에 든 struct와 tuple의 조건도 함께 증명한다. field에 대입할 때는 검사하지 않고, 대입하며 둘러싼 struct를 다시 만드는 것은 값이 떠나는 것이 아니다: 그래서 대입 사이에도, 갈래 안에서 깨고 갈래가 합친 뒤에 고쳐도 된다. 검사하지 않은 값(직접 만든 struct, field에 대입한 값, 그런 값이 섞인 갈래의 결과와 그것들을 담은 값)은 `where`를 사실로 주지 않는다. 다만 만들거나 대입한 자리에서 조건이 이미 증명되는 값은 오류 없이 그 사실을 얻어, 검사한 값과 같다. `with` 블록이 끝나며 내보내는 값과, abort가 되돌려 둘 `with` 이전의 값은 그 자리에서 검사한다. 조건은 그 struct의 field만 읽고, equality에는 들지 않는다. platform이 만드는 값은 검사할 수 없으므로, `where`가 있는 struct를 결과에 담은 cap operation의 호출은 오류다. 이 거절은 증명하는 모듈에서 operation을 직접 부를 때만 본다: generic fn을 거치거나 증명하지 않는 모듈에서 부르면 걸리지 않는다. Lumo의 handler가 주는 결과는 그 handler의 반환에서 검사하고, platform은 host처럼 믿으므로 이것으로 증명이 틀리지는 않는다. field가 모두 `priv`인 struct는 선언한 모듈만 만들고 바꾸므로 그 모듈만 증명하고, 아니면 프로그램의 모든 모듈을 증명한다.

/ host가 넘기는 값: build의 host는 export한 fn에 매개변수 타입을 만족하는 값을 넘긴다고 믿는다. `where`는 타입의 일부여서, 다른 타입의 표현을 맞춰야 하는 것처럼 `where`도 지켜야 한다. export를 막거나 실행 중에 검사하지 않는다. JavaScript 경계는 method가 있는 타입의 값을 class로 복사할 뿐 검증하지 않는다. host가 이를 어기면 그 프로그램의 증명(`where`와 그것에 기댄 `ensures`)은 무효다.

  `core`의 `String.from_utf8`은 UTF-8 조건을 담은 `struct Utf8Bytes { priv bytes: Bytes } where utf8_valid_up_to(bytes, 0) === bytes.len`을 거쳐 decode한다. platform의 `Text.decode`는 그대로 `(Region, start, len)`을 받는다.

/ 조건: 조건(`cond`)은 다음 중 하나다.

  - `Bool` 식 `t`: `t`가 `Bool.true`라는 뜻이다.
  - `a === b`: 같은 값이라는 뜻이다. 두 쪽의 타입이 같아야 하고 `PartialEq`는 필요 없다. `==`는 그대로 `PartialEq`를 실행한다. `===`라는 표기는 임시다.
  - `p && q`, `p || q`, `!p`.
  - `p -> q`: `p`이면 `q`다. `q`는 `p`를 아는 채로 검사한다. 가장 약하게 묶고 오른쪽 결합이다: `a && b -> c -> d`는 `(a && b) -> (c -> d)`다.

  괄호로 묶을 수 있다. `===`와 `->`는 조건에만 쓴다. 조건이 아닌 식과, `Bool` 식의 안(호출의 인자, `match`의 갈래 등)에서는 오류다. 조건 바깥쪽에는 `=`를 쓸 수 없다: `=`는 fn의 본문을 연다.

  조건의 타입 오류는 조건의 그 자리에서 알린다.

  계약은 본문이 정한 타입을 읽기만 하고 정하지 않는다. 본문의 requirement를 모두 풀고 integer literal의 타입을 정한 뒤에 계약을 검사한다. 그래서 `with`에 쓴 impl의 fn에 붙인 `ensures`도 둘러싼 코드의 타입, impl 선택, effect를 바꾸지 않고, 그 `with` 자리에서 보이는 이름만 본다.

  조건의 식은 본문의 식이 받는 검사를 모두 받는다: closure는 바깥 이름을 바꿀 수 없는 것 같은 제한이다. 조건은 실행하지 않으므로 이 검사에만 쓰고, 만드는 코드에는 들지 않는다. 지금은 abort할 수 있는, `with`에 쓴 impl의 fn의 조건은 literal의 범위 밖의 lowering 검사를 받지 않는다: lowering이 abort 뒤의 호출을 본문에서도 받지 못하기 때문이다. 또 fn의 본문의 타입이 `!`이면, `with`에 쓴 fn이든 아니든, 그 `ensures`는 literal의 범위 밖의 lowering 검사를 받지 않는다: `return`에 줄 값이 없어 조건을 lowering 검사에 넣지 않는다.

/ 조건의 정수: 조건의 정수 산술과 비교는 수학의 정수에서 한다(`ubig`, `ibig`). 그래서 `start + len <= cap`은 overflow하지도 trap하지도 않는다. 타입 검사는 다른 식과 같고, 식의 타입은 적힌 정수 타입 그대로다. 그래서 integer literal은 본문에서처럼 그 타입의 범위에 들어야 한다. 타입 있는 조건 안에서 core의 정수 impl로 푼 연산이 수학 연산을 뜻한다. 미정: 그 결과를 정수 타입의 매개변수에 넘길 때의 범위.

/ 조건의 impl: 조건은 부른 cap operation과 bound 있는 호출마다 고른 `impl`을 기록한다. 조건 안의 호출은 그 impl을 `{…}`로 적을 수 있다: bound를 채우는 것은 `f{T as PartialOrd}(xs)`, 이름 있는 impl은 `f{descending[T]()}(xs)`다. 여러 개면 `,`로 나눈다. `T as Cap`은 둘러싼 bound나 이름 없는 impl로 `Self`가 `T`인 `Cap`의 instance를 채운다. 이름 있는 impl의 `[…]`는 그 impl의 타입 인자이고, 추론할 수 있으면 생략한다. 적지 않은 requirement는 보통 호출처럼 푼다. 가능한 impl이 하나뿐이면 `{…}`를 생략할 수 있다. 가능한 impl은 보통 호출이 고르는 것(bound나 이름 없는 impl)과, 그 instance를 채울 수 있는 보이는(자기 모듈, `core`, 직접 `import`한 모듈) 이름 있는 impl이다. 둘 이상이면 `{…}` 없이는 오류다. `Self`가 없는 cap은 effect여서 이름 있는 impl을 세지 않고 보통 호출처럼 `with`나 함수의 effect가 채운다. `with`가 이미 impl을 고른 instance도 그렇다. 연산자에는 `{…}`를 쓸 수 없으므로 그때는 `lt{T as PartialOrd}(a, b)`처럼 함수로 쓴다. `{…}` 없이 이름 있는 impl을 고르지는 않는다. 이름 있는 impl은 `with`처럼 고르지만 그 호출에만 적용된다. abort하는 impl은 고를 수 없다. 적은 impl이 호출의 어느 requirement도 채우지 않으면 오류다. 한 항목이 아직 채우지 않은 requirement 여럿을 채울 수 있고 그것들이 같은 instance면, 항목은 선언 순서대로 하나씩 채운다: `fn two[T: PartialOrd, U: PartialOrd]`를 `T`, `U`가 모두 `Light`로 부르면 `two{descending(), Light as PartialOrd}(x, x)`는 `T`에 `descending`을 쓰고, 항목이 하나면 `T`만 채워 `U`는 여전히 모호하다. 서로 다른 instance를 채울 수 있는 항목은 오류다. `{…}`는 조건에만 쓴다. record 생성 `Name { field: e }`와는 `{` 뒤 첫 이름 다음이 `:`인지로 갈린다.

== 값과 계산

/ box: Lumo 타입 `box T`는 계산 타입 `T`를 값으로 담는다. LMIR에서는 #raw("thunk T")가 되고, 그것을 쥔 값은 #raw("thunk T at {c}")처럼 capture 집합을 가진다. `T`는 fn, handler, 번들 같은 계산 타입이어야 한다. `box Int`는 오류다.

  Lumo에는 계산 매개변수가 없고 모두 매개변수로 받는다. Lumo → LMIR lowering은 `box`가 없는 fn 타입 매개변수를 계산 매개변수로 내린다. 받은 계산을 저장하거나 반환하려면 매개변수를 `box`로 받는다: `fn register(cb: box fn())`. 데이터 필드와 원소처럼 값만 들어가는 자리의 계산 타입도 `box`로 적는다.

/ 자동 삽입: Lumo 식에는 값과 계산의 구분을 적지 않는다. 타입에서는 `box`로 적는다. #raw("return"), #raw("thunk"), #raw("force")는 Lumo → LMIR lowering이 자동으로 삽입한다.

  #raw("thunk")는 계산이 `box` 자리에 들어가는 곳에 삽입한다. 예: `register(double)`의 `double`에는 #raw("thunk")가 삽입되고, `map(xs, double)`의 `double`과 `f(g(x))`의 `g(x)`에는 삽입되지 않는다.

  #raw("force")는 `box` 값을 부르는 곳, `box`에 든 번들의 멤버를 꺼내는 곳, `box`에 든 handler를 `with`로 쓰는 곳에 삽입한다.

  `box` 값을 `box`가 없는 fn 타입 매개변수에 넘기는 곳에는 아무것도 삽입하지 않고 그대로 넘긴다. `box` 값은 이미 계산 매개변수가 받는 thunk다.

  #raw("return")은 값이 계산 자리에 오는 곳에 삽입한다. 함수 본문의 결과, `let`의 우변, match 갈래가 계산 자리다.

== mode

/ mode: Lumo의 mode는 OxCaml식 다축 구조다. 각 축에는 sub-moding이 있다.

  staticity는 축 하나이며 의미는 2LTT를 따른다. comptime과 단계가 있는 macro는 이 축으로 한다.

  축은 일단 locality와 staticity 둘이다. locality는 계산과 thunk가 밖으로 나갈 수 없는 scope다. 규칙은 LTIR 설계의 locality 항목에 적는다. 별도 개념이던 감금(Imprisonment)은 이 축으로 대체한다.

  Lumo 소스에는 capture 집합을 적을 수 없다. Lumo 타입은 `Vec`이고, `Vec at {a}`처럼 capture 집합이 붙은 타입은 LMIR부터 보인다.

  Lumo → LMIR lowering은 `box`를 담은 타입의 매개변수에 capture를 적지 않는다. 그 매개변수가 쥔 것은 매개변수 이름으로 가리킨다(LTIR 매개변수 항목). 반환 타입의 capture 집합은 본문에서 추론한다. 예: Lumo `fn id(v: Vec): Vec`은 LMIR에서 #raw("fn (v: Vec) -> return Vec at {v}")가 된다.

  locality 축의 sub-moding은 capture 집합의 포함 관계다. 규칙은 LTIR 설계의 capture 집합 항목에 적는다.

  미정: mode 문법, 각 축이 어느 층까지 남는지.
