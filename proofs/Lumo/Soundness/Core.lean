/-! The monomorphic, effect-free LTIR computation fragment. -/
namespace Lumo.Soundness.Core

mutual
inductive VTy where
  | tag (name : String)
  | tuple (fields : List VTy)
  | union (left right : VTy)
  | never
  | var (name : String)
  | mu (name : String) (body : VTy)
  | thunk (result : CTy)
  deriving Repr, BEq
inductive CTy where
  | ret (value : VTy)
  | fn (values : List VTy) (computations : List CTy) (result : CTy)
  | bundle (fields : List (String × CTy))
  deriving Repr, BEq
end

/- Recursive type substitution is used only to insert a closed mu type. -/
mutual
def VTy.subst (self : VTy) (x : String) (replacement : VTy) : VTy :=
  match self with
  | .tag t => .tag t
  | .tuple ts => .tuple (ts.map (fun t => t.subst x replacement))
  | .union a b => .union (a.subst x replacement) (b.subst x replacement)
  | .never => .never
  | .var y => if x = y then replacement else .var y
  | .mu y t => if x = y then .mu y t else .mu y (t.subst x replacement)
  | .thunk r => .thunk (r.subst x replacement)
termination_by sizeOf self
decreasing_by
  all_goals simp_wf
  all_goals
    first
    | omega
    | have h := List.sizeOf_lt_of_mem (by assumption)
      first
      | omega
      | have snd_lt {α β : Type} [SizeOf α] [SizeOf β] (p : α × β) :
            sizeOf p.2 < sizeOf p := by
          cases p
          simp only [Prod.mk.sizeOf_spec]
          omega
        have hp := snd_lt (by assumption)
        omega
def CTy.subst (self : CTy) (x : String) (replacement : VTy) : CTy :=
  match self with
  | .ret t => .ret (t.subst x replacement)
  | .fn vs cs r => .fn (vs.map (fun t => t.subst x replacement))
      (cs.map (fun r => r.subst x replacement)) (r.subst x replacement)
  | .bundle fs => .bundle (fs.map fun f => (f.1, f.2.subst x replacement))
termination_by sizeOf self
decreasing_by
  all_goals simp_wf
  all_goals
    first
    | omega
    | have h := List.sizeOf_lt_of_mem (by assumption)
      first
      | omega
      | have snd_lt {α β : Type} [SizeOf α] [SizeOf β] (p : α × β) :
            sizeOf p.2 < sizeOf p := by
          cases p
          simp only [Prod.mk.sizeOf_spec]
          omega
        have hp := snd_lt (by assumption)
        omega
end

mutual
inductive VWF : List String → VTy → Prop where
  | tag : VWF bound (.tag t)
  | tuple : (∀ t ∈ ts, VWF bound t) → VWF bound (.tuple ts)
  | union : VWF bound a → VWF bound b → VWF bound (.union a b)
  | never : VWF bound .never
  | var : x ∈ bound → VWF bound (.var x)
  | mu : VWF (x :: bound) t → VWF bound (.mu x t)
  | thunk : CWF bound r → VWF bound (.thunk r)
inductive CWF : List String → CTy → Prop where
  | ret : VWF bound t → CWF bound (.ret t)
  | fn : (∀ t ∈ vs, VWF bound t) → (∀ r ∈ cs, CWF bound r) →
      CWF bound r → CWF bound (.fn vs cs r)
  | bundle : (∀ f ∈ fs, CWF bound f.2) →
      (fs.map Prod.fst).Nodup → CWF bound (.bundle fs)
end

mutual
inductive SubV : VTy → VTy → Prop where
  | refl : SubV t t
  | trans : SubV a b → SubV b c → SubV a c
  | never : SubV .never t
  | unionLeft : SubV a (.union a b)
  | unionRight : SubV b (.union a b)
  | unionElim : SubV a t → SubV b t → SubV (.union a b) t
  | tuple : SubVs ss ts → SubV (.tuple ss) (.tuple ts)
  | thunk : SubC r s → SubV (.thunk r) (.thunk s)
inductive SubC : CTy → CTy → Prop where
  | refl : SubC r r
  | trans : SubC r s → SubC s t → SubC r t
  | ret : SubV a b → SubC (.ret a) (.ret b)
  | fn : SubVs vs₂ vs₁ → SubCs cs₂ cs₁ →
      SubC r₁ r₂ → SubC (.fn vs₁ cs₁ r₁) (.fn vs₂ cs₂ r₂)
  | bundle : SubFields fs gs →
      SubC (.bundle fs) (.bundle gs)
