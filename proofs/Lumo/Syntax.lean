/-! Core fragment of LMIR/LTIR shared syntax (LMIR = no dup/drop). -/
namespace Lumo

inductive Pat where
  | tag (t : String)
  | cap (x : String)
  | tup (ps : List Pat)
  deriving Repr, Inhabited, BEq

mutual
def Pat.names : Pat → List String
  | .tag _ => []
  | .cap x => [x]
  | .tup ps => Pat.namesL ps
def Pat.namesL : List Pat → List String
  | [] => []
  | p :: ps => p.names ++ Pat.namesL ps
end

mutual
inductive Expr where
  | var (x : String)
  | tag (t : String)
  | tuple (es : Exprs)
  | letE (x : String) (v b : Expr)
  | matchE (v : Expr) (cs : Cases)
  | fn (ps : List String) (body : Expr)
  | call (f : Expr) (args : Exprs)
  | thunk (body : Expr)
  | force (e : Expr)
  | ret (e : Expr)
  | dup (x : String)
  | drop (x : String)
inductive Exprs where
  | nil
  | cons (e : Expr) (es : Exprs)
inductive Cases where
  | nil
  | cons (p : Pat) (b : Expr) (cs : Cases)
end

instance : Inhabited Expr := ⟨.tag ""⟩

-- Free names, in first-occurrence order of TS `freeNames` (duplicates allowed).
mutual
def fv : Expr → List String
  | .var x => [x]
  | .tag _ => []
  | .tuple es => fvs es
  | .letE x v b => fv v ++ (fv b).filter (· ≠ x)
  | .matchE v cs => fv v ++ fvc cs
  | .fn ps b => (fv b).filter (· ∉ ps)
  | .call f as => fv f ++ fvs as
  | .thunk b => fv b
  | .force e => fv e
  | .ret e => fv e
  | .dup x => [x]
  | .drop x => [x]
def fvs : Exprs → List String
  | .nil => []
  | .cons e es => fv e ++ fvs es
def fvc : Cases → List String
  | .nil => []
  | .cons p b cs => (fv b).filter (· ∉ p.names) ++ fvc cs
end

def dedupAux : List String → List String → List String
  | _, [] => []
  | seen, x :: xs => if x ∈ seen then dedupAux seen xs else x :: dedupAux (x :: seen) xs

/-- Set-from-list with first-occurrence order (JS `new Set(list)`). -/
def dedup (l : List String) : List String := dedupAux [] l

end Lumo
