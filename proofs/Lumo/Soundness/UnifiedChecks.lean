import Lumo.Soundness.UnifiedTheorems
import Lumo.Soundness.UnifiedRuntime

namespace Lumo.Soundness.Unified.Checks

open Effects (CapRef EffectSet)

def unitType : VTy := .tuple []
def unitResult : CTy := .ret unitType

def logRef : CapRef := .local 0 "log" "Log"
def logScope : Scope := [.capability logRef]
def logOperation : Operation := ⟨"log", [], unitType, false⟩
def signature : Signature := ⟨[⟨"Log", [logOperation]⟩], []⟩
def log : Comp := .perform (.cap 0 "log" "Log") "log" []

def thunkEscape : Comp := .fn [] [] [unitResult] (.ret (.thunk (.var 0)))
def effectOuter : Comp := .fn [] [] [unitResult] (.fn [] [] [] (.var 0))

/- A computation parameter cannot escape its call inside a capture-free thunk. -/
theorem thunk_escape_rejected (s : Scope) (es : EffectSet) :
    ¬ CompTy signature s [] [] [] es thunkEscape
      (.fn [] [] [unitResult] (.ret (.thunk [] unitResult))) := by
  intro h
  exact closed_thunk_fn_absurd h unitResult rfl rfl

/- The requirement discipline rejects a Log requirement for a return parameter.
The locality kernel deliberately checks named perform independently of es. -/
theorem effect_argument_requirement_rejected :
    ¬ Effects.Included [logRef] unitResult.effects := by
  intro h
  exact List.not_mem_nil (h logRef (by simp))

theorem named_perform_locally_typed :
    CompTy signature logScope [] [] [] [] log unitResult := by
  apply CompTy.perform (ref := logRef) (o := logOperation)
  · exact .cap (by simp [logScope, logRef])
  · exact ⟨⟨"Log", [logOperation]⟩, by simp [signature], rfl, by simp, rfl⟩
  · exact .nil
  · exact .tuple .nil

end Lumo.Soundness.Unified.Checks
