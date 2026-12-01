# 언어 soundness 작업 인계 (2026-12-02)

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

남은 일, 순서대로:

1. `Unified.preservation`: 닫힌 계산, `Program.WellTyped`, `RuntimeOK`, 한 단계 축약으로부터 같은 타입과 `RuntimeOK`를 증명한다.
2. `UnifiedChecks.lean`에 혼합 프로그램 검사: 재귀 리스트 타입, Log capability를 값 인자로 받아 `unroll xs`로 match하는 최상위 재귀 fn, Exc 절이 abort하는 `with` 블록 안에서 실행한다. 타입과 `FrameFree`를 증명한다.
3. `README.md`에 "## 언어 soundness (3단계: 통합 계산)" 절과 2단계 절에서 가리키는 문장 하나를 쓴다.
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
