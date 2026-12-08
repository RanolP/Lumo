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
- force는 thunk가 capture한 capability를 effect로 요구하지 않는다. capture는 locality이고 effect가 아니다(명세 :206, :210). `UnifiedForceCounterexample.lean`은 축약 전후 모두 타입을 받는 검사다. 예전 beta 반례 `before`(계산 매개변수를 capture한 함수를 반환)는 locality 축이 거부한다: 호출 결과는 호출 scope에 locality를 둘 수 없다(명세 :182).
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
- `UnifiedDeterminism`(결정성, 2026-12-04): `typed_step_deterministic`. well-typed 항의 두 `Step`은 같거나, 같은 `with` 블록을 서로 다른 새 경계 레이블로 구조 분해한 것뿐이다. 이를 위해 `Step.matchCase`는 정규형 scrutinee(`ValueEval v v`, 명세 :363)를 요구하고, `ClausesTy`/`FrameClausesTy`는 (cap 또는 slot, op)마다 절 하나(`Clauses.keys` Nodup, 명세 :287/:290/:374에서 끌어낸 모델링 선택)를 요구한다.
- `UnifiedInterpreter`(의미 일치, 2026-12-04): 실행 가능한 `step?`과 연료 기반 `run`. `step?_iff`: `Step`이 있음 ⇔ `step?`이 결과를 낸다. `step?_sound`, `step?_agrees`(well-typed 항에서 `step?`은 모든 `Step` 결과와 레이블만 빼고 같다), `run_steps`, `run_terminal`.

남은 일, 순서대로:

