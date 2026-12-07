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
    result := .ret unitType, loc := [], ret := .ret unitType, body := .ret (.var 0 unitType []) }

theorem id_accepted : checkProgram [] [idDecl] = true := by decide +kernel

theorem id_wellTyped : (ADecls.program [] [idDecl]).WellTyped := checkProgram_sound id_accepted

/-- Reading a variable that is not bound is rejected. -/
theorem unbound_rejected : checkProgram [] [{ idDecl with body := .ret (.var 1 unitType []) }] = false := by
  decide +kernel

/-- The locality of the block's capability `log` inside `main`'s call scope. -/
def logLoc (l : Nat) : Scope := [.capability (.local l "log" "Log"), .call 0]

/-- `with log = handler Log { log() => () } in log.log()`, checked at boundary 0. The
perform's result is local to the block, and its plain `unit` leaves the block globally. -/
def withBody (l : Nat) : AComp :=
  .withE unitType [] l
    (.bind [("log", "Log")] (.handler unitType ["Log"] [] [.mk "Log" "log" [] l (.ret (.tuple [] []))])
      (.body (.perform (.local l "log" "Log") logOp (logLoc l) (.var 0 (.cap (.local l "log" "Log")) (logLoc l))
        "log" [])))

def withDecl (l : Nat) : ADecl :=
  { name := "main", capabilities := [], effects := [], values := [], computations := [],
    result := .ret unitType, loc := [], ret := .ret unitType, body := withBody l }

theorem with_accepted : checkProgram [logCap] [withDecl 0] = true := by decide +kernel

theorem with_wellTyped : (ADecls.program [logCap] [withDecl 0]).WellTyped := checkProgram_sound with_accepted

/-- A handler that misses the operation's clause is rejected. -/
def noClauses : AComp :=
  .withE unitType [] 0 (.bind [("log", "Log")] (.handler unitType ["Log"] [] [])
    (.body (.perform (.local 0 "log" "Log") logOp (logLoc 0) (.var 0 (.cap (.local 0 "log" "Log")) (logLoc 0))
      "log" [])))

theorem missing_clause_rejected : checkProgram [logCap] [{ withDecl 0 with body := noClauses }] = false := by
  decide +kernel

def traceOp : Operation := ⟨"trace", [], unitType, false⟩
def traceCap : Capability := ⟨"Trace", [traceOp]⟩

def traceLoc (l : Nat) : Scope :=
  [.capability (.local l "trace" "Trace"), .capability (.local l "log" "Log"), .call 0]

/-- `with log = handler Log { log() => () }; trace = handler Trace { trace() => log.log() } in
trace.trace()`: the second handler uses the capability the first binding bound (spec :298).
It captures `log`, so it lives inside the block, and the block's result is plain. -/
def chainedBody (l : Nat) : AComp :=
  .withE unitType [] l
    (.bind [("log", "Log")] (.handler unitType ["Log"] [] [.mk "Log" "log" [] l (.ret (.tuple [] []))])
      (.bind [("trace", "Trace")] (.handler unitType ["Trace"] (logLoc l)
          [.mk "Trace" "trace" [] (l + 1) (.perform (.local l "log" "Log") logOp (logLoc l)
            (.var 0 (.cap (.local l "log" "Log")) (logLoc l)) "log" [])])
        (.body (.perform (.local l "trace" "Trace") traceOp (traceLoc l)
          (.var 0 (.cap (.local l "trace" "Trace")) (traceLoc l)) "trace" []))))

def chainedDecl (l : Nat) : ADecl := { withDecl l with body := chainedBody l }

theorem chained_accepted : checkProgram [logCap, traceCap] [chainedDecl 0] = true := by decide +kernel

theorem chained_wellTyped : (ADecls.program [logCap, traceCap] [chainedDecl 0]).WellTyped :=
  checkProgram_sound chained_accepted

/-- Before its binding, the capability is not in scope: binding `trace` first is rejected. -/
def chainedEarly (l : Nat) : AComp :=
  .withE unitType [] l
    (.bind [("trace", "Trace")] (.handler unitType ["Trace"] []
        [.mk "Trace" "trace" [] (l + 1) (.perform (.local l "log" "Log") logOp (logLoc l)
          (.var 0 (.cap (.local l "log" "Log")) (logLoc l)) "log" [])])
      (.bind [("log", "Log")] (.handler unitType ["Log"] [] [.mk "Log" "log" [] l (.ret (.tuple [] []))])
        (.body (.ret (.tuple [] [])))))

theorem chained_early_rejected :
    checkProgram [logCap, traceCap] [{ withDecl 0 with body := chainedEarly 0 }] = false := by
  decide +kernel

/-- The interpreter runs the chained block: `trace` installs after `log`, and its clause
performs `log` through the block's frame. -/
example : run (ADecls.program [logCap, traceCap] [chainedDecl 0]) 40 (.app (.global "main" []) [] []) =
    .ret (.tuple []) := by
  rfl

end Lumo.Soundness.Unified.CheckerChecks
