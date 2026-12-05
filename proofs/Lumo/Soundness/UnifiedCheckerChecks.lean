import Lumo.Soundness.UnifiedCheckerComplete

/-! The checker runs: small annotated programs are accepted or rejected by evaluation, and
acceptance yields `Program.WellTyped` for the erased program. -/
namespace Lumo.Soundness.Unified.CheckerChecks

def unitType : VTy := .tuple []
def logOp : Operation := ⟨"log", [], unitType, false⟩
def logCap : Capability := ⟨"Log", [logOp]⟩

/-- `fn (x : unit) -> x`. -/
def idDecl : ADecl :=
  { name := "id", capabilities := [], effects := [], values := [unitType], computations := [],
    result := .ret unitType, pc := [], ret := .ret unitType, body := .ret (.var 0 unitType) }

theorem id_accepted : checkProgram [] [idDecl] = true := by decide +kernel

theorem id_wellTyped : (ADecls.program [] [idDecl]).WellTyped := checkProgram_sound id_accepted

/-- Reading a variable that is not bound is rejected. -/
theorem unbound_rejected : checkProgram [] [{ idDecl with body := .ret (.var 1 unitType) }] = false := by
  decide +kernel

/-- `with log = handler Log { log() => () } in log.log()`, checked at boundary 0. -/
def withBody (l : Nat) : AComp :=
  .withE unitType l
    [.mk [("log", "Log")] (.handler unitType ["Log"] [.mk "Log" "log" [] l (.ret (.tuple []))])]
    (.perform (.local l "log" "Log") logOp (.var 0 (.cap (.local l "log" "Log"))) "log" [])

def withDecl (l : Nat) : ADecl :=
  { name := "main", capabilities := [], effects := [], values := [], computations := [],
    result := .ret unitType, pc := [], ret := .ret unitType, body := withBody l }

theorem with_accepted : checkProgram [logCap] [withDecl 0] = true := by decide +kernel

theorem with_wellTyped : (ADecls.program [logCap] [withDecl 0]).WellTyped := checkProgram_sound with_accepted

/-- A handler that misses the operation's clause is rejected. -/
def noClauses : AComp :=
  .withE unitType 0 [.mk [("log", "Log")] (.handler unitType ["Log"] [])]
    (.perform (.local 0 "log" "Log") logOp (.var 0 (.cap (.local 0 "log" "Log"))) "log" [])

theorem missing_clause_rejected : checkProgram [logCap] [{ withDecl 0 with body := noClauses }] = false := by
  decide +kernel

end Lumo.Soundness.Unified.CheckerChecks
