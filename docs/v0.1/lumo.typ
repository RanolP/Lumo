= Lumo 설계

== 형식

/ 식 중심: Lumo는 식 중심 언어다.

== 값과 계산

/ 자동 삽입: Lumo 소스에는 값과 계산의 구분을 적지 않는다. #raw("return"), #raw("thunk"), #raw("force")는 Lumo → LMIR lowering이 자동으로 삽입한다.

  미정: 삽입 규칙.
