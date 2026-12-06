import Lumo.Soundness.Effects

/-! One syntax for the Core and Effects fragments. Capability parameters are
specialized to the caller's resource references before a global is unfolded. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

inductive Resource where
  | capability (ref : CapRef)
  | abort (boundary : Nat)
  | call (depth : Nat)
  deriving Repr, BEq, DecidableEq

abbrev Scope := List Resource

def Resource.labels : Resource → List Nat
  | .capability c => c.labels
  | .abort l => [l]
  | .call _ => []

def Scope.labels (s : Scope) : List Nat := s.flatMap Resource.labels

def Resource.shift : Resource → Resource
  | .call k => .call (k + 1)
  | r => r

def Scope.shift (s : Scope) : Scope := s.map Resource.shift

def Scope.subst (σ : Nat → Scope) (s : Scope) : Scope :=
  s.flatMap fun r => match r with | .call k => σ k | r => [r]

def upScopeSubst (σ : Nat → Scope) : Nat → Scope
  | 0 => [.call 0]
  | k + 1 => Scope.shift (σ k)

def openCall (caller : Scope) : Nat → Scope
  | 0 => caller
  | k + 1 => [.call k]

def ResumptionScope (s : Scope) : Scope :=
  s.filter fun r => match r with | .abort _ => false | _ => true
abbrev upRen := Core.upRen

mutual
inductive VTy where
  | tag (name : String)
  | tuple (fields : List VTy)
  | union (left right : VTy)
  | never
  | var (name : String)
  | mu (name : String) (body : VTy)
  | thunk (captures : Scope) (result : CTy)
  | cap (ref : CapRef)
  deriving Repr, BEq
inductive CTy where
  | ret (value : VTy)
  | fn (effects : EffectSet) (values : List VTy) (computations : List CTy) (result : CTy)
  | bundle (fields : List (String × CTy))
  | handler (result : VTy) (provides : List String)
  deriving Repr, BEq
end

def CTy.effects : CTy → EffectSet
  | .fn fs _ _ _ => fs
  | .ret _ | .bundle _ | .handler _ _ => []

mutual
def VTy.scopeSubst (σ : Nat → Scope) : VTy → VTy
  | .tag t => .tag t
  | .tuple ts => .tuple (VTys.scopeSubst σ ts)
  | .union a b => .union (a.scopeSubst σ) (b.scopeSubst σ)
  | .never => .never
  | .var x => .var x
  | .mu x t => .mu x (t.scopeSubst σ)
  | .thunk captures r => .thunk (Scope.subst σ captures) (r.scopeSubst σ)
  | .cap ref => .cap ref
def VTys.scopeSubst (σ : Nat → Scope) : List VTy → List VTy
  | [] => []
  | t :: ts => t.scopeSubst σ :: VTys.scopeSubst σ ts
def CTy.scopeSubst (σ : Nat → Scope) : CTy → CTy
  | .ret t => .ret (t.scopeSubst σ)
  | .fn fs vs cs r => .fn fs (VTys.scopeSubst σ vs) (CTys.scopeSubst σ cs) (r.scopeSubst σ)
  | .bundle fs => .bundle (TypeFields.scopeSubst σ fs)
  | .handler r caps => .handler (r.scopeSubst σ) caps
def CTys.scopeSubst (σ : Nat → Scope) : List CTy → List CTy
  | [] => []
  | r :: rs => r.scopeSubst σ :: CTys.scopeSubst σ rs
def TypeFields.scopeSubst (σ : Nat → Scope) : List (String × CTy) → List (String × CTy)
  | [] => []
  | (t, r) :: fs => (t, r.scopeSubst σ) :: TypeFields.scopeSubst σ fs
end

def VTy.shift (t : VTy) : VTy := t.scopeSubst fun k => [.call (k + 1)]
def CTy.shift (t : CTy) : CTy := t.scopeSubst fun k => [.call (k + 1)]

mutual
def VTy.subst (self : VTy) (x : String) (replacement : VTy) : VTy :=
  match self with
  | .tag t => .tag t
  | .tuple ts => .tuple (VTys.subst x replacement ts)
  | .union t u => .union (t.subst x replacement) (u.subst x replacement)
  | .never => .never
  | .var y => if x = y then replacement else .var y
  | .mu y t => if x = y then .mu y t else .mu y (t.subst x replacement)
  | .cap c => .cap c
  | .thunk s r => .thunk s (r.subst x replacement)
def VTys.subst (x : String) (replacement : VTy) : List VTy → List VTy
  | [] => []
  | t :: ts => t.subst x replacement :: VTys.subst x replacement ts
def CTy.subst (self : CTy) (x : String) (replacement : VTy) : CTy :=
  match self with
  | .ret t => .ret (t.subst x replacement)
  | .fn es vs cs r => .fn es (VTys.subst x replacement vs)
      (CTys.subst x replacement cs) (r.subst x replacement)
  | .bundle fs => .bundle (TypeFields.subst x replacement fs)
  | .handler r caps => .handler (r.subst x replacement) caps
def CTys.subst (x : String) (replacement : VTy) : List CTy → List CTy
  | [] => []
  | r :: rs => r.subst x replacement :: CTys.subst x replacement rs
def TypeFields.subst (x : String) (replacement : VTy) : List (String × CTy) → List (String × CTy)
  | [] => []
  | (t, r) :: fs => (t, r.subst x replacement) :: TypeFields.subst x replacement fs
end

def specializeRef (refs : List CapRef) : CapRef → CapRef
  | .parameter i c => (refs[i]?).getD (.parameter i c)
  | .local l a c => .local l a c

def specializeResource (refs : List CapRef) : Resource → Resource
  | .capability c => .capability (specializeRef refs c)
  | .abort l => .abort l
  | .call k => .call k

mutual
def VTy.specialize (refs : List CapRef) : VTy → VTy
  | .tag t => .tag t
  | .tuple ts => .tuple (VTys.specialize refs ts)
  | .union t u => .union (t.specialize refs) (u.specialize refs)
  | .never => .never
  | .var y => .var y
  | .mu y t => .mu y (t.specialize refs)
  | .cap c => .cap (specializeRef refs c)
  | .thunk s r => .thunk (s.map (specializeResource refs)) (r.specialize refs)
def VTys.specialize (refs : List CapRef) : List VTy → List VTy
  | [] => []
  | t :: ts => t.specialize refs :: VTys.specialize refs ts
def CTy.specialize (refs : List CapRef) : CTy → CTy
  | .ret t => .ret (t.specialize refs)
  | .fn es vs cs r => .fn (es.map (specializeRef refs)) (VTys.specialize refs vs)
      (CTys.specialize refs cs) (r.specialize refs)
  | .bundle fs => .bundle (TypeFields.specialize refs fs)
  | .handler r caps => .handler (r.specialize refs) caps
def CTys.specialize (refs : List CapRef) : List CTy → List CTy
  | [] => []
  | r :: rs => r.specialize refs :: CTys.specialize refs rs
def TypeFields.specialize (refs : List CapRef) : List (String × CTy) → List (String × CTy)
  | [] => []
  | (t, r) :: fs => (t, r.specialize refs) :: TypeFields.specialize refs fs
