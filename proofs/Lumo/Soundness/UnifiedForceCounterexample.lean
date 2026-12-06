import Lumo.Soundness.UnifiedChecks

/-! The former force/capture counterexample now checks both sides of beta.
Capturing a named capability controls locality, independently of caller effects. -/

namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem cap_literal_scope (h : ValTy sig s A Γ Δ v t) :
    ∀ l a cap, v = .cap l a cap → Resource.capability (.local l a cap) ∈ s := by
  val_induction h
  all_goals first | trivial | (intros; simp_all)

theorem drop_cap_scope (h : CompTy sig s A Γ Δ es c r) :
    ∀ l a cap, c = .drop (.cap l a cap) → Resource.capability (.local l a cap) ∈ s := by
  comp_induction h
  all_goals try trivial
  all_goals intros
  all_goals simp_all
  all_goals exact cap_literal_scope (by assumption) _ _ _ rfl

def ThunkAvoids (resource : Resource) : VTy → Prop
  | .never => True
  | .union a b => ThunkAvoids resource a ∧ ThunkAvoids resource b
  | .thunk captures _ => resource ∉ captures
  | _ => False

theorem subV_thunkAvoids (h : SubV a b) : ThunkAvoids resource b → ThunkAvoids resource a := by
  induction h using SubV.rec
    (motive_2 := fun _ _ _ => True)
    (motive_3 := fun _ _ _ => True)
    (motive_4 := fun _ _ _ => True)
    (motive_5 := fun _ _ _ => True)
  all_goals try trivial
  all_goals simp_all [ThunkAvoids, Effects.Included]
  all_goals grind

theorem thunk_drop_cap_absurd (h : ValTy sig s A Γ Δ v t) :
    ∀ l a cap, v = .thunk (.drop (.cap l a cap)) →
      ThunkAvoids (.capability (.local l a cap)) t → False := by
  val_induction h
  all_goals try trivial
  case thunk hi hw hb ih =>
    intro l a cap he ha
    cases he
    exact ha (drop_cap_scope hb l a cap rfl)
  case sub h hs hw ih =>
    intro l a cap he ha
    exact ih l a cap he (subV_thunkAvoids hs ha)
  all_goals intros
  all_goals simp_all

namespace ForceCounterexample

open Checks (unitType unitResult logRef logOperation)

def names : List (String × String) := [("log", "Log")]
def scope : Scope := .abort 0 :: capScope 0 names
def signature : Signature := ⟨[⟨"Log", [logOperation]⟩], []⟩
def clauses : List Clause := [.mk "log" "log" [] (.ret (.tuple []))]
def program : Program := ⟨signature.capabilities, []⟩

def outer : Comp := .fn [] [] [unitResult]
  (.fn [] [] [] (.force (.thunk (.var 0))))
def argument : Comp := .drop (.cap 0 "log" "Log")
def innerType : CTy := .fn [] [] [] unitResult

def before : Comp := .app outer [] [argument]
def after : Comp := .fn [] [] [] (.force (.thunk argument))
def closedBefore : Comp := .frame 0 names clauses (.app before [] [])
def closedAfter : Comp := .frame 0 names clauses (.app after [] [])

theorem unit_wf (s : Scope) : VWF s [] unitType := .tuple .nil

theorem inner_wf (s : Scope) : CWF s [] innerType :=
  .fn (by simp) .nil .nil (.ret (unit_wf _))

theorem outer_typed (A : AbortEnv) : CompTy signature scope A [] [] [logRef] outer
    (.fn [] [] [unitResult] innerType) := by
  apply CompTy.fn []
  · intro _ h; cases h
  · exact .cons (.ret (unit_wf _)) .nil
  · exact .fn (by simp) .nil (.cons (.ret (unit_wf _)) .nil) (inner_wf _)
  · apply CompTy.fn []
    · intro _ h; cases h
    · exact .nil
    · exact inner_wf _
    · apply CompTy.force (captures := [.call 1])
      · apply ValTy.thunk
        · simp [Effects.Included, Scope.shift, Resource.shift, scope]
        · exact .ret (unit_wf _)
        · apply CompTy.var
          · rfl
          · simp [Effects.Included, Scope.shift, Resource.shift]
          · simp [Effects.Included, CTy.effects, CTy.shift, CTy.scopeSubst, unitResult, unitType]
          · exact .ret (unit_wf _)

