= LMIR 설계

LMIR의 문법과 타입 규칙은 #link("ltir.pdf")[LTIR]과 같다.

LMIR에는 `dup`과 `drop` 표현이 없으며, 이를 포함한 프로그램은 올바른 LMIR이 아니다.

LMIR의 fn 선언은 Lumo fn이 쓴 inline attribute를 앞에 쓸 수 있다: #raw("#[inline(always)] fn _L4core2lt`lt`[_V0`T`] {_L4core10PartialOrd[_V0]} (left: _V0, right: _V0): _L4core4Bool := …"). `#[inline]`, `#[inline(always)]`, `#[inline(never)]`만 쓸 수 있고, 한 fn에 하나만 쓴다. 최적화가 이를 읽고(#link("ltir.pdf")[LTIR]의 최적화 항목), LTIR로 내릴 때 지운다. LTIR에는 attribute가 없다.

LMIR의 값 변수는 0번 이상 자유롭게 사용할 수 있다.

LMIR → LTIR은 alpha-renaming 후 `dup`과 `drop`을 삽입하며, 이름은 de Bruijn level `%k`를 쓴다.

lowering은 마지막 사용을 제외한 각 사용 지점에 새 SSA 이름을 바인딩하는 `dup`을 삽입한다.

사용하지 않는 경로와 `match` branch 시작에는 필요한 `drop`을 삽입한다.
