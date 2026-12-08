# lumo proofs

LMIR→LTIR 변환이 넣는 `dup`/`drop`이 exactly-once 검사기를 통과함을 Lean 4로 증명한다. 삽입 규칙은 두 가지다.

- 마지막이 아닌 사용 직전에 `let %n = dup x in …`을 넣는다.
- 어떤 경로에서 쓰지 않는 이름은 스코프나 분기 시작에서 `drop`한다.

증명은 두 단계(T1, T2)로 계획했다. T1(dup/drop 삽입 결과가 이름마다 정확히 한 번 소비됨)은 끝났고, T2(참조 카운트 의미론에서의 안전성)는 명제만 있다.

## 증명된 것 (T1: exactly-once)

`Lumo/Proof.lean`의 `theorem lower_linear`:

```lean
theorem lower_linear {G Γ : List String} {e : Expr}
    (hΓ : ∀ z ∈ Γ, z ≠ "_" ∧ NotD z) (h : WS G Γ e) : Linear G Γ (insert Γ e)
```

- `WS G Γ e`: 매개변수 `Γ`, 전역 `G` 아래 스코프가 맞고 SSA(바인더가 스코프 안 이름과 겹치지 않음)인 LMIR 본문. `NotD z`: `z`가 dup 복사본 이름(`%dup:` 접두사)이 아님.
- `insert Γ e`: `bootstrap/src/lowering/dup-drop.ts`의 삽입 규칙을 그대로 옮긴 실행 가능한 Lean 구현(`Lumo/Lower.lean`).
- `Linear G Γ e'`: TS exactly-once 검사기를 이름별로 형식화한 `chk`(`Lumo/Check.lean`)로 돌렸을 때, 매개변수와 모든 지역 바인더가 모든 경로에서 정확히 한 번 소비된다.
- 단계 보조정리: `ins_self`(한 이름에 대한 삽입이 그 이름을 정확히 한 번 소비), `ins_pass`(다른 이름의 검사 결과는 불변), `manage_self`/`manage_pass`(스코프 시작 처리), `unused_lowerE`/`ok_lowerE`/`cf_lowerE`(`lowerE` 귀납).

## 대상 조각

변수, `let`, 튜플, 태그, 튜플·태그·캡처 패턴(중첩 허용)의 `match`, 호출, `force`, `return`.

클로저(`fn` 리터럴, `thunk`)는 `WS`가 거부하므로 T1 증명 밖이다. 효과, `cap`, handler, `with`, `abort`, `join`, 재귀 타입도 제외한다.

입력은 alpha-rename(`Lumo/Rename.lean`, TS `alphaRename` 미러) 이후의 SSA 본문이다. rename 자체는 증명하지 않았다.

## 미완

- `Lumo/T2Unfinished.lean`: refcount 의미론과 T2 성질(`NoUseAfterFree`, `ResultEq`, `NoLeak`)을 명제로만 정의했다. 증명은 없다.

## capability 해석 (Lumo/Effects.lean)

capability를 쓰는 모든 경로(암묵 perform, 이름 있는 perform, 호출이 요구하는 effect, operation의 effect, thunk force, handler 절의 effect)는 하나의 함수 `resolve`로 간다. `resolve`는 정적 scope에서 적힌 instance와 구문상 같은 첫 항목의 evidence 이름을 돌려준다. Core는 타입을 갖지 않고 런타임은 evidence 이름만 넘긴다(평가기의 evidence 환경은 lexical이다).

- `mono_id`: monomorphisation은 Core를 바꾸지 않는다 (`mono σ c = c`).
- `resolve_sound`, `resolve_subst`: `resolve`가 돌려준 evidence는 적힌 instance가 같은 항목의 것이고, 어떤 타입 대입 아래에서도 그 항목의 instance는 같다.
- `static_vs_key`: 바깥 `Raise[String]` handler와 generic fn 안의 `Raise[E]` handler 예에서 정적 evidence는 바깥 handler에 닿고, 치환된 key로 런타임에 찾는 옛 설계는 안쪽 handler에 닿는다.
- `no_ambiguity_needed`: `{Raise[E], Raise[F]}`를 `String, String`으로 부르면 두 evidence가 같은 handler로 풀리고 실행이 결정적이다.

handler 값(`withV`)과 for-list 규칙:

