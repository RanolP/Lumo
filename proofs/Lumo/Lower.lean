import Lumo.Syntax
import Lumo.Rename
/-! LMIR → LTIR dup/drop insertion (Perceus-style rule, applied after `rename`). Executable. -/
namespace Lumo

def dname (x : String) : String := "%dup:" ++ x
def dupUse (x : String) : Expr := .letE (dname x) (.dup x) (.var (dname x))
def dropThen (x : String) (b : Expr) : Expr := .letE "_" (.drop x) b

mutual
def subst (x n : String) : Expr → Expr
  | .var y => .var (if y = x then n else y)
  | .tag t => .tag t
  | .tuple es => .tuple (substs x n es)
  | .letE y v b => .letE y (subst x n v) (if y = x then b else subst x n b)
  | .matchE v cs => .matchE (subst x n v) (substCs x n cs)
  | .fn ps b => .fn ps (if x ∈ ps then b else subst x n b)
  | .call f as => .call (subst x n f) (substs x n as)
  | .thunk b => .thunk (subst x n b)
  | .force e => .force (subst x n e)
  | .ret e => .ret (subst x n e)
  | .dup y => .dup (if y = x then n else y)
  | .drop y => .drop (if y = x then n else y)
def substs (x n : String) : Exprs → Exprs
  | .nil => .nil
  | .cons e es => .cons (subst x n e) (substs x n es)
def substCs (x n : String) : Cases → Cases
  | .nil => .nil
  | .cons p b cs => .cons p (if x ∈ p.names then b else subst x n b) (substCs x n cs)
end

def anyUsed (l : List (Pat × Expr × Bool)) : Bool := l.any (·.2.2)

/-- Branches that do not consume `x` drop it at their start when some sibling consumes it. -/
def fixCs (x : String) (needDrop : Bool) : List (Pat × Expr × Bool) → Cases
  | [] => .nil
  | (p, b, u) :: rest => .cons p (if needDrop && !u then dropThen x b else b) (fixCs x needDrop rest)

-- `ins x live e`: insert dups/drops for the single binding `x` over `e`, walking backwards in
-- evaluation order. `live` = the continuation consumes `x`. Returns (output, e consumes x).
mutual
def ins (x : String) (live : Bool) : Expr → Expr × Bool
  | .var y => if y = x then (if live then (dupUse x, true) else (.var x, true)) else (.var y, false)
  | .tag t => (.tag t, false)
  | .tuple es => let r := insEs x live es; (.tuple r.1, r.2)
  | .letE y v b =>
      let rb := ins x live b
      let rv := ins x (live || rb.2) v
      (.letE y rv.1 rb.1, rv.2 || rb.2)
  | .matchE v cs =>
      let rc := insCs x live cs
      let any := anyUsed rc
      let rv := ins x (live || any) v
      (.matchE rv.1 (fixCs x (any && !live) rc), rv.2 || any)
  | .fn ps b =>
      if x ∈ fv b ∧ x ∉ ps then
        (if live then (.letE (dname x) (.dup x) (.fn ps (subst x (dname x) b)), true) else (.fn ps b, true))
      else (.fn ps b, false)
  | .call f as =>
      let ra := insEs x live as
      let rf := ins x (live || ra.2) f
      (.call rf.1 ra.1, rf.2 || ra.2)
  | .thunk b =>
      if x ∈ fv b then
        (if live then (.letE (dname x) (.dup x) (.thunk (subst x (dname x) b)), true) else (.thunk b, true))
      else (.thunk b, false)
  | .force e => let r := ins x live e; (.force r.1, r.2)
  | .ret e => let r := ins x live e; (.ret r.1, r.2)
  | .dup y => (.dup y, false)
  | .drop y => (.drop y, y = x)
def insEs (x : String) (live : Bool) : Exprs → Exprs × Bool
  | .nil => (.nil, false)
  | .cons e es =>
      let rs := insEs x live es
      let re := ins x (live || rs.2) e
      (.cons re.1 rs.1, re.2 || rs.2)
def insCs (x : String) (live : Bool) : Cases → List (Pat × Expr × Bool)
  | .nil => []
  | .cons p b cs => let r := ins x live b; (p, r.1, r.2) :: insCs x live cs
end

def manage1 (x : String) (e : Expr) : Expr :=
  if x = "_" then e else
  let r := ins x false e
  if r.2 then r.1 else dropThen x r.1

/-- Scope start: names are processed left to right, each wrapping the previous result, so the last
name's insertions end up outermost (TS `manage`: `for (const name of names) result = ...`). -/
def manage (names : List String) (e : Expr) : Expr :=
  (dedup (names.filter (· ≠ "_"))).reverse.foldr manage1 e

def caps (B ps : List String) (b : Expr) : List String :=
  dedup ((fv b).filter (fun y => y ∉ ps ∧ y ∈ B))

mutual
def lowerE (B : List String) : Expr → Expr
  | .var x => .var x
  | .tag t => .tag t
  | .tuple es => .tuple (lowerEs B es)
  | .letE x v b =>
      if x = "_" then .letE x (lowerE B v) (lowerE B b)
      else .letE x (lowerE B v) (manage [x] (lowerE (x :: B) b))
  | .matchE v cs => .matchE (lowerE B v) (lowerCs B cs)
  | .fn ps b => .fn ps (manage (ps ++ caps B ps b) (lowerE (ps ++ B) b))
  | .call f as => .call (lowerE B f) (lowerEs B as)
  | .thunk b => .thunk (manage (caps B [] b) (lowerE B b))
  | .force e => .force (lowerE B e)
  | .ret e => .ret (lowerE B e)
  | .dup x => .dup x
  | .drop x => .drop x
def lowerEs (B : List String) : Exprs → Exprs
  | .nil => .nil
  | .cons e es => .cons (lowerE B e) (lowerEs B es)
def lowerCs (B : List String) : Cases → Cases
  | .nil => .nil
  | .cons p b cs => .cons p (manage p.names (lowerE (p.names ++ B) b)) (lowerCs B cs)
end

/-- Insertion for a function body with parameters `Γ` (input assumed renamed/SSA). -/
def insert (Γ : List String) (e : Expr) : Expr := manage Γ (lowerE Γ e)

/-- Full pipeline for a declaration: `alphaRename` then insertion. -/
def lowerDecl (params : List String) (body : Expr) : List String × Expr :=
  let r := renameParams [] 0 params
  (r.1, insert r.1 (rename r.2.1 r.2.2 body))

end Lumo
