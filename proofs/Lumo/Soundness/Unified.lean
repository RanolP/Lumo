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
  | bot_v
  | var (name : String)
  | mu (name : String) (body : VTy)
  | thunk (result : CTy)
  | cap (ref : CapRef)
  deriving Repr, BEq
inductive CTy where
  | ret (value : VTy)
  | fn (effects : EffectSet) (values : List VTy) (computations : List CTy) (result : CTy)
  | bundle (fields : List (String × CTy))
  | handler (result : VTy) (provides : List String)
  /- The computation bottom: a computation that eliminates a `bot_v` value never runs, so
  it has every computation type. -/
  | bot_c
  deriving Repr, BEq
end

def CTy.effects : CTy → EffectSet
  | .fn fs _ _ _ => fs
  | .ret _ | .bundle _ | .handler _ _ | .bot_c => []

mutual
def VTy.subst (self : VTy) (x : String) (replacement : VTy) : VTy :=
  match self with
  | .tag t => .tag t
  | .tuple ts => .tuple (VTys.subst x replacement ts)
  | .union t u => .union (t.subst x replacement) (u.subst x replacement)
  | .bot_v => .bot_v
  | .var y => if x = y then replacement else .var y
  | .mu y t => if x = y then .mu y t else .mu y (t.subst x replacement)
  | .cap c => .cap c
  | .thunk r => .thunk (r.subst x replacement)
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
  | .bot_c => .bot_c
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
  | .bot_v => .bot_v
  | .var y => .var y
  | .mu y t => .mu y (t.specialize refs)
  | .cap c => .cap (specializeRef refs c)
  | .thunk r => .thunk (r.specialize refs)
def VTys.specialize (refs : List CapRef) : List VTy → List VTy
  | [] => []
  | t :: ts => t.specialize refs :: VTys.specialize refs ts
def CTy.specialize (refs : List CapRef) : CTy → CTy
  | .ret t => .ret (t.specialize refs)
  | .fn es vs cs r => .fn (es.map (specializeRef refs)) (VTys.specialize refs vs)
      (CTys.specialize refs cs) (r.specialize refs)
  | .bundle fs => .bundle (TypeFields.specialize refs fs)
  | .handler r caps => .handler (r.specialize refs) caps
  | .bot_c => .bot_c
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
  | bot_v : VWF s bound .bot_v
  | var : x ∈ bound → VWF s bound (.var x)
  | mu : VWF s (x :: bound) t → VWF s bound (.mu x t)
  /- A thunk type names no locality: capture is a mode, tracked by the typing judgments (spec :180). -/
  | thunk : CWF s bound r → VWF s bound (.thunk r)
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
  | bot_c : CWF s bound .bot_c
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
  | bot_v : SubV .bot_v t
  | unionLeft : SubV a (.union a b)
  | unionRight : SubV b (.union a b)
  | unionElim : SubV a t → SubV b t → SubV (.union a b) t
  | tuple : SubVs ss ts → SubV (.tuple ss) (.tuple ts)
  | thunk : SubC r r' → SubV (.thunk r) (.thunk r')
inductive SubC : CTy → CTy → Prop where
  | refl : SubC r r
  | trans : SubC r s → SubC s t → SubC r t
  | ret : SubV a b → SubC (.ret a) (.ret b)
  | fn : Included es fs → SubVs vs₂ vs₁ → SubCs cs₂ cs₁ → SubC r₁ r₂ →
      SubC (.fn es vs₁ cs₁ r₁) (.fn fs vs₂ cs₂ r₂)
  | bundle : SubFields fs gs → SubC (.bundle fs) (.bundle gs)
  /- A handler's `for` list is a set: the order of its caps does not matter (spec :287). -/
  | handler : caps.Perm caps' → SubC (.handler r caps) (.handler r caps')
  | bot_c : SubC .bot_c r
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
  /- `roll` carries the mu type it builds, from the type ascription (spec :346). -/
  | roll (x : String) (body : VTy) (payload : Val)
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
  /- A block binds handlers in written order; each binding and the body see the
  capabilities of the bindings before them (spec :298). -/
  | withE (block : Block)
  | perform (cap : Val) (operation : String) (args : List Val)
  | abort (value : Val)
  | abortAt (boundary : Nat) (value : Val)
  /- A running block: the boundary, the installed slots and clauses, and the rest of the
  block (spec :373). -/
  | frame (boundary : Nat) (names : List (String × String)) (clauses : List Clause) (block : Block)
  deriving Repr, BEq
