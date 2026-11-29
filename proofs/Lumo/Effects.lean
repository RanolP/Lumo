/-! Capability resolution as one rule: resolve the written instance in the
static scope to an evidence name. Core carries no types, so monomorphisation
cannot change which handler a perform reaches. -/
namespace Lumo.Effects

inductive Ty where
  | var (n : String)
  | con (n : String) (args : List Ty)

mutual
def Ty.decEq : (a b : Ty) → Decidable (a = b)
  | .var a, .var b =>
    if h : a = b then isTrue (by subst h; rfl) else isFalse (by intro e; cases e; exact h rfl)
  | .con n as, .con m bs =>
    if h : n = m then
      match Ty.decEqL as bs with
      | isTrue h2 => isTrue (by subst h; subst h2; rfl)
      | isFalse h2 => isFalse (by intro e; cases e; exact h2 rfl)
    else isFalse (by intro e; cases e; exact h rfl)
  | .var _, .con _ _ => isFalse (by intro e; cases e)
  | .con _ _, .var _ => isFalse (by intro e; cases e)
def Ty.decEqL : (a b : List Ty) → Decidable (a = b)
  | [], [] => isTrue rfl
  | [], _ :: _ => isFalse (by intro e; cases e)
  | _ :: _, [] => isFalse (by intro e; cases e)
  | x :: xs, y :: ys =>
    match Ty.decEq x y with
    | isTrue h1 =>
      match Ty.decEqL xs ys with
      | isTrue h2 => isTrue (by subst h1; subst h2; rfl)
      | isFalse h2 => isFalse (by intro e; cases e; exact h2 rfl)
    | isFalse h1 => isFalse (by intro e; cases e; exact h1 rfl)
end
instance : DecidableEq Ty := Ty.decEq

mutual
def Ty.subst (σ : String → Option Ty) : Ty → Ty
  | .var n => (σ n).getD (.var n)
  | .con n as => .con n (Ty.substL σ as)
def Ty.substL (σ : String → Option Ty) : List Ty → List Ty
  | [] => []
  | t :: ts => t.subst σ :: Ty.substL σ ts
end

structure Inst where
  cap : String
  args : List Ty
  deriving DecidableEq

def Inst.subst (σ : String → Option Ty) (i : Inst) : Inst := ⟨i.cap, Ty.substL σ i.args⟩

/-- Assoc-list substitution (type parameters ↦ type arguments). -/
def sig (σ : List (String × Ty)) : String → Option Ty := fun x => σ.lookup x

/-! Surface -/
mutual
inductive Expr where
  | unit
  | tag (t : String)
  | var (x : String)
  /-- `given` is the explicit `{Cap: var}` list for the op's unnamed requirements (ltir.typ:61). -/
  | perform (i : Inst) (op : String) (arg : Expr) (passed : List (Inst × String) := [])
  | performN (x : String) (op : String) (arg : Expr) (passed : List (Inst × String) := [])
  /-- handler literal: a handler value providing several instances, by position -/
  | hlit (provs : Provs)
  | withH (provs : Provs) (names : List (Option String)) (body : Expr)
  /-- `forList` is the value's type as written at the with site (no checker in the model). -/
  | withV (e : Expr) (forList : List Inst) (names : List (Option String)) (body : Expr)
  /-- `given` passes capability variables for the callee's unnamed requirements, keyed by the full instance. -/
  | call (f : String) (tyArgs : List Ty) (arg : Expr) (passed : List (Inst × String) := [])
  | thunk (effs : List Inst) (body : Expr)
  /-- `effs` is the thunk type's effect set: the model has no type checker, so the force site states it. -/
  | force (effs : List Inst) (e : Expr)
inductive Handler where
  | nil
  | cons (op param : String) (body : Expr) (rest : Handler)
inductive Provs where
  | nil
  | cons (i : Inst) (h : Handler) (rest : Provs)
end

def Provs.insts : Provs → List Inst
  | .nil => []
  | .cons i _ r => i :: r.insts

def Provs.toList : Provs → List (Inst × Handler)
  | .nil => []
  | .cons i h r => (i, h) :: r.toList

def Expr.asCall : Expr → Option (String × List Ty)
  | .call f tys _ => some (f, tys)
  | _ => none

def Handler.find : Handler → String → Option (String × Expr)
  | .nil, _ => none
  | .cons o p b r, op => if o = op then some (p, b) else r.find op

structure CapDecl where
  tparams : List String
  ops : List (String × List Inst)   -- operation ↦ its own required effects

structure FnDecl where
  tparams : List String
  effs : List Inst
  param : String
  /-- declared for-list of a handler-returning fn, written in its tparams -/
  ret : Option (List Inst)
  body : Expr

structure Prog where
  caps : List (String × CapDecl)
  fns : List (String × FnDecl)
  /-- B': reject, where it is formed, a for-list / handler literal whose instances are unifiable. -/
  strict : Bool := false

/-! B': a conservative, substitution-free apartness check. Variables match anything (a sound
over-approximation of unifiability: repeated-variable constraints are ignored). -/
mutual
def Ty.mayU : Ty → Ty → Bool
  | .var _, _ => true
  | _, .var _ => true
  | .con n as, .con m bs => n == m && Ty.mayUL as bs
def Ty.mayUL : List Ty → List Ty → Bool
  | [], [] => true
  | a :: as, b :: bs => a.mayU b && Ty.mayUL as bs
  | _, _ => false
end

def Inst.mayU (i j : Inst) : Bool := i.cap == j.cap && Ty.mayUL i.args j.args

def bOk (is : List Inst) : Bool := decide (is.Pairwise (fun a b => Inst.mayU a b = false))

def chk (P : Prog) (is : List Inst) : Bool := !P.strict || bOk is

/-! Static scope and the one resolution function -/
abbrev Scope := List (Inst × String)   -- innermost first

def resolve (Γ : Scope) (i : Inst) : Option String :=
  (Γ.find? (fun p => decide (p.1 = i))).map (·.2)

