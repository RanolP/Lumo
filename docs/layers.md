# Lumo 4층위 구조

Lumo는 네 층위의 언어로 구성된다. 각 층위는 자기 스펙을 가지며, 위 층위는 코드로 작성된 번역을 거쳐 아래 층위로 lowering된다.

각 층위의 문법은 서로 독립적으로 설계한다. lexer와 parser도 층위마다 따로 작성하며, 다른 층위의 것을 재활용하지 않는다.

| 층위 | 확장자 | 역할 |
| --- | --- | --- |
| Lumo | `*.lumo` | 사용자가 직접 사용하는 언어 |
| Lumo MIR (LMIR) | `*.lmir` | 타입 추론이 종료되어 추론 코드가 필요 없어진 코드 |
| Lumo Target IR (LTIR) | `*.ltir` | 끝까지 번역된, 타겟과 무관한 최소 IR. 배포하는 중간 언어 |
| Lumo Imperative Projection IR (LIPIR) | `*.lipir` | LTIR을 명령형 언어의 공통 모양으로 투영한, 타겟 코드가 되기 직전의 IR |

## Lumo

사용자가 직접 사용하는 언어다. Lumo에도 타입 스펙이 있고, 타입 추론은 Lumo에서 종료된다. 추론은 System F 기반이며, cap의 타입 인자를 포함해 생략된 타입 인자를 모두 채운다.

## LMIR

Lumo를 한 단계 lowering한 코드다. 타입 추론이 끝났으므로 추론 코드가 필요 없고, 모호한 문법은 desugar되어 있다.

사용자 오류를 검사하는 검사기는 LMIR에만 있다. 검사 중 발생한 오류는 Lumo AST에서 lowering할 때 내려온 range 정보로 raise된다.

## LTIR

Lumo를 끝까지 번역한, 타겟과 무관한 최소 IR이다. 타입 선언을 포함하므로 LTIR만 배포해도 중간 언어로 기능한다.

LTIR은 자체 타입 검사기를 가진다. LMIR → LTIR은 Lumo → LMIR과 비슷한 과정이다. LTIR 타입에 알맞은 값이 오지 않으면 LMIR → LTIR lowering 실패이며, Internal Compiler Error다.

## LIPIR

LTIR을 명령형 언어의 공통 모양으로 투영한 IR이다(`docs/v0.1/lipir.typ`). 재대입하는 변수, 구조적 루프, 유일하게 소유한 셀의 수정, 함수 포인터와 환경을 가진다. 표현력의 기준은 WebAssembly(WasmGC, tail call, exception handling)다. 생성자 안의 재귀를 구멍 채우기로, 놓는 셀을 재사용으로 바꾸는 최적화는 이 투영에서 한다. 꼬리 재귀는 LTIR에서 join으로 바꾸고, 투영이 그것을 루프로 내린다.

LIPIR은 백엔드 안에서만 쓰고 배포하지 않는다. LIPIR → Target Language 과정에서는 패턴에 따라 unlowering할 수 있다.

타겟 코드는 그 언어의 idiomatic 코드에 가깝게 낸다. C 타겟은 모든 값을 하나의 word 표현(현재 bootstrap의 `LumoValue`)으로 다루지 않는다.

제네릭 코드는 Swift처럼 evidence 전달을 기본으로 하고, specialization을 함께 한다. 호출되는 instance가 유한하면 instance마다 타겟 함수로 복사한다. 다형 재귀처럼 instance가 끝없이 늘어나면 evidence로 처리한다.

## 층위 간 번역

번역은 코드로 작성한다. 번역 코드를 정적 분석해 스펙을 생성하는 프레임워크는 long term 골이다.

번역을 기술하는 DSL은 open question이다.

## 메모리 모델

Linear Lambda Calculus를 확장해서 사용하고, Perceus를 채택한다. 따라서 refcount 의미론이 생긴다. 순환 참조는 허용하지 않는다.

GC인지 구분할 필요가 없다. refcount 스펙을 쓰고, GC 타겟에서는 free()가 실제 메모리 해제를 하지 않는다. refcount 변경은 그대로 한다. GC 등은 주입된 기능이다.

dup/drop은 LMIR → LTIR 단계에서 삽입한다.