theorem argument_typed (A : AbortEnv) : CompTy signature scope A [] [] [] argument unitResult := by
  exact .drop (.cap (by simp [scope, names, capScope, capRefs, Effects.capRefs]))

theorem before_typed (A : AbortEnv) : CompTy signature scope A [] [] [logRef] before innerType :=
  .app (outer_typed A) (by simp [Effects.Included]) .nil (.cons (argument_typed A) .nil)

theorem beta_step : Step program scope [] before after := by
  exact .beta rfl rfl

theorem after_typed (A : AbortEnv) :
    CompTy signature scope A [] [] [logRef] after innerType := by
  apply CompTy.fn []
  · intro _ h; cases h
  · exact .nil
  · exact inner_wf _
  · apply CompTy.force (captures := [.capability logRef])
    apply ValTy.thunk
    · simp [Effects.Included, Scope.shift, Resource.shift, scope, logRef,
        capScope, capRefs, Effects.capRefs, names]
    · exact .ret (unit_wf _)
    · exact .drop (.cap (by simp [logRef]))

theorem signature_wf : signature.WellFormed := by
  simp [Signature.WellFormed, signature, logOperation]
  exact ⟨.nil, unit_wf _⟩

theorem program_typed : program.WellTyped := by
  constructor
  · exact signature_wf
  · simp [program]

theorem only_log (h : OperationAt signature cap op o) : cap = "Log" ∧ op = "log" ∧ o = logOperation := by
  obtain ⟨d, hd, rfl, ho, rfl⟩ := h
  simp only [signature, List.mem_cons, List.not_mem_nil, or_false] at hd
  subst hd
  simp only [List.mem_cons, List.not_mem_nil, or_false] at ho
  subst ho
  exact ⟨rfl, rfl, rfl⟩

theorem frame_clauses : FrameClausesTy signature (capScope 0 names) [] [] []
    [logRef] 0 unitType clauses names := by
  constructor
  · intro a cap hn op o ho
    obtain ⟨rfl, rfl, rfl⟩ := only_log ho
    simp only [names, List.mem_cons, Prod.mk.injEq, List.not_mem_nil, or_false] at hn
    obtain ⟨rfl, -⟩ := hn
    exact ⟨.ret (.tuple []), by simp [clauses, logOperation]⟩
  · intro a op ts b hm
    simp only [clauses, List.mem_cons, Clause.mk.injEq, List.not_mem_nil, or_false] at hm
    obtain ⟨rfl, rfl, rfl, rfl⟩ := hm
    exact ⟨"Log", logOperation, by simp [names], ⟨⟨"Log", [logOperation]⟩, by simp [signature], rfl, by simp, rfl⟩, rfl⟩
  · intro a cap op o b _ ho hm
    obtain ⟨rfl, rfl, rfl⟩ := only_log ho
    simp only [clauses, List.mem_cons, Clause.mk.injEq, List.not_mem_nil, or_false] at hm
    obtain ⟨-, -, -, rfl⟩ := hm
    exact .ret (.tuple .nil)
  · simp [Clauses.keys, clauses, Clause.key]

theorem closed_before_typed :
    CompTy program.signature [] [] [] [] [] closedBefore unitResult := by
  apply CompTy.frame (ns := names)
  · simp [Scope.labels]
  · exact unit_wf _
  · decide
  · exact frame_clauses
  · exact .app (before_typed [(0, unitType)]) (by simp [Effects.Included]) .nil .nil

theorem closed_before_runtimeOK : RuntimeOK closedBefore := by
  trivial

theorem closed_step : Step program [] [] closedBefore closedAfter := by
  apply Step.context (e := .frame 0 names clauses (.app .hole [] []))
  · exact .frame (.app .hole)
  · exact .beta rfl rfl

theorem closed_after_typed :
    CompTy program.signature [] [] [] [] [] closedAfter unitResult := by
  apply CompTy.frame (ns := names)
  · simp [Scope.labels]
  · exact unit_wf _
  · decide
  · exact frame_clauses
  · exact .app (after_typed [(0, unitType)]) (by simp [Effects.Included]) .nil .nil

theorem closed_after_runtimeOK : RuntimeOK closedAfter := by
  trivial

#eval show IO Unit from do
  assert! instantiate
    ((Comp.fn [] [] [] (.force (.thunk (.var 0)))).scopeSubst (openCall scope))
    [] [argument] == after

end ForceCounterexample
end Lumo.Soundness.Unified
