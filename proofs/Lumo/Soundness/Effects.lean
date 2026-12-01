import Lumo.Soundness.Theorems

/-! Scope-indexed effect kernel. Pure Core computations embed without changing Core. -/
namespace Lumo.Soundness.Effects

inductive CapRef where
  | parameter (index : Nat) (cap : String)
  | local (boundary : Nat) (slot cap : String)
  deriving Repr, BEq, DecidableEq

inductive Resource where
  | capability (ref : CapRef)
  | abort (boundary : Nat)
  deriving Repr, BEq, DecidableEq

abbrev Scope := List Resource
abbrev EffectSet := List CapRef

def Included {α : Type} (xs ys : List α) : Prop := ∀ x ∈ xs, x ∈ ys

mutual
inductive VTy where
  | pure (type : Core.VTy)
  | cap (ref : CapRef)
  | tuple (fields : List VTy)
  | thunk (captures : Scope) (result : CTy)
  deriving Repr, BEq
inductive CTy where
  | ret (type : VTy)
  | fn (effects : EffectSet) (params : List VTy) (result : CTy)
  | handler (result : VTy) (provides : List String)
  deriving Repr, BEq
end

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

abbrev Signature := List Capability

mutual
inductive Val where
  | var (index : Nat)
  | pure (value : Core.Val)
  | cap (boundary : Nat) (slot cap : String)
  | tuple (fields : List Val)
  | thunk (body : Comp)
  deriving Repr, BEq
inductive Comp where
  | pure (body : Core.Comp)
  | ret (value : Val)
  | letE (first body : Comp)
  | force (value : Val)
  | fn (effects : EffectSet) (params : List VTy) (body : Comp)
  | app (callee : Comp) (args : List Val)
  | handler (result : VTy) (clauses : List Clause)
  | withE (bindings : List Binding) (body : Comp)
  | perform (cap : Val) (operation : String) (args : List Val)
  | abort (value : Val)
  | abortAt (boundary : Nat) (value : Val)
  | frame (boundary : Nat) (clauses : List Clause) (body : Comp)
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

mutual
def Val.rename (ρ : Nat → Nat) : Val → Val
  | .var i => .var (ρ i)
  | .pure v => .pure v
  | .cap l a c => .cap l a c
  | .tuple vs => .tuple (Vals.rename ρ vs)
  | .thunk c => .thunk (c.rename ρ)
def Vals.rename (ρ : Nat → Nat) : List Val → List Val
  | [] => []
  | v :: vs => v.rename ρ :: Vals.rename ρ vs
def Comp.rename (ρ : Nat → Nat) : Comp → Comp
  | .pure c => .pure c
  | .ret v => .ret (v.rename ρ)
  | .letE c b => .letE (c.rename ρ) (b.rename (Core.upRen 1 ρ))
  | .force v => .force (v.rename ρ)
  | .fn es ts b => .fn es ts (b.rename (Core.upRen ts.length ρ))
  | .app c vs => .app (c.rename ρ) (Vals.rename ρ vs)
  | .handler r cs => .handler r (Clauses.rename ρ cs)
  | .withE bs b => .withE (Bindings.rename ρ bs)
      (b.rename (Core.upRen (Bindings.names bs).length ρ))
  | .perform c op vs => .perform (c.rename ρ) op (Vals.rename ρ vs)
  | .abort v => .abort (v.rename ρ)
  | .abortAt l v => .abortAt l (v.rename ρ)
  | .frame l cs b => .frame l (Clauses.rename ρ cs) (b.rename ρ)
def Clauses.rename (ρ : Nat → Nat) : List Clause → List Clause
  | [] => []
  | .mk a op ts b :: cs =>
      .mk a op ts (b.rename (Core.upRen ts.length ρ)) :: Clauses.rename ρ cs
def Bindings.rename (ρ : Nat → Nat) : List Binding → List Binding
  | [] => []
  | .mk ns c :: bs => .mk ns (c.rename ρ) :: Bindings.rename ρ bs
end

def upSubst (n : Nat) (σ : Nat → Val) (i : Nat) : Val :=
  if i < n then .var i else (σ (i - n)).rename (n + ·)

mutual
def Val.subst (σ : Nat → Val) : Val → Val
  | .var i => σ i
  | .pure v => .pure v
  | .cap l a c => .cap l a c
  | .tuple vs => .tuple (Vals.subst σ vs)
  | .thunk c => .thunk (c.subst σ)