inductive Clause where
  | mk (cap op : String) (params : List VTy) (body : Comp)
  deriving Repr, BEq
inductive Block where
  | body (body : Comp)
  | bind (names : List (String × String)) (handler : Comp) (rest : Block)
  deriving Repr, BEq
end

def Block.names : Block → List (String × String)
  | .body _ => []
  | .bind ns _ k => ns ++ k.names

def unrollValue : Val → Val
  | .roll _ _ v => v
  | v => .unroll v

mutual
def Val.rename (ρv ρc : Nat → Nat) : Val → Val
  | .var i => .var (ρv i)
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.rename ρv ρc vs)
  | .thunk b => .thunk (b.rename ρv ρc)
  | .roll x t w => .roll x t (w.rename ρv ρc)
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
  | .withE k => .withE (k.rename ρv ρc)
  | .perform w op ws => .perform (w.rename ρv ρc) op (Vals.rename ρv ρc ws)
  | .abort w => .abort (w.rename ρv ρc)
  | .abortAt k w => .abortAt k (w.rename ρv ρc)
  | .frame l ns cs k => .frame l ns (Clauses.rename ρv ρc cs) (k.rename ρv ρc)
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
def Block.rename (ρv ρc : Nat → Nat) : Block → Block
  | .body b => .body (b.rename ρv ρc)
  | .bind ns h k => .bind ns (h.rename ρv ρc) (k.rename (upRen ns.length ρv) (upRen 0 ρc))
end


def upVal (nv nc : Nat) (σ : Nat → Val) (i : Nat) : Val :=
  if i < nv then .var i else (σ (i - nv)).rename (nv + ·) (nc + ·)

def upComp (nv nc : Nat) (σ : Nat → Comp) (i : Nat) : Comp :=
  if i < nc then .var i else (σ (i - nc)).rename (nv + ·) (nc + ·)



mutual
def Val.subst (σv : Nat → Val) (σc : Nat → Comp) : Val → Val
  | .var i => σv i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.subst σv σc vs)
  | .thunk b => .thunk (b.subst σv σc)
  | .roll x t w => .roll x t (w.subst σv σc)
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
  | .fn es ts rs b => .fn es ts rs (b.subst (upVal ts.length rs.length σv) (upComp ts.length rs.length σc))
  | .app f ws ds => .app (f.subst σv σc) (Vals.subst σv σc ws) (Comps.subst σv σc ds)
  | .global n gs => .global n (Vals.subst σv σc gs)
  | .bundle fs => .bundle (Fields.subst σv σc fs)
  | .bundleApp b t => .bundleApp (b.subst σv σc) t
  | .matchE w bs => .matchE (w.subst σv σc) (Cases.subst σv σc bs)
  | .dup w b => .dup (w.subst σv σc) (b.subst (upVal 1 0 σv) (upComp 1 0 σc))
  | .drop w => .drop (w.subst σv σc)
  | .handler r cs => .handler r (Clauses.subst σv σc cs)
  | .withE k => .withE (k.subst σv σc)
  | .perform w op ws => .perform (w.subst σv σc) op (Vals.subst σv σc ws)
  | .abort w => .abort (w.subst σv σc)
  | .abortAt k w => .abortAt k (w.subst σv σc)
  | .frame l ns cs k => .frame l ns (Clauses.subst σv σc cs) (k.subst σv σc)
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
def Block.subst (σv : Nat → Val) (σc : Nat → Comp) : Block → Block
  | .body b => .body (b.subst σv σc)
  | .bind ns h k => .bind ns (h.subst σv σc) (k.subst (upVal ns.length 0 σv) (upComp ns.length 0 σc))
end

mutual
def Val.labelAbort (l : Nat) : Val → Val
  | .var i => .var i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.labelAbort l vs)
  | .thunk b => .thunk (b.labelAbort l)
  | .roll x t w => .roll x t (w.labelAbort l)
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
  | .withE k => .withE (k.labelAbort l)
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
def Block.labelAbort (l : Nat) : Block → Block
  | .body b => .body (b.labelAbort l)
  | .bind ns h k => .bind ns (h.labelAbort l) (k.labelAbort l)
end

