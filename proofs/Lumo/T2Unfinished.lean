import Lumo.Proof
/-!
# T2 — UNFINISHED: statements only, nothing here is proved.

A reference-counting big-step semantics for the closure-free core (with first-order calls to
top-level functions), a refcount-free reference semantics, and the three T2 properties stated as
\`Prop\`s: no use-after-free, result equality, no leaks. No theorem in this file is claimed; the
properties are \`def\`s, so the file holds no proof placeholders.
-/
namespace Lumo.T2

inductive Payload where
  | tag (t : String)
  | tup (ls : List Nat)

structure Cell where
  rc : Nat
  v : Payload

structure Heap where
  cells : Nat → Option Cell
  next : Nat

def Heap.empty : Heap := ⟨fun _ => none, 0⟩

def Heap.alloc (h : Heap) (v : Payload) : Nat × Heap :=
  (h.next, { cells := fun l => if l = h.next then some ⟨1, v⟩ else h.cells l, next := h.next + 1 })

def Heap.set (h : Heap) (l : Nat) (c : Option Cell) : Heap :=
  { h with cells := fun l' => if l' = l then c else h.cells l' }

/-- \`uaf\`: a freed or never-allocated cell was read; \`stuck\`: fuel, unbound name, no matching
case, or a construct outside the fragment. -/
inductive Res (α : Type) where
  | ok (a : α)
  | uaf
  | stuck

def Res.bind' {α β : Type} : Res α → (α → Res β) → Res β
  | .ok a, f => f a
  | .uaf, _ => .uaf
  | .stuck, _ => .stuck

instance : Monad Res where
  pure := .ok
  bind := Res.bind'

def get (h : Heap) (l : Nat) : Res Cell :=
  match h.cells l with
  | some c => if c.rc > 0 then .ok c else .uaf
  | none => .uaf

def incref (h : Heap) (l : Nat) : Res Heap := do
  let c ← get h l
  pure (h.set l (some { c with rc := c.rc + 1 }))

def decref : Nat → Heap → Nat → Res Heap
  | 0, _, _ => .stuck
  | n + 1, h, l => do
    let c ← get h l
    if c.rc = 1 then
      let h := h.set l none
      match c.v with
      | .tag _ => pure h
      | .tup ls => ls.foldlM (fun h l' => decref n h l') h
    else pure (h.set l (some { c with rc := c.rc - 1 }))

def matchPat : Nat → Heap → Pat → Nat → Res (Option (List (String × Nat)))
  | 0, _, _, _ => .stuck
  | _ + 1, _, .cap x, l => pure (some [(x, l)])
  | _ + 1, h, .tag t, l => do
    let c ← get h l
    match c.v with
    | .tag t' => pure (if t = t' then some [] else none)
    | _ => pure none
  | n + 1, h, .tup ps, l => do
    let c ← get h l
    match c.v with
    | .tup ls =>
      if ps.length = ls.length then
        (ps.zip ls).foldlM (fun acc pl => match acc with
          | none => pure none
          | some bs => do
            let r ← matchPat n h pl.1 pl.2
            pure (r.map (bs ++ ·))) (some [])
      else pure none
    | _ => pure none

abbrev Env := List (String × Nat)
/-- Top-level functions: name, parameters, body. -/
abbrev Prog := List (String × List String × Expr)

def lookup (env : Env) (x : String) : Res Nat :=
  match env.lookup x with
  | some l => .ok l
  | none => .stuck

mutual
/-- Refcounted evaluation of LTIR. A variable moves its reference; \`dup\` increments; \`drop\` and
\`let _\` decrement; a match increments each capture then decrements the scrutinee. -/
def eval : Nat → Prog → Env → Heap → Expr → Res (Nat × Heap)
  | 0, _, _, _, _ => .stuck
  | n + 1, P, env, h, e =>
    match e with
    | .var x => do let l ← lookup env x; let _ ← get h l; pure (l, h)
    | .tag t => pure (h.alloc (.tag t))
    | .tuple es => do let (ls, h) ← evals n P env h es; pure (h.alloc (.tup ls))
    | .letE x v b => do
      let (l, h) ← eval n P env h v
      if x = "_" then do let h ← decref n h l; eval n P env h b
      else eval n P ((x, l) :: env) h b
    | .matchE v cs => do
      let (l, h) ← eval n P env h v
      evalCases n P env h l cs
    | .call (.var f) as => do
      let (ls, h) ← evals n P env h as
      match P.lookup f with
      | some (ps, body) => if ps.length = ls.length then eval n P (ps.zip ls) h body else .stuck
      | none => .stuck
    | .ret e => eval n P env h e
    | .dup x => do let l ← lookup env x; let h ← incref h l; pure (l, h)
    | .drop x => do let l ← lookup env x; let h ← decref n h l; pure (h.alloc (.tag "()"))
    | _ => .stuck
def evals : Nat → Prog → Env → Heap → Exprs → Res (List Nat × Heap)
  | 0, _, _, _, _ => .stuck
  | _ + 1, _, _, h, .nil => pure ([], h)
  | n + 1, P, env, h, .cons e es => do
    let (l, h) ← eval n P env h e
    let (ls, h) ← evals n P env h es
    pure (l :: ls, h)
def evalCases : Nat → Prog → Env → Heap → Nat → Cases → Res (Nat × Heap)
  | 0, _, _, _, _, _ => .stuck
  | _ + 1, _, _, _, _, .nil => .stuck
  | n + 1, P, env, h, l, .cons p b cs => do
    match ← matchPat n h p l with
    | none => evalCases n P env h l cs
    | some bs =>
      let bs := bs.filter (·.1 ≠ "_")
      let h ← bs.foldlM (fun h b => incref h b.2) h
      let h ← decref n h l
      eval n P (bs ++ env) h b
end

/-! ## Reference semantics (LMIR, no refcounts) -/

inductive V where
  | tag (t : String)
  | tup (vs : List V)

def vmatch : Nat → Pat → V → Option (List (String × V))
  | 0, _, _ => none
  | _ + 1, .cap x, v => some [(x, v)]
  | _ + 1, .tag t, .tag t' => if t = t' then some [] else none
  | n + 1, .tup ps, .tup vs =>
    if ps.length = vs.length then
      (ps.zip vs).foldlM (fun bs pv => (vmatch n pv.1 pv.2).map (bs ++ ·)) []
    else none
  | _ + 1, _, _ => none

mutual
def peval : Nat → Prog → List (String × V) → Expr → Option V
  | 0, _, _, _ => none
  | n + 1, P, env, e =>
    match e with
    | .var x => env.lookup x
    | .tag t => some (.tag t)
    | .tuple es => (pevals n P env es).map V.tup
    | .letE x v b => do let a ← peval n P env v; peval n P ((x, a) :: env) b
    | .matchE v cs => do let a ← peval n P env v; pevalCases n P env a cs
    | .call (.var f) as => do
      let vs ← pevals n P env as
      let (ps, body) ← P.lookup f
      if ps.length = vs.length then peval n P (ps.zip vs) body else none
    | .ret e => peval n P env e
    | _ => none
def pevals : Nat → Prog → List (String × V) → Exprs → Option (List V)
  | 0, _, _, _ => none
  | _ + 1, _, _, .nil => some []
  | n + 1, P, env, .cons e es => do
    let v ← peval n P env e
    let vs ← pevals n P env es
    pure (v :: vs)
def pevalCases : Nat → Prog → List (String × V) → V → Cases → Option V
  | 0, _, _, _, _ => none
  | _ + 1, _, _, _, .nil => none
  | n + 1, P, env, a, .cons p b cs =>
    match vmatch n p a with
    | none => pevalCases n P env a cs
    | some bs => peval n P (bs ++ env) b
end

def readback : Nat → Heap → Nat → Option V
  | 0, _, _ => none
  | n + 1, h, l => do
    let c ← h.cells l
    match c.v with
    | .tag t => some (.tag t)
    | .tup ls => (ls.mapM (readback n h)).map V.tup

inductive Reach (h : Heap) : Nat → Nat → Prop where
  | refl (l : Nat) : Reach h l l
  | step (r l c : Nat) (ls : List Nat) : Reach h r l → (∃ k, h.cells l = some ⟨k, .tup ls⟩) →
      c ∈ ls → Reach h r c

/-! ## The program after lowering, and the three T2 properties (UNPROVED) -/

/-- Input: an alpha-renamed (SSA) closure-free program. -/
def lowered (P : Prog) : Prog := P.map fun d => (d.1, d.2.1, insert d.2.1 d.2.2)

def WellFormed (P : Prog) : Prop :=
  ∀ d ∈ P, (∀ z ∈ d.2.1, z ≠ "_" ∧ NotD z) ∧ WS (P.map (·.1)) d.2.1 d.2.2

/-- T2a (unproved): running a nullary function of a well-formed program never touches a freed cell. -/
def NoUseAfterFree : Prop :=
  ∀ (P : Prog) (f : String) (body : Expr) (n : Nat), WellFormed P → P.lookup f = some ([], body) →
    eval n (lowered P) [] Heap.empty (insert [] body) ≠ .uaf

/-- T2b (unproved): the refcounted result reads back to the reference result. -/
def ResultEq : Prop :=
  ∀ (P : Prog) (f : String) (body : Expr) (n m : Nat) (l : Nat) (h : Heap) (v : V),
    WellFormed P → P.lookup f = some ([], body) →
    eval n (lowered P) [] Heap.empty (insert [] body) = .ok (l, h) →
    peval m P [] body = some v → ∃ k, readback k h l = some v

/-- T2c (unproved): after the run, the live cells are exactly those reachable from the result. -/
def NoLeak : Prop :=
  ∀ (P : Prog) (f : String) (body : Expr) (n : Nat) (l : Nat) (h : Heap),
    WellFormed P → P.lookup f = some ([], body) →
    eval n (lowered P) [] Heap.empty (insert [] body) = .ok (l, h) →
    ∀ l', (h.cells l').isSome → Reach h l l'

end Lumo.T2
