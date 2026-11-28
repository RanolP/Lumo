= Lumo 설계

== 형식

/ 식 중심: Lumo는 식 중심 언어다.

== 데이터 정의

/ enum: 데이터는 `enum`으로 정의한다. 타입 매개변수를 넣을 수 있다.

  표기: #raw("enum Name { .variant, .variant(Unnamed, Field, Types), .variant { named: Field, types: Here }, ... }")

  미정: LMIR tag 이름. #raw("module$A.name")을 검토 중이다.

== 값과 계산

/ 자동 삽입: Lumo 소스에는 값과 계산의 구분을 적지 않는다. #raw("return"), #raw("thunk"), #raw("force")는 Lumo → LMIR lowering이 자동으로 삽입한다.

  미정: 삽입 규칙.