- `bOk_subst`, `withV_strict`: for-list의 두 instance가 unify될 수 있으면 형성 자리에서 거부한다(B'). 검사를 통과한 for-list는 어떤 타입 대입 뒤에도 중복이 없다.
- `candidate_A_examples`: 순서를 가진 for-list에서 첫 항목이 이기는 방식(A)의 실행 예. 증명은 예시뿐이다.
- `candidate_Bpost_needs_instantiation_check`: 대입 뒤 중복을 거부하는 방식은 인스턴스마다 다시 검사해야 함을 보이는 예.

evidence를 나르는 값 타입(thunk, fn 값, handler for-list)의 layout 안정성:

- `layout_subst`: `WF S`이면 `layout (S.map (subst σ)) = (layout S).map (subst σ)`. layout은 instance의 preorder 토큰 철자로 정렬한 것이다.
- `WF_subst`: `WF S`는 모든 `σ` 아래에서 보존된다. `σ`에 대한 가정은 필요 없다.
- `WF_bOk`, `WF1_WF`: `WF`는 B'를 함의하고, cap마다 instance가 하나라는 `WF1`은 `WF`를 함의한다.
- `S1_not_WF`, `both_bOk`, `no_stable_order`: `S1`은 `bOk`이지만 `WF`가 아니고, `S1`과 `S2`를 함께 안정시키는 순서 함수는 없다. `S2`는 `WF`다(`S2_WF`).

## mode

mode는 축마다 sub-moding을 갖는 다축 구조다. 축은 locality와 staticity 둘이다. locality 축의 타입 규칙(scope 탈출 불가, capture 집합)은 `Lumo/Locality.lean`에 있다(`HasTy`, `escape_free`, `with_result_clean`, `clause_no_abort_escape`, `callee_no_foreign_scope`, `force_param_ok`, `return_param_rejected`, `call_result_scopes`, 이름 기준 layout 보조정리 등 이전 정리는 이름 그대로 있다). mode 정리는 `Lumo/Modes/`에 있다.

### locality 축 (Lumo/Modes/Order.lean)

보이는 scope 목록 `Δ`(머리가 가장 안쪽)에 대해 mode `Loc Δ`는 가장 바깥에서 센 깊이다. 0이 global(제한 없음)이고 가장 안쪽 scope가 `Δ.length`다. `lvlName Δ c`는 capability 변수 `c`의 scope가 갖는 깊이, `setLvl Δ cs`는 capture 집합의 mode다.

- `Loc.Sub`: `a ≤ b`는 a인 값을 b가 허용되는 자리에 쓸 수 있다는 뜻이다. global은 어디든, 바깥 scope의 값은 안쪽 scope가 허용되는 자리에 쓸 수 있다. 이 순서는 locality 규칙의 대입(capture 집합이 같을 때만)에는 쓰이지 않는다.
- `sub_refl`, `sub_trans`, `sub_antisymm`, `sub_total`, `global_sub`: `Sub`는 전순서(고정된 사슬 위의 부분순서)이고 global이 최소다.
- `meet_isGlb`: `meet`(`min`)은 greatest lower bound다.
- `join_isLub`: `join`(`max`)은 least upper bound다. `join_isGlb_restricts`: 제한이 센 쪽을 위로 읽는 쌍대 순서(`Restricts`)에서는 `join`이 greatest lower bound(meet)다.
- `scope_sub_total`: 보이는 scope의 mode는 항상 비교 가능하다(사슬이므로 meet이 전함수다).
- `lvlName_inj`, `scope_sub_antisymm`: scope 이름이 서로 다르면 mode도 서로 다르다. 그러므로 실제 scope 위에서 `Sub`는 반대칭이다.
- `outer_scope_sub_inner`: 바깥 scope의 mode가 안쪽 scope의 mode 아래에 있다.
- `setLvl_append`, `setLvl_le_iff`, `Loc.ofSet_eq_joinAll`: capture 집합의 mode는 원소 mode의 join이다.
- `innermost_eq_join`: 명세의 "capture 집합에 변수가 여럿이면 가장 안쪽 scope"(`innermost`가 scope 사슬을 안쪽부터 훑어 처음 찾는 이름)의 mode는 capture 집합 mode들의 join(`Loc.ofSet`)과 같다. `innermost_is_glb_restricts`: capture 집합의 이름이 모두 `Δ`에 있으면, 제한 순서에서 그 mode는 각 원소 mode의 하계다. `innermost_eq_join`도 같은 전제를 요구한다.

### mode 판정 (Lumo/Modes/Typing.lean)

`HasTyM Δ Γ e T J m`은 `HasTy Δ Γ e T J`에 항의 locality mode `m`을 붙인 판정이다. 타입은 capture 집합을 그대로 갖고, `m`은 mode 대수로 계산한다(`force`는 `max m (setLvl Δ cs)`, `let`/쌍은 `max`, `abort a`는 `lvlName Δ a`). `with`와 handler 절의 탈출 조건은 "결과 타입의 mode가 연 scope보다 바깥이다"(`modeT … ≤ Δ.length`)로 쓴다.

- `HasTyM_mode`: `m`은 J의 mode다(`m = setLvl Δ J`). `HasTyM_mode_le`: `m ≤ Δ.length`.
- `modeT_le_iff`: 타입이 `c`가 여는 scope 아래 mode에 들어가는 것과 `c ∉ T.caps`는 같다.
- `HasTy_of_HasTyM`, `HasTyM_of_HasTy`, `hasTy_iff_hasTyM`: 문맥 `Γ`의 타입이 `Δ`에서 형성 가능하면(`CtxWF Δ Γ`) `HasTy Δ Γ e T J ↔ HasTyM Δ Γ e T J (setLvl Δ J)`이다. `CtxWF` 없이는 알 수 없는 scope 이름에 mode가 없어서 증명하지 못한다.
- `escape_freeM`, `with_result_cleanM`, `clause_no_abort_escapeM`: 위 동치를 통해 `escape_free`, `with_result_clean`, `clause_no_abort_escape`에서 얻은 따름정리다. `with_result_mode_outer`: with의 결과 mode는 `Δ.length` 이하다.
- `mode_not_compositional`: mode 하나만으로는 판정이 합성되지 않는다. 열린 scope `c`와 바깥 scope `d`를 건드리는 집합과 `c`와 더 안쪽 scope `e`를 건드리는 집합은 body mode가 같은데(`c`), with를 닫은 뒤 mode가 다르다. 그래서 타입에는 capture 집합이 남아야 하고 `HasTyM`도 `J`를 유지한다.

### capture 집합 포함 관계 (Lumo/Modes/Inclusion.lean)

`HasTyIncl`은 `HasTy`의 모든 규칙에 subsumption을 더한다. `SameShape`로 타입 생성자의 구조를 유지하고, capture 집합은 포함 관계로 넓히며, 결과 타입은 현재 scope에서 형성 가능해야 한다. 이름 있는 capability 매개변수의 `AssignP`와 `layoutP`는 기존 정의를 유지한다.

- `HasTy_incl`: 기존 `HasTy` 유도를 확장 판정으로 옮긴다.
- `subsumption_incl`: 기존 판정의 타입을 같은 구조의 더 큰 capture 집합으로 넓힌다.
- `escape_free_incl`: 형성 가능한 문맥에서 결과 타입과 실행이 건드리는 scope는 현재 scope 안에 있다.
- `with_result_clean_incl`: `with`가 연 scope는 결과 타입에 나타나지 않는다.
- `clause_no_abort_escape_incl`: handler 절의 abort scope는 결과 타입과 실행의 scope 집합에 남지 않는다.
- `callee_no_foreign_scope_incl`: 확장 판정으로 검사한 함수의 인자와 결과에는 함수 자신의 scope 밖 이름이 나타나지 않는다.
- `narrowing_allows_escape`: capture `{c}`를 빈 집합으로 좁히면 `with c` 안의 capability 값을 쌍에 담아 밖으로 내보내는 유도가 생긴다. `HasTyNarrow`로 그 유도와 엄격한 집합 축소, 기존 판정의 거부를 증명한다.
- `union_param_instantiates`: `FnOkK`의 capture 변수 `κ`를 두 인자 집합 `cs1 ++ cs2`로 치환하면 thunk 인자의 capture 집합이 그 합집합이 된다. 목록은 원소의 소속 여부로 집합을 표현한다.
- `call_result_scopes_union`: 위 치환 뒤 호출 결과의 scope는 두 인자 집합과 함수 자신의 capability 매개변수 치환 결과의 합집합 안에 있다. 기존 `call_result_scopes`는 결과가 함수 자신의 매개변수 치환 결과 안에 있다는 더 강한 성질을 제공한다.
- `call_result_free_of_union_scopes`: 인자 합집합에만 있고 함수 자신의 매개변수 치환 결과에는 없는 scope는 호출 결과에 나타나지 않는다.

### 함수 매개변수 반공변 (Lumo/Modes/Contravariance.lean)

`Locality.lean`과 독립인 작은 모델이다. 타입은 `unit`, capture 집합을 가진 `thunk`, 매개변수 하나를 받는 `fn P r`이고 매개변수는 임의의 타입이다. callScoped 매개변수는 `thunk []`다. `Sub strict`는 함수의 매개변수를 반공변으로, 결과를 공변으로 비교한다. `strict = true`가 실제 규칙이고 `strict = false`는 callScoped 예외를 뺀 느슨한 규칙이다. 예외(`ParamOk`)는 대상 매개변수가 `thunk []`이면 원본 매개변수도 `thunk []`이어야 한다는 것이다. 인자는 callScoped 매개변수에 어떤 thunk든 넘길 수 있고, 그 밖에는 `Sub`로 매개변수 타입에 맞아야 한다. 값 의미(`Sem`)는 값이 실제로 쥐는 capture를 기록하고, 함수 값은 (인자, 결과) 표본의 유한 목록이다.

- `sub_refl`, `sub_trans`: `Sub`는 두 규칙 모두에서 반사적이고 추이적이다. 추이성은 가운데 타입에 대한 귀납으로 증명하며, 예외 조건도 추이적이다.
- `escape_free_contra`: 반공변 subsumption이 있어도 형성 가능한 문맥에서 결과 타입의 이름은 현재 scope 안에 있다.
- `with_result_clean_contra`: 반공변 subsumption이 있어도 `with`가 연 scope는 결과 타입에 나타나지 않는다.
- `call_scope_not_in_result`: 검사한 함수의 호출 scope는 결과 타입에 나타나지 않는다.
- `sub_sound`: 엄격한 `Sub`는 값 의미를 보존한다. `S`에 맞는 값은 `T`에도 맞는다.
- `sem_param_sound`: 매개변수 자리의 값에 대해 반공변과 예외가 건전하다. 대상 매개변수가 `thunk []`이면 인자는 어떤 thunk든 받고, 예외가 원본 매개변수도 `thunk []`로 묶는다.
- `callscoped_exception_needed`: 예외를 뺀 규칙에서는 `with s` 안에서 `s`를 캡처한 thunk를 `keep`에 넘기는 식이 결과 `thunk {c}`로 검사를 통과한다. 엄격한 규칙은 같은 식을 거부한다. 타입에는 `s`가 나타나지 않지만 `keep`이 인자를 그대로 돌려주므로 `s`가 탈출한다.
- `callscoped_loose_unsound`: 느슨한 규칙은 `fn (thunk {c}) -> thunk {c}`를 `fn (thunk []) -> thunk {c}`에 허용하고 엄격한 규칙은 거부한다. 인자를 돌려주는 함수 값은 앞의 타입에는 맞지만 뒤의 타입에는 맞지 않는다. 호출 scope의 thunk를 받으면 `{c}` 밖의 capture를 돌려주기 때문이다.
- `higher_order_flip`: 매개변수 자체가 함수일 때 반공변이 두 번 뒤집힌다. `fn (fn (thunk {c}) unit) unit`은 `fn (fn (thunk {c,d}) unit) unit`에 맞고 그 역은 거부된다.

모델 밖: 쌍, abort, effect, union, 정수 확장, 여러 매개변수는 다루지 않는다. thunk 안쪽 타입은 의미에서 무시하고, 함수 값은 유한 표본으로 추상화한다.

### 매개변수 반공변의 일반 축 (Lumo/Modes/ParamGeneral.lean)

`Contravariance.lean`이 locality 축을 다룬 데 이어 union, 정수 리터럴 확장, abort 플래그, effect 집합 축에서 매개변수 반공변이 건전함을 증명한다. 타입은 원자, `union`, `fn P E ab r`(effect 집합 `E`, abort 플래그 `ab`)이다. 원자는 preorder(반사·추이)와 단조 의미를 묶은 `AtomSys`로 추상화하고, 정수 확장은 `lit n ≤ i64`인 구체 인스턴스 `intSys`로 실현한다. `Sub`는 매개변수를 반공변, 결과를 공변으로 비교하고 `E1 ⊆ E2`와 `ab1 → ab2`를 요구한다. `SubInv`는 매개변수를 양방향으로 요구하던 옛 불변 규칙이다. 함수 값은 (인자, 결과) 표본의 유한 목록에 실제 effect 집합과 abort 여부를 더한 것이다.

- `sub_sound`: `Sub`는 값 의미를 보존한다. `S`에 맞는 값은 `T`에도 맞는다. 네 축 모두 한 번에 증명한다.
- `sub_refl`: 원자 순서가 반사적이면 `Sub`도 반사적이다.
- `sub_trans`: 원자 순서가 추이적이면 `Sub`도 추이적이다. 세 타입의 크기 합에 대한 귀납으로 증명하며, union 왼쪽 규칙의 역전과 매개변수 비교의 방향 뒤집힘을 함께 다룬다.
- `inv_sub`: 옛 불변 규칙이 받는 쌍은 새 규칙도 받는다.
- `union_flip`: `fn (lit 1 | lit 2)`는 `fn (lit 1)`의 부분 타입이고 그 역은 거부된다.
- `int_flip`: `fn (i64)`는 `fn (lit 5)`의 부분 타입이고 그 역은 거부된다.
- `abort_flip`: `fn (fn! ...)`을 받는 함수는 `fn (fn ...)`을 받는 자리에 쓸 수 있고 그 역은 거부된다.
- `effect_flip`: effect를 가진 함수를 받는 함수는 순수 함수를 받는 자리에 쓸 수 있고 그 역은 거부된다.
- `invariance_rejects`: 옛 불변 규칙은 위 네 쌍을 모두 거부한다.

모델 밖: capability 연산 시그니처 비교(`operationAssignable`)는 불변으로 남아 있어 다루지 않는다. 매개변수 하나, 다형성, 쌍, locality 축은 다루지 않으며, 함수 값은 유한 표본으로 추상화한다.

### staticity 축 (Lumo/Modes/Staticity.lean)

2LTT식 두 단계의 최소 계산이다. mode는 `static`/`dynamic`이고 `static ≤ dynamic`이다. 변수는 타입과 mode를 갖는다. 항은 변수, 자연수 리터럴, `+`, `bool` 리터럴, `if`, `λ`/적용, `lift`다. `λ`가 묶는 변수의 mode는 `λ` 자신의 mode다. static 값이 dynamic 자리에 쓰이는 길은 `lift`뿐이다. `if`는 scrutinee mode가 결과 mode 이하여야 한다.

평가기는 fuel을 받는 big-step 함수 `eval n ρ e : Option SVal`이다(fuel이 바닥나거나 막히면 `none`). 아래 정리는 모든 `n`에 대해 성립한다. 정지성은 증명 대상이 아니다.

- `Stage.le_refl`, `Stage.le_trans`, `Stage.le_antisymm`, `Stage.static_le`, `Stage.le_dynamic`: sub-moding은 부분순서이고 static이 최소다.
- `static_mentions_static`: static mode의 항은 static 변수만 언급한다.
- `dynamic_var_dynamic`: dynamic 변수를 언급하는 항은 dynamic mode다.
- `ite_dynamic_scrutinee`: dynamic 변수를 언급하는 scrutinee의 `if`는 결과가 dynamic이다.
- `fundamental`: static mode 항은, static 변수에서 일치하는 두 환경에서 같은 fuel로 평가한 결과가 논리적 관계 `VR`로 이어진다(base 타입에서는 같은 리터럴, 함수 타입에서는 관계된 인자에 관계된 결과를 내는 closure).
- `noninterference_rel`: `fundamental`의 형태로, 모든 타입 `A`에 대해 `ROpt A`가 성립한다.
- `noninterference`: `Γ ⊢ e : A @ static`이고 `A`가 `nat`/`bool`이며 두 환경이 static 변수에 같은 리터럴을 가지면 모든 fuel `n`에서 `eval n ρ1 e = eval n ρ2 e`다. 함수 타입 결과는 closure가 환경을 담아서 항등이 아니라 `VR` 관계로 말한다.
- `eval_lift`: `lift`는 연료 한 단위만 쓰고 값을 바꾸지 않는다.

## 언어 soundness (1단계: 핵심 계산)

`Lumo/Soundness/Core.lean`에 LTIR 핵심 계산의 구문, 타입 판정, small-step 관계를 정의하고, `Lumo/Soundness/Theorems.lean`에서 다음 두 정리를 증명한다. 두 정리는 `Lumo.Soundness.Core` 이름 공간에 있으며, 전제인 `Program.WellTyped`는 선언 이름의 유일성, 닫힌 매개변수·결과 타입, 전체 프로그램 시그니처 아래 각 선언 본문의 타입을 요구한다.

- `progress`: `p.WellTyped`와 `CompTy p.signature [] [] c r`로부터 `Terminal c ∨ ∃ c', Step p c c'`를 증명한다. 끝난 계산은 `return`, fn 리터럴, bundle 리터럴이다.
- `preservation`: 같은 두 전제와 `Step p c c'`로부터 `CompTy p.signature [] [] c' r`를 증명한다. 축약은 계산 타입을 보존한다.

값 표현은 태그, 튜플, thunk, roll, unroll, 변수로 구성한다. 계산은 return, let, force, 값·계산 매개변수를 받는 fn과 호출, 상호 재귀 최상위 함수 참조, bundle과 BundleApp, match, dup, drop을 포함한다. 타입은 단일 태그, 튜플, untagged union, 값 바닥 `bot_v`, iso-recursive mu, thunk와 return·함수·bundle 계산 타입, 계산 바닥 `bot_c`를 포함한다. 부분 타입은 반사성·추이성, 두 바닥, union 도입·제거, 튜플·thunk·결과의 공변성, 함수 매개변수의 반공변성을 포함하며 값·계산 판정 모두 subsumption을 허용한다. bundle 부분 타입은 같은 순서의 같은 태그마다 계산 타입을 공변으로 비교한다.

값 변수와 계산 변수는 별도의 de Bruijn 인덱스를 사용한다. 함수의 매개변수와 패턴의 캡처는 왼쪽부터 문맥의 앞부분을 차지한다. 호출은 계산 인자를 평가하지 않고 그대로 동시에 치환한다. 최상위 선언 전체의 시그니처를 각 본문 검사에 사용하여 상호 재귀를 허용하며 선언 이름과 bundle 태그의 중복을 거부한다. 평가 문맥은 let의 첫 계산, 호출 대상, BundleApp 대상으로 구성한다. fn 본문, thunk 본문, bundle 항목, 계산 인자 내부에서는 축약하지 않는다.

`Val.unroll`은 변수에 든 재귀 값도 펼칠 수 있게 한다. 타입 규칙은 `v : mu X. T`와 그 mu 타입의 닫힘으로부터 `unroll v : T[X := mu X. T]`를 얻는다. `instantiate`가 사용하는 값 치환은 smart constructor `unrollValue`로 `unroll (roll v)`를 즉시 `v`로 소거한다. 값 표현이 남아 있으면 `ValueEval`이 튜플·roll 내부까지 정규화하며 thunk 본문은 평가하지 않는다. force와 match에는 이 소거를 수행하는 행정적 small-step 규칙을 둔다. match의 case 선택도 정규화된 값에 대해서만 패턴을 검사한다. `normalize_val`은 닫힌 값의 정규화 결과가 같은 타입과 `Shape`를 가진다는 사실을 증명하고, `normalized_no_unroll`은 그 결과의 맨 앞에 unroll이 남지 않음을 증명한다. mu는 이름 있는 타입 변수를 사용하며 닫힌 mu 타입만 타입 치환에 대입한다.

패턴은 정확한 태그, 튜플 원소 캡처, 중첩 튜플을 허용하고 전체 값 캡처를 거부한다. `Matches`는 캡처 값을 왼쪽부터 나열한다. 여러 case가 맞으면 위에서부터 처음 맞는 case를 선택한다. `Exhaustive`는 대상 타입의 값 형태마다 맞는 case가 존재한다는 의미적 전제다. 값 형태 판정 `Shape`는 패턴이 관찰할 수 없는 thunk 내부 코드의 타입을 지워 보수적으로 검사한다. 전수성 검사 알고리즘은 증명 범위 밖이다.

다형성, 효과, capability, handler, with, perform, abort, join/jump, locality와 capture 집합, 참조 카운팅은 제외한다. 타입 인자는 실행 전에 소거하므로 구문에 포함하지 않는다. 기존 exactly-once 및 mode 증명과는 독립된 모델이다. `Lumo/Soundness/Checks.lean`의 실행 검사는 두 변수 공간의 바인더 보존, 계산 인자의 비평가 치환, 중첩 패턴 캡처 순서, 재귀 타입 변수의 가림, 재귀 인자 치환 뒤 unroll 소거를 확인한다. 같은 파일의 `length_typed`와 `length_program_typed`는 `unroll xs`를 nil·cons 패턴으로 검사하고 꼬리에 재귀 호출하는 `len` 선언과 프로그램의 타입을 증명한다. 길이는 iso-recursive 자연수로 반환하며, 이 예제의 전수성 전제도 `lengthExhaustive`에서 증명한다. 두 soundness 정리의 의존 공리는 `propext`, `Classical.choice`, `Quot.sound`뿐이며 외부 패키지를 사용하지 않는다.

## 언어 soundness (2단계: capability와 handler)

`Lumo/Soundness/Effects.lean`의 `Lumo.Soundness.Effects` 이름 공간에 capability와 handler의 구문, scope를 인덱스로 받는 타입 판정, small-step 관계를 정의한다. `Lumo/Soundness/EffectsTheorems.lean`에서 다음 두 정리를 증명한다. 1단계 Core의 두 정리와 구문은 그대로 유지한다.

- `progress`: 빈 scope·abort 환경·변수 문맥·effect 집합에서 타입을 받고 `RuntimeOK`를 만족하는 계산은 끝난 계산이거나 한 단계 축약한다.
- `preservation`: operation 이름의 유일성과 닫힌 매개변수·결과 타입을 요구하는 `Signature.WellFormed` 아래, 같은 타입 판정과 `RuntimeOK`, 한 단계 축약으로부터 축약 결과의 같은 타입과 `RuntimeOK`를 함께 증명한다.

capability 선언은 단형 operation의 값 매개변수, 결과 값 타입, `fn!` 여부를 기록한다. 계산은 return, let, force, 값 매개변수 함수와 적용, handler, with, perform, abort 및 실행 중 경계 프레임을 포함한다. `pure`는 닫힌 Core 값과 `return T` 타입의 닫힌 Core 계산을 포함하는 자리다. Core 구문과 효과 구문을 임의로 섞는 일반화, 계산 매개변수, operation의 추가 요구 effect, join과 jump, main의 runtime capability는 이 정의에 포함하지 않는다. `fn!` 여부는 선언에 기록하지만 타입 규칙에서 별도로 구분하지 않는다. Core와 Effects를 하나로 합친 계산은 3단계 절에서 다룬다.

`ValTy`, `ValsTy`, `CompTy`는 scope, abort 경계 환경, 값 변수 문맥을 받는다. `CompTy`는 사용 가능한 capability 집합도 받는다. `perform`은 capability의 타입, 집합 소속, operation 시그니처, 인자 타입을 요구한다. `SubC.fn`은 같은 매개변수와 결과에서 effect 집합의 포함 관계를 허용한다. thunk는 capture 목록 안에서 본문을 검사하며, 결과 타입은 그 목록 안에서 형성 가능해야 한다. `with`의 결과 타입은 바깥 scope에서 형성 가능해야 한다. 재개 값의 결과 타입은 abort resource를 제거한 scope에서 검사한다. capability 값은 해당 resource가 scope 안에 있을 때만 타입을 받으므로 with 밖의 결과 타입에는 그 경계의 capability나 이를 담는 튜플·thunk capture를 허용하지 않는다. 타입 보존은 경계 제거 뒤에도 바깥 scope의 결과 타입을 유지한다.

`BlockHandlersIndependent`는 같은 블록의 capability를 handler 식에서 참조하지 않는 제한을 한 판정으로 표현한다. handler 식은 바깥 문맥에서 검사하고, 블록 본문은 capability 값을 대입하여 검사한다. `Context.binding`과 `Active.binding`은 앞선 handler 식들이 모두 리터럴일 때 다음 식을 평가한다. `Ready`가 모든 리터럴을 모으면 블록 전체에 경계 하나를 만들고, capability 값을 대입하며 절의 abort에 경계를 붙인다. 중첩 handler의 abort는 그 handler가 구조 분해될 때 붙인다.

`Step allocated c c'`의 `allocated`는 이미 사용 중인 경계 이름 목록이다. 문맥 안의 축약에는 둘러싼 식의 경계 이름도 전달한다. perform은 경계 프레임에서 절을 찾아 perform 자리에 본문을 대입한다. continuation을 저장하지 않는다. 경계 안의 return은 경계를 제거하고, 해당 경계를 가리키는 abort는 활성 평가 문맥을 버리고 return으로 바뀐다. handler 리터럴도 끝난 계산이다.

값 치환은 Core의 de Bruijn 인덱스 규약과 `Core.upRen`을 재사용한다. 절과 바인딩은 `Clause`, `Binding` 생성자로 표현하며 리스트 순회는 명시적 구조적 재귀를 사용한다. `Lumo/Soundness/EffectsChecks.lean`은 절 매개변수의 가림, with 본문의 capability 바인더와 handler 식의 바깥 문맥 구분, 중첩 handler의 abort 라벨링을 실행 검사한다. `program_typed`와 `program_frameFree`는 Log를 수행한 다음 Exc의 절에서 abort하는 with 프로그램의 타입과 소스 불변식을 증명한다.

`Lumo/Soundness/EffectsRuntime.lean`의 `FrameFree`는 소스의 모든 하위 구문에 실행 중 프레임이 없음을 뜻한다. `RuntimeOK`는 프레임을 활성 평가 경로에만 허용하고 값·thunk·함수·절 본문, let 본문, 인자, 대기 중인 바인딩과 아직 열지 않은 with 본문에는 프레임이 없도록 한다. 실행 의미가 `with_ℓ`을 평가 문맥 안의 축약으로만 생성하고 이 본문들 안에서는 축약하지 않으므로 이 불변식은 명세의 도달 가능한 상태를 따른다. `frameFree_runtimeOK`와 `runtimeOK_step`은 소스가 불변식을 만족하고 한 단계 축약이 불변식을 보존함을 증명한다. `instantiate_frameFree`, `labelAbort_frameFree_comp`, `install_frameFree`는 값 대입, abort 라벨링, 절 설치가 소스의 프레임 부재를 보존함을 증명한다. `Lumo/Soundness/EffectsCounterexample.lean`은 `frame 0 [] (force (thunk (frame 0 [] (return unit))))`의 축약이 타입 보존을 깨는 예를 유지하며, `before_not_runtimeOK`는 이 예가 thunk 안의 프레임 때문에 실행 중 불변식에서 제외됨을 증명한다.

두 soundness 정리의 의존 공리는 `propext`, `Classical.choice`, `Quot.sound`뿐이며 외부 패키지를 사용하지 않는다.

## 언어 soundness (3단계: 통합 계산)

`Lumo/Soundness/Unified*.lean`의 `Lumo.Soundness.Unified` 이름 공간은 1단계 핵심 계산과 2단계 capability·handler를 한 계산 체계로 합친다. 실행 의미는 `docs/v0.1/ltir.typ`의 "== 실행 의미"(:354–379)를 그대로 옮긴 `Step`이다. 증명된 정리는 다음과 같다. 의존 공리는 모두 `propext`, `Classical.choice`, `Quot.sound`뿐이다.

- `progress` (`UnifiedProgress`): 닫힌 well-typed 실행 중 계산은 끝났거나 한 걸음 간다.
- `preservation`, `steps_preservation`, `type_safety` (`UnifiedSoundness`): 축약은 타입과 `RuntimeOK`를 보존하고, 몇 걸음 뒤에도 끝났거나 한 걸음 더 간다.
- `unreachableBad_runs`, `unreachableBad_untyped` (`UnifiedIncompleteness`): 의미적 완전성은 거짓이다. 도달하지 않는 case 안의 타입 오류도 거부된다.
- `typed_step_deterministic` (`UnifiedDeterminism`): well-typed 항의 두 `Step`은 같거나, 같은 `with` 블록을 서로 다른 새 경계 레이블로 구조 분해한 것뿐이다.
- `step?_iff`, `step?_agrees`, `run_steps`, `run_terminal` (`UnifiedInterpreter`): 실행 가능한 한 걸음 함수 `step?`. `step?`은 `Step`이 있을 때 정확히 결과를 내고(`step?_iff`), well-typed 항에서는 `with` 경계 레이블 선택을 빼면 `Step`과 같다(`step?_agrees`). `return` 타입의 닫힌 well-typed 계산에서 연료 기반 `run`의 결과에 `step?`이 `none`이면 그 결과는 끝난 계산이다(`run_terminal`).
- 결정 절차 (`UnifiedSubtype`, `UnifiedDecide`, `UnifiedExhaustive`): `subV_iff_SubV`, `subC_iff_SubC`, `vwf_iff`, `cwf_iff`, `exhaustive_iff`. 부분 타입, 형성, 전수 검사를 실행 가능한 `Bool` 함수로 판정한다.
- 타입 검사기 (`UnifiedChecker`, `UnifiedCheckerComplete`): 주석 달린 LTIR(`AVal`, `AComp`)을 검사하는 `okC`. 주석은 `Comp`에서 지워진 타입(thunk 결과, `unroll`의 mu 타입, `let`·`app`·`match`의 중간 타입), 모든 노드의 locality, 그리고 `with` 본문·handler 절을 검사할 경계 레이블이다. `erase`로 주석을 지우면 `Comp`가 된다.
  - `okC_sound`: 검사기가 받은 항은 지운 뒤 `CompTy`로 타입이 붙는다. 검사한 경계 하나에서 cofinite 규칙의 모든 새 경계로 swap(`CompTy.remap`)으로 옮긴다.
  - `okC_complete`: frame 없는 항의 모든 `CompTy` 유도에는 검사기가 받는 주석이 있고, 그 머리 타입은 유도된 타입으로 넓어진다(`Widen`). 합치면 `okC_iff`.
  - `checkProgram_sound`, `checkProgram_complete`, `wellTyped_iff_checkProgram`: 프로그램 수준. `Program.WellTyped p ⇔ ∃ 주석 선언, 지우면 p이고 checkProgram이 true`.
  - `UnifiedCheckerChecks`: 항등 함수와 `with`·handler 프로그램을 커널 평가(`decide +kernel`)로 받고, 묶이지 않은 변수와 절이 빠진 handler를 거부한다.
- 타입 추론 (`UnifiedInfer`, `UnifiedInferComplete`): 주석 없는 `Comp`에서 주석 달린 항을 만든다. locality는 `pick`이 scope의 접미사 중 검사기가 받는 가장 짧은 것을 고르고, match 분기는 `joinC`로 합치고, `force`/`unroll`/`perform`은 `thunkOf`/`muOf`/`capOf`로 주 원소를 읽는다(`bot_v`·union 포함). `with`·절 경계는 `freshLabel`.
  - `infer_sound`: 추론 결과는 입력으로 지워지고 `CompTy`로 타입이 붙는다.
  - `infer_complete`: frame 없는 항의 모든 유도 `CompTy … c r m`에 대해 추론이 성공하고, 추론한 머리 타입·locality가 `Widen`으로 `r`, `m`에 닿는다. 곧 추론 결과가 주 타입이다. 합치면 `compTy_iff_infer`.

### 명세 대응표

실행 규칙(`Step`, `Unified.lean`):

| 명세 | Lean |
|---|---|
| :363 `unroll (roll v)`를 먼저 지운다 | `ValueEval`, `forceValue`, `matchValue`, `performValue`, `globalValues` |
| :364 평가 문맥 `E` | `Context`, `Active`, `Step.context` (`Context.frame`의 `Spot`은 실행 중 블록의 첫 대기 바인딩 또는 본문) |
| :367 let | `letReturn` |
| :368 force | `forceThunk` |
| :369 함수 호출, 최상위 fn 이름 | `beta`, `global` |
| :370 BundleApp | `bundleApp` |
| :371 match, 위에서부터 처음 맞는 case | `matchCase` (정규형 scrutinee, 앞 case가 안 맞음) |
| :360 dup/drop | `dup`, `drop` |
| :372 with 결과 | `withReturn` |
| :373 구조 분해: 경계 `ℓ`을 먼저 만들고 바인딩을 적은 순서대로 설치 | `destructure`(`with k ⟶ with_ℓ [] k`), `install`(handler 식이 된 첫 바인딩을 `ℓ`에 설치하고 뒤 바인딩과 본문에 `cap ℓ.a` 대입), `labelAbort` |
| :374 perform, 절 하나(:290) | `perform`, `Clauses.keys` Nodup |
| :375 abort | `abort` |
| :378 끝난 계산 | `Terminal` |

타이핑 규칙(`ValTy`, `CompTy`, `Unified.lean`):

| 명세 | Lean |
|---|---|
| :340 tag, :342 튜플, :344 thunk, :345 roll, :347 unroll | `ValTy.tag`, `tuple`, `thunk`, `roll`, `unroll` |
| :361 capability 값 `cap ℓ.a` | `ValTy.cap` |
| :276 return, :336 let, :275 force | `CompTy.ret`, `letE`, `force` |
| :51 fn, :270 App, :228 계산 매개변수 | `CompTy.fn`, `app`, `CompsTy` |
| 최상위 fn과 capability 매개변수 | `CompTy.global`, `References`, `Program.WellTyped` |
| :108 bundle, :272 BundleApp | `CompTy.bundle`, `bundleApp` |
| :259 match, 전수 검사 | `CompTy.matchE`, `CasesTy`, `Exhaustive`, `Shape` |
| :16 dup/drop | `CompTy.dup`, `drop` |
| :287 handler, :290 연산마다 절 하나, :289 `for`는 집합 | `CompTy.handler`, `ClausesTy`, `SubC.handler`(순열) |
| :298 with, :300 handler 식은 앞 바인딩의 capability만 쓴다, :302 cap을 모두 적는다 | `CompTy.withE`, `Block`(바인딩 telescope), `BlockTy` |
| :277 perform | `CompTy.perform`, `OperationAt` |
| :293 handler 절 abort | `CompTy.abortAt`, `AbortEnv` |
| :373 실행 중 `with_ℓ` 프레임(설치된 절 + 남은 블록) | `CompTy.frame`, `FrameClausesTy`, `BlockTy`의 `top = [abort ℓ]` |
| :180 locality는 타입과 따로 추적하는 mode 축 | 판정의 locality 인자 `m <:+ s`, 값 문맥 `(VTy × Scope)`, `Scope`, `Resource` |
| :180 plain data는 global | `VTy.plain`(판정 함수), `ValTy.plainVar`, `CompTy.plain`, 일반 값은 유도 정리 `ValTy.global`(`UnifiedTheorems`) |
| :186, :199, :217 thunk와 지역 fn은 자기 locality의 scope를 capture | `ValTy.thunk`, `CompTy.fn` |
| :221 locality는 scope 사슬 위치로 비교 | `ValTy.sub`/`CompTy.sub`의 접미사 조건 |
| :280 perform 결과는 capability 변수의 locality | `CompTy.perform` |
| :203, :221, :223, :238 부분 타입(effect 포함, capture 포함, 반공변, 값 바닥 `!`) | `SubV`, `SubC`, `CompTy.sub`, `CompTy.effects` |
| :238 계산 바닥 `!`: 모든 계산 타입 아래, `!` 값의 perform·최상위 호출 | `CTy.bot_c`, `SubC.bot_c`, `CompTy.performBot`, `CompTy.globalBot`, `AComp.performBot`, `AComp.globalBot` |

생략하거나 좁힌 것:

- join과 jump(:282, :285, :376), main의 runtime cap(:377), 다형성·타입 인자·capture 변수(:124, :211), 모듈(:168)은 모델에 없다.
- operation의 effect 집합(:145)과 `fn!` 구분(:120)은 타입 규칙에서 따로 다루지 않는다.
- 전수 검사는 의미적 전제 `Exhaustive`이고, 패턴 행렬 알고리즘 `covers`로 판정한다(`exhaustive_iff`).
- handler 타입의 `for` 목록은 집합이다(:289). `SubC.handler`가 순서만 다른 목록을 같게 본다. `UnifiedHandlerPrincipal`의 `h_orders_equal`이 예다. cap은 operation을 하나 이상 가지므로(:138, `Signature.WellFormed`) `for` 집합은 절에 나온 cap과 같고, `handler_type_unique`로 handler 식의 타입은 하나로 정해진다.
- 참조 계수(:381 이후)는 실행에 영향이 없으므로(:360) 이 모델 밖이다.

## 빌드

저장소 루트에서 실행한다.

```sh
mise exec -- lake -d proofs build
```

## 차등 검사 (Lean 구현 vs TS `lower`)

위 빌드를 먼저 끝낸다(`compare.mjs`가 빌드된 `lumo_lower` 실행 파일을 쓴다). 저장소 루트에서 실행한다.

```sh
bash proofs/diff/export-all.sh
mise exec -- node proofs/diff/compare.mjs
```

`proofs/diff/*.lmir` 12개 프로그램을 TS와 Lean으로 각각 낮춘 뒤, 바인더 이름을 alpha-정규화해서 두 결과를 비교한다.
