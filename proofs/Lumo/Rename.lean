import Lumo.Syntax
/-! Mirror of `renumberValues` in bootstrap/src/scope/renumber.ts: every local binder becomes `%level`. Executable; not proved. -/
namespace Lumo

abbrev Names := List (String × String)

def Names.get (m : Names) (x : String) : String :=
  match m.find? (·.1 == x) with
  | some (_, y) => y
  | none => x

def lvl (k : Nat) : String := "%" ++ toString k

-- Returns renamed pattern, extended map, next level.
mutual
def renamePat (m : Names) (k : Nat) : Pat → Pat × Names × Nat
  | .tag t => (.tag t, m, k)
  | .cap x => if x = "_" then (.cap x, m, k) else (.cap (lvl k), (x, lvl k) :: m, k + 1)
  | .tup ps => let r := renamePatL m k ps; (.tup r.1, r.2.1, r.2.2)
def renamePatL (m : Names) (k : Nat) : List Pat → List Pat × Names × Nat
  | [] => ([], m, k)
  | p :: ps =>
    let r := renamePat m k p
    let rs := renamePatL r.2.1 r.2.2 ps
    (r.1 :: rs.1, rs.2.1, rs.2.2)
end

def renameParams (m : Names) (k : Nat) : List String → List String × Names × Nat
  | [] => ([], m, k)
  | p :: ps =>
    if p = "_" then let r := renameParams m k ps; (p :: r.1, r.2.1, r.2.2)
    else let r := renameParams ((p, lvl k) :: m) (k + 1) ps; (lvl k :: r.1, r.2.1, r.2.2)

mutual
def rename (m : Names) (k : Nat) : Expr → Expr
  | .var x => .var (m.get x)
  | .tag t => .tag t
  | .tuple es => .tuple (renames m k es)
  | .letE x v b =>
    if x = "_" then .letE x (rename m k v) (rename m k b)
    else .letE (lvl k) (rename m k v) (rename ((x, lvl k) :: m) (k + 1) b)
  | .matchE v cs => .matchE (rename m k v) (renameCs m k cs)
  | .fn ps b => let r := renameParams m k ps; .fn r.1 (rename r.2.1 r.2.2 b)
  | .call f as => .call (rename m k f) (renames m k as)
  | .thunk b => .thunk (rename m k b)
  | .force e => .force (rename m k e)
  | .ret e => .ret (rename m k e)
  | .dup x => .dup (m.get x)
  | .drop x => .drop (m.get x)
def renames (m : Names) (k : Nat) : Exprs → Exprs
  | .nil => .nil
  | .cons e es => .cons (rename m k e) (renames m k es)
def renameCs (m : Names) (k : Nat) : Cases → Cases
  | .nil => .nil
  | .cons p b cs => let r := renamePat m k p; .cons r.1 (rename r.2.1 r.2.2 b) (renameCs m k cs)
end

end Lumo