end

mutual
inductive VWF : Scope → List String → VTy → Prop where
  | tag : VWF s bound (.tag t)
  | tuple : VWFs s bound ts → VWF s bound (.tuple ts)
  | union : VWF s bound a → VWF s bound b → VWF s bound (.union a b)
  | never : VWF s bound .never
  | var : x ∈ bound → VWF s bound (.var x)
  | mu : VWF s (x :: bound) t → VWF s bound (.mu x t)
  | thunk : Included captures s → CWF captures bound r → VWF s bound (.thunk captures r)
  | cap : Resource.capability c ∈ s → VWF s bound (.cap c)
inductive VWFs : Scope → List String → List VTy → Prop where
  | nil : VWFs s bound []
  | cons : VWF s bound t → VWFs s bound ts → VWFs s bound (t :: ts)
inductive CWF : Scope → List String → CTy → Prop where
  | ret : VWF s bound t → CWF s bound (.ret t)
  | fn : (∀ c ∈ es, Resource.capability c ∈ s) → VWFs s bound vs →
      CWFs s bound cs → CWF s bound r → CWF s bound (.fn es vs cs r)
  | bundle : TypeFieldsWF s bound fs → (fs.map Prod.fst).Nodup → CWF s bound (.bundle fs)
  | handler : VWF s bound r → CWF s bound (.handler r caps)
inductive CWFs : Scope → List String → List CTy → Prop where
  | nil : CWFs s bound []
  | cons : CWF s bound r → CWFs s bound rs → CWFs s bound (r :: rs)
inductive TypeFieldsWF : Scope → List String → List (String × CTy) → Prop where
  | nil : TypeFieldsWF s bound []
  | cons : CWF s bound r → TypeFieldsWF s bound fs → TypeFieldsWF s bound ((t, r) :: fs)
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
  | thunk : Included captures captures' → SubC r r' →
      SubV (.thunk captures r) (.thunk captures' r')
inductive SubC : CTy → CTy → Prop where
  | refl : SubC r r
  | trans : SubC r s → SubC s t → SubC r t
  | ret : SubV a b → SubC (.ret a) (.ret b)
  | fn : Included es fs → SubVs vs₂ vs₁ → SubCs cs₂ cs₁ → SubC r₁ r₂ →
      SubC (.fn es vs₁ cs₁ r₁) (.fn fs vs₂ cs₂ r₂)
  | bundle : SubFields fs gs → SubC (.bundle fs) (.bundle gs)
  /- A handler's `for` list is a set: the order of its caps does not matter (spec :287). -/
  | handler : caps.Perm caps' → SubC (.handler r caps) (.handler r caps')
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

abbrev Pat := Core.Pat
abbrev CasePattern := Core.CasePattern

mutual
inductive Val where
  | var (index : Nat)
  | tag (name : String)
  | tuple (fields : List Val)
  | thunk (body : Comp)
  | roll (payload : Val)
  | unroll (value : Val)
  | cap (boundary : Nat) (slot cap : String)
  deriving Repr, BEq
inductive Comp where
  | var (index : Nat)
  | ret (value : Val)
  | letE (first body : Comp)
  | force (value : Val)
  | fn (effects : EffectSet) (values : List VTy) (computations : List CTy) (body : Comp)
  | app (callee : Comp) (values : List Val) (computations : List Comp)
  | global (name : String) (capabilities : List Val)
  | bundle (fields : List (String × Comp))
  | bundleApp (target : Comp) (tag : String)
  | matchE (value : Val) (cases : List (Pat × Comp))
  | dup (value : Val) (body : Comp)
  | drop (value : Val)
  | handler (result : VTy) (clauses : List Clause)
  | withE (bindings : List Binding) (body : Comp)
  | perform (cap : Val) (operation : String) (args : List Val)
  | abort (value : Val)
  | abortAt (boundary : Nat) (value : Val)
  | frame (boundary : Nat) (names : List (String × String)) (clauses : List Clause) (body : Comp)
  deriving Repr, BEq
inductive Clause where
  | mk (cap op : String) (params : List VTy) (body : Comp)
  deriving Repr, BEq
inductive Binding where
  | mk (names : List (String × String)) (handler : Comp)
  deriving Repr, BEq
end

def Binding.names : Binding → List (String × String)
  | .mk ns _ => ns

def Bindings.names : List Binding → List (String × String)
  | [] => []
  | b :: bs => b.names ++ Bindings.names bs

def unrollValue : Val → Val
  | .roll v => v
  | v => .unroll v

mutual
def Val.rename (ρv ρc : Nat → Nat) : Val → Val
  | .var i => .var (ρv i)
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.rename ρv ρc vs)
  | .thunk b => .thunk (b.rename ρv ρc)
  | .roll w => .roll (w.rename ρv ρc)
  | .unroll w => .unroll (w.rename ρv ρc)
  | .cap k n t => .cap k n t
def Vals.rename (ρv ρc : Nat → Nat) : List Val → List Val
  | [] => []
  | w :: ws => (w.rename ρv ρc) :: Vals.rename ρv ρc ws
def Comp.rename (ρv ρc : Nat → Nat) : Comp → Comp
  | .var i => .var (ρc i)
  | .ret w => .ret (w.rename ρv ρc)
  | .letE b d => .letE (b.rename ρv ρc) (d.rename (upRen 1 ρv) (upRen 0 ρc))
  | .force w => .force (w.rename ρv ρc)
  | .fn es ts rs b => .fn es ts rs (b.rename (upRen ts.length ρv) (upRen rs.length ρc))
  | .app f ws ds => .app (f.rename ρv ρc) (Vals.rename ρv ρc ws) (Comps.rename ρv ρc ds)
  | .global n gs => .global n (Vals.rename ρv ρc gs)
  | .bundle fs => .bundle (Fields.rename ρv ρc fs)
  | .bundleApp b t => .bundleApp (b.rename ρv ρc) t
  | .matchE w bs => .matchE (w.rename ρv ρc) (Cases.rename ρv ρc bs)
  | .dup w b => .dup (w.rename ρv ρc) (b.rename (upRen 1 ρv) (upRen 0 ρc))
  | .drop w => .drop (w.rename ρv ρc)
  | .handler r cs => .handler r (Clauses.rename ρv ρc cs)
  | .withE bs b => .withE (Bindings.rename ρv ρc bs)
      (b.rename (upRen (Bindings.names bs).length ρv) (upRen 0 ρc))
  | .perform w op ws => .perform (w.rename ρv ρc) op (Vals.rename ρv ρc ws)
  | .abort w => .abort (w.rename ρv ρc)
  | .abortAt k w => .abortAt k (w.rename ρv ρc)
  | .frame k ns cs b => .frame k ns (Clauses.rename ρv ρc cs) (b.rename ρv ρc)
def Comps.rename (ρv ρc : Nat → Nat) : List Comp → List Comp
  | [] => []
  | b :: bs => (b.rename ρv ρc) :: Comps.rename ρv ρc bs
def Fields.rename (ρv ρc : Nat → Nat) : List (String × Comp) → List (String × Comp)
  | [] => []
  | (t, b) :: fs => (t, (b.rename ρv ρc)) :: Fields.rename ρv ρc fs