inductive SubVs : List VTy → List VTy → Prop where
  | nil : SubVs [] []
  | cons : SubV a b → SubVs as bs → SubVs (a :: as) (b :: bs)
inductive SubCs : List CTy → List CTy → Prop where
  | nil : SubCs [] []
  | cons : SubC a b → SubCs as bs → SubCs (a :: as) (b :: bs)
inductive SubFields : List (String × CTy) → List (String × CTy) → Prop where
  | nil : SubFields [] []
  | cons : SubC a b → SubFields as bs → SubFields ((t, a) :: as) ((t, b) :: bs)
end

inductive Pat where
  | tag (name : String)
  | capture
  | tuple (fields : List Pat)
  deriving Repr, BEq

def Pat.arity : Pat → Nat
  | .tag _ => 0
  | .capture => 1
  | .tuple ps => (ps.map Pat.arity).sum

/- A capture may occur inside a tuple, but never at the root of a case. -/
inductive CasePattern : Pat → Prop where
  | tag : CasePattern (.tag t)
  | tuple : CasePattern (.tuple ps)

mutual
inductive Val where
  | var (index : Nat)
  | tag (name : String)
  | tuple (fields : List Val)
  | thunk (body : Comp)
  | roll (payload : Val)
  | unroll (value : Val)
  deriving Repr, BEq
inductive Comp where
  | var (index : Nat)
  | ret (value : Val)
  | letE (first body : Comp)
  | force (value : Val)
  | fn (values : List VTy) (computations : List CTy) (body : Comp)
  | app (callee : Comp) (values : List Val) (computations : List Comp)
  | global (name : String)
  | bundle (fields : List (String × Comp))
  | bundleApp (target : Comp) (tag : String)
  | matchE (value : Val) (cases : List (Pat × Comp))
  | dup (value : Val) (body : Comp)
  | drop (value : Val)
  deriving Repr, BEq
end

def upRen (n : Nat) (ρ : Nat → Nat) (i : Nat) : Nat :=
  if i < n then i else n + ρ (i - n)

mutual
def Val.rename (ρv ρc : Nat → Nat) : Val → Val
  | .var i => .var (ρv i)
  | .tag t => .tag t
  | .tuple vs => .tuple (vs.map (Val.rename ρv ρc))
  | .thunk c => .thunk (c.rename ρv ρc)
  | .roll v => .roll (v.rename ρv ρc)
  | .unroll v => .unroll (v.rename ρv ρc)
termination_by t => sizeOf t
decreasing_by
  all_goals simp_wf
  all_goals
    first
    | omega
    | have h := List.sizeOf_lt_of_mem (by assumption)
      first
      | omega
      | have snd_lt {α β : Type} [SizeOf α] [SizeOf β] (p : α × β) :
            sizeOf p.2 < sizeOf p := by
          cases p
          simp only [Prod.mk.sizeOf_spec]
          omega
        have hp := snd_lt (by assumption)
        omega
def Comp.rename (ρv ρc : Nat → Nat) : Comp → Comp
  | .var i => .var (ρc i)
  | .ret v => .ret (v.rename ρv ρc)
  | .letE c b => .letE (c.rename ρv ρc) (b.rename (upRen 1 ρv) ρc)
  | .force v => .force (v.rename ρv ρc)
  | .fn vs cs b => .fn vs cs (b.rename (upRen vs.length ρv) (upRen cs.length ρc))
  | .app f vs cs => .app (f.rename ρv ρc) (vs.map (Val.rename ρv ρc))
      (cs.map (Comp.rename ρv ρc))
  | .global n => .global n
  | .bundle fs => .bundle (fs.map fun f => (f.1, f.2.rename ρv ρc))
  | .bundleApp c t => .bundleApp (c.rename ρv ρc) t
  | .matchE v bs => .matchE (v.rename ρv ρc)
      (bs.map fun pb => (pb.1, pb.2.rename (upRen pb.1.arity ρv) ρc))
  | .dup v b => .dup (v.rename ρv ρc) (b.rename (upRen 1 ρv) ρc)
  | .drop v => .drop (v.rename ρv ρc)
termination_by t => sizeOf t
decreasing_by
  all_goals simp_wf
  all_goals
    first
    | omega
    | have h := List.sizeOf_lt_of_mem (by assumption)
      first
      | omega
      | have snd_lt {α β : Type} [SizeOf α] [SizeOf β] (p : α × β) :
            sizeOf p.2 < sizeOf p := by
          cases p
          simp only [Prod.mk.sizeOf_spec]
          omega
        have hp := snd_lt (by assumption)
        omega