/-- Every route that consumes effects (call, perform's op effects, force, ...) goes through this. -/
def demand (Γ : Scope) (is : List Inst) : Option (List String) := is.mapM (resolve Γ)

/-- One requirement i with explicit arguments: a passed variable x is accepted only if it is a
capability variable of Γ bound at exactly the instance i; an unpassed requirement propagates implicitly. -/
def pick (Γ : Scope) (passed : List (Inst × String)) (i : Inst) : Option String :=
  match passed.find? (fun p => decide (p.1 = i)) with
  | none => resolve Γ i
  | some (_, x) => if decide ((i, x) ∈ Γ) then some x else none

/-- `demand` with explicit capability arguments. A passed entry whose instance is not demanded, or two entries for one instance, is an error. -/
def demandG (Γ : Scope) (passed : List (Inst × String)) (is : List Inst) : Option (List String) :=
  if passed.all (fun p => decide (p.1 ∈ is)) && decide ((passed.map (·.1)).Nodup) then
    is.mapM (pick Γ passed) else none

/-! Core: no types -/
mutual
inductive Core where
  | unit
  | tag (t : String)
  | var (x : String)
  | performE (ev : String) (op : String) (opEvs : List String) (arg : Core)
  | hlitE (parts : CProvs)
  | withE (parts : CProvs) (evs : List String) (body : Core)
  | withVE (e : Core) (evs : List String) (body : Core)
  | callE (f : String) (evs : List String) (arg : Core)
  | thunkE (params : List String) (body : Core)
  | forceE (evs : List String) (e : Core)
inductive CHandler where
  | nil
  | cons (op param : String) (opEvParams : List String) (body : Core) (rest : CHandler)
inductive CProvs where
  | nil
  | cons (h : CHandler) (rest : CProvs)
end

def CProvs.toList : CProvs → List CHandler
  | .nil => []
  | .cons h r => h :: r.toList

structure CFn where
  evParams : List String
  param : String
  body : Core
abbrev CProg := List (String × CFn)

/-! Elaboration -/
def names (pre : String) (base k : Nat) : List String :=
  (List.range k).map (fun j => pre ++ toString (base + j))

/-- Evidence names of a with-block: the given name, else w<|Γ|+j>. -/
def evNames (len : Nat) (ns : List (Option String)) (n : Nat) : List String :=
  (List.range n).map (fun j => (ns.getD j none).getD ("w" ++ toString (len + j)))

def opEffs (P : Prog) (i : Inst) (op : String) : Option (List Inst) := do
  let cd ← P.caps.lookup i.cap
  let es ← cd.ops.lookup op
  if cd.tparams.length = i.args.length then
    some (es.map (Inst.subst (sig (cd.tparams.zip i.args))))
  else none

/-- perform on instance i reached through evidence ev: the op's effects are demanded like a call's. -/
def perf (P : Prog) (Γ : Scope) (passed : List (Inst × String)) (i : Inst) (ev op : String) (a : Core) : Option Core := do
  let oe ← opEffs P i op
  let evs ← demandG Γ passed oe
  some (.performE ev op evs a)

mutual
def elabE (P : Prog) (Γ : Scope) : Expr → Option Core
  | .unit => some .unit
  | .tag t => some (.tag t)
  | .var x => some (.var x)
  | .perform i op a g => do
      let a' ← elabE P Γ a
      let ev ← resolve Γ i
      perf P Γ g i ev op a'
  | .performN x op a g => do
      let a' ← elabE P Γ a
      let (i, _) ← Γ.find? (fun p => p.2 == x)
      perf P Γ g i x op a'
  | .hlit ps =>
      if chk P ps.insts then do
        let ps' ← elabP P Γ ps
        some (.hlitE ps')
      else none
  | .withH ps ns b =>
      if chk P ps.insts then do
        let ps' ← elabP P Γ ps
        let evs := evNames Γ.length ns ps.insts.length
        let b' ← elabE P (ps.insts.zip evs ++ Γ) b
        some (.withE ps' evs b')
      else none
  | .withV e fl ns b => do
      let (f, tys) ← e.asCall
      let fd ← P.fns.lookup f
      let dl ← fd.ret
      if fd.tparams.length = tys.length ∧ fl = dl.map (Inst.subst (sig (fd.tparams.zip tys)))
          ∧ chk P fl = true then
        let e' ← elabE P Γ e
        let evs := evNames Γ.length ns fl.length
        let b' ← elabE P (fl.zip evs ++ Γ) b
        some (.withVE e' evs b')
      else none
  | .call f tys a g => do
      let fd ← P.fns.lookup f
      if fd.tparams.length = tys.length then
        let evs ← demandG Γ g (fd.effs.map (Inst.subst (sig (fd.tparams.zip tys))))
        let a' ← elabE P Γ a
        some (.callE f evs a')
      else none
  | .thunk effs b => do
      let ps := names "t" 0 effs.length
      let b' ← elabE P (effs.zip ps) b
      some (.thunkE ps b')
  | .force effs e => do
      let evs ← demand Γ effs
      let e' ← elabE P Γ e
      some (.forceE evs e')
/-- Clause bodies: with-site scope, extended by the op's own effects (which shadow). -/
def elabH (P : Prog) (Γ : Scope) (i : Inst) : Handler → Option CHandler
  | .nil => some .nil
  | .cons op p b r => do
      let oe ← opEffs P i op
      let ns := names "o" Γ.length oe.length
      let b' ← elabE P (oe.zip ns ++ Γ) b
      let r' ← elabH P Γ i r
      some (.cons op p ns b' r')
def elabP (P : Prog) (Γ : Scope) : Provs → Option CProvs
  | .nil => some .nil
  | .cons i h r => do
      let h' ← elabH P Γ i h
      let r' ← elabP P Γ r
      some (.cons h' r')
end

def elabFns (P : Prog) : Option CProg :=
  P.fns.mapM fun (f, fd) => do
    let ns := names "e" 0 fd.effs.length
    let b ← elabE P (fd.effs.zip ns) fd.body
    match fd.ret, fd.body with
    | none, _ => some (f, ⟨ns, fd.param, b⟩)
    | some dl, .hlit ps => if ps.insts = dl ∧ chk P dl = true then some (f, ⟨ns, fd.param, b⟩) else none
    | some _, _ => none

/-! Monomorphisation: substitutes types; Core has none, so it only rebuilds. -/
mutual
def mono (σ : String → Option Ty) : Core → Core
  | .unit => .unit
  | .tag t => .tag t
  | .var x => .var x
  | .performE ev op oe a => .performE ev op oe (mono σ a)
  | .hlitE ps => .hlitE (monoP σ ps)
  | .withE ps evs b => .withE (monoP σ ps) evs (mono σ b)
  | .withVE e evs b => .withVE (mono σ e) evs (mono σ b)
  | .callE f evs a => .callE f evs (mono σ a)
  | .thunkE ps b => .thunkE ps (mono σ b)
  | .forceE evs e => .forceE evs (mono σ e)
def monoH (σ : String → Option Ty) : CHandler → CHandler
  | .nil => .nil
  | .cons op p ns b r => .cons op p ns (mono σ b) (monoH σ r)
def monoP (σ : String → Option Ty) : CProvs → CProvs
  | .nil => .nil
  | .cons h r => .cons (monoH σ h) (monoP σ r)
end

/-! Evaluation of Core: only evidence names at runtime; tail-resumptive handlers. -/
mutual
inductive Val where
  | unit
  | tag (t : String)
  | clo (params : List String) (body : Core) (venv : List (String × Val))
  /-- handler value: one closure per position -/
  | hv (parts : List Hnd)
inductive Hnd where
  | mk (h : CHandler) (venv : List (String × Val)) (eenv : List (String × Hnd))
end

def Hnd.h : Hnd → CHandler | .mk h _ _ => h
def Hnd.venv : Hnd → List (String × Val) | .mk _ v _ => v
def Hnd.eenv : Hnd → List (String × Hnd) | .mk _ _ e => e

def CHandler.find : CHandler → String → Option (String × List String × Core)
  | .nil, _ => none
  | .cons o p ns b r, op => if o = op then some (p, ns, b) else r.find op

def eval (P : CProg) : Nat → List (String × Val) → List (String × Hnd) → Core → Option Val
  | 0, _, _, _ => none
  | n + 1, ve, ee, c =>
    match c with
    | .unit => some .unit
    | .tag t => some (.tag t)
    | .var x => ve.lookup x
    | .performE ev op oevs a => do
        let v ← eval P n ve ee a
        let h ← ee.lookup ev
        let (p, ns, b) ← h.h.find op
        let hs ← oevs.mapM (fun e => ee.lookup e)
        eval P n ((p, v) :: h.venv) (ns.zip hs ++ h.eenv) b
    | .hlitE ps => some (.hv (ps.toList.map fun h => Hnd.mk h ve ee))
    | .withE ps evs b => eval P n ve (evs.zip (ps.toList.map fun h => Hnd.mk h ve ee) ++ ee) b
    | .withVE e evs b => do
        match ← eval P n ve ee e with
        | .hv hs => if hs.length = evs.length then eval P n ve (evs.zip hs ++ ee) b else none
        | _ => none
    | .callE f evs a => do
        let fn ← P.lookup f
        let v ← eval P n ve ee a
        let hs ← evs.mapM (fun e => ee.lookup e)
        eval P n [(fn.param, v)] (fn.evParams.zip hs) fn.body
    | .thunkE ps b => some (.clo ps b ve)
    | .forceE evs e => do
        match ← eval P n ve ee e with
        | .clo ps b cve =>
            let hs ← evs.mapM (fun e => ee.lookup e)
            eval P n cve (ps.zip hs) b
        | _ => none

def run (P : Prog) (e : Expr) : Option Val := do
  let cp ← elabFns P
  let c ← elabE P [] e
  eval cp 100 [] [] c

/-! The old design: handlers looked up at runtime by the substituted instance key. -/
structure KH where
  h : Handler
  venv : List (String × Val)
  σ : List (String × Ty)
  hs : List (Inst × KH)

def evalKey (P : Prog) : Nat → List (String × Ty) → List (String × Val) → List (Inst × KH) → Expr → Option Val
  | 0, _, _, _, _ => none
  | n + 1, σ, ve, hs, e =>
    match e with
    | .unit => some .unit
    | .tag t => some (.tag t)
    | .var x => ve.lookup x
    | .perform i op a _ => do
        let v ← evalKey P n σ ve hs a
        let kh ← (hs.find? (fun p => decide (p.1 = i.subst (sig σ)))).map (·.2)
        let (p, b) ← kh.h.find op
        evalKey P n kh.σ ((p, v) :: kh.venv) kh.hs b
    | .withH ps _ b =>
        evalKey P n σ ve (ps.toList.map (fun (i, h) => (i.subst (sig σ), ⟨h, ve, σ, hs⟩)) ++ hs) b
    | .call f tys a _ => do
        let fd ← P.fns.lookup f
        let v ← evalKey P n σ ve hs a
        evalKey P n (fd.tparams.zip (tys.map (Ty.subst (sig σ)))) [(fd.param, v)] hs fd.body
    | _ => none   -- performN / thunk / force / hlit / withV are outside the fragment the old design is run on

def runKey (P : Prog) (e : Expr) : Option Val := evalKey P 100 [] [] [] e

/-! ## Theorems -/

-- T1: Core has no types, so monomorphisation is the identity.
mutual
theorem mono_id (σ : String → Option Ty) : ∀ c : Core, mono σ c = c
  | .unit => rfl
  | .tag _ => rfl
  | .var _ => rfl
  | .performE _ _ _ a => by simp [mono, mono_id σ a]
  | .hlitE ps => by simp [mono, monoP_id σ ps]
  | .withE ps _ b => by simp [mono, monoP_id σ ps, mono_id σ b]
  | .withVE e _ b => by simp [mono, mono_id σ e, mono_id σ b]
  | .callE _ _ a => by simp [mono, mono_id σ a]
  | .thunkE _ b => by simp [mono, mono_id σ b]
  | .forceE _ e => by simp [mono, mono_id σ e]
theorem monoH_id (σ : String → Option Ty) : ∀ h : CHandler, monoH σ h = h
  | .nil => rfl
  | .cons _ _ _ b r => by simp [monoH, mono_id σ b, monoH_id σ r]
theorem monoP_id (σ : String → Option Ty) : ∀ ps : CProvs, monoP σ ps = ps
  | .nil => rfl
  | .cons h r => by simp [monoP, monoH_id σ h, monoP_id σ r]
end

/-- T2: resolution returns the evidence of an entry whose written instance is syntactically i. -/
theorem resolve_sound {Γ : Scope} {i : Inst} {ev : String}
    (h : resolve Γ i = some ev) : (i, ev) ∈ Γ := by
  unfold resolve at h
  cases hf : Γ.find? (fun p => decide (p.1 = i)) with
  | none => simp [hf] at h
  | some p =>
    simp [hf] at h
    have h1 := List.find?_some hf
    have h2 := List.mem_of_find?_eq_some hf
    simp at h1
    obtain ⟨a, b⟩ := p
    simp at h1 h
    subst h1; subst h
    exact h2

/-- T2 corollary: whatever instantiation σ is applied, the entry found has the same instance as i. -/
theorem resolve_subst {Γ : Scope} {i : Inst} {ev : String}
    (h : resolve Γ i = some ev) (σ : String → Option Ty) :
    ∃ i', (i', ev) ∈ Γ ∧ i'.subst σ = i.subst σ :=
  ⟨i, resolve_sound h, rfl⟩

/-! ### T3 -/
def raiseS : Inst := ⟨"Raise", [.con "String" []]⟩
def raiseE : Inst := ⟨"Raise", [.var "E"]⟩
def raiseCap : CapDecl := ⟨["E"], [("raise", [])]⟩
def clauseTag (t : String) : Handler := .cons "raise" "p" (.tag t) .nil

def t3 : Prog where
  caps := [("Raise", raiseCap)]
  fns := [("g", ⟨["E"], [raiseS], "x", none,
           .withH (.cons raiseE (clauseTag "local") .nil) [] (.perform raiseS "raise" .unit)⟩)]

def t3main : Expr :=
  .withH (.cons raiseS (clauseTag "outer") .nil) [] (.call "g" [.con "String" []] .unit)

/-- T3: static evidence reaches the outer handler; the key-lookup design reaches the local one. -/
theorem static_vs_key :
    (run t3 t3main).map (fun v => match v with | .tag t => t | _ => "?") = some "outer" ∧
    (runKey t3 t3main).map (fun v => match v with | .tag t => t | _ => "?") = some "local" := by
  constructor <;> rfl

/-! ### T4 -/
def t4 : Prog where
  caps := [("Raise", raiseCap)]
  fns := [("h", ⟨["E", "F"], [raiseE, ⟨"Raise", [.var "F"]⟩], "x", none,
          .perform ⟨"Raise", [.var "F"]⟩ "raise" (.perform raiseE "raise" .unit)⟩)]

def t4main : Expr :=
  .withH (.cons raiseS (clauseTag "r") .nil) [] (.call "h" [.con "String" [], .con "String" []] .unit)

/-- T4: the call demands Raise[String] twice; both resolve to the same evidence, and the program runs. -/
theorem no_ambiguity_needed :
    demand [(raiseS, "w0")] [raiseS, raiseS] = some ["w0", "w0"] ∧
    (run t4 t4main).map (fun v => match v with | .tag t => t | _ => "?") = some "r" := by
  constructor <;> rfl

/-! ## B': static rejection of unifiable for-lists -/

mutual
theorem mayU_of_eq (σ : String → Option Ty) : ∀ a b : Ty, a.subst σ = b.subst σ → a.mayU b = true
  | .var _, _, _ => by simp [Ty.mayU]
  | .con _ _, .var _, _ => by simp [Ty.mayU]
  | .con n as, .con m bs, h => by
    simp only [Ty.subst, Ty.con.injEq] at h
    simp [Ty.mayU, h.1, mayUL_of_eq σ as bs h.2]
theorem mayUL_of_eq (σ : String → Option Ty) : ∀ as bs : List Ty, Ty.substL σ as = Ty.substL σ bs → Ty.mayUL as bs = true
  | [], [], _ => rfl
  | [], _ :: _, h => by simp [Ty.substL] at h
  | _ :: _, [], h => by simp [Ty.substL] at h
  | a :: as, b :: bs, h => by
    simp only [Ty.substL, List.cons.injEq] at h
    simp [Ty.mayUL, mayU_of_eq σ a b h.1, mayUL_of_eq σ as bs h.2]
end

/-- B' theorem: a for-list that passes the static check stays duplicate-free under every σ. -/
theorem bOk_subst {is : List Inst} (h : bOk is = true) (σ : String → Option Ty) :
    (is.map (Inst.subst σ)).Nodup := by
  unfold bOk at h
  have hp := of_decide_eq_true h
  refine List.Pairwise.map _ ?_ hp
  intro a b hab heq
  have hc : a.cap = b.cap := by simpa [Inst.subst] using congrArg Inst.cap heq
  have ha : Ty.substL σ a.args = Ty.substL σ b.args := by
    simpa [Inst.subst] using congrArg Inst.args heq
  have := mayUL_of_eq σ _ _ ha
  simp [Inst.mayU, hc, this] at hab

/-- B' enforced by elaboration: an accepted withV in a strict program has a duplicate-free for-list under every σ. -/
theorem withV_strict {P : Prog} {Γ : Scope} {e : Expr} {fl : List Inst} {ns : List (Option String)}
    {b : Expr} {c : Core} (hs : P.strict = true)
    (h : elabE P Γ (.withV e fl ns b) = some c) (σ : String → Option Ty) :
    (fl.map (Inst.subst σ)).Nodup := by
  apply bOk_subst _ σ
  unfold elabE at h
  cases hc : e.asCall with
  | none => simp [hc] at h
  | some fb =>
    simp only [hc] at h
    cases hf : P.fns.lookup fb.1 with
    | none => simp [hf] at h
    | some fd =>
      cases hr : fd.ret with
      | none => simp [hf, hr] at h
      | some dl =>
        by_cases hcond : fd.tparams.length = fb.2.length ∧
            fl = dl.map (Inst.subst (sig (fd.tparams.zip fb.2))) ∧ chk P fl = true
        · have := hcond.2.2
          simpa [chk, hs] using this
        · simp [hf, hr, hcond] at h

/-! ### Examples: one program per candidate -/
def tagOf : Option Val → Option String
  | some (.tag t) => some t
  | _ => none

def raiseG : Inst := ⟨"Raise", [.var "G"]⟩
def raiseI : Inst := ⟨"Raise", [.con "Int" []]⟩
def raiseF : Inst := ⟨"Raise", [.var "F"]⟩

/-- mk[E] returns a handler for [Raise[E], Raise[String]]: position 0 tags "E", position 1 tags "S". -/
def mkDecl : FnDecl :=
  ⟨["E"], [], "x", some [raiseE, raiseS],
    .hlit (.cons raiseE (clauseTag "E") (.cons raiseS (clauseTag "S") .nil))⟩

def performS : Expr := .perform raiseS "raise" .unit

/-- g[G] uses mk[G]: written for-list [Raise[G], Raise[String]]. -/
def gDecl : FnDecl :=
  ⟨["G"], [], "x", none,
    .withV (.call "mk" [.var "G"] .unit) [raiseG, raiseS] [] performS⟩

def t5 (strict : Bool) : Prog where
  caps := [("Raise", raiseCap)]
  fns := [("mk", mkDecl), ("g", gDecl)]
  strict := strict

/-- direct use at E := String: the written for-list is [Raise[String], Raise[String]]. -/
def mainDirect : Expr :=
  .withV (.call "mk" [.con "String" []] .unit) [raiseS, raiseS] [] performS

/-- A (ordered, positional, first match wins): direct use reaches position 0; the generic g
reaches position 1 for every G, because its written for-list has Raise[G] in position 0. -/
theorem candidate_A_examples :
    tagOf (run (t5 false) mainDirect) = some "E" ∧
    tagOf (run (t5 false) (.call "g" [.con "String" []] .unit)) = some "S" ∧
    tagOf (run (t5 false) (.call "g" [.con "Int" []] .unit)) = some "S" := by
  refine ⟨rfl, rfl, rfl⟩

/-- B' : mk is rejected where its for-list is formed, so no program using it elaborates. -/
theorem candidate_Bstatic_examples :
    bOk [raiseE, raiseS] = false ∧ bOk [raiseE, raiseF] = false ∧ bOk [raiseS, raiseI] = true ∧
    run (t5 true) mainDirect = none := by
  refine ⟨rfl, rfl, rfl, rfl⟩

/-- Post-substitution B: the check on the written list [Raise[G], Raise[String]] passes in generic
code (g elaborates) and fails only at G := String, so every instantiation must be re-checked. -/
def bPost (σ : String → Option Ty) (is : List Inst) : Bool :=
  decide ((is.map (Inst.subst σ)).Nodup)

theorem candidate_Bpost_needs_instantiation_check :
    bPost (sig []) [raiseG, raiseS] = true ∧
    bPost (sig [("G", .con "String" [])]) [raiseG, raiseS] = false ∧
    bPost (sig [("G", .con "Int" [])]) [raiseG, raiseS] = true := by
  refine ⟨by decide, by decide, by decide⟩

/-! ## Layout stability for evidence-carrying value types -/

inductive Tok where
  | v (n : String)
  | c (n : String)
  deriving DecidableEq

def Tok.isCon : Tok → Bool
  | .c _ => true
  | .v _ => false

def Tok.spell : Tok → String
  | .v n => "0" ++ n
  | .c n => "1" ++ n

def Tok.lt (x y : Tok) : Bool := decide (x.spell < y.spell)

mutual
def Ty.toks : Ty → List Tok
  | .var n => [.v n]
  | .con n as => .c n :: Ty.toksL as
def Ty.toksL : List Ty → List Tok
  | [] => []
  | t :: ts => t.toks ++ Ty.toksL ts
end

/-- Preorder token spelling of an instance: cap token, then the args. -/
def Inst.toks (i : Inst) : List Tok := .c i.cap :: Ty.toksL i.args

def lexLt : List Tok → List Tok → Bool
  | [], [] => false
  | [], _ :: _ => true
  | _ :: _, [] => false
  | x :: r, y :: s => if x = y then lexLt r s else Tok.lt x y

def instLt (a b : Inst) : Bool := lexLt a.toks b.toks

def insertBy (lt : Inst → Inst → Bool) (a : Inst) : List Inst → List Inst
  | [] => [a]
  | b :: l => if lt a b then a :: b :: l else b :: insertBy lt a l

def sortBy (lt : Inst → Inst → Bool) : List Inst → List Inst
  | [] => []
  | a :: l => insertBy lt a (sortBy lt l)

/-- layout S: S sorted by token spelling. -/
def layout (S : List Inst) : List Inst := sortBy instLt S

/-- First differing token of two spellings is a constructor/cap token on both sides. -/
def ConDiff (a b : Inst) : Prop :=
  ∃ p x y ra rb, a.toks = p ++ x :: ra ∧ b.toks = p ++ y :: rb ∧ x ≠ y ∧
    x.isCon = true ∧ y.isCon = true

/-- WF S: any two entries (at distinct positions) first differ at constructor tokens. -/
def WF (S : List Inst) : Prop := S.Pairwise ConDiff

/-- WF1: at most one instance per cap. -/
def WF1 (S : List Inst) : Prop := S.Pairwise (fun a b => a.cap ≠ b.cap)

def Tok.sub (σ : String → Option Ty) : Tok → List Tok
  | .v n => match σ n with
    | some t => t.toks
    | none => [.v n]
  | .c n => [.c n]

theorem sub_con (σ : String → Option Ty) {x : Tok} (h : x.isCon = true) : Tok.sub σ x = [x] := by
  cases x with
  | v n => simp [Tok.isCon] at h
  | c n => rfl

mutual
theorem toks_subst (σ : String → Option Ty) : ∀ t : Ty, (t.subst σ).toks = t.toks.flatMap (Tok.sub σ)
  | .var n => by
    cases h : σ n <;> simp [Ty.subst, Ty.toks, Tok.sub, h]
  | .con n as => by simp [Ty.subst, Ty.toks, Tok.sub, toksL_subst σ as]
theorem toksL_subst (σ : String → Option Ty) : ∀ ts : List Ty,
    Ty.toksL (Ty.substL σ ts) = (Ty.toksL ts).flatMap (Tok.sub σ)
  | [] => rfl
  | t :: ts => by simp [Ty.substL, Ty.toksL, List.flatMap_append, toks_subst σ t, toksL_subst σ ts]
end

theorem inst_toks_subst (σ : String → Option Ty) (i : Inst) :
    (i.subst σ).toks = i.toks.flatMap (Tok.sub σ) := by
  simp [Inst.subst, Inst.toks, Tok.sub, toksL_subst]

theorem ConDiff_symm {a b : Inst} (h : ConDiff a b) : ConDiff b a := by
  obtain ⟨p, x, y, ra, rb, ha, hb, hne, hx, hy⟩ := h
  exact ⟨p, y, x, rb, ra, hb, ha, hne.symm, hy, hx⟩

/-- Theorem 2: WF survives every substitution; no hypothesis on σ is needed. -/
theorem ConDiff_subst (σ : String → Option Ty) {a b : Inst} (h : ConDiff a b) :
    ConDiff (a.subst σ) (b.subst σ) := by
  obtain ⟨p, x, y, ra, rb, ha, hb, hne, hx, hy⟩ := h
  refine ⟨p.flatMap (Tok.sub σ), x, y, ra.flatMap (Tok.sub σ), rb.flatMap (Tok.sub σ), ?_, ?_, hne, hx, hy⟩
  · rw [inst_toks_subst, ha]; simp [List.flatMap_append, sub_con σ hx]
  · rw [inst_toks_subst, hb]; simp [List.flatMap_append, sub_con σ hy]

theorem WF_subst (σ : String → Option Ty) {S : List Inst} (h : WF S) : WF (S.map (Inst.subst σ)) :=
  List.Pairwise.map _ (fun _ _ hc => ConDiff_subst σ hc) h

theorem lexLt_append (p l m : List Tok) : lexLt (p ++ l) (p ++ m) = lexLt l m := by
  induction p with
  | nil => rfl
  | cons z p ih => simp [lexLt, ih]

theorem lexLt_diff (x y : Tok) (r s : List Tok) (h : x ≠ y) : lexLt (x :: r) (y :: s) = Tok.lt x y := by
  simp [lexLt, h]

/-- The comparison of two ConDiff instances is decided by their first differing (constructor) tokens, which substitution cannot touch. -/
theorem instLt_subst (σ : String → Option Ty) {a b : Inst} (h : ConDiff a b) :
    instLt (a.subst σ) (b.subst σ) = instLt a b := by
  obtain ⟨p, x, y, ra, rb, ha, hb, hne, hx, hy⟩ := h
  unfold instLt
  rw [inst_toks_subst, inst_toks_subst, ha, hb]
  simp only [List.flatMap_append, List.flatMap_cons, sub_con σ hx, sub_con σ hy, List.singleton_append]
  rw [lexLt_append, lexLt_append, lexLt_diff x y _ _ hne, lexLt_diff x y _ _ hne]

theorem mem_insertBy {lt : Inst → Inst → Bool} {a b : Inst} : ∀ {l : List Inst},
    b ∈ insertBy lt a l → b = a ∨ b ∈ l
  | [], h => by simp [insertBy] at h; exact Or.inl h
  | c :: l, h => by
    cases hc : lt a c
    · simp only [insertBy, hc] at h
      simp at h
      rcases h with h | h
      · exact Or.inr (by simp [h])
      · rcases mem_insertBy h with h | h
        · exact Or.inl h
        · exact Or.inr (by simp [h])
    · simp only [insertBy, hc] at h
      simp at h
      rcases h with h | h | h
      · exact Or.inl h
      · exact Or.inr (by simp [h])
      · exact Or.inr (by simp [h])

theorem mem_sortBy {lt : Inst → Inst → Bool} {b : Inst} : ∀ {l : List Inst}, b ∈ sortBy lt l → b ∈ l
  | [], h => by simp [sortBy] at h
  | a :: l, h => by
    simp only [sortBy] at h
    rcases mem_insertBy h with h | h
    · simp [h]
    · exact List.mem_cons_of_mem _ (mem_sortBy h)

theorem insertBy_map (lt : Inst → Inst → Bool) (f : Inst → Inst) (a : Inst) :
    ∀ M : List Inst, (∀ b ∈ M, lt a b = lt (f a) (f b)) →
      insertBy lt (f a) (M.map f) = (insertBy lt a M).map f
  | [], _ => rfl
  | b :: M, h => by
    have h1 : lt (f a) (f b) = lt a b := (h b (by simp)).symm
    have ih := insertBy_map lt f a M (fun c hc => h c (by simp [hc]))
    cases hc : lt a b
    · simp [insertBy, h1, hc, ih]
    · simp [insertBy, h1, hc]

theorem sortBy_map (lt : Inst → Inst → Bool) (f : Inst → Inst) :
    ∀ S : List Inst, (∀ a ∈ S, ∀ b ∈ S, lt a b = lt (f a) (f b)) →
      sortBy lt (S.map f) = (sortBy lt S).map f
  | [], _ => rfl
  | a :: l, h => by
    have ih := sortBy_map lt f l (fun x hx y hy => h x (by simp [hx]) y (by simp [hy]))
    simp only [List.map, sortBy, ih]
    exact insertBy_map lt f a _ (fun b hb => h a (by simp) b (by simp [mem_sortBy hb]))

/-- Theorem 1: layout commutes with substitution on WF lists. -/
theorem lexLt_self : ∀ l : List Tok, lexLt l l = false
  | [] => rfl
  | x :: r => by simp [lexLt, lexLt_self r]

theorem pw_forall {R : Inst → Inst → Prop} (hs : ∀ a b, R a b → R b a) :
    ∀ {l : List Inst}, l.Pairwise R → ∀ {a b}, a ∈ l → b ∈ l → a ≠ b → R a b
  | [], _, _, _, ha, _, _ => by simp at ha
  | x :: l, h, a, b, ha, hb, hab => by
    rw [List.pairwise_cons] at h
    obtain ⟨h1, h2⟩ := h
    rcases List.mem_cons.mp ha with rfl | ha' <;> rcases List.mem_cons.mp hb with rfl | hb'
    · exact absurd rfl hab
    · exact h1 b hb'
    · exact hs _ _ (h1 a ha')
    · exact pw_forall hs h2 ha' hb' hab

theorem layout_subst (σ : String → Option Ty) {S : List Inst} (h : WF S) :
    layout (S.map (Inst.subst σ)) = (layout S).map (Inst.subst σ) := by
  apply sortBy_map
  intro a ha b hb
  by_cases hab : a = b
  · subst hab; simp [instLt, lexLt_self]
  · exact (instLt_subst σ (pw_forall (fun _ _ => ConDiff_symm) h ha hb hab)).symm

/-! Theorem 3: WF implies B'. -/

def VDiff (u w : List Tok) : Prop :=
  ∃ p x y ra rb, u = p ++ x :: ra ∧ w = p ++ y :: rb ∧ x ≠ y ∧ (x.isCon = false ∨ y.isCon = false)

theorem VDiff_cons {z : Tok} {u w : List Tok} (h : VDiff u w) : VDiff (z :: u) (z :: w) := by
  obtain ⟨p, x, y, ra, rb, hu, hw, hne, hv⟩ := h
  exact ⟨z :: p, x, y, ra, rb, by simp [hu], by simp [hw], hne, hv⟩

theorem VDiff_left {u w : List Tok} (q : List Tok) (h : VDiff u w) : VDiff (q ++ u) (q ++ w) := by
  obtain ⟨p, x, y, ra, rb, hu, hw, hne, hv⟩ := h
  exact ⟨q ++ p, x, y, ra, rb, by simp [hu], by simp [hw], hne, hv⟩

theorem VDiff_right {u w : List Tok} (r s : List Tok) (h : VDiff u w) : VDiff (u ++ r) (w ++ s) := by
  obtain ⟨p, x, y, ra, rb, hu, hw, hne, hv⟩ := h
  exact ⟨p, x, y, ra ++ r, rb ++ s, by simp [hu], by simp [hw], hne, hv⟩

mutual
theorem mayU_toks : ∀ a b : Ty, Ty.mayU a b = true → a.toks = b.toks ∨ VDiff a.toks b.toks
  | .var n, .var m, _ => by
    by_cases h : n = m
    · subst h; exact Or.inl rfl
    · exact Or.inr ⟨[], .v n, .v m, [], [], rfl, rfl, by simp [h], Or.inl rfl⟩
  | .var n, .con m bs, _ =>
    Or.inr ⟨[], .v n, .c m, [], Ty.toksL bs, rfl, rfl, by simp, Or.inl rfl⟩
  | .con n as, .var m, _ =>
    Or.inr ⟨[], .c n, .v m, Ty.toksL as, [], rfl, rfl, by simp, Or.inr rfl⟩
  | .con n as, .con m bs, h => by
    simp only [Ty.mayU, Bool.and_eq_true, beq_iff_eq] at h
    obtain ⟨h1, h2⟩ := h
    subst h1
    rcases mayUL_toks as bs h2 with e | d
    · exact Or.inl (by simp [Ty.toks, e])
    · exact Or.inr (VDiff_cons d)
theorem mayUL_toks : ∀ as bs : List Ty, Ty.mayUL as bs = true → Ty.toksL as = Ty.toksL bs ∨ VDiff (Ty.toksL as) (Ty.toksL bs)
  | [], [], _ => Or.inl rfl
  | [], _ :: _, h => by simp [Ty.mayUL] at h
  | _ :: _, [], h => by simp [Ty.mayUL] at h
  | a :: as, b :: bs, h => by
    simp only [Ty.mayUL, Bool.and_eq_true] at h
    obtain ⟨h1, h2⟩ := h
    simp only [Ty.toksL]
    rcases mayU_toks a b h1 with e | d
    · rcases mayUL_toks as bs h2 with e2 | d2
      · exact Or.inl (by rw [e, e2])
      · rw [e]; exact Or.inr (VDiff_left _ d2)
    · exact Or.inr (VDiff_right _ _ d)
end

theorem lcp_unique : ∀ (p q : List Tok) (x y x' y' : Tok) (ra rb ra' rb' : List Tok),
    p ++ x :: ra = q ++ x' :: ra' → p ++ y :: rb = q ++ y' :: rb' → x ≠ y → x' ≠ y' →
    p = q ∧ x = x' ∧ y = y'
  | [], [], x, y, x', y', ra, rb, ra', rb', h1, h2, _, _ => by
    simp at h1 h2; exact ⟨rfl, h1.1, h2.1⟩
  | [], z :: q, x, y, x', y', ra, rb, ra', rb', h1, h2, hxy, _ => by
    simp at h1 h2; exact absurd (h1.1.trans h2.1.symm) hxy
  | z :: p, [], x, y, x', y', ra, rb, ra', rb', h1, h2, _, hxy' => by
    simp at h1 h2; exact absurd (h1.1.symm.trans h2.1) hxy'
  | z :: p, z' :: q, x, y, x', y', ra, rb, ra', rb', h1, h2, hxy, hxy' => by
    simp at h1 h2
    obtain ⟨r1, r2, r3⟩ := lcp_unique p q x y x' y' ra rb ra' rb' h1.2 h2.2 hxy hxy'
    exact ⟨by rw [h1.1, r1], r2, r3⟩

theorem ConDiff_not_mayU {a b : Inst} (h : ConDiff a b) : Inst.mayU a b = false := by
  cases hm' : Inst.mayU a b
  · rfl
  exfalso
  simp only [Inst.mayU, Bool.and_eq_true, beq_iff_eq] at hm'
  obtain ⟨hc, hl⟩ := hm'
  obtain ⟨p, x, y, ra, rb, ha, hb, hne, hx, hy⟩ := h
  have hd : a.toks = b.toks ∨ VDiff a.toks b.toks := by
    unfold Inst.toks
    rw [hc]
    rcases mayUL_toks _ _ hl with e | d
    · exact Or.inl (by rw [e])
    · exact Or.inr (VDiff_cons d)
  rcases hd with e | ⟨q, x', y', ra', rb', ha', hb', hne', hv⟩
  · rw [ha, hb] at e
    have := List.append_cancel_left e
    simp at this
    exact hne this.1
  · obtain ⟨_, r2, r3⟩ := lcp_unique p q x y x' y' ra rb ra' rb' (ha.symm.trans ha') (hb.symm.trans hb') hne hne'
    subst r2; subst r3
    rcases hv with hv | hv <;> simp_all

theorem WF_bOk {S : List Inst} (h : WF S) : bOk S = true := by
  unfold bOk
  apply decide_eq_true
  exact List.Pairwise.imp (fun hc => ConDiff_not_mayU hc) h

theorem WF1_WF {S : List Inst} (h : WF1 S) : WF S :=
  List.Pairwise.imp (fun {a b} hab =>
    ⟨[], .c a.cap, .c b.cap, Ty.toksL a.args, Ty.toksL b.args, rfl, rfl,
      fun e => hab (by injection e), rfl, rfl⟩) h

/-! ### Counterexample: spelling order cannot be stable for both S1 and S2 -/
def pr (x y : Ty) : Inst := ⟨"Raise", [.con "Pair" [x, y]]⟩
def tI : Ty := .con "Int" []
def tS : Ty := .con "String" []
def vT : Ty := .var "T"
def vU : Ty := .var "U"
def S1 : List Inst := [pr vT tI, pr vU tS]
def S2 : List Inst := [pr tI vT, pr tS vU]
def σ1 : String → Option Ty := sig [("T", tS), ("U", tI)]
def σ2 : String → Option Ty := sig [("T", tI), ("U", tS)]

theorem both_bOk : bOk S1 = true ∧ bOk S2 = true := by
  constructor <;> decide

def firstDiff : List Tok → List Tok → Option (Tok × Tok)
  | x :: r, y :: s => if x = y then firstDiff r s else some (x, y)
  | _, _ => none

def wfPair (a b : Inst) : Bool :=
  match firstDiff a.toks b.toks with
  | some (x, y) => x.isCon && y.isCon
  | none => false

theorem firstDiff_append (x y : Tok) (h : x ≠ y) :
    ∀ (p ra rb : List Tok), firstDiff (p ++ x :: ra) (p ++ y :: rb) = some (x, y)
  | [], _, _ => by simp [firstDiff, h]
  | z :: p, ra, rb => by simp [firstDiff, firstDiff_append x y h p ra rb]

theorem ConDiff_wfPair {a b : Inst} (h : ConDiff a b) : wfPair a b = true := by
  obtain ⟨p, x, y, ra, rb, ha, hb, hne, hx, hy⟩ := h
  unfold wfPair
  rw [ha, hb, firstDiff_append x y hne]
  simp [hx, hy]

/-- S1 is rejected by WF (first difference is the variables T/U). S2 is NOT rejected: its first
difference is Int vs String, both constructors, so S2 is WF and spelling order is stable for it. -/
theorem S1_not_WF : ¬ WF S1 := by
  intro h
  have h1 := ConDiff_wfPair (a := pr vT tI) (b := pr vU tS) (by simpa [WF, S1] using h)
  exact absurd h1 (by decide)

theorem S2_WF : WF S2 := by
  have : ConDiff (pr tI vT) (pr tS vU) :=
    ⟨[.c "Raise", .c "Pair"], .c "Int", .c "String", [.v "T"], [.v "U"], rfl, rfl, by decide, rfl, rfl⟩
  simpa [WF, S2] using this

def StrictTotal (lt : Inst → Inst → Bool) : Prop :=
  (∀ x y, lt x y = true → lt y x = false) ∧ (∀ x y, x ≠ y → lt x y = true ∨ lt y x = true)

def Stable (lt : Inst → Inst → Bool) (S : List Inst) (σ : String → Option Ty) : Prop :=
  sortBy lt (S.map (Inst.subst σ)) = (sortBy lt S).map (Inst.subst σ)

/-- A sort of a two-element list is stable under σ only if the comparison is unchanged by σ. -/
theorem pair_stable (lt : Inst → Inst → Bool) (a b c d : Inst) (σ : String → Option Ty)
    (hc : a.subst σ = c) (hd : b.subst σ = d) (hne : c ≠ d)
    (h : Stable lt [a, b] σ) : lt c d = lt a b := by
  unfold Stable at h
  subst hc; subst hd
  cases h1 : lt a b <;> cases h2 : lt (a.subst σ) (b.subst σ) <;>
    simp_all [sortBy, insertBy]

theorem no_stable_order (lt : Inst → Inst → Bool) (ht : StrictTotal lt) :
    ¬ (Stable lt S1 σ1 ∧ Stable lt S1 σ2 ∧ Stable lt S2 σ1 ∧ Stable lt S2 σ2) := by
  rintro ⟨s11, s12, s21, s22⟩
  have e1 := pair_stable lt (pr vT tI) (pr vU tS) (pr tS tI) (pr tI tS) σ1 rfl rfl (by decide) s11
  have e2 := pair_stable lt (pr vT tI) (pr vU tS) (pr tI tI) (pr tS tS) σ2 rfl rfl (by decide) s12
  have e3 := pair_stable lt (pr tI vT) (pr tS vU) (pr tI tS) (pr tS tI) σ1 rfl rfl (by decide) s21
  have e4 := pair_stable lt (pr tI vT) (pr tS vU) (pr tI tI) (pr tS tS) σ2 rfl rfl (by decide) s22
  have hXY : lt (pr tS tI) (pr tI tS) = lt (pr tI tS) (pr tS tI) := by rw [e1, e3, ← e2, e4]
  have hne : pr tS tI ≠ pr tI tS := by decide
  rcases ht.2 _ _ hne with h | h
  · have := ht.1 _ _ h; rw [hXY] at h; rw [h] at this; cases this
  · have := ht.1 _ _ h; rw [← hXY] at h; rw [h] at this; cases this

/-! ## Explicit capability arguments for unnamed requirements (ltir.typ:61) -/

/-- Passing nothing is the old implicit propagation. -/
theorem pick_nil (Γ : Scope) (i : Inst) : pick Γ [] i = resolve Γ i := by
  simp [pick]

theorem demandG_nil (Γ : Scope) (is : List Inst) : demandG Γ [] is = demand Γ is := by
  have : pick Γ [] = resolve Γ := funext (pick_nil Γ)
  simp [demandG, demand, this]

theorem mapM_some_mem {α β : Type} {f : α → Option β} :
    ∀ {l : List α} {out : List β}, l.mapM f = some out → ∀ a ∈ l, ∃ e, f a = some e
  | [], _, _, a, ha => by simp at ha
  | b :: l, out, h, a, ha => by
    simp only [List.mapM_cons, bind_pure_comp] at h
    cases hb : f b with
    | none => simp [hb] at h
    | some e =>
      cases hl : l.mapM f with
      | none => simp [hb, hl] at h
      | some o =>
        rcases List.mem_cons.mp ha with rfl | ha'
        · exact ⟨e, hb⟩
        · exact mapM_some_mem hl a ha'

theorem mapM_some_getElem {α β : Type} {f : α → Option β} :
    ∀ {l : List α} {out : List β}, l.mapM f = some out →
      ∀ (k : Nat) a, l[k]? = some a → out[k]? = f a
  | [], _, _, k, a, ha => by simp at ha
  | b :: l, out, h, k, a, ha => by
    simp only [List.mapM_cons, bind_pure_comp] at h
    cases hb : f b with
    | none => simp [hb] at h
    | some e =>
      cases hl : l.mapM f with
      | none => simp [hb, hl] at h
      | some o =>
        simp [hb, hl] at h
        subst h
        cases k with
        | zero => simp at ha; subst ha; simp [hb]
        | succ k => simpa using mapM_some_getElem hl k a (by simpa using ha)

/-- The first passed entry for i is (i, x): x is used iff it is a capability variable bound at i. -/
theorem pick_given {Γ : Scope} {passed : List (Inst × String)} {i : Inst} {x : String}
    (hf : passed.find? (fun p => decide (p.1 = i)) = some (i, x)) :
    pick Γ passed i = if (i, x) ∈ Γ then some x else none := by
  simp [pick, hf]

/-- Theorem 2: when the elaboration succeeds, the evidence at every position demanding i is the passed x. -/
theorem demandG_given {Γ : Scope} {passed : List (Inst × String)} {is : List Inst} {evs : List String}
    {i : Inst} {x : String}
    (hf : passed.find? (fun p => decide (p.1 = i)) = some (i, x))
    (h : demandG Γ passed is = some evs) :
    (i, x) ∈ Γ ∧ ∀ k : Nat, is[k]? = some i → evs[k]? = some x := by
  have hc : (passed.all (fun p => decide (p.1 ∈ is)) && decide ((passed.map (·.1)).Nodup)) = true := by
    cases hb : (passed.all (fun p => decide (p.1 ∈ is)) && decide ((passed.map (·.1)).Nodup))
    · unfold demandG at h; rw [hb] at h; simp at h
    · rfl
  have hm : is.mapM (pick Γ passed) = some evs := by
    unfold demandG at h; rw [hc] at h; simpa using h
  have hall : passed.all (fun p => decide (p.1 ∈ is)) = true := by
    simp only [Bool.and_eq_true] at hc; exact hc.1
  have hi : i ∈ is := by
    have hmemp := List.mem_of_find?_eq_some hf
    have := List.all_eq_true.mp hall _ hmemp
    simpa using this
  have hp := pick_given (Γ := Γ) hf
  have hmem : (i, x) ∈ Γ := by
    refine Classical.byContradiction fun hn => ?_
    rw [if_neg hn] at hp
    obtain ⟨e, he⟩ := mapM_some_mem hm i hi
    rw [hp] at he; cases he
  refine ⟨hmem, fun k hk => ?_⟩
  rw [mapM_some_getElem hm k i hk, hp, if_pos hmem]

/-- Theorem 3: a passed x that is not a capability variable bound at i is rejected. -/
theorem demandG_reject_value {Γ : Scope} {passed : List (Inst × String)} {is : List Inst}
    {i : Inst} {x : String}
    (hf : passed.find? (fun p => decide (p.1 = i)) = some (i, x)) (hx : (i, x) ∉ Γ) :
    demandG Γ passed is = none := by
  cases h : demandG Γ passed is with
  | none => rfl
  | some evs => exact absurd (demandG_given hf h).1 hx

/-- Theorem 4: passing for an instance that is not demanded is rejected. -/
theorem demandG_reject_extra {Γ : Scope} {passed : List (Inst × String)} {is : List Inst}
    {j : Inst} {x : String} (hp : (j, x) ∈ passed) (hj : j ∉ is) :
    demandG Γ passed is = none := by
  unfold demandG
  have : passed.all (fun p => decide (p.1 ∈ is)) = false := by
    cases hb : passed.all (fun p => decide (p.1 ∈ is))
    · rfl
    · exact absurd (by simpa using List.all_eq_true.mp hb _ hp) hj
  simp [this]

/-- Two entries for one instance are rejected: the rule does not say which one wins. -/
theorem demandG_reject_dup {Γ : Scope} {i : Inst} {x y : String} {is : List Inst} :
    demandG Γ [(i, x), (i, y)] is = none := by
  simp [demandG]

/-! Example: perform of Add[i32,i32,i32]`trapping_add` passing {Trap: t}. The scope binds Trap twice
(u inner, t outer); the implicit route reaches u, the explicit {Trap: t} reaches t. -/
def i32 : Ty := .con "i32" []
def addI : Inst := ⟨"Add", [i32, i32, i32]⟩
def trapI : Inst := ⟨"Trap", []⟩

def tg : Prog where
  caps := [("Trap", ⟨[], [("trap", [])]⟩),
           ("Add", ⟨["A", "B", "C"], [("trapping_add", [trapI])]⟩)]
  fns := []

def trapH (t : String) : Handler := .cons "trap" "p" (.tag t) .nil
def addH : Handler := .cons "trapping_add" "p" (.perform trapI "trap" .unit) .nil

def tgMain (passed : List (Inst × String)) : Expr :=
  .withH (.cons trapI (trapH "T") .nil) [some "t"]
    (.withH (.cons trapI (trapH "U") .nil) [some "u"]
      (.withH (.cons addI addH .nil) []
        (.perform addI "trapping_add" .unit passed)))

theorem explicit_cap_example :
    (run tg (tgMain [])).map (fun v => match v with | .tag t => t | _ => "?") = some "U" ∧
    (run tg (tgMain [(trapI, "t")])).map (fun v => match v with | .tag t => t | _ => "?") = some "T" ∧
    run tg (tgMain [(trapI, "nope")]) = none ∧
    run tg (tgMain [(addI, "t")]) = none := by
  refine ⟨?_, ?_, ?_, ?_⟩ <;> rfl

end Lumo.Effects