def Cases.rename (ρv ρc : Nat → Nat) : List (Pat × Comp) → List (Pat × Comp)
  | [] => []
  | (p, b) :: bs => (p, (b.rename (upRen p.arity ρv) (upRen 0 ρc))) :: Cases.rename ρv ρc bs
def Clauses.rename (ρv ρc : Nat → Nat) : List Clause → List Clause
  | [] => []
  | .mk n op ts b :: cs =>
      .mk n op ts (b.rename (upRen ts.length ρv) (upRen 0 ρc)) :: Clauses.rename ρv ρc cs
def Bindings.rename (ρv ρc : Nat → Nat) : List Binding → List Binding
  | [] => []
  | .mk ns b :: bs => .mk ns (b.rename ρv ρc) :: Bindings.rename ρv ρc bs
end

mutual
def Val.scopeSubst (σ : Nat → Scope) : Val → Val
  | .var i => .var i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.scopeSubst σ vs)
  | .thunk b => .thunk (b.scopeSubst σ)
  | .roll w => .roll (w.scopeSubst σ)
  | .unroll w => .unroll (w.scopeSubst σ)
  | .cap k n t => .cap k n t
def Vals.scopeSubst (σ : Nat → Scope) : List Val → List Val
  | [] => []
  | w :: ws => (w.scopeSubst σ) :: Vals.scopeSubst σ ws
def Comp.scopeSubst (σ : Nat → Scope) : Comp → Comp
  | .var i => .var i
  | .ret w => .ret (w.scopeSubst σ)
  | .letE b d => .letE (b.scopeSubst σ) (d.scopeSubst σ)
  | .force w => .force (w.scopeSubst σ)
  | .fn es ts rs b => .fn es (VTys.scopeSubst σ ts) (CTys.scopeSubst σ rs)
      (b.scopeSubst (upScopeSubst σ))
  | .app f ws ds => .app (f.scopeSubst σ) (Vals.scopeSubst σ ws) (Comps.scopeSubst σ ds)
  | .global n gs => .global n (Vals.scopeSubst σ gs)
  | .bundle fs => .bundle (Fields.scopeSubst σ fs)
  | .bundleApp b t => .bundleApp (b.scopeSubst σ) t
  | .matchE w bs => .matchE (w.scopeSubst σ) (Cases.scopeSubst σ bs)
  | .dup w b => .dup (w.scopeSubst σ) (b.scopeSubst σ)
  | .drop w => .drop (w.scopeSubst σ)
  | .handler r cs => .handler (r.scopeSubst σ) (Clauses.scopeSubst σ cs)
  | .withE bs b => .withE (Bindings.scopeSubst σ bs)
      (b.scopeSubst σ)
  | .perform w op ws => .perform (w.scopeSubst σ) op (Vals.scopeSubst σ ws)
  | .abort w => .abort (w.scopeSubst σ)
  | .abortAt k w => .abortAt k (w.scopeSubst σ)
  | .frame k ns cs b => .frame k ns (Clauses.scopeSubst σ cs) (b.scopeSubst σ)
def Comps.scopeSubst (σ : Nat → Scope) : List Comp → List Comp
  | [] => []
  | b :: bs => (b.scopeSubst σ) :: Comps.scopeSubst σ bs
def Fields.scopeSubst (σ : Nat → Scope) : List (String × Comp) → List (String × Comp)
  | [] => []
  | (t, b) :: fs => (t, (b.scopeSubst σ)) :: Fields.scopeSubst σ fs
def Cases.scopeSubst (σ : Nat → Scope) : List (Pat × Comp) → List (Pat × Comp)
  | [] => []
  | (p, b) :: bs => (p, (b.scopeSubst σ)) :: Cases.scopeSubst σ bs
def Clauses.scopeSubst (σ : Nat → Scope) : List Clause → List Clause
  | [] => []
  | .mk n op ts b :: cs =>
      .mk n op (VTys.scopeSubst σ ts) (b.scopeSubst σ) :: Clauses.scopeSubst σ cs
def Bindings.scopeSubst (σ : Nat → Scope) : List Binding → List Binding
  | [] => []
  | .mk ns b :: bs => .mk ns (b.scopeSubst σ) :: Bindings.scopeSubst σ bs
end

def upVal (nv nc : Nat) (σ : Nat → Val) (i : Nat) : Val :=
  if i < nv then .var i else (σ (i - nv)).rename (nv + ·) (nc + ·)

def upComp (nv nc : Nat) (σ : Nat → Comp) (i : Nat) : Comp :=
  if i < nc then .var i else (σ (i - nc)).rename (nv + ·) (nc + ·)

def upCallVal (nv nc : Nat) (σ : Nat → Val) (i : Nat) : Val :=
  if i < nv then .var i else
    ((σ (i - nv)).rename (nv + ·) (nc + ·)).scopeSubst fun k => [.call (k + 1)]

def upCallComp (nv nc : Nat) (σ : Nat → Comp) (i : Nat) : Comp :=
  if i < nc then .var i else
    ((σ (i - nc)).rename (nv + ·) (nc + ·)).scopeSubst fun k => [.call (k + 1)]


mutual
def Val.subst (σv : Nat → Val) (σc : Nat → Comp) : Val → Val
  | .var i => σv i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.subst σv σc vs)
  | .thunk b => .thunk (b.subst σv σc)
  | .roll w => .roll (w.subst σv σc)
  | .unroll w => unrollValue (w.subst σv σc)
  | .cap k n t => .cap k n t
def Vals.subst (σv : Nat → Val) (σc : Nat → Comp) : List Val → List Val
  | [] => []
  | w :: ws => (w.subst σv σc) :: Vals.subst σv σc ws
def Comp.subst (σv : Nat → Val) (σc : Nat → Comp) : Comp → Comp
  | .var i => σc i
  | .ret w => .ret (w.subst σv σc)
  | .letE b d => .letE (b.subst σv σc) (d.subst (upVal 1 0 σv) (upComp 1 0 σc))
  | .force w => .force (w.subst σv σc)
  | .fn es ts rs b => .fn es ts rs (b.subst (upCallVal ts.length rs.length σv) (upCallComp ts.length rs.length σc))
  | .app f ws ds => .app (f.subst σv σc) (Vals.subst σv σc ws) (Comps.subst σv σc ds)
  | .global n gs => .global n (Vals.subst σv σc gs)
  | .bundle fs => .bundle (Fields.subst σv σc fs)
  | .bundleApp b t => .bundleApp (b.subst σv σc) t
  | .matchE w bs => .matchE (w.subst σv σc) (Cases.subst σv σc bs)
  | .dup w b => .dup (w.subst σv σc) (b.subst (upVal 1 0 σv) (upComp 1 0 σc))
  | .drop w => .drop (w.subst σv σc)
  | .handler r cs => .handler r (Clauses.subst σv σc cs)
  | .withE bs b => .withE (Bindings.subst σv σc bs)
      (b.subst (upVal (Bindings.names bs).length 0 σv) (upComp (Bindings.names bs).length 0 σc))
  | .perform w op ws => .perform (w.subst σv σc) op (Vals.subst σv σc ws)
  | .abort w => .abort (w.subst σv σc)
  | .abortAt k w => .abortAt k (w.subst σv σc)
  | .frame k ns cs b => .frame k ns (Clauses.subst σv σc cs) (b.subst σv σc)
