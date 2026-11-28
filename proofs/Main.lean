import Lean.Data.Json
import Lumo.Lower
import Lumo.Print
open Lean Lumo

partial def toPat' (j : Json) : Except String Pat := do
  match ← j.getObjValAs? String "k" with
  | "tag" => return .tag (← j.getObjValAs? String "t")
  | "cap" => return .cap (← j.getObjValAs? String "x")
  | "tup" => do
      let ps ← j.getObjValAs? (Array Json) "ps"
      let ps ← ps.toList.mapM toPat'
      return .tup ps
  | k => throw s!"pattern kind {k}"

mutual
partial def toExpr (j : Json) : Except String Expr := do
  match ← j.getObjValAs? String "k" with
  | "var" => return .var (← j.getObjValAs? String "x")
  | "tag" => return .tag (← j.getObjValAs? String "t")
  | "tuple" => return .tuple (← toExprs (← j.getObjValAs? (Array Json) "es").toList)
  | "let" => return .letE (← j.getObjValAs? String "x") (← toExpr (← j.getObjVal? "v")) (← toExpr (← j.getObjVal? "b"))
  | "match" => return .matchE (← toExpr (← j.getObjVal? "v")) (← toCases (← j.getObjValAs? (Array Json) "cs").toList)
  | "fn" => return .fn (← j.getObjValAs? (List String) "ps") (← toExpr (← j.getObjVal? "b"))
  | "call" => return .call (← toExpr (← j.getObjVal? "f")) (← toExprs (← j.getObjValAs? (Array Json) "as").toList)
  | "thunk" => return .thunk (← toExpr (← j.getObjVal? "b"))
  | "force" => return .force (← toExpr (← j.getObjVal? "e"))
  | "return" => return .ret (← toExpr (← j.getObjVal? "e"))
  | k => throw s!"expression kind {k}"
partial def toExprs : List Json → Except String Exprs
  | [] => return .nil
  | j :: js => return .cons (← toExpr j) (← toExprs js)
partial def toCases : List Json → Except String Cases
  | [] => return .nil
  | j :: js => return .cons (← toPat' (← j.getObjVal? "p")) (← toExpr (← j.getObjVal? "b")) (← toCases js)
end

def lowerFile (path : String) : IO String := do
  let j ← IO.ofExcept (Json.parse (← IO.FS.readFile path))
  let decls ← IO.ofExcept (j.getArr?)
  let mut out := ""
  for d in decls do
    let name ← IO.ofExcept (d.getObjValAs? String "name")
    let params ← IO.ofExcept (d.getObjValAs? (List String) "params")
    let body ← IO.ofExcept (d.getObjVal? "body" >>= toExpr)
    let (ps, e) := lowerDecl params body
    out := out ++ s!"fn {name}({sep ps}) := {e.show}\n"
  return out

def main (args : List String) : IO UInt32 := do
  for path in args do
    IO.print (← lowerFile path)
  return 0