end

def upVal (nv nc : Nat) (σ : Nat → Val) (i : Nat) : Val :=
  if i < nv then .var i else (σ (i - nv)).rename (nv + ·) (nc + ·)

def upComp (nv nc : Nat) (σ : Nat → Comp) (i : Nat) : Comp :=
  if i < nc then .var i else (σ (i - nc)).rename (nv + ·) (nc + ·)

def unrollValue : Val → Val
  | .roll v => v
  | v => .unroll v

mutual
def Val.subst (σv : Nat → Val) (σc : Nat → Comp) : Val → Val
  | .var i => σv i
  | .tag t => .tag t
  | .tuple vs => .tuple (vs.map (Val.subst σv σc))
  | .thunk c => .thunk (c.subst σv σc)
  | .roll v => .roll (v.subst σv σc)
  | .unroll v => unrollValue (v.subst σv σc)
termination_by t => sizeOf t
decreasing_by
  all_goals simp_wf
  all_goals
    first
    | omega
    | have h := List.sizeOf_lt_of_mem (by assumption)
      first
      | omega
      | have snd_lt {α β : Type} [SizeOf α] [SizeOf β] (p : α × β) :
            sizeOf p.2 < sizeOf p := by
          cases p
          simp only [Prod.mk.sizeOf_spec]
          omega
        have hp := snd_lt (by assumption)
        omega
def Comp.subst (σv : Nat → Val) (σc : Nat → Comp) : Comp → Comp
  | .var i => σc i
  | .ret v => .ret (v.subst σv σc)
  | .letE c b => .letE (c.subst σv σc) (b.subst (upVal 1 0 σv) (upComp 1 0 σc))
  | .force v => .force (v.subst σv σc)
  | .fn vs cs b => .fn vs cs (b.subst (upVal vs.length cs.length σv)
      (upComp vs.length cs.length σc))
  | .app f vs cs => .app (f.subst σv σc) (vs.map (Val.subst σv σc))
      (cs.map (Comp.subst σv σc))
  | .global n => .global n
  | .bundle fs => .bundle (fs.map fun f => (f.1, f.2.subst σv σc))
  | .bundleApp c t => .bundleApp (c.subst σv σc) t
  | .matchE v bs => .matchE (v.subst σv σc)
      (bs.map fun pb => (pb.1, pb.2.subst (upVal pb.1.arity 0 σv) (upComp pb.1.arity 0 σc)))
  | .dup v b => .dup (v.subst σv σc) (b.subst (upVal 1 0 σv) (upComp 1 0 σc))
  | .drop v => .drop (v.subst σv σc)
termination_by t => sizeOf t
decreasing_by
  all_goals simp_wf
  all_goals
    first
    | omega
    | have h := List.sizeOf_lt_of_mem (by assumption)
      first
      | omega
      | have snd_lt {α β : Type} [SizeOf α] [SizeOf β] (p : α × β) :
            sizeOf p.2 < sizeOf p := by
          cases p
          simp only [Prod.mk.sizeOf_spec]
          omega
        have hp := snd_lt (by assumption)
        omega
end

def valueArgs (vs : List Val) (i : Nat) : Val :=
  (vs[i]?).getD (.var (i - vs.length))

def compArgs (cs : List Comp) (i : Nat) : Comp :=
  (cs[i]?).getD (.var (i - cs.length))

/- Prefix order is parameter order, including left-to-right pattern captures. -/
def instantiate (body : Comp) (vs : List Val) (cs : List Comp) : Comp :=
  body.subst (valueArgs vs) (compArgs cs)

/- A partial destructor for clients inspecting a normalized runtime value. -/
def unroll : Val → Option Val
  | .roll v => some v
  | _ => none

mutual
inductive Matches : Pat → Val → List Val → Prop where
  | tag : Matches (.tag t) (.tag t) []
  | capture : Matches .capture v [v]
  | tuple : MatchFields ps vs captures → Matches (.tuple ps) (.tuple vs) captures
inductive MatchFields : List Pat → List Val → List Val → Prop where
  | nil : MatchFields [] [] []
  | cons : Matches p v xs → MatchFields ps vs ys →
      MatchFields (p :: ps) (v :: vs) (xs ++ ys)
end

/- This forgets thunk code, which patterns cannot inspect. -/
mutual
inductive Shape : VTy → Val → Prop where
  | tag : Shape (.tag t) (.tag t)
  | tuple : Shapes ts vs → Shape (.tuple ts) (.tuple vs)
  | thunk : Shape (.thunk r) (.thunk c)
  | roll : VWF [] (.mu x t) → Shape (t.subst x (.mu x t)) v →
      Shape (.mu x t) (.roll v)
  | sub : Shape t v → SubV t u → Shape u v