def Comps.subst (σv : Nat → Val) (σc : Nat → Comp) : List Comp → List Comp
  | [] => []
  | b :: bs => (b.subst σv σc) :: Comps.subst σv σc bs
def Fields.subst (σv : Nat → Val) (σc : Nat → Comp) : List (String × Comp) → List (String × Comp)
  | [] => []
  | (t, b) :: fs => (t, (b.subst σv σc)) :: Fields.subst σv σc fs
def Cases.subst (σv : Nat → Val) (σc : Nat → Comp) : List (Pat × Comp) → List (Pat × Comp)
  | [] => []
  | (p, b) :: bs => (p, (b.subst (upVal p.arity 0 σv) (upComp p.arity 0 σc))) :: Cases.subst σv σc bs
def Clauses.subst (σv : Nat → Val) (σc : Nat → Comp) : List Clause → List Clause
  | [] => []
  | .mk n op ts b :: cs =>
      .mk n op ts (b.subst (upVal ts.length 0 σv) (upComp ts.length 0 σc)) :: Clauses.subst σv σc cs
def Bindings.subst (σv : Nat → Val) (σc : Nat → Comp) : List Binding → List Binding
  | [] => []
  | .mk ns b :: bs => .mk ns (b.subst σv σc) :: Bindings.subst σv σc bs
end

mutual
def Val.labelAbort (l : Nat) : Val → Val
  | .var i => .var i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.labelAbort l vs)
  | .thunk b => .thunk (b.labelAbort l)
  | .roll w => .roll (w.labelAbort l)
  | .unroll w => .unroll (w.labelAbort l)
  | .cap k n t => .cap k n t
def Vals.labelAbort (l : Nat) : List Val → List Val
  | [] => []
  | w :: ws => (w.labelAbort l) :: Vals.labelAbort l ws
def Comp.labelAbort (l : Nat) : Comp → Comp
  | .var i => .var i
  | .ret w => .ret (w.labelAbort l)
  | .letE b d => .letE (b.labelAbort l) (d.labelAbort l)
  | .force w => .force (w.labelAbort l)
  | .fn es ts rs b => .fn es ts rs (b.labelAbort l)
  | .app f ws ds => .app (f.labelAbort l) (Vals.labelAbort l ws) (Comps.labelAbort l ds)
  | .global n gs => .global n (Vals.labelAbort l gs)
  | .bundle fs => .bundle (Fields.labelAbort l fs)
  | .bundleApp b t => .bundleApp (b.labelAbort l) t
  | .matchE w bs => .matchE (w.labelAbort l) (Cases.labelAbort l bs)
  | .dup w b => .dup (w.labelAbort l) (b.labelAbort l)
  | .drop w => .drop (w.labelAbort l)
  | .handler r cs => .handler r cs
  | .withE bs b => .withE (Bindings.labelAbort l bs)
      (b.labelAbort l)
  | .perform w op ws => .perform (w.labelAbort l) op (Vals.labelAbort l ws)
  | .abort w => .abortAt l (w.labelAbort l)
  | .abortAt k w => .abortAt k (w.labelAbort l)
  | .frame k ns cs b => .frame k ns (Clauses.labelAbort l cs) (b.labelAbort l)
def Comps.labelAbort (l : Nat) : List Comp → List Comp
  | [] => []
  | b :: bs => (b.labelAbort l) :: Comps.labelAbort l bs
def Fields.labelAbort (l : Nat) : List (String × Comp) → List (String × Comp)
  | [] => []
  | (t, b) :: fs => (t, (b.labelAbort l)) :: Fields.labelAbort l fs
def Cases.labelAbort (l : Nat) : List (Pat × Comp) → List (Pat × Comp)
  | [] => []
  | (p, b) :: bs => (p, (b.labelAbort l)) :: Cases.labelAbort l bs
def Clauses.labelAbort (l : Nat) : List Clause → List Clause
  | [] => []
  | .mk n op ts b :: cs =>
      .mk n op ts (b.labelAbort l) :: Clauses.labelAbort l cs
def Bindings.labelAbort (l : Nat) : List Binding → List Binding
  | [] => []
  | .mk ns b :: bs => .mk ns (b.labelAbort l) :: Bindings.labelAbort l bs
end

mutual
def Val.specialize (refs : List CapRef) : Val → Val
  | .var i => .var i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.specialize refs vs)
  | .thunk b => .thunk (b.specialize refs)
  | .roll w => .roll (w.specialize refs)
  | .unroll w => .unroll (w.specialize refs)
  | .cap k n t => .cap k n t
def Vals.specialize (refs : List CapRef) : List Val → List Val
  | [] => []
  | w :: ws => (w.specialize refs) :: Vals.specialize refs ws
def Comp.specialize (refs : List CapRef) : Comp → Comp
  | .var i => .var i
  | .ret w => .ret (w.specialize refs)
  | .letE b d => .letE (b.specialize refs) (d.specialize refs)
  | .force w => .force (w.specialize refs)
  | .fn es ts rs b => .fn (es.map (specializeRef refs)) (VTys.specialize refs ts) (CTys.specialize refs rs) (b.specialize refs)
  | .app f ws ds => .app (f.specialize refs) (Vals.specialize refs ws) (Comps.specialize refs ds)
  | .global n gs => .global n (Vals.specialize refs gs)
  | .bundle fs => .bundle (Fields.specialize refs fs)
  | .bundleApp b t => .bundleApp (b.specialize refs) t
  | .matchE w bs => .matchE (w.specialize refs) (Cases.specialize refs bs)
  | .dup w b => .dup (w.specialize refs) (b.specialize refs)
  | .drop w => .drop (w.specialize refs)
  | .handler r cs => .handler (r.specialize refs) (Clauses.specialize refs cs)
  | .withE bs b => .withE (Bindings.specialize refs bs)
      (b.specialize refs)
  | .perform w op ws => .perform (w.specialize refs) op (Vals.specialize refs ws)
  | .abort w => .abort (w.specialize refs)
  | .abortAt k w => .abortAt k (w.specialize refs)
  | .frame k ns cs b => .frame k ns (Clauses.specialize refs cs) (b.specialize refs)
def Comps.specialize (refs : List CapRef) : List Comp → List Comp
  | [] => []
  | b :: bs => (b.specialize refs) :: Comps.specialize refs bs
def Fields.specialize (refs : List CapRef) : List (String × Comp) → List (String × Comp)
  | [] => []
  | (t, b) :: fs => (t, (b.specialize refs)) :: Fields.specialize refs fs
def Cases.specialize (refs : List CapRef) : List (Pat × Comp) → List (Pat × Comp)
  | [] => []
  | (p, b) :: bs => (p, (b.specialize refs)) :: Cases.specialize refs bs
def Clauses.specialize (refs : List CapRef) : List Clause → List Clause
  | [] => []
  | .mk n op ts b :: cs =>
      .mk n op (VTys.specialize refs ts) (b.specialize refs) :: Clauses.specialize refs cs