mutual
def Val.specialize (refs : List CapRef) : Val → Val
  | .var i => .var i
  | .tag t => .tag t
  | .tuple vs => .tuple (Vals.specialize refs vs)
  | .thunk b => .thunk (b.specialize refs)
  | .roll x t w => .roll x (t.specialize refs) (w.specialize refs)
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
  | .withE k => .withE (k.specialize refs)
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
def Block.specialize (refs : List CapRef) : Block → Block
  | .body b => .body (b.specialize refs)
  | .bind ns h k => .bind ns (h.specialize refs) (k.specialize refs)
end

def valueArgs (vs : List Val) (i : Nat) : Val :=
  (vs[i]?).getD (.var (i - vs.length))

def compArgs (cs : List Comp) (i : Nat) : Comp :=
  (cs[i]?).getD (.var (i - cs.length))

/- Parameters and pattern captures occupy the prefix in source order. -/
def instantiate (body : Comp) (vs : List Val) (cs : List Comp) : Comp :=
  body.subst (valueArgs vs) (compArgs cs)

/- Plain data holds no thunk and no capability, so it is bound to no scope: its locality is
global (spec :180). -/
mutual
def VTy.plain : VTy → Bool
  | .tag _ | .bot_v | .var _ => true
  | .tuple ts => VTys.plain ts
  | .union a b => a.plain && b.plain
  | .mu _ t => t.plain
  | .thunk _ | .cap _ => false
def VTys.plain : List VTy → Bool
  | [] => true
  | t :: ts => t.plain && VTys.plain ts
end

mutual
def VTy.labels : VTy → List Nat
  | .tag _ | .bot_v | .var _ => []
  | .tuple ts => VTys.labels ts
  | .union a b => a.labels ++ b.labels
  | .mu _ t => t.labels
  | .thunk r => r.labels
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
  | .bot_c => []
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
  | .roll _ t v => t.labels ++ v.labels
  | .unroll v => v.labels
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
  | .withE k => k.labels
  | .perform c _ vs => c.labels ++ Vals.labels vs
  | .abortAt l v => l :: v.labels
  | .frame l _ cs k => l :: (Clauses.labels cs ++ k.labels)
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
def Block.labels : Block → List Nat
  | .body b => b.labels
  | .bind _ h k => h.labels ++ k.labels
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

/- An abort boundary records the type of its value and the locality the value must fit in:
the value leaves the `with` block, so it cannot be more local than the block's outside. -/
abbrev AbortEnv := List (Nat × (VTy × Scope))

/- A thunk body sees the abort boundaries among its captures. -/
noncomputable def AbortEnv.restrict (A : AbortEnv) (captures : Scope) : AbortEnv := by
  classical exact A.filter fun e => decide (Resource.abort e.1 ∈ captures)

theorem AbortEnv.lookup_cons_self (A : AbortEnv) (l : Nat) (r : VTy × Scope) :
    ((l, r) :: A).lookup l = some r := by
  simp [List.lookup]

theorem AbortEnv.lookup_cons_ne (A : AbortEnv) {k l : Nat} (r : VTy × Scope) (h : k ≠ l) :
    ((l, r) :: A).lookup k = A.lookup k := by
  have : (k == l) = false := by simpa using h
  simp [List.lookup, this]

theorem AbortEnv.lookup_mem {A : AbortEnv} {l : Nat} {t : VTy × Scope} (h : A.lookup l = some t) :
    (l, t) ∈ A := by
  induction A with
  | nil => simp [List.lookup] at h
  | cons e A ih =>
    obtain ⟨k, u⟩ := e
    by_cases hk : l = k
    · subst hk; rw [AbortEnv.lookup_cons_self] at h; cases h; exact List.mem_cons_self
    · rw [AbortEnv.lookup_cons_ne A u hk] at h; exact List.mem_cons_of_mem _ (ih h)

theorem AbortEnv.mem_restrict {A : AbortEnv} {captures : Scope} {e : Nat × (VTy × Scope)} :
    e ∈ AbortEnv.restrict A captures ↔ e ∈ A ∧ Resource.abort e.1 ∈ captures := by
  classical
  unfold AbortEnv.restrict
  simp

theorem AbortEnv.restrict_cons_mem (A : AbortEnv) {c : Scope} {e : Nat × (VTy × Scope)}
    (h : Resource.abort e.1 ∈ c) : AbortEnv.restrict (e :: A) c = e :: AbortEnv.restrict A c := by
  classical
  unfold AbortEnv.restrict
  simp [h]

theorem AbortEnv.restrict_cons_not (A : AbortEnv) {c : Scope} {e : Nat × (VTy × Scope)}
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