def Vals.subst (σ : Nat → Val) : List Val → List Val
  | [] => []
  | v :: vs => v.subst σ :: Vals.subst σ vs
def Comp.subst (σ : Nat → Val) : Comp → Comp
  | .pure c => .pure c
  | .ret v => .ret (v.subst σ)
  | .letE c b => .letE (c.subst σ) (b.subst (upSubst 1 σ))
  | .force v => .force (v.subst σ)
  | .fn es ts b => .fn es ts (b.subst (upSubst ts.length σ))
  | .app c vs => .app (c.subst σ) (Vals.subst σ vs)
  | .handler r cs => .handler r (Clauses.subst σ cs)
  | .withE bs b => .withE (Bindings.subst σ bs)
      (b.subst (upSubst (Bindings.names bs).length σ))
  | .perform c op vs => .perform (c.subst σ) op (Vals.subst σ vs)
  | .abort v => .abort (v.subst σ)
  | .abortAt l v => .abortAt l (v.subst σ)
  | .frame l cs b => .frame l (Clauses.subst σ cs) (b.subst σ)
def Clauses.subst (σ : Nat → Val) : List Clause → List Clause
  | [] => []
  | .mk a op ts b :: cs =>
      .mk a op ts (b.subst (upSubst ts.length σ)) :: Clauses.subst σ cs
def Bindings.subst (σ : Nat → Val) : List Binding → List Binding
  | [] => []
  | .mk ns c :: bs => .mk ns (c.subst σ) :: Bindings.subst σ bs
end


def instantiate (b : Comp) (vs : List Val) : Comp :=
  b.subst (fun i => (vs[i]?).getD (.var (i - vs.length)))

mutual
def Val.labelAbort (l : Nat) : Val → Val
  | .var i => .var i
  | .pure v => .pure v
  | .cap k a c => .cap k a c
  | .tuple vs => .tuple (Vals.labelAbort l vs)
  | .thunk c => .thunk (c.labelAbort l)
def Vals.labelAbort (l : Nat) : List Val → List Val
  | [] => []
  | v :: vs => v.labelAbort l :: Vals.labelAbort l vs
def Comp.labelAbort (l : Nat) : Comp → Comp
  | .pure c => .pure c
  | .ret v => .ret (v.labelAbort l)
  | .letE c b => .letE (c.labelAbort l) (b.labelAbort l)
  | .force v => .force (v.labelAbort l)
  | .fn es ts b => .fn es ts (b.labelAbort l)
  | .app c vs => .app (c.labelAbort l) (Vals.labelAbort l vs)
  | .handler r cs => .handler r cs
  | .withE bs b => .withE (Bindings.labelAbort l bs)
      (b.labelAbort l)
  | .perform c op vs => .perform (c.labelAbort l) op (Vals.labelAbort l vs)
  | .abort v => .abortAt l (v.labelAbort l)
  | .abortAt k v => .abortAt k (v.labelAbort l)
  | .frame k cs b => .frame k (Clauses.labelAbort l cs) (b.labelAbort l)
def Clauses.labelAbort (l : Nat) : List Clause → List Clause
  | [] => []
  | .mk a op ts b :: cs =>
      .mk a op ts (b.labelAbort l) :: Clauses.labelAbort l cs
def Bindings.labelAbort (l : Nat) : List Binding → List Binding
  | [] => []
  | .mk ns c :: bs => .mk ns (c.labelAbort l) :: Bindings.labelAbort l bs
end

def CapRef.cap : CapRef → String
  | .parameter _ c | .local _ _ c => c

def CapRef.labels : CapRef → List Nat
  | .parameter _ _ => []
  | .local l _ _ => [l]

def Resource.labels : Resource → List Nat
  | .capability c => c.labels
  | .abort l => [l]

def Scope.labels (s : Scope) : List Nat := s.flatMap Resource.labels

mutual
def VTy.labels : VTy → List Nat
  | .pure _ => []
  | .cap c => c.labels
  | .tuple ts => VTys.labels ts
  | .thunk s r => s.labels ++ r.labels
def VTys.labels : List VTy → List Nat
  | [] => []
  | t :: ts => t.labels ++ VTys.labels ts
