import Lumo.Syntax
/-!
Exactly-once checker for LTIR (new rule: every name is consumed exactly once on every path;
`dup x` borrows a live `x` and is not a consumption). Formalised per name: `chk x e s` runs the
TS consumption walk for the single name `x`, with state `none` = untracked, `some true` = live,
`some false` = consumed. `none` result = the checker reports an error.
-/
namespace Lumo

abbrev St := Option Bool

def consume : St → Option St
  | none => some none
  | some true => some (some false)
  | some false => none

def borrow : St → Option St
  | none => some none
  | some true => some (some true)
  | some false => none

/-- Inner run of a closure body: tracked iff `x` is a parameter or a capture. -/
def innerSt (x : String) (ps : List String) (b : Expr) : St :=
  if x ∈ ps ∨ x ∈ fv b then some true else none

def closed (inner : St) (r : St) : Bool :=
  match inner with
  | none => true
  | some _ => r == some false

mutual
def chk (x : String) : Expr → St → Option St
  | .var y, s => if y = x then consume s else some s
  | .tag _, s => some s
  | .tuple es, s => chks x es s
  | .letE y v b, s => (chk x v s).bind fun s1 =>
      if y = "_" then chk x b s1
      else if y = x then (chk x b (some true)).bind fun r => if r = some false then some s1 else none
      else chk x b s1
  | .matchE v cs, s => (chk x v s).bind fun s1 => (chkCs x cs s1).map fun m => m.getD s1
  | .fn ps b, s =>
      ((if x ∈ fv b ∧ x ∉ ps then consume s else some s)).bind fun s1 =>
      (chk x b (innerSt x ps b)).bind fun r => if closed (innerSt x ps b) r then some s1 else none
  | .call f as, s => (chk x f s).bind fun s1 => chks x as s1
  | .thunk b, s =>
      ((if x ∈ fv b then consume s else some s)).bind fun s1 =>
      (chk x b (innerSt x [] b)).bind fun r => if closed (innerSt x [] b) r then some s1 else none
  | .force e, s => chk x e s
  | .ret e, s => chk x e s
  | .dup y, s => if y = x then borrow s else some s
  | .drop y, s => if y = x then consume s else some s
def chks (x : String) : Exprs → St → Option St
  | .nil, s => some s
  | .cons e es, s => (chk x e s).bind fun s1 => chks x es s1
/-- `some none`: no branches; `some (some r)`: every branch ended in `r`; `none`: error. -/
def chkCs (x : String) : Cases → St → Option (Option St)
  | .nil, _ => some none
  | .cons p b cs, s1 =>
      let br := if x ∈ p.names then
          (chk x b (some true)).bind fun r => if r = some false then some s1 else none
        else chk x b s1
      br.bind fun r => (chkCs x cs s1).bind fun rest =>
        match rest with
        | none => some (some r)
        | some r' => if r = r' then some (some r) else none
end

/-- `Linear G Γ e`: running the checker on `e` with every name of `Γ` live (and globals `G`
untracked, as TS `globals.has(name)` skips them) succeeds and leaves every name of `Γ` consumed. -/
def Linear (G Γ : List String) (e : Expr) : Prop :=
  ∀ x, x ∉ G → chk x e (if x ∈ Γ then some true else none) = some (if x ∈ Γ then some false else none)

end Lumo