inductive Shapes : List VTy → List Val → Prop where
  | nil : Shapes [] []
  | cons : Shape t v → Shapes ts vs → Shapes (t :: ts) (v :: vs)
end

def Exhaustive (t : VTy) (cases : List (Pat × Comp)) : Prop :=
  ∀ v, Shape t v → ∃ p b captures, (p, b) ∈ cases ∧ Matches p v captures

/- Tuple projection distributes over untagged unions; other shapes cannot match a tuple. -/
def VTy.field (t : VTy) (i : Nat) : VTy :=
  match t with
  | .tuple ts => (ts[i]?).getD .never
  | .union a b => .union (a.field i) (b.field i)
  | _ => .never

mutual
def Pat.bindings : Pat → VTy → List VTy
  | .tag _, _ => []
  | .capture, t => [t]
  | .tuple ps, t => patternBindings ps t 0
def patternBindings : List Pat → VTy → Nat → List VTy
  | [], _, _ => []
  | p :: ps, t, i => p.bindings (t.field i) ++ patternBindings ps t (i + 1)
end

structure Decl where
  name : String
  values : List VTy
  computations : List CTy
  result : CTy
  body : Comp
  deriving Repr, BEq

abbrev Program := List Decl
abbrev Signature := List (String × CTy)

def Program.signature (p : Program) : Signature :=
  p.map fun d => (d.name, .fn d.values d.computations d.result)

mutual
inductive ValTy (sig : Signature) : List VTy → List CTy → Val → VTy → Prop where
  | var : Γ[i]? = some t → ValTy sig Γ Δ (.var i) t
  | tag : ValTy sig Γ Δ (.tag t) (.tag t)
  | tuple : ValsTy sig Γ Δ vs ts → ValTy sig Γ Δ (.tuple vs) (.tuple ts)
  | thunk : CompTy sig Γ Δ c r → ValTy sig Γ Δ (.thunk c) (.thunk r)
  | roll : VWF [] (.mu x t) → ValTy sig Γ Δ v (t.subst x (.mu x t)) →
      ValTy sig Γ Δ (.roll v) (.mu x t)
  | unroll : ValTy sig Γ Δ v (.mu x t) → VWF [] (.mu x t) →
      ValTy sig Γ Δ (.unroll v) (t.subst x (.mu x t))
  | sub : ValTy sig Γ Δ v t → SubV t u → VWF [] u → ValTy sig Γ Δ v u
inductive CompTy (sig : Signature) : List VTy → List CTy → Comp → CTy → Prop where
  | var : Δ[i]? = some r → CompTy sig Γ Δ (.var i) r
  | ret : ValTy sig Γ Δ v t → CompTy sig Γ Δ (.ret v) (.ret t)
  | letE : CompTy sig Γ Δ c (.ret t) → CompTy sig (t :: Γ) Δ b r →
      CompTy sig Γ Δ (.letE c b) r
  | force : ValTy sig Γ Δ v (.thunk r) → CompTy sig Γ Δ (.force v) r
  | fn : (∀ t ∈ vs, VWF [] t) → (∀ r ∈ cs, CWF [] r) → CWF [] r →
      CompTy sig (vs ++ Γ) (cs ++ Δ) b r → CompTy sig Γ Δ (.fn vs cs b) (.fn vs cs r)
  | app : CompTy sig Γ Δ f (.fn ts rs r) → ValsTy sig Γ Δ vs ts →
      CompsTy sig Γ Δ cs rs → CompTy sig Γ Δ (.app f vs cs) r
  | global : (n, r) ∈ sig → CompTy sig Γ Δ (.global n) r
  | bundle : FieldsTy sig Γ Δ fs ts →
      (fs.map Prod.fst).Nodup → CompTy sig Γ Δ (.bundle fs) (.bundle ts)
  | bundleApp : CompTy sig Γ Δ c (.bundle ts) → (tag, r) ∈ ts →
      CompTy sig Γ Δ (.bundleApp c tag) r
  | matchE : ValTy sig Γ Δ v t → Exhaustive t bs →
      CasesTy sig Γ Δ t bs r →
      CompTy sig Γ Δ (.matchE v bs) r
  | dup : ValTy sig Γ Δ v t → CompTy sig (t :: Γ) Δ b r →
      CompTy sig Γ Δ (.dup v b) r
  | drop : ValTy sig Γ Δ v t → CompTy sig Γ Δ (.drop v) (.ret (.tuple []))
  | sub : CompTy sig Γ Δ c r → SubC r s → CWF [] s → CompTy sig Γ Δ c s
