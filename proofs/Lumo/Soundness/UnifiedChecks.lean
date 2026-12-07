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

/- A computation parameter cannot escape its call inside a thunk, at any type and locality. -/
theorem thunk_escape_rejected (s : Scope) (es : EffectSet) (r : CTy) (m : Scope) :
    ¬ CompTy signature s [] [] [] es thunkEscape r m := by
  intro h
  exact thunk_param_escape_absurd h unitResult rfl

/- The requirement discipline rejects a Log requirement for a return parameter.
The locality kernel deliberately checks named perform independently of es. -/
theorem effect_argument_requirement_rejected :
    ¬ Effects.Included [logRef] unitResult.effects := by
  intro h
  exact List.not_mem_nil (h logRef (by simp))

theorem named_perform_locally_typed :
    CompTy signature logScope [] [] [] [] log unitResult logScope := by
  apply CompTy.perform (ref := logRef) (o := logOperation)
  · exact .cap (by simp [logScope, logRef]) (List.suffix_refl _)
  · exact ⟨⟨"Log", [logOperation]⟩, by simp [signature], rfl, by simp, rfl⟩
  · exact .nil
  · exact .tuple .nil

end Lumo.Soundness.Unified.Checks
