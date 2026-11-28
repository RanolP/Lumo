= Lumo 설계

== 형식

/ 식 중심: Lumo는 식 중심 언어다.

== 데이터 정의

/ enum: 데이터는 `enum`으로 정의한다. 타입 매개변수를 넣을 수 있다.

  표기: #raw("enum Name { .variant, .variant(Unnamed, Field, Types), .variant { named: Field, types: Here }, ... }")

  이름 있는 field의 순서는 선언 순서와 상관없이 재배치할 수 있다. field 이름은 값의 시작 주소에 대한 상대 위치를 가리킨다. 이로써 struct packing이 가능하다.

  미정: LMIR tag 이름. #raw("module#A.name")을 검토 중이다. `$`는 Lumo 식별자에 쓸 수 있는 문자이므로 구분자로 `#`을 쓴다.

== 값과 계산

/ 자동 삽입: Lumo 소스에는 값과 계산의 구분을 적지 않는다. #raw("return"), #raw("thunk"), #raw("force")는 Lumo → LMIR lowering이 자동으로 삽입한다.

  미정: 삽입 규칙.
