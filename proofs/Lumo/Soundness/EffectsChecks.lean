import Lumo.Soundness.EffectsRuntime

open Lumo.Soundness.Effects

/- Clause parameters survive substitution of a captured outer value. -/
#eval show IO Unit from do
  let cs := [Clause.mk "Log" "log" [.pure (.tag "message")] (.ret (.var 1))]
  let expected := [Clause.mk "Log" "log" [.pure (.tag "message")] (.ret (.pure (.tag "outer")))]
  assert! Clauses.subst (fun _ => .pure (.tag "outer")) cs == expected

/- The with body binds capabilities; handler expressions use the outer environment. -/
#eval show IO Unit from do
  let b := Comp.withE [.mk [("log", "Log")] (.ret (.var 0))]
    (.ret (.tuple [.var 0, .var 1]))
  let expected := Comp.withE [.mk [("log", "Log")] (.ret (.pure (.tag "outer")))]
    (.ret (.tuple [.var 0, .pure (.tag "outer")]))
  assert! instantiate b [.pure (.tag "outer")] == expected

/- A nested handler acquires its own abort label when it is destructured. -/
#eval show IO Unit from do
  let inner := Comp.handler (.pure (.tag "result"))
    [.mk "Exc" "raise" [] (.abort (.pure (.tag "inner")))]
  let body := Comp.letE (.abort (.pure (.tag "outer"))) inner
  assert! body.labelAbort 7 == .letE (.abortAt 7 (.pure (.tag "outer"))) inner

#check Lumo.Soundness.Core.progress
#check Lumo.Soundness.Core.preservation

namespace Lumo.Soundness.Effects.Checks

def unitTy : VTy := .pure (.tuple [])
def startTy : VTy := .pure (.tag "start")
def errorTy : VTy := .pure (.tag "boom")
def unitVal : Val := .pure (.tuple [])
def startVal : Val := .pure (.tag "start")
def errorVal : Val := .pure (.tag "boom")
def logOp : Operation := ⟨"log", [startTy], unitTy, false⟩
def raiseOp : Operation := ⟨"raise", [errorTy], .pure .never, true⟩
def signature : Signature := [⟨"Log", [logOp]⟩, ⟨"Exc", [raiseOp]⟩]
def clauses : List Clause :=
  [.mk "Log" "log" [startTy] (.ret unitVal),
   .mk "Exc" "raise" [errorTy] (.abort (.var 0))]
def names : List (String × String) := [("log", "Log"), ("exc", "Exc")]
def handler : Comp := .handler errorTy clauses
def body : Comp :=
  .letE (.perform (.var 0) "log" [startVal])
    (.letE (.perform (.var 2) "raise" [errorVal]) (.ret errorVal))
def program : Comp := .withE [.mk names handler] body

theorem unit_wf : VWF s unitTy := .pure (.tuple (by simp))
theorem start_wf : VWF s startTy := .pure .tag
theorem error_wf : VWF s errorTy := .pure .tag

theorem log_at : OperationAt signature "Log" "log" logOp := by
  exact ⟨⟨"Log", [logOp]⟩, by simp [signature], rfl, by simp, rfl⟩
theorem raise_at : OperationAt signature "Exc" "raise" raiseOp := by
  exact ⟨⟨"Exc", [raiseOp]⟩, by simp [signature], rfl, by simp, rfl⟩

theorem operation_inv (h : OperationAt signature cap op o) :
    (cap = "Log" ∧ op = "log" ∧ o = logOp) ∨
    (cap = "Exc" ∧ op = "raise" ∧ o = raiseOp) := by
  obtain ⟨d, hd, hcap, ho, hop⟩ := h
  simp only [signature, List.mem_cons, List.mem_singleton, List.not_mem_nil, or_false] at hd
  rcases hd with rfl | rfl
  · simp only [List.mem_singleton] at ho
    subst o
    exact Or.inl ⟨hcap.symm, hop.symm, rfl⟩
  · simp only [List.mem_singleton] at ho
    subst o
    exact Or.inr ⟨hcap.symm, hop.symm, rfl⟩

theorem signature_wf : signature.WellFormed := by
  constructor
  · decide
  · intro d hd
    simp only [signature, List.mem_cons, List.mem_singleton, List.not_mem_nil, or_false] at hd
    rcases hd with rfl | rfl
    · refine ⟨by decide, ?_⟩
      intro o ho
      simp only [List.mem_singleton] at ho
      subst o
      exact ⟨.cons start_wf .nil, unit_wf⟩
    · refine ⟨by decide, ?_⟩
      intro o ho
      simp only [List.mem_singleton] at ho
      subst o
      exact ⟨.cons error_wf .nil, .pure .never⟩

theorem handler_typed : CompTy signature [] [] [] [] handler
    (.handler errorTy ["Log", "Exc"]) := by
  apply CompTy.handler error_wf (by decide)
  apply ClausesTy.intro
  · intro cap hc
    simp only [List.mem_cons, List.mem_singleton, List.not_mem_nil, or_false] at hc
    rcases hc with rfl | rfl
    · exact ⟨⟨"Log", [logOp]⟩, by simp [signature], rfl⟩
    · exact ⟨⟨"Exc", [raiseOp]⟩, by simp [signature], rfl⟩
  · intro cap op ts b hm
    simp only [clauses, List.mem_cons, List.mem_singleton, List.not_mem_nil, or_false] at hm
    rcases hm with he | he
    · cases he
      exact ⟨by simp, logOp, log_at, rfl⟩
    · cases he
      exact ⟨by simp, raiseOp, raise_at, rfl⟩
  · intro cap hc op o ho
    rcases operation_inv ho with ⟨rfl, rfl, rfl⟩ | ⟨rfl, rfl, rfl⟩
    · exact ⟨.ret unitVal, by simp [clauses, logOp]⟩
    · exact ⟨.abort (.var 0), by simp [clauses, raiseOp]⟩
  · intro cap op o b hc ho hm l hf
    rcases operation_inv ho with ⟨rfl, rfl, rfl⟩ | ⟨rfl, rfl, rfl⟩
    · simp [clauses, logOp] at hm
      subst b
      exact .ret (.pure (.tuple .nil))
    · simp [clauses, raiseOp] at hm
      subst b
      apply CompTy.abortAt (r := errorTy)
      · simp
      · simp
      · exact .var rfl error_wf
      · exact error_wf

theorem body_open (l : Nat) : instantiate body (capValues l names) =
    .letE (.perform (.cap l "log" "Log") "log" [startVal])
      (.letE (.perform (.cap l "exc" "Exc") "raise" [errorVal]) (.ret errorVal)) := rfl

theorem program_typed : CompTy signature [] [] [] [] program (.ret errorTy) := by
  apply CompTy.withE error_wf
  · decide
  · exact .cons handler_typed .nil
  · intro l hf hs
    rw [show Bindings.names [Binding.mk names handler] = names from rfl, body_open]
    apply CompTy.letE (t := unitTy)
    · apply CompTy.perform (o := logOp)
      · apply ValTy.cap; simp [capScope, capRefs, names]
      · simp [capRefs, names]
      · exact log_at
      · exact .cons (.pure .tag) .nil
      · exact unit_wf
    · apply CompTy.letE (t := .pure .never)
      · apply CompTy.perform (o := raiseOp)
        · apply ValTy.cap; simp [capScope, capRefs, names]
        · simp [capRefs, names]
        · exact raise_at
        · exact .cons (.pure .tag) .nil
        · exact .pure .never
      · exact .ret (.pure .tag)

theorem program_frameFree : FrameFree program := by
  trivial

end Lumo.Soundness.Effects.Checks