def CTy.labels : CTy → List Nat
  | .ret t => t.labels
  | .fn es ts r => es.flatMap CapRef.labels ++ VTys.labels ts ++ r.labels
  | .handler t _ => t.labels
end

mutual
def Val.labels : Val → List Nat
  | .var _ | .pure _ => []
  | .cap l _ _ => [l]
  | .tuple vs => Vals.labels vs
  | .thunk c => c.labels
def Vals.labels : List Val → List Nat
  | [] => []
  | v :: vs => v.labels ++ Vals.labels vs
def Comp.labels : Comp → List Nat
  | .pure _ => []
  | .ret v | .force v | .abort v => v.labels
  | .letE c b => c.labels ++ b.labels
  | .fn es ts b => es.flatMap CapRef.labels ++ VTys.labels ts ++ b.labels
  | .app c vs => c.labels ++ Vals.labels vs
  | .handler r cs => r.labels ++ Clauses.labels cs
  | .withE bs b => Bindings.labels bs ++ b.labels
  | .perform c _ vs => c.labels ++ Vals.labels vs
  | .abortAt l v => l :: v.labels
  | .frame l cs b => l :: (Clauses.labels cs ++ b.labels)
def Clauses.labels : List Clause → List Nat
  | [] => []
  | .mk _ _ ts b :: cs => VTys.labels ts ++ b.labels ++ Clauses.labels cs
def Bindings.labels : List Binding → List Nat
  | [] => []
  | .mk _ c :: bs => c.labels ++ Bindings.labels bs
end

def Fresh (l : Nat) (c : Comp) : Prop := l ∉ c.labels

def capRefs (l : Nat) (ns : List (String × String)) : EffectSet :=
  ns.map fun (a, c) => .local l a c

def capScope (l : Nat) (ns : List (String × String)) : Scope :=
  (capRefs l ns).map Resource.capability

def capValues (l : Nat) (ns : List (String × String)) : List Val :=
  ns.map fun (a, c) => .cap l a c

mutual
inductive VWF : Scope → VTy → Prop where
  | pure : Core.VWF [] t → VWF s (.pure t)
  | cap : Resource.capability c ∈ s → VWF s (.cap c)
  | tuple : VWFs s ts → VWF s (.tuple ts)
  | thunk : Included captures s → CWF captures r → VWF s (.thunk captures r)
inductive VWFs : Scope → List VTy → Prop where
  | nil : VWFs s []
  | cons : VWF s t → VWFs s ts → VWFs s (t :: ts)
inductive CWF : Scope → CTy → Prop where
  | ret : VWF s t → CWF s (.ret t)
  | fn : (∀ c ∈ es, Resource.capability c ∈ s) → VWFs s ts → CWF s r →
      CWF s (.fn es ts r)
  | handler : VWF s r → CWF s (.handler r caps)
end

inductive SubC : CTy → CTy → Prop where
  | refl : SubC r r
  | fn : Included es fs → SubC (.fn es ts r) (.fn fs ts r)

abbrev AbortEnv := List (Nat × VTy)

def OperationAt (sig : Signature) (cap op : String) (o : Operation) : Prop :=
  ∃ d ∈ sig, d.name = cap ∧ o ∈ d.operations ∧ o.name = op

def Signature.WellFormed (sig : Signature) : Prop :=
  (sig.map Capability.name).Nodup ∧ ∀ d ∈ sig,
    (d.operations.map Operation.name).Nodup ∧ ∀ o ∈ d.operations,
      VWFs [] o.params ∧ VWF [] o.result

/- Abort resources are unavailable in a resumption value's type. -/
def ResumptionScope (s : Scope) : Scope :=
  s.filter fun r => match r with | .capability _ => true | .abort _ => false

mutual
inductive ValTy (sig : Signature) : Scope → AbortEnv → List VTy → Val → VTy → Prop where
  | var : Γ[i]? = some t → VWF s t → ValTy sig s A Γ (.var i) t
  | pure : Core.ValTy [] [] [] v t → ValTy sig s A Γ (.pure v) (.pure t)
  | cap : Resource.capability (.local l a c) ∈ s →
      ValTy sig s A Γ (.cap l a c) (.cap (.local l a c))
  | tuple : ValsTy sig s A Γ vs ts → ValTy sig s A Γ (.tuple vs) (.tuple ts)
  | thunk : Included captures s → CWF captures r →
      CompTy sig captures A Γ (captures.filterMap fun r =>
        match r with | .capability c => some c | .abort _ => none) c r →
      ValTy sig s A Γ (.thunk c) (.thunk captures r)
