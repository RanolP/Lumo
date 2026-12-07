import Lumo.Soundness.UnifiedChecks

/-! Capture is locality, not effect: a thunk that uses a named capability is forced in a
function whose effect set is empty. The former beta counterexample `before` returned a
function that captured a computation parameter; the locality axis now rejects it, since a
call's result cannot be local to the call (spec :182). -/

namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

namespace ForceCounterexample

open Checks (unitType unitResult logRef logOperation)

def names : List (String × String) := [("log", "Log")]
def scope : Scope := .abort 0 :: capScope 0 names
def signature : Signature := ⟨[⟨"Log", [logOperation]⟩], []⟩
def clauses : List Clause := [.mk "log" "log" [] (.ret (.tuple []))]
def program : Program := ⟨signature.capabilities, []⟩

def argument : Comp := .drop (.cap 0 "log" "Log")
def innerType : CTy := .fn [] [] [] unitResult

def after : Comp := .fn [] [] [] (.force (.thunk argument))
def closedAfter : Comp := .frame 0 names clauses (.body (.letE (.app after [] []) (.ret (.tuple []))))

theorem unit_wf (s : Scope) : VWF s [] unitType := .tuple .nil

theorem inner_wf (s : Scope) : CWF s [] innerType :=
  .fn (by simp) .nil .nil (.ret (unit_wf _))

/- The function captures its scope; the thunk inside it captures the capability. -/
theorem after_typed (A : AbortEnv) (es : EffectSet) :
    CompTy signature scope A [] [] es after innerType scope := by
  refine CompTy.fn (List.suffix_refl _) (inner_wf _) ?_ (List.suffix_refl _)
  refine .force (.thunk (m' := []) (List.suffix_cons _ _) (.ret (unit_wf _)) ?_)
  exact .drop (.cap (m := Scope.shift scope)
    (by simp [scope, names, capScope, capRefs, Effects.capRefs, Scope.shift, Resource.shift])
    (List.suffix_refl _))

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

theorem frame_clauses : FrameClausesTy signature [] [] [] []
    (capRefs 0 names ++ []) 0 unitType [] clauses names := by
  refine .intro (fun _ _ => []) (fun _ _ => []) ?_ ?_ (fun _ _ => List.nil_suffix)
    (fun _ _ _ _ => List.not_mem_nil) (fun _ _ => .inl List.nil_suffix)
    (List.suffix_refl _) (fun _ _ => List.suffix_refl _) ?_ ?_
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

/- The call's result is local to the function; `let` returns a fresh unit instead. -/
theorem closed_after_typed :
    CompTy program.signature [] [] [] [] [] closedAfter unitResult [] := by
  refine CompTy.frame (ns := names) (by simp [Scope.labels]) (unit_wf _) (by decide) frame_clauses
    (List.suffix_refl _) (.body ?_)
  refine .letE (.app (after_typed _ _) (by simp [Effects.Included]) .nil .nil) ?_
  exact .ret (.tuple .nil)

theorem closed_after_runtimeOK : RuntimeOK closedAfter := by
  simp [closedAfter, clauses, after, argument, RuntimeOK, Block.RuntimeOK, FrameFree, Val.FrameFree,
    Vals.FrameFree, Comps.FrameFree, Clauses.FrameFree]

end ForceCounterexample
end Lumo.Soundness.Unified