def Bindings.specialize (refs : List CapRef) : List Binding → List Binding
  | [] => []
  | .mk ns b :: bs => .mk ns (b.specialize refs) :: Bindings.specialize refs bs
end

def valueArgs (vs : List Val) (i : Nat) : Val :=
  (vs[i]?).getD (.var (i - vs.length))

def compArgs (cs : List Comp) (i : Nat) : Comp :=
  (cs[i]?).getD (.var (i - cs.length))

/- Parameters and pattern captures occupy the prefix in source order. -/
def instantiate (body : Comp) (vs : List Val) (cs : List Comp) : Comp :=
  body.subst (valueArgs vs) (compArgs cs)

mutual
def VTy.labels : VTy → List Nat
  | .tag _ | .never | .var _ => []
  | .tuple ts => VTys.labels ts
  | .union a b => a.labels ++ b.labels
  | .mu _ t => t.labels
  | .thunk s r => Scope.labels s ++ r.labels
  | .cap c => c.labels
def VTys.labels : List VTy → List Nat
  | [] => []
  | t :: ts => t.labels ++ VTys.labels ts
def CTy.labels : CTy → List Nat
  | .ret t => t.labels
  | .fn es vs cs r => es.flatMap Effects.CapRef.labels ++ VTys.labels vs ++
      CTys.labels cs ++ r.labels
  | .bundle fs => TypeFields.labels fs
  | .handler r _ => r.labels
def CTys.labels : List CTy → List Nat
  | [] => []
  | r :: rs => r.labels ++ CTys.labels rs
def TypeFields.labels : List (String × CTy) → List Nat
  | [] => []
  | (_, r) :: fs => r.labels ++ TypeFields.labels fs
end

mutual
def Val.labels : Val → List Nat
  | .var _ | .tag _ => []
  | .tuple vs => Vals.labels vs
  | .thunk c => c.labels
  | .roll v | .unroll v => v.labels
  | .cap l _ _ => [l]
def Vals.labels : List Val → List Nat
  | [] => []
  | v :: vs => v.labels ++ Vals.labels vs
def Comp.labels : Comp → List Nat
  | .var _ => []
  | .ret v | .force v | .abort v | .drop v => v.labels
  | .letE c b => c.labels ++ b.labels
  | .fn es vs cs b => es.flatMap Effects.CapRef.labels ++ VTys.labels vs ++
      CTys.labels cs ++ b.labels
  | .app f vs cs => f.labels ++ Vals.labels vs ++ Comps.labels cs
  | .global _ caps => Vals.labels caps
  | .bundle fs => Fields.labels fs
  | .bundleApp c _ => c.labels
  | .matchE v bs => v.labels ++ Cases.labels bs
  | .dup v b => v.labels ++ b.labels
  | .handler r cs => r.labels ++ Clauses.labels cs
  | .withE bs b => Bindings.labels bs ++ b.labels
  | .perform c _ vs => c.labels ++ Vals.labels vs
  | .abortAt l v => l :: v.labels
  | .frame l _ cs b => l :: (Clauses.labels cs ++ b.labels)
def Comps.labels : List Comp → List Nat
  | [] => []
  | c :: cs => c.labels ++ Comps.labels cs
def Fields.labels : List (String × Comp) → List Nat
  | [] => []
  | (_, c) :: fs => c.labels ++ Fields.labels fs
def Cases.labels : List (Pat × Comp) → List Nat
  | [] => []
  | (_, b) :: bs => b.labels ++ Cases.labels bs
def Clauses.labels : List Clause → List Nat
  | [] => []
  | .mk _ _ ts b :: cs => VTys.labels ts ++ b.labels ++ Clauses.labels cs
def Bindings.labels : List Binding → List Nat
  | [] => []
  | .mk _ c :: bs => c.labels ++ Bindings.labels bs
end

def Fresh (l : Nat) (c : Comp) : Prop := l ∉ c.labels

abbrev capRefs := Effects.capRefs
def capScope (l : Nat) (ns : List (String × String)) : Scope :=
  (capRefs l ns).map Resource.capability

def capValues (l : Nat) (ns : List (String × String)) : List Val :=
  ns.map fun (a, c) => .cap l a c

/- The block body binds its capability names as values, in the order of `capValues`. -/
def capTypes (l : Nat) (ns : List (String × String)) : List VTy :=
  ns.map fun (a, c) => .cap (.local l a c)

def parameterRefs (caps : List String) : EffectSet :=
  caps.zipIdx |>.map fun (c, i) => .parameter i c

def refScope (refs : EffectSet) : Scope := refs.map Resource.capability

def References (caps : List String) (refs : EffectSet) : Prop :=
  refs.map Effects.CapRef.cap = caps

structure Operation where
  name : String
  params : List VTy
  result : VTy
  abortable : Bool
  deriving Repr, BEq

structure Capability where
  name : String
  operations : List Operation
  deriving Repr, BEq

structure FunctionSig where
  name : String
  capabilities : List String
  effects : EffectSet
  values : List VTy
  computations : List CTy
  result : CTy
  deriving Repr, BEq

structure Decl extends FunctionSig where
  body : Comp
  deriving Repr, BEq

structure Signature where
  capabilities : List Capability
  functions : List FunctionSig
  deriving Repr, BEq

structure Program where
  capabilities : List Capability
  declarations : List Decl
  deriving Repr, BEq

def Program.signature (p : Program) : Signature :=
  ⟨p.capabilities, p.declarations.map Decl.toFunctionSig⟩

def FunctionSig.type (f : FunctionSig) (refs : EffectSet) : CTy :=
  (CTy.fn f.effects f.values f.computations f.result).specialize refs

def Decl.toFn (d : Decl) (refs : EffectSet) : Comp :=
  (Comp.fn d.effects d.values d.computations d.body).specialize refs

abbrev AbortEnv := List (Nat × VTy)

/- A thunk body sees the abort boundaries among its captures. -/
noncomputable def AbortEnv.restrict (A : AbortEnv) (captures : Scope) : AbortEnv := by
  classical exact A.filter fun e => decide (Resource.abort e.1 ∈ captures)

theorem AbortEnv.lookup_cons_self (A : AbortEnv) (l : Nat) (r : VTy) :
    ((l, r) :: A).lookup l = some r := by
  simp [List.lookup]

theorem AbortEnv.lookup_cons_ne (A : AbortEnv) {k l : Nat} (r : VTy) (h : k ≠ l) :
    ((l, r) :: A).lookup k = A.lookup k := by
  have : (k == l) = false := by simpa using h
  simp [List.lookup, this]

theorem AbortEnv.lookup_mem {A : AbortEnv} {l : Nat} {t : VTy} (h : A.lookup l = some t) :
    (l, t) ∈ A := by
  induction A with
  | nil => simp [List.lookup] at h
  | cons e A ih =>
    obtain ⟨k, u⟩ := e
    by_cases hk : l = k
    · subst hk; rw [AbortEnv.lookup_cons_self] at h; cases h; exact List.mem_cons_self
    · rw [AbortEnv.lookup_cons_ne A u hk] at h; exact List.mem_cons_of_mem _ (ih h)