inductive ValsTy (sig : Signature) :
    Scope → AbortEnv → List VTy → List Val → List VTy → Prop where
  | nil : ValsTy sig s A Γ [] []
  | cons : ValTy sig s A Γ v t → ValsTy sig s A Γ vs ts →
      ValsTy sig s A Γ (v :: vs) (t :: ts)
inductive CompTy (sig : Signature) :
    Scope → AbortEnv → List VTy → EffectSet → Comp → CTy → Prop where
  | pure : Core.CompTy [] [] [] c (.ret t) →
      CompTy sig s A Γ es (.pure c) (.ret (.pure t))
  | ret : ValTy sig s A Γ v t → CompTy sig s A Γ es (.ret v) (.ret t)
  | letE : CompTy sig s A Γ es c (.ret t) → CompTy sig s A (t :: Γ) es b r →
      CompTy sig s A Γ es (.letE c b) r
  | force : ValTy sig s A Γ v (.thunk captures r) →
      (∀ c, Resource.capability c ∈ captures → c ∈ es) →
      CompTy sig s A Γ es (.force v) r
  | fn : CWF s (.fn fs ts r) → CompTy sig s A (ts ++ Γ) fs b r →
      CompTy sig s A Γ es (.fn fs ts b) (.fn fs ts r)
  | app : CompTy sig s A Γ es f (.fn fs ts r) → Included fs es →
      ValsTy sig s A Γ vs ts → CompTy sig s A Γ es (.app f vs) r
  | handler : VWF s r → (caps.Nodup) →
      ClausesTy sig s A Γ es r cs caps →
      CompTy sig s A Γ es (.handler r cs) (.handler r caps)
  | withE : VWF s r → ((Bindings.names bs).map Prod.fst).Nodup →
      BlockHandlersIndependent sig s A Γ es r bs →
      (∀ l, Fresh l (.withE bs b) → l ∉ Scope.labels s →
        CompTy sig (capScope l (Bindings.names bs) ++ s) A Γ
          (capRefs l (Bindings.names bs) ++ es)
          (instantiate b (capValues l (Bindings.names bs))) (.ret r)) →
      CompTy sig s A Γ es (.withE bs b) (.ret r)
  | abortAt : (l, r) ∈ A → Resource.abort l ∈ s →
      ValTy sig s A Γ v r → VWF (ResumptionScope s) r →
      CompTy sig s A Γ es (.abortAt l v) (.ret t)
  | perform : ValTy sig s A Γ c (.cap ref) → ref ∈ es →
      OperationAt sig ref.cap op o → ValsTy sig s A Γ vs o.params →
      VWF (ResumptionScope s) o.result →
      CompTy sig s A Γ es (.perform c op vs) (.ret o.result)
  | frame : l ∉ Scope.labels s → VWF s r → (ns.map Prod.fst).Nodup →
      FrameClausesTy sig (capScope l ns ++ s) A Γ (capRefs l ns ++ es) l r cs ns →
      CompTy sig (Resource.abort l :: (capScope l ns ++ s)) ((l, r) :: A) Γ
        (capRefs l ns ++ es) b (.ret r) →
      CompTy sig s A Γ es (.frame l cs b) (.ret r)
  | sub : CompTy sig s A Γ es c r → SubC r t → CWF s t →
      CompTy sig s A Γ es c t
  | effects : CompTy sig s A Γ es c r → Included es fs →
      CompTy sig s A Γ fs c r
inductive ClausesTy (sig : Signature) :
    Scope → AbortEnv → List VTy → EffectSet → VTy → List Clause → List String → Prop where
  | intro :
      (∀ cap ∈ caps, ∃ d ∈ sig, d.name = cap) →
      (∀ cap op ts b, Clause.mk cap op ts b ∈ cs →
        cap ∈ caps ∧ ∃ o, OperationAt sig cap op o ∧ ts = o.params) →
      (∀ cap ∈ caps, ∀ op o, OperationAt sig cap op o →
        ∃ b, Clause.mk cap op o.params b ∈ cs) →
      (∀ cap op o b, cap ∈ caps → OperationAt sig cap op o →
        Clause.mk cap op o.params b ∈ cs →
          ∀ l, l ∉ Scope.labels s →
            CompTy sig (Resource.abort l :: s) ((l, r) :: A) (o.params ++ Γ)
              es (b.labelAbort l) (.ret o.result)) →
      ClausesTy sig s A Γ es r cs caps