theorem AbortEnv.lookup_restrict_some {A : AbortEnv} {c : Scope} {l : Nat} {t : VTy × Scope}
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

/- Each computation variable records its locality: the scope it cannot leave. A computation
parameter's locality is the call scope it was bound in (spec :230). -/
abbrev ComputationContext := List (Scope × CTy)

/- Each value variable records its type and its locality (spec :180). -/
abbrev ValueContext := List (VTy × Scope)

/- Entering a call from scope `s`: parameters live in the new call scope (spec :227, :230),
and outer variables keep their localities, renumbered under the new call. -/
def enterContext (s : Scope) (params : List CTy) (outer : ComputationContext) :
    ComputationContext :=
  params.map (fun r => (.call 0 :: Scope.shift s, r)) ++ outer.map (fun (sc, r) => (Scope.shift sc, r))

def enterValues (s : Scope) (params : List VTy) (outer : ValueContext) : ValueContext :=
  params.map (fun t => (t, .call 0 :: Scope.shift s)) ++ outer.map (fun (t, m) => (t, Scope.shift m))

def shiftAbortEnv (A : AbortEnv) : AbortEnv := A.map fun (l, r, m) => (l, r, Scope.shift m)

/- The capabilities a scope makes available as effects. -/
def Scope.capabilities (s : Scope) : EffectSet :=
  s.filterMap fun r => match r with | .capability c => some c | _ => none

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
  | thunk : Shape (.thunk r) (.thunk c)
  | cap : Shape (.cap ref) (.cap l a c)
  /- The annotation is erased at run time (spec :397). -/
  | roll : Shape (t.subst x (.mu x t)) v → Shape (.mu x t) (.roll y u v)
  | sub : Shape t v → SubV t u → Shape u v
inductive Shapes : List VTy → List Val → Prop where
  | nil : Shapes [] []
  | cons : Shape t v → Shapes ts vs → Shapes (t :: ts) (v :: vs)
end

def Exhaustive (t : VTy) (cases : List (Pat × Comp)) : Prop :=
  ∀ v, Shape t v → ∃ p b captures, (p, b) ∈ cases ∧ Matches p v captures

def VTy.field (t : VTy) (i : Nat) : VTy :=
  match t with
  | .tuple ts => (ts[i]?).getD .bot_v
  | .union a b => .union (a.field i) (b.field i)
  | _ => .bot_v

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