1. (완료) `Unified.preservation`, 결정성, `step?` 인터프리터와 일치.
1a. (완료) 명세 대응표: README "## 언어 soundness (3단계: 통합 계산)"의 "명세 대응표".
1b. 최종 목표(사용자 지정): `CompTy`에 대해 건전하고 완전한 알고리즘 타입 검사기("Verifiable Lumo").
   - A (완료, 2026-12-05): 주석 달린 LTIR 검사기. `UnifiedChecker`(`okC`, `okC_sound`), `UnifiedCheckerComplete`(`okC_complete`, `okC_iff`, `checkProgram_sound`/`_complete`, `wellTyped_iff_checkProgram`), 예제 `UnifiedCheckerChecks`. 완전성은 "모든 더 큰 effect 집합에서" 주석이 있다는 강화된 진술을 9개 motive 상호 귀납(`CompTy.rec`)으로 증명한다. `with`·절 경계는 cofinite 집합 밖에서 `fresh_exists`로 고른다.
   - B 결정 (2026-12-06, 사용자): (가) `roll`에 mu 타입 주석, never 제거는 ⊥(아무 타입) 결과, thunk capture와 match 분기 합류는 증명으로 푼다. handler `for` 목록은 집합이다(명세 :287, `SubC.handler`, 순열).
   - op 없는 cap은 금지한다(사용자 결정, 명세 :138, `Signature.WellFormed`의 `d.operations ≠ []`). `handler_type_unique`: handler 식의 타입은 순열을 빼면 하나다.
   - B 계획(2026-12-06 시작). 건전성은 공짜로 얻는다: 추론기는 주석 달린 항 `AComp`를 만들고 `okC`로 다시 검사한다(`okC_sound`). 남는 것은 완전성, 곧 "타입이 있으면 추론기가 주 타입을 낸다"이다. 필요한 부품:
     1. 격자 `UnifiedLattice`: `joinV`(union), `meetV`(전체, 최악 `bot_v`), `meetC`(전체, 최악 `bot_c`), `joinC`(부분: 계산 타입에는 최대 원소가 없다). 상계·하계 `lattice_bounds`, 최대 하계·최소 상계 `meetV_glb`, `meetC_glb`, `joinC_lub`(2026-12-07, `lattice_principal_all`) 완료. locality 분리 뒤 thunk 타입에 capture가 없어 thunk meet은 결과 타입의 meet일 뿐이다.
     2. (완료, 2026-12-07) 좁히기 `UnifiedNarrow`: `Narrow Γ Γ'`(점별로 부분 타입, 바깥 locality, 원래 타입이 형성되는 곳에서 형성)이면 같은 판정이 `Γ'`에서도 선다(`CompTy.narrow`). 항등 대입은 `unroll (roll v)`를 줄이므로 `CompTy.subst`로 얻지 않고 직접 귀납한다.
     3. (완료, 2026-12-07) `UnifiedPatterns`: `Exhaustive.sub`, `SubV.field`, `patternBindings_sub`, `patternBindings_wf`, `Narrow.bindings`, `CasesTy.narrowScrutinee`(작은 scrutinee 타입·바깥 locality에서도 case들이 검사된다).
     4. thunk capture와 fn `pc`의 최소성(강화 보조정리).
     5. (완료, 2026-12-07) ⊥: 값 바닥 `bot_v`(옛 `never`)와 계산 바닥 `bot_c`(사용자 결정, 명세 :238). `SubC.bot_c`, `CWF.bot_c`. `x : bot_v`이면 `force x : bot_c`(`bot_v ≤ thunk bot_c`), `perform`(`CompTy.performBot`)과 capability 인자에 `bot_v`가 있는 최상위 호출(`CompTy.globalBot`)도 `bot_c`다. 닫힌 `bot_v` 값은 없으므로(`closed_bot_v_absurd`) 진행·보존은 이 규칙들을 모순으로 버린다. 검사기 주석 `AComp.performBot`, `AComp.globalBot`. `Widen`의 plain 분기는 `CTy.plainVia`(머리가 plain을 반환하거나 `bot_c`). 그래서 추론 결과에 따로 `bot` 경우를 두지 않고 `bot_c`/`thunk bot_c`가 주 타입이 된다.
     6. 양방향: 계산 인자, 선언 본문, handler 절 본문은 검사 모드.
     7. (완료, 2026-12-07) 추론기 `UnifiedInfer`: `inferV`/`inferC`가 주석 달린 항을 만든다. locality(thunk·fn capture, handler scope)는 `Scope.tailsUp`에서 가장 짧은 것부터 `okV`/`okC`로 시험하고, match 분기는 `joinAll`(`joinC`)로 합친다. `roll`은 이제 mu 타입을 항에 들고 있다(명세 :346). `bot_c` 계산은 global이다(`CompTy.botGlobal`, `CTy.global`). 완료: `inferC_erase`(추론 결과는 입력으로 지워진다, 절 경계는 `freshLabel`), `infer_sound`, 완전성 `infer_complete`·`compTy_iff_infer`(`UnifiedInferComplete`, 2026-12-07). locality는 `pick`(검사기가 받는 가장 짧은 접미사)으로 고른다. 증명은 유도를 `expose`/`vexpose`로 머리 규칙과 `Widen`으로 나눈 뒤 항에 대한 상호 재귀로 한다. 주 타입이 없는 경우는 나오지 않았다. 아래는 원래 계획:
       - 문맥은 `CompTy.narrow`로 먼저 주 타입 문맥으로 옮긴다(let·dup·match 바인딩).
       - 핵심 보조정리 (a) scope 단조성: `inferC`가 `m' <:+ m`인 두 scope에서 모두 성공하면 같은 타입을 낸다(타입은 주석과 문맥에서만 오고, scope는 성공 여부와 `with` 경계만 바꾼다). 이것으로 "가장 짧은 capture locality"가 주 타입을 준다.
       - (b) effect 단조성: `es ⊆ es'`이면 성공이 유지되고 타입이 같다(`okC_complete_all`처럼 "모든 더 큰 effect 집합"으로 강화).
       - (c) 경계 이름: `with`/절 경계는 `freshLabel`이 고르므로 `UnifiedSwap`의 교환으로 derivation의 cofinite 경계에서 옮긴다(`with_transport`, `clause_transport`).
       - match는 `joinC_lub`, `CasesTy.narrowScrutinee`, `Exhaustive.sub`; force/unroll/perform/global은 `thunkOf`/`muOf`/`capOf`가 부분 타입의 주 원소임을 보인다(`bot_v`·union 포함).
   - B (완료, 2026-12-07): 주석 없는 `Comp`에서 추론(`infer_sound`, `infer_complete`, `compTy_iff_infer`). 주 타입이 없는 경우(예: 서로 다른 handler 타입의 match 분기)가 나오면 명세를 바꾸기 전에 사용자에게 한국어로 묻는다.