inductive BlockHandlersIndependent (sig : Signature) :
    Scope → AbortEnv → List VTy → EffectSet → VTy → List Binding → Prop where
  | nil : BlockHandlersIndependent sig s A Γ es r []
  | cons : CompTy sig s A Γ es h (.handler r (ns.map Prod.snd)) →
      BlockHandlersIndependent sig s A Γ es r bs →
      BlockHandlersIndependent sig s A Γ es r (.mk ns h :: bs)
inductive FrameClausesTy (sig : Signature) :
    Scope → AbortEnv → List VTy → EffectSet → Nat → VTy → List Clause →
      List (String × String) → Prop where
  | intro :
      (∀ a cap, (a, cap) ∈ ns → ∀ op o, OperationAt sig cap op o →
        ∃ b, Clause.mk a op o.params b ∈ cs) →
      (∀ a op ts b, Clause.mk a op ts b ∈ cs →
        ∃ cap o, (a, cap) ∈ ns ∧ OperationAt sig cap op o ∧ ts = o.params) →
      (∀ a cap op o b, (a, cap) ∈ ns → OperationAt sig cap op o →
        Clause.mk a op o.params b ∈ cs →
          CompTy sig (Resource.abort l :: s) ((l, r) :: A) (o.params ++ Γ)
            es b (.ret o.result)) →
      FrameClausesTy sig s A Γ es l r cs ns
end

/- Installing a handler changes declaration names to the block's binding names. -/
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
  | fn : Terminal (.fn es ts b)
  | handler : Terminal (.handler r cs)

/- Contexts can cross inner boundaries when an outer capability is requested. -/
inductive Context where
  | hole
  | letE (inner : Context) (body : Comp)
  | app (inner : Context) (args : List Val)
  | frame (boundary : Nat) (clauses : List Clause) (inner : Context)
  | binding (done : List Binding) (names : List (String × String))
      (inner : Context) (rest : List Binding) (body : Comp)

def Context.plug : Context → Comp → Comp
  | .hole, c => c
  | .letE e b, c => .letE (e.plug c) b
  | .app e vs, c => .app (e.plug c) vs
  | .frame l cs e, c => .frame l cs (e.plug c)
  | .binding done ns e rest b, c => .withE (done ++ (.mk ns (e.plug c) :: rest)) b

def HandlersDone (bs : List Binding) : Prop :=
  ∀ b ∈ bs, ∃ ns r cs, b = .mk ns (.handler r cs)

/- Only these contexts are active: all earlier handler expressions are terminal. -/
inductive Active : Context → Prop where
  | hole : Active .hole
  | letE : Active e → Active (.letE e b)
  | app : Active e → Active (.app e vs)
  | frame : Active e → Active (.frame l cs e)
  | binding : HandlersDone done → Active e → Active (.binding done ns e rest b)

inductive Step : List Nat → Comp → Comp → Prop where
  | pure : Core.Step [] c c' → Step allocated (.pure c) (.pure c')
  | pureReturn : Step allocated (.pure (.ret v)) (.ret (.pure v))
  | letReturn : Step allocated (.letE (.ret v) b) (instantiate b [v])
  | forceThunk : Step allocated (.force (.thunk c)) c
  | beta : vs.length = ts.length →
      Step allocated (.app (.fn es ts b) vs) (instantiate b vs)
  | destructure : l ∉ allocated → Fresh l (.withE bs b) → Ready l bs cs →
      Step allocated (.withE bs b) (.frame l cs (instantiate b (capValues l (Bindings.names bs))))
  | perform : Active e → Clause.mk a op ts b ∈ cs → vs.length = ts.length →
      Step allocated (.frame l cs (e.plug (.perform (.cap l a cap) op vs)))
        (.frame l cs (e.plug (instantiate b vs)))
  | withReturn : Step allocated (.frame l cs (.ret v)) (.ret v)
  | abort : Active e → Step allocated (.frame l cs (e.plug (.abortAt l v))) (.ret v)
  | context : Active e → Step ((e.plug c).labels ++ allocated) c c' → Step allocated (e.plug c) (e.plug c')

end Lumo.Soundness.Effects