theorem AbortEnv.mem_restrict {A : AbortEnv} {captures : Scope} {e : Nat × VTy} :
    e ∈ AbortEnv.restrict A captures ↔ e ∈ A ∧ Resource.abort e.1 ∈ captures := by
  classical
  unfold AbortEnv.restrict
  simp

theorem AbortEnv.restrict_cons_mem (A : AbortEnv) {c : Scope} {e : Nat × VTy}
    (h : Resource.abort e.1 ∈ c) : AbortEnv.restrict (e :: A) c = e :: AbortEnv.restrict A c := by
  classical
  unfold AbortEnv.restrict
  simp [h]

theorem AbortEnv.restrict_cons_not (A : AbortEnv) {c : Scope} {e : Nat × VTy}
    (h : Resource.abort e.1 ∉ c) : AbortEnv.restrict (e :: A) c = AbortEnv.restrict A c := by
  classical
  unfold AbortEnv.restrict
  simp [h]

theorem AbortEnv.lookup_restrict {A : AbortEnv} {c : Scope} {l : Nat} (hl : Resource.abort l ∈ c) :
    (AbortEnv.restrict A c).lookup l = A.lookup l := by
  induction A with
  | nil => rfl
  | cons e A ih =>
    obtain ⟨k, u⟩ := e
    by_cases hk : l = k
    · subst hk
      rw [AbortEnv.restrict_cons_mem A hl, AbortEnv.lookup_cons_self, AbortEnv.lookup_cons_self]
    · rw [AbortEnv.lookup_cons_ne A u hk]
      by_cases hm : Resource.abort k ∈ c
      · rw [AbortEnv.restrict_cons_mem A hm, AbortEnv.lookup_cons_ne _ u hk, ih]
      · rw [AbortEnv.restrict_cons_not A hm, ih]

theorem AbortEnv.lookup_restrict_some {A : AbortEnv} {c : Scope} {l : Nat} {t : VTy}
    (h : (AbortEnv.restrict A c).lookup l = some t) : A.lookup l = some t ∧ Resource.abort l ∈ c := by
  have hm := (AbortEnv.mem_restrict.mp (AbortEnv.lookup_mem h)).2
  exact ⟨by rw [← AbortEnv.lookup_restrict hm]; exact h, hm⟩

def OperationAt (sig : Signature) (cap op : String) (o : Operation) : Prop :=
  ∃ d ∈ sig.capabilities, d.name = cap ∧ o ∈ d.operations ∧ o.name = op

def Signature.WellFormed (sig : Signature) : Prop :=
  (sig.capabilities.map Capability.name).Nodup ∧
  (sig.functions.map FunctionSig.name).Nodup ∧
  ∀ d ∈ sig.capabilities,
    (d.operations.map Operation.name).Nodup ∧ (∀ o ∈ d.operations,
      VWFs [] [] o.params ∧ VWF [] [] o.result) ∧
    /- A cap declares at least one operation (spec :138). -/
    d.operations ≠ []

/- Each computation variable records the resources its use requires: the call scope it
was bound in, or after `openCall` the caller's scope. -/
abbrev ComputationContext := List (Scope × CTy)

def enterContext (pc : Scope) (params : List CTy) (outer : ComputationContext) :
    ComputationContext :=
  params.map (fun r => (.call 0 :: Scope.shift pc, r.shift)) ++
    outer.map (fun (sc, r) => (Scope.shift sc, r.shift))

def shiftAbortEnv (A : AbortEnv) : AbortEnv := A.map fun (l, r) => (l, r.shift)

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

/- Patterns observe neither thunk code nor a capability's resource reference. -/
mutual
inductive Shape : VTy → Val → Prop where
  | tag : Shape (.tag t) (.tag t)
  | tuple : Shapes ts vs → Shape (.tuple ts) (.tuple vs)
  | thunk : Shape (.thunk captures r) (.thunk c)
  | cap : Shape (.cap ref) (.cap l a c)
  | roll : Shape (t.subst x (.mu x t)) v → Shape (.mu x t) (.roll v)
  | sub : Shape t v → SubV t u → Shape u v
inductive Shapes : List VTy → List Val → Prop where
  | nil : Shapes [] []
  | cons : Shape t v → Shapes ts vs → Shapes (t :: ts) (v :: vs)
end

def Exhaustive (t : VTy) (cases : List (Pat × Comp)) : Prop :=
  ∀ v, Shape t v → ∃ p b captures, (p, b) ∈ cases ∧ Matches p v captures

def VTy.field (t : VTy) (i : Nat) : VTy :=
  match t with
  | .tuple ts => (ts[i]?).getD .never
  | .union a b => .union (a.field i) (b.field i)
  | _ => .never

mutual
def patternBindings : Pat → VTy → List VTy
  | .tag _, _ => []
  | .capture, t => [t]
  | .tuple ps, t => patternFields ps t 0
def patternFields : List Pat → VTy → Nat → List VTy
  | [], _, _ => []
  | p :: ps, t, i => patternBindings p (t.field i) ++ patternFields ps t (i + 1)
end

/- A handler implements each operation of each cap by one clause (spec :285, :372). -/
def Clause.key : Clause → String × String
  | .mk cap op _ _ => (cap, op)

def Clauses.keys (cs : List Clause) : List (String × String) := cs.map Clause.key