2. `UnifiedChecks.lean`에 혼합 프로그램 검사: 재귀 리스트 타입, Log capability를 값 인자로 받아 `unroll xs`로 match하는 최상위 재귀 fn, Exc 절이 abort하는 `with` 블록 안에서 실행한다. 타입과 `FrameFree`를 증명한다.
3. (완료) `README.md`의 3단계 절.
4. (완료, 2026-12-07) `with` 블록 handler 규칙을 명세 :300/:373에 맞췄다. 블록은 telescope `Block := body c | bind ns h k`다.
   - 타이핑 `BlockTy`: 각 handler 식은 앞 바인딩의 capability가 든 scope에서 검사하고, handler의 locality는 블록 scope `s` 안이며, 블록 결과 locality 밖이거나 결과 타입이 plain이어야 한다(절의 abort가 결과를 들고 경계를 넘으므로, :306/:180).
   - 실행: `destructure`가 경계를 먼저 만들고(`with k ⟶ with_ℓ [] k`), `install`이 handler 식이 된 첫 바인딩을 `ℓ`에 설치하며 뒤 바인딩과 본문에 `cap ℓ.a`를 대입한다. 대기 중인 바인딩 식은 부분 프레임 안에서 축약된다(`Spot`, `Context.frame`).
   - `FrameClausesTy`: 설치된 절은 원래 handler의 scope를 지니며, 그 scope는 블록 capability 사슬에서 자기 slot 아래에 있다.
   - remap은 capability 레이블과 abort 레이블을 따로 옮긴다(`RemapOK g cl f`). 설치 때 절 본문은 abort 레이블만 바꾼다(`abortSwap_remapOK`).
   - 검사기 `ABlock`/`okBlock`, 추론 `inferBlock`. 바인딩 locality는 주석하지 않고 `bindLoc`(handler의 locality, `bot_c`면 블록 결과 locality)로 계산한다. 예제 `chainedBody`: trace handler가 앞 바인딩의 `log`를 perform한다(`chained_accepted`, 순서를 바꾸면 `chained_early_rejected`).

## 완료: locality를 타입에서 분리 (브랜치 `locality-axis`, 2026-12-06 사용자 결정, 2026-12-07 완료)

모든 파일이 빌드되고 `sorry`가 없다. `type_safety`, `checkProgram_sound`/`_complete`, `wellTyped_iff_checkProgram`, `typed_step_deterministic`, `step?_agrees`의 공리는 `propext`, `Classical.choice`, `Quot.sound`뿐이다. 아래는 설계 기록이다. 계획과 달라진 점:

- plain data는 global이다(명세 :180에 문장 추가). `VTy.plain`(thunk·cap이 없음)인 값을 묶은 변수는 locality와 무관하게 `[]`로 쓴다(`ValTy.plainVar`), plain 결과를 내는 계산은 `[]`로 옮긴다(`CompTy.plain`). 이것이 없으면 `with` 본문의 perform 결과(cap의 locality, 명세 :278에 문장 추가)를 블록 밖으로 반환할 수 없다. 일반 값의 plain 규칙은 `ValTy.global`로 유도된다. `RenOK.plain`, `SubOK.plain`이 이를 옮기고, `Widen`은 "머리 타입이 plain이면 아무 locality로"를 포함한다(`CTy.plainRet`).
- 검사기 주석: 모든 `AVal`/`AComp`가 locality를 적는다(`AVal.loc`, `AComp.loc`). 변수 주석은 plain이면 `[]`를 고를 수 있다. `wideC ↔ Widen`.
- `Step.beta`는 scope 대입 없이 `instantiate b vs cs`다.
- abort 결과는 `return !`(명세 :291), fn은 thunk처럼 자기 locality scope를 capture한다(명세 :186).

명세 :180 "locality는 mode 축 하나다 … 타입과 따로 추적한다". 지금까지의 Lean은 thunk 타입 `VTy.thunk captures r`에 capture를 넣어 locality와 "`r`의 형성 scope"를 함께 맡겼다. 이를 분리한다. 순서는 scope 사슬(명세 :221 개정): locality는 scope 사슬의 위치이고 join은 가장 안쪽 scope다.