/- Typing judgments. Each judgment also gives the locality of the value or computation:
a suffix `m <:+ s` of the current scope, the innermost scope it cannot leave (spec :180,
:186). Localities compare along the scope chain (spec :221), independently of subtyping.
A list's locality is the join, the innermost, of its elements' localities (spec :186). -/
mutual
inductive ValTy (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → Val → VTy → Scope → Prop where
  | var : Γ[i]? = some (t, m) → m <:+ s → VWF m [] t → ValTy sig s A Γ Δ (.var i) t m
  | tag : ValTy sig s A Γ Δ (.tag t) (.tag t) []
  | cap : Resource.capability (.local l a c) ∈ m → m <:+ s →
      ValTy sig s A Γ Δ (.cap l a c) (.cap (.local l a c)) m
  | tuple : ValsTy sig s A Γ Δ vs ts m → ValTy sig s A Γ Δ (.tuple vs) (.tuple ts) m
  /- A thunk at locality `m` captures the scope `m`: its body sees only what `m` binds
  (spec :199, :217). -/
  | thunk : m <:+ s → CWF m [] r →
      CompTy sig m (AbortEnv.restrict A m) Γ Δ (Scope.capabilities m) c r m' →
      ValTy sig s A Γ Δ (.thunk c) (.thunk r) m
  | roll : VWF m [] (.mu x t) → ValTy sig s A Γ Δ v (t.subst x (.mu x t)) m →
      ValTy sig s A Γ Δ (.roll x t v) (.mu x t) m
  | unroll : ValTy sig s A Γ Δ v (.mu x t) m → VWF m [] (.mu x t) →
      VWF m [] (t.subst x (.mu x t)) →
      ValTy sig s A Γ Δ (.unroll v) (t.subst x (.mu x t)) m
  | sub : ValTy sig s A Γ Δ v t m → SubV t u → VWF m' [] u → m <:+ m' → m' <:+ s →
      ValTy sig s A Γ Δ v u m'
  /- A variable holding plain data is global wherever it is used (spec :180). -/
  | plainVar : Γ[i]? = some (t, m) → t.plain = true → VWF [] [] t → ValTy sig s A Γ Δ (.var i) t []
inductive CompTy (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → Comp → CTy → Scope → Prop where
  | var : Δ[i]? = some (sc, r) → sc <:+ s →
      Included r.effects es → CWF sc [] r → CompTy sig s A Γ Δ es (.var i) r sc
  | ret : ValTy sig s A Γ Δ v t m → CompTy sig s A Γ Δ es (.ret v) (.ret t) m
  | letE : CompTy sig s A Γ Δ es c (.ret t) m₁ → CompTy sig s A ((t, m₁) :: Γ) Δ es b r m →
      CompTy sig s A Γ Δ es (.letE c b) r m
  | force : ValTy sig s A Γ Δ v (.thunk r) m → CompTy sig s A Γ Δ es (.force v) r m
  /- A function at locality `m` captures the scope `m`, like a thunk (spec :186). A call
  opens a scope inside it; the result cannot be local to the call (spec :182, :219). -/
  | fn : m <:+ s → CWF m [] (.fn fs vs cs r) →
      CompTy sig (Resource.call 0 :: Scope.shift m) (shiftAbortEnv (AbortEnv.restrict A m))
        (enterValues m vs Γ) (enterContext m cs Δ) fs b r m' → m' <:+ Scope.shift m →
      CompTy sig s A Γ Δ es (.fn fs vs cs b) (.fn fs vs cs r) m
  | app : CompTy sig s A Γ Δ es f (.fn fs ts rs r) m → Included fs es →
      ValsTy sig s A Γ Δ vs ts mv → CompsTy sig s A Γ Δ cs rs mc →
      CompTy sig s A Γ Δ es (.app f vs cs) r m
  | global : f ∈ sig.functions → References f.capabilities refs →
      ValsTy sig s A Γ Δ caps (refs.map VTy.cap) m →
      Included (refScope refs) s → CWF m [] (f.type refs) →
      CompTy sig s A Γ Δ es (.global f.name caps) (f.type refs) m
  | bundle : FieldsTy sig s A Γ Δ es fs ts m → (fs.map Prod.fst).Nodup →
      CompTy sig s A Γ Δ es (.bundle fs) (.bundle ts) m
  | bundleApp : CompTy sig s A Γ Δ es c (.bundle ts) m → (tag, r) ∈ ts →
      CompTy sig s A Γ Δ es (.bundleApp c tag) r m
  /- The result type is formed in the match's locality (spec :210); with no cases, nothing
  else forms it. -/
  | matchE : ValTy sig s A Γ Δ v t mv → Exhaustive t bs → CasesTy sig s A Γ Δ es t mv bs r m →
      CWF m [] r → CompTy sig s A Γ Δ es (.matchE v bs) r m
  | dup : ValTy sig s A Γ Δ v t mv → CompTy sig s A ((t, mv) :: Γ) Δ es b r m →
      CompTy sig s A Γ Δ es (.dup v b) r m
  | drop : ValTy sig s A Γ Δ v t mv → CompTy sig s A Γ Δ es (.drop v) (.ret (.tuple [])) []
  /- A handler at locality `m` captures the scope `m`, like a thunk (spec :63, :67). -/
  | handler : m <:+ s → VWF m [] r → caps.Nodup → ClausesTy sig m (AbortEnv.restrict A m) Γ Δ es r cs caps →
      CompTy sig s A Γ Δ es (.handler r cs) (.handler r caps) m
  /- The block result returns out of the block's scope (spec :184). The block is checked
  for every boundary name outside a finite set. -/
  | withE (L : List Nat) : VWF m [] r → ((Block.names k).map Prod.fst).Nodup → m <:+ s →
      (∀ l, l ∉ L → l ∉ Scope.labels s → BlockTy sig [] s A Γ Δ es l r m k) →
      CompTy sig s A Γ Δ es (.withE k) (.ret r) m
  /- An abort does not return (spec :373). -/
  | abortAt : A.lookup l = some (r, mb) → Resource.abort l ∈ s → ValTy sig s A Γ Δ v r mv → mv <:+ mb →
      CompTy sig s A Γ Δ es (.abortAt l v) (.ret .bot_v) []
  /- Arguments may have any locality: a clause parameter is local to the clause call, the
  innermost scope (spec :182). The result is as local as the capability. -/
  | perform : ValTy sig s A Γ Δ c (.cap ref) m →
      OperationAt sig ref.cap op o → ValsTy sig s A Γ Δ vs o.params mv →
      VWF (ResumptionScope s) [] o.result →
      CompTy sig s A Γ Δ es (.perform c op vs) (.ret o.result) m
  /- A running block keeps its abort boundary above the capabilities it has bound. -/
  | frame : l ∉ Scope.labels s → VWF m [] r → ((ns ++ Block.names k).map Prod.fst).Nodup →
      FrameClausesTy sig s A Γ Δ (capRefs l ns ++ es) l r m cs ns → m <:+ s →
      BlockTy sig [.abort l] (capScope l ns ++ s) ((l, (r, m)) :: A) Γ Δ
        (capRefs l ns ++ es) l r m k →
      CompTy sig s A Γ Δ es (.frame l ns cs k) (.ret r) m
  | sub : CompTy sig s A Γ Δ es c r m → SubC r t → CWF m' [] t → m <:+ m' → m' <:+ s →
      CompTy sig s A Γ Δ es c t m'
  | effects : CompTy sig s A Γ Δ es c r m → Included es fs → CompTy sig s A Γ Δ fs c r m
  /- A computation returning plain data returns it globally (spec :180): the result of a
  perform, or of calling a computation parameter, may leave the scope it ran in. -/
  | plain : CompTy sig s A Γ Δ es c (.ret t) m → t.plain = true → CompTy sig s A Γ Δ es c (.ret t) []
  /- Eliminating a `bot_v` capability never runs: a perform on it, or a top-level call that
  takes it, has the computation bottom (`force`, application, and bundle access on `bot_v`
  reach `bot_c` by subtyping). -/
  | performBot : ValTy sig s A Γ Δ c .bot_v m → ValsTy sig s A Γ Δ vs ts mv →
      CompTy sig s A Γ Δ es (.perform c op vs) .bot_c []
  | globalBot : f ∈ sig.functions → ValsTy sig s A Γ Δ caps ts m →
      ts.length = f.capabilities.length → (∀ t ∈ ts, t = .bot_v ∨ ∃ c, t = .cap c) → .bot_v ∈ ts →
      CompTy sig s A Γ Δ es (.global f.name caps) .bot_c []
  /- A computation of type `bot_c` returns nothing that could escape, so it is global, like
  plain data (spec :180, :238). -/
  | botGlobal : CompTy sig s A Γ Δ es c .bot_c m → CompTy sig s A Γ Δ es c .bot_c []
inductive ValsTy (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → List Val → List VTy → Scope → Prop where
  | nil : ValsTy sig s A Γ Δ [] [] []
  | cons : ValTy sig s A Γ Δ v t m → ValsTy sig s A Γ Δ vs ts m' → m' <:+ m →
      ValsTy sig s A Γ Δ (v :: vs) (t :: ts) m
inductive CompsTy (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → List Comp → List CTy → Scope → Prop where
  | nil : CompsTy sig s A Γ Δ [] [] []
  | cons : CompTy sig s A Γ Δ r.effects c r m → CompsTy sig s A Γ Δ cs rs m' → m' <:+ m →
      CompsTy sig s A Γ Δ (c :: cs) (r :: rs) m
inductive FieldsTy (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet →
      List (String × Comp) → List (String × CTy) → Scope → Prop where
  | nil : FieldsTy sig s A Γ Δ es [] [] []
  | cons : CompTy sig s A Γ Δ es c r m → FieldsTy sig s A Γ Δ es fs ts m' → m' <:+ m →
      FieldsTy sig s A Γ Δ es ((tag, c) :: fs) ((tag, r) :: ts) m
inductive CasesTy (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet →
      VTy → Scope → List (Pat × Comp) → CTy → Scope → Prop where
  | nil : CasesTy sig s A Γ Δ es t mv [] r []
  | cons : CasePattern pat →
      CompTy sig s A ((patternBindings pat t).map (·, mv) ++ Γ) Δ es b r m →
      CasesTy sig s A Γ Δ es t mv bs r m' → m' <:+ m →
      CasesTy sig s A Γ Δ es t mv ((pat, b) :: bs) r m
/- Clauses run in the handler's scope `s`. A clause call opens a scope holding the abort
boundary (spec :182); its parameters live there, and the resumed value leaves it (spec :293). -/
inductive ClausesTy (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet →
      VTy → List Clause → List String → Prop where
  | mk (L : List Nat) (loc : String → String → Scope) :
      (∀ cap ∈ caps, ∃ d ∈ sig.capabilities, d.name = cap) →
      (∀ cap op ts b, Clause.mk cap op ts b ∈ cs →
        cap ∈ caps ∧ ∃ o, OperationAt sig cap op o ∧ ts = o.params) →
      (∀ cap ∈ caps, ∀ op o, OperationAt sig cap op o →
        ∃ b, Clause.mk cap op o.params b ∈ cs) →
      (∀ cap op, loc cap op <:+ s) →
      (∀ cap op o b, cap ∈ caps → OperationAt sig cap op o →
        Clause.mk cap op o.params b ∈ cs → ∀ l, l ∉ L → l ∉ Scope.labels s →
          CompTy sig (Resource.abort l :: s) ((l, (r, s)) :: A)
            (o.params.map (·, Resource.abort l :: s) ++ Γ) Δ es
            (b.labelAbort l) (.ret o.result) (loc cap op)) →
      (Clauses.keys cs).Nodup →
      ClausesTy sig s A Γ Δ es r cs caps
/- A block runs in the scope `top ++ s`: `s` holds the capabilities bound so far, and a
running block keeps its abort boundary in `top`. Each handler binding is checked with the
capabilities of the bindings before it (spec :298) and binds its names in a scope inside
them; the handler captures no more than `s`. A clause abort ends the block with its value
(spec :306), so the handler is outside the block result's locality `m`, or its result
type is plain data, which is global (spec :180). -/
inductive BlockTy (sig : Signature) :
    Scope → Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → Nat → VTy → Scope →
      Block → Prop where
  | body : CompTy sig (top ++ s) A Γ Δ es b (.ret r) m → BlockTy sig top s A Γ Δ es l r m (.body b)
  | bind : CompTy sig (top ++ s) A Γ Δ es h (.handler r (ns.map Prod.snd)) mh → mh <:+ s →
      (mh <:+ m ∨ r.plain = true) →
      BlockTy sig top (capScope l ns ++ s) A ((capTypes l ns).map (·, capScope l ns ++ s) ++ Γ) Δ
        (capRefs l ns ++ es) l r m k →
      BlockTy sig top s A Γ Δ es l r m (.bind ns h k)
/- An installed clause keeps the scope of the handler it came from. That scope lies in the
block's capability chain below the clause's own slot, and is outside the block result's
locality unless the result type is plain. -/
inductive FrameClausesTy (sig : Signature) :
    Scope → AbortEnv → ValueContext → ComputationContext → EffectSet → Nat → VTy → Scope →
      List Clause → List (String × String) → Prop where
  | intro (scope loc : String → String → Scope) :
      (∀ a cap, (a, cap) ∈ ns → ∀ op o, OperationAt sig cap op o →
        ∃ b, Clause.mk a op o.params b ∈ cs) →
      (∀ a op ts b, Clause.mk a op ts b ∈ cs →
        ∃ cap o, (a, cap) ∈ ns ∧ OperationAt sig cap op o ∧ ts = o.params) →
      (∀ a op, scope a op <:+ capScope l ns ++ s) →
      (∀ a cap op, (a, cap) ∈ ns → Resource.capability (.local l a cap) ∉ scope a op) →
      (∀ a op, scope a op <:+ m ∨ r.plain = true) → m <:+ s →
      (∀ a op, loc a op <:+ scope a op) →
      (∀ a cap op o b, (a, cap) ∈ ns → OperationAt sig cap op o →
        Clause.mk a op o.params b ∈ cs →
            CompTy sig (Resource.abort l :: scope a op) ((l, (r, scope a op)) :: AbortEnv.restrict A (scope a op))
              (o.params.map (·, Resource.abort l :: scope a op) ++ Γ) Δ es b (.ret o.result) (loc a op)) →
      (Clauses.keys cs).Nodup →
      FrameClausesTy sig s A Γ Δ es l r m cs ns
end

/- Handler declarations are renamed to the block's named capability slots. -/
def installClause (l : Nat) (ns : List (String × String)) : Clause → List Clause
  | .mk cap op ts b => ns.filterMap fun (a, c) =>
      if c = cap then some (.mk a op ts (b.labelAbort l)) else none

def install (l : Nat) (ns : List (String × String)) : List Clause → List Clause
  | [] => []
  | c :: cs => installClause l ns c ++ install l ns cs

/- A block whose first binding is done takes the capability values of its names. -/
def Block.instantiate (k : Block) (vs : List Val) : Block :=
  k.subst (valueArgs vs) (compArgs [])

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
  | roll : ValueEval v w → ValueEval (.roll x t v) (.roll x t w)
  | unroll : ValueEval v (.roll x t w) → ValueEval (.unroll v) w
  | cap : ValueEval (.cap l a c) (.cap l a c)
inductive ValuesEval : List Val → List Val → Prop where
  | nil : ValuesEval [] []
  | cons : ValueEval v w → ValuesEval vs ws → ValuesEval (v :: vs) (w :: ws)
end

/- The active part of a running block: its first pending binding, or its body once every
handler is installed (spec :373). -/
inductive Spot where
  | body
  | bind (names : List (String × String)) (rest : Block)

def Spot.fill : Spot → Comp → Block
  | .body, c => .body c
  | .bind ns k, c => .bind ns c k

/- Outer operations can cross inner frames on the active evaluation spine. -/
inductive Context where
  | hole
  | letE (inner : Context) (body : Comp)
  | app (inner : Context) (values : List Val) (computations : List Comp)
  | bundleApp (inner : Context) (tag : String)
  | frame (boundary : Nat) (names : List (String × String)) (clauses : List Clause) (spot : Spot)
      (inner : Context)

def Context.plug : Context → Comp → Comp
  | .hole, c => c
  | .letE e b, c => .letE (e.plug c) b
  | .app e vs cs, c => .app (e.plug c) vs cs
  | .bundleApp e t, c => .bundleApp (e.plug c) t
  | .frame l ns cs k e, c => .frame l ns cs (k.fill (e.plug c))

inductive Active : Context → Prop where
  | hole : Active .hole
  | letE : Active e → Active (.letE e b)
  | app : Active e → Active (.app e vs cs)
  | bundleApp : Active e → Active (.bundleApp e t)
  | frame : Active e → Active (.frame l ns cs k e)

def Context.scope (s : Scope) : Context → Scope
  | .hole => s
  | .letE e _ | .app e _ _ | .bundleApp e _ => e.scope s
  | .frame l ns _ _ e => e.scope (Resource.abort l :: (capScope l ns ++ s))

inductive CapValues : List Val → EffectSet → Prop where
  | nil : CapValues [] []
  | cons : CapValues vs refs →
      CapValues (.cap l a c :: vs) (.local l a c :: refs)

inductive Step (p : Program) : Scope → List Nat → Comp → Comp → Prop where
  | letReturn : Step p s allocated (.letE (.ret v) b) (instantiate b [v] [])
  | forceThunk : Step p s allocated (.force (.thunk c)) c
  | beta : vs.length = ts.length → cs.length = rs.length →
      Step p s allocated (.app (.fn es ts rs b) vs cs)
        (instantiate b vs cs)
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
  /- A block run makes its boundary first, with nothing installed (spec :373). -/
  | destructure : l ∉ allocated → l ∉ Scope.labels s → Fresh l (.withE k) →
      Step p s allocated (.withE k) (.frame l [] [] k)
  /- A binding that reached its handler installs it at the block's boundary; the rest of the
  block takes the capability values of its names (spec :373). -/
  | install : Step p s allocated (.frame l ns cs (.bind ns' (.handler r cs') k))
      (.frame l (ns' ++ ns) (install l ns' cs' ++ cs) (k.instantiate (capValues l ns')))
  | perform : Active e → Clause.mk a op ts b ∈ cs → vs.length = ts.length →
      Step p s allocated (.frame l ns cs (Spot.fill sp (e.plug (.perform (.cap l a cap) op vs))))
        (.frame l ns cs (Spot.fill sp (e.plug (instantiate b vs []))))
  | performValue : ValueEval v w → v ≠ w →
      Step p s allocated (.perform v op vs) (.perform w op vs)
  | withReturn : Step p s allocated (.frame l ns cs (.body (.ret v))) (.ret v)
  | abort : Active e → Step p s allocated (.frame l ns cs (Spot.fill sp (e.plug (.abortAt l v)))) (.ret v)
  | context : Active e → Step p (e.scope s) ((e.plug c).labels ++ allocated) c c' →
      Step p s allocated (e.plug c) (e.plug c')

end Lumo.Soundness.Unified
