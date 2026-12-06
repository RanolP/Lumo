# 언어 soundness 작업 인계 (2026-12-05)

LTIR 명세 `docs/v0.1/ltir.typ`의 "== 실행 의미"를 기준 의미로 삼아, Lean으로 진행(progress)과 보존(preservation)을 증명하는 작업이다. Lean 모델은 명세를 그대로 옮긴다. 명세와 다르게 넓거나 좁은 규칙(예: 여러 case 중 아무거나 고르기)을 두지 않는다.

## 끝난 단계

- 1단계 핵심 계산: `Lumo/Soundness/{Core,Theorems,Checks}.lean`. match는 위에서부터 처음 맞는 case를 고른다.
- 2단계 capability와 handler: `Lumo/Soundness/Effects*.lean`. 실행 중 불변식 `RuntimeOK`는 `with` 프레임을 활성 평가 경로에만 허용한다.

두 단계의 정리는 `README.md`의 "언어 soundness" 절에 설명되어 있다.

## 진행 중: 3단계 통합 계산 (`Lumo.Soundness.Unified`)

Core와 Effects 전체를 한 타입 판정으로 섞는 계산 체계다. 파일은 `Lumo/Soundness/Unified*.lean`이다.

이미 들어간 것:

- 호출 scope resource `Resource.call`: 계산 매개변수는 그 호출 한 번의 scope에 묶이고 thunk로 탈출하지 못한다(명세 :230). 반례 `UnifiedCallScopeCounterexample.lean`.
- capability는 값이다: `Comp.global name caps`는 capability 값 인자를 받는다.
- 계산 인자는 매개변수 타입의 effect 집합으로 인자를 적은 자리에서 검사한다(명세 :232, `CTy.effects`).
- force는 thunk가 capture한 capability를 effect로 요구하지 않는다. capture는 locality이고 effect가 아니다(명세 :206, :210). 예전 반례는 `UnifiedForceCounterexample.lean`에서 축약 전후 모두 타입을 받는 검사로 바뀌었다.
- match는 처음 맞는 case만 고른다(`first_match_exists`).
- `Unified.progress`(`UnifiedProgress.lean`)가 증명되었다. 공리는 `propext`, `Classical.choice`, `Quot.sound`뿐이다.

preservation 준비로 들어간 것(2026-12-01, 모두 `sorry` 없이 빌드됨):

- 규칙 정리: `withE`는 `Fresh` 전제 없이 capability 이름을 값 변수(`capTypes`)로 묶어 본문을 검사한다. `abortAt`은 `A.lookup l`(처음 맞는 항목)을 쓰고 재개 scope 조건을 뺐다. thunk 본문은 capture에 든 경계만 보는 `AbortEnv.restrict A captures`에서 검사한다. `unroll`은 펼친 타입의 형성을 요구한다. `Shape.roll`은 형성 전제를 뺐다. 계산 문맥 항목은 `(Scope × CTy)`로, 변수 사용에 필요한 resource 집합을 기록한다(`openCall` 뒤에는 호출자 scope).
- `UnifiedSubst`/`UnifiedTypes`: scope 대입의 합성·항등, `openCall`∘shift = 항등, 형성·부분 타입·`Shape`의 scope 대입 불변.
- `UnifiedSyntax*`, `UnifiedIdentity`, `UnifiedRenameId`, `UnifiedScopeTerms`: labelAbort·rename·scopeSubst·subst의 교환, `FrameFree` 보존. 생성 스크립트는 `.amp/in/orb-backup/gen_syntax.py`.
- `UnifiedRename`: `CompTy.ren` — 변수 rename과 scope 대입을 함께 해도 frame 없는 항의 타입이 보존된다(`RenOK`, abort 조건은 원래 scope에 든 경계에만). 약화, call 진입 shift, `openCall`을 모두 이것으로 얻는다.
- `UnifiedTransport`: `CompTy.weaken`, `ValTy.regular`, `ValTy.transport`(타입이 형성되는 다른 scope로 값을 옮김; abort 단계에 쓴다).