Lean 표현: locality `m : Scope`는 현재 scope `s`의 접미사(`m <:+ s`)다. 접미사끼리는 전순서이고, 이 표현은 `shift`·`Scope.subst`·`remap`(원소별, flatMap)에 보존된다. resource 단위 사슬이라 명세(같은 블록의 cap은 같은 scope)보다 촘촘하지만, 탈출 검사는 블록 경계에서만 하므로 받는 프로그램은 같다(값은 필요한 가장 긴 접미사를 고르면 된다).

규칙(새 판정, `m`은 결과의 locality):

- 타입: `VTy.thunk r`(capture 없음). `SubV.thunk : SubC r r' → …`. `VWF.thunk : CWF s B r → …`(:210만 검사).
- 값 문맥 `Γ : List (VTy × Scope)`. 값 판정 `ValTy sig s A Γ Δ v t m`.
  - var: `Γ[i]? = some (t, m)`, `m <:+ s`, `VWF s [] t`.
  - tag: `[]`(global). cap: resource ∈ `m`, `m <:+ s`. tuple·roll·unroll: 같은 `m`.
  - thunk: `m <:+ s`, `CWF s [] r`, 본문은 scope `m`, abort 환경 `A.restrict m`, effect `capEffects m`에서 `r`로 검사(:199, :217).
  - sub: `SubV t u`, `VWF s [] u`, `m <:+ m'`, `m' <:+ s`.
- 계산 판정 `CompTy sig s A Γ Δ es c r m`.
  - var: `Δ[i]? = some (sc, r)`, `sc <:+ s`; locality `sc`.
  - ret, force, bundleApp: 값·대상의 locality. let·dup·match: 묶는 변수에 앞 계산·값의 locality를 붙인다.
  - fn: 본문은 `call 0 :: shift s`, 값 매개변수 locality는 호출 scope 전체(:227), 계산 매개변수의 기록 scope도 호출 scope(:230, `pc` 삭제). 본문 결과 locality는 `shift s`의 접미사(호출 scope 탈출 금지). fn 계산의 locality는 `s`.
  - app: 결과 locality는 callee의 locality. 값·계산 인자는 아무 locality.
  - global: cap 인자들의 locality `m`(:219).
  - handler: `m <:+ s`를 고르고 절 본문을 `abort l :: m`에서 검사, 재개 값은 `m` 안(:293).
  - with: 본문 결과 locality가 `s`의 접미사(:184 반환 탈출). abort 환경 항목은 `(l, r, 경계 밖 locality)`.
  - abortAt: 값 locality ≤ 항목의 경계 밖 locality. perform: 결과 locality는 cap 값의 locality.
- 핵심 보조정리: 접미사 폐포로 옮기는 약화(relocation). scope `X`에서의 판정을, `X`의 resource가 모두 든 접미사 `M <:+ Y`로 옮기며 locality `L`을 `Y`에서의 폐포(그 resource를 모두 담는 가장 짧은 접미사)로 바꾼다. 기존 `CompTy.weaken`(집합 포함)을 대신하고, 최상위 함수 특수화와 perform 절 본문 삽입에 쓴다.

진행: `Unified.lean` 정의 완료(2026-12-06, 커밋됨, 하위 파일은 아직 깨짐). 타입·항에서 capture가 빠지면서 타입과 항이 scope와 무관해졌다. 그래서 `VTy/CTy/Val/Comp.scopeSubst`, 타입 `shift`, `upCallVal`/`upCallComp`, beta의 `openCall` 항 치환을 지웠다. 호출 scope 치환은 이제 판정의 scope·locality·`Δ`에만 남는다. 하위 파일에서 이들에 관한 보조정리(`UnifiedTypes`, `UnifiedScopeTerms`, `UnifiedSyntax*`의 scopeSubst 교환)는 고치지 말고 지운다. 절과 frame 절의 locality는 상호 귀납 안에서 `∃`/`∧`를 쓸 수 없어 생성자 인자 함수(`loc`, `scope : String → String → Scope`)로 받는다.

순서: `Unified.lean` 정의 → `UnifiedTyping`/`Rename`/`Transport`(약화·relocation) → `SubstTyping`·`Remap*` → `Inversion`·`Focus`·`Values` → `Progress`·`Preservation`·`Destructure`·`Soundness` → 예제·반례 → `Determinism`·`Interpreter` → 검사기 A(thunk 주석에서 capture 대신 locality) → 격자(thunk meet 단순화) → B.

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