mutual
inductive ValTy (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → Val → VTy → Prop where
  | var : Γ[i]? = some t → VWF s [] t → ValTy sig s A Γ Δ (.var i) t
  | tag : ValTy sig s A Γ Δ (.tag t) (.tag t)
  | cap : Resource.capability (.local l a c) ∈ s →
      ValTy sig s A Γ Δ (.cap l a c) (.cap (.local l a c))
  | tuple : ValsTy sig s A Γ Δ vs ts → ValTy sig s A Γ Δ (.tuple vs) (.tuple ts)
  | thunk : Included captures s → CWF captures [] r →
      CompTy sig captures (AbortEnv.restrict A captures) Γ Δ (captures.filterMap fun r =>
        match r with | .capability c => some c | _ => none) c r →
      ValTy sig s A Γ Δ (.thunk c) (.thunk captures r)
  | roll : VWF s [] (.mu x t) → ValTy sig s A Γ Δ v (t.subst x (.mu x t)) →
      ValTy sig s A Γ Δ (.roll v) (.mu x t)
  | unroll : ValTy sig s A Γ Δ v (.mu x t) → VWF s [] (.mu x t) →
      VWF s [] (t.subst x (.mu x t)) →
      ValTy sig s A Γ Δ (.unroll v) (t.subst x (.mu x t))
  | sub : ValTy sig s A Γ Δ v t → SubV t u → VWF s [] u → ValTy sig s A Γ Δ v u
inductive CompTy (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → EffectSet → Comp → CTy → Prop where
  | var : Δ[i]? = some (sc, r) → Included sc s →
      Included r.effects es → CWF s [] r → CompTy sig s A Γ Δ es (.var i) r
  | ret : ValTy sig s A Γ Δ v t → CompTy sig s A Γ Δ es (.ret v) (.ret t)
  | letE : CompTy sig s A Γ Δ es c (.ret t) → CompTy sig s A (t :: Γ) Δ es b r →
      CompTy sig s A Γ Δ es (.letE c b) r
  | force : ValTy sig s A Γ Δ v (.thunk captures r) →
      CompTy sig s A Γ Δ es (.force v) r
  | fn (pc : Scope) : Included pc s → CWFs pc [] cs → CWF s [] (.fn fs vs cs r) →
      CompTy sig (Resource.call 0 :: Scope.shift s) (shiftAbortEnv A)
        ((vs ++ Γ).map VTy.shift) (enterContext pc cs Δ) fs b r.shift →
      CompTy sig s A Γ Δ es (.fn fs vs cs b) (.fn fs vs cs r)
  | app : CompTy sig s A Γ Δ es f (.fn fs ts rs r) → Included fs es →
      ValsTy sig s A Γ Δ vs ts → CompsTy sig s A Γ Δ cs rs →
      CompTy sig s A Γ Δ es (.app f vs cs) r
  | global : f ∈ sig.functions → References f.capabilities refs →
      ValsTy sig s A Γ Δ caps (refs.map VTy.cap) →
      Included (refScope refs) s → CWF s [] (f.type refs) →
      CompTy sig s A Γ Δ es (.global f.name caps) (f.type refs)
  | bundle : FieldsTy sig s A Γ Δ es fs ts → (fs.map Prod.fst).Nodup →
      CompTy sig s A Γ Δ es (.bundle fs) (.bundle ts)
  | bundleApp : CompTy sig s A Γ Δ es c (.bundle ts) → (tag, r) ∈ ts →
      CompTy sig s A Γ Δ es (.bundleApp c tag) r
  | matchE : ValTy sig s A Γ Δ v t → Exhaustive t bs → CasesTy sig s A Γ Δ es t bs r →
      CompTy sig s A Γ Δ es (.matchE v bs) r
  | dup : ValTy sig s A Γ Δ v t → CompTy sig s A (t :: Γ) Δ es b r →
      CompTy sig s A Γ Δ es (.dup v b) r
  | drop : ValTy sig s A Γ Δ v t → CompTy sig s A Γ Δ es (.drop v) (.ret (.tuple []))
  | handler : VWF s [] r → caps.Nodup → ClausesTy sig s A Γ Δ es r cs caps →
      CompTy sig s A Γ Δ es (.handler r cs) (.handler r caps)
  | withE (L : List Nat) : VWF s [] r → ((Bindings.names bs).map Prod.fst).Nodup →
      BlockHandlersIndependent sig s A Γ Δ es r bs →
      (∀ l, l ∉ L → l ∉ Scope.labels s →
        CompTy sig (capScope l (Bindings.names bs) ++ s) A
          (capTypes l (Bindings.names bs) ++ Γ) Δ
          (capRefs l (Bindings.names bs) ++ es) b (.ret r)) →
      CompTy sig s A Γ Δ es (.withE bs b) (.ret r)
  | abortAt : A.lookup l = some r → Resource.abort l ∈ s → ValTy sig s A Γ Δ v r →
      CompTy sig s A Γ Δ es (.abortAt l v) (.ret t)
  | perform : ValTy sig s A Γ Δ c (.cap ref) →
      OperationAt sig ref.cap op o → ValsTy sig s A Γ Δ vs o.params →
      VWF (ResumptionScope s) [] o.result →
      CompTy sig s A Γ Δ es (.perform c op vs) (.ret o.result)
  | frame : l ∉ Scope.labels s → VWF s [] r → (ns.map Prod.fst).Nodup →
      FrameClausesTy sig (capScope l ns ++ s) A Γ Δ (capRefs l ns ++ es) l r cs ns →
      CompTy sig (Resource.abort l :: (capScope l ns ++ s)) ((l, r) :: A) Γ Δ
        (capRefs l ns ++ es) b (.ret r) →
      CompTy sig s A Γ Δ es (.frame l ns cs b) (.ret r)
  | sub : CompTy sig s A Γ Δ es c r → SubC r t → CWF s [] t →
      CompTy sig s A Γ Δ es c t
  | effects : CompTy sig s A Γ Δ es c r → Included es fs → CompTy sig s A Γ Δ fs c r
inductive ValsTy (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → List Val → List VTy → Prop where
  | nil : ValsTy sig s A Γ Δ [] []
  | cons : ValTy sig s A Γ Δ v t → ValsTy sig s A Γ Δ vs ts →
      ValsTy sig s A Γ Δ (v :: vs) (t :: ts)
inductive CompsTy (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → List Comp → List CTy → Prop where
  | nil : CompsTy sig s A Γ Δ [] []
  | cons : CompTy sig s A Γ Δ r.effects c r → CompsTy sig s A Γ Δ cs rs →
      CompsTy sig s A Γ Δ (c :: cs) (r :: rs)
inductive FieldsTy (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → EffectSet →
      List (String × Comp) → List (String × CTy) → Prop where
  | nil : FieldsTy sig s A Γ Δ es [] []
  | cons : CompTy sig s A Γ Δ es c r → FieldsTy sig s A Γ Δ es fs ts →
      FieldsTy sig s A Γ Δ es ((tag, c) :: fs) ((tag, r) :: ts)
inductive CasesTy (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → EffectSet →
      VTy → List (Pat × Comp) → CTy → Prop where
  | nil : CasesTy sig s A Γ Δ es t [] r
  | cons : CasePattern pat → CompTy sig s A (patternBindings pat t ++ Γ) Δ es b r →
      CasesTy sig s A Γ Δ es t bs r → CasesTy sig s A Γ Δ es t ((pat, b) :: bs) r
inductive ClausesTy (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → EffectSet →
      VTy → List Clause → List String → Prop where
  | mk (L : List Nat) :
      (∀ cap ∈ caps, ∃ d ∈ sig.capabilities, d.name = cap) →
      (∀ cap op ts b, Clause.mk cap op ts b ∈ cs →
        cap ∈ caps ∧ ∃ o, OperationAt sig cap op o ∧ ts = o.params) →
      (∀ cap ∈ caps, ∀ op o, OperationAt sig cap op o →
        ∃ b, Clause.mk cap op o.params b ∈ cs) →
      (∀ cap op o b, cap ∈ caps → OperationAt sig cap op o →
        Clause.mk cap op o.params b ∈ cs → ∀ l, l ∉ L → l ∉ Scope.labels s →
          CompTy sig (Resource.abort l :: s) ((l, r) :: A) (o.params ++ Γ) Δ es
            (b.labelAbort l) (.ret o.result)) →
      (Clauses.keys cs).Nodup →
      ClausesTy sig s A Γ Δ es r cs caps
inductive BlockHandlersIndependent (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → EffectSet → VTy → List Binding → Prop where
  | nil : BlockHandlersIndependent sig s A Γ Δ es r []
  | cons : CompTy sig s A Γ Δ es h (.handler r (ns.map Prod.snd)) →
      BlockHandlersIndependent sig s A Γ Δ es r bs →
      BlockHandlersIndependent sig s A Γ Δ es r (.mk ns h :: bs)
inductive FrameClausesTy (sig : Signature) :
    Scope → AbortEnv → List VTy → ComputationContext → EffectSet → Nat → VTy →
      List Clause → List (String × String) → Prop where
  | intro :
      (∀ a cap, (a, cap) ∈ ns → ∀ op o, OperationAt sig cap op o →
        ∃ b, Clause.mk a op o.params b ∈ cs) →
      (∀ a op ts b, Clause.mk a op ts b ∈ cs →
        ∃ cap o, (a, cap) ∈ ns ∧ OperationAt sig cap op o ∧ ts = o.params) →
      (∀ a cap op o b, (a, cap) ∈ ns → OperationAt sig cap op o →
        Clause.mk a op o.params b ∈ cs →
          CompTy sig (Resource.abort l :: s) ((l, r) :: A) (o.params ++ Γ) Δ es b (.ret o.result)) →
      (Clauses.keys cs).Nodup →
      FrameClausesTy sig s A Γ Δ es l r cs ns
end

/- Handler declarations are renamed to the block's named capability slots. -/
def installClause (l : Nat) (ns : List (String × String)) : Clause → List Clause
  | .mk cap op ts b => ns.filterMap fun (a, c) =>
      if c = cap then some (.mk a op ts (b.labelAbort l)) else none

def install (l : Nat) (ns : List (String × String)) : List Clause → List Clause
  | [] => []
  | c :: cs => installClause l ns c ++ install l ns cs

inductive Ready (l : Nat) : List Binding → List Clause → Prop where
  | nil : Ready l [] []
  | cons : Ready l bs rest →
      Ready l (.mk ns (.handler r cs) :: bs) (install l ns cs ++ rest)

inductive Terminal : Comp → Prop where
  | ret : Terminal (.ret v)
  | fn : Terminal (.fn es vs cs b)
  | bundle : Terminal (.bundle fs)
  | handler : Terminal (.handler r cs)

mutual
inductive ValueEval : Val → Val → Prop where
  | var : ValueEval (.var i) (.var i)
  | tag : ValueEval (.tag t) (.tag t)
  | tuple : ValuesEval vs ws → ValueEval (.tuple vs) (.tuple ws)
  | thunk : ValueEval (.thunk c) (.thunk c)
  | roll : ValueEval v w → ValueEval (.roll v) (.roll w)
  | unroll : ValueEval v (.roll w) → ValueEval (.unroll v) w
  | cap : ValueEval (.cap l a c) (.cap l a c)
inductive ValuesEval : List Val → List Val → Prop where
  | nil : ValuesEval [] []
  | cons : ValueEval v w → ValuesEval vs ws → ValuesEval (v :: vs) (w :: ws)
end

/- Outer operations can cross inner frames on the active evaluation spine. -/
inductive Context where
  | hole
  | letE (inner : Context) (body : Comp)
  | app (inner : Context) (values : List Val) (computations : List Comp)
  | bundleApp (inner : Context) (tag : String)
  | frame (boundary : Nat) (names : List (String × String)) (clauses : List Clause) (inner : Context)
  | binding (done : List Binding) (names : List (String × String))
      (inner : Context) (rest : List Binding) (body : Comp)

def Context.plug : Context → Comp → Comp
  | .hole, c => c
  | .letE e b, c => .letE (e.plug c) b
  | .app e vs cs, c => .app (e.plug c) vs cs
  | .bundleApp e t, c => .bundleApp (e.plug c) t
  | .frame l ns cs e, c => .frame l ns cs (e.plug c)
  | .binding done ns e rest b, c => .withE (done ++ (.mk ns (e.plug c) :: rest)) b

def HandlersDone (bs : List Binding) : Prop :=
  ∀ b ∈ bs, ∃ ns r cs, b = .mk ns (.handler r cs)

inductive Active : Context → Prop where
  | hole : Active .hole
  | letE : Active e → Active (.letE e b)
  | app : Active e → Active (.app e vs cs)
  | bundleApp : Active e → Active (.bundleApp e t)
  | frame : Active e → Active (.frame l ns cs e)
  | binding : HandlersDone done → Active e → Active (.binding done ns e rest b)

def Context.scope (s : Scope) : Context → Scope
  | .hole => s
  | .letE e _ | .app e _ _ | .bundleApp e _ => e.scope s
  | .frame l ns _ e => e.scope (Resource.abort l :: (capScope l ns ++ s))
  | .binding _ _ e _ _ => e.scope s

inductive CapValues : List Val → EffectSet → Prop where
  | nil : CapValues [] []
  | cons : CapValues vs refs →
      CapValues (.cap l a c :: vs) (.local l a c :: refs)

inductive Step (p : Program) : Scope → List Nat → Comp → Comp → Prop where
  | letReturn : Step p s allocated (.letE (.ret v) b) (instantiate b [v] [])
  | forceThunk : Step p s allocated (.force (.thunk c)) c
  | beta : vs.length = ts.length → cs.length = rs.length →
      Step p s allocated (.app (.fn es ts rs b) vs cs)
        (instantiate (b.scopeSubst (openCall s)) vs cs)
  | global : d ∈ p.declarations → References d.capabilities refs → CapValues caps refs →
      Step p s allocated (.global d.name caps) (d.toFn refs)
  | globalValues : ValuesEval caps caps' → caps ≠ caps' →
      Step p s allocated (.global n caps) (.global n caps')
  | bundleApp : (tag, c) ∈ fs → Step p s allocated (.bundleApp (.bundle fs) tag) c
  /- The scrutinee is already normal: `unroll (roll v)` is erased first (spec :363). -/
  | matchCase : ValueEval v v → bs = pre ++ (pat, b) :: post →
      (∀ p body, (p, body) ∈ pre → ¬ ∃ caps, Matches p v caps) →
      CasePattern pat → Matches pat v captures →
      Step p s allocated (.matchE v bs) (instantiate b captures [])
  | dup : Step p s allocated (.dup v b) (instantiate b [v] [])
  | drop : Step p s allocated (.drop v) (.ret (.tuple []))
  | forceValue : ValueEval v w → v ≠ w → Step p s allocated (.force v) (.force w)
  | matchValue : ValueEval v w → v ≠ w → Step p s allocated (.matchE v bs) (.matchE w bs)
  | destructure : l ∉ allocated → l ∉ Scope.labels s → Fresh l (.withE bs b) → Ready l bs cs →
      Step p s allocated (.withE bs b)
        (.frame l (Bindings.names bs) cs (instantiate b (capValues l (Bindings.names bs)) []))
  | perform : Active e → Clause.mk a op ts b ∈ cs → vs.length = ts.length →
      Step p s allocated (.frame l ns cs (e.plug (.perform (.cap l a cap) op vs)))
        (.frame l ns cs (e.plug (instantiate b vs [])))
  | performValue : ValueEval v w → v ≠ w →
      Step p s allocated (.perform v op vs) (.perform w op vs)
  | withReturn : Step p s allocated (.frame l ns cs (.ret v)) (.ret v)
  | abort : Active e → Step p s allocated (.frame l ns cs (e.plug (.abortAt l v))) (.ret v)
  | context : Active e → Step p (e.scope s) ((e.plug c).labels ++ allocated) c c' →
      Step p s allocated (e.plug c) (e.plug c')

end Lumo.Soundness.Unified