- 경계 이름의 포획은 relabel 대신 cofinite 규칙으로 푼다: `withE`와 handler 절 본문은 유한 집합 `L` 밖의 모든 새 경계에서 검사한다.
- `UnifiedSubstTyping`: 값·계산 대입 보조정리 `CompTy.subst`(`SubOK`), 인자 instantiate.
- `UnifiedRemap*`: capability 참조와 경계 이름을 함께 옮기는 `remap`으로 타입이 따라감(`CompTy.remap`). 경계 swap과 capability 매개변수 특수화가 그 특수한 경우다. `UnifiedSwap`: 두 이름이 안 나오는 항은 swap에 고정된다.
- `UnifiedSignature`: `Program.WellTyped`이면 최상위 함수 타입이 매개변수 scope에서 형성되고(`SigFormed`), 따라서 call이 없고 remap에 안정적이다.
- `UnifiedInversion`, `UnifiedFocus`, `UnifiedValues`: `expose` 역전, 활성 문맥 초점(`focus_typing`), 실행 불변식 `RunInv`(effect = scope의 capability, abort 환경 항목은 scope 안), thunk 역전, 패턴 capture 타입.
- `UnifiedPreservation`, `UnifiedDestructure`, `UnifiedSoundness`: 축약 규칙마다 보존, 그리고 `Unified.preservation`(2026-12-02 완료). 공리는 `propext`, `Classical.choice`, `Quot.sound`뿐이다.
- `UnifiedSoundness`: `Steps`와 `type_safety`(닫힌 well-typed 프로그램은 몇 걸음 뒤에도 끝났거나 한 걸음 더 간다).
- `UnifiedIncompleteness`: 의미적 완전성은 거짓이다. 도달 못하는 case 안의 타입 오류(`unreachableBad`)는 실행되지만 타입이 없다.
- `UnifiedDeterminism`(결정성, 2026-12-04): `typed_step_deterministic`. well-typed 항의 두 `Step`은 같거나, 같은 `with` 블록을 서로 다른 새 경계 레이블로 구조 분해한 것뿐이다. 이를 위해 `Step.matchCase`는 정규형 scrutinee(`ValueEval v v`, 명세 :363)를 요구하고, `ClausesTy`/`FrameClausesTy`는 (cap 또는 slot, op)마다 절 하나(`Clauses.keys` Nodup, 명세 :285/:288/:372에서 끌어낸 모델링 선택)를 요구한다.
- `UnifiedInterpreter`(의미 일치, 2026-12-04): 실행 가능한 `step?`과 연료 기반 `run`. `step?_iff`: `Step`이 있음 ⇔ `step?`이 결과를 낸다. `step?_sound`, `step?_agrees`(well-typed 항에서 `step?`은 모든 `Step` 결과와 레이블만 빼고 같다), `run_steps`, `run_terminal`.

남은 일, 순서대로:

1. (완료) `Unified.preservation`, 결정성, `step?` 인터프리터와 일치.
1a. (완료) 명세 대응표: README "## 언어 soundness (3단계: 통합 계산)"의 "명세 대응표".
1b. 최종 목표(사용자 지정): `CompTy`에 대해 건전하고 완전한 알고리즘 타입 검사기("Verifiable Lumo").
   - A (완료, 2026-12-05): 주석 달린 LTIR 검사기. `UnifiedChecker`(`okC`, `okC_sound`), `UnifiedCheckerComplete`(`okC_complete`, `okC_iff`, `checkProgram_sound`/`_complete`, `wellTyped_iff_checkProgram`), 예제 `UnifiedCheckerChecks`. 완전성은 "모든 더 큰 effect 집합에서" 주석이 있다는 강화된 진술을 9개 motive 상호 귀납(`CompTy.rec`)으로 증명한다. `with`·절 경계는 cofinite 집합 밖에서 `fresh_exists`로 고른다.
   - B 결정 (2026-12-06, 사용자): (가) `roll`에 mu 타입 주석, never 제거는 ⊥(아무 타입) 결과, thunk capture와 match 분기 합류는 증명으로 푼다. handler `for` 목록은 집합이다(명세 :287, `SubC.handler`, 순열).
   - op 없는 cap은 금지한다(사용자 결정, 명세 :138, `Signature.WellFormed`의 `d.operations ≠ []`). `handler_type_unique`: handler 식의 타입은 순열을 빼면 하나다.
   - B 계획(2026-12-06 시작). 건전성은 공짜로 얻는다: 추론기는 주석 달린 항 `AComp`를 만들고 `okC`로 다시 검사한다(`okC_sound`). 남는 것은 완전성, 곧 "타입이 있으면 추론기가 주 타입을 낸다"이다. 필요한 부품:
     1. 격자 `UnifiedLattice`: `joinV`(union), `meetV`(전체, 최악 never), `meetC`/`joinC`(부분). 상계·하계 `lattice_bounds` 완료. 남은 것: 최대 하계·최소 상계. thunk meet은 capture 교집합에서 형성될 때만 thunk이고 아니면 never다. 최대 하계 증명에는 "하계가 형성되면 meet도 교집합에서 형성된다"는 보조정리가 필요하다(값 타입은 `TopRes`로 쉽고, fn 매개변수 자리는 하계의 매개변수로 막는다).
     2. 좁히기(narrowing): `Γ'`가 `Γ`보다 점별로 작으면 같은 타입으로 검사된다(`let`, `dup`, match 패턴 변수의 주 타입용). `ValTy.var`의 형성 전제는 `VWF.sub_of`로 옮긴다.
     3. 전수 검사와 `patternBindings`의 단조성(작은 scrutinee 타입).
     4. thunk capture와 fn `pc`의 최소성(강화 보조정리).
     5. ⊥: `force`/`match`/`perform`의 never 값, `abortAt`(→ `ret never`). 추론 결과를 `typed a | bot (r ↦ AComp)`로 둔다.
     6. 양방향: 계산 인자, 선언 본문, handler 절 본문은 검사 모드.
   - B (다음): 주석 없는 `Comp`에서 추론. 주 타입(principal type)이 필요하다. 주 타입이 없는 경우(예: 서로 다른 handler 타입의 match 분기)가 나오면 명세를 바꾸기 전에 사용자에게 한국어로 묻는다.
2. `UnifiedChecks.lean`에 혼합 프로그램 검사: 재귀 리스트 타입, Log capability를 값 인자로 받아 `unroll xs`로 match하는 최상위 재귀 fn, Exc 절이 abort하는 `with` 블록 안에서 실행한다. 타입과 `FrameFree`를 증명한다.
3. (완료) `README.md`의 3단계 절.
4. `with` 블록 handler 규칙을 새 명세에 맞춘다. 명세 :298과 구조 분해 규칙(:371 부근)은 이제 "handler 바인딩을 적은 순서대로 실행하고, handler 식은 같은 블록에서 앞에 적은 handler 바인딩이 묶은 capability만 쓴다"이다. Lean의 `BlockHandlersIndependent`는 아직 "블록 capability를 전혀 못 쓴다"로 더 좁다. 경계 `ℓ`을 먼저 만들고, 앞의 handler가 설치된 부분 `with_ℓ` 프레임 안에서 다음 handler 식을 축약하도록 넓힌다.

## 이후 단계

1. 참조 카운팅과 dup/drop: `T2Unfinished.lean`의 `NoUseAfterFree`, `ResultEq`, `NoLeak`를 완성한다.
2. 다형성: System F omega, 타입 소거, capture 변수.
3. `main`의 runtime capability, `fn!`·abort 타이핑, operation의 계산 매개변수와 추가 요구 effect, join/jump.

## 작업 규칙

- 명세는 사용자가 고른 결정만 반영한다. 예외: progress가 거짓임을 보이는 반례가 나오면 표준 CBPV 평가 문맥이나 끝난 계산 형태는 추가해도 된다.
- 반례가 의미 결정을 요구하면 멈추고 반례 항과 실패하는 보조정리를 보고한다. 명세 문장으로 해결되는 반례(모델링 실수)는 해당 명세 줄을 근거로 Lean을 고친다.
- 기존 Core·Effects 정리의 진술은 바꾸지 않는다.

## 완료 조건 (저장소 루트에서)

```sh
mise exec -- lake -d proofs build
grep -rn "sorry\|admit\|axiom" proofs/Lumo   # 출력이 없어야 한다
```

`import Lumo` 뒤 `#print axioms Lumo.Soundness.Unified.progress`와 `...preservation`이 `propext`, `Classical.choice`, `Quot.sound` 안에 있어야 한다. 명세를 고치면 `typst compile docs/v0.1/ltir.typ`가 통과해야 한다.
