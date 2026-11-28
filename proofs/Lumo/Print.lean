import Lumo.Syntax
namespace Lumo

def sep (xs : List String) : String := ", ".intercalate xs

mutual
def Pat.show : Pat → String
  | .tag t => "`" ++ t ++ "`"
  | .cap x => x
  | .tup ps => "(" ++ sep (Pat.showL ps) ++ ")"
def Pat.showL : List Pat → List String
  | [] => []
  | p :: ps => p.show :: Pat.showL ps
end

mutual
def Expr.show : Expr → String
  | .var x => x
  | .tag t => "`" ++ t ++ "`"
  | .tuple es => "(" ++ sep (Exprs.show es) ++ ")"
  | .letE x v b => "let " ++ x ++ " = " ++ v.show ++ " in " ++ b.show
  | .matchE v cs => "match " ++ v.show ++ " { " ++ " | ".intercalate (Cases.show cs) ++ " }"
  | .fn ps b => "fn(" ++ sep ps ++ ") => " ++ b.show
  | .call f as => f.show ++ "(" ++ sep (Exprs.show as) ++ ")"
  | .thunk b => "thunk { " ++ b.show ++ " }"
  | .force e => "force " ++ e.show
  | .ret e => "return " ++ e.show
  | .dup x => "dup " ++ x
  | .drop x => "drop " ++ x
def Exprs.show : Exprs → List String
  | .nil => []
  | .cons e es => e.show :: Exprs.show es
def Cases.show : Cases → List String
  | .nil => []
  | .cons p b cs => (p.show ++ " => " ++ b.show) :: Cases.show cs
end

end Lumo