inductive ValsTy (sig : Signature) : List VTy → List CTy → List Val → List VTy → Prop where
  | nil : ValsTy sig Γ Δ [] []
  | cons : ValTy sig Γ Δ v t → ValsTy sig Γ Δ vs ts → ValsTy sig Γ Δ (v :: vs) (t :: ts)
inductive CompsTy (sig : Signature) : List VTy → List CTy → List Comp → List CTy → Prop where
  | nil : CompsTy sig Γ Δ [] []
  | cons : CompTy sig Γ Δ c r → CompsTy sig Γ Δ cs rs → CompsTy sig Γ Δ (c :: cs) (r :: rs)
inductive FieldsTy (sig : Signature) :
    List VTy → List CTy → List (String × Comp) → List (String × CTy) → Prop where
  | nil : FieldsTy sig Γ Δ [] []
  | cons : CompTy sig Γ Δ c r → FieldsTy sig Γ Δ cs rs →
      FieldsTy sig Γ Δ ((tag, c) :: cs) ((tag, r) :: rs)
inductive CasesTy (sig : Signature) : List VTy → List CTy → VTy → List (Pat × Comp) → CTy → Prop where
  | nil : CasesTy sig Γ Δ t [] r
  | cons : CasePattern pat → CompTy sig (pat.bindings t ++ Γ) Δ b r →
      CasesTy sig Γ Δ t bs r → CasesTy sig Γ Δ t ((pat, b) :: bs) r
end

def Program.WellTyped (p : Program) : Prop :=
  (p.map Decl.name).Nodup ∧ ∀ d ∈ p,
    (∀ t ∈ d.values, VWF [] t) ∧ (∀ r ∈ d.computations, CWF [] r) ∧
    CWF [] d.result ∧ CompTy p.signature d.values d.computations d.body d.result

inductive Terminal : Comp → Prop where
  | ret : Terminal (.ret v)
  | fn : Terminal (.fn vs cs b)
  | bundle : Terminal (.bundle fs)

/- Value expressions erase before force or match inspects their runtime constructor. -/
mutual
inductive ValueEval : Val → Val → Prop where
  | var : ValueEval (.var i) (.var i)
  | tag : ValueEval (.tag t) (.tag t)
  | tuple : ValuesEval vs ws → ValueEval (.tuple vs) (.tuple ws)
  | thunk : ValueEval (.thunk c) (.thunk c)
  | roll : ValueEval v w → ValueEval (.roll v) (.roll w)
  | unroll : ValueEval v (.roll w) → ValueEval (.unroll v) w
inductive ValuesEval : List Val → List Val → Prop where
  | nil : ValuesEval [] []
  | cons : ValueEval v w → ValuesEval vs ws → ValuesEval (v :: vs) (w :: ws)
end

inductive Step (p : Program) : Comp → Comp → Prop where
  | letReturn : Step p (.letE (.ret v) b) (instantiate b [v] [])
  | forceThunk : Step p (.force (.thunk c)) c
  | beta : vs.length = ts.length → cs.length = rs.length →
      Step p (.app (.fn ts rs b) vs cs) (instantiate b vs cs)
  | global : d ∈ p → Step p (.global d.name) (.fn d.values d.computations d.body)
  | bundleApp : (tag, c) ∈ fs → Step p (.bundleApp (.bundle fs) tag) c
  | matchCase : ValueEval v w → bs = pre ++ (pat, b) :: post →
      (∀ p c, (p, c) ∈ pre → ¬ ∃ caps, Matches p w caps) →
      CasePattern pat → Matches pat w captures →
      Step p (.matchE v bs) (instantiate b captures [])
  | dup : Step p (.dup v b) (instantiate b [v] [])
  | drop : Step p (.drop v) (.ret (.tuple []))
  | forceValue : ValueEval v w → v ≠ w → Step p (.force v) (.force w)
  | matchValue : ValueEval v w → v ≠ w → Step p (.matchE v bs) (.matchE w bs)
  | letFrame : Step p c c' → Step p (.letE c b) (.letE c' b)
  | appFrame : Step p f f' → Step p (.app f vs cs) (.app f' vs cs)
  | bundleFrame : Step p c c' → Step p (.bundleApp c tag) (.bundleApp c' tag)

end Lumo.Soundness.Core
