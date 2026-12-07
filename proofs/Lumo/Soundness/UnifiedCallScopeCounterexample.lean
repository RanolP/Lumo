import Lumo.Soundness.Unified

/-! A diagnostic for the proposed call-scope substitution rule. All types in
this witness are call-free, so shifting scopes changes only the call indices
attached to computation variables. The rules below are the relevant restriction
of the proposed typing rules; the AST, subtyping and beta step are Unified's.
Fix 3 excludes this witness: its computation argument has return type, whose
required effect set is empty. This diagnostic preserves the pre-Fix-3 rules. -/
namespace Lumo.Soundness.Unified.CallScopeCounterexample

open Effects (CapRef EffectSet Included)

abbrev ComputationContext := List (Nat × CTy)

def enterContext (params : List CTy) (outer : ComputationContext) : ComputationContext :=
  params.map (0, ·) ++ outer.map fun (depth, type) => (depth + 1, type)

/- In this call-free fragment, the capability/abort portion of scope is unchanged
by call-index shifting. `calls` is the call-resource portion of that same scope. -/
mutual
inductive Typing (sig : Signature) (s : Scope) :
    List Nat → ComputationContext → EffectSet → Comp → CTy → Prop where
  | var : Δ[i]? = some (depth, r) → depth ∈ calls → CWF s [] r →
      Typing sig s calls Δ es (.var i) r
  | fn : CWF s [] (.fn fs [] cs r) →
      Typing sig s (0 :: calls.map (· + 1)) (enterContext cs Δ) fs b r →
      Typing sig s calls Δ es (.fn fs [] cs b) (.fn fs [] cs r)
  | app : Typing sig s calls Δ es f (.fn fs [] rs r) → Included fs es →
      Arguments sig s calls Δ es cs rs →
      Typing sig s calls Δ es (.app f [] cs) r
  | perform : ValTy sig s [] [] [] cap (.cap ref) m → ref ∈ es →
      OperationAt sig ref.cap op o → ValsTy sig s [] [] [] vs o.params mv →
      VWF (ResumptionScope s) [] o.result →
      Typing sig s calls Δ es (.perform cap op vs) (.ret o.result)
  | sub : Typing sig s calls Δ es c r → SubC r t → CWF s [] t →
      Typing sig s calls Δ es c t
  | effects : Typing sig s calls Δ es c r → Included es fs → Typing sig s calls Δ fs c r
inductive Arguments (sig : Signature) (s : Scope) :
    List Nat → ComputationContext → EffectSet → List Comp → List CTy → Prop where
  | nil : Arguments sig s calls Δ es [] []
  | cons : Typing sig s calls Δ es c r → Arguments sig s calls Δ es cs rs →
      Arguments sig s calls Δ es (c :: cs) (r :: rs)
end

/- Only these two observations are needed to reject the beta result. -/
def EffectSafe (es : EffectSet) : Comp → Prop
  | .perform _ _ _ => es ≠ []
  | .fn fs _ _ b => EffectSafe fs b
  | _ => True

theorem effectSafe_weaken (h : EffectSafe es c) (hi : Included es fs) : EffectSafe fs c := by
  cases c <;> simp only [EffectSafe] at h ⊢
  case perform cap op vs =>
    intro he
    subst fs
    apply h
    apply List.eq_nil_iff_forall_not_mem.mpr
    intro x hx
    exact List.not_mem_nil (hi x hx)
  all_goals assumption

theorem typing_effectSafe (h : Typing sig s calls Δ es c r) : EffectSafe es c := by
  induction h using Typing.rec (motive_2 := fun _ _ _ _ _ _ => True) with
  | var => trivial
  | fn wf hb ih => exact ih
  | app => trivial
  | perform hc hm ho hv hw => intro he; subst he; exact List.not_mem_nil hm
  | sub h hs wf ih => exact ih
  | effects h hi ih => exact effectSafe_weaken ih hi
  | nil => trivial
  | cons => trivial

def logRef : CapRef := .local 0 "log" "Log"
def scope : Scope := [Resource.capability logRef]
def unit : VTy := .tuple []
def result : CTy := .ret unit

def logOperation : Operation := ⟨"log", [], unit, false⟩
def signature : Signature := ⟨[⟨"Log", [logOperation]⟩], []⟩
def log : Comp := .perform (.cap 0 "log" "Log") "log" []
def innerType : CTy := .fn [] [] [] result

def outer : Comp := .fn [] [] [result] (.fn [] [] [] (.var 0))
def before : Comp := .app outer [] [log]
def after : Comp := .fn [] [] [] log

def program : Program := ⟨signature.capabilities, []⟩

theorem unit_wf (s : Scope) : VWF s [] unit := .tuple .nil

theorem inner_wf : CWF scope [] innerType :=
  .fn (by simp) .nil .nil (.ret (unit_wf _))

theorem body_typed : Typing signature scope [0] [(0, result)] []
    (.fn [] [] [] (.var 0)) innerType := by
  apply Typing.fn inner_wf
  exact .var rfl (by simp) (.ret (unit_wf _))

theorem outer_typed : Typing signature scope [] [] [logRef] outer
    (.fn [] [] [result] innerType) := by
  apply Typing.fn
  · exact .fn (by simp) .nil (.cons (.ret (unit_wf _)) .nil) inner_wf
  · exact body_typed

theorem log_typed : Typing signature scope [] [] [logRef] log result := by
  apply Typing.perform (ref := logRef) (o := logOperation)
  · exact .cap (m := scope) (by simp [scope, logRef]) (List.suffix_refl _)
  · simp
  · exact ⟨⟨"Log", [logOperation]⟩, by simp [signature], rfl,
      by simp, rfl⟩
  · exact .nil
  · exact unit_wf _

theorem before_typed : Typing signature scope [] [] [logRef] before innerType :=
  .app outer_typed (by simp [Effects.Included]) (.cons log_typed .nil)

/- No call resources occur in any type annotation of outer's body. The proposed
call-resource substitution therefore leaves this beta result unchanged. -/
theorem beta_step : Step program scope [] before after := by
  exact Step.beta rfl rfl

theorem after_untypable : ¬ Typing signature scope [] [] [logRef] after innerType := by
  intro h
  exact typing_effectSafe h rfl

/- This is the exact preservation consequence a beta substitution lemma would
need in this instance. It fails even with call-scope guards on all variables. -/
theorem proposed_beta_preservation_false :
    ¬ (∀ c c' r, Typing signature scope [] [] [logRef] c r →
      Step program scope [] c c' → Typing signature scope [] [] [logRef] c' r) := by
  intro h
  exact after_untypable (h before after innerType before_typed beta_step)

theorem proposed_computation_substitution_false :
    ¬ (∀ b r, Typing signature scope [0] [(0, result)] [] b r →
      Typing signature scope [] [] [logRef] (instantiate b [] [log]) r) := by
  intro h
  exact after_untypable (h _ innerType body_typed)

/- The runtime substitution really puts perform under an effect-free fn. -/
#eval show IO Unit from do
  assert! instantiate (.fn [] [] [] (.var 0)) [] [log] == after


end Lumo.Soundness.Unified.CallScopeCounterexample
